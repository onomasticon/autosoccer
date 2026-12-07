import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { createSeason, seedTeams } from "../league/service.ts";
import { switchController } from "./controller.ts";
import { buildMatchRequest } from "./service.ts";

describe("switching a season to controller 3.1", () => {
  let t: TestDatabase;
  let seasonId: string;
  const fixture = async (round: number) =>
    (
      await t.db<{ id: string }[]>`select id from fixtures where season_id = ${seasonId} and round = ${round} limit 1`
    )[0]!.id;
  const controllerOf = async (round: number) =>
    (await buildMatchRequest({ db: t.db } as never, await fixture(round))).config.controller;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    ({ seasonId } = await createSeason(t.db, {
      slug: "season-1",
      name: "Season 1",
      seed: 7,
      budgetPerTeamMicroUsd: 1_000_000,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      playersPerTeam: 7,
      controllerFromRound: null, // a season already under way on 3.0
    }));
  }, 120_000);
  afterAll(async () => {
    await t.drop();
  });

  it("plays 3.0 until switched, then 3.1 from the chosen round only", async () => {
    expect(await controllerOf(1)).toBeUndefined();
    await t.db`update fixtures set status = 'completed' where season_id = ${seasonId} and round <= 2`;
    expect(await switchController(t.db, seasonId, 4, { dryRun: true })).toEqual({ fromRound: 4, was: null });
    expect(await controllerOf(4)).toBeUndefined(); // a dry run changes nothing
    expect(await switchController(t.db, seasonId, 4)).toEqual({ fromRound: 4, was: null });
    expect(await controllerOf(3)).toBeUndefined();
    expect(await controllerOf(4)).toBe("3.1");
    expect(await controllerOf(6)).toBe("3.1");
  });

  it("never changes a round that has been released, played or is being played", async () => {
    await expect(switchController(t.db, seasonId, 2)).rejects.toThrow(/round 2 has already been released/);
    await t.db`update fixtures set status = 'ready' where season_id = ${seasonId} and round = 4`;
    // Moving the switch later would put released round 4 back on 3.0: refused.
    await expect(switchController(t.db, seasonId, 5)).rejects.toThrow(/round 4 has already been released/);
    await expect(switchController(t.db, seasonId, 99)).rejects.toThrow(/only \d+ rounds/);
    const [s] = await t.db<
      { controller_from_round: number }[]
    >`select controller_from_round from seasons where id = ${seasonId}`;
    expect(s!.controller_from_round).toBe(4);
  });
});
