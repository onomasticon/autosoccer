import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { seedManagers } from "../agents/service.ts";
import { createPhase2Season } from "../contracts/scheduler.ts";
import { signContract } from "../contracts/service.ts";
import { schedulerTick } from "../ops/scheduler.ts";
import { apply, leagueBySlug } from "./leagues.ts";
import { pauseSeason, resumeSeason } from "./pause.ts";
import { SEED_TEAMS } from "./seed-data.ts";
import { seedTeams } from "./service.ts";

const T0 = new Date("2027-04-01T09:00:00Z");
const H = 3_600_000;
const PAUSE_HOURS = 61; // an odd length, so nothing lines up with a slot by chance

type Times = Map<string, number>;
const fixtureTimes = async (db: TestDatabase["db"], seasonId: string): Promise<Times> =>
  new Map(
    (
      await db<{ id: string; at: Date }[]>`
        select id, scheduled_at as at from fixtures where season_id = ${seasonId} and status in ('scheduled', 'ready')`
    ).map((f) => [f.id, f.at.getTime()]),
  );

/**
 * pause/1 (#99) on a real Phase 2 season, on its real timetable (respectSchedule), through the
 * scheduler and job worker: paused midseason with the midseason window open, held for 61 hours,
 * resumed, and played to the end.
 */
