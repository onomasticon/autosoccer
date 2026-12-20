/**
 * The story engine (story/1, #204). After a round, it reads what the record shows (events.ts),
 * decides which stories warrant coverage, and has the right voices publish, within a budget.
 *
 * - Ranking: a story's weight comes from its stakes (a defeat matters more than a draw, a win
 *   barely), the player's goals, and unresolved history (a follow-up to an open story ranks first).
 *   Each voice speaks at most once a round, and only about what it cares about (a club's own fans,
 *   or a league creator's field).
 * - A selection story opens when a club's leading scorer didn't start a match the club didn't win.
 *   The club's fan channel questions it (and predicts a return); the patient supporter group backs
 *   the replacement; the tactics creator offers another reading from the recorded tactics.
 * - Next match: a return resolves the story (the fan channel revisits its take, linking both match
 *   records); staying out develops it (the channel walks back its wrong prediction and presses on).
 * - A routine round with no story worth it gets the watchalong's round thread and nothing else.
 *
 * Idempotent: a round is processed once (story_rounds), events and posts once per dedupe key, so a
 * retried or repeated tick publishes nothing twice. Deterministic: the same records give the same
 * stories and the same words. Failure never touches matches or the season: the caller catches it.
 */
import type { EditorialFacts, Fact } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { enqueue } from "../../jobs/queue.ts";
import { extractEvents, type RoundMatch, roundMatches, type StoryEvent } from "./events.ts";
import { knowledgeFor } from "./knowledge.ts";
import { offlineWriter, STORIES_ROUND_JOB, type StoryWriter, type WriteContext } from "./model-writer.ts";
import { publishPost } from "./publish.ts";
import { SPEECH_FORMATS, SPEECH_JOB } from "./speech.ts";
import { offlineDraft, type Role, type WriteSpec } from "./writer.ts";

export const STORY_RULE = "story/1";

export interface EngineOptions {
  /** Most posts in one round (the publishing budget). */
  maxPosts?: number;
  now?: Date;
  /** Who writes the posts: a model (model-writer.ts) in production, the templates by default. */
  writer?: StoryWriter;
}

export interface RoundSummary {
  rule: typeof STORY_RULE;
  round: number;
  events: Array<{ kind: StoryEvent["kind"]; player: string; team: string }>;
  stories: Array<{ slug: string; status: string }>;
  posts: Array<{ slug: string; outlet: string; role: Role }>;
  skipped: Array<{ outlet: string; role: Role; why: string }>;
}

interface Outlet {
  id: string;
  name: string;
  kind: string;
  team_id: string | null;
  host: string | null;
  stance: string;
}

interface Action {
  weight: number;
  outlet: Outlet;
  role: Role;
  event: StoryEvent | null;
  match: RoundMatch;
  teamId: string;
  storyId: string | null;
  revisits?: string | null;
  prediction?: boolean;
  /** A former player's time at the club (from registrations), for a pundit commenting on it. */
  career?: { playerId: string; name: string; seasons: number };
}

/** The seasons a person spent at a club as a player, if they've left it (registrations). */
async function formerClub(db: Db, personId: string, teamId: string) {
  const [r] = await db<{ player_id: string; name: string; seasons: number }[]>`
    select p.id as player_id, p.name, count(distinct g.season_id)::int as seasons
    from person_roles pr join players p on p.id = pr.player_id
    join player_registrations g on g.player_id = p.id and g.team_id = ${teamId}
    where pr.person_id = ${personId} and pr.role = 'player'
      and (p.retired_season_id is not null or p.team_id <> ${teamId})
    group by p.id, p.name`;
  return r && r.seasons > 0 ? { playerId: r.player_id, name: r.name, seasons: r.seasons } : null;
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);

async function outletsFor(db: Db, seasonId: string): Promise<Outlet[]> {
  return db<Outlet[]>`
    select o.id, o.name, o.kind, o.team_id, o.profile->>'stance' as stance,
      (select r.person_id from person_roles r where r.outlet_id = o.id and r.ended_at is null
        order by case r.title when 'host' then 0 when 'chair' then 0 when 'editor' then 0 else 1 end limit 1) as host
    from outlets o where o.league_id = (select league_id from seasons where id = ${seasonId})
    order by o.kind, o.name`;
}

