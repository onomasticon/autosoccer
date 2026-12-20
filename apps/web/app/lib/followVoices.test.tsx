// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FollowToggle } from "../components/FollowToggle";
import { followsPost, MAX_PER_KIND, parseFollows, readFollows, toggleFollow, VOICES_KEY } from "./followVoices";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("follows for people, outlets and stories", () => {
  it("ignores malformed, other-version and non-slug values", () => {
    for (const bad of ["{", "null", '{"v":2,"person":["a"]}', '{"v":1,"person":"a"}'])
      expect(parseFollows(bad)).toEqual({ v: 1, person: [], outlet: [], story: [] });
    expect(parseFollows('{"v":1,"person":["ok-slug","Bad Slug","ok-slug",3],"story":["s-1"]}')).toEqual({
      v: 1,
      person: ["ok-slug"],
      outlet: [],
      story: ["s-1"],
    });
  });

  it("toggles, and keeps only the newest follows of a kind", () => {
    toggleFollow("outlet", "rrr-terrace-tv");
    expect(readFollows().outlet).toEqual(["rrr-terrace-tv"]);
    toggleFollow("outlet", "rrr-terrace-tv");
    expect(readFollows().outlet).toEqual([]);
    toggleFollow("story", "not a slug");
    expect(localStorage.getItem(VOICES_KEY)).toBe('{"v":1,"person":[],"outlet":[],"story":[]}');
    for (let i = 0; i < MAX_PER_KIND + 5; i++) toggleFollow("person", `p-${i}`);
    expect(readFollows().person).toHaveLength(MAX_PER_KIND);
    expect(readFollows().person[0]).toBe("p-5");
  });

  it("matches a post by its outlet, author, story or the followed club", () => {
    const f = { v: 1 as const, person: ["ade"], outlet: ["the-half-space"], story: ["ruiz"] };
    const post = (o: string, team: string | null, author: string | null, story: string | null) => ({
      outlet: { slug: o, team: team ? { slug: team } : null },
      author: author ? { slug: author } : null,
      story: story ? { slug: story } : null,
    });
    expect(followsPost(f, null, post("the-half-space", null, null, null))).toBe(true);
    expect(followsPost(f, null, post("x", null, "ade", null))).toBe(true);
    expect(followsPost(f, null, post("x", null, null, "ruiz"))).toBe(true);
    expect(followsPost(f, "red-rock-rovers", post("x", "red-rock-rovers", null, null))).toBe(true);
    expect(followsPost(f, "harbour-city", post("x", "red-rock-rovers", "bea", "other"))).toBe(false);
  });

  it("renders a toggle that says what it does and persists", () => {
    render(<FollowToggle kind="story" slug="ruiz-left-out" name="Red Rock Rovers leave out Max Ruiz" />);
    const b = screen.getByRole("button", { name: /Follow story Red Rock Rovers leave out Max Ruiz/ });
    expect(b.getAttribute("aria-pressed")).toBe("false");
    act(() => fireEvent.click(b));
    expect(screen.getByRole("button", { name: /Following/ }).getAttribute("aria-pressed")).toBe("true");
    expect(readFollows().story).toEqual(["ruiz-left-out"]);
  });
});
