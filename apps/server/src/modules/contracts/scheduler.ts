/**
 * Phase 2 orchestration (#99): seasons built from calendar/1, and the transfer/2 market windows moved
 * along by the scheduler. Every step is idempotent, so any number of ticks, retries or workers give the
 * same result; a model that never answers doesn't stall anything (its club gets the safe default at
 * the step's deadline).
 *
 *  - A Phase 2 season gets calendar/1's exact timetable (staggered kickoffs, tactics locks, the final
 *    round all at once) and both market windows up front: preseason before round 1, midseason before
 *    the second half. A round never kicks off while its window is open (advanceSeason).
 *  - Each tick, for each open window whose time has come: queue one decision job per club for the
 *    current step; when every club has answered, or the step's deadline has passed, settle it.
 *  - The midseason window only opens once the first half is complete, so a delayed season never trades
 *    ahead of its own matches.
 */
import type { Db } from "@autosoccer/db";
import { enqueue } from "../../jobs/queue.ts";
import type { JobHandler } from "../../jobs/worker.ts";
import type { ManagerDeps } from "../agents/service.ts";
import { INSOLVENCY_2_RULE } from "../insolvency/recovery.ts";
import { type CalendarConfig, DEFAULT_CALENDAR, seasonCalendar } from "../league/calendar.ts";
import { seededOrder } from "../league/schedule.ts";
import { createSeason } from "../league/service.ts";
import {
  BILLING_PREFIX,
  CONTRACT_JOB,
  CONTRACT_RULE,
  contractKey,
  type MarketWindow,
  openMarketWindow,
  runContractDecision,
  type Step,
  settleFreeAgency,
  settleRenewals,
} from "./service.ts";

export interface Phase2SeasonInput {
  leagueId: string;
  slug: string;
  name: string;
  seed: number;
  teamSlugs: string[];
  /** When the season's preseason window opens (the founding phase, if any, comes before). */
  opens: Date;
  budgetPerTeamMicroUsd: number;
  editorialBudgetMicroUsd?: number;
  calendar?: Partial<CalendarConfig>;
  /** A divided season (league/divisions.ts): the clubs of each division, top first (teamSlugs is ignored). */
  divisions?: string[][];
}

/**
 * Creates a Phase 2 season (finance/3, transfer/2) from calendar/1, with its two market windows.
 * Idempotent by slug. insolvency/2 isn't persisted yet, so the season runs no solvency checks: a club
 * short of money shows a negative balance rather than forfeiting (insolvency/1 is never used here).
 */
export async function createPhase2Season(db: Db, input: Phase2SeasonInput) {
  const groups = (input.divisions ?? [input.teamSlugs]).map((g) =>
    seededOrder(
      g.map((slug) => ({ slug })),
      input.seed,
    ).map((t) => t.slug),
  );
  const clubs = groups.flat();
  const cfg: CalendarConfig = { ...DEFAULT_CALENDAR, foundingDays: 0, ...input.calendar, clubs: clubs.length };
  const cal = seasonCalendar(input.divisions ? groups : clubs, input.opens, cfg);
  const { seasonId, created } = await createSeason(db, {
    slug: input.slug,
    name: input.name,
    seed: input.seed,
    budgetPerTeamMicroUsd: input.budgetPerTeamMicroUsd,
    editorialBudgetMicroUsd: input.editorialBudgetMicroUsd,
    teamSlugs: clubs,
    startsAt: cal.rounds[0]!.firstKickoff,
    leagueId: input.leagueId,
    financeRule: "finance/3",
    transferRule: CONTRACT_RULE,
    insolvencyRule: INSOLVENCY_2_RULE,
    fixtures: cal.rounds.flatMap((r) =>
      r.fixtures.map((f) => ({ round: r.round, home: f.home, away: f.away, kickoff: f.kickoff })),
    ),
  });
  if (input.divisions)
    for (const [i, g] of groups.entries())
      await db`update season_teams st set division = ${i + 1} from teams t
        where st.season_id = ${seasonId} and t.id = st.team_id and t.slug = any(${g})`;
  const pre = cal.windows.find((w) => w.kind === "preseason")!;
  const mid = cal.windows.find((w) => w.kind === "midseason")!;
  await openMarketWindow(db, seasonId, "preseason", pre.opens, pre.closes);
  await openMarketWindow(db, seasonId, "midseason", mid.opens, mid.closes);
  return { seasonId, created, calendar: cal };
}

async function clubsOf(db: Db, seasonId: string) {
  return db<{ team_id: string }[]>`select team_id from season_teams where season_id = ${seasonId} order by team_id`;
}

/** Whether every club has a finished run for this step (answered, failed, late or out of budget). */
async function allAnswered(db: Db, w: MarketWindow, step: Step) {
  const clubs = await clubsOf(db, w.season_id);
  const [r] = await db<{ n: number }[]>`
    select count(*)::int as n from agent_runs
    where idempotency_key = any(${clubs.map((c) => contractKey(w.id, step, c.team_id))})
      and (status in ('succeeded', 'skipped_budget') or (status = 'failed' and coalesce(error, '') not like ${`${BILLING_PREFIX}%`}))`;
  return r!.n >= clubs.length;
}

/**
 * How long a step's deadline waits for decisions that failed because a provider account couldn't
 * pay. Meanwhile those clubs are asked again every `retryMinutes`; after it, the safe defaults apply.
 */
export const BILLING_HOLD = { hours: 24, retryMinutes: 30 } as const;

