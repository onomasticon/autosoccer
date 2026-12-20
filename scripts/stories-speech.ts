/**
 * Reads a database's unvoiced podcast and watchalong posts aloud (speech/1), for demos and backfills.
 *   bun scripts/stories-speech.ts [--limit 5] [--confirm]     (needs OPENAI_API_KEY; metered like the worker)
 * Without --confirm it lists what it would voice and makes no calls.
 */
import { createDb } from "@autosoccer/db";
import { loadConfig, replayStore } from "../apps/server/src/config.ts";
import { speechFor, voicePost } from "../apps/server/src/modules/social/speech.ts";

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const posts = await db<{ id: string; slug: string; format: string }[]>`
  select id, slug, format from posts where format in ('podcast-excerpt', 'watchalong') and audio is null
    and withdrawn_at is null order by published_at limit ${Number(opt("limit", "5"))}`;
for (const p of posts) console.log(`  ${p.format}: ${p.slug}`);
if (!args.includes("--confirm")) {
  console.log(`${posts.length} posts; dry run: add --confirm to voice them`);
} else {
  const deps = speechFor(db, replayStore(config), { STORY_SPEECH: "on" });
  if (!deps) throw new Error("OPENAI_API_KEY is not set");
  for (const p of posts) {
    const out = await voicePost(deps, p.id);
    console.log(
      out.status === "voiced"
        ? `  ✓ ${p.slug}: ${out.audio.voice}, ${out.audio.durationSec}s, match ${out.audio.match}, $${(out.costMicroUsd / 1e6).toFixed(4)}`
        : `  ✗ ${p.slug}: ${out.why}`,
    );
  }
}
await db.end();
