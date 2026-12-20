/**
 * Story engine operations (story/1, #204).
 *
 *   bun run stories list [--league founders]
 *   bun run stories withdraw --story <slug> --reason "<why, for readers>"            # dry run
 *   bun run stories withdraw --story <slug> --reason "<why, for readers>" --confirm  # withdraws
 *
 * Withdrawing is for coverage the engine generated from a misread of the record. The story and its
 * posts stay readable at their addresses, marked with the reason; nothing is edited or deleted.
 */
import { createDb } from "@autosoccer/db";
import { loadConfig } from "../apps/server/src/config.ts";
import { withdrawStory } from "../apps/server/src/modules/social/engine.ts";

const [cmd] = process.argv.slice(2);
const opt = (n: string) =>
  process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined;
const config = loadConfig();
const db = createDb(config.DATABASE_URL, { max: 2, caFile: config.DATABASE_CA_CERT_FILE });
try {
  if (cmd === "list") {
    const rows = await db<{ slug: string; status: string; title: string; posts: number }[]>`
      select s.slug, s.status, s.title, (select count(*)::int from posts p where p.story_id = s.id) as posts
      from stories s join seasons se on se.id = s.season_id join leagues l on l.id = se.league_id
      where ${opt("league") ?? null}::text is null or l.slug = ${opt("league") ?? null}
      order by s.updated_at desc limit 50`;
    for (const r of rows) console.log(`${r.status.padEnd(10)} ${r.slug}  ${r.title} (${r.posts} posts)`);
  } else if (cmd === "withdraw") {
    const slug = opt("story");
    const reason = opt("reason");
    if (!slug || !reason) throw new Error("usage: withdraw --story <slug> --reason <text> [--confirm]");
    const posts = await db<{ title: string; outlet: string }[]>`
      select p.title, o.name as outlet from posts p join outlets o on o.id = p.outlet_id
      join stories s on s.id = p.story_id where s.slug = ${slug} and p.withdrawn_at is null order by p.published_at`;
    console.log(`${slug}: ${posts.length} posts to withdraw`);
    for (const p of posts) console.log(`  ${p.outlet}: ${p.title}`);
    if (!process.argv.includes("--confirm")) console.log("dry run: add --confirm to withdraw");
    else console.log(JSON.stringify(await withdrawStory(db, slug, reason)));
  } else throw new Error("commands: list, withdraw");
} finally {
  await db.end();
}
