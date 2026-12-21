/**
 * show/1 (#205): round shows. An edition is a timed rundown on one clock (seconds): speech cues
 * (captions, with audio when it exists), replay clips (verified tick ranges of official matches) and
 * cards (titles, fixtures, results, the table, upcoming fixtures, predictions, receipts, credits).
 * Spec: docs/platform/shows.md.
 */
import { z } from "zod";
import { Id, Slug, Timestamp } from "./common.ts";
import { Crest } from "./domain.ts";

export const SHOW_CONTRACT = "show/1" as const;
export const PROGRAMMES = ["rewind", "after-the-whistle"] as const;
export const Programme = z.enum(PROGRAMMES);
export type Programme = z.infer<typeof Programme>;
export const PROGRAMME_NAMES: Record<Programme, string> = {
  rewind: "Rewind",
  "after-the-whistle": "After the Whistle",
};

const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const ShowTeam = z.object({
  id: Id,
  slug: Slug,
  name: z.string(),
  shortName: z.string(),
  colors: z.object({ primary: HexColor, secondary: HexColor }),
  crest: Crest.nullable().optional(),
});
export type ShowTeam = z.infer<typeof ShowTeam>;

/** Where something shown or said comes from (official tables; posts for opinion). */
export const ShowSource = z.object({ table: z.string(), id: z.string() });

export const ShowSpeaker = z.object({
  id: z.string(),
  name: z.string(),
  /** narrator, commentator, anchor, analyst, guest, interviewee. */
  role: z.enum(["narrator", "commentator", "anchor", "analyst", "guest", "interviewee"]),
  /** Who they speak for, shown on screen (an outlet, a club, or "Manager, Harbour City (model …)"). */
  affiliation: z.string().nullable(),
  /** People page, when the speaker is one of the league's cast. */
  personSlug: z.string().nullable(),
});
export type ShowSpeaker = z.infer<typeof ShowSpeaker>;

/** What a line is: kept visibly distinct on screen. */
export const SpeechLabel = z.enum([
  "narration",
  "commentary",
  "opinion",
  "analysis",
  "prediction",
  "interview",
  "statement",
  "satire",
]);

const at = z.number().nonnegative();
const dur = z.number().positive();

export const ShowGoal = z.object({
  tick: z.number().int(),
  side: z.enum(["home", "away"]),
  scorer: z.string().nullable(),
});

export const ShowCard = z.discriminatedUnion("type", [
  z.object({ type: z.literal("title"), title: z.string(), subtitle: z.string() }),
  z.object({
    type: z.literal("fixture"),
    home: ShowTeam,
    away: ShowTeam,
    /** Pre-match context lines (positions, form, history), all from before the round. */
    lines: z.array(z.string()),
  }),
  z.object({
    type: z.literal("result"),
    home: ShowTeam,
    away: ShowTeam,
    score: z.object({ home: z.number().int(), away: z.number().int() }),
    scorers: z.array(z.object({ side: z.enum(["home", "away"]), name: z.string(), ownGoal: z.boolean() })),
    matchId: Id,
  }),
  z.object({
    type: z.literal("results"),
    rows: z.array(
      z.object({ home: ShowTeam, away: ShowTeam, score: z.object({ home: z.number(), away: z.number() }) }),
    ),
  }),
  z.object({
    type: z.literal("table"),
    rows: z.array(
      z.object({
        position: z.number().int(),
        team: ShowTeam,
        played: z.number().int(),
        goalDifference: z.number().int(),
        points: z.number().int(),
        /** Places gained (+) or lost (−) this round. */
        move: z.number().int(),
      }),
    ),
  }),
  z.object({
    type: z.literal("fixtures"),
    round: z.number().int().nullable(),
    rows: z.array(z.object({ home: ShowTeam, away: ShowTeam, scheduledAt: Timestamp })),
    /** Why there are none (season over, or no confirmed schedule yet). */
    note: z.string().nullable(),
  }),
  z.object({ type: z.literal("missing"), message: z.string() }),
  z.object({
    type: z.literal("prediction"),
    speaker: z.string(),
    claim: z.string(),
    home: ShowTeam,
    away: ShowTeam,
    postSlug: z.string().nullable(),
  }),
  z.object({
    type: z.literal("receipt"),
    speaker: z.string(),
    claim: z.string(),
    outcome: z.enum(["right", "wrong"]),
    result: z.string(),
    postSlug: z.string().nullable(),
  }),
  z.object({
    type: z.literal("quote"),
    speaker: z.string(),
    text: z.string(),
    label: SpeechLabel,
    postSlug: z.string().nullable(),
  }),
  z.object({ type: z.literal("credits"), lines: z.array(z.string()) }),
]);
export type ShowCard = z.infer<typeof ShowCard>;

