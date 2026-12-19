/** The kit's small JSON data, bundled for both bodies. Binary assets (GLB, PNG) are loaded separately. */
import femaleConfig from "../assets/female/config.json" with { type: "json" };
import femaleControls from "../assets/female/controls.json" with { type: "json" };
import femaleModules from "../assets/female/modules.json" with { type: "json" };
import kitsJson from "../assets/Kits.json" with { type: "json" };
import maleConfig from "../assets/male/config.json" with { type: "json" };
import maleControls from "../assets/male/controls.json" with { type: "json" };
import maleModules from "../assets/male/modules.json" with { type: "json" };
import type { Body, Config, Controls, KitPreset, Modules } from "./types.ts";

export interface BodyData {
  config: Config;
  controls: Controls;
  modules: Modules;
}

export const DATA: Record<Body, BodyData> = {
  male: {
    config: maleConfig as unknown as Config,
    controls: maleControls as unknown as Controls,
    modules: maleModules,
  },
  female: {
    config: femaleConfig as unknown as Config,
    controls: femaleControls as unknown as Controls,
    modules: femaleModules,
  },
};

/** Kit presets in authored order: index 0–2 Harbour, 3–5 Grove, 6–8 Summit; each home, away, keeper. */
export const KITS: [string, KitPreset][] = Object.entries(kitsJson) as [string, KitPreset][];
