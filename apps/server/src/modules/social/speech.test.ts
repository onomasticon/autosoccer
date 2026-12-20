import { PostResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { storiesBudgetSummary, storiesGate } from "../ledger/service.ts";
import { runScenario, type ScenarioResult } from "./scenario.ts";
import {
  MIN_MATCH,
  type SpeechClient,
  scriptOf,
  speechCost,
  speechFor,
  transcriptMatch,
  VOICES,
  voiceFor,
  voicePost,
} from "./speech.ts";

const USAGE = { textIn: 400, textOut: 120, audioOut: 600 };
/** A stand-in voice: says the script back (or what it's told), with fake mp3 bytes. */
const voice = (say?: (script: string) => string) => {
  const calls: Array<{ voice: string; instructions: string; script: string }> = [];
  const speak: SpeechClient = async (req) => {
    calls.push(req);
    return {
      audio: new TextEncoder().encode(`mp3:${req.script.length}`),
      transcript: say ? say(req.script) : req.script,
      usage: USAGE,
    };
  };
  return { speak, calls };
};

describe("speech/1: posts read aloud", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  const store = new MemoryReplayStore();
  const postOf = async (format: string, n = 0) =>
    (
      await t.db<
        { id: string; slug: string }[]
      >`select id, slug from posts where format = ${format} order by published_at, id`
    )[n]!;

  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, { seed: 20270209, team: "Red Rock Rovers", bench: [4], recall: [5], rounds: 5 });
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("queues the watchalong threads for speech when they're published, and nothing else", async () => {
    const jobs = await t.db<{ n: number }[]>`select count(*)::int as n from jobs where kind = 'stories.speech'`;
    const [threads] = await t.db<{ n: number }[]>`select count(*)::int as n from posts where format = 'watchalong'`;
    expect(jobs[0]!.n).toBe(threads!.n);
    expect(threads!.n).toBe(5);
  });

  it("voices a post once, in the host's voice, stores it and charges the stories account", async () => {
    const v = voice();
    const p = await postOf("watchalong");
    const out = await voicePost({ db: t.db, store, speak: v.speak, gate: storiesGate(t.db) }, p.id);
    expect(out.status).toBe("voiced");
    expect(v.calls).toHaveLength(1);
    expect(VOICES).toContain(v.calls[0]!.voice);
    expect(v.calls[0]!.instructions).toMatch(/watchalong host/);
    const [row] = await t.db<{ audio: { uri: string; voice: string; durationSec: number; match: number } }[]>`
      select audio from posts where id = ${p.id}`;
    expect(row!.audio).toMatchObject({ voice: v.calls[0]!.voice, durationSec: 30, match: 1 });
    expect(new TextDecoder().decode(await store.get(row!.audio.uri))).toMatch(/^mp3:/);
    expect((await storiesBudgetSummary(t.db, r.seasonId)).spentMicroUsd).toBe(speechCost(USAGE));
    // A retry finds the audio and calls nothing.
    expect((await voicePost({ db: t.db, store, speak: v.speak, gate: storiesGate(t.db) }, p.id)).status).toBe("voiced");
    expect(v.calls).toHaveLength(1);
    // The same host always gets the same voice.
    expect(voiceFor("host-a")).toBe(voiceFor("host-a"));
  });

  it("serves the audio and lists it on the post", async () => {
    const p = await postOf("watchalong");
    const app = createApp({ db: t.db, store });
    const res = PostResponse.parse(await (await app.request(`/api/v1/posts/${p.slug}`)).json());
    expect(res.post.audio).toMatchObject({ url: `/posts/${p.slug}/audio.mp3`, durationSec: 30 });
    const a = await app.request(`/api/v1/posts/${p.slug}/audio`);
    expect(a.status).toBe(200);
    expect(a.headers.get("content-type")).toBe("audio/mpeg");
    const other = await postOf("statement");
    expect((await app.request(`/api/v1/posts/${other.slug}/audio`)).status).toBe(404);
  });

  it("discards audio that strays from the post, and doesn't pay again on a retry", async () => {
    const v = voice((s) => `${s} And honestly, the manager has lost the dressing room.`);
    const p = await postOf("watchalong", 1);
    const out = await voicePost({ db: t.db, store, speak: v.speak, gate: storiesGate(t.db) }, p.id);
    expect(out).toMatchObject({ status: "skipped" });
    expect((out as { why: string }).why).toMatch(/didn't read the post as written/);
    const [row] = await t.db<{ audio: unknown }[]>`select audio from posts where id = ${p.id}`;
    expect(row!.audio).toBeNull();
    const again = await voicePost({ db: t.db, store, speak: v.speak, gate: storiesGate(t.db) }, p.id);
    expect(again).toEqual({ status: "skipped", why: "an earlier attempt failed" });
    expect(v.calls).toHaveLength(1);
  });

  it("only reads podcast and watchalong posts, and skips without budget or on an outage", async () => {
    const v = voice();
    const st = await postOf("statement");
    expect(await voicePost({ db: t.db, store, speak: v.speak, gate: storiesGate(t.db) }, st.id)).toEqual({
      status: "skipped",
      why: "statement isn't read aloud",
    });
    const down: SpeechClient = async () => {
      throw new Error("HTTP 503: overloaded");
    };
    const p2 = await postOf("watchalong", 2);
    expect(await voicePost({ db: t.db, store, speak: down, gate: storiesGate(t.db) }, p2.id)).toMatchObject({
      status: "skipped",
      why: expect.stringMatching(/^voice unavailable: HTTP 503/),
    });
    await t.db`insert into compute_transactions (season_id, team_id, pool, kind, amount_micro_usd, memo)
      values (${r.seasonId}, null, 'stories', 'charge', ${-(await storiesBudgetSummary(t.db, r.seasonId)).remainingMicroUsd}, 'test: spent')`;
    const p3 = await postOf("watchalong", 3);
    expect(await voicePost({ db: t.db, store, speak: v.speak, gate: storiesGate(t.db) }, p3.id)).toEqual({
      status: "skipped",
      why: "stories budget exhausted",
    });
    expect(v.calls).toHaveLength(0);
  });

  it("matches transcripts word for word, reads scores aloud, and is off without a key", () => {
    expect(transcriptMatch("Rovers lost 0 to 1, again.", "rovers lost 0 to 1 again")).toBe(1);
    expect(transcriptMatch("Rovers lost 0 to 1.", "Rovers lost 0 to 1, and the fans are furious.")).toBeLessThan(
      MIN_MATCH,
    );
    expect(transcriptMatch("One two three four five", "One two four five")).toBeLessThan(MIN_MATCH);
    expect(scriptOf({ title: "Full time", body: "Rovers 1–0 City." })).toBe("Full time.\n\nRovers 1 to 0 City.");
    expect(speechFor(t.db, store, {}, {})).toBeNull();
    expect(speechFor(t.db, store, { STORY_SPEECH: "off" }, { OPENAI_API_KEY: "x" })).toBeNull();
    expect(speechFor(t.db, store, {}, { OPENAI_API_KEY: "x" })).not.toBeNull();
  });
});
