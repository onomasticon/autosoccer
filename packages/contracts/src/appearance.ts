/**
 * Player appearance: the identity a rendered player image is made from (docs/design/player-visuals.md).
 * An appearance is resolved once, stored, and never re-derived: the generator only proposes one for a
 * player who has none. Every value is a catalogue id or a rounded number, so the same stored
 * appearance renders the same character for as long as the asset pack supports its version.
 *
 * Everything here is cosmetic. It says nothing about ability and must never feed the simulator.
 */
import { z } from "zod";
import { hashHex } from "./brand.ts";

/** Bump when a catalogue or the generator changes what a seed produces. Stored appearances keep theirs. */
export const APPEARANCE_VERSION = 1;

/** Which base mesh the character is built on. Not a statement about the player beyond that. */
export const BODIES = ["male", "female"] as const;
export type Body = (typeof BODIES)[number];

type Entry<Id extends string> = {
  id: Id;
  /** Relative pick weight per body; a body missing from the map never gets this entry. */
  weight: Partial<Record<Body, number>>;
};

/** Curated skin tones, light to deep. The order is meaningful: neighbours are similar. */
export const SKIN_TONES = [
  { id: "skin-1", hex: "#F0C8AC" },
  { id: "skin-2", hex: "#E3B08D" },
  { id: "skin-3", hex: "#D49A6E" },
  { id: "skin-4", hex: "#C98E63" },
  { id: "skin-5", hex: "#A8714A" },
  { id: "skin-6", hex: "#8A5636" },
  { id: "skin-7", hex: "#6B3F27" },
  { id: "skin-8", hex: "#4A2A1A" },
] as const;
export type SkinToneId = (typeof SKIN_TONES)[number]["id"];

/** Hair colours. Natural shades are common; dyed ones are rare and stand out (as in the mockup). */
export const HAIR_COLORS = [
  { id: "black", hex: "#1E1A1A", natural: true, weight: 30 },
  { id: "dark-brown", hex: "#3B2A20", natural: true, weight: 26 },
  { id: "brown", hex: "#6A4630", natural: true, weight: 16 },
  { id: "auburn", hex: "#8C3F22", natural: true, weight: 6 },
  { id: "ginger", hex: "#C1622B", natural: true, weight: 4 },
  { id: "blonde", hex: "#D9B35E", natural: true, weight: 8 },
  { id: "platinum", hex: "#ECE6D6", natural: false, weight: 3 },
  { id: "pink", hex: "#E6538F", natural: false, weight: 2 },
  { id: "violet", hex: "#7C3AED", natural: false, weight: 2 },
  { id: "blue", hex: "#3B6FE0", natural: false, weight: 1.5 },
  { id: "green", hex: "#2E9E5B", natural: false, weight: 1 },
] as const;
export type HairColorId = (typeof HAIR_COLORS)[number]["id"];

export const HAIRSTYLES = [
  { id: "shaved", weight: { male: 4, female: 0.5 } },
  { id: "buzz", weight: { male: 8, female: 1 } },
  { id: "crop", weight: { male: 10, female: 2 } },
  { id: "fade", weight: { male: 10, female: 1 } },
  { id: "quiff", weight: { male: 7 } },
  { id: "spiky", weight: { male: 6, female: 1 } },
  { id: "curly-top", weight: { male: 7, female: 2 } },
  { id: "afro", weight: { male: 4, female: 4 } },
  { id: "twists", weight: { male: 4, female: 3 } },
  { id: "locs", weight: { male: 3, female: 4 } },
  { id: "cornrows", weight: { male: 3, female: 4 } },
  { id: "man-bun", weight: { male: 3 } },
  { id: "pixie", weight: { female: 5 } },
  { id: "bob", weight: { female: 4 } },
  { id: "ponytail", weight: { male: 0.5, female: 12 } },
  { id: "high-ponytail", weight: { female: 9 } },
  { id: "bun", weight: { female: 8 } },
  { id: "braids", weight: { female: 7 } },
  { id: "long-tied", weight: { male: 1, female: 5 } },
] as const satisfies readonly Entry<string>[];
export type HairstyleId = (typeof HAIRSTYLES)[number]["id"];

export const FACIAL_HAIR = [
  { id: "none", weight: { male: 50, female: 1 } },
  { id: "stubble", weight: { male: 22 } },
  { id: "moustache", weight: { male: 4 } },
  { id: "goatee", weight: { male: 8 } },
  { id: "short-beard", weight: { male: 10 } },
  { id: "full-beard", weight: { male: 6 } },
] as const satisfies readonly Entry<string>[];
export type FacialHairId = (typeof FACIAL_HAIR)[number]["id"];

