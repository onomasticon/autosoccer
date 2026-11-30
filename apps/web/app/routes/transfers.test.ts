import type { SeasonMarketResponse, TransferWindowResponse } from "@autosoccer/contracts";
import { describe, expect, it } from "vitest";
import { mockTeams } from "../lib/mocks";
import { bidsInDivision, inDivision } from "./transfers";

const [a, b, c] = mockTeams;
const player = (id: string) => ({ id, slug: id, name: id, position: "FW" });
const market = {
  contract: "market/1",
  season: { slug: "s2", name: "Season 2" },
  rule: "transfer/2",
  windows: [],
  moves: [
    { type: "signed", player: player("p1"), team: a },
    { type: "released", player: player("p2"), team: c },
  ],
  auctions: [
    { round: 3, player: player("p3"), seller: c, buyer: a, amount: 1, bidders: 1 },
    { round: 4, player: player("p4"), seller: c, buyer: null, amount: null, bidders: 0 },
  ],
} as unknown as SeasonMarketResponse;

describe("transfers by division", () => {
  it("keeps the moves of the division's clubs, and auctions they sold or bought in", () => {
    const one = inDivision(market, [a!.id, b!.id]);
    expect(one.moves.map((m) => m.player.id)).toEqual(["p1"]);
    expect(one.auctions.map((x) => x.player.id)).toEqual(["p3"]);
    const two = inDivision(market, [c!.id]);
    expect(two.moves.map((m) => m.player.id)).toEqual(["p2"]);
    expect(two.auctions.map((x) => x.player.id)).toEqual(["p3", "p4"]);
  });
});

describe("transfer fees by division", () => {
  it("keeps the bids a division's club made or received", () => {
    const window = {
      bids: [
        { id: "b1", seller: c, buyer: a },
        { id: "b2", seller: c, buyer: c },
        { id: "b3", seller: b, buyer: c },
      ],
      listings: [],
    } as unknown as TransferWindowResponse;
    expect(bidsInDivision(window, [a!.id]).bids.map((x) => x.id)).toEqual(["b1"]);
    expect(bidsInDivision(window, [b!.id]).bids.map((x) => x.id)).toEqual(["b3"]);
  });
});
