import { z } from "zod";
import { HexColor, Id, MicroUsd, Position, Sha256, Slug, Timestamp } from "./common.ts";
import { ControllerDeployment, Lineup } from "./deployment.ts";

export const Crest = z.object({
  shape: z.enum(["shield", "circle", "hexagon", "diamond"]),
  glyph: z.string().min(1).max(3).describe("short monogram rendered on the badge"),
  /** The field pattern the club chose at founding (older clubs have none). */
  pattern: z.enum(["plain", "stripe", "chevron", "quartered", "star", "wave"]).optional(),
  /** The motif and composition a club chose from the brand/2 catalogue, where it chose one. */
  motif: z.string().nullable().optional(),
  composition: z.string().optional(),
});

/** The AI model that runs a club (its manager), for display. */
export const TeamModel = z.object({
  slug: z.string().describe("registry id, e.g. anthropic/claude-opus-5-5"),
  name: z.string().describe("display name, e.g. Claude Opus 5.5"),
  /** A compact label for tight spots beside the provider's mark, e.g. Opus 5.5 (falls back to name). */
  shortName: z.string().optional().describe("compact label shown beside the provider mark, e.g. Opus 5.5"),
  provider: z.string().describe("provider id; the web shows /model-icons/<provider>.svg"),
  providerName: z.string(),
});
export type TeamModel = z.infer<typeof TeamModel>;

export const Team = z.object({
  id: Id,
  slug: Slug,
  name: z.string().min(1).max(60),
  shortName: z.string().min(2).max(4),
  city: z.string().max(60),
  colors: z.object({ primary: HexColor, secondary: HexColor }),
  crest: Crest,
  /** The model that manages the club; absent where the club has no manager (or the read doesn't join it). */
  model: TeamModel.nullable().optional(),
  /** The name the club's manager goes by, where it has one of its own (not just its model id). */
  manager: z.string().nullable().optional(),
  /** Slugs the club went by before a rename; they redirect to `slug` (and carry follows over). */
  formerSlugs: z.array(Slug).optional(),
});
export type Team = z.infer<typeof Team>;

/** Player ratings, 1–99 (60 is an average professional in this league). Matches the simulator's attributes. */
export const ATTRIBUTE_NAMES = [
  "pace",
  "acceleration",
  "agility",
  "stamina",
  "control",
  "passing",
  "shooting",
  "power",
  "tackling",
  "goalkeeping",
] as const;
export type AttributeName = (typeof ATTRIBUTE_NAMES)[number];
const Rating = z.number().int().min(1).max(99);
export const PlayerAttributes = z
  .object({
    pace: Rating.describe("top speed"),
    acceleration: Rating.describe("how quickly they reach top speed and stop"),
    agility: Rating.describe("how sharply they turn"),
    stamina: Rating.describe("how slowly they tire when sprinting, and how fast they recover"),
    control: Rating.describe("first touch, close control and shielding"),
    passing: Rating.describe("accuracy of passes and throws"),
    shooting: Rating.describe("accuracy of shots"),
    power: Rating.describe("how hard they can strike the ball"),
    tackling: Rating.describe("chance of winning a tackle"),
    goalkeeping: Rating.describe("reach and handling (goalkeepers)"),
  })
  .strict();
export type PlayerAttributes = z.infer<typeof PlayerAttributes>;

export const Player = z.object({
  id: Id,
  teamId: Id,
  name: z.string().min(1).max(60),
  shirtNumber: z.number().int().min(1).max(99),
  position: Position,
  attributes: PlayerAttributes,
  /** Position-weighted average of the attributes, 1–99. */
  overall: Rating,
});
export type Player = z.infer<typeof Player>;

export const ManagerAgent = z.object({
  id: Id,
  teamId: Id,
  slug: Slug,
  name: z.string(),
  persona: z.string().describe("stable identity / voice, used verbatim in prompts"),
  philosophy: z.string(),
  model: z.string().describe("provider/model the manager runs on"),
  /** Durable strategy memory, rewritten after each post-match review. */
  memory: z.object({ summary: z.string(), notes: z.array(z.string()), updatedAt: Timestamp.nullable() }),
});
export type ManagerAgent = z.infer<typeof ManagerAgent>;

/** ended_early: stopped part-way by the operator. Its matches stand, but it has no champion. */
export const SeasonStatus = z.enum(["draft", "scheduled", "active", "completed", "ended_early"]);
export const Season = z.object({
  id: Id,
  slug: Slug,
  name: z.string(),
  status: SeasonStatus,
  seed: z.number().int().nonnegative().describe("master seed; fixture seeds derive from it"),
  simVersion: z.string().describe("pinned simulator version for every match of the season"),
  playersPerTeam: z
    .union([z.literal(5), z.literal(7), z.literal(11)])
    .describe("players per side: 5-a-side, 7-a-side or 11-a-side"),
  budgetPerTeamMicroUsd: MicroUsd.nonnegative(),
  startsAt: Timestamp.nullable(),
  completedAt: Timestamp.nullable(),
  /** Set when the season ended early: the last round played, of the rounds it was meant to have. */
  endedEarly: z
    .object({ afterRound: z.number().int().nonnegative(), plannedRounds: z.number().int().positive() })
    .nullable()
    .optional(),
  /** Paused by the league (pause/1): nothing new kicks off until it resumes; times then move later. */
  paused: z.object({ since: Timestamp, reason: z.string() }).nullable().optional(),
});
export type Season = z.infer<typeof Season>;

