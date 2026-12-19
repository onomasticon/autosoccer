/**
 * Motif library, round 3 (#109): object motifs faceted to match the animals, the weakest redrawn, and
 * new categories (sport, technology, mythic, sea, insects, industry, plants). Same roles as motifs.ts.
 * Provenance: authored by hand for this repository; licensed with it.
 */
import type { Layer, Motif, Role } from "./motifs.ts";

const L = (role: Role, d: string, stroke?: number): Layer => (stroke ? { role, d, stroke } : { role, d });
const f = (n: number) => Number(n.toFixed(1));
const poly = (...pts: number[]) => {
  let d = "";
  for (let i = 0; i < pts.length; i += 2) d += `${i ? "L" : "M"}${f(pts[i]!)} ${f(pts[i + 1]!)}`;
  return `${d}Z`;
};
const mx = (...pts: number[]) => pts.map((v, i) => (i % 2 ? v : 100 - v));
/** A regular n-gon. */
const ngon = (cx: number, cy: number, r: number, n: number, rot = -90) =>
  poly(
    ...Array.from({ length: n }, (_, i) => [
      cx + r * Math.cos(((rot + (360 * i) / n) * Math.PI) / 180),
      cy + r * Math.sin(((rot + (360 * i) / n) * Math.PI) / 180),
    ]).flat(),
  );
/** A bar of width w from (x1, y1) to (x2, y2). */
const bar = (x1: number, y1: number, x2: number, y2: number, w: number) => {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const nx = (-(y2 - y1) / len) * (w / 2);
  const ny = ((x2 - x1) / len) * (w / 2);
  return poly(x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny);
};
/** Points along a circle from a0 to a1 degrees. */
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }).flat();

