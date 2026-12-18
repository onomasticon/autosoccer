import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The runtime assets (base rigs, modules, kit atlases, JSON) are served from the characters package as-is;
// the Blender sources and reference sheets live elsewhere and never reach the client.
export default defineConfig({
  publicDir: fileURLToPath(new URL("../../packages/characters/assets", import.meta.url)),
  esbuild: { jsx: "automatic" },
  server: { port: 5180, strictPort: false },
});
