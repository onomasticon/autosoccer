import { OutletResponse, PersonProfile, VoicesResponse } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { Hono } from "hono";
import { contractJson, notFound } from "../http.ts";
import { personProfile } from "./read.ts";
import { outlet, voices } from "./voices.ts";

const SLUG = /^[a-z0-9-]{1,80}$/;

/** People (cast/1) and the league's voices (media/1). */
export function castRoutes({ db }: { db: Db }) {
  const r = new Hono();
  r.get("/people/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Person");
    const p = await personProfile(db, slug);
    if (!p) return notFound(c, "Person");
    return contractJson(c, PersonProfile, p);
  });
  r.get("/voices", async (c) => contractJson(c, VoicesResponse, await voices(db)));
  r.get("/voices/:slug", async (c) => {
    const slug = c.req.param("slug");
    if (!SLUG.test(slug)) return notFound(c, "Outlet");
    const o = await outlet(db, slug);
    if (!o) return notFound(c, "Outlet");
    return contractJson(c, OutletResponse, o);
  });
  return r;
}
