import { PostListResponse, StoryListResponse, StoryResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { processRound, tickStories, withdrawStory } from "./engine.ts";
import { runScenario, type ScenarioResult } from "./scenario.ts";
import { offlineDraft } from "./writer.ts";

// Seed 20270101: Red Rock Rovers' clear leading scorer (Max Ruiz) after three rounds, and a round-4
// draw without him. The scenario only changes that club's starters; the engine just reads the record.
const SEED = 20270101;
/** The selection story's posts: fan lore (lore.test.ts) may join a round too. */
const LORE = new Set(["cult-hero", "running-joke", "running-joke-ends"]);
const storyRoles = (s: { posts: Array<{ role: string }> }) => s.posts.map((p) => p.role).filter((r) => !LORE.has(r));
const TEAM = "Red Rock Rovers";

async function postsOf(t: TestDatabase) {
  return t.db<
    {
      slug: string;
      title: string;
      body: string;
      format: string;
      label: string;
      role: string;
      outlet: string;
      prediction: { outcome: string | null } | null;
      revisits_post_id: string | null;
      story_id: string | null;
    }[]
  >`select p.slug, p.title, p.body, p.format, p.label, p.dedupe_key as role, o.name as outlet, p.prediction,
      p.revisits_post_id, p.story_id from posts p join outlets o on o.id = p.outlet_id order by p.published_at, p.id`;
}

describe("story/1: the leading scorer comes back", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, { seed: SEED, team: TEAM, bench: [4], recall: [5], rounds: 5 });
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("finds nothing to write about in routine rounds: just the round thread", async () => {
    for (const s of r.rounds.slice(0, 3)) {
      expect(s.events).toEqual([]);
      expect(storyRoles(s)).toEqual(["round-thread"]);
    }
    // The thread lists that round's results, not earlier meetings between the clubs.
    for (const p of (await postsOf(t)).filter((x) => x.format === "watchalong")) {
      expect(p.body).not.toMatch(/Earlier meeting/);
      expect(p.body.split("\n\n")[0]!.match(/\d–\d/g)).toHaveLength(2);
    }
  });

  it("opens a selection story from the record, with different voices taking different sides", () => {
    const r4 = r.rounds[3]!;
    expect(r4.events).toEqual([{ kind: "left-out", player: "Max Ruiz", team: TEAM }]);
    expect(r4.stories).toEqual([expect.objectContaining({ status: "open" })]);
    expect(storyRoles(r4)).toEqual(["critic", "defender", "analyst", "round-thread"]);
  });

  it("never gives a reason for the selection that isn't on record", async () => {
    const all = await postsOf(t);
    for (const p of all)
      expect(p.body).not.toMatch(/\b(because|dropped for|punish|disciplin|row with|fell out|injur)/i);
    const critic = all.find((p) => p.format === "reaction")!;
    expect(critic.body).toMatch(/No reason for it is on the record/);
  });

  it("settles the fan channel's prediction and resolves the story with a revisit that links the original", async () => {
    const r5 = r.rounds[4]!;
    expect(r5.events).toEqual([{ kind: "returned", player: "Max Ruiz", team: TEAM }]);
    expect(r5.stories).toEqual([expect.objectContaining({ status: "resolved" })]);
    expect(storyRoles(r5)).toEqual(["revisit-right", "round-thread"]);
    const all = await postsOf(t);
    const critic = all.find((p) => p.format === "reaction")!;
    const revisit = all.find((p) => p.format === "revisit")!;
    expect(critic.prediction?.outcome).toBe("right");
    expect(revisit.outlet).toBe(critic.outlet);
    expect(revisit.story_id).toBe(critic.story_id);
    const [orig] = await t.db<{ id: string }[]>`select id from posts where slug = ${critic.slug}`;
    expect(revisit.revisits_post_id).toBe(orig!.id);
  });

  it("serves the story's timeline in order: event, posts, the return, the revisit", async () => {
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const list = StoryListResponse.parse(await (await app.request("/api/v1/stories?team=red-rock-rovers")).json());
    expect(list.stories).toHaveLength(1);
    const s = StoryResponse.parse(await (await app.request(`/api/v1/stories/${list.stories[0]!.slug}`)).json());
    expect(s.story).toMatchObject({
      status: "resolved",
      openedRound: 4,
      lastRound: 5,
      postCount: 4,
      player: { name: "Max Ruiz" },
    });
    expect(s.story.resolution).toMatch(/started again in round 5/);
    expect(s.timeline.map((i) => (i.type === "event" ? i.kind : i.post.format))).toEqual([
      "left-out",
      "reaction",
      "statement",
      "analysis",
      "returned",
      "revisit",
    ]);
    expect(s.timeline[0]).toMatchObject({ type: "event", text: expect.stringMatching(/No reason is on record/) });
    const post = s.timeline.find((i) => i.type === "post")!;
    expect(post.type === "post" && post.post.story?.slug).toBe(s.story.slug);
    expect((await app.request("/api/v1/stories/nope")).status).toBe(404);
  });

  it("is idempotent: processing a round again publishes nothing", async () => {
    const before = (await postsOf(t)).length;
    const again = await processRound(t.db, r.seasonId, 4);
    expect(again).toEqual(r.rounds[3]);
    expect(await tickStories(t.db)).toEqual([]); // every played round is already marked
    expect((await postsOf(t)).length).toBe(before);
  });
});

