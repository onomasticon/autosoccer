import { OutletResponse, PersonProfile, TeamDetailResponse, VoicesResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { seedJournalists } from "../editorial/service.ts";
import { startInaugural } from "../founding/inaugural.ts";
import { offlineFounder } from "../founding/offline.ts";
import { MAX_ROUNDS, runFoundingRound } from "../founding/service.ts";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { createSeason, seedTeams } from "../league/service.ts";
import { isAllocated, REGISTRY } from "../models/registry.ts";
import { clubOutlets, creatorName, syncMedia } from "./media.ts";
import { syncCast } from "./sync.ts";

const MODELS = REGISTRY.filter(isAllocated)
  .slice(0, 4)
  .map((m) => m.slug);

describe("media/1: independent media and supporter culture", () => {
  let t: TestDatabase;
  let leagueId: string;
  let clubs: Array<{ id: string; slug: string; name: string }>;
  let retiredPerson: string;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db); // the original league's clubs, which aren't in the live league
    await seedJournalists(t.db, "claude-opus-5-5");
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
    clubs = await t.db`select t.id, t.slug, t.name from founders f join teams t on t.id = f.team_id order by t.name`;
    const s = await createSeason(t.db, {
      slug: "fs-1",
      name: "Season 1",
      seed: 1,
      budgetPerTeamMicroUsd: 1_000_000,
      teamSlugs: clubs.map((c) => c.slug),
      leagueId,
      playersPerTeam: 7,
    });
    await t.db`update leagues set status = 'active', activated_at = now() where id = ${leagueId}`;
    // A retired player from the league's history, with the longest record.
    const [old] = await t.db<{ id: string }[]>`select id from players order by created_at limit 1`;
    await t.db`update players set retired_season_id = ${s.seasonId} where id = ${old!.id}`;
    await syncCast(t.db);
    retiredPerson = (
      await t.db<{ person_id: string }[]>`select person_id from person_roles where player_id = ${old!.id}`
    )[0]!.person_id;
  }, 90_000);
  afterAll(async () => {
    await t.drop();
  });

  it("plans the same outlets from the same club, with two supporter groups that disagree", () => {
    const club = {
      id: "c1",
      slug: "x",
      name: "Vesper Bay",
      short_name: "VBY",
      city: "Vesper",
      nickname: "The Gulls",
      league_id: "l",
    };
    const a = clubOutlets(club);
    expect(clubOutlets(club)).toEqual(a);
    expect(a.map((o) => o.kind)).toEqual(["fan-channel", "supporter-group", "supporter-group"]);
    expect(a[1]!.profile.stance).not.toBe(a[2]!.profile.stance);
    expect(creatorName("s")).toBe(creatorName("s"));
  });

  it("seeds each live club and the league once, and a repeated sync adds nothing", async () => {
    const first = await syncMedia(t.db);
    expect(first.outlets).toBe(clubs.length * 3 + 7);
    expect(first.journalists).toBe(4);
    const before = await t.db`select slug, name, profile, reach, credibility from outlets order by seed`;
    expect(await syncMedia(t.db)).toEqual({ outlets: 0, people: 0, journalists: 0 });
    expect(await t.db`select slug, name, profile, reach, credibility from outlets order by seed`).toEqual(before);
    // The original league's clubs aren't in a live league: no outlets.
    const archived = await t.db`select 1 from outlets o join teams t on t.id = o.team_id
      where t.id not in (select team_id from founders where team_id is not null)`;
    expect(archived).toHaveLength(0);
  });

  it("serves the directory, outlets and their people, keeping the gossip account anonymous", async () => {
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const v = VoicesResponse.parse(await (await app.request("/api/v1/voices")).json());
    expect(v.league.map((o) => o.kind).sort()).toEqual(
      ["finance", "gossip", "podcast", "satire", "tactics", "transfer-insider", "watchalong"].sort(),
    );
    expect(v.clubs).toHaveLength(clubs.length);
    for (const c of v.clubs)
      expect(c.outlets.map((o) => o.kind).sort()).toEqual(["fan-channel", "supporter-group", "supporter-group"]);

    const gossip = v.league.find((o) => o.kind === "gossip")!;
    const g = OutletResponse.parse(await (await app.request(`/api/v1/voices/${gossip.slug}`)).json());
    expect(g.outlet.anonymous).toBe(true);
    expect(g.members).toEqual([]);
    expect(g.outlet.profile.sources).toEqual(["rumour"]);

    // The former-player podcast is hosted by a real retired player, the same person as on their career.
    const podcast = v.league.find((o) => o.kind === "podcast")!;
    const pod = OutletResponse.parse(await (await app.request(`/api/v1/voices/${podcast.slug}`)).json());
    expect(pod.members).toHaveLength(1);
    expect(pod.members[0]!.note).toMatch(/former player/);
    const [host] = await t.db<{ id: string }[]>`select id from people where slug = ${pod.members[0]!.person.slug}`;
    expect(host!.id).toBe(retiredPerson);
    const hostProfile = PersonProfile.parse(
      await (await app.request(`/api/v1/people/${pod.members[0]!.person.slug}`)).json(),
    );
    expect(hostProfile.roles.map((r) => r.role)).toEqual(expect.arrayContaining(["player", "creator"]));
    expect(hostProfile.roles.find((r) => r.role === "creator")!.link.outlet!.slug).toBe(podcast.slug);

    // A supporter group has a chair and a member, both people with a supporter role.
    const group = v.clubs[0]!.outlets.find((o) => o.kind === "supporter-group")!;
    const grp = OutletResponse.parse(await (await app.request(`/api/v1/voices/${group.slug}`)).json());
    expect(grp.members.map((m) => m.title)).toEqual(["chair", "member"]);
    const chair = PersonProfile.parse(
      await (await app.request(`/api/v1/people/${grp.members[0]!.person.slug}`)).json(),
    );
    expect(chair.persona).not.toBeNull();
    expect(chair.roles).toMatchObject([{ role: "supporter", title: "chair", team: { id: v.clubs[0]!.team.id } }]);

    // The club page lists its own voices.
    const team = TeamDetailResponse.parse(await (await app.request(`/api/v1/teams/${v.clubs[0]!.team.slug}`)).json());
    expect(team.voices!.map((o) => o.slug).sort()).toEqual(v.clubs[0]!.outlets.map((o) => o.slug).sort());
    expect((await app.request("/api/v1/voices/nowhere")).status).toBe(404);
  });

  it("puts the newsroom's AI journalists in the cast, with their model", async () => {
    const [j] = await t.db<{ slug: string }[]>`
      select p.slug from people p join person_roles r on r.person_id = p.id where r.role = 'journalist' limit 1`;
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const p = PersonProfile.parse(await (await app.request(`/api/v1/people/${j!.slug}`)).json());
    expect(p).toMatchObject({ kind: "ai", persona: null, roles: [{ role: "journalist" }] });
    expect(p.model).not.toBeNull();
  });
});
