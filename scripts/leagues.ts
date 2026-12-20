/**
 * League lifecycle commands (#93) against the configured DATABASE_URL. Every command is a dry run
 * unless it is given `--confirm <league-slug>`: it prints the preflight checks and the changes it
 * would make, and exits non-zero if a check fails.
 *
 *   bun run leagues list
 *   bun run leagues inventory --league original
 *   bun run leagues create --league founders --name "The Founders League" [--division "Division 1" --tier 1] [--confirm founders]
 *   bun run leagues final-season --league original --season season-30 [--confirm original]
 *   bun run leagues end-season --league original --season season-17 [--confirm original]
 *       # stops the league's current season part-way and concludes the league: played matches stay,
 *       # unplayed fixtures go, and the season has no champion (status ended_early)
 *   bun run leagues conclude --league original [--confirm original]
 *   bun run leagues archive --league original --backup db/2026-12-01T03:00:00Z.dump [--confirm original]
 *   bun run leagues verify --league original      # an archived league still matches its archive inventory
 *   bun run leagues unarchive --league original [--confirm original]   # rollback of an archive
 *   bun run leagues inaugural --league founders --opens 2027-01-04T09:00:00Z --seed 7 [--models a,b,c] [--budget-usd 10] [--editorial-usd 25] [--first-preseason-hours 12] [--confirm founders]
 *       # defaults: every allocated registry model (not the reserve), and LAUNCH_CAPS (founding/inaugural.ts)
 *       # schedules the inaugural phase (founding, recruitment, safety net); `status` shows where it is
 *   bun run leagues inaugural-status --league founders
 *
 *   Club identities (founding/2, apps/server/src/modules/founding/review.ts): the operator approves
 *   every club a founder proposes, or turns it down with a reason the founder sees next round.
 *   bun run leagues names --league founders [--review on|off --confirm founders]
 *   bun run leagues approve --league founders --founder <model> --confirm founders
 *   bun run leagues reject --league founders --founder <model> --reason "…" --confirm founders
 *   bun run leagues founding-round --league founders [--at <ISO>] --confirm founders   # open the next round now
 *   bun run leagues refound --league founders (--founder <model> | --all) --reason "…" --confirm founders
 *   bun run leagues invite --league founders --model <model> [--replace <model>] --confirm founders
 *   bun run leagues handover --league founders --from <model> --to <model> --reason "…" [--midseason] [--confirm founders]
 *       # hands a founded club to another (qualified) model: club, squad, records and charter stay
 *       # (founding/handover.ts); refused once the club has played in an unfinished season unless --midseason
 *
 *   bun run leagues name-managers --league founders [--models a,b] [--again a,b] [--confirm founders]
 *       # asks each manager still going by its model id to choose its own name (founding/manager-name.ts);
 *       # live calls, one per manager (up to 3 if a name is turned down). The dry run lists who'd be asked.
 *       # --again clears those models' chosen names first, so they choose again.
 *
 *   bun run leagues refresh-crests --league founders [--models a,b] [--confirm founders]
 *       # asks each founded club's manager once whether to adopt a catalogue motif crest from the
 *       # league's next season, or keep its crest (league/crest-refresh.ts): one paid call per club
 *   bun run leagues rebrand --league founders --team <slug|model> --name "…" --short ABC [--city "…"] [--slug new-slug] [--glyph AB] --memo "…" [--amend-latest] [--confirm founders]
 *       # renames a club from the league's current season on (league/rebrand.ts): id, slug, squad and
 *       # records stay; the old name stays on past seasons. A new slug keeps the old one as a redirect.
 *       # Re-running in the same season amends its rename. Refused once the club has played in it.
 *
 *   bun run leagues backdate-renames --league founders --from founders-season-2 --to founders-season-1 --memo "…" [--confirm founders]
 *       # the renames of one season apply from an earlier one instead (league/rebrand.ts)
 *   bun run leagues rename-articles --league founders --seasons founders-season-1,founders-season-2 [--was "…" --now "…"] [--confirm founders]
 *       # swaps clubs' founding names for their names now in those seasons' articles (rejected versions stay)
 *
 *   bun run leagues divide --league founders --season founders-season-2 --by founders-season-1 --promoted 2 [--divisions 2] [--slots 20] [--confirm founders]
 *       # divides a season before its first round (league/divisions.ts): clubs split by the --by season's
 *       # final table, the calendar redrawn for the divisions (--slots: matchday UTC hours), and later
 *       # seasons promote and relegate --promoted clubs between neighbouring divisions.
 *
 *   bun run leagues pace --league founders --season founders-season-1 (--asap-gap 20 | --calendar) --confirm founders
 *       # as soon as ready (league/pace.ts): each round starts 20 minutes after the previous one's last
 *       # match, and windows open as soon as their round is next. --calendar restores calendar pace.
 *   bun run leagues activate --league founders [--confirm founders]
 *   bun run leagues set-default --league founders [--confirm founders]
 *
 * Take a backup first (deploy/exe/backup.sh) for anything that changes a league. See
 * docs/platform/leagues.md for the cutover runbook.
 */
