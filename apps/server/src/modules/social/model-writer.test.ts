import type { PostDraft } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LlmClient, LlmRequest, LlmResponse } from "../agents/llm.ts";
import { storiesBudgetSummary, storiesGate } from "../ledger/service.ts";
import { storiesJobHandler, tickStories } from "./engine.ts";
import {
  modelProblems,
  modelWriter,
  offlineWriter,
  STORY_MODEL,
  storyCost,
  storyWriterFor,
  type WriteContext,
} from "./model-writer.ts";
import { runScenario, type ScenarioResult } from "./scenario.ts";
import type { WriteSpec } from "./writer.ts";

/** A stand-in model: rewrites the template's title (so its posts are recognisable) or answers as told. */
class FakeLlm implements LlmClient {
  readonly provider = "openai";
  readonly model = STORY_MODEL.slug;
  calls = 0;
  constructor(private readonly answer: (req: LlmRequest<unknown>, n: number) => PostDraft | Error) {}
  async complete<T>(req: LlmRequest<T>): Promise<LlmResponse<T>> {
    const a = this.answer(req as LlmRequest<unknown>, this.calls++);
    if (a instanceof Error) throw a;
    return { output: a as T, provider: this.provider, model: this.model, inputTokens: 1500, outputTokens: 300 };
  }
}
const rewrite = () =>
  new FakeLlm((req) => {
    const { outline } = req.context as { outline: PostDraft };
    return { ...outline, title: `Model take: ${outline.title}`.slice(0, 90) };
  });
const SCORE = {
  id: "match:m:score",
  kind: "score" as const,
  statement: "Red Rock Rovers 0–1 Harbour City",
  value: { home: 0, away: 1 },
  source: { table: "matches", id: "m" },
};
const OPINION: PostDraft = {
  title: "Keep the faith",
  body: "Judge the season, not one match. We back every player in the shirt.",
  citations: [{ factId: SCORE.id, text: "The result" }],
};
const QUOTED: PostDraft = { ...OPINION, body: 'The manager told us "we had a plan" and we believe it.' };

