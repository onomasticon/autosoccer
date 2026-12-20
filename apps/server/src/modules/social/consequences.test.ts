import { OutletResponse, SupporterMoodResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { preMatchPrompt } from "../agents/prompts.ts";
import { applySentiment, CREDIBILITY, moodOf, predictionConsequence, supporterMood } from "./consequences.ts";
import { runScenario, type ScenarioResult } from "./scenario.ts";

const SEED = 20270101;
const TEAM = "Red Rock Rovers";

describe("consequences/1: bounded, logged effects from the record", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  let podcastHost: string;
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, {
      seed: SEED,
      team: TEAM,
      bench: [4],
      recall: [5],
      rounds: 5,
      // Before round 4's stories: a Red Rock reserve retires and hosts the league's podcast.
      beforeStories: async (round, seasonId) => {
        if (round !== 4) return;
        const [p] = await t.db<{ id: string; person_id: string }[]>`
          select p.id, r.person_id from players p join teams tm on tm.id = p.team_id and tm.name = ${TEAM}
          join person_roles r on r.player_id = p.id
          where p.position <> 'GK' and not exists (select 1 from matches m where m.request::text like '%' || p.id::text || '%')
          order by p.shirt_number desc limit 1`;
        await t.db`insert into player_registrations (player_id, team_id, season_id)
          select ${p!.id}, team_id, ${seasonId} from players where id = ${p!.id} on conflict do nothing`;
        await t.db`update players set retired_season_id = ${seasonId} where id = ${p!.id}`;
        await t.db`update person_roles set person_id = ${p!.person_id}
          where outlet_id = (select id from outlets where kind = 'podcast') and title = 'host'`;
        podcastHost = p!.person_id;
      },
    });
    await applySentiment(t.db);
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("has a former player comment on their old club, citing their seasons there", async () => {
    expect(r.rounds[3]!.posts.map((p) => p.role)).toContain("pundit");
    const [p] = await t.db<{ body: string; format: string; author: string; citations: Array<{ factId: string }> }[]>`
      select body, format, author_person_id as author, citations from posts where format = 'podcast-excerpt'`;
    expect(p!.author).toBe(podcastHost);
    expect(p!.body).toMatch(/^I played for Red Rock Rovers for 1 season/);
    expect(p!.citations.some((c) => c.factId.startsWith("career:"))).toBe(true);
  });

  it("moves the outlet's credibility and reach once for a call the record settled", async () => {
    const [c] = await t.db<{ subject_id: string; kind: string; before: number; after: number; cause: string }[]>`
      select subject_id, kind, before::float, after::float, cause from consequences where kind = 'credibility'`;
    expect(c!.after - c!.before).toBe(CREDIBILITY.right); // Ruiz started again: the channel was right
    const [post] = await t.db<{ id: string }[]>`select id from posts where prediction->>'outcome' = 'right'`;
    expect(c!.cause).toBe(`prediction:${post!.id}`);
    // A retry changes nothing.
    expect(
      await predictionConsequence(t.db, {
        postId: post!.id,
        outletId: c!.subject_id,
        outcome: "right",
        seasonId: r.seasonId,
      }),
    ).toBe(false);
    const [n] = await t.db<
      { n: number }[]
    >`select count(*)::int as n from consequences where cause like 'prediction:%'`;
    expect(n!.n).toBe(2); // credibility and reach, once
    const [o] = await t.db<{ slug: string }[]>`select slug from outlets where id = ${c!.subject_id}`;
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const res = OutletResponse.parse(await (await app.request(`/api/v1/voices/${o!.slug}`)).json());
    expect(res.trackRecord).toMatchObject({ right: 1, wrong: 0 });
    expect(res.trackRecord!.changes.map((x) => x.kind).sort()).toEqual(["credibility", "reach"]);
  });

  it("caps an outlet's credibility gain in a season, however many calls land", async () => {
    const [o] = await t.db<
      { id: string; credibility: number }[]
    >`select id, credibility from outlets where kind = 'gossip'`;
    for (let i = 0; i < 12; i++) {
      const [p] = await t.db<{ id: string }[]>`
        insert into posts (slug, outlet_id, format, label, title, body, citations, fixture_ids, knowledge_as_of, writer, dedupe_key)
        values (${`cap-${i}`}, ${o!.id}, 'rumour', 'rumour', 'x', 'x', '[]', '{}', now(), '{"kind":"offline","model":null}', ${`cap-${i}`})
        returning id`;
      await predictionConsequence(t.db, { postId: p!.id, outletId: o!.id, outcome: "right", seasonId: r.seasonId });
    }
    const [after] = await t.db<{ credibility: number }[]>`select credibility from outlets where id = ${o!.id}`;
    expect(after!.credibility - o!.credibility).toBe(CREDIBILITY.seasonCap);
  });

  it("moves supporter sentiment from results only, once per match, and tells the manager as context", async () => {
    const [team] = await t.db<{ id: string; slug: string }[]>`select id, slug from teams where name = ${TEAM}`;
    const [n] = await t.db<{ n: number }[]>`
      select count(*)::int as n from consequences where kind = 'sentiment' and subject_id = ${team!.id}`;
    expect(n!.n).toBe(5); // five matches
    expect(await applySentiment(t.db)).toBe(0); // nothing twice
    const mood = await supporterMood(t.db, team!.id, r.seasonId);
    expect(mood!.mood).toBe(moodOf(mood!.value));
    expect(mood!.basis).toMatch(/round 5/);
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const res = SupporterMoodResponse.parse(await (await app.request(`/api/v1/teams/${team!.slug}/supporters`)).json());
    expect(res.history).toHaveLength(5);
    expect(res.history[0]!.round).toBe(5);
    // Round 5 came after an unresolved selection story opened in round 4: it costs a little extra.
    const [r5] = await t.db<{ inputs: { openStories: number } }[]>`
      select inputs from consequences where kind = 'sentiment' and subject_id = ${team!.id} and (inputs->>'round')::int = 5`;
    expect(r5!.inputs.openStories).toBe(1);
    // The pre-match prompt carries it as one line of context.
    const prompt = preMatchPrompt({
      ...({} as Parameters<typeof preMatchPrompt>[0]),
      manager: { name: "M", persona: "", philosophy: "", memory: { summary: "", notes: [], lesson: null, from: null } },
      team: { name: TEAM },
      format: { playersPerTeam: 7 },
      fixture: { round: 6, venue: "home", opponent: "Harbour City" },
      squad: [],
      current: { tactics: null, starters: [] },
      table: [],
      recent: [],
      opponentRecent: [],
      supporters: { mood: mood!.mood, basis: mood!.basis },
    } as never);
    expect(prompt).toContain(`The club's supporters are ${mood!.mood}`);
    expect(prompt).toContain("Context only: the decision is yours.");
  });

  it("maps sentiment to a mood within bounds", () => {
    expect([moodOf(100), moodOf(20), moodOf(0), moodOf(-20), moodOf(-100)]).toEqual([
      "delighted",
      "behind the team",
      "patient",
      "restless",
      "angry",
    ]);
  });
});
