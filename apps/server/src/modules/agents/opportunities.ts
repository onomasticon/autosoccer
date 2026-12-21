/**
 * Manager opportunities beyond matchday (#197). Each is one bounded call through the club's own
 * model, metered against its season compute budget; a manager may always decline, and a missed,
 * failed or unaffordable call changes nothing.
 *
 * - Season strategy: once per club, from the preseason opening until round 1's kickoff. The plan is
 *   the manager's own words (AI-written, not part of the record), kept in memory and shown on the
 *   club page.
 * - Daily management: once per club per day in the management window (14:00–18:00 UTC by default).
 *   The manager may leave a note to self in memory, or do nothing. It only runs while the club's
 *   remaining budget still covers worst-case match decisions for the rest of the season, so it can
 *   never cost a club its pre- or post-match decisions.
 *
 * Paused seasons (pause/1) get neither: nothing is queued while paused, a queued strategy waits, and
 * a management day falls through. No call ever runs in the simulator or in page rendering.
 */
import type { Db } from "@autosoccer/db";
import { z } from "zod";
import { enqueue } from "../../jobs/queue.ts";
import { PermanentJobError } from "../../jobs/worker.ts";
import { DEFAULT_CALENDAR } from "../league/calendar.ts";
import { standingRows } from "../league/read.ts";
import { budgetSummary } from "../ledger/service.ts";
import { type FixtureCtx, type ManagerRow, managerFacts } from "./facts.ts";
import { costMicroUsd } from "./pricing.ts";
import { commonFacts, managerSystem } from "./prompts.ts";
import {
  addUsage,
  finishRun,
  forManager,
  type ManagerDeps,
  reserveFor,
  startRun,
  unlimitedGate,
  worstCaseDecisionMicroUsd,
} from "./service.ts";

export const STRATEGY_JOB = "manager.season_strategy";
export const MANAGEMENT_JOB = "manager.management";
// Reasoning models count their thinking as output (match decisions get 12,000), so the caps leave
// room for it; reservations are settled to the actual cost.
export const STRATEGY_MAX_OUTPUT_TOKENS = 8000;
export const MANAGEMENT_MAX_OUTPUT_TOKENS = 4000;

export const SeasonStrategy = z
  .object({
    headline: z.string().describe("your plan for the season in one line (max ~90 characters)"),
    plan: z
      .string()
      .describe("how you mean to play and manage this season and why, from the facts given (max ~120 words)"),
    priorities: z.array(z.string()).describe("up to three concrete priorities, most important first"),
  })
  .strict();
export type SeasonStrategy = z.infer<typeof SeasonStrategy>;

export const ManagementDecision = z
  .object({
    action: z.enum(["none", "note"]).describe("none: nothing to do today; note: keep a note in your memory"),
    note: z.string().nullable().describe("with action note: one short, specific note to self (max ~30 words)"),
  })
  .strict();
export type ManagementDecision = z.infer<typeof ManagementDecision>;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The club's next fixture this season (its context), or its last one when the season is played out. */
async function contextFixture(db: Db, seasonId: string, teamId: string): Promise<FixtureCtx | null> {
  const [f] = await db<FixtureCtx[]>`
    select id, season_id, round, home_team_id, away_team_id from fixtures
    where season_id = ${seasonId} and (home_team_id = ${teamId} or away_team_id = ${teamId})
    order by (status = 'completed'), round, scheduled_at limit 1`;
  return f ?? null;
}

async function loadManager(db: Db, teamId: string) {
  const [m] = await db<ManagerRow[]>`select * from manager_agents where team_id = ${teamId}`;
  if (!m) throw new PermanentJobError(`team ${teamId} has no manager`);
  return m;
}

const isPaused = async (db: Db, seasonId: string) =>
  !!(await db<{ paused_at: Date | null }[]>`select paused_at from seasons where id = ${seasonId}`)[0]?.paused_at;

export type StrategyOutcome =
  | { status: "already-done" }
  | { status: "planned"; headline: string }
  | { status: "missed" }
  | { status: "skipped-budget" };

