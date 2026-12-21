/**
 * The facts a round show may use (show/1), frozen at its editorial cutoff: the round's fixtures in
 * kickoff order with their verified moments, the table before and after, form and history from
 * before the round, and the confirmed schedule that follows. Nothing after the cutoff is read.
 */
import { gunzipSync } from "node:zlib";
import { buildHighlights, type Moment, type OfficialEvent, type ShowTeam } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import { computeStandings, type Result, type Standing } from "../league/standings.ts";

export interface FixtureFacts {
  fixtureId: string;
  matchId: string | null;
  scheduledAt: Date;
  home: ShowTeam;
  away: ShowTeam;
  score: { home: number; away: number } | null;
  /** walkover or void: completed without a match. */
  outcome: "walkover" | "void" | null;
  walkoverTo: "home" | "away" | null;
  goals: Array<{
    tick: number;
    side: "home" | "away";
    scorer: string | null;
    scorerId: string | null;
    ownGoal: boolean;
    score: { home: number; away: number };
  }>;
  /** Verified moments (goals confirmed by the replay; fast keeper catches), or null with no replay. */
  moments: Moment[] | null;
  tickRate: number;
  finalTick: number;
  notes: string[];
  /** Before the round. */
  before: { home: Standing | null; away: Standing | null };
  form: { home: string; away: string };
  /** The last league meeting before this round. */
  lastMeeting: {
    season: string;
    round: number;
    home: string;
    away: string;
    score: { home: number; away: number };
  } | null;
}

export interface RoundFacts {
  league: { id: string; slug: string; name: string };
  season: { id: string; slug: string; name: string; status: string };
  round: number;
  rounds: number;
  /** The round's last result. */
  finishedAt: Date;
  /** Nothing after this is known. */
  cutoff: Date;
  fixtures: FixtureFacts[];
  tableBefore: Standing[];
  tableAfter: Standing[];
  teams: Map<string, ShowTeam>;
  /** Confirmed fixtures after the round (the next round, or the next season's opener). */
  next: {
    round: number | null;
    seasonName: string | null;
    rows: Array<{ fixtureId: string; home: ShowTeam; away: ShowTeam; scheduledAt: Date }>;
  };
  /** Did the next round kick off before the cutoff? (No predictions for it, then.) */
  nextStarted: boolean;
  /** The season ended with this round. */
  finale: boolean;
}

export function replayLog(bytes: Uint8Array) {
  const json = JSON.parse(gunzipSync(bytes).toString("utf8")) as {
    finalTick: number;
    config: { tickRate: number };
    events?: Array<{ tick: number; event: { type: string; [k: string]: unknown } }>;
  };
  return { finalTick: json.finalTick, tickRate: json.config.tickRate, events: json.events ?? [] };
}

/** The latest completed round of the league's latest season with results (looking back a season). */
export async function latestCompletedRound(
  db: Db,
  leagueId: string,
): Promise<{ seasonId: string; round: number } | null> {
  const [r] = await db<{ season_id: string; round: number }[]>`
    select f.season_id, f.round from fixtures f join seasons s on s.id = f.season_id
    where s.league_id = ${leagueId} and s.status in ('active', 'completed')
    group by s.created_at, f.season_id, f.round
    having bool_and(f.status = 'completed')
    order by s.created_at desc, f.round desc limit 1`;
  return r ? { seasonId: r.season_id, round: r.round } : null;
}

/** Completed rounds of a season, in order. */
export async function completedRounds(db: Db, seasonId: string): Promise<number[]> {
  const rows = await db<{ round: number }[]>`
    select round from fixtures where season_id = ${seasonId} group by round having bool_and(status = 'completed') order by round`;
  return rows.map((r) => r.round);
}

