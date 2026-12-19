/**
 * The versioned character record: what a game stores per player.
 *
 * - identity: immutable. The persistent player id seeds generation; body and the generated row are cached at
 *   creation, so a later change of role (which would change the generated build) never changes the player.
 * - overrides: explicit manual edits on top of the generated row, so regeneration plus overrides always
 *   reproduces the same player.
 * - assignment: what changes over a career: lineup role, club, uniform, shirt number, transient expression.
 *
 * resolveRow() turns a record into the reference row format that the assembler and the viewer consume.
 */
import { z } from "zod";
import { DATA, KITS } from "./data.ts";
import { createGenerator, runtimeScale, SEED_NAMESPACE } from "./generator.ts";
import {
  BODIES,
  BODY_KEYS,
  type Body,
  type BodyKey,
  COLLARS,
  type KitPreset,
  PATTERNS,
  type Properties,
  ROLES,
  type Role,
  type Row,
  type Weights,
} from "./types.ts";

export const RECORD_VERSION = 1;

const generators = { male: createGenerator(DATA.male.config), female: createGenerator(DATA.female.config) };
export const generator = (body: Body) => generators[body];

const Hex = z.string().regex(/^[0-9A-Fa-f]{6}$/);
export const KitRecipe = z.tuple([
  z.enum(PATTERNS),
  z.enum(COLLARS),
  z.enum(["Outfield", "Goalkeeper"]),
  z.number().int().min(0).max(99),
  Hex,
  Hex,
  Hex,
  Hex,
  Hex,
  Hex,
]);

/** A supplied preset by index, or a custom recipe (kept with the record so the atlas can be repainted). */
export const KitChoice = z.union([
  z
    .object({
      preset: z
        .number()
        .int()
        .min(0)
        .max(KITS.length - 1),
    })
    .strict(),
  z.object({ custom: KitRecipe, name: z.string().max(80).optional() }).strict(),
]);
export type KitChoice = z.infer<typeof KitChoice>;

const Signed = z.number().min(-1).max(1);
const Selection = z.number().int().min(0);

export const Overrides = z
  .object({
    /** Index into the face shapes (0 is Oval). */
    shape: Selection.optional(),
    /** Index into the feature presets; cleared by manual controls. */
    features: Selection.optional(),
    /** Manual signed facial controls by control id, −1…1. When present they replace the feature preset. */
    controls: z.record(z.string(), Signed).optional(),
    properties: z
      .object({
        "Hair style": Selection.optional(),
        "Skin tone": Selection.optional(),
        "Hair colour": Selection.optional(),
        "Brow colour": Selection.optional(),
        "Facial hair": Selection.optional(),
        "Beard colour": Selection.optional(),
        Height: Signed.optional(),
        Build: Signed.optional(),
        "Shoulder width": Signed.optional(),
        Muscularity: Signed.optional(),
      })
      .strict()
      .optional(),
    /** The body preset last applied by name, kept for its label. */
    bodyPreset: z.string().max(40).optional(),
  })
  .strict();
export type Overrides = z.infer<typeof Overrides>;

const RowSchema = z.custom<Row>((v) => typeof v === "object" && v !== null && typeof (v as Row).seed === "string");

