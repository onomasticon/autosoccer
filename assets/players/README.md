# Player asset pack

Procedural Blender asset pack for posed player images (spec: [docs/design/player-visuals.md](../../docs/design/player-visuals.md)). It's all Python, with no `.blend` files: `render.py` builds each character from a `RenderSpec` (`packages/contracts/src/appearance.ts`).

```sh
bun run players check              # the pack covers every catalogue id in the contract
bun run players sheet [--preview]  # demo squad: out/players/squad-sheet.png + a card per player
bun run players grid [--preview]   # QA grids: hair, facial hair, accessories, marks, kits
bun run players render jobs.json   # render your own RenderSpecs
# env: POSE=arms-crossed  KIT=0..6  BG=transparent|studio|pitch  BLENDER=/path/to/blender
```

| File | What it holds |
|---|---|
| `VERSION` | Asset pack semver. A major bump means existing renders change. |
| `render.py` | Entry point: jobs in, PNGs out. Also lists what the pack supports (`--list`). |
| `pack/character.py` | Joints, body and kit, the shape-keyed head, face features, number |
| `pack/hair.py` | Every hairstyle, facial hair, accessory and mark |
| `pack/poses.py` | The pose library (joint rotations) |
| `pack/scene.py` | Shot presets, lighting rig, backgrounds, render settings |
| `pack/materials.py` | Flat materials and the shader-computed kit patterns |
| `pack/catalog.py` | Supported ids, kept in sync with the contract by `scripts/players.test.ts` |
| `fonts/` | Barlow Condensed ExtraBold Italic (SIL OFL 1.1, `OFL.txt`) |

Tested with Blender 5.3. Rendering uses Cycles on CPU with a fixed seed, so the same spec gives the same image.
