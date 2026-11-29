import { createTestDatabase, type TestDatabase } from "@autosoccer/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apply, leagueBySlug } from "../league/leagues.ts";
import { seedTeams } from "../league/service.ts";
import { isAllocated, REGISTRY } from "../models/registry.ts";
import { handover, handoverNote } from "./handover.ts";
import { startInaugural } from "./inaugural.ts";
import { offlineFounder } from "./offline.ts";
import { leagueFounding } from "./public.ts";
import { refound } from "./review.ts";
import { MAX_ROUNDS, runFoundingRound } from "./service.ts";

const FROM = "anthropic/claude-opus-5-5";
const TO = "anthropic/claude-sonnet-5-5";
const LATER = "xai/grok-4.7";
const MODELS = [FROM, ...REGISTRY.filter((m) => isAllocated(m) && ![FROM, TO, LATER].includes(m.slug)).slice(0, 3)].map(
  (m) => (typeof m === "string" ? m : m.slug),
);

describe("founding/handover: a club passes to another model", () => {
  let t: TestDatabase;
  let leagueId: string;
  let teamId: string;
  const at = new Date("2027-01-05T12:00:00Z");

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
    const llm = offlineFounder();
    for (let i = 0; i < MAX_ROUNDS; i++) await runFoundingRound(t.db, leagueId, () => llm);
    const [f] = await t.db<{ team_id: string }[]>`select team_id from founders where model = ${FROM}`;
    teamId = f!.team_id;
    expect(teamId).toBeTruthy();
  }, 60_000);
  afterAll(async () => {
    await t.drop();
  });

  const base = { league: "founders", from: FROM, reason: "too costly to run a club", now: at };

  it("only hands a club to a qualified model that isn't already a founder", async () => {
    // No model is a candidate today, so make one for the check.
    const spec = REGISTRY.find((m) => m.slug === "anthropic/claude-haiku-5-5")! as { status: string };
    const status = spec.status;
    spec.status = "candidate";
    try {
      await expect(handover(t.db, { ...base, to: "anthropic/claude-haiku-5-5" })).rejects.toThrow(
        /candidate: run its live qualification first/,
      );
    } finally {
      spec.status = status;
    }
    await expect(handover(t.db, { ...base, to: "anthropic/claude-fable-5-2" })).rejects.toThrow(/withdrawn/);
    await expect(handover(t.db, { ...base, to: "nobody/model" })).rejects.toThrow(/not in the model registry/);
    await expect(handover(t.db, { ...base, to: MODELS[1]! })).rejects.toThrow(/already a founder/);
    await expect(handover(t.db, { ...base, to: TO, reason: " " })).rejects.toThrow(/reason/);
  });

  it("changes nothing on a dry run", async () => {
    const r = await handover(t.db, { ...base, to: TO, dryRun: true });
    expect(r).toMatchObject({ applied: false, from: FROM, to: TO, playedThisSeason: 0 });
    const [m] = await t.db<{ model: string }[]>`select model from manager_agents where team_id = ${teamId}`;
    expect(m!.model).toBe(FROM);
    expect((await t.db`select 1 from founders where model = ${TO}`).length).toBe(0);
  });

  it("hands the club over: same club and charter, new founder and manager model", async () => {
    const before = await t.db`select name, slug from teams where id = ${teamId}`;
    const r = await handover(t.db, { ...base, to: TO });
    expect(r).toMatchObject({ applied: true, team: { id: teamId }, from: FROM, to: TO });

    const founders = await t.db<
      { model: string; status: string; team_id: string | null; handover_reason: string | null }[]
    >`
      select model, status, team_id, handover_reason from founders where model in (${FROM}, ${TO}) order by model`;
    expect(founders).toEqual([
      { model: FROM, status: "handed_over", team_id: null, handover_reason: "too costly to run a club" },
      { model: TO, status: "founded", team_id: teamId, handover_reason: null },
    ]);
    const [m] = await t.db<{ model: string; name: string; memory: { notes: string[] } }[]>`
      select model, name, memory from manager_agents where team_id = ${teamId}`;
    expect(m).toMatchObject({ model: TO, name: TO, memory: { notes: [handoverNote(FROM, at)] } });
    expect(await t.db`select name, slug from teams where id = ${teamId}`).toEqual(before);
    const [c] = await t.db<{ model: string }[]>`
      select f.model from club_charters c join founders f on f.id = c.founder_id where c.team_id = ${teamId}`;
    expect(c!.model).toBe(FROM); // the charter still names who founded the club
    const [l] = await t.db<{ inaugural: { models: string[] } }[]>`select inaugural from leagues where id = ${leagueId}`;
    expect(l!.inaugural.models).toContain(TO);
    expect(l!.inaugural.models).not.toContain(FROM);

    const pub = (await leagueFounding(t.db, leagueId))!;
    const gave = pub.founders.find((f) => f.model.slug === FROM)!;
    const took = pub.founders.find((f) => f.model.slug === TO)!;
    expect(gave).toMatchObject({ status: "handed_over", team: { id: teamId }, handover: { to: TO, from: null } });
    expect(took).toMatchObject({ status: "founded", team: { id: teamId }, handover: { from: FROM, to: null } });
    expect(gave.handover!.at).toBe(at.toISOString());
    expect(pub.founders.filter((f) => f.status === "founded")).toHaveLength(MODELS.length);

    await expect(handover(t.db, { ...base, to: LATER })).rejects.toThrow(/doesn't run a club/);
    await expect(refound(t.db, "founders", [TO], "again")).rejects.toThrow(/took its club over/);
  });

  it("refuses once the club has played in an unfinished season, unless told it's mid-season", async () => {
    const [other] = await t.db<{ team_id: string }[]>`
      select team_id from founders where league_id = ${leagueId} and status = 'founded' and team_id <> ${teamId} limit 1`;
    const [s] = await t.db<{ id: string }[]>`
      insert into seasons (slug, name, status, seed, sim_version, budget_per_team_micro_usd, league_id)
      values ('founders-season-1', 'Season 1', 'active', 1, 'test', 10000000, ${leagueId}) returning id`;
    await t.db`insert into fixtures (season_id, round, home_team_id, away_team_id, status, seed)
      values (${s!.id}, 1, ${teamId}, ${other!.team_id}, 'completed', 1)`;
    const next = { ...base, from: TO, to: LATER };
    await expect(handover(t.db, next)).rejects.toThrow(/played 1 match this season/);
    const r = await handover(t.db, { ...next, midseason: true });
    expect(r).toMatchObject({ applied: true, playedThisSeason: 1 });
    const [m] = await t.db<{ model: string }[]>`select model from manager_agents where team_id = ${teamId}`;
    expect(m!.model).toBe(LATER);
  });
});
