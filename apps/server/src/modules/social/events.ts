/**
 * Story events (story/1): what the record shows after a round, read deterministically. Only events
 * with a recorded basis are found; the reason behind a selection is never guessed.
 *
 * - left-out: a club's leading scorer this season (at least MIN_GOALS league goals before the round)
 *   didn't start, while fit and still at the club. An injured player isn't "left out": the reason is
 *   known.
 * - returned / stayed-out: the next match of a player with an open selection story.
 */
import type { Db } from "@autosoccer/db";

/** Goals are scarce (about one a match), so one clear goal ahead of everyone else at the club counts. */
export const MIN_GOALS = 1;

interface Side {
  teamId: string;
  starters: Array<{ playerId: string; name: string; position: string }>;
}

export interface RoundMatch {
  fixtureId: string;
  matchId: string;
  round: number;
  completedAt: Date;
  home: Side & { score: number };
  away: Side & { score: number };
  events: Array<{ type: string; scorerId?: string; ownGoal?: boolean; side?: "home" | "away" }>;
}

export interface StoryEvent {
  id: string;
  kind: "left-out" | "returned" | "stayed-out";
  fixtureId: string;
  matchId: string;
  teamId: string;
  playerId: string;
  detail: {
    player: string;
    team: string;
    opponent: string;
    opponentId: string;
    result: "W" | "D" | "L";
    goalsBefore: number;
    /** Goals in this match (returned only). */
    goals?: number;
    /** Starters who replaced them, compared with the club's previous match. */
    replacements: string[];
    storyId?: string;
  };
}

export async function roundMatches(db: Db, seasonId: string, round: number): Promise<RoundMatch[]> {
  const rows = await db<
    {
      fixture_id: string;
      match_id: string;
      completed_at: Date;
      request: { home: { starters: Side["starters"] }; away: { starters: Side["starters"] } };
      events: RoundMatch["events"];
      home_score: number;
      away_score: number;
      home_team_id: string;
      away_team_id: string;
    }[]
  >`
    select f.id as fixture_id, m.id as match_id, m.completed_at, m.request, m.events, m.home_score, m.away_score,
      f.home_team_id, f.away_team_id
    from fixtures f join matches m on m.fixture_id = f.id
    where f.season_id = ${seasonId} and f.round = ${round} and m.status = 'completed' order by f.id`;
  return rows.map((r) => ({
    fixtureId: r.fixture_id,
    matchId: r.match_id,
    round,
    completedAt: r.completed_at,
    home: { teamId: r.home_team_id, starters: r.request.home.starters, score: r.home_score },
    away: { teamId: r.away_team_id, starters: r.request.away.starters, score: r.away_score },
    events: r.events,
  }));
}

/** A club's clear leading league scorer before a round (own goals excluded), with their goals. */
async function leadingScorer(db: Db, seasonId: string, teamId: string, round: number) {
  const [row, second] = await db<{ player_id: string; goals: number }[]>`
    select (g->>'scorerId')::uuid as player_id, count(*)::int as goals
    from matches m join fixtures f on f.id = m.fixture_id cross join lateral jsonb_array_elements(m.events) g
    where f.season_id = ${seasonId} and f.round < ${round} and m.status = 'completed' and g->>'type' = 'goal'
      and g->>'scorerId' is not null and coalesce((g->>'ownGoal')::boolean, false) = false
      and (case when g->>'side' = 'away' then f.away_team_id else f.home_team_id end) = ${teamId}
    group by 1 order by goals desc, 1 limit 2`;
  // Only a clear leader: a tie for top scorer isn't "the leading scorer".
  return row && !(second && second.goals === row.goals) ? row : null;
}

/** The club's starters in its previous match this season. */
async function previousStarters(db: Db, seasonId: string, teamId: string, round: number): Promise<string[]> {
  const [m] = await db<{ request: { home: Side; away: Side }; home_team_id: string }[]>`
    select m.request, f.home_team_id from fixtures f join matches m on m.fixture_id = f.id
    where f.season_id = ${seasonId} and f.round < ${round} and m.status = 'completed'
      and ${teamId} in (f.home_team_id, f.away_team_id) order by f.round desc limit 1`;
  if (!m) return [];
  return (m.home_team_id === teamId ? m.request.home : m.request.away).starters.map((s) => s.playerId);
}

