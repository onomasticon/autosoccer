/** Read-model queries shared by the league API routes (and later the editorial facts). */
import {
  type FixtureView,
  type Forfeit,
  type RecordsResponse,
  type ScorerRow,
  type Season,
  type SeasonSummary,
  type StandingRow,
  type Team,
  type TeamSize,
  type TitleRace,
  toTeamSize,
  type Withdrawal,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { withdrawals } from "../insolvency/check.ts";
import { teamsAsOf } from "../insolvency/takeover.ts";
import { type FixtureRow, toFixtureView } from "../mappers.ts";
import { leagueOrDefault } from "./leagues.ts";
import { titleRace } from "./race.ts";
import { seasonStandings } from "./service.ts";

export interface SeasonRow {
  id: string;
  slug: string;
  name: string;
  status: Season["status"];
  seed: number;
  sim_version: string;
  players_per_team: number;
  budget_per_team_micro_usd: number;
  starts_at: Date | null;
  completed_at: Date | null;
  ended_after_round?: number | null;
  planned_rounds?: number | null;
  paused_at?: Date | null;
  paused_reason?: string | null;
}
export const toSeason = (r: SeasonRow): Season => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  status: r.status,
  seed: r.seed,
  simVersion: r.sim_version,
  playersPerTeam: toTeamSize(r.players_per_team),
  budgetPerTeamMicroUsd: r.budget_per_team_micro_usd,
  startsAt: r.starts_at?.toISOString() ?? null,
  completedAt: r.completed_at?.toISOString() ?? null,
  endedEarly:
    r.ended_after_round != null && r.planned_rounds != null
      ? { afterRound: r.ended_after_round, plannedRounds: r.planned_rounds }
      : null,
  paused: r.paused_at ? { since: r.paused_at.toISOString(), reason: r.paused_reason ?? "" } : null,
});

/** Players per side in a season (5 for every season before 7-a-side). */
export async function seasonTeamSize(db: Db, seasonId: string): Promise<TeamSize> {
  const [s] = await db<{ players_per_team: number }[]>`select players_per_team from seasons where id = ${seasonId}`;
  return toTeamSize(s?.players_per_team);
}

/**
 * Top scorers for a season, or across all seasons (seasonId null). Own goals don't count. The club
 * shown is the one the goals were scored for (the side in the match): across all seasons, the club
 * of the player's latest goal, so a transfer never moves past goals to the new club.
 */
export async function scorers(
  db: Db,
  seasonId: string | null,
  limit = 10,
  opts: { leagueId?: string | null; division?: number | null } = {},
): Promise<ScorerRow[]> {
  const leagueId = opts.leagueId ?? null;
  const division = opts.division ?? null;
  const rows = await db<{ player_id: string; name: string; team_id: string; goals: number; matches: number }[]>`
    with done as (
      select m.*, f.home_team_id, f.away_team_id, f.round from matches m join fixtures f on f.id = m.fixture_id
      where m.status = 'completed' and (${seasonId}::uuid is null or f.season_id = ${seasonId}::uuid)
        and (${leagueId}::uuid is null or f.season_id in (select id from seasons where league_id = ${leagueId}::uuid))
        -- A division's goals: matches played in it that season (divisions/1), whichever division the club is in now.
        and (${division}::int is null or exists (select 1 from season_teams st
          where st.season_id = f.season_id and st.team_id = f.home_team_id and st.division = ${division}::int))
    ), goals as (
      select (g->>'scorerId')::uuid as player_id, count(*)::int as goals,
        (array_agg(case when g->>'side' = 'away' then done.away_team_id else done.home_team_id end
          order by done.completed_at desc))[1] as team_id
      from done cross join lateral jsonb_array_elements(done.events) g
      where g->>'type' = 'goal' and coalesce((g->>'ownGoal')::boolean, false) = false and g->>'scorerId' is not null
      group by 1
    ), apps as (
      select (s->>'playerId')::uuid as player_id, count(*)::int as matches
      from done cross join lateral jsonb_array_elements((done.request->'home'->'starters') || (done.request->'away'->'starters')) s
      group by 1
    )
    select g.player_id, p.name, g.team_id, g.goals, coalesce(a.matches, 0)::int as matches
    from goals g join players p on p.id = g.player_id left join apps a on a.player_id = g.player_id
    order by g.goals desc, a.matches asc nulls last, p.name limit ${limit}`;
  const teams = await teamsAsOf(db, seasonId);
  let rank = 0;
  return rows.map((r, i) => {
    if (i === 0 || r.goals !== rows[i - 1]!.goals) rank = i + 1;
    return {
      rank,
      playerId: r.player_id,
      name: r.name,
      team: teams.get(r.team_id)!,
      goals: r.goals,
      matches: r.matches,
    };
  });
}

