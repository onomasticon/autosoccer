/**
 * "As soon as ready" pace for one season (seasons.asap_gap_minutes; operator choice, e.g. a new
 * league's inaugural season). Nothing is skipped and nobody gets less time to answer than the work
 * takes: each step simply starts when the one before it has finished, instead of at its calendar time.
 *
 * - A round kicks off `gap` minutes after the previous round's last match (round 1: as soon as it is
 *   next). Its fixtures and every later one move earlier together, so the published fixture list stays
 *   true and the waves within a round keep their spacing.
 * - A market window that feeds the next round (preseason, midseason) opens as soon as that round is
 *   next, with its full length; it still settles early once every club has answered.
 * - Recruitment rounds (the inaugural phase) open as soon as the previous one has settled.
 *
 * Times only ever move earlier. Pre-match decisions still run before a round's matches are released.
 */
import type { Db } from "@autosoccer/db";

const M = 60_000;

/** The season's gap in minutes, or null at calendar pace. */
export async function asapGap(db: Db, seasonId: string): Promise<number | null> {
  const [s] = await db<
    { asap_gap_minutes: number | null }[]
  >`select asap_gap_minutes from seasons where id = ${seasonId}`;
  return s?.asap_gap_minutes ?? null;
}

async function shiftFrom(db: Db, seasonId: string, round: number, ms: number, now: Date) {
  const d = `${ms / 1000} seconds`;
  await db`update fixtures set scheduled_at = scheduled_at + ${d}::interval, updated_at = now()
    where season_id = ${seasonId} and round >= ${round} and status = 'scheduled'`;
  // Windows for later rounds that haven't opened move with the fixtures they feed.
  await db`update market_windows set opens_at = opens_at + ${d}::interval, phase_ends_at = phase_ends_at + ${d}::interval,
      deadline = deadline + ${d}::interval
    where season_id = ${seasonId} and effective_round > ${round} and kind <> 'recruitment' and phase <> 'closed'
      and opens_at > ${now}`;
  if (round === 1) await db`update seasons set starts_at = starts_at + ${d}::interval where id = ${seasonId}`;
}

/**
 * Brings round `round` (the season's next) forward, if the season runs as soon as ready: its market
 * window opens now, or, once that window has closed, its kickoff moves to `gap` minutes after the last
 * result. Idempotent; a no-op at calendar pace.
 */
export async function bringRoundForward(db: Db, seasonId: string, round: number, now: Date): Promise<void> {
  const gap = await asapGap(db, seasonId);
  if (gap === null) return;
  const [w] = await db<{ id: string; opens_at: Date }[]>`
    select id, opens_at from market_windows
    where season_id = ${seasonId} and effective_round = ${round} and kind <> 'recruitment' and phase <> 'closed'
    order by opens_at limit 1`;
  if (w) {
    if (w.opens_at <= now) return; // open: it settles on its own (early once everyone has answered)
    // Recruitment (draft league) must be over before the preseason window opens.
    const [recruiting] = await db`
      select 1 from market_windows where season_id = ${seasonId} and kind = 'recruitment' and phase <> 'closed'`;
    if (recruiting) return;
    const ms = now.getTime() - w.opens_at.getTime();
    await db`update market_windows set opens_at = opens_at + ${`${ms / 1000} seconds`}::interval,
        phase_ends_at = phase_ends_at + ${`${ms / 1000} seconds`}::interval, deadline = deadline + ${`${ms / 1000} seconds`}::interval
      where id = ${w.id}`;
    await shiftFrom(db, seasonId, round, ms, now);
    return;
  }
  const [last] = await db<{ done: Date | null }[]>`
    select max(m.completed_at) as done from matches m join fixtures f on f.id = m.fixture_id
    where f.season_id = ${seasonId} and f.round < ${round}`;
  const target = Math.max(now.getTime(), last?.done ? last.done.getTime() + gap * M : now.getTime());
  const [next] = await db<{ at: Date | null }[]>`
    select min(scheduled_at) as at from fixtures where season_id = ${seasonId} and round = ${round} and status = 'scheduled'`;
  if (!next?.at || next.at.getTime() <= target) return;
  // Whole minutes, so kickoffs read cleanly.
  const ms = Math.ceil(target / M) * M - next.at.getTime();
  if (ms < 0) await shiftFrom(db, seasonId, round, ms, now);
}

/** The next recruitment round opens as soon as the one before it has settled (draft league). */
export async function bringRecruitmentForward(db: Db, seasonId: string, now: Date): Promise<void> {
  if ((await asapGap(db, seasonId)) === null) return;
  const [w] = await db<{ id: string; round: number; opens_at: Date }[]>`
    select id, round, opens_at from market_windows
    where season_id = ${seasonId} and kind = 'recruitment' and phase <> 'closed' order by round limit 1`;
  if (!w || w.opens_at <= now) return;
  const ms = now.getTime() - w.opens_at.getTime();
  const d = `${ms / 1000} seconds`;
  // This round and the ones after it, keeping their lengths.
  await db`update market_windows set opens_at = opens_at + ${d}::interval, phase_ends_at = phase_ends_at + ${d}::interval,
      deadline = deadline + ${d}::interval
    where season_id = ${seasonId} and kind = 'recruitment' and round >= ${w.round} and phase <> 'closed'`;
}