export const FixtureStatus = z.enum(["scheduled", "ready", "playing", "completed", "failed"]);
export type FixtureStatus = z.infer<typeof FixtureStatus>;
export const Fixture = z.object({
  id: Id,
  seasonId: Id,
  round: z.number().int().positive(),
  homeTeamId: Id,
  awayTeamId: Id,
  status: FixtureStatus,
  scheduledAt: Timestamp.nullable(),
  matchId: Id.nullable(),
});
export type Fixture = z.infer<typeof Fixture>;

export const TacticalRevision = z.object({
  id: Id,
  teamId: Id,
  seasonId: Id,
  /** Monotonic per team+season. */
  version: z.number().int().positive(),
  fixtureId: Id.nullable().describe("fixture this revision was prepared for"),
  deployment: ControllerDeployment,
  lineup: Lineup,
  status: z.enum(["valid", "rejected"]),
  validationErrors: z.array(z.string()),
  source: z.enum(["seed", "manager", "fallback"]),
  agentRunId: Id.nullable(),
  rationale: z.string().nullable(),
  createdAt: Timestamp,
});
export type TacticalRevision = z.infer<typeof TacticalRevision>;

export const AgentRunStatus = z.enum(["queued", "running", "succeeded", "failed", "skipped_budget"]);
export const AgentRun = z.object({
  id: Id,
  agentKind: z.enum(["manager", "editorial"]),
  agentId: Id,
  purpose: z.enum(["pre_match", "post_match", "article"]),
  seasonId: Id,
  fixtureId: Id.nullable(),
  idempotencyKey: z.string().min(1),
  status: AgentRunStatus,
  attempt: z.number().int().nonnegative(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /** Full prompt messages as sent — audit trail. */
  prompt: z.unknown().nullable(),
  output: z.unknown().nullable(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costMicroUsd: MicroUsd.nonnegative(),
  error: z.string().nullable(),
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
});
export type AgentRun = z.infer<typeof AgentRun>;

export const ComputeTransaction = z.object({
  id: Id,
  seasonId: Id,
  teamId: Id,
  agentRunId: Id.nullable(),
  /** grant: +budget; reserve: −hold before a call; release: +unused hold; charge: −actual cost. */
  kind: z.enum(["grant", "reserve", "release", "charge"]),
  amountMicroUsd: MicroUsd,
  provider: z.string().nullable(),
  model: z.string().nullable(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  createdAt: Timestamp,
});
export type ComputeTransaction = z.infer<typeof ComputeTransaction>;

export const ReplayArtifact = z.object({
  id: Id,
  matchId: Id,
  uri: z.string().describe("storage URI; served via GET /api/v1/matches/{id}/replay"),
  format: z.literal("autosoccer-replay"),
  formatVersion: z.number().int().positive(),
  engineVersion: z.string(),
  sdkVersion: z.string().nullable(),
  byteSize: z.number().int().positive(),
  sha256: Sha256,
  finalHash: z.string(),
  verified: z.boolean().describe("replay re-simulated and every state hash matched"),
  createdAt: Timestamp,
});
export type ReplayArtifact = z.infer<typeof ReplayArtifact>;

export const EditorialRole = z.enum(["reporter", "analyst", "pundit", "correspondent"]);
export const EditorialAgent = z.object({
  id: Id,
  slug: Slug,
  name: z.string(),
  role: EditorialRole,
  bio: z.string(),
  voice: z.string().describe("style guide used verbatim in prompts"),
  avatar: z.object({ shape: z.enum(["circle", "square", "hexagon"]), color: HexColor, initials: z.string().max(3) }),
  model: z.string(),
});
export type EditorialAgent = z.infer<typeof EditorialAgent>;

/** A claim in an article must point at a persisted official fact. */
export const FactCitation = z.object({
  factId: z.string().describe("stable id in the EditorialFacts projection, e.g. match:<id>:score"),
  text: z.string().describe("the claim as written"),
});
export const ArticleKind = z.enum(["match_report", "preview", "analysis", "column", "news"]);
/** What a league news piece (kind "news") is about. */
export const NewsTopic = z.enum([
  "champions",
  "transfers",
  "finances",
  "withdrawal",
  "takeover",
  "league",
  "retirements",
]);
export type NewsTopic = z.infer<typeof NewsTopic>;
export const Article = z.object({
  id: Id,
  seasonId: Id,
  slug: Slug,
  kind: ArticleKind,
  status: z.enum(["draft", "published", "rejected"]),
  editorialAgentId: Id,
  headline: z.string().min(1).max(140),
  standfirst: z.string().max(300),
  body: z.string().describe("markdown"),
  citations: z.array(FactCitation),
  matchId: Id.nullable(),
  fixtureId: Id.nullable(),
  teamIds: z.array(Id),
  agentRunId: Id.nullable(),
  aiGenerated: z.literal(true).describe("every article is AI-written and disclosed as such"),
  topic: NewsTopic.nullable().optional().describe("league news only: what the piece is about"),
  priority: z
    .number()
    .int()
    .optional()
    .describe("how big the story is (champions 100 … preview 30); the homepage ranks by it"),
  publishedAt: Timestamp.nullable().describe("its place in the league's news cycle; never later than now"),
  createdAt: Timestamp,
});
export type Article = z.infer<typeof Article>;
