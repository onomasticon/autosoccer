import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clubEvents } from "./club-news.ts";
import { runScenario, type ScenarioResult } from "./scenario.ts";

/** Records an event just before the round's last match finished (so it falls in that round's window). */
async function roundEnd(t: TestDatabase, seasonId: string, round: number) {
  const [r] = await t.db<{ done: Date }[]>`
    select max(m.completed_at) as done from matches m join fixtures f on f.id = m.fixture_id
    where f.season_id = ${seasonId} and f.round = ${round}`;
  return new Date(r!.done.getTime() - 1000);
}

describe("story/1 club news: signings and finances since the last round", () => {
  let t: TestDatabase;
  let r: ScenarioResult;
  beforeAll(async () => {
    t = await createTestDatabase();
    r = await runScenario(t.db, {
      seed: 20270209,
      team: "Red Rock Rovers",
      bench: [],
      rounds: 3,
      beforeStories: async (round, seasonId) => {
        const at = await roundEnd(t, seasonId, round);
        const teams = await t.db<{ id: string; name: string }[]>`select id, name from teams order by name`;
        const harbour = teams.find((x) => x.name === "Harbour City")!;
        const northgate = teams.find((x) => x.name === "Northgate Comets")!;
        if (round === 2) {
          const [p] = await t.db<{ id: string }[]>`
            select id from players where team_id = ${harbour.id} order by shirt_number desc limit 1`;
          await t.db`insert into player_contracts (player_id, team_id, season_id, wage_per_season, starts_season, ends_season, via, rule, created_at)
            values (${p!.id}, ${harbour.id}, ${seasonId}, 240000, 1, 2, 'free_agent', 'transfer/2', ${at})`;
          await t.db`insert into club_loans (team_id, season_id, opened_round, kind, principal, due_season, rule, created_at)
            values (${northgate.id}, ${seasonId}, 2, 'emergency', 1500000, 2, 'insolvency/2', ${at})`;
        }
        if (round === 3)
          await t.db`insert into administrations (team_id, entered_season_id, entered_round, debt_at_entry, reason, created_at)
            values (${northgate.id}, ${seasonId}, 3, 4200000, 'Cash below the floor after the loan', ${at})`;
      },
    });
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("reads each event once, in the round it happened", async () => {
    const [r1, r2, r3] = await Promise.all(
      [1, 2, 3].map(async (n) => {
        const [prev] = await t.db<{ done: Date | null }[]>`
          select max(m.completed_at) as done from matches m join fixtures f on f.id = m.fixture_id
          where f.season_id = ${r.seasonId} and f.round < ${n}`;
        return clubEvents(t.db, r.seasonId, prev!.done, new Date((await roundEnd(t, r.seasonId, n)).getTime() + 1000));
      }),
    );
    expect(r1!.map((e) => e.kind)).toEqual([]);
    expect(r2!.map((e) => e.kind)).toEqual(["loan", "signing"]);
    expect(r2![0]!.fact.statement).toBe(
      "Northgate Comets took an emergency loan of Ȼ1.5m from the league lender, due by the end of season 2",
    );
    expect(r2![1]!.fact.statement).toMatch(/ signed for Harbour City as a free agent, on Ȼ240k a season$/);
    expect(r3!.map((e) => e.kind)).toEqual(["administration"]);
  });

  it("has the finance creator, the patient supporters and the buying club's channel respond, citing the record", async () => {
    const posts = await t.db<
      {
        title: string;
        body: string;
        outlet: string;
        kind: string;
        format: string;
        citations: Array<{ factId: string }>;
        key: string;
      }[]
    >`select p.title, p.body, o.name as outlet, o.kind, p.format, p.citations, p.dedupe_key as key
      from posts p join outlets o on o.id = p.outlet_id where p.citations::text ~ '(contract|loan|administration):'
      order by p.published_at, p.id`;
    const round = (p: (typeof posts)[number]) => (p.citations[0]!.factId.startsWith("administration:") ? 3 : 2);
    const kinds = (n: number) =>
      posts
        .filter((p) => round(p) === n)
        .map((p) => `${p.kind}/${p.format}`)
        .sort();
    // Round 2: the loan (finance creator, the club's patient group) and the signing (buying club's channel);
    // the insider's post on the signing didn't fit the round's three.
    expect(kinds(2)).toEqual(["fan-channel/reaction", "finance/analysis", "supporter-group/statement"]);
    // Round 3: the finance creator again (a new round), and the same club's patient group.
    expect(kinds(3)).toEqual(["finance/analysis", "supporter-group/statement"]);
    const by = (kind: string, n: number) => posts.find((p) => p.kind === kind && round(p) === n)!;
    expect(by("finance", 2).body).toMatch(/^Northgate Comets took an emergency loan of Ȼ1\.5m/);
    expect(by("finance", 3).body).toMatch(/^Northgate Comets entered administration with debts of Ȼ4\.2m/);
    expect(by("fan-channel", 2).body).toMatch(/ signed for Harbour City as a free agent/);
    expect(posts.every((p) => p.citations.length === 1)).toBe(true);
  });
});
