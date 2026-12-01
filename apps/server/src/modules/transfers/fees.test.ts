import { TransferWindowResponse } from "@autosoccer/contracts";
import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { MemoryReplayStore } from "@autosoccer/sim-adapter";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.ts";
import { buildHandlers } from "../../jobs/handlers.ts";
import { createWorker } from "../../jobs/worker.ts";
import { OfflineLlm } from "../agents/llm.ts";
import { offlineManagerLlm } from "../agents/offline.ts";
import { seedManagers } from "../agents/service.ts";
import { createPhase2Season } from "../contracts/scheduler.ts";
import { registeredTeam, signContract } from "../contracts/service.ts";
import { newsKey, newsStory } from "../editorial/news.ts";
import { contractPayroll } from "../finance/settle.ts";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { SEED_TEAMS } from "../league/seed-data.ts";
import { seedTeams } from "../league/service.ts";
import { offlineAnswering, offlineNegotiating } from "./offline.ts";
import type { BidDecision, CounterAnswer, NegotiatedReply, TransferFacts } from "./prompts.ts";
import { transferPrompt } from "./prompts.ts";
import { openMidseasonWindow, openWindow, tickTransfers } from "./window.ts";

const T0 = new Date("2027-04-01T09:00:00Z");
const MODEL = "claude-opus-5-5";

/**
 * transfer/2's fee window, with scripted managers: Harbour City bid for a Red Rock player (accepted)
 * and a Northgate player (countered, and Harbour accept the counter); Saltmarsh bid for another Red
 * Rock player (refused outright: not for sale) and another Northgate player (countered; Saltmarsh walk
 * away).
 */
