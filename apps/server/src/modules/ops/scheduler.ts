/**
 * Unattended season orchestration. A scheduler tick advances every scheduled/active season:
 * it waits for each round's kickoff time, runs the managers' pre-match decisions, releases
 * the round's matches to the job queue, and completes the season after the last result.
 * Post-match reviews and articles are enqueued by the match jobs themselves.
 *
 * Any number of worker processes may run the scheduler: a Postgres advisory lock elects one
 * leader per tick, so rounds are never double-released.
 */

import type { Db } from "@autosoccer/db";
import type { Logger } from "../../log.ts";
import { tickManagerOpportunities } from "../agents/opportunities.ts";
import { managerRoundHook } from "../agents/service.ts";
import { syncMedia } from "../cast/media.ts";
import { syncStaff } from "../cast/staff.ts";
import { syncCast } from "../cast/sync.ts";
import { tickMarketWindows } from "../contracts/scheduler.ts";
import { enqueueNews } from "../editorial/news.ts";
import { enqueuePreviews } from "../editorial/service.ts";
import { tickInaugural } from "../founding/inaugural.ts";
import { rolloverPhase2 } from "../founding/rollover.ts";
import { refreshUpcomingSeason, rolloverSeason } from "../league/rollover.ts";
import { type AdvanceResult, advanceSeason } from "../league/service.ts";
import { reconcileShows } from "../shows/reconcile.ts";
import { applySentiment } from "../social/consequences.ts";
import { tickStories } from "../social/engine.ts";
import { tickOffDays } from "../social/offday.ts";
import { settlePredictions } from "../social/publish.ts";
import { tickTransfers } from "../transfers/window.ts";

const LEADER_LOCK = 727275;

export interface TickResult {
  leader: boolean;
  seasons: Array<{ slug: string; result: AdvanceResult }>;
  /** Slug of a season created by rollover in this tick. */
  rolledOver?: string | null;
}

export interface TickOptions {
  respectSchedule: boolean;
  log?: Logger;
  now?: Date;
  /** When set, a completed league starts its next season (see league/rollover.ts). */
  rollover?: {
    managerModel: string;
    editorialModel: string;
    roundMinutes?: number;
    cadence?: "interval" | "weekly" | "twice-weekly";
  };
  /** Enqueue match previews and league news (needs the editorial job handlers). */
  previews?: boolean;
  /** Manager opportunities (#197): season strategies, and daily management unless it's off. */
  managerOpportunities?: { management: boolean };
}