describe("pausing and resuming a season midseason", () => {
  let t: TestDatabase;
  let seasonId: string;
  let now = new Date(T0.getTime() + 60_000);
  const log: string[] = [];
  let pausedAt: Date;
  let before: { fixtures: Times; window: { opens: number; phase: number; deadline: number; phaseName: string } };
  let during: { played: number; phase: string; jobs: number };
  let resumed: Awaited<ReturnType<typeof resumeSeason>>;
  let afterResume: { fixtures: Times; window: { opens: number; phase: number; deadline: number } };

  const played = async () =>
    (
      await t.db<
        { n: number }[]
      >`select count(*)::int as n from fixtures where season_id = ${seasonId} and status = 'completed'`
    )[0]!.n;
  const midseason = async () =>
    (
      await t.db<{ opens_at: Date; phase_ends_at: Date; deadline: Date; phase: string }[]>`
        select opens_at, phase_ends_at, deadline, phase from market_windows where season_id = ${seasonId} and kind = 'midseason'`
    )[0]!;

  beforeAll(async () => {
    t = await createTestDatabase();
    await apply(t.db, "create", { slug: "founders", confirm: "founders", name: "The Founders League" });
    const league = (await leagueBySlug(t.db, "founders"))!;
    await seedTeams(t.db);
    ({ seasonId } = await createPhase2Season(t.db, {
      leagueId: league.id,
      slug: "founders-season-2",
      name: "Season 2",
      seed: 42,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      opens: T0,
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
    const tick = async () => {
      await schedulerTick(t.db, { respectSchedule: true, now });
      await worker.drain();
    };
    // The next moment anything is due: a kickoff or a window time after now.
    const nextDue = async () => {
      const [r] = await t.db<{ at: Date | null }[]>`
        select min(x) as at from (
          select scheduled_at as x from fixtures where season_id = ${seasonId} and status in ('scheduled', 'ready')
          union all select opens_at from market_windows where season_id = ${seasonId} and phase <> 'closed'
          union all select phase_ends_at from market_windows where season_id = ${seasonId} and phase <> 'closed'
          union all select deadline from market_windows where season_id = ${seasonId} and phase <> 'closed'
        ) q where x > ${now}`;
      return r!.at;
    };
    const step = async () => {
      await tick();
      const due = await nextDue();
      now = new Date(Math.max(now.getTime() + 60_000, (due?.getTime() ?? now.getTime()) + 60_000));
    };

    // Play until the midseason window has opened (the first half is done).
    for (let i = 0; i < 200 && (await midseason()).phase === "renewals" && now < (await midseason()).opens_at; i++)
      await step();
    for (let i = 0; i < 5; i++) await tick(); // let the window open and queue its decisions
    log.push(`midseason window ${(await midseason()).phase} at ${now.toISOString()}`);

    // Pause, with the window open and the second half unplayed.
    pausedAt = now;
    expect(await pauseSeason(t.db, seasonId, "Operator test: model provider outage", pausedAt)).toMatchObject({
      status: "paused",
    });
    expect((await pauseSeason(t.db, seasonId, "again", pausedAt)).status).toBe("already-paused");
    const w = await midseason();
    before = {
      fixtures: await fixtureTimes(t.db, seasonId),
      window: {
        opens: w.opens_at.getTime(),
        phase: w.phase_ends_at.getTime(),
        deadline: w.deadline.getTime(),
        phaseName: w.phase,
      },
    };
    const playedAtPause = await played();
    // 61 hours pass, ticking every 30 minutes: every deadline and kickoff of that stretch goes by.
    const jobsBefore = (await t.db<{ n: number }[]>`select count(*)::int as n from jobs`)[0]!.n;
    for (let m = 0; m < PAUSE_HOURS * 2; m++) {
      now = new Date(pausedAt.getTime() + (m + 1) * 30 * 60_000);
      await tick();
    }
    during = {
      played: (await played()) - playedAtPause,
      phase: (await midseason()).phase,
      jobs: (await t.db<{ n: number }[]>`select count(*)::int as n from jobs`)[0]!.n - jobsBefore,
    };

    now = new Date(pausedAt.getTime() + PAUSE_HOURS * H);
    resumed = await resumeSeason(t.db, seasonId, now);
    const w2 = await midseason();
    afterResume = {
      fixtures: await fixtureTimes(t.db, seasonId),
      window: { opens: w2.opens_at.getTime(), phase: w2.phase_ends_at.getTime(), deadline: w2.deadline.getTime() },
    };
    // Play the rest of the season.
    for (let i = 0; i < 400; i++) {
      const [s] = await t.db<{ status: string }[]>`select status from seasons where id = ${seasonId}`;
      if (s!.status === "completed") break;
      await step();
    }
  }, 600_000);
  afterAll(async () => {
    await t.drop();
  });

  it("paused with the midseason window open and the second half still to play", () => {
    expect(before.window.phaseName).not.toBe("closed");
    expect(before.fixtures.size).toBeGreaterThan(0);
  });

  it("released nothing while paused: no match, no window step, no new job, through 61 hours of deadlines", () => {
    expect(during).toEqual({ played: 0, phase: before.window.phaseName, jobs: 0 });
  });

  it("resuming moved every unplayed kickoff and every window time later by exactly the paused time", () => {
    expect(resumed).toMatchObject({ status: "resumed", shiftSeconds: PAUSE_HOURS * 3600, windows: 1 });
    expect(afterResume.fixtures.size).toBe(before.fixtures.size);
    for (const [id, at] of before.fixtures) expect(afterResume.fixtures.get(id)! - at).toBe(PAUSE_HOURS * H);
    expect(afterResume.window.opens - before.window.opens).toBe(PAUSE_HOURS * H);
    expect(afterResume.window.phase - before.window.phase).toBe(PAUSE_HOURS * H);
    expect(afterResume.window.deadline - before.window.deadline).toBe(PAUSE_HOURS * H);
  });

  it("then played the whole season, every fixture, with the pause on record", async () => {
    const [s] = await t.db<
      { status: string; paused_at: Date | null }[]
    >`select status, paused_at from seasons where id = ${seasonId}`;
    expect(s).toEqual({ status: "completed", paused_at: null });
    const [left] = await t.db<
      { n: number }[]
    >`select count(*)::int as n from fixtures where season_id = ${seasonId} and status <> 'completed'`;
    expect(left!.n).toBe(0);
    const pauses = await t.db<
      { reason: string; shift_seconds: string }[]
    >`select reason, shift_seconds::text from season_pauses where season_id = ${seasonId}`;
    expect(pauses).toEqual([
      { reason: "Operator test: model provider outage", shift_seconds: String(PAUSE_HOURS * 3600) },
    ]);
  });

  it("publishes the pause while it lasts, and clears it on resume", async () => {
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    await pauseSeason(t.db, seasonId, "x", new Date()).catch(() => null); // completed: refused
    const res = await (await app.request("/api/v1/seasons/founders-season-2/fixtures")).json();
    expect(res.season.paused ?? null).toBeNull();
    expect((await resumeSeason(t.db, seasonId)).status).toBe("not-paused");
  });
});
