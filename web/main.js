// Once, in the browser: real ML-KEM-1024 sealing and 2-of-3 key splitting
// (lib/once.mjs). The officers' keys are generated in this page and the
// registry's rules run locally (sim.mjs); the same flow ran on QoreChain
// testnet with on-chain keys and the real contract (see the live section).

import "@fontsource/public-sans/400.css";
import "@fontsource/public-sans/500.css";
import "@fontsource/public-sans/600.css";
import "@fontsource/public-sans/800.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import { generateSealKeys } from "@qorechain/qoreseal";
import { createParcel, openOwnShare, grantShare, openWithGrant, decryptWithShares, MAX_DOC_BYTES } from "../lib/once.mjs";
import { pqKeyFromSeed, pqSign, messagePqSignBytes } from "@qorechain/qoresign";
import { SimRegistry, SIM_REGISTRY } from "./sim.mjs";
import { requestText, approvalText } from "../lib/pqtext.mjs";

const $ = (id) => document.getElementById(id);
const CHAIN_ID = "qorechain-diana";
const DAY = 86400;

// ---------- two simulated exchanges, three officers each ----------
const reg = new SimRegistry("qorechain-diana");
let clockOffset = 0;
reg.now = () => Math.floor(Date.now() / 1000) + clockOffset;

const EXCHANGES = [
  { name: "Example Exchange", officers: ["Sarah", "Ben", "Tom"] },
  { name: "Harbor Exchange", officers: ["Lucy", "Mark", "Paul"] },
].map((x) => ({ ...x, keys: x.officers.map(() => generateSealKeys()), id: reg.registerPlatform(x.name, x.officers) }));
// The compliance desk shown on this page: Example Exchange until Ada seals her
// document for another exchange, then that exchange's officers.
let DESK = EXCHANGES[0];
let [SARAH, BEN] = DESK.officers;

function setDesk(exchange) {
  if (exchange === DESK) return;
  const [oldA, oldB] = DESK.officers;
  DESK = exchange;
  [SARAH, BEN] = DESK.officers;
  $("officers").replaceChildren();
  renderOfficers(false);
  // Swap the officers' names in the desk's buttons and text.
  const swap = (t) => t.replace(new RegExp(`\\b${oldA}\\b`, "g"), SARAH).replace(new RegExp(`\\b${oldB}\\b`, "g"), BEN);
  const walker = document.createTreeWalker($("desk"), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) n.nodeValue = swap(n.nodeValue);
  for (const img of $("desk").querySelectorAll("img[alt]")) img.alt = swap(img.alt);
}

// Each officer's ML-DSA-87 signing key, registered with the registry as on chain.
const PQ = new Map();
for (const x of EXCHANGES) for (const name of x.officers) {
  PQ.set(name, pqKeyFromSeed(crypto.getRandomValues(new Uint8Array(32))));
  reg.registerPqKey(name, PQ.get(name).publicKey);
}
const sign = (name, text) => pqSign(PQ.get(name).secretKey, messagePqSignBytes(reg.chainId, text));
const signedRequest = (name, consentId, reason) =>
  sign(name, requestText({ registry: SIM_REGISTRY, consentId, officer: name, nonce: reg.nonceOf(name), reason }));
const signedApproval = (name, requestId, grantHash) =>
  sign(name, approvalText({ registry: SIM_REGISTRY, requestId, officer: name, grantHash }));

const state = {
  doc: null,
  exchange: null,     // the exchange Ada sealed for
  parcel: null,
  parcelHash: null,
  consentId: null,
  expiresAt: null,
  requestId: null,
  grant: null,
  opened: false,
  triedAlone: false,
  triedSelf: false,
  ended: null,        // "revoked" | "expired"
  refusedAfterEnd: false,
};

const fmtDate = (t) => new Date(t * 1000).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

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
  g.fillStyle = "#c9d3cb";
  g.fillRect(24, 70, 150, 190);
  g.fillStyle = "#8b9a91";
  g.beginPath(); g.arc(99, 140, 38, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(99, 250, 62, 52, 0, Math.PI, 0); g.fill();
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
  g.fillStyle = "#f7f9f5";
  g.fillRect(0, H - 92, W, 92);
  g.fillStyle = "#172540";
  g.font = "500 21px 'IBM Plex Mono', monospace";
  g.fillText("P<UTOEXAMPLE<<ADA<<<<<<<<<<<<<<<<<<<<<<<<", 22, H - 52);
  g.fillText("A1234567<0UTO9001014F3102280<<<<<<<<<<<06", 22, H - 20);
  const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
  return { name: "passport-specimen.png", type: "image/png", bytes: new Uint8Array(await blob.arrayBuffer()) };
}

const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "application/pdf"];