export const ShowCue = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("speech"),
    id: z.string(),
    at,
    dur,
    speaker: z.string(),
    text: z.string(),
    label: SpeechLabel,
    audioUrl: z.string().nullable(),
    sources: z.array(ShowSource),
  }),
  z.object({
    kind: z.literal("clip"),
    id: z.string(),
    at,
    dur,
    matchId: Id,
    replayUrl: z.string(),
    fromTick: z.number().int(),
    toTick: z.number().int(),
    tickRate: z.number().positive(),
    /** 1 for live speed; below 1 for a slow-motion replay. */
    rate: z.number().positive(),
    replay: z.boolean(),
    home: ShowTeam,
    away: ShowTeam,
    /** Official goals with ticks, so the score bug shows the score at the tick on screen. */
    goals: z.array(ShowGoal),
    label: z.string(),
  }),
  z.object({ kind: z.literal("card"), id: z.string(), at, dur, card: ShowCard, sources: z.array(ShowSource) }),
]);
export type ShowCue = z.infer<typeof ShowCue>;

export const ShowChapter = z.object({
  id: z.string(),
  /** Spoiler-safe: never a score. */
  title: z.string(),
  at,
  dur,
  kind: z.string(),
  fixtureId: Id.nullable(),
  /** Clubs covered, so a fan can jump to their club's chapter. */
  teams: z.array(Slug),
});
export type ShowChapter = z.infer<typeof ShowChapter>;

export const ShowSummary = z.object({
  slug: Slug,
  programme: Programme,
  /** Spoiler-safe. */
  title: z.string(),
  league: z.object({ slug: Slug, name: z.string() }),
  season: z.object({ slug: Slug, name: z.string() }),
  round: z.number().int(),
  status: z.enum(["preparing", "published", "failed"]),
  version: z.number().int(),
  durationSec: z.number().nullable(),
  publishedAt: Timestamp.nullable(),
  /** Whether lines have audio (else captions only). */
  voiced: z.boolean(),
});
export type ShowSummary = z.infer<typeof ShowSummary>;

export const ShowEdition = ShowSummary.extend({
  /** The editorial cutoff: nothing after it is known to the episode. */
  cutoff: Timestamp,
  speakers: z.array(ShowSpeaker),
  chapters: z.array(ShowChapter),
  cues: z.array(ShowCue),
  /** Plain notes about gaps (missing replays, an absent guest, a captions-only episode). */
  notes: z.array(z.string()),
  writer: z.object({ kind: z.enum(["offline", "model"]), model: z.string().nullable() }),
});
export type ShowEdition = z.infer<typeof ShowEdition>;

export const ShowListResponse = z.object({
  contract: z.literal(SHOW_CONTRACT),
  /** The newest edition of each programme (published, else preparing). */
  latest: z.array(ShowSummary),
  archive: z.array(ShowSummary),
});
export type ShowListResponse = z.infer<typeof ShowListResponse>;

export const ShowResponse = z.object({ contract: z.literal(SHOW_CONTRACT), edition: ShowEdition });
export type ShowResponse = z.infer<typeof ShowResponse>;
