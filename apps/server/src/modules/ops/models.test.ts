import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LlmClient, LlmRequest } from "../agents/llm.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { seedManagers } from "../agents/service.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { createSeason, seedTeams } from "../league/service.ts";
import { activeModels, checkModels } from "./models.ts";

/** A live-looking client: answers, fails, or never answers. */
function fake(model: string, behave: "ok" | "fail" | "hang"): LlmClient & { calls: LlmRequest<unknown>[] } {
  const calls: LlmRequest<unknown>[] = [];
  return {
    provider: "openrouter",
    model,
    calls,
    async complete<T>(r: LlmRequest<T>) {
      calls.push(r as LlmRequest<unknown>);
      if (behave === "fail") throw new Error(`${model} unavailable after 1 attempt(s): HTTP 404: No endpoints found`);
      if (behave === "hang") await new Promise(() => {});
      return { output: r.schema.parse({ ok: true }), provider: "openrouter", model, inputTokens: 20, outputTokens: 5 };
    },
  };
}

describe("models:check: every model a round will call is reachable", () => {
  let t: TestDatabase;
  let clubs: string[];

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    const { seasonId } = await createSeason(t.db, {
      slug: "season-1",
      name: "S",
      seed: 1,
      budgetPerTeamMicroUsd: 1_000_000,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
    });
    await seedManagers(t.db, seasonId, "m/a");
    await t.db`update seasons set status = 'active' where id = ${seasonId}`;
    const ms = await t.db<{ id: string }[]>`select id from manager_agents order by id`;
    // Two clubs share m/a; the others have one model each.
    for (const [i, m] of ms.entries())
      await t.db`update manager_agents set model = ${["m/a", "m/a", "m/b", "m/c"][i]!} where id = ${m.id}`;
    clubs = (await t.db<{ name: string }[]>`select name from teams order by name`).map((r) => r.name);
  });
  afterAll(async () => {
    await t.drop();
  });

  it("lists each active season's models once, with the clubs that use them", async () => {
    const m = await activeModels(t.db);
    expect([...m.keys()].sort()).toEqual(["m/a", "m/b", "m/c"]);
    expect(m.get("m/a")).toHaveLength(2);
    expect([...m.values()].flat().sort()).toEqual(clubs);
  });

  it("passes when every model answers, calling each once", async () => {
    const made = new Map<string, ReturnType<typeof fake>>();
    const llmFor = (model: string) => made.get(model) ?? made.set(model, fake(model, "ok")).get(model)!;
    const r = await checkModels(t.db, { llmFor, editorial: fake("claude-opus-5-5", "ok") });
    expect(r.alerts).toEqual([]);
    expect(r.checks.map((c) => c.model).sort()).toEqual(["claude-opus-5-5", "m/a", "m/b", "m/c"]);
    expect([...made.values()].every((c) => c.calls.length === 1)).toBe(true);
    expect(r.checks.find((c) => c.model === "claude-opus-5-5")!.users).toEqual(["editorial"]);
  });

  it("alerts on a model that errors or never answers, naming its clubs", async () => {
    const r = await checkModels(t.db, {
      llmFor: (model) => fake(model, model === "m/b" ? "fail" : model === "m/c" ? "hang" : "ok"),
      timeoutMs: 50,
    });
    expect(r.checks.filter((c) => !c.ok).map((c) => c.model)).toEqual(["m/b", "m/c"]);
    expect(r.alerts).toHaveLength(2);
    expect(r.alerts[0]).toMatch(/^m\/b \(.+\) is not reachable \[other\]: .*No endpoints found/);
    expect(r.checks.find((c) => c.model === "m/c")).toMatchObject({ ok: false, class: "timeout" });
  });

  it("doesn't call offline stand-ins", async () => {
    const r = await checkModels(t.db, { llmFor: (model) => offlineManagerLlm(model) });
    expect(r.alerts).toEqual([]);
    expect(r.checks.every((c) => c.skipped)).toBe(true);
  });
});
