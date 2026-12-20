import {
  CharterResponse,
  FixturesResponse,
  LeagueDetailResponse,
  LeagueListResponse,
  PlayerCareersResponse,
  RecordsResponse,
  ScorersResponse,
  SeasonListResponse,
  SeasonResponse,
  StandingsResponse,
  TeamDetailResponse,
  TeamListResponse,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { Hono } from "hono";
import { personSlugForManager } from "../cast/read.ts";
import { clubVoices } from "../cast/voices.ts";
import { leagueFounding } from "../founding/public.ts";
import { charterOf } from "../founding/service.ts";
import { contractJson, notFound } from "../http.ts";
import { currentInjuries } from "../injuries/injuries.ts";
import { type PlayerRow, type RevisionRow, TEAMS, type TeamRow, toTeam } from "../mappers.ts";
import { completedDeals, type Deal, takeoverStories } from "../transfers/history.ts";
import { ratedPlayer, seasonRatings, teamCareers } from "./careers.ts";
import { divisionName, promotedIn } from "./divisions.ts";
import { leagueBySlug, publicLeagues } from "./leagues.ts";
import {
  currentSeason,
  fixtureViews,
  leagueRecords,
  scorers,
  seasonBySlug,
  seasonDivisions,
  seasonRace,
  seasonSummaries,
  seasonTeams,
  seasonWithdrawals,
  standingRows,
  toSeason,
} from "./read.ts";

export function leagueRoutes({ db }: { db: Db }) {
  const r = new Hono();

  /** The league a request names (?league=slug), else the default league; undefined when it names none that's public. */
  const leagueParam = async (slug: string | undefined): Promise<string | null | undefined> => {
    if (!slug) return null;
    const l = await leagueBySlug(db, slug);
    return l && l.status !== "draft" ? l.id : undefined;
  };

  r.get("/seasons", async (c) => {
    const league = await leagueParam(c.req.query("league"));
    if (league === undefined) return notFound(c, "League");
    return contractJson(c, SeasonListResponse, { items: await seasonSummaries(db, league ?? undefined) });
  });

  r.get("/teams/:team/charter", async (c) => {
    const charter = await charterOf(db, c.req.param("team"));
    if (!charter) return notFound(c, "Charter");
    return contractJson(c, CharterResponse, charter);
  });

  r.get("/leagues", async (c) => contractJson(c, LeagueListResponse, { items: await publicLeagues(db) }));

  r.get("/leagues/:league", async (c) => {
    const l = await leagueBySlug(db, c.req.param("league"));
    if (!l || l.status === "draft") return notFound(c, "League");
    const [league] = await publicLeagues(db, l.id);
    return contractJson(c, LeagueDetailResponse, {
      league: league!,
      seasons: await seasonSummaries(db, l.id),
      founding: await leagueFounding(db, l.id),
    });
  });

  r.get("/records", async (c) => {
    const league = await leagueParam(c.req.query("league"));
    if (league === undefined) return notFound(c, "League");
    return contractJson(c, RecordsResponse, await leagueRecords(db, league ?? undefined));
  });

  r.get("/scorers", async (c) => {
    const league = await leagueParam(c.req.query("league"));
    if (league === undefined) return notFound(c, "League");
    const d = Number(c.req.query("division"));
    const division = Number.isInteger(d) && d > 0 ? d : null;
    return contractJson(c, ScorersResponse, {
      season: null,
      items: await scorers(db, null, 10, { leagueId: league, division }),
    });
  });

  r.get("/seasons/:season/scorers", async (c) => {
    const s = await seasonBySlug(db, c.req.param("season"));
    if (!s) return notFound(c, "Season");
    return contractJson(c, ScorersResponse, { season: toSeason(s), items: await scorers(db, s.id, 10) });
  });

  r.get("/seasons/current", async (c) => {
    const s = await currentSeason(db);
    if (!s) return notFound(c, "Season");
    const teams = [...(await seasonTeams(db, s.id)).values()];
    const [rounds] = await db<
      { n: number }[]
    >`select coalesce(max(round), 0)::int as n from fixtures where season_id = ${s.id}`;
    const division = await seasonDivisions(db, s.id);
    const divisions = [...new Set(division.values())].sort().map((d) => ({
      division: d,
      name: divisionName(d),
      teams: teams.filter((t) => division.get(t.id) === d).map((t) => t.id),
    }));
    return contractJson(c, SeasonResponse, {
      season: toSeason(s),
      teams,
      rounds: rounds!.n,
      ...(divisions.length ? { divisions } : {}),
    });
  });

  r.get("/seasons/:season/standings", async (c) => {
    const s = await seasonBySlug(db, c.req.param("season"));
    if (!s) return notFound(c, "Season");
    const { rows, afterRound } = await standingRows(db, s.id);
    const race = await seasonRace(db, s.id, rows, afterRound);
    const withdrawals = await seasonWithdrawals(db, s.id);
    const numbers = [...new Set(rows.map((r) => r.division).filter((d): d is number => !!d))].sort();
    const promoted = numbers.length ? await promotedIn(db, s.id) : 0;
    const divisions = [];
    for (const d of numbers)
      divisions.push({
        division: d,
        name: divisionName(d),
        promoted: d > 1 ? promoted : 0,
        relegated: d < numbers.length ? promoted : 0,
        race: await seasonRace(
          db,
          s.id,
          rows.filter((r) => r.division === d),
          afterRound,
        ),
      });
    return contractJson(c, StandingsResponse, {
      season: toSeason(s),
      afterRound,
      rows,
      race,
      withdrawals,
      ...(divisions.length ? { divisions } : {}),
    });
  });

  r.get("/seasons/:season/fixtures", async (c) => {
    const s = await seasonBySlug(db, c.req.param("season"));
    if (!s) return notFound(c, "Season");
    const all = await fixtureViews(db, s.id);
    const rounds = [...new Set(all.map((f) => f.round))].map((round) => ({
      round,
      fixtures: all.filter((f) => f.round === round),
    }));
    return contractJson(c, FixturesResponse, { season: toSeason(s), rounds });
  });

  r.get("/teams", async (c) => {
    const rows = await db<TeamRow[]>`select * from ${TEAMS(db)} order by name`;
    return contractJson(c, TeamListResponse, { items: rows.map(toTeam) });
  });

  r.get("/teams/:team/careers", async (c) => {
    const [t] = await db<TeamRow[]>`select * from ${TEAMS(db)} where slug = ${c.req.param("team")}`;
    if (!t) return notFound(c, "Team");
    return contractJson(c, PlayerCareersResponse, await teamCareers(db, toTeam(t)));
  });

  r.get("/teams/:team", async (c) => {
    const [t] = await db<TeamRow[]>`select * from ${TEAMS(db)} where slug = ${c.req.param("team")}`;
    if (!t) return notFound(c, "Team");
    // Ratings as of the current season (its snapshot, else the baseline).
    const cur = await currentSeason(db);
    const snapshot = cur ? await seasonRatings(db, cur.id) : new Map();
    const players = (
      await db<
        PlayerRow[]
      >`select * from players where retired_season_id is null and team_id = ${t.id} order by shirt_number`
    ).map((p) => ratedPlayer(p, snapshot));
    const [mgr] = await db<
      {
        id: string;
        slug: string;
        name: string;
        persona: string;
        philosophy: string;
        model: string;
        memory: { summary: string; notes: string[]; updatedAt: string | null };
      }[]
    >`
      select id, slug, name, persona, philosophy, model, memory from manager_agents where team_id = ${t.id}`;
    const season = await currentSeason(db);
    // Club history: final position in each completed season, and the standing a season ended early
    // left (no title: an ended-early season has no champion).
    const done = await db<
      { id: string; slug: string; name: string; ended_after_round: number | null; planned_rounds: number | null }[]
    >`
      select s.id, s.slug, s.name, s.ended_after_round, s.planned_rounds from seasons s
      join season_teams st on st.season_id = s.id
      where st.team_id = ${t.id} and s.status in ('completed', 'ended_early')
      order by s.starts_at desc nulls last, s.created_at desc`;
    const history = [];
    for (const s of done) {
      const row = (await standingRows(db, s.id)).rows.find((x) => x.team.id === t.id);
      const [w] = await db<{ effective_round: number; reason: string }[]>`
        select effective_round, reason from club_withdrawals where season_id = ${s.id} and team_id = ${t.id}`;
      const early =
        s.ended_after_round != null && s.planned_rounds != null
          ? { afterRound: s.ended_after_round, plannedRounds: s.planned_rounds }
          : null;
      if (row && row.played > 0)
        history.push({
          season: { slug: s.slug, name: s.name },
          position: row.position,
          points: row.points,
          played: row.played,
          champion: row.position === 1 && (row.division ?? 1) === 1 && !w && !early,
          ...(row.division ? { division: row.division, divisionWinner: row.position === 1 && !w && !early } : {}),
          ...(row.team.name !== t.name ? { name: row.team.name } : {}),
          ...(w ? { withdrawn: { round: w.effective_round, reason: w.reason } } : {}),
          ...(early ? { endedEarly: early } : {}),
        });
    }
    const identities = (
      await db<
        {
          name: string;
          short_name: string;
          reason: "founding" | "takeover" | "rebrand" | "crest";
          memo: string;
          slug: string | null;
          season_name: string | null;
        }[]
      >`
        select i.name, i.short_name, i.reason, i.memo, s.slug, s.name as season_name
        from team_identities i left join seasons s on s.id = i.from_season_id
        where i.team_id = ${t.id} order by s.created_at nulls first, i.created_at`
    ).map((i) => ({
      name: i.name,
      shortName: i.short_name,
      fromSeason: i.slug && i.season_name ? { slug: i.slug, name: i.season_name } : null,
      reason: i.reason,
      memo: i.memo,
    }));
    // Goals per player for this club (own goals excluded): this season and all time. Goals a player
    // scored for another club before a transfer stay with that club.
    const goalRows = await db<{ player_id: string; season_id: string; n: number }[]>`
      select (g->>'scorerId')::uuid as player_id, f.season_id, count(*)::int as n
      from matches m join fixtures f on f.id = m.fixture_id cross join lateral jsonb_array_elements(m.events) g
      where m.status = 'completed' and g->>'type' = 'goal' and g->>'scorerId' is not null
        and (case when g->>'side' = 'away' then f.away_team_id else f.home_team_id end) = ${t.id}
        and coalesce((g->>'ownGoal')::boolean, false) = false
      group by 1, 2`;
    const goals = players.map((p) => ({
      playerId: p.id,
      season: goalRows.filter((g) => g.player_id === p.id && g.season_id === season?.id).reduce((a, g) => a + g.n, 0),
      allTime: goalRows.filter((g) => g.player_id === p.id).reduce((a, g) => a + g.n, 0),
    }));
    const [written] = mgr
      ? await db<{ name: string; round: number }[]>`
          select s.name, f.round from agent_runs r join fixtures f on f.id = r.fixture_id join seasons s on s.id = f.season_id
          where r.agent_id = ${mgr.id} and r.purpose = 'post_match' and r.status = 'succeeded'
          order by r.finished_at desc nulls last limit 1`
      : [];
    let standing = null;
    const [member] = season
      ? await db<{ n: number }[]>`
          select count(*)::int as n from season_teams where season_id = ${season.id} and team_id = ${t.id}`
      : [];
    let fixtures: Awaited<ReturnType<typeof fixtureViews>> = [];
    let currentRevision = null;
    if (season) {
      standing = (await standingRows(db, season.id)).rows.find((row) => row.team.id === t.id) ?? null;
      fixtures = await fixtureViews(db, season.id, t.id);
      const [rev] = await db<RevisionRow[]>`
        select * from tactical_revisions where team_id = ${t.id} and season_id = ${season.id} and status = 'valid'
        order by version desc limit 1`;
      if (rev)
        currentRevision = {
          id: rev.id,
          version: rev.version,
          deployment: rev.deployment,
          rationale: rev.rationale,
          createdAt: rev.created_at.toISOString(),
        };
    }
    const injuries = cur ? (await currentInjuries(db, cur.id, t.id)).map(({ teamId: _t, ...i }) => i) : [];
    const toDeal = (d: Deal) => ({ ...d, season: { slug: d.season.slug, name: d.season.name } });
    return contractJson(c, TeamDetailResponse, {
      injuries,
      deals: (await completedDeals(db, { teamId: t.id }, 8)).map(toDeal),
      takeovers: await takeoverStories(db, t.id),
      team: toTeam(t),
      players,
      manager: mgr ?? null,
      managerPerson: await personSlugForManager(db, t.id).then((slug) => (slug ? { slug } : null)),
      voices: await clubVoices(db, t.id),
      standing,
      fixtures,
      currentRevision,
      history,
      ...(season ? { inCurrentLeague: (member?.n ?? 0) > 0 } : {}),
      identities,
      goals,
      memoryWrittenAfter: written ? { season: written.name, round: written.round } : null,
    });
  });

  return r;
}
