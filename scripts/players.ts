/**
 * Player render tooling (docs/design/player-visuals.md).
 *
 *   bun run players check                 the asset pack covers every catalogue id in the contract
 *   bun run players sheet [--preview]     a demo squad: a line-up sheet plus one card per player
 *   bun run players grid [--preview]      QA grid: every hairstyle / facial hair / accessory / mark
 *   bun run players render specs.json     render RenderSpecs from a file ({"jobs": [...]})
 *
 * Env: POSE (sheet pose), KIT (demo kit index 0–6), BG (transparent | studio | pitch).
 *
 * Blender comes from $BLENDER, else the macOS app, else `blender` on PATH. Output: out/players/.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  ACCESSORIES,
  assignAppearances,
  BODIES,
  BUILD_KEYS,
  FACE_KEYS,
  FACIAL_HAIR,
  generateAppearance,
  HAIR_COLORS,
  HAIRSTYLES,
  KIT_PATTERNS,
  MARKS,
  type PlayerAppearance,
  POSES,
  type RenderSpec,
  SHOTS,
  SKIN_TONES,
} from "@autosoccer/contracts";

const ROOT = resolve(import.meta.dir, "..");
const PACK = join(ROOT, "assets/players");
const OUT = join(ROOT, "out/players");
const ASSET_PACK = (await Bun.file(join(PACK, "VERSION")).text()).trim();

function blender(): string {
  if (process.env.BLENDER) return process.env.BLENDER;
  const mac = "/Applications/Blender.app/Contents/MacOS/Blender";
  return existsSync(mac) ? mac : "blender";
}

function runBlender(args: string[], capture = false) {
  const r = spawnSync(blender(), ["-b", "--factory-startup", "-P", join(PACK, "render.py"), "--", ...args], {
    encoding: "utf8",
    stdio: capture ? "pipe" : ["ignore", "pipe", "inherit"],
  });
  if (r.status !== 0) {
    if (capture) process.stderr.write(r.stderr ?? "");
    throw new Error(`blender exited ${r.status}`);
  }
  const lines = (r.stdout ?? "").split("\n");
  if (!capture) for (const l of lines) if (l.startsWith("[players]")) console.log(l);
  return lines;
}

/** `sheet` is the pack's internal line-up framing (not a contract shot). */
type Job = { out: string; specs: RenderSpec[]; shot?: keyof typeof SHOTS | "sheet" | "sheet-heads" };

function render(jobs: Job[], preview: boolean) {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, "jobs.json");
  writeFileSync(file, JSON.stringify({ jobs }, null, 2));
  runBlender([file, OUT, ...(review ? ["--review"] : preview ? ["--preview"] : [])]);
}

/** A demo kit per pattern, in Pop Arcade-friendly colours. */
const DEMO_KITS = [
  { shirt: "#2B3DB5", shorts: "#FFFFFF", socks: "#2B3DB5", trim: "#FFFFFF", pattern: "plain" },
  { shirt: "#E23B3B", shorts: "#FFFFFF", socks: "#E23B3B", trim: "#FFFFFF", pattern: "stripes" },
  { shirt: "#FFCB45", shorts: "#2E7D4F", socks: "#2E7D4F", trim: "#2E7D4F", pattern: "plain" },
  { shirt: "#6552DD", shorts: "#20203B", socks: "#6552DD", trim: "#FFCB45", pattern: "sash" },
  { shirt: "#FFFFFF", shorts: "#20203B", socks: "#FFFFFF", trim: "#FF654F", pattern: "hoops" },
  { shirt: "#20203B", shorts: "#20203B", socks: "#FF654F", trim: "#FF654F", pattern: "halves" },
  { shirt: "#F4F1EA", shorts: "#245EFF", socks: "#F4F1EA", trim: "#245EFF", pattern: "pinstripe" },
] as const;
const kitAt = (i: number): RenderSpec["kit"] => ({
  ...DEMO_KITS[((i % DEMO_KITS.length) + DEMO_KITS.length) % DEMO_KITS.length]!,
});

/** BG=studio|pitch renders the demo commands on a backdrop instead of transparent. */
const BACKGROUND = (process.env.BG ?? "transparent") as RenderSpec["background"];

const spec = (appearance: PlayerAppearance, over: Partial<RenderSpec> = {}): RenderSpec => ({
  assetPack: ASSET_PACK,
  appearance,
  kit: kitAt(0),
  shirtNumber: 10,
  pose: "profile-neutral",
  shot: "card",
  background: BACKGROUND,
  ...over,
});

const arg = (name: string) => process.argv.includes(name);
const cmd = process.argv[2];
const preview = arg("--preview");
const review = arg("--review");

