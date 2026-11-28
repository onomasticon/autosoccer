import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { seedManagers } from "../agents/service.ts";
import { createPhase2Season } from "../contracts/scheduler.ts";

import { openMarketWindow, signContract } from "../contracts/service.ts";
import { schedulerTick } from "../ops/scheduler.ts";
import { apply, leagueBySlug } from "./leagues.ts";
import { bringRecruitmentForward, bringRoundForward } from "./pace.ts";
import { SEED_TEAMS } from "./seed-data.ts";
import { seedTeams } from "./service.ts";

/** The calendar opens the preseason window a day after "now", and the season would take weeks. */
const NOW = new Date("2027-04-01T09:00:00Z");
const OPENS = new Date("2027-04-02T09:00:00Z");

describe("a season run as soon as ready (asap pace)", () => {
  let t: TestDatabase;
  let seasonId: string;
  let calendarEnd: Date;
  let finishedBy: Date | null = null;
  const firstKickoffs: Array<{ round: number; at: Date }> = [];

  beforeAll(async () => {
    t = await createTestDatabase();
    await apply(t.db, "create", { slug: "founders", confirm: "founders", name: "The Founders League" });
    const league = (await leagueBySlug(t.db, "founders"))!;
    await seedTeams(t.db);
    ({ seasonId } = await createPhase2Season(t.db, {
      leagueId: league.id,
      slug: "founders-season-1",
      name: "Season 1",
      seed: 7,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      opens: OPENS,
      budgetPerTeamMicroUsd: 1_000_000,
    }));
    await seedManagers(t.db, seasonId, "claude-opus-5-5");
    for (const team of await t.db<{ id: string }[]>`select id from teams order by slug`)
      for (const p of await t.db<{ id: string }[]>`select id from players where team_id = ${team.id}`)
        await signContract(t.db, {
          playerId: p.id,
          teamId: team.id,
          seasonId,
          wage: 600_000,
          years: 3,
          startsSeason: 1,
          via: "founding",
        });
    const [end] = await t.db<
      { at: Date }[]
    >`select max(scheduled_at) as at from fixtures where season_id = ${seasonId}`;
    calendarEnd = end!.at;
    await t.db`update seasons set asap_gap_minutes = 0 where id = ${seasonId}`;
    await apply(t.db, "activate", { slug: "founders", confirm: "founders" });
    const worker = createWorker({
      db: t.db,
      baseBackoffMs: 1,
      handlers: buildHandlers({
        db: t.db,
        store: new MemoryReplayStore(),
        llm: offlineManagerLlm("claude-opus-5-5"),
        halfDurationSec: 10,
      }),
    });
    // The scheduler as production runs it (respecting the schedule), with the clock moving a minute a tick.
    for (let i = 0; i < 300; i++) {
      const now = new Date(NOW.getTime() + i * 60_000);
      await schedulerTick(t.db, { respectSchedule: true, now });
      await worker.drain();
      const rounds = await t.db<{ round: number; at: Date }[]>`
        select round, min(scheduled_at) as at from fixtures where season_id = ${seasonId} and status <> 'scheduled' group by round`;
      for (const r of rounds) if (!firstKickoffs.some((k) => k.round === r.round)) firstKickoffs.push(r);
      const [s] = await t.db<{ status: string }[]>`select status from seasons where id = ${seasonId}`;
      if (s!.status === "completed") {
        finishedBy = now;
        break;
      }
    }
  }, 600_000);
  afterAll(async () => {
    await t.drop();
  });

  it("plays the whole season, windows included, long before its calendar end", async () => {
    expect(finishedBy).not.toBeNull();
    expect(finishedBy!.getTime()).toBeLessThan(OPENS.getTime());
    expect(calendarEnd.getTime() - finishedBy!.getTime()).toBeGreaterThan(5 * 24 * 3_600_000);
    const windows = await t.db`select kind, phase from market_windows where season_id = ${seasonId} order by kind`;
    expect(windows).toEqual([
      { kind: "midseason", phase: "closed" },
      { kind: "preseason", phase: "closed" },
    ]);
    const [n] = await t.db<{ n: number }[]>`
      select count(*)::int as n from fixtures where season_id = ${seasonId} and status = 'completed'`;
    expect(n!.n).toBe(12);
  });

  it("kept the published fixture list true: rounds in order, every one moved earlier together", async () => {
    const rounds = await t.db<{ round: number; at: Date }[]>`
      select round, min(scheduled_at) as at from fixtures where season_id = ${seasonId} group by round order by round`;
    for (let i = 1; i < rounds.length; i++) expect(rounds[i]!.at >= rounds[i - 1]!.at).toBe(true);
    expect(rounds.at(-1)!.at.getTime()).toBeLessThan(OPENS.getTime());
    // Pre-match decisions still ran before every round.
    const [pre] = await t.db<{ n: number }[]>`
      select count(distinct fixture_id)::int as n from agent_runs where season_id = ${seasonId} and purpose = 'pre_match'`;
    expect(pre!.n).toBe(12);
  });

  it("waits the gap after the last result, and never moves a kickoff later", async () => {
    const t2 = await createTestDatabase();
    try {
      await apply(t2.db, "create", { slug: "x", confirm: "x", name: "X" });
      const l = (await leagueBySlug(t2.db, "x"))!;
      await seedTeams(t2.db);
      const { seasonId: s } = await createPhase2Season(t2.db, {
        leagueId: l.id,
        slug: "x-season-1",
        name: "Season 1",
        seed: 1,
        teamSlugs: SEED_TEAMS.map((x) => x.slug),
        opens: OPENS,
        budgetPerTeamMicroUsd: 0,
      });
      await t2.db`update market_windows set phase = 'closed', closed_at = now() where season_id = ${s}`;
      const kick = async () =>
        (
          await t2.db<{ at: Date }[]>`select min(scheduled_at) as at from fixtures where season_id = ${s} and round = 1`
        )[0]!.at;
      const before = await kick();
      // Calendar pace: nothing moves.
      await bringRoundForward(t2.db, s, 1, NOW);
      expect(await kick()).toEqual(before);
      await t2.db`update seasons set asap_gap_minutes = 20 where id = ${s}`;
      await bringRoundForward(t2.db, s, 1, NOW);
      expect(await kick()).toEqual(NOW);
      // Recruitment: once a round has settled, the next opens now and the one after keeps its length.
      const H = 3_600_000;
      for (let r = 1; r <= 3; r++)
        await openMarketWindow(
          t2.db,
          s,
          "recruitment",
          new Date(OPENS.getTime() + (r - 1) * 4 * H),
          new Date(OPENS.getTime() + r * 4 * H),
          r,
        );
      await t2.db`update market_windows set phase = 'closed', closed_at = now() where season_id = ${s} and kind = 'recruitment' and round = 1`;
      await bringRecruitmentForward(t2.db, s, NOW);
      const rec = await t2.db<{ round: number; opens_at: Date; deadline: Date }[]>`
        select round, opens_at, deadline from market_windows where season_id = ${s} and kind = 'recruitment' and round > 1 order by round`;
      expect(rec.map((w) => [w.round, w.opens_at, w.deadline])).toEqual([
        [2, NOW, new Date(NOW.getTime() + 4 * H)],
        [3, new Date(NOW.getTime() + 4 * H), new Date(NOW.getTime() + 8 * H)],
      ]);
      // Never later: a clock past the kickoff changes nothing.
      await bringRoundForward(t2.db, s, 1, new Date(NOW.getTime() + 3_600_000));
      expect(await kick()).toEqual(NOW);
    } finally {
      await t2.drop();
    }
  });
});
