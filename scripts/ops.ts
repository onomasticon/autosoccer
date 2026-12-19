/**
 * Operator CLI against DATABASE_URL.
 *   bun run ops status                       # seasons, queue, failures, workers, spend
 *   bun run ops requeue [--kind match.play]  # retry permanently failed jobs (after fixing the cause)
 *   bun run ops news:rewrite --topic retirements --season founders-season-2 [--team <slug>] [--confirm]
 *                                            # withdraw a published news story and write it again from
 *                                            # its current facts (the old version stays on record, rejected)
 *   bun run ops rounds:rewrite --season founders-season-1 [--confirm]
 *                                            # the same for a season's round pieces (analysis, columns)
 *   bun run ops budget:topup --season founders-season-1 --to 35 [--team <slug>] --memo "…" [--confirm]
 *                                            # raise a season's editorial (or a club's) budget to $35:
 *                                            # the difference is a 'topup' entry in the compute ledger
 *   bun run ops tick [--ignore-kickoff]      # run one scheduler tick by hand
 *   bun run ops editorial:audit [--json]     # re-check published articles against the fact checker (read-only)
 *   bun run ops watch [--since 2] [--json]   # model-run failures by kind; exits 1 when one needs a person
 *                                            # (out of credit, a high failure rate, a job that gave up)
 *   bun run ops prompts:audit [--season <slug>] [--json]
 *                                            # build every manager's next prompt (no model call) and check
 *                                            # it against the database; exits 1 on any issue
 *   bun run ops models:check [--within 4] [--json]
 *                                            # call every active manager model (and the editorial model)
 *                                            # once; exits 1 if any can't be reached. With --within, does
 *                                            # nothing unless a kickoff is due within that many hours
 *   bun run ops reschedule --cadence weekly [--season season-1] [--from ISO] [--dry-run]
 *                                            # move rounds that haven't started onto a cadence (UTC);
 *                                            # started rounds keep their recorded kickoffs
 *   bun run ops pause --season founders-season-2 --reason "…" [--confirm]
 *                                            # pause/1: nothing new kicks off and the season's market
 *                                            # windows stand still; shown on the site with the reason
 *   bun run ops resume --season founders-season-2 [--confirm]
 *                                            # moves every unplayed kickoff and open window later by the
 *                                            # paused time, then the season carries on
 *   bun run ops controller:switch --season founders-season-2 --from 10 [--confirm]
 *                                            # play controller 3.1 (keepers that defend shots from any
 *                                            # distance) from round 10; refused if that round is released
 */

import type { NewsTopic } from "@autosoccer/contracts";
import { createDb } from "@autosoccer/db";
import { loadConfig } from "../apps/server/src/config.ts";
import { createLogger } from "../apps/server/src/log.ts";
import { editorialLlm, managerLlmFor } from "../apps/server/src/modules/agents/index.ts";
import { formatUsd } from "../apps/server/src/modules/agents/pricing.ts";
import { auditPublishedArticles } from "../apps/server/src/modules/editorial/audit.ts";
import { newsKey, rewriteNews } from "../apps/server/src/modules/editorial/news.ts";
import { rewriteRoundPieces } from "../apps/server/src/modules/editorial/service.ts";
import { parseCadence, rescheduleUnplayed } from "../apps/server/src/modules/league/cadence.ts";
import { pauseSeason, resumeSeason } from "../apps/server/src/modules/league/pause.ts";
import { seasonBySlug } from "../apps/server/src/modules/league/read.ts";
import { topUp } from "../apps/server/src/modules/ledger/service.ts";
import { switchController } from "../apps/server/src/modules/matches/controller.ts";
import { auditPrompts } from "../apps/server/src/modules/ops/audit.ts";
import { checkModels, nextKickoff } from "../apps/server/src/modules/ops/models.ts";
import { schedulerTick } from "../apps/server/src/modules/ops/scheduler.ts";
import { opsStatus, requeueFailed } from "../apps/server/src/modules/ops/status.ts";
import { watchRuns } from "../apps/server/src/modules/ops/watch.ts";

