import {
  ScorersResponse,
  SeasonListResponse,
  SeasonResponse,
  StandingsResponse,
  TeamDetailResponse,
} from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import { type FixtureCtx, type ManagerRow, managerFacts } from "../agents/facts.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { raceFact, standingFacts } from "../editorial/facts.ts";
import { newsStory } from "../editorial/news.ts";
import { prizeFor, rulesFor } from "../finance/rules.ts";
import { startInaugural, tickInaugural } from "../founding/inaugural.ts";
import { offlineFounder } from "../founding/offline.ts";
import { REGISTRY } from "../models/registry.ts";
import { schedulerTick } from "../ops/scheduler.ts";
import { DEFAULT_CALENDAR, seasonCalendar } from "./calendar.ts";
import { type DivideResult, divideSeason, divisionName, divisionTables, nextDivisions } from "./divisions.ts";
import { apply, leagueBySlug } from "./leagues.ts";
import { standingRows } from "./read.ts";
import { rebrand } from "./rebrand.ts";

describe("divisions/1: the pieces", () => {
  it("swaps the bottom of each division with the top of the one below", () => {
    const t = [
      ["a1", "a2", "a3", "a4", "a5", "a6"],
      ["b1", "b2", "b3", "b4", "b5", "b6"],
      ["c1", "c2", "c3", "c4", "c5", "c6"],
    ];
    expect(nextDivisions(t, 2)).toEqual([
      ["a1", "a2", "a3", "a4", "b1", "b2"],
      ["a5", "a6", "b3", "b4", "c1", "c2"],
      ["b5", "b6", "c3", "c4", "c5", "c6"],
    ]);
    expect(() => nextDivisions([["a", "b", "c", "d"], t[1]!], 2)).toThrow(/more than 4 clubs/);
  });

  it("draws one double round robin per division on the same rounds, top division first", () => {
    const d1 = Array.from({ length: 10 }, (_, i) => `a${i}`);
    const d2 = Array.from({ length: 10 }, (_, i) => `b${i}`);
    const cal = seasonCalendar([d1, d2], new Date("2026-11-29T09:53:00Z"), {
      ...DEFAULT_CALENDAR,
      foundingDays: 0,
      clubs: 20,
      slotHoursUtc: [20],
    });
    expect(cal.rounds).toHaveLength(18);
    for (const r of cal.rounds) {
      expect(r.fixtures).toHaveLength(10);
      // Top division in the first wave, never a fixture across divisions.
      expect(r.fixtures.slice(0, 5).every((f) => f.home.startsWith("a") && f.away.startsWith("a"))).toBe(true);
      expect(r.fixtures.slice(5).every((f) => f.home.startsWith("b") && f.away.startsWith("b"))).toBe(true);
    }
    // One round a day at 20:00 UTC: round 1 on 2 December, the midseason window after round 9.
    expect(cal.rounds[0]!.firstKickoff.toISOString()).toBe("2026-12-02T20:00:00.000Z");
    expect(cal.rounds[1]!.firstKickoff.toISOString()).toBe("2026-12-03T20:00:00.000Z");
    expect(cal.windows.find((w) => w.kind === "midseason")!.opens.toISOString()).toBe("2026-12-10T20:30:00.000Z");
    expect(cal.rounds[17]!.firstKickoff.toISOString()).toBe("2026-12-20T20:00:00.000Z");
    expect(() => seasonCalendar([d1, d2.slice(0, 8)], new Date(), { ...DEFAULT_CALENDAR, clubs: 18 })).toThrow(
      /same size/,
    );
  });

  it("pays prizes by place across divisions", () => {
    // 2 divisions of 4: Division Two's winner is 5th overall, below Division One's last club.
    const r = rulesFor("finance/3", 6, 8);
    expect(r.prize).toHaveLength(8);
    expect(prizeFor(4, r)).toBeGreaterThan(prizeFor(5, r));
    expect(divisionName(2)).toBe("Division Two");
  });
});

const T0 = new Date("2027-06-01T09:00:00Z");
const MODELS = REGISTRY.filter((m) => m.status !== "reserve")
  .slice(0, 8)
  .map((m) => m.slug);
type Season = { id: string; slug: string; status: string };

