/**
 * Fictional social content (social/1, #204): what the league's voices publish, kept apart from
 * official reporting. Every post carries a label saying what it is (opinion, prediction, rumour,
 * satire, analysis, a group statement) and cites the official facts behind any factual claim.
 *
 * - A post only uses what its speaker could know when it was published (`knowledgeAsOf`): official
 *   facts from before then. Nothing private, nothing from later.
 * - A post is never edited. A correction or a walked-back take is a new post that revisits the
 *   original, which stays where it was.
 * - A prediction is resolved against the record once its fixture is played; a rumour stays a rumour
 *   however many accounts repeat it, until the record says otherwise.
 * - Posts never quote anyone (nobody is interviewed) and never invent statistics or incidents.
 */
import { z } from "zod";
import { PersonRef } from "./cast.ts";
import { Id, Slug, Timestamp } from "./common.ts";
import { OutletSummary } from "./media.ts";

export const SOCIAL_CONTRACT = "social/1";

export const POST_FORMATS = [
  "reaction",
  "statement",
  "watchalong",
  "podcast-excerpt",
  "analysis",
  "transfer-talk",
  "rumour",
  "satire",
  "revisit",
] as const;
export const PostFormat = z.enum(POST_FORMATS);
export type PostFormat = z.infer<typeof PostFormat>;

export const POST_LABELS = ["opinion", "prediction", "rumour", "satire", "analysis", "statement"] as const;
export const PostLabel = z.enum(POST_LABELS);
export type PostLabel = z.infer<typeof PostLabel>;

/** A factual claim in a post and the official fact behind it. */
export const PostCitation = z.object({
  factId: z.string(),
  text: z.string(),
  /** Where the fact lives (e.g. matches/<id>), so readers can check it. */
  source: z.object({ table: z.string(), id: z.string() }),
});
export type PostCitation = z.infer<typeof PostCitation>;

export const Prediction = z.object({
  /** What is predicted, in plain words. */
  claim: z.string(),
  fixtureId: Id,
  /** How the record settles it. */
  test: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("player-starts"), playerId: Id, expected: z.boolean() }),
    z.object({ kind: z.literal("player-scores"), playerId: Id, expected: z.boolean() }),
    z.object({ kind: z.literal("team-wins"), teamId: Id, expected: z.boolean() }),
  ]),
  /** null until the fixture is played. */
  outcome: z.enum(["right", "wrong"]).nullable(),
  resolvedAt: Timestamp.nullable(),
});
export type Prediction = z.infer<typeof Prediction>;

/** A draft from a writer (offline or a model), before checks. */
export const PostDraft = z
  .object({
    title: z.string().describe("max ~90 characters"),
    body: z.string().describe("1–4 short paragraphs in the speaker's own voice; no quotation marks"),
    citations: z
      .array(z.object({ factId: z.string(), text: z.string() }).strict())
      .describe("one entry per factual claim, citing a fact id you were given"),
  })
  .strict();
export type PostDraft = z.infer<typeof PostDraft>;

export const PostRef = z.object({ slug: Slug, title: z.string(), publishedAt: Timestamp });

export const Post = z.object({
  slug: Slug,
  format: PostFormat,
  label: PostLabel,
  title: z.string(),
  body: z.string(),
  outlet: OutletSummary,
  /** null for an anonymous account or a group's collective statement signed by no one. */
  author: PersonRef.nullable(),
  citations: z.array(PostCitation),
  prediction: Prediction.nullable(),
  /** The post this one revisits (a correction or a changed mind); the original is unchanged. */
  revisits: PostRef.nullable(),
  /** Later posts that revisit this one. */
  revisitedBy: z.array(PostRef),
  /** Fixtures the post is about, for linking to the match records. */
  fixtureIds: z.array(Id),
  publishedAt: Timestamp,
  knowledgeAsOf: Timestamp,
  /** Who wrote it: the offline template writer or a named model (always disclosed). */
  writer: z.object({ kind: z.enum(["offline", "model"]), model: z.string().nullable() }),
  /** speech/1: the post read aloud by an AI voice (the post's own words, transcript-checked), if it was. */
  audio: z
    .object({ url: z.string(), voice: z.string(), model: z.string(), durationSec: z.number().int().nonnegative() })
    .nullable()
    .default(null),
  /** The developing story this post belongs to (story/1), if any. */
  story: z
    .object({
      slug: Slug,
      title: z.string(),
      status: z.enum(["open", "developing", "resolved", "fizzled", "withdrawn"]),
    })
    .nullable(),
  /** Withdrawn by the league (generated from a misread of the record): still readable, with the reason. */
  withdrawn: z.object({ at: Timestamp, reason: z.string() }).nullable(),
});
export type Post = z.infer<typeof Post>;

export const PostResponse = z.object({ contract: z.literal(SOCIAL_CONTRACT), post: Post });
export type PostResponse = z.infer<typeof PostResponse>;
export const PostListResponse = z.object({ contract: z.literal(SOCIAL_CONTRACT), posts: z.array(Post) });
export type PostListResponse = z.infer<typeof PostListResponse>;

/** Where a voice stands on someone (a belief), and since which post. Changed minds close the old one. */
export const Belief = z.object({
  subject: z.object({ kind: z.enum(["player", "team", "manager"]), id: Id, name: z.string() }),
  /** -2 hostile … 2 adoring. */
  stance: z.number().int().min(-2).max(2),
  since: PostRef.nullable(),
  until: Timestamp.nullable(),
});
export type Belief = z.infer<typeof Belief>;

/** story/1: a story that develops over matchdays, read from the record. */
export const DEVELOPING_STORY_CONTRACT = "story/1" as const;
export const STORY_STATUSES = ["open", "developing", "resolved", "fizzled", "withdrawn"] as const;
export const StoryEventKind = z.enum(["left-out", "returned", "stayed-out"]);

export const StorySummary = z.object({
  slug: Slug,
  title: z.string(),
  kind: z.enum(["selection"]),
  status: z.enum(STORY_STATUSES),
  season: z.object({ slug: Slug, name: z.string() }),
  team: z.object({ slug: Slug, name: z.string() }),
  player: z.object({ id: Id, name: z.string(), slug: Slug.nullable() }).nullable(),
  openedRound: z.number().int(),
  lastRound: z.number().int(),
  /** What the record shows that settled it, or null while it's still going. */
  resolution: z.string().nullable(),
  postCount: z.number().int(),
});
export type StorySummary = z.infer<typeof StorySummary>;

/** One step of a story's timeline: a recorded event (with its match) or a post. */
export const TimelineItem = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("event"),
    at: z.string(),
    round: z.number().int(),
    kind: StoryEventKind,
    /** A plain statement of what the record shows. */
    text: z.string(),
    matchId: Id,
  }),
  z.object({ type: z.literal("post"), at: z.string(), post: Post }),
]);
export type TimelineItem = z.infer<typeof TimelineItem>;

export const StoryResponse = z.object({
  contract: z.literal(DEVELOPING_STORY_CONTRACT),
  story: StorySummary,
  timeline: z.array(TimelineItem),
});
export type StoryResponse = z.infer<typeof StoryResponse>;

export const StoryListResponse = z.object({
  contract: z.literal(DEVELOPING_STORY_CONTRACT),
  stories: z.array(StorySummary),
});
export type StoryListResponse = z.infer<typeof StoryListResponse>;
