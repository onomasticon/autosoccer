/**
 * The uniform atlas painter: a port of the kit's tools/texture.py, so kits with any colours and number can be
 * made in the browser or in Node without Python. It paints the same 1024² layout the V13 Uniform material
 * expects (front half left, back half right), in the same order, so the output matches the supplied
 * kit-<n>.png files (the tests compare them pixel by pixel).
 */
import type { Body, KitPreset } from "./types.ts";

export const ATLAS_SIZE = 1024;
type RGB = [number, number, number];

const DIGITS = [
  "7555557",
  "2622227",
  "7117447",
  "7117117",
  "5557111",
  "7447117",
  "7447557",
  "7111222",
  "7557557",
  "7557117",
];

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
/** Python's float modulo: the result takes the divisor's sign. */
const mod = (a: number, m: number) => a - m * Math.floor(a / m);
const mean = (c: RGB) => (c[0] + c[1] + c[2]) / 3;
/** numpy.rint: round half to even. */
function rint(v: number): number {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
function hex(s: string): RGB {
  const h = s.replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`Invalid colour ${s}`);
  // texture.py paints srgb(lin(rgb)): kept as written, for bit parity.
  return [0, 2, 4].map((i) => srgb(lin(Number.parseInt(h.slice(i, i + 2), 16) / 255))) as RGB;
}

