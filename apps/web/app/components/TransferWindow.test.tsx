// @vitest-environment jsdom
import { TransferWindowResponse } from "@autosoccer/contracts";
import { cleanup, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { mockTeams } from "../lib/mocks";
import { TransferWindow } from "./TransferWindow";

afterEach(cleanup);

const [harbour, rovers, northgate] = mockTeams;
const moon = { id: "00000000-0000-4000-8000-000000000010", name: "Jae Moon", position: "FW" as const, overall: 74 };
const bid = (over: Record<string, unknown>) => ({
  id: "00000000-0000-4000-8000-000000000101",
  player: moon,
  seller: harbour,
  buyer: northgate,
  fee: 3_250_000,
  counterFee: null,
  agreedFee: null,
  buyerAnswer: null,
  wage: 117_000,
  status: "completed",
  buyerReason: "Jae Moon scored most of Harbour's goals last season.",
  sellerReason: "Ȼ3,250,000 is too good to refuse, and we have cover up front.",
  outcome: null,
  createdAt: "2026-11-26T10:00:00Z",
  settledAt: "2026-11-26T11:45:00Z",
  ...over,
});
const data = TransferWindowResponse.parse({
  contract: "transfer-window/1",
  window: {
    season: { slug: "season-2", name: "Season 2" },
    rule: "transfer/1",
    kind: "preseason",
    effectiveRound: 1,
    phase: "closed",
    opensAt: "2026-11-26T10:00:00Z",
    deadline: "2026-11-26T11:45:00Z",
    phaseEndsAt: "2026-11-26T11:45:00Z",
    closedAt: "2026-11-26T11:45:00Z",
  },
  listings: [],
  bids: [
    bid({}),
    bid({
      id: "00000000-0000-4000-8000-000000000102",
      buyer: rovers,
      fee: 2_750_000,
      status: "outbid",
      sellerReason: "We accepted a higher offer for Jae Moon.",
    }),
  ],
  rules: {
    maxListings: 2,
    maxBids: 2,
    minFee: 100_000,
    minSquad: 9,
    maxSquad: 18,
    goalkeepers: 1,
    closeBeforeKickoffMin: 15,
  },
});

function renderIn(ui: React.ReactNode) {
  const router = createMemoryRouter([{ path: "/", element: ui }]);
  return render(<RouterProvider router={router} />);
}

describe("TransferWindow", () => {
  it("shows each deal with both clubs' reasons and a career link, then the other bids", async () => {
    renderIn(<TransferWindow data={data} />);
    const deal = screen.getByTestId("transfer-deal");
    expect(within(deal).getByRole("link", { name: "Jae Moon" }).getAttribute("href")).toMatch(
      /^\/players\/.+\/jae-moon$/,
    );
    expect(within(deal).getByText("Ȼ3.25m")).toBeTruthy();
    expect(within(deal).getByText(/too good to refuse/)).toBeTruthy();
    const other = screen.getByTestId("transfer-bid");
    expect(other.textContent).toContain("Outbid");
    expect(other.textContent).toContain("Ȼ2.75m");
    const r = await axe.run(screen.getByTestId("transfer-window"));
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });

  it("before any window, says when the first one opens", () => {
    renderIn(<TransferWindow data={{ ...data, window: null, bids: [] }} />);
    expect(screen.getByTestId("transfer-window").textContent).toContain("No transfer window yet");
  });
});

describe("a transfer/2 fee window: refusals and counter-offers", () => {
  const fees = TransferWindowResponse.parse({
    ...data,
    window: { ...data.window, rule: "transfer/2" },
    rules: { ...data.rules, maxListings: 0 },
    bids: [
      bid({ fee: 1_000_000, counterFee: 1_500_000, agreedFee: 1_500_000, buyerAnswer: "Worth it for our attack." }),
      bid({
        id: "00000000-0000-4000-8000-000000000103",
        buyer: rovers,
        fee: 800_000,
        counterFee: 1_400_000,
        status: "withdrawn",
        sellerReason: "We would sell for Ȼ1.4m.",
        buyerAnswer: "Too much for a squad player.",
      }),
      bid({
        id: "00000000-0000-4000-8000-000000000104",
        buyer: rovers,
        fee: 5_000_000,
        status: "rejected",
        sellerReason: "Not for sale at any price.",
      }),
    ],
  });
  const view = () =>
    render(
      <RouterProvider
        router={createMemoryRouter([{ path: "/", element: <TransferWindow data={fees} /> }], { initialEntries: ["/"] })}
      />,
    );

  it("shows the agreed fee with the negotiation, and how each other bid ended", () => {
    view();
    const deal = screen.getByTestId("transfer-deal");
    expect(within(deal).getByText("Ȼ1.5m")).toBeTruthy();
    expect(within(deal).getByText(/bid Ȼ1m, countered at Ȼ1.5m/)).toBeTruthy();
    expect(within(deal).getByText(/accepted the counter/)).toBeTruthy();
    const others = screen.getAllByTestId("transfer-bid");
    expect(others[0]!.textContent).toMatch(/countered at Ȼ1.4m.*Too much for a squad player.*Bidder walked away/);
    expect(others[1]!.textContent).toMatch(/Not for sale at any price.*Refused/);
    expect(screen.getByText(/refuses outright/)).toBeTruthy();
  });
});

describe("a midseason fee window", () => {
  const mid = TransferWindowResponse.parse({
    ...data,
    window: {
      ...data.window,
      rule: "transfer/2",
      kind: "midseason",
      effectiveRound: 10,
      phase: "bidding",
      closedAt: null,
    },
    rules: { ...data.rules, maxListings: 0 },
    bids: [],
  });

  it("says when the second half kicks off and when signings play for their new club", () => {
    render(
      <RouterProvider
        router={createMemoryRouter([{ path: "/", element: <TransferWindow data={mid} /> }], { initialEntries: ["/"] })}
      />,
    );
    const text = screen.getByTestId("transfer-window").textContent;
    expect(text).toMatch(/Midseason, Season 2: Clubs are bidding/);
    expect(text).toMatch(/round 10 kicks off on time/);
    expect(text).toMatch(/play for their new club from round 10/);
    expect(text).toMatch(/now paid by his new club from round 10/);
  });
});
