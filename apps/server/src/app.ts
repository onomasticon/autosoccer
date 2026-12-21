import { buildOpenApi, CONTRACTS_VERSION } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import type { ReplayStore } from "@autosoccer/sim-adapter";
import { Hono } from "hono";
import { type Logger, silentLogger } from "./log.ts";
import { opportunityRoutes } from "./modules/agents/opportunity-routes.ts";
import { agentRoutes } from "./modules/agents/routes.ts";
import { castRoutes } from "./modules/cast/routes.ts";
import { marketRoutes } from "./modules/contracts/routes.ts";
import { dugoutRoutes } from "./modules/dugout/routes.ts";
import { editorialRoutes } from "./modules/editorial/routes.ts";
import { financeRoutes } from "./modules/finance/routes.ts";
import { leagueRoutes } from "./modules/league/routes.ts";
import { ledgerRoutes } from "./modules/ledger/routes.ts";
import { matchRoutes } from "./modules/matches/routes.ts";
import { opsRoutes } from "./modules/ops/routes.ts";
import { showRoutes } from "./modules/shows/routes.ts";
import { spotlightRoutes } from "./modules/spotlight/routes.ts";
import { storyRoutes } from "./modules/story/routes.ts";
import { tacticsRoutes } from "./modules/tactics/routes.ts";
import { transferRoutes } from "./modules/transfers/routes.ts";

export const API_VERSION = "v1";

export interface AppDeps {
  db: Db;
  store: ReplayStore;
  log?: Logger;
  /** Bearer token for /api/v1/ops/*; unset = open (local development). */
  opsToken?: string;
}

/** The HTTP API (modular monolith). Feature modules mount their routes under /api/v1. */
export function createApp({ db, store, log = silentLogger, opsToken }: AppDeps) {
  const app = new Hono();

  app.use("*", async (c, next) => {
    const t0 = performance.now();
    await next();
    log.info("request", {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Math.round(performance.now() - t0),
    });
  });

  app.get("/health", async (c) => {
    try {
      await db`select 1`;
      return c.json({ status: "ok", db: "ok", apiVersion: API_VERSION });
    } catch (e) {
      log.error("health check failed", { error: (e as Error).message });
      return c.json({ status: "degraded", db: "unreachable", apiVersion: API_VERSION }, 503);
    }
  });

  const api = new Hono();
  api.get("/meta", async (c) => {
    const [row] = await db<{ version: number }[]>`select max(version)::int as version from schema_migrations`;
    return c.json({ apiVersion: API_VERSION, contractsVersion: CONTRACTS_VERSION, schemaVersion: row?.version ?? 0 });
  });
  // A renamed club's former slug (league/rebrand.ts) redirects to its current one, in the path or ?team=.
  api.use("*", async (c, next) => {
    if (c.req.method !== "GET") return next();
    const url = new URL(c.req.url);
    const m = url.pathname.match(/^(.*\/teams\/)([^/]+)(\/.*)?$/);
    const pathSlug = m ? decodeURIComponent(m[2]!) : null;
    const querySlug = url.searchParams.get("team");
    const slugs = [pathSlug, querySlug].filter((x): x is string => !!x);
    if (!slugs.length) return next();
    const aliases = await db<{ slug: string; current: string }[]>`
      select a.slug, t.slug as current from team_slug_aliases a join teams t on t.id = a.team_id
      where a.slug = any(${slugs}) and not exists (select 1 from teams x where x.slug = a.slug)`;
    if (!aliases.length) return next();
    const to = new Map(aliases.map((a) => [a.slug, a.current]));
    if (m && pathSlug && to.has(pathSlug))
      url.pathname = `${m[1]}${encodeURIComponent(to.get(pathSlug)!)}${m[3] ?? ""}`;
    if (querySlug && to.has(querySlug)) url.searchParams.set("team", to.get(querySlug)!);
    return c.redirect(`${url.pathname}${url.search}`, 308);
  });
  const openapi = buildOpenApi();
  api.get("/openapi.json", (c) => c.json(openapi));
  api.route("/", leagueRoutes({ db }));
  api.route("/", matchRoutes({ db, store }));
  api.route("/", tacticsRoutes({ db }));
  api.route("/", agentRoutes({ db }));
  api.route("/", ledgerRoutes({ db }));
  api.route("/", editorialRoutes({ db }));
  api.route("/", dugoutRoutes({ db }));
  api.route("/", opportunityRoutes({ db }));
  api.route("/", storyRoutes({ db }));
  api.route("/", spotlightRoutes({ db }));
  api.route("/", castRoutes({ db, store }));
  api.route("/", showRoutes({ db, store }));
  api.route("/", financeRoutes({ db }));
  api.route("/", marketRoutes({ db }));
  api.route("/", transferRoutes({ db }));
  api.route("/", opsRoutes({ db, token: opsToken }));
  app.route(`/api/${API_VERSION}`, api);

  app.notFound((c) =>
    c.json({ error: { code: "not_found", message: `No route for ${c.req.method} ${c.req.path}` } }, 404),
  );
  app.onError((err, c) => {
    log.error("unhandled error", { error: err.message, stack: err.stack });
    return c.json({ error: { code: "internal", message: "Internal server error" } }, 500);
  });

  return app;
}
