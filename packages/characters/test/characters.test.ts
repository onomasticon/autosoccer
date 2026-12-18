import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// The kit's own reference implementation, kept verbatim for parity checks.
import * as reference from "../reference/assemble.mjs";
import {
  BODIES,
  type Body,
  type CharacterRecord,
  createRecord,
  DATA,
  generator,
  KITS,
  kitAtlas,
  parseRecord,
  ROLES,
  resolveRow,
  unpack,
} from "../src/index.ts";
import { ASSETS, assembleRecord, decode, encodeAtlas, readAsset } from "../src/node.ts";

const teams = (body: Body) => JSON.parse(readFileSync(join(ASSETS, body, "teams.json"), "utf8"));

describe("generator parity", () => {
  for (const body of BODIES) {
    it(`${body}: all fixture squads match the reference rows`, () => {
      let n = 0;
      for (const [seed, rows] of Object.entries(teams(body))) {
        expect(generator(body).squad(seed)).toEqual(rows);
        n += (rows as unknown[]).length;
      }
      expect(n).toBe(69);
    });
    it(`${body}: players are repeatable and match the reference generator`, () => {
      const ref = reference.setup(body);
      for (let i = 0; i < 60; i++)
        for (const role of ROLES) {
          const seed = `parity/${body}/${i}`;
          expect(generator(body).player(seed, role)).toEqual(ref.player(seed, role));
          expect(generator(body).player(seed, role)).toEqual(generator(body).player(seed, role));
        }
    });
  }
  it("female random generation never adds a beard", () => {
    for (let i = 0; i < 500; i++) expect(generator("female").player(`f/${i}`).properties["Facial hair"]).toBe(0);
  });
});

describe("GLB assembly", () => {
  for (const body of BODIES) {
    it(`${body}: byte-identical to the reference assembler across hair, beards and kits`, () => {
      for (let i = 0; i <= 10; i++) {
        const kit = i % 9;
        const role = KITS[kit]![1][2] === "Goalkeeper" ? "GK" : "MID";
        const rec = createRecord(`tests/${i}`, body, role, { kit: { preset: kit } });
        rec.overrides.properties = { "Hair style": i, "Facial hair": i % 10 };
        const row = resolveRow(rec);
        const refRow = reference.setup(body).player(`tests/${i}`, role);
        refRow.properties["Hair style"] = i;
        refRow.properties["Facial hair"] = i % 10;
        expect(row.properties).toEqual(refRow.properties);
        expect(row.weights).toEqual(refRow.weights);
        const ours = assembleRecord(rec);
        const theirs = new Uint8Array(reference.assemble(body, refRow, kit));
        expect(Buffer.from(ours).equals(Buffer.from(theirs))).toBe(true);
      }
    });
    it(`${body}: one skin, one mesh per part, every target weighted, no stale weights`, () => {
      const rec = createRecord("structure/1", body, "MID");
      for (const [hair, beard] of [
        [3, 2],
        [0, 0],
        [5, 0],
        [0, 7],
      ] as const) {
        rec.overrides.properties = { "Hair style": hair, "Facial hair": beard };
        rec.assignment.expression = hair ? { id: "happy", intensity: 0.8 } : { id: "neutral", intensity: 0 };
        const [g] = unpack(assembleRecord(rec));
        expect(g.skins).toHaveLength(1);
        expect(g.meshes).toHaveLength(1 + Number(hair > 0) + Number(beard > 0));
        const row = resolveRow(rec);
        for (const m of g.meshes) {
          const names: string[] = m.extras.targetNames;
          expect(m.weights).toEqual(names.map((k) => row.weights[k] ?? row.runtimeBody.weights[k] ?? 0));
          if (!hair)
            expect(names.filter((k) => k.startsWith("Expr_")).every((k) => m.weights[names.indexOf(k)] === 0)).toBe(
              true,
            );
        }
        expect(g.meshes[0].extras.targetNames).toHaveLength(44);
      }
    });
  }
  it("goalkeepers get the keeper body and gloves; kits must match the role", () => {
    const keeper = createRecord("harbour/01", "female", "GK");
    const [g] = unpack(assembleRecord(keeper));
    expect(g.materials.some((m: { name: string }) => m.name === "Keeper gloves")).toBe(true);
    keeper.assignment.kit = { preset: 0 };
    expect(() => assembleRecord(keeper)).toThrow(/role/);
  });
});

