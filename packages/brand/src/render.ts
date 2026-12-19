/**
 * The deterministic crest and kit renderer (crest-renderer/1). Pure functions from a brand/2 spec to
 * SVG strings: no external assets, no scripts, no text from the spec reaches the markup (lettering is
 * drawn from registry glyphs; the name only appears escaped in the accessible label).
 */
import { colourDistance, contrastRatio, INK, inkOn, legibleOn, luminance, mix, PAPER, shade, tint } from "./color.ts";
import { type Layer, MOTIF_BY_ID, type Motif, type Role } from "./motifs.ts";
import { BORDER_DEFS, CX, CY, H, PATTERN_MARKS, SILHOUETTE_DEFS, scaledAbout, W, widthAt } from "./shapes.ts";
import type { BrandSpec2, Kit2 } from "./spec.ts";
import { lettering, textWidth } from "./text.ts";

export type Variant = "full" | "mark" | "mono" | "avatar";
export interface RenderOptions {
  variant?: Variant;
  /** The page behind the crest: adds a keyline where the crest would melt into it. */
  theme?: "light" | "dark";
  /** Monochrome colour (mono variant). */
  mono?: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Colours for every role, from the club's palette and the surface the motif sits on. */
export function motifPalette(ground: string, b: BrandSpec2): Record<Role, string> {
  const main = legibleOn(ground, [b.colors.secondary, b.colors.accent, PAPER, INK], 3);
  const pale = luminance(main) > 0.5;
  const light = pale ? mix(main, PAPER, 0.65) : tint(main, 0.55);
  const dark = shade(main, pale ? 0.22 : 0.34);
  // The accent must stand out from the motif and from the ground it sits on.
  const accent =
    [b.colors.accent, b.colors.secondary, b.colors.primary, "#FFCB45", "#FF654F", PAPER, INK].find(
      (c): c is string => !!c && contrastRatio(c, main) >= 1.6 && contrastRatio(c, ground) >= 1.5,
    ) ?? shade(main, 0.45);
  const ink = contrastRatio(INK, main) >= 3 ? INK : PAPER;
  return { main, shade: dark, light, accent, ink, knock: ground };
}

function motifMarkup(m: Motif, p: Record<Role, string>, halo: string | null, id: string, simple = false): string {
  // Small marks keep the silhouette and the big shapes: no highlights, no hairline strokes.
  const layers = simple ? m.layers.filter((l) => l.role !== "light" && !(l.stroke && l.stroke < 3)) : m.layers;
  const draw = (fillOverride?: string, extra = 0, only?: (l: Layer) => boolean) =>
    layers
      .filter((l) => !only || only(l))
      .map((l) => {
        const c = fillOverride ?? p[l.role];
        if (l.stroke)
          return `<path d="${l.d}" fill="none" stroke="${c}" stroke-width="${l.stroke + extra}" stroke-linecap="round" stroke-linejoin="round"/>`;
        return extra
          ? `<path d="${l.d}" fill="${c}" stroke="${c}" stroke-width="${extra}" stroke-linejoin="round"/>`
          : `<path d="${l.d}" fill="${c}"/>`;
      })
      .join("");
  // The halo separates the motif from busy field patterns: the same shapes, widened, in the field colour.
  const facet =
    m.facet && !simple && p.shade !== p.main
      ? `<clipPath id="${id}"><path d="M${m.facet.reduce((a, v, i) => a + (i ? (i % 2 ? " " : " L") : "") + v, "")} Z"/></clipPath><g clip-path="url(#${id})">${draw(p.shade, 0, (l) => l.role === "main")}</g>`
      : "";
  return `${halo ? `<g>${draw(halo, 7)}</g>` : ""}<g>${draw()}</g>${facet}`;
}

const place = (cx: number, cy: number, size: number) =>
  `translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 100})`;

/** The crest as a standalone SVG document (100 × 112 viewBox). */
export function renderCrest(b: BrandSpec2, o: RenderOptions = {}): string {
  const variant = o.variant ?? "full";
  if (variant === "avatar") return renderAvatar(b);
  const sil = SILHOUETTE_DEFS[b.crest.silhouette];
  const border = BORDER_DEFS[variant === "mark" ? "bold" : b.crest.border];
  const id = `c${hash(JSON.stringify([b, variant])).slice(0, 8)}`;
  const field = b.colors.primary;
  const motif = b.crest.motif ? MOTIF_BY_ID.get(b.crest.motif) : undefined;
  const mono = variant === "mono" ? (o.mono ?? INK) : null;
  const borderColour = mono ?? (contrastRatio(b.colors.secondary, field) >= 1.5 ? b.colors.secondary : inkOn(field));
  const [bx, by, bw, bh] = sil.box;
  const parts: string[] = [];
  const inner: string[] = [];

  if (!mono) {
    parts.push(`<path d="${sil.d}" fill="${field}"/>`);
    const pattern = variant === "mark" ? "" : PATTERN_MARKS[b.crest.pattern].marks;
    // A pattern in the motif's own colour would swallow it: behind a motif the pattern goes tonal.
    const motifMain = motifPalette(field, b).main;
    const swallows =
      !!b.crest.motif && b.crest.composition !== "chief" && colourDistance(motifMain, b.colors.secondary) < 90;
    const patternColour = swallows
      ? mix(field, b.colors.secondary, 0.28)
      : contrastRatio(b.colors.secondary, field) >= 1.3
        ? b.colors.secondary
        : shade(field, 0.18);
    if (pattern) inner.push(`<g fill="${patternColour}">${pattern}</g>`);
  }

  const busy = b.crest.pattern !== "plain" && variant !== "mark";
  let n = 0;
  const motifAt = (cx: number, cy: number, size: number, ground = field, haloOn = busy) => {
    if (!motif) return "";
    const pal = mono
      ? ({ main: mono, shade: mono, light: "none", accent: mono, ink: "none", knock: "none" } as Record<Role, string>)
      : motifPalette(ground, b);
    return `<g transform="${place(cx, cy, size)}">${motifMarkup(motif, pal, haloOn && !mono ? ground : null, `${id}f${n++}`, variant === "mark")}</g>`;
  };
  const letters = (text: string, cx: number, baseline: number, cap: number, maxWidthIn: number, ground: string) => {
    const tw = textWidth(text, b.crest.type, 6);
    // Fit to the silhouette's width at the lettering's top and baseline, with a margin for the border.
    const room = Math.min(widthAt(b.crest.silhouette, baseline), widthAt(b.crest.silhouette, baseline - cap)) - 16;
    const maxWidth = Math.max(10, Math.min(maxWidthIn, room));
    const s = Math.min(cap / 100, maxWidth / tw);
    // On a busy field the letters sit on a plate of the field colour, so the pattern never cuts them.
    const plate =
      busy && ground === field && !mono
        ? `<rect x="${(cx - (tw * s) / 2 - 3.5).toFixed(1)}" y="${(baseline - 100 * s - 3).toFixed(1)}" width="${(tw * s + 7).toFixed(1)}" height="${(100 * s + 6).toFixed(1)}" rx="2.5" fill="${field}"/>`
        : "";
    return (
      plate +
      lettering(text, b.crest.type, {
        cx,
        y: baseline,
        cap,
        maxWidth,
        fill: mono ?? legibleOn(ground, [b.colors.secondary, b.colors.accent, PAPER, INK], 3),
        tracking: 6,
      })
    );
  };
  const band = (y: number, h: number) => {
    const c = mono ? "none" : b.colors.secondary;
    return `<rect x="0" y="${y}" width="${W}" height="${h}" fill="${c}"${mono ? ` stroke="${mono}" stroke-width="2"` : ""}/>`;
  };
  const word = b.wordmark ?? b.initials;

  // The small mark keeps the crest's idea: lettering stays lettering, a split stays split.
  const comp =
    variant === "mark"
      ? b.crest.composition === "monogram" || !motif
        ? "monogram"
        : b.crest.composition === "split"
          ? "split"
          : "emblem"
      : b.crest.composition;
  const big = Math.min(bw, bh);
  switch (comp) {
    case "emblem":
      inner.push(motifAt(CX, sil.focus, big * (variant === "mark" ? 1.02 : 0.94)));
      if (!motif) inner.push(letters(b.initials, CX, sil.focus + 18, 36, bw * 0.9, field));
      break;
    case "emblem-initials":
      inner.push(motifAt(CX, sil.focus - bh * 0.1, big * 0.78));
      inner.push(letters(b.initials, CX, by + bh * 0.98, 17, bw * 0.7, field));
      break;
    case "monogram": {
      if (motif && !mono && b.crest.pattern === "plain" && variant !== "mark") {
        const ghost = { ...motifPalette(field, b) };
        for (const k of Object.keys(ghost) as Role[]) ghost[k] = mix(field, luminance(field) > 0.5 ? INK : PAPER, 0.16);
        ghost.knock = field;
        inner.push(
          `<g transform="${place(CX, sil.focus, big * 1.15)}">${motifMarkup(motif, ghost, null, `${id}g`)}</g>`,
        );
      }
      const cap = b.initials.length > 2 ? 30 : 40;
      inner.push(letters(b.initials, CX, sil.focus + cap / 2, cap, bw * 0.92, field));
      break;
    }
    case "banner": {
      const y = sil.focus + bh * 0.16;
      inner.push(motifAt(CX, sil.focus - bh * 0.12, big * 0.6));
      inner.push(band(y, 20));
      // Below 8.5-unit capitals the banner carries the initials instead: tiny words help nobody.
      const room = Math.min(widthAt(b.crest.silhouette, y + 15.5), widthAt(b.crest.silhouette, y + 4.5)) - 16;
      const fitsBanner = textWidth(word, b.crest.type, 6) * 0.085 <= Math.min(room, bw * 0.8);
      inner.push(letters(fitsBanner ? word : b.initials, CX, y + 15.5, 11, bw * 0.8, b.colors.secondary));
      break;
    }
    case "chief": {
      const top = by + 17;
      inner.push(band(0, top));
      inner.push(letters(b.initials, CX, top - 4, 11, bw * 0.6, b.colors.secondary));
      inner.push(motifAt(CX, top + (by + bh - top) / 2 + 2, Math.min(bw, by + bh - top) * 0.92));
      break;
    }
    case "dominant":
      inner.push(motifAt(CX, sil.focus + bh * 0.12, big * 1.4, field, true));
      break;
    case "split": {
      if (!mono) inner.push(`<path d="M0 0 H${W} L0 ${H} Z" fill="${b.colors.secondary}"/>`);
      const both = [b.colors.accent, PAPER, INK].filter((c): c is string => !!c);
      const pick = both.sort(
        (x, y) =>
          Math.min(contrastRatio(y, field), contrastRatio(y, b.colors.secondary)) -
          Math.min(contrastRatio(x, field), contrastRatio(x, b.colors.secondary)),
      )[0]!;
      if (motif) {
        const pal = mono
          ? ({ main: mono, shade: mono, light: "none", accent: mono, ink: "none", knock: "none" } as Record<
              Role,
              string
            >)
          : {
              ...motifPalette(pick === INK ? PAPER : INK, b),
              main: pick,
              shade: shade(pick, 0.25),
              light: tint(pick, 0.5),
              knock: field,
            };
        inner.push(
          `<g transform="${place(CX, sil.focus, big * 0.86)}">${motifMarkup(motif, pal, mono ? null : inkOn(pick) === INK ? INK : PAPER, `${id}d`)}</g>`,
        );
      } else inner.push(letters(b.initials, CX, sil.focus + 18, 36, bw * 0.9, field));
      break;
    }
    case "wordmark": {
      const y = by + bh * 0.66;
      inner.push(motifAt(CX, by + bh * 0.34, big * 0.72));
      // The wordmark shrinks to fit, down to 10-unit capitals; past that the initials stand in.
      const fits = textWidth(word, b.crest.type, 6) * 0.1 <= bw * 0.9;
      inner.push(letters(fits ? word : b.initials, CX, y + 16, 15, bw * 0.9, field));
      break;
    }
  }

  const clip = `<clipPath id="${id}"><path d="${sil.d}"/></clipPath>`;
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -6 ${W + 12} ${H + 12}" role="img" aria-label="${esc(`${b.name} crest`)}">`,
    `<defs>${clip}</defs>`,
    ...parts,
    `<g clip-path="url(#${id})">${inner.join("")}</g>`,
  ];
  // Every crest carries the league's ink keyline outside the club's own border: one family on any page.
  if (!mono) {
    if (o.theme === "dark")
      out.push(
        `<path d="${sil.d}" fill="none" stroke="${PAPER}" stroke-opacity="0.85" stroke-width="${border.outer + 7}" stroke-linejoin="round"/>`,
      );
    out.push(
      `<path d="${sil.d}" fill="none" stroke="${INK}" stroke-width="${border.outer + 4.5}" stroke-linejoin="round"/>`,
    );
  }
  out.push(
    `<path d="${sil.d}" fill="none" stroke="${borderColour}" stroke-width="${border.outer}" stroke-linejoin="round"/>`,
  );
  if (border.inset)
    out.push(
      `<path d="${sil.d}" transform="${scaledAbout(border.inset)}" fill="none" stroke="${mono ?? b.colors.accent ?? borderColour}" stroke-width="${border.insetWidth / border.inset}"/>`,
    );
  out.push("</svg>");
  return out.join("");
}

