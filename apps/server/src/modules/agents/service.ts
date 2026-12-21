import type { Db } from "@autosoccer/db";
import { enqueue } from "../../jobs/queue.ts";
import { PermanentJobError } from "../../jobs/worker.ts";
import type { Logger } from "../../log.ts";
import { seasonTeamSize } from "../league/read.ts";
import { type PlayerRow, toPlayer } from "../mappers.ts";
import { defaultLineup } from "../matches/lineup.ts";
import { createRevision, latestValidRevision, tacticalDeployment } from "../tactics/service.ts";
import { type FixtureCtx, type ManagerRow, managerFacts, postMatchFacts } from "./facts.ts";
import type { LlmClient, LlmResponse } from "./llm.ts";
import { openingTactics, SEED_MANAGERS } from "./managers-seed.ts";
import { costMicroUsd } from "./pricing.ts";
import {
  managerSystem,
  PostMatchReview,
  type PreMatchDecision,
  postMatchPrompt,
  preMatchDecision,
  preMatchPrompt,
} from "./prompts.ts";
import { type Lookup, preMatchWithLookups, runLookups } from "./tools.ts";

export const PRE_MATCH_JOB = "manager.pre_match";
export const POST_MATCH_JOB = "manager.post_match";
export const preKey = (fixtureId: string, teamId: string) => `${PRE_MATCH_JOB}:${fixtureId}:${teamId}`;
export const postKey = (fixtureId: string, teamId: string) => `${POST_MATCH_JOB}:${fixtureId}:${teamId}`;

/**
 * Spend control hook. The compute ledger (#24) implements it; the default allows everything.
 * `reserve` must be atomic: it returns false when the team can't cover the estimate.
 */
export interface ComputeGate {
  reserve(a: { seasonId: string; teamId: string; runId: string; estimateMicroUsd: number }): Promise<boolean>;
  settle(a: {
    seasonId: string;
    teamId: string;
    runId: string;
    costMicroUsd: number;
    provider: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }): Promise<void>;
  release(a: { seasonId: string; teamId: string; runId: string }): Promise<void>;
}
export const unlimitedGate: ComputeGate = {
  reserve: async () => true,
  settle: async () => {},
  release: async () => {},
};

export interface ManagerDeps {
  db: Db;
  llm: LlmClient;
  gate?: ComputeGate;
  log?: Logger;
  /** Upper bound on output tokens per call, used for the spend reservation. */
  maxOutputTokens?: number;
  /**
   * The client for a manager's own model (Phase 2: every club is run by its founder's model). Without
   * it, every manager uses `llm` (the original league's single configured model).
   */
  llmFor?: (model: string) => LlmClient;
}

/** Deps for one manager: its own model's client (and pricing) when a per-model factory is configured. */
export function forManager(deps: ManagerDeps, model: string): ManagerDeps {
  return deps.llmFor ? { ...deps, llm: deps.llmFor(model) } : deps;
}

/** Creates the four managers and their opening (v1) tactics for a season. Idempotent. */
export async function seedManagers(db: Db, seasonId: string, model: string) {
  for (const m of SEED_MANAGERS) {
    // Only the season's clubs (an expansion club has no manager before it joins).
    const [team] = await db<{ id: string }[]>`
      select t.id from teams t join season_teams st on st.team_id = t.id
      where t.slug = ${m.teamSlug} and st.season_id = ${seasonId}`;
    if (!team) continue;
    await db`
      insert into manager_agents (team_id, slug, name, persona, philosophy, model)
      values (${team.id}, ${m.slug}, ${m.name}, ${m.persona}, ${m.philosophy}, ${model})
      on conflict (team_id) do nothing`;
    if (!(await latestValidRevision(db, team.id, seasonId))) {
      const squad = (
        await db<PlayerRow[]>`select * from players where retired_season_id is null and team_id = ${team.id}`
      ).map(toPlayer);
      const size = await seasonTeamSize(db, seasonId);
      await createRevision(db, {
        teamId: team.id,
        seasonId,
        source: "seed",
        deployment: tacticalDeployment(openingTactics(m, size)),
        starters: defaultLineup(squad, size).starters,
        rationale: `Opening setup: ${m.philosophy}`,
      });
    }
  }
}

