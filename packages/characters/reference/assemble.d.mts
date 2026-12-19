// Types for the kit's verbatim reference assembler, used only by the parity tests.
import type { Row } from "../src/types.ts";
export const kits: [string, unknown[]][];
export function setup(body: "male" | "female"): {
  player(seed: string, role?: string): Row;
  squad(seed: string): Row[];
};
export function assemble(body: "male" | "female", row: Row, kit?: number, png?: Uint8Array): Uint8Array;
export function unpack(raw: Uint8Array): [unknown, Uint8Array];
