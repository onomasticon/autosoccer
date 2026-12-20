import { PostListResponse, PostResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { managerRoundHook, seedManagers } from "../agents/service.ts";
import { syncMedia } from "../cast/media.ts";
import { syncCast } from "../cast/sync.ts";
import { offlineEditorialLlm } from "../editorial/offline.ts";
import { seedJournalists } from "../editorial/service.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { advanceSeason, createSeason, seedTeams } from "../league/service.ts";
import { knowledgeFor } from "./knowledge.ts";
import { publishPost, settlePredictions } from "./publish.ts";
import { checkPost } from "./validate.ts";

const MODEL = "claude-opus-5-5";

describe("social/1: typed posts from what a voice could know", () => {
  let t: TestDatabase;
  let seasonId: string;
  let r1: { id: string; home_team_id: string; completed_at: Date };
  let r2: { id: string; home_team_id: string };
  let channel: { id: string; host: string };
  let gossip: string;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    ({ seasonId } = await createSeason(t.db, {
      slug: "season-1",
      name: "Season 1",
      seed: 20261220,
      budgetPerTeamMicroUsd: 1_000_000,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      startsAt: new Date("2026-11-15T12:00:00Z"),
      roundIntervalMinutes: 240,
      playersPerTeam: 7,
    }));
    await seedManagers(t.db, seasonId, MODEL);
    await seedJournalists(t.db, MODEL);
    const worker = createWorker({
      db: t.db,
      handlers: buildHandlers({
        db: t.db,
        store: new MemoryReplayStore(),
        llm: offlineManagerLlm(MODEL),
        editorialLlm: offlineEditorialLlm(MODEL),
        halfDurationSec: 30,
      }),
    });
    const hook = managerRoundHook(t.db);
    // Play round 1 only.
    for (let i = 0; i < 20; i++) {
      await advanceSeason(t.db, seasonId, { beforeRound: hook });
      await worker.drain();
      const [open] = await t.db<{ round: number }[]>`
        select min(round)::int as round from fixtures where season_id = ${seasonId} and status <> 'completed'`;
      if ((open?.round ?? 99) > 1) break;
    }
    [r1] = await t.db`select f.id, f.home_team_id, m.completed_at from fixtures f join matches m on m.fixture_id = f.id
      where f.season_id = ${seasonId} and f.round = 1 and m.status = 'completed' order by f.id limit 1`;
    [r2] = await t.db`select id, home_team_id from fixtures where season_id = ${seasonId} and round = 2
      and ${r1!.home_team_id} in (home_team_id, away_team_id) limit 1`;
    await syncCast(t.db);
    await syncMedia(t.db);
    const [c] = await t.db<{ id: string; host: string }[]>`
      select o.id, r.person_id as host from outlets o join person_roles r on r.outlet_id = o.id
      where o.kind = 'fan-channel' and o.team_id = ${r1!.home_team_id}`;
    channel = c!;
    gossip = (await t.db<{ id: string }[]>`select id from outlets where kind = 'gossip'`)[0]!.id;
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("knows a played match's facts, but only a future fixture's pre-match facts", async () => {
    const before = await knowledgeFor(t.db, [r1.id], new Date(r1.completed_at.getTime() - 1000));
    expect(before.played).toEqual([]);
    expect(before.facts.facts.some((f) => f.kind === "score")).toBe(false); // no spoilers
    const after = await knowledgeFor(t.db, [r1.id, r2.id], new Date());
    expect(after.played.map((p) => p.fixtureId)).toEqual([r1.id]);
    expect(after.upcoming.length).toBeGreaterThan(0);
    expect(after.facts.facts.some((f) => f.kind === "score")).toBe(true);
  });

  it("checks labels, citations, quotes, scorelines, private incidents and hedging", async () => {
    const k = await knowledgeFor(t.db, [r1.id, r2.id], new Date());
    const score = k.facts.facts.find((f) => f.kind === "score")!;
    const ok = {
      title: "What a result",
      body: "I've seen worse days, but not many. On to the next one.",
      citations: [{ factId: score.id, text: "The final score" }],
    };
    expect(checkPost(ok, { format: "reaction", label: "opinion", knowledge: k.facts })).toEqual([]);
    const errs = (d: object, ctx: object = {}) =>
      checkPost({ ...ok, ...d }, { format: "reaction", label: "opinion", knowledge: k.facts, ...ctx }).join(" | ");
    expect(errs({}, { format: "rumour" })).toMatch(/labelled rumour/);
    expect(errs({ citations: [{ factId: "made:up", text: "x" }] })).toMatch(/unknown fact id/);
    expect(errs({ citations: [] })).toMatch(/cite at least one/);
    expect(errs({ body: "The manager said “we were robbed” after it." })).toMatch(/quotation marks/);
    expect(errs({ body: "Nine goals is a lot, it finished 9–8 in the end." })).toMatch(/9–8 isn't an official score/);
    expect(errs({ body: "Their winner came in the 63rd minute, sadly." })).toMatch(/football minutes/);
    expect(errs({ body: "The striker will start next week, no doubt about it." }, { upcoming: k.upcoming })).toMatch(
      /as a prediction/,
    );
    expect(errs({ body: "I reckon the striker will start next week, mark my words." }, { upcoming: k.upcoming })).toBe(
      "",
    );
    expect(
      checkPost(
        { title: "Whispers", body: "Word is there was a bust-up in the dressing room this week.", citations: [] },
        { format: "rumour", label: "rumour", knowledge: k.facts },
      ).join(),
    ).toMatch(/no private incidents/);
    expect(errs({ body: "This is all Claude's fault, honestly. What a shambles." })).toMatch(/AI model/);
  });

  it("publishes once per key, keeps originals unedited, and links a revisit", async () => {
    const k = await knowledgeFor(t.db, [r1.id, r2.id], new Date());
    const score = k.facts.facts.find((f) => f.kind === "score")!;
    const [starter] = (k.facts.match!.lineups.home ?? []).slice(0, 1);
    const base = {
      outletId: channel.id,
      authorPersonId: channel.host,
      format: "reaction" as const,
      label: "prediction" as const,
      knowledge: k.facts,
      upcoming: k.upcoming,
      fixtureIds: [r1.id, r2.id],
      knowledgeAsOf: new Date(),
      writer: { kind: "offline" as const, model: null },
    };
    const first = await publishPost(t.db, {
      ...base,
      draft: {
        title: `${starter!.name} must not start next week`,
        body: "That was not good enough. I'd expect changes next time, and I'd start with the front line.",
        citations: [{ factId: score.id, text: "The final score" }],
      },
      prediction: {
        claim: `${starter!.name} won't start the next match`,
        fixtureId: r2.id,
        test: { kind: "player-starts", playerId: starter!.playerId, expected: false },
      },
      dedupeKey: "test:reaction:1",
    });
    expect(first).toMatchObject({ ok: true, created: true });
    const again = await publishPost(t.db, {
      ...base,
      draft: { title: "Other", body: "Something else entirely here.", citations: [] },
      dedupeKey: "test:reaction:1",
    });
    expect(again).toMatchObject({ ok: true, created: false });
    if (!first.ok) throw new Error("unreachable");

    await expect(t.db`update posts set body = 'I never said that.' where id = ${first.id}`).rejects.toThrow(
      /never edited/,
    );
    await expect(
      t.db`update posts set prediction = prediction || '{"claim":"something else"}' where id = ${first.id}`,
    ).rejects.toThrow(/never edited/);

    const revisit = await publishPost(t.db, {
      ...base,
      label: "opinion",
      format: "revisit",
      draft: {
        title: "I might have been hasty",
        body: "Looking back at it, I went in too hard. The record is the record.",
        citations: [{ factId: score.id, text: "The final score" }],
      },
      prediction: null,
      revisitsPostId: first.id,
      publishedAt: new Date(Date.now() + 1000),
      knowledgeAsOf: new Date(Date.now() + 500),
      dedupeKey: "test:revisit:1",
    });
    expect(revisit).toMatchObject({ ok: true });
    // Only its own posts, and only after them.
    const other = await publishPost(t.db, {
      ...base,
      outletId: gossip,
      label: "opinion",
      format: "revisit",
      draft: {
        title: "Ha",
        body: "Revisiting someone else's take here.",
        citations: [{ factId: score.id, text: "x" }],
      },
      prediction: null,
      revisitsPostId: first.id,
      publishedAt: new Date(Date.now() + 2000),
      knowledgeAsOf: new Date(),
      dedupeKey: "test:revisit:2",
    });
    expect(other).toMatchObject({ ok: false, errors: ["a voice can only revisit its own posts"] });

    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const list = PostListResponse.parse(await (await app.request(`/api/v1/posts?fixture=${r1.id}`)).json());
    expect(list.posts.map((p) => p.format)).toEqual(["revisit", "reaction"]);
    const orig = list.posts[1]!;
    expect(orig.revisitedBy.map((r) => r.title)).toEqual(["I might have been hasty"]);
    expect(orig.citations[0]!.source.table).toBe("matches");
    expect(orig.author?.name).toBeTruthy();
    expect(orig.prediction).toMatchObject({ outcome: null });
    const one = PostResponse.parse(await (await app.request(`/api/v1/posts/${list.posts[0]!.slug}`)).json());
    expect(one.post.revisits!.slug).toBe(orig.slug);
    expect((await app.request("/api/v1/posts/nope")).status).toBe(404);
  });

  it("settles a prediction from the record once the fixture is played", async () => {
    expect(await settlePredictions(t.db)).toBe(0); // round 2 not played yet
    const [m] = await t.db<{ id: string }[]>`select id from fixtures where id = ${r2.id}`;
    expect(m).toBeTruthy();
    // Play round 2.
    const worker = createWorker({
      db: t.db,
      handlers: buildHandlers({
        db: t.db,
        store: new MemoryReplayStore(),
        llm: offlineManagerLlm(MODEL),
        editorialLlm: offlineEditorialLlm(MODEL),
        halfDurationSec: 30,
      }),
    });
    for (let i = 0; i < 20; i++) {
      await advanceSeason(t.db, seasonId, { beforeRound: managerRoundHook(t.db) });
      await worker.drain();
      const [done] = await t.db`select 1 from matches where fixture_id = ${r2.id} and status = 'completed'`;
      if (done) break;
    }
    expect(await settlePredictions(t.db)).toBe(1);
    const [p] = await t.db<{ prediction: { outcome: string; resolvedAt: string } }[]>`
      select prediction from posts where dedupe_key = 'test:reaction:1'`;
    expect(["right", "wrong"]).toContain(p!.prediction.outcome);
    expect(await settlePredictions(t.db)).toBe(0); // settled once
  }, 120_000);
});
