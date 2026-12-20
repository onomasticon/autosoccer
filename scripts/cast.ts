/**
 * The league's cast (cast/1, #204).
 *
 *   bun run cast sync     # gives every player and AI manager a person (idempotent; also runs each scheduler tick)
 *   bun run cast show --person <slug>
 */
import { createDb } from "@autosoccer/db";
import { loadConfig } from "../apps/server/src/config.ts";
import { personProfile } from "../apps/server/src/modules/cast/read.ts";
import { syncCast } from "../apps/server/src/modules/cast/sync.ts";

const cmd = process.argv[2] ?? "sync";
const opt = (n: string) =>
  process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined;
const config = loadConfig();
const db = createDb(config.DATABASE_URL, { max: 2, caFile: config.DATABASE_CA_CERT_FILE });
try {
  if (cmd === "sync") {
    const r = await syncCast(db);
    console.log(
      `cast sync: ${r.players} players and ${r.managers} managers added, ${r.ended} manager roles ended, ${r.renamed} renamed`,
    );
  } else if (cmd === "show") {
    console.log(JSON.stringify(await personProfile(db, opt("person") ?? ""), null, 2));
  } else throw new Error(`unknown command ${cmd}`);
} finally {
  await db.end();
}
