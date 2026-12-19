/**
 * Validation for brand/2 (#109). Hard errors block a brand; warnings are feedback a founder may act on.
 * Messages are plain sentences, so text-only models get the same feedback as anyone else.
 */
import { colourDistance, contrastRatio } from "./color.ts";
import { MOTIF_BY_ID } from "./motifs.ts";
import { motifPalette } from "./render.ts";
import { BrandSpec2 } from "./spec.ts";
import { textWidth } from "./text.ts";

export interface Finding {
  level: "error" | "warning";
  code: string;
  message: string;
}

/** Below this, two kits read as the same shirt on the pitch. */
export const KIT_CLASH = 150;
/** Below this, two clubs' main colours read as the same. */
export const NEAR_COLOUR = 70;

export function validateBrand(input: unknown): { ok: boolean; brand: BrandSpec2 | null; findings: Finding[] } {
  const parsed = BrandSpec2.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      brand: null,
      findings: parsed.error.issues.map((i) => ({
        level: "error" as const,
        code: "schema",
        message: `${i.path.join(".") || "brand"}: ${i.message}`,
      })),
    };
  const b = parsed.data;
  const f: Finding[] = [];
  const err = (code: string, message: string) => f.push({ level: "error", code, message });
  const warn = (code: string, message: string) => f.push({ level: "warning", code, message });

  if (b.crest.motif && !MOTIF_BY_ID.has(b.crest.motif))
    err("motif", `There's no motif "${b.crest.motif}" in the library.`);
  if (["emblem", "dominant", "split"].includes(b.crest.composition) && !b.crest.motif)
    warn(
      "composition",
      `The ${b.crest.composition} composition is built around a motif; without one it shows the initials.`,
    );
  if (b.crest.composition === "wordmark" && !b.wordmark)
    warn("wordmark", "The wordmark composition has no wordmark, so it shows the initials.");
  if (b.wordmark && textWidth(b.wordmark, b.crest.type, 6) * 0.09 > 62)
    warn("wordmark-long", `"${b.wordmark}" is too long to letter legibly; the crest shows the initials instead.`);

  const { primary, secondary } = b.colors;
  if (contrastRatio(primary, secondary) < 1.25)
    warn("palette", "The primary and secondary colours are nearly the same; patterns and borders will barely show.");
  if (b.crest.motif && contrastRatio(motifPalette(primary, b).main, primary) < 3)
    warn("motif-contrast", "No club colour stands out enough on the field, so the motif is drawn in ink or white.");

  const { home, away } = b.kits;
  if (colourDistance(home.shirt, away.shirt) < KIT_CLASH)
    err("kits", "The home and away shirts are too alike to tell apart on the pitch; make them clearly different.");
  for (const [n, k] of [
    ["home", home],
    ["away", away],
  ] as const)
    if (k.pattern !== "plain" && contrastRatio(k.shirt, k.trim) < 1.2)
      warn("kit-trim", `The ${n} kit's trim barely differs from its shirt, so its ${k.pattern} won't show.`);
  return { ok: !f.some((x) => x.level === "error"), brand: b, findings: f };
}

/**
 * Whether a brand is too close to clubs already in the league. Shared colours are allowed; an
 * identity that repeats another's motif, shape and colours is not.
 */
export function collisions(b: BrandSpec2, others: Array<{ name: string; brand: BrandSpec2 }>): Finding[] {
  const out: Finding[] = [];
  for (const o of others) {
    const ob = o.brand;
    if (o.name === b.name) continue;
    if (ob.initials === b.initials)
      out.push({ level: "warning", code: "initials", message: `${o.name} also uses the initials ${b.initials}.` });
    const sameColours =
      colourDistance(ob.colors.primary, b.colors.primary) < NEAR_COLOUR &&
      colourDistance(ob.colors.secondary, b.colors.secondary) < NEAR_COLOUR;
    const sameMotif = !!b.crest.motif && ob.crest.motif === b.crest.motif;
    if (sameColours && sameMotif && ob.crest.silhouette === b.crest.silhouette)
      out.push({
        level: "error",
        code: "duplicate",
        message: `This crest is too close to ${o.name}'s: same motif, shape and colours.`,
      });
    else if (sameColours && (sameMotif || ob.crest.silhouette === b.crest.silhouette))
      out.push({
        level: "warning",
        code: "near-duplicate",
        message: `This crest is close to ${o.name}'s; change the motif, shape or colours.`,
      });
    if (
      colourDistance(ob.kits.home.shirt, b.kits.home.shirt) < KIT_CLASH &&
      colourDistance(ob.kits.away.shirt, b.kits.home.shirt) < KIT_CLASH
    )
      out.push({
        level: "warning",
        code: "kit-clash",
        message: `Both of ${o.name}'s kits clash with your home shirt; one of you will need a third look.`,
      });
  }
  return out;
}
