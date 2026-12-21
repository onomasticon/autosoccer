/**
 * Off-day creator stories (story/1, #204): on a day with no league round, two of the league's voices
 * still publish, from the record.
 *
 * - Prospect watch: the tactics creator profiles a young player (21 or under) who has been starting
 *   this season, once a season per player. The fact is their starts and goals so far.
 * - Looking back: the league podcast revisits a prediction a voice got wrong this season, once per
 *   prediction. The fact is the claim and how the record settled it; the original post stays up.
 *
 * The scheduler queues one `stories.offday` job per league per day, after midday UTC, on days without
 * a league fixture: the midseason break, and preseason and the days between seasons, when the voices
 * draw on the latest season with results. A retried job publishes nothing twice (dedupe keys carry
 * the date).
 */

import type { EditorialFacts, Fact } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { enqueue } from "../../jobs/queue.ts";
import { seasonNumber } from "../league/rollover.ts";
import { possessive } from "./lore.ts";
import type { StoryWriter } from "./model-writer.ts";
import { type Outlet, outletsFor, voiceOf } from "./outlets.ts";
import { publishPost } from "./publish.ts";
import { SPEECH_FORMATS, SPEECH_JOB } from "./speech.ts";
import type { Role, WriteSpec } from "./writer.ts";

export const OFFDAY_JOB = "stories.offday";
export const PROSPECT_MAX_AGE = 21;
export const PROSPECT_MIN_STARTS = 3;
/** Off-day posts go out after this hour (UTC), away from matchday coverage. */
export const OFFDAY_HOUR = 12;

const day = (d: Date) => d.toISOString().slice(0, 10);

/** For each active league without a fixture today, its latest season with results. */
export async function offDaySeasons(db: Db, date: string): Promise<Array<{ id: string }>> {
  return db<{ id: string }[]>`
    select distinct on (l.id) s.id from leagues l join seasons s on s.league_id = l.id
    where l.status = 'active' and s.status in ('active', 'completed')
      and exists (select 1 from fixtures f join matches m on m.fixture_id = f.id
        where f.season_id = s.id and m.status = 'completed')
      and not exists (select 1 from fixtures f join seasons x on x.id = f.season_id
        where x.league_id = l.id and (f.scheduled_at at time zone 'UTC')::date = ${date}::date)
    order by l.id, s.created_at desc`;
}

/** Queues today's off-day job for each league without a fixture today. */
export async function tickOffDays(db: Db, now = new Date()): Promise<number> {
  if (now.getUTCHours() < OFFDAY_HOUR) return 0;
  const date = day(now);
  const seasons = await offDaySeasons(db, date);
  for (const s of seasons)
    await enqueue(db, { kind: OFFDAY_JOB, key: `${OFFDAY_JOB}:${s.id}:${date}`, payload: { seasonId: s.id, date } });
  return seasons.length;
}

interface Prospect {
  season: string;
  id: string;
  name: string;
  team_id: string;
  team: string;
  age: number;
  starts: number;
  played: number;
  goals: number;
}

/** The young starter most worth a profile who hasn't had one this season. */
export async function nextProspect(db: Db, seasonId: string): Promise<Prospect | null> {
  const [s] = await db<{ slug: string; name: string }[]>`select slug, name from seasons where id = ${seasonId}`;
  const n = s ? seasonNumber(s.slug) : null;
  if (n === null) return null;
  const rows = await db<Prospect[]>`
    with played as (
      select m.request, m.events, f.home_team_id, f.away_team_id from matches m join fixtures f on f.id = m.fixture_id
      where f.season_id = ${seasonId} and m.status = 'completed')
    select ${s!.name} as season, p.id, p.name, p.team_id, t.name as team, (${n}::int - p.born_season)::int as age,
      (select count(*) from played x where
        (x.home_team_id = p.team_id and x.request->'home'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', p.id::text)))
        or (x.away_team_id = p.team_id and x.request->'away'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', p.id::text))))::int as starts,
      (select count(*) from played x where p.team_id in (x.home_team_id, x.away_team_id))::int as played,
      (select count(*) from played x cross join lateral jsonb_array_elements(x.events) g
        where g->>'type' = 'goal' and g->>'scorerId' = p.id::text
          and coalesce((g->>'ownGoal')::boolean, false) = false)::int as goals
    from players p join teams t on t.id = p.team_id
    join season_teams st on st.team_id = p.team_id and st.season_id = ${seasonId}
    where p.retired_season_id is null and p.born_season is not null and ${n}::int - p.born_season <= ${PROSPECT_MAX_AGE}
      and not exists (select 1 from posts q where q.dedupe_key like 'story/1:offday:%:prospect'
        and q.citations::text like '%' || ${`prospect:${seasonId}:`} || p.id::text || '%')`;
  return (
    rows
      .filter((r) => r.starts >= PROSPECT_MIN_STARTS && r.starts * 2 >= r.played)
      .sort((a, b) => b.starts - a.starts || b.goals - a.goals || a.age - b.age || a.name.localeCompare(b.name))[0] ??
    null
  );
}

