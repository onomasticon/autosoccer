# Auto Soccer • Character generator handoff

Unpack this folder alongside the target project. Give Claude Code the prompt below. No earlier ChatGPT files, external model downloads or API keys are needed.

> Read README.md and CLAUDE.md inside auto-soccer-characters. Inspect the target project's conventions. Build a modular player generator and an interactive 3D preview using these supplied models and the reference assembler. Run the fixture tests first. Support seeded players, manual customization, JSON round trips and single-rig GLB exports. Validate both bodies and the goalkeeper path. Keep animation out of scope. Show me how to run it and report what you tested.

## Try it immediately

From this folder use Node.js (tested on 24). No npm install is needed.

    node test.mjs
    node player.mjs male academy/101 MID 4 example
    node player.mjs female harbour/01 GK 8 keeper

Each run creates a GLB and a JSON record. Use a fresh output prefix each time. Open the GLB in Blender through File > Import > glTF. Models use their rig rest pose. Preview sheets use posed arms. The scripts supply the core generator and file export. The application, UI and renderer integration remain to be built.

Arguments are body, stable player ID, role (GK, DEF, MID, FWD), kit index, output prefix and optionally a replacement PNG. Kit indices 0–2 are Harbour, 3–5 Grove and 6–8 Summit. Each triplet is home, away, keeper. Choose a keeper kit only for GK. The nine sample textures have fixed shirt numbers.

## Custom kit numbers

Optional Python 3 with NumPy and Pillow. The second command embeds the new texture.

    python tools/texture.py female 8 42 custom.png
    node player.mjs female harbour/01 GK 8 custom-player custom.png

Use the same body and kit index for both commands. Keep the custom PNG or store its palette, number and pattern with your player for regeneration. For a new colour scheme use tools/texture.py render(body, preset, number). The row format in assets/Kits.json is pattern, collar, role, number, primary, secondary, trim, shorts, socks, number ink. Colours are sRGB hex. Keeper glove colour comes from the preset trim in the assembler. Preserve kit order when adding new entries and generate corresponding PNGs for both bodies.

## Package map

- src/generator.mjs is dependency-free deterministic appearance logic, usable in a browser.
- src/assemble.mjs is a Node implementation that combines the supplied GLBs. It expects this export layout. It uses synchronous reads for clarity. Keep it off a live render loop.
- assets/{male,female} contains independent base rigs, hair and beard files, textures, palette and morph controls, generator configuration and three reference squads per body.
- blender contains the editable V13 sources. In Scripting run the embedded Run V13 kits.py, then open the Kits tab in the viewport sidebar. For player settings run the embedded V11 (male) or V12 (female) sidebar script. No scripts need to run automatically.
- tools/export.py rebuilds the 42 GLB sources using Blender 4.3.2. Run on a copy because it overwrites GLBs. Use blender -b --python-exit-code 1 -P tools/export.py then node test.mjs. This does not regenerate JSON or kit PNGs.
- reference includes original posed renders. Older sheets illustrate controls and may show earlier uniforms.
- SHA256SUMS verifies the unpacked files with sha256sum -c SHA256SUMS.

No animation clips, game-engine scene, match simulation or studio lighting are included. The source models are for the Auto Soccer project. This package makes no separate rights or redistribution determination.
