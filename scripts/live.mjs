// Once, live on QoreChain testnet (qorechain-diana).
//
//   npm run live -- setup     create five TESTNET-ONLY demo accounts (once) and show where to send faucet QOR
//   npm run live -- status    balances, keys and windows of every demo account
//   npm run live -- prepare   fund the accounts, register ML-DSA-87 and ML-KEM-1024 keys, open EVM windows
//   npm run live -- deploy    deploy OnceRegistry and register the exchange's three officers
//   npm run live -- demo      the whole story on chain, with explorer links; writes evidence/testnet-run.json
//   npm run live -- links     find the explorer (native-lane) hash of each EVM transaction in evidence/
//   npm run live -- verify    check evidence/ against the chain; needs no accounts, anyone can run it
//
// The demo accounts' recovery phrases are kept in .once/ (never committed).

import fs from "node:fs";
import path from "node:path";
import {
  CHAIN_ID, EVIDENCE_DIR, REST, ROLES, artifact, evmProvider, balance, createAccounts, deployRegistry, ensureWindow, kemRegistered, link,
  loadAccounts, loadDeployment, openWindow, pqcRegistered, registerKemKey, registerPqcKey, registeredKemKey,
  registryAs, saveDeployment, send, sendQor, short, windowStatus, wouldRevert,
} from "../lib/chain.mjs";
import { createParcel, grantShare, openOwnShare, openWithGrant, decryptWithShares, parcelHash } from "../lib/once.mjs";
import { fetchKemKey } from "@qorechain/sdk";

