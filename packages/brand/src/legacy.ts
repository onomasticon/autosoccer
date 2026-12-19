/**
 * Founded clubs' crests as brand/2 specs (#109). Founding used crest/1: a shape, 1–3 letters and a
 * pattern; later founders may add a catalogue motif and composition. Mapping keeps every choice the
 * club made; it adds no motif and invents nothing.
 */
import { type BrandSpec2, COMPOSITIONS } from "./spec.ts";

export interface LegacyKit {
  shirt: string;
  shorts: string;
  socks: string;
  trim: string;
  pattern?: string;
}
export interface LegacyTeam {
  name: string;
  colors: { primary: string; secondary: string };
  crest: {
    shape: "shield" | "circle" | "hexagon" | "diamond";
    glyph: string;
    pattern?: string;
    /** Brand/2 choices a founder made from the catalogue (#109); absent for crest/1 clubs. */
    motif?: string | null;
    composition?: string;
  };
  /** The kits the club chose at founding, where known; otherwise kits come from its two colours. */
  kits?: { home: LegacyKit; away: LegacyKit };
}

const KIT: Record<string, BrandSpec2["kits"]["home"]["pattern"]> = {
  plain: "plain",
  stripes: "stripes",
  hoops: "hoops",
  sash: "sash",
  halves: "halves",
  pinstripe: "pinstripes",
};

/** A founded (crest/1-era) kit as a brand/2 kit: the same colours and pattern. */
export const fromKit1 = (k: LegacyKit): BrandSpec2["kits"]["home"] => ({
  pattern: KIT[k.pattern ?? "plain"] ?? "plain",
  shirt: k.shirt,
  trim: k.trim,
  shorts: k.shorts,
  socks: k.socks,
});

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
      composition: (COMPOSITIONS as readonly string[]).includes(t.crest.composition ?? "")
        ? (t.crest.composition as BrandSpec2["crest"]["composition"])
        : t.crest.motif
          ? "emblem"
          : "monogram",
      motif: t.crest.motif ?? null,
      pattern: PATTERN[t.crest.pattern ?? "plain"] ?? "plain",
      border: "single",
      type: "condensed-italic",
    },
    kits: t.kits
      ? { home: fromKit1(t.kits.home), away: fromKit1(t.kits.away) }
      : {
          home: { pattern: "plain", shirt: primary, trim: secondary, shorts: secondary, socks: primary },
          away: { pattern: "plain", shirt: secondary, trim: primary, shorts: primary, socks: secondary },
        },
  };
}
