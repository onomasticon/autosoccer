import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { advanceSeason, createSeason, seedTeams } from "../league/service.ts";
import { latestValidRevision } from "../tactics/service.ts";
import type { LlmClient, LlmRequest } from "./llm.ts";
import { offlineManagerLlm } from "./offline.ts";
import { type ComputeGate, managerRoundHook, runPreMatch, seedManagers } from "./service.ts";
import { type Lookup, MANAGER_TOOLS, runLookups } from "./tools.ts";

const MODEL = "claude-opus-5-5";

/** Offline answers, with the first answer's look-ups replaced by `ask`. */
function asking(ask: Lookup[]) {
  const base = offlineManagerLlm(MODEL);
  const calls: Array<LlmRequest<unknown>> = [];
  const llm: LlmClient = {
    provider: base.provider,
    model: base.model,
    async complete<T>(r: LlmRequest<T>) {
      calls.push(r as LlmRequest<unknown>);
      const res = await base.complete(r);
      const output = calls.length === 1 && ask.length ? { ...(res.output as object), lookups: ask } : res.output;
      return { ...res, output: r.schema.parse(output) };
    },
  };
  return { llm, calls };
}

describe("manager look-ups before the pre-match decision", () => {
  let t: TestDatabase;
  let seasonId: string;
  let fixture: { id: string; home_team_id: string; away_team_id: string };
  let names: Map<string, string>;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    ({ seasonId } = await createSeason(t.db, {
      slug: "season-1",
      name: "S",
      seed: 20261215,
      budgetPerTeamMicroUsd: 1_000_000,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
    }));
    await seedManagers(t.db, seasonId, MODEL);
    const worker = createWorker({
      db: t.db,
      handlers: buildHandlers({
        db: t.db,
        store: new MemoryReplayStore(),
        llm: offlineManagerLlm(MODEL),
        halfDurationSec: 30,
      }),
    });
    const hook = managerRoundHook(t.db);
    for (let i = 0; i < 20; i++) {
      const [open] = await t.db<{ round: number | null }[]>`
        select min(round)::int as round from fixtures where season_id = ${seasonId} and status <> 'completed'`;
      if (open?.round == null || open.round > 2) break;
      await advanceSeason(t.db, seasonId, { beforeRound: hook });
      await worker.drain();
    }
    fixture = (
      await t.db<{ id: string; home_team_id: string; away_team_id: string }[]>`
      select id, home_team_id, away_team_id from fixtures where season_id = ${seasonId} and round = 3 order by id limit 1`
    )[0]!;
    names = new Map(
      (await t.db<{ id: string; name: string }[]>`select id, name from teams`).map((r) => [r.id, r.name]),
    );
  });
  afterAll(async () => {
    await t.drop();
  });

  const ctx = () => ({
    seasonId,
    teamId: fixture.home_team_id,
    opponentId: fixture.away_team_id,
    upToRound: 2,
  });

  it("answers every look-up from the official records of earlier rounds", async () => {
    const all = Object.keys(MANAGER_TOOLS).map((tool) => ({ tool, club: null }) as Lookup);
    const text = await runLookups(t.db, ctx(), all.slice(0, 3));
    expect(text).toContain("### results_by_setup");
    expect(text).toMatch(/P2 W\d D\d L\d/);
    expect(text).toContain("### club_matches (your next opponent)");
    expect(text).toMatch(/^R1 /m);
    expect(text).toMatch(/^R2 /m);
    expect(text).not.toMatch(/^R3 /m);
    expect(text).toContain("### head_to_head (your next opponent)");
    const rest = await runLookups(t.db, ctx(), all.slice(3));
    expect(rest).toMatch(/4 matches\. Team-matches by formation/);
    expect(rest).toContain("### player_stats");
    expect(rest).toMatch(/: [0-2] starts?, \d+ goals?/);
  });

  it("finds a club by name, in any case, and says when there is none", async () => {
    const opp = names.get(fixture.away_team_id)!;
    const text = await runLookups(t.db, ctx(), [
      { tool: "club_matches", club: opp.toUpperCase() },
      { tool: "head_to_head", club: "Nowhere United" },
      { tool: "club_matches", club: opp.toUpperCase() },
    ]);
    expect(text).toContain(`### club_matches (${opp.toUpperCase()})`);
    expect(text).toContain(`${opp} tactics:`);
    expect(text).toContain('No club named "Nowhere United" plays this season.');
    expect(text.match(/### club_matches/g)).toHaveLength(1);
  });

  it("a manager that asks gets the results and decides once more, without further look-ups", async () => {
    const { llm, calls } = asking([
      { tool: "results_by_setup", club: null },
      { tool: "league_setups", club: null },
    ]);
    const team = fixture.home_team_id;
    expect((await runPreMatch({ db: t.db, llm }, fixture.id, team)).status).toBe("deployed");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.prompt).toContain("## Look-ups (optional)");
    expect(calls[1]!.prompt).toContain("## Your look-ups (official records)");
    expect(calls[1]!.prompt).toContain("### league_setups");
    expect(calls[1]!.prompt).toContain("Your draft answer was:");
    expect(Object.keys((calls[0]!.schema as unknown as { shape: object }).shape)).toContain("lookups");
    expect(Object.keys((calls[1]!.schema as unknown as { shape: object }).shape)).not.toContain("lookups");
    const [run] = await t.db`select status, prompt, input_tokens from agent_runs
      where purpose = 'pre_match' and idempotency_key like ${`%${fixture.id}:${team}`}`;
    expect(run!.status).toBe("succeeded");
    expect(run!.prompt.lookups).toHaveLength(2);
    expect(run!.prompt.followUp).toBe(calls[1]!.prompt);
    expect(run!.input_tokens).toBeGreaterThan(Math.ceil(calls[0]!.prompt.length / 4));
  });

  it("a manager that asks for nothing decides in one call", async () => {
    const { llm, calls } = asking([]);
    const team = fixture.away_team_id;
    expect((await runPreMatch({ db: t.db, llm }, fixture.id, team)).status).toBe("deployed");
    expect(calls).toHaveLength(1);
    const [run] = await t.db`select prompt from agent_runs
      where purpose = 'pre_match' and idempotency_key like ${`%${fixture.id}:${team}`}`;
    expect(run!.prompt.lookups).toBeUndefined();
  });

  it("without budget for the follow-up, the draft decision stands", async () => {
    const [other] = await t.db<{ id: string; home_team_id: string }[]>`
      select id, home_team_id from fixtures where season_id = ${seasonId} and round = 3 and id <> ${fixture.id} limit 1`;
    let reservations = 0;
    const gate: ComputeGate = {
      reserve: async () => ++reservations === 1,
      settle: async () => {},
      release: async () => {},
    };
    const { llm, calls } = asking([{ tool: "player_stats", club: null }]);
    const out = await runPreMatch({ db: t.db, llm, gate }, other!.id, other!.home_team_id);
    expect(out.status).toBe("deployed");
    expect(calls).toHaveLength(1);
    const [run] = await t.db`select prompt, output from agent_runs
      where purpose = 'pre_match' and idempotency_key like ${`%${other!.id}:${other!.home_team_id}`}`;
    expect(run!.prompt.lookupsSkipped).toMatch(/budget/);
    expect(run!.output.lookups).toBeUndefined();
    expect((await latestValidRevision(t.db, other!.home_team_id, seasonId))!.fixtureId).toBe(other!.id);
  });
});