// A file Ada picks stays in this page: it is read into memory, previewed on the
// canvas (images) or described (PDFs), and only ever leaves the page encrypted.
async function useUpload(file) {
  const caption = $("doc-caption");
  if (!ACCEPTED.includes(file.type)) {
    caption.textContent = "Choose a PNG, JPEG, WebP or PDF file.";
    return;
  }
  if (file.size === 0 || file.size > MAX_DOC_BYTES) {
    caption.textContent = file.size === 0 ? "That file is empty." : `That file is over ${MAX_DOC_BYTES / 1024 / 1024} MB. Choose a smaller scan.`;
    return;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const c = $("doc-canvas");
  const g = c.getContext("2d");
  g.fillStyle = "#eef1ea";
  g.fillRect(0, 0, c.width, c.height);
  if (file.type === "application/pdf") {
    g.fillStyle = "#172540";
    g.font = "600 22px 'Public Sans', sans-serif";
    g.fillText("PDF document", 40, 190);
    g.font = "400 16px 'Public Sans', sans-serif";
    g.fillText(`${(file.size / 1024).toFixed(0)} KB. Its contents are not shown here.`, 40, 222);
  } else {
    try {
      const img = await createImageBitmap(file);
      const s = Math.min(c.width / img.width, c.height / img.height);
      g.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s);
      img.close();
    } catch {
      caption.textContent = "That image could not be read. Choose another file.";
      return;
    }
  }
  state.doc = { name: file.name.slice(0, 120), type: file.type, bytes };
  caption.textContent = `${state.doc.name}, stays in this page`;
}

// ---------- the access record ----------
const REGISTRY = "Registry";

