/**
 * brand/2 (#109): the league-standard club brand. A club chooses everything here; the league owns
 * the grammar (the registries), the rendering, contrast and safety. Nothing here is prescribed by a
 * club's AI provider, and nothing is free-form artwork: every visual part comes from a registry.
 */
import { z } from "zod";

export const BRAND_VERSION = "brand/2";
/** Bumped whenever rendered output changes; official assets record the version they were made with. */
export const RENDERER_VERSION = "crest-renderer/1";

const Hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "a colour like #1A2B3C");

export const SILHOUETTES = ["shield", "roundel", "hex", "classic", "diamond", "pennant"] as const;
export const COMPOSITIONS = [
  "emblem",
  "emblem-initials",
  "monogram",
  "banner",
  "chief",
  "dominant",
  "split",
  "wordmark",
] as const;
export const FIELD_PATTERNS = [
  "plain",
  "stripes",
  "hoops",
  "quarters",
  "halves",
  "chevron",
  "sash",
  "checks",
  "rays",
  "waves",
] as const;
export const BORDERS = ["single", "double", "inline", "bold"] as const;
export const TYPE_STYLES = ["condensed-italic", "condensed", "semi-black"] as const;
export const KIT_PATTERNS_2 = [
  "plain",
  "stripes",
  "pinstripes",
  "hoops",
  "halves",
  "sash",
  "chevron",
  "quarters",
  "yoke",
  "side-panels",
  "gradient-hoops",
  "collar-trim",
] as const;

export const Kit2 = z.object({
  pattern: z.enum(KIT_PATTERNS_2),
  shirt: Hex,
  /** The pattern's colour. */
  trim: Hex,
  shorts: Hex,
  socks: Hex,
});
export type Kit2 = z.infer<typeof Kit2>;

export const BrandSpec2 = z.object({
  version: z.literal(BRAND_VERSION),
  /** Shown in validation feedback and alt text; never rendered as long text on the crest. */
  name: z.string().min(2).max(40),
  /** 1–3 letters or digits for initials and the small mark. */
  initials: z.string().regex(/^[A-Z0-9]{1,3}$/, "1–3 capital letters or digits"),
  /** Up to 12 characters for wordmark and banner compositions (letters, digits, space, & ' . -). */
  wordmark: z
    .string()
    .regex(/^[A-Z0-9&'. -]{2,12}$/, "2–12 capital letters, digits, spaces or & ' . -")
    .optional(),
  colors: z.object({ primary: Hex, secondary: Hex, accent: Hex.optional() }),
  crest: z.object({
    silhouette: z.enum(SILHOUETTES),
    composition: z.enum(COMPOSITIONS),
    /** A motif id from the library, or null for lettering only. */
    motif: z
      .string()
      .regex(/^[a-z0-9-]{2,32}$/)
      .nullable(),
    pattern: z.enum(FIELD_PATTERNS),
    border: z.enum(BORDERS),
    type: z.enum(TYPE_STYLES),
  }),
  kits: z.object({ home: Kit2, away: Kit2 }),
});
export type BrandSpec2 = z.infer<typeof BrandSpec2>;
