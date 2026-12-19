/** Data shapes of the authored character kit (assets/<body>/{config,controls,modules}.json, assets/Kits.json). */

export const BODIES = ["male", "female"] as const;
export type Body = (typeof BODIES)[number];

export const ROLES = ["GK", "DEF", "MID", "FWD"] as const;
export type Role = (typeof ROLES)[number];

export const BODY_KEYS = ["Height", "Build", "Shoulder width", "Muscularity"] as const;
export type BodyKey = (typeof BODY_KEYS)[number];

export type Weights = Record<string, number>;

/** Integer selections, named as the kit's Blender custom properties. Colour ids start at 1; 0 means "inherit". */
export interface Properties {
  "Hair style": number;
  "Skin tone": number;
  "Hair colour": number;
  "Brow colour": number;
  "Facial hair": number;
  "Beard colour": number;
  Height: number;
  Build: number;
  "Shoulder width": number;
  Muscularity: number;
}

export interface RuntimeBody {
  rootScale: number;
  armLocalYDelta: number;
  weights: Weights;
}

/** One generated (or edited) player, in the reference generator's row format. */
export interface Row {
  seed: string;
  role: Role;
  shape: string;
  features: string;
  hairStyle: string;
  hairColour: string;
  facialHair: string;
  expression: string;
  intensity: number;
  bodyPreset: string;
  properties: Properties;
  weights: Weights;
  runtimeBody: RuntimeBody;
}

export interface SquadRow extends Row {
  slot: number;
}

export interface Config {
  roles: Role[];
  jitter: number;
  options: {
    shape: string[];
    features: string[];
    style: string[];
    beard: string[];
    natural: string[];
    dye: string[];
    mood: string[];
    build: string[];
    skin: unknown[];
    [field: string]: unknown[];
  };
  weights: Record<string, number[]>;
  buildByRole: Record<Role, number[]>;
  bodies: Record<string, Record<BodyKey, number>>;
  colours: string[];
  pairs: Record<Exclude<BodyKey, "Height">, [string, string]>;
  shapeWeights: Weights[];
  featureWeights: Weights[];
  armOffset?: number;
}

export interface FacialControl {
  id: string;
  label: string;
  negativeLabel: string;
  positiveLabel: string;
  negativeTarget: string;
  positiveTarget: string;
  range: [number, number];
  default: number;
  negativeScale: number;
  positiveScale: number;
}

export type Linear = [number, number, number];

export interface Controls {
  faceShapes: { id: string; label: string; weights: Weights }[];
  facialControls: FacialControl[];
  facialFeatures: { id: string; label: string; controls: Record<string, number>; weights: Weights }[];
  expressions: { id: string; label: string; weights: Weights }[];
  skinTones: { index: number; undertone: string; srgb: string; AS_Skin: Linear }[];
  hairColours: {
    index: number;
    label: string;
    category: string;
    srgb: string;
    browSrgb: string;
    AS_Hair: Linear;
    AS_Brows: Linear;
    AS_Clipped: Linear;
    AS_Shadow: Linear;
  }[];
  bodyPresets: Record<string, { properties: Record<BodyKey, number>; runtimeBody: RuntimeBody }>;
  [key: string]: unknown;
}

export interface Modules {
  Hair: (string | null)[];
  Beard: (string | null)[];
}

export const PATTERNS = ["Solid", "Stripes", "Hoops", "Halves", "Sash", "Chevron", "Checks", "Pinstripes"] as const;
export type Pattern = (typeof PATTERNS)[number];
export const COLLARS = ["V", "Crew", "Plain"] as const;
export type Collar = (typeof COLLARS)[number];

/**
 * A kit recipe, as a row of assets/Kits.json: pattern, collar, role, number, then six sRGB hex colours
 * (primary, secondary, trim, shorts, socks, number ink), without '#'. Keeper gloves take the trim colour.
 */
export type KitPreset = [
  Pattern,
  Collar,
  "Outfield" | "Goalkeeper",
  number,
  string,
  string,
  string,
  string,
  string,
  string,
];
