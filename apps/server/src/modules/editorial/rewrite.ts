/**
 * Rewriting a published article (operator): the old version is withdrawn (rejected, kept for audit),
 * its run is set aside under `<key>:superseded:<run id>`, and its job is queued again, so the
 * newsroom writes it afresh from its current facts. The old version's address redirects to the new
 * one (editorial/routes.ts), so links keep working.
 */
import type { Db } from "@autosoccer/db";
import { enqueue } from "../../jobs/queue.ts";

export const SUPERSEDED = ":superseded:";

/** Returns how many published versions were withdrawn. Refused while the job is queued or running. */
export async function rewriteByKey(
  db: Db,
  input: { jobKind: string; key: string; payload: Record<string, unknown> },
): Promise<number> {
  const { jobKind, key, payload } = input;
  return db.begin(async (tx) => {
    const t = tx as unknown as Db;
    const [job] = await t`select 1 from jobs where idempotency_key = ${key} and status in ('queued', 'running')`;
    if (job) throw new Error(`${key} is already queued or running`);
    const withdrawn = await t`update articles set status = 'rejected'
      where status <> 'rejected' and agent_run_id in (select id from agent_runs where idempotency_key = ${key}) returning id`;
    await t`update agent_runs set idempotency_key = ${key} || ${SUPERSEDED} || id::text where idempotency_key = ${key}`;
    const requeued = await t`update jobs set status = 'queued', attempts = 0, run_at = now(), result = null,
        payload = ${t.json(payload as never)},
        last_error = null, finished_at = null, locked_by = null, locked_at = null, updated_at = now()
      where idempotency_key = ${key} returning id`;
    if (!requeued.length) await enqueue(t, { kind: jobKind, key, payload, maxAttempts: 3 });
    return withdrawn.length;
  });
}

/** The current version of a rewritten article: the slug of the published article its key now has. */
export async function currentVersion(db: Db, slug: string): Promise<string | null> {
  const [r] = await db<{ slug: string }[]>`
    select n.slug from articles o join agent_runs ro on ro.id = o.agent_run_id
    join agent_runs rn on rn.idempotency_key = split_part(ro.idempotency_key, ${SUPERSEDED}, 1)
    join articles n on n.agent_run_id = rn.id and n.status = 'published' and n.published_at <= now()
    where o.slug = ${slug} and o.status = 'rejected' and position(${SUPERSEDED} in ro.idempotency_key) > 0
    limit 1`;
  return r?.slug ?? null;
}
