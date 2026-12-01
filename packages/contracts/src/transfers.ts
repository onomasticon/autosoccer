/**
 * Transfer window ("transfer-window/1"): the market between two seasons (transfer/1), and transfer/2's
 * fee window (bids, refusals and counter-offers). Listings,
 * every bid with its fee, status and both clubs' stated reasons, and the deals that settled. Fees
 * are fictional credits (Ȼ) from the club treasury (club-finances/1).
 */
import { z } from "zod";
import { Id, Position, Slug, Timestamp } from "./common.ts";
import { Team } from "./domain.ts";

export const TRANSFERS_CONTRACT = "transfer-window/1";

/** Before the season (round 1), or midseason (transfer/2: the second half, after its first half is played). */
export const TransferWindowKind = z.enum(["preseason", "midseason"]);
export type TransferWindowKind = z.infer<typeof TransferWindowKind>;

export const TransferPhase = z.enum(["listing", "bidding", "replying", "answering", "closed"]);
/**
 * 'rejected': the seller refused (transfer/2: not for sale at any price). 'countered': the seller
 * asked for a different fee and the bidder hasn't answered yet; 'withdrawn': the bidder declined the
 * counter.
 */
export const BidStatus = z.enum([
  "pending",
  "accepted",
  "rejected",
  "countered",
  "withdrawn",
  "lapsed",
  "outbid",
  "completed",
  "failed",
]);
export type BidStatus = z.infer<typeof BidStatus>;

const PlayerRef = z.object({ id: Id, name: z.string(), position: Position, overall: z.number().int() });

export const TransferBid = z.object({
  id: Id,
  player: PlayerRef,
  seller: Team,
  buyer: Team,
  /** The fee bid. */
  fee: z.number().int().positive(),
  /** The selling club's counter-offer, if it countered (transfer/2). */
  counterFee: z.number().int().positive().nullable(),
  /** The fee the deal was agreed at: the bid, or the counter the bidder accepted. */
  agreedFee: z.number().int().positive().nullable(),
  /** The bidding manager's stated reason for accepting or declining a counter. */
  buyerAnswer: z.string().nullable(),
  /** The player's wage per round at the buying club (finance rules, at this season's rating). */
  wage: z.number().int().nonnegative(),
  status: BidStatus,
  /** The buying manager's stated reason. */
  buyerReason: z.string(),
  /** The selling manager's stated reason, once decided (or why it lapsed). */
  sellerReason: z.string().nullable(),
  /** How a tie was resolved, or why a settlement failed. */
  outcome: z.string().nullable(),
  createdAt: Timestamp,
  settledAt: Timestamp.nullable(),
});
export type TransferBid = z.infer<typeof TransferBid>;

export const TransferWindowResponse = z.object({
  contract: z.literal(TRANSFERS_CONTRACT),
  /** The latest window (or the one for ?season= and ?kind=), null before any. */
  window: z
    .object({
      season: z.object({ slug: Slug, name: z.string() }),
      rule: z.string(),
      kind: TransferWindowKind,
      /** The first round the window's deals count for (1 before the season). */
      effectiveRound: z.number().int().positive(),
      phase: TransferPhase,
      opensAt: Timestamp,
      deadline: Timestamp,
      phaseEndsAt: Timestamp,
      closedAt: Timestamp.nullable(),
    })
    .nullable(),
  listings: z.array(
    z.object({ player: PlayerRef, team: Team, askingFee: z.number().int().nullable(), reason: z.string() }),
  ),
  /** Every bid, deals first, then by fee. */
  bids: z.array(TransferBid),
  rules: z.object({
    maxListings: z.number().int(),
    maxBids: z.number().int(),
    minFee: z.number().int(),
    minSquad: z.number().int(),
    maxSquad: z.number().int(),
    goalkeepers: z.number().int(),
    closeBeforeKickoffMin: z.number().int(),
  }),
});
export type TransferWindowResponse = z.infer<typeof TransferWindowResponse>;