const cmd = process.argv[2] ?? "status";
const flag = (n: string) => process.argv.includes(`--${n}`);
const opt = (n: string) => (flag(n) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined);
const config = loadConfig();
const db = createDb(config.DATABASE_URL, { max: 2, caFile: config.DATABASE_CA_CERT_FILE });
try {
  if (cmd === "status") {
    const s = await opsStatus(db);
    console.log(`healthy: ${s.healthy ? "yes" : "NO"}  (${s.generatedAt})\n\nseasons`);
    for (const x of s.seasons)
      console.log(
        `  ${x.slug.padEnd(12)} ${x.status.padEnd(10)} ${x.fixturesCompleted}/${x.fixturesTotal} played${x.nextRound ? ` · next round ${x.nextRound}${x.nextKickoff ? ` at ${x.nextKickoff}` : ""}` : ""}`,
      );
    console.log("\njobs");
    for (const j of s.jobs.byKindAndStatus) console.log(`  ${j.kind.padEnd(22)} ${j.status.padEnd(10)} ${j.n}`);
    console.log(`  retrying: ${s.jobs.retrying}`);
    for (const f of s.jobs.failed) console.log(`  FAILED ${f.key} (attempts ${f.attempts}): ${f.error}`);
    console.log("\nworkers");
    for (const w of s.workers)
      console.log(
        `  ${w.alive ? "●" : "○"} ${w.id} [${w.role}] seen ${w.lastSeenSecondsAgo}s ago · ok ${w.succeeded} · failed ${w.failed}`,
      );
    console.log("\nagents");
    for (const a of s.agents)
      console.log(
        `  ${a.kind.padEnd(10)} ${a.status.padEnd(15)} ${String(a.runs).padStart(4)} runs  ${formatUsd(a.costMicroUsd)}`,
      );
    if (s.budget) {
      const e = s.budget.editorial;
      console.log(
        `\neditorial budget (${s.budget.season}): ${formatUsd(e.spentMicroUsd)} spent of ${formatUsd(e.grantedMicroUsd)} · ${formatUsd(e.remainingMicroUsd)} left${e.reservedMicroUsd ? ` · ${formatUsd(e.reservedMicroUsd)} reserved` : ""}`,
      );
    }
  } else if (cmd === "news:rewrite") {
    const topic = opt("topic") as NewsTopic | undefined;
    const season = await seasonBySlug(db, opt("season") ?? "");
    if (!topic || !season) throw new Error("give --topic and --season");
    let teamId: string | null = null;
    if (opt("team")) {
      const [t] = await db<{ id: string }[]>`select id from teams where slug = ${opt("team")!}`;
      if (!t) throw new Error(`no team ${opt("team")}`);
      teamId = t.id;
    }
    const subject = { topic, seasonId: season.id, teamId };
    const [a] = await db<{ headline: string }[]>`
      select a.headline from articles a join agent_runs r on r.id = a.agent_run_id
      where r.idempotency_key = ${newsKey(subject)} and a.status = 'published'`;
    console.log(`  ${topic} news for ${season.slug}: ${a ? `"${a.headline}"` : "nothing published yet"}`);
    if (!flag("confirm")) console.log("  dry run: re-run with --confirm to withdraw it and write it again");
    else
      console.log(
        `  withdrew ${await rewriteNews(db, subject)} published version(s); the story is queued to be written again`,
      );
  } else if (cmd === "rounds:rewrite") {
    const season = await seasonBySlug(db, opt("season") ?? "");
    if (!season) throw new Error("give --season");
    const [n] = await db<{ n: number }[]>`
      select count(*)::int as n from articles where season_id = ${season.id} and status = 'published' and kind in ('analysis', 'column')`;
    console.log(`  ${season.slug}: ${n!.n} published round pieces (analysis and columns)`);
    if (!flag("confirm")) console.log("  dry run: re-run with --confirm to withdraw them and write them again");
    else console.log(`  queued rounds ${(await rewriteRoundPieces(db, season.id)).join(", ")} to be written again`);
  } else if (cmd === "budget:topup") {
    const season = await seasonBySlug(db, opt("season") ?? "");
    if (!season) throw new Error("give --season");
    const to = Math.round(Number(opt("to")) * 1_000_000);
    let teamId: string | null = null;
    if (opt("team")) {
      const [t] = await db<{ id: string }[]>`select id from teams where slug = ${opt("team")!}`;
      if (!t) throw new Error(`no team ${opt("team")}`);
      teamId = t.id;
    }
    const r = await topUp(db, {
      seasonId: season.id,
      teamId,
      toMicroUsd: to,
      memo: opt("memo") ?? "",
      dryRun: !flag("confirm"),
    });
    const usd = (n: number) => `$${(n / 1_000_000).toFixed(2)}`;
    console.log(
      `  ${season.slug} ${teamId ? `${opt("team")}'s` : "editorial"} budget: ${usd(r.from)} → ${usd(r.to)} (${r.applied ? "added" : "would add"} ${usd(r.added)})`,
    );
    if (!r.applied) console.log("  dry run: re-run with --confirm to record the top-up");
  } else if (cmd === "requeue") {
    console.log(`requeued ${await requeueFailed(db, { kind: opt("kind") })} failed job(s)`);
  } else if (cmd === "tick") {
    const r = await schedulerTick(db, { respectSchedule: !flag("ignore-kickoff"), log: createLogger("info") });
    console.log(JSON.stringify(r, null, 2));
  } else if (cmd === "editorial:audit") {
    const findings = await auditPublishedArticles(db);
    if (flag("json")) console.log(JSON.stringify(findings, null, 2));
    else {
      for (const f of findings) {
        console.log(`✗ ${f.slug} [${f.kind}] ${f.headline}`);
        for (const e of f.errors) console.log(`    - ${e}`);
      }
      console.log(`${findings.length} published article(s) fail the current checks`);
    }
  } else if (cmd === "pause" || cmd === "resume") {
    const slug = opt("season");
    const season = slug ? await seasonBySlug(db, slug) : null;
    if (!season) throw new Error("--season <slug> is required and must exist");
    if (opt("confirm") !== slug && !flag("confirm")) {
      console.log(`would ${cmd} ${slug}; pass --confirm to do it`);
    } else if (cmd === "pause") {
      const reason = opt("reason");
      if (!reason) throw new Error('--reason "…" is required: it is shown on the site');
      console.log(JSON.stringify(await pauseSeason(db, season.id, reason)));
    } else {
      console.log(JSON.stringify(await resumeSeason(db, season.id)));
    }
  } else if (cmd === "reschedule") {
    const season = await seasonBySlug(db, opt("season") ?? "season-1");
    if (!season) throw new Error("no such season");
    const r = await rescheduleUnplayed(
      db,
      season.id,
      parseCadence(opt("cadence") ?? "weekly", Number(opt("interval") ?? 60)),
      {
        from: opt("from") ? new Date(opt("from")!) : undefined,
        dryRun: flag("dry-run"),
      },
    );
    console.log(
      `${flag("dry-run") ? "would move" : "moved"} ${r.changes.length} round(s); untouched (started): ${r.untouchedRounds.join(", ") || "none"}`,
    );
    for (const c of r.changes) console.log(`  R${c.round}: ${c.from ?? "unscheduled"} → ${c.to}`);
  } else if (cmd === "watch") {
    const w = await watchRuns(db, { sinceHours: Number(opt("since") ?? 2) });
    if (flag("json")) console.log(JSON.stringify(w, null, 2));
    else {
      console.log(`runs in the last ${w.sinceHours}h (${w.generatedAt})`);
      for (const [purpose, r] of Object.entries(w.runs))
        console.log(`  ${purpose.padEnd(11)} ok ${r.succeeded} · failed ${r.failed} · skipped ${r.skipped}`);
      for (const f of w.failures)
        console.log(
          `  ${f.class.padEnd(10)} ${f.purpose} on ${f.model}: ${f.runs} (${f.clubs.join(", ")}) e.g. ${f.example}`,
        );
      for (const j of w.failedJobs) console.log(`  job FAILED ${j.key}: ${j.error}`);
      console.log(w.alerts.length ? `\nALERTS\n${w.alerts.map((a) => `  - ${a}`).join("\n")}` : "\nno alerts");
    }
    if (w.alerts.length) process.exitCode = 1;
  } else if (cmd === "prompts:audit") {
    const season = opt("season") ? await seasonBySlug(db, opt("season")!) : null;
    if (opt("season") && !season) throw new Error(`no season ${opt("season")}`);
    const a = await auditPrompts(db, { seasonId: season?.id });
    if (flag("json")) console.log(JSON.stringify(a, null, 2));
    else {
      console.log(`checked ${a.checked} manager prompt(s) (${a.generatedAt})`);
      for (const i of a.issues) console.log(`  ${i.check.padEnd(12)} ${i.season} · ${i.team}: ${i.detail}`);
      if (!a.issues.length) console.log("no issues");
    }
    if (a.issues.length) process.exitCode = 1;
  } else if (cmd === "models:check") {
    const within = opt("within");
    const kickoff = await nextKickoff(db);
    const hoursAway = kickoff ? (kickoff.getTime() - Date.now()) / 3_600_000 : null;
    if (within && (hoursAway === null || hoursAway > Number(within))) {
      console.log(
        kickoff
          ? `next kickoff ${kickoff.toISOString()} is ${hoursAway!.toFixed(1)}h away, not within ${within}h: nothing to check`
          : "no kickoff scheduled: nothing to check",
      );
    } else {
      const r = await checkModels(db, { llmFor: managerLlmFor(config), editorial: editorialLlm(config) });
      if (flag("json")) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(`checked ${r.checks.length} model(s) (${r.generatedAt}) · next kickoff ${r.nextKickoff ?? "none"}`);
        for (const c of r.checks)
          console.log(
            `  ${c.ok ? (c.skipped ? "-" : "✓") : "✗"} ${c.model.padEnd(30)} ${c.skipped ? "offline, not called" : `${(c.ms / 1000).toFixed(1)}s`}  ${c.users.join(", ")}${c.ok ? "" : `\n      ${c.class}: ${c.error}`}`,
          );
        console.log(r.alerts.length ? `\nALERTS\n${r.alerts.map((a) => `  - ${a}`).join("\n")}` : "\nall reachable");
      }
      if (r.alerts.length) process.exitCode = 1;
    }
  } else if (cmd === "controller:switch") {
    const season = await seasonBySlug(db, opt("season") ?? "");
    if (!season) throw new Error("no such season (--season <slug>)");
    const from = Number(opt("from"));
    const r = await switchController(db, season.id, from, { dryRun: !flag("confirm") });
    console.log(
      `${flag("confirm") ? "switched" : "would switch (add --confirm)"} ${season.slug} to controller 3.1 from round ${r.fromRound} (was ${r.was === null ? "3.0 throughout" : `from round ${r.was}`})`,
    );
  } else throw new Error(`unknown command ${cmd}`);
} finally {
  await db.end();
}