import { createDb } from "@autosoccer/db";
import { loadConfig } from "../apps/server/src/config.ts";
import { managerLlmFor } from "../apps/server/src/modules/agents/index.ts";
import { handover } from "../apps/server/src/modules/founding/handover.ts";
import { inauguralReadiness, LAUNCH_CAPS, startInaugural } from "../apps/server/src/modules/founding/inaugural.ts";
import { clearManagerName, nameManagers, unnamedManagers } from "../apps/server/src/modules/founding/manager-name.ts";
import {
  approve,
  inviteFounder,
  namesReport,
  openFoundingRound,
  refound,
  reject,
  setReview,
} from "../apps/server/src/modules/founding/review.ts";
import { refreshCrests, refreshTargets } from "../apps/server/src/modules/league/crest-refresh.ts";
import { divideSeason } from "../apps/server/src/modules/league/divisions.ts";
import {
  apply,
  inventory,
  leagueBySlug,
  listLeagues,
  type Plan,
  PlanRefused,
  planFor,
  verifyArchive,
} from "../apps/server/src/modules/league/leagues.ts";
import { backdateRenames, rebrand, renameInArticles } from "../apps/server/src/modules/league/rebrand.ts";
import { missingKeys } from "../apps/server/src/modules/models/gateway.ts";
import { isAllocated, modelBySlug, REGISTRY } from "../apps/server/src/modules/models/registry.ts";

const [cmd = "list"] = process.argv
  .slice(2)
  .filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
const opt = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const config = loadConfig();
const db = createDb(config.DATABASE_URL, { max: 2, caFile: config.DATABASE_CA_CERT_FILE });

function print(p: Plan, applied: boolean) {
  console.log(`\n${p.action} ${p.league} — ${applied ? "APPLIED" : p.ok ? "dry run: ready" : "dry run: REFUSED"}`);
  for (const c of p.checks) console.log(`  ${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail}`);
  for (const ch of p.changes) console.log(`  ${applied ? "→" : "would"} ${ch}`);
  if (p.inventory) console.log(`  inventory ${JSON.stringify(p.inventory)}`);
  if (!applied && p.ok) console.log(`  re-run with --confirm ${p.league} to apply`);
}

