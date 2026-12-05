import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { zipSync, type Zippable } from "fflate";
import { defineConfig } from "vite";

const extensionDist = fileURLToPath(new URL("../Extension/dist/", import.meta.url));

async function collectFiles(directory: string): Promise<Zippable> {
  const entries = await readdir(directory, { withFileTypes: true });

  return Object.fromEntries(await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    const content = entry.isDirectory() ? await collectFiles(path) : await readFile(path);
    return [entry.name, content];
  })));
}

export default defineConfig({
  base: "./",
  plugins: [
    vue(),
    tailwindcss(),
    {
      name: "marysync-extension-download",
      apply: "build",
      async generateBundle() {
        await readFile(join(extensionDist, "manifest.json"));
        this.emitFile({
          type: "asset",
          fileName: "downloads/marysync.zip",
          source: zipSync(await collectFiles(extensionDist)),
        });
      },
    },
  ],
});
