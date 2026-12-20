import { ClubStaffResponse, LeagueCastResponse, PersonProfile } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { runScenario } from "../social/scenario.ts";
import { syncStaff } from "./staff.ts";
import { syncCast } from "./sync.ts";

// The story seed: Red Rock Rovers leave out their leading scorer in round 4.
describe("cast/1 staff: the people around a club and a league", () => {
  let t: TestDatabase;
  let app: ReturnType<typeof createApp>;
  beforeAll(async () => {
    t = await createTestDatabase();
    await runScenario(t.db, { seed: 20270101, team: "Red Rock Rovers", bench: [4], rounds: 4 });
    await syncCast(t.db);
    app = createApp({ db: t.db, store: new MemoryReplayStore() });
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("seeds five staff a club, a real captain, seven officials and three agents, once", async () => {
    const first = await syncStaff(t.db);
    expect(first).toMatchObject({ staff: 20, captains: 4, officials: 7 });
    const [row] = await t.db<{ n: number }[]>`
      select count(*)::int as n from players p join season_teams st on st.team_id = p.team_id
      where p.retired_season_id is null`;
    expect(first.represented).toBe(row!.n);
    expect(await syncStaff(t.db)).toEqual({ staff: 0, captains: 0, officials: 0, represented: 0, captainsEnded: 0 });
  });

  it("makes the club's most-started current player captain", async () => {
    const rows = await t.db<{ team: string; captain: string; most: string }[]>`
      select t.name as team, p.name as captain,
        (select q.name from players q where q.team_id = t.id and q.retired_season_id is null order by (
          select count(*) from matches m join fixtures f on f.id = m.fixture_id where m.status = 'completed' and (
            (f.home_team_id = t.id and m.request->'home'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', q.id::text)))
            or (f.away_team_id = t.id and m.request->'away'->'starters' @> jsonb_build_array(jsonb_build_object('playerId', q.id::text))))
        ) desc, q.shirt_number, q.id limit 1) as most
      from person_roles r join teams t on t.id = r.team_id
      join person_roles pr on pr.person_id = r.person_id and pr.role = 'player' join players p on p.id = pr.player_id
      where r.role = 'captain' and r.ended_at is null`;
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.captain).toBe(r.most);
  });

  it("gives competing advice from the record, and says the manager decides", async () => {
    const res = ClubStaffResponse.parse(await (await app.request("/api/v1/teams/red-rock-rovers/staff")).json());
    expect(res.note).toMatch(/AI manager decides/);
    expect(res.staff.map((s) => s.role)).toEqual(["owner", "director", "assistant", "scout", "academy", "captain"]);
    const by = Object.fromEntries(res.staff.map((s) => [s.role, s]));
    // Round 4: the leading scorer didn't start, so the sporting director wants him back.
    expect(by.director!.advice!.text).toMatch(/^Start Max Ruiz: 1 league goal this season, the most at the club/);
    expect(by.director!.advice!.matchId).toBeTruthy();
    expect(by.owner!.advice!.text).toMatch(/after round 4/);
    expect(by.assistant!.advice!.basis).toBe("The club's last match record");
    expect(by.captain!.advice).toBeNull();
    expect(by.captain!.playerId).toBeTruthy();
    for (const s of res.staff) expect(s.brief.incentive.length).toBeGreaterThan(10);
    expect((await app.request("/api/v1/teams/nope/staff")).status).toBe(404);
  });

  it("lists the league's officials and agents, and links players to their agent", async () => {
    const [l] = await t.db<
      { slug: string }[]
    >`select l.slug from leagues l join seasons s on s.league_id = l.id limit 1`;
    const res = LeagueCastResponse.parse(await (await app.request(`/api/v1/leagues/${l!.slug}/cast`)).json());
    expect(res.officials.filter((o) => o.role === "official").map((o) => o.title)).toContain("Commissioner");
    const agents = res.officials.filter((o) => o.role === "agent");
    expect(agents).toHaveLength(3);
    expect(agents.reduce((n, a) => n + (a.clients ?? 0), 0)).toBeGreaterThan(0);

    const [cap] = await t.db<{ slug: string }[]>`
      select p.slug from person_roles r join people p on p.id = r.person_id where r.role = 'captain' limit 1`;
    const prof = PersonProfile.parse(await (await app.request(`/api/v1/people/${cap!.slug}`)).json());
    expect(prof.roles.find((r) => r.role === "captain")).toMatchObject({ title: "Captain", current: true });
    expect(prof.relationships.filter((r) => r.kind === "represented-by")).toHaveLength(1);
  });

  it("hands the armband on when the captain leaves the club", async () => {
    const [c] = await t.db<{ team_id: string; player_id: string }[]>`
      select r.team_id, pr.player_id from person_roles r
      join person_roles pr on pr.person_id = r.person_id and pr.role = 'player'
      where r.role = 'captain' and r.ended_at is null order by r.team_id limit 1`;
    const [other] = await t.db<{ id: string }[]>`select id from teams where id <> ${c!.team_id} limit 1`;
    await t.db`update players set team_id = ${other!.id}, shirt_number = 99 where id = ${c!.player_id}`;
    const r = await syncStaff(t.db);
    expect(r).toMatchObject({ captainsEnded: 1, captains: 1 });
    const [now] = await t.db<{ player_id: string }[]>`
      select pr.player_id from person_roles r join person_roles pr on pr.person_id = r.person_id and pr.role = 'player'
      where r.role = 'captain' and r.ended_at is null and r.team_id = ${c!.team_id}`;
    expect(now!.player_id).not.toBe(c!.player_id);
  });
});
