/**
 * The run watch: what failed in the last few hours, by kind of failure, and whether that needs a
 * person. Run hourly against production (ops watch, .github/workflows/watch.yml): a failed run
 * exits non-zero, and GitHub emails the repository owner.
 */
import type { Db } from "@autosoccer/db";
import { isBillingError } from "../agents/llm.ts";

export type FailureClass = "billing" | "rate-limit" | "timeout" | "bad-answer" | "other";

export function classifyFailure(error: string | null): FailureClass {
  const e = error ?? "";
  if (isBillingError(new Error(e))) return "billing";
  if (/\b429\b|rate.?limit|overloaded/i.test(e)) return "rate-limit";
  if (/timed? ?out|timeout|aborted/i.test(e)) return "timeout";
  if (/rejected|schema|parse|invalid|truncat|refus/i.test(e)) return "bad-answer";
  return "other";
}

export interface FailureGroup {
  class: FailureClass;
  purpose: string;
  model: string;
  runs: number;
  clubs: string[];
  example: string;
}

export interface RunWatch {
  generatedAt: string;
  sinceHours: number;
  runs: Record<string, { succeeded: number; failed: number; skipped: number }>;
  failures: FailureGroup[];
  failedJobs: Array<{ kind: string; key: string; error: string | null }>;
  alerts: string[];
}

export const WATCH_LIMITS = {
  /** Above this share of a purpose's runs failing (with at least `minFailures`), alert. */
  failureShare: 0.25,
  minFailures: 3,
} as const;

export async function watchRuns(db: Db, opts: { sinceHours?: number } = {}): Promise<RunWatch> {
  const since = opts.sinceHours ?? 2;
  const rows = await db<
    { purpose: string; status: string; error: string | null; model: string | null; club: string | null }[]
  >`
    select r.purpose, r.status, r.error, coalesce(r.model, m.model) as model, t.name as club
    from agent_runs r
    left join manager_agents m on m.id = r.agent_id and r.agent_kind = 'manager'
    left join teams t on t.id = m.team_id
    where r.finished_at > now() - make_interval(hours => ${since})`;
  const runs: RunWatch["runs"] = {};
  const groups = new Map<string, FailureGroup>();
  for (const r of rows) {
    const p = runs[r.purpose] ?? { succeeded: 0, failed: 0, skipped: 0 };
    runs[r.purpose] = p;
    if (r.status === "succeeded") p.succeeded++;
    else if (r.status === "skipped_budget") p.skipped++;
    else if (r.status === "failed") {
      p.failed++;
      const cls = classifyFailure(r.error);
      const key = `${cls}|${r.purpose}|${r.model ?? "?"}`;
      const g = groups.get(key) ?? {
        class: cls,
        purpose: r.purpose,
        model: r.model ?? "?",
        runs: 0,
        clubs: [],
        example: (r.error ?? "").slice(0, 200),
      };
      g.runs++;
      if (r.club && !g.clubs.includes(r.club)) g.clubs.push(r.club);
      groups.set(key, g);
    }
  }
  const failedJobs = (
    await db<{ kind: string; idempotency_key: string; last_error: string | null }[]>`
      select kind, idempotency_key, last_error from jobs
      where status = 'failed' and finished_at > now() - make_interval(hours => ${since})
      order by finished_at desc limit 20`
  ).map((j) => ({ kind: j.kind, key: j.idempotency_key, error: j.last_error }));
  const failures = [...groups.values()].sort((a, b) => b.runs - a.runs);
  const alerts: string[] = [];
  for (const g of failures.filter((f) => f.class === "billing"))
    alerts.push(
      `${g.runs} ${g.purpose} run(s) on ${g.model} failed for billing (out of credit?): ${g.clubs.join(", ") || "no club"}. Top up the provider account.`,
    );
  for (const [purpose, p] of Object.entries(runs)) {
    const total = p.succeeded + p.failed;
    if (p.failed >= WATCH_LIMITS.minFailures && p.failed / total > WATCH_LIMITS.failureShare)
      alerts.push(`${p.failed} of ${total} ${purpose} runs failed in the last ${since}h`);
  }
  if (failedJobs.length) alerts.push(`${failedJobs.length} job(s) failed permanently in the last ${since}h`);
  return { generatedAt: new Date().toISOString(), sinceHours: since, runs, failures, failedJobs, alerts };
}
