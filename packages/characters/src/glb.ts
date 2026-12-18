/**
 * Single-rig GLB assembly: a port of the kit's reference src/assemble.mjs that runs in Node and in the browser.
 * It merges the base body (outfield or keeper) with at most one hair and one beard module into one glTF with
 * one skin, sets the player's morph weights, rig scale, shoulder offset and colours, and embeds the uniform
 * atlas. It is specific to these Blender exports (same rest rig, joint order and inverse binds in every file)
 * and checks those assumptions rather than being a general glTF merger.
 */
import { DATA, KITS } from "./data.ts";
import type { Body, KitPreset, Linear, Row } from "./types.ts";

// biome-ignore lint/suspicious/noExplicitAny: glTF JSON is handled structurally, as the reference does.
type Gltf = any;

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

function check(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function equalBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function unpack(raw: Uint8Array): [Gltf, Uint8Array] {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  check(fromUtf8.decode(raw.subarray(0, 4)) === "glTF", "Not a GLB file");
  check(dv.getUint32(8, true) === raw.length, "GLB length mismatch");
  const end = 20 + dv.getUint32(12, true);
  return [JSON.parse(fromUtf8.decode(raw.subarray(20, end))), raw.subarray(end + 8)];
}

export function pack(g: Gltf, bin: Uint8Array): Uint8Array {
  g.buffers[0].byteLength = bin.length;
  const j = utf8.encode(JSON.stringify(g));
  const pad = new Uint8Array(-j.length & 3).fill(32);
  const header = new Uint8Array(20);
  const chunk = new Uint8Array(8);
  const hv = new DataView(header.buffer);
  header.set(utf8.encode("glTF"), 0);
  hv.setUint32(4, 2, true);
  hv.setUint32(8, 28 + j.length + pad.length + bin.length, true);
  hv.setUint32(12, j.length + pad.length, true);
  header.set(utf8.encode("JSON"), 16);
  new DataView(chunk.buffer).setUint32(0, bin.length, true);
  chunk.set(utf8.encode("BIN"), 4);
  return concat([header, j, pad, chunk, bin]);
}

function bindBytes(g: Gltf, bin: Uint8Array) {
  const a = g.accessors[g.skins[0].inverseBindMatrices];
  const v = g.bufferViews[a.bufferView];
  const start = (v.byteOffset || 0) + (a.byteOffset || 0);
  return bin.subarray(start, start + a.count * 64);
}

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function merge(g: Gltf, bin: Uint8Array, m: Gltf, bytes: Uint8Array): Uint8Array {
  // Joint indices can be reused because every module is exported from the same rest rig.
  check(sameJson(m.skins[0].joints, g.skins[0].joints), "Module joints differ from the base rig");
  for (const i of m.skins[0].joints) check(sameJson(m.nodes[i], g.nodes[i]), "Module rig node differs from the base");
  check(equalBytes(bindBytes(g, bin), bindBytes(m, bytes)), "Module inverse bind matrices differ from the base");
  check(!m.images && !m.textures && m.meshes.length === 1, "Unexpected module layout");
  const va = g.bufferViews.length;
  const aa = g.accessors.length;
  const ma = g.materials.length;
  for (const v of m.bufferViews) v.byteOffset = (v.byteOffset || 0) + bin.length;
  for (const a of m.accessors) {
    if (a.bufferView != null) a.bufferView += va;
    if (a.sparse) {
      a.sparse.indices.bufferView += va;
      a.sparse.values.bufferView += va;
    }
  }
  const mesh = m.meshes[0];
  for (const p of mesh.primitives) {
    p.material += ma;
    if (p.indices != null) p.indices += aa;
    for (const group of [p.attributes, ...(p.targets || [])]) for (const k in group) group[k] += aa;
  }
  g.bufferViews.push(...m.bufferViews);
  g.accessors.push(...m.accessors);
  g.materials.push(...m.materials);
  const node = m.nodes.find((n: Gltf) => n.mesh === 0);
  node.mesh = g.meshes.length;
  node.skin = 0;
  g.nodes[g.scenes[0].nodes[0]].children.push(g.nodes.length);
  g.nodes.push(node);
  g.meshes.push(mesh);
  g.extensionsUsed = [...new Set([...(g.extensionsUsed || []), ...(m.extensionsUsed || [])])];
  return concat([bin, bytes]);
}

/** Asset file names (relative to assets/<body>/) a player's GLB is assembled from. */
export function sourceFiles(body: Body, row: Row) {
  const { modules } = DATA[body];
  const hair = modules.Hair[row.properties["Hair style"]];
  const beard = modules.Beard[row.properties["Facial hair"]];
  return { base: row.role === "GK" ? "keeper.glb" : "outfield.glb", hair: hair ?? null, beard: beard ?? null };
}

export interface Sources {
  base: Uint8Array;
  hair?: Uint8Array | null;
  beard?: Uint8Array | null;
  /** The uniform atlas PNG: a supplied kit-<n>.png, or one painted for a custom kit. */
  kitPng: Uint8Array;
}

const toLinear = (hex: string): Linear =>
  (hex.match(/../g) ?? [])
    .map((h) => Number.parseInt(h, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Linear;

/** Per-material linear colours for a player, as the reference assembler applies them. */
export function materialTints(body: Body, row: Row, gloveHex: string): Record<string, Linear> {
  const { controls } = DATA[body];
  const props = row.properties;
  const hair = props["Hair colour"];
  const brow = props["Brow colour"] || hair;
  const hairColour = controls.hairColours[hair - 1];
  const browColour = controls.hairColours[brow - 1];
  const beardColour = controls.hairColours[(props["Beard colour"] || brow) - 1];
  const skinTone = controls.skinTones[props["Skin tone"] - 1];
  check(hairColour && browColour && beardColour && skinTone, "Colour id out of range");
  const beard = beardColour.AS_Hair;
  const skin = skinTone.AS_Skin;
  return {
    AS_Hair: hairColour.AS_Hair,
    AS_Clipped: hairColour.AS_Clipped,
    AS_Shadow: hairColour.AS_Shadow,
    AS_Brows: browColour.AS_Brows,
    AS_Skin: skin,
    AS_Beard: beard,
    AS_Stubble: skin.map((v, i) => 0.36 * v + 0.64 * beard[i]!) as Linear,
    "Keeper gloves": toLinear(gloveHex),
  };
}

/** Weights for every morph target of a mesh, by name, from a row (identity weights, then body weights). */
export function rowWeights(row: Row): Record<string, number> {
  return { ...row.weights, ...row.runtimeBody.weights };
}

/**
 * Assemble a standalone GLB. `kit` is a preset index or a kit recipe; its role must match the player's, and the
 * keeper glove colour comes from its trim. Copies the sources: nothing shared is mutated.
 */
export function assemble(body: Body, row: Row, kit: number | KitPreset, sources: Sources): Uint8Array {
  const { modules } = DATA[body];
  const props = row.properties;
  let preset: KitPreset;
  if (typeof kit === "number") {
    const entry = KITS[kit];
    check(Number.isInteger(kit) && entry, "Unknown kit index");
    preset = entry[1];
  } else preset = kit;
  const keeper = preset[2] === "Goalkeeper";
  check(keeper === (row.role === "GK"), "Match the kit to the role");
  let [g, bin] = unpack(sources.base);
  g = structuredClone(g);
  for (const [key, id, raw] of [
    ["Hair", props["Hair style"], sources.hair],
    ["Beard", props["Facial hair"], sources.beard],
  ] as const) {
    check(Number.isInteger(id) && id >= 0 && id < modules[key].length, `${key} id out of range`);
    if (id) {
      check(raw, `${key} module ${modules[key][id]} not supplied`);
      const [m, bytes] = unpack(raw);
      bin = merge(g, bin, structuredClone(m), bytes);
    }
  }
  const weights = rowWeights(row);
  for (const k in weights) check(g.meshes[0].extras.targetNames.includes(k), `Unknown morph target ${k}`);
  for (const m of g.meshes) m.weights = m.extras.targetNames.map((k: string) => weights[k] ?? 0);
  const rig = g.nodes[g.scenes[0].nodes[0]];
  rig.scale = Array(3).fill(row.runtimeBody.rootScale);
  for (const side of ["Left", "Right"]) {
    const arm = g.nodes.find((n: Gltf) => n.name === `mixamorig:${side}Arm`);
    arm.translation[1] += row.runtimeBody.armLocalYDelta;
  }
  const tint = materialTints(body, row, preset[6]);
  for (const m of g.materials) {
    const p = m.pbrMetallicRoughness;
    if (tint[m.name]) p.baseColorFactor = [...tint[m.name]!, 1];
    if (m.name === "V13 Uniform") {
      const im = g.images[g.textures[p.baseColorTexture.index].source];
      const image = sources.kitPng;
      check(
        image[0] === 0x89 && image[1] === 0x50 && image[2] === 0x4e && image[3] === 0x47,
        "Kit texture must be a PNG",
      );
      im.mimeType = "image/png";
      im.bufferView = g.bufferViews.length;
      g.bufferViews.push({ buffer: 0, byteOffset: bin.length, byteLength: image.length });
      bin = concat([bin, image, new Uint8Array(-image.length & 3)]);
    }
  }
  return pack(g, bin);
}