export interface RunRow {
  id: string;
  status: string;
  attempt: number;
}

type RunStart = { run: RunRow; done: false } | { run: RunRow; done: true };

/** Idempotent agent-run bookkeeping: one row per idempotency key, attempts counted. */
export async function startRun(
  db: Db,
  a: {
    key: string;
    agentId: string;
    purpose: "pre_match" | "post_match" | "transfer" | "season_strategy" | "management";
    seasonId: string;
    fixtureId: string | null;
  },
): Promise<RunStart> {
  await db`
    insert into agent_runs (agent_kind, agent_id, purpose, season_id, fixture_id, idempotency_key)
    values ('manager', ${a.agentId}, ${a.purpose}, ${a.seasonId}, ${a.fixtureId}, ${a.key})
    on conflict (idempotency_key) do nothing`;
  const [run] = await db<RunRow[]>`select id, status, attempt from agent_runs where idempotency_key = ${a.key}`;
  if (run!.status === "succeeded" || run!.status === "skipped_budget") return { run: run!, done: true };
  const [started] = await db<RunRow[]>`
    update agent_runs set status = 'running', attempt = attempt + 1, started_at = now(), error = null
    where id = ${run!.id} returning id, status, attempt`;
  return { run: started!, done: false };
}

export async function finishRun(
  db: Db,
  runId: string,
  f: {
    status: "succeeded" | "failed" | "skipped_budget";
    prompt?: unknown;
    output?: unknown;
    usage?: Usage;
    error?: string | null;
  },
) {
  const u = f.usage;
  await db`
    update agent_runs set status = ${f.status}, prompt = ${f.prompt === undefined ? null : db.json(f.prompt as never)},
      output = ${f.output === undefined ? null : db.json(f.output as never)},
      provider = ${u?.provider ?? null}, model = ${u?.model ?? null},
      input_tokens = ${u?.inputTokens ?? 0}, output_tokens = ${u?.outputTokens ?? 0}, cost_micro_usd = ${u?.costMicroUsd ?? 0},
      error = ${f.error ?? null}, finished_at = now()
    where id = ${runId}`;
}

export interface Usage {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}
export const addUsage = (u: Usage | null, r: LlmResponse<unknown>): Usage => {
  const inputTokens = (u?.inputTokens ?? 0) + r.inputTokens;
  const outputTokens = (u?.outputTokens ?? 0) + r.outputTokens;
  return {
    provider: r.provider,
    model: r.model,
    inputTokens,
    outputTokens,
    costMicroUsd: costMicroUsd(r.model, inputTokens, outputTokens),
  };
};

async function loadContext(db: Db, fixtureId: string, teamId: string) {
  const [fixture] = await db<
    FixtureCtx[]
  >`select id, season_id, round, home_team_id, away_team_id from fixtures where id = ${fixtureId}`;
  if (!fixture) throw new PermanentJobError(`fixture ${fixtureId} not found`);
  if (teamId !== fixture.home_team_id && teamId !== fixture.away_team_id)
    throw new PermanentJobError("team is not in this fixture");
  const [manager] = await db<ManagerRow[]>`select * from manager_agents where team_id = ${teamId}`;
  if (!manager) throw new PermanentJobError(`team ${teamId} has no manager`);
  return { fixture, manager };
}

/** Reserve the worst-case cost of a call before making it; false ⇒ skip (budget exhausted). */
export async function reserveFor(
  deps: ManagerDeps,
  ids: { seasonId: string; teamId: string; runId: string },
  system: string,
  prompt: string,
  calls = 1,
) {
  const estIn = Math.ceil((system.length + prompt.length) / 3) * calls;
  const estOut = maxOut(deps) * calls;
  return (deps.gate ?? unlimitedGate).reserve({
    ...ids,
    estimateMicroUsd: costMicroUsd(deps.llm.model, estIn, estOut),
  });
}

