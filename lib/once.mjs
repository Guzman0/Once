// Once: the cryptography.
//
// A user's ID document is encrypted once, on their own device, with a fresh
// document key (AES-256-GCM). That key is split 2-of-3 (Shamir) and each share
// is sealed with QoreSeal (ML-KEM-1024 + X25519) to one of the platform's
// three compliance officers. No single officer can rebuild the key.
//
// To open a document, one officer asks and a second approves: the approver
// opens their own share and re-seals it to the requester, bound to that one
// access request. The requester then holds two shares, rebuilds the key and
// reads the document. Every request and approval is recorded on QoreChain
// (see contracts/OnceRegistry.sol).
//
// Everything here runs offline, in Node or a browser. Nothing readable ever
// leaves the device that holds the keys.

import { gcm } from "@noble/ciphers/aes.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { seal, open, recipientOf, parseEnvelope } from "@qorechain/qoreseal";
import { split, combine } from "shamir-secret-sharing";

export const VERSION = 1;
export const OFFICERS = 3;
export const THRESHOLD = 2;
export const PURPOSE_SHARE = "once-share";
export const PURPOSE_GRANT = "once-grant";
/** Largest document accepted: ID scans and PDFs, not archives. */
export const MAX_DOC_BYTES = 10 * 1024 * 1024;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------- small helpers ----------

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