/** An outlet's brief, its host's voice and its latest posts, for the model writer. */
async function voiceOf(db: Db, o: Outlet) {
  const [p] = await db<{ profile: WriteContext["profile"] }[]>`select profile from outlets where id = ${o.id}`;
  const [h] = o.host
    ? await db<
        {
          name: string;
          persona: { voiceNote?: string; communicationStyle?: string; personality?: { temperament?: number } } | null;
        }[]
      >`
        select name, persona from people where id = ${o.host}`
    : [];
  const recent = await db<{ title: string; body: string }[]>`
    select title, body from posts where outlet_id = ${o.id} and withdrawn_at is null order by published_at desc limit 5`;
  return {
    profile: p?.profile ?? null,
    host: h
      ? {
          name: h.name,
          voiceNote: h.persona?.voiceNote ?? null,
          style: h.persona?.communicationStyle ?? null,
          temperament: h.persona?.personality?.temperament ?? null,
        }
      : null,
    recent: [...recent],
  };
}

/** The patient group is the one whose stance talks about the long view. */
const patient = (o: Outlet) => o.kind === "supporter-group" && /patience|long/i.test(o.stance);

export async function processRound(
  db: Db,
  seasonId: string,
  round: number,
  opts: EngineOptions = {},
): Promise<RoundSummary> {
  const [done] = await db<{ summary: RoundSummary }[]>`
    select summary from story_rounds where season_id = ${seasonId} and round = ${round}`;
  if (done) return done.summary;
  const maxPosts = opts.maxPosts ?? 8;
  const matches = await roundMatches(db, seasonId, round);
  const summary: RoundSummary = { rule: STORY_RULE, round, events: [], stories: [], posts: [], skipped: [] };
  if (!matches.length) return summary;
  const events = await extractEvents(db, seasonId, round);
  const outlets = await outletsFor(db, seasonId);
  const byMatch = new Map(matches.map((m) => [m.fixtureId, m]));
  const actions: Action[] = [];

  for (const e of events) {
    summary.events.push({ kind: e.kind, player: e.detail.player, team: e.detail.team });
    const m = byMatch.get(e.fixtureId)!;
    const club = outlets.filter((o) => o.team_id === e.teamId);
    const channel = club.find((o) => o.kind === "fan-channel");
    const group = club.find(patient);
    const tactics = outlets.find((o) => o.kind === "tactics");
    const podcast = outlets.find((o) => o.kind === "podcast");
    if (e.kind === "left-out") {
      // A win quiets it: no story warrants escalation.
      if (e.detail.result === "W") continue;
      const stakes = (e.detail.result === "L" ? 3 : 2) + Math.min(e.detail.goalsBefore, 5) / 5;
      const storyId = await openStory(db, seasonId, round, e);
      if (channel)
        actions.push({
          weight: stakes + 1,
          outlet: channel,
          role: "critic",
          event: e,
          match: m,
          teamId: e.teamId,
          storyId,
          prediction: true,
        });
      if (group)
        actions.push({
          weight: stakes + 0.5,
          outlet: group,
          role: "defender",
          event: e,
          match: m,
          teamId: e.teamId,
          storyId,
        });
      if (tactics)
        actions.push({
          weight: stakes,
          outlet: tactics,
          role: "analyst",
          event: e,
          match: m,
          teamId: e.teamId,
          storyId,
        });
      // A former player of the club hosting the league's podcast comments on their old club.
      const career = podcast?.host ? await formerClub(db, podcast.host, e.teamId) : null;
      if (podcast && career)
        actions.push({
          weight: stakes - 0.25,
          outlet: podcast,
          role: "pundit",
          event: e,
          match: m,
          teamId: e.teamId,
          storyId,
          career,
        });
    } else {
      // Follow-ups to open stories rank first (unresolved history).
      const storyId = e.detail.storyId!;
      const [orig] = await db<{ id: string }[]>`
        select p.id from posts p where p.story_id = ${storyId} and p.outlet_id = ${channel?.id ?? null}
          and p.prediction is not null order by p.published_at desc limit 1`;
      if (e.kind === "returned") {
        await db`update stories set status = 'resolved', last_round = ${round}, updated_at = now(),
          resolution = ${`${e.detail.player} started again in round ${round}${(e.detail.goals ?? 0) > 0 ? " and scored" : ""}.`}
          where id = ${storyId} and status in ('open', 'developing')`;
        if (channel)
          actions.push({
            weight: 10,
            outlet: channel,
            role: "revisit-right",
            event: e,
            match: m,
            teamId: e.teamId,
            storyId,
            revisits: orig?.id ?? null,
          });
      } else {
        await db`update stories set status = 'developing', last_round = ${round}, updated_at = now()
          where id = ${storyId} and status in ('open', 'developing')`;
        if (channel && orig)
          actions.push({
            weight: 10,
            outlet: channel,
            role: "revisit-wrong",
            event: e,
            match: m,
            teamId: e.teamId,
            storyId,
            revisits: orig.id,
          });
        else if (channel && e.detail.result !== "W")
          actions.push({
            weight: 9,
            outlet: channel,
            role: "critic-again",
            event: e,
            match: m,
            teamId: e.teamId,
            storyId,
          });
      }
      await db`insert into story_links (story_id, event_id) values (${storyId}, ${e.id}) on conflict do nothing`;
    }
  }

  // A routine round: the watchalong's thread, and nothing escalates.
  const watchalong = outlets.find((o) => o.kind === "watchalong");
  if (watchalong)
    actions.push({
      weight: 0.1,
      outlet: watchalong,
      role: "round-thread",
      event: null,
      match: matches[0]!,
      teamId: matches[0]!.home.teamId,
      storyId: null,
    });

  actions.sort((a, b) => b.weight - a.weight);
  const spoken = new Set<string>();
  // Postgres keeps microseconds and a JS Date drops them, so step past the last whistle by 1 ms.
  const asOf = new Date(Math.max(...matches.map((m) => m.completedAt.getTime())) + 1);
  for (const a of actions) {
    if (summary.posts.length >= maxPosts) {
      summary.skipped.push({ outlet: a.outlet.name, role: a.role, why: "the round's publishing budget is spent" });
      continue;
    }
    if (spoken.has(a.outlet.id)) {
      summary.skipped.push({ outlet: a.outlet.name, role: a.role, why: "this voice already spoke this round" });
      continue;
    }
    const res = await act(db, seasonId, round, a, matches, asOf, opts.now ?? new Date(), opts.writer ?? offlineWriter);
    if (res.ok) {
      spoken.add(a.outlet.id);
      summary.posts.push({ slug: res.slug, outlet: a.outlet.name, role: a.role });
    } else summary.skipped.push({ outlet: a.outlet.name, role: a.role, why: res.errors.join("; ") });
  }
  for (const s of await db<{ slug: string; status: string }[]>`
    select distinct s.slug, s.status from stories s
    where s.season_id = ${seasonId} and (s.opened_round = ${round} or s.last_round = ${round}) order by s.slug`)
    summary.stories.push(s);
  await db`insert into story_rounds (season_id, round, summary) values (${seasonId}, ${round}, ${db.json(summary as never)})
    on conflict do nothing`;
  return summary;
}