/** League records from completed seasons only (a record can't be set halfway through a season). */
export async function leagueRecords(db: Db, leagueId?: string): Promise<RecordsResponse> {
  const seasons = await db<{ id: string; slug: string; name: string }[]>`
    select id, slug, name from seasons where status = 'completed' and league_id = ${await leagueOrDefault(db, leagueId)}
    order by starts_at nulls last, created_at`;
  const out: RecordsResponse = { mostPoints: [], perfectSeasons: [], mostGoalsInSeason: [], biggestWin: [] };
  const best = <T>(list: T[], key: (x: T) => number) => {
    const top = Math.max(...list.map(key));
    return Number.isFinite(top) ? list.filter((x) => key(x) === top) : [];
  };
  const points: RecordsResponse["mostPoints"] = [];
  const scorersBySeason: RecordsResponse["mostGoalsInSeason"] = [];
  const wins: RecordsResponse["biggestWin"] = [];
  for (const s of seasons) {
    const ref = { slug: s.slug, name: s.name };
    const teams = await teamsAsOf(db, s.id);
    const { rows } = await standingRows(db, s.id);
    for (const r of rows) {
      points.push({ season: ref, team: r.team, points: r.points, played: r.played });
      if (r.played > 0 && r.won === r.played) out.perfectSeasons.push({ season: ref, team: r.team, won: r.won });
    }
    for (const sc of await scorers(db, s.id, 3))
      scorersBySeason.push({ season: ref, name: sc.name, team: sc.team, goals: sc.goals });
    const ms = await db<
      {
        id: string;
        round: number;
        home_team_id: string;
        away_team_id: string;
        home_score: number;
        away_score: number;
      }[]
    >`select m.id, f.round, f.home_team_id, f.away_team_id, m.home_score, m.away_score
      from matches m join fixtures f on f.id = m.fixture_id where f.season_id = ${s.id} and m.status = 'completed'`;
    for (const m of ms) {
      const margin = Math.abs(m.home_score - m.away_score);
      if (!margin) continue;
      const homeWon = m.home_score > m.away_score;
      wins.push({
        season: ref,
        round: m.round,
        matchId: m.id,
        winner: teams.get(homeWon ? m.home_team_id : m.away_team_id)!,
        loser: teams.get(homeWon ? m.away_team_id : m.home_team_id)!,
        score: `${m.home_score}–${m.away_score}`,
        margin,
      });
    }
  }
  out.mostPoints = best(points, (x) => x.points);
  out.mostGoalsInSeason = best(scorersBySeason, (x) => x.goals);
  out.biggestWin = best(wins, (x) => x.margin);
  return out;
}

