/** Reading posts (social/1): an outlet's archive, a person's posts, a fixture's posts, the feed. */
import { type Post, type PostCitation, type Prediction, SOCIAL_CONTRACT } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";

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
}

const SELECT = (db: Db) => db`
  select p.id, p.slug, p.format, p.label, p.title, p.body, p.citations, p.prediction, p.revisits_post_id,
    p.fixture_ids, p.published_at, p.knowledge_as_of, p.writer,
    json_build_object('slug', o.slug, 'name', o.name, 'kind', o.kind, 'tagline', o.profile->>'tagline',
      'reach', o.reach, 'credibility', o.credibility, 'anonymous', o.anonymous,
      'team', case when t.id is null then null else json_build_object('id', t.id, 'slug', t.slug, 'name', t.name,
        'shortName', t.short_name, 'colors', json_build_object('primary', t.primary_color, 'secondary', t.secondary_color),
        'crest', t.crest) end) as outlet,
    case when a.id is null or o.anonymous then null
      else json_build_object('slug', a.slug, 'name', a.name, 'kind', a.kind) end as author
  from posts p join outlets o on o.id = p.outlet_id left join teams t on t.id = o.team_id
  left join people a on a.id = p.author_person_id`;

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
  return db<Row[]>`select * from (${SELECT(db)} where ${where} order by ${order}, p.id limit ${limit}) x`;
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
