// Once, in the browser: real ML-KEM-1024 sealing and 2-of-3 key splitting
// (lib/once.mjs), with the registry's rules mirrored locally (sim.mjs).

import { generateSealKeys } from "@qorechain/qoreseal";
import { createParcel, openOwnShare, grantShare, openWithGrant, decryptWithShares } from "../lib/once.mjs";
import { SimRegistry } from "./sim.mjs";
import deployment from "../evidence/testnet-deployment.json";
import run from "../evidence/testnet-run.json";
import setup from "../evidence/testnet-setup.json";

const $ = (id) => document.getElementById(id);
const CHAIN_ID = "qorechain-diana";
const OFFICERS = ["Amara", "Bayo", "Chidi"];
const EXPLORER = "https://explore.qore.network";

// ---------- state ----------
const reg = new SimRegistry();
const officerKeys = OFFICERS.map(() => generateSealKeys());
const platformId = reg.registerPlatform("Example Exchange", OFFICERS);
const state = {
  doc: null,          // { name, type, bytes }
  parcel: null,
  parcelHash: null,
  consentId: null,
  requestId: null,    // the proper review
  grant: null,
  opened: false,
  triedAlone: false,
  triedSelf: false,
  revoked: false,
  refusedAfterRevoke: false,
};

// ---------- the specimen passport ----------
async function drawSpecimen() {
  await document.fonts.ready;
  const c = $("doc-canvas");
  const g = c.getContext("2d");
  const W = c.width, H = c.height;
  g.fillStyle = "#eef1ea";
  g.fillRect(0, 0, W, H);
  g.strokeStyle = "rgba(143,168,154,0.55)";
  g.lineWidth = 0.7;
  for (let k = 0; k < 18; k++) {
    g.beginPath();
    for (let x = 0; x <= W; x += 4) {
      const y = 40 + k * 18 + Math.sin(x / 38 + k) * 9 + Math.sin(x / 11 + k * 2) * 2;
      x === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
  }
  g.fillStyle = "#172540";
  g.fillRect(0, 0, W, 46);
  g.fillStyle = "#e6ebe4";
  g.font = "800 20px 'Public Sans', sans-serif";
  g.fillText("PASSPORT", 24, 30);
  g.font = "500 14px 'Public Sans', sans-serif";
  g.fillStyle = "#a8834a";
  g.fillText("SPECIMEN. NOT A REAL DOCUMENT", W - 270, 29);
  // photo
  g.fillStyle = "#c9d3cb";
  g.fillRect(24, 70, 150, 190);
  g.fillStyle = "#8b9a91";
  g.beginPath(); g.arc(99, 140, 38, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(99, 250, 62, 52, 0, Math.PI, 0); g.fill();
  // fields
  const field = (label, value, x, y) => {
    g.fillStyle = "#3d4c69"; g.font = "500 12px 'Public Sans', sans-serif"; g.fillText(label, x, y);
    g.fillStyle = "#172540"; g.font = "600 18px 'Public Sans', sans-serif"; g.fillText(value, x, y + 22);
  };
  field("Surname", "EXAMPLE", 200, 84);
  field("Given names", "ADA", 200, 134);
  field("Date of birth", "01 JAN 1990", 200, 184);
  field("Passport no.", "A1234567", 420, 184);
  field("Nationality", "UTOPIAN", 200, 234);
  field("Date of expiry", "28 FEB 2031", 420, 234);
  // machine-readable zone
  g.fillStyle = "#f7f9f5";
  g.fillRect(0, H - 92, W, 92);
  g.fillStyle = "#172540";
  g.font = "500 21px 'IBM Plex Mono', monospace";
  g.fillText("P<UTOEXAMPLE<<ADA<<<<<<<<<<<<<<<<<<<<<<<<", 22, H - 52);
  g.fillText("A1234567<0UTO9001014F3102280<<<<<<<<<<<06", 22, H - 20);
  const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
  return { name: "passport-specimen.png", type: "image/png", bytes: new Uint8Array(await blob.arrayBuffer()) };
}

async function useUpload(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const img = await createImageBitmap(file);
  const c = $("doc-canvas");
  const g = c.getContext("2d");
  g.fillStyle = "#eef1ea";
  g.fillRect(0, 0, c.width, c.height);
  const s = Math.min(c.width / img.width, c.height / img.height);
  g.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s);
  state.doc = { name: file.name, type: file.type || "image/png", bytes };
  $("doc-caption").textContent = `${file.name}, stays in this page`;
}

// ---------- the access record ----------
function log(who, what, result, ok) {
  const tbody = $("ledger");
  tbody.querySelector(".empty")?.remove();
  const tr = document.createElement("tr");
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  for (const [text, cls] of [[time], [who], [what], [result, ok === true ? "ok" : ok === false ? "no" : ""]]) {
    const td = document.createElement("td");
    td.textContent = text;
    if (cls) td.className = cls;
    tr.append(td);
  }
  tbody.append(tr);
}

function stamp(kind, title, text) {
  const box = $("stamps");
  const el = document.createElement("div");
  el.className = `stamp ${kind} fresh`;
  el.innerHTML = `<b></b><span></span>`;
  el.querySelector("b").textContent = title;
  el.querySelector("span").textContent = text;
  box.prepend(el);
  while (box.children.length > 3) box.lastChild.remove();
}

// ---------- the guide and buttons ----------
function render() {
  const s = state;
  const active = s.consentId !== null && !s.revoked;
  const steps = [
    [!s.parcel, "Seal Ada's passport for Example Exchange."],
    [s.consentId === null, "Grant consent: who can ask, why, and for how long."],
    [!(s.triedAlone && s.triedSelf), "Play the bribed agent: try to open it as Amara alone, then let her approve her own request."],
    [!s.grant, "Run a proper review: Amara requests access, Bayo approves."],
    [!s.opened, "Open the passport as Amara, with Bayo's approval."],
    [!s.refusedAfterRevoke, "Ada revokes consent. Then try to request access again."],
  ];
  const i = steps.findIndex(([pending]) => pending);
  $("guide-step").textContent = i < 0 ? "Done" : `Step ${i + 1} of ${steps.length}`;
  $("guide-text").textContent = i < 0 ? "No single insider could read Ada's passport, and every access is on her record. Reload the page to start again." : steps[i][1];

  $("btn-seal").disabled = Boolean(s.parcel);
  $("upload").disabled = Boolean(s.parcel);
  $("consent").hidden = !s.parcel;
  $("btn-consent").disabled = s.consentId !== null;
  $("btn-revoke").hidden = !active;
  $("btn-alone").disabled = !active;
  $("btn-self").disabled = !active;
  $("btn-request").disabled = s.consentId === null || (s.requestId !== null && !s.revoked);
  $("btn-approve").disabled = !active || s.requestId === null || Boolean(s.grant);
  $("btn-open").disabled = !s.grant || s.opened || s.revoked;
  $("consent-state").textContent = s.consentId === null ? "" : s.revoked ? "Consent revoked. Nobody can ask to open this document any more." : "Consent active. Every request will appear in Ada's access record.";

  document.querySelectorAll(".officer").forEach((li, k) => {
    li.classList.toggle("active", (s.requestId !== null && k === 0 && !s.opened) || (k === 1 && s.requestId !== null && !s.grant));
  });
}

function renderOfficers() {
  const ul = $("officers");
  OFFICERS.forEach((name, k) => {
    const li = document.createElement("li");
    li.className = "officer";
    li.innerHTML = `<strong></strong><span></span>`;
    li.querySelector("strong").textContent = name;
    li.querySelector("span").textContent = `Officer ${k + 1}. Holds 1 of 3 shares.`;
    ul.append(li);
  });
}

// ---------- actions ----------
async function seal() {
  $("btn-seal").disabled = true;
  $("btn-seal").textContent = "Sealing...";
  const { parcel, parcelHash } = await createParcel({
    chainId: CHAIN_ID, platformId, officers: officerKeys, document: state.doc,
  });
  Object.assign(state, { parcel, parcelHash });
  const ct = parcel.ciphertext;
  $("cipher").textContent = ct.slice(0, 1400);
  $("doc-sealed").hidden = false;
  $("doc-caption").textContent = "Encrypted in this browser. What the exchange stores.";
  $("fact-hash").textContent = parcelHash;
  $("fact-size").textContent = `${(JSON.stringify(parcel).length / 1024).toFixed(1)} KB, no readable personal data`;
  $("seal-facts").hidden = false;
  $("btn-seal").textContent = "Sealed";
  log("Ada", `Sealed ${state.doc.name}: key split 2-of-3, one share per officer (ML-KEM-1024)`, "Sealed", true);
  render();
}

function grantConsent(e) {
  e.preventDefault();
  const purpose = $("purpose").value;
  const days = Number($("days").value);
  state.consentId = reg.grantConsent("Ada", platformId, state.parcelHash, purpose, Math.floor(Date.now() / 1000) + days * 86400);
  log("Ada", `Granted consent to Example Exchange: "${purpose}", ${days} days`, "Recorded", true);
  render();
}

async function openAlone() {
  state.triedAlone = true;
  const share = openOwnShare({ parcel: state.parcel, officer: 0, keys: officerKeys[0] });
  try {
    await decryptWithShares({ parcel: state.parcel, shares: [share] });
    stamp("approved", "Opened", "This should never happen.");
  } catch {
    stamp("refused", "Refused", "Amara opened her own share. One share of three opens nothing.");
    log("Amara", "Tried to open the passport alone", "Refused", false);
  }
  render();
}

function selfApprove() {
  state.triedSelf = true;
  const rid = reg.requestAccess("Amara", state.consentId, "Quick look");
  log("Amara", `Request #${rid}: "Quick look"`, "Pending");
  try {
    reg.approveAccess("Amara", rid, "0x" + "11".repeat(32));
    stamp("approved", "Approved", "This should never happen.");
  } catch (err) {
    stamp("refused", "Refused", `${err.message} (${err.name})`);
    log("Amara", `Tried to approve her own request #${rid}`, `Refused: ${err.name}`, false);
  }
  render();
}

function request() {
  const reason = $("reason").value;
  try {
    const rid = reg.requestAccess("Amara", state.consentId, reason);
    state.requestId = rid;
    log("Amara", `Request #${rid}: "${reason}"`, "Pending");
    stamp("note", "Pending", `Request #${rid} is on Ada's record. A second officer has to approve it.`);
  } catch (err) {
    state.refusedAfterRevoke = state.revoked;
    stamp("refused", "Refused", `${err.message} (${err.name})`);
    log("Amara", `Asked to open the passport: "${reason}"`, `Refused: ${err.name}`, false);
  }
  render();
}

function approve() {
  const rid = state.requestId;
  const { grant, grantHash } = grantShare({
    parcel: state.parcel, requestId: rid, from: 1, fromKeys: officerKeys[1], to: 0, toRecipient: officerKeys[0],
  });
  reg.approveAccess("Bayo", rid, grantHash);
  state.grant = grant;
  stamp("approved", "Approved", `Bayo re-sealed his share to Amara for request #${rid} only.`);
  log("Bayo", `Approved request #${rid}; grant fingerprint ${grantHash.slice(0, 12)}...`, "Approved", true);
  render();
}

async function openDoc() {
  const rid = state.requestId;
  const doc = await openWithGrant({
    parcel: state.parcel, requestId: rid, officer: 0, keys: officerKeys[0], grant: state.grant, from: 1,
    expectedGrantHash: reg.requests[rid].grantHash,
  });
  const url = URL.createObjectURL(new Blob([doc.bytes], { type: doc.type }));
  $("opened-img").src = url;
  $("opened").hidden = false;
  state.opened = true;
  stamp("approved", "Opened", "Two shares, two officers, one request on the record.");
  log("Amara", `Opened ${doc.name} with Bayo's approval (request #${rid})`, "Opened", true);
  render();
}

function revoke() {
  reg.revokeConsent("Ada", state.consentId);
  state.revoked = true;
  state.requestId = null;
  $("opened").hidden = true;
  log("Ada", "Revoked consent", "Revoked", true);
  stamp("note", "Revoked", "Ada withdrew consent. The registry now refuses every new request.");
  render();
}

// ---------- the live run ----------
function renderLive() {
  const a = $("live-contract");
  a.textContent = deployment.registry;
  a.href = `${EXPLORER}/address/${deployment.registry}`;
  const items = [
    ["OnceRegistry deployed", deployment.deployTx],
    ["Example Exchange registers its three officers", deployment.registerPlatformTx],
    ...setup.steps.filter((s) => /ML-KEM/.test(s.step)).map((s) => [`${cap(s.step.split(" ")[0])} publishes an ML-KEM-1024 key to the chain's registry`, s.tx]),
    ...run.steps.map((s) => [label(s.step), s.tx, s.refusedWith]),
  ];
  const ol = $("live-steps");
  for (const [text, tx, refused] of items) {
    const li = document.createElement("li");
    li.append(text + " ");
    if (tx) {
      const link = document.createElement("a");
      link.href = `${EXPLORER}/tx/${tx}`;
      link.textContent = `${tx.slice(0, 10)}...`;
      link.rel = "noopener";
      li.append(link);
    } else if (refused) {
      const span = document.createElement("span");
      span.className = "refused";
      span.textContent = `refused by the contract (${refused})`;
      li.append(span);
    }
    ol.append(li);
  }
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function label(step) {
  return cap(step.replace(/^(\w+) opens a window scoped to OnceRegistry/, (_, who) => `${cap(who)} opens an EVM window scoped to OnceRegistry only`));
}

// ---------- start ----------
renderOfficers();
renderLive();
state.doc = await drawSpecimen();
$("upload").addEventListener("change", (e) => e.target.files[0] && useUpload(e.target.files[0]));
$("btn-seal").addEventListener("click", seal);
$("consent").addEventListener("submit", grantConsent);
$("btn-revoke").addEventListener("click", revoke);
$("btn-alone").addEventListener("click", openAlone);
$("btn-self").addEventListener("click", selfApprove);
$("btn-request").addEventListener("click", request);
$("btn-approve").addEventListener("click", approve);
$("btn-open").addEventListener("click", openDoc);
render();