// Base64 and hex without Node's Buffer, so this file runs in browsers too.
export function toB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromB64(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toHex(bytes) {
  return "0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** SHA-256 as a 0x-prefixed hex string (fits a Solidity bytes32). */
export function hash32(bytes) {
  return toHex(sha256(bytes));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// What every ciphertext is bound to. Changing any field makes it refuse to open,
// so a share or a grant cannot be replayed into another document or request.
function docAad({ chainId, platformId, docId }) {
  return enc.encode(`once-v${VERSION}|doc|${chainId}|${platformId}|${docId}`);
}

function shareAad({ chainId, platformId, docId, officer }) {
  return enc.encode(`once-v${VERSION}|share|${chainId}|${platformId}|${docId}|${officer}`);
}

function grantAad({ chainId, platformId, docId, requestId, from, to }) {
  return enc.encode(`once-v${VERSION}|grant|${chainId}|${platformId}|${docId}|${requestId}|${from}->${to}`);
}

// Sealing mode. QoreSeal's default, "hybrid", combines ML-KEM-1024 with X25519
// and needs each recipient's X25519 key, which comes from a recipient card.
// "mlkem" seals to the ML-KEM-1024 key alone, which is all the chain's key
// registry publishes. The mode is chosen once per parcel, explicitly, and
// recorded in it; nothing falls back silently, and an envelope sealed in any
// other mode than the parcel's is refused when opened.
export const MODES = ["hybrid", "mlkem"];

function checkMode(mode, recipients) {
  if (!MODES.includes(mode)) throw new Error(`mode must be "hybrid" or "mlkem" (got ${mode})`);
  if (mode === "hybrid" && recipients.some((r) => !(r.x25519PublicKey instanceof Uint8Array))) {
    throw new Error('hybrid sealing needs every recipient\'s X25519 key (from a recipient card); to seal to the ML-KEM-1024 keys in the chain\'s registry alone, pass mode: "mlkem" explicitly');
  }
}

function checkEnvelopeMode(envelope, mode, what) {
  const got = parseEnvelope(envelope).mode;
  if (got !== mode) throw new Error(`${what} was sealed in ${got} mode, but this parcel uses ${mode}: refused`);
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Three officers must mean three different keys. Two shares sealed to one key
// would put two shares in one pair of hands and defeat the 2-of-3 split.
function checkDistinctKeys(officers) {
  for (const field of ["mlkemPublicKey", "x25519PublicKey"]) {
    const keys = officers.map((o) => o[field]).filter(Boolean);
    for (let i = 0; i < keys.length; i++) {
      for (let j = 0; j < i; j++) {
        if (same(keys[i], keys[j])) throw new Error(`officers ${j} and ${i} have the same ${field === "mlkemPublicKey" ? "ML-KEM-1024" : "X25519"} key: each share must go to a different key`);
      }
    }
  }
}

function checkOfficer(i) {
  if (!Number.isInteger(i) || i < 0 || i >= OFFICERS) throw new Error(`officer index must be 0, 1 or 2 (got ${i})`);
}

// ---------- the parcel: what the user hands to a platform ----------

/**
 * Encrypt a document for a platform.
 *
 * @param {object} args
 * @param {string} args.chainId      e.g. "qorechain-diana"
 * @param {string|number} args.platformId  the platform's id in OnceRegistry
 * @param {Array<{mlkemPublicKey: Uint8Array, x25519PublicKey?: Uint8Array}>} args.officers
 *        the three officers' sealing keys, in the order registered on chain; three different keys
 * @param {{name: string, type: string, bytes: Uint8Array}} args.document
 * @param {"hybrid"|"mlkem"} [args.mode="hybrid"] QoreSeal mode for every envelope of this parcel.
 *        "hybrid" needs each officer's X25519 key; "mlkem" must be asked for explicitly.
 * @returns {Promise<{parcel: object, parcelHash: string}>}
 */
export async function createParcel({ chainId, platformId, officers, document, mode = "hybrid" }) {
  if (!Array.isArray(officers) || officers.length !== OFFICERS) throw new Error(`a platform needs exactly ${OFFICERS} officers`);
  if (!(document?.bytes instanceof Uint8Array) || document.bytes.length === 0) throw new Error("document.bytes must be a non-empty Uint8Array");
  if (document.bytes.length > MAX_DOC_BYTES) throw new Error(`the document is larger than ${MAX_DOC_BYTES / 1024 / 1024} MB`);
  checkMode(mode, officers);
  checkDistinctKeys(officers);
  const docId = toHex(randomBytes(16)).slice(2);
  const ctx = { chainId, platformId: String(platformId), docId };

  // 1. Encrypt the document (and its name and type) with a fresh key.
  // 2. Split the key 2-of-3 and seal each share to one officer.
  // The key and the shares are wiped when this finishes, whether it succeeds or not.
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  let shares = [];
  let ciphertext, envelopes;
  try {
    const meta = enc.encode(JSON.stringify({ name: String(document.name ?? ""), type: String(document.type ?? ""), size: document.bytes.length }));
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, meta.length);
    ciphertext = gcm(key, nonce, docAad(ctx)).encrypt(concat(len, meta, document.bytes));
    shares = await split(key, OFFICERS, THRESHOLD);
    envelopes = shares.map((share, officer) =>
      toB64(seal({
        chainId,
        purpose: PURPOSE_SHARE,
        recipients: [recipientOf(officers[officer])],
        mode,
        plaintext: share,
        aad: shareAad({ ...ctx, officer }),
      })),
    );
  } finally {
    key.fill(0);
    shares.forEach((sh) => sh.fill(0));
  }

  const parcel = {
    once: VERSION,
    chainId,
    platformId: ctx.platformId,
    docId,
    mode,
    nonce: toB64(nonce),
    ciphertext: toB64(ciphertext),
    shares: envelopes,
  };
  return { parcel, parcelHash: parcelHash(parcel) };
}

/** The fingerprint recorded on chain when consent is granted. */
export function parcelHash(parcel) {
  const canonical = JSON.stringify({
    once: parcel.once, chainId: parcel.chainId, platformId: parcel.platformId, docId: parcel.docId,
    mode: parcel.mode, nonce: parcel.nonce, ciphertext: parcel.ciphertext, shares: parcel.shares,
  });
  return hash32(enc.encode(canonical));
}

function ctxOf(parcel) {
  if (parcel?.once !== VERSION) throw new Error("not a Once parcel (or an unsupported version)");
  if (!MODES.includes(parcel.mode)) throw new Error("the parcel does not say how it was sealed (mode)");
  return { chainId: parcel.chainId, platformId: parcel.platformId, docId: parcel.docId };
}

// ---------- officers ----------

/** An officer opens the one share sealed to them. One share alone reveals nothing. */
export function openOwnShare({ parcel, officer, keys }) {
  checkOfficer(officer);
  const ctx = ctxOf(parcel);
  const envelope = fromB64(parcel.shares[officer]);
  checkEnvelopeMode(envelope, parcel.mode, "this share");
  return open({
    chainId: ctx.chainId,
    purpose: PURPOSE_SHARE,
    envelope,
    keys,
    aad: shareAad({ ...ctx, officer }),
  });
}

/**
 * The approving officer re-seals their share to the requesting officer, bound to
 * one access request. Its hash is what `approveAccess` records on chain.
 */
export function grantShare({ parcel, requestId, from, fromKeys, to, toRecipient }) {
  checkOfficer(from);
  checkOfficer(to);
  if (from === to) throw new Error("an officer cannot approve their own request");
  const ctx = ctxOf(parcel);
  checkMode(parcel.mode, [toRecipient]);
  const share = openOwnShare({ parcel, officer: from, keys: fromKeys });
  try {
    const envelope = seal({
      chainId: ctx.chainId,
      purpose: PURPOSE_GRANT,
      recipients: [recipientOf(toRecipient)],
      mode: parcel.mode,
      plaintext: share,
      aad: grantAad({ ...ctx, requestId: String(requestId), from, to }),
    });
    return { grant: toB64(envelope), grantHash: hash32(envelope) };
  } finally {
    share.fill(0);
  }
}

/**
 * Check an access request as the registry reports it before opening anything:
 * approved, made by this officer, decided by `from`, for this parcel, with
 * consent still active, and with exactly this grant. Pass the values read from
 * OnceRegistry (getRequest, getConsent, isActive).
 */
export function checkApproval({ request, consent, consentActive, parcel, officer, from, grant }) {
  const status = typeof request.status === "string" ? request.status : ["none", "pending", "approved", "denied"][Number(request.status)];
  if (status !== "approved") throw new Error(`request is ${status}, not approved`);
  if (!consentActive) throw new Error("consent was revoked or has ended: not opening");
  if (Number(request.requesterIndex) !== officer) throw new Error("this request was made by another officer");
  if (Number(request.deciderIndex) !== from) throw new Error("this request was approved by another officer than the grant claims");
  if (consent && String(consent.parcelHash).toLowerCase() !== parcelHash(parcel)) throw new Error("consent was given for another parcel");
  if (hash32(fromB64(grant)) !== String(request.grantHash).toLowerCase()) throw new Error("this grant is not the one approved on chain");
}

/**
 * The requesting officer opens the document with their own share plus one grant.
 * With `approval` (the registry's view of the request and consent), it refuses
 * to open unless checkApproval passes. Throws if the grant was made for another
 * document, request or officer, or sealed in another mode than the parcel.
 */
export async function openWithGrant({ parcel, requestId, officer, keys, grant, from, expectedGrantHash, approval }) {
  checkOfficer(officer);
  checkOfficer(from);
  const ctx = ctxOf(parcel);
  const grantBytes = fromB64(grant);
  if (approval) checkApproval({ ...approval, parcel, officer, from, grant });
  if (expectedGrantHash && hash32(grantBytes) !== expectedGrantHash.toLowerCase()) {
    throw new Error("this grant is not the one approved on chain");
  }
  checkEnvelopeMode(grantBytes, parcel.mode, "this grant");
  let mine, theirs;
  try {
    mine = openOwnShare({ parcel, officer, keys });
    theirs = open({
      chainId: ctx.chainId,
      purpose: PURPOSE_GRANT,
      envelope: grantBytes,
      keys,
      aad: grantAad({ ...ctx, requestId: String(requestId), from, to: officer }),
    });
    return await decryptWithShares({ parcel, shares: [mine, theirs] });
  } finally {
    mine?.fill(0);
    theirs?.fill(0);
  }
}

/** Rebuild the document key from shares and decrypt. Fails with fewer than two genuine shares. */
export async function decryptWithShares({ parcel, shares }) {
  const ctx = ctxOf(parcel);
  if (shares.length < THRESHOLD) throw new Error(`at least ${THRESHOLD} shares are needed to open a document`);
  for (let i = 0; i < shares.length; i++) {
    for (let j = 0; j < i; j++) {
      if (same(shares[i], shares[j])) throw new Error("the same share was given twice: two different shares are needed");
    }
  }
  const key = await combine(shares);
  try {
    const plain = gcm(key, fromB64(parcel.nonce), docAad(ctx)).decrypt(fromB64(parcel.ciphertext));
    const metaLen = new DataView(plain.buffer, plain.byteOffset, 4).getUint32(0);
    const meta = JSON.parse(dec.decode(plain.subarray(4, 4 + metaLen)));
    return { ...meta, bytes: plain.slice(4 + metaLen) };
  } catch {
    throw new Error("the document did not open: the shares are wrong or the parcel was changed");
  } finally {
    key.fill(0);
  }
}
