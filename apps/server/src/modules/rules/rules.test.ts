import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RULES } from "../finance/rules.ts";
import { describedRules, type RuleFamily, ruleText, UnknownRuleError } from "./text.ts";

const ROOTS = [join(__dirname, "../.."), join(__dirname, "../../../../../scripts")];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "node_modules" ? [] : sources(p);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

describe("manager-facing rule text", () => {
  it("every rule version the code names has words for managers", () => {
    const named = new Map<string, string>();
    for (const file of ROOTS.flatMap(sources))
      for (const m of readFileSync(file, "utf8").matchAll(/["'`](finance|transfer|insolvency)\/(\d+)["'`]/g))
        named.set(`${m[1]}/${m[2]}`, file);
    expect(named.size).toBeGreaterThan(5);
    const missing = [...named].filter(([v]) => !describedRules(v.split("/")[0] as RuleFamily).includes(v));
    expect(missing.map(([v, f]) => `${v} (named in ${f})`)).toEqual([]);
  });

  it("an undescribed version throws instead of borrowing another version's words", () => {
    expect(() => ruleText("insolvency", "insolvency/9")).toThrow(UnknownRuleError);
    expect(ruleText("insolvency", null)).toBe("");
  });

  it("each version says what its own rule does", () => {
    expect(ruleText("insolvency", "insolvency/1")).toContain("withdrawn for the rest of the season");
    expect(ruleText("insolvency", "insolvency/2")).toContain("No club is withdrawn");
    expect(ruleText("insolvency", "insolvency/2")).not.toContain("bankrupt");
    const transfer = { maxListings: 2, maxBids: 3, minFee: 50_000 };
    expect(ruleText("transfer", "transfer/1", { transfer })).toContain("Up to 2 listings and 3 bids");
    expect(ruleText("transfer", "transfer/2", { transfer })).toContain("counter with its own fee");
    expect(ruleText("finance", "finance/1", { finance: RULES })).toBe(
      "Income: Ȼ600k for a win, Ȼ250k for a draw, nothing for a defeat, and prize money by finishing position when the season ends. Costs: every player's wage, every round.",
    );
    expect(ruleText("finance", "finance/3", { finance: RULES, operatingPerRound: 61_111 })).toContain(
      "Ȼ61k of running costs, every round",
    );
  });
});
