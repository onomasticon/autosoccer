import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LlmClient, LlmRequest } from "../agents/llm.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { startInaugural } from "../founding/inaugural.ts";
import { offlineFounder } from "../founding/offline.ts";
import { MAX_ROUNDS, runFoundingRound } from "../founding/service.ts";
import { teamsAsOf } from "../insolvency/takeover.ts";
import { isAllocated, REGISTRY } from "../models/registry.ts";
import { type CrestRefreshAnswer, refreshCrests, refreshTargets } from "./crest-refresh.ts";
import { apply, leagueBySlug } from "./leagues.ts";
import { createSeason, seedTeams } from "./service.ts";

const MODELS = REGISTRY.filter(isAllocated)
  .slice(0, 4)
  .map((m) => m.slug);

/** A model that gives the answers in turn (then repeats the last), recording each prompt. */
function scripted(model: string, answers: CrestRefreshAnswer[], prompts: string[] = []): LlmClient {
  let i = 0;
  return {
    provider: "scripted",
    model,
    complete: async <T>(req: LlmRequest<T>) => {
      prompts.push(req.prompt);
      return {
        output: answers[Math.min(i++, answers.length - 1)] as T,
        provider: "scripted",
        model,
        inputTokens: 1000,
        outputTokens: 100,
      };
    },
  };
}

describe("crest-refresh/1: a founded club's manager may adopt a catalogue crest once", () => {
  let t: TestDatabase;
  let leagueId: string;
  let s1: string;
  let s2: string;
  let clubs: Array<{ id: string; slug: string; model: string }>;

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
    clubs = await t.db`select t.id, t.slug, f.model from founders f join teams t on t.id = f.team_id order by t.name`;
    // Make every club's crest the same shape and colours, so a shared motif collides.
    await t.db`update teams set primary_color = '#1d4ed8', secondary_color = '#fde047',
      crest = jsonb_build_object('shape', 'shield', 'glyph', upper(left(name, 2)), 'pattern', 'plain')
      where id = any(${clubs.map((c) => c.id)}::uuid[])`;
    const season = (slug: string, name: string) =>
      createSeason(t.db, {
        slug,
        name,
        seed: 1,
        budgetPerTeamMicroUsd: 1_000_000,
        teamSlugs: clubs.map((c) => c.slug),
        leagueId,
        playersPerTeam: 7,
      });
    s1 = (await season("fs-1", "Season 1")).seasonId;
  }, 90_000);
  afterAll(async () => {
    await t.drop();
  });

  it("waits while the season is under way", async () => {
    await t.db`update fixtures set status = 'completed' where id = (select id from fixtures where season_id = ${s1} order by round, id limit 1)`;
    const r = await refreshTargets(t.db, "founders");
    expect(r.season!.slug).toBe("fs-1");
    expect(r.played).toHaveLength(2);
    expect(r.targets).toHaveLength(2);
    await t.db`update seasons set status = 'completed', completed_at = now() where id = ${s1}`;
    await t.db`update fixtures set status = 'completed' where season_id = ${s1}`;
    s2 = (
      await createSeason(t.db, {
        slug: "fs-2",
        name: "Season 2",
        seed: 2,
        budgetPerTeamMicroUsd: 1_000_000,
        teamSlugs: clubs.map((c) => c.slug),
        leagueId,
        playersPerTeam: 7,
      })
    ).seasonId;
    expect((await refreshTargets(t.db, "founders")).targets).toHaveLength(4);
  });

  it("asks each club once, turns down unusable answers, and dates the new crest from the next season", async () => {
    const [a, b, c, d] = clubs;
    const why = "A lighthouse for a harbour club.";
    const prompts: string[] = [];
    const llms: Record<string, LlmClient> = {
      [a!.model]: scripted(a!.model, [{ keep: false, motif: "lighthouse", composition: "banner", why }]),
      // The same motif as club a on the same shape and colours, then a motif that doesn't exist, then a usable one.
      [b!.model]: scripted(
        b!.model,
        [
          { keep: false, motif: "lighthouse", why: "Me too." },
          { keep: false, motif: "unicorn-laser", why: "Bold." },
          { keep: false, motif: "oak", composition: "emblem-initials", why: "Rooted." },
        ],
        prompts,
      ),
      // Keeps its crest.
      [c!.model]: scripted(c!.model, [{ keep: true, why: "Our founding crest is who we are." }]),
      // Never usable: a monogram shows no motif.
      [d!.model]: scripted(d!.model, [{ keep: false, motif: "oak", composition: "monogram", why: "Hm." }]),
    };
    const { season, outcomes } = await refreshCrests(t.db, "founders", (m) => llms[m] ?? offlineManagerLlm(m));
    expect(season!.slug).toBe("fs-2");
    const by = Object.fromEntries(outcomes.map((o) => [o.model, o]));
    expect(by[a!.model]!.rejected).toEqual([]);
    expect(by[a!.model]).toMatchObject({ kept: false, crest: { motif: "lighthouse", composition: "banner" } });
    expect(by[b!.model]!.rejected.map((r) => r.reasons[0])).toEqual([
      expect.stringMatching(/too close/),
      expect.stringMatching(/isn't in motifCatalogue/),
    ]);
    expect(prompts[1]).toContain("too close");
    expect(prompts[0]).toContain('"motif":"lighthouse"'); // other clubs' crests as they are now
    expect(by[b!.model]).toMatchObject({ kept: false, crest: { motif: "oak" } });
    expect(by[c!.model]).toMatchObject({ kept: true });
    expect(by[d!.model]).toMatchObject({ kept: null });
    expect(by[d!.model]!.rejected).toHaveLength(3);

    // The new crest from Season 2; Season 1 keeps the crest the club played under.
    const [now] = await t.db<
      { crest: { motif?: string; glyph: string } }[]
    >`select crest from teams where id = ${a!.id}`;
    expect(now!.crest).toMatchObject({ motif: "lighthouse", composition: "banner", shape: "shield" });
    expect((await teamsAsOf(t.db, s1)).get(a!.id)!.crest.motif).not.toBe("lighthouse");
    expect((await teamsAsOf(t.db, s2)).get(a!.id)!.crest.motif).toBe("lighthouse");
    const ids = await t.db<{ reason: string; memo: string }[]>`
      select reason, memo from team_identities where team_id = ${a!.id} and from_season_id = ${s2}`;
    expect(ids).toEqual([{ reason: "crest", memo: why }]);
    // Keeping is recorded but changes no identity.
    expect(await t.db`select 1 from team_identities where team_id = ${c!.id} and from_season_id = ${s2}`).toHaveLength(
      0,
    );
    const rec = await t.db<{ model: string; kept: boolean; attempts: number; cost_micro_usd: string }[]>`
      select r.model, r.kept, r.attempts, r.cost_micro_usd from crest_refreshes r order by r.created_at`;
    expect(rec.map((r) => [r.model, r.kept, r.attempts])).toEqual([
      [a!.model, false, 1],
      [b!.model, false, 3],
      [c!.model, true, 1],
    ]);

    // Once only: asked clubs aren't asked again; the club with no usable answer still can be.
    const again = await refreshTargets(t.db, "founders");
    expect(again.targets.map((x) => x.model)).toEqual([d!.model]);
    expect(again.done).toHaveLength(3);
  });

  it("the offline stand-in keeps the crest rather than choosing one", async () => {
    const { outcomes } = await refreshCrests(t.db, "founders", (m) => offlineManagerLlm(m));
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ kept: true });
  });
});
