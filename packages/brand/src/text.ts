/**
 * Lettering as paths from embedded Barlow outlines (OFL), so crests render the same everywhere,
 * with no font loading and no text injection: only registry characters are drawn.
 */
import { GLYPHS } from "./glyphs.ts";
import type { TYPE_STYLES } from "./spec.ts";

export type TypeStyle = (typeof TYPE_STYLES)[number];

/** Width of `text` at cap height 100, with tracking in cap-height units. */
export function textWidth(text: string, style: TypeStyle, tracking = 4): number {
  const g = GLYPHS[style].glyphs as Record<string, { a: number; d: string }>;
  let w = 0;
  for (const ch of text) w += (g[ch]?.a ?? 50) + tracking;
  return Math.max(0, w - tracking);
}

/**
 * Lettering centred on cx with its baseline at y and capitals `cap` tall, shrunk to fit maxWidth.
 * Returns a path element (or "" for empty text).
 */
export function lettering(
  text: string,
  style: TypeStyle,
  o: {
    cx: number;
    y: number;
    cap: number;
    maxWidth: number;
    fill: string;
    tracking?: number;
    stroke?: string;
    strokeWidth?: number;
  },
): string {
  const g = GLYPHS[style].glyphs as Record<string, { a: number; d: string }>;
  const tracking = o.tracking ?? 4;
  const w = textWidth(text, style, tracking);
  if (!w) return "";
  const s = Math.min(o.cap / 100, o.maxWidth / w);
  let x = 0;
  const parts: string[] = [];
  for (const ch of text) {
    const glyph = g[ch];
    if (glyph?.d) parts.push(`<path transform="translate(${r(x)} 0)" d="${glyph.d}"/>`);
    x += (glyph?.a ?? 50) + tracking;
  }
  const tx = o.cx - (w * s) / 2;
  const stroke = o.stroke
    ? ` stroke="${o.stroke}" stroke-width="${r((o.strokeWidth ?? 2) / s)}" stroke-linejoin="round" paint-order="stroke"`
    : "";
  return `<g transform="translate(${r(tx)} ${r(o.y)}) scale(${r(s, 4)})" fill="${o.fill}"${stroke}>${parts.join("")}</g>`;
}

const r = (n: number, d = 2) => Number(n.toFixed(d));