describe("transfer fees in a transfer/2 season (bid, refuse, counter, answer)", () => {
  let t: TestDatabase;
  let seasonId: string;
  const targets: Record<string, { id: string; ref: string; name: string; wage: number }> = {};

  const scripted = new OfflineLlm(MODEL, {
    "transfer.bidding": (c) => {
      const f = c as TransferFacts;
      const pick = (club: string, i: number) =>
        (f.market ?? []).filter((p) => p.club === club && p.position !== "GK").sort((a, b) => a.shirt - b.shirt)[i]!;
      // Midseason: Saltmarsh bid for a Red Rock player (accepted); nobody else bids.
      if (f.window.midseason)
        return {
          bids:
            f.team.name === "Saltmarsh Athletic"
              ? [{ player: pick("Red Rock Rovers", 0).ref, fee: 1_000_000, reason: "accept me" }]
              : [],
          rationale: "scripted",
        } satisfies BidDecision;
      const bids: BidDecision["bids"] =
        f.team.name === "Harbour City"
          ? [
              { player: pick("Red Rock Rovers", 0).ref, fee: 1_000_000, reason: "accept me" },
              { player: pick("Northgate Comets", 0).ref, fee: 1_000_000, reason: "counter me" },
            ]
          : f.team.name === "Saltmarsh Athletic"
            ? [
                { player: pick("Red Rock Rovers", 1).ref, fee: 900_000, reason: "refuse me" },
                { player: pick("Northgate Comets", 1).ref, fee: 800_000, reason: "counter, then I walk" },
              ]
            : [];
      return { bids, rationale: "scripted" } satisfies BidDecision;
    },
    "transfer.negotiating": (c) => {
      const f = c as TransferFacts;
      return {
        decisions: (f.offers ?? []).map((o) =>
          o.buyerReason === "accept me"
            ? { offer: o.label, decision: "accept" as const, counterFee: null, reason: "A fair fee." }
            : o.buyerReason === "refuse me"
              ? { offer: o.label, decision: "refuse" as const, counterFee: null, reason: "Not for sale at any price." }
              : { offer: o.label, decision: "counter" as const, counterFee: 1_500_000, reason: "We want Ȼ1.5m." },
        ),
        rationale: "scripted",
      } satisfies NegotiatedReply;
    },
    "transfer.answering": (c) => {
      const f = c as TransferFacts;
      return {
        answers: (f.counters ?? []).map((x) => ({
          counter: x.label,
          decision: f.team.name === "Harbour City" ? ("accept" as const) : ("decline" as const),
          reason: f.team.name === "Harbour City" ? "Worth it." : "Too much.",
        })),
        rationale: "scripted",
      } satisfies CounterAnswer;
    },
  });

  beforeAll(async () => {
    t = await createTestDatabase();
    await apply(t.db, "create", { slug: "founders", confirm: "founders", name: "The Founders League" });
    const league = (await leagueBySlug(t.db, "founders"))!;
    await seedTeams(t.db);
    // Season 1, completed (the window follows a completed season with club finances).
    await t.db`insert into seasons (league_id, slug, name, status, seed, sim_version, budget_per_team_micro_usd, finance_rule, transfer_rule, created_at, completed_at)
      values (${league.id}, 'founders-season-1', 'Season 1', 'completed', 1, 'test', 1000000, 'finance/3', 'transfer/2', now() - interval '1 day', now())`;
    ({ seasonId } = await createPhase2Season(t.db, {
      leagueId: league.id,
      slug: "founders-season-2",
      name: "Season 2",
      seed: 42,
      teamSlugs: SEED_TEAMS.map((x) => x.slug),
      opens: T0,
      budgetPerTeamMicroUsd: 1_000_000,
    }));
    await seedManagers(t.db, seasonId, MODEL);
    const teams = await t.db<{ id: string }[]>`select id from teams order by slug`;
    for (const team of teams) {
      await t.db`insert into club_ledger (team_id, season_id, kind, amount, key, rule, memo)
        values (${team.id}, ${seasonId}, 'opening', 10000000, ${`opening:${team.id}`}, 'finance/3', 'Opening balance')`;
      const ps = await t.db<{ id: string }[]>`select id from players where team_id = ${team.id} order by shirt_number`;
      for (const p of ps)
        await signContract(t.db, {
          playerId: p.id,
          teamId: team.id,
          seasonId,
          wage: 600_000,
          years: 3,
          startsSeason: 1,
          via: "founding",
        });
    }
    await apply(t.db, "activate", { slug: "founders", confirm: "founders" });
  }, 120_000);
  afterAll(async () => {
    await t.drop();
  });

  it("waits for the preseason market window to close, then opens a fee window closing before kick-off", async () => {
    expect(await openWindow(t.db, seasonId, T0)).toBeNull();
    await t.db`update market_windows set phase = 'closed', closed_at = ${T0} where season_id = ${seasonId} and kind = 'preseason'`;
    const now = new Date(T0.getTime() + 60_000);
    await tickTransfers(t.db, { now });
    const [w] = await t.db<{ rule: string; phase: string; deadline: Date }[]>`
      select rule, phase, deadline from transfer_windows where season_id = ${seasonId}`;
    expect(w).toMatchObject({ rule: "transfer/2", phase: "bidding" });
    const [first] = await t.db<
      { at: Date }[]
    >`select min(scheduled_at) as at from fixtures where season_id = ${seasonId}`;
    expect(w!.deadline.getTime()).toBe(first!.at.getTime() - 15 * 60_000);
  });

  it("runs bids, replies and answers to counters through the managers, then settles at the agreed fees", async () => {
    const worker = createWorker({
      db: t.db,
      baseBackoffMs: 1,
      handlers: buildHandlers({ db: t.db, store: new MemoryReplayStore(), llm: scripted, halfDurationSec: 10 }),
    });
    for (const [i, slug] of ["red-rock-rovers", "northgate-comets"].entries()) {
      const ps = await t.db<{ id: string; name: string; shirt_number: number; short_name: string }[]>`
        select p.id, p.name, p.shirt_number, t.short_name from players p join teams t on t.id = p.team_id
        where t.slug = ${slug} and p.position <> 'GK' order by p.shirt_number limit 2`;
      targets[`${i}a`] = { id: ps[0]!.id, ref: "", name: ps[0]!.name, wage: 0 };
      targets[`${i}b`] = { id: ps[1]!.id, ref: "", name: ps[1]!.name, wage: 0 };
    }
    let now = new Date(T0.getTime() + 120_000);
    await tickTransfers(t.db, { now });
    await worker.drain();
    // Every club has bid within minutes, but the phase runs for its minimum time (6 hours).
    now = new Date(now.getTime() + 5 * 60_000);
    await tickTransfers(t.db, { now });
    const [held] = await t.db<{ phase: string; phase_started_at: Date }[]>`
      select phase, phase_started_at from transfer_windows where season_id = ${seasonId}`;
    expect(held!.phase).toBe("bidding");
    for (let i = 0; i < 10; i++) {
      now = new Date(now.getTime() + 7 * 3_600_000);
      await tickTransfers(t.db, { now });
      await worker.drain();
      const [x] = await t.db<{ phase: string; phase_started_at: Date }[]>`
        select phase, phase_started_at from transfer_windows where season_id = ${seasonId}`;
      if (x!.phase === "closed") break;
      // A new phase starts its clock when it begins.
      if (x!.phase !== "bidding") expect(x!.phase_started_at.getTime()).toBe(now.getTime());
    }
    const [w] = await t.db<{ phase: string }[]>`select phase from transfer_windows where season_id = ${seasonId}`;
    expect(w!.phase).toBe("closed");
    const bids = await t.db<
      {
        player_id: string;
        status: string;
        fee: string;
        counter_fee: string | null;
        agreed_fee: string | null;
        buyer_answer: string | null;
      }[]
    >`select player_id, status, fee::text, counter_fee::text, agreed_fee::text, buyer_answer from transfer_bids`;
    const of = (k: string) => bids.find((b) => b.player_id === targets[k]!.id)!;
    expect(of("0a")).toMatchObject({ status: "completed", fee: "1000000", counter_fee: null, agreed_fee: "1000000" });
    expect(of("1a")).toMatchObject({
      status: "completed",
      fee: "1000000",
      counter_fee: "1500000",
      agreed_fee: "1500000",
      buyer_answer: "Worth it.",
    });
    expect(of("0b")).toMatchObject({ status: "rejected", counter_fee: null, agreed_fee: null });
    expect(of("1b")).toMatchObject({
      status: "withdrawn",
      counter_fee: "1500000",
      agreed_fee: null,
      buyer_answer: "Too much.",
    });
  });

  it("moves the fee between the clubs and the contract with the player, at the same wage and term", async () => {
    const fees = await t.db<{ slug: string; amount: string }[]>`
      select t.slug, sum(l.amount)::text as amount from club_ledger l join teams t on t.id = l.team_id
      where l.kind = 'transfer' group by t.slug order by t.slug`;
    expect(fees).toEqual([
      { slug: "harbour-city", amount: "-2500000" },
      { slug: "northgate-comets", amount: "1500000" },
      { slug: "red-rock-rovers", amount: "1000000" },
    ]);
    const harbour = (await t.db<{ id: string }[]>`select id from teams where slug = 'harbour-city'`)[0]!.id;
    for (const k of ["0a", "1a"]) {
      const cs = await t.db<
        { team_id: string; status: string; via: string; wage_per_season: string; ends_season: number }[]
      >`
        select team_id, status, via, wage_per_season::text, ends_season from player_contracts
        where player_id = ${targets[k]!.id} order by created_at`;
      expect(cs.map((c) => [c.status, c.via, c.wage_per_season, c.ends_season])).toEqual([
        ["transferred", "founding", "600000", 3],
        ["active", "transfer", "600000", 3],
      ]);
      expect(cs[1]!.team_id).toBe(harbour);
      const [reg] = await t.db<{ team_id: string }[]>`
        select team_id from player_registrations where season_id = ${seasonId} and player_id = ${targets[k]!.id}`;
      expect(reg!.team_id).toBe(harbour);
    }
    // Harbour City pay both signings' contracts from round 1.
    const payroll = await contractPayroll(t.db, seasonId, harbour, 1);
    expect(payroll.players.length).toBe(18);
    expect(payroll.uncontracted).toBe(0);
  });

  it("publishes the negotiation: the counter, the agreed fee and the bidder's answer", async () => {
    const app = createApp({ db: t.db, store: new MemoryReplayStore() });
    const res = await app.request("/api/v1/transfers?season=founders-season-2");
    const body = TransferWindowResponse.parse(await res.json());
    expect(body.window).toMatchObject({ rule: "transfer/2", phase: "closed" });
    expect(body.rules).toMatchObject({ maxListings: 0, maxBids: 2 });
    const countered = body.bids.find((b) => b.player.id === targets["1a"]!.id)!;
    expect(countered).toMatchObject({
      status: "completed",
      fee: 1_000_000,
      counterFee: 1_500_000,
      agreedFee: 1_500_000,
    });
    expect(body.bids.find((b) => b.player.id === targets["1b"]!.id)).toMatchObject({
      status: "withdrawn",
      buyerAnswer: "Too much.",
    });
  });

  describe("the midseason fee window", () => {
    let half: number;
    let kickoff: Date;
    let mover: { id: string; name: string };

    it("opens only once the first half has been played, and closes before the second half kicks off", async () => {
      await t.db`update seasons set status = 'active' where id = ${seasonId}`;
      const [m] = await t.db<{ effective_round: number }[]>`
        select effective_round from market_windows where season_id = ${seasonId} and kind = 'midseason'`;
      half = m!.effective_round;
      const [k] = await t.db<{ at: Date }[]>`
        select min(scheduled_at) as at from fixtures where season_id = ${seasonId} and round = ${half}`;
      kickoff = k!.at;
      const now = new Date(kickoff.getTime() - 6 * 3_600_000);
      expect(await openMidseasonWindow(t.db, seasonId, now)).toBeNull();
      await t.db`update fixtures set status = 'completed' where season_id = ${seasonId} and round < ${half}`;
      await tickTransfers(t.db, { now });
      const ws = await t.db<{ kind: string; phase: string; effective_round: number; deadline: Date }[]>`
        select kind, phase, effective_round, deadline from transfer_windows where season_id = ${seasonId} order by created_at`;
      expect(ws.map((w) => [w.kind, w.phase])).toEqual([
        ["preseason", "closed"],
        ["midseason", "bidding"],
      ]);
      expect(ws[1]!.effective_round).toBe(half);
      expect(ws[1]!.deadline.getTime()).toBe(kickoff.getTime() - 15 * 60_000);
    });

    it("settles a deal that moves the player's registration from the second half", async () => {
      const rrr = await t.db<{ id: string; name: string }[]>`
        select p.id, p.name from players p join teams t on t.id = p.team_id
        where t.slug = 'red-rock-rovers' and p.position <> 'GK' order by p.shirt_number limit 1`;
      mover = rrr[0]!;
      const worker = createWorker({
        db: t.db,
        baseBackoffMs: 1,
        handlers: buildHandlers({ db: t.db, store: new MemoryReplayStore(), llm: scripted, halfDurationSec: 10 }),
      });
      // A short window (6 hours to kick-off): each phase's minimum is capped at its share of the time.
      let now = new Date(kickoff.getTime() - 6 * 3_600_000 + 60_000);
      for (let i = 0; i < 10; i++) {
        await tickTransfers(t.db, { now });
        await worker.drain();
        now = new Date(now.getTime() + 3_600_000);
      }
      const [w] = await t.db<{ id: string; phase: string }[]>`
        select id, phase from transfer_windows where season_id = ${seasonId} and kind = 'midseason'`;
      expect(w!.phase).toBe("closed");
      const bids = await t.db<{ player_id: string; status: string }[]>`
        select player_id, status from transfer_bids where window_id = ${w!.id}`;
      expect(bids).toEqual([{ player_id: mover.id, status: "completed" }]);
      const [salt, red] = await Promise.all(
        ["saltmarsh-athletic", "red-rock-rovers"].map(
          async (slug) => (await t.db<{ id: string }[]>`select id from teams where slug = ${slug}`)[0]!.id,
        ),
      );
      // Red Rock field (and pay) him up to the first half's end, Saltmarsh from the second half.
      expect(await registeredTeam(t.db, seasonId, mover.id, half - 1)).toBe(red);
      expect(await registeredTeam(t.db, seasonId, mover.id, half)).toBe(salt);
      const pays = async (team: string, round: number) =>
        (await contractPayroll(t.db, seasonId, team, round)).players.some((p) => p.playerId === mover.id);
      expect([await pays(red!, half - 1), await pays(salt!, half - 1)]).toEqual([true, false]);
      expect([await pays(red!, half), await pays(salt!, half)]).toEqual([false, true]);
    });

    it("publishes both of the season's windows by kind", async () => {
      const app = createApp({ db: t.db, store: new MemoryReplayStore() });
      const get = async (q: string) =>
        TransferWindowResponse.parse(
          await (await app.request(`/api/v1/transfers?season=founders-season-2${q}`)).json(),
        );
      const mid = await get("&kind=midseason");
      expect(mid.window).toMatchObject({ kind: "midseason", effectiveRound: half, phase: "closed" });
      expect(mid.bids.map((b) => [b.player.id, b.status])).toEqual([[mover.id, "completed"]]);
      const pre = await get("&kind=preseason");
      expect(pre.window).toMatchObject({ kind: "preseason", effectiveRound: 1 });
      expect(pre.bids.length).toBe(4);
      // Without a kind: the season's latest window.
      expect((await get("")).window?.kind).toBe("midseason");
    });

    it("gets its own news story, separate from the preseason round-up", async () => {
      const mid = await newsStory(t.db, { topic: "transfers", seasonId, window: "midseason" });
      expect(mid!.facts[0]!.statement).toMatch(
        new RegExp(`Season 2 midseason transfer window has closed with 1 completed transfer .* from round ${half}`),
      );
      expect(mid!.round).toBe(half);
      expect(mid!.facts.some((f) => f.statement.includes(mover.name))).toBe(true);
      const pre = await newsStory(t.db, { topic: "transfers", seasonId });
      expect(pre!.facts[0]!.statement).toMatch(/^The Season 2 transfer window has closed with 2 completed transfers/);
      // (Red Rock refused a preseason bid for him, so he may appear there, but not as a deal.)
      expect(pre!.facts.some((f) => f.id.includes(":deal:") && f.statement.includes(mover.name))).toBe(false);
      expect(newsKey({ topic: "transfers", seasonId, window: "midseason" })).toBe(
        `article.news:transfers:${seasonId}:midseason`,
      );
    });
  });
});

