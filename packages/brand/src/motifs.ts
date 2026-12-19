/**
 * The motif library (#109): flat, faceted illustrations, original to Auto Soccer (no real club marks).
 * Each motif is drawn in a 100 × 100 box from colour roles, never fixed colours, so any club palette
 * recolours it consistently:
 *   main   the motif's colour        shade  a darker facet of it     light  a lighter facet
 *   accent a club accent detail      ink    dark details (eyes, nose) knock  cut-outs in the field colour
 * Provenance: authored by hand for this repository; licensed with it.
 */
import { ADDED, REDRAWN } from "./motifs-2.ts";

export type Role = "main" | "shade" | "light" | "accent" | "ink" | "knock";
/** A region (motif space, 0–100) where the main shapes turn to shade: the faceted house style for objects. */
export type Facet = number[];
export interface Layer {
  role: Role;
  d: string;
  /** Draw as a stroke of this width instead of a fill. */
  stroke?: number;
}
export type MotifCategory =
  | "animals"
  | "maritime"
  | "landscape"
  | "nature"
  | "celestial"
  | "energy"
  | "architecture"
  | "heraldry"
  | "sport"
  | "technology"
  | "mythic"
  | "industry";
export interface Motif {
  id: string;
  name: string;
  category: MotifCategory;
  /** For text-only models: what the motif shows and how it reads. */
  description: string;
  layers: Layer[];
  /** Shade the main shapes inside this polygon (flat x, y pairs). */
  facet?: Facet;
}

