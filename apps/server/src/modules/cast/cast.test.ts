import { PersonProfile, PlayerProfileResponse, TeamDetailResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { handover } from "../founding/handover.ts";
import { startInaugural } from "../founding/inaugural.ts";
import { offlineFounder } from "../founding/offline.ts";
import { MAX_ROUNDS, runFoundingRound } from "../founding/service.ts";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { createSeason, seedTeams } from "../league/service.ts";
import { isAllocated, REGISTRY } from "../models/registry.ts";
import { HOMETOWNS, personaFor, personSlug } from "./persona.ts";
import { personProfile } from "./read.ts";
import { syncCast } from "./sync.ts";

const MODELS = REGISTRY.filter(isAllocated)
  .slice(0, 4)
  .map((m) => m.slug);

describe("cast/1: a stable person for every player and AI manager", () => {
  let t: TestDatabase;
  let leagueId: string;
  let s1: string;
  let clubs: Array<{ id: string; slug: string; model: string }>;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db); // the original league's clubs, managers and squads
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
    // Squads for the founded clubs (the inaugural recruitment isn't under test here).
    for (const c of clubs)
      for (let n = 1; n <= 7; n++)
        await t.db`insert into players (team_id, name, shirt_number, position)
          values (${c.id}, ${`${c.slug} Player ${n}`}, ${n}, ${n === 1 ? "GK" : n < 4 ? "DF" : n < 6 ? "MF" : "FW"})`;
    s1 = (
      await createSeason(t.db, {
        slug: "fs-1",
        name: "Season 1",
        seed: 1,
        budgetPerTeamMicroUsd: 1_000_000,
        teamSlugs: clubs.map((c) => c.slug),
        leagueId,
        playersPerTeam: 7,
      })
    ).seasonId;
  }, 90_000);
  afterAll(async () => {
    await t.drop();
  });

  it("seeds the same background from the same seed, and only fiction about life before the league", () => {
    const a = personaFor("player:abc");
    expect(personaFor("player:abc")).toEqual(a);
    expect(personaFor("player:abd")).not.toEqual(a);
    expect(HOMETOWNS).toContain(a.hometown);
    for (const v of Object.values(a.personality)) expect(v).toBeGreaterThanOrEqual(0);
    // Varied across a squad-sized sample: towns, styles and motivations differ.
    const sample = Array.from({ length: 60 }, (_, i) => personaFor(`player:${i}`));
    expect(new Set(sample.map((p) => p.hometown)).size).toBeGreaterThan(15);
    expect(new Set(sample.map((p) => p.communicationStyle)).size).toBe(8);
    expect(new Set(sample.map((p) => p.motivations.join())).size).toBeGreaterThan(50);
    // The background never claims something the league records.
    const text = JSON.stringify(sample.map((p) => [p.hometown, p.upbringing, p.pathIntoGame]));
    expect(text).not.toMatch(/\b(scored|signed for|transfer|contract|Auto Soccer|won the)\b/i);
    expect(personSlug("Éloïse O'Hara", "x")).toMatch(/^eloise-o-hara-[0-9a-f]{6}$/);
  });

  it("gives every player and manager a person, and a repeated sync changes nothing", async () => {
    const first = await syncCast(t.db);
    const [counts] = await t.db<{ players: number; managers: number }[]>`
      select (select count(*)::int from players) as players, (select count(*)::int from manager_agents) as managers`;
    expect(first.players).toBe(counts!.players);
    expect(first.managers).toBe(counts!.managers);
    const before = await t.db`select slug, name, persona from people order by seed`;
    expect(await syncCast(t.db)).toEqual({ players: 0, managers: 0, ended: 0, renamed: 0 });
    expect(await t.db`select slug, name, persona from people order by seed`).toEqual(before);
    // AI managers have no invented background.
    expect(await t.db`select 1 from people where kind = 'ai' and persona is not null`).toHaveLength(0);
  });

  it("keeps a player's identity through a transfer and retirement, with each spell from the record", async () => {
    const [p] = await t.db<
      { id: string }[]
    >`select id from players where team_id = ${clubs[0]!.id} order by shirt_number limit 1`;
    const slug = (
      await t.db<{ slug: string }[]>`
      select pe.slug from people pe join person_roles r on r.person_id = pe.id where r.player_id = ${p!.id}`
    )[0]!.slug;
    const before = await personProfile(t.db, slug);
    expect(before!.roles).toMatchObject([{ role: "player", team: { id: clubs[0]!.id }, current: true, to: null }]);

    await t.db`update seasons set status = 'completed', completed_at = now() where id = ${s1}`;
    const s2 = (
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
    // Transferred to another club for Season 2.
    await t.db`update players set team_id = ${clubs[1]!.id}, shirt_number = 77 where id = ${p!.id}`;
    await t.db`update player_registrations set team_id = ${clubs[1]!.id} where season_id = ${s2} and player_id = ${p!.id}`;
    await syncCast(t.db);
    const moved = await personProfile(t.db, slug);
    expect(moved!.persona).toEqual(before!.persona); // the same person, the same background
    expect(moved!.roles.map((r) => [r.team!.id, r.from?.slug, r.to?.slug ?? null, r.current])).toEqual([
      [clubs[1]!.id, "fs-2", null, true],
      [clubs[0]!.id, "fs-1", "fs-1", false],
    ]);
    // Former teammates are from the record.
    expect(moved!.relationships.filter((r) => r.kind === "teammate").every((r) => r.source === "observed")).toBe(true);

    await t.db`update players set retired_season_id = ${s2} where id = ${p!.id}`;
    const retired = await personProfile(t.db, slug);
    expect(retired!.roles.every((r) => !r.current)).toBe(true);
    expect(retired!.slug).toBe(slug);
  });

  it("starts a new person when a model takes a club over, and ends the old model's role", async () => {
    const to = REGISTRY.find((m) => isAllocated(m) && m.status === "qualified" && !MODELS.includes(m.slug))!.slug;
    const club = clubs[2]!;
    const [old] = await t.db<{ slug: string }[]>`
      select pe.slug from people pe join person_roles r on r.person_id = pe.id
      where r.team_id = ${club.id} and r.role = 'manager' and r.ended_at is null`;
    await handover(t.db, { league: "founders", from: club.model, to, reason: "test", midseason: true });
    const r = await syncCast(t.db);
    expect(r).toMatchObject({ managers: 1, ended: 1 });
    const former = await personProfile(t.db, old!.slug);
    expect(former!.roles).toMatchObject([{ role: "manager", current: false }]);
    expect(former!.model!.slug).toBe(club.model);
    expect(former!.ownWords).toBeNull();
    const [now] = await t.db<{ slug: string }[]>`
      select pe.slug from people pe join person_roles r on r.person_id = pe.id
      where r.team_id = ${club.id} and r.role = 'manager' and r.ended_at is null`;
    const current = await personProfile(t.db, now!.slug);
    expect(current).toMatchObject({ kind: "ai", persona: null, model: { slug: to } });
    expect(current!.roles).toMatchObject([{ role: "manager", current: true, team: { id: club.id } }]);
    expect(current!.ownWords).not.toBeNull(); // the club's founding words, attributed to the model

    // A chosen manager name follows the current person only.
    await t.db`update manager_agents set name = 'Ada Ashdown', name_choice = '{"rule":"manager-name/1"}' where team_id = ${club.id}`;
    expect((await syncCast(t.db)).renamed).toBe(1);
    expect((await personProfile(t.db, now!.slug))!.name).toBe("Ada Ashdown");
    expect((await personProfile(t.db, old!.slug))!.name).not.toBe("Ada Ashdown");
  });

  it("serves people, and links players and managers to them", async () => {
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    await t.db`update leagues set status = 'active', activated_at = now() where id = ${leagueId}`;
    const [p] = await t.db<{ id: string }[]>`select id from players where team_id = ${clubs[3]!.id} limit 1`;
    const player = PlayerProfileResponse.parse(await (await app.request(`/api/v1/players/${p!.id}`)).json());
    expect(player.person?.slug).toBeTruthy();
    const person = PersonProfile.parse(await (await app.request(`/api/v1/people/${player.person!.slug}`)).json());
    expect(person).toMatchObject({ kind: "person", model: null, ownWords: null });
    expect(person.persona!.version).toBe("persona/1");
    const team = TeamDetailResponse.parse(await (await app.request(`/api/v1/teams/${clubs[3]!.slug}`)).json());
    const mgr = PersonProfile.parse(await (await app.request(`/api/v1/people/${team.managerPerson!.slug}`)).json());
    expect(mgr).toMatchObject({ kind: "ai", persona: null, model: { slug: clubs[3]!.model } });
    expect((await app.request("/api/v1/people/nobody-000000")).status).toBe(404);
    expect((await app.request("/api/v1/people/Bad%20Slug")).status).toBe(404);
  });

  it("covers the original league's archived squads too", async () => {
    const orphans =
      await t.db`select p.id from players p where not exists (select 1 from person_roles r where r.player_id = p.id)`;
    expect(orphans).toHaveLength(0);
  });
});
