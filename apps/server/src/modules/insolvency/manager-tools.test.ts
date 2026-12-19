import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import type { LlmClient, LlmRequest } from "../agents/llm.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { seedManagers } from "../agents/service.ts";
import { type ContractFacts, contractPrompt, type FreeAgentOffers } from "../contracts/decisions.ts";
import { createPhase2Season } from "../contracts/scheduler.ts";
import { signContract } from "../contracts/service.ts";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { seedTeams } from "../league/service.ts";
import { schedulerTick } from "../ops/scheduler.ts";
import { guideFee } from "../transfers/rules.ts";
import { borrowSecured } from "./lender.ts";

const T0 = new Date("2027-04-01T09:00:00Z");
const LATER = new Date("2027-06-01T09:00:00Z");
const MANDATE = {
  maxShareOfGuideFee: 0.5,
  budget: 4_000_000,
  positions: ["MF", "FW"] as Array<"MF" | "FW">,
  reason: "Midfield and attack only, at half the guide fee.",
};

/**
 * insolvency/2's manager tools (#97) in a distressed league, through the scheduler and worker: the
 * solvent club's manager borrows against two players and lodges an auction mandate in the preseason
 * window; three clubs then default and the lender auctions their players.
 */
describe("managers borrow and bid at the lender's auctions", () => {
  let t: TestDatabase;
  let seasonId: string;
  let teams: string[];
  let cheapName: string;
  const prompts: string[] = [];
  let asked: FreeAgentOffers | null = null;

  beforeAll(async () => {
    t = await createTestDatabase();
    await apply(t.db, "create", { slug: "founders", confirm: "founders", name: "The Founders League" });
    const league = (await leagueBySlug(t.db, "founders"))!;
    await seedTeams(t.db);
    ({ seasonId } = await createPhase2Season(t.db, {
      leagueId: league.id,
      slug: "founders-season-2",
      name: "Season 2",
      seed: 9,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      opens: T0,
      budgetPerTeamMicroUsd: 1_000_000,
    }));
    await seedManagers(t.db, seasonId, "claude-opus-5-5");
    teams = (await t.db<{ id: string }[]>`select id from teams order by slug`).map((r) => r.id);
    cheapName = (await t.db<{ name: string }[]>`select name from teams where id = ${teams[3]!}`)[0]!.name;
    for (const p of await t.db<{ id: string }[]>`
      select id from players where team_id = ${teams[3]!} and position <> 'GK' order by shirt_number desc limit 2`) {
      await t.db`delete from player_registrations where player_id = ${p.id}`;
      await t.db`update players set team_id = null where id = ${p.id}`;
    }
    for (const [i, team] of teams.entries())
      for (const p of await t.db<
        { id: string }[]
      >`select id from players where team_id = ${team} order by shirt_number`)
        await signContract(t.db, {
          playerId: p.id,
          teamId: team,
          seasonId,
          wage: i < 3 ? 6_000_000 : 400_000,
          years: 3,
          startsSeason: 2,
          via: "founding",
        });
    await apply(t.db, "activate", { slug: "founders", confirm: "founders" });

    // The solvent club's manager uses both tools; everyone else answers as the offline manager does.
    const base = offlineManagerLlm("claude-opus-5-5");
    const llm: LlmClient = {
      provider: base.provider,
      model: base.model,
      async complete<T>(req: LlmRequest<T>) {
        const r = await base.complete(req);
        const f = req.context as ContractFacts;
        if (req.task !== "contracts.free_agency" || f.club?.name !== cheapName || !f.lending) return r;
        prompts.push(req.prompt);
        const pledge = f.lending.pledgeable.slice(0, 2);
        const value = pledge.reduce((a, p) => a + p.value, 0);
        const out = {
          ...(r.output as FreeAgentOffers),
          borrow: {
            amount: Math.floor((value * f.lending.ltv) / 2 / 10_000) * 10_000,
            pledge: pledge.map((p) => p.playerId),
            reason: "Cash for auction buys.",
          },
          auctionMandate: MANDATE,
        };
        asked ??= out;
        return { ...r, output: req.schema.parse(out) };
      },
    };
    const worker = createWorker({
      db: t.db,
      baseBackoffMs: 1,
      handlers: buildHandlers({ db: t.db, store: new MemoryReplayStore(), llm, halfDurationSec: 10 }),
    });
    let now = new Date(T0.getTime() + 60_000);
    for (let i = 0; i < 120; i++) {
      await schedulerTick(t.db, { respectSchedule: false, now });
      await worker.drain();
      const [s] = await t.db<{ status: string }[]>`select status from seasons where id = ${seasonId}`;
      if (s!.status === "completed") break;
      const [pre] = await t.db<
        { phase: string }[]
      >`select phase from market_windows where season_id = ${seasonId} and kind = 'preseason'`;
      if (pre!.phase === "closed") now = LATER;
    }
  }, 300_000);
  afterAll(async () => {
    await t.drop();
  });

  it("shows the manager the lender's terms, what it could pledge, and the auction rules", () => {
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts[0]).toContain("## The league lender (optional)");
    expect(prompts[0]).toMatch(/A secured loan lends up to 50% of the pledged players' collateral value/);
    expect(prompts[0]).toContain("## Forced auctions (optional)");
    expect(prompts[0]).toContain("You have no mandate");
  });

  it("grants the manager's secured loan once a window, pledging exactly the players it named, with its reason", async () => {
    const loans = await t.db<
      { id: string; principal: string; reason: string; run_id: string | null; request_key: string }[]
    >`
      select id, principal::text, reason, run_id, request_key from club_loans
      where team_id = ${teams[3]!} and kind = 'secured' order by created_at`;
    // One loan per window at most, keyed to it; the first is the preseason window's.
    const [pre] = await t.db<{ id: string }[]>`
      select id from market_windows where season_id = ${seasonId} and kind = 'preseason'`;
    expect(new Set(loans.map((l) => l.request_key)).size).toBe(loans.length);
    expect(loans[0]!.request_key).toBe(`borrow:${pre!.id}:${teams[3]!}`);
    expect(loans[0]).toMatchObject({ principal: String(asked!.borrow!.amount), reason: "Cash for auction buys." });
    expect(loans[0]!.run_id).not.toBeNull();
    const liens = await t.db<{ player_id: string }[]>`
      select player_id from loan_liens where loan_id = ${loans[0]!.id} order by player_id`;
    expect(liens.map((l) => l.player_id)).toEqual([...asked!.borrow!.pledge].sort());
    // Every loan was paid in exactly once.
    const [paid] = await t.db<{ n: string }[]>`
      select coalesce(sum(amount), 0)::text as n from club_ledger where team_id = ${teams[3]!} and kind = 'loan'`;
    expect(Number(paid!.n)).toBe(loans.reduce((a, l) => a + Number(l.principal), 0));
    // No player is pledged to two live loans.
    const [dup] = await t.db<{ n: number }[]>`
      select count(*)::int as n from (
        select player_id from loan_liens where released_at is null group by player_id having count(*) > 1) q`;
    expect(dup!.n).toBe(0);
    // A retried decision finds the same loan; nothing is lent twice.
    const again = await borrowSecured(t.db, seasonId, teams[3]!, asked!.borrow!.amount, asked!.borrow!.pledge, {
      key: loans[0]!.request_key,
      reason: "retry",
      runId: null,
    });
    expect(again).toEqual({ ok: true, loanId: loans[0]!.id });
  });

  it("refuses a pledge of a player already pledged, or from another club", async () => {
    const pledged = asked!.borrow!.pledge[0]!;
    expect(await borrowSecured(t.db, seasonId, teams[3]!, 10_000, [pledged])).toMatchObject({ ok: false });
    const [other] = await t.db<{ id: string }[]>`select id from players where team_id = ${teams[0]!} limit 1`;
    expect(await borrowSecured(t.db, seasonId, teams[3]!, 10_000, [other!.id])).toMatchObject({ ok: false });
  });

  it("bids at every auction by the manager's mandate: its positions, its ceiling and its budget", async () => {
    const [m] =
      await t.db`select max_share::float as share, budget::text, positions from auction_mandates where team_id = ${teams[3]!} order by created_at limit 1`;
    expect(m).toEqual({ share: 0.5, budget: "4000000", positions: ["MF", "FW"] });
    const auctions = await t.db<
      {
        bids: Array<{ club: string; amount: number; basis: string }>;
        position: string;
        overall: number;
        winner_team_id: string | null;
        amount: string | null;
      }[]
    >`
      select a.bids, p.position, r.overall, a.winner_team_id, a.amount::text from collateral_auctions a
      join players p on p.id = a.player_id
      left join player_ratings r on r.player_id = p.id and r.season_id = a.season_id
      where a.season_id = ${seasonId}`;
    expect(auctions.length).toBeGreaterThan(0);
    let won = 0;
    for (const a of auctions) {
      const mine = a.bids.filter((b) => b.club === teams[3]);
      if (!["MF", "FW"].includes(a.position)) expect(mine).toEqual([]);
      for (const b of mine) {
        expect(b.basis).toBe("mandate");
        if (a.overall != null)
          expect(b.amount).toBeLessThanOrEqual(Math.floor((guideFee(a.overall, 0) * 0.5) / 10_000) * 10_000);
      }
      if (a.winner_team_id === teams[3]) won += Number(a.amount);
    }
    // Each mandate's budget caps what was won while it stood.
    const mandates = await t.db<{ created_at: Date }[]>`
      select created_at from auction_mandates where team_id = ${teams[3]!} order by created_at`;
    for (const [i, md] of mandates.entries()) {
      const until = mandates[i + 1]?.created_at ?? new Date("2999-01-01");
      const [spent] = await t.db<{ n: string }[]>`
        select coalesce(sum(amount), 0)::text as n from collateral_auctions
        where winner_team_id = ${teams[3]!} and created_at >= ${md.created_at} and created_at < ${until}`;
      expect(Number(spent!.n)).toBeLessThanOrEqual(MANDATE.budget);
    }
    expect(won).toBeGreaterThanOrEqual(0);
    expect(auctions.some((a) => a.bids.some((b) => b.club === teams[3]))).toBe(true);
  });

  it("other clubs, with no mandate, keep the league's default rule", async () => {
    const bids = await t.db<{ basis: string }[]>`
      select b->>'basis' as basis from collateral_auctions a cross join lateral jsonb_array_elements(a.bids) b
      where a.season_id = ${seasonId} and b->>'club' <> ${teams[3]!}`;
    for (const b of bids) expect(b.basis).toBe("league-rule");
  });

  it("the prompt for a season without a lender says nothing of loans", () => {
    const f = {
      step: "free_agency",
      window: "recruitment",
      club: { name: "X", cash: 1, wageBillPerSeason: 0, squadSize: 0, squadTarget: 12, squadMax: 16 },
      deadline: "",
      squad: [],
      freeAgents: [],
    } as unknown as ContractFacts;
    expect(contractPrompt(f)).not.toContain("league lender");
  });
});
