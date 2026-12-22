import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { static as serve, type Request, type Response } from "express";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

function pdfAssets(): Plugin {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("pdfjs-dist/package.json"));
  const folders = ["cmaps", "iccs", "standard_fonts", "wasm"];
  return {
    name: "pdf-rendering-assets",
    configureServer(server) {
      for (const folder of folders) {
        const staticFiles = serve(join(root, folder));
        server.middlewares.use(`/assets/pdf/${folder}`, (req, res, next) => staticFiles(req as Request, res as Response, next));
      }
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "assets/pdf/LICENSE", source: readFileSync(join(root, "LICENSE")) });
      for (const folder of folders) for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        this.emitFile({ type: "asset", fileName: `assets/pdf/${folder}/${entry.name}`, source: readFileSync(join(root, folder, entry.name)) });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfAssets()],
  build: { outDir: "dist/client" },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:3000" },
  },
});
