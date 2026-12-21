/** Round shows (show/1): the latest editions, the archive, an edition, and its audio. */
import {
  SHOW_CONTRACT,
  type ShowEdition,
  ShowListResponse,
  ShowResponse,
  type ShowSummary,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import { Hono } from "hono";
import { contractJson, notFound } from "../http.ts";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

interface Row {
  id: string;
  slug: string;
  programme: ShowSummary["programme"];
  title: string;
  league_slug: string;
  league_name: string;
  season_slug: string;
  season_name: string;
  round: number;
  status: ShowSummary["status"] | "superseded";
  version: number;
  duration_sec: number | null;
  published_at: Date | null;
  voiced: boolean;
  cutoff: Date;
  rundown:
    | (Pick<ShowEdition, "speakers" | "chapters" | "cues" | "notes" | "writer"> & { audio: Record<string, string> })
    | null;
}

const SELECT = (db: Db) => db`
  select e.id, e.slug, e.programme, e.title, l.slug as league_slug, l.name as league_name, s.slug as season_slug,
    s.name as season_name, e.round, e.status, e.version, e.duration_sec, e.published_at, e.voiced, e.cutoff, e.rundown
  from show_editions e join leagues l on l.id = e.league_id join seasons s on s.id = e.season_id`;

const summary = (r: Row): ShowSummary => ({
  slug: r.slug,
  programme: r.programme,
  title: r.title,
  league: { slug: r.league_slug, name: r.league_name },
  season: { slug: r.season_slug, name: r.season_name },
  round: r.round,
  status: r.status === "superseded" ? "published" : r.status,
  version: r.version,
  durationSec: r.duration_sec,
  publishedAt: r.published_at?.toISOString() ?? null,
  voiced: r.voiced,
});

export async function showList(db: Db, q: { league?: string; season?: string }): Promise<ShowListResponse> {
  const [league] = await db<{ id: string }[]>`
    select id from leagues where (${q.league ?? null}::text is null and status = 'active') or slug = ${q.league ?? null}
    order by created_at limit 1`;
  if (!league) return { contract: SHOW_CONTRACT, latest: [], archive: [] };
  const rows = await db<Row[]>`${SELECT(db)} where e.league_id = ${league.id} and e.status <> 'superseded'
    and (${q.season ?? null}::text is null or s.slug = ${q.season ?? null})
    order by s.created_at desc, e.round desc, e.programme limit 200`;
  const latest: ShowSummary[] = [];
  for (const p of ["rewind", "after-the-whistle"] as const) {
    const mine = rows.filter((r) => r.programme === p);
    const pick = mine.find((r) => r.status === "published") ?? mine.find((r) => r.status === "preparing");
    if (pick) latest.push(summary(pick));
  }
  return { contract: SHOW_CONTRACT, latest, archive: rows.filter((r) => r.status === "published").map(summary) };
}

export async function showEdition(db: Db, slug: string): Promise<ShowEdition | null> {
  const [r] = await db<Row[]>`${SELECT(db)} where e.slug = ${slug}`;
  if (!r) return null;
  return {
    ...summary(r),
    cutoff: r.cutoff.toISOString(),
    speakers: r.rundown?.speakers ?? [],
    chapters: r.status === "published" ? (r.rundown?.chapters ?? []) : [],
    cues: r.status === "published" ? (r.rundown?.cues ?? []) : [],
    notes: r.rundown?.notes ?? [],
    writer: r.rundown?.writer ?? { kind: "offline", model: null },
  };
}

export function showRoutes(deps: { db: Db; store?: ReplayStore }) {
  const { db, store } = deps;
  const r = new Hono();
  r.get("/shows", async (c) => {
    const q = (k: string) => (c.req.query(k) && SLUG.test(c.req.query(k)!) ? c.req.query(k)! : undefined);
    return contractJson(c, ShowListResponse, await showList(db, { league: q("league"), season: q("season") }));
  });
  r.get("/shows/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Show");
    const e = await showEdition(db, slug);
    if (!e) return notFound(c, "Show");
    return contractJson(c, ShowResponse, { contract: SHOW_CONTRACT, edition: e });
  });
  r.get("/shows/:slug/audio/:line", async (c) => {
    const slug = c.req.param("slug");
    const line = c.req.param("line").replace(/\.mp3$/, "");
    if (!SLUG.test(slug) || !/^[a-z0-9-]+$/i.test(line) || !store) return notFound(c, "Audio");
    const [e] = await db<{ rundown: { audio?: Record<string, string> } | null }[]>`
      select rundown from show_editions where slug = ${slug} and status = 'published'`;
    const uri = e?.rundown?.audio?.[line];
    if (!uri) return notFound(c, "Audio");
    const bytes = await store.get(uri).catch(() => null);
    if (!bytes) return notFound(c, "Audio file");
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "content-type": "audio/mpeg",
      "content-length": String(bytes.byteLength),
      "cache-control": "public, max-age=31536000, immutable",
    });
  });
  return r;
}
