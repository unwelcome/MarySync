import { readFileSync } from "node:fs";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [
    vue(),
    {
      name: "marysync-manifest",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "manifest.json",
          source: readFileSync(new URL("./manifest.json", import.meta.url), "utf8"),
        });
      },
    },
  ],
  build: {
    target: "chrome116",
    minify: false,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        popup: "popup.html",
        worker: "src/background/worker.ts",
        "playback-events": "src/content/playback-events.js",
      },
      output: { entryFileNames: "[name].js" },
    },
  },
});
