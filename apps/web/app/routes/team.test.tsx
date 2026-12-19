// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ClubIdentity, Honours, noStandingLine } from "./team";

afterEach(cleanup);

const season = (n: number, position: number) => ({
  season: { slug: `season-${n}`, name: `Season ${n}` },
  position,
  points: 10,
  played: 6,
  champion: position === 1,
});

describe("club honours", () => {
  it("counts titles oldest first and lists every finish", () => {
    // History arrives newest first.
    const { container } = render(<Honours history={[season(7, 1), season(6, 1), season(5, 3), season(1, 1)]} />);
    expect(container.textContent).toContain("Honours: 3 titles (Seasons 1, 6 and 7)");
    expect(container.textContent).toContain("Finishes: S1 1st, S5 3rd, S6 1st and S7 1st");
  });
  it("says so when there are no titles, and renders nothing before a season is complete", () => {
    expect(render(<Honours history={[season(2, 4)]} />).container.textContent).toContain("no titles yet");
    cleanup();
    expect(render(<Honours history={[]} />).container.textContent).toBe("");
  });
  it("marks a season that ended early, with no title for its leader", () => {
    const early = { ...season(17, 1), champion: false, endedEarly: { afterRound: 2, plannedRounds: 18 } };
    const text = render(<Honours history={[early, season(16, 21)]} />).container.textContent;
    expect(text).toContain("no titles yet");
    expect(text).toContain("S16 21st and S17 1st after round 2 of 18 (ended early)");
  });
});

describe("record line without a current standing", () => {
  it("says an archived club isn't in the current league, with its last season", () => {
    const early = { ...season(17, 4), endedEarly: { afterRound: 2, plannedRounds: 18 } };
    expect(noStandingLine(false, early)).toBe(
      "Not in the current league. Last season: Season 17, 4th after round 2 of 18 (ended early).",
    );
    expect(noStandingLine(false, undefined)).toBe("Not in the current league.");
  });
  it("keeps the preseason line for a club in the current league", () => {
    expect(noStandingLine(true, undefined)).toBe("No league games played yet.");
    expect(noStandingLine(undefined, undefined)).toBe("No league games played yet.");
  });
});

describe("founder-chosen identity", () => {
  it("shows nickname, ground and motto in the club header", () => {
    const charter = { nickname: "Sluicekeepers", stadium: "Lockstep Ground", motto: "Hold the gate" };
    const el = render(<ClubIdentity charter={charter as never} />).getByTestId("club-identity");
    expect(el.textContent).toBe("The Sluicekeepers · Lockstep Ground · “Hold the gate”");
    cleanup();
    const again = render(<ClubIdentity charter={{ ...charter, nickname: "the Gulls" } as never} />);
    expect(again.getByTestId("club-identity").textContent).toMatch(/^The Gulls ·/);
  });
});