describe("story/1: the leading scorer stays out", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, { seed: SEED, team: TEAM, bench: [4, 5], rounds: 5 });
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("marks the prediction wrong and the fan channel owns it, keeping the original", async () => {
    const r5 = r.rounds[4]!;
    expect(r5.events).toEqual([{ kind: "stayed-out", player: "Max Ruiz", team: TEAM }]);
    expect(r5.stories).toEqual([expect.objectContaining({ status: "developing" })]);
    expect(storyRoles(r5)).toEqual(["revisit-wrong", "round-thread"]);
    const all = await postsOf(t);
    expect(all.find((p) => p.format === "reaction")!.prediction?.outcome).toBe("wrong");
    expect(all.find((p) => p.format === "revisit")!.body).toMatch(/marked wrong/);
  });
});

describe("story/1: a player who hasn't been starting isn't 'left out'", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  beforeAll(async () => {
    t = await createTestDatabase();
    // Out for rounds 4, 5 and 6: the story opens once (round 4) and develops; it never reopens.
    r = await runScenario(t.db, { seed: SEED, team: TEAM, bench: [4, 5, 6], rounds: 6 });
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("opens one story for the change, never a new one for a player already out", async () => {
    expect(r.rounds.flatMap((s) => s.events.filter((e) => e.kind === "left-out")).length).toBe(1);
    // Close the story by hand: the next round still finds no fresh 'left-out' (he didn't start last time).
    await t.db`update stories set status = 'fizzled'`;
    await t.db`delete from story_rounds where round = 6`;
    await t.db`delete from story_events where round = 6`;
    const again = await processRound(t.db, r.seasonId, 6);
    expect(again.events).toEqual([]);
  });

  it("withdraws a story without editing or deleting anything, and keeps it readable", async () => {
    const [s] = await t.db<{ slug: string }[]>`select slug from stories limit 1`;
    const before = await postsOf(t);
    const res = await withdrawStory(t.db, s!.slug, "It was generated from a misread of the record.");
    expect(res).toEqual({ story: true, posts: before.filter((p) => p.story_id).length });
    expect(await withdrawStory(t.db, s!.slug, "It was generated from a misread of the record.")).toEqual({
      story: false,
      posts: 0,
    });
    const after = await postsOf(t);
    expect(after.map((p) => p.body)).toEqual(before.map((p) => p.body)); // nothing edited or deleted
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const feed = PostListResponse.parse(await (await app.request("/api/v1/posts")).json());
    expect(feed.posts.some((p) => p.story)).toBe(false);
    expect(StoryListResponse.parse(await (await app.request("/api/v1/stories")).json()).stories).toEqual([]);
    const story = StoryResponse.parse(await (await app.request(`/api/v1/stories/${s!.slug}`)).json());
    expect(story.story.status).toBe("withdrawn");
    const post = story.timeline.find((i) => i.type === "post");
    expect(post?.type === "post" && post.post.withdrawn?.reason).toMatch(/misread/);
    await expect(withdrawStory(t.db, s!.slug, "short")).rejects.toThrow(/reason/);
  });
});

describe("story/1: nobody is left out", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, { seed: SEED, team: TEAM, bench: [], rounds: 5, maxPosts: 1 });
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("escalates nothing: no events, no stories, one routine thread a round", async () => {
    expect(r.rounds.flatMap((s) => s.events)).toEqual([]);
    expect(r.rounds.every((s) => s.posts.length === 1 && s.posts[0]!.role === "round-thread")).toBe(true);
    const [n] = await t.db<{ n: number }[]>`select count(*)::int as n from stories`;
    expect(n!.n).toBe(0);
  });

  it("marks old rounds processed without posting when switched on late", async () => {
    await t.db`delete from story_rounds where round = 5`;
    await t.db`delete from posts where knowledge_as_of > (select max(completed_at) from matches m join fixtures f on f.id = m.fixture_id where f.round = 4)`;
    const later = new Date(Date.now() + 3 * 86400_000);
    expect(await tickStories(t.db, { now: later })).toEqual([]);
    const [row] = await t.db<
      { summary: { skippedAsStale?: boolean } }[]
    >`select summary from story_rounds where round = 5`;
    expect(row!.summary.skippedAsStale).toBe(true);
  });
});

