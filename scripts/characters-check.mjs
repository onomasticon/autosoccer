/**
 * Browser acceptance checks for the character studio (Chromium via Playwright, software WebGL):
 * loads scenario records through the studio's JSON loader, screenshots full body / back / face, exports GLBs
 * through the UI and compares them byte for byte with the Node assembler.
 *
 *   bun run characters            # studio on http://localhost:5180
 *   node scripts/characters-check.mjs --base http://localhost:5180 --out out/characters-check
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createRecord, resolveRow, unpack } from "../packages/characters/src/index.ts";
import { assembleRecord } from "../packages/characters/src/node.ts";

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const base = opt("base", "http://localhost:5180");
const out = opt("out", "out/characters-check");
mkdirSync(out, { recursive: true });

/** A scenario record: generated from an id, then the given overrides and assignment applied. */
function rec(id, body, role, { props, kit, number, expression } = {}) {
  const r = createRecord(id, body, role, kit ? { kit } : {});
  if (props) r.overrides.properties = props;
  if (number !== undefined) r.assignment.number = number;
  if (expression) r.assignment.expression = expression;
  return r;
}
const popArcade = ["Hoops", "V", "Outfield", 9, "FF5A5F", "1D1A2E", "FFD23F", "1D1A2E", "FF5A5F", "FFFFFF"];
const scenarios = [
  ["male-example", rec("academy/101", "male", "MID", { kit: { preset: 4 }, number: 7 }), ["full", "face"]],
  ["female-keeper", rec("harbour/01", "female", "GK", { kit: { preset: 8 }, number: 99 }), ["full", "face"]],
  ["female-keeper-42", rec("harbour/01", "female", "GK", { kit: { preset: 8 }, number: 42 }), ["full", "back"]],
  ["bald", rec("toggle/1", "male", "MID", { props: { "Hair style": 0, "Facial hair": 0 } }), ["face"]],
  ["hair-beard", rec("toggle/1", "male", "MID", { props: { "Hair style": 5, "Facial hair": 7 } }), ["face"]],
  ["bald-again", rec("toggle/1", "male", "MID", { props: { "Hair style": 0, "Facial hair": 0 } }), ["face"]],
  [
    "extreme-max",
    rec("build/1", "male", "DEF", { props: { Height: 1, Build: 1, "Shoulder width": 1, Muscularity: 1 } }),
    ["full"],
  ],
  [
    "extreme-min",
    rec("build/1", "female", "DEF", { props: { Height: -1, Build: -1, "Shoulder width": -1, Muscularity: -1 } }),
    ["full"],
  ],
  ["skin-1", rec("skin/1", "female", "MID", { props: { "Skin tone": 1, "Hair style": 10 } }), ["face"]],
  ["skin-6", rec("skin/1", "female", "MID", { props: { "Skin tone": 6, "Hair style": 10 } }), ["face"]],
  ["skin-12", rec("skin/1", "female", "MID", { props: { "Skin tone": 12, "Hair style": 10 } }), ["face"]],
  ["smiling", rec("mood/1", "male", "FWD", { expression: { id: "celebrating", intensity: 1 } }), ["face"]],
  ["neutral", rec("mood/1", "male", "FWD", { expression: { id: "neutral", intensity: 0 } }), ["face"]],
  [
    "custom-kit",
    rec("custom/1", "male", "MID", { kit: { custom: popArcade, name: "Pop Arcade" }, number: 23 }),
    ["full", "back"],
  ],
];

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
await page.goto(base);
const settle = async () => {
  await page.waitForFunction(() => !document.querySelector(".status"), null, { timeout: 60000 });
  await page.waitForTimeout(700);
};
await settle();

const results = [];
for (const [name, record, views] of scenarios) {
  const file = join(out, `${name}.json`);
  writeFileSync(file, JSON.stringify(record, null, 2));
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.waitForFunction(
    (id) => document.querySelector("[data-testid=labels]")?.textContent?.includes(id),
    record.identity.playerId,
  );
  await settle();
  const labels = await page.locator("[data-testid=labels]").innerText();
  const want = resolveRow(record);
  const labelsOk = [want.hairStyle, want.facialHair, want.shape].every((s) => labels.includes(s));
  for (const v of views) {
    await page.getByRole("button", { name: { full: "Full body", back: "Back", face: "Face" }[v], exact: true }).click();
    await page.waitForTimeout(500);
    await page.locator("[data-testid=viewport]").screenshot({ path: join(out, `${name}-${v}.png`) });
  }
  // Export through the UI and compare with the Node assembler; reopen and check structure.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export GLB" }).click(),
  ]);
  const glbPath = join(out, `${name}.glb`);
  await download.saveAs(glbPath);
  const browserGlb = readFileSync(glbPath);
  const nodeGlb = Buffer.from(assembleRecord(record));
  const [g] = unpack(new Uint8Array(browserGlb));
  const row = resolveRow(record);
  const meshesOk =
    g.meshes.length === 1 + Number(row.properties["Hair style"] > 0) + Number(row.properties["Facial hair"] > 0);
  const weightsOk = g.meshes.every((m) =>
    m.weights.every((w, i) => w === ({ ...row.weights, ...row.runtimeBody.weights }[m.extras.targetNames[i]] ?? 0)),
  );
  const scaleOk = g.nodes[g.scenes[0].nodes[0]].scale.every((s) => s === row.runtimeBody.rootScale);
  // Custom atlases are PNG-encoded by the browser's canvas, so bytes differ from Node's encoder; compare structure.
  const custom = !("preset" in record.assignment.kit) || record.assignment.number !== resolvePresetNumber(record);
  const identical = browserGlb.equals(nodeGlb);
  results.push({ name, labelsOk, skins: g.skins.length, meshesOk, weightsOk, scaleOk, identical, custom });
}

function resolvePresetNumber(r) {
  return "preset" in r.assignment.kit ? [9, 17, 1, 21, 7, 12, 8, 10, 99][r.assignment.kit.preset] : -1;
}

// Two players at once, with independent colours.
await page.getByRole("button", { name: "Show second player" }).click();
await settle();
await page.getByRole("button", { name: "Full body", exact: true }).click();
await page.waitForTimeout(600);
await page.locator("[data-testid=viewport]").screenshot({ path: join(out, "two-players.png") });
await page.screenshot({ path: join(out, "studio.png") });

await browser.close();
console.table(results);
const failed = results.filter(
  (r) => !r.labelsOk || r.skins !== 1 || !r.meshesOk || !r.weightsOk || !r.scaleOk || (!r.custom && !r.identical),
);
if (problems.length) console.log(problems.join("\n"));
if (failed.length || problems.length) process.exit(1);
console.log(`characters-check: ${results.length} scenarios passed; screenshots in ${out}`);