export const ACCESSORIES = [
  { id: "none", weight: { male: 70, female: 60 } },
  { id: "headband", weight: { male: 8, female: 10 } },
  { id: "alice-band", weight: { male: 3, female: 10 } },
  { id: "sports-glasses", weight: { male: 3, female: 3 } },
  { id: "ear-stud", weight: { male: 6, female: 10 } },
  { id: "wristbands", weight: { male: 6, female: 5 } },
] as const satisfies readonly Entry<string>[];
export type AccessoryId = (typeof ACCESSORIES)[number]["id"];

/** Rare distinguishing marks: a little goes a long way. */
export const MARKS = [
  { id: "none", weight: { male: 80, female: 80 } },
  { id: "freckles", weight: { male: 6, female: 8 } },
  { id: "brow-slit", weight: { male: 4, female: 2 } },
  { id: "cheek-scar", weight: { male: 2, female: 1 } },
  { id: "sleeve-tattoo", weight: { male: 5, female: 4 } },
  { id: "beauty-mark", weight: { male: 2, female: 4 } },
] as const satisfies readonly Entry<string>[];
export type MarkId = (typeof MARKS)[number]["id"];

/** Face shape keys on the base head, each −1…1 with 0 the neutral sculpt. */
export const FACE_KEYS = [
  "faceLength",
  "jawWidth",
  "chinLength",
  "cheekbones",
  "browHeight",
  "browAngle",
  "eyeSize",
  "eyeSpacing",
  "eyeTilt",
  "noseWidth",
  "noseLength",
  "noseBridge",
  "mouthWidth",
  "lipFullness",
  "earSize",
] as const;
export type FaceKey = (typeof FACE_KEYS)[number];

/** Body shape keys, each −1…1 with 0 the neutral body for its base mesh. */
export const BUILD_KEYS = ["height", "shoulders", "mass", "legLength"] as const;
export type BuildKey = (typeof BUILD_KEYS)[number];

const ids = <T extends readonly { id: string }[]>(xs: T) => xs.map((x) => x.id) as unknown as [T[number]["id"]];
const Shape = z.number().min(-1).max(1);

export const PlayerAppearance = z
  .object({
    version: z.number().int().positive(),
    body: z.enum(BODIES),
    skin: z.enum(ids(SKIN_TONES)),
    hair: z.object({ style: z.enum(ids(HAIRSTYLES)), color: z.enum(ids(HAIR_COLORS)) }).strict(),
    facialHair: z.enum(ids(FACIAL_HAIR)),
    accessory: z.enum(ids(ACCESSORIES)),
    mark: z.enum(ids(MARKS)),
    face: z.object(Object.fromEntries(FACE_KEYS.map((k) => [k, Shape])) as Record<FaceKey, typeof Shape>).strict(),
    build: z.object(Object.fromEntries(BUILD_KEYS.map((k) => [k, Shape])) as Record<BuildKey, typeof Shape>).strict(),
  })
  .strict();
export type PlayerAppearance = z.infer<typeof PlayerAppearance>;

// --- Rendering -------------------------------------------------------------------------------------

/** The fixed pose library. A render never invents a pose. */
export const POSES = [
  "profile-neutral",
  "arms-crossed",
  "hands-on-hips",
  "ball-under-arm",
  "ball-at-feet",
  "thumbs-up",
  "pointing",
  "celebrate-fist",
  "celebrate-arms-wide",
  "keeper-gloves-clap",
  "presser-seated",
  "walk-out",
] as const;
export type Pose = (typeof POSES)[number];

/** Locked camera presets: lens, framing and output size live in the render spec, not per image. */
export const SHOTS = {
  headshot: { width: 1024, height: 1024, focalMm: 85 },
  "half-body": { width: 1200, height: 1500, focalMm: 70 },
  "full-body": { width: 1200, height: 1800, focalMm: 50 },
  "three-quarter": { width: 1600, height: 1200, focalMm: 50 },
  card: { width: 900, height: 1260, focalMm: 70 },
} as const;
export type Shot = keyof typeof SHOTS;