describe("story/1 writer", () => {
  it("writes the same words for the same key, and different words for another", () => {
    const spec = {
      role: "critic" as const,
      key: "a",
      player: "Max Ruiz",
      team: "Red Rock Rovers",
      opponent: "Harbour City",
      result: "L" as const,
      goalsFor: 0,
      goalsAgainst: 1,
      goalsBefore: 2,
      replacements: ["Nell Hart"],
      outletName: "RRR Terrace TV",
      facts: {},
    };
    expect(offlineDraft(spec)).toEqual(offlineDraft(spec));
    const keys = new Set(["a", "b", "c", "d", "e", "f"].map((key) => offlineDraft({ ...spec, key }).title));
    expect(keys.size).toBeGreaterThan(1);
    expect(offlineDraft(spec).body).toMatch(/2 league goals this season, and Nell Hart started instead/);
    // Without a single named replacement on record, it says nothing about who came in.
    const none = offlineDraft({ ...spec, replacements: [] }).body;
    expect(none).toMatch(/2 league goals this season\./);
    expect(none).not.toMatch(/side was changed|instead/);
  });

  it("revisits a right call when the player returns and scores, citing the goal (the issue's demo arc)", () => {
    const fact = (id: string, kind: "score" | "lineup" | "goal") => ({
      id,
      kind,
      statement: id,
      value: null,
      source: { table: "matches", id: "m" },
    });
    const spec = {
      role: "revisit-right" as const,
      key: "r",
      player: "Max Ruiz",
      team: "Red Rock Rovers",
      opponent: "Northgate Comets",
      result: "W" as const,
      goalsFor: 2,
      goalsAgainst: 0,
      goalsBefore: 2,
      goalsInMatch: 1,
      replacements: [],
      outletName: "RRR Terrace TV",
      facts: {
        score: fact("match:m:score", "score"),
        lineup: fact("match:m:lineup:home", "lineup"),
        goal: fact("match:m:goal:1", "goal"),
      },
    };
    const d = offlineDraft(spec);
    expect(d.title).toBe("Max Ruiz is back, and scoring");
    expect(d.body).toMatch(/Max Ruiz started this time and scored, and/);
    expect(d.citations.map((c) => c.factId)).toEqual(["match:m:score", "match:m:lineup:home", "match:m:goal:1"]);
    const quiet = offlineDraft({ ...spec, goalsInMatch: 0 });
    expect(quiet.title).toBe("Max Ruiz is back in the side");
    expect(quiet.citations.map((c) => c.factId)).not.toContain("match:m:goal:1");
  });
});
