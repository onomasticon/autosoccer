/**
 * transfer/1: the league's transfer window, in one versioned table. Fan-facing explanation:
 * docs/platform/transfers.md. Fees are whole credits (Ȼ), the same fictional money as finance/1.
 */
import { wageFor } from "../finance/rules.ts";

export const TRANSFER_RULE = "transfer/1";

export const TRANSFER = {
  version: TRANSFER_RULE,
  /** Players a club may list (invite offers for) per window. */
  maxListings: 2,
  /** Bids a club may make per window (one per player). */
  maxBids: 2,
  /** Smallest bid. */
  minFee: 100_000,
  squad: {
    /** Fewest registered players a club may be left with: the starting side plus this many. */
    reservesAtLeast: 2,
    /** Most registered players a club may have after signing. */
    max: 18,
    /** Goalkeepers a club must keep. */
    goalkeepers: 1,
  },
  /** Guide fee: a season's wages (rounds) at the player's rating, plus a little per goal. */
  guide: { wageRounds: 24, perGoal: 100_000, goalCap: 5, roundTo: 50_000 },
  window: {
    /** The window's deadline is this many minutes before round 1 kicks off (less if it opens late). */
    closeBeforeKickoffMin: 15,
    /** Listing, bidding and replying each get an equal share of the time before the deadline. */
    phases: ["listing", "bidding", "replying"] as const,
  },
} as const;

export type WindowPhase = (typeof TRANSFER.window.phases)[number] | "answering" | "closed";

/** Fewest players a squad may keep for a team size (7-a-side: 9). */
export const minSquad = (playersPerTeam: number) => playersPerTeam + TRANSFER.squad.reservesAtLeast;

/**
 * Guide fee for a player: 24 rounds of wages at their rating for the new season, plus Ȼ100k per
 * league goal last season (up to 5), rounded to Ȼ50k. Clubs may bid more or less.
 */
export function guideFee(overall: number, goalsLastSeason = 0): number {
  const g = TRANSFER.guide;
  const raw = wageFor(overall) * g.wageRounds + g.perGoal * Math.min(goalsLastSeason, g.goalCap);
  return Math.max(TRANSFER.minFee, Math.round(raw / g.roundTo) * g.roundTo);
}

/**
 * transfer/2 (candidate for the Phase 2 league, #96): a market that moves. Calibrated in the economy
 * harness (#98); not used by any live season.
 *  - Free agency: when a contract ends, the club renews or releases the player; a released player is
 *    a free agent any club can sign for wages alone.
 *  - Binding listings (available, off): a bid at or above a listing's asking fee would complete the
 *    sale with no veto. Off by default: in the harness it let rich clubs pick up listed players
 *    cheaply and concentrated money (Gini 0.47 against 0.41 without), for little extra liquidity.
 *  - Two windows a season: preseason and midseason (calendar/1).
 *  - Fees (added for the Founders League's season 2): a fee window between clubs once the preseason
 *    market window has closed. Clubs bid for other clubs' players; the seller accepts, refuses outright
 *    (not for sale at any price) or counters with its own fee; the bidder accepts the counter or walks
 *    away. Accepted deals settle at the deadline (transfer/1's settlement), and the player's contract
 *    moves with him, at the same wage and term.
 */
export const TRANSFER_2 = {
  version: "transfer/2",
  maxListings: 3,
  maxBids: 2,
  minFee: TRANSFER.minFee,
  /** Asking fee a listing defaults to, as a share of the guide fee. */
  listingAsk: 0.9,
  freeAgency: true,
  bindingListings: false,
  midseasonWindow: true,
  /** Renewal: a club keeps (at least) its best players by rating, and young players worth developing. */
  renewal: { keepBest: 10, keepYoungUpTo: 23 },
  fees: {
    /** Bidding, the sellers' replies (accept, refuse or counter), then the bidders' answers to counters. */
    phases: ["bidding", "replying", "answering"] as const,
    /** Bids a club may make per window (one per player). */
    maxBids: 2,
    minFee: TRANSFER.minFee,
    /**
     * A phase with decisions to make stays open at least this long (or its share of the time to the
     * deadline, if shorter), even once every club has answered: time to retry a failed decision.
     */
    minPhaseHours: 6,
  },
} as const;

/** The phases of a transfer window under its rule. */
export const windowPhases = (rule: string): readonly Exclude<WindowPhase, "closed">[] =>
  rule === TRANSFER_2.version ? TRANSFER_2.fees.phases : TRANSFER.window.phases;

/** A window's bid allowance and listings under its rule (transfer/2's fee window has no listings). */
export const windowLimits = (rule: string) =>
  rule === TRANSFER_2.version
    ? { maxListings: 0, maxBids: TRANSFER_2.fees.maxBids, minFee: TRANSFER_2.fees.minFee }
    : { maxListings: TRANSFER.maxListings, maxBids: TRANSFER.maxBids, minFee: TRANSFER.minFee };
