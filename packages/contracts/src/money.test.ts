import { describe, expect, it } from "vitest";
import { formatCredits, tidyCredits } from "./money.ts";

describe("formatCredits", () => {
  it("abbreviates with the symbol", () => {
    expect(formatCredits(2_500_000)).toBe("Ȼ2.5m");
    expect(formatCredits(6_724_042)).toBe("Ȼ6.72m");
    expect(formatCredits(672_404)).toBe("Ȼ672k");
    expect(formatCredits(999_999)).toBe("Ȼ1m");
    expect(formatCredits(35_889)).toBe("Ȼ36k");
    expect(formatCredits(-300_000)).toBe("−Ȼ300k");
    expect(formatCredits(500)).toBe("Ȼ500");
  });
});

describe("tidyCredits", () => {
  it("rewrites bare figures in a manager's reason", () => {
    expect(
      tidyCredits(
        "Ada Dorsey (DF 70, 9/9 starts) upgrades weakest starter Cleo Petrova (DF 67) for low wage 33333 within 6724042 headroom.",
      ),
    ).toBe(
      "Ada Dorsey (DF 70, 9/9 starts) upgrades weakest starter Cleo Petrova (DF 67) for low wage Ȼ33k within Ȼ6.72m headroom.",
    );
  });
  it("rewrites signed and grouped figures, and normalises the symbol", () => {
    expect(tidyCredits("would add cover at 71 overall and ₵35,889 per round, below his ₵2,600,000 guide.")).toBe(
      "would add cover at 71 overall and Ȼ36k per round, below his Ȼ2.6m guide.",
    );
    expect(tidyCredits("a fee of Ȼ1,200,000 credits")).toBe("a fee of Ȼ1.2m");
    expect(tidyCredits("bid 450,000 credits")).toBe("bid Ȼ450k");
  });
  it("keeps figures that are already abbreviated", () => {
    expect(tidyCredits("bid Ȼ2.5m, then ₵450k, then Ȼ3 million")).toBe("bid Ȼ2.5m, then Ȼ450k, then Ȼ3m");
  });
  it("leaves small numbers, refs, decimals and percentages alone", () => {
    const s = "HBC-10 at overall 70 started 9/9 in 2026, 12.5% of 1234 minutes, round 3.";
    expect(tidyCredits(s)).toBe(s);
    expect(tidyCredits(null)).toBeNull();
  });
});
