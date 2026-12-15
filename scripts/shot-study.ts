/**
 * Where goals come from: replays real match requests (exported from the database) under many seeds
 * through the current adapter, and measures every shot's distance and outcome from the replay's own
 * kick events. Read-only research: it never touches the database or any official result.
 *
 *   # export: select json_agg(json_build_object('id',m.id,'request',m.request)) from matches m … > requests.json
 *   bun scripts/shot-study.ts play --in requests.json --seeds 10 [--from 0] [--shard 0/4] --label keeper-v1 --out out/shot-study
 *   bun scripts/shot-study.ts report --out out/shot-study       # one row per label
 *
 * A shot is a full-power kick (power ≥ 0.9) from the attacking half whose line crosses the goal
 * line within 1.5 m of the frame. It scores if the next goal comes before anyone else kicks.
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { MemoryReplayStore, runMatch } from "@autosoccer/sim-adapter";

const args = process.argv.slice(2);
const cmd = args[0] ?? "play";
const opt = (n: string, d: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1]! : d);
const out = opt("out", "out/shot-study");
mkdirSync(out, { recursive: true });

interface Shot {
  d: number;
  goal: boolean;
  /** Caught by the keeper before anyone else touched the ball. */
  caught: boolean;
}
interface Row {
  label: string;
  match: string;
  seed: number;
  goals: number;
  /** Goals with a kick before them, by the final kick's distance. */
  goalDist: number[];
  shots: Shot[];
  catches: number;
  catchFails: number;
}

type ReplayEvent = { tick: number; event: { type: string; [k: string]: unknown }; ballX: number; ballY: number };

function measure(rep: {
  config: { pitch: { length: number; goalWidth: number } };
  events: ReplayEvent[];
}): Omit<Row, "label" | "match" | "seed"> {
  const L = rep.config.pitch.length;
  const GW = rep.config.pitch.goalWidth;
  const shots: Shot[] = [];
  const goalDist: number[] = [];
  let goals = 0;
  let catches = 0;
  let catchFails = 0;
  let lastKick: ReplayEvent | null = null;
  /** The shot still in flight (no other kick since). */
  let open: Shot | null = null;
  const seenGoalTicks = new Set<number>();
  for (const e of rep.events) {
    const t = e.event.type;
    if (t === "catch") {
      if (e.event.success) {
        catches++;
        if (open) open.caught = true;
        open = null;
      } else catchFails++;
    }
    if (t === "kick") {
      lastKick = e;
      open = null;
      const dirX = e.event.dirX as number;
      const dirY = e.event.dirY as number;
      const power = e.event.power as number;
      if (power < 0.9 || Math.abs(dirX) < 1e-6 || Math.sign(e.ballX) !== Math.sign(dirX)) continue;
      const gx = (Math.sign(dirX) * L) / 2;
      const tt = (gx - e.ballX) / dirX;
      if (tt > 0 && Math.abs(e.ballY + dirY * tt) <= GW / 2 + 1.5) {
        open = { d: Math.hypot(gx - e.ballX, e.ballY), goal: false, caught: false };
        shots.push(open);
      }
    }
    if ((t === "goal" || t === "goalScored") && !seenGoalTicks.has(e.tick)) {
      seenGoalTicks.add(e.tick);
      goals++;
      if (lastKick) goalDist.push(Math.hypot((Math.sign(e.ballX) * L) / 2 - lastKick.ballX, lastKick.ballY));
      if (open) open.goal = true;
      open = null;
    }
  }
  return { goals, goalDist, shots, catches, catchFails };
}

if (cmd === "play") {
  const label = opt("label", "current");
  const seeds = Number(opt("seeds", "5"));
  /** Seed variants already played (for held-out runs: --from 4 plays variants 4…). */
  const from = Number(opt("from", "0"));
  const [shard, shards] = opt("shard", "0/1").split("/").map(Number) as [number, number];
  const reqs = JSON.parse(readFileSync(opt("in", "requests.json"), "utf8")) as Array<{
    id: string;
    request: { seed: number };
  }>;
  const jobs = reqs.flatMap((r) => Array.from({ length: seeds }, (_, k) => ({ r, k: from + k })));
  const file = join(out, `${label}.${shard}.jsonl`);
  for (const [i, { r, k }] of jobs.entries()) {
    if (i % shards !== shard) continue;
    const seed = (r.request.seed + k * 7919) >>> 0;
    const store = new MemoryReplayStore();
    await runMatch({ ...r.request, seed } as never, { store });
    const rep = JSON.parse(gunzipSync([...store.files.values()][0]!).toString("utf8"));
    const row: Row = { label, match: r.id, seed, ...measure(rep) };
    appendFileSync(file, `${JSON.stringify(row)}\n`);
  }
} else {
  const rows: Row[] = readdirSync(out)
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) =>
      readFileSync(join(out, f), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Row),
    );
  const labels = [...new Set(rows.map((r) => r.label))];
  const pct = (n: number, d: number) => `${d ? Math.round((100 * n) / d) : 0}%`;
  const box = Number(opt("box", "8"));
  console.log(
    "| label | matches | goals/match | shots/match | goals <box | goals 15m+ | conv <box | conv box–15 | conv 15m+ | shots caught |",
  );
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const label of labels) {
    const rs = rows.filter((r) => r.label === label);
    const goals = rs.reduce((n, r) => n + r.goals, 0);
    const gd = rs.flatMap((r) => r.goalDist);
    const shots = rs.flatMap((r) => r.shots);
    const conv = (lo: number, hi: number) => {
      const b = shots.filter((s) => s.d >= lo && s.d < hi);
      return `${pct(b.filter((s) => s.goal).length, b.length)} (${b.length})`;
    };
    console.log(
      `| ${label} | ${rs.length} | ${(goals / rs.length).toFixed(2)} | ${(shots.length / rs.length).toFixed(1)} | ${pct(gd.filter((d) => d < box).length, gd.length)} | ${pct(gd.filter((d) => d >= 15).length, gd.length)} | ${conv(0, box)} | ${conv(box, 15)} | ${conv(15, 999)} | ${pct(shots.filter((s) => s.caught).length, shots.length)} |`,
    );
  }
}
