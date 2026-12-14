import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OfflineLlm } from "../agents/llm.ts";
import { seedManagers } from "../agents/service.ts";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { createSeason, seedTeams } from "../league/service.ts";
import { type ContractFacts, offlineFreeAgentOffers, offlineRenewals } from "./decisions.ts";
import { BILLING_HOLD, tickMarketWindows } from "./scheduler.ts";
import { contractKey, openMarketWindow, runContractDecision, signContract } from "./service.ts";

const llm = new OfflineLlm("claude-opus-5-5", {
  "contracts.renewals": (f) => offlineRenewals(f as ContractFacts),
  "contracts.free_agency": (f) => offlineFreeAgentOffers(f as ContractFacts),
});
const broke = new OfflineLlm("claude-opus-5-5", {
  "contracts.renewals": () => {
    throw new Error("Your credit balance is too low to access the Anthropic API.");
  },
  "contracts.free_agency": () => {
    throw new Error("HTTP 402: This request requires more credits");
  },
});

describe("a provider out of credit holds a contract step instead of applying the defaults", () => {
  let t: TestDatabase;
  let seasonId: string;
  let teams: Array<{ id: string }>;
  const opens = new Date("2027-04-01T09:00:00Z");
  const deadline = new Date("2027-04-04T09:00:00Z");

  beforeAll(async () => {
    t = await createTestDatabase();
    await apply(t.db, "create", { slug: "founders", confirm: "founders", name: "The Founders League" });
    const league = (await leagueBySlug(t.db, "founders"))!;
    await t.db`update leagues set status = 'active' where id = ${league.id}`;
    await seedTeams(t.db);
    ({ seasonId } = await createSeason(t.db, {
      slug: "founders-season-2",
      name: "Season 2",
      seed: 7,
      budgetPerTeamMicroUsd: 1_000_000,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      leagueId: league.id,
      financeRule: "finance/3",
      transferRule: "transfer/2",
    }));
    await seedManagers(t.db, seasonId, "claude-opus-5-5");
    teams = await t.db<
      { id: string }[]
    >`select team_id as id from season_teams where season_id = ${seasonId} order by team_id`;
    for (const team of teams)
      for (const [i, p] of (
        await t.db<{ id: string }[]>`select id from players where team_id = ${team.id} order by shirt_number`
      ).entries())
        await signContract(t.db, {
          playerId: p.id,
          teamId: team.id,
          seasonId,
          wage: 500_000,
          years: i % 2 ? 1 : 3,
          startsSeason: 1,
          via: "founding",
        });
  });
  afterAll(async () => {
    await t.drop();
  });

  it("asks the club again and waits for it, then settles once it has answered", async () => {
    const w = await openMarketWindow(t.db, seasonId, "preseason", opens, deadline);
    expect((await tickMarketWindows(t.db, { now: opens })).map((x) => x.action)).toEqual(["queued"]);
    await expect(runContractDecision({ db: t.db, llm: broke }, w.id, "renewals", teams[0]!.id)).rejects.toThrow(
      /credit/,
    );
    for (const team of teams.slice(1)) await runContractDecision({ db: t.db, llm }, w.id, "renewals", team.id);
    await t.db`update jobs set status = 'failed' where idempotency_key = ${contractKey(w.id, "renewals", teams[0]!.id)}`;

    const late = new Date(w.phase_ends_at.getTime() + 60_000);
    expect((await tickMarketWindows(t.db, { now: late }))[0]!.action).toBe("held-billing");
    const [job] = await t.db<{ status: string; attempts: number }[]>`
      select status, attempts from jobs where idempotency_key = ${contractKey(w.id, "renewals", teams[0]!.id)}`;
    expect(job).toEqual({ status: "queued", attempts: 0 });
    const [phase] = await t.db<{ phase: string }[]>`select phase from market_windows where id = ${w.id}`;
    expect(phase!.phase).toBe("renewals");

    expect((await runContractDecision({ db: t.db, llm }, w.id, "renewals", teams[0]!.id)).status).toBe("decided");
    expect((await tickMarketWindows(t.db, { now: late }))[0]!.action).toBe("settled-renewals");
    const [silent] = await t.db<{ n: number }[]>`
      select count(*)::int as n from contract_decisions where window_id = ${w.id} and team_id = ${teams[0]!.id} and source = 'manager'`;
    expect(silent!.n).toBeGreaterThan(0);
  });

  it(`gives up after ${BILLING_HOLD.hours} hours and applies the safe defaults`, async () => {
    const [w] = await t.db<
      { id: string; deadline: Date }[]
    >`select id, deadline from market_windows where season_id = ${seasonId} and kind = 'preseason'`;
    // Free agency opens and every club is asked; one club's provider is out of credit.
    const asked = await tickMarketWindows(t.db, { now: new Date(w!.deadline.getTime() - 3_600_000) });
    expect(asked[0]!.action).toBe("queued");
    await expect(runContractDecision({ db: t.db, llm: broke }, w!.id, "free_agency", teams[0]!.id)).rejects.toThrow(
      /402/,
    );
    const [run] = await t.db<{ error: string }[]>`
      select error from agent_runs where idempotency_key = ${contractKey(w!.id, "free_agency", teams[0]!.id)}`;
    expect(run!.error).toMatch(/^billing: /);
    const after = new Date(w!.deadline.getTime() + (BILLING_HOLD.hours + 1) * 3_600_000);
    expect((await tickMarketWindows(t.db, { now: after }))[0]!.action).toBe("settled-free-agency");
  });
});
