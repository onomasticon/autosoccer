import type { ShowChapter, ShowCue } from "@autosoccer/contracts";
import { describe, expect, it } from "vitest";
import { chapterAt, clipTick, clock, nextClip, onScreen, scoreAt, speaking, startFrom } from "./timeline";

const team = (slug: string) => ({
  slug,
  name: slug,
  shortName: slug.slice(0, 3).toUpperCase(),
  colors: { primary: "#FF6B5B", secondary: "#FFFFFF" },
  crest: null,
});
const clip = {
  kind: "clip",
  id: "c1",
  at: 10,
  dur: 5,
  matchId: "m1",
  replayUrl: "/r/m1",
  fromTick: 100,
  toTick: 200,
  tickRate: 10,
  rate: 2,
  replay: false,
  home: team("home"),
  away: team("away"),
  goals: [
    { tick: 150, side: "home" },
    { tick: 300, side: "away" },
  ],
  label: "Goal",
} as unknown as Extract<ShowCue, { kind: "clip" }>;
const cues = [
  { kind: "card", id: "k1", at: 0, dur: 10, card: { type: "title", title: "Rewind", subtitle: "" } },
  clip,
  { kind: "speech", id: "s1", at: 11, dur: 3, speaker: "n", text: "Goal.", label: "commentary", audioUrl: null },
] as unknown as ShowCue[];
const chapters = [
  { id: "open", at: 0, title: "Opening", kind: "intro", teams: [] },
  { id: "m1", at: 10, title: "Home v Away", kind: "match", teams: ["home", "away"] },
] as unknown as ShowChapter[];

describe("show timeline", () => {
  it("knows what's on screen and who is speaking at any time", () => {
    expect(onScreen(cues, 5).card?.id).toBe("k1");
    expect(onScreen(cues, 12).clip?.id).toBe("c1");
    expect(speaking(cues, 12)?.id).toBe("s1");
    expect(speaking(cues, 14.5)).toBeNull();
  });
  it("maps programme time to replay ticks and the score at that tick", () => {
    expect(clipTick(clip, 10)).toBe(100);
    expect(clipTick(clip, 12)).toBe(140);
    expect(clipTick(clip, 99)).toBe(200);
    expect(scoreAt(clip, 140)).toEqual({ home: 0, away: 0 });
    expect(scoreAt(clip, 150)).toEqual({ home: 1, away: 0 });
  });
  it("finds chapters, the next clip, and start times from links", () => {
    expect(chapterAt(chapters, 12)?.id).toBe("m1");
    expect(nextClip(cues, 0)?.id).toBe("c1");
    expect(nextClip(cues, 16)).toBeNull();
    expect(startFrom(new URLSearchParams("t=1:30"), chapters)).toBe(90);
    expect(startFrom(new URLSearchParams("chapter=m1"), chapters)).toBe(10);
    expect(startFrom(new URLSearchParams("t=nope"), chapters)).toBe(0);
    expect(clock(75)).toBe("1:15");
  });
});
