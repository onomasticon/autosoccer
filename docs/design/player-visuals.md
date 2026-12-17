# Player visuals: art brief and rendering spec

**Status:** v0.1, the foundation; asset pack **0.1.0** shipped in [`assets/players/`](../../assets/players/README.md). **Scope:** posed, pre-rendered images of players for media: player profiles, cards, the spotlight, press and story art. Nothing here is rendered in the browser or used in match footage. The match viewer stays the authentic top-down 2D replay ([design-system.md](design-system.md)).

**Contract:** [`packages/contracts/src/appearance.ts`](../../packages/contracts/src/appearance.ts) (`PlayerAppearance`, `RenderSpec`, the catalogues and the generator). If this document and the contract disagree, the contract wins and this document gets fixed.

**Samples (asset pack 0.1.0):** [squad, neutral](assets/players/squad-neutral.jpg) · [squad, arms crossed](assets/players/squad-arms-crossed.jpg) · [card](assets/players/card-11.jpg) · [headshot](assets/players/headshot-1.jpg) · [kits](assets/players/grid-kits.jpg) · hair grids ([m1](assets/players/grid-hair-male-1.jpg), [m2](assets/players/grid-hair-male-2.jpg), [f1](assets/players/grid-hair-female-1.jpg), [f2](assets/players/grid-hair-female-2.jpg), [f3](assets/players/grid-hair-female-3.jpg)) · [facial hair](assets/players/grid-facial-hair.jpg) · [accessories](assets/players/grid-accessories.jpg) · [marks](assets/players/grid-marks.jpg).

**Visual reference:** [assets/player-visuals-reference.png](assets/player-visuals-reference.png). Take the style from it (stylised low-poly, chunky and friendly, readable at thumbnail size, team colours dominant) but not its specifics: its labels and swatches are illustrative, and the catalogues below are what's actually supported.

## Principles

1. **Identity is data, everything else is fixed.** A player's look is a stored `PlayerAppearance`. The body, rig, poses, cameras, lights, palettes and render settings belong to a versioned asset pack. A render is a pure function of `RenderSpec`: the same spec gives the same image.
2. **Variety comes in layers.** Discrete parts (hair, facial hair, accessories, marks) give the silhouette. Continuous face and body shape keys make two players with the same haircut different people.
3. **Appearances never drift.** An appearance is resolved once and stored as catalogue ids and rounded numbers, never as a seed. Adding parts to a catalogue or retuning the generator can't change an existing player. The generator only proposes appearances for players who have none.
4. **No player looks like another.** `assignAppearances` keeps squad-mates at least `SQUAD_MIN_DISTANCE` (0.40) apart and any two players in the league at least `LEAGUE_MIN_DISTANCE` (0.25) apart. It also rejects any *look-alike* (same body, adjacent skin tone, same haircut, near hair colour and same facial hair) whatever the face sculpt says. A player it can't place cleanly is flagged (`clean: false`), never silently doubled.
5. **Images are illustrations, not records.** Generic poses are fine anywhere. An event pose (a celebration, say) only goes with a recorded fact (the player scored in that match), and the caption calls it an illustration. Never show a scene the simulator didn't produce, such as a specific goal, a save or a tackle.
6. **Cosmetic only.** Appearance never feeds the simulator, ratings, transfers or manager prompts.

## Style

- **Proportions:** stylised, about 5.5 heads tall, a slightly oversized head and hands, a strong chin and brow (*Default* in the reference). The base bodies cover the reference's *More Athletic* and *Simplified* variants through the `build` keys. No separate meshes.
- **Surfaces:** low-poly, faceted, mostly flat colour. Soft gradient shading from the light rig only: no painted texture detail and no photoreal skin, pores or cloth wrinkles.
- **Faces:** simple and expressive. Large brows carry the expression. Eyes are stylised, with a highlight. No teeth except in `celebrate-*` poses.
- **Colour:** kit colours dominate the frame. Skin and hair come from the curated palettes below. The Pop Arcade ink `#20203B` is used for the darkest accents (boot soles, outlines on decals).

## Base bodies

Two base bodies share **one skeleton**, so every pose works on both: `male` and `female` (`BODIES`). The skeleton is a hierarchy of named joints (`root`, `pelvis`, `spine`, `chest`, `neck`, `head`, then `shoulder`/`elbow`/`wrist` and `hip`/`knee`/`ankle` with `.L`/`.R`), unrotated at rest, with each body part rigidly parented to one joint. Low-poly pieces with flat shading don't need skinning. The female body has narrower shoulders and waist, wider hips, softer jaw taper, lashes and finer brows. The body only chooses the mesh and the parts made for it. It says nothing else about the player, and any pronouns used in copy come from elsewhere.

