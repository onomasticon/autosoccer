import { colourDistance, contrastRatio } from "@autosoccer/contracts";

export { colourDistance, contrastRatio };

export const INK = "#20203B";
export const PAPER = "#FFFFFF";

const rgb = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const hex = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(h: string): number {
  const [r, g, b] = rgb(h)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** a mixed toward b by t (0–1). */
export const mix = (a: string, b: string, t: number) => {
  const [x, y] = [rgb(a), rgb(b)];
  return hex(x.map((v, i) => v + (y[i]! - v) * t));
};

/** Ink or white, whichever reads better on bg. */
export const inkOn = (bg: string) => (contrastRatio(bg, PAPER) >= contrastRatio(bg, INK) ? PAPER : INK);

/**
 * The first of the candidates that reaches `min` contrast on bg, else the best of them, else ink or
 * white. Lets a club's own colours carry the design wherever they're legible.
 */
export function legibleOn(bg: string, candidates: Array<string | undefined>, min = 3): string {
  const cs = candidates.filter((c): c is string => !!c);
  const ok = cs.find((c) => contrastRatio(bg, c) >= min);
  if (ok) return ok;
  const best = [...cs, inkOn(bg)].sort((a, b) => contrastRatio(bg, b) - contrastRatio(bg, a))[0]!;
  return best;
}

/** A darker shade for facets: toward ink, keeping the hue. */
export const shade = (c: string, t = 0.28) => mix(c, INK, t);
/** A lighter tint for facets. */
export const tint = (c: string, t = 0.3) => mix(c, PAPER, t);
