import { SupporterMoodResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { loreLines, nicknameFor, winningScorer } from "./lore.ts";
import { runScenario, type ScenarioResult } from "./scenario.ts";

/** Rewrites a club's match in a round: goals in order, "us" or "them", with our scorers. */
async function rewrite(
  t: TestDatabase,
  seasonId: string,
  round: number,
  team: string,
  goals: Array<"us" | "them">,
  scorers: string[],
) {
  const [m] = await t.db<{ id: string; home: boolean; opp_player: string }[]>`
    select m.id, f.home_team_id = tm.id as home,
      (select p.id from players p where p.team_id = case when f.home_team_id = tm.id then f.away_team_id else f.home_team_id end limit 1) as opp_player
    from fixtures f join matches m on m.fixture_id = f.id join teams tm on tm.name = ${team}
    where f.season_id = ${seasonId} and f.round = ${round} and tm.id in (f.home_team_id, f.away_team_id)`;
  const us = m!.home ? "home" : "away";
  const them = m!.home ? "away" : "home";
  const score = { home: 0, away: 0 };
  let i = 0;
  const events = goals.map((g, n) => {
    const side = g === "us" ? us : them;
    score[side]++;
    return {
      type: "goal",
      period: "first",
      clockSec: 60 * (n + 1),
      side,
      scorerId: g === "us" ? scorers[i++]! : m!.opp_player,
      ownGoal: false,
      score: { ...score },
    };
  });
  await t.db`update matches set events = ${t.db.json(events as never)}, home_score = ${score.home}, away_score = ${score.away}
    where id = ${m!.id}`;
}

describe("lore/1 fan lore: cult heroes and running jokes", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  let a: { id: string; name: string };
  let b: { id: string; name: string };
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, {
      seed: 20270209,
      team: "Red Rock Rovers",
      bench: [],
      rounds: 6,
      beforeStories: async (round, seasonId) => {
        const fwd = await t.db<{ id: string; name: string }[]>`
          select p.id, p.name from players p join teams tm on tm.id = p.team_id
          where tm.name = 'Harbour City' order by p.shirt_number desc limit 2`;
        [a, b] = [fwd[0]!, fwd[1]!];
        // Harbour City: A scores a hat-trick and B the winner (4–3), then B wins it 1–0.
        if (round === 1)
          await rewrite(
            t,
            seasonId,
            1,
            "Harbour City",
            ["us", "us", "us", "them", "them", "them", "us"],
            [a.id, a.id, a.id, b.id],
          );
        if (round === 2) await rewrite(t, seasonId, 2, "Harbour City", ["us"], [b.id]);
        if (round >= 3) await rewrite(t, seasonId, round, "Harbour City", ["us", "us"], [a.id, a.id]);
        // Northgate Comets: five 1–1 draws, then a win.
        if (round <= 5)
          await rewrite(t, seasonId, round, "Northgate Comets", ["us", "them"], [await anyPlayer("Northgate Comets")]);
        if (round === 6)
          await rewrite(t, seasonId, 6, "Northgate Comets", ["us"], [await anyPlayer("Northgate Comets")]);
      },
    });
    async function anyPlayer(team: string) {
      const [p] = await t.db<
        { id: string }[]
      >`select p.id from players p join teams tm on tm.id = p.team_id where tm.name = ${team} limit 1`;
      return p!.id;
    }
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("finds the winning goal from the recorded score after each goal", () => {
    const m = {
      fixtureId: "f",
      matchId: "m",
      round: 1,
      completedAt: new Date(),
      home: { teamId: "h", starters: [], score: 2 },
      away: { teamId: "a", starters: [], score: 1 },
      events: [
        { type: "goal", side: "home", scorerId: "x", ownGoal: false, score: { home: 1, away: 0 } },
        { type: "goal", side: "away", scorerId: "y", ownGoal: false, score: { home: 1, away: 1 } },
        { type: "goal", side: "home", scorerId: "z", ownGoal: false, score: { home: 2, away: 1 } },
      ],
    } as never;
    expect(winningScorer(m, "home")).toBe("z");
    expect(winningScorer(m, "away")).toBeNull();
  });

  it("makes a cult hero of the non-top-scorer with two winners, nickname and all", async () => {
    const lore = await t.db<
      { kind: string; title: string; subject_id: string; started_round: number; basis: string }[]
    >`
      select kind, title, subject_id, started_round, basis from lore where kind = 'cult-hero'`;
    expect(lore).toEqual([
      {
        kind: "cult-hero",
        title: nicknameFor(b.id, b.name),
        subject_id: b.id,
        started_round: 2,
        basis: `${b.name} has scored the winning goal in 2 one-goal wins for Harbour City this season, without being the club's leading scorer`,
      },
    ]);
    const [post] = await t.db<{ body: string; kind: string; label: string }[]>`
      select p.body, o.kind, p.label from posts p join outlets o on o.id = p.outlet_id
      where p.dedupe_key like ${`%lore/1:cult-hero:%:${b.id}`}`;
    expect(post).toMatchObject({ kind: "fan-channel", label: "opinion" });
    expect(post!.body).toContain(nicknameFor(b.id, b.name));
  });

  it("starts a running joke at four draws, returns to it, and ends it with the run", async () => {
    const [joke] = await t.db<
      { title: string; run: string; run_length: number; status: string; started_round: number; ended_round: number }[]
    >`
      select l.title, l.run, l.run_length, l.status, l.started_round, l.ended_round from lore l join teams tm on tm.id = l.team_id
      where l.kind = 'running-joke' and tm.name = 'Northgate Comets'`;
    expect(joke).toMatchObject({ run: "draws", run_length: 5, status: "ended", started_round: 4, ended_round: 6 });
    const posts = await t.db<{ body: string; label: string; key: string }[]>`
      select p.body, p.label, p.dedupe_key as key from posts p join outlets o on o.id = p.outlet_id
      where o.kind = 'satire' and p.dedupe_key like '%lore/1:%' and p.body like 'Northgate Comets%' order by p.published_at`;
    expect(posts.map((p) => p.body.split("\n")[0])).toEqual([
      "Northgate Comets have drawn their last 4 league matches.",
      "Northgate Comets have drawn their last 5 league matches.",
      expect.stringMatching(/^Northgate Comets' run of 5 league draws ended with a win against [A-Z]/),
    ]);
    expect(posts.every((p) => p.label === "satire" && p.body.includes(joke!.title))).toBe(true);
  });

  it("shares lore with later writers (without numbers) and shows it on the club page's API", async () => {
    const [team] = await t.db<{ id: string; slug: string }[]>`select id, slug from teams where name = 'Harbour City'`;
    const lines = await loreLines(t.db, [team!.id]);
    expect(lines).toEqual([
      `${b.name} is a cult hero to Harbour City fans, who call them ${nicknameFor(b.id, b.name)} (a nickname from ${lines[0]!.split(" (a nickname from ")[1]!.split(",")[0]}, for scoring winning goals)`,
    ]);
    expect(lines.join(" ")).not.toMatch(/\d/);
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const res = await app.request(`/api/v1/teams/${team!.slug}/supporters`);
    const body = SupporterMoodResponse.parse(await res.json());
    expect(body.lore).toEqual([
      expect.objectContaining({
        kind: "cult-hero",
        title: nicknameFor(b.id, b.name),
        subject: b.name,
        status: "active",
      }),
    ]);
  });
});