function log(by, who, what, result, ok) {
  const tbody = $("ledger");
  tbody.querySelector(".empty")?.remove();
  const tr = document.createElement("tr");
  const time = new Date(reg.now() * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  for (const [text, cls] of [[time], [who], [what], [result, ok === true ? "ok" : ok === false ? "no" : ""], [by, "by"]]) {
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
  const active = s.consentId !== null && !s.ended;
  const steps = [
    [!s.parcel, "Choose an exchange and seal Ada's passport for it."],
    [s.consentId === null, "Grant consent: what it's for and how long it lasts."],
    [!(s.triedAlone && s.triedSelf), `Play the bribed agent: try to open the passport as ${SARAH} alone, then let her approve her own request.`],
    [!s.grant, `Run a proper review: ${SARAH} requests access, ${BEN} approves.`],
    [!s.opened, `Open the passport as ${SARAH}, with ${BEN}'s approval.`],
    [!s.refusedAfterEnd, "End access: revoke consent or skip past its end date, then try to request access again."],
  ];
  const i = steps.findIndex(([pending]) => pending);
  $("guide-step").textContent = i < 0 ? "Done" : `Step ${i + 1} of ${steps.length}`;
  $("guide-text").textContent = i < 0
    ? "One officer alone could not open Ada's passport, and every request and approval is on her record. Reload the page to start again."
    : steps[i][1];

  $("exchange").disabled = Boolean(s.parcel);
  $("btn-seal").disabled = Boolean(s.parcel);
  if (!s.parcel) $("btn-seal").textContent = `Seal for ${EXCHANGES[Number($("exchange").value)].name}`;
  $("upload").disabled = Boolean(s.parcel);
  $("consent").hidden = !s.parcel;
  $("btn-consent").disabled = s.consentId !== null;
  $("purpose").disabled = $("days").disabled = s.consentId !== null;
  $("access").hidden = s.consentId === null;
  $("btn-revoke").disabled = !active;
  $("btn-expire").disabled = !active;
  $("btn-alone").disabled = !active;
  $("wait-bribed").hidden = s.consentId !== null;
  $("wait-review").hidden = s.consentId !== null;
  $("btn-self").disabled = !active;
  $("btn-request").disabled = s.consentId === null || (s.requestId !== null && !s.ended);
  $("btn-approve").disabled = !active || s.requestId === null || Boolean(s.grant);
  $("btn-deny").disabled = !active || s.requestId === null || Boolean(s.grant);
  $("btn-open").disabled = !s.grant || s.opened || Boolean(s.ended);

  $("consent-state").textContent = s.consentId === null ? ""
    : s.ended === "revoked" ? "Consent revoked. The registry refuses every new request for this document."
    : s.ended === "expired" ? `Consent ended on ${fmtDate(s.expiresAt)}. The registry refuses every new request for this document.`
    : `Shared with ${s.exchange.name} until ${fmtDate(s.expiresAt)}. Every request and approval appears in Ada's access record.`;

  document.querySelectorAll(".officer").forEach((li, k) => {
    li.classList.toggle("active", (k === 0 && s.requestId !== null && !s.opened && !s.ended) || (k === 1 && s.requestId !== null && !s.grant && !s.ended));
  });
}

function renderOfficers(withExchanges = true) {
  $("office-title").textContent = `${DESK.name} compliance desk`;
  const ul = $("officers");
  DESK.officers.forEach((name, k) => {
    const li = document.createElement("li");
    li.className = "officer";
    li.innerHTML = `<strong></strong><span></span>`;
    li.querySelector("strong").textContent = name;
    li.querySelector("span").textContent = `Officer ${k + 1}. Holds 1 of 3 shares.`;
    ul.append(li);
  });
  if (!withExchanges) return;
  const sel = $("exchange");
  EXCHANGES.forEach((x, k) => sel.append(new Option(x.name, String(k))));
}

function refuse(err, who, what) {
  stamp("refused", "Refused", `${err.message} (${err.name})`);
  log(REGISTRY, who, what, `Refused: ${err.name}`, false);
}

// ---------- actions ----------
async function seal() {
  const exchange = EXCHANGES[Number($("exchange").value)];
  $("btn-seal").disabled = true;
  $("btn-seal").textContent = "Sealing...";
  const { parcel, parcelHash } = await createParcel({
    chainId: CHAIN_ID, platformId: exchange.id, officers: exchange.keys, document: state.doc,
  });
  Object.assign(state, { parcel, parcelHash, exchange });
  setDesk(exchange);
  $("cipher").textContent = parcel.ciphertext.slice(0, 1400);
  $("doc-sealed").hidden = false;
  $("doc-caption").textContent = `Encrypted in this browser. What ${exchange.name} stores.`;
  $("fact-hash").textContent = parcelHash;
  $("fact-size").textContent = `${(JSON.stringify(parcel).length / 1024).toFixed(1)} KB, no readable personal data`;
  $("fact-who").textContent = `${exchange.officers.join(", ")} (${exchange.name})`;
  $("fact-shares").replaceChildren(...exchange.officers.map((name, k) => Object.assign(document.createElement("span"), { textContent: `Share ${k + 1}: ${name}` })));
  $("seal-facts").hidden = false;
  $("btn-seal").textContent = "Sealed";
  log("Ada's app", "Ada", `Encrypted ${state.doc.name} for ${exchange.name}; key split 2-of-3, one share sealed to each officer (QoreSeal hybrid: ML-KEM-1024 + X25519)`, "Sealed", true);
  render();
}

function grantConsent(e) {
  e.preventDefault();
  const purpose = $("purpose").value;
  const days = Number($("days").value);
  state.expiresAt = reg.now() + days * DAY;
  state.consentId = reg.grantConsent("Ada", state.exchange.id, state.parcelHash, purpose, state.expiresAt);
  log(REGISTRY, "Ada", `Consent to ${state.exchange.name} for this document: "${purpose}", until ${fmtDate(state.expiresAt)}`, "Granted", true);
  render();
}

function deskCanAct(who, what, crypto = false) {
  if (state.exchange === DESK) return true;
  const message = `${who} works for ${DESK.name}, but Ada sealed this document for ${state.exchange.name}. Reload and choose ${DESK.name} to continue the walkthrough.`;
  if (crypto) {
    stamp("refused", "Refused", `${who} holds no share of this document. ${message}`);
    log(`${who}'s app`, who, what, "Failed: no share for this document", false);
  } else {
    refuse({ name: "NotOfficer", message }, who, what);
  }
  return false;
}

async function openAlone() {
  state.triedAlone = true;
  if (!deskCanAct(SARAH, "Tried to open the passport alone", true)) return render();
  const share = openOwnShare({ parcel: state.parcel, officer: 0, keys: DESK.keys[0] });
  try {
    await decryptWithShares({ parcel: state.parcel, shares: [share] });
    stamp("approved", "Opened", "This should never happen.");
  } catch {
    stamp("refused", "Refused", `${SARAH} decrypted her own share. One share of three cannot rebuild the key.`);
    log(`${SARAH}'s app`, SARAH, "Tried to open the passport with only her own share", "Failed: one share is not enough", false);
  }
  render();
}

function selfApprove() {
  state.triedSelf = true;
  if (!deskCanAct(SARAH, "Asked to open the passport")) return render();
  const rid = reg.requestAccess(SARAH, state.consentId, "Quick look", signedRequest(SARAH, state.consentId, "Quick look"));
  log(REGISTRY, SARAH, `Request #${rid}: "Quick look" (ML-DSA-87 signature checked)`, "Pending");
  try {
    const fake = "0x" + "11".repeat(32);
    reg.approveAccess(SARAH, rid, fake, signedApproval(SARAH, rid, fake));
    stamp("approved", "Approved", "This should never happen.");
  } catch (err) {
    refuse(err, SARAH, `Tried to approve her own request #${rid}`);
  }
  render();
}

function request() {
  const reason = $("reason").value;
  if (!deskCanAct(SARAH, `Asked to open the passport: "${reason}"`)) return render();
  try {
    const rid = reg.requestAccess(SARAH, state.consentId, reason, signedRequest(SARAH, state.consentId, reason));
    state.requestId = rid;
    log(REGISTRY, SARAH, `Request #${rid}: "${reason}" (ML-DSA-87 signature checked)`, "Pending");
    stamp("note", "Pending", `Request #${rid} is on Ada's record. A second officer has to approve it.`);
  } catch (err) {
    if (state.ended) state.refusedAfterEnd = true;
    refuse(err, SARAH, `Asked to open the passport: "${reason}"`);
  }
  render();
}

function approve() {
  const rid = state.requestId;
  const { grant, grantHash } = grantShare({
    parcel: state.parcel, requestId: rid, from: 1, fromKeys: DESK.keys[1], to: 0, toRecipient: DESK.keys[0],
  });
  reg.approveAccess(BEN, rid, grantHash, signedApproval(BEN, rid, grantHash));
  state.grant = grant;
  stamp("approved", "Approved", `${BEN} re-sealed his share to ${SARAH} for request #${rid} only, and signed the approval with his ML-DSA-87 key.`);
  log(REGISTRY, BEN, `Approved request #${rid} (ML-DSA-87 signature checked); fingerprint of his re-sealed share ${grantHash.slice(0, 12)}...`, "Approved", true);
  render();
}

function deny() {
  const rid = state.requestId;
  try {
    reg.denyAccess(BEN, rid);
  } catch (err) {
    return refuse(err, BEN, `Tried to deny request #${rid}`);
  }
  state.requestId = null;
  stamp("note", "Denied", `${BEN} denied request #${rid}. No share was handed over. ${SARAH} can file a new request.`);
  log(REGISTRY, BEN, `Denied request #${rid}`, "Denied", false);
  render();
}

let openedUrl = null;

async function openDoc() {
  const rid = state.requestId;
  // Sarah's app checks the registry's record first: approved, by Ben, for her, consent active.
  const approval = { request: reg.requests[rid], consent: reg.consents[state.consentId], consentActive: reg.isActive(state.consentId) };
  const doc = await openWithGrant({
    parcel: state.parcel, requestId: rid, officer: 0, keys: DESK.keys[0], grant: state.grant, from: 1, approval,
  });
  if (openedUrl) URL.revokeObjectURL(openedUrl);
  if (doc.type === "application/pdf") {
    openedUrl = null;
    $("opened-img").removeAttribute("src");
    $("opened-img").alt = `${doc.name} opened (${doc.bytes.length} bytes). PDFs are not previewed here.`;
  } else {
    openedUrl = URL.createObjectURL(new Blob([doc.bytes], { type: doc.type }));
    $("opened-img").src = openedUrl;
  }
  $("opened").hidden = false;
  state.opened = true;
  stamp("approved", "Opened", "Two shares from two officers, for one request on Ada's record.");
  log(`${SARAH}'s app`, SARAH, `Opened ${doc.name} with ${BEN}'s approval (request #${rid}). Opening happens on her device, so the registry records the approval, not the opening.`, "Opened", true);
  render();
}

function endAccess(kind) {
  if (kind === "revoked") {
    reg.revokeConsent("Ada", state.consentId);
    log(REGISTRY, "Ada", "Revoked consent", "Revoked", true);
    stamp("note", "Revoked", "Ada withdrew consent. The registry refuses every new request for this document.");
  } else {
    clockOffset = state.expiresAt - Math.floor(Date.now() / 1000) + DAY;
    log("Registry rule", "Ada", `Consent passed its end date, ${fmtDate(state.expiresAt)}. The contract treats it as inactive from then on.`, "Expired", true);
    stamp("note", "Expired", "Consent ran out. The registry refuses every new request for this document.");
  }
  state.ended = kind;
  state.requestId = null;
  $("opened").hidden = true;
  if (openedUrl) { URL.revokeObjectURL(openedUrl); openedUrl = null; }
  $("opened-img").removeAttribute("src");
  render();
}

// The live testnet run is written into index.html at build time (vite.config.mjs).

// ---------- start ----------
renderOfficers();
state.doc = await drawSpecimen();
$("upload").addEventListener("change", (e) => e.target.files[0] && useUpload(e.target.files[0]));
$("exchange").addEventListener("change", render);
$("btn-seal").addEventListener("click", seal);
$("consent").addEventListener("submit", grantConsent);
$("btn-revoke").addEventListener("click", () => endAccess("revoked"));
$("btn-expire").addEventListener("click", () => endAccess("expired"));
$("btn-alone").addEventListener("click", openAlone);
$("btn-self").addEventListener("click", selfApprove);
$("btn-request").addEventListener("click", request);
$("btn-approve").addEventListener("click", approve);
$("btn-deny").addEventListener("click", deny);
$("btn-open").addEventListener("click", openDoc);
render();
