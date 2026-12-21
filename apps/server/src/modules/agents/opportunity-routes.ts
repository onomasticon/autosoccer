/** Manager opportunities (opportunities/1): a club's season plan, and a season's costs per club and model. */
import {
  OPPORTUNITIES_CONTRACT,
  type OpportunityStats,
  SeasonOpportunitiesResponse,
  TeamStrategyResponse,
} from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { Hono } from "hono";
import { contractJson, notFound } from "../http.ts";
import { seasonBySlug } from "../league/read.ts";

interface RunAgg {
  team_id: string;
  purpose: "season_strategy" | "management";
  status: string;
  error: string | null;
  note: boolean;
  cost: number;
  model: string | null;
}

async function runsFor(db: Db, seasonId: string, teamId?: string) {
  return db<RunAgg[]>`
    select ma.team_id, r.purpose, r.status, r.error, (r.output->>'action') = 'note' as note,
      r.cost_micro_usd::bigint as cost, r.model
    from agent_runs r join manager_agents ma on ma.id = r.agent_id
    where r.agent_kind = 'manager' and r.season_id = ${seasonId} and r.purpose in ('season_strategy', 'management')
      and (${teamId ?? null}::uuid is null or ma.team_id = ${teamId ?? null})`;
}

function stats(runs: RunAgg[]): OpportunityStats {
  const s = runs.find((r) => r.purpose === "season_strategy");
  const m = runs.filter((r) => r.purpose === "management");
  return {
    strategy: !s
      ? "none"
      : s.status === "succeeded"
        ? "planned"
        : s.status === "skipped_budget"
          ? "skipped_budget"
          : s.status === "failed"
            ? s.error?.startsWith("missed")
              ? "missed"
              : "failed"
            : "pending",
    management: {
      days: m.length,
      notes: m.filter((r) => r.status === "succeeded" && r.note).length,
      noOps: m.filter((r) => r.status === "succeeded" && !r.note).length,
      skipped: m.filter((r) => r.status === "skipped_budget").length,
      missed: m.filter((r) => r.status === "failed").length,
    },
    costMicroUsd: runs.reduce((n, r) => n + Number(r.cost), 0),
  };
}

export function opportunityRoutes({ db }: { db: Db }) {
  const r = new Hono();
  r.get("/teams/:team/strategy", async (c) => {
    const [t] = await db<{ id: string }[]>`select id from teams where slug = ${c.req.param("team")}`;
    if (!t) return notFound(c, "Team");
    // The club's latest season (its current one).
    const [s] = await db<{ id: string; slug: string; name: string }[]>`
      select s.id, s.slug, s.name from seasons s join season_teams st on st.season_id = s.id and st.team_id = ${t.id}
      order by s.created_at desc limit 1`;
    const [m] = await db<
      { name: string; model: string }[]
    >`select name, model from manager_agents where team_id = ${t.id}`;
    const [plan] = s
      ? await db<{ headline: string; plan: string; priorities: string[]; model: string; created_at: Date }[]>`
          select headline, plan, priorities, model, created_at from manager_strategies where season_id = ${s.id} and team_id = ${t.id}`
      : [];
    return contractJson(c, TeamStrategyResponse, {
      contract: OPPORTUNITIES_CONTRACT,
      season: s ? { slug: s.slug, name: s.name } : null,
      manager: m ?? null,
      strategy: plan
        ? {
            headline: plan.headline,
            plan: plan.plan,
            priorities: plan.priorities,
            model: plan.model,
            writtenAt: plan.created_at.toISOString(),
          }
        : null,
      opportunities: s ? stats(await runsFor(db, s.id, t.id)) : null,
    });
  });
  r.get("/seasons/:season/opportunities", async (c) => {
    const s = await seasonBySlug(db, c.req.param("season"));
    if (!s) return notFound(c, "Season");
    const clubs = await db<{ id: string; slug: string; name: string; model: string }[]>`
      select t.id, t.slug, t.name, ma.model from season_teams st join teams t on t.id = st.team_id
        join manager_agents ma on ma.team_id = t.id where st.season_id = ${s.id} order by t.name`;
    const runs = await runsFor(db, s.id);
    const models = new Map<string, { clubs: Set<string>; runs: number; cost: number }>();
    for (const x of runs) {
      const club = clubs.find((k) => k.id === x.team_id);
      const key = x.model ?? club?.model ?? "unknown";
      const e = models.get(key) ?? { clubs: new Set(), runs: 0, cost: 0 };
      e.clubs.add(x.team_id);
      e.runs++;
      e.cost += Number(x.cost);
      models.set(key, e);
    }
    return contractJson(c, SeasonOpportunitiesResponse, {
      contract: OPPORTUNITIES_CONTRACT,
      season: { slug: s.slug, name: s.name },
      clubs: clubs.map((k) => ({
        team: { slug: k.slug, name: k.name },
        model: k.model,
        ...stats(runs.filter((x) => x.team_id === k.id)),
      })),
      models: [...models].map(([model, e]) => ({ model, clubs: e.clubs.size, runs: e.runs, costMicroUsd: e.cost })),
    });
  });
  return r;
}
