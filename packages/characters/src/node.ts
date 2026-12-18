/** Node helpers: read the runtime assets from disk, paint and encode kit atlases, assemble GLBs for records. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import { assemble, sourceFiles } from "./glb.ts";
import { kitAtlas } from "./kit.ts";
import { decodePng, encodePng, type Zlib } from "./png.ts";
import { type CharacterRecord, kitPreset, resolveRow } from "./record.ts";
import { BODIES, type Body, type KitPreset } from "./types.ts";

export const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
export const zlib: Zlib = { deflate: (d) => deflateSync(d, { level: 9 }), inflate: (d) => inflateSync(d) };

/** One runtime asset of a body by bare file name; anything else (paths, traversal) is refused. */
export function readAsset(body: Body, name: string): Uint8Array {
  if (!BODIES.includes(body) || !/^[A-Za-z0-9_.-]+$/.test(name) || name.startsWith("."))
    throw new Error(`Refusing asset path ${body}/${name}`);
  return new Uint8Array(readFileSync(join(ASSETS, body, name)));
}

export function encodeAtlas(body: Body, preset: KitPreset, number: number): Uint8Array {
  const a = kitAtlas(body, preset, number);
  return encodePng(zlib, a.width, a.height, a.data);
}

export const decode = (png: Uint8Array) => decodePng(zlib, png);

/** The supplied atlas when the kit and number are a preset's own, else a freshly painted one. */
export function kitPng(body: Body, rec: CharacterRecord): Uint8Array {
  const { kit, number } = rec.assignment;
  const preset = kitPreset(kit);
  if ("preset" in kit && number === preset[3]) return readAsset(body, `kit-${kit.preset}.png`);
  return encodeAtlas(body, preset, number);
}

export function assembleRecord(rec: CharacterRecord): Uint8Array {
  const body = rec.identity.body;
  const row = resolveRow(rec);
  const files = sourceFiles(body, row);
  const preset = kitPreset(rec.assignment.kit);
  return assemble(body, row, preset, {
    base: readAsset(body, files.base),
    hair: files.hair ? readAsset(body, files.hair) : null,
    beard: files.beard ? readAsset(body, files.beard) : null,
    kitPng: kitPng(body, rec),
  });
}
