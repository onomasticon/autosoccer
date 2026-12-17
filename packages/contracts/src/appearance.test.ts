import { describe, expect, it } from "vitest";
import {
  APPEARANCE_VERSION,
  appearanceDistance,
  assignAppearances,
  BODIES,
  canonicalJson,
  FACIAL_HAIR,
  generateAppearance,
  HAIRSTYLES,
  LEAGUE_MIN_DISTANCE,
  lookAlike,
  PlayerAppearance,
  RenderSpec,
  SQUAD_MIN_DISTANCE,
} from "./appearance.ts";

const league = (teams: number, perTeam = 7) =>
  Array.from({ length: teams * perTeam }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    teamId: `team-${i % teams}`,
  }));

describe("generateAppearance", () => {
  it("is deterministic and valid", () => {
    const a = generateAppearance("player-1");
    expect(generateAppearance("player-1")).toEqual(a);
    expect(PlayerAppearance.parse(a)).toEqual(a);
    expect(a.version).toBe(APPEARANCE_VERSION);
    expect(generateAppearance("player-2")).not.toEqual(a);
  });

  it("honours the body and only picks parts made for it", () => {
    const femaleOnly = new Set(HAIRSTYLES.filter((h) => !("male" in h.weight)).map((h) => h.id));
    const maleOnly = new Set(HAIRSTYLES.filter((h) => !("female" in h.weight)).map((h) => h.id));
    const femaleFacial = new Set(FACIAL_HAIR.filter((f) => "female" in f.weight).map((f) => f.id));
    for (let i = 0; i < 500; i++) {
      const m = generateAppearance(`m${i}`, { body: "male" });
      const f = generateAppearance(`f${i}`, { body: "female" });
      expect(m.body).toBe("male");
      expect(f.body).toBe("female");
      expect(femaleOnly.has(m.hair.style)).toBe(false);
      expect(maleOnly.has(f.hair.style)).toBe(false);
      expect(femaleFacial.has(f.facialHair)).toBe(true);
    }
  });

  it("mixes both bodies when none is given", () => {
    const n = Array.from({ length: 1000 }, (_, i) => generateAppearance(`x${i}`).body);
    for (const b of BODIES) expect(n.filter((x) => x === b).length).toBeGreaterThan(400);
  });

  it("spreads across the catalogues", () => {
    const all = Array.from({ length: 2000 }, (_, i) => generateAppearance(`s${i}`));
    expect(new Set(all.map((a) => a.skin)).size).toBe(8);
    expect(new Set(all.map((a) => a.hair.style)).size).toBe(HAIRSTYLES.length);
    expect(new Set(all.map((a) => a.hair.color)).size).toBeGreaterThanOrEqual(10);
    const shaved = all.filter((a) => a.hair.style === "shaved");
    expect(shaved.every((a) => !["pink", "violet", "blue", "green", "platinum"].includes(a.hair.color))).toBe(true);
  });
});

describe("appearanceDistance", () => {
  it("is zero for the same appearance, symmetric and bounded", () => {
    const a = generateAppearance("a");
    const b = generateAppearance("b");
    expect(appearanceDistance(a, a)).toBe(0);
    expect(appearanceDistance(a, b)).toBeCloseTo(appearanceDistance(b, a), 12);
    expect(appearanceDistance(a, b)).toBeGreaterThan(0);
    expect(appearanceDistance(a, b)).toBeLessThanOrEqual(1);
  });

  it("weighs a haircut change above a small face tweak", () => {
    const a = generateAppearance("base", { body: "male" });
    const haircut = { ...a, hair: { ...a.hair, style: a.hair.style === "fade" ? "afro" : "fade" } } as PlayerAppearance;
    const tweak = { ...a, face: { ...a.face, noseWidth: Math.min(1, a.face.noseWidth + 0.3) } };
    expect(appearanceDistance(a, haircut)).toBeGreaterThan(appearanceDistance(a, tweak));
    expect(lookAlike(a, tweak)).toBe(true);
    expect(lookAlike(a, haircut)).toBe(false);
  });
});

describe("assignAppearances", () => {
  it("keeps every squad and the whole league distinct", () => {
    const players = league(40); // 280 players: well past a two-division league
    const res = assignAppearances(players);
    expect(res.size).toBe(players.length);
    const placed = players.map((p) => ({ ...p, a: res.get(p.id)!.appearance }));
    for (const r of res.values()) expect(r.clean).toBe(true);
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++) {
        const [p, q] = [placed[i]!, placed[j]!];
        const d = appearanceDistance(p.a, q.a);
        expect(lookAlike(p.a, q.a)).toBe(false);
        expect(d).toBeGreaterThanOrEqual(p.teamId === q.teamId ? SQUAD_MIN_DISTANCE : LEAGUE_MIN_DISTANCE);
      }
  });

  it("is deterministic whatever order players arrive in", () => {
    const players = league(4);
    const a = assignAppearances(players);
    const b = assignAppearances([...players].reverse());
    for (const p of players) expect(b.get(p.id)).toEqual(a.get(p.id));
  });

  it("never changes existing appearances and keeps newcomers clear of them", () => {
    const first = league(4);
    const assigned = assignAppearances(first);
    const existing = first.map((p) => ({ ...p, appearance: assigned.get(p.id)!.appearance }));
    const newcomer = { id: "ffffffff-0000-4000-8000-000000000000", teamId: "team-0" };
    const res = assignAppearances([newcomer], existing);
    expect(res.size).toBe(1);
    const a = res.get(newcomer.id)!.appearance;
    for (const q of existing)
      expect(appearanceDistance(a, q.appearance)).toBeGreaterThanOrEqual(
        q.teamId === newcomer.teamId ? SQUAD_MIN_DISTANCE : LEAGUE_MIN_DISTANCE,
      );
  });

  it("flags a player it could not make distinct instead of failing", () => {
    // One fixed body and a crowded squad of clones: the assigner keeps the most distinct candidate.
    const clone = generateAppearance("clone", { body: "male" });
    const existing = Array.from({ length: 400 }, (_, i) => ({
      id: `e${i}`,
      teamId: "t",
      appearance: generateAppearance(`crowd${i}`, { body: "male" }),
    }));
    const res = assignAppearances(
      [{ id: "late", teamId: "t", body: "male" }],
      [...existing, { id: "c", teamId: "t", appearance: clone }],
    );
    const r = res.get("late")!;
    expect(r.clean).toBe(false);
    expect(r.attempt).toBeGreaterThanOrEqual(0);
  });
});

describe("RenderSpec", () => {
  it("validates a spec and hashes it independently of key order", () => {
    const spec = RenderSpec.parse({
      assetPack: "0.1.0",
      appearance: generateAppearance("p"),
      kit: { shirt: "#3B6FE0", shorts: "#FFFFFF", socks: "#3B6FE0", trim: "#FFFFFF", pattern: "plain" },
      shirtNumber: 10,
      pose: "arms-crossed",
      shot: "card",
    });
    expect(spec.background).toBe("transparent");
    const reordered = Object.fromEntries(Object.entries(spec).reverse());
    expect(canonicalJson(reordered)).toBe(canonicalJson(spec));
  });
});