/** Everything one render depends on. Same spec, same image: caches key on its canonical JSON. */
export const RenderSpec = z
  .object({
    assetPack: z.string().regex(/^\d+\.\d+\.\d+$/, "semver of the Blender asset pack"),
    appearance: PlayerAppearance,
    kit: z
      .object({
        shirt: z.string(),
        shorts: z.string(),
        socks: z.string(),
        trim: z.string(),
        pattern: z.string(),
      })
      .strict(),
    shirtNumber: z.number().int().min(1).max(99),
    crestSvg: z.string().optional().describe("the club crest, decaled on the chest"),
    pose: z.enum(POSES),
    shot: z.enum(Object.keys(SHOTS) as [Shot, ...Shot[]]),
    background: z.enum(["transparent", "studio", "pitch"]).default("transparent"),
  })
  .strict();
export type RenderSpec = z.infer<typeof RenderSpec>;

/** Canonical JSON (sorted keys) so equal specs hash equally whatever order they were built in. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

// --- Generator -------------------------------------------------------------------------------------

/** mulberry32 seeded from a string: deterministic, dependency-free, the same in Bun and the browser. */
function rng(seed: string): () => number {
  let a = Number.parseInt(hashHex(seed), 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T extends { weight: number }>(xs: readonly T[], r: () => number): T {
  const total = xs.reduce((s, x) => s + x.weight, 0);
  let roll = r() * total;
  for (const x of xs) {
    roll -= x.weight;
    if (roll < 0) return x;
  }
  return xs[xs.length - 1]!;
}

const forBody = <T extends Entry<string>>(xs: readonly T[], body: Body) =>
  xs.flatMap((x) => (x.weight[body] ? [{ ...x, weight: x.weight[body]! }] : []));

/** Bell-ish in −1…1 (mean of three uniforms, stretched), rounded to 0.01: most faces near neutral. */
const shape = (r: () => number) => Math.round(Math.max(-1, Math.min(1, (r() + r() + r() - 1.5) * 1.2)) * 100) / 100;

export interface AppearanceOptions {
  /** The base mesh. Left out, the seed picks one (even odds). */
  body?: Body;
}

/** A proposed appearance for a seed. Pure: the same seed and options always give the same result. */
export function generateAppearance(seed: string, opts: AppearanceOptions = {}): PlayerAppearance {
  const r = rng(`appearance:v${APPEARANCE_VERSION}:${seed}`);
  const body: Body = opts.body ?? (r() < 0.5 ? "male" : "female");
  const skin = SKIN_TONES[Math.floor(r() * SKIN_TONES.length)]!.id;
  const style = pick(forBody(HAIRSTYLES, body), r).id;
  // Shaved heads show no colour worth dyeing; keep them natural so the colour field stays meaningful.
  const colors = style === "shaved" ? HAIR_COLORS.filter((c) => c.natural) : HAIR_COLORS;
  const color = pick(colors, r).id;
  return {
    version: APPEARANCE_VERSION,
    body,
    skin,
    hair: { style, color },
    facialHair: pick(forBody(FACIAL_HAIR, body), r).id,
    accessory: pick(forBody(ACCESSORIES, body), r).id,
    mark: pick(forBody(MARKS, body), r).id,
    face: Object.fromEntries(FACE_KEYS.map((k) => [k, shape(r)])) as PlayerAppearance["face"],
    build: Object.fromEntries(BUILD_KEYS.map((k) => [k, shape(r)])) as PlayerAppearance["build"],
  };
}

// --- Similarity ------------------------------------------------------------------------------------

/**
 * How far apart two players look, 0 (identical) to 1. Weighted by what reads at headshot size:
 * hair first (silhouette and colour), then skin, facial hair and body, then the face sculpt.
 */
export const DISTANCE_WEIGHTS = {
  body: 0.14,
  skin: 0.14,
  hairStyle: 0.2,
  hairColor: 0.14,
  facialHair: 0.08,
  accessory: 0.04,
  mark: 0.03,
  face: 0.17,
  build: 0.06,
} as const;

const skinIndex = (id: SkinToneId) => SKIN_TONES.findIndex((s) => s.id === id);
const hairHex = (id: HairColorId) => HAIR_COLORS.find((c) => c.id === id)!.hex;

/** Perceived difference between two hair colours, 0…1 (redmean RGB distance, normalised). */
function hairColorDistance(a: HairColorId, b: HairColorId): number {
  if (a === b) return 0;
  const p = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const [r1, g1, b1] = p(hairHex(a)) as [number, number, number];
  const [r2, g2, b2] = p(hairHex(b)) as [number, number, number];
  const rm = (r1 + r2) / 2;
  const d = Math.sqrt((2 + rm / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - rm) / 256) * (b1 - b2) ** 2);
  return Math.min(1, d / 400);
}

/** Root-mean-square difference of two shape-key sets, scaled to 0…1. */
const rms = <K extends string>(keys: readonly K[], a: Record<K, number>, b: Record<K, number>) =>
  Math.min(1, Math.sqrt(keys.reduce((s, k) => s + (a[k] - b[k]) ** 2, 0) / keys.length) / 1.2);

export function appearanceDistance(a: PlayerAppearance, b: PlayerAppearance): number {
  const w = DISTANCE_WEIGHTS;
  // A shaved head makes hair colour nearly invisible.
  const colorVisible = a.hair.style === "shaved" && b.hair.style === "shaved" ? 0.2 : 1;
  return (
    w.body * Number(a.body !== b.body) +
    w.skin * Math.min(1, Math.abs(skinIndex(a.skin) - skinIndex(b.skin)) / 3) +
    w.hairStyle * Number(a.hair.style !== b.hair.style) +
    w.hairColor * hairColorDistance(a.hair.color, b.hair.color) * colorVisible +
    w.facialHair * Number(a.facialHair !== b.facialHair) +
    w.accessory * Number(a.accessory !== b.accessory) +
    w.mark * Number(a.mark !== b.mark) +
    w.face * rms(FACE_KEYS, a.face, b.face) +
    w.build * rms(BUILD_KEYS, a.build, b.build)
  );
}

/**
 * Same body, near skin, same haircut and near hair colour: at a thumbnail these read as one person
 * whatever the face sculpt says, so the assigner treats them as twins outright.
 */
export function lookAlike(a: PlayerAppearance, b: PlayerAppearance): boolean {
  return (
    a.body === b.body &&
    Math.abs(skinIndex(a.skin) - skinIndex(b.skin)) <= 1 &&
    a.hair.style === b.hair.style &&
    hairColorDistance(a.hair.color, b.hair.color) < 0.15 &&
    a.facialHair === b.facialHair
  );
}

/** Minimum distance between two players in the same squad. */
export const SQUAD_MIN_DISTANCE = 0.4;
/** Minimum distance between any two players in the league. */
export const LEAGUE_MIN_DISTANCE = 0.25;
/** Candidates tried per player before settling for the most distinct one seen. */
export const MAX_ATTEMPTS = 64;

export interface AppearanceSubject {
  id: string;
  /** Squad-mates must clear the stricter bar. Null for unattached players. */
  teamId: string | null;
  body?: Body;
}

export interface AssignedAppearance extends AppearanceSubject {
  appearance: PlayerAppearance;
}

export interface AssignResult {
  appearance: PlayerAppearance;
  /** Which candidate was kept (0 = the player's first proposal). */
  attempt: number;
  /** False when no candidate cleared both bars and the most distinct one was kept instead. */
  clean: boolean;
}

/**
 * Propose appearances for players who have none, keeping them distinct from everyone already
 * assigned (`existing`, never changed) and from each other. Deterministic: players are taken in id
 * order and each tries `${id}#0`, `${id}#1`, … until one clears the squad and league bars.
 */
export function assignAppearances(
  players: readonly AppearanceSubject[],
  existing: readonly AssignedAppearance[] = [],
): Map<string, AssignResult> {
  const placed: AssignedAppearance[] = [...existing];
  const out = new Map<string, AssignResult>();
  for (const p of [...players].sort((a, b) => a.id.localeCompare(b.id))) {
    let best: { appearance: PlayerAppearance; attempt: number; score: number } | null = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const appearance = generateAppearance(`${p.id}#${attempt}`, { body: p.body });
      // Score: how far the candidate clears its tightest bar (negative = fails).
      let score = Number.POSITIVE_INFINITY;
      for (const q of placed) {
        const squad = p.teamId !== null && q.teamId === p.teamId;
        const d = appearanceDistance(appearance, q.appearance);
        const margin = lookAlike(appearance, q.appearance)
          ? -1 + d
          : d - (squad ? SQUAD_MIN_DISTANCE : LEAGUE_MIN_DISTANCE);
        if (margin < score) score = margin;
      }
      if (!best || score > best.score) best = { appearance, attempt, score };
      if (score >= 0) break;
    }
    out.set(p.id, { appearance: best!.appearance, attempt: best!.attempt, clean: best!.score >= 0 });
    placed.push({ ...p, appearance: best!.appearance });
  }
  return out;
}
