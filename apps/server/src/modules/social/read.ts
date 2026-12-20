/** Reading posts (social/1): an outlet's archive, a person's posts, a fixture's posts, the feed. */
import {
  type Post,
  type PostCitation,
  type Prediction,
  SOCIAL_CONTRACT,
  type StorySummary,
  type TimelineItem,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { personSlugForPlayer } from "../cast/read.ts";

interface Row {
  id: string;
  slug: string;
  format: Post["format"];
  label: Post["label"];
  title: string;
  body: string;
  citations: PostCitation[];
  prediction: Prediction | null;
  revisits_post_id: string | null;
  fixture_ids: string[];
  published_at: Date;
  knowledge_as_of: Date;
  writer: { kind: "offline" | "model"; model: string | null };
  outlet: Post["outlet"];
  author: Post["author"];
  story: Post["story"];
  withdrawn_at: Date | null;
  withdrawn_reason: string | null;
  audio: { voice: string; model: string; durationSec: number } | null;
}

const SELECT = (db: Db) => db`
  select p.id, p.slug, p.format, p.label, p.title, p.body, p.citations, p.prediction, p.revisits_post_id,
    p.fixture_ids, p.published_at, p.knowledge_as_of, p.writer, p.withdrawn_at, p.withdrawn_reason, p.audio,
    json_build_object('slug', o.slug, 'name', o.name, 'kind', o.kind, 'tagline', o.profile->>'tagline',
      'reach', o.reach, 'credibility', o.credibility, 'anonymous', o.anonymous,
      'team', case when t.id is null then null else json_build_object('id', t.id, 'slug', t.slug, 'name', t.name,
        'shortName', t.short_name, 'colors', json_build_object('primary', t.primary_color, 'secondary', t.secondary_color),
        'crest', t.crest) end) as outlet,
    case when a.id is null or o.anonymous then null
      else json_build_object('slug', a.slug, 'name', a.name, 'kind', a.kind) end as author,
    case when s.id is null then null else json_build_object('slug', s.slug, 'title', s.title, 'status', s.status) end as story
  from posts p join outlets o on o.id = p.outlet_id left join teams t on t.id = o.team_id
  left join people a on a.id = p.author_person_id left join stories s on s.id = p.story_id`;

export type PostFilter =
  | { outletSlug: string }
  | { personSlug: string }
  | { fixtureId: string }
  | { storyId: string }
  | { slug: string }
  | { feed: true };

async function rows(db: Db, f: PostFilter, limit: number): Promise<Row[]> {
  const where =
    "outletSlug" in f
      ? db`o.slug = ${f.outletSlug}`
      : "personSlug" in f
        ? db`a.slug = ${f.personSlug} and not o.anonymous`
        : "fixtureId" in f
          ? db`${f.fixtureId}::uuid = any(p.fixture_ids)`
          : "storyId" in f
            ? db`p.story_id = ${f.storyId}`
            : "slug" in f
              ? db`p.slug = ${f.slug}`
              : db`true`;
  const order = "storyId" in f ? db`p.published_at asc` : db`p.published_at desc`;
  // Withdrawn posts leave the feed and archives; their own page and story timeline keep them, marked.
  const live = "slug" in f || "storyId" in f ? db`true` : db`p.withdrawn_at is null`;
  return db<Row[]>`select * from (${SELECT(db)} where ${where} and ${live} order by ${order}, p.id limit ${limit}) x`;
}

async function hydrate(db: Db, list: Row[]): Promise<Post[]> {
  if (!list.length) return [];
  const ids = list.map((r) => r.id);
  const refs = await db<
    { id: string; slug: string; title: string; published_at: Date; revisits_post_id: string | null }[]
  >`
    select id, slug, title, published_at, revisits_post_id from posts
    where id = any(${list.map((r) => r.revisits_post_id).filter((x): x is string => !!x)}::uuid[])
      or revisits_post_id = any(${ids}::uuid[])`;
  const ref = (r: { slug: string; title: string; published_at: Date }) => ({
    slug: r.slug,
    title: r.title,
    publishedAt: r.published_at.toISOString(),
  });
  return list.map((r) => {
    const orig = r.revisits_post_id ? refs.find((x) => x.id === r.revisits_post_id) : undefined;
    return {
      slug: r.slug,
      format: r.format,
      label: r.label,
      title: r.title,
      body: r.body,
      outlet: r.outlet,
      author: r.author,
      citations: r.citations,
      prediction: r.prediction,
      revisits: orig ? ref(orig) : null,
      revisitedBy: refs.filter((x) => x.revisits_post_id === r.id).map(ref),
      fixtureIds: r.fixture_ids,
      publishedAt: r.published_at.toISOString(),
      knowledgeAsOf: r.knowledge_as_of.toISOString(),
      writer: { kind: r.writer.kind, model: r.writer.model ?? null },
      audio: r.audio
        ? {
            url: `/posts/${r.slug}/audio.mp3`,
            voice: r.audio.voice,
            model: r.audio.model,
            durationSec: r.audio.durationSec,
          }
        : null,
      story: r.story,
      withdrawn:
        r.withdrawn_at && r.withdrawn_reason ? { at: r.withdrawn_at.toISOString(), reason: r.withdrawn_reason } : null,
    };
  });
}

export async function posts(db: Db, f: PostFilter, limit = 30): Promise<Post[]> {
  return hydrate(db, await rows(db, f, Math.min(Math.max(limit, 1), 100)));
}

export async function post(db: Db, slug: string): Promise<Post | null> {
  return (await posts(db, { slug }, 1))[0] ?? null;
}

export const listResponse = (list: Post[]) => ({ contract: SOCIAL_CONTRACT, posts: list }) as const;

interface StoryRow {
  id: string;
  slug: string;
  title: string;
  kind: "selection";
  status: StorySummary["status"];
  season_slug: string;
  season_name: string;
  team_slug: string;
  team_name: string;
  player_id: string | null;
  player_name: string | null;
  opened_round: number;
  last_round: number;
  resolution: string | null;
  post_count: number;
}

const STORY_SELECT = (db: Db) => db`
  select s.id, s.slug, s.title, s.kind, s.status, se.slug as season_slug, se.name as season_name,
    t.slug as team_slug, t.name as team_name, s.player_id, p.name as player_name,
    s.opened_round, s.last_round, s.resolution,
    (select count(*)::int from posts x where x.story_id = s.id) as post_count
  from stories s join seasons se on se.id = s.season_id join teams t on t.id = s.team_id
  left join players p on p.id = s.player_id`;

async function summary(db: Db, r: StoryRow): Promise<StorySummary> {
  return {
    slug: r.slug,
    title: r.title,
    kind: r.kind,
    status: r.status,
    season: { slug: r.season_slug, name: r.season_name },
    team: { slug: r.team_slug, name: r.team_name },
    player:
      r.player_id && r.player_name
        ? { id: r.player_id, name: r.player_name, slug: await personSlugForPlayer(db, r.player_id) }
        : null,
    openedRound: r.opened_round,
    lastRound: r.last_round,
    resolution: r.resolution,
    postCount: r.post_count,
  };
}

type EventKind = "left-out" | "returned" | "stayed-out";

const EVENT_TEXT: Record<EventKind, (d: EventDetail) => string> = {
  "left-out": (d) =>
    `${d.player} didn't start for ${d.team} against ${d.opponent} (${d.result === "W" ? "won" : d.result === "L" ? "lost" : "drew"}). ${d.player} had ${d.goalsBefore} league goal${d.goalsBefore === 1 ? "" : "s"}, the most at the club. No reason is on record.`,
  returned: (d) =>
    `${d.player} started for ${d.team} against ${d.opponent}${(d.goals ?? 0) > 0 ? ` and scored ${d.goals === 1 ? "once" : `${d.goals} times`}` : ""}.`,
  "stayed-out": (d) => `${d.player} didn't start for ${d.team} against ${d.opponent} again.`,
};

interface EventDetail {
  player: string;
  team: string;
  opponent: string;
  result: "W" | "D" | "L";
  goalsBefore: number;
  goals?: number;
}

/** A story with its timeline: the recorded events and the posts, in order. */
export async function story(db: Db, slug: string): Promise<{ story: StorySummary; timeline: TimelineItem[] } | null> {
  const [r] = await db<StoryRow[]>`${STORY_SELECT(db)} where s.slug = ${slug}`;
  if (!r) return null;
  const events = await db<{ kind: EventKind; round: number; detail: EventDetail; at: Date; match_id: string }[]>`
    select e.kind, e.round, e.detail, m.completed_at as at, m.id as match_id
    from story_links l join story_events e on e.id = l.event_id join matches m on m.fixture_id = e.fixture_id
    where l.story_id = ${r.id} order by m.completed_at`;
  const list = await posts(db, { storyId: r.id }, 100);
  const timeline: TimelineItem[] = [
    ...events.map((e) => ({
      type: "event" as const,
      at: e.at.toISOString(),
      round: e.round,
      kind: e.kind,
      text: EVENT_TEXT[e.kind](e.detail),
      matchId: e.match_id,
    })),
    ...list.map((p) => ({ type: "post" as const, at: p.publishedAt, post: p })),
  ].sort((a, b) => a.at.localeCompare(b.at) || (a.type === "event" ? -1 : 1));
  return { story: await summary(db, r), timeline };
}

/** Stories, newest activity first; ?team=, ?season= or ?player= narrows them. */
export async function stories(
  db: Db,
  f: { teamSlug?: string; seasonSlug?: string; playerId?: string } = {},
  limit = 20,
): Promise<StorySummary[]> {
  const rows = await db<StoryRow[]>`${STORY_SELECT(db)}
    where s.status <> 'withdrawn' and (${f.teamSlug ?? null}::text is null or t.slug = ${f.teamSlug ?? null})
      and (${f.seasonSlug ?? null}::text is null or se.slug = ${f.seasonSlug ?? null})
      and (${f.playerId ?? null}::uuid is null or s.player_id = ${f.playerId ?? null})
    order by s.updated_at desc, s.id limit ${Math.min(Math.max(limit, 1), 50)}`;
  return Promise.all(rows.map((r) => summary(db, r)));
}
