import { describe, expect, it } from "vitest";
import { mockTeams } from "../lib/mocks";
import { raceSentence, topOfTable } from "./TitleRace";

const [a, b, c, d] = mockTeams;
const e = { ...a!, id: "e", slug: "fifth", name: "Fifth Club" };
const row = (team: (typeof mockTeams)[number], points: number) => ({ team, points });

describe("the title race line", () => {
  it("crowns the club that clinched a completed season", () => {
    expect(raceSentence({ roundsLeft: 0, contenders: [a!], clinched: a! }, 18, true)).toBe(`${a!.name} are champions.`);
  });

  it("crowns nobody in a season that ended early, though no fixtures are left", () => {
    const race = { roundsLeft: 0, contenders: [a!], clinched: a! };
    expect(raceSentence(race, 2, false, { afterRound: 2, plannedRounds: 18 })).toBe(
      "The season ended early after round 2 of 18, with no champion.",
    );
  });

  it("describes the top of the table when too many clubs are still alive to list", () => {
    const open = { roundsLeft: 29, contenders: [a!, b!, c!, d!, e!], clinched: null };
    const rows = [row(a!, 22), row(b!, 22), row(c!, 21), row(d!, 17), row(e!, 15)];
    expect(raceSentence(open, 9, false, undefined, undefined, rows)).toBe(
      `Level at the top: ${a!.name} and ${b!.name} on 22 points, ${c!.name} 1 point back, with 29 rounds left.`,
    );
  });

  it("names a clear leader and the chasers within one win", () => {
    expect(topOfTable([row(a!, 20), row(b!, 18), row(c!, 17), row(d!, 16)])).toBe(
      `${a!.name} lead on 20 points, ${b!.name} 2 points back and ${c!.name} 3 points back`,
    );
    expect(topOfTable([row(a!, 25), row(b!, 19)])).toBe(`${a!.name} lead by 6 points from ${b!.name}`);
    expect(topOfTable([row(a!, 9), row(b!, 9), row(c!, 9), row(d!, 9)])).toBe("4 clubs level on 9 points");
  });

  it("still lists a race of a few clubs by name", () => {
    const race = { roundsLeft: 2, contenders: [a!, b!, c!], clinched: null };
    expect(raceSentence(race, 16, false, undefined, undefined, [row(a!, 30), row(b!, 28), row(c!, 25)])).toBe(
      `3 clubs can still win the title (${a!.name}, ${b!.name} and ${c!.name}), with 2 rounds left.`,
    );
  });
});