export async function runSeasonStrategy(
  base: ManagerDeps,
  seasonId: string,
  teamId: string,
  now = new Date(),
): Promise<StrategyOutcome> {
  const { db } = base;
  // Held while the season is paused: retried until it resumes (or the job's attempts run out).
  if (await isPaused(db, seasonId)) throw new Error("season paused; the season strategy is held");
  const manager = await loadManager(db, teamId);
  const deps = { ...forManager(base, manager.model), maxOutputTokens: STRATEGY_MAX_OUTPUT_TOKENS };
  const gate = deps.gate ?? unlimitedGate;
  const start = await startRun(db, {
    key: `${STRATEGY_JOB}:${seasonId}:${teamId}`,
    agentId: manager.id,
    purpose: "season_strategy",
    seasonId,
    fixtureId: null,
  });
  if (start.done) return { status: "already-done" };
  const run = start.run;
  const fixture = await contextFixture(db, seasonId, teamId);
  const [kick] = await db<{ at: Date | null }[]>`
    select min(scheduled_at) as at from fixtures where season_id = ${seasonId} and round = 1`;
  if (!fixture || (kick?.at && now >= kick.at)) {
    await finishRun(db, run.id, { status: "failed", error: "missed: round 1 had kicked off; no strategy" });
    return { status: "missed" };
  }
  const facts = await managerFacts(db, fixture, teamId, manager, { includeRound: false });
  // Where the club finished last season in this league, from the official standings.
  const [prev] = await db<{ id: string; name: string }[]>`
    select s.id, s.name from seasons s join season_teams st on st.season_id = s.id and st.team_id = ${teamId}
    where s.status = 'completed' and s.league_id = (select league_id from seasons where id = ${seasonId})
    order by s.created_at desc limit 1`;
  const lastRow = prev ? (await standingRows(db, prev.id)).rows.find((r) => r.team.id === teamId) : undefined;
  const last =
    prev && lastRow ? { name: prev.name, position: lastRow.position, division: lastRow.division ?? null } : null;
  const system = managerSystem(facts.manager, facts.team.name, facts.format.playersPerTeam);
  const prompt = `The preseason has opened. Before round 1, set your plan for the season.
${last?.position ? `\nLast season (${last.name}) you finished ${last.position}${last.division ? ` in division ${last.division}` : ""}.\n` : ""}
## Your squad
${facts.squad.map((p) => `${p.shirt} · ${p.name} · ${p.position}${p.overall ? ` · overall ${p.overall}` : ""}`).join("\n")}

Your first match: round ${facts.fixture.round}, ${facts.fixture.venue} against ${facts.fixture.opponent}.
${commonFacts(facts)}

Write your season strategy: a one-line headline, a short plan (how you mean to play and manage, and why), and up to three priorities. Only use the facts given: no invented results, statistics or targets you can't know. This is your own plan; it will be shown on your club page as yours.`;
  const audit = { system, user: prompt };
  const ids = { seasonId, teamId, runId: run.id };
  if (!(await reserveFor(deps, ids, system, prompt))) {
    await finishRun(db, run.id, { status: "skipped_budget", prompt: audit, error: "season compute budget exhausted" });
    return { status: "skipped-budget" };
  }
  try {
    const res = await deps.llm.complete({
      system,
      prompt,
      schema: SeasonStrategy,
      task: "manager.season_strategy",
      context: facts,
      maxTokens: STRATEGY_MAX_OUTPUT_TOKENS,
    });
    const usage = addUsage(null, res);
    await gate.settle({ ...ids, ...usage });
    const s = {
      headline: clip(res.output.headline.trim(), 120),
      plan: clip(res.output.plan.trim(), 1200),
      priorities: res.output.priorities
        .map((p) => clip(p.trim(), 160))
        .filter(Boolean)
        .slice(0, 3),
    };
    if (!s.headline || !s.plan) throw new Error("the strategy came back empty");
    const [season] = await db<{ name: string }[]>`select name from seasons where id = ${seasonId}`;
    await db.begin(async (tx) => {
      await tx`insert into manager_strategies (season_id, team_id, manager_id, run_id, model, headline, plan, priorities)
        values (${seasonId}, ${teamId}, ${manager.id}, ${run.id}, ${usage.model}, ${s.headline}, ${s.plan}, ${tx.json(s.priorities)})
        on conflict (season_id, team_id) do nothing`;
      const notes = [`Season plan (${season!.name}): ${s.headline}`, ...manager.memory.notes].slice(0, 6);
      await tx`update manager_agents set memory = ${tx.json({ ...manager.memory, notes, updatedAt: now.toISOString() })},
        updated_at = now() where id = ${manager.id}`;
      await tx`update agent_runs set status = 'succeeded', prompt = ${tx.json(audit)}, output = ${tx.json(res.output as never)},
          provider = ${usage.provider}, model = ${usage.model}, input_tokens = ${usage.inputTokens},
          output_tokens = ${usage.outputTokens}, cost_micro_usd = ${usage.costMicroUsd}, finished_at = now()
        where id = ${run.id}`;
    });
    return { status: "planned", headline: s.headline };
  } catch (e) {
    await gate.release(ids);
    await finishRun(db, run.id, { status: "failed", prompt: audit, error: (e as Error).message });
    throw e;
  }
}

