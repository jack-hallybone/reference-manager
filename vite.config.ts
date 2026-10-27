import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
// vitest/config re-exports vite's defineConfig with the `test` field typed in, so the vitest section below type-checks without a manual cast.
import { defineConfig } from "vitest/config";
import { resolveProductName } from "./src/lib/productName.ts";

const abs = (path: string): string =>
  fileURLToPath(new URL(path, import.meta.url));

// Only matters for a local build run without VITE_BASE set — CI always sets it from the real Pages base path, so this fallback isn't load-bearing.
const RAW_BASE = process.env.VITE_BASE || "/";
const BASE = RAW_BASE.endsWith("/") ? RAW_BASE : `${RAW_BASE}/`;

const pkg = JSON.parse(readFileSync(abs("package.json"), "utf8")) as {
  name: string;
  productName?: unknown;
};

export default defineConfig({
  base: BASE,
  plugins: [
    react(),
    VitePWA({
      // The app IS its own shell: a picked folder is re-opened by the user, not remembered by the service worker, so precaching the shell is all offline needs.
      injectRegister: null,
      manifest: {
        name: resolveProductName(pkg.productName),
        short_name: "RefManager",
        description:
          "A lightweight reference manager backed by a .bib file you keep.",
        start_url: ".",
        display: "standalone",
        // The manifest format has only a static theme/background color (index.html's own media-queried <meta> tags do switch), so a dark-mode install briefly shows this light splash — an accepted manifest-spec limit, not a missed case.
        background_color: "#f5f3f0",
        theme_color: "#f5f3f0",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "icons/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        cacheId: pkg.name,
        // One self-contained sw.js: a separate runtime chunk needs a module loader whose Apache-2.0 notice the minifier strips.
        inlineWorkboxRuntime: true,
        // The shell only; a .bib and its files live in the user's own folder, reached through the File System Access API, never a network request this worker could cache.
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // Otherwise a direct visit to THIRD-PARTY-NOTICES.md gets index.html once the worker is active: the fallback answers every same-scope navigation.
        navigateFallbackDenylist: [/\.md$/u],
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    // Above Vite's 500 kB default only for the citation formatter's own chunk (citeproc and bibliojson, about 0.9 MB), which loads when a reference is first copied in a style, never at startup.
    chunkSizeWarningLimit: 1000,
    modulePreload: { polyfill: false },
    outDir: "dist",
    sourcemap: false,
  },
  server: {
    port: 5173,
    strictPort: true,
    host: "127.0.0.1",
  },
  // 4173 is Vite's own preview default and the port compose.yaml publishes; keep the two in sync.
  preview: {
    port: 4173,
    strictPort: true,
    host: "127.0.0.1",
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    css: false,
    // Default include would also match bib-core/test/*.test.mjs, which are node:test files with their own runner (bib-core's own `npm test`).
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
