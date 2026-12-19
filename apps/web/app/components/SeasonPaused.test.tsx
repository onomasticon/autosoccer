// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SeasonPaused } from "./SeasonPaused";

afterEach(cleanup);

describe("a paused season", () => {
  it("says why and since when, and what happens to kick-off times", () => {
    render(
      <SeasonPaused
        season={{ name: "Season 2", paused: { since: "2027-05-01T10:00:00Z", reason: "Model provider outage" } }}
      />,
    );
    const el = screen.getByTestId("season-paused");
    expect(el.textContent).toContain("Season 2 is paused by the league, since");
    expect(el.textContent).toContain("Reason: Model provider outage");
    expect(el.textContent).toMatch(/moves later by the time it was paused/);
  });
  it("shows nothing for a running season", () => {
    const { container } = render(<SeasonPaused season={{ name: "Season 2", paused: null }} />);
    expect(container.textContent).toBe("");
  });
});
