/**
 * A round show (show/1, #205) from a clean offline seed: plays a short four-club season with its
 * replays on disk, then produces an edition (Rewind, or --programme after-the-whistle) for the last
 * completed round.
 *
 *   DATABASE_URL=postgres://…/autosoccer_shows_demo bun scripts/shows-demo.ts [--rounds 3] [--replays data/shows-demo] [--programme rewind|after-the-whistle]
 *
 * The writer and voice follow STORY_WRITER / STORY_SPEECH (GPT-6.3 and gpt-audio-1.5 with
 * OPENAI_API_KEY; templates and captions without), metered against the season's shows account.
 * Refuses to run against a database whose name doesn't contain "demo" or "test": never production.
 */
import { createDb } from "@autosoccer/db";
import { FileReplayStore } from "@autosoccer/sim-adapter";
import { showsFor } from "../apps/server/src/modules/shows/index.ts";
import { produceEdition } from "../apps/server/src/modules/shows/produce.ts";
import { runScenario } from "../apps/server/src/modules/social/scenario.ts";

const opt = (n: string, d: string) =>
  process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1]! : d;
const url = process.env.DATABASE_URL ?? "";
if (!/demo|test/.test(new URL(url).pathname))
  throw new Error("refusing: use a database whose name contains demo or test");
const rounds = Number(opt("rounds", "3"));
const db = createDb(url, { max: 4 });
const store = new FileReplayStore(opt("replays", "data/shows-demo"));
try {
  const r = await runScenario(db, {
    seed: Number(opt("seed", "20270209")),
    team: "Red Rock Rovers",
    bench: [],
    rounds,
    store,
  });
  const deps = showsFor(db, store, {
    STORY_WRITER: process.env.STORY_WRITER as "openai" | "offline" | undefined,
    STORY_SPEECH: process.env.STORY_SPEECH as "on" | "off" | undefined,
  });
  console.log(`writer: ${deps.llm ? "model" : "templates"} · voice: ${deps.speak ? "on" : "captions only"}`);
  const res = await produceEdition(deps, {
    seasonId: r.seasonId,
    round: rounds,
    programme: opt("programme", "rewind") as "rewind" | "after-the-whistle",
  });
  console.log(res);
  const [e] = await db<
    {
      duration_sec: number;
      voiced: boolean;
      cost_micro_usd: number;
      rundown: {
        cues: Array<{ kind: string; speaker?: string; text?: string; at: number }>;
        notes: string[];
        writer: { kind: string; model: string | null };
      };
    }[]
  >`select duration_sec, voiced, cost_micro_usd, rundown from show_editions where slug = ${res.slug}`;
  console.log(`duration ${e!.duration_sec}s · voiced ${e!.voiced} · cost $${(e!.cost_micro_usd / 1e6).toFixed(3)}`);
  console.log(`writer: ${e!.rundown.writer.kind} ${e!.rundown.writer.model ?? ""}`);
  for (const n of e!.rundown.notes) console.log(`note: ${n}`);
  for (const c of e!.rundown.cues.filter((x) => x.kind === "speech"))
    console.log(`${c.at.toFixed(1).padStart(6)}  ${c.speaker}: ${c.text}`);
} finally {
  await db.end();
}