/** The roll of honour: every non-draft season, newest first, from the official record. */
export async function seasonSummaries(db: Db, leagueId?: string): Promise<SeasonSummary[]> {
  const seasons = await db<SeasonRow[]>`
    select * from seasons where status <> 'draft' and league_id = ${await leagueOrDefault(db, leagueId)}
    order by starts_at desc nulls last, created_at desc`;
  const out: SeasonSummary[] = [];
  for (const s of seasons) {
    const { rows, afterRound } = await standingRows(db, s.id);
    const [r] = await db<
      { n: number }[]
    >`select coalesce(max(round), 0)::int as n from fixtures where season_id = ${s.id}`;
    const goals = await db<{ scorer_id: string; team_id: string; name: string; goals: number }[]>`
      select g->>'scorerId' as scorer_id,
        case when g->>'side' = 'away' then f.away_team_id else f.home_team_id end as team_id, p.name, count(*)::int as goals
      from matches m join fixtures f on f.id = m.fixture_id
        cross join lateral jsonb_array_elements(m.events) g
        join players p on p.id = (g->>'scorerId')::uuid
      where f.season_id = ${s.id} and m.status = 'completed' and g->>'type' = 'goal'
        and coalesce((g->>'ownGoal')::boolean, false) = false and g->>'scorerId' is not null
      group by 1, 2, 3 order by goals desc, p.name`;
    const [tot] = await db<{ matches: number; goals: number }[]>`
      select count(*)::int as matches, coalesce(sum(m.home_score + m.away_score), 0)::int as goals
      from matches m join fixtures f on f.id = m.fixture_id where f.season_id = ${s.id} and m.status = 'completed'`;
    const teams = await seasonTeams(db, s.id);
    const best = goals[0]?.goals ?? 0;
    const played = rows.some((x) => x.played > 0);
    out.push({
      season: toSeason(s),
      roundsPlayed: afterRound,
      rounds: r!.n,
      leader: played ? (rows[0] ?? null) : null,
      runnerUp: played ? (rows[1] ?? null) : null,
      margin: played && rows[1] ? rows[0]!.points - rows[1].points : null,
      topScorers: goals
        .filter((g) => g.goals === best && teams.has(g.team_id))
        .map((g) => ({ playerId: g.scorer_id, name: g.name, team: teams.get(g.team_id)!, goals: g.goals })),
      goalsPerMatch: tot!.matches ? Math.round((tot!.goals / tot!.matches) * 100) / 100 : 0,
      decidedAfterRound: played ? await decidedAfterRound(db, s.id, afterRound) : null,
    });
  }
  return out;
}

/**
 * The season the site shows: the default league's active one, else its most recently
 * started/created (a league that is still being founded never takes over the homepage).
 */
export async function currentSeason(db: Db, leagueId?: string): Promise<SeasonRow | null> {
  const [row] = await db<SeasonRow[]>`
    select * from seasons where status <> 'draft' and league_id = ${await leagueOrDefault(db, leagueId)}
    order by (status = 'active') desc, starts_at desc nulls last, created_at desc limit 1`;
  return row ?? null;
}

export async function seasonBySlug(db: Db, slug: string): Promise<SeasonRow | null> {
  const [row] = await db<SeasonRow[]>`select * from seasons where slug = ${slug}`;
  return row ?? null;
}

/** A season's clubs, as they were known that season (a club renamed after a takeover keeps its old name there). */
export async function seasonTeams(db: Db, seasonId: string): Promise<Map<string, Team>> {
  const ids = new Set(
    (await db<{ team_id: string }[]>`select team_id from season_teams where season_id = ${seasonId}`).map(
      (r) => r.team_id,
    ),
  );
  const all = await teamsAsOf(db, seasonId);
  return new Map([...all].filter(([id]) => ids.has(id)).sort((a, b) => a[1].name.localeCompare(b[1].name)));
}

/** Each club's division in a divided season (empty when the season isn't divided). */
export async function seasonDivisions(db: Db, seasonId: string): Promise<Map<string, number>> {
  const rows = await db<{ team_id: string; division: number }[]>`
    select team_id, division from season_teams where season_id = ${seasonId} and division is not null`;
  return new Map(rows.map((r) => [r.team_id, r.division]));
}

/** Clubs declared bankrupt in a season, in the order they withdrew. */
export async function seasonWithdrawals(db: Db, seasonId: string): Promise<Withdrawal[]> {
  const teams = await seasonTeams(db, seasonId);
  const rows = await db<{ team_id: string; effective_round: number; reason: string; declared_at: Date }[]>`
    select team_id, effective_round, reason, declared_at from club_withdrawals where season_id = ${seasonId}
    order by effective_round, declared_at, team_id`;
  return rows.map((r) => ({
    team: teams.get(r.team_id)!,
    round: r.effective_round,
    reason: r.reason,
    declaredAt: r.declared_at.toISOString(),
  }));
}

