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
import { seal, open, recipientOf } from "@qorechain/qoreseal";
import { split, combine } from "shamir-secret-sharing";

export const VERSION = 1;
export const OFFICERS = 3;
export const THRESHOLD = 2;
export const PURPOSE_SHARE = "once-share";
export const PURPOSE_GRANT = "once-grant";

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

// QoreSeal's hybrid mode (ML-KEM-1024 + X25519) needs the recipient's X25519 key,
// which comes from a recipient card. With only the key published in the chain's
// KEM registry, seal with ML-KEM-1024 alone.
function sealMode(recipient) {
  return recipient.x25519PublicKey ? "hybrid" : "mlkem";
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
 *        the three officers' sealing keys, in the order registered on chain. With an
 *        X25519 key (from a recipient card) a share is sealed hybrid; with only the
 *        ML-KEM-1024 key from the chain's registry, it is sealed with ML-KEM-1024 alone.
 * @param {{name: string, type: string, bytes: Uint8Array}} args.document
 * @returns {Promise<{parcel: object, parcelHash: string}>}
 */
export async function createParcel({ chainId, platformId, officers, document }) {
  if (!Array.isArray(officers) || officers.length !== OFFICERS) throw new Error(`a platform needs exactly ${OFFICERS} officers`);
  const docId = toHex(randomBytes(16)).slice(2);
  const ctx = { chainId, platformId: String(platformId), docId };

  // 1. Encrypt the document (and its name and type) with a fresh key.
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const meta = enc.encode(JSON.stringify({ name: document.name, type: document.type, size: document.bytes.length }));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, meta.length);
  const ciphertext = gcm(key, nonce, docAad(ctx)).encrypt(concat(len, meta, document.bytes));

  // 2. Split the key 2-of-3 and seal each share to one officer.
  const shares = await split(key, OFFICERS, THRESHOLD);
  const envelopes = shares.map((share, officer) =>
    toB64(seal({
      chainId,
      purpose: PURPOSE_SHARE,
      recipients: [recipientOf(officers[officer])],
      mode: sealMode(officers[officer]),
      plaintext: share,
      aad: shareAad({ ...ctx, officer }),
    })),
  );
  key.fill(0);
  shares.forEach((s) => s.fill(0));

  const parcel = {
    once: VERSION,
    chainId,
    platformId: ctx.platformId,
    docId,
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
    nonce: parcel.nonce, ciphertext: parcel.ciphertext, shares: parcel.shares,
  });
  return hash32(enc.encode(canonical));
}

function ctxOf(parcel) {
  if (parcel?.once !== VERSION) throw new Error("not a Once parcel (or an unsupported version)");
  return { chainId: parcel.chainId, platformId: parcel.platformId, docId: parcel.docId };
}

// ---------- officers ----------

/** An officer opens the one share sealed to them. One share alone reveals nothing. */
export function openOwnShare({ parcel, officer, keys }) {
  checkOfficer(officer);
  const ctx = ctxOf(parcel);
  return open({
    chainId: ctx.chainId,
    purpose: PURPOSE_SHARE,
    envelope: fromB64(parcel.shares[officer]),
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
  const share = openOwnShare({ parcel, officer: from, keys: fromKeys });
  const envelope = seal({
    chainId: ctx.chainId,
    purpose: PURPOSE_GRANT,
    recipients: [recipientOf(toRecipient)],
    mode: sealMode(toRecipient),
    plaintext: share,
    aad: grantAad({ ...ctx, requestId: String(requestId), from, to }),
  });
  share.fill(0);
  return { grant: toB64(envelope), grantHash: hash32(envelope) };
}

/**
 * The requesting officer opens the document with their own share plus one grant.
 * Throws if the grant was made for another document, request or officer, or if
 * its hash does not match the one approved on chain.
 */
export async function openWithGrant({ parcel, requestId, officer, keys, grant, from, expectedGrantHash }) {
  checkOfficer(officer);
  checkOfficer(from);
  const ctx = ctxOf(parcel);
  const grantBytes = fromB64(grant);
  if (expectedGrantHash && hash32(grantBytes) !== expectedGrantHash.toLowerCase()) {
    throw new Error("this grant is not the one approved on chain");
  }
  const mine = openOwnShare({ parcel, officer, keys });
  const theirs = open({
    chainId: ctx.chainId,
    purpose: PURPOSE_GRANT,
    envelope: grantBytes,
    keys,
    aad: grantAad({ ...ctx, requestId: String(requestId), from, to: officer }),
  });
  return decryptWithShares({ parcel, shares: [mine, theirs] });
}

/** Rebuild the document key from shares and decrypt. Fails with fewer than two genuine shares. */
export async function decryptWithShares({ parcel, shares }) {
  const ctx = ctxOf(parcel);
  if (shares.length < THRESHOLD) throw new Error(`at least ${THRESHOLD} shares are needed to open a document`);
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
