import { describe, expect, it } from "vitest";
import { aboutArticle } from "./article";

describe("article disclaimer", () => {
  it("says when the piece was written, by kind", () => {
    expect(aboutArticle("match_report")).toMatch(/^This article was generated after the match from/);
    expect(aboutArticle("preview")).toMatch(/^This article was generated before kickoff from/);
    for (const k of ["news", "analysis", "column"] as const) {
      expect(aboutArticle(k)).toMatch(/^This article was generated from the league's official record/);
      expect(aboutArticle(k)).not.toMatch(/after the match|before kickoff/);
    }
  });
});