describe("the offline stand-in in a fee window", () => {
  const p = (ref: string, over: Partial<NonNullable<TransferFacts["squad"]>[number]> = {}) => ({
    ref,
    shirt: Number(ref.split("-")[1]),
    name: `Player ${ref}`,
    club: "Harbour City",
    position: "MF",
    overall: 60,
    wage: 30_000,
    guide: 1_500_000,
    lastSeason: { starts: 0, goals: 0, teamMatches: 18 },
    listed: null,
    ...over,
  });
  const base: TransferFacts = {
    phase: "replying",
    rule: "transfer/2",
    manager: { name: "Test", persona: "", philosophy: "", memory: { summary: "", notes: [] } },
    team: { name: "Harbour City" },
    format: { playersPerTeam: 7 },
    window: { season: "Season 2", deadline: "2026-12-02T19:45:00Z" },
    rules: { maxListings: 0, maxBids: 2, minFee: 100_000, minSquad: 9, maxSquad: 18, goalkeepers: 1 },
    finances: {
      cash: 10_000_000,
      distributionDue: 0,
      wagesPerRound: 500_000,
      rounds: 18,
      seasonWages: 9_000_000,
      headroom: 8_000_000,
    },
    lastSeason: null,
    squad: [
      p("HBC-1", { position: "GK", overall: 70 }),
      p("HBC-2", { position: "GK" }),
      ...[3, 4, 5, 6].map((n) => p(`HBC-${n}`, { position: "DF" })),
      ...[7, 8, 9, 10, 11].map((n) => p(`HBC-${n}`)),
      p("HBC-12", { position: "FW", overall: 75, lastSeason: { starts: 18, goals: 9, teamMatches: 18 } }),
      p("HBC-13", { position: "FW" }),
    ],
    needs: [],
  };

  it("counters a low bid for a squad player at its price, and refuses a key player outright", () => {
    const d = offlineNegotiating({
      ...base,
      offers: [
        {
          label: "B1",
          ref: "HBC-11",
          player: "Player HBC-11",
          buyer: "Red Rock Rovers",
          fee: 1_000_000,
          buyerReason: "",
        },
        {
          label: "B2",
          ref: "HBC-12",
          player: "Player HBC-12",
          buyer: "Red Rock Rovers",
          fee: 2_000_000,
          buyerReason: "",
        },
      ],
    });
    expect(d.decisions.find((x) => x.offer === "B1")).toMatchObject({ decision: "counter", counterFee: 1_500_000 });
    expect(d.decisions.find((x) => x.offer === "B2")).toMatchObject({ decision: "refuse", counterFee: null });
  });

  it("accepts a counter close to its bid that it can afford, and declines a steep one", () => {
    const d = offlineAnswering({
      ...base,
      phase: "answering",
      counters: [
        {
          label: "C1",
          ref: "RRR-9",
          player: "A",
          seller: "Red Rock Rovers",
          bid: 1_000_000,
          counter: 1_200_000,
          sellerReason: "",
        },
        {
          label: "C2",
          ref: "RRR-10",
          player: "B",
          seller: "Red Rock Rovers",
          bid: 1_000_000,
          counter: 2_000_000,
          sellerReason: "",
        },
      ],
    });
    expect(d.answers.map((a) => a.decision)).toEqual(["accept", "decline"]);
  });

  it("tells the seller it may refuse outright or counter, and the bidder what a counter commits it to", () => {
    const reply = transferPrompt({ ...base, offers: [] });
    expect(reply).toMatch(/refuse it outright \(the player is not for sale at any price\), or counter/);
    expect(reply).toMatch(/keeps his contract/);
    const answer = transferPrompt({ ...base, phase: "answering", counters: [] });
    expect(answer).toMatch(/Accepting commits you to the counter fee/);
  });

  it("tells a midseason bidder when moves count from and which players can't be sold", () => {
    const prompt = transferPrompt({
      ...base,
      phase: "bidding",
      window: { ...base.window, midseason: { fromRound: 10, roundsLeft: 9 } },
      finances: { ...base.finances, rounds: 9 },
      lastSeason: { name: "Season 2 so far", position: 3, points: 17 },
      market: [p("RRR-4", { club: "Red Rock Rovers", position: "DF", unsellable: "squad would fall below 9 players" })],
    });
    expect(prompt).toMatch(/Midseason transfer window in Season 2/);
    expect(prompt).toMatch(/from round 10/);
    expect(prompt).toMatch(/Season 2 so far: 3rd with 17 points/);
    expect(prompt).toMatch(/× 9 rounds left/);
    expect(prompt).toMatch(/this season 0\/18 starts/);
    expect(prompt).toMatch(/RRR-4 .* NOT FOR SALE: squad would fall below 9 players if sold/);
  });

  it("the offline manager LLM routes the new tasks", async () => {
    const llm = offlineManagerLlm(MODEL);
    await expect(
      llm.complete({
        system: "",
        prompt: "",
        task: "transfer.answering",
        schema: (await import("./prompts.ts")).CounterAnswer,
        context: { ...base, counters: [] },
      }),
    ).resolves.toMatchObject({ output: { answers: [] } });
  });
});
