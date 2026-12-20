/**
 * The two-match story (story/1, #204) from a clean offline seed, plus its alternate outcomes.
 *
 *   DATABASE_URL=postgres://…/autosoccer_story_demo bun scripts/story-demo.ts [--outcome return|stays-out|routine] [--seed N] [--team "Red Rock Rovers"]
 *
 * return: the leading scorer is left out in round R and starts in R+1. stays-out: left out in both.
 * routine: nobody is left out. Prints each round's events, stories and posts, and the post texts.
 * Refuses to run against a database whose name doesn't contain "demo" or "test": never production.
 */
import { createDb } from "@autosoccer/db";
import { applySentiment } from "../apps/server/src/modules/social/consequences.ts";
import { storyWriterFor } from "../apps/server/src/modules/social/model-writer.ts";
import { runScenario } from "../apps/server/src/modules/social/scenario.ts";

const opt = (n: string, d: string) =>
  process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1]! : d;
const url = process.env.DATABASE_URL ?? "";
if (!/demo|test/.test(new URL(url).pathname))
  throw new Error("refusing: use a database whose name contains demo or test");
const outcome = opt("outcome", "return");
const bench = Number(opt("round", "4"));
const db = createDb(url, { max: 4 });
try {
  const r = await runScenario(db, {
    seed: Number(opt("seed", "20270209")),
    team: opt("team", "Red Rock Rovers"),
    bench: outcome === "routine" ? [] : outcome === "stays-out" ? [bench, bench + 1] : [bench],
    recall: outcome === "return" ? [bench + 1] : [],
    rounds: bench + 1,
    // --writer openai: GPT-6.3 writes the posts (needs OPENAI_API_KEY; metered against the stories account).
    writer: storyWriterFor(db, { STORY_WRITER: opt("writer", "offline") as "openai" | "offline" }),
  });
  console.log(`consequences: supporter sentiment from ${await applySentiment(db)} matches`);
  for (const s of r.rounds) {
    console.log(`\nRound ${s.round}: ${s.events.length} events, ${s.posts.length} posts`);
    for (const e of s.events) console.log(`  event  ${e.kind}: ${e.player} (${e.team})`);
    for (const st of s.stories) console.log(`  story  ${st.slug}: ${st.status}`);
    for (const p of s.posts) console.log(`  post   ${p.outlet} (${p.role}): /posts/${p.slug}`);
    for (const k of s.skipped) console.log(`  skip   ${k.outlet} (${k.role}): ${k.why}`);
  }
  const posts = await db<
    { title: string; body: string; label: string; format: string; outlet: string; prediction: unknown }[]
  >`
    select p.title, p.body, p.label, p.format, o.name as outlet, p.prediction from posts p join outlets o on o.id = p.outlet_id
    where p.story_id is not null order by p.published_at, p.id`;
  for (const p of posts)
    console.log(
      `\n[${p.outlet} · ${p.format} · ${p.label}] ${p.title}\n${p.body}${p.prediction ? `\n  prediction: ${JSON.stringify(p.prediction)}` : ""}`,
    );
} finally {
  await db.end();
}
