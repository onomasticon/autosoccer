import { SeasonOpportunitiesResponse, TeamStrategyResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { ledgerGate } from "../ledger/service.ts";
import { runScenario } from "../social/scenario.ts";
import type { LlmClient, LlmRequest } from "./llm.ts";
import {
  MANAGEMENT_JOB,
  runManagement,
  runSeasonStrategy,
  STRATEGY_JOB,
  tickManagerOpportunities,
} from "./opportunities.ts";

/** A scripted manager: answers each task, and records what it was asked. */
function scripted(calls: string[], opts: { fail?: boolean } = {}): LlmClient {
  return {
    provider: "test",
    model: "claude-opus-5-5",
    async complete<T>(req: LlmRequest<T>) {
      calls.push(req.task);
      if (opts.fail) throw new Error("provider unavailable");
      const output =
        req.task === "manager.season_strategy"
          ? {
              headline: "Press high and keep the ball moving",
              plan: "Start on the front foot at home and stay compact away; trust the squad's pace.",
              priorities: ["Win the home games", "Keep the back line settled", "Rotate the reserves"],
            }
          : {
              action: calls.length % 2 ? "note" : "none",
              note: calls.length % 2 ? "Watch the right flank next time." : null,
            };
      return { output: output as T, provider: "test", model: "claude-opus-5-5", inputTokens: 2000, outputTokens: 300 };
    },
  };
}

describe("manager opportunities (#197): a season plan and daily management, inside the budget", () => {
  let t: TestDatabase;
  let seasonId: string;
  let teamId: string;
  const calls: string[] = [];
  beforeAll(async () => {
    t = await createTestDatabase();
    const r = await runScenario(t.db, { seed: 20270209, team: "Red Rock Rovers", bench: [], rounds: 0 });
    seasonId = r.seasonId;
    teamId = r.team.id;
    // One club's production budget ($10 a season); the preseason is open, round 1 is tomorrow.
    await t.db`update seasons set budget_per_team_micro_usd = 10000000 where id = ${seasonId}`;
    await t.db`update fixtures set scheduled_at = now() + interval '1 day' + (round * interval '1 day') where season_id = ${seasonId}`;
    await t.db`insert into market_windows (season_id, kind, rule, effective_round, opens_at, phase_ends_at, deadline)
      values (${seasonId}, 'preseason', 'transfer/2', 1, now() - interval '1 hour', now() + interval '1 hour', now() + interval '20 hours')`;
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("queues one strategy per club in the preseason, and today's management inside the window", async () => {
    const at14 = new Date();
    at14.setUTCHours(15, 0, 0, 0);
    const q = await tickManagerOpportunities(t.db, { now: at14 });
    const clubs = await t.db<
      { n: number }[]
    >`select count(*)::int as n from season_teams where season_id = ${seasonId}`;
    expect(q.filter((k) => k.startsWith(STRATEGY_JOB))).toHaveLength(clubs[0]!.n);
    expect(q.filter((k) => k.startsWith(MANAGEMENT_JOB))).toHaveLength(clubs[0]!.n);
    expect(await tickManagerOpportunities(t.db, { now: at14 })).toEqual([]);
    // Outside the window: no management.
    const at10 = new Date(at14);
    at10.setUTCHours(10);
    await t.db`delete from jobs where kind = ${MANAGEMENT_JOB}`;
    expect((await tickManagerOpportunities(t.db, { now: at10 })).filter((k) => k.startsWith(MANAGEMENT_JOB))).toEqual(
      [],
    );
  });

  it("writes the plan once, keeps it in memory, charges the club and shows it on the club page", async () => {
    const deps = { db: t.db, llm: scripted(calls), gate: ledgerGate(t.db) };
    const out = await runSeasonStrategy(deps, seasonId, teamId);
    expect(out).toEqual({ status: "planned", headline: "Press high and keep the ball moving" });
    expect(await runSeasonStrategy(deps, seasonId, teamId)).toEqual({ status: "already-done" });
    const [m] = await t.db<
      { memory: { notes: string[] } }[]
    >`select memory from manager_agents where team_id = ${teamId}`;
    expect(m!.memory.notes[0]).toMatch(/^Season plan \(.+\): Press high/);
    const [charge] = await t.db<{ n: number }[]>`
      select count(*)::int as n from compute_transactions c join agent_runs r on r.id = c.agent_run_id
      where r.purpose = 'season_strategy' and c.kind = 'charge' and c.team_id = ${teamId}`;
    expect(charge!.n).toBe(1);
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const [team] = await t.db<{ slug: string }[]>`select slug from teams where id = ${teamId}`;
    const res = TeamStrategyResponse.parse(await (await app.request(`/api/v1/teams/${team!.slug}/strategy`)).json());
    expect(res.strategy?.priorities).toHaveLength(3);
    expect(res.opportunities?.strategy).toBe("planned");
  });

  it("lets the manager do nothing, or keep a note, and never forces an action", async () => {
    const deps = { db: t.db, llm: scripted(calls), gate: ledgerGate(t.db) };
    const deadline = new Date(Date.now() + 3600_000).toISOString();
    const a = await runManagement(deps, { seasonId, teamId, date: "2027-01-01", deadline });
    const b = await runManagement(deps, { seasonId, teamId, date: "2027-01-02", deadline });
    expect([a.status, b.status].sort()).toEqual(["no-op", "noted"]);
    expect(await runManagement(deps, { seasonId, teamId, date: "2027-01-01", deadline })).toEqual({
      status: "already-done",
    });
    // A missed window does nothing, and costs nothing.
    const n = calls.length;
    const late = await runManagement(deps, {
      seasonId,
      teamId,
      date: "2027-01-03",
      deadline: new Date(Date.now() - 1000).toISOString(),
    });
    expect(late.status).toBe("missed");
    expect(calls.length).toBe(n);
  });

  it("an unavailable model changes nothing, and the budget for match decisions is never touched", async () => {
    const deadline = new Date(Date.now() + 3600_000).toISOString();
    const before = await t.db<{ memory: unknown }[]>`select memory from manager_agents where team_id = ${teamId}`;
    await expect(
      runManagement(
        { db: t.db, llm: scripted([], { fail: true }), gate: ledgerGate(t.db) },
        { seasonId, teamId, date: "2027-01-04", deadline },
      ),
    ).rejects.toThrow(/unavailable/);
    const after = await t.db<{ memory: unknown }[]>`select memory from manager_agents where team_id = ${teamId}`;
    expect(after).toEqual(before);
    // Spend the club down to just what its remaining match decisions need: management stands aside.
    await t.db`insert into compute_transactions (season_id, team_id, pool, kind, amount_micro_usd)
      select ${seasonId}, ${teamId}, 'team', 'charge', -(sum(amount_micro_usd) - 1000)
      from compute_transactions where season_id = ${seasonId} and team_id = ${teamId}`;
    const n = calls.length;
    const out = await runManagement(
      { db: t.db, llm: scripted(calls), gate: ledgerGate(t.db) },
      { seasonId, teamId, date: "2027-01-05", deadline },
    );
    expect(out.status).toBe("skipped-budget");
    expect(calls.length).toBe(n);
  });

  it("holds while the season is paused", async () => {
    await t.db`update seasons set paused_at = now() where id = ${seasonId}`;
    try {
      expect(await tickManagerOpportunities(t.db)).toEqual([]);
      const deps = { db: t.db, llm: scripted(calls), gate: ledgerGate(t.db) };
      expect(
        await runManagement(deps, {
          seasonId,
          teamId,
          date: "2027-01-06",
          deadline: new Date(Date.now() + 3600_000).toISOString(),
        }),
      ).toEqual({ status: "held" });
      await expect(runSeasonStrategy(deps, seasonId, teamId)).rejects.toThrow(/paused/);
    } finally {
      await t.db`update seasons set paused_at = null where id = ${seasonId}`;
    }
  });

  it("reports outcomes and costs per club and per model", async () => {
    const [s] = await t.db<{ slug: string }[]>`select slug from seasons where id = ${seasonId}`;
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const res = SeasonOpportunitiesResponse.parse(
      await (await app.request(`/api/v1/seasons/${s!.slug}/opportunities`)).json(),
    );
    const mine = res.clubs.find((c) => c.strategy === "planned")!;
    expect(mine.management).toMatchObject({ notes: 1, noOps: 1, skipped: 1 });
    expect(mine.costMicroUsd).toBeGreaterThan(0);
    expect(res.models.reduce((n, m) => n + m.costMicroUsd, 0)).toBe(res.clubs.reduce((n, c) => n + c.costMicroUsd, 0));
  });
});