if (cmd === "check") {
  const got = JSON.parse(runBlender(["--list"], true).find((l) => l.startsWith("{"))!);
  const want: Record<string, readonly string[]> = {
    bodies: BODIES,
    skinTones: SKIN_TONES.map((s) => s.id),
    hairColors: HAIR_COLORS.map((c) => c.id),
    hairstyles: HAIRSTYLES.map((h) => h.id),
    facialHair: FACIAL_HAIR.map((f) => f.id),
    accessories: ACCESSORIES.map((a) => a.id),
    marks: MARKS.map((m) => m.id),
    faceKeys: FACE_KEYS,
    buildKeys: BUILD_KEYS,
    kitPatterns: KIT_PATTERNS,
    poses: POSES,
    shots: Object.keys(SHOTS),
  };
  let missing = 0;
  for (const [k, ids] of Object.entries(want)) {
    const absent = ids.filter((id) => !got[k]?.includes(id));
    if (absent.length) {
      const required = k !== "poses"; // the pose library grows by pack version
      if (required) missing += absent.length;
      console.log(`${required ? "✗" : "…"} ${k}: not in pack ${got.assetPack}: ${absent.join(", ")}`);
    } else console.log(`✓ ${k} (${ids.length})`);
  }
  if (missing) process.exit(1);
} else if (cmd === "sheet") {
  // A mixed demo squad, made distinct by the same assigner the league will use.
  const ids = Array.from(
    { length: 7 },
    (_, i) => `00000000-0000-4000-8000-0000000000${String(i + 1).padStart(2, "0")}`,
  );
  const res = assignAppearances(ids.map((id, i) => ({ id, teamId: "demo", body: i % 2 ? "female" : "male" })));
  const kit = kitAt(Number(process.env.KIT ?? 0));
  const numbers = [1, 4, 6, 8, 10, 11, 23];
  const pose = (process.env.POSE as RenderSpec["pose"]) ?? "profile-neutral";
  const specs = ids.map((id, i) => spec(res.get(id)!.appearance, { kit, shirtNumber: numbers[i]!, pose }));
  render(
    [
      { out: "squad-sheet", specs, shot: "sheet" },
      ...specs.map((s, i) => ({ out: `card-${numbers[i]}`, specs: [s] })),
      ...specs
        .slice(0, 2)
        .map((s, i) => ({ out: `headshot-${numbers[i]}`, specs: [{ ...s, shot: "headshot" as const }] })),
    ],
    preview,
  );
} else if (cmd === "grid") {
  const rows: Job[] = [];
  const base = (body: (typeof BODIES)[number], i: number) => generateAppearance(`grid-${body}-${i}`, { body });
  const strip = (a: PlayerAppearance): PlayerAppearance => ({
    ...a,
    accessory: "none",
    mark: "none",
    facialHair: "none",
  });
  for (const body of BODIES) {
    const styles = HAIRSTYLES.filter((h) => (h.weight as Record<string, number>)[body]).map((h) => h.id);
    for (let i = 0; i < styles.length; i += 7) {
      const specs = styles.slice(i, i + 7).map((style, k) => {
        const a = strip(base(body, i + k));
        return spec({ ...a, hair: { ...a.hair, style } }, { shot: "headshot", kit: kitAt(k) });
      });
      rows.push({ out: `grid-hair-${body}-${i / 7 + 1}`, specs, shot: "sheet-heads" });
    }
  }
  const male = strip(base("male", 99));
  rows.push({
    out: "grid-facial-hair",
    specs: FACIAL_HAIR.map((f) => spec({ ...male, facialHair: f.id, hair: { style: "crop", color: "brown" } })),
    shot: "sheet-heads",
  });
  const fem = strip(base("female", 99));
  rows.push({
    out: "grid-accessories",
    specs: ACCESSORIES.map((a, k) => spec({ ...(k % 2 ? fem : male), accessory: a.id })),
    shot: "sheet",
  });
  rows.push({
    out: "grid-marks",
    specs: MARKS.map((m, k) => spec({ ...(k % 2 ? fem : male), mark: m.id }, { pose: "profile-neutral" })),
    shot: "sheet",
  });
  rows.push({
    out: "grid-kits",
    specs: DEMO_KITS.map((kit, k) => spec(generateAppearance(`kit-${k}`), { kit: { ...kit }, shirtNumber: 7 + k })),
    shot: "sheet",
  });
  render(rows, preview);
} else if (cmd === "render") {
  render(JSON.parse(await Bun.file(process.argv[3]!).text()).jobs, preview);
} else {
  console.log("usage: bun run players check | sheet [--preview] | grid [--preview] | render specs.json");
  process.exit(cmd ? 1 : 0);
}
