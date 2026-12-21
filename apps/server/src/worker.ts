/**
 * Worker process: runs background jobs (matches, manager decisions/reviews, articles) and,
 * unless disabled, the leader-elected round scheduler. Run several for throughput/HA.
 */
import { createDb } from "@autosoccer/db";
import { loadConfig, replayStore } from "./config.ts";
import { buildHandlers } from "./jobs/handlers.ts";
import { createWorker } from "./jobs/worker.ts";
import { createLogger } from "./log.ts";
import { editorialLlm, managerLlm, managerLlmFor } from "./modules/agents/index.ts";
import { heartbeat, startScheduler } from "./modules/ops/scheduler.ts";
import { reconcileShows, showsFor } from "./modules/shows/index.ts";
import { storyWriterFor } from "./modules/social/model-writer.ts";
import { speechFor } from "./modules/social/speech.ts";

const config = loadConfig();
const log = createLogger(config.LOG_LEVEL, { svc: "worker" });
const db = createDb(config.DATABASE_URL, { max: config.WORKER_DB_POOL_MAX, caFile: config.DATABASE_CA_CERT_FILE });
const store = replayStore(config);
log.info("replay store", { kind: config.REPLAY_STORE });
log.info("llm provider", {
  provider: config.LLM_PROVIDER,
  manager: config.MANAGER_MODEL,
  editorial: config.EDITORIAL_MODEL,
});

const worker = createWorker({
  db,
  log,
  pollMs: config.WORKER_POLL_MS,
  leaseMs: config.WORKER_LEASE_MS,
  handlers: buildHandlers({
    db,
    store,
    llm: managerLlm(config),
    llmFor: managerLlmFor(config),
    editorialLlm: editorialLlm(config),
    storyWriter: storyWriterFor(db, config),
    speech: speechFor(db, store, config),
    shows: showsFor(db, store, config),
    log,
  }),
});

const beat = setInterval(() => {
  heartbeat(db, worker.workerId, "worker", worker.stats()).catch((e) =>
    log.warn("heartbeat failed", { error: (e as Error).message }),
  );
}, 5000);
await heartbeat(db, worker.workerId, "worker", worker.stats());

const scheduler =
  config.SCHEDULER_ENABLED === "true"
    ? startScheduler(db, {
        intervalMs: config.SCHEDULER_INTERVAL_MS,
        respectSchedule: config.SCHEDULE_RESPECT_KICKOFF === "true",
        // The worker always has the newsroom's job handlers (offline template writer without a key).
        previews: true,
        managerOpportunities:
          config.MANAGER_SEASON_STRATEGY === "on" ? { management: config.MANAGER_MANAGEMENT === "on" } : undefined,
        rollover:
          config.SEASON_ROLLOVER === "true"
            ? {
                managerModel: config.MANAGER_MODEL,
                editorialModel: config.EDITORIAL_MODEL,
                roundMinutes: config.SEASON_ROUND_MINUTES,
                cadence: config.SEASON_CADENCE,
              }
            : undefined,
        log: log.child({ component: "scheduler" }),
        schedulerId: `${worker.workerId}:scheduler`,
      })
    : null;

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log.info("stopping", { signal: sig });
    worker.stop();
  });
}
// Round shows (show/1): produce any missing editions for the latest completed round on startup,
// without waiting for the next round to finish.
await reconcileShows(db)
  .then((q) => q.length && log.info("round shows queued on startup", { jobs: q }))
  .catch((e: Error) => log.error("round show reconciliation failed", { error: e.message }));
await worker.start();
clearInterval(beat);
await scheduler?.stop();
await db.end({ timeout: 5 });
