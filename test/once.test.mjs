import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSealKeys } from "@qorechain/qoreseal";
import {
  createParcel, parcelHash, openOwnShare, grantShare, openWithGrant, decryptWithShares, checkApproval, fromB64, toB64, MAX_DOC_BYTES,
} from "../lib/once.mjs";

const chainId = "qorechain-diana";
const officers = [generateSealKeys(), generateSealKeys(), generateSealKeys()];
const outsider = generateSealKeys();
const passport = { name: "passport.jpg", type: "image/jpeg", bytes: new TextEncoder().encode("PASSPORT SCAN: A1234567, Ada Example, 1990-01-01") };

async function newParcel() {
  return createParcel({ chainId, platformId: 7, officers, document: passport });
}

test("two officers together open the document", async () => {
  const { parcel } = await newParcel();
  const { grant, grantHash } = grantShare({ parcel, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  const doc = await openWithGrant({ parcel, requestId: 1, officer: 0, keys: officers[0], grant, from: 1, expectedGrantHash: grantHash });
  assert.equal(doc.name, "passport.jpg");
  assert.equal(doc.type, "image/jpeg");
  assert.deepEqual(doc.bytes, passport.bytes);
});

test("any two of the three officers work", async () => {
  const { parcel } = await newParcel();
  for (const [to, from] of [[0, 2], [2, 1], [1, 0]]) {
    const { grant } = grantShare({ parcel, requestId: 9, from, fromKeys: officers[from], to, toRecipient: officers[to] });
    const doc = await openWithGrant({ parcel, requestId: 9, officer: to, keys: officers[to], grant, from });
    assert.deepEqual(doc.bytes, passport.bytes);
  }
});

test("a single officer (the bribed agent) cannot open the document", async () => {
  const { parcel } = await newParcel();
  const share = openOwnShare({ parcel, officer: 0, keys: officers[0] });
  await assert.rejects(decryptWithShares({ parcel, shares: [share] }), /at least 2 shares/);
  // Guessing a second share does not help either.
  const fake = new Uint8Array(share.length);
  globalThis.crypto.getRandomValues(fake);
  fake[fake.length - 1] = share[share.length - 1] === 1 ? 2 : 1; // a different x-coordinate
  await assert.rejects(decryptWithShares({ parcel, shares: [share, fake] }), /did not open/);
});

test("an officer cannot open another officer's share", async () => {
  const { parcel } = await newParcel();
  assert.throws(() => openOwnShare({ parcel, officer: 1, keys: officers[0] }));
});

test("someone outside the platform cannot open any share", async () => {
  const { parcel } = await newParcel();
  for (const officer of [0, 1, 2]) assert.throws(() => openOwnShare({ parcel, officer, keys: outsider }));
});

test("a grant cannot be reused for another request", async () => {
  const { parcel } = await newParcel();
  const { grant } = grantShare({ parcel, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  await assert.rejects(openWithGrant({ parcel, requestId: 2, officer: 0, keys: officers[0], grant, from: 1 }));
});

test("a grant cannot be reused for another document", async () => {
  const a = await newParcel();
  const b = await newParcel();
  const { grant } = grantShare({ parcel: a.parcel, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  await assert.rejects(openWithGrant({ parcel: b.parcel, requestId: 1, officer: 0, keys: officers[0], grant, from: 1 }));
});

test("a grant must match the hash approved on chain", async () => {
  const { parcel } = await newParcel();
  const { grant } = grantShare({ parcel, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  const wrong = "0x" + "11".repeat(32);
  await assert.rejects(openWithGrant({ parcel, requestId: 1, officer: 0, keys: officers[0], grant, from: 1, expectedGrantHash: wrong }), /not the one approved/);
});

test("an officer cannot approve their own request", async () => {
  const { parcel } = await newParcel();
  assert.throws(() => grantShare({ parcel, requestId: 1, from: 0, fromKeys: officers[0], to: 0, toRecipient: officers[0] }), /own request/);
});

test("a changed parcel does not open and its fingerprint changes", async () => {
  const { parcel, parcelHash: h } = await newParcel();
  const ct = fromB64(parcel.ciphertext);
  ct[10] ^= 1;
  const tampered = { ...parcel, ciphertext: toB64(ct) };
  assert.notEqual(parcelHash(tampered), h);
  const { grant } = grantShare({ parcel: tampered, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  await assert.rejects(openWithGrant({ parcel: tampered, requestId: 1, officer: 0, keys: officers[0], grant, from: 1 }), /did not open/);
});

test("the parcel holds no readable personal data", async () => {
  const { parcel } = await newParcel();
  const text = JSON.stringify(parcel);
  for (const secret of ["A1234567", "Ada Example", "passport.jpg"]) assert.ok(!text.includes(secret), `${secret} leaked`);
});

test("works with officers known only by their on-chain ML-KEM-1024 key", async () => {
  const onChain = officers.map((k) => ({ mlkemPublicKey: k.mlkemPublicKey }));
  const { parcel } = await createParcel({ chainId, platformId: 0, officers: onChain, document: passport, mode: "mlkem" });
  assert.equal(parcel.mode, "mlkem");
  const { grant } = grantShare({ parcel, requestId: 3, from: 2, fromKeys: officers[2], to: 1, toRecipient: onChain[1] });
  const doc = await openWithGrant({ parcel, requestId: 3, officer: 1, keys: officers[1], grant, from: 2 });
  assert.deepEqual(doc.bytes, passport.bytes);
});

// ---------- hardening ----------

const mlkemOnly = (k) => ({ mlkemPublicKey: k.mlkemPublicKey });

test("hybrid is the default and never falls back silently", async () => {
  const { parcel } = await newParcel();
  assert.equal(parcel.mode, "hybrid");
  await assert.rejects(
    createParcel({ chainId, platformId: 0, officers: officers.map(mlkemOnly), document: passport }),
    /hybrid sealing needs every recipient's X25519 key/,
  );
});

test("an ML-KEM-only parcel cannot be granted to someone without asking for it", async () => {
  const { parcel } = await newParcel(); // hybrid
  assert.throws(() => grantShare({ parcel, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: mlkemOnly(officers[0]) }), /X25519/);
});

test("an envelope sealed in another mode than the parcel says is refused", async () => {
  const { parcel } = await newParcel(); // hybrid envelopes
  const relabelled = { ...parcel, mode: "mlkem" };
  assert.throws(() => openOwnShare({ parcel: relabelled, officer: 0, keys: officers[0] }), /sealed in hybrid mode, but this parcel uses mlkem/);
  assert.notEqual(parcelHash(relabelled), parcelHash(parcel));
});

test("three officers must have three different keys", async () => {
  const twice = [officers[0], officers[0], officers[2]];
  await assert.rejects(createParcel({ chainId, platformId: 0, officers: twice, document: passport }), /same ML-KEM-1024 key/);
  const sameMlkem = [mlkemOnly(officers[1]), mlkemOnly(officers[1]), mlkemOnly(officers[2])];
  await assert.rejects(createParcel({ chainId, platformId: 0, officers: sameMlkem, document: passport, mode: "mlkem" }), /same ML-KEM-1024 key/);
});

test("the same share given twice does not count as two", async () => {
  const { parcel } = await newParcel();
  const share = openOwnShare({ parcel, officer: 0, keys: officers[0] });
  await assert.rejects(decryptWithShares({ parcel, shares: [share, share.slice()] }), /same share was given twice/);
});

test("the document must be bytes", async () => {
  await assert.rejects(createParcel({ chainId, platformId: 0, officers, document: { name: "x", type: "text/plain", bytes: "not bytes" } }), /non-empty Uint8Array/);
  await assert.rejects(createParcel({ chainId, platformId: 0, officers, document: { name: "x", type: "text/plain", bytes: new Uint8Array() } }), /non-empty Uint8Array/);
});

test("opening checks the registry's record of the request first", async () => {
  const { parcel, parcelHash: ph } = await newParcel();
  const { grant, grantHash } = grantShare({ parcel, requestId: 5, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  const good = { request: { status: 2n, requesterIndex: 0n, deciderIndex: 1n, grantHash }, consent: { parcelHash: ph }, consentActive: true };
  const args = { parcel, requestId: 5, officer: 0, keys: officers[0], grant, from: 1 };
  const doc = await openWithGrant({ ...args, approval: good });
  assert.deepEqual(doc.bytes, passport.bytes);
  const bad = [
    [{ ...good, request: { ...good.request, status: 1n } }, /pending, not approved/],
    [{ ...good, consentActive: false }, /revoked or has ended/],
    [{ ...good, request: { ...good.request, requesterIndex: 2n } }, /made by another officer/],
    [{ ...good, request: { ...good.request, deciderIndex: 2n } }, /approved by another officer/],
    [{ ...good, consent: { parcelHash: "0x" + "00".repeat(32) } }, /another parcel/],
    [{ ...good, request: { ...good.request, grantHash: "0x" + "00".repeat(32) } }, /not the one approved/],
  ];
  for (const [approval, err] of bad) await assert.rejects(openWithGrant({ ...args, approval }), err);
  assert.doesNotThrow(() => checkApproval({ ...good, parcel, officer: 0, from: 1, grant }));
});

// ---------- audit additions ----------

test("all three shares together also open the document", async () => {
  const { parcel } = await newParcel();
  const shares = [0, 1, 2].map((i) => openOwnShare({ parcel, officer: i, keys: officers[i] }));
  const doc = await decryptWithShares({ parcel, shares });
  assert.deepEqual(doc.bytes, passport.bytes);
});

test("shares from two different documents never combine", async () => {
  const a = await newParcel();
  const b = await newParcel();
  const mixed = [openOwnShare({ parcel: a.parcel, officer: 0, keys: officers[0] }), openOwnShare({ parcel: b.parcel, officer: 1, keys: officers[1] })];
  await assert.rejects(decryptWithShares({ parcel: a.parcel, shares: mixed }), /did not open/);
});

test("a parcel moved to another chain or platform does not open", async () => {
  const { parcel } = await newParcel();
  for (const moved of [{ ...parcel, chainId: "qorechain-vladi" }, { ...parcel, platformId: "8" }]) {
    assert.throws(() => openOwnShare({ parcel: moved, officer: 0, keys: officers[0] }));
  }
  const { grant } = grantShare({ parcel, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  await assert.rejects(openWithGrant({ parcel: { ...parcel, chainId: "qorechain-vladi" }, requestId: 1, officer: 0, keys: officers[0], grant, from: 1 }));
});

test("a grant cannot be redirected to another officer", async () => {
  const { parcel } = await newParcel();
  const { grant } = grantShare({ parcel, requestId: 1, from: 1, fromKeys: officers[1], to: 0, toRecipient: officers[0] });
  await assert.rejects(openWithGrant({ parcel, requestId: 1, officer: 2, keys: officers[2], grant, from: 1 }));
});

test("malformed envelopes, grants and keys are refused", async () => {
  const { parcel } = await newParcel();
  const broken = { ...parcel, shares: [toB64(new Uint8Array(40)), ...parcel.shares.slice(1)] };
  assert.throws(() => openOwnShare({ parcel: broken, officer: 0, keys: officers[0] }));
  await assert.rejects(openWithGrant({ parcel, requestId: 1, officer: 0, keys: officers[0], grant: toB64(new Uint8Array(64)), from: 1 }));
  const badKey = [{ mlkemPublicKey: new Uint8Array(1568) }, mlkemOnly(officers[1]), mlkemOnly(officers[2])];
  await assert.rejects(createParcel({ chainId, platformId: 0, officers: badKey, document: passport, mode: "mlkem" }));
  await assert.rejects(createParcel({ chainId, platformId: 0, officers: officers.slice(0, 2), document: passport }), /exactly 3 officers/);
  assert.throws(() => openOwnShare({ parcel: { ...parcel, once: 2 }, officer: 0, keys: officers[0] }), /not a Once parcel/);
});

test("documents over the size limit are refused", async () => {
  const big = { name: "big.pdf", type: "application/pdf", bytes: new Uint8Array(MAX_DOC_BYTES + 1) };
  await assert.rejects(createParcel({ chainId, platformId: 0, officers, document: big }), /larger than 10 MB/);
});
