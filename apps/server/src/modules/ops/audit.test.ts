import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import type { ManagerFacts } from "../agents/prompts.ts";
import { managerRoundHook, seedManagers } from "../agents/service.ts";
import { rolloverSeason } from "../league/rollover.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { advanceSeason, createSeason, seedTeams } from "../league/service.ts";
import { ruleText } from "../rules/text.ts";
import { auditPrompts, checkPrompt, roundsMentioned } from "./audit.ts";
import { classifyFailure, watchRuns } from "./watch.ts";

const MODEL = "claude-opus-5-5";

const facts = (memory: ManagerFacts["manager"]["memory"], round = 3) =>
  ({
    manager: { name: "M", persona: "", philosophy: "", memory },
    fixture: { round, venue: "home", opponent: "Rival" },
    finances: { balance: 0, payrollPerRound: 100, roundsToPay: 5, remainingPayroll: 500, headroom: -500 },
  }) as unknown as ManagerFacts;
const season = { name: "Season 2", rounds: 18, insolvencyRule: "insolvency/2" };
const ok = { season, otherClubs: ["Bluefield United"], page: { perRound: 100, remaining: 500 } };
const withRule = (s = "") => `${s}\n${ruleText("insolvency", "insolvency/2")}`;

describe("prompt audit checks", () => {
  it("finds round numbers in memory", () => {
    expect(roundsMentioned("Lesson after R23: press. Since round 7 we lead; 2-3-1")).toEqual([23, 7]);
  });

  it("flags last season's memory presented as this season's, and passes it once labelled", () => {
    const stale = { summary: "Top after R38 with Bluefield United behind", notes: ["Lesson after R23: keep it"] };
    expect(checkPrompt(facts(stale), withRule(), ok).map((i) => i.check)).toEqual(["memory-round", "memory-club"]);
    expect(checkPrompt(facts({ ...stale, from: { season: "Season 1", round: 38 } }), withRule(), ok)).toEqual([]);
    // This season's own lessons, and a note about the coming round, are fine.
    expect(
      checkPrompt(facts({ summary: "", notes: ["Lesson after R2: x", "R3 rival presses"] }), withRule(), ok),
    ).toEqual([]);
  });

  it("flags rule text that isn't the season's, and money the finance page disagrees with", () => {
    const m = facts({ summary: "", notes: [] });
    const wrong = `${ruleText("insolvency", "insolvency/1")}`;
    expect(checkPrompt(m, wrong, ok).map((i) => i.detail)).toEqual([
      "prompt lacks the text for insolvency/2",
      "prompt describes insolvency/1; the season runs insolvency/2",
    ]);
    expect(checkPrompt(m, withRule(), { ...ok, page: { perRound: 90, remaining: 450 } })[0]!.check).toBe("money");
    expect(
      checkPrompt(m, withRule(), { ...ok, season: { ...season, insolvencyRule: "insolvency/7" } })[0]!.detail,
    ).toMatch(/no manager-facing text for insolvency rule insolvency\/7/);
  });

  it("classifies run failures, billing first", () => {
    expect(classifyFailure("400 Your credit balance is too low to access the Anthropic API")).toBe("billing");
    expect(classifyFailure("HTTP 402: insufficient_quota")).toBe("billing");
    expect(classifyFailure("429 rate limit")).toBe("rate-limit");
    expect(classifyFailure("proposal rejected: starters must be 5")).toBe("bad-answer");
    expect(classifyFailure("socket hang up")).toBe("other");
  });
});

describe("season rollover rehearsal: the new season's first prompts pass the audit", () => {
  let t: TestDatabase;
  let s1: string;
  let s2: string;

  async function play(seasonId: string, rounds = 99) {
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
    for (let i = 0; i < 60; i++) {
      const [open] = await t.db<{ round: number | null }[]>`
        select min(round)::int as round from fixtures where season_id = ${seasonId} and status <> 'completed'`;
      if (open?.round != null && open.round > rounds) break;
      const a = await advanceSeason(t.db, seasonId, { beforeRound: hook });
      if (a.state === "completed") break;
      await worker.drain();
    }
  }

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    ({ seasonId: s1 } = await createSeason(t.db, {
      slug: "season-1",
      name: "Season 1",
      seed: 20261125,
      budgetPerTeamMicroUsd: 1_000_000,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      startsAt: new Date("2026-11-15T12:00:00Z"),
      roundIntervalMinutes: 240,
      playersPerTeam: 7,
    }));
    await seedManagers(t.db, s1, MODEL);
    await play(s1);
    const slug = await rolloverSeason(t.db, { managerModel: MODEL, editorialModel: MODEL, clubs: 4 });
    s2 = (await t.db<{ id: string }[]>`select id from seasons where slug = ${slug!}`)[0]!.id;
  }, 600_000);
  afterAll(async () => {
    await t.drop();
  });

  it("every club's first prompt of the new season passes", async () => {
    const memories = await t.db<{ notes: string[] }[]>`select memory->'notes' as notes from manager_agents`;
    expect(memories.some((m) => m.notes.some((n) => /Lesson after R\d+/.test(n)))).toBe(true);
    const a = await auditPrompts(t.db, { seasonId: s2 });
    expect(a.checked).toBe(4);
    expect(a.issues).toEqual([]);
  });

  it("and the audit would have caught last season's memory shown as this season's", async () => {
    // Without the post-match runs that date it, the memory can't be labelled as Season 1's.
    await t.db`update agent_runs set status = 'failed' where purpose = 'post_match' and season_id = ${s1}`;
    try {
      const a = await auditPrompts(t.db, { seasonId: s2 });
      expect(a.issues.some((i) => i.check === "memory-round")).toBe(true);
    } finally {
      await t.db`update agent_runs set status = 'succeeded' where purpose = 'post_match' and season_id = ${s1} and error is null`;
    }
  });

  it("the watch raises an alert when runs fail for billing", async () => {
    expect((await watchRuns(t.db)).alerts).toEqual([]);
    const [m] = await t.db<{ id: string }[]>`select id from manager_agents limit 1`;
    await t.db`
      insert into agent_runs (agent_kind, agent_id, purpose, season_id, idempotency_key, status, error, finished_at)
      values ('manager', ${m!.id}, 'transfer', ${s2}, 'watch-test', 'failed', 'billing: 402 insufficient credits', now())`;
    const w = await watchRuns(t.db);
    expect(w.failures[0]).toMatchObject({ class: "billing", purpose: "transfer", runs: 1 });
    expect(w.alerts[0]).toMatch(/failed for billing/);
  });
});