/** The latest wrong prediction this season that hasn't been looked back on. */
export async function nextWrongCall(db: Db, seasonId: string) {
  const [row] = await db<{ id: string; outlet: string; claim: string; published_at: Date }[]>`
    select p.id, o.name as outlet, p.prediction->>'claim' as claim, p.published_at
    from posts p join outlets o on o.id = p.outlet_id
    join fixtures f on f.id = (p.prediction->>'fixtureId')::uuid and f.season_id = ${seasonId}
    where p.prediction->>'outcome' = 'wrong' and p.withdrawn_at is null
      and not exists (select 1 from posts q where q.dedupe_key like 'story/1:offday:%:retrospective'
        and q.citations::text like '%' || ${"retro:"} || p.id::text || '%')
    order by (p.prediction->>'resolvedAt')::timestamptz desc nulls last, p.published_at desc limit 1`;
  return row ?? null;
}

const pick = (outlets: Outlet[], kind: string) =>
  outlets.find((o) => o.kind === kind && o.team_id === null) ?? outlets.find((o) => o.kind === kind);

export async function processOffDay(
  db: Db,
  opts: { seasonId: string; date: string; writer: StoryWriter; now?: Date },
): Promise<Array<{ slug: string; outlet: string; role: Role }>> {
  const now = opts.now ?? new Date();
  const outlets = await outletsFor(db, opts.seasonId);
  const out: Array<{ slug: string; outlet: string; role: Role }> = [];
  const jobs: Array<{
    role: Role;
    outlet: Outlet | undefined;
    fact: () => Promise<{ fact: Fact; player: string; team: string; teamIds: string[] } | null>;
  }> = [
    {
      role: "prospect",
      outlet: pick(outlets, "tactics"),
      fact: async () => {
        const p = await nextProspect(db, opts.seasonId);
        if (!p) return null;
        return {
          player: p.name,
          team: p.team,
          teamIds: [p.team_id],
          fact: {
            id: `prospect:${opts.seasonId}:${p.id}`,
            kind: "stat",
            statement: `${p.name}, aged ${p.age}, started ${p.starts} of ${possessive(p.team)} ${p.played} league matches in ${p.season}, with ${p.goals} league goal${p.goals === 1 ? "" : "s"}`,
            value: { age: p.age, starts: p.starts, played: p.played, goals: p.goals },
            source: { table: "players", id: p.id },
          },
        };
      },
    },
    {
      role: "retrospective",
      outlet: pick(outlets, "podcast"),
      fact: async () => {
        const w = await nextWrongCall(db, opts.seasonId);
        if (!w) return null;
        const claim = w.claim.replace(/\.$/, "");
        return {
          player: "",
          team: "",
          teamIds: [],
          fact: {
            id: `retro:${w.id}`,
            kind: "news",
            statement: `${w.outlet} made a call: ${claim}. The record proved it wrong`,
            value: { postId: w.id, outcome: "wrong" },
            source: { table: "posts", id: w.id },
          },
        };
      },
    },
  ];
  for (const j of jobs) {
    if (!j.outlet) continue;
    const key = `story/1:offday:${opts.seasonId}:${opts.date}:${j.role}`;
    const [done] = await db<{ slug: string }[]>`select slug from posts where dedupe_key = ${key}`;
    if (done) continue;
    const found = await j.fact();
    if (!found) continue;
    const format = j.role === "prospect" ? "analysis" : "podcast-excerpt";
    const label = j.role === "prospect" ? "analysis" : "opinion";
    const knowledge: EditorialFacts = {
      contract: "editorial-facts/1",
      seasonId: opts.seasonId,
      matchId: null,
      generatedFrom: { resultFinalHash: null, standingsAfterRound: null },
      match: null,
      facts: [found.fact],
    };
    const spec: WriteSpec = {
      role: j.role,
      key: `offday:${opts.seasonId}:${opts.date}:${j.role}`,
      player: found.player,
      team: found.team,
      opponent: "",
      result: "D",
      goalsFor: 0,
      goalsAgainst: 0,
      goalsBefore: 0,
      replacements: [],
      outletName: j.outlet.name,
      facts: { event: found.fact },
    };
    const written = await opts.writer.write(spec, {
      seasonId: opts.seasonId,
      outlet: { id: j.outlet.id, name: j.outlet.name, kind: j.outlet.kind },
      ...(await voiceOf(db, j.outlet, found.teamIds)),
      format,
      label,
      knowledge,
    });
    const res = await publishPost(db, {
      outletId: j.outlet.id,
      authorPersonId: j.outlet.host,
      format,
      label,
      draft: written.draft,
      knowledge,
      fixtureIds: [],
      knowledgeAsOf: now,
      publishedAt: now,
      prediction: null,
      writer: written.writer,
      costMicroUsd: written.costMicroUsd,
      dedupeKey: key,
    });
    if (!res.ok) continue;
    if (res.created && SPEECH_FORMATS.has(format))
      await enqueue(db, { kind: SPEECH_JOB, key: `${SPEECH_JOB}:${res.id}`, payload: { postId: res.id } });
    out.push({ slug: res.slug, outlet: j.outlet.name, role: j.role });
  }
  return out;
}

export function offDayJobHandler(deps: { db: Db; writer: StoryWriter }) {
  return async (job: { payload: unknown }) => {
    const { seasonId, date } = job.payload as { seasonId: string; date: string };
    const [live] = await deps.db<{ ok: boolean }[]>`
      select s.status in ('active', 'completed') and l.status = 'active' as ok
      from seasons s join leagues l on l.id = s.league_id where s.id = ${seasonId}`;
    if (!live?.ok) return { result: { skipped: "league not active", date } };
    const posts = await processOffDay(deps.db, { seasonId, date, writer: deps.writer });
    return { result: { date, posts: posts.map((p) => p.slug) } };
  };
}