/** The records a look-up reads: completed matches before this fixture's round. */
const lookupCtx = (f: FixtureCtx, teamId: string) => ({
  seasonId: f.season_id,
  teamId,
  opponentId: f.home_team_id === teamId ? f.away_team_id : f.home_team_id,
  upToRound: f.round - 1,
});

export type PreMatchOutcome =
  | { status: "already-done" }
  | { status: "deployed"; revisionId: string; version: number }
  | { status: "rejected"; errors: string[] }
  | { status: "skipped-budget" };

/**
 * Pre-match decision: build grounded facts → ask the manager → validate → store a revision.
 * One repair attempt if the proposal is invalid. On rejection, budget exhaustion or failure
 * the team keeps its last valid tactics (matches always use the latest valid revision).
 * Never runs during a simulation: it's a separate job before the round is released.
 */
export async function runPreMatch(base: ManagerDeps, fixtureId: string, teamId: string): Promise<PreMatchOutcome> {
  const { db } = base;
  const gate = base.gate ?? unlimitedGate;
  const { fixture, manager } = await loadContext(db, fixtureId, teamId);
  // Pre-match gets more answer room (reserved the same way): see PRE_MATCH_MAX_OUTPUT_TOKENS.
  const deps = {
    ...forManager(base, manager.model),
    maxOutputTokens: base.maxOutputTokens ?? PRE_MATCH_MAX_OUTPUT_TOKENS,
  };
  const llm = deps.llm;
  const start = await startRun(db, {
    key: preKey(fixtureId, teamId),
    agentId: manager.id,
    purpose: "pre_match",
    seasonId: fixture.season_id,
    fixtureId,
  });
  if (start.done) return { status: "already-done" };
  const run = start.run;
  const ids = { seasonId: fixture.season_id, teamId, runId: run.id };

  const facts = await managerFacts(db, fixture, teamId, manager, { includeRound: false });
  const system = managerSystem(facts.manager, facts.team.name, facts.format.playersPerTeam);
  const prompt = preMatchPrompt(facts);
  const decisionSchema = preMatchDecision(facts.format.playersPerTeam);
  const audit: {
    system: string;
    user: string;
    lookups?: Lookup[];
    followUp?: string;
    lookupsSkipped?: string;
    repair?: string;
  } = { system, user: prompt };

  if (!(await reserveFor(deps, ids, system, prompt))) {
    await finishRun(db, run.id, {
      status: "skipped_budget",
      prompt: audit,
      error: "season compute budget exhausted; keeping last valid tactics",
    });
    deps.log?.info("pre-match skipped: budget", { team: facts.team.name, fixtureId });
    return { status: "skipped-budget" };
  }

  let usage: Usage | null = null;
  try {
    const squad = (
      await db<PlayerRow[]>`select * from players where retired_season_id is null and team_id = ${teamId}`
    ).map(toPlayer);
    const byShirt = new Map(squad.map((p) => [p.shirtNumber, p.id]));
    // First answer: a decision, optionally with look-ups (agents/tools.ts). Asking for any makes it
    // a draft: the server answers them and the manager decides once more, with no further look-ups.
    const first = await llm.complete({
      system,
      prompt,
      schema: preMatchWithLookups(facts.format.playersPerTeam),
      task: "manager.pre_match",
      context: facts,
      maxTokens: maxOut(deps),
    });
    usage = addUsage(usage, first);
    const { lookups: asked = [], ...draft } = first.output;
    let decision: PreMatchDecision = draft;
    let basePrompt = prompt;
    if (asked.length) {
      audit.lookups = asked;
      const results = await runLookups(db, lookupCtx(fixture, teamId), asked);
      const followUp = `${prompt}\n\n## Your look-ups (official records)\n${results}\n\nYour draft answer was:\n${JSON.stringify(draft)}\n\nNow make your decision, using the look-ups where they help. No further look-ups.`;
      // The follow-up is another model call: its own reservation. Without budget the draft stands.
      if (await reserveFor(deps, ids, system, followUp)) {
        audit.followUp = followUp;
        const res = await llm.complete({
          system,
          prompt: followUp,
          schema: decisionSchema,
          task: "manager.pre_match",
          context: facts,
          maxTokens: maxOut(deps),
        });
        usage = addUsage(usage, res);
        decision = res.output;
        basePrompt = followUp;
      } else audit.lookupsSkipped = "season compute budget exhausted; the draft decision stands";
    }
    const propose = (d: PreMatchDecision) =>
      createRevision(db, {
        teamId,
        seasonId: fixture.season_id,
        fixtureId,
        source: "manager",
        agentRunId: run.id,
        rationale: d.rationale,
        deployment: tacticalDeployment(d.tactics),
        starters: d.starters.map((n) => byShirt.get(n) ?? `unknown-shirt-${n}`),
      });
    let rev = await propose(decision);
    const repair = `${basePrompt}\n\nYour previous proposal was rejected:\n${rev.validationErrors.map((e) => `- ${e}`).join("\n")}\nFix these problems and answer again.`;
    // The repair call is another model call: it needs its own reservation.
    if (rev.status === "rejected" && (await reserveFor(deps, ids, system, repair))) {
      audit.repair = repair;
      const res = await llm.complete({
        system,
        prompt: repair,
        schema: decisionSchema,
        task: "manager.pre_match",
        context: facts,
        maxTokens: maxOut(deps),
      });
      usage = addUsage(usage, res);
      decision = res.output;
      rev = await propose(decision);
    }
    await gate.settle({ ...ids, ...usage });
    if (rev.status === "rejected") {
      await finishRun(db, run.id, {
        status: "failed",
        prompt: audit,
        output: decision,
        usage,
        error: `proposal rejected: ${rev.validationErrors.join("; ")}`,
      });
      return { status: "rejected", errors: rev.validationErrors };
    }
    await finishRun(db, run.id, { status: "succeeded", prompt: audit, output: decision, usage });
    deps.log?.info("pre-match deployed", { team: facts.team.name, version: rev.version });
    return { status: "deployed", revisionId: rev.id, version: rev.version };
  } catch (e) {
    if (usage) await gate.settle({ ...ids, ...usage });
    else await gate.release(ids);
    await finishRun(db, run.id, {
      status: "failed",
      prompt: audit,
      usage: usage ?? undefined,
      error: (e as Error).message,
    });
    throw e;
  }
}