async function openStory(db: Db, seasonId: string, round: number, e: StoryEvent): Promise<string> {
  const slug = `${slugify(`${e.detail.player} left out`)}-${seasonId.slice(0, 4)}-r${round}`;
  const [row] = await db<{ id: string }[]>`
    insert into stories (slug, kind, season_id, team_id, player_id, title, status, opened_round, last_round)
    values (${slug}, 'selection', ${seasonId}, ${e.teamId}, ${e.playerId},
      ${`${e.detail.team} leave out ${e.detail.player}`}, 'open', ${round}, ${round})
    on conflict (slug) do update set slug = stories.slug returning id`;
  await db`insert into story_links (story_id, event_id) values (${row!.id}, ${e.id}) on conflict do nothing`;
  return row!.id;
}

/** The club's next fixture after a round (for predictions). */
async function nextFixture(db: Db, seasonId: string, teamId: string, round: number) {
  const [f] = await db<{ id: string }[]>`
    select id from fixtures where season_id = ${seasonId} and round > ${round}
      and ${teamId} in (home_team_id, away_team_id) order by round limit 1`;
  return f?.id ?? null;
}

function careerFact(c: NonNullable<Action["career"]>, e: StoryEvent): Fact {
  return {
    id: `career:${c.playerId}:${e.teamId}`,
    kind: "stat",
    statement: `${c.name} played for ${e.detail.team} in ${c.seasons} season${c.seasons === 1 ? "" : "s"}`,
    value: { seasons: c.seasons },
    source: { table: "player_registrations", id: c.playerId },
  };
}

function scorerFact(seasonId: string, round: number, e: StoryEvent): Fact {
  return {
    id: `season:${seasonId}:goals:${e.playerId}:before-r${round}`,
    kind: "stat",
    statement: `Before round ${round}, ${e.detail.player} had ${e.detail.goalsBefore} league goals for ${e.detail.team} this season, the most at the club`,
    value: { goals: e.detail.goalsBefore },
    source: { table: "players", id: e.playerId },
  };
}