- Same head topology on both bodies, so face shape keys and hair parts share one head socket.
- Target about 8–12k triangles per character, including the kit (they're offline renders, but low-poly is the look).
- Hands: a chunky fist with a thumb in 0.1.0. The index finger needed for `pointing` and `thumbs-up` arrives with those poses.

## Parts list

Each part is a separate object parented to a joint (`head` for hair, face, beards and head accessories, `elbow.L/R` for wristbands and tattoos). Weights for a body come from the contract. A body missing from an entry's weights never gets that part.

### Hairstyles (`HAIRSTYLES`, 19)

| id | Bodies | Notes |
|---|---|---|
| `shaved` | both | Scalp shading only. Hair colour is mostly hidden, so the generator keeps it natural |
| `buzz` | both | |
| `crop` | both | |
| `fade` | both | Skin-fade sides, textured top |
| `quiff` | male | |
| `spiky` | both | The reference's lead character |
| `curly-top` | both | |
| `afro` | both | |
| `twists` | both | |
| `locs` | both | Shoulder length, tied or loose |
| `cornrows` | both | |
| `man-bun` | male | |
| `pixie` | female | |
| `bob` | female | Chin length, so it must clear the collar in every pose |
| `ponytail` | both | |
| `high-ponytail` | female | The reference's pink-haired character |
| `bun` | female | |
| `braids` | female | Two plaits or a single long braid |
| `long-tied` | both | Long hair, half up |

Hair is one mesh per style with a rest pose that suits every pose in the library (no hair physics). Long styles get a few bones for a per-pose tweak.

### Facial hair (`FACIAL_HAIR`)

`none`, `stubble` (a texture on the face material, not geometry), `moustache`, `goatee`, `short-beard`, `full-beard`. Only `male` bodies get anything other than `none`. Beards follow the jaw shape keys through matching shape keys of their own.

### Accessories (`ACCESSORIES`)

`none`, `headband`, `alice-band`, `sports-glasses`, `ear-stud`, `wristbands`. Headbands and glasses must fit every hairstyle, so test the full grid. The `headband` takes the kit's trim colour. Glasses lenses are tinted ink at 40% opacity.

### Marks (`MARKS`)

`none`, `freckles`, `brow-slit`, `cheek-scar`, `sleeve-tattoo` (bands and diamonds on the left forearm, the part a short sleeve leaves visible), `beauty-mark`. They are rare by design: about 80% of players have none.

## Shape keys

Every key runs from −1 to 1 with 0 as the neutral sculpt.

- **Head form** (`faceLength`, `jawWidth`, `chinLength`, `cheekbones`) uses real shape keys on the head mesh, a `<key>.neg` and a `<key>.pos` per key. Only one of each pair is ever non-zero, so no combination of extremes breaks the mesh.
- **Features** (brows, eyes, nose, mouth, ears) are separate pieces. Their keys set size, spacing and angle, and each piece is placed on the shape-keyed surface by raycast, so it follows the head's form.
- **Build keys** set the joint positions and limb and torso radii when the body is built.

QA renders the ±1 combinations of the three strongest keys (`faceLength`, `jawWidth`, `noseWidth`).

### Face (`FACE_KEYS`, 15)

| key | −1 | +1 |
|---|---|---|
| `faceLength` | short, round | long |
| `jawWidth` | narrow, tapered | wide, square |
| `chinLength` | short | long, prominent |
| `cheekbones` | soft | high, sharp |
| `browHeight` | low, heavy | high, open |
| `browAngle` | soft, worried | sharp, determined |
| `eyeSize` | small | large |
| `eyeSpacing` | close | wide |
| `eyeTilt` | down at the outer corners | up at the outer corners |
| `noseWidth` | narrow | broad |
| `noseLength` | short | long |
| `noseBridge` | flat | high, straight |
| `mouthWidth` | narrow | wide |
| `lipFullness` | thin | full |
| `earSize` | small | large |

### Build (`BUILD_KEYS`, 4)

| key | −1 | +1 |
|---|---|---|
| `height` | shorter (−8%) | taller (+8%), scaled at the root so the feet stay grounded |
| `shoulders` | narrow | broad |
| `mass` | lean (*Simplified*) | muscular (*More Athletic*) |
| `legLength` | short | long |

The generator draws each key from a bell-ish distribution (most players near neutral, extremes rare), rounded to 0.01.

## Palettes

### Skin (`SKIN_TONES`, light to deep; order matters: neighbours count as similar)

| id | hex |
|---|---|
| `skin-1` | `#F0C8AC` |
| `skin-2` | `#E3B08D` |
| `skin-3` | `#D49A6E` |
| `skin-4` | `#C98E63` |
| `skin-5` | `#A8714A` |
| `skin-6` | `#8A5636` |
| `skin-7` | `#6B3F27` |
| `skin-8` | `#4A2A1A` |

Skin tones are equally likely. The hex is the albedo. Lighting gives the shading, so don't adjust a tone per pose.

### Hair (`HAIR_COLORS`)

| id | hex | natural | weight |
|---|---|---|---|
| `black` | `#1E1A1A` | yes | 30 |
| `dark-brown` | `#3B2A20` | yes | 26 |
| `brown` | `#6A4630` | yes | 16 |
| `auburn` | `#8C3F22` | yes | 6 |
| `ginger` | `#C1622B` | yes | 4 |
| `blonde` | `#D9B35E` | yes | 8 |
| `platinum` | `#ECE6D6` | dyed | 3 |
| `pink` | `#E6538F` | dyed | 2 |
| `violet` | `#7C3AED` | dyed | 2 |
| `blue` | `#3B6FE0` | dyed | 1.5 |
| `green` | `#2E9E5B` | dyed | 1 |

Eyebrows use the hair colour, darkened 35%, except that dyed colours use the player's natural base (`dark-brown`).

### Kit

The kit comes from the club's `KitSpec` (`brand.ts`: `shirt`, `shorts`, `socks`, `trim`, `pattern`), the same data the crest and kit SVGs use. Use home colours unless the story is about an away match.

- **Patterns** (`plain`, `stripes`, `hoops`, `sash`, `halves`, `pinstripe`) are computed in the shader from object coordinates, with no mask textures. The shirt and both sleeves share one frame with its origin at the waist, so a pattern runs continuously across them and doesn't depend on where the player stands. Pattern areas take `trim`. Collar, cuffs, waistband, shorts hems and sock bands are always `trim`.
- **Number:** Barlow Condensed ExtraBold Italic (the site's display face, vendored under OFL in `assets/players/fonts/`), front and back, shrinkwrapped onto the shirt so the curvature never swallows a digit. On a plain shirt the colour is `inkOn(shirt)` from `brand.ts`. On a patterned shirt it's whichever of white or ink has the better *worst* contrast across `shirt` and `trim`, so stripes never hide it.
- **Crest:** the club's `crestSvg`, decaled on the left chest. *Not in 0.1.0.*
- **Boots:** ink `#20203B` uppers, light soles and a plain `trim` side panel. No real-brand marks of any kind. Goalkeeper gloves are *not in 0.1.0* (the spec doesn't carry position yet).

## Pose library (`POSES`)

All poses are authored on the shared skeleton, as joint rotations in `assets/players/pack/poses.py`. The library is closed: a new pose is a new asset-pack version. **0.1.0 ships `profile-neutral` and `arms-crossed`.** The rest are planned, and the pack rejects them by name.

| pose | Use |
|---|---|
| `profile-neutral` | Default profile and card image, relaxed and facing the camera |
| `arms-crossed` | Profile alternative, previews, "the one to watch" |
| `hands-on-hips` | Captain or leader stories, contract news |
| `ball-under-arm` | Signing announcements, season previews |
| `ball-at-feet` | Spotlight, form stories (a still pose, not match action) |
| `thumbs-up` | Positive news (a new contract, a return from absence) |
| `pointing` | Pointing at the crest, for loyalty or signing stories |
| `celebrate-fist` | Only with a recorded goal or win, captioned as an illustration |
| `celebrate-arms-wide` | Same rule as `celebrate-fist` |
| `keeper-gloves-clap` | Goalkeeper stories (clean sheets, recorded saves) |
| `presser-seated` | Press-conference quotes. Needs the desk and backdrop set piece |
| `walk-out` | Matchday previews, mid-stride |

Facial expression is part of the pose (neutral, determined, smile, shout), never a separate control.

## Shot presets (`SHOTS`)

| shot | Output (px) | Lens | Framing |
|---|---|---|---|
| `headshot` | 1024 × 1024 | 85 mm | Crown to collarbone, eyes on the upper third |
| `half-body` | 1200 × 1500 | 70 mm | Head to hips |
| `full-body` | 1200 × 1800 | 50 mm | Whole figure, feet 6% above the bottom edge |
| `three-quarter` | 1600 × 1200 | 50 mm | Knees up, turned 30°, room for a headline beside it |
| `card` | 900 × 1260 | 70 mm | Head to mid-thigh, with headroom for the number and name overlay |

Every camera is auto-framed from the character's bounding box after shape keys are applied, so tall and short players sit the same way in the frame. Height still shows on `full-body` because the camera distance is fixed and only the framing anchor moves.

## Lighting and render settings

One lighting rig for everything:

- **Key light:** a warm (5600 K) area light, 45° camera-left and 30° up.
- **Fill light:** a cool (7000 K) light at 30% of the key's strength, camera-right.
- **Rim light:** a violet `#6552DD` rim at 60% from behind camera-right, for Pop Arcade energy that separates the figure from any background.
- **World:** a flat neutral grey. No HDRI, so nothing varies with environment maps.

**Engine:** Cycles on CPU, 128 samples, a fixed seed (`seed = 0`, animated seed off), the OpenImageDenoise denoiser and transparent film by default. Colour management is **Standard at −0.3 exposure**, not AgX or Filmic, because those desaturate and would shift kit and skin hex values away from the brand's.

**Measured speed** (Apple M2 Pro): a full-quality card takes about 10 s. Preview mode (`--preview`: 24 samples at half size) takes about 1.5 s.

**Backgrounds:** `transparent` (the default; the site composites), `studio` (an off-white canvas `#FDFAF7` gradient sweep) and `pitch` (a flat green with mown stripes, out of focus). `pitch` is a backdrop, never a match scene.

**Output:** a 16-bit PNG master, plus WebP derivatives at 1×, ½× and ¼× for the site.

## Render spec and pipeline

`RenderSpec` (contract) holds everything one image depends on: `assetPack` (semver), `appearance`, `kit`, `shirtNumber`, an optional `crestSvg`, `pose`, `shot` and `background`.

1. The server builds a `RenderSpec` from the stored player appearance and the club brand.
2. The cache key is the SHA-256 of `canonicalJson(spec)`. If that key is already in object storage, the render is skipped.
3. The worker writes `jobs.json` and runs `blender -b --factory-startup -P assets/players/render.py -- jobs.json out/`.
4. `render.py` builds the character from source (there is no `.blend` file): joints, body and kit, the shape-keyed head, features, hair and parts. It then applies the pose, frames the shot and renders. A job with several specs renders them side by side as a line-up, for squad sheets.
5. The output goes to object storage under `players/<cacheKey>/<shot>.{png,webp}`. Pages link to the stored image and never render on request (the same rule as "no LLM calls from page rendering").

The asset pack lives in `assets/players/` with its own semver:

- **Patch:** fixes that don't change how a character looks.
- **Minor:** new parts, poses or shots.
- **Major:** a restyle that changes existing renders.

The pack is Python source (`assets/players/pack/`), so every change is reviewable in a diff. Every catalogue id the contract lists must exist in the pack:

- `scripts/players.test.ts` (in CI, no Blender needed) checks the pack's catalogue lists, palettes and shot sizes against the contract.
- `bun run players check` asks Blender itself.

## Versioning rules

- `APPEARANCE_VERSION` bumps when a catalogue's weights or contents, or the generator, change what a seed produces. Stored appearances keep their `version` and stay valid.
- Removing a catalogue id is a breaking change. Retire it in the generator (weight 0) but keep the asset, so stored players still render.
- A player's look changes only through a deliberate, recorded event (a new haircut between seasons, say): a new stored appearance with a reason, never a re-roll.

## QA

- **Contract tests** (`appearance.test.ts`): determinism, the body/part rules, catalogue coverage, and a 280-player league with every squad and league distance met and no look-alikes.
- **Pack sync** (`scripts/players.test.ts`): the pack builds every catalogue id, with the contract's exact palettes and shot sizes.
- **Asset grid** (`bun run players grid`): every hairstyle on both bodies, all facial hair, accessories, marks and kits. Check for clipping and holes.
- **Squad sheet** (`bun run players sheet`, with `POSE=`, `KIT=` and `BG=`): a demo squad of seven made distinct by `assignAppearances`, as a line-up plus a card each. Check it against the reference: are they readable as individuals at 25% size?
- **Kit sheet** (part of the grid): every pattern. Check that the number is legible.

## Next steps

1. Persist the appearance: a `players.appearance` JSONB column and a migration that assigns appearances to existing players with `assignAppearances` (existing first, in id order), plus a hook in recruitment for new players.
2. ~~Asset pack 0.1.0~~ (done): both bodies, the head with shape keys, all 19 hairstyles and every part, kit patterns, `profile-neutral`, `arms-crossed`, all five shots and a squad sheet.
3. A worker job that renders and stores images, keyed by the spec hash, plus a Blender install in the worker image.
4. Asset pack 0.2: the remaining poses (with an index finger and a ball prop), the crest decal, goalkeeper gloves (once `RenderSpec` carries position) and expressions.
5. A `PlayerPortrait` component that shows the stored image (with a crest fallback), first on player profiles.
