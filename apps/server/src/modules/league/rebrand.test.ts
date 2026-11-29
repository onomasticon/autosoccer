import { TeamDetailResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { teamsAsOf } from "../insolvency/takeover.ts";
import { apply, leagueBySlug } from "./leagues.ts";
import { glyphFor, rebrand } from "./rebrand.ts";
import { SEED_TEAMS } from "./seed-data.ts";
import { createSeason, seedTeams } from "./service.ts";

describe("rebrand/1: the operator renames a club from a season on", () => {
  let t: TestDatabase;
  let s1: string;
  let s2: string;
  const slugs = SEED_TEAMS.map((x) => x.slug);
  const base = {
    league: "relay",
    team: "harbour-city",
    memo: "Renamed for Season 2.",
    name: "Haiku Harbour FC",
    shortName: "HHF",
  };

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    await apply(t.db, "create", { slug: "relay", confirm: "relay", name: "The Relay League" });
    const leagueId = (await leagueBySlug(t.db, "relay"))!.id;
    const season = (slug: string, name: string) =>
      createSeason(t.db, {
        slug,
        name,
        seed: 1,
        budgetPerTeamMicroUsd: 1_000_000,
        teamSlugs: slugs,
        leagueId,
        playersPerTeam: 7,
      });
    s1 = (await season("relay-season-1", "Season 1")).seasonId;
    await t.db`update seasons set status = 'completed', completed_at = now() where id = ${s1}`;
    s2 = (await season("relay-season-2", "Season 2")).seasonId;
  }, 60_000);
  afterAll(async () => {
    await t.drop();
  });

  it("makes a crest monogram from the new name", () => {
    expect(glyphFor("Haiku Harbour FC")).toBe("HH");
    expect(glyphFor("FC Gemstone")).toBe("G");
    expect(glyphFor("Legion A+")).toBe("LA");
    expect(glyphFor("Solmere 62")).toBe("S6");
    expect(glyphFor("Quimera")).toBe("Q");
  });

  it("refuses unusable or taken names", async () => {
    const other = SEED_TEAMS.find((x) => x.slug !== "harbour-city")!;
    await expect(rebrand(t.db, { ...base, name: "Claude City" })).rejects.toThrow(/AI model/);
    await expect(rebrand(t.db, { ...base, shortName: "HH" })).rejects.toThrow(/3 capital letters/);
    await expect(rebrand(t.db, { ...base, name: other.name })).rejects.toThrow(/already used/);
    await expect(rebrand(t.db, { ...base, shortName: other.shortName })).rejects.toThrow(/short name .* already used/);
    await expect(rebrand(t.db, { ...base, memo: " " })).rejects.toThrow(/reason/);
    await expect(rebrand(t.db, { ...base, team: "nowhere" })).rejects.toThrow(/no club/);
  });

  it("changes nothing on a dry run", async () => {
    const r = await rebrand(t.db, { ...base, dryRun: true });
    expect(r).toMatchObject({
      applied: false,
      season: "relay-season-2",
      to: { name: "Haiku Harbour FC", glyph: "HH" },
    });
    const [team] = await t.db<{ name: string }[]>`select name from teams where slug = 'harbour-city'`;
    expect(team!.name).toBe("Harbour City");
  });

  it("renames the club from the current season, keeping the old name on the seasons before", async () => {
    const r = await rebrand(t.db, base);
    expect(r).toMatchObject({
      applied: true,
      from: { name: "Harbour City" },
      to: { name: "Haiku Harbour FC", shortName: "HHF" },
    });
    const [team] = await t.db<{ name: string; short_name: string; slug: string; crest: { glyph: string } }[]>`
      select name, short_name, slug, crest from teams where id = ${r.team.id}`;
    expect(team).toMatchObject({
      name: "Haiku Harbour FC",
      short_name: "HHF",
      slug: "harbour-city",
      crest: { glyph: "HH" },
    });
    expect((await teamsAsOf(t.db, s1)).get(r.team.id)!.name).toBe("Harbour City");
    expect((await teamsAsOf(t.db, s2)).get(r.team.id)!.name).toBe("Haiku Harbour FC");

    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const body = TeamDetailResponse.parse(await (await app.request("/api/v1/teams/harbour-city")).json());
    expect(body.identities!.map((i) => [i.name, i.reason])).toEqual([
      ["Harbour City", "founding"],
      ["Haiku Harbour FC", "rebrand"],
    ]);
    expect(body.identities!.at(-1)).toMatchObject({
      memo: "Renamed for Season 2.",
      fromSeason: { slug: "relay-season-2" },
    });

    await expect(rebrand(t.db, { ...base, name: "Harbour Lights", shortName: "HLT" })).rejects.toThrow(
      /already has a new identity/,
    );
  });

  it("refuses once the club has played in the season", async () => {
    const [f] = await t.db<{ id: string; home: string }[]>`
      select f.id, h.slug as home from fixtures f join teams h on h.id = f.home_team_id where f.season_id = ${s2} limit 1`;
    await t.db`update fixtures set status = 'completed' where id = ${f!.id}`;
    await expect(rebrand(t.db, { ...base, team: f!.home, name: "Brand New Rovers", shortName: "BNR" })).rejects.toThrow(
      /already played in Season 2/,
    );
  });
});
