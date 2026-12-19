/** Browser-side GLB export through the same assembler as Node, so files match the reference byte for byte. */
import {
  assemble,
  type CharacterRecord,
  kitAtlas,
  kitPreset,
  resolveRow,
  sourceFiles,
  toHandoffRecord,
} from "@autosoccer/characters";
import { assetUrl } from "./viewer.ts";

const bytes = new Map<string, Promise<Uint8Array>>();
function fetchBytes(url: string) {
  if (!bytes.has(url))
    bytes.set(
      url,
      fetch(url).then(async (r) => {
        if (!r.ok) throw new Error(`${url}: ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      }),
    );
  return bytes.get(url)!;
}

async function atlasPng(rec: CharacterRecord): Promise<Uint8Array> {
  const body = rec.identity.body;
  const { kit, number } = rec.assignment;
  const preset = kitPreset(kit);
  if ("preset" in kit && number === preset[3]) return fetchBytes(assetUrl(body, `kit-${kit.preset}.png`));
  const a = kitAtlas(body, preset, number);
  const canvas = document.createElement("canvas");
  canvas.width = a.width;
  canvas.height = a.height;
  canvas.getContext("2d")!.putImageData(new ImageData(a.data, a.width, a.height), 0, 0);
  const blob = await new Promise<Blob>((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error("PNG encode failed"))), "image/png"),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

export async function exportGlb(rec: CharacterRecord): Promise<Uint8Array> {
  const body = rec.identity.body;
  const row = resolveRow(rec);
  const files = sourceFiles(body, row);
  const [base, hair, beard, kitPng] = await Promise.all([
    fetchBytes(assetUrl(body, files.base)),
    files.hair ? fetchBytes(assetUrl(body, files.hair)) : null,
    files.beard ? fetchBytes(assetUrl(body, files.beard)) : null,
    atlasPng(rec),
  ]);
  return assemble(body, row, kitPreset(rec.assignment.kit), { base, hair, beard, kitPng });
}

export function download(name: string, data: Uint8Array | string, type: string) {
  const blob = new Blob([data as BlobPart], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export { toHandoffRecord };
