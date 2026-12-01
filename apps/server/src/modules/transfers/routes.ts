import { TransferWindowKind, TransferWindowResponse } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { Hono } from "hono";
import { contractJson } from "../http.ts";
import { transferWindow } from "./read.ts";

/** The transfer window (transfer-window/1): the latest, or a season's (?season=, and ?kind=preseason|midseason). */
export function transferRoutes({ db }: { db: Db }) {
  const r = new Hono();
  r.get("/transfers", async (c) => {
    const kind = TransferWindowKind.safeParse(c.req.query("kind"));
    return contractJson(
      c,
      TransferWindowResponse,
      await transferWindow(db, c.req.query("season") || undefined, kind.success ? kind.data : undefined),
    );
  });
  return r;
}
