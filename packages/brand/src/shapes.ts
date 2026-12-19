/** Silhouettes, field patterns and borders on the crest canvas: 100 × 112, centre (50, 56). */
import type { BORDERS, FIELD_PATTERNS, SILHOUETTES } from "./spec.ts";

export const W = 100;
export const H = 112;
export const CX = 50;
export const CY = 56;

export type Silhouette = (typeof SILHOUETTES)[number];
export type FieldPattern = (typeof FIELD_PATTERNS)[number];
export type Border = (typeof BORDERS)[number];

export interface SilhouetteDef {
  d: string;
  /** The field's usable box for motifs and lettering (x, y, w, h). */
  box: [number, number, number, number];
  /** Vertical centre for the main motif. */
  focus: number;
  description: string;
}

export const SILHOUETTE_DEFS: Record<Silhouette, SilhouetteDef> = {
  shield: {
    d: "M8 8 H92 V54 C92 82 73 100 50 108 C27 100 8 82 8 54 Z",
    box: [16, 14, 68, 78],
    focus: 52,
    description: "a modern heater shield: straight top, curved sides meeting in a point",
  },
  roundel: {
    d: "M50 8 A48 48 0 1 1 49.99 8 Z",
    box: [15, 21, 70, 70],
    focus: 56,
    description: "a circle",
  },
  hex: {
    d: "M50 5 L94 30 V82 L50 107 L6 82 V30 Z",
    box: [16, 24, 68, 64],
    focus: 56,
    description: "a hexagon standing on a point",
  },
  classic: {
    d: "M6 10 Q28 16 50 6 Q72 16 94 10 V52 C94 80 75 98 50 108 C25 98 6 80 6 52 Z",
    box: [15, 18, 70, 74],
    focus: 54,
    description: "a traditional shield with a dipped, curved top edge",
  },
  diamond: {
    d: "M50 4 L96 56 L50 108 L4 56 Z",
    box: [26, 30, 48, 52],
    focus: 56,
    description: "a diamond (a square on its point)",
  },
  pennant: {
    d: "M8 6 H92 V64 L50 108 L8 64 Z",
    box: [16, 12, 68, 62],
    focus: 44,
    description: "a pennant: a square top tapering to a point",
  },
};

/** Field pattern marks, drawn in the pattern colour inside the silhouette's clip. */
export const PATTERN_MARKS: Record<FieldPattern, { marks: string; description: string }> = {
  plain: { marks: "", description: "a plain field" },
  stripes: {
    marks: [14, 34, 54, 74].map((x) => `<rect x="${x}" y="0" width="10" height="${H}"/>`).join(""),
    description: "vertical stripes",
  },
  hoops: {
    marks: [20, 44, 68, 92].map((y) => `<rect x="0" y="${y}" width="${W}" height="12"/>`).join(""),
    description: "horizontal hoops",
  },
  quarters: {
    marks: `<rect x="50" y="0" width="50" height="${CY}"/><rect x="0" y="${CY}" width="50" height="${H - CY}"/>`,
    description: "quartered: opposite corners share a colour",
  },
  halves: { marks: `<rect x="50" y="0" width="50" height="${H}"/>`, description: "halved down the middle" },
  chevron: { marks: '<path d="M0 64 L50 34 L100 64 V86 L50 56 L0 86 Z"/>', description: "a broad chevron pointing up" },
  sash: { marks: '<path d="M-10 18 L18 -6 L110 94 L82 118 Z"/>', description: "a diagonal sash" },
  checks: {
    marks: Array.from({ length: 7 }, (_, row) =>
      Array.from({ length: 6 }, (_, col) =>
        (row + col) % 2 ? "" : `<rect x="${col * 17}" y="${row * 17}" width="17" height="17"/>`,
      ).join(""),
    ).join(""),
    description: "a chequerboard",
  },
  rays: {
    marks: Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4;
      const b = a + Math.PI / 8;
      const p = (t: number) => `${(CX + 90 * Math.cos(t)).toFixed(1)} ${(CY + 90 * Math.sin(t)).toFixed(1)}`;
      return `<path d="M${CX} ${CY} L${p(a)} L${p(b)} Z"/>`;
    }).join(""),
    description: "sun rays from the centre",
  },
  waves: {
    marks: [62, 80, 98]
      .map(
        (y) =>
          `<path d="M-5 ${y} Q7 ${y - 7} 20 ${y} T45 ${y} T70 ${y} T95 ${y} T120 ${y} V${y + 7} Q107 ${y} 95 ${y + 7} T70 ${y + 7} T45 ${y + 7} T20 ${y + 7} T-5 ${y + 7} Z"/>`,
      )
      .join(""),
    description: "waves across the lower field",
  },
};

/** Borders: an outer stroke in the border colour, sometimes with an inset line. */
export const BORDER_DEFS: Record<
  Border,
  { outer: number; inset: number | null; insetWidth: number; description: string }
> = {
  single: { outer: 5, inset: null, insetWidth: 0, description: "one solid border" },
  double: { outer: 4, inset: 0.86, insetWidth: 2, description: "a border with a thin line inside it" },
  inline: { outer: 2.5, inset: 0.9, insetWidth: 2.5, description: "a fine outline with an inset line" },
  bold: { outer: 8, inset: null, insetWidth: 0, description: "a heavy border" },
};

/** The silhouette scaled about the crest centre (for inset lines and small-mark knockouts). */
export const scaledAbout = (s: number) => `translate(${CX} ${CY}) scale(${s}) translate(${-CX} ${-CY})`;

/** The silhouette's inner width at height y: lettering is fitted to it, so it never runs off the edge. */
export function widthAt(sil: Silhouette, y: number): number {
  const curve = (top: number, bottom: number, w: number) =>
    y <= top ? w : y >= bottom ? 0 : w * Math.sqrt(Math.max(0, 1 - ((y - top) / (bottom - top)) ** 2));
  switch (sil) {
    case "shield":
      return curve(54, 108, 84);
    case "classic":
      return curve(52, 108, 88);
    case "roundel":
      return 2 * Math.sqrt(Math.max(0, 48 ** 2 - (y - 56) ** 2));
    case "hex":
      return y < 30 ? (88 * (y - 5)) / 25 : y > 82 ? (88 * (107 - y)) / 25 : 88;
    case "diamond":
      return Math.max(0, 92 * (1 - Math.abs(y - 56) / 52));
    case "pennant":
      return y <= 64 ? 84 : Math.max(0, (84 * (108 - y)) / 44);
  }
}
