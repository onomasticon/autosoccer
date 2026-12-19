/** Contact sheets for review: bun packages/brand/tools/sheet.ts <out-dir>. Writes HTML and PNGs. */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { MOTIFS, renderCrest, renderKit, SAMPLE_CLUBS } from "../src/index.ts";
import type { BrandSpec2 } from "../src/spec.ts";

const out = process.argv[2] ?? "out/brand";
mkdirSync(out, { recursive: true });
const css = `body{margin:0;font-family:Inter,system-ui,sans-serif;background:#FDFAF7;color:#20203B}
.g{display:grid;gap:18px;padding:24px}.c{text-align:center;font-size:12px}.c svg{display:block;margin:0 auto 6px}
.dark{background:#14142B;color:#fff}.row{display:flex;gap:10px;align-items:end;justify-content:center}
h2{font:800 italic 22px 'Barlow Condensed',sans-serif;margin:16px 24px 0}`;
const page = (body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
const sized = (svg: string, w: number) =>
  svg.replace("<svg ", `<svg width="${w}" height="${Math.round((w * 112) / 100)}" `);

// 1. The 20-club league grid, full size, with kits.
const grid = SAMPLE_CLUBS.map(
  (b) =>
    `<div class="c">${sized(renderCrest(b), 120)}<div class="row">${renderKit(b.kits.home, "home", b).replace("<svg ", '<svg width="44" height="53" ')}${renderKit(b.kits.away, "away", b).replace("<svg ", '<svg width="44" height="53" ')}</div><b>${b.name}</b></div>`,
).join("");
// 2. Small sizes, light and dark.
const small = (theme: "light" | "dark") =>
  SAMPLE_CLUBS.map(
    (b) =>
      `<div class="c"><div class="row">${[16, 24, 32].map((s) => sized(renderCrest(b, { variant: "mark", theme }), s)).join("")}${sized(renderCrest(b, { theme }), 48)}</div></div>`,
  ).join("");
// 3. Every motif on a neutral club.
const neutral = (motif: string, primary: string, secondary: string): BrandSpec2 => ({
  ...SAMPLE_CLUBS[0]!,
  name: motif,
  colors: { primary, secondary, accent: "#FFCB45" },
  crest: { silhouette: "roundel", composition: "emblem", motif, pattern: "plain", border: "single", type: "condensed" },
});
const motifs = MOTIFS.map(
  (m) =>
    `<div class="c"><div class="row">${sized(renderCrest(neutral(m.id, "#6552DD", "#FFFFFF")), 96)}${sized(renderCrest(neutral(m.id, "#F3E9D2", "#20203B")), 96)}</div>${m.name}</div>`,
).join("");

const sheets = {
  league: `<h2>Twenty fictional clubs</h2><div class="g" style="grid-template-columns:repeat(5,1fr)">${grid}</div>`,
  small: `<h2>16 / 24 / 32 px marks and 48 px crest, light</h2><div class="g" style="grid-template-columns:repeat(5,1fr)">${small("light")}</div><div class="dark"><h2>Dark</h2><div class="g" style="grid-template-columns:repeat(5,1fr)">${small("dark")}</div></div>`,
  motifs: `<h2>Motif library (${MOTIFS.length})</h2><div class="g" style="grid-template-columns:repeat(6,1fr)">${motifs}</div>`,
};
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
for (const [name, body] of Object.entries(sheets)) {
  writeFileSync(`${out}/${name}.html`, page(body));
  await tab.setContent(page(body));
  await tab.screenshot({ path: `${out}/${name}.png`, fullPage: true });
}
await browser.close();
console.log(`wrote ${Object.keys(sheets).length} sheets to ${out}`);
