// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { FilterTabs } from "../components/FilterTabs";
import { mockTeams } from "../lib/mocks";
import { teamGroups } from "./teams";

afterEach(cleanup);

const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const [a, b, c, d] = mockTeams;
// A club of an earlier league that no longer plays.
const e = { ...a!, id: "00000000-0000-4000-8000-0000000000ee", slug: "old-town", name: "Old Town" };

describe("teams page", () => {
  it("groups the current clubs by division, then the former clubs", () => {
    const current = {
      teams: [a!, b!, c!, d!],
      divisions: [
        { division: 1, name: "Division One", teams: ids([a!, b!]) },
        { division: 2, name: "Division Two", teams: ids([c!, d!]) },
      ],
    };
    const groups = teamGroups([...mockTeams.slice(0, 4), e], current, "The Founders League", ["The Original League"]);
    expect(groups.map((g) => [g.key, g.title, g.teams.length])).toEqual([
      ["division-1", "Division One", 2],
      ["division-2", "Division Two", 2],
      ["former", "Former clubs", 1],
    ]);
    expect(groups[2]!.teams[0]!.id).toBe(e.id);
    expect(groups[2]!.note).toMatch(/^They played in The Original League/);
  });

  it("keeps one group for an undivided season, and no former section when there are none", () => {
    const groups = teamGroups([a!, b!], { teams: [a!, b!] }, "The League", []);
    expect(groups.map((g) => [g.key, g.title, g.teams.length])).toEqual([["league", "The League", 2]]);
  });

  it("marks the current filter", () => {
    const router = createMemoryRouter([
      {
        path: "/",
        element: (
          <FilterTabs
            label="Show clubs"
            options={[
              { label: "All", to: "/teams", active: false },
              { label: "Division Two (10)", to: "/teams?show=division-2", active: true },
            ]}
          />
        ),
      },
    ]);
    render(<RouterProvider router={router} />);
    const nav = screen.getByRole("navigation", { name: "Show clubs" });
    expect(nav.querySelector('[aria-current="page"]')!.textContent).toBe("Division Two (10)");
  });
});
