import type { FixturesResponse } from "@autosoccer/contracts";
import { describe, expect, it } from "vitest";
import { focusRound } from "./fixtures";

type Status = FixturesResponse["rounds"][number]["fixtures"][number]["status"];
const season = (...rounds: Status[][]) =>
  rounds.map((statuses, i) => ({
    round: i + 1,
    fixtures: statuses.map((status) => ({ status })),
  })) as unknown as FixturesResponse["rounds"];

describe("the round the fixtures page opens at", () => {
  it("stays at the top before a ball is kicked, or after only round 1", () => {
    expect(focusRound(season(["scheduled", "scheduled"], ["scheduled", "scheduled"]))).toBeNull();
    expect(focusRound(season(["completed", "completed"], ["scheduled", "scheduled"]))).toBeNull();
    expect(focusRound([])).toBeNull();
  });
  it("opens at the latest round with results between rounds", () => {
    const rounds = season(...Array.from({ length: 9 }, () => ["completed", "completed"] as Status[]), [
      "ready",
      "scheduled",
    ]);
    expect(focusRound(rounds)).toBe(9);
  });
  it("opens at a round being played", () => {
    expect(focusRound(season(["completed"], ["completed", "playing"], ["scheduled"]))).toBe(2);
    expect(focusRound(season(["completed"], ["completed", "failed", "ready"], ["scheduled"]))).toBe(2);
  });
  it("opens at the final round once the season is over", () => {
    expect(focusRound(season(["completed"], ["completed"], ["completed"]))).toBe(3);
  });
});