describe("divisions/1: a league divided from its second season", () => {
  let t: TestDatabase;
  let leagueId: string;
  let s1: Season;
  let s2: Season;
  let s3: Season | undefined;
  let dry: DivideResult;
  let divided: DivideResult;
  let s1Table: string[] = [];
  let s2Tables: string[][] = [];
  let again = "";
  let failedRun = "";

  beforeAll(async () => {
    t = await createTestDatabase();
    const db = t.db;
    await apply(db, "create", { slug: "relay", confirm: "relay", name: "The Relay League" });
    leagueId = (await leagueBySlug(db, "relay"))!.id;
    await startInaugural(db, "relay", {
      opens: T0,
      seed: 41,
      models: MODELS,
      budgetPerTeamMicroUsd: 1_000_000,
      firstPreseasonHours: 12,
    });
    const worker = createWorker({
      db,
      baseBackoffMs: 1,
      handlers: buildHandlers({
        db,
        store: new MemoryReplayStore(),
        llm: offlineManagerLlm("claude-opus-5-5"),
        llmFor: (m) => offlineManagerLlm(m),
        founderLlmFor: () => offlineFounder(),
        halfDurationSec: 10,
      }),
    });
    const seasons = () =>
      db<Season[]>`select id, slug, status from seasons where league_id = ${leagueId} order by created_at`;
    let now = new Date(T0.getTime() + 60_000);
    let activated = false;
    for (let i = 0; i < 600; i++) {
      await schedulerTick(db, { respectSchedule: false, now });
      await worker.drain();
      if (!activated) {
        const [tick] = await tickInaugural(db, { now });
        if (tick?.state === "ready") {
          await apply(db, "activate", { slug: "relay", confirm: "relay" });
          activated = true;
          await db`update seasons set asap_gap_minutes = 20 where league_id = ${leagueId}`;
        }
      }
      const all = await seasons();
      s1 = all[0]!;
      if (all[1] && !s2) {
        s2 = all[1];
        // Divided before its first round, by season 1's final table.
        s1Table = (await standingRows(db, s1.id)).rows.map((r) => r.team.slug);
        const input = { league: "relay", season: s2.slug, by: s1.slug, promoted: 1, now };
        // A preview that failed before the split (a provider error) doesn't block it.
        const [mgr] = await db<{ id: string }[]>`select id from manager_agents limit 1`;
        const [fx] = await db<{ id: string }[]>`select id from fixtures where season_id = ${s2.id} limit 1`;
        failedRun = (
          await db<{ id: string }[]>`
            insert into agent_runs (agent_kind, agent_id, season_id, fixture_id, purpose, status, idempotency_key, error)
            values ('editorial', ${mgr!.id}, ${s2.id}, ${fx!.id}, 'article', 'failed', ${`divide-test-${fx!.id}`}, 'credit')
            returning id`
        )[0]!.id;
        dry = await divideSeason(db, { ...input, dryRun: true });
        divided = await divideSeason(db, input);
        again = await divideSeason(db, input).then(
          () => "divided again",
          (e: Error) => e.message,
        );
      }
      if (s2) s2 = (await db<Season[]>`select id, slug, status from seasons where id = ${s2.id}`)[0]!;
      if (s2?.status === "completed" && !s2Tables.length) s2Tables = (await divisionTables(db, s2.id)) ?? [];
      s3 = all[2];
      if (s3) break;
      now = new Date(now.getTime() + 12 * 3_600_000);
    }
  }, 900_000);
  afterAll(async () => {
    await t.drop();
  });

  it("splits the clubs by last season's table and redraws the calendar for the divisions", async () => {
    expect(dry.applied).toBe(false);
    expect(divided).toMatchObject({ applied: true, rounds: 6, fixtures: 24, promoted: 1 });
    expect(divided.divisions.map((d) => d.teams)).toEqual([s1Table.slice(0, 4), s1Table.slice(4)]);
    expect(divided.divisions.map((d) => d.name)).toEqual(["Division One", "Division Two"]);
    expect(divided.midseason?.effectiveRound).toBe(4);
    const cross = await t.db`
      select 1 from fixtures f join season_teams h on h.season_id = f.season_id and h.team_id = f.home_team_id
      join season_teams a on a.season_id = f.season_id and a.team_id = f.away_team_id
      where f.season_id = ${s2.id} and h.division <> a.division`;
    expect(cross).toHaveLength(0);
    // The failed run on a redrawn fixture stays on record, without its fixture.
    const [run] = await t.db`select fixture_id, season_id from agent_runs where id = ${failedRun}`;
    expect(run).toMatchObject({ fixture_id: null, season_id: s2.id });
    const [w] =
      await t.db`select effective_round from market_windows where season_id = ${s2.id} and kind = 'midseason'`;
    expect(w!.effective_round).toBe(4);
  });

  it("announces the split in the league news, from the record", async () => {
    const story = await newsStory(t.db, { topic: "league", seasonId: s2.id });
    expect(story!.priority).toBe(90);
    const by = new Map(story!.facts.map((f) => [f.id, f.statement]));
    const lead = `news:league:${s2.id}`;
    expect(by.get(lead)).toBe("The league splits into 2 divisions of 4 clubs from Season 2");
    expect(by.get(`${lead}:division:1`)).toMatch(/^Division One is .+: the clubs who finished 1st to 4th in Season 1$/);
    expect(by.get(`${lead}:division:2`)).toMatch(/finished 5th to 8th in Season 1$/);
    expect(by.get(`${lead}:promotion`)).toBe(
      "At the end of each season the bottom 1 clubs of Division One are relegated to Division Two, and the top 1 of Division Two are promoted in their place",
    );
    expect(by.get(`${lead}:rounds`)).toMatch(/6 rounds, down from 14/);
    // Only the first divided season announces a split.
    const next = await newsStory(t.db, { topic: "league", seasonId: s3!.id });
    expect(next?.facts.some((f) => f.id.includes(":division:")) ?? false).toBe(false);
  });

  it("refuses to divide a season twice, or one that is under way", async () => {
    expect(again).toMatch(/already divided/);
    await expect(divideSeason(t.db, { league: "relay", season: s2.slug, by: s1.slug, promoted: 1 })).rejects.toThrow(
      /is completed/,
    );
  });

  it("plays the divided season to the end, with a table, race and winner per division", async () => {
    expect(s2.status).toBe("completed");
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const body = StandingsResponse.parse(await (await app.request(`/api/v1/seasons/${s2.slug}/standings`)).json());
    expect(body.rows.map((r) => [r.division, r.position])).toEqual([
      [1, 1],
      [1, 2],
      [1, 3],
      [1, 4],
      [2, 1],
      [2, 2],
      [2, 3],
      [2, 4],
    ]);
    expect(body.divisions!.map((d) => [d.name, d.promoted, d.relegated])).toEqual([
      ["Division One", 0, 1],
      ["Division Two", 1, 0],
    ]);
    expect(body.race.clinched!.id).toBe(body.rows[0]!.team.id);
    expect(body.divisions![1]!.race.clinched!.id).toBe(body.rows[4]!.team.id);

    // Division Two's winner isn't the champion, but did win its division.
    const winner2 = body.rows[4]!.team;
    const team = TeamDetailResponse.parse(await (await app.request(`/api/v1/teams/${winner2.slug}`)).json());
    expect(team.history.find((h) => h.season.slug === s2.slug)).toMatchObject({
      position: 1,
      division: 2,
      champion: false,
      divisionWinner: true,
    });

    // Prizes by place across divisions: Division Two's winner earns less than Division One's last club.
    const prize = async (teamId: string) => {
      const [p] = await t.db<{ amount: string; memo: string }[]>`
        select amount::text, memo from club_ledger where season_id = ${s2.id} and team_id = ${teamId} and kind = 'prize'`;
      return p!;
    };
    const last1 = await prize(body.rows[3]!.team.id);
    const first2 = await prize(winner2.id);
    expect(Number(last1.amount)).toBeGreaterThan(Number(first2.amount));
    expect(first2.memo).toMatch(/^Finishing 1st in Division Two/);

    // Facts name the division, one race per division.
    const facts = await standingFacts(t.db, s2.id, 6);
    expect(facts.find((f) => f.id.endsWith(winner2.slug))!.statement).toMatch(/are 1st in Division Two/);
    const races = await raceFact(t.db, s2.id, 6);
    expect(races.map((f) => f.statement)).toEqual([
      expect.stringMatching(/won the title \(Division One\)/),
      expect.stringMatching(/won Division Two/),
    ]);
  });

  it("promotes and relegates at the rollover", async () => {
    expect(s3).toBeDefined();
    const [d1, d2] = s2Tables;
    const next = await t.db<{ team_id: string; division: number }[]>`
      select team_id, division from season_teams where season_id = ${s3!.id}`;
    const div = new Map(next.map((r) => [r.team_id, r.division]));
    expect(div.get(d2![0]!)).toBe(1); // promoted
    expect(div.get(d1![3]!)).toBe(2); // relegated
    expect(d1!.slice(0, 3).every((id) => div.get(id) === 1)).toBe(true);
    expect(d2!.slice(1).every((id) => div.get(id) === 2)).toBe(true);
    await apply(t.db, "set-default", { slug: "relay", confirm: "relay" });
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const cur = SeasonResponse.parse(await (await app.request("/api/v1/seasons/current")).json());
    expect(cur.season.slug).toBe(s3!.slug);
    expect(cur.divisions!.map((d) => [d.name, d.teams.length])).toEqual([
      ["Division One", 4],
      ["Division Two", 4],
    ]);
    // A manager sees its own division's table, and what's at stake in it.
    const [f] = await t.db<FixtureCtx[]>`
      select id, season_id, round, home_team_id, away_team_id from fixtures where season_id = ${s3!.id} order by round, id limit 1`;
    const [m] = await t.db<ManagerRow[]>`select * from manager_agents where team_id = ${f!.home_team_id}`;
    const facts = await managerFacts(t.db, f!, f!.home_team_id, m!, { includeRound: false });
    expect(facts.table).toHaveLength(4);
    const d = div.get(f!.home_team_id)!;
    expect(facts.division).toEqual({ name: divisionName(d), promoted: d === 2 ? 1 : 0, relegated: d === 1 ? 1 : 0 });
  });

  it("the champions story, read after a rename, names the club as it was and as it is now", async () => {
    const { rows } = await standingRows(t.db, s2.id);
    const champ = rows[0]!.team;
    await rebrand(t.db, { league: "relay", team: champ.slug, name: "Renamed FC", shortName: "RNF", memo: "test" });
    const story = await newsStory(t.db, { topic: "champions", seasonId: s2.id });
    const by = new Map(story!.facts.map((f) => [f.id, f.statement]));
    expect(by.get(`news:champions:${s2.id}`)).toMatch(
      new RegExp(`^${champ.name} \\(now Renamed FC\\) are the Season 2 champions`),
    );
    expect(by.get(`news:champions:${s2.id}:renamed`)).toBe(
      `Since Season 2, 1 club has taken a new name: ${champ.name} are now Renamed FC`,
    );
  });

  it("filters all-time scorers, records and seasons by league, and scorers by division", async () => {
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const get = async (path: string) => (await app.request(`/api/v1${path}`)).json();
    const all = ScorersResponse.parse(await get("/scorers?league=relay"));
    const two = ScorersResponse.parse(await get("/scorers?league=relay&division=2"));
    expect(all.items.length).toBeGreaterThan(0);
    // Each division's scorers only count goals in that division's matches (a short test match can have none).
    const [goals] = await t.db<{ n: number }[]>`
      select count(*)::int as n from matches m join fixtures f on f.id = m.fixture_id
      join season_teams st on st.season_id = f.season_id and st.team_id = f.home_team_id and st.division = 2
      cross join lateral jsonb_array_elements(m.events) g
      where m.status = 'completed' and g->>'type' = 'goal' and coalesce((g->>'ownGoal')::boolean, false) = false`;
    expect(two.items.reduce((n, x) => n + x.goals, 0)).toBeLessThanOrEqual(goals!.n);
    if (goals!.n > 0) expect(two.items.length).toBeGreaterThan(0);
    // Division Two's goals are a part of each player's league goals.
    const total = new Map(all.items.map((x) => [x.playerId, x.goals]));
    for (const x of two.items) if (total.has(x.playerId)) expect(x.goals).toBeLessThanOrEqual(total.get(x.playerId)!);
    expect((await app.request("/api/v1/scorers?league=nowhere")).status).toBe(404);
    const seasons = SeasonListResponse.parse(await get("/seasons?league=relay"));
    expect(seasons.items.map((x) => x.season.slug)).toContain(s2.slug);
    expect((await app.request("/api/v1/records?league=relay")).status).toBe(200);
  });
});