/** A fixture's forfeit, once a club in it has withdrawn by its round (resolved or still to come). */
export function forfeitOf(
  f: { round: number; home_team_id: string; away_team_id: string },
  gone: Map<string, number>,
): Forfeit | null {
  const out = [f.home_team_id, f.away_team_id].filter((t) => (gone.get(t) ?? Number.POSITIVE_INFINITY) <= f.round);
  if (!out.length) return null;
  if (out.length === 2) return { kind: "void", awardedTo: null, withdrawn: out };
  return { kind: "walkover", awardedTo: out[0] === f.home_team_id ? f.away_team_id : f.home_team_id, withdrawn: out };
}

export async function fixtureViews(db: Db, seasonId: string, teamId?: string): Promise<FixtureView[]> {
  const teams = await seasonTeams(db, seasonId);
  const gone = await withdrawals(db, seasonId);
  const rows = await db<FixtureRow[]>`
    select f.*, m.id as match_id, m.home_score, m.away_score
    from fixtures f left join matches m on m.fixture_id = f.id
    where f.season_id = ${seasonId}
      and (${teamId ?? null}::uuid is null or ${teamId ?? null}::uuid in (f.home_team_id, f.away_team_id))
    order by f.round, f.scheduled_at, f.id`;
  const division = await seasonDivisions(db, seasonId);
  return rows.map((r) => ({
    ...toFixtureView(r, teams),
    forfeit: forfeitOf(r, gone),
    ...(division.size ? { division: division.get(r.home_team_id) ?? null } : {}),
  }));
}

/** The title race after `afterRound`: remaining fixtures are the ones in later rounds. */
export async function seasonRace(
  db: Db,
  seasonId: string,
  rows: StandingRow[],
  afterRound: number,
): Promise<TitleRace> {
  const left = await db<{ team_id: string; n: number }[]>`
    select t.team_id, count(*)::int as n from fixtures f
      cross join lateral (values (f.home_team_id), (f.away_team_id)) as t(team_id)
    where f.season_id = ${seasonId} and f.round > ${afterRound} group by 1`;
  const [r] = await db<
    { n: number }[]
  >`select coalesce(max(round), 0)::int as n from fixtures where season_id = ${seasonId}`;
  // A withdrawn club can't win the title (and is already placed last). In a divided season the race
  // is the first row's division's (the top division's, given the whole table).
  const division = rows[0]?.division ?? null;
  const race = titleRace({
    rows: rows
      .filter((x) => !x.withdrawn && (x.division ?? null) === division)
      .map((x) => ({ teamId: x.team.id, points: x.points })),
    remaining: new Map(left.map((l) => [l.team_id, l.n])),
  });
  const team = new Map(rows.map((x) => [x.team.id, x.team]));
  return {
    roundsLeft: Math.max(0, r!.n - afterRound),
    contenders: race.contenders.map((id) => team.get(id)!),
    clinched: race.clinched ? team.get(race.clinched)! : null,
  };
}

/** First round after which the title was settled, or null. */
export async function decidedAfterRound(db: Db, seasonId: string, upTo: number): Promise<number | null> {
  for (let round = 1; round <= upTo; round++) {
    const { rows } = await standingRows(db, seasonId, { throughRound: round });
    if ((await seasonRace(db, seasonId, rows, round)).clinched) return round;
  }
  return null;
}

export async function standingRows(
  db: Db,
  seasonId: string,
  opts: { throughRound?: number } = {},
): Promise<{ rows: StandingRow[]; afterRound: number }> {
  const teams = await seasonTeams(db, seasonId);
  const { rows, afterRound } = await seasonStandings(db, seasonId, opts);
  return {
    afterRound,
    rows: rows.map(({ team, withdrawnFrom, division, ...r }) => ({
      ...r,
      ...(division === null ? {} : { division }),
      team: teams.get(team)!,
      withdrawn: withdrawnFrom === null ? null : { round: withdrawnFrom },
    })),
  };
}
