import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LlmClient } from "../agents/llm.ts";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { seedTeams } from "../league/service.ts";
import { isAllocated, REGISTRY } from "../models/registry.ts";
import { startInaugural, tickInaugural } from "./inaugural.ts";
import { offlineFounder } from "./offline.ts";
import { leagueFounding } from "./public.ts";
import {
  approve,
  inviteFounder,
  namesReport,
  openFoundingRound,
  REJECT_GRACE_MINUTES,
  refound,
  reject,
  setReview,
} from "./review.ts";
import { FOUNDING_MAX_OUTPUT_TOKENS, feedbackFor, runFoundingRound } from "./service.ts";

const MODELS = REGISTRY.filter(isAllocated)
  .slice(0, 4)
  .map((m) => m.slug);

/** The offline founder, recording what each founder was told. */
function recording() {
  const base = offlineFounder();
  const seen: Array<{ founder: string; round: number; feedback: string[]; maxTokens?: number }> = [];
  const llm: LlmClient = {
    ...base,
    complete: (req) => {
      seen.push({
        ...(req.context as { founder: string; round: number; feedback: string[] }),
        maxTokens: req.maxTokens,
      });
      return base.complete(req);
    },
  };
  return { llm, seen };
}

describe("founding/2: the operator curates club identities", () => {
  let t: TestDatabase;
  let leagueId: string;
  /** The founders with a proposal after the opening rounds (the offline stand-in gets some wrong first). */
  let P: string[] = [];
  const count = async (table: string) =>
    (await t.db.unsafe<{ n: number }[]>(`select count(*)::int as n from ${table}`))[0]!.n;

  beforeAll(async () => {
    t = await createTestDatabase();
    await seedTeams(t.db);
    await apply(t.db, "create", { slug: "founders", confirm: "founders", name: "The Founders League" });
    leagueId = (await leagueBySlug(t.db, "founders"))!.id;
    await startInaugural(t.db, "founders", {
      opens: new Date("2027-01-04T09:00:00Z"),
      seed: 7,
      models: MODELS,
      budgetPerTeamMicroUsd: 10_000_000,
    });
    await setReview(t.db, "founders", true);
  }, 60_000);
  afterAll(async () => {
    await t.drop();
  });

  it("a charter that passes the checks is a proposal: no club yet, its names reserved", async () => {
    const teams = await count("teams");
    const { llm, seen } = recording();
    for (let r = 0; r < 3; r++) {
      const out = await runFoundingRound(t.db, leagueId, () => llm, { review: true });
      expect(out.founded).toEqual([]);
      if (!out.rejected.length) break;
    }
    expect(await count("teams")).toBe(teams);
    expect(seen.length).toBeGreaterThanOrEqual(4);
    // Room for models that think at length before answering (GLM 5.3 was cut off at 3,000).
    expect(seen.every((s) => s.maxTokens === FOUNDING_MAX_OUTPUT_TOKENS)).toBe(true);
    const names = await namesReport(t.db, "founders");
    expect(names.review).toBe(true);
    P = names.proposals.map((p) => p.model);
    expect(P.length).toBeGreaterThanOrEqual(3);
    // Every proposal's names are reserved against the others.
    expect(new Set(names.proposals.map((p) => p.charter.name)).size).toBe(P.length);
  });

  it("season 1 waits until the operator has decided every proposal", async () => {
    const ticks = await tickInaugural(t.db, { now: new Date("2027-01-05T12:00:00Z") });
    expect(ticks[0]).toMatchObject({
      state: "founding",
      detail: `${P.length} club identities wait for the operator's approval`,
    });
    expect(await t.db`select inaugural_season_id from leagues where id = ${leagueId}`).toEqual([
      { inaugural_season_id: null },
    ]);
  });

  it("approving founds the club, recorded as founding/2", async () => {
    const name = await approve(t.db, "founders", P[0]!);
    const [c] = await t.db<{ name: string; provenance: { rule: string; approvedBy: string } }[]>`
      select t.name, c.provenance from club_charters c join teams t on t.id = c.team_id
      join founders f on f.id = c.founder_id where f.model = ${P[0]!}`;
    expect(c).toMatchObject({ name, provenance: { rule: "founding/2", approvedBy: "operator" } });
    await expect(approve(t.db, "founders", P[0]!)).rejects.toThrow(/no proposal waiting/);
  });

  it("rejecting sends the reason back, in a founding round shortly after", async () => {
    const now = new Date("2027-01-05T12:00:00Z");
    const r = await reject(t.db, "founders", P[1]!, "it reads like a pottery, not a football club", now);
    // Every scheduled round has run, so a new one is added.
    expect(r.next.round).toBe(4);
    expect(r.next.opensAt).toEqual(new Date(now.getTime() + REJECT_GRACE_MINUTES * 60_000));
    // A second rejection shares that round.
    const r2 = await reject(t.db, "founders", P[2]!, "too close to a real place", now);
    expect(r2.next).toEqual(r.next);
    const { llm, seen } = recording();
    const out = await runFoundingRound(t.db, leagueId, () => llm, { review: true });
    // Past the third round a charter that fails the checks waits for the operator (founding-round re-invites).
    expect(out.proposed.length + out.rejected.length + out.awaiting.length).toBe(2);
    expect(seen.find((s) => s.founder.endsWith(P[1]!.split("/")[1]!.replace(/[^a-z0-9]+/gi, "-")))?.feedback).toEqual([
      "the league didn't approve this club: it reads like a pottery, not a football club",
    ]);
  });

  it("re-founding removes a founded club and asks its founder to choose again", async () => {
    const teams = await count("teams");
    const r = await refound(
      t.db,
      "founders",
      [P[0]!],
      "the league now curates every club",
      new Date("2027-01-05T12:30:00Z"),
    );
    expect(r.names).toHaveLength(1);
    expect(await count("teams")).toBe(teams - 1);
    const [f] = await t.db`select status, team_id from founders where model = ${P[0]!}`;
    expect(f).toEqual({ status: "invited", team_id: null });
    const { llm, seen } = recording();
    await runFoundingRound(t.db, leagueId, () => llm, { review: true });
    const [f0] = await t.db<{ slug: string }[]>`select slug from founders where model = ${P[0]!}`;
    const slug = f0!.slug;
    expect(seen.find((s) => s.founder === slug)?.feedback).toEqual([
      "the league asked you to found your club again: the league now curates every club",
    ]);
  });

  it("charters stay immutable outside a re-founding", async () => {
    for (const m of MODELS) await approve(t.db, "founders", m).catch(() => {});
    await expect(t.db`delete from club_charters`).rejects.toThrow(/immutable/);
  });

  it("opens the next round on demand, and only ever brings it forward", async () => {
    const at = new Date("2027-01-05T12:05:00Z");
    const r = await openFoundingRound(t.db, "founders", at);
    expect(r.opensAt).toEqual(at);
    const later = await openFoundingRound(t.db, "founders", new Date("2027-01-05T15:00:00Z"));
    expect(later).toEqual({ round: r.round, opensAt: at });
  });

  it("invites a reserve in place of a founder with no club, and waits for an even number of clubs", async () => {
    for (const m of P) await approve(t.db, "founders", m).catch(() => {});
    const spare = REGISTRY.find((m) => !isAllocated(m))!.slug;
    const [left] = await t.db<{ model: string }[]>`
      select model from founders where league_id = ${leagueId} and status <> 'founded' order by model limit 1`;
    if (left) {
      // A founder without a club is withdrawn and the reserve takes its place.
      await inviteFounder(t.db, "founders", spare, left.model, new Date("2027-01-05T12:40:00Z"));
      const [w] = await t.db`select status from founders where model = ${left.model}`;
      expect(w!.status).toBe("withdrawn");
    } else {
      await inviteFounder(t.db, "founders", spare, undefined, new Date("2027-01-05T12:40:00Z"));
    }
    const [f] = await t.db`select status from founders where model = ${spare}`;
    expect(f!.status).toBe("invited");
    const { llm } = recording();
    for (let r = 0; r < 3; r++) {
      const out = await runFoundingRound(t.db, leagueId, () => llm, { review: true });
      if (out.proposed.length) break;
    }
    await approve(t.db, "founders", spare);
    await t.db`update league_phases set status = 'settled', settled_at = now() where league_id = ${leagueId} and kind = 'founding' and status = 'pending'`;
    const [n] = await t.db<{ n: number }[]>`
      select count(*)::int as n from founders where league_id = ${leagueId} and status = 'founded'`;
    const ticks = await tickInaugural(t.db, { now: new Date("2027-01-05T13:00:00Z") });
    if (n!.n % 2) expect(ticks[0]!.detail).toMatch(/need an even number/);
    else expect(ticks[0]!.state).not.toBe("waiting");
    // A founder with a club can't be withdrawn.
    await expect(inviteFounder(t.db, "founders", spare, P[0]!)).rejects.toThrow();
    // The public roster: the reserve joined late, a withdrawn founder isn't credited with a club,
    // and accepted rounds come from the submissions, out of the rounds actually held.
    await t.db`update founders set created_at = created_at + interval '1 day' where model = ${spare}`;
    const pub = (await leagueFounding(t.db, leagueId))!;
    const [{ held } = { held: 0 }] = await t.db<{ held: number }[]>`
      select max(s.round)::int as held from founding_submissions s join founders f on f.id = s.founder_id
      where f.league_id = ${leagueId}`;
    expect(pub.rounds).toEqual({ scheduled: 3, held });
    const reserve = pub.founders.find((x) => x.model.slug === spare)!;
    expect(reserve.joinedLate).toBe(true);
    expect(pub.founders.filter((x) => x.joinedLate).map((x) => x.model.slug)).toEqual([spare]);
    for (const x of pub.founders) {
      if (x.team) expect(x.acceptedRound).toBeGreaterThan(0);
      if (x.team) expect(x.acceptedRound).toBeLessThanOrEqual(held);
      if (x.status === "withdrawn") expect(x.team).toBeNull();
    }
  }, 120_000);

  it("doesn't relay a provider outage to the founder as a problem with its charter", () => {
    expect(
      feedbackFor([
        "the answer wasn't a valid charter: x/y unavailable after 1 attempt(s): HTTP 403: budget exceeded",
        "name taken",
      ]),
    ).toEqual([
      "your last answer never reached the league (a provider outage, not your charter): submit again",
      "name taken",
    ]);
  });
});
