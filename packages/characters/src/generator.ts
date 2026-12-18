/**
 * Deterministic appearance generation: a port of the kit's reference src/generator.mjs, kept value-for-value
 * identical (the fixture tests compare all 138 squad rows). The "v11/" seed namespace is part of identity:
 * changing it would change every existing player's face.
 */
import type { BodyKey, Config, Properties, Role, Row, SquadRow, Weights } from "./types.ts";

export const SEED_NAMESPACE = "v11";
const encoder = new TextEncoder();

/** A uniform number in [0, 1) from a seed and field name (FNV-1a, then an integer mix). */
export function roll(seed: string, field: string): number {
  let h = 2166136261;
  for (const byte of encoder.encode(`${SEED_NAMESPACE}/${field}/${seed}`)) h = Math.imul(h ^ byte, 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function runtimeScale(cfg: Config, height: number, shoulders: number) {
  return {
    rootScale: +(1 + 0.1 * height).toFixed(3),
    armLocalYDelta: +((cfg.armOffset ?? 0.021) * shoulders).toFixed(5),
  };
}

export interface Generator {
  player(seed: string, role?: Role): Row;
  squad(seed: string): SquadRow[];
}

export function createGenerator(cfg: Config): Generator {
  function player(seed: string, role: Role = "MID"): Row {
    if (typeof seed !== "string" || !seed || !Object.hasOwn(cfg.buildByRole, role))
      throw new Error("Provide a nonempty seed and a valid role");
    function pick(field: string, weights: number[] | undefined = cfg.weights[field]): number {
      const options = cfg.options[field];
      const total = weights ? weights.reduce((a, b) => a + b, 0) : 0;
      if (
        !weights ||
        !options ||
        weights.length !== options.length ||
        !total ||
        !weights.every((w) => Number.isSafeInteger(w) && w >= 0)
      )
        throw new Error(`Invalid weights for ${field}`);
      let n = roll(seed, field) * total;
      for (let i = 0; i < weights.length; i++) {
        n -= weights[i]!;
        if (n < 0) return i;
      }
      throw new Error(`Weights for ${field} did not resolve`);
    }
    const opts = cfg.options;
    const face = pick("shape");
    const features = pick("features");
    const hair = pick("style");
    const skin = pick("skin") + 1;
    const beard = pick("beard");
    const natural = pick("natural") + 1;
    const dye = hair ? pick("dye") : 0;
    const colour = dye ? 10 + dye : natural;
    const mood = pick("mood");
    const intensity = mood ? (25 + Math.floor(roll(seed, "intensity") * 51)) / 100 : 0;
    const bodyPreset = opts.build[pick("build", cfg.buildByRole[role])]!;
    const properties = {
      "Hair style": hair,
      "Skin tone": skin,
      "Hair colour": colour,
      "Brow colour": dye ? natural : 0,
      "Facial hair": beard,
      "Beard colour": 0,
    } as Properties;
    const body: Weights = {};
    for (const [key, base] of Object.entries(cfg.bodies[bodyPreset]!) as [BodyKey, number][]) {
      const v = Math.max(-100, Math.min(100, base + Math.floor(roll(seed, key) * (2 * cfg.jitter + 1)) - cfg.jitter));
      properties[key] = v / 100;
      if (key !== "Height" && v) body[cfg.pairs[key][Number(v > 0) as 0 | 1]] = Math.abs(v) / 100;
    }
    const weights: Weights = { ...cfg.shapeWeights[face], ...cfg.featureWeights[features] };
    if (mood) weights[`Expr_${opts.mood[mood]}`] = intensity;
    return {
      seed,
      role,
      shape: opts.shape[face]!,
      features: opts.features[features]!,
      hairStyle: opts.style[hair]!,
      hairColour: cfg.colours[colour - 1]!,
      facialHair: opts.beard[beard]!,
      expression: opts.mood[mood]!,
      intensity,
      bodyPreset,
      properties,
      weights,
      runtimeBody: { ...runtimeScale(cfg, properties.Height, properties["Shoulder width"]), weights: body },
    };
  }
  function squad(seed: string): SquadRow[] {
    return cfg.roles.map((role, i) => ({ slot: i + 1, ...player(`${seed}/${String(i + 1).padStart(2, "0")}`, role) }));
  }
  return { player, squad };
}