/**
 * Clubs whose decision for this step failed for billing and hasn't succeeded since: their jobs go
 * back in the queue (fresh attempts, after a pause). Returns how many were put back.
 */
async function retryBillingFailures(db: Db, w: MarketWindow, step: Step, now: Date): Promise<number> {
  const keys = (await clubsOf(db, w.season_id)).map((c) => contractKey(w.id, step, c.team_id));
  const failed = await db<{ key: string }[]>`
    select idempotency_key as key from agent_runs
    where idempotency_key = any(${keys}) and status = 'failed' and error like ${`${BILLING_PREFIX}%`}`;
  if (!failed.length) return 0;
  const at = new Date(now.getTime() + BILLING_HOLD.retryMinutes * 60_000);
  await db`
    update jobs set status = 'queued', attempts = 0, run_at = ${at}, finished_at = null, locked_by = null,
      locked_at = null, updated_at = now()
    where idempotency_key = any(${failed.map((f) => f.key)}) and status = 'failed'`;
  return failed.length;
}

export interface WindowTick {
  windowId: string;
  kind: MarketWindow["kind"];
  action: "waiting" | "queued" | "held-billing" | "settled-renewals" | "settled-free-agency";
}

/** Scheduler hook: moves every open transfer/2 window of an active league along (idempotent). */
export async function tickMarketWindows(db: Db, opts: { now?: Date } = {}): Promise<WindowTick[]> {
  const now = opts.now ?? new Date();
  const windows = await db<MarketWindow[]>`
    select w.* from market_windows w join seasons s on s.id = w.season_id join leagues l on l.id = s.league_id
    where w.phase <> 'closed' and s.status in ('scheduled', 'active') and s.paused_at is null
      -- Recruitment rounds run in the inaugural phase, before the league is activated.
      and (l.status = 'active' or (w.kind = 'recruitment' and l.status = 'draft'))
    order by w.opens_at, w.kind, w.round`;
  const out: WindowTick[] = [];
  for (const w of windows) {
    if (now < w.opens_at) {
      out.push({ windowId: w.id, kind: w.kind, action: "waiting" });
      continue;
    }
    if (w.kind === "recruitment") {
      // Offer rounds run in order: each one's signings are settled before the next is asked.
      const [earlier] = await db`
        select 1 from market_windows where season_id = ${w.season_id} and kind = 'recruitment' and round < ${w.round} and phase <> 'closed'`;
      if (earlier) {
        out.push({ windowId: w.id, kind: w.kind, action: "waiting" });
        continue;
      }
    }
    if (w.kind === "midseason") {
      // Only once the first half has been played.
      const [left] = await db`
        select 1 from fixtures where season_id = ${w.season_id} and round < ${w.effective_round} and status <> 'completed' limit 1`;
      if (left) {
        out.push({ windowId: w.id, kind: w.kind, action: "waiting" });
        continue;
      }
    }
    const step = w.phase as Step;
    let due = step === "renewals" ? w.phase_ends_at : w.deadline;
    // A step that starts late (a delayed season, or a midseason window waiting on the first half) still
    // gives every manager its full time: its deadlines move to start now. Only before anyone was asked.
    const [asked] = await db`select 1 from jobs where idempotency_key like ${`contracts:${w.id}:${step}:%`} limit 1`;
    if (!asked && now >= due) {
      const span =
        step === "renewals" || w.kind !== "preseason"
          ? w.deadline.getTime() - w.opens_at.getTime()
          : w.deadline.getTime() - w.phase_ends_at.getTime();
      const deadline = new Date(now.getTime() + span);
      const phaseEnds =
        step === "renewals"
          ? new Date(now.getTime() + (w.phase_ends_at.getTime() - w.opens_at.getTime()))
          : w.phase_ends_at;
      await db`update market_windows set deadline = ${deadline}, phase_ends_at = ${phaseEnds} where id = ${w.id}`;
      due = step === "renewals" ? phaseEnds : deadline;
    }
    // Out of provider credit is not a decision: those clubs are asked again, and the deadline waits
    // for them (up to BILLING_HOLD) instead of applying the safe defaults.
    const billing =
      now.getTime() < due.getTime() + BILLING_HOLD.hours * 3_600_000 &&
      (await retryBillingFailures(db, w, step, now)) > 0;
    if (billing && now >= due) {
      out.push({ windowId: w.id, kind: w.kind, action: "held-billing" });
      continue;
    }
    if (now >= due || (await allAnswered(db, w, step))) {
      if (step === "renewals") await settleRenewals(db, w.id);
      else await settleFreeAgency(db, w.id);
      out.push({
        windowId: w.id,
        kind: w.kind,
        action: step === "renewals" ? "settled-renewals" : "settled-free-agency",
      });
      continue;
    }
    for (const c of await clubsOf(db, w.season_id))
      await enqueue(db, {
        kind: CONTRACT_JOB,
        key: contractKey(w.id, step, c.team_id),
        payload: { windowId: w.id, step, teamId: c.team_id, seasonId: w.season_id },
        maxAttempts: 2,
      });
    out.push({ windowId: w.id, kind: w.kind, action: "queued" });
  }
  return out;
}

export function contractJobHandlers(deps: ManagerDeps): Record<string, JobHandler> {
  return {
    [CONTRACT_JOB]: async (job) => {
      const p = job.payload as { windowId: string; step: Step; teamId: string };
      return { result: { ...(await runContractDecision(deps, p.windowId, p.step, p.teamId)) } };
    },
  };
}
