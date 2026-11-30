// @vitest-environment jsdom
import type { Season, StandingRow, StandingsResponse } from "@autosoccer/contracts";
import { cleanup, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { mockStandings, mockTeams } from "../lib/mocks";
import { SeasonStandings } from "./StandingsTable";
import { raceSentence } from "./TitleRace";

afterEach(cleanup);

function renderIn(ui: React.ReactNode) {
  const router = createMemoryRouter([{ path: "/", element: ui }]);
  return render(<RouterProvider router={router} />);
}

const season = { id: "s", slug: "founders-season-2", name: "Season 2", status: "active" } as unknown as Season;
const at = (r: StandingRow, division: number, position: number) => ({ ...r, division, position });
const [a, b, c, d] = mockStandings;
const rows = [at(a!, 1, 1), at(b!, 1, 2), at(c!, 1, 3), at(d!, 1, 4)];
const lower = rows.map((r, i) => ({ ...r, team: mockTeams[i + 4] ?? r.team, division: 2 }));
const race = (leader: StandingRow) => ({ roundsLeft: 3, contenders: [leader.team, rows[1]!.team], clinched: null });

const standings: Pick<StandingsResponse, "season" | "rows" | "race" | "afterRound" | "divisions"> = {
  season,
  afterRound: 3,
  rows: [...rows, ...lower],
  race: race(rows[0]!),
  divisions: [
    { division: 1, name: "Division One", promoted: 0, relegated: 1, race: race(rows[0]!) },
    { division: 2, name: "Division Two", promoted: 1, relegated: 0, race: race(lower[0]!) },
  ],
};

describe("divisions (divisions/1)", () => {
  it("shows a table per division, with its race and its promotion and relegation places", async () => {
    const { container } = renderIn(<SeasonStandings standings={standings} />);
    const one = screen.getByRole("region", { name: "Division One" });
    const two = screen.getByRole("region", { name: "Division Two" });
    expect(within(one).getAllByRole("row")).toHaveLength(5); // header + 4 clubs
    expect(within(one).getByText(/can still win the title/)).toBeTruthy();
    expect(within(two).getByText(/can still win Division Two/)).toBeTruthy();
    expect(within(one).getByText("Bottom 1 relegated")).toBeTruthy();
    expect(within(two).getByText("Top 1 promoted")).toBeTruthy();
    expect(one.querySelectorAll('[data-zone="down"]')).toHaveLength(1);
    expect(two.querySelectorAll('[data-zone="up"]')).toHaveLength(1);
    expect(within(two).getByText("(promotion place)", { exact: false })).toBeTruthy();
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it("names a lower division's winner without calling them champions", () => {
    const won = { roundsLeft: 0, contenders: [lower[0]!.team], clinched: lower[0]!.team };
    expect(raceSentence(won, 18, true, undefined, "Division Two")).toBe(`${lower[0]!.team.name} won Division Two.`);
    expect(raceSentence(won, 18, true)).toBe(`${lower[0]!.team.name} are champions.`);
  });

  it("keeps the single table when the season isn't divided", () => {
    renderIn(<SeasonStandings standings={{ ...standings, rows, divisions: undefined }} />);
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getAllByTestId("standings-table")).toHaveLength(1);
  });
});
