import { PersonProfile } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { Hono } from "hono";
import { contractJson, notFound } from "../http.ts";
import { personProfile } from "./read.ts";

/** People (cast/1): background, roles and relationships. */
export function castRoutes({ db }: { db: Db }) {
  const r = new Hono();
  r.get("/people/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return notFound(c, "Person");
    const p = await personProfile(db, slug);
    if (!p) return notFound(c, "Person");
    return contractJson(c, PersonProfile, p);
  });
  return r;
}
