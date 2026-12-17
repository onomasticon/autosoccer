/**
 * The Blender asset pack (assets/players, Python) must stay in step with the appearance contract.
 * `bun run players check` asks Blender itself; this reads the pack's source so CI needs no Blender.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ACCESSORIES,
  BUILD_KEYS,
  FACE_KEYS,
  FACIAL_HAIR,
  HAIR_COLORS,
  HAIRSTYLES,
  KIT_PATTERNS,
  MARKS,
  POSES,
  SHOTS,
  SKIN_TONES,
} from "@autosoccer/contracts";
import { describe, expect, it } from "vitest";

const pack = (f: string) => readFileSync(join(import.meta.dirname, "../assets/players/pack", f), "utf8");
const catalog = pack("catalog.py");
const character = pack("character.py");

/** A Python list literal `NAME = [ "a", "b", ... ]` from catalog.py. */
function list(name: string): string[] {
  const m = catalog.match(new RegExp(`^${name} = \\[([^\\]]*)\\]`, "m"));
  if (!m) throw new Error(`${name} not found in catalog.py`);
  return [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
}

/** A Python dict literal `NAME = { "id": "#hex", ... }` from character.py. */
function palette(name: string): Record<string, string> {
  const m = character.match(new RegExp(`^${name} = \\{([^}]*)\\}`, "m"));
  if (!m) throw new Error(`${name} not found in character.py`);
  return Object.fromEntries([...m[1]!.matchAll(/"([^"]+)":\s*"(#[0-9A-Fa-f]{6})"/g)].map((x) => [x[1]!, x[2]!]));
}

describe("asset pack ↔ appearance contract", () => {
  it("builds every catalogue id", () => {
    expect(list("HAIRSTYLES")).toEqual(HAIRSTYLES.map((h) => h.id));
    expect(list("FACIAL_HAIR")).toEqual(FACIAL_HAIR.map((f) => f.id));
    expect(list("ACCESSORIES")).toEqual(ACCESSORIES.map((a) => a.id));
    expect(list("MARKS")).toEqual(MARKS.map((m) => m.id));
    expect(list("KIT_PATTERNS")).toEqual([...KIT_PATTERNS]);
    expect(list("FACE_KEYS")).toEqual([...FACE_KEYS]);
    expect(list("BUILD_KEYS")).toEqual([...BUILD_KEYS]);
  });

  it("uses the contract's palettes exactly", () => {
    expect(palette("SKIN")).toEqual(Object.fromEntries(SKIN_TONES.map((s) => [s.id, s.hex])));
    expect(palette("HAIR")).toEqual(Object.fromEntries(HAIR_COLORS.map((c) => [c.id, c.hex])));
  });

  it("frames every contract shot the same way", () => {
    const scene = pack("scene.py");
    for (const [name, s] of Object.entries(SHOTS))
      expect(scene).toContain(`"${name}": {"width": ${s.width}, "height": ${s.height}, "focal": ${s.focalMm},`);
  });

  it("only ships poses the contract knows", () => {
    const shipped = [...pack("poses.py").matchAll(/^ {4}"([a-z-]+)": \{/gm)].map((m) => m[1]!);
    expect(shipped.length).toBeGreaterThan(0);
    for (const p of shipped) expect(POSES).toContain(p);
  });
});