const c = { b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m` };
const ok = (label, hash) => console.log(`   ${c.g("✓")} ${label}${hash ? `  ${c.d(link(hash))}` : ""}`);
const FUND_QOR = Number(process.env.ONCE_FUND_QOR ?? 12);

const commands = {
  async setup() {
    const created = createAccounts();
    const a = await loadAccounts();
    console.log(created ? c.g("Created five demo accounts (testnet only).") : "Demo accounts already exist.");
    console.log(c.d("Their recovery phrases are in .once/testnet-accounts.json. Never put real funds on them.\n"));
    for (const r of ROLES) console.log(`   ${r.name.padEnd(18)} ${a[r.key].qor}  ${c.d(a[r.key].evm)}`);
    console.log(`\nNext: paste the ${c.b("Exchange admin")} address into the faucet (https://dashboard.qorechain.io/faucet),`);
    console.log(`then run  ${c.b("npm run live -- prepare")}. The admin pays for everyone else.`);
    console.log(`\n${c.b(a.admin.qor)}`);
  },

  async status() {
    const a = await loadAccounts();
    const d = loadDeployment();
    console.log(c.b(`Once on ${CHAIN_ID}`) + (d ? `  registry ${d.registry}` : "  (not deployed yet)"));
    for (const r of ROLES) {
      const who = a[r.key];
      const [bal, pqc, kem, w] = await Promise.all([balance(who.qor), pqcRegistered(who), kemRegistered(who), windowStatus(who)]);
      const win = w.found && w.live ? `window ${w.remainingTxs} txs / ${w.remainingBlocks} blocks${w.allowedTargets?.length ? " (scoped)" : ""}` : "no live window";
      console.log(`   ${r.name.padEnd(18)} ${who.qor}  ${bal.toFixed(2).padStart(7)} QOR  ML-DSA-87 ${pqc ? "yes" : "no "}  ML-KEM-1024 ${kem ? "yes" : r.officer === null ? "n/a" : "no "}  ${win}`);
    }
  },

  async prepare() {
    const a = await loadAccounts();
    const admin = a.admin;
    const setup = { network: CHAIN_ID, at: new Date().toISOString(), steps: [] };
    const first = (key) => a[key].name.split(" ")[0].toLowerCase();
    const note = (step, hash) => { if (hash) setup.steps.push({ step, tx: hash, link: link(hash) }); return hash; };
    if ((await balance(admin.qor)) < FUND_QOR * 4 + 5) {
      throw new Error(`the admin needs at least ${FUND_QOR * 4 + 5} QOR: paste ${admin.qor} into https://dashboard.qorechain.io/faucet`);
    }
    console.log(c.b("1. ML-DSA-87 signing keys (with proof of possession)"));
    if (!(await pqcRegistered(admin))) ok("Exchange admin", note("admin registers ML-DSA-87", await registerPqcKey(admin)));
    else ok("Exchange admin (already)");

    console.log(c.b("2. Fund the other accounts from the admin (hybrid-signed transfers)"));
    for (const r of ROLES.filter((r) => r.key !== "admin")) {
      if ((await balance(a[r.key].qor)) >= FUND_QOR / 2) { ok(`${r.name} (already funded)`); continue; }
      ok(`${FUND_QOR} QOR to ${r.name}`, note(`admin funds ${first(r.key)}`, await sendQor(admin, a[r.key].qor, FUND_QOR)));
    }
    for (const r of ROLES.filter((r) => r.key !== "admin")) {
      if (!(await pqcRegistered(a[r.key]))) ok(`${r.name} registers ML-DSA-87`, note(`${first(r.key)} registers ML-DSA-87`, await registerPqcKey(a[r.key])));
      else ok(`${r.name} ML-DSA-87 (already)`);
    }

    console.log(c.b("3. Officers publish their ML-KEM-1024 encryption keys"));
    for (const r of ROLES.filter((r) => r.officer !== null)) {
      if (!(await kemRegistered(a[r.key]))) ok(`${r.name}`, note(`${first(r.key)} publishes ML-KEM-1024`, await registerKemKey(a[r.key])));
      else ok(`${r.name} (already)`);
    }

    console.log(c.b("4. EVM window for the admin's deployment"));
    const h = note("admin opens an EVM window", await ensureWindow(admin, 3));
    ok(h ? "window opened" : "window already live", h);
    if (setup.steps.length) {
      fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
      fs.writeFileSync(path.join(EVIDENCE_DIR, "testnet-setup.json"), JSON.stringify(setup, null, 2) + "\n");
    }
    console.log(`\nReady. Next:  ${c.b("npm run live -- deploy")}`);
  },

  async deploy() {
    const a = await loadAccounts();
    const officers = ROLES.filter((r) => r.officer !== null).map((r) => a[r.key]);
    for (const o of officers) await registeredKemKey(o.qor); // fail early if prepare did not finish
    await ensureWindow(a.admin, 3);
    console.log(c.b("Deploying OnceRegistry"));
    const dep = await deployRegistry(a.admin);
    ok(`OnceRegistry at ${dep.address}`, dep.hash);
    const reg = registryAs(a.admin, dep.address);
    const platformId = await reg.platformCount();
    const tx = await send(reg, "registerPlatform", ["Example Exchange", officers.map((o) => o.evm)]);
    ok(`Example Exchange registered (platform #${platformId}) with officers ${officers.map((o) => o.name.split(" ")[0]).join(", ")}`, tx);
    saveDeployment({
      network: CHAIN_ID, registry: dep.address, deployTx: dep.hash, platformId: Number(platformId), registerPlatformTx: tx,
      officers: officers.map((o) => ({ name: o.name, evm: o.evm, qor: o.qor })), deployedAt: new Date().toISOString(),
    });
    console.log(`\nSaved to evidence/testnet-deployment.json. Next:  ${c.b("npm run live -- demo")}`);
  },

  async demo() {
    const a = await loadAccounts();
    const d = loadDeployment();
    if (!d) throw new Error("deploy first: npm run live -- deploy");
    const { ada, amara: sarah, bayo: ben } = a; // account keys from setup; shown as Sarah and Ben
    const officers = [a.amara, a.bayo, a.chidi];
    const scope = { targets: [d.registry] };
    const run = { network: CHAIN_ID, registry: d.registry, platformId: d.platformId, startedAt: new Date().toISOString(), steps: [] };
    const record = (step, hash, extra = {}) => { run.steps.push({ step, tx: hash ?? null, link: hash ? link(hash) : null, ...extra }); };

    console.log(c.b(`\nOnce, live on ${CHAIN_ID}. Registry ${d.registry}\n`));
    for (const who of [ada, sarah, ben]) {
      const h = await ensureWindow(who, 4, scope);
      if (h) { ok(`${who.name}: EVM window opened, scoped to OnceRegistry only`, h); record(`${who.name.split(" ")[0]} opens a window scoped to OnceRegistry`, h); }
    }

    console.log(c.b("\n1. Ada reads the officers' ML-KEM-1024 keys from the chain and seals her passport on her own device"));
    const keys = [];
    for (const o of officers) keys.push({ mlkemPublicKey: await registeredKemKey(o.qor) });
    const passport = { name: "passport.jpg", type: "image/jpeg", bytes: new TextEncoder().encode("PASSPORT A1234567 | Ada Example | born 1990-01-01 (demo data)") };
    // The chain's key registry publishes ML-KEM-1024 keys only (no X25519), so this
    // parcel is sealed in QoreSeal's "mlkem" mode, chosen explicitly and recorded in it.
    const { parcel, parcelHash } = await createParcel({ chainId: CHAIN_ID, platformId: d.platformId, officers: keys, document: passport, mode: "mlkem" });
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    fs.writeFileSync(path.join(EVIDENCE_DIR, "sample-parcel.json"), JSON.stringify(parcel, null, 2) + "\n");
    ok(`sealed (ML-KEM-1024, mlkem mode): key split 2-of-3, one share per officer; parcel fingerprint ${short(parcelHash)} (evidence/sample-parcel.json)`);

    console.log(c.b("\n2. Ada grants consent on chain: Example Exchange, \"account opening\", 90 days"));
    const ada$ = registryAs(ada, d.registry);
    const expiry = Math.floor(Date.now() / 1000) + 90 * 86400;
    const consentId = await ada$.grantConsent.staticCall(d.platformId, parcelHash, "account opening", expiry);
    let h = await send(ada$, "grantConsent", [d.platformId, parcelHash, "account opening", expiry]);
    ok(`consent #${consentId}`, h);
    record("Ada grants consent", h, { consentId: Number(consentId), parcelHash });

    console.log(c.r("\n3. A bribed agent (Sarah) tries to open the passport alone"));
    try {
      await decryptWithShares({ parcel, shares: [openOwnShare({ parcel, officer: 0, keys: sarah.sealKeys })] });
      console.log(c.r("   opened alone (this should never happen)"));
    } catch (e) {
      ok(`with only her own share: ${c.g("REFUSED")} (${e.message})`);
    }
    const sarah$ = registryAs(sarah, d.registry);
    const quickId = await sarah$.requestAccess.staticCall(consentId, "quick look");
    h = await send(sarah$, "requestAccess", [consentId, "quick look"]);
    ok(`she files request #${quickId} "quick look" (public)`, h);
    record("Sarah requests access alone", h, { requestId: Number(quickId) });
    const self = await wouldRevert(sarah$, "approveAccess", [quickId, "0x" + "11".repeat(32)]);
    ok(`she tries to approve her own request: ${self ? c.g(`REFUSED by the contract (${self})`) : c.r("accepted (should never happen)")}`);
    record("Sarah tries to approve her own request", null, { refusedWith: self });

    console.log(c.b("\n4. A real review: Sarah requests, Ben approves"));
    const reqId = await sarah$.requestAccess.staticCall(consentId, "large withdrawal review");
    h = await send(sarah$, "requestAccess", [consentId, "large withdrawal review"]);
    ok(`request #${reqId} "large withdrawal review"`, h);
    record("Sarah requests access for a review", h, { requestId: Number(reqId) });
    const { grant, grantHash } = grantShare({ parcel, requestId: reqId, from: 1, fromKeys: ben.sealKeys, to: 0, toRecipient: { mlkemPublicKey: keys[0].mlkemPublicKey } });
    const ben$ = registryAs(ben, d.registry);
    h = await send(ben$, "approveAccess", [reqId, grantHash]);
    ok(`Ben re-seals his share to Sarah for this request only; grant fingerprint ${short(grantHash)} recorded`, h);
    record("Ben approves with the grant fingerprint", h, { requestId: Number(reqId), grantHash });
    // Before opening, Sarah's software checks the request as the registry records it:
    // approved, made by her, decided by Ben, for this parcel, consent still active.
    const view$ = registryAs(null, d.registry);
    const approval = { request: await view$.getRequest(reqId), consent: await view$.getConsent(consentId), consentActive: await view$.isActive(consentId) };
    const doc = await openWithGrant({ parcel, requestId: reqId, officer: 0, keys: sarah.sealKeys, grant, from: 1, approval });
    ok(`Sarah opens ${doc.name}: ${c.g(`"${new TextDecoder().decode(doc.bytes)}"`)}`);

    console.log(c.b("\n5. Ada sees who asked, and who approved"));
    const view = registryAs(null, d.registry);
    const STATUS = ["", "pending", "approved", "denied"];
    const names = ["Sarah", "Ben", "Tom"];
    for (const rid of await view.requestsOf(consentId)) {
      const r = await view.getRequest(rid);
      const outcome = r.status >= 2n ? `${STATUS[Number(r.status)]} by ${names[Number(r.deciderIndex)]}` : "never approved";
      console.log(`   request #${rid}: ${names[Number(r.requesterIndex)]} asked "${r.reason}" -> ${outcome}`);
    }

    console.log(c.b("\n6. Ada revokes consent"));
    h = await send(ada$, "revokeConsent", [consentId]);
    ok("consent revoked", h);
    record("Ada revokes consent", h);
    const after = await wouldRevert(ben$, "requestAccess", [consentId, "one more look"]);
    ok(`Ben asks again: ${after ? c.g(`REFUSED by the contract (${after})`) : c.r("accepted (should never happen)")}`);
    record("Ben requests after revocation", null, { refusedWith: after });

    run.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(EVIDENCE_DIR, "testnet-run.json"), JSON.stringify(run, null, 2) + "\n");
    console.log(c.b("\nOne officer alone could not open Ada's passport, and every request and approval is on the record."));
    console.log(c.d("Transactions saved to evidence/testnet-run.json. Commit and push that folder."));
  },

  // Anyone can run this: it needs no accounts. It checks the evidence against the chain.
  async verify() {
    const d = JSON.parse(fs.readFileSync(path.join(EVIDENCE_DIR, "testnet-deployment.json"), "utf8"));
    const run = JSON.parse(fs.readFileSync(path.join(EVIDENCE_DIR, "testnet-run.json"), "utf8"));
    const setup = JSON.parse(fs.readFileSync(path.join(EVIDENCE_DIR, "testnet-setup.json"), "utf8"));
    const sample = JSON.parse(fs.readFileSync(path.join(EVIDENCE_DIR, "sample-parcel.json"), "utf8"));
    const provider = evmProvider();
    let failures = 0;
    const check = (okay, label, detail = "") => { console.log(`   ${okay ? c.g("✓") : c.r("✗")} ${label}${detail ? c.d(`  ${detail}`) : ""}`); if (!okay) failures++; };
    const registry = d.registry.toLowerCase();

    console.log(c.b(`Checking the evidence against ${CHAIN_ID}`));
    const code = await provider.getCode(d.registry);
    check(code.toLowerCase() === artifact().deployedBytecode.toLowerCase(), "deployed code matches contracts/OnceRegistry.sol as built here", d.registry);

    const evmTxs = [["deploy", d.deployTx], ["register the exchange", d.registerPlatformTx], ...run.steps.filter((x) => x.tx?.startsWith("0x")).map((x) => [x.step, x.tx])];
    for (const [label, hash] of evmTxs) {
      const r = await provider.getTransactionReceipt(hash);
      const target = (r?.to ?? r?.contractAddress ?? "").toLowerCase();
      check(r?.status === 1 && target === registry, `EVM: ${label}`, r ? `block ${r.blockNumber}` : "not found");
    }
    const nativeTxs = [...setup.steps, ...run.steps.filter((x) => x.tx && !x.tx.startsWith("0x"))].map((x) => [x.step, x.tx]);
    for (const [label, hash] of nativeTxs) {
      const body = await getJsonRetry(`${REST}/cosmos/tx/v1beta1/txs/${hash}`);
      const code = body?.tx_response?.code;
      check(code === 0, `native: ${label}`, body === null ? "could not reach the QoreChain REST endpoint" : code === undefined ? "not found" : `height ${body.tx_response.height}`);
    }
    for (const o of d.officers) {
      let k = null;
      for (let i = 0; i < 3 && !k; i++) k = await fetchKemKey({ rest: REST, address: o.qor }).catch(() => null);
      check(Boolean(k?.found && k.key?.publicKey?.length === 1568), `${o.name.split(" ")[0]} has an ML-KEM-1024 key in the chain's registry`, o.qor);
    }
    const view = registryAs(null, d.registry);
    const consentStep = run.steps.find((x) => x.consentId !== undefined);
    const consent = await view.getConsent(consentStep.consentId);
    check(consent.parcelHash.toLowerCase() === parcelHash(sample).toLowerCase(), "consent on chain is for evidence/sample-parcel.json (fingerprint matches)");
    check(consent.revoked === true, "that consent is revoked on chain");
    const approved = run.steps.find((x) => x.grantHash);
    const req = await view.getRequest(approved.requestId);
    check(req.status === 2n && req.requesterIndex === 0n && req.deciderIndex === 1n && req.grantHash.toLowerCase() === approved.grantHash.toLowerCase(),
      `request #${approved.requestId}: made by officer 0, approved by officer 1, grant fingerprint matches`);
    const lone = run.steps.find((x) => x.step.includes("alone"));
    check((await view.getRequest(lone.requestId)).status === 1n, `request #${lone.requestId} (the self-approval attempt) was never approved`);

    console.log(failures ? c.r(`\n${failures} check(s) failed.`) : c.g("\nEvery check passed."));
    if (failures) process.exitCode = 1;
  },

  // hash. An EVM transaction also has one: find it through the ethereum_tx event.
  async links() {
    const files = ["testnet-deployment.json", "testnet-run.json"].map((f) => path.join(EVIDENCE_DIR, f));
    const evmHashes = new Set();
    for (const f of files) {
      if (!fs.existsSync(f)) continue;
      const text = fs.readFileSync(f, "utf8");
      for (const m of text.matchAll(/"(?:tx|deployTx|registerPlatformTx)": "(0x[0-9a-fA-F]{64})"/g)) evmHashes.add(m[1].toLowerCase());
    }
    const out = {};
    for (const h of evmHashes) {
      const native = await nativeHashOf(h);
      out[h] = native;
      console.log(`   ${native ? c.g("✓") : c.r("✗")} ${h.slice(0, 12)}…  ${native ? link(native) : "not found"}`);
    }
    fs.writeFileSync(path.join(EVIDENCE_DIR, "explorer-links.json"), JSON.stringify({ note: "EVM transaction hash -> native-lane transaction hash, for explore.qore.network", links: out }, null, 2) + "\n");
    console.log(`\nSaved evidence/explorer-links.json (${Object.values(out).filter(Boolean).length} of ${evmHashes.size} found). Commit and push it.`);
  },
};