/** Finds (and records, once) the round's story events. */
export async function extractEvents(db: Db, seasonId: string, round: number): Promise<StoryEvent[]> {
  const out: StoryEvent[] = [];
  const names = await db<{ id: string; name: string }[]>`
    select t.id, t.name from teams t join season_teams st on st.team_id = t.id where st.season_id = ${seasonId}`;
  const club = new Map(names.map((n) => [n.id, n.name]));
  for (const m of await roundMatches(db, seasonId, round)) {
    for (const [side, other] of [
      ["home", "away"],
      ["away", "home"],
    ] as const) {
      const s = m[side];
      const o = m[other];
      const result: "W" | "D" | "L" = s.score > o.score ? "W" : s.score < o.score ? "L" : "D";
      const started = new Set(s.starters.map((p) => p.playerId));
      const prev = await previousStarters(db, seasonId, s.teamId, round);
      const replacements = s.starters.filter((p) => prev.length && !prev.includes(p.playerId)).map((p) => p.name);
      const base = { team: club.get(s.teamId) ?? "", opponent: club.get(o.teamId) ?? "", opponentId: o.teamId, result };

      // Open selection stories at this club: did the player come back?
      const open = await db<{ id: string; player_id: string; name: string }[]>`
        select s.id, s.player_id, p.name from stories s join players p on p.id = s.player_id
        where s.season_id = ${seasonId} and s.team_id = ${s.teamId} and s.kind = 'selection'
          and s.status in ('open', 'developing') and s.last_round < ${round}`;
      for (const st of open) {
        const back = started.has(st.player_id);
        const goals = m.events.filter((e) => e.type === "goal" && e.scorerId === st.player_id && !e.ownGoal).length;
        const before = (await leadingScorerGoals(db, seasonId, s.teamId, st.player_id, round)) ?? 0;
        out.push(
          await record(db, seasonId, round, m, s.teamId, st.player_id, back ? "returned" : "stayed-out", {
            ...base,
            player: st.name,
            goalsBefore: before,
            ...(back ? { goals } : {}),
            replacements,
            storyId: st.id,
          }),
        );
      }

      const top = await leadingScorer(db, seasonId, s.teamId, round);
      if (!top || top.goals < MIN_GOALS || started.has(top.player_id)) continue;
      // Left out means a change: they started the club's previous match. A player who hasn't been
      // starting for a while wasn't left out this week, and nothing on record says why.
      if (!prev.includes(top.player_id)) continue;
      if (open.some((st) => st.player_id === top.player_id)) continue; // already a story
      const [fit] = await db<{ name: string }[]>`
        select p.name from players p
        where p.id = ${top.player_id} and p.team_id = ${s.teamId} and p.retired_season_id is null
          and not exists (select 1 from player_injuries i where i.player_id = p.id and i.season_id = ${seasonId}
            and ${round} between i.out_from_round and i.out_until_round)
          and not exists (select 1 from lineup_changes c where c.fixture_id = ${m.fixtureId} and c.player_id = p.id)`;
      if (!fit) continue; // injured, absent or gone: the reason is on record, so there's no debate
      out.push(
        await record(db, seasonId, round, m, s.teamId, top.player_id, "left-out", {
          ...base,
          player: fit.name,
          goalsBefore: top.goals,
          replacements,
        }),
      );
    }
  }
  return out;
}

async function leadingScorerGoals(db: Db, seasonId: string, teamId: string, playerId: string, round: number) {
  const [r] = await db<{ goals: number }[]>`
    select count(*)::int as goals
    from matches m join fixtures f on f.id = m.fixture_id cross join lateral jsonb_array_elements(m.events) g
    where f.season_id = ${seasonId} and f.round < ${round} and m.status = 'completed' and g->>'type' = 'goal'
      and g->>'scorerId' = ${playerId} and coalesce((g->>'ownGoal')::boolean, false) = false
      and (case when g->>'side' = 'away' then f.away_team_id else f.home_team_id end) = ${teamId}`;
  return r?.goals ?? null;
}

async function record(
  db: Db,
  seasonId: string,
  round: number,
  m: RoundMatch,
  teamId: string,
  playerId: string,
  kind: StoryEvent["kind"],
  detail: StoryEvent["detail"],
): Promise<StoryEvent> {
  const key = `story/1:${kind}:${m.fixtureId}:${playerId}`;
  await db`insert into story_events (kind, season_id, round, fixture_id, team_id, player_id, detail, dedupe_key)
    values (${kind}, ${seasonId}, ${round}, ${m.fixtureId}, ${teamId}, ${playerId}, ${db.json(detail as never)}, ${key})
    on conflict (dedupe_key) do nothing`;
  const [row] = await db<{ id: string; detail: StoryEvent["detail"] }[]>`
    select id, detail from story_events where dedupe_key = ${key}`;
  return { id: row!.id, kind, fixtureId: m.fixtureId, matchId: m.matchId, teamId, playerId, detail: row!.detail };
}
