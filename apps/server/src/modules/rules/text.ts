/**
 * What managers are told about each rule version, in one place. Every prompt that describes a rule
 * takes its words from here, keyed by the season's recorded version, so a prompt can't describe a
 * rule the season doesn't run. A version with no entry throws instead of falling back to another
 * version's words, and rules.test.ts fails CI for any rule version named in the code without an entry.
 */
import { formatCredits } from "@autosoccer/contracts";
import type { FinanceRules } from "../finance/rules.ts";
import { INSOLVENCY_2 } from "../insolvency/recovery.ts";

export type RuleFamily = "finance" | "transfer" | "insolvency";

export interface RuleContext {
  /** The season's finance numbers (finance rules). */
  finance?: FinanceRules;
  /** Running costs a round (finance/3). */
  operatingPerRound?: number;
  /** Transfer window limits (transfer rules). */
  transfer?: { maxListings: number; maxBids: number; minFee: number };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function financeText(c: RuleContext): string {
  const r = c.finance;
  if (!r) throw new Error("finance rule text needs the season's finance numbers");
  const income = `Income: ${formatCredits(r.result.win)} for a win, ${formatCredits(r.result.draw)} for a draw, nothing for a defeat, and prize money by finishing position when the season ends.`;
  const costs = c.operatingPerRound
    ? `Costs: every player's wage and ${formatCredits(c.operatingPerRound)} of running costs, every round.`
    : "Costs: every player's wage, every round.";
  return `${income} ${costs}`;
}

function limits(c: RuleContext) {
  if (!c.transfer) throw new Error("transfer rule text needs the window's limits");
  return c.transfer;
}

const TEXT: Record<RuleFamily, Record<string, (c: RuleContext) => string>> = {
  finance: {
    "finance/1": financeText,
    "finance/2": financeText,
    "finance/3": financeText,
  },
  transfer: {
    "transfer/1": (c) => {
      const l = limits(c);
      return `- Up to ${l.maxListings} listings and ${l.maxBids} bids per club; minimum bid ${formatCredits(l.minFee)}; you can't bid more than your cash.
- A seller may refuse any offer, however large.`;
    },
    "transfer/2": (c) => {
      const l = limits(c);
      return `- Up to ${l.maxBids} bids per club (one per player); minimum bid ${formatCredits(l.minFee)}; you can't bid more than your cash.
- A selling club may accept a bid, refuse it outright (not for sale at any price), or counter with its own fee. The bidding club then accepts the counter (the deal goes through at that fee) or walks away. There is one counter per bid.
- A player who moves keeps his contract (the same wage and length), now paid by his new club.`;
    },
  },
  insolvency: {
    "insolvency/1": () =>
      `Before each round a club must be able to pay that round's wages from its cash (plus the distribution in round 1). A club that can't is bankrupt: withdrawn for the rest of the season, its remaining fixtures awarded to its opponents, with no finishing prize.`,
    "insolvency/2": () =>
      `If cash can't cover a round's wages, running costs and loan repayments, the league lender advances emergency financing (${pct(INSOLVENCY_2.emergency.interestPerSeason)} interest a season, repaid before other debt; a club that owes it can't bid in forced auctions). No club is withdrawn and every fixture is played. Debt above ${INSOLVENCY_2.debtCapSeasons} of a season's wage bill is a default: the lender auctions players (never below the minimum squad or the last goalkeeper) and a club still over its limit goes into administration, where its surplus cash goes to the lender until it recovers.`,
  },
};

export class UnknownRuleError extends Error {}

/**
 * The words for a season's rule. A season that never adopted the family (version null) gets none.
 * A version with no entry throws: describing another version's rule would mislead the manager.
 */
export function ruleText(family: RuleFamily, version: string | null | undefined, c: RuleContext = {}): string {
  if (!version) return "";
  const text = TEXT[family][version];
  if (!text) throw new UnknownRuleError(`no manager-facing text for ${family} rule ${version}`);
  return text(c);
}

/** Every version with an entry, by family. */
export const describedRules = (family: RuleFamily) => Object.keys(TEXT[family]);
