import { TeamDetailResponse, TeamListResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { seedJournalists } from "../editorial/service.ts";
import { teamsAsOf } from "../insolvency/takeover.ts";
import { apply, leagueBySlug } from "./leagues.ts";
import { backdateRenames, glyphFor, rebrand, renameInArticles, replaceNames } from "./rebrand.ts";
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
  });

  it("amends the season's rename with a new slug and city; the old slug redirects", async () => {
    const other = SEED_TEAMS.find((x) => x.slug !== "harbour-city")!;
    await expect(rebrand(t.db, { ...base, slug: other.slug })).rejects.toThrow(/slug .* used by another club/);
    await expect(rebrand(t.db, { ...base, slug: "Not A Slug" })).rejects.toThrow(/slug must be/);
    await expect(rebrand(t.db, { ...base, glyph: "hh" })).rejects.toThrow(/crest glyph/);
    const r = await rebrand(t.db, { ...base, slug: "haiku-harbour", city: "Haiku Harbour", glyph: "HB" });
    expect(r.to.glyph).toBe("HB");
    const [crest] = await t.db<{ crest: { glyph: string } }[]>`select crest from teams where id = ${r.team.id}`;
    expect(crest!.crest.glyph).toBe("HB");
    expect(r).toMatchObject({
      amended: true,
      from: { slug: "harbour-city", city: "Harbour City" },
      to: { slug: "haiku-harbour", city: "Haiku Harbour", name: "Haiku Harbour FC" },
    });
    const ids = await t.db<{ n: number }[]>`
      select count(*)::int as n from team_identities where team_id = ${r.team.id} and reason = 'rebrand'`;
    expect(ids[0]!.n).toBe(1); // amended, not added
    expect((await teamsAsOf(t.db, s1)).get(r.team.id)).toMatchObject({ name: "Harbour City", city: "Harbour City" });
    expect((await teamsAsOf(t.db, s2)).get(r.team.id)).toMatchObject({ slug: "haiku-harbour", city: "Haiku Harbour" });

    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const old = await app.request("/api/v1/teams/harbour-city/careers?x=1");
    expect(old.status).toBe(308);
    expect(old.headers.get("location")).toBe("/api/v1/teams/haiku-harbour/careers?x=1");
    const q = await app.request("/api/v1/articles?team=harbour-city&limit=3");
    expect(q.status).toBe(308);
    expect(q.headers.get("location")).toBe("/api/v1/articles?team=haiku-harbour&limit=3");
    expect((await app.request("/api/v1/teams/haiku-harbour")).status).toBe(200);
    expect((await app.request("/api/v1/teams/nowhere")).status).toBe(404);
    const list = TeamListResponse.parse(await (await app.request("/api/v1/teams")).json());
    expect(list.items.find((x) => x.id === r.team.id)!.formerSlugs).toEqual(["harbour-city"]);

    // The old slug still finds the club for the operator; taking it back removes the alias.
    const back = await rebrand(t.db, { ...base, team: "harbour-city", slug: "harbour-city" });
    expect(back.to.slug).toBe("harbour-city");
    expect((await app.request("/api/v1/teams/harbour-city")).status).toBe(200);
    const [a] = await t.db<{ slugs: string[] }[]>`select array_agg(slug) as slugs from team_slug_aliases`;
    expect(a!.slugs).toEqual(["haiku-harbour"]);
  });

  it("refuses once the club has played in the season", async () => {
    const [f] = await t.db<{ id: string; home: string }[]>`
      select f.id, h.slug as home from fixtures f join teams h on h.id = f.home_team_id where f.season_id = ${s2} limit 1`;
    await t.db`update fixtures set status = 'completed' where id = ${f!.id}`;
    await expect(rebrand(t.db, { ...base, team: f!.home, name: "Brand New Rovers", shortName: "BNR" })).rejects.toThrow(
      /already played in Season 2/,
    );
  });

  it("swaps old names for new ones in one pass", () => {
    const pairs = [
      { was: "Harbour City", now: "Haiku Harbour FC" },
      { was: "Red Rock", now: "Rock Pool" },
      { was: "Red Rock Rovers", now: "Opus Rovers" },
    ];
    expect(replaceNames("Harbour City (now Haiku Harbour FC) beat Red Rock Rovers; Harbour City's win", pairs)).toBe(
      "Haiku Harbour FC beat Opus Rovers; Haiku Harbour FC's win",
    );
    // A new name is never replaced again, whatever it contains.
    expect(replaceNames("Red Rock", [{ was: "Red Rock", now: "Red Rock Rovers" }, ...pairs.slice(2)])).toBe(
      "Red Rock Rovers",
    );
  });

  it("backdates a season's renames to an earlier one, and swaps the names in that season's articles", async () => {
    const team = (await t.db<{ id: string }[]>`select id from teams where slug = 'harbour-city'`)[0]!.id;
    const input = { league: "relay", from: "relay-season-2", to: "relay-season-1", memo: "Applies from Season 1." };
    const dry = await backdateRenames(t.db, { ...input, dryRun: true });
    expect(dry).toMatchObject({ applied: false, pairs: [{ was: "Harbour City", now: "Haiku Harbour FC" }] });
    expect((await teamsAsOf(t.db, s1)).get(team)!.name).toBe("Harbour City");
    await backdateRenames(t.db, input);
    expect((await teamsAsOf(t.db, s1)).get(team)!.name).toBe("Haiku Harbour FC");
    const [founding] = await t.db`select name from team_identities where team_id = ${team} and from_season_id is null`;
    expect(founding!.name).toBe("Harbour City"); // the founding name stays on record
    await expect(backdateRenames(t.db, input)).rejects.toThrow(/no renames from relay-season-2/);

    await seedJournalists(t.db, "claude-sonnet-5-5");
    const [j] = await t.db<{ id: string }[]>`select id from editorial_agents limit 1`;
    const article = (slug: string, status: string) => t.db`
      insert into articles (season_id, slug, kind, status, editorial_agent_id, headline, body, citations, published_at)
      values (${s1}, ${slug}, 'analysis', ${status}, ${j!.id}, 'Harbour City top the table',
        'Harbour City (now Haiku Harbour FC) won again.', ${t.db.json([{ factId: "x", statement: "Harbour City won" }] as never)}, now())`;
    await article("a-published", "published");
    await article("a-rejected", "rejected");
    const pairs = [{ was: "Harbour City", now: "Haiku Harbour FC" }];
    expect(await renameInArticles(t.db, { seasonIds: [s1], pairs, dryRun: true })).toBe(1);
    expect(await renameInArticles(t.db, { seasonIds: [s1], pairs })).toBe(1);
    const rows = await t.db<
      { slug: string; headline: string; body: string; citations: Array<{ statement: string }> }[]
    >`
      select slug, headline, body, citations from articles where season_id = ${s1} order by slug`;
    expect(rows[0]).toMatchObject({
      slug: "a-published",
      headline: "Haiku Harbour FC top the table",
      body: "Haiku Harbour FC won again.",
      citations: [{ statement: "Haiku Harbour FC won" }],
    });
    expect(rows[1]!.headline).toBe("Harbour City top the table"); // a withdrawn version stays as written
    expect(await renameInArticles(t.db, { seasonIds: [s1], pairs })).toBe(0);
  });

  it("amends a backdated rename where it applies from, so the new name applies from that season too", async () => {
    const team = (await t.db<{ id: string }[]>`select id from teams where slug = 'harbour-city'`)[0]!.id;
    const input = { ...base, name: "Haiku Bay FC", shortName: "HBF", glyph: "HB", amendLatest: true };
    const r = await rebrand(t.db, input);
    expect(r).toMatchObject({ amended: true, season: "relay-season-1", to: { name: "Haiku Bay FC", glyph: "HB" } });
    expect((await teamsAsOf(t.db, s1)).get(team)!.name).toBe("Haiku Bay FC");
    expect((await teamsAsOf(t.db, s2)).get(team)!.name).toBe("Haiku Bay FC");
    const [n] = await t.db<{ n: number }[]>`
      select count(*)::int as n from team_identities where team_id = ${team} and reason = 'rebrand'`;
    expect(n!.n).toBe(1);
    // A club never renamed has nothing to amend.
    const other = SEED_TEAMS.find((x) => x.slug !== "harbour-city")!;
    await expect(rebrand(t.db, { ...input, team: other.slug, name: "Other FC", shortName: "OFC" })).rejects.toThrow(
      /no rename to amend/,
    );
  });
});