export type ManagementOutcome =
  | { status: "already-done" }
  | { status: "noted"; note: string }
  | { status: "no-op" }
  | { status: "missed" }
  | { status: "held" }
  | { status: "skipped-budget"; reason: string };

/** What the rest of the season's match decisions could cost this club, at worst. */
async function matchReserve(db: Db, seasonId: string, teamId: string, model: string) {
  const [n] = await db<{ n: number }[]>`
    select count(*)::int as n from fixtures where season_id = ${seasonId} and status <> 'completed'
      and (home_team_id = ${teamId} or away_team_id = ${teamId})`;
  return n!.n * 2 * worstCaseDecisionMicroUsd(model);
}

export async function runManagement(
  base: ManagerDeps,
  input: { seasonId: string; teamId: string; date: string; deadline: string },
  now = new Date(),
): Promise<ManagementOutcome> {
  const { db } = base;
  if (await isPaused(db, input.seasonId)) return { status: "held" };
  const manager = await loadManager(db, input.teamId);
  const deps = { ...forManager(base, manager.model), maxOutputTokens: MANAGEMENT_MAX_OUTPUT_TOKENS };
  const gate = deps.gate ?? unlimitedGate;
  const start = await startRun(db, {
    key: `${MANAGEMENT_JOB}:${input.seasonId}:${input.teamId}:${input.date}`,
    agentId: manager.id,
    purpose: "management",
    seasonId: input.seasonId,
    fixtureId: null,
  });
  if (start.done) return { status: "already-done" };
  const run = start.run;
  if (now > new Date(input.deadline)) {
    await finishRun(db, run.id, { status: "failed", error: "missed: the management window had closed; nothing done" });
    return { status: "missed" };
  }
  const fixture = await contextFixture(db, input.seasonId, input.teamId);
  if (!fixture) {
    await finishRun(db, run.id, { status: "failed", error: "no fixture to manage towards; nothing done" });
    return { status: "missed" };
  }
  // Never at the expense of match decisions.
  const [mine] = (await budgetSummary(db, input.seasonId)).filter((b) => b.teamId === input.teamId);
  const reserve = await matchReserve(db, input.seasonId, input.teamId, deps.llm.model);
  const estimate = costMicroUsd(deps.llm.model, 4000, MANAGEMENT_MAX_OUTPUT_TOKENS);
  if (mine && mine.remainingMicroUsd < reserve + estimate) {
    const reason = "kept for match decisions: the budget left only covers the remaining pre- and post-match calls";
    await finishRun(db, run.id, { status: "skipped_budget", error: reason });
    return { status: "skipped-budget", reason };
  }
  const facts = await managerFacts(db, fixture, input.teamId, manager, { includeRound: false });
  const [plan] = await db<{ headline: string }[]>`
    select headline from manager_strategies where season_id = ${input.seasonId} and team_id = ${input.teamId}`;
  const system = managerSystem(facts.manager, facts.team.name, facts.format.playersPerTeam);
  const prompt = `Daily club management, ${input.date}. Nothing is required of you today.
${plan ? `Your season plan: ${plan.headline}\n` : ""}
Next: round ${facts.fixture.round}, ${facts.fixture.venue} against ${facts.fixture.opponent}.
${commonFacts(facts)}

If something in the facts is worth remembering before your next decision, keep one short, specific note (action "note"). Otherwise choose action "none". Only use the facts given.`;
  const audit = { system, user: prompt };
  const ids = { seasonId: input.seasonId, teamId: input.teamId, runId: run.id };
  if (!(await reserveFor(deps, ids, system, prompt))) {
    await finishRun(db, run.id, { status: "skipped_budget", prompt: audit, error: "season compute budget exhausted" });
    return { status: "skipped-budget", reason: "season compute budget exhausted" };
  }
  try {
    const res = await deps.llm.complete({
      system,
      prompt,
      schema: ManagementDecision,
      task: "manager.management",
      context: facts,
      maxTokens: MANAGEMENT_MAX_OUTPUT_TOKENS,
    });
    const usage = addUsage(null, res);
    await gate.settle({ ...ids, ...usage });
    const note = res.output.action === "note" && res.output.note?.trim() ? clip(res.output.note.trim(), 240) : null;
    await db.begin(async (tx) => {
      if (note) {
        const [m] = await tx<
          { memory: ManagerRow["memory"] }[]
        >`select memory from manager_agents where id = ${manager.id} for update`;
        const notes = [`Note (${input.date}): ${note}`, ...m!.memory.notes].slice(0, 6);
        await tx`update manager_agents set memory = ${tx.json({ ...m!.memory, notes, updatedAt: now.toISOString() })},
          updated_at = now() where id = ${manager.id}`;
      }
      await tx`update agent_runs set status = 'succeeded', prompt = ${tx.json(audit)}, output = ${tx.json(res.output as never)},
          provider = ${usage.provider}, model = ${usage.model}, input_tokens = ${usage.inputTokens},
          output_tokens = ${usage.outputTokens}, cost_micro_usd = ${usage.costMicroUsd}, finished_at = now()
        where id = ${run.id}`;
    });
    return note ? { status: "noted", note } : { status: "no-op" };
  } catch (e) {
    await gate.release(ids);
    await finishRun(db, run.id, { status: "failed", prompt: audit, error: (e as Error).message });
    throw e;
  }
}

