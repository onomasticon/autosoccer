import {
  ClubStaffResponse,
  DEVELOPING_STORY_CONTRACT,
  LeagueCastResponse,
  OutletResponse,
  PersonProfile,
  PostListResponse,
  PostResponse,
  StoryListResponse,
  StoryResponse,
  SupporterMoodResponse,
  VoicesResponse,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import { Hono } from "hono";
import { contractJson, notFound } from "../http.ts";
import { listResponse, post, posts, stories, story } from "../social/read.ts";
import { personProfile } from "./read.ts";
import { clubStaff, leagueCast } from "./staff.ts";
import { outlet, supporterMoodOf, voices } from "./voices.ts";

const SLUG = /^[a-z0-9-]{1,80}$/;

/** People (cast/1) and the league's voices (media/1). */
export function castRoutes({ db, store }: { db: Db; store?: ReplayStore }) {
  const r = new Hono();
  r.get("/people/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Person");
    const p = await personProfile(db, slug);
    if (!p) return notFound(c, "Person");
    return contractJson(c, PersonProfile, p);
  });
  r.get("/voices", async (c) => contractJson(c, VoicesResponse, await voices(db)));
  r.get("/voices/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Outlet");
    const o = await outlet(db, slug);
    if (!o) return notFound(c, "Outlet");
    return contractJson(c, OutletResponse, o);
  });
  // Posts (social/1): ?outlet=, ?person= or ?fixture= narrows the feed.
  r.get("/posts", async (c) => {
    const q = (k: string) => c.req.query(k);
    const slug = (k: string) => (q(k) && SLUG.test(q(k)!) ? q(k)! : null);
    const fixture = q("fixture");
    if (fixture && !/^[0-9a-f-]{36}$/.test(fixture)) return notFound(c, "Fixture");
    const filter = slug("outlet")
      ? { outletSlug: slug("outlet")! }
      : slug("person")
        ? { personSlug: slug("person")! }
        : fixture
          ? { fixtureId: fixture }
          : { feed: true as const };
    const limit = Number(q("limit") ?? 30) || 30;
    return contractJson(c, PostListResponse, listResponse(await posts(db, filter, limit)));
  });
  r.get("/posts/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Post");
    const p = await post(db, slug);
    if (!p) return notFound(c, "Post");
    return contractJson(c, PostResponse, { contract: "social/1", post: p });
  });
  // speech/1: a post's audio (the post read aloud), from the replay store.
  r.get("/posts/:slug/audio", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug) || !store) return notFound(c, "Audio");
    const [p] = await db<{ audio: { uri: string } | null }[]>`
      select audio from posts where slug = ${slug} and withdrawn_at is null`;
    if (!p?.audio) return notFound(c, "Audio");
    const bytes = await store.get(p.audio.uri).catch(() => null);
    if (!bytes) return notFound(c, "Audio file");
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "content-type": "audio/mpeg",
      "content-length": String(bytes.byteLength),
      "cache-control": "public, max-age=31536000, immutable",
    });
  });
  // The people around a club (cast/1 staff): advice from the record; the AI manager decides.
  r.get("/teams/:slug/staff", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Team");
    const s = await clubStaff(db, slug);
    if (!s) return notFound(c, "Team");
    return contractJson(c, ClubStaffResponse, s);
  });
  r.get("/leagues/:slug/cast", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "League");
    const l = await leagueCast(db, slug);
    if (!l) return notFound(c, "League");
    return contractJson(c, LeagueCastResponse, l);
  });
  // consequences/1: how a club's supporters feel, from its results.
  r.get("/teams/:slug/supporters", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Team");
    const m = await supporterMoodOf(db, slug);
    if (!m) return notFound(c, "Team");
    return contractJson(c, SupporterMoodResponse, m);
  });
  // Developing stories (story/1): ?team= or ?season= narrows them.
  r.get("/stories", async (c) => {
    const q = (k: string) => (c.req.query(k) && SLUG.test(c.req.query(k)!) ? c.req.query(k)! : undefined);
    const player = c.req.query("player");
    if (player && !/^[0-9a-f-]{36}$/.test(player)) return notFound(c, "Player");
    const list = await stories(
      db,
      { teamSlug: q("team"), seasonSlug: q("season"), playerId: player },
      Number(c.req.query("limit") ?? 20) || 20,
    );
    return contractJson(c, StoryListResponse, { contract: DEVELOPING_STORY_CONTRACT, stories: list });
  });
  r.get("/stories/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Story");
    const s = await story(db, slug);
    if (!s) return notFound(c, "Story");
    return contractJson(c, StoryResponse, { contract: DEVELOPING_STORY_CONTRACT, ...s });
  });
  return r;
}