export const CharacterRecord = z
  .object({
    version: z.literal(RECORD_VERSION),
    identity: z
      .object({
        playerId: z.string().min(1).max(200),
        body: z.enum(BODIES),
        namespace: z.literal(SEED_NAMESPACE),
        /** The role the build was generated for. */
        generatedRole: z.enum(ROLES),
        generated: RowSchema,
      })
      .strict(),
    overrides: Overrides,
    assignment: z
      .object({
        role: z.enum(ROLES),
        club: z.string().max(80).optional(),
        kit: KitChoice,
        number: z.number().int().min(0).max(99),
        /** Transient: a render's or a moment's expression, by controls.json expression id. */
        expression: z
          .object({ id: z.string(), intensity: z.number().min(0).max(1) })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict();
export type CharacterRecord = z.infer<typeof CharacterRecord>;

export function kitPreset(choice: KitChoice): KitPreset {
  if ("preset" in choice) return KITS[choice.preset]![1];
  return choice.custom as KitPreset;
}

export function kitName(choice: KitChoice): string {
  return "preset" in choice ? KITS[choice.preset]![0] : (choice.name ?? "Custom kit");
}

/** The default kit for a role: Harbour home for outfield players, Harbour keeper for goalkeepers. */
export function defaultKit(role: Role): KitChoice {
  return { preset: role === "GK" ? 2 : 0 };
}

export function createRecord(
  playerId: string,
  body: Body,
  role: Role = "MID",
  assignment: Partial<CharacterRecord["assignment"]> = {},
): CharacterRecord {
  const generated = generator(body).player(playerId, role);
  const kit = assignment.kit ?? defaultKit(role);
  return {
    version: RECORD_VERSION,
    identity: { playerId, body, namespace: SEED_NAMESPACE, generatedRole: role, generated },
    overrides: {},
    assignment: { role, kit, number: assignment.number ?? kitPreset(kit)[3], ...assignment },
  };
}

/** Validate an imported record, and check that its cached generated row is what its id generates. */
export function parseRecord(json: unknown): CharacterRecord {
  const rec = CharacterRecord.parse(json);
  const { playerId, body, generatedRole, generated } = rec.identity;
  const fresh = generator(body).player(playerId, generatedRole);
  if (JSON.stringify(fresh) !== JSON.stringify(generated))
    throw new Error("The record's generated appearance does not match its player id: it was made by another generator");
  resolveRow(rec); // range-checks the overrides against this body's options
  return rec;
}

const group = (w: Weights, test: (k: string) => boolean) =>
  Object.fromEntries(Object.entries(w).filter(([k]) => test(k)));
const isShape = (k: string) => k.startsWith("FaceShape_");
const isFeature = (k: string) => k.startsWith("Feature_") || k.startsWith("Features_");
const isExpr = (k: string) => k.startsWith("Expr_");

/** Feature weights from manual signed controls: the named pair's negative or positive target at |value|. */
export function controlWeights(body: Body, controls: Record<string, number>): Weights {
  const out: Weights = {};
  for (const c of DATA[body].controls.facialControls) {
    const v = controls[c.id] ?? 0;
    if (!v) continue;
    out[v < 0 ? c.negativeTarget : c.positiveTarget] = +(
      Math.abs(v) * (v < 0 ? c.negativeScale : c.positiveScale)
    ).toFixed(4);
  }
  return out;
}

/** The control values a feature preset stands for (for seeding manual sliders). */
export function presetControls(body: Body, features: number): Record<string, number> {
  return { ...(DATA[body].controls.facialFeatures[features]?.controls ?? {}) };
}

export function bodyWeights(body: Body, props: Pick<Properties, BodyKey>): Weights {
  const { pairs } = DATA[body].config;
  const out: Weights = {};
  for (const key of BODY_KEYS) {
    if (key === "Height") continue;
    const v = Math.round(props[key] * 100);
    if (v) out[pairs[key][Number(v > 0) as 0 | 1]] = Math.abs(v) / 100;
  }
  return out;
}

/** The row a record stands for: the cached generated row, the overrides, then the assignment. */
export function resolveRow(rec: CharacterRecord): Row {
  const { body, generated } = rec.identity;
  const { config, controls } = DATA[body];
  const o = rec.overrides;
  const row: Row = structuredClone(generated);
  row.role = rec.assignment.role;
  const props = { ...row.properties, ...(o.properties ?? {}) } as Properties;
  const range = (key: keyof Properties, lo: number, hi: number) => {
    const v = props[key];
    if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${key} must be ${lo}–${hi}`);
  };
  range("Hair style", 0, DATA[body].modules.Hair.length - 1);
  range("Facial hair", 0, DATA[body].modules.Beard.length - 1);
  range("Skin tone", 1, controls.skinTones.length);
  range("Hair colour", 1, controls.hairColours.length);
  range("Brow colour", 0, controls.hairColours.length);
  range("Beard colour", 0, controls.hairColours.length);
  row.properties = props;

  // Body: regenerated weights and rig scales only when a body slider was edited.
  const bodyEdited = BODY_KEYS.some((k) => o.properties?.[k] !== undefined);
  if (bodyEdited) {
    row.runtimeBody = {
      ...runtimeScale(config, props.Height, props["Shoulder width"]),
      weights: bodyWeights(body, props),
    };
    const preset = o.bodyPreset ? controls.bodyPresets[o.bodyPreset] : undefined;
    const same = preset && BODY_KEYS.every((k) => Math.abs(preset.properties[k] - props[k]) < 1e-9);
    row.bodyPreset = same ? o.bodyPreset! : "Custom";
  }

  // Face: one shape, one feature preset or manual controls, at most one expression. Groups are cleared first.
  let shape = group(row.weights, isShape);
  let features = group(row.weights, isFeature);
  let expr = group(row.weights, isExpr);
  if (o.shape !== undefined) {
    if (!config.shapeWeights[o.shape]) throw new Error("Unknown face shape");
    shape = { ...config.shapeWeights[o.shape] };
    row.shape = config.options.shape[o.shape]!;
  }
  if (o.controls) {
    for (const id of Object.keys(o.controls))
      if (!controls.facialControls.some((c) => c.id === id)) throw new Error(`Unknown facial control ${id}`);
    features = controlWeights(body, o.controls);
    row.features = "Custom";
  } else if (o.features !== undefined) {
    if (!config.featureWeights[o.features]) throw new Error("Unknown feature preset");
    features = { ...config.featureWeights[o.features] };
    row.features = config.options.features[o.features]!;
  }
  const e = rec.assignment.expression;
  if (e) {
    const def = controls.expressions.find((x) => x.id === e.id);
    if (!def) throw new Error(`Unknown expression ${e.id}`);
    const target = Object.keys(def.weights)[0];
    expr = target && e.intensity > 0 ? { [target]: +e.intensity.toFixed(2) } : {};
    row.expression = target && e.intensity > 0 ? def.label : "Neutral";
    row.intensity = target && e.intensity > 0 ? +e.intensity.toFixed(2) : 0;
  }
  row.weights = { ...shape, ...features, ...expr };

  // Labels follow the selections.
  row.hairStyle = config.options.style[props["Hair style"]]!;
  row.facialHair = config.options.beard[props["Facial hair"]]!;
  row.hairColour = config.colours[props["Hair colour"] - 1]!;
  return row;
}

/** The kit's CLI record format ({version, body, kit, kitName, row}) for tools built on the reference scripts. */
export function toHandoffRecord(rec: CharacterRecord) {
  const kit = rec.assignment.kit;
  return {
    version: 1,
    body: rec.identity.body,
    kit: "preset" in kit ? kit.preset : null,
    kitName: kitName(kit),
    row: resolveRow(rec),
  };
}
