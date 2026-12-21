import { ShowResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { showsGate } from "../ledger/service.ts";
import { settlePredictions } from "../social/publish.ts";
import { runScenario, type ScenarioResult } from "../social/scenario.ts";
import { ATW } from "./after-the-whistle.ts";
import { type ProduceDeps, produceEdition } from "./produce.ts";
import { reconcileShows, SHOW_JOB } from "./reconcile.ts";

describe("show/1 After the Whistle: the cast, the interview and the receipts come from the record", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  const store = new MemoryReplayStore();
  let deps: ProduceDeps;
  const edition = async (slug: string) => {
    const app = createApp({ db: t.db, store });
    return ShowResponse.parse(await (await app.request(`/api/v1/shows/${slug}`)).json()).edition;
  };
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, { seed: 20270209, team: "Red Rock Rovers", bench: [], rounds: 3, store });
    deps = { db: t.db, store, llm: null, speak: null, gate: showsGate(t.db) };
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("queues both programmes for the latest round", async () => {
    const q = await reconcileShows(t.db);
    expect(q.sort()).toEqual([`${SHOW_JOB}:${ATW}:${r.seasonId}:3:0`, `${SHOW_JOB}:rewind:${r.seasonId}:3:0`].sort());
  });

  it("casts the league's own voices and lets managers answer in their recorded words", async () => {
    // As of just before round 3 began, so its fixtures are still ahead.
    const [r3] = await t.db<{ at: Date }[]>`
      select min(m.completed_at) as at from matches m join fixtures f on f.id = m.fixture_id where f.season_id = ${r.seasonId} and f.round = 3`;
    const res = await produceEdition(deps, {
      seasonId: r.seasonId,
      round: 2,
      programme: ATW,
      now: new Date(r3!.at.getTime() - 60_000),
    });
    expect(res.status).toBe("published");
    const e = await edition(res.slug);
    expect(e.notes.filter((x) => !x.startsWith("Captions only"))).toEqual([]);
    const [podcast] = await t.db<{ name: string }[]>`
      select coalesce(p.name, o.name) as name from outlets o left join person_roles pr on pr.outlet_id = o.id and pr.ended_at is null
        left join people p on p.id = pr.person_id where o.kind = 'podcast' limit 1`;
    const anchor = e.speakers.find((s) => s.role === "anchor")!;
    expect(anchor.name).toBe(podcast!.name);
    expect(e.speakers.find((s) => s.role === "analyst")).toBeDefined();
    const guest = e.speakers.find((s) => s.role === "guest");
    if (guest) expect(guest.affiliation).toMatch(/supporters\)$/);
    // The interview is the manager's recorded review, word for word, or the panel takes it.
    const interview = e.cues.find((c) => c.kind === "speech" && c.label === "interview");
    const motr = e.chapters.find((c) => c.id === "motr")!;
    const reviews = await t.db<{ lesson: string | null; summary: string | null }[]>`
      select output->>'lesson' as lesson, output->>'summary' as summary from agent_runs
      where agent_kind = 'manager' and purpose = 'post_match' and status = 'succeeded' and fixture_id = ${motr.fixtureId}`;
    if (interview && interview.kind === "speech") {
      expect(reviews.map((x) => [x.summary, x.lesson].filter(Boolean).join(" "))).toContain(interview.text);
      expect(e.speakers.find((s) => s.role === "interviewee")!.affiliation).toMatch(/AI model/);
    } else expect(e.cues.some((c) => c.kind === "card" && c.card.type === "missing")).toBe(true);
    // Results never before the match of the round's highlights.
    const result = e.cues.find((c) => c.kind === "card" && c.card.type === "result")!;
    for (const c of e.cues.filter((x) => x.kind === "clip" && !x.replay)) expect(c.at).toBeLessThan(result.at);
  });

  it("publishes the analyst's call as a prediction post, once, and checks the receipt next episode", async () => {
    const calls = await t.db<{ id: string; slug: string; prediction: { fixtureId: string; claim: string } }[]>`
      select id, slug, prediction from posts where dedupe_key = ${`show/1:${ATW}:prediction:${r.seasonId}:2`}`;
    expect(calls).toHaveLength(1);
    const again = await produceEdition(deps, { seasonId: r.seasonId, round: 2, programme: ATW });
    expect(again.status).toBe("skipped");
    const e2 = await edition(again.slug);
    const card = e2.cues.find((c) => c.kind === "card" && c.card.type === "prediction");
    expect(card?.kind === "card" && card.card.type === "prediction" && card.card.postSlug).toBe(calls[0]!.slug);
    // The result settles it; the next episode opens with the receipt.
    await settlePredictions(t.db);
    const [cut] = await t.db<{ cutoff: Date }[]>`
      select max(m.completed_at) as cutoff from matches m join fixtures f on f.id = m.fixture_id where f.season_id = ${r.seasonId} and f.round = 3`;
    await t.db`update posts set prediction = prediction || ${t.db.json({ resolvedAt: new Date(cut!.cutoff.getTime() - 1000).toISOString() })}
      where id = ${calls[0]!.id}`;
    const res = await produceEdition(deps, { seasonId: r.seasonId, round: 3, programme: ATW });
    const e3 = await edition(res.slug);
    expect(e3.chapters[1]?.id).toBe("receipts");
    const receipt = e3.cues.find((c) => c.kind === "card" && c.card.type === "receipt");
    expect(receipt?.kind === "card" && receipt.card.type === "receipt" && receipt.card.claim).toBe(
      calls[0]!.prediction.claim,
    );
  });

  it("rotates the guest: a guest who just appeared waits while others with a stake haven't", async () => {
    const rows = await t.db<{ round: number; guest: string | null }[]>`
      select round, (select s->>'outletId' from jsonb_array_elements(rundown->'speakers') s where s->>'role' = 'guest') as guest
      from show_editions where programme = ${ATW} and status = 'published' order by round`;
    expect(rows.length).toBe(2);
    if (rows[0]!.guest && rows[1]!.guest) expect(rows[1]!.guest).not.toBe(rows[0]!.guest);
  });
});
