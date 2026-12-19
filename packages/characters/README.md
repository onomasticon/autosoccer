# @autosoccer/characters

Modular low-poly player characters from the authored V13 kit: deterministic generation from a player id,
manual customisation, a versioned record for storage, kit atlases, and standalone single-rig GLB export.
Browser-safe except `@autosoccer/characters/node`.

## Run it

    bun run characters                                    # studio: http://localhost:5180
    bun run characters:cli male academy/101 MID 4         # record + GLB in out/characters/
    bun run characters:cli female harbour/01 GK 8 keeper-42 --number 42
    bun run characters:cli squad female grove             # 23 rows, no models built
    bunx vitest run packages/characters                   # parity and structure tests
    node scripts/characters-check.mjs                     # browser checks against a running studio

The studio previews one player (or two, side by side) with orbit, full-body, back and face framing. Every
attribute is editable; edits are kept as overrides. It can randomise players, generate squads as rows (a
model is built only when a row is opened), save and load JSON records, and export GLBs.

## API

```ts
import { createRecord, resolveRow, parseRecord, generator, kitAtlas, assemble, sourceFiles } from "@autosoccer/characters";
import { assembleRecord } from "@autosoccer/characters/node";

const rec = createRecord(player.id, "female", "DEF", { kit: { preset: 3 }, club: "Grove", number: 4 });
const row = resolveRow(rec);           // reference row format: properties, morph weights, runtimeBody
const glb = assembleRecord(rec);       // Node: Uint8Array of a standalone GLB
generator("male").squad("harbour");    // 23 fixture-style rows
```

In the browser, fetch the files from `sourceFiles(body, row)` (under `assets/<body>/`) and call
`assemble(body, row, kitPreset(rec.assignment.kit), { base, hair, beard, kitPng })`. Paint custom atlases with
`kitAtlas(body, recipe, number)`.

## The record

`CharacterRecord` (version 1) has three parts:

- `identity`: the player id (the seed), body, seed namespace (`v11`), the role the build was generated for, and
  the generated row, cached. Never changes. A later change of role doesn't regenerate the build.
- `overrides`: manual edits (face shape, feature preset or signed facial controls, any property, body sliders).
- `assignment`: lineup role, club, kit (a preset index or a full recipe), shirt number, transient expression.

`parseRecord` validates imports with zod, refuses unknown fields, and checks the cached row against what the id
generates. Records carry kit recipes, not file paths. `toHandoffRecord` writes the kit's CLI format
(`{version, body, kit, kitName, row}`).

## Layout

- `src/generator.ts`, `src/glb.ts` and `src/kit.ts` are ports of the kit's `src/generator.mjs`,
  `src/assemble.mjs` and `tools/texture.py`.
- `reference/` holds the kit's originals verbatim, plus its handoff notes. The tests compare against them.
- `assets/` holds the runtime files the studio serves: base rigs, hair and beard modules, kit atlases and JSON.
- The Blender sources are in `assets/characters/blender/` and the reference sheets in
  `docs/design/assets/characters/`. Neither reaches the client.

## Tested

- **Generator parity:** all 138 fixture rows (`teams.json`, both bodies) match, as does the reference
  generator for 480 further seeds across all roles. Female random generation never adds a beard.
- **GLB parity:**
  - Byte-identical to the reference assembler for 22 assemblies covering every hair and beard module, all kits
    and both bodies.
  - The CLI's README examples are byte-identical to the kit's `player.mjs`.
  - Studio exports with preset kits are byte-identical to Node.
  - Custom kits match in structure. Their bytes differ because the browser's canvas encodes the PNG differently.
- **GLB structure:** one skin, one mesh per part, all 44 targets on the body, weights matching the row, no stale
  weights (smile to neutral, hair on and off), keeper gloves only on keepers, and kit/role mismatches refused.
- **Exports reopened in Blender:** one armature, every mesh skinned to it, the rig scale applied.
- **Kit atlases:** zero differing pixels against all 18 supplied PNGs, and against `tools/texture.py` for
  custom numbers.
- **Records:** JSON round trips, role changes keeping the build, override groups and labels, body-slider
  recompute, tamper and range rejection.
- **Browser (`scripts/characters-check.mjs`):** 14 scenarios, each with screenshots and a GLB export:
  - both bodies, including the goalkeeper path;
  - bald to hair to bald, and facial hair on and off;
  - extreme builds;
  - skin tones 1, 6 and 12;
  - smiling to neutral;
  - a custom kit with 42 on the front, back and shorts;
  - two players with independent colours.

## Not tested yet

- **Render performance:** only checked with software WebGL in headless Chromium, not on GPUs or mobile.
- **Clipping:** checked by eye in the rest pose only. Extreme builds with long hair (bob, locs, ponytail) and
  full beards on the female body may clip. There is no animation, so posed clipping is untested.
- **Large rosters on screen:** the studio builds one or two models at a time. Many simultaneous players would
  share templates (geometry is never copied) but have not been profiled.
