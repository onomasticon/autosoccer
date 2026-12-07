import { z } from "zod";
import { Id, Position, Sha256, Side, Timestamp } from "./common.ts";
import { ControllerDeployment } from "./deployment.ts";
import { PlayerAttributes } from "./domain.ts";

/** Versions that fully identify how a match was produced. */
export const SimVersionInfo = z.object({
  /** Pinned autosoccer-sim git commit. */
  simCommit: z.string().regex(/^[0-9a-f]{7,40}$/),
  engineVersion: z.string(),
  sdkVersion: z.string(),
  adapterVersion: z.string(),
  replayFormatVersion: z.number().int().positive(),
});
export type SimVersionInfo = z.infer<typeof SimVersionInfo>;

export const MatchTeamEntry = z.object({
  teamId: Id,
  name: z.string(),
  /** Starters in simulator slot order, goalkeeper first: config.playersPerTeam of them (5, 7 or 11). */
  starters: z
    .array(
      z.object({
        playerId: Id,
        name: z.string(),
        shirtNumber: z.number().int(),
        position: Position,
        /** Ratings the simulator plays this player with; absent on requests before player attributes. */
        attributes: PlayerAttributes.optional(),
      }),
    )
    .min(5)
    .max(11),
  tacticalRevisionId: Id.nullable(),
  deployment: ControllerDeployment,
});
export type MatchTeamEntry = z.infer<typeof MatchTeamEntry>;

/** Everything the simulator adapter needs. A pure function of this request yields the MatchResult. */
export const MatchRequest = z
  .object({
    contract: z.literal("match-request/1"),
    fixtureId: Id,
    seed: z.number().int().nonnegative().max(0xffffffff),
    simVersion: z.string().describe("required pinned sim commit; adapter refuses a mismatch"),
    home: MatchTeamEntry,
    away: MatchTeamEntry,
    config: z
      .object({
        halfDurationSec: z.number().positive().optional(),
        /** Players per side; absent means 5 (every request before 7-a-side). */
        playersPerTeam: z.union([z.literal(5), z.literal(7), z.literal(11)]).optional(),
        /**
         * Ball control (sim engine 0.5 and controller 3.0): players settle loose balls, dribble
         * with close control and shield. Absent on every request before it, which replay as before.
         */
        ballControl: z.boolean().optional(),
        /**
         * The ball-control controller revision, when newer than 3.0: "3.1" adds a keeper that
         * defends shots from any distance. Absent means 3.0, so earlier requests replay as before.
         */
        controller: z.literal("3.1").optional(),
      })
      .default({}),
  })
  .refine((r) => [r.home, r.away].every((t) => t.starters.length === (r.config.playersPerTeam ?? 5)), {
    message: "each side must name exactly config.playersPerTeam starters (default 5)",
  })
  .refine((r) => !r.config.controller || r.config.ballControl === true, {
    message: "config.controller names a ball-control controller revision; it needs config.ballControl",
  });
export type MatchRequest = z.infer<typeof MatchRequest>;

export const Period = z.enum(["firstHalf", "secondHalf"]);

const EventBase = z.object({
  tick: z.number().int().nonnegative(),
  period: Period,
  /** Seconds elapsed on the match clock in this half (simulator time, not real minutes). */
  clockSec: z.number().nonnegative(),
});
/** Official, persisted match events — the only source for standings and editorial facts. */
export const OfficialEvent = z.discriminatedUnion("type", [
  EventBase.extend({
    type: z.literal("goal"),
    side: Side,
    scorerId: Id.nullable(),
    ownGoal: z.boolean(),
    score: z.object({ home: z.number().int(), away: z.number().int() }),
  }),
  EventBase.extend({ type: z.literal("foul"), side: Side, playerId: Id, againstId: Id }),
  EventBase.extend({
    type: z.literal("restart"),
    side: Side,
    restart: z.enum(["kickoff", "kickIn", "corner", "goalKick", "freeKick"]),
    takerId: Id,
  }),
  EventBase.extend({ type: z.literal("periodStart") }),
  EventBase.extend({ type: z.literal("periodEnd") }),
]);
export type OfficialEvent = z.infer<typeof OfficialEvent>;

/** Mirrors autosoccer-sim match-runner `TeamStats` (derived from the event log). */
export const TeamMatchStats = z.object({
  goals: z.number().int(),
  passes: z.number().int(),
  passesCompleted: z.number().int(),
  passesIntercepted: z.number().int(),
  avgPassLength: z.number(),
  forwardPassShare: z.number(),
  shots: z.number().int(),
  shotsOnTarget: z.number().int(),
  avgShotDistance: z.number(),
  dribbleTouches: z.number().int(),
  tackles: z.number().int(),
  tacklesWon: z.number().int(),
  interceptions: z.number().int(),
  keeperCatches: z.number().int(),
  keeperReleases: z.number().int(),
  fouls: z.number().int(),
  restartsTaken: z.number().int(),
  restartFallbacks: z.number().int(),
  possession: z.number().min(0).max(1),
  avgTeamHeight: z.number(),
});
export type TeamMatchStats = z.infer<typeof TeamMatchStats>;

export const MatchResult = z.object({
  contract: z.literal("match-result/1"),
  fixtureId: Id,
  seed: z.number().int().nonnegative(),
  versions: SimVersionInfo,
  /** sha256 of the canonical MatchRequest JSON; same request ⇒ same result. */
  requestHash: Sha256,
  finalHash: z.string().describe("simulator final world-state hash"),
  score: z.object({ home: z.number().int().nonnegative(), away: z.number().int().nonnegative() }),
  events: z.array(OfficialEvent),
  stats: z.object({ home: TeamMatchStats, away: TeamMatchStats }),
  ticks: z.number().int().positive(),
  replay: z.object({
    uri: z.string(),
    sha256: Sha256,
    byteSize: z.number().int().positive(),
    verified: z.boolean(),
  }),
  diagnostics: z.object({
    controllerFailures: z.array(z.string()),
    invariantViolations: z.array(z.string()),
    wallMs: z.number().nonnegative(),
  }),
});
export type MatchResult = z.infer<typeof MatchResult>;

export const MatchStatus = z.enum(["pending", "running", "completed", "failed"]);
export const Match = z.object({
  id: Id,
  fixtureId: Id,
  status: MatchStatus,
  seed: z.number().int().nonnegative(),
  requestHash: Sha256,
  homeScore: z.number().int().nonnegative().nullable(),
  awayScore: z.number().int().nonnegative().nullable(),
  finalHash: z.string().nullable(),
  versions: SimVersionInfo,
  homeRevisionId: Id.nullable(),
  awayRevisionId: Id.nullable(),
  startedAt: Timestamp.nullable(),
  completedAt: Timestamp.nullable(),
});
export type Match = z.infer<typeof Match>;
