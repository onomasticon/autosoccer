import { describe, expect, it } from "vitest";
import { followThrough, isConditional } from "./followThrough";

const decision = (over: Partial<Parameters<typeof followThrough>[1] & object> = {}) => ({
  status: "new" as const,
  changes: [],
  lineupIn: [],
  lineupOut: [],
  revisionVersion: 10,
  ...over,
});
const said = "Drop the line deeper and lower the press to stop the balls in behind.";

describe("plan and follow-through", () => {
  it("a changed plan: the changes the record shows, with no verdict on them", () => {
    const f = followThrough(
      said,
      decision({
        changes: [
          { field: "line", label: "Line", from: "high", to: "deep" },
          { field: "press", label: "Press", from: "high", to: "low" },
        ] as never,
        lineupIn: [{ id: "p1", name: "Ada Brandt", shirtNumber: 9, position: "FW" }],
      }),
    )!;
    expect(f).toMatchObject({ kind: "changed", conditional: false, said });
    expect(f.did).toBe("Changed Line high → deep; Press high → low; in: Ada Brandt (v10).");
    expect(f.did).not.toMatch(/followed|kept (its|their) word|as promised|because/i);
  });

  it("a retained plan: the same setup and line-up", () => {
    const f = followThrough("Hold the setup that won.", decision({ status: "kept", revisionVersion: 9 }))!;
    expect(f).toMatchObject({ kind: "unchanged", did: "Kept the same setup and line-up (v9)." });
  });

  it("a missed decision: what played instead, and whose failure it was", () => {
    expect(followThrough(said, decision({ status: "failed", failure: "service", revisionVersion: 8 }))).toMatchObject({
      kind: "fallback",
      did: "No decision: the AI service failed, so the last setup it chose played (v8).",
    });
    expect(followThrough(said, decision({ status: "skipped_budget" }))!.did).toMatch(/compute budget was spent/);
    expect(followThrough(said, decision({ status: "rejected" }))!.did).toMatch(/failed validation/);
  });

  it("an upcoming fixture: no hindsight, the decision is still to come", () => {
    expect(followThrough(said, decision({ status: "pending", revisionVersion: null }))).toMatchObject({
      kind: "pending",
      did: "The decision for this match is still to come.",
    });
  });

  it("labels a conditional plan and says nothing without a stated plan", () => {
    expect(isConditional("Keep the XI. If the next opponent presses high, test narrow width.")).toBe(true);
    expect(isConditional("Against mid-block sides, switch to balanced passing.")).toBe(true);
    expect(isConditional(said)).toBe(false);
    expect(followThrough(null, decision())).toBeNull();
    expect(followThrough(said, decision({ status: "opening" }))).toBeNull();
  });
});
