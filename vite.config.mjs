import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { liveHtml } from "./web/live-items.mjs";

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));

// Writes the testnet evidence into index.html at build time, so the contract
// address and every transaction link are in the page's HTML itself.
function bakeLiveRun() {
  return {
    name: "once-bake-live-run",
    transformIndexHtml(html) {
      const data = {
        deployment: json("./evidence/testnet-deployment.json"),
        run: json("./evidence/testnet-run.json"),
        setup: json("./evidence/testnet-setup.json"),
        explorer: json("./evidence/explorer-links.json"),
      };
      const { contractLink, list, count, refused, date } = liveHtml(data);
      const out = html
        .replace('<a id="live-contract" href="#"></a>', contractLink)
        .replace('<ol class="live-steps" id="live-steps"></ol>', list)
        .replaceAll("{{LIVE_TX_COUNT}}", String(count))
        .replaceAll("{{LIVE_REFUSED}}", refused)
        .replaceAll("{{LIVE_DATE}}", date)
        .replaceAll("{{LIVE_CONTRACT}}", data.deployment.registry);
      if (out.includes('id="live-contract" href="#"') || !out.includes("<li>") || out.includes("{{")) {
        throw new Error("bakeLiveRun: placeholders not found in index.html");
      }
      return out;
    },
  };
}

// The web app lives in web/ and builds to docs/, which Netlify serves.
export default defineConfig({
  root: "web",
  base: "./",
  plugins: [bakeLiveRun()],
  build: { outDir: "../docs", emptyOutDir: true, target: "es2022" },
  server: { fs: { allow: [".."] } },
});