describe("story/1 model writer", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  let llm: FakeLlm;
  let ctx: WriteContext;
  const spec = (key: string): WriteSpec => ({
    role: "defender",
    key,
    player: "Max Ruiz",
    team: "Red Rock Rovers",
    opponent: "Harbour City",
    result: "L",
    goalsFor: 0,
    goalsAgainst: 1,
    goalsBefore: 2,
    replacements: [],
    outletName: "Red Rock Old Guard",
    facts: {},
  });

  beforeAll(async () => {
    t = await createTestDatabase();
    llm = rewrite();
    r = await runScenario(t.db, {
      seed: 20270209,
      team: "Red Rock Rovers",
      bench: [4],
      recall: [5],
      rounds: 5,
      writer: modelWriter({ db: t.db, llm, gate: storiesGate(t.db) }),
    });
    const [o] = await t.db<{ id: string; name: string; kind: string }[]>`
      select id, name, kind from outlets where kind = 'supporter-group' order by name limit 1`;
    ctx = {
      seasonId: r.seasonId,
      outlet: o!,
      profile: null,
      host: null,
      format: "statement",
      label: "statement",
      knowledge: {
        contract: "editorial-facts/1",
        seasonId: r.seasonId,
        matchId: null,
        generatedFrom: { resultFinalHash: null, standingsAfterRound: null },
        match: null,
        facts: [SCORE],
      } as never,
      recent: [],
    };
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("writes every post with the model, disclosed, and charges the season's stories account (one club's budget)", async () => {
    const posts = await t.db<{ title: string; writer: { kind: string; model: string }; cost: number }[]>`
      select title, writer, cost_micro_usd::int as cost from posts`;
    expect(posts.length).toBeGreaterThan(4);
    expect(posts.every((p) => p.writer.kind === "model" && p.writer.model === "openai/gpt-6.3-astra")).toBe(true);
    expect(posts.every((p) => p.title.startsWith("Model take: "))).toBe(true);
    expect(posts.every((p) => p.cost === storyCost(1500, 300))).toBe(true);
    const b = await storiesBudgetSummary(t.db, r.seasonId);
    expect(b.grantedMicroUsd).toBe(1_000_000); // the scenario's per-club budget
    expect(b.spentMicroUsd).toBe(posts.length * storyCost(1500, 300));
    expect(b.reservedMicroUsd).toBe(0); // every hold was released
    // The voices never charge a club's account.
    const [club] = await t.db<{ n: number }[]>`
      select count(*)::int as n from compute_transactions where pool = 'team' and model = ${STORY_MODEL.slug}`;
    const [stories] = await t.db<{ n: number }[]>`
      select count(*)::int as n from compute_transactions where pool = 'stories' and kind = 'charge'`;
    expect(stories!.n).toBe(posts.length);
    expect(club!.n).toBe(0);
  });

  it("gives the model the voice's brief, facts to cite and its recent posts", async () => {
    const seen: string[] = [];
    const w = modelWriter({
      db: t.db,
      llm: new FakeLlm((req) => {
        seen.push(req.prompt, req.system);
        return OPINION;
      }),
      gate: storiesGate(t.db),
    });
    await w.write(spec("brief"), { ...ctx, recent: [{ title: "Earlier take", body: "Something we said before." }] });
    expect(seen[0]).toContain("Brief: Speak as the supporter group");
    expect(seen[0]).toContain("- Earlier take: Something we said before.");
    expect(seen[1]).toContain("use no quotation marks at all");
  });

  it("doesn't pay twice for a retried post", async () => {
    const fake = new FakeLlm(() => OPINION);
    const w = modelWriter({ db: t.db, llm: fake, gate: storiesGate(t.db) });
    const a = await w.write(spec("retry"), ctx);
    const b = await w.write(spec("retry"), ctx);
    expect(fake.calls).toBe(1);
    expect(b).toEqual(a);
  });

  it("repairs a rejected draft once, then falls back to the templates", async () => {
    const fixes = new FakeLlm((_, n) => (n === 0 ? QUOTED : OPINION));
    const fixed = await modelWriter({ db: t.db, llm: fixes, gate: storiesGate(t.db) }).write(spec("repair"), ctx);
    expect(fixes.calls).toBe(2);
    expect(fixed).toMatchObject({ draft: OPINION, writer: { kind: "model" }, costMicroUsd: 2 * storyCost(1500, 300) });

    const stubborn = new FakeLlm(() => QUOTED);
    const res = await modelWriter({ db: t.db, llm: stubborn, gate: storiesGate(t.db) }).write(spec("stubborn"), ctx);
    expect(stubborn.calls).toBe(2);
    expect(res.writer).toEqual({ kind: "offline", model: null });
    expect(res.fallback).toMatch(/^draft rejected: .*quot/i);
    const [run] = await t.db<{ status: string; cost: number }[]>`
      select status, cost_micro_usd::int as cost from agent_runs where idempotency_key = 'story/1:stubborn'`;
    expect(run).toEqual({ status: "failed", cost: 2 * storyCost(1500, 300) }); // rejected drafts are still paid for
  });

  it("falls back to the templates on a provider outage or an exhausted budget", async () => {
    const down = await modelWriter({
      db: t.db,
      llm: new FakeLlm(() => new Error("HTTP 503: overloaded")),
      gate: storiesGate(t.db),
    }).write(spec("outage"), ctx);
    expect(down).toMatchObject({ writer: { kind: "offline" }, costMicroUsd: 0 });
    expect(down.fallback).toMatch(/^model unavailable: HTTP 503/);

    // Spend the account down to nothing.
    await t.db`insert into compute_transactions (season_id, team_id, pool, kind, amount_micro_usd, memo)
      values (${r.seasonId}, null, 'stories', 'charge', ${-(await storiesBudgetSummary(t.db, r.seasonId)).remainingMicroUsd}, 'test: spent')`;
    const fake = new FakeLlm(() => OPINION);
    const broke = await modelWriter({ db: t.db, llm: fake, gate: storiesGate(t.db) }).write(spec("broke"), ctx);
    expect(fake.calls).toBe(0);
    expect(broke.fallback).toBe("stories budget exhausted");
    const [run] = await t.db<
      { status: string }[]
    >`select status from agent_runs where idempotency_key = 'story/1:broke'`;
    expect(run!.status).toBe("skipped_budget");
  });

  it("is offline without an OpenAI key, and the model writer with one", () => {
    expect(storyWriterFor(t.db, {}, {})).toBe(offlineWriter);
    expect(storyWriterFor(t.db, { STORY_WRITER: "offline" }, { OPENAI_API_KEY: "x" })).toBe(offlineWriter);
    expect(storyWriterFor(t.db, {}, { OPENAI_API_KEY: "x" })).not.toBe(offlineWriter);
  });
});

describe("story/1 model draft checks", () => {
  const k = { facts: [{ ...SCORE, statement: "Shots: Red Rock Rovers 1, Harbour City 4" }] } as never;
  it("rejects numbers that aren't in the facts, in digits or words", () => {
    expect(modelProblems({ ...OPINION, body: "One shot against four. Brutal." }, k)).toEqual([]);
    expect(modelProblems({ ...OPINION, body: "We completed two passes and 7 tackles." }, k)).toEqual([
      "numbers that aren't in the facts: 7, 2",
    ]);
  });
  it("rejects gendered pronouns: nothing on record says how anyone identifies", () => {
    expect(modelProblems({ ...OPINION, body: "Give her something to go at." }, k)).toEqual([
      "don't guess anyone's gender ('her'): use their name or they/them",
    ]);
    expect(modelProblems({ ...OPINION, body: "Give them something to go at, and there's more to come." }, k)).toEqual(
      [],
    );
  });
});

describe("story/1 rounds run in the worker", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t.drop();
  });

  it("has the scheduler enqueue a finished round, and the worker write it once", async () => {
    const r = await runScenario(t.db, { seed: 20270209, team: "Red Rock Rovers", bench: [], rounds: 1 });
    // Forget round 1's processing, as if the scheduler had only just seen it.
    await t.db`delete from posts`;
    await t.db`delete from story_rounds`;
    expect(await tickStories(t.db, { enqueue: true, now: new Date(Date.now() + 1000) })).toEqual([]);
    const jobs = await t.db<
      { kind: string; payload: { round: number } }[]
    >`select kind, payload from jobs where kind = 'stories.round'`;
    expect(jobs).toEqual([{ kind: "stories.round", payload: { seasonId: r.seasonId, round: 1 } }]);
    expect(await t.db`select 1 from posts`).toHaveLength(0);
    const run = storiesJobHandler({ db: t.db, writer: offlineWriter });
    const first = await run({ payload: jobs[0]!.payload });
    expect(first.result).toMatchObject({ round: 1, posts: 1 });
    expect((await run({ payload: jobs[0]!.payload })).result).toEqual({ alreadyDone: true, round: 1 });
  });
});
