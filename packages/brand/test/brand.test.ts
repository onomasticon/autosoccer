import { describe, expect, it } from "vitest";
import {
  type BrandSpec2,
  collisions,
  fromCrest1,
  hash,
  MOTIFS,
  renderCrest,
  renderKit,
  SAMPLE_CLUBS,
  validateBrand,
} from "../src/index.ts";

const all = (b: BrandSpec2) => ["full", "mark", "mono", "avatar"].map((v) => renderCrest(b, { variant: v as never }));

describe("brand/2 crests", () => {
  it("renders every sample club in every variant, deterministically", () => {
    const first = SAMPLE_CLUBS.flatMap(all).join("");
    expect(SAMPLE_CLUBS.flatMap(all).join("")).toBe(first);
    // A pinned hash: any change to rendered output must be a deliberate renderer version bump.
    expect(hash(first)).toMatchSnapshot();
  });

  it("produces safe SVG: no scripts, event handlers, external references or raw spec text", () => {
    const evil: BrandSpec2 = { ...SAMPLE_CLUBS[0]!, name: `<script>alert(1)</script>" onload="x` };
    for (const svg of [...all(evil), renderKit(evil.kits.home, evil.name)]) {
      // The name only appears escaped, inside the accessible label; nothing else carries spec text.
      const label = svg.match(/aria-label="([^"]*)"/)![1]!;
      expect(label).not.toMatch(/[<>"]/);
      const rest = svg.replace(/aria-label="[^"]*"/, "");
      expect(rest).not.toMatch(/<script|on[a-z]+=|javascript:|href=|<image|<foreignObject|<text/i);
    }
  });

  it("validates the samples cleanly and every motif in the library is well formed", () => {
    for (const b of SAMPLE_CLUBS) expect(validateBrand(b).findings.filter((f) => f.level === "error")).toEqual([]);
    const ids = new Set<string>();
    for (const m of MOTIFS) {
      expect(m.id).toMatch(/^[a-z0-9-]{2,32}$/);
      expect(ids.has(m.id)).toBe(false);
      ids.add(m.id);
      expect(m.description.length).toBeGreaterThan(10);
      for (const l of m.layers) expect(l.d).toMatch(/^[MLHVCQTAZ0-9.\s-]+$/i);
    }
  });

  it("rejects malformed specs and clashing kits with plain-language messages", () => {
    expect(validateBrand({ version: "brand/2" }).ok).toBe(false);
    const bad = { ...SAMPLE_CLUBS[0]!, initials: "toolong" };
    expect(validateBrand(bad).findings[0]!.message).toMatch(/initials/);
    const clash = { ...SAMPLE_CLUBS[0]!, kits: { home: SAMPLE_CLUBS[0]!.kits.home, away: SAMPLE_CLUBS[0]!.kits.home } };
    expect(validateBrand(clash)).toMatchObject({ ok: false, findings: [expect.objectContaining({ code: "kits" })] });
    const unknown = { ...SAMPLE_CLUBS[0]!, crest: { ...SAMPLE_CLUBS[0]!.crest, motif: "unicorn" } };
    expect(validateBrand(unknown).ok).toBe(false);
  });

  it("long names never overflow: lettering shrinks to fit, or the crest falls back to initials", () => {
    const long: BrandSpec2 = { ...SAMPLE_CLUBS[2]!, wordmark: "WWWWWWWWWWWW" };
    expect(validateBrand(long).findings.map((f) => f.code)).toContain("wordmark-long");
    expect(() => renderCrest(long)).not.toThrow();
  });

  it("flags a duplicate identity, but lets clubs share a colour", () => {
    const [a, b] = SAMPLE_CLUBS;
    const copy = { ...a!, name: "Copy FC" };
    expect(collisions(copy, [{ name: a!.name, brand: a! }]).map((f) => f.code)).toContain("duplicate");
    const sharesRed = { ...b!, colors: { ...b!.colors, primary: a!.colors.primary } };
    expect(collisions(sharesRed, [{ name: a!.name, brand: a! }]).filter((f) => f.level === "error")).toEqual([]);
  });

  it("maps a founded club's crest/1 choice without inventing anything", () => {
    const b = fromCrest1({
      name: "Vesper Bay",
      colors: { primary: "#123456", secondary: "#FFCC00" },
      crest: { shape: "circle", glyph: "VB", pattern: "wave" },
    });
    expect(b.crest).toMatchObject({ silhouette: "roundel", motif: null, pattern: "waves", composition: "monogram" });
    expect(b.initials).toBe("VB");
    expect(validateBrand(b).ok).toBe(true);
  });
});

import { CREST_COMPOSITIONS } from "@autosoccer/contracts";
import { COMPOSITIONS as BRAND_COMPOSITIONS, fromCrest1 as legacy } from "../src/index.ts";

describe("founder catalogue", () => {
  it("offers founders exactly the compositions the renderer draws", () => {
    expect([...CREST_COMPOSITIONS]).toEqual([...BRAND_COMPOSITIONS]);
  });
  it("keeps a founder's motif and composition, and defaults sensibly", () => {
    const base = { name: "Quarry Lane", colors: { primary: "#1D4E89", secondary: "#F4A261" } };
    expect(legacy({ ...base, crest: { shape: "shield", glyph: "QL" } }).crest).toMatchObject({
      motif: null,
      composition: "monogram",
    });
    expect(legacy({ ...base, crest: { shape: "shield", glyph: "QL", motif: "fox" } }).crest).toMatchObject({
      motif: "fox",
      composition: "emblem",
    });
    expect(
      legacy({ ...base, crest: { shape: "shield", glyph: "QL", motif: "fox", composition: "split" } }).crest
        .composition,
    ).toBe("split");
  });
});
