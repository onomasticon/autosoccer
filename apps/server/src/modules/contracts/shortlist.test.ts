import { describe, expect, it } from "vitest";
import { startWish } from "./decisions.ts";
import { FREE_AGENT_SHORTLIST, minWage, shortlist, termsOf, yearsFor } from "./service.ts";

const pool = ["GK", "DF", "MF", "FW"].flatMap((position) =>
  Array.from({ length: 60 }, (_, i) => ({
    id: `${position}-${String(i).padStart(2, "0")}`,
    position,
    overall: 40 + i,
  })),
);

describe("the free-agent shortlist", () => {
  it("shows every club the best at each position and the cheapest of the rest, not the whole pool", () => {
    const list = shortlist(pool, 38);
    const per = FREE_AGENT_SHORTLIST.bestPerPosition + FREE_AGENT_SHORTLIST.cheapestPerPosition;
    expect(list).toHaveLength(4 * per);
    for (const pos of ["GK", "DF", "MF", "FW"]) {
      const at = list.filter((p) => p.position === pos).map((p) => p.overall);
      // The ten best (99 down to 90), then the five cheapest of the rest (the lowest ratings).
      expect(at.slice(0, 10)).toEqual([99, 98, 97, 96, 95, 94, 93, 92, 91, 90]);
      expect(at.slice(10)).toEqual([40, 41, 42, 43, 44]);
    }
    expect(minWage(40, 38)).toBeLessThan(minWage(99, 38));
  });

  it("is the same list whatever order the pool comes in", () => {
    expect(shortlist([...pool].reverse(), 38)).toEqual(shortlist(pool, 38));
  });

  it("shows a small pool in full", () => {
    expect(shortlist(pool.slice(0, 7), 38)).toHaveLength(7);
  });
});

describe("termsOf: a pool player's own preferences, until their first contract (#96)", () => {
  const s = { rounds: 18, number: 1 };
  it("uses the stored preferences while there are any", () => {
    const prefs = { minWage: 450_000, years: 2, playingTime: 0.8 };
    expect(termsOf({ overall: 59, born_season: -24, preferences: prefs }, s)).toEqual({
      ...prefs,
      source: "preferences",
    });
  });
  it("falls back to free agency's rating-derived terms", () => {
    expect(termsOf({ overall: 59, born_season: -24, preferences: null }, s)).toEqual({
      minWage: minWage(59, 18),
      years: yearsFor(25),
      playingTime: 0.5,
      source: "rating",
    });
  });
  it("tells managers how much a player wants to start, in words", () => {
    expect([0.1, 0.5, 0.9, undefined].map(startWish)).toEqual(["open", "prefers", "must", "open"]);
  });
});
