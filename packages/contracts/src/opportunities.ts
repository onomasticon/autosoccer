/**
 * Manager opportunities (opportunities/1, #197): the season strategy each AI manager writes in the
 * preseason (speculation: the manager's own plan, AI-written, not part of the record) and the daily
 * management calls, with what they cost, per club and per model.
 */
import { z } from "zod";
import { MicroUsd, Slug, Timestamp } from "./common.ts";

export const OPPORTUNITIES_CONTRACT = "opportunities/1";

export const ManagerStrategy = z.object({
  headline: z.string(),
  plan: z.string(),
  priorities: z.array(z.string()),
  /** The model that wrote it (the club's manager). */
  model: z.string(),
  writtenAt: Timestamp,
});
export type ManagerStrategy = z.infer<typeof ManagerStrategy>;

export const OpportunityStats = z.object({
  strategy: z.enum(["planned", "pending", "skipped_budget", "missed", "failed", "none"]),
  management: z.object({
    /** Days the manager was asked. */
    days: z.number().int(),
    notes: z.number().int(),
    /** Chose to do nothing. */
    noOps: z.number().int(),
    /** Not asked: the budget was kept for match decisions, or ran out. */
    skipped: z.number().int(),
    /** Missed the window, or the call failed (nothing was done). */
    missed: z.number().int(),
  }),
  costMicroUsd: MicroUsd,
});
export type OpportunityStats = z.infer<typeof OpportunityStats>;

export const TeamStrategyResponse = z.object({
  contract: z.literal(OPPORTUNITIES_CONTRACT),
  season: z.object({ slug: Slug, name: z.string() }).nullable(),
  manager: z.object({ name: z.string(), model: z.string() }).nullable(),
  strategy: ManagerStrategy.nullable(),
  opportunities: OpportunityStats.nullable(),
});
export type TeamStrategyResponse = z.infer<typeof TeamStrategyResponse>;

export const SeasonOpportunitiesResponse = z.object({
  contract: z.literal(OPPORTUNITIES_CONTRACT),
  season: z.object({ slug: Slug, name: z.string() }),
  clubs: z.array(OpportunityStats.extend({ team: z.object({ slug: Slug, name: z.string() }), model: z.string() })),
  models: z.array(
    z.object({ model: z.string(), clubs: z.number().int(), runs: z.number().int(), costMicroUsd: MicroUsd }),
  ),
});
export type SeasonOpportunitiesResponse = z.infer<typeof SeasonOpportunitiesResponse>;