const HOUR = 3600_000;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Scheduler tick: queues the strategy for every club once its season's preseason is open (until
 * round 1), and today's management call inside the window. Nothing for paused seasons. Idempotent.
 */
export async function tickManagerOpportunities(
  db: Db,
  opts: { now?: Date; management?: boolean; hourUtc?: number; windowHours?: number } = {},
): Promise<string[]> {
  const now = opts.now ?? new Date();
  const hour = opts.hourUtc ?? DEFAULT_CALENDAR.managementHourUtc;
  const span = opts.windowHours ?? DEFAULT_CALENDAR.managementWindowHours;
  const queued: string[] = [];
  const seasons = await db<{ id: string; pre: Date | null; first: Date | null; last: Date | null }[]>`
    select s.id, w.opens_at as pre,
      (select min(scheduled_at) from fixtures where season_id = s.id and round = 1) as first,
      (select max(scheduled_at) from fixtures where season_id = s.id) as last
    from seasons s join leagues l on l.id = s.league_id
    left join market_windows w on w.season_id = s.id and w.kind = 'preseason'
    where s.status in ('scheduled', 'active') and s.paused_at is null and l.status = 'active'`;
  for (const s of seasons) {
    if (!s.pre || now < s.pre) continue;
    const clubs = await db<{ team_id: string }[]>`
      select st.team_id from season_teams st join manager_agents ma on ma.team_id = st.team_id where st.season_id = ${s.id}`;
    if (s.first && now < s.first)
      for (const c of clubs) {
        const key = `${STRATEGY_JOB}:${s.id}:${c.team_id}`;
        // Retried while held by a pause (backoff is capped at 5 minutes: about a day of attempts).
        const { created } = await enqueue(db, {
          kind: STRATEGY_JOB,
          key,
          payload: { seasonId: s.id, teamId: c.team_id },
          maxAttempts: 300,
        });
        if (created) queued.push(key);
      }
    if (opts.management === false || !s.last) continue;
    const date = dayOf(now);
    const opens = new Date(`${date}T00:00:00Z`).getTime() + hour * HOUR;
    const deadline = new Date(opens + span * HOUR);
    if (now.getTime() < opens || now >= deadline || now.getTime() > s.last.getTime() + 24 * HOUR) continue;
    for (const c of clubs) {
      const key = `${MANAGEMENT_JOB}:${s.id}:${c.team_id}:${date}`;
      const { created } = await enqueue(db, {
        kind: MANAGEMENT_JOB,
        key,
        payload: { seasonId: s.id, teamId: c.team_id, date, deadline: deadline.toISOString() },
        maxAttempts: 2,
      });
      if (created) queued.push(key);
    }
  }
  return queued;
}

export function opportunityJobHandlers(deps: ManagerDeps) {
  return {
    [STRATEGY_JOB]: async (job: { payload: Record<string, unknown> }) => ({
      result: await runSeasonStrategy(deps, String(job.payload.seasonId), String(job.payload.teamId)),
    }),
    [MANAGEMENT_JOB]: async (job: { payload: Record<string, unknown> }) => ({
      result: await runManagement(
        deps,
        job.payload as { seasonId: string; teamId: string; date: string; deadline: string },
      ),
    }),
  };
}
