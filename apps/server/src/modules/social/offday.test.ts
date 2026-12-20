import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { offlineWriter } from "./model-writer.ts";
import { nextProspect, nextWrongCall, OFFDAY_JOB, offDaySeasons, processOffDay, tickOffDays } from "./offday.ts";
import { runScenario, type ScenarioResult } from "./scenario.ts";

describe("story/1 off-day creator stories", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  let young: { id: string; name: string };
  beforeAll(async () => {
    t = await createTestDatabase();
    // Max Ruiz is left out in round 4 and stays out in round 5: the fan channel's call is wrong.
    r = await runScenario(t.db, { seed: 20270101, team: "Red Rock Rovers", bench: [4, 5], rounds: 5 });
    await t.db`update seasons set slug = 'season-1' where id = ${r.seasonId}`;
    await t.db`update players set born_season = -30`;
    // The youngest regular starter at Harbour City: aged 20 in Season 1.
    const [p] = await t.db<{ id: string; name: string }[]>`
      select p.id, p.name from players p join teams t on t.id = p.team_id
      where t.name = 'Harbour City' and p.position = 'MF' order by p.shirt_number limit 1`;
    young = p!;
    await t.db`update players set born_season = -19 where id = ${young.id}`;
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("finds a young regular starter and the season's wrong call", async () => {
    const p = await nextProspect(t.db, r.seasonId);
    expect(p).toMatchObject({ id: young.id, age: 20, played: 5 });
    expect(p!.starts).toBeGreaterThanOrEqual(3);
    const w = await nextWrongCall(t.db, r.seasonId);
    expect(w?.claim).toMatch(/Max Ruiz/);
  });

  it("queues a job only after midday on a day without a fixture", async () => {
    const [last] = await t.db<
      { at: Date }[]
    >`select max(scheduled_at) as at from fixtures where season_id = ${r.seasonId}`;
    const matchday = new Date(last!.at.getTime() + 3600_000); // later the same day: a round is on
    expect(await tickOffDays(t.db, matchday)).toBe(0);
    const morning = new Date(Date.UTC(2027, 5, 1, 9));
    expect(await tickOffDays(t.db, morning)).toBe(0);
    const afternoon = new Date(Date.UTC(2027, 5, 1, 15));
    expect(await tickOffDays(t.db, afternoon)).toBe(1);
    const jobs = await t.db<{ key: string }[]>`select idempotency_key as key from jobs where kind = ${OFFDAY_JOB}`;
    expect(jobs.map((j) => j.key)).toEqual([`${OFFDAY_JOB}:${r.seasonId}:2027-06-01`]);
  });

  it("keeps going between seasons, from the latest season with results", async () => {
    await t.db`update seasons set status = 'completed', completed_at = now() where id = ${r.seasonId}`;
    try {
      expect(await offDaySeasons(t.db, "2027-07-01")).toEqual([{ id: r.seasonId }]);
    } finally {
      await t.db`update seasons set status = 'active', completed_at = null where id = ${r.seasonId}`;
    }
  });

  it("publishes a prospect watch and a look back, once, citing the record", async () => {
    const now = new Date(Date.UTC(2027, 5, 1, 15));
    const first = await processOffDay(t.db, { seasonId: r.seasonId, date: "2027-06-01", writer: offlineWriter, now });
    expect(first.map((p) => p.role)).toEqual(["prospect", "retrospective"]);
    const again = await processOffDay(t.db, { seasonId: r.seasonId, date: "2027-06-01", writer: offlineWriter, now });
    expect(again).toEqual([]);

    const posts = await t.db<{ body: string; kind: string; format: string; citations: Array<{ factId: string }> }[]>`
      select p.body, o.kind, p.format, p.citations from posts p join outlets o on o.id = p.outlet_id
      where p.dedupe_key like 'story/1:offday:%' order by p.dedupe_key`;
    expect(posts.map((p) => [p.kind, p.format])).toEqual([
      ["tactics", "analysis"],
      ["podcast", "podcast-excerpt"],
    ]);
    expect(posts[0]!.body).toMatch(
      new RegExp(`^${young.name}, aged 20, started \\d of Harbour City's 5 league matches in Season 1`),
    );
    expect(posts[0]!.citations[0]!.factId).toBe(`prospect:${r.seasonId}:${young.id}`);
    expect(posts[1]!.body).toMatch(/made a call: Max Ruiz starts the next match\. The record proved it wrong\./);
    // The podcast excerpt is queued to be read aloud.
    const [speech] = await t.db<{ n: number }[]>`select count(*)::int as n from jobs where kind = 'stories.speech'
      and payload->>'postId' = (select id::text from posts where dedupe_key like 'story/1:offday:%:retrospective')`;
    expect(speech!.n).toBe(1);

    // The next off-day finds someone (or something) new, or nothing: never the same player or call twice.
    const next = await processOffDay(t.db, {
      seasonId: r.seasonId,
      date: "2027-06-02",
      writer: offlineWriter,
      now: new Date(now.getTime() + 86_400_000),
    });
    const facts = await t.db<{ f: string }[]>`
      select p.citations->0->>'factId' as f from posts p where p.dedupe_key like 'story/1:offday:%'`;
    expect(new Set(facts.map((x) => x.f)).size).toBe(facts.length);
    expect(next.length).toBeLessThanOrEqual(2);
  });
});
