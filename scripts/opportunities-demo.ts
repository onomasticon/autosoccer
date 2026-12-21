/**
 * Manager opportunities (#197) live, from a clean seed: a four-club season in its preseason, each
 * manager's season strategy and one day of club management, through the club's real model and the
 * compute ledger. Prints each plan, each management outcome and the costs.
 *
 *   DATABASE_URL=postgres://…/autosoccer_opps_demo LLM_PROVIDER=anthropic bun scripts/opportunities-demo.ts
 *
 * Refuses to run against a database whose name doesn't contain "demo" or "test": never production.
 */
import { createDb } from "@autosoccer/db";
import { loadConfig } from "../apps/server/src/config.ts";
import { managerLlm, managerLlmFor } from "../apps/server/src/modules/agents/index.ts";
import { opportunityJobHandlers, tickManagerOpportunities } from "../apps/server/src/modules/agents/opportunities.ts";
import { ledgerGate } from "../apps/server/src/modules/ledger/service.ts";
import { runScenario } from "../apps/server/src/modules/social/scenario.ts";

const url = process.env.DATABASE_URL ?? "";
if (!/demo|test/.test(new URL(url).pathname)) throw new Error("refusing: demo or test databases only");
const config = loadConfig();
const db = createDb(url, { max: 4 });
try {
  const r = await runScenario(db, { seed: 20270209, team: "Red Rock Rovers", bench: [], rounds: 0 });
  await db`update seasons set budget_per_team_micro_usd = 10000000 where id = ${r.seasonId}`;
  await db`update fixtures set scheduled_at = now() + interval '1 day' + (round * interval '1 day') where season_id = ${r.seasonId}`;
  await db`insert into market_windows (season_id, kind, rule, effective_round, opens_at, phase_ends_at, deadline)
    values (${r.seasonId}, 'preseason', 'transfer/2', 1, now() - interval '1 hour', now() + interval '1 hour', now() + interval '20 hours')`;
  const at = new Date();
  at.setUTCHours(15, 0, 0, 0);
  const keys = await tickManagerOpportunities(db, { now: at });
  console.log(`queued ${keys.length} opportunities`);
  const handlers = opportunityJobHandlers({
    db,
    llm: managerLlm(config),
    llmFor: managerLlmFor(config),
    gate: ledgerGate(db),
  });
  const jobs = await db<{ kind: string; payload: Record<string, unknown> }[]>`
    select kind, payload from jobs where kind in ('manager.season_strategy', 'manager.management') order by kind desc, created_at`;
  for (const j of jobs) {
    // Management runs "now": give today's call a deadline an hour away.
    const payload =
      j.kind === "manager.management"
        ? { ...j.payload, deadline: new Date(Date.now() + 3600_000).toISOString() }
        : j.payload;
    const out = await handlers[j.kind as keyof typeof handlers]({ payload }).catch((e: Error) => ({
      result: { status: `error: ${e.message}` },
    }));
    const [t] = await db<{ name: string }[]>`select name from teams where id = ${String(j.payload.teamId)}`;
    console.log(`${j.kind.padEnd(24)} ${t!.name.padEnd(20)} ${JSON.stringify(out.result)}`);
  }
  for (const p of await db<{ name: string; headline: string; plan: string; priorities: string[]; model: string }[]>`
    select t.name, s.headline, s.plan, s.priorities, s.model from manager_strategies s join teams t on t.id = s.team_id order by t.name`)
    console.log(
      `\n${p.name} (${p.model}): ${p.headline}\n  ${p.plan}\n  ${p.priorities.map((x, i) => `${i + 1}. ${x}`).join("  ")}`,
    );
  const [cost] = await db<{ runs: number; usd: number }[]>`
    select count(*)::int as runs, coalesce(sum(cost_micro_usd), 0)::bigint / 1e6 as usd from agent_runs where purpose in ('season_strategy', 'management')`;
  console.log(`\n${cost!.runs} runs, $${Number(cost!.usd).toFixed(4)}`);
} finally {
  await db.end();
}