/** A square avatar: the field colour, the motif (or initials) large, for small social-style slots. */
function renderAvatar(b: BrandSpec2): string {
  const motif = b.crest.motif ? MOTIF_BY_ID.get(b.crest.motif) : undefined;
  const field = b.colors.primary;
  const body = motif
    ? `<g transform="translate(14 14) scale(0.72)">${motifMarkup(motif, motifPalette(field, b), null, `a${hash(JSON.stringify(b)).slice(0, 8)}`)}</g>`
    : lettering(b.initials, b.crest.type, {
        cx: 50,
        y: 68,
        cap: 38,
        maxWidth: 80,
        fill: legibleOn(field, [b.colors.secondary, PAPER, INK]),
      });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="${esc(`${b.name} avatar`)}"><rect width="100" height="100" rx="22" fill="${field}"/>${body}</svg>`;
}

const SHIRT = "M30 10 L42 6 C45 12 55 12 58 6 L70 10 L90 26 L80 40 L72 34 V74 H28 V34 L20 40 L10 26 Z";
const KIT_MARKS: Record<Kit2["pattern"], string> = {
  plain: "",
  stripes: [33, 45, 57].map((x) => `<rect x="${x}" y="0" width="7" height="80"/>`).join(""),
  pinstripes: [32, 38, 44, 50, 56, 62, 68].map((x) => `<rect x="${x}" y="0" width="1.6" height="80"/>`).join(""),
  hoops: [22, 38, 54].map((y) => `<rect x="0" y="${y}" width="100" height="8"/>`).join(""),
  halves: '<rect x="50" y="0" width="50" height="80"/>',
  sash: '<path d="M24 22 L36 16 L78 66 L68 74 Z"/>',
  chevron: '<path d="M10 26 L50 50 L90 26 V36 L50 60 L10 36 Z"/>',
  quarters: '<rect x="50" y="0" width="50" height="40"/><rect x="0" y="40" width="50" height="40"/>',
  yoke: '<path d="M0 0 H100 V26 Q50 34 0 26 Z"/>',
  "side-panels":
    '<rect x="28" y="30" width="7" height="50"/><rect x="65" y="30" width="7" height="50"/><path d="M10 26 L20 40 L28 34 V30 Z"/><path d="M90 26 L80 40 L72 34 V30 Z"/>',
  "gradient-hoops": [
    [24, 3],
    [34, 5],
    [46, 7],
    [60, 9],
  ]
    .map(([y, h]) => `<rect x="0" y="${y}" width="100" height="${h}"/>`)
    .join(""),
  "collar-trim":
    '<path d="M42 6 C45 12 55 12 58 6 L62 7 C58 16 42 16 38 7 Z"/><path d="M10 26 L20 40 L23 37 L13 24 Z"/><path d="M90 26 L80 40 L77 37 L87 24 Z"/>',
};

/** A kit (shirt, shorts, socks) as a standalone SVG document (100 × 120 viewBox). */
export function renderKit(k: Kit2, label = "kit", badge?: BrandSpec2): string {
  const id = `k${hash(JSON.stringify(k)).slice(0, 8)}`;
  const line = contrastRatio(k.shirt, INK) > 8 ? "rgb(32 32 59 / 0.35)" : "rgb(32 32 59 / 0.2)";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" role="img" aria-label="${esc(label)}">`,
    `<defs><clipPath id="${id}"><path d="${SHIRT}"/></clipPath></defs>`,
    `<path d="${SHIRT}" fill="${k.shirt}"/>`,
    `<g clip-path="url(#${id})" fill="${k.trim}">${KIT_MARKS[k.pattern]}</g>`,
    // One collar system for every kit: a trim-coloured neckband and cuffs.
    `<path d="M42 6 C45 12 55 12 58 6 L61 7 C58 15 42 15 39 7 Z" fill="${k.trim}"/>`,
    `<path d="M10 26 L13 30 L23 16 L20 14 Z M90 26 L87 30 L77 16 L80 14 Z" fill="${k.trim}"/>`,
    badge
      ? `<g transform="translate(55 19) scale(0.12)"><path d="${SILHOUETTE_DEFS[badge.crest.silhouette].d}" fill="${badge.colors.primary}" stroke="${contrastRatio(badge.colors.secondary, badge.colors.primary) >= 1.5 ? badge.colors.secondary : INK}" stroke-width="12" stroke-linejoin="round"/></g>`
      : "",
    `<path d="${SHIRT}" fill="none" stroke="${line}" stroke-width="1.5"/>`,
    `<path d="M30 78 H70 L72 98 H53 L50 90 L47 98 H28 Z" fill="${k.shorts}" stroke="${line}" stroke-width="1.5"/>`,
    `<path d="M32 102 H44 V118 H32 Z M56 102 H68 V118 H56 Z" fill="${k.socks}" stroke="${line}" stroke-width="1.5"/>`,
    `<path d="M32 102 H44 V106 H32 Z M56 102 H68 V106 H56 Z" fill="${k.trim}"/>`,
    "</svg>",
  ].join("");
}

/** FNV-1a, hex: stable ids and asset hashes without node:crypto (works in the browser too). */
export function hash(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}