export interface Atlas {
  width: number;
  height: number;
  /** RGBA, top row first (ready for ImageData or a PNG encoder). */
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** Paint a uniform atlas for a body from a kit recipe; `number` overrides the preset's shirt number. */
export function kitAtlas(body: Body, preset: KitPreset, number: number = preset[3]): Atlas {
  if (!Number.isInteger(number) || number < 0 || number > 99) throw new Error("Shirt number must be 0–99");
  const female = body === "female";
  const [style, neck, role] = preset;
  const [a, b, t, h, l, n0] = preset.slice(4, 10).map((c) => hex(c as string)) as RGB[];
  const size = ATLAS_SIZE;
  const keeper = role === "Goalkeeper";
  const palette: RGB[] = [a!, b!, t!, h!, l!, n0!];
  const A = 0,
    B = 1,
    T = 2,
    H = 3,
    L = 4,
    N = 5; // prettier-ignore
  const idx = new Uint8Array(size * size);
  // Per-pixel coordinates, as texture.py's ogrid: z down the atlas rows, x across each half.
  const xs = new Float64Array(size);
  const backs = new Uint8Array(size);
  for (let j = 0; j < size; j++) {
    const xj = j + 0.5;
    backs[j] = xj >= 512 ? 1 : 0;
    xs[j] = (((xj % 512) - 256) * 0.9) / size; // prettier-ignore
  }
  for (let i = 0; i < size; i++) {
    const z = ((i + 0.5) * 0.9) / size;
    const v = z + (female ? 0.025 : 0);
    for (let j = 0; j < size; j++) {
      const x = xs[j]!;
      const back = backs[j] === 1;
      const u = Math.abs(x);
      const w = u * (female ? 1.16 : 1);
      let c = A;
      if (style === "Stripes" && mod(w + 0.018, 0.072) > 0.036) c = B;
      if (style === "Hoops" && mod(v - 0.48, 0.072) < 0.035) c = B;
      if (style === "Halves" && x > 0) c = B;
      if (style === "Sash") {
        const off = Math.abs(v - 0.602 + 1.05 * x);
        if (off < 0.048) c = T;
        if (off < 0.04) c = B;
      }
      if (style === "Chevron") {
        if (Math.abs(v - 0.627 - w * 0.57) < 0.033) c = B;
        if (Math.abs(v - 0.593 - w * 0.57) < 0.005) c = T;
      }
      if (style === "Checks" && mod(Math.floor(x / 0.036) + Math.floor(v / 0.036), 2) === 0) c = B;
      if (style === "Pinstripes" && mod(w + 0.002, 0.025) < 0.004) c = B;
      if (w > 0.114) c = style === "Solid" || style === "Pinstripes" ? B : A;
      if (w > 0.169 && w < 0.176) c = T;
      if (w > 0.183) c = T;
      if (keeper) {
        if (w > 0.114 && mod(w + v * 0.55, 0.022) < 0.01) c = B;
        if (v > 0.706 && w > 0.071) c = T;
      }
      const neckLine = neck === "V" ? 0.709 + Math.min(w * 0.57, 0.036) : 0.706 + Math.min(w * w * 14, 0.037);
      if (neck !== "Plain" && w < 0.058 && v > (back ? 0.729 : neckLine - 0.014)) c = T;
      if (z < (female ? 0.476 : 0.468)) c = H;
      if (z < 0.462 && u > 0.099) c = T;
      if (z < (female ? 0.366 : 0.35)) c = T;
      if (z < 0.31) c = L;
      const top = female ? 0.26 : 0.28;
      if (z < 0.31 && z > top - 0.026) c = T;
      if (z < top - 0.009 && z > top - 0.017) c = A;
      // Glove swatches.
      if (z > 0.8) c = T;
      if (z > 0.85) c = H;
      // Shield and two diagonal marks.
      const bx = Math.abs(x - 0.054);
      const badge = !back && bx < 0.014 && v < 0.665 && v > 0.63 + 0.52 * bx;
      if (badge) c = T;
      if (badge && bx < 0.01 && v < 0.661 && v > 0.635 + 0.52 * bx) c = H;
      if (badge && Math.abs(v - 0.648 - 0.54 * (x - 0.054)) < 0.003) c = T;
      for (let k = 0; k < 2; k++)
        if (!back && Math.abs(x + 0.055 - k * 0.009 - (v - 0.65) * 0.55) < 0.003 && Math.abs(v - 0.65) < 0.006) c = N;
      idx[i * size + j] = c;
    }
  }

  let ink = N;
  const colour = (rgb: RGB) => palette.push(rgb) - 1;
  const darkEdge = colour([0.048, 0.06, 0.106]);
  const white = colour([1, 1, 1]);
  /** Pixel-font digits centred on (0, y) in a half's coordinates, outlined by a wrap-around dilation. */
  function digits(xOf: (x: number) => number, y: number, unit: number, front: boolean) {
    const seq = String(number);
    const mask = new Uint8Array(size * size);
    for (let i = 0; i < size; i++) {
      const v = ((i + 0.5) * 0.9) / size + (female ? 0.025 : 0);
      const Y = 3.5 + (y - v) / unit;
      if (Y < 0 || Y >= 7) continue;
      const row = Math.floor(Y);
      for (let j = 0; j < size; j++) {
        if ((backs[j] === 1) === front) continue;
        const X = xOf(xs[j]!) / unit + (seq.length * 4 - 1) / 2;
        const d = Math.floor(X / 4);
        const col = Math.floor(X) - 4 * d;
        if (X < 0 || d >= seq.length || col > 2) continue;
        const bits = Number(DIGITS[Number(seq[d])]![row]);
        if (bits & (4 >> col)) mask[i * size + j] = 1;
      }
    }
    const r = rint(unit * 190);
    // texture.py dilates with np.roll along rows then columns: offsets {-r, 0, r} on each axis, wrapping.
    const rows = new Uint8Array(mask);
    for (let i = 0; i < size; i++)
      for (let j = 0; j < size; j++)
        if (mask[i * size + j]) {
          rows[((i + r) % size) * size + j] = 1;
          rows[((i - r + size) % size) * size + j] = 1;
        }
    const edge = new Uint8Array(rows);
    for (let i = 0; i < size; i++)
      for (let j = 0; j < size; j++)
        if (rows[i * size + j]) {
          edge[i * size + ((j + r) % size)] = 1;
          edge[i * size + ((j - r + size) % size)] = 1;
        }
    const border = mean(palette[ink]!) > 0.52 ? darkEdge : white;
    for (let p = 0; p < idx.length; p++) {
      if (edge[p]) idx[p] = border;
      if (mask[p]) idx[p] = ink;
    }
  }
  digits((x) => x, 0.574, 0.011, true);
  digits((x) => -x, 0.609, 0.018, false);
  if (Math.abs(mean(h!) - mean(palette[ink]!)) < 0.28) ink = colour(mean(h!) > 0.5 ? [0.06, 0.09, 0.155] : [1, 1, 1]);
  digits((x) => x - 0.063, female ? 0.43 : 0.406, 0.005, true);

  // Flip vertically (texture.py writes out[::-1]) and quantise.
  const data = new Uint8ClampedArray(size * size * 4);
  const bytes = palette.map((c) => c.map((v) => Math.min(255, Math.max(0, rint(v * 255)))));
  for (let i = 0; i < size; i++) {
    const src = (size - 1 - i) * size;
    for (let j = 0; j < size; j++) {
      const c = bytes[idx[src + j]!]!;
      const o = (i * size + j) * 4;
      data[o] = c[0]!;
      data[o + 1] = c[1]!;
      data[o + 2] = c[2]!;
      data[o + 3] = 255;
    }
  }
  return { width: size, height: size, data };
}
