// Builds the list of real testnet steps shown under "live on QoreChain testnet".
// Used at build time (vite.config.mjs writes it into index.html, so the
// evidence is in the page itself, not only added by JavaScript) and kept in
// one place so the page and the evidence files can't drift apart.

export const EXPLORER = "https://explore.qore.network";

export function liveItems({ deployment, run, setup, explorer }) {
  // The explorer looks transactions up by their native hash; EVM ones are mapped.
  const txUrl = (tx) =>
    `${EXPLORER}/tx/${tx.startsWith("0x") ? explorer.links[tx.toLowerCase()] ?? tx : tx}`;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const steps = [
    ["OnceRegistry deployed", deployment.deployTx],
    ["Example Exchange registers its three officers", deployment.registerPlatformTx],
    ...setup.steps
      .filter((s) => /ML-DSA-87/.test(s.step))
      .map((s) => [`${cap(s.step.split(" ")[0])} registers an ML-DSA-87 key with proof of possession`, s.tx]),
    ...setup.steps
      .filter((s) => /ML-KEM/.test(s.step))
      .map((s) => [`${cap(s.step.split(" ")[0])} publishes an ML-KEM-1024 key to the chain's key registry`, s.tx]),
    ...run.steps.map((s) => [
      cap(s.step.replace(/opens a window scoped to OnceRegistry/, "opens an EVM window scoped to OnceRegistry only")),
      s.tx,
      s.refusedWith,
    ]),
  ];
  return {
    contract: deployment.registry,
    contractUrl: txUrl(deployment.deployTx),
    steps: steps.map(([text, tx, refused]) => ({
      text,
      tx: tx ?? null,
      url: tx ? txUrl(tx) : null,
      refused: refused ?? null,
    })),
  };
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Plain HTML for the build step. Full hashes are kept in the link title and
// shown shortened, so a reader (or a script reading the page) gets all of it.
export function liveHtml(data) {
  const { contract, contractUrl, steps } = liveItems(data);
  const contractLink = `<a id="live-contract" href="${esc(contractUrl)}" rel="noopener">${esc(contract)}</a>`;
  const lis = steps
    .map(({ text, tx, url, refused }) => {
      if (tx) {
        return `<li>${esc(text)} <a href="${esc(url)}" rel="noopener" title="${esc(tx)}">${esc(tx.slice(0, 10))}...</a></li>`;
      }
      if (refused) {
        return `<li>${esc(text)} <span class="refused">refused by the contract (${esc(refused)})</span></li>`;
      }
      return `<li>${esc(text)}</li>`;
    })
    .join("\n      ");
  const words = ["no", "one", "two", "three", "four", "five"];
  const refused = steps.filter((s) => s.refused).length;
  const date = new Date(data.run.startedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return {
    contractLink,
    list: `<ol class="live-steps" id="live-steps">\n      ${lis}\n    </ol>`,
    count: steps.filter((s) => s.tx).length,
    refused: `${words[refused] ?? refused} action${refused === 1 ? "" : "s"}`,
    date,
  };
}
