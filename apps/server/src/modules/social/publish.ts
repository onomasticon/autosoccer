/**
 * Publishing a post (social/1). Checks the draft against what the speaker could know, then stores
 * it once per dedupe key: a retried job finds the post already there and publishes nothing new.
 * Published posts are never edited (a database trigger refuses it); a revisit is a new post.
 */

import { createHash } from "node:crypto";
import type { EditorialFacts, PostDraft, PostFormat, PostLabel, Prediction } from "@autosoccer/contracts";
import type { Db } from "@autosoccer/db";
import { predictionConsequence } from "./consequences.ts";
import { checkPost } from "./validate.ts";

export interface PublishInput {
  outletId: string;
  authorPersonId: string | null;
  format: PostFormat;
  label: PostLabel;
  draft: PostDraft;
  knowledge: EditorialFacts;
  upcoming?: string[];
  fixtureIds: string[];
  knowledgeAsOf: Date;
  publishedAt?: Date;
  prediction?: Omit<Prediction, "outcome" | "resolvedAt"> | null;
  revisitsPostId?: string | null;
  storyId?: string | null;
  writer: {
    kind: "offline" | "model";
    model: string | null;
    provider?: string;
    attempts?: number;
    rejected?: unknown[];
  };
  costMicroUsd?: number;
  dedupeKey: string;
}

export type PublishResult = { ok: true; id: string; slug: string; created: boolean } | { ok: false; errors: string[] };

const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

export function postSlug(title: string, dedupeKey: string): string {
  return `${slugify(title) || "post"}-${createHash("sha256").update(dedupeKey).digest("hex").slice(0, 6)}`;
}

export async function publishPost(db: Db, input: PublishInput): Promise<PublishResult> {
  const [existing] = await db<
    { id: string; slug: string }[]
  >`select id, slug from posts where dedupe_key = ${input.dedupeKey}`;
  if (existing) return { ok: true, id: existing.id, slug: existing.slug, created: false };
  const errors = checkPost(input.draft, {
    format: input.format,
    label: input.label,
    knowledge: input.knowledge,
    upcoming: input.upcoming,
  });
  const publishedAt = input.publishedAt ?? new Date();
  if (input.knowledgeAsOf > publishedAt) errors.push("a post can't know about things after it was published");
  if ((input.format === "revisit") !== !!input.revisitsPostId) errors.push("a revisit names the post it revisits");
  if (input.revisitsPostId) {
    const [orig] = await db<{ outlet_id: string; published_at: Date }[]>`
      select outlet_id, published_at from posts where id = ${input.revisitsPostId}`;
    if (!orig) errors.push("the post being revisited doesn't exist");
    else {
      if (orig.outlet_id !== input.outletId) errors.push("a voice can only revisit its own posts");
      if (orig.published_at >= publishedAt) errors.push("a revisit comes after the original");
    }
  }
  if (input.prediction && input.label !== "prediction") errors.push("a post with a prediction is labelled prediction");
  if (errors.length) return { ok: false, errors };
  const byId = new Map(input.knowledge.facts.map((f) => [f.id, f]));
  const citations = input.draft.citations.map((c) => ({ ...c, source: byId.get(c.factId)!.source }));
  const prediction = input.prediction ? { ...input.prediction, outcome: null, resolvedAt: null } : null;
  const [row] = await db<{ id: string; slug: string }[]>`
    insert into posts (slug, outlet_id, author_person_id, format, label, title, body, citations, prediction,
      revisits_post_id, fixture_ids, story_id, knowledge_as_of, published_at, writer, cost_micro_usd, dedupe_key)
    values (${postSlug(input.draft.title, input.dedupeKey)}, ${input.outletId}, ${input.authorPersonId}, ${input.format},
      ${input.label}, ${input.draft.title.trim()}, ${input.draft.body.trim()}, ${db.json(citations as never)},
      ${prediction ? db.json(prediction as never) : null}, ${input.revisitsPostId ?? null}, ${input.fixtureIds}::uuid[],
      ${input.storyId ?? null}, ${input.knowledgeAsOf}, ${publishedAt}, ${db.json(input.writer as never)},
      ${input.costMicroUsd ?? 0}, ${input.dedupeKey})
    on conflict (dedupe_key) do nothing returning id, slug`;
  if (!row) {
    const [again] = await db<
      { id: string; slug: string }[]
    >`select id, slug from posts where dedupe_key = ${input.dedupeKey}`;
    return { ok: true, id: again!.id, slug: again!.slug, created: false };
  }
  return { ok: true, id: row.id, slug: row.slug, created: true };
}

/** Settles open predictions whose fixture has been played, from the official match record. */
export async function settlePredictions(db: Db, now = new Date()): Promise<number> {
  const open = await db<{ id: string; outlet_id: string; prediction: Prediction }[]>`
    select id, outlet_id, prediction from posts where prediction is not null and prediction->>'outcome' is null`;
  let n = 0;
  for (const p of open) {
    const [m] = await db<
      {
        request: {
          home: { teamId: string; starters: Array<{ playerId: string }> };
          away: { teamId: string; starters: Array<{ playerId: string }> };
        };
        events: Array<{ type: string; scorerId?: string; ownGoal?: boolean }>;
        home_score: number;
        away_score: number;
        home_team_id: string;
        away_team_id: string;
      }[]
    >`select m.request, m.events, m.home_score, m.away_score, f.home_team_id, f.away_team_id
      from matches m join fixtures f on f.id = m.fixture_id
      where m.fixture_id = ${p.prediction.fixtureId} and m.status = 'completed'`;
    if (!m) continue;
    const t = p.prediction.test;
    const happened =
      t.kind === "player-starts"
        ? [...m.request.home.starters, ...m.request.away.starters].some((s) => s.playerId === t.playerId)
        : t.kind === "player-scores"
          ? m.events.some((e) => e.type === "goal" && e.scorerId === t.playerId && !e.ownGoal)
          : t.teamId === m.home_team_id
            ? m.home_score > m.away_score
            : m.away_score > m.home_score;
    const outcome = happened === t.expected ? "right" : "wrong";
    await db`update posts set prediction = prediction || ${db.json({ outcome, resolvedAt: now.toISOString() })}
      where id = ${p.id} and prediction->>'outcome' is null`;
    // consequences/1: the record settled it, so the outlet's credibility and reach move (bounded, once).
    const [f] = await db<{ season_id: string }[]>`select season_id from fixtures where id = ${p.prediction.fixtureId}`;
    await predictionConsequence(db, { postId: p.id, outletId: p.outlet_id, outcome, seasonId: f?.season_id ?? null });
    n++;
  }
  return n;
}