/** Redrawn motifs: replace the round-2 drawings with the same ids. */
export const REDRAWN: Motif[] = [
  {
    id: "leaf",
    name: "Leaf",
    category: "nature",
    description: "a single pointed leaf, tilted, faceted along its central vein",
    facet: [50, 50, 100, 0, 100, 100, 0, 100],
    layers: [
      L("main", poly(12, 90, 20, 62, 34, 38, 56, 20, 90, 10, 50, 50)),
      L("shade", poly(90, 10, 84, 40, 68, 64, 44, 80, 12, 90, 50, 50)),
      L("light", poly(34, 38, 56, 20, 90, 10, 50, 50)),
      L("shade", poly(12, 90, 20, 62, 30, 70)),
      L("light", "M8 94 L86 14", 2.6),
    ],
  },
  {
    id: "key",
    name: "Key",
    category: "heraldry",
    description: "an old key standing upright: an octagonal bow, a shaft and a toothed bit",
    facet: [50, 0, 100, 0, 100, 100, 50, 100],
    layers: [
      L("main", ngon(50, 24, 20, 8, -67.5)),
      L("shade", poly(50, 4, 64, 10, 70, 24, 64, 38, 50, 44)),
      L("knock", ngon(50, 24, 8, 8, -67.5)),
      L("main", "M44 42 H56 V94 H44 Z"),
      L("shade", "M50 42 H56 V94 H50 Z"),
      L("main", "M56 70 H72 V78 H56 Z"),
      L("shade", "M56 84 H67 V92 H56 Z"),
      L("light", "M44 42 H48 V94 H44 Z"),
    ],
  },
  {
    id: "moon-star",
    name: "Moon and cloud",
    category: "celestial",
    description: "a faceted crescent moon rising behind a drifting cloud",
    layers: [
      L("main", "M48.5 10.1 A38 38 0 1 0 81.2 62.3 A31 31 0 1 1 48.5 10.1 Z"),
      L("shade", "M20 66 A38 38 0 0 0 81.2 62.3 A31 31 0 0 1 40 60 Z"),
      L("light", poly(14, 76, 22, 64, 36, 62, 44, 50, 60, 48, 72, 58, 86, 60, 94, 74, 86, 84, 18, 84)),
      L("accent", poly(18, 84, 86, 84, 94, 74, 90, 80, 22, 80, 14, 76)),
    ],
  },

  {
    id: "cog",
    name: "Cog",
    category: "energy",
    description: "a faceted toothed cog wheel with an open hub",
    facet: [50, 50, 100, 0, 100, 100, 0, 100],
    layers: [
      ...Array.from({ length: 10 }, (_, i) => {
        const a = (i * 36 * Math.PI) / 180;
        return L(
          i % 2 ? "shade" : "main",
          bar(50 + 30 * Math.cos(a), 50 + 30 * Math.sin(a), 50 + 46 * Math.cos(a), 50 + 46 * Math.sin(a), 14),
        );
      }),
      L("main", ngon(50, 50, 36, 20)),
      L("shade", poly(...arc(50, 50, 36, -90, 90, 10))),
      L("light", poly(...arc(50, 50, 36, 180, 240, 4), 50, 50)),
      L("knock", ngon(50, 50, 14, 10)),
    ],
  },
  {
    id: "crown",
    name: "Crown",
    category: "heraldry",
    description: "a five-pointed faceted crown with jewels on its tips and band",
    layers: [
      L("main", poly(14, 74, 8, 28, 30, 50, 50, 14, 70, 50, 92, 28, 86, 74)),
      L("light", poly(8, 28, 30, 50, 20, 74, 14, 74)),
      L("light", poly(50, 14, 50, 74, 36, 74, 30, 50)),
      L("shade", poly(50, 14, 70, 50, 64, 74, 50, 74)),
      L("shade", poly(92, 28, 86, 74, 80, 74, 70, 50)),
      L("shade", "M10 74 H90 V90 H10 Z"),
      L("light", "M10 74 H90 V79 H10 Z"),
      L("accent", ngon(50, 13, 6, 4, 0)),
      L("accent", ngon(8, 27, 5, 4, 0)),
      L("accent", ngon(92, 27, 5, 4, 0)),
      L("accent", ngon(30, 84, 3.5, 4, 0)),
      L("accent", ngon(50, 84, 3.5, 4, 0)),
      L("accent", ngon(70, 84, 3.5, 4, 0)),
    ],
  },
  {
    id: "swallow",
    name: "Swallow",
    category: "nature",
    description: "a swallow in profile, flying right, with swept wings and a long forked tail",
    layers: [
      L("main", poly(66, 34, 40, 4, 28, 6, 50, 40)),
      L("shade", poly(66, 34, 50, 40, 40, 4)),
      L("main", poly(94, 33, 82, 27, 68, 31, 48, 45, 28, 56, 6, 76, 32, 62, 16, 88, 42, 62, 60, 52, 78, 42)),
      L("shade", poly(60, 46, 34, 66, 52, 52)),
      L("light", poly(78, 42, 60, 52, 50, 52, 64, 40)),
      L("accent", poly(92, 34, 82, 41, 78, 36)),
      L("ink", ngon(82, 31, 1.9, 6)),
    ],
  },

  {
    id: "oak",
    name: "Oak tree",
    category: "nature",
    description: "a broad oak tree with a faceted, spreading crown and a branching trunk",
    layers: [
      L("shade", poly(43, 94, 46, 66, 36, 58, 41, 55, 48, 61, 50, 50, 52, 61, 61, 54, 64, 58, 54, 66, 57, 94)),
      L("main", poly(12, 56, 16, 36, 30, 20, 52, 11, 72, 17, 87, 33, 89, 56, 74, 68, 52, 70, 28, 68)),
      L("shade", poly(52, 11, 72, 17, 87, 33, 89, 56, 62, 44)),
      L("light", poly(16, 36, 30, 20, 52, 11, 38, 38)),
      L("shade", poly(28, 68, 52, 70, 74, 68, 60, 56, 40, 56)),
      L("light", poly(38, 38, 52, 11, 62, 44)),
      L("shade", poly(30, 94, 70, 94, 66, 98, 34, 98)),
    ],
  },
  {
    id: "comet",
    name: "Comet",
    category: "celestial",
    description: "a comet: a bright faceted head trailing three streaming tails down to the left",
    layers: [
      L("main", "M58 44 Q32 62 6 92 Q30 74 54 54 Z"),
      L("light", "M64 52 Q46 72 26 96 Q46 80 62 60 Z"),
      L("shade", "M52 38 Q30 46 4 64 Q30 54 50 46 Z"),
      L("accent", ngon(66, 36, 18, 8)),
      L("light", ngon(66, 36, 9, 8, -67.5)),
      L("shade", poly(...arc(66, 36, 18, 0, 90, 2), 66, 36)),
    ],
  },
  {
    id: "shark",
    name: "Shark",
    category: "animals",
    description: "a shark in profile, swimming left, with a tall dorsal fin and a raised tail",
    layers: [
      L("main", "M2 56 Q24 34 56 34 L62 10 L74 36 Q88 38 96 24 L90 50 L98 76 Q86 62 74 62 L66 78 L58 64 Q30 74 2 56 Z"),
      L("light", "M6 58 Q30 72 58 64 Q34 62 6 58 Z"),
      L("shade", poly(62, 10, 74, 36, 64, 34)),
      L("shade", poly(74, 62, 66, 78, 62, 64)),
      L("knock", poly(32, 44, 34, 44, 32, 56, 30, 56)),
      L("knock", poly(38, 43, 40, 43, 38, 56, 36, 56)),
      L("ink", ngon(16, 50, 2.6, 6)),
    ],
  },
];

