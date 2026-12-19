/**
 * Founded clubs' crests as brand/2 specs (#109). Founding used crest/1: a shape, 1–3 letters and a
 * pattern. Mapping keeps every choice the club made; it adds no motif and invents nothing.
 */
import type { BrandSpec2 } from "./spec.ts";

export interface LegacyTeam {
  name: string;
  colors: { primary: string; secondary: string };
  crest: { shape: "shield" | "circle" | "hexagon" | "diamond"; glyph: string; pattern?: string };
}

const SHAPE = { shield: "shield", circle: "roundel", hexagon: "hex", diamond: "diamond" } as const;
const PATTERN: Record<string, BrandSpec2["crest"]["pattern"]> = {
  plain: "plain",
  stripe: "stripes",
  chevron: "chevron",
  quartered: "quarters",
  star: "rays",
  wave: "waves",
};

export function fromCrest1(t: LegacyTeam): BrandSpec2 {
  const { primary, secondary } = t.colors;
  return {
    version: "brand/2",
    name: t.name,
    initials: t.crest.glyph,
    colors: { primary, secondary },
    crest: {
      silhouette: SHAPE[t.crest.shape],
      composition: "monogram",
      motif: null,
      pattern: PATTERN[t.crest.pattern ?? "plain"] ?? "plain",
      border: "single",
      type: "condensed-italic",
    },
    kits: {
      home: { pattern: "plain", shirt: primary, trim: secondary, shorts: secondary, socks: primary },
      away: { pattern: "plain", shirt: secondary, trim: primary, shorts: primary, socks: secondary },
    },
  };
}