const poly = (...pts: number[]) => {
  let d = "";
  for (let i = 0; i < pts.length; i += 2) d += `${i ? "L" : "M"}${pts[i]} ${pts[i + 1]}`;
  return `${d}Z`;
};
const circ = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`;
/** Mirror points across x = 50. */
const mx = (...pts: number[]) => pts.map((v, i) => (i % 2 ? v : 100 - v));
const star = (cx: number, cy: number, n: number, ro: number, ri: number, rot = -90) => {
  const pts: number[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = ((rot + (i * 180) / n) * Math.PI) / 180;
    const r = i % 2 ? ri : ro;
    pts.push(Number((cx + r * Math.cos(a)).toFixed(1)), Number((cy + r * Math.sin(a)).toFixed(1)));
  }
  return poly(...pts);
};

const L = (role: Role, d: string, stroke?: number): Layer => (stroke ? { role, d, stroke } : { role, d });

const BASE: Motif[] = [
  // ── Animals ──────────────────────────────────────────────────────────────
  {
    id: "fox",
    name: "Fox",
    category: "animals",
    description: "a fox's head, front on: tall pointed ears, white cheeks, narrow muzzle",
    layers: [
      L("main", poly(16, 8, 38, 30, 24, 40)),
      L("main", poly(...mx(16, 8, 38, 30, 24, 40))),
      L("shade", poly(20, 16, 32, 30, 25, 35)),
      L("shade", poly(...mx(20, 16, 32, 30, 25, 35))),
      L("main", poly(22, 36, 36, 30, 50, 34, 64, 30, 78, 36, 88, 50, 66, 66, 50, 90, 34, 66, 12, 50)),
      L("shade", poly(50, 34, 60, 46, 50, 60, 40, 46)),
      L("light", poly(12, 50, 34, 58, 44, 72, 50, 90, 34, 66)),
      L("light", poly(...mx(12, 50, 34, 58, 44, 72, 50, 90, 34, 66))),
      L("ink", poly(30, 47, 42, 50, 35, 54)),
      L("ink", poly(...mx(30, 47, 42, 50, 35, 54))),
      L("ink", poly(45, 83, 55, 83, 50, 90)),
    ],
  },
  {
    id: "wolf",
    name: "Wolf",
    category: "animals",
    description: "a wolf's head, front on: upright ears, a heavy ruff and slanted eyes",
    layers: [
      L("main", poly(24, 4, 40, 30, 26, 34)),
      L("main", poly(...mx(24, 4, 40, 30, 26, 34))),
      L("shade", poly(10, 50, 22, 40, 30, 62, 26, 76, 12, 64)),
      L("shade", poly(...mx(10, 50, 22, 40, 30, 62, 26, 76, 12, 64))),
      L("main", poly(26, 32, 40, 27, 50, 32, 60, 27, 74, 32, 82, 52, 70, 62, 60, 84, 50, 94, 40, 84, 30, 62, 18, 52)),
      L("shade", poly(40, 27, 50, 32, 60, 27, 56, 42, 50, 46, 44, 42)),
      L("light", poly(42, 60, 50, 56, 58, 60, 57, 82, 50, 92, 43, 82)),
      L("ink", poly(28, 45, 43, 50, 33, 53)),
      L("ink", poly(...mx(28, 45, 43, 50, 33, 53))),
      L("ink", poly(45, 84, 55, 84, 50, 91)),
    ],
  },
  {
    id: "owl",
    name: "Owl",
    category: "animals",
    description: "an owl facing out: ear tufts, two large round eyes, folded wings",
    layers: [
      L("main", poly(24, 14, 38, 28, 50, 26, 62, 28, 76, 14, 80, 40, 82, 64, 70, 86, 50, 95, 30, 86, 18, 64, 20, 40)),
      L("shade", poly(20, 44, 34, 60, 32, 88, 18, 66)),
      L("shade", poly(...mx(20, 44, 34, 60, 32, 88, 18, 66))),
      L("light", circ(37, 45, 13)),
      L("light", circ(63, 45, 13)),
      L("ink", circ(38, 46, 6)),
      L("ink", circ(62, 46, 6)),
      L("accent", poly(45, 55, 55, 55, 50, 66)),
      L("light", poly(40, 72, 44, 76, 48, 72, 50, 76, 52, 72, 56, 76, 60, 72, 58, 80, 42, 80)),
    ],
  },
  {
    id: "lion",
    name: "Lion",
    category: "animals",
    description: "a lion's head, front on, framed by a spiked faceted mane",
    layers: [
      L("main", star(50, 52, 12, 46, 34, -75)),
      L("shade", star(50, 52, 12, 38, 30, -90)),
      L("light", poly(36, 30, 64, 30, 71, 52, 62, 75, 50, 82, 38, 75, 29, 52)),
      L("main", poly(41, 60, 59, 60, 57, 73, 50, 78, 43, 73)),
      L("ink", poly(44, 57, 56, 57, 50, 64)),
      L("ink", poly(36, 45, 46, 47, 39, 50)),
      L("ink", poly(...mx(36, 45, 46, 47, 39, 50))),
    ],
  },
  {
    id: "stag",
    name: "Stag",
    category: "animals",
    description: "a stag's head, front on, under a wide branching rack of antlers",
    layers: [
      L("main", "M40 34 L28 18 L22 4 M28 18 L16 16 M32 24 L34 10", 5),
      L("main", "M60 34 L72 18 L78 4 M72 18 L84 16 M68 24 L66 10", 5),
      L("main", poly(36, 36, 18, 28, 30, 46)),
      L("main", poly(...mx(36, 36, 18, 28, 30, 46))),
      L("main", poly(36, 32, 64, 32, 63, 58, 56, 82, 50, 88, 44, 82, 37, 58)),
      L("shade", poly(50, 32, 64, 32, 63, 58, 56, 82, 50, 88)),
      L("light", poly(42, 66, 58, 66, 56, 82, 50, 88, 44, 82)),
      L("ink", circ(42, 48, 2.6)),
      L("ink", circ(58, 48, 2.6)),
      L("ink", poly(46, 82, 54, 82, 50, 87)),
    ],
  },
  {
    id: "eagle",
    name: "Eagle",
    category: "animals",
    description: "an eagle with raised, spread wings and a hooked beak, seen from the front",
    layers: [
      L("main", poly(48, 42, 38, 30, 28, 14, 8, 8, 14, 22, 4, 28, 16, 38, 6, 46, 22, 54, 38, 58)),
      L("main", poly(...mx(48, 42, 38, 30, 28, 14, 8, 8, 14, 22, 4, 28, 16, 38, 6, 46, 22, 54, 38, 58))),
      L("shade", poly(38, 58, 22, 54, 6, 46, 16, 38, 36, 48)),
      L("shade", poly(...mx(38, 58, 22, 54, 6, 46, 16, 38, 36, 48))),
      L("main", poly(40, 36, 60, 36, 62, 62, 56, 80, 50, 92, 44, 80, 38, 62)),
      L("shade", poly(44, 80, 50, 98, 56, 80, 50, 88)),
      L("light", poly(41, 22, 50, 14, 59, 22, 59, 34, 50, 40, 41, 34)),
      L("accent", poly(49, 27, 60, 30, 53, 38, 51, 33)),
      L("ink", circ(46, 26, 2)),
    ],
  },
  {
    id: "bear",
    name: "Bear",
    category: "animals",
    description: "a bear's head, front on: round ears, broad face and a pale muzzle",
    layers: [
      L("main", circ(24, 24, 11)),
      L("main", circ(76, 24, 11)),
      L("shade", circ(24, 24, 5)),
      L("shade", circ(76, 24, 5)),
      L("main", poly(22, 30, 40, 21, 60, 21, 78, 30, 87, 52, 77, 74, 60, 87, 40, 87, 23, 74, 13, 52)),
      L("shade", poly(40, 21, 60, 21, 55, 40, 45, 40)),
      L("light", poly(37, 58, 63, 58, 67, 72, 57, 83, 43, 83, 33, 72)),
      L("ink", poly(43, 60, 57, 60, 50, 69)),
      L("ink", circ(36, 47, 3.2)),
      L("ink", circ(64, 47, 3.2)),
    ],
  },
  {
    id: "bull",
    name: "Bull",
    category: "animals",
    description: "a bull's head, front on, with curved horns and a broad muzzle",
    layers: [
      L("light", "M30 36 C14 32 6 20 10 6 C16 18 24 24 38 28 Z"),
      L("light", "M70 36 C86 32 94 20 90 6 C84 18 76 24 62 28 Z"),
      L("main", poly(24, 44, 8, 40, 22, 54)),
      L("main", poly(...mx(24, 44, 8, 40, 22, 54))),
      L("main", poly(30, 28, 70, 28, 77, 44, 66, 60, 64, 80, 50, 90, 36, 80, 34, 60, 23, 44)),
      L("shade", poly(50, 28, 60, 40, 50, 52, 40, 40)),
      L("light", poly(37, 68, 63, 68, 65, 82, 50, 93, 35, 82)),
      L("ink", circ(43, 79, 2.8)),
      L("ink", circ(57, 79, 2.8)),
      L("ink", poly(33, 48, 43, 50, 36, 53)),
      L("ink", poly(...mx(33, 48, 43, 50, 36, 53))),
    ],
  },
  {
    id: "horse",
    name: "Horse",
    category: "animals",
    description: "a horse's head and neck in profile, facing left, with a flowing mane",
    layers: [
      L("shade", poly(60, 8, 72, 4, 86, 22, 94, 46, 95, 72, 89, 94, 82, 94, 85, 72, 81, 52, 73, 34, 68, 20)),
      L(
        "main",
        poly(
          60,
          8,
          69,
          20,
          73,
          34,
          81,
          52,
          85,
          72,
          83,
          94,
          58,
          94,
          57,
          74,
          44,
          64,
          30,
          70,
          16,
          66,
          12,
          55,
          21,
          43,
          34,
          29,
          46,
          19,
        ),
      ),
      L("main", poly(52, 14, 55, 1, 62, 11)),
      L("shade", poly(44, 64, 57, 74, 59, 58, 48, 50)),
      L("light", poly(12, 55, 16, 66, 30, 70, 24, 58)),
      L("ink", circ(40, 34, 2.6)),
      L("ink", circ(19, 57, 1.8)),
    ],
  },
  {
    id: "shark",
    name: "Shark",
    category: "animals",
    description: "a shark in profile, swimming left, with a tall dorsal fin",
    layers: [
      L("main", "M4 54 Q28 38 58 40 L64 20 L74 42 Q86 45 94 36 L88 54 L95 72 Q84 62 74 64 Q52 72 28 66 Z"),
      L("light", "M10 57 Q30 66 52 68 Q44 60 30 58 Z"),
      L("shade", poly(46, 62, 56, 68, 50, 78, 42, 66)),
      L("ink", "M34 48 L32 58 M39 47 L37 58 M44 46 L42 58", 2),
      L("ink", circ(20, 50, 2.4)),
    ],
  },
  // ── Maritime ─────────────────────────────────────────────────────────────
  {
    id: "anchor",
    name: "Anchor",
    category: "maritime",
    description: "a ship's anchor: ring, crossbar, shaft and curved flukes",
    facet: [50, 0, 100, 0, 100, 100, 50, 100],
    layers: [
      L("main", circ(50, 13, 7), 5),
      L("main", "M30 26 H70 V33 H30 Z"),
      L("main", "M46 20 H54 V84 H46 Z"),
      L("shade", "M50 20 H54 V84 H50 Z"),
      L("main", "M14 58 L22 56 C24 72 36 82 47 84 L47 93 C28 91 16 79 14 58 Z"),
      L("main", "M86 58 L78 56 C76 72 64 82 53 84 L53 93 C72 91 84 79 86 58 Z"),
      L("main", poly(8, 58, 24, 48, 22, 64)),
      L("main", poly(...mx(8, 58, 24, 48, 22, 64))),
    ],
  },
  {
    id: "lighthouse",
    name: "Lighthouse",
    category: "maritime",
    description: "a striped lighthouse on a rock, its lamp casting beams both ways",
    layers: [
      L("accent", poly(58, 16, 97, 6, 97, 28)),
      L("accent", poly(42, 16, 3, 6, 3, 28)),
      L("main", poly(40, 30, 60, 30, 66, 88, 34, 88)),
      L("light", poly(38.6, 46, 61.4, 46, 62.6, 56, 37.4, 56)),
      L("light", poly(36.8, 66, 63.2, 66, 64.4, 76, 35.6, 76)),
      L("shade", "M35 25 H65 V31 H35 Z"),
      L("light", "M42 13 H58 V25 H42 Z"),
      L("main", poly(39, 14, 50, 3, 61, 14)),
      L("shade", poly(22, 88, 78, 88, 86, 97, 14, 97)),
    ],
  },
  {
    id: "ship",
    name: "Sailing ship",
    category: "maritime",
    description: "a two-sailed ship with a pennant, riding a wave",
    layers: [
      L("main", "M48 8 H52 V70 H48 Z"),
      L("accent", poly(52, 8, 66, 12, 52, 17)),
      L("light", poly(46, 16, 46, 62, 16, 62)),
      L("shade", poly(46, 30, 46, 62, 26, 62)),
      L("light", poly(54, 22, 54, 62, 82, 62)),
      L("main", poly(10, 68, 90, 68, 80, 84, 20, 84)),
      L("shade", poly(50, 68, 90, 68, 80, 84, 50, 84)),
      L("main", "M4 92 Q16 86 28 92 T52 92 T76 92 T100 92", 4),
    ],
  },
  {
    id: "wave",
    name: "Wave",
    category: "maritime",
    description: "a single curling ocean wave breaking to the right, with foam",
    layers: [
      L(
        "main",
        "M6 88 C10 56 34 26 64 24 C84 23 94 38 89 52 C82 44 70 43 62 50 C71 53 75 61 71 70 C63 60 51 61 47 71 C43 81 51 88 62 90 Z",
      ),
      L("shade", "M47 71 C51 61 63 60 71 70 C67 78 58 83 47 71 Z"),
      L("light", poly(64, 24, 70, 18, 74, 26, 80, 20, 82, 30, 88, 28, 89, 40, 84, 33, 78, 35, 72, 28)),
      L("shade", "M6 88 C10 70 18 56 30 46 C22 62 20 76 24 88 Z"),
    ],
  },
  // ── Landscape ────────────────────────────────────────────────────────────
  {
    id: "mountain",
    name: "Mountains",
    category: "landscape",
    description: "two snow-capped peaks, the larger on the left, with a low sun behind",
    layers: [
      L("accent", circ(74, 26, 11)),
      L("main", poly(6, 90, 42, 20, 64, 58, 76, 42, 96, 90)),
      L("shade", poly(42, 20, 64, 58, 58, 90, 48, 90)),
      L("shade", poly(76, 42, 96, 90, 80, 90)),
      L("light", poly(42, 20, 33, 38, 39, 35, 44, 42, 48, 33, 52, 36)),
      L("light", poly(76, 42, 70, 52, 75, 50, 80, 55, 82, 51)),
    ],
  },
  {
    id: "oak",
    name: "Oak tree",
    category: "nature",
    description: "a broad oak tree with a round, clustered canopy and a sturdy trunk",
    layers: [
      L("shade", "M44 60 H56 L58 90 H66 L68 95 H32 L34 90 H42 Z"),
      L("main", circ(33, 40, 19)),
      L("main", circ(55, 28, 21)),
      L("main", circ(70, 47, 19)),
      L("main", circ(47, 53, 20)),
      L("shade", circ(64, 59, 12)),
      L("light", circ(48, 22, 7)),
      L("light", circ(28, 34, 5)),
    ],
  },
  {
    id: "rose",
    name: "Rose",
    category: "nature",
    description: "a rose bloom seen from above, petals in faceted rings, with two leaves",
    layers: [
      L("accent", poly(30, 70, 8, 84, 14, 62)),
      L("accent", poly(...mx(30, 70, 8, 84, 14, 62))),
      L("main", star(50, 48, 5, 40, 30, -90)),
      L("shade", star(50, 48, 5, 30, 20, -54)),
      L("main", star(50, 48, 5, 20, 12, -90)),
      L("light", star(50, 48, 5, 10, 5, -54)),
    ],
  },
  {
    id: "leaf",
    name: "Leaf",
    category: "nature",
    description: "a single pointed leaf, tilted, with its central vein and stem",
    layers: [
      L("main", "M20 86 C14 50 40 16 86 12 C88 56 60 86 20 86 Z"),
      L("shade", "M20 86 C40 66 62 40 86 12 C88 56 60 86 20 86 Z"),
      L("light", "M18 90 L24 84 C44 64 64 40 84 16", 3),
    ],
  },
  // ── Celestial ────────────────────────────────────────────────────────────
  {
    id: "sun",
    name: "Sun",
    category: "celestial",
    description: "a sun: a bright disc ringed by sharp triangular rays",
    layers: [
      L("main", star(50, 50, 12, 46, 28)),
      L("shade", star(50, 50, 12, 46, 30, -75)),
      L("accent", circ(50, 50, 24)),
      L("light", circ(50, 50, 16)),
    ],
  },
  {
    id: "moon-star",
    name: "Crescent and star",
    category: "celestial",
    description: "a crescent moon cradling a five-pointed star",
    layers: [
      L("main", "M60 8 A42 42 0 1 0 60 92 A33 33 0 1 1 60 8 Z"),
      L("shade", "M60 92 A42 42 0 0 1 22 30 A33 33 0 0 0 60 92 Z"),
      L("accent", star(66, 46, 5, 16, 6.5)),
    ],
  },
  {
    id: "comet",
    name: "Comet",
    category: "celestial",
    description: "a comet streaking up to the right: a starry head and a faceted tail",
    layers: [
      L("main", poly(92, 6, 42, 52, 56, 64)),
      L("shade", poly(92, 6, 56, 64, 64, 72)),
      L("light", poly(92, 6, 46, 42, 50, 46)),
      L("accent", star(36, 66, 8, 26, 11)),
      L("light", circ(36, 66, 7)),
    ],
  },
  // ── Energy ───────────────────────────────────────────────────────────────
  {
    id: "bolt",
    name: "Lightning bolt",
    category: "energy",
    description: "a jagged lightning bolt striking down to the left",
    facet: [0, 50, 100, 30, 100, 100, 0, 100],
    layers: [
      L("main", poly(60, 4, 24, 56, 47, 56, 36, 96, 78, 40, 55, 40, 70, 4)),
      L("shade", poly(70, 4, 55, 40, 78, 40, 36, 96, 52, 46, 60, 4)),
      L("light", poly(60, 4, 24, 56, 30, 56, 62, 8)),
    ],
  },
  {
    id: "flame",
    name: "Flame",
    category: "energy",
    description: "a rising flame with a bright inner core",
    layers: [
      L(
        "main",
        "M50 4 C62 24 82 38 80 64 C78 84 64 95 50 95 C36 95 22 84 20 64 C20 48 32 40 36 24 C40 36 44 40 48 42 C46 30 46 16 50 4 Z",
      ),
      L("shade", "M50 95 C64 95 78 84 80 64 C82 50 74 40 66 30 C70 50 64 70 50 95 Z"),
      L("accent", "M50 44 C58 54 66 63 64 76 C62 86 56 90 50 90 C44 90 38 86 36 76 C36 66 44 60 50 44 Z"),
      L("light", "M50 64 C54 70 57 75 56 81 C55 85 52 87 50 87 C48 87 45 85 44 81 C44 76 47 72 50 64 Z"),
    ],
  },
  {
    id: "cog",
    name: "Cog",
    category: "energy",
    description: "a toothed cog wheel with a round hub",
    layers: [
      L("main", star(50, 50, 10, 46, 36, -90)),
      L("main", circ(50, 50, 38)),
      L("shade", "M50 12 A38 38 0 0 1 50 88 Z"),
      L("knock", circ(50, 50, 15)),
      L("light", circ(50, 50, 15), 4),
    ],
  },
  // ── Architecture ─────────────────────────────────────────────────────────
  {
    id: "tower",
    name: "Castle tower",
    category: "architecture",
    description: "a battlemented castle tower with an arched gate and a flag",
    layers: [
      L("accent", poly(50, 4, 64, 8, 50, 12)),
      L("main", "M49 4 H51 V24 H49 Z"),
      L("main", "M22 94 V34 H28 V24 H38 V34 H46 V24 H54 V34 H62 V24 H72 V34 H78 V94 Z"),
      L("shade", "M62 34 V24 H72 V34 H78 V94 H62 Z"),
      L("knock", "M42 94 V72 A8 8 0 0 1 58 72 V94 Z"),
      L("knock", "M32 46 H38 V58 H32 Z"),
      L("knock", "M62 46 H68 V58 H62 Z"),
    ],
  },
  {
    id: "bridge",
    name: "Suspension bridge",
    category: "architecture",
    description: "a suspension bridge: two towers, sweeping cables and a deck over water",
    layers: [
      L("main", "M2 46 L27 20 Q50 64 73 20 L98 46", 3),
      L("main", "M34 34 V62 M42 44 V62 M50 48 V62 M58 44 V62 M66 34 V62", 1.6),
      L("main", "M23 16 H31 V80 H23 Z"),
      L("main", "M69 16 H77 V80 H69 Z"),
      L("shade", "M27 16 H31 V80 H27 Z"),
      L("shade", "M73 16 H77 V80 H73 Z"),
      L("main", "M2 60 H98 V67 H2 Z"),
      L("light", "M4 84 Q16 78 28 84 T52 84 T76 84 T100 84", 3),
    ],
  },
  // ── Heraldry ─────────────────────────────────────────────────────────────
  {
    id: "crown",
    name: "Crown",
    category: "heraldry",
    description: "a five-pointed crown with jewels on its tips and band",
    layers: [
      L("main", poly(14, 74, 8, 28, 30, 50, 50, 16, 70, 50, 92, 28, 86, 74)),
      L("shade", poly(50, 16, 70, 50, 92, 28, 86, 74, 50, 74)),
      L("light", "M12 74 H88 V88 H12 Z"),
      L("accent", circ(50, 15, 5.5)),
      L("accent", circ(8, 27, 4.5)),
      L("accent", circ(92, 27, 4.5)),
      L("ink", circ(30, 81, 3)),
      L("ink", circ(50, 81, 3)),
      L("ink", circ(70, 81, 3)),
    ],
  },
  {
    id: "key",
    name: "Key",
    category: "heraldry",
    description: "an old key standing upright: a round bow, a shaft and a toothed bit",
    layers: [
      L("main", circ(50, 24, 18)),
      L("knock", circ(50, 24, 8)),
      L("main", "M45 40 H55 V94 H45 Z"),
      L("shade", "M50 40 H55 V94 H50 Z"),
      L("main", "M55 72 H68 V79 H55 Z"),
      L("main", "M55 84 H64 V91 H55 Z"),
    ],
  },
  {
    id: "swallow",
    name: "Swallow",
    category: "nature",
    description: "a swallow in flight, swept wings and a forked tail",
    layers: [
      L("main", poly(6, 34, 40, 46, 52, 32, 58, 46, 94, 28, 66, 56, 72, 78, 58, 64, 46, 82, 46, 60)),
      L("shade", poly(58, 46, 94, 28, 66, 56)),
      L("light", poly(46, 60, 58, 64, 52, 54)),
      L("accent", poly(52, 32, 60, 28, 57, 36)),
    ],
  },
];

const REDRAWN_BY_ID = new Map(REDRAWN.map((m) => [m.id, m]));
/** Retired: the rose read as a gem; ids stay reserved so a stored spec never silently changes meaning. */
const RETIRED = new Set(["rose"]);
export const MOTIFS: Motif[] = [
  ...BASE.filter((m) => !RETIRED.has(m.id)).map((m) => REDRAWN_BY_ID.get(m.id) ?? m),
  ...ADDED,
];
export const MOTIF_BY_ID = new Map(MOTIFS.map((m) => [m.id, m]));