export async function roundFacts(
  db: Db,
  store: ReplayStore | null,
  seasonId: string,
  round: number,
  now = new Date(),
): Promise<RoundFacts> {
  const [s] = await db<
    {
      id: string;
      slug: string;
      name: string;
      status: string;
      league_id: string;
      league_slug: string;
      league_name: string;
      created_at: Date;
    }[]
  >`
    select s.id, s.slug, s.name, s.status, s.league_id, l.slug as league_slug, l.name as league_name, s.created_at
    from seasons s join leagues l on l.id = s.league_id where s.id = ${seasonId}`;
  if (!s) throw new Error(`season ${seasonId} not found`);
  const teamRows = await db<
    {
      id: string;
      slug: string;
      name: string;
      short_name: string;
      primary_color: string;
      secondary_color: string;
      crest: ShowTeam["crest"];
    }[]
  >`
    select t.id, t.slug, t.name, t.short_name, t.primary_color, t.secondary_color, t.crest
    from teams t where t.id in (
      select home_team_id from fixtures where season_id = ${seasonId}
      union select away_team_id from fixtures where season_id = ${seasonId})`;
  const teams = new Map<string, ShowTeam>(
    teamRows.map((t) => [
      t.id,
      {
        id: t.id,
        slug: t.slug,
        name: t.name,
        shortName: t.short_name,
        colors: { primary: t.primary_color, secondary: t.secondary_color },
        crest: t.crest,
      },
    ]),
  );
  const fixtures = await db<
    {
      id: string;
      round: number;
      scheduled_at: Date;
      home_team_id: string;
      away_team_id: string;
      status: string;
      outcome: "walkover" | "void" | null;
      walkover_team_id: string | null;
      match_id: string | null;
      home_score: number | null;
      away_score: number | null;
      events: OfficialEvent[] | null;
      completed_at: Date | null;
      uri: string | null;
    }[]
  >`
    select f.id, f.round, f.scheduled_at, f.home_team_id, f.away_team_id, f.status, f.outcome, f.walkover_team_id,
      m.id as match_id, m.home_score, m.away_score, m.events, m.completed_at, ra.uri
    from fixtures f left join matches m on m.fixture_id = f.id and m.status = 'completed'
    left join replay_artifacts ra on ra.match_id = m.id
    where f.season_id = ${seasonId} order by f.round, f.scheduled_at, f.id`;
  const ofRound = fixtures.filter((f) => f.round === round);
  if (!ofRound.length || ofRound.some((f) => f.status !== "completed"))
    throw new Error(`round ${round} isn't complete`);
  const finishedAt = new Date(Math.max(...ofRound.map((f) => (f.completed_at ?? f.scheduled_at).getTime())));
  const later = fixtures.filter((f) => f.round > round);
  // The next round began at its kickoff, or earlier if any of it was played ahead of schedule (a
  // catch-up): nothing from it is known at the cutoff.
  const nextKick = later.length
    ? new Date(
        Math.min(
          ...later.map((f) =>
            Math.min(f.scheduled_at.getTime(), f.completed_at?.getTime() ?? Number.POSITIVE_INFINITY),
          ),
        ),
      )
    : null;
  const cutoff = nextKick && nextKick < now ? new Date(Math.max(finishedAt.getTime(), nextKick.getTime() - 1000)) : now;
  const nextStarted = !!nextKick && nextKick <= now;

  const players = new Map(
    (
      await db<{ id: string; name: string }[]>`
        select p.id, p.name from players p where p.team_id in ${db([...teams.keys()])}`
    ).map((p) => [p.id, p.name]),
  );
  const named = async (ids: string[]) => {
    const missing = ids.filter((i) => !players.has(i));
    if (missing.length)
      for (const p of await db<{ id: string; name: string }[]>`select id, name from players where id in ${db(missing)}`)
        players.set(p.id, p.name);
  };

  const resultOf = (f: (typeof fixtures)[number]): Result | null =>
    f.status === "completed" && f.outcome === "void"
      ? { home: f.home_team_id, away: f.away_team_id, homeGoals: 0, awayGoals: 0, round: f.round, walkover: "void" }
      : f.status === "completed"
        ? f.outcome === "walkover"
          ? {
              home: f.home_team_id,
              away: f.away_team_id,
              homeGoals: 0,
              awayGoals: 0,
              round: f.round,
              walkover: f.walkover_team_id === f.home_team_id ? "home" : "away",
            }
          : f.home_score !== null && f.away_score !== null
            ? {
                home: f.home_team_id,
                away: f.away_team_id,
                homeGoals: f.home_score,
                awayGoals: f.away_score,
                round: f.round,
              }
            : null
        : null;
  const ids = [...teams.keys()];
  const nameOf = (t: string) => teams.get(t)?.name ?? t;
  const before = fixtures
    .filter((f) => f.round < round)
    .map(resultOf)
    .filter((r): r is Result => !!r);
  const through = fixtures
    .filter((f) => f.round <= round)
    .map(resultOf)
    .filter((r): r is Result => !!r);
  const tableBefore = computeStandings(ids, before, nameOf);
  const tableAfter = computeStandings(ids, through, nameOf);
  const form = (team: string) =>
    before
      .filter((r) => r.home === team || r.away === team)
      .slice(-3)
      .map((r) => {
        const us = r.home === team ? r.homeGoals : r.awayGoals;
        const them = r.home === team ? r.awayGoals : r.homeGoals;
        return us > them ? "W" : us < them ? "L" : "D";
      })
      .join("");

  const out: FixtureFacts[] = [];
  for (const f of ofRound) {
    const home = teams.get(f.home_team_id)!;
    const away = teams.get(f.away_team_id)!;
    const events = (f.events ?? []) as OfficialEvent[];
    const goalsRaw = events.filter((e): e is Extract<OfficialEvent, { type: "goal" }> => e.type === "goal");
    await named(goalsRaw.map((g) => g.scorerId).filter((x): x is string => !!x));
    const notes: string[] = [];
    let moments: Moment[] | null = null;
    let tickRate = 30;
    let finalTick = 0;
    if (f.match_id && f.uri && store) {
      try {
        const log = replayLog(await store.get(f.uri));
        tickRate = log.tickRate;
        finalTick = log.finalTick;
        const h = buildHighlights(events, log);
        moments = h.moments;
        notes.push(...h.notes);
      } catch (e) {
        notes.push(`The replay for ${home.name} v ${away.name} couldn't be read (${(e as Error).message}).`);
      }
    } else if (f.match_id) notes.push(`No replay file is on record for ${home.name} v ${away.name}.`);
    const [meet] = await db<{ season: string; round: number; home: string; away: string; hs: number; as: number }[]>`
      select s2.name as season, f2.round, f2.home_team_id as home, f2.away_team_id as away, m2.home_score as hs, m2.away_score as as
      from fixtures f2 join matches m2 on m2.fixture_id = f2.id and m2.status = 'completed' join seasons s2 on s2.id = f2.season_id
      where s2.league_id = ${s.league_id} and f2.id <> ${f.id}
        -- Strictly earlier in the league's calendar (by season and round, not by clock: matches can
        -- be played ahead of their scheduled kickoff, in catch-ups and demos).
        and (s2.created_at < ${s.created_at} or (f2.season_id = ${seasonId} and f2.round < ${round}))
        and ((f2.home_team_id = ${f.home_team_id} and f2.away_team_id = ${f.away_team_id})
          or (f2.home_team_id = ${f.away_team_id} and f2.away_team_id = ${f.home_team_id}))
      order by s2.created_at desc, f2.round desc limit 1`;
    out.push({
      fixtureId: f.id,
      matchId: f.match_id,
      scheduledAt: f.scheduled_at,
      home,
      away,
      score: f.outcome
        ? null
        : f.home_score !== null && f.away_score !== null
          ? { home: f.home_score, away: f.away_score }
          : null,
      outcome: f.outcome,
      walkoverTo: f.outcome === "walkover" ? (f.walkover_team_id === f.home_team_id ? "home" : "away") : null,
      goals: goalsRaw.map((g) => ({
        tick: g.tick,
        side: g.side,
        scorer: g.scorerId ? (players.get(g.scorerId) ?? null) : null,
        scorerId: g.scorerId,
        ownGoal: g.ownGoal,
        score: g.score,
      })),
      moments,
      tickRate,
      finalTick,
      notes,
      before: {
        home: tableBefore.find((r) => r.team === f.home_team_id) ?? null,
        away: tableBefore.find((r) => r.team === f.away_team_id) ?? null,
      },
      form: { home: form(f.home_team_id), away: form(f.away_team_id) },
      lastMeeting: meet
        ? {
            season: meet.season,
            round: meet.round,
            home: nameOf(meet.home),
            away: nameOf(meet.away),
            score: { home: meet.hs, away: meet.as },
          }
        : null,
    });
  }

  // What follows: the next round of this season, or the next season's opener once it's scheduled.
  const nextRound = later.length ? Math.min(...later.map((f) => f.round)) : null;
  let next: RoundFacts["next"] = {
    round: nextRound,
    seasonName: s.name,
    rows: later
      .filter((f) => f.round === nextRound)
      .map((f) => ({
        fixtureId: f.id,
        home: teams.get(f.home_team_id)!,
        away: teams.get(f.away_team_id)!,
        scheduledAt: f.scheduled_at,
      })),
  };
  if (nextRound === null) {
    const [ns] = await db<{ id: string; name: string }[]>`
      select id, name from seasons where league_id = ${s.league_id} and created_at > ${s.created_at} and created_at <= ${cutoff}
        and status in ('scheduled', 'active') order by created_at limit 1`;
    next = { round: null, seasonName: null, rows: [] };
    if (ns) {
      const rows = await db<
        { id: string; home_team_id: string; away_team_id: string; scheduled_at: Date; round: number }[]
      >`
        select f.id, f.home_team_id, f.away_team_id, f.scheduled_at, f.round from fixtures f
        where f.season_id = ${ns.id} and f.round = (select min(round) from fixtures where season_id = ${ns.id}) order by f.scheduled_at, f.id`;
      const more = rows.filter((r) => !teams.has(r.home_team_id) || !teams.has(r.away_team_id));
      if (more.length)
        for (const t of await db<typeof teamRows>`
          select id, slug, name, short_name, primary_color, secondary_color, crest from teams
          where id in ${db(more.flatMap((r) => [r.home_team_id, r.away_team_id]))}`)
          teams.set(t.id, {
            id: t.id,
            slug: t.slug,
            name: t.name,
            shortName: t.short_name,
            colors: { primary: t.primary_color, secondary: t.secondary_color },
            crest: t.crest,
          });
      next = {
        round: rows[0]?.round ?? null,
        seasonName: ns.name,
        rows: rows.map((r) => ({
          fixtureId: r.id,
          home: teams.get(r.home_team_id)!,
          away: teams.get(r.away_team_id)!,
          scheduledAt: r.scheduled_at,
        })),
      };
    }
  }
  return {
    league: { id: s.league_id, slug: s.league_slug, name: s.league_name },
    season: { id: s.id, slug: s.slug, name: s.name, status: s.status },
    round,
    rounds: Math.max(...fixtures.map((f) => f.round)),
    finishedAt,
    cutoff,
    fixtures: out,
    tableBefore,
    tableAfter,
    teams,
    next,
    nextStarted,
    finale: nextRound === null,
  };
}
