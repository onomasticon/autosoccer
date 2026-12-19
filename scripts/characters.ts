/**
 * Character CLI: generate a player from a persistent id and write its record and single-rig GLB.
 *
 *   bun run characters:cli <male|female> <playerId> [GK|DEF|MID|FWD] [kitIndex] [outPrefix] [--number N]
 *   bun run characters:cli squad <male|female> <seed>      # print a 23-player squad as rows
 *
 * Kit indices: 0–2 Harbour, 3–5 Grove, 6–8 Summit (home, away, keeper). Outputs go to out/characters/.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BODIES, type Body, createRecord, generator, ROLES, type Role } from "@autosoccer/characters";
import { assembleRecord } from "@autosoccer/characters/node";

const OUT = join(import.meta.dir, "..", "out", "characters");
const args = process.argv.slice(2);
const flag = (n: string) => (args.includes(`--${n}`) ? args.splice(args.indexOf(`--${n}`), 2)[1] : undefined);
const number = flag("number");

if (args[0] === "squad") {
  const [, body = "male", seed = "harbour"] = args;
  if (!BODIES.includes(body as Body)) throw new Error("body must be male or female");
  for (const p of generator(body as Body).squad(seed))
    console.log(
      [p.slot, p.role, p.bodyPreset, p.shape, p.features, p.hairStyle, p.hairColour, p.facialHair, p.expression].join(
        "\t",
      ),
    );
  process.exit(0);
}

const [body = "male", playerId = "academy/101", role = "MID", kitArg, prefix] = args;
if (!BODIES.includes(body as Body)) throw new Error("body must be male or female");
if (!ROLES.includes(role as Role)) throw new Error(`role must be one of ${ROLES.join(", ")}`);
const kit = kitArg === undefined ? undefined : { preset: Number(kitArg) };
const rec = createRecord(playerId, body as Body, role as Role, kit ? { kit } : {});
if (number !== undefined) rec.assignment.number = Number(number);
const name = (prefix ?? `${body}-${playerId}`).replace(/[^A-Za-z0-9_-]+/g, "_");
const base = join(OUT, name);
for (const ext of ["glb", "json"])
  if (existsSync(`${base}.${ext}`)) throw new Error(`${base}.${ext} exists: choose an unused name`);
mkdirSync(dirname(base), { recursive: true });
writeFileSync(`${base}.glb`, assembleRecord(rec));
writeFileSync(`${base}.json`, `${JSON.stringify(rec, null, 2)}\n`);
const g = rec.identity.generated;
console.log(`${base}.glb`, g.hairStyle, g.facialHair, g.bodyPreset);