/** New categories. */
export const ADDED: Motif[] = [
  {
    id: "ball",
    name: "Football",
    category: "sport",
    description: "a classic football: white panels, ink pentagons and seams, a shaded side",
    layers: [
      L("ink", ngon(50, 50, 47, 20)),
      L("light", ngon(50, 50, 43, 20)),
      L("shade", poly(...arc(50, 50, 43, -30, 100, 6), ...arc(40, 42, 40, 100, -30, 6))),
      L("ink", ngon(50, 50, 13, 5)),
      ...Array.from({ length: 5 }, (_, i) => {
        const a = ((-90 + i * 72) * Math.PI) / 180;
        return L(
          "ink",
          poly(
            ...arc(
              50 + 34 * Math.cos(a),
              50 + 34 * Math.sin(a),
              10,
              -90 + i * 72 + 180 - 72,
              -90 + i * 72 + 180 + 72 * 2,
              3,
            ),
          ),
        );
      }),
      ...Array.from({ length: 5 }, (_, i) => {
        const a = ((-90 + i * 72) * Math.PI) / 180;
        return L(
          "ink",
          `M${f(50 + 13 * Math.cos(a))} ${f(50 + 13 * Math.sin(a))}L${f(50 + 25 * Math.cos(a))} ${f(50 + 25 * Math.sin(a))}`,
          3,
        );
      }),
    ],
  },

  {
    id: "boot",
    name: "Football boot",
    category: "sport",
    description: "a football boot in profile, toe to the right, with studs and laces",
    layers: [
      L("main", "M10 30 L34 26 L40 46 Q62 48 82 56 Q94 62 92 72 L12 72 Q8 52 10 30 Z"),
      L("shade", "M12 64 H92 Q92 72 88 74 H12 Z"),
      L("light", poly(34, 26, 40, 46, 30, 44, 26, 28)),
      L("accent", "M38 50 L48 42 M46 52 L56 44 M54 54 L64 47", 3),
      L("main", "M18 74 H28 V84 H18 Z M44 74 H54 V84 H44 Z M70 74 H80 V84 H70 Z"),
    ],
  },
  {
    id: "chip",
    name: "Circuit chip",
    category: "technology",
    description: "a microchip: a faceted square core with pins on every side and a lit centre",
    facet: [50, 0, 100, 0, 100, 100, 50, 100],
    layers: [
      L("main", "M18 30 H82 M18 50 H82 M18 70 H82 M30 18 V82 M50 18 V82 M70 18 V82", 5),
      L("main", "M26 26 H74 V74 H26 Z"),
      L("shade", poly(74, 26, 74, 74, 26, 74)),
      L("light", "M38 38 H62 V62 H38 Z"),
      L("accent", "M44 44 H56 V56 H44 Z"),
    ],
  },
  {
    id: "robot",
    name: "Robot",
    category: "technology",
    description: "a robot's head, front on: square head, round eyes, a grille mouth and an antenna",
    layers: [
      L("main", "M50 8 V22", 4),
      L("accent", ngon(50, 8, 6, 8)),
      L("shade", "M8 44 H18 V64 H8 Z M82 44 H92 V64 H82 Z"),
      L("main", poly(20, 22, 80, 22, 84, 80, 16, 80)),
      L("shade", poly(50, 22, 80, 22, 84, 80, 50, 80)),
      L("light", ngon(36, 46, 10, 8)),
      L("light", ngon(64, 46, 10, 8)),
      L("ink", ngon(36, 46, 4.5, 8)),
      L("ink", ngon(64, 46, 4.5, 8)),
      L("knock", "M32 64 H68 V72 H32 Z"),
      L("main", "M40 64 V72 M50 64 V72 M60 64 V72", 2),
    ],
  },
  {
    id: "phoenix",
    name: "Phoenix",
    category: "mythic",
    description: "a phoenix rising, wings raised like flames, with a fanned fiery tail",
    layers: [
      L("accent", poly(42, 68, 26, 96, 50, 82, 74, 96, 58, 68)),
      L("main", poly(48, 52, 30, 42, 12, 12, 26, 22, 22, 6, 36, 24, 40, 8, 48, 34)),
      L("main", poly(...mx(48, 52, 30, 42, 12, 12, 26, 22, 22, 6, 36, 24, 40, 8, 48, 34))),
      L("shade", poly(48, 52, 30, 42, 26, 22, 40, 36)),
      L("shade", poly(...mx(48, 52, 30, 42, 26, 22, 40, 36))),
      L("main", poly(43, 40, 57, 40, 59, 64, 50, 86, 41, 64)),
      L("shade", poly(50, 40, 57, 40, 59, 64, 50, 86)),
      L("light", poly(44, 30, 50, 20, 56, 30, 50, 42)),
      L("accent", poly(50, 26, 56, 31, 50, 33)),
    ],
  },
  {
    id: "dragon",
    name: "Dragon",
    category: "mythic",
    description: "a dragon's head in profile, facing left: horns, a ridged crest and open jaws",
    layers: [
      L("shade", poly(60, 20, 72, 4, 70, 22, 84, 12, 78, 30, 94, 28, 82, 42)),
      L(
        "main",
        poly(
          8,
          46,
          30,
          36,
          50,
          22,
          68,
          24,
          84,
          40,
          88,
          62,
          78,
          82,
          60,
          94,
          56,
          72,
          42,
          62,
          30,
          66,
          20,
          58,
          30,
          54,
          10,
          54,
        ),
      ),
      L("shade", poly(10, 54, 30, 54, 20, 58, 30, 66, 42, 62, 56, 72, 60, 94, 78, 82, 66, 66, 48, 54)),
      L("light", poly(50, 22, 68, 24, 56, 34, 40, 32)),
      L("accent", poly(44, 38, 56, 36, 50, 42)),
      L("light", poly(12, 48, 16, 52, 20, 47)),
      L("light", poly(22, 45, 26, 51, 29, 44)),
    ],
  },
  {
    id: "griffin",
    name: "Griffin",
    category: "mythic",
    description: "a griffin rampant in profile, facing left: eagle's head and wing, lion's body",
    layers: [
      L("shade", poly(58, 30, 86, 6, 80, 26, 94, 22, 82, 40, 90, 44, 70, 50)),
      L(
        "main",
        poly(
          34,
          16,
          46,
          10,
          56,
          18,
          58,
          34,
          68,
          46,
          74,
          66,
          66,
          84,
          70,
          96,
          58,
          96,
          56,
          82,
          46,
          76,
          40,
          92,
          28,
          92,
          34,
          76,
          38,
          60,
          28,
          52,
          20,
          58,
          22,
          46,
          36,
          40,
          32,
          28,
        ),
      ),
      L("shade", poly(58, 34, 68, 46, 74, 66, 66, 84, 56, 82, 52, 56)),
      L("light", poly(34, 16, 46, 10, 56, 18, 46, 26, 32, 28)),
      L("accent", poly(34, 16, 22, 22, 32, 26)),
      L("ink", ngon(43, 18, 2, 6)),
      L("main", "M74 66 Q90 70 86 88 Q84 78 74 76 Z"),
    ],
  },
  {
    id: "bee",
    name: "Bee",
    category: "nature",
    description: "a bee from above: striped body, two wing pairs and antennae",
    layers: [
      L("light", poly(46, 44, 20, 22, 8, 36, 22, 52)),
      L("light", poly(...mx(46, 44, 20, 22, 8, 36, 22, 52))),
      L("shade", poly(46, 50, 24, 56, 18, 70, 36, 64)),
      L("shade", poly(...mx(46, 50, 24, 56, 18, 70, 36, 64))),
      L("main", "M40 16 L32 4 M60 16 L68 4", 2.6),
      L("ink", ngon(50, 26, 11, 8)),
      L("main", poly(36, 40, 64, 40, 68, 62, 62, 80, 50, 94, 38, 80, 32, 62)),
      L("ink", "M33 52 H67 V59 H33 Z"),
      L("ink", "M34 68 H66 V75 H34 Z"),
    ],
  },

  {
    id: "octopus",
    name: "Octopus",
    category: "maritime",
    description: "an octopus with a faceted dome head and curling tentacles",
    layers: [
      L(
        "main",
        "M26 58 C24 78 12 80 6 72 M36 60 C36 86 22 92 16 88 M50 62 C50 88 50 92 50 96 M64 60 C64 86 78 92 84 88 M74 58 C76 78 88 80 94 72",
        7,
      ),
      L("main", poly(22, 44, 26, 22, 40, 8, 60, 8, 74, 22, 78, 44, 70, 62, 30, 62)),
      L("shade", poly(60, 8, 74, 22, 78, 44, 70, 62, 52, 40)),
      L("light", poly(26, 22, 40, 8, 48, 26)),
      L("light", ngon(40, 44, 6, 8)),
      L("light", ngon(60, 44, 6, 8)),
      L("ink", ngon(40, 45, 3, 6)),
      L("ink", ngon(60, 45, 3, 6)),
    ],
  },
  {
    id: "whale",
    name: "Whale tail",
    category: "maritime",
    description: "a whale's tail rising from the sea as it dives",
    layers: [
      L("main", "M50 90 L46 60 C40 50 20 46 6 28 C24 34 38 32 50 44 C62 32 76 34 94 28 C80 46 60 50 54 60 Z"),
      L("shade", "M50 44 C62 32 76 34 94 28 C80 46 60 50 54 60 L50 90 Z"),
      L("light", "M2 86 Q14 80 26 86 T50 86 T74 86 T98 86", 4),
      L("light", "M14 96 Q26 90 38 96 T62 96 T86 96", 3),
    ],
  },
  {
    id: "hammers",
    name: "Anvil",
    category: "industry",
    description: "a blacksmith's anvil with its horn to the left, sparks flying above",
    facet: [50, 0, 100, 0, 100, 100, 50, 100],
    layers: [
      L(
        "main",
        poly(4, 38, 30, 34, 92, 34, 92, 50, 70, 54, 64, 66, 74, 78, 80, 90, 20, 90, 26, 78, 36, 66, 30, 54, 18, 50),
      ),
      L("light", poly(30, 34, 92, 34, 92, 39, 30, 39)),
      L("shade", poly(20, 86, 80, 86, 80, 90, 20, 90)),
      L("accent", poly(52, 6, 56, 20, 50, 26, 54, 14)),
      L("accent", poly(66, 10, 64, 24, 60, 26, 64, 18)),
      L("accent", poly(38, 12, 46, 24, 42, 26, 38, 18)),
    ],
  },

  {
    id: "windmill",
    name: "Windmill",
    category: "architecture",
    description: "a windmill: a tapered tower with four lattice sails",
    layers: [
      L("main", poly(40, 40, 60, 40, 68, 94, 32, 94)),
      L("shade", poly(50, 40, 60, 40, 68, 94, 50, 94)),
      L("knock", "M46 78 A4 4 0 0 1 54 78 V94 H46 Z"),
      L("light", bar(50, 38, 18, 8, 10)),
      L("light", bar(50, 38, 82, 8, 10)),
      L("light", bar(50, 38, 82, 68, 10)),
      L("light", bar(50, 38, 18, 68, 10)),
      L("main", "M50 38 L18 8 M50 38 L82 8 M50 38 L82 68 M50 38 L18 68", 2.4),
      L("accent", ngon(50, 38, 5, 8)),
    ],
  },
  {
    id: "snowflake",
    name: "Snowflake",
    category: "celestial",
    description: "a six-armed snowflake with branched arms around a hexagonal centre",
    facet: [50, 0, 100, 0, 100, 100, 50, 100],
    layers: [
      ...[0, 60, 120].map((a) => {
        const r = (a * Math.PI) / 180;
        return L(
          "main",
          `M${f(50 - 44 * Math.sin(r))} ${f(50 - 44 * Math.cos(r))}L${f(50 + 44 * Math.sin(r))} ${f(50 + 44 * Math.cos(r))}`,
          6,
        );
      }),
      ...Array.from({ length: 6 }, (_, i) => {
        const r = (i * 60 * Math.PI) / 180;
        const px = 50 + 28 * Math.sin(r);
        const py = 50 - 28 * Math.cos(r);
        const b = (d: number) => [px + 12 * Math.sin(r + d), py - 12 * Math.cos(r + d)];
        const [ax, ay] = b(Math.PI / 4);
        const [bx, by] = b(-Math.PI / 4);
        return L("shade", `M${f(ax!)} ${f(ay!)}L${f(px)} ${f(py)}L${f(bx!)} ${f(by!)}`, 4);
      }),
      L("light", ngon(50, 50, 11, 6)),
      L("accent", ngon(50, 50, 5, 6)),
    ],
  },
  {
    id: "thistle",
    name: "Thistle",
    category: "nature",
    description: "a thistle: a spiky crown of florets over a faceted, criss-crossed head and leaves",
    layers: [
      L("main", "M50 70 V96", 4),
      L("main", poly(50, 82, 18, 66, 30, 74, 14, 84, 34, 84, 26, 94)),
      L("main", poly(...mx(50, 82, 18, 66, 30, 74, 14, 84, 34, 84, 26, 94))),
      L("accent", poly(30, 34, 26, 8, 38, 26, 42, 4, 50, 24, 58, 4, 62, 26, 74, 8, 70, 34)),
      L("main", poly(30, 36, 70, 36, 72, 52, 60, 70, 40, 70, 28, 52)),
      L("shade", poly(50, 36, 70, 36, 72, 52, 60, 70, 50, 70)),
      L("light", "M32 44 L58 68 M44 38 L68 60 M68 44 L42 68 M56 38 L32 60", 2),
    ],
  },
  {
    id: "acorn",
    name: "Acorn",
    category: "nature",
    description: "an acorn: a faceted nut under a textured cap with a short stem",
    layers: [
      L("main", "M50 4 V18", 5),
      L("main", poly(28, 50, 72, 50, 70, 72, 60, 88, 50, 94, 40, 88, 30, 72)),
      L("shade", poly(50, 50, 72, 50, 70, 72, 60, 88, 50, 94)),
      L("light", poly(32, 54, 42, 54, 40, 76, 34, 70)),
      L("shade", poly(14, 46, 22, 26, 38, 16, 62, 16, 78, 26, 86, 46, 74, 54, 26, 54)),
      L("light", "M24 44 L36 30 M36 46 L52 24 M50 46 L66 24 M64 46 L76 32", 2.4),
    ],
  },
];
