import { TeamListResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import type { LlmClient, LlmRequest } from "../agents/llm.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { seedTeams } from "../league/service.ts";
import { isAllocated, REGISTRY } from "../models/registry.ts";
import { handover } from "./handover.ts";
import { startInaugural } from "./inaugural.ts";
import { clearManagerName, managerNameProblems, nameManagers, takenFrom, unnamedManagers } from "./manager-name.ts";
import { offlineFounder } from "./offline.ts";
import { MAX_ROUNDS, runFoundingRound } from "./service.ts";

const MODELS = REGISTRY.filter(isAllocated)
  .slice(0, 4)
  .map((m) => m.slug);

/** A model that answers with the given names in turn (then repeats the last), recording each prompt. */
function scripted(model: string, names: string[], prompts: string[] = []): LlmClient {
  let i = 0;
  return {
    provider: "scripted",
    model,
    complete: async <T>(req: LlmRequest<T>) => {
      prompts.push(req.prompt);
      const name = names[Math.min(i++, names.length - 1)]!;
      return {
        output: { name, why: `I chose ${name}.` } as T,
        provider: "scripted",
        model,
        inputTokens: 100,
        outputTokens: 20,
      };
    },
  };
}

describe("manager-name/1: managers name themselves", () => {
  let t: TestDatabase;
  let leagueId: string;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    await apply(t.db, "create", { slug: "founders", confirm: "founders", name: "The Founders League" });
    leagueId = (await leagueBySlug(t.db, "founders"))!.id;
    await startInaugural(t.db, "founders", {
      opens: new Date("2027-01-04T09:00:00Z"),
      seed: 7,
      models: MODELS,
      budgetPerTeamMicroUsd: 10_000_000,
    });
    const llm = offlineFounder();
    for (let i = 0; i < MAX_ROUNDS; i++) await runFoundingRound(t.db, leagueId, () => llm);
  }, 60_000);
  afterAll(async () => {
    await t.drop();
  });

  it("checks a name is presentable and not taken", () => {
    const taken = takenFrom(["Elias Marlowe Gull"], ["Quarry Lane"]);
    expect(managerNameProblems("Ada Ashdown", taken)).toEqual([]);
    expect(managerNameProblems("Saoirse O'Callaghan-Ní Bhriain", taken)).toEqual([]);
    expect(managerNameProblems("Claude Fivefold", taken)).toContain("name names an AI model or company");
    expect(managerNameProblems("Madonna", taken).some((p) => p.includes("2 to 4 words"))).toBe(true);
    expect(managerNameProblems("Coach Ada Ashdown", taken)).toContain("leave out titles such as Dr, Sir or Coach");
    expect(managerNameProblems("Quarry Lane", taken)).toContain(
      '"Quarry Lane" is already taken by another manager or club',
    );
    expect(managerNameProblems("Ada <b>Ashdown</b>", taken)).toContain("name contains markup");
    // No shared first name, surname or middle name with another manager; particles don't count.
    expect(managerNameProblems("Elias Thornwick Marlowe", taken)).toEqual([
      'another manager, Elias Marlowe Gull, already uses "Elias": choose a name that shares no word with theirs',
      'another manager, Elias Marlowe Gull, already uses "Marlowe": choose a name that shares no word with theirs',
    ]);
    expect(managerNameProblems("Ellis Gull-Fenwick", taken)).toHaveLength(1);
    expect(managerNameProblems("Ada van Ashdown", takenFrom(["Bram van Brennick"], []))).toEqual([]);
  });

  it("asks each unnamed manager, explains a turned-down name, and records the model's choice", async () => {
    const [club] = await t.db<{ name: string }[]>`
      select t.name from founders f join teams t on t.id = f.team_id where f.model = ${MODELS[0]!}`;
    const prompts: string[] = [];
    const llms: Record<string, LlmClient> = {
      [MODELS[0]!]: scripted(MODELS[0]!, ["Ada Ashdown"]),
      // Tries the first manager's name and the club's own name before choosing its own.
      [MODELS[1]!]: scripted(MODELS[1]!, ["Ada Ashdown", club!.name, "Bram Brennick"], prompts),
      // Never gives a usable name: keeps its model id.
      [MODELS[2]!]: scripted(MODELS[2]!, ["GPT Gaffer"]),
    };
    const out = await nameManagers(t.db, leagueId, (m) => llms[m] ?? offlineManagerLlm(m), {
      now: new Date("2027-01-06T10:00:00Z"),
    });
    const by = Object.fromEntries(out.map((o) => [o.model, o]));
    expect(by[MODELS[0]!]).toMatchObject({ name: "Ada Ashdown", rejected: [] });
    expect(by[MODELS[1]!]!.name).toBe("Bram Brennick");
    expect(by[MODELS[1]!]!.rejected.map((r) => r.name)).toEqual(["Ada Ashdown", club!.name]);
    expect(prompts[1]).toContain('"Ada Ashdown" (');
    expect(prompts[1]).toContain("already taken");
    expect(by[MODELS[2]!]).toMatchObject({ name: null });
    expect(by[MODELS[2]!]!.rejected).toHaveLength(3);
    expect(by[MODELS[3]!]!.name).toBeTruthy(); // the offline stand-in

    const [m] = await t.db<{ name: string; name_choice: Record<string, unknown> }[]>`
      select m.name, m.name_choice from manager_agents m join founders f on f.team_id = m.team_id where f.model = ${MODELS[1]!}`;
    expect(m!.name).toBe("Bram Brennick");
    expect(m!.name_choice).toMatchObject({
      rule: "manager-name/1",
      model: MODELS[1],
      provider: "scripted",
      live: true,
      attempts: 3,
      inputTokens: 300,
      why: "I chose Bram Brennick.",
    });
    const [still] = await t.db<{ name: string }[]>`
      select m.name from manager_agents m join founders f on f.team_id = m.team_id where f.model = ${MODELS[2]!}`;
    expect(still!.name).toBe(MODELS[2]); // nothing invented for it
    expect((await unnamedManagers(t.db, leagueId)).map((u) => u.model)).toEqual([MODELS[2]]);

    // Already-named managers aren't asked again.
    const again = await nameManagers(t.db, leagueId, () => scripted("x", ["GPT Gaffer"]));
    expect(again.map((o) => o.model)).toEqual([MODELS[2]]);
  });

  it("shows the name on the site with the model as a separate label", async () => {
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    await t.db`update leagues set status = 'active', activated_at = now() where id = ${leagueId}`;
    const body = TeamListResponse.parse(await (await app.request("/api/v1/teams")).json());
    const named = body.items.find((x) => x.manager === "Ada Ashdown")!;
    expect(named.model!.slug).toBe(MODELS[0]);
    const unnamed = body.items.find((x) => x.model?.slug === MODELS[2])!;
    expect(unnamed.manager).toBeNull();
  });

  it("clears the name on a handover, so the new model names itself", async () => {
    const to = REGISTRY.find((m) => isAllocated(m) && m.status === "qualified" && !MODELS.includes(m.slug))!.slug;
    await handover(t.db, { league: "founders", from: MODELS[0]!, to, reason: "test" });
    const [m] = await t.db<{ name: string; name_choice: unknown }[]>`
      select m.name, m.name_choice from manager_agents m join founders f on f.team_id = m.team_id where f.model = ${to}`;
    expect(m).toEqual({ name: to, name_choice: null });
    const out = await nameManagers(t.db, leagueId, (x) => scripted(x, ["Ada Ashdown"]), { only: [to] });
    expect(out).toMatchObject([{ model: to, name: "Ada Ashdown" }]); // its predecessor's name is free again
  });

  it("lets the operator have a manager choose again", async () => {
    expect(await clearManagerName(t.db, leagueId, MODELS[1]!)).toBe("Bram Brennick");
    expect(await clearManagerName(t.db, leagueId, MODELS[1]!)).toBeNull(); // nothing left to clear
    expect((await unnamedManagers(t.db, leagueId)).map((u) => u.model)).toContain(MODELS[1]);
    const out = await nameManagers(t.db, leagueId, (x) => scripted(x, ["Bram Ashdown", "Cora Callow"]), {
      only: [MODELS[1]!],
    });
    expect(out[0]).toMatchObject({ name: "Cora Callow", rejected: [{ name: "Bram Ashdown" }] });
  });
});