async function act(
  db: Db,
  seasonId: string,
  round: number,
  a: Action,
  matches: RoundMatch[],
  asOf: Date,
  now: Date,
  writer: StoryWriter,
): Promise<{ ok: true; slug: string } | { ok: false; errors: string[] }> {
  const e = a.event;
  const next = e && a.role === "critic" ? await nextFixture(db, seasonId, a.teamId, round) : null;
  const fixtures =
    a.role === "round-thread" ? matches.map((m) => m.fixtureId) : [a.match.fixtureId, ...(next ? [next] : [])];
  const k = await knowledgeFor(db, fixtures, asOf);
  const knowledge: EditorialFacts = {
    ...k.facts,
    facts: [
      ...k.facts.facts,
      ...(e ? [scorerFact(seasonId, round, e)] : []),
      ...(a.career && e ? [careerFact(a.career, e)] : []),
    ],
  };
  const m = a.match;
  const side = m.home.teamId === a.teamId ? "home" : "away";
  const f = (id: string) => knowledge.facts.find((x) => x.id === id);
  const goalFact = e
    ? knowledge.facts.find(
        (x) =>
          x.kind === "goal" &&
          x.id.startsWith(`match:${m.matchId}:goal:`) &&
          (x.value as { scorer?: string })?.scorer === e.detail.player,
      )
    : undefined;
  const spec: WriteSpec = {
    role: a.role,
    key: `${a.outlet.id}:${e?.id ?? `${seasonId}:r${round}`}:${a.role}`,
    player: e?.detail.player ?? "",
    team: e?.detail.team ?? "",
    opponent: e?.detail.opponent ?? "",
    result: e?.detail.result ?? "D",
    goalsFor: side === "home" ? m.home.score : m.away.score,
    goalsAgainst: side === "home" ? m.away.score : m.home.score,
    goalsBefore: e?.detail.goalsBefore ?? 0,
    goalsInMatch: e?.detail.goals,
    replacements: e?.detail.replacements ?? [],
    outletName: a.outlet.name,
    facts: {
      score: f(`match:${m.matchId}:score`),
      lineup: f(`match:${m.matchId}:lineup:${side}`),
      scorer: e ? f(scorerFact(seasonId, round, e).id) : undefined,
      tactics: f(`match:${m.matchId}:tactics:${side}`),
      shots: f(`match:${m.matchId}:stat:shots`),
      possession: f(`match:${m.matchId}:stat:possession`),
      goal: goalFact,
      career: a.career && e ? careerFact(a.career, e) : undefined,
      // This round's results only (not earlier meetings between the same clubs).
      scores:
        a.role === "round-thread"
          ? matches.map((x) => f(`match:${x.matchId}:score`)).filter((x): x is Fact => !!x)
          : undefined,
    },
  };
  const format =
    a.role === "defender"
      ? "statement"
      : a.role === "analyst"
        ? "analysis"
        : a.role === "pundit"
          ? "podcast-excerpt"
          : a.role === "round-thread"
            ? "watchalong"
            : a.revisits
              ? "revisit"
              : "reaction";
  const label =
    a.role === "defender"
      ? "statement"
      : a.role === "analyst"
        ? "analysis"
        : a.prediction && next
          ? "prediction"
          : "opinion";
  const written = await writer.write(spec, {
    seasonId,
    outlet: { id: a.outlet.id, name: a.outlet.name, kind: a.outlet.kind },
    ...(await voiceOf(db, a.outlet)),
    format,
    label,
    knowledge,
    upcoming: k.upcoming,
  });
  const draft = written.draft;
  const res = await publishPost(db, {
    outletId: a.outlet.id,
    authorPersonId: a.outlet.host,
    format,
    label,
    draft,
    knowledge,
    upcoming: k.upcoming,
    fixtureIds: fixtures,
    knowledgeAsOf: asOf,
    publishedAt: now > asOf ? now : asOf,
    prediction:
      a.prediction && next && e
        ? {
            claim: `${e.detail.player} starts the next match`,
            fixtureId: next,
            test: { kind: "player-starts", playerId: e.playerId, expected: true },
          }
        : null,
    revisitsPostId: a.revisits ?? null,
    storyId: a.storyId,
    writer: written.writer,
    costMicroUsd: written.costMicroUsd,
    dedupeKey: `story/1:${spec.key}`,
  });
  if (res.ok && res.created && SPEECH_FORMATS.has(format))
    await enqueue(db, { kind: SPEECH_JOB, key: `${SPEECH_JOB}:${res.id}`, payload: { postId: res.id } });
  return res.ok ? { ok: true, slug: res.slug } : res;
}

