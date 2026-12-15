import { cpSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "..", ["FACET_", "VITE_"]);
  return {
    server: {
      host: "127.0.0.1",
      port: Number(env.VITE_PORT || 5173),
      strictPort: true,
      proxy: { "/api": "http://127.0.0.1:" + (env.FACET_API_PORT || 5000) },
    },
    build: {
      // Keep font subsets on the same origin under the application CSP.
      assetsInlineLimit: 0,
      rollupOptions: {
        input: { index: "index.html", "pdf-viewer": "src/pdf-viewer.js" },
        output: {
          entryFileNames: (chunk) =>
            chunk.name === "pdf-viewer"
              ? "pdf-viewer.js"
              : "assets/[name]-[hash].js",
          assetFileNames: (asset) =>
            asset.names.includes("pdf-viewer.css")
              ? "pdf-viewer.css"
              : "assets/[name]-[hash][extname]",
        },
      },
    },
    plugins: [
      {
        name: "local-pdf-resources",
        writeBundle(options) {
          const dest = resolve(options.dir!, "pdf-resources");
          mkdirSync(dest, { recursive: true });
          for (const name of [
            "cmaps",
            "standard_fonts",
            "wasm",
            "iccs",
            "LICENSE",
          ]) {
            cpSync(
              resolve("node_modules/pdfjs-dist", name),
              resolve(dest, name),
              { recursive: true },
            );
          }
        },
      },
    ],
  };
});
