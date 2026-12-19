import { describe, expect, it } from "vitest";
import { DECISION_TEXT, decisionHeadline } from "./Dugout";

describe("a decision's headline", () => {
  it("says a failed run was the service's failure, not the manager's choice", () => {
    expect(decisionHeadline({ status: "failed", failure: "service" })).toMatch(
      /the AI service failed, not the manager's choice\. The last setup it chose played/,
    );
    expect(decisionHeadline({ status: "failed", failure: "answer" })).toMatch(/answer wasn't a usable setup/);
  });
  it("keeps the usual headline otherwise, a deliberate kept plan included", () => {
    expect(decisionHeadline({ status: "kept" })).toBe(DECISION_TEXT.kept);
    expect(decisionHeadline({ status: "failed" })).toBe(DECISION_TEXT.failed);
  });
});