/**
 * Scheduler hook: processes each live season's latest completed round once. Rounds that finished
 * before the engine was switched on, or more than a day ago, are marked processed without posts, so
 * turning it on never floods the league with stale coverage.
 */
export async function tickStories(
  db: Db,
  opts: EngineOptions & {
    maxAgeHours?: number;
    /** Enqueue each round for the worker (stories.round) instead of processing it here: the scheduler's way. */
    enqueue?: boolean;
  } = {},
): Promise<RoundSummary[]> {
  const now = opts.now ?? new Date();
  const out: RoundSummary[] = [];
  const seasons = await db<{ id: string }[]>`
    select s.id from seasons s join leagues l on l.id = s.league_id
    where s.status in ('active', 'completed') and l.status = 'active'
      and s.id = (select id from seasons x where x.league_id = l.id order by created_at desc limit 1)`;
  for (const s of seasons) {
    const rounds = await db<{ round: number; done_at: Date }[]>`
      select f.round, max(m.completed_at) as done_at from fixtures f join matches m on m.fixture_id = f.id
      where f.season_id = ${s.id}
      group by f.round having bool_and(m.status = 'completed') and count(*) = (
        select count(*) from fixtures g where g.season_id = ${s.id} and g.round = f.round)
        and not exists (select 1 from story_rounds r where r.season_id = ${s.id} and r.round = f.round)
      order by f.round`;
    for (const r of rounds) {
      const stale = now.getTime() - r.done_at.getTime() > (opts.maxAgeHours ?? 24) * 3600_000;
      if (stale) {
        await db`insert into story_rounds (season_id, round, summary)
          values (${s.id}, ${r.round}, ${db.json({ rule: STORY_RULE, round: r.round, skippedAsStale: true } as never)})
          on conflict do nothing`;
        continue;
      }
      if (opts.enqueue) {
        await enqueue(db, {
          kind: STORIES_ROUND_JOB,
          key: `${STORIES_ROUND_JOB}:${s.id}:${r.round}`,
          payload: { seasonId: s.id, round: r.round },
        });
        continue;
      }
      out.push(await processRound(db, s.id, r.round, opts));
    }
  }
  return out;
}

/**
 * Withdraws a story and its posts: for coverage generated from a misread of the record (an engine
 * bug), never for a voice changing its mind (that's a revisit). Nothing is edited or deleted: the
 * posts stay readable at their addresses, marked with the reason, and leave the feed and archives.
 * Their predictions are left as they are. Idempotent.
 */
export async function withdrawStory(db: Db, slug: string, reason: string): Promise<{ story: boolean; posts: number }> {
  if (reason.trim().length < 10) throw new Error("give a reason readers can understand");
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const [s] = await t<{ id: string }[]>`
      update stories set status = 'withdrawn', updated_at = now(), resolution = ${`Withdrawn by the league: ${reason}`}
      where slug = ${slug} and status <> 'withdrawn' returning id`;
    if (!s) return { story: false, posts: 0 };
    const posts = await t`update posts set withdrawn_at = now(), withdrawn_reason = ${reason}
      where story_id = ${s.id} and withdrawn_at is null returning id`;
    return { story: true, posts: posts.length };
  });
}

/** The worker's job: one round's stories, written by the configured writer. Idempotent per round. */
export function storiesJobHandler(deps: { db: Db; writer: StoryWriter }) {
  return async (job: { payload: unknown }) => {
    const { seasonId, round } = job.payload as { seasonId: string; round: number };
    const [done] = await deps.db<{ summary: RoundSummary }[]>`
      select summary from story_rounds where season_id = ${seasonId} and round = ${round}`;
    if (done) return { result: { alreadyDone: true, round } };
    const [live] = await deps.db<{ ok: boolean }[]>`
      select l.status = 'active' as ok from seasons s join leagues l on l.id = s.league_id where s.id = ${seasonId}`;
    if (!live?.ok) return { result: { skipped: "league not active", round } };
    const summary = await processRound(deps.db, seasonId, round, { writer: deps.writer });
    return { result: { round, posts: summary.posts.length, skipped: summary.skipped.length } };
  };
}