export type PostMatchOutcome = { status: "already-done" } | { status: "reviewed" } | { status: "skipped-budget" };

/** Post-match review: official result + stats → manager → memory rewrite (persisted). */
export async function runPostMatch(base: ManagerDeps, fixtureId: string, teamId: string): Promise<PostMatchOutcome> {
  const { db } = base;
  const gate = base.gate ?? unlimitedGate;
  const { fixture, manager } = await loadContext(db, fixtureId, teamId);
  const deps = forManager(base, manager.model);
  const llm = deps.llm;
  const start = await startRun(db, {
    key: postKey(fixtureId, teamId),
    agentId: manager.id,
    purpose: "post_match",
    seasonId: fixture.season_id,
    fixtureId,
  });
  if (start.done) return { status: "already-done" };
  const run = start.run;
  const ids = { seasonId: fixture.season_id, teamId, runId: run.id };

  const facts = await postMatchFacts(db, fixture, teamId, manager);
  const system = managerSystem(facts.manager, facts.team.name, facts.format.playersPerTeam);
  const prompt = postMatchPrompt(facts);
  const audit = { system, user: prompt };
  if (!(await reserveFor(deps, ids, system, prompt))) {
    await finishRun(db, run.id, {
      status: "skipped_budget",
      prompt: audit,
      error: "season compute budget exhausted; memory not updated",
    });
    return { status: "skipped-budget" };
  }
  try {
    const res = await llm.complete({
      system,
      prompt,
      schema: PostMatchReview,
      task: "manager.post_match",
      context: facts,
      maxTokens: maxOut(deps),
    });
    const usage = addUsage(null, res);
    await gate.settle({ ...ids, ...usage });
    const memory = {
      summary: res.output.summary,
      notes: [...res.output.notes.slice(0, 5), `Lesson after R${fixture.round}: ${res.output.lesson}`].slice(0, 6),
      updatedAt: new Date().toISOString(),
    };
    await db.begin(async (tx) => {
      await tx`update manager_agents set memory = ${tx.json(memory)}, updated_at = now() where id = ${manager.id}`;
      await tx`
        update agent_runs set status = 'succeeded', prompt = ${tx.json(audit)}, output = ${tx.json(res.output as never)},
          provider = ${usage.provider}, model = ${usage.model}, input_tokens = ${usage.inputTokens},
          output_tokens = ${usage.outputTokens}, cost_micro_usd = ${usage.costMicroUsd}, finished_at = now()
        where id = ${run.id}`;
    });
    return { status: "reviewed" };
  } catch (e) {
    await gate.release(ids);
    await finishRun(db, run.id, { status: "failed", prompt: audit, error: (e as Error).message });
    throw e;
  }
}

