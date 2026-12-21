import { ShowListResponse, ShowResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { showsGate } from "../ledger/service.ts";
import { runScenario, type ScenarioResult } from "../social/scenario.ts";
import type { SpeechClient } from "../social/speech.ts";
import { roundFacts } from "./facts.ts";
import { type ProduceDeps, produceEdition } from "./produce.ts";
import { reconcileShows, SHOW_JOB } from "./reconcile.ts";

/** A stand-in voice: says exactly the script, 20 audio tokens a second at 2.5 words a second. */
const voice =
  (calls: string[] = [], fail = false): SpeechClient =>
  async ({ script }) => {
    if (fail) throw new Error("voice provider down");
    calls.push(script);
    const words = script.split(/\s+/).length;
    return {
      audio: new Uint8Array([1, 2, 3]),
      transcript: script,
      usage: { textIn: 50, textOut: words, audioOut: Math.ceil((words / 2.5) * 20) },
    };
  };

describe("show/1 Rewind: produced on deployment, once, from the record", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  const store = new MemoryReplayStore();
  const calls: string[] = [];
  let deps: ProduceDeps;
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, { seed: 20270209, team: "Red Rock Rovers", bench: [], rounds: 2, store });
    deps = { db: t.db, store, llm: null, speak: voice(calls), gate: showsGate(t.db) };
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("never cites a meeting from the covered round or later, even when matches ran ahead of schedule", async () => {
    for (const round of [1, 2]) {
      const f = await roundFacts(t.db, store, r.seasonId, round, new Date());
      for (const x of f.fixtures) if (x.lastMeeting) expect(x.lastMeeting.round).toBeLessThan(round);
      if (round === 1) expect(f.fixtures.every((x) => x.lastMeeting === null)).toBe(true);
    }
  });

  it("queues the latest completed round on startup, ahead of other work, and only once", async () => {
    const q = await reconcileShows(t.db, { programmes: ["rewind"] });
    expect(q).toEqual([`${SHOW_JOB}:rewind:${r.seasonId}:2:0`]);
    const [job] = await t.db<{ run_at: Date }[]>`select run_at from jobs where kind = ${SHOW_JOB}`;
    expect(job!.run_at.getTime()).toBe(0);
    expect(await reconcileShows(t.db, { programmes: ["rewind"] })).toEqual([]); // a restart queues nothing new
    const [e] = await t.db<{ status: string }[]>`select status from show_editions`;
    expect(e!.status).toBe("preparing");
  });

  it("produces one edition even when two workers race, and pays for each line once", async () => {
    const [a, b] = await Promise.all([
      produceEdition(deps, { seasonId: r.seasonId, round: 2, programme: "rewind" }),
      produceEdition(deps, { seasonId: r.seasonId, round: 2, programme: "rewind" }),
    ]);
    expect([a.status, b.status].sort()).toEqual(["published", "skipped"]);
    const again = await produceEdition(deps, { seasonId: r.seasonId, round: 2, programme: "rewind" });
    expect(again.status).toBe("skipped");
    const [n] = await t.db<{ n: number; lines: number }[]>`
      select count(*)::int as n, count(distinct idempotency_key)::int as lines from agent_runs where agent_kind = 'show' and purpose = 'speech' and status = 'succeeded'`;
    expect(n!.n).toBe(n!.lines);
    expect(calls.length).toBe(n!.n);
  });

  it("covers every fixture and goal in kickoff order, results only after their highlights", async () => {
    const app = createApp({ db: t.db, store });
    const list = ShowListResponse.parse(await (await app.request("/api/v1/shows")).json());
    expect(list.latest.map((s) => [s.programme, s.round, s.status])).toEqual([["rewind", 2, "published"]]);
    const { edition: e } = ShowResponse.parse(
      await (await app.request(`/api/v1/shows/${list.latest[0]!.slug}`)).json(),
    );
    const fixtures = await t.db<{ id: string; home: string; away: string; hs: number; as: number; match_id: string }[]>`
      select f.id, h.name as home, a.name as away, m.home_score as hs, m.away_score as as, m.id as match_id
      from fixtures f join teams h on h.id = f.home_team_id join teams a on a.id = f.away_team_id join matches m on m.fixture_id = f.id
      where f.season_id = ${r.seasonId} and f.round = 2 order by f.scheduled_at, f.id`;
    const matchChapters = e.chapters.filter((c) => c.kind === "match");
    expect(matchChapters.map((c) => c.fixtureId)).toEqual(fixtures.map((f) => f.id));
    // Spoiler-safe titles: no scores.
    for (const c of e.chapters) expect(c.title).not.toMatch(/\d\s*[–-]\s*\d/);
    for (const f of fixtures) {
      const clips = e.cues.filter((c) => c.kind === "clip" && c.matchId === f.match_id);
      const result = e.cues.find(
        (c) => c.kind === "card" && c.card.type === "result" && c.card.matchId === f.match_id,
      )!;
      expect(result).toBeDefined();
      for (const c of clips) expect(c.at + c.dur).toBeLessThanOrEqual(result.at + 0.01);
      // Every official goal is inside a live clip.
      const [m] = await t.db<
        { events: Array<{ type: string; tick: number }> }[]
      >`select events from matches where id = ${f.match_id}`;
      for (const g of m!.events.filter((x) => x.type === "goal"))
        expect(clips.some((c) => c.kind === "clip" && !c.replay && c.fromTick <= g.tick && g.tick <= c.toTick)).toBe(
          true,
        );
    }
    // The table comes after the last match; speech never overlaps.
    const table = e.cues.find((c) => c.kind === "card" && c.card.type === "table")!;
    const lastResult = e.cues.filter((c) => c.kind === "card" && c.card.type === "result").at(-1)!;
    expect(table.at).toBeGreaterThan(lastResult.at);
    const speech = e.cues.filter((c) => c.kind === "speech").sort((a, b) => a.at - b.at);
    for (let i = 1; i < speech.length; i++)
      expect(speech[i]!.at).toBeGreaterThanOrEqual(speech[i - 1]!.at + speech[i - 1]!.dur);
    expect(e.voiced).toBe(true);
    expect(speech.every((s) => s.kind === "speech" && s.audioUrl?.startsWith(`/shows/${e.slug}/audio/`))).toBe(true);
    const audio = await app.request(`/api/v1${(speech[0] as { audioUrl: string }).audioUrl}`);
    expect(audio.headers.get("content-type")).toBe("audio/mpeg");
  });

  it("retries a take that strays from the script, and stores the second take under a valid key", async () => {
    let first = true;
    const strays: SpeechClient = async (req) => {
      const r = await voice()(req);
      if (first) {
        first = false;
        return { ...r, transcript: "Of course. Please let me know what you'd like me to read." };
      }
      return r;
    };
    const { voiceLines } = await import("./voice.ts");
    const out = await voiceLines(
      { db: t.db, store, speak: strays, gate: showsGate(t.db) },
      {
        slug: "retry-check",
        seasonId: r.seasonId,
        agentId: (await t.db<{ id: string }[]>`select league_id as id from seasons where id = ${r.seasonId}`)[0]!.id,
        lines: [
          {
            id: "l1",
            speaker: "rewind-narrator",
            text: "Let's see that again.",
            label: "narration",
            sources: [],
            facts: [],
            priority: 1,
          },
        ],
        voiceOf: () => ({ voice: "cedar", instructions: "" }),
        capMicroUsd: 1_000_000,
      },
    );
    expect(out.voiced.get("l1")?.uri).toMatch(/^local:\/\/shows\/retry-check\/l1-[0-9a-f]{16}\.mp3$/);
  });

  it("shows a missing-footage card when a replay is gone, and captions when the voice is down", async () => {
    const [m] = await t.db<{ id: string }[]>`
      select m.id from matches m join fixtures f on f.id = m.fixture_id where f.season_id = ${r.seasonId} and f.round = 1 order by f.scheduled_at limit 1`;
    await t.db`delete from replay_artifacts where match_id = ${m!.id}`;
    const res = await produceEdition(
      { ...deps, speak: voice([], true) },
      { seasonId: r.seasonId, round: 1, programme: "rewind" },
    );
    expect(res.status).toBe("published");
    const [e] = await t.db<
      {
        rundown: { cues: Array<{ kind: string; card?: { type: string }; audioUrl?: string | null }> };
        voiced: boolean;
      }[]
    >`
      select rundown, voiced from show_editions where slug = ${res.slug}`;
    expect(e!.voiced).toBe(false);
    expect(e!.rundown.cues.some((c) => c.kind === "card" && c.card?.type === "missing")).toBe(true);
    expect(e!.rundown.cues.filter((c) => c.kind === "speech").every((c) => c.audioUrl === null)).toBe(true);
    // Round 1: no table to move from.
    const table = e!.rundown.cues.find((c) => c.kind === "card" && c.card?.type === "table") as unknown as {
      card: { rows: { move: number }[] };
    };
    expect(table.card.rows.every((x) => x.move === 0)).toBe(true);
  });

  it("captions only when the shows budget is spent, with a note saying so", async () => {
    await t.db`insert into compute_transactions (season_id, team_id, pool, kind, amount_micro_usd)
      values (${r.seasonId}, null, 'shows', 'charge', -100000000)`;
    await t.db`delete from show_editions where round = 1`;
    await t.db`delete from agent_runs where agent_kind = 'show' and idempotency_key like '%round-1%'`;
    const n = calls.length;
    const res = await produceEdition(deps, { seasonId: r.seasonId, round: 1, programme: "rewind" });
    expect(res.status).toBe("published");
    expect(calls.length).toBe(n);
    const [e] = await t.db<
      { voiced: boolean; rundown: { notes: string[] } }[]
    >`select voiced, rundown from show_editions where slug = ${res.slug}`;
    expect(e!.voiced).toBe(false);
    expect(e!.rundown.notes.join(" ")).toMatch(/captioned only: the shows budget/);
  });

  it("keeps going: a newer completed round is queued, earlier editions stay published", async () => {
    await t.db`delete from show_editions where round = 2`;
    await reconcileShows(t.db, { programmes: ["rewind"] });
    const [job] = await t.db<{ n: number }[]>`
      select count(*)::int as n from jobs where idempotency_key = ${`${SHOW_JOB}:rewind:${r.seasonId}:2:0`}`;
    expect(job!.n).toBe(1);
    const rows = await t.db<
      { round: number; status: string }[]
    >`select round, status from show_editions order by round`;
    expect(rows).toEqual([
      { round: 1, status: "published" },
      { round: 2, status: "preparing" },
    ]);
  });

  it("does nothing for a competition with no completed round", async () => {
    await t.db`insert into leagues (slug, name, status, activated_at) values ('empty-league', 'Empty League', 'active', now())`;
    const before = await t.db<{ n: number }[]>`select count(*)::int as n from show_editions`;
    await reconcileShows(t.db, { programmes: ["rewind"] });
    const after = await t.db<{ n: number }[]>`select count(*)::int as n from show_editions`;
    expect(after[0]!.n).toBe(before[0]!.n);
    const app = createApp({ db: t.db, store });
    const list = ShowListResponse.parse(await (await app.request("/api/v1/shows?league=empty-league")).json());
    expect(list).toEqual({ contract: "show/1", latest: [], archive: [] });
  });
});