// Fetch JSON, retrying a few times: the public endpoint sometimes drops a request.
async function getJsonRetry(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (r.ok) return await r.json();
      if (r.status === 404) return {};
    } catch { /* retry */ }
    await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
  }
  return null;
}

async function nativeHashOf(evmHash) {
  const queries = [
    `query=${encodeURIComponent(`ethereum_tx.ethereumTxHash='${evmHash}'`)}`,
    `events=${encodeURIComponent(`ethereum_tx.ethereumTxHash='${evmHash}'`)}`,
  ];
  for (const q of queries) {
    try {
      const r = await fetch(`${REST}/cosmos/tx/v1beta1/txs?${q}`);
      if (!r.ok) continue;
      const body = await r.json();
      const hash = body.tx_responses?.[0]?.txhash;
      if (hash) return hash;
    } catch { /* try the next form */ }
  }
  // Fallback: find the EVM transaction's block, then the native transaction in it
  // whose events mention the EVM hash.
  try {
    const receipt = await evmProvider().getTransactionReceipt(evmHash);
    if (!receipt) return null;
    const r = await fetch(`${REST}/cosmos/tx/v1beta1/txs/block/${receipt.blockNumber}`);
    if (r.ok) {
      const body = await r.json();
      const hit = (body.tx_responses ?? []).find((t) => JSON.stringify(t).toLowerCase().includes(evmHash.slice(2)));
      if (hit?.txhash) return hit.txhash;
    }
    const block = await (await fetch(`${REST}/cosmos/base/tendermint/v1beta1/blocks/${receipt.blockNumber}`)).json();
    console.log(c.d(`   (block ${receipt.blockNumber} has ${block?.block?.data?.txs?.length ?? "?"} txs; the explorer's block page lists them)`));
  } catch { /* not found */ }
  return null;
}

const cmd = process.argv[2] ?? "status";
if (!commands[cmd]) {
  console.error(`unknown command "${cmd}". Use: setup | status | prepare | deploy | demo | links | verify`);
  process.exit(1);
}
commands[cmd]().then(() => process.exit(0)).catch((e) => {
  console.error(c.r(`\n${e?.message ?? e}`));
  if (/window|authori[sz]/i.test(String(e?.message))) console.error("hint: run  npm run live -- status  and check the account's EVM window");
  process.exit(1);
});
