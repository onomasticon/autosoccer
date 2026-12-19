/**
 * pause/1 (#99): pause a season between kickoffs and resume it later, in any phase of a Phase 2
 * season (before round 1, midseason, either market window).
 *
 * - Pausing stops the scheduler from releasing any new round or moving the season's market windows
 *   along. Matches already playing finish; decision jobs already queued still run.
 * - Resuming moves every fixture that hasn't started, and every market window that isn't closed,
 *   later by exactly the paused time. Gaps between waves and rounds, the order of windows and rounds,
 *   and each manager's remaining decision time are unchanged.
 *
 * Both are idempotent and recorded in season_pauses. Nothing played is rewritten.
 */
import type { Db } from "@autosoccer/db";

export const PAUSE_RULE = "pause/1";

export type PauseResult =
  | { status: "paused"; since: Date }
  | { status: "already-paused"; since: Date }
  | { status: "not-found" | "not-running" };

export async function pauseSeason(db: Db, seasonId: string, reason: string, now = new Date()): Promise<PauseResult> {
  if (!reason.trim()) throw new Error("a pause needs a stated reason");
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const [s] = await t<{ status: string; paused_at: Date | null }[]>`
      select status, paused_at from seasons where id = ${seasonId} for update`;
    if (!s) return { status: "not-found" };
    if (s.paused_at) return { status: "already-paused", since: s.paused_at };
    if (!["scheduled", "active"].includes(s.status)) return { status: "not-running" };
    await t`update seasons set paused_at = ${now}, paused_reason = ${reason.trim()} where id = ${seasonId}`;
    await t`insert into season_pauses (season_id, rule, reason, paused_at)
      values (${seasonId}, ${PAUSE_RULE}, ${reason.trim()}, ${now})`;
    return { status: "paused", since: now };
  });
}

export type ResumeResult =
  | { status: "resumed"; shiftSeconds: number; fixtures: number; windows: number }
  | { status: "not-paused" | "not-found" };

export async function resumeSeason(db: Db, seasonId: string, now = new Date()): Promise<ResumeResult> {
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const [s] = await t<{ paused_at: Date | null }[]>`select paused_at from seasons where id = ${seasonId} for update`;
    if (!s) return { status: "not-found" };
    if (!s.paused_at) return { status: "not-paused" };
    const shift = Math.max(0, Math.round((now.getTime() - s.paused_at.getTime()) / 1000));
    const interval = `${shift} seconds`;
    const fixtures = await t`
      update fixtures set scheduled_at = scheduled_at + ${interval}::interval, updated_at = now()
      where season_id = ${seasonId} and status in ('scheduled', 'ready') and scheduled_at is not null
      returning id`;
    const windows = await t`
      update market_windows set opens_at = opens_at + ${interval}::interval,
        phase_ends_at = phase_ends_at + ${interval}::interval, deadline = deadline + ${interval}::interval
      where season_id = ${seasonId} and phase <> 'closed'
      returning id`;
    await t`update seasons set paused_at = null, paused_reason = null where id = ${seasonId}`;
    await t`update season_pauses set resumed_at = ${now}, shift_seconds = ${shift}
      where season_id = ${seasonId} and resumed_at is null`;
    return { status: "resumed", shiftSeconds: shift, fixtures: fixtures.length, windows: windows.length };
  });
}