describe("kit atlas", () => {
  for (const body of BODIES)
    it(`${body}: the painter reproduces all nine supplied atlases`, () => {
      for (let k = 0; k < KITS.length; k++) {
        const want = decode(readAsset(body, `kit-${k}.png`));
        const got = kitAtlas(body, KITS[k]![1]);
        let diff = 0;
        let worst = 0;
        for (let p = 0; p < got.data.length; p++) {
          const d = Math.abs(got.data[p]! - want.data[p]!);
          if (d) diff++;
          worst = Math.max(worst, d);
        }
        expect(worst, `kit ${k}`).toBe(0);
        expect(diff, `kit ${k}`).toBe(0);
      }
    });
  it("paints custom numbers front, back and shorts", () => {
    const preset = KITS[8]![1];
    const nine = kitAtlas("female", preset, 99).data;
    const custom = kitAtlas("female", preset, 42).data;
    const changed = (y0: number, y1: number, x0: number, x1: number) => {
      let n = 0;
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) if (nine[(y * 1024 + x) * 4] !== custom[(y * 1024 + x) * 4]) n++;
      return n;
    };
    // Atlas rows are flipped: the shirt numbers sit near the top, the shorts number lower down; front left, back right.
    expect(changed(0, 1024, 0, 512)).toBeGreaterThan(500);
    expect(changed(0, 1024, 512, 1024)).toBeGreaterThan(500);
    expect(encodeAtlas("female", preset, 42).subarray(1, 4).toString()).toBe("80,78,71");
  });
});

describe("character records", () => {
  const round = (r: CharacterRecord) => parseRecord(JSON.parse(JSON.stringify(r)));

  it("a new record resolves to exactly the generated row", () => {
    const rec = createRecord("academy/101", "male", "MID");
    expect(resolveRow(rec)).toEqual(generator("male").player("academy/101", "MID"));
  });
  it("round-trips through JSON", () => {
    const rec = createRecord("harbour/01", "female", "GK");
    rec.overrides = {
      shape: 2,
      controls: { nose_width: -0.5, lip_fullness: 0.4 },
      properties: { "Hair style": 8, Height: 0.6 },
    };
    rec.assignment = {
      ...rec.assignment,
      club: "Harbour",
      number: 42,
      expression: { id: "confident", intensity: 0.6 },
    };
    expect(resolveRow(round(rec))).toEqual(resolveRow(rec));
  });
  it("a role change keeps the generated build", () => {
    const rec = createRecord("grove/05", "male", "DEF");
    const before = resolveRow(rec);
    rec.assignment.role = "FWD";
    const after = resolveRow(rec);
    expect(after.bodyPreset).toBe(before.bodyPreset);
    expect(after.runtimeBody).toEqual(before.runtimeBody);
    expect(after.role).toBe("FWD");
  });
  it("overrides replace whole weight groups and keep labels in sync", () => {
    const rec = createRecord("summit/09", "male", "MID");
    rec.overrides = { shape: 3, features: 4 };
    let row = resolveRow(rec);
    expect(row.shape).toBe("Oblong");
    expect(Object.keys(row.weights).filter((k) => k.startsWith("FaceShape_"))).toEqual(["FaceShape_04_Oblong"]);
    expect(row.features).toBe(DATA.male.config.options.features[4]);
    rec.overrides = { shape: 0, controls: { nose_width: 0.5 } };
    row = resolveRow(rec);
    expect(Object.keys(row.weights).filter((k) => k.startsWith("Feature"))).toEqual(["Feature_NoseWidth_Max"]);
    expect(row.features).toBe("Custom");
    rec.assignment.expression = { id: "happy", intensity: 0.7 };
    expect(resolveRow(rec).weights.Expr_Happy).toBe(0.7);
    rec.assignment.expression = { id: "neutral", intensity: 0 };
    row = resolveRow(rec);
    expect(Object.keys(row.weights).some((k) => k.startsWith("Expr_"))).toBe(false);
    expect(row.expression).toBe("Neutral");
  });
  it("body sliders recompute the rig scale and body weights", () => {
    const rec = createRecord("build/1", "female", "MID");
    rec.overrides.properties = { Height: 1, Build: -1, "Shoulder width": 1, Muscularity: 0 };
    const row = resolveRow(rec);
    expect(row.runtimeBody.rootScale).toBe(1.1);
    expect(row.runtimeBody.armLocalYDelta).toBeCloseTo(DATA.female.config.armOffset!, 6);
    expect(row.runtimeBody.weights).toEqual({ Body_Build_Min: 1, Body_ShoulderWidth_Max: 1 });
    expect(row.bodyPreset).toBe("Custom");
  });
  it("rejects records whose generated row does not match the id, and out-of-range values", () => {
    const rec = createRecord("tamper/1", "male", "MID");
    const bad = structuredClone(rec);
    bad.identity.generated.properties["Skin tone"] = 99;
    expect(() => round(bad)).toThrow(/does not match/);
    const range = structuredClone(rec);
    range.overrides.properties = { "Hair style": 11 };
    expect(() => round(range)).toThrow(/Hair style/);
    expect(() => parseRecord({ ...rec, extra: 1 })).toThrow();
  });
});