const ACTIONS = [
  "create",
  "final-season",
  "end-season",
  "conclude",
  "archive",
  "unarchive",
  "activate",
  "set-default",
] as const;
let code = 0;
try {
  if (cmd === "list") {
    for (const l of await listLeagues(db))
      console.log(
        `${l.is_default ? "*" : " "} ${l.slug.padEnd(16)} ${l.status.padEnd(10)} ${l.rollover.padEnd(7)} ${l.name}${l.final_season_id ? " (final season set)" : ""}`,
      );
  } else if (cmd === "inventory") {
    const l = await leagueBySlug(db, opt("league") ?? "");
    if (!l) throw new Error("no such league (--league)");
    console.log(JSON.stringify(await inventory(db, l.id), null, 2));
  } else if (cmd === "inaugural") {
    const slug = opt("league") ?? "";
    const allocated = REGISTRY.filter(isAllocated).map((m) => m.slug);
    const models = (opt("models") ?? allocated.join(",")).split(",").filter(Boolean);
    const unknown = models.filter((m) => !modelBySlug(m));
    if (unknown.length) throw new Error(`not in the model registry: ${unknown.join(", ")}`);
    const opens = new Date(opt("opens") ?? "");
    if (Number.isNaN(opens.getTime())) throw new Error("--opens must be an ISO time");
    const input = {
      opens,
      seed: Number(opt("seed") ?? 1),
      models,
      budgetPerTeamMicroUsd: Math.round(Number(opt("budget-usd") ?? LAUNCH_CAPS.managerPerClubPerSeasonUsd) * 1e6),
      editorialBudgetMicroUsd: Math.round(Number(opt("editorial-usd") ?? LAUNCH_CAPS.editorialPerSeasonUsd) * 1e6),
      ...(opt("first-preseason-hours") ? { firstPreseasonHours: Number(opt("first-preseason-hours")) } : {}),
    };
    if (input.firstPreseasonHours !== undefined && !(input.firstPreseasonHours >= 3))
      throw new Error("--first-preseason-hours must be at least 3: one hour for each transfer phase");
    if (!(input.budgetPerTeamMicroUsd > 0))
      throw new Error("--budget-usd must be positive: with $0, every manager decision is skipped");
    // Preflight: a founder whose provider key is missing would fail every founding round, unseen.
    const live = process.env.LLM_PROVIDER !== "offline";
    const missing = live ? missingKeys(models.map((m) => modelBySlug(m)!)) : [];
    for (const k of [...new Set(missing.map((m) => m.key))])
      console.log(
        `  ✗ ${k} is not set: ${missing
          .filter((m) => m.key === k)
          .map((m) => m.model)
          .join(", ")}`,
      );
    if (!live) console.log("  note: LLM_PROVIDER=offline, so founders and managers are the offline stand-ins");
    if (missing.length && opt("confirm") === slug)
      throw new Error(`refusing to schedule: ${missing.length} founders have no API key in this environment`);
    console.log(
      `inaugural ${slug}: ${models.length} founders, founding opens ${opens.toISOString()}, seed ${input.seed}, $${input.budgetPerTeamMicroUsd / 1e6} per club per season, newsroom $${input.editorialBudgetMicroUsd / 1e6} per season, season 1 preseason ${input.firstPreseasonHours ?? 72}h`,
    );
    if (opt("confirm") !== slug) console.log(`  dry run: re-run with --confirm ${slug} to schedule it`);
    else {
      const r = await startInaugural(db, slug, input);
      console.log(`  scheduled: ${r.founders.length} founders invited; the scheduler runs each step at its time`);
    }
  } else if (["names", "approve", "reject", "founding-round", "refound", "invite", "handover"].includes(cmd)) {
    const slug = opt("league") ?? "";
    const confirmed = opt("confirm") === slug;
    const needConfirm = () => {
      if (!confirmed) throw new Error(`dry run: re-run with --confirm ${slug} to apply`);
    };
    if (cmd === "names") {
      if (opt("review")) {
        needConfirm();
        await setReview(db, slug, opt("review") === "on");
        console.log(
          `  review ${opt("review")}: ${opt("review") === "on" ? "every club waits for approval" : "clubs found on passing the checks"}`,
        );
      }
      const r = await namesReport(db, slug);
      console.log(`${slug}: operator review ${r.review ? "on" : "off"}`);
      if (r.proposals.length) console.log(`\nWaiting for approval (${r.proposals.length}):`);
      for (const p of r.proposals) {
        const c = p.charter;
        console.log(`  ${p.model} (round ${p.round})`);
        console.log(`    ${c.name} (${c.shortName}), "${c.nickname}", ${c.city}; ground: ${c.stadium}`);
        console.log(`    motto: ${c.motto}`);
        console.log(`    colours: ${c.brand.primaryColor} / ${c.brand.secondaryColor}`);
      }
      if (r.founded.length) console.log(`\nFounded (${r.founded.length}):`);
      for (const f of r.founded) console.log(`  ${f.name} (${f.model})`);
      if (r.invited.length) console.log(`\nStill to propose (${r.invited.length}): ${r.invited.join(", ")}`);
      if (r.awaiting.length) console.log(`Out of rounds (${r.awaiting.length}): ${r.awaiting.join(", ")}`);
      console.log(
        r.nextRound
          ? `\nNext founding round: ${r.nextRound.round} at ${r.nextRound.opensAt.toISOString()}`
          : "\nNo founding round scheduled",
      );
    } else if (cmd === "approve") {
      needConfirm();
      console.log(`  approved: ${await approve(db, slug, opt("founder") ?? "")} is founded`);
    } else if (cmd === "reject") {
      needConfirm();
      const r = await reject(db, slug, opt("founder") ?? "", opt("reason") ?? "");
      console.log(
        `  rejected ${r.name}; it tries again in founding round ${r.next.round} at ${r.next.opensAt.toISOString()}`,
      );
    } else if (cmd === "invite") {
      needConfirm();
      const model = opt("model") ?? "";
      const missing = missingKeys([modelBySlug(model)].filter((m) => !!m));
      if (missing.length && process.env.LLM_PROVIDER !== "offline") throw new Error(`${missing[0]!.key} is not set`);
      const r = await inviteFounder(db, slug, model, opt("replace"));
      console.log(
        `  invited ${model}${opt("replace") ? ` (${opt("replace")} withdrawn)` : ""}; founding round ${r.round} opens at ${r.opensAt.toISOString()}`,
      );
    } else if (cmd === "handover") {
      const to = opt("to") ?? "";
      const spec = modelBySlug(to);
      const missing = missingKeys(spec ? [spec] : []);
      if (confirmed && missing.length && process.env.LLM_PROVIDER !== "offline")
        throw new Error(`${missing[0]!.key} is not set`);
      const r = await handover(db, {
        league: slug,
        from: opt("from") ?? "",
        to,
        reason: opt("reason") ?? "",
        midseason: process.argv.includes("--midseason"),
        dryRun: !confirmed,
      });
      console.log(
        `  ${r.applied ? "handed" : "would hand"} ${r.team.name} (${r.team.slug}) from ${r.from} to ${r.to}` +
          (r.playedThisSeason ? `, ${r.playedThisSeason} matches into the season (--midseason)` : ""),
      );
      if (!r.applied) console.log(`  dry run: re-run with --confirm ${slug} to apply`);
    } else if (cmd === "founding-round") {
      needConfirm();
      const r = await openFoundingRound(db, slug, opt("at") ? new Date(opt("at")!) : new Date());
      console.log(`  founding round ${r.round} opens at ${r.opensAt.toISOString()}`);
    } else {
      needConfirm();
      const who = process.argv.includes("--all") ? "all" : [opt("founder") ?? ""];
      const r = await refound(db, slug, who, opt("reason") ?? "");
      console.log(
        `  re-founding: ${r.names.join(", ")}; founding round ${r.next.round} opens at ${r.next.opensAt.toISOString()}`,
      );
    }
  } else if (cmd === "name-managers") {
    const slug = opt("league") ?? "";
    const l = await leagueBySlug(db, slug);
    if (!l) throw new Error("no such league (--league)");
    const only = opt("models")?.split(",").filter(Boolean);
    const again = opt("again")?.split(",").filter(Boolean) ?? [];
    for (const model of again)
      if (opt("confirm") === slug) {
        const was = await clearManagerName(db, l.id, model);
        console.log(
          was ? `  cleared ${model}'s name (${was}): it chooses again` : `  ${model} has no chosen name to clear`,
        );
      } else console.log(`  would clear ${model}'s name, so it chooses again`);
    const pending = (await unnamedManagers(db, l.id)).filter((m) => !only || only.includes(m.model));
    const live = config.LLM_PROVIDER !== "offline";
    const missing = live ? missingKeys(pending.flatMap((m) => modelBySlug(m.model) ?? [])) : [];
    for (const m of pending) console.log(`  ${m.team}: ${m.model}`);
    console.log(
      `  ${pending.length} manager${pending.length === 1 ? "" : "s"} to name${live ? "" : " (LLM_PROVIDER=offline: the offline stand-ins)"}`,
    );
    for (const k of [...new Set(missing.map((m) => m.key))]) console.log(`  ✗ ${k} is not set`);
    if (opt("confirm") !== slug) console.log(`  dry run: re-run with --confirm ${slug} to ask them`);
    else {
      if (missing.length) throw new Error(`refusing: ${missing.length} managers have no API key in this environment`);
      const out = await nameManagers(db, l.id, managerLlmFor(config), only ? { only } : {});
      for (const o of out) {
        for (const r of o.rejected) console.log(`  · ${o.team}: turned down "${r.name}" (${r.reasons.join("; ")})`);
        console.log(
          o.name
            ? `  ✓ ${o.team}: ${o.name} (${o.model}) — ${o.why}`
            : `  ✗ ${o.team}: no name (${o.error ?? "every attempt turned down"})`,
        );
      }
    }
  } else if (cmd === "rebrand") {
    const slug = opt("league") ?? "";
    const r = await rebrand(db, {
      league: slug,
      team: opt("team") ?? "",
      name: opt("name") ?? "",
      shortName: opt("short") ?? "",
      ...(opt("city") ? { city: opt("city")! } : {}),
      ...(opt("slug") ? { slug: opt("slug")! } : {}),
      ...(opt("glyph") ? { glyph: opt("glyph")! } : {}),
      memo: opt("memo") ?? "",
      amendLatest: process.argv.includes("--amend-latest"),
      dryRun: opt("confirm") !== slug,
    });
    console.log(
      `  ${r.applied ? "renamed" : "would rename"} ${r.from.name} (${r.from.shortName}, ${r.from.city}, /${r.from.slug}) as ${r.to.name} (${r.to.shortName}, crest ${r.to.glyph}, ${r.to.city}, /${r.to.slug}) from ${r.season}${r.amended ? " (amending this season's rename)" : ""}`,
    );
    if (!r.applied) console.log(`  dry run: re-run with --confirm ${slug} to apply`);
  } else if (cmd === "refresh-crests") {
    const slug = opt("league") ?? "";
    const only = opt("models")?.split(",").filter(Boolean);
    const { season, targets, played, done } = await refreshTargets(db, slug);
    if (!season) throw new Error(`${slug} has no season to come or under way`);
    const pending = targets.filter((c) => !only || only.includes(c.model) || only.includes(c.slug));
    const live = config.LLM_PROVIDER !== "offline";
    const missing = live ? missingKeys(pending.flatMap((c) => modelBySlug(c.model) ?? [])) : [];
    console.log(`${slug}: a new crest would apply from ${season.name} (${season.slug})`);
    for (const c of pending) console.log(`  ${c.name}: ${c.model}`);
    if (played.length) console.log(`  already playing in ${season.name}, so not asked: ${played.join(", ")}`);
    if (done.length) console.log(`  already asked: ${done.join(", ")}`);
    console.log(
      `  ${pending.length} club${pending.length === 1 ? "" : "s"} to ask${live ? "" : " (LLM_PROVIDER=offline: the stand-ins keep their crests)"}`,
    );
    for (const k of [...new Set(missing.map((m) => m.key))]) console.log(`  ✗ ${k} is not set`);
    if (opt("confirm") !== slug) console.log(`  dry run: re-run with --confirm ${slug} to ask them`);
    else {
      if (missing.length) throw new Error(`refusing: ${missing.length} managers have no API key in this environment`);
      const r = await refreshCrests(db, slug, managerLlmFor(config), only ? { only } : {});
      for (const o of r.outcomes) {
        for (const x of o.rejected) console.log(`  · ${o.team}: turned down (${x.reasons.join("; ")})`);
        console.log(
          o.kept === null
            ? `  ✗ ${o.team}: no answer (${o.error ?? "every answer turned down"}); keeps its crest`
            : o.kept
              ? `  = ${o.team} keeps its crest (${o.model}) — ${o.why}`
              : `  ✓ ${o.team}: ${o.crest!.motif}, ${o.crest!.composition} (${o.model}) — ${o.why}`,
        );
      }
    }
  } else if (cmd === "backdate-renames") {
    const slug = opt("league") ?? "";
    const r = await backdateRenames(db, {
      league: slug,
      from: opt("from") ?? "",
      to: opt("to") ?? "",
      memo: opt("memo") ?? "",
      dryRun: opt("confirm") !== slug,
    });
    console.log(`  ${r.applied ? "backdated" : "would backdate"} ${r.pairs.length} renames to ${opt("to")}:`);
    for (const p of r.pairs) console.log(`    ${p.was} → ${p.now}`);
    if (!r.applied) console.log(`  dry run: re-run with --confirm ${slug} to apply`);
  } else if (cmd === "rename-articles") {
    const slug = opt("league") ?? "";
    const seasons = await db<{ id: string; slug: string }[]>`
      select s.id, s.slug from seasons s join leagues l on l.id = s.league_id
      where l.slug = ${slug} and s.slug = any(${(opt("seasons") ?? "").split(",")})`;
    if (!seasons.length) throw new Error("no such seasons (--seasons a,b)");
    // Each club's founding name against its name now, or one name given (--was "…" --now "…").
    const pairs =
      opt("was") && opt("now")
        ? [{ was: opt("was")!, now: opt("now")! }]
        : await db<{ was: string; now: string }[]>`
      select i.name as was, t.name as now from team_identities i join teams t on t.id = i.team_id
      where i.from_season_id is null and i.name <> t.name
        and t.id in (select team_id from season_teams where season_id = any(${seasons.map((x) => x.id)}))`;
    const n = await renameInArticles(db, {
      seasonIds: seasons.map((x) => x.id),
      pairs,
      dryRun: opt("confirm") !== slug,
    });
    console.log(
      `  ${opt("confirm") === slug ? "renamed" : "would rename"} clubs in ${n} articles of ${seasons.map((x) => x.slug).join(", ")} (${pairs.length} names)`,
    );
    if (opt("confirm") !== slug) console.log(`  dry run: re-run with --confirm ${slug} to apply`);
  } else if (cmd === "divide") {
    const slug = opt("league") ?? "";
    const slots = opt("slots");
    const r = await divideSeason(db, {
      league: slug,
      season: opt("season") ?? "",
      by: opt("by") ?? "",
      divisions: Number(opt("divisions") ?? 2),
      promoted: Number(opt("promoted") ?? 0),
      ...(slots ? { slotHoursUtc: slots.split(",").map(Number) } : {}),
      dryRun: opt("confirm") !== slug,
    });
    console.log(`  ${r.applied ? "divided" : "would divide"} ${r.season} (by ${opt("by")}'s final table):`);
    for (const d of r.divisions) console.log(`    ${d.name}: ${d.teams.join(", ")}`);
    console.log(
      `  ${r.fixtures} fixtures over ${r.rounds} rounds, ${r.firstKickoff} to ${r.lastKickoff}; ${r.promoted} up and ${r.promoted} down each season`,
    );
    if (r.midseason)
      console.log(
        `  midseason window ${r.midseason.opens} to ${r.midseason.closes}, before round ${r.midseason.effectiveRound}`,
      );
    if (!r.applied) console.log(`  dry run: re-run with --confirm ${slug} to apply`);
  } else if (cmd === "pace") {
    const slug = opt("league") ?? "";
    const l = await leagueBySlug(db, slug);
    if (!l) throw new Error("no such league (--league)");
    const gap = process.argv.includes("--calendar") ? null : Number(opt("asap-gap"));
    if (gap !== null && !(Number.isInteger(gap) && gap >= 0 && gap <= 1440))
      throw new Error("--asap-gap must be whole minutes (0–1440), or pass --calendar");
    const [s] = await db<{ id: string; status: string }[]>`
      select id, status from seasons where slug = ${opt("season") ?? ""} and league_id = ${l.id}`;
    if (!s) throw new Error(`no season ${opt("season")} in ${slug}`);
    if (s.status === "completed" || s.status === "ended_early") throw new Error("that season is over");
    const what = gap === null ? "calendar pace" : `as soon as ready, ${gap} minutes between rounds`;
    if (opt("confirm") !== slug) console.log(`  dry run: ${opt("season")} → ${what}; re-run with --confirm ${slug}`);
    else {
      await db`update seasons set asap_gap_minutes = ${gap} where id = ${s.id}`;
      console.log(`  ${opt("season")} → ${what}`);
    }
  } else if (cmd === "inaugural-status") {
    const l = await leagueBySlug(db, opt("league") ?? "");
    if (!l) throw new Error("no such league (--league)");
    const phases = await db<{ kind: string; round: number; opens_at: Date; status: string }[]>`
      select kind, round, opens_at, status from league_phases where league_id = ${l.id} order by opens_at, kind, round`;
    for (const p of phases) console.log(`  ${p.kind.padEnd(11)} ${p.round}  ${p.opens_at.toISOString()}  ${p.status}`);
    const ready = await inauguralReadiness(db, l.id);
    console.log(ready.ok ? "  ready to activate" : `  not ready:\n    ${ready.problems.join("\n    ")}`);
  } else if (cmd === "verify") {
    const r = await verifyArchive(db, opt("league") ?? "");
    console.log(
      r.ok ? "archive verified: unchanged since archival" : `archive differs:\n  ${r.differences.join("\n  ")}`,
    );
    code = r.ok ? 0 : 1;
  } else if ((ACTIONS as readonly string[]).includes(cmd)) {
    const action = cmd as Plan["action"];
    const args = {
      slug: opt("league") ?? "",
      confirm: opt("confirm") ?? "",
      name: opt("name"),
      division: opt("division") ?? null,
      tier: opt("tier") ? Number(opt("tier")) : null,
      season: opt("season"),
      backupRef: opt("backup"),
    };
    if (args.confirm) {
      print(await apply(db, action, args), true);
    } else {
      const p = await planFor(db, action, args);
      print(p, false);
      code = p.ok ? 0 : 1;
    }
  } else {
    throw new Error(`unknown command ${cmd}`);
  }
} catch (e) {
  if (e instanceof PlanRefused) print(e.plan, false);
  console.error((e as Error).message);
  code = 1;
} finally {
  await db.end();
}
process.exit(code);