/** Jobs: one per (fixture, team, phase), idempotent by key. */
export async function enqueueManagerJobs(db: Db, phase: "pre" | "post", fixtureId: string) {
  const [f] = await db<
    { home_team_id: string; away_team_id: string }[]
  >`select home_team_id, away_team_id from fixtures where id = ${fixtureId}`;
  const teams = await db<{ team_id: string }[]>`
    select team_id from manager_agents where team_id in (${f!.home_team_id}, ${f!.away_team_id})`;
  for (const { team_id } of teams) {
    const kind = phase === "pre" ? PRE_MATCH_JOB : POST_MATCH_JOB;
    await enqueue(db, {
      kind,
      key: phase === "pre" ? preKey(fixtureId, team_id) : postKey(fixtureId, team_id),
      payload: { fixtureId, teamId: team_id },
      maxAttempts: 3,
    });
  }
  return teams.length;
}

/**
 * Round gate for the scheduler: enqueue every pre-match decision for the round, and
 * release the round only when all of them have finished (succeeded or failed — a failed
 * manager plays its last valid tactics, it never blocks the league).
 */
export function managerRoundHook(db: Db) {
  return async (_round: number, fixtureIds: string[]) => {
    for (const id of fixtureIds) await enqueueManagerJobs(db, "pre", id);
    const [pending] = await db<{ n: number }[]>`
      select count(*)::int as n from jobs where kind = ${PRE_MATCH_JOB}
        and (payload->>'fixtureId') = any(${fixtureIds}) and status in ('queued', 'running')`;
    return pending!.n === 0;
  };
}

export function managerJobHandlers(deps: ManagerDeps) {
  const ids = (p: Record<string, unknown>) => [String(p.fixtureId), String(p.teamId)] as const;
  return {
    [PRE_MATCH_JOB]: async (job: { payload: Record<string, unknown> }) => {
      const out = await runPreMatch(deps, ...ids(job.payload));
      return {
        result: out,
        artifacts: out.status === "deployed" ? [{ kind: "tactical_revision", id: out.revisionId }] : [],
      };
    },
    [POST_MATCH_JOB]: async (job: { payload: Record<string, unknown> }) => ({
      result: await runPostMatch(deps, ...ids(job.payload)),
    }),
  };
}

/**
 * Output-token cap per model call. It's both sent as `max_tokens` and used for the spend
 * reservation, so a reservation is a true worst case (thinking tokens count as output).
 */
export const DEFAULT_MAX_OUTPUT_TOKENS = 4000;
/**
 * Pre-match decisions (tactics and the starting side) get 12,000: in the live pilot (#101) DeepSeek
 * V4 Pro thought past 4,000 tokens before answering, and its side went unchanged.
 */
export const PRE_MATCH_MAX_OUTPUT_TOKENS = 12_000;
function maxOut(deps: ManagerDeps) {
  return deps.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
}

/** Worst-case reservation for one manager model call (~2k-token prompt, full output cap). */
export const worstCaseDecisionMicroUsd = (model: string) => costMicroUsd(model, 2000, DEFAULT_MAX_OUTPUT_TOKENS);
