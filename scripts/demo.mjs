// The whole Once story, offline: real ML-KEM-1024 sealing, real 2-of-3 key
// splitting, real ML-DSA-87 signatures, and the real OnceRegistry contract on
// an in-memory EVM. QoreChain's PQC precompiles are stood in for locally (see
// lib/localpqc.mjs); on testnet the real ones verify the signatures.
//
//   npm run demo
//
// The live version runs the same steps on QoreChain testnet.

import ganache from "ganache";
import { randomBytes } from "node:crypto";
import { BrowserProvider, ContractFactory } from "ethers";
import { generateSealKeys } from "@qorechain/qoreseal";
import { pqKeyFromSeed } from "@qorechain/qoresign";
import { installLocalPqc } from "../lib/localpqc.mjs";
import { signRequestArgs, signApprovalArgs } from "../lib/pqsign.mjs";
import { compile } from "./compile.mjs";
import { createParcel, openOwnShare, grantShare, openWithGrant, decryptWithShares } from "../lib/once.mjs";

const c = { b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m` };
const step = (n, s) => console.log(`\n${c.b(`${n}.`)} ${c.b(s)}`);
const short = (a) => `${a.slice(0, 8)}…${a.slice(-4)}`;
const chainId = "qorechain-diana";

// ---------- a local chain with the registry ----------
const artifact = compile();
const provider = new BrowserProvider(ganache.provider({ logging: { quiet: true }, chain: { hardfork: "shanghai" } }));
const [ada, admin, sarah, ben, tom] = await provider.listAccounts();
const pqc = await installLocalPqc(provider, admin);
const registry = await (await new ContractFactory(artifact.abi, artifact.bytecode, admin).deploy(chainId)).waitForDeployment();
const as = (s) => registry.connect(s);

// Each officer's sealing keys and ML-DSA-87 signing key (on testnet: derived
// from their wallet and registered on chain, with proof of possession).
const officers = [
  { name: "Sarah", signer: sarah, keys: generateSealKeys(), pq: pqKeyFromSeed(randomBytes(32)) },
  { name: "Ben", signer: ben, keys: generateSealKeys(), pq: pqKeyFromSeed(randomBytes(32)) },
  { name: "Tom", signer: tom, keys: generateSealKeys(), pq: pqKeyFromSeed(randomBytes(32)) },
];
for (const o of officers) await pqc.registerKey(o.signer.address, o.pq);
const dec = (h) => new TextDecoder().decode(Buffer.from(h.slice(2), "hex"));

// Sign a request or approval with an ML-DSA-87 key; the local verify stand-in
// accepts it only if real ML-DSA-87 verification passes against that key.
async function request(o, consentId, reason) {
  const args = await signRequestArgs(as(o.signer), { officer: o.signer.address, keypair: o.pq, chainId, consentId, reason });
  await pqc.accept(o.pq, chainId, dec(await registry.requestText(consentId, o.signer.address, await registry.requestNonce(o.signer.address), reason)), args[2]);
  return args;
}
async function signedApproval(o, requestId, grantHash, keypair = o.pq) {
  const args = await signApprovalArgs(as(o.signer), { officer: o.signer.address, keypair, chainId, requestId, grantHash });
  await pqc.accept(o.pq, chainId, dec(await registry.approvalText(requestId, o.signer.address, grantHash)), args[2]);
  return args;
}
const refusal = async (fn) => { try { await fn(); return null; } catch (e) { return e?.revert?.name ?? "refused"; } };

console.log(c.b("\nOnce: KYC you hand over once, that no single insider can read.\n"));
console.log(c.d(`OnceRegistry deployed at ${await registry.getAddress()} (local EVM)`));

step(1, "An exchange registers its three compliance officers");
await (await as(admin).registerPlatform("Example Exchange", officers.map((o) => o.signer.address))).wait();
officers.forEach((o, i) => console.log(`   officer ${i}: ${o.name.padEnd(6)} ${short(o.signer.address)}`));

step(2, "Ada seals her passport on her own device");
const passport = { name: "passport.jpg", type: "image/jpeg", bytes: new TextEncoder().encode("PASSPORT A1234567 | Ada Example | born 1990-01-01") };
const { parcel, parcelHash } = await createParcel({ chainId, platformId: 0, officers: officers.map((o) => o.keys), document: passport });
console.log(`   document encrypted with a fresh key; the key split 2-of-3, one share sealed to each officer (ML-KEM-1024)`);
console.log(`   parcel: ${JSON.stringify(parcel).length} bytes, no readable personal data; fingerprint ${short(parcelHash)}`);

step(3, "Ada grants consent on chain: who, why, until when");
const expiry = (await provider.getBlock("latest")).timestamp + 90 * 86400;
const consentId = await as(ada).grantConsent.staticCall(0, parcelHash, "account opening", expiry);
await (await as(ada).grantConsent(0, parcelHash, "account opening", expiry)).wait();
console.log(`   consent #${consentId}: Example Exchange, "account opening", expires in 90 days`);

step(4, c.r("A bribed agent tries to open the passport alone"));
const stolen = openOwnShare({ parcel, officer: 0, keys: officers[0].keys });
try {
  await decryptWithShares({ parcel, shares: [stolen] });
  console.log(c.r("   opened (this should never happen)"));
} catch (e) {
  console.log(`   Sarah opens her own share... ${c.g("REFUSED")}: ${e.message}`);
}
const quick = await request(officers[0], consentId, "quick look");
const rid = await as(sarah).requestAccess.staticCall(...quick);
await (await as(sarah).requestAccess(...quick)).wait();
console.log(`   she files request #${rid} "quick look", signed with her ML-DSA-87 key (public)`);
const self = await refusal(async () => as(sarah).approveAccess.staticCall(...(await signedApproval(officers[0], rid, "0x" + "11".repeat(32)))));
console.log(`   Sarah tries to approve her own request on chain... ${self ? c.g(`REFUSED by the contract (${self})`) : c.r("approved (this should never happen)")}`);
const forged = await refusal(async () => as(ben).approveAccess.staticCall(...(await signedApproval(officers[1], rid, "0x" + "22".repeat(32), pqKeyFromSeed(randomBytes(32))))));
console.log(`   after Q-Day: someone with Ben's secp256k1 key but not his ML-DSA-87 key approves... ${forged ? c.g(`REFUSED by the contract (${forged})`) : c.r("approved (this should never happen)")}`);

step(5, "A real review: Sarah requests, Ben approves");
const review = await request(officers[0], consentId, "large withdrawal review");
const requestId = await as(sarah).requestAccess.staticCall(...review);
await (await as(sarah).requestAccess(...review)).wait();
console.log(`   request #${requestId} by Sarah: "large withdrawal review", ML-DSA-87 signature checked by the contract (logged on chain)`);
const { grant, grantHash } = grantShare({ parcel, requestId, from: 1, fromKeys: officers[1].keys, to: 0, toRecipient: officers[0].keys });
await (await as(ben).approveAccess(...(await signedApproval(officers[1], requestId, grantHash)))).wait();
console.log(`   Ben re-seals his share to Sarah for this request only; his ML-DSA-87-signed approval records its fingerprint ${short(grantHash)}`);
// Before opening, check the request as the registry records it: approved, by Ben, for Sarah, consent active.
const approval = { request: await registry.getRequest(requestId), consent: await registry.getConsent(consentId), consentActive: await registry.isActive(consentId) };
const doc = await openWithGrant({ parcel, requestId, officer: 0, keys: officers[0].keys, grant, from: 1, approval });
console.log(`   Sarah opens ${doc.name}: ${c.g(`"${new TextDecoder().decode(doc.bytes)}"`)}`);

step(6, "Ada sees exactly who opened her passport");
const STATUS = ["", "pending", "approved", "denied"];
for (const rid of await registry.requestsOf(consentId)) {
  const r = await registry.getRequest(rid);
  const who = (i) => officers[Number(i)].name;
  const outcome = r.status >= 2n ? `${STATUS[Number(r.status)]} by ${who(r.deciderIndex)}` : "never approved";
  console.log(`   request #${rid}: ${who(r.requesterIndex)} asked "${r.reason}" -> ${outcome}`);
}

step(7, "Ada revokes consent");
await (await as(ada).revokeConsent(consentId)).wait();
const after = await refusal(async () => as(ben).requestAccess.staticCall(...(await request(officers[1], consentId, "one more look"))));
console.log(`   Ben asks again... ${after ? c.g(`REFUSED by the contract (${after})`) : c.r("accepted (this should never happen)")}`);

console.log(c.b("\nOne officer alone could not open Ada's passport, and every request and approval is on the record.\n"));
process.exit(0);
