import { defineConfig } from "vite";

// The web app lives in web/ and builds to docs/, which GitHub Pages serves.
export default defineConfig({
  root: "web",
  base: "./",
  build: { outDir: "../docs", emptyOutDir: true, target: "es2022" },
  server: { fs: { allow: [".."] } },
});