export async function schedulerTick(db: Db, opts: TickOptions): Promise<TickResult> {
  const conn = await db.reserve();
  try {
    const [lock] = await conn<{ ok: boolean }[]>`select pg_try_advisory_lock(${LEADER_LOCK}) as ok`;
    if (!lock!.ok) return { leader: false, seasons: [] };
    try {
      if (opts.rollover) await refreshUpcomingSeason(db, { managerModel: opts.rollover.managerModel, log: opts.log });
      // Transfer windows between seasons: open, move phases along, settle at the deadline. A failed
      // settlement is retried next tick; round 1 of that season waits for it (advanceSeason).
      await tickTransfers(db, { now: opts.now }).catch((e: Error) =>
        opts.log?.error("transfer window tick failed; retrying next tick", { error: e.message }),
      );
      // A draft league's inaugural phase: founding rounds, the season, the pool and the safety net.
      await tickInaugural(db, { now: opts.now }).catch((e: Error) =>
        opts.log?.error("inaugural tick failed; retrying next tick", { error: e.message }),
      );
      // transfer/2 market windows (Phase 2 leagues): queue decisions, settle at answers or deadline.
      await tickMarketWindows(db, { now: opts.now }).catch((e: Error) =>
        opts.log?.error("market window tick failed; retrying next tick", { error: e.message }),
      );
      const seasons = await db<{ id: string; slug: string }[]>`
        select s.id, s.slug from seasons s join leagues l on l.id = s.league_id
        where s.status in ('scheduled', 'active') and l.status = 'active'
          and s.paused_at is null -- pause/1: a paused season releases nothing new
        order by s.starts_at nulls last, s.created_at`;
      const hook = managerRoundHook(db);
      const out: TickResult["seasons"] = [];
      for (const s of seasons) {
        const result = await advanceSeason(db, s.id, {
          respectSchedule: opts.respectSchedule,
          now: opts.now,
          beforeRound: hook,
        });
        out.push({ slug: s.slug, result });
        if (opts.previews) await enqueuePreviews(db, s.id);
        if (result.state === "blocked") {
          opts.log?.error(
            "season blocked: a match failed permanently — run `bun run ops requeue` after fixing the cause",
            {
              season: s.slug,
              round: result.round,
              fixtures: result.failed,
            },
          );
        } else if (result.state === "completed") {
          opts.log?.info("season completed", { season: s.slug });
        }
      }
      const rolledOver = opts.rollover
        ? await rolloverSeason(db, { ...opts.rollover, now: opts.now, log: opts.log })
        : null;
      // A new league's next season (rollover/1), once its newest season completes.
      await rolloverPhase2(db, { now: opts.now, log: opts.log }).catch((e: Error) =>
        opts.log?.error("phase 2 rollover failed; retrying next tick", { error: e.message }),
      );
      // cast/1: a person for every new player and manager (idempotent, additive).
      await syncCast(db)
        .then(() => syncMedia(db))
        .then(() => syncStaff(db))
        .then(() => settlePredictions(db))
        .then(() => applySentiment(db))
        .catch((e: Error) => opts.log?.error("cast sync failed; retrying next tick", { error: e.message }));
      // story/1: developing stories from the latest completed round (never touches matches).
      await tickStories(db, { now: opts.now, enqueue: true }).catch((e: Error) =>
        opts.log?.error("story engine failed; retrying next tick", { error: e.message }),
      );
      // Off-day creator stories: a prospect watch and a look back, on days without a round.
      await tickOffDays(db, opts.now).catch((e: Error) =>
        opts.log?.error("off-day stories failed; retrying next tick", { error: e.message }),
      );
      // Manager opportunities (#197): the season strategy in the preseason, daily management.
      if (opts.managerOpportunities)
        await tickManagerOpportunities(db, { now: opts.now, management: opts.managerOpportunities.management }).catch(
          (e: Error) => opts.log?.error("manager opportunities failed; retrying next tick", { error: e.message }),
        );
      // Round shows (show/1): both programmes for every newly completed round.
      await reconcileShows(db, { now: opts.now }).catch((e: Error) =>
        opts.log?.error("round shows failed; retrying next tick", { error: e.message }),
      );
      // League news (champions, league changes, takeovers, bankruptcies, the window, club money).
      if (opts.previews) await enqueueNews(db);
      return { leader: true, seasons: out, rolledOver };
    } finally {
      await conn`select pg_advisory_unlock(${LEADER_LOCK})`;
    }
  } finally {
    conn.release();
  }
}

export interface HeartbeatStats {
  succeeded: number;
  failed: number;
  lastKind: string | null;
}

export async function heartbeat(db: Db, workerId: string, role: "worker" | "scheduler", stats?: HeartbeatStats) {
  await db`
    insert into worker_heartbeats (worker_id, role, jobs_succeeded, jobs_failed, last_job_kind)
    values (${workerId}, ${role}, ${stats?.succeeded ?? 0}, ${stats?.failed ?? 0}, ${stats?.lastKind ?? null})
    on conflict (worker_id) do update set last_seen = now(), jobs_succeeded = excluded.jobs_succeeded,
      jobs_failed = excluded.jobs_failed, last_job_kind = coalesce(excluded.last_job_kind, worker_heartbeats.last_job_kind)`;
}

/** Scheduler loop (stop() to end). Runs alongside the job worker in the worker process. */
export function startScheduler(db: Db, opts: TickOptions & { intervalMs: number; schedulerId: string }) {
  let running = true;
  const loop = (async () => {
    while (running) {
      try {
        await schedulerTick(db, opts);
        await heartbeat(db, opts.schedulerId, "scheduler");
      } catch (e) {
        opts.log?.error("scheduler tick failed", { error: (e as Error).message });
      }
      await new Promise((r) => setTimeout(r, opts.intervalMs));
    }
  })();
  return {
    stop: async () => {
      running = false;
      await loop;
    },
  };
}
