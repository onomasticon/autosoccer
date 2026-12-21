/**
 * Launch and continuity for the round shows (show/1). Runs on worker startup and every scheduler
 * tick: for each active league, the latest season with results (looking back past a new season with
 * none), its latest completed round, and every completed round after the newest edition, get both
 * programmes queued, ahead of other work. Nothing is backfilled further than that, no season is
 * reopened and no match is rerun. Failed or stalled editions are queued again (up to MAX_ATTEMPTS).
 */
import type { Programme } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { enqueue } from "../../jobs/queue.ts";
import { completedRounds } from "./facts.ts";
import { ensureEdition, type ProduceDeps, produceEdition, STALL_MINUTES } from "./produce.ts";

export const SHOW_JOB = "shows.edition";
export const MAX_ATTEMPTS = 3;
/** Programmes produced for every round. */
export const ACTIVE_PROGRAMMES: Programme[] = ["rewind", "after-the-whistle"];

export async function reconcileShows(db: Db, opts: { now?: Date; programmes?: Programme[] } = {}): Promise<string[]> {
  const now = opts.now ?? new Date();
  const queued: string[] = [];
  const leagues = await db<{ id: string }[]>`select id from leagues where status = 'active' order by created_at`;
  for (const l of leagues) {
    // The latest season with a completed round.
    const seasons = await db<{ id: string }[]>`
      select s.id from seasons s where s.league_id = ${l.id} and s.status in ('active', 'completed')
      order by s.created_at desc limit 3`;
    let target: { seasonId: string; rounds: number[] } | null = null;
    for (const s of seasons) {
      const rounds = await completedRounds(db, s.id);
      if (rounds.length) {
        target = { seasonId: s.id, rounds };
        break;
      }
    }
    if (!target) continue; // an empty competition: the first completed round launches both
    for (const programme of opts.programmes ?? ACTIVE_PROGRAMMES) {
      const [newest] = await db<{ round: number }[]>`
        select max(round) as round from show_editions
        where season_id = ${target.seasonId} and programme = ${programme} and status <> 'superseded'`;
      const latest = target.rounds.at(-1)!;
      const from = newest?.round ?? latest;
      for (const round of target.rounds.filter((r) => r >= from)) {
        const e = await ensureEdition(db, target.seasonId, round, programme);
        if (e.status === "published") continue;
        const stalled =
          e.status === "preparing" && e.attempts > 0 && now.getTime() - e.updated_at.getTime() > STALL_MINUTES * 60_000;
        const due =
          (e.status === "preparing" && e.attempts === 0) ||
          stalled ||
          (e.status === "failed" && e.attempts < MAX_ATTEMPTS);
        if (!due) continue;
        const key = `${SHOW_JOB}:${programme}:${target.seasonId}:${round}:${e.attempts}`;
        // run_at in the past: ahead of routine work in the queue.
        const { created } = await enqueue(db, {
          kind: SHOW_JOB,
          key,
          payload: { seasonId: target.seasonId, round, programme },
          runAt: new Date(0),
          maxAttempts: 1,
        });
        if (created) queued.push(key);
      }
    }
  }
  return queued;
}

export function showJobHandler(deps: ProduceDeps) {
  return async (job: { payload: unknown }) => {
    const p = job.payload as { seasonId: string; round: number; programme: Programme };
    const r = await produceEdition(deps, p);
    if (r.status === "failed") throw new Error(`${r.slug}: ${r.error}`);
    return { result: r };
  };
}
