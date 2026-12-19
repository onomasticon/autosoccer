// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { mockTeams } from "../lib/mocks";
import { PlayerOrigin } from "./PlayerOrigin";

afterEach(cleanup);
const [vesper] = mockTeams;
const inRouter = (ui: React.ReactNode) => {
  const Stub = createRoutesStub([{ path: "*", Component: () => <>{ui}</> }]);
  return render(<Stub />);
};
const base = {
  team: vesper!,
  season: { slug: "founders-season-1", name: "Season 1" },
  at: "2026-11-27T12:00:00Z",
  wagePerSeason: 1_100_000,
  years: 3,
};

describe("how a player joined", () => {
  it("a signing: the terms, the manager's reason and the first goal for the club", () => {
    inRouter(
      <PlayerOrigin
        name="Ada Brandt"
        origin={{
          ...base,
          via: "signed",
          reason: "A direct finisher for our vertical game.",
          firstGoal: { matchId: "m9", season: "Season 1", round: 9, opponent: "Rillhaven" },
        }}
      />,
    );
    const el = screen.getByTestId("player-origin");
    expect(el.textContent).toContain(
      `Ada Brandt signed for ${vesper!.name} in the Season 1 recruitment: 3 years at Ȼ1.1m a season.`,
    );
    expect(el.textContent).toContain("“A direct finisher for our vertical game.”");
    expect(
      screen.getByRole("link", { name: /First goal for .*: Season 1, round 9 v Rillhaven/ }).getAttribute("href"),
    ).toBe("/matches/m9");
  });
  it("a safety-net player: assigned by the league, no reason and no goal yet", () => {
    inRouter(<PlayerOrigin name="Tom Reyes" origin={{ ...base, via: "safety_net", reason: null, firstGoal: null }} />);
    const el = screen.getByTestId("player-origin");
    expect(el.textContent).toMatch(/assigned to .* by the league's safety net in Season 1/);
    expect(el.textContent).not.toMatch(/stated reason|No reason was recorded/);
    expect(el.textContent).toMatch(/No goal for .* yet/);
  });
});
