import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSealKeys } from "@qorechain/qoreseal";
import {
  createParcel, parcelHash, openOwnShare, grantShare, openWithGrant, decryptWithShares, fromB64, toB64,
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
  const { parcel } = await createParcel({ chainId, platformId: 0, officers: onChain, document: passport });
  const { grant } = grantShare({ parcel, requestId: 3, from: 2, fromKeys: officers[2], to: 1, toRecipient: onChain[1] });
  const doc = await openWithGrant({ parcel, requestId: 3, officer: 1, keys: officers[1], grant, from: 2 });
  assert.deepEqual(doc.bytes, passport.bytes);
});
