/**
 * Before a round: is every model the league is about to call still reachable?
 *
 * One tiny structured call per model, through exactly the client a decision would use (same
 * provider, same pinned host, same key), so a removed host, a revoked key, an empty account or a
 * withdrawn model shows up hours before kickoff instead of as a round of fallback decisions.
 * The calls are the league's operating cost: nothing is charged to a club's compute budget.
 */
import type { Db } from "@autosoccer/db";
import { z } from "zod";
import type { LlmClient } from "../agents/llm.ts";
import { classifyFailure, type FailureClass } from "./watch.ts";

export interface ModelCheck {
  model: string;
  /** Who depends on it: club names, or "editorial". */
  users: string[];
  ok: boolean;
  /** Offline stand-ins aren't called. */
  skipped?: boolean;
  ms: number;
  inputTokens?: number;
  outputTokens?: number;
  class?: FailureClass;
  error?: string;
}

export interface ModelsReport {
  generatedAt: string;
  nextKickoff: string | null;
  checks: ModelCheck[];
  alerts: string[];
}

/**
 * 2,048 tokens of answer room: reasoning models think before the JSON (Muse Spark used ~290 tokens
 * and was cut off at 256). A cap, not a cost: each model spends only what it needs.
 */
export const MODEL_CHECK = { timeoutMs: 90_000, maxTokens: 2048 };

const Ping = z.object({ ok: z.boolean() }).strict();

/** The earliest scheduled kickoff in an active season, if any. */
export async function nextKickoff(db: Db): Promise<Date | null> {
  const [r] = await db<{ at: Date | null }[]>`
    select min(f.scheduled_at) as at from fixtures f join seasons s on s.id = f.season_id
    where s.status = 'active' and f.status = 'scheduled'`;
  return r?.at ?? null;
}

/** Every manager model in an active season, with the clubs it manages. */
export async function activeModels(db: Db): Promise<Map<string, string[]>> {
  const rows = await db<{ model: string; name: string }[]>`
    select distinct ma.model, t.name from manager_agents ma join teams t on t.id = ma.team_id
    where ma.team_id in (
      select unnest(array[f.home_team_id, f.away_team_id]) from fixtures f
      join seasons s on s.id = f.season_id where s.status = 'active')
    order by ma.model, t.name`;
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.model, [...(out.get(r.model) ?? []), r.name]);
  return out;
}

async function ping(llm: LlmClient, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout: no answer in ${timeoutMs / 1000}s`)), timeoutMs);
  });
  try {
    return await Promise.race([
      llm.complete({
        system: "You are answering an automated availability check.",
        prompt: 'Reply with exactly this JSON object: {"ok": true}',
        schema: Ping,
        task: "ops.model_check",
        context: null,
        maxTokens: MODEL_CHECK.maxTokens,
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Calls each model once, in parallel. A model fails the check if the call throws or times out;
 * any answer that parses counts as reachable (the decision itself is checked elsewhere).
 */
export async function checkModels(
  db: Db,
  deps: { llmFor: (model: string) => LlmClient; editorial?: LlmClient; timeoutMs?: number },
): Promise<ModelsReport> {
  const users = await activeModels(db);
  const clients = [...users.entries()].map(([model, clubs]) => ({ model, users: clubs, llm: deps.llmFor(model) }));
  if (deps.editorial) clients.push({ model: deps.editorial.model, users: ["editorial"], llm: deps.editorial });
  const checks = await Promise.all(
    clients.map(async ({ model, users, llm }): Promise<ModelCheck> => {
      if (llm.provider === "offline") return { model, users, ok: true, skipped: true, ms: 0 };
      const t0 = Date.now();
      try {
        const r = await ping(llm, deps.timeoutMs ?? MODEL_CHECK.timeoutMs);
        return {
          model,
          users,
          ok: true,
          ms: Date.now() - t0,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
        };
      } catch (e) {
        const error = (e as Error).message;
        return {
          model,
          users,
          ok: false,
          ms: Date.now() - t0,
          class: classifyFailure(error),
          error: error.slice(0, 400),
        };
      }
    }),
  );
  const kickoff = await nextKickoff(db);
  return {
    generatedAt: new Date().toISOString(),
    nextKickoff: kickoff?.toISOString() ?? null,
    checks,
    alerts: checks
      .filter((c) => !c.ok)
      .map((c) => `${c.model} (${c.users.join(", ")}) is not reachable [${c.class}]: ${c.error?.slice(0, 160)}`),
  };
}
