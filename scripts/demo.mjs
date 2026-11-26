// The whole Once story, offline: real ML-KEM-1024 sealing, real 2-of-3 key
// splitting, and the real OnceRegistry contract on an in-memory EVM.
//
//   npm run demo
//
// The live version runs the same steps on QoreChain testnet.

import ganache from "ganache";
import { BrowserProvider, ContractFactory } from "ethers";
import { generateSealKeys } from "@qorechain/qoreseal";
import { compile } from "./compile.mjs";
import { createParcel, openOwnShare, grantShare, openWithGrant, decryptWithShares } from "../lib/once.mjs";

const c = { b: (s) => `\x1b[1m${s}\x1b[0m`, g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m` };
const step = (n, s) => console.log(`\n${c.b(`${n}.`)} ${c.b(s)}`);
const short = (a) => `${a.slice(0, 8)}…${a.slice(-4)}`;
const chainId = "qorechain-diana";

// ---------- a local chain with the registry ----------
const artifact = compile();
const provider = new BrowserProvider(ganache.provider({ logging: { quiet: true }, chain: { hardfork: "shanghai" } }));
const [ada, admin, amara, bayo, chidi] = await provider.listAccounts();
const registry = await (await new ContractFactory(artifact.abi, artifact.bytecode, admin).deploy()).waitForDeployment();
const as = (s) => registry.connect(s);

// Each officer's sealing keys (on testnet: derived from their wallet and registered on chain).
const officers = [
  { name: "Amara", signer: amara, keys: generateSealKeys() },
  { name: "Bayo", signer: bayo, keys: generateSealKeys() },
  { name: "Chidi", signer: chidi, keys: generateSealKeys() },
];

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
  console.log(`   Amara opens her own share... ${c.g("REFUSED")}: ${e.message}`);
}
try {
  const rid = await as(amara).requestAccess.staticCall(consentId, "quick look");
  await (await as(amara).requestAccess(consentId, "quick look")).wait();
  await as(amara).approveAccess.staticCall(rid, "0x" + "11".repeat(32));
  console.log(c.r("   approved her own request (this should never happen)"));
} catch {
  console.log(`   Amara tries to approve her own request on chain... ${c.g("REFUSED")} by the contract (SelfApproval)`);
}

step(5, "A real review: Amara requests, Bayo approves");
const requestId = await as(amara).requestAccess.staticCall(consentId, "large withdrawal review");
await (await as(amara).requestAccess(consentId, "large withdrawal review")).wait();
console.log(`   request #${requestId} by Amara: "large withdrawal review" (logged on chain)`);
const { grant, grantHash } = grantShare({ parcel, requestId, from: 1, fromKeys: officers[1].keys, to: 0, toRecipient: officers[0].keys });
await (await as(bayo).approveAccess(requestId, grantHash)).wait();
console.log(`   Bayo re-seals his share to Amara for this request only, and records its fingerprint ${short(grantHash)}`);
const doc = await openWithGrant({ parcel, requestId, officer: 0, keys: officers[0].keys, grant, from: 1, expectedGrantHash: (await registry.getRequest(requestId)).grantHash });
console.log(`   Amara opens ${doc.name}: ${c.g(`"${new TextDecoder().decode(doc.bytes)}"`)}`);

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
try {
  await as(bayo).requestAccess.staticCall(consentId, "one more look");
  console.log(c.r("   request accepted after revocation (this should never happen)"));
} catch {
  console.log(`   Bayo asks again... ${c.g("REFUSED")} by the contract (ConsentInactive)`);
}

console.log(c.b("\nNo single insider could read Ada's passport, and every access is on the record.\n"));
process.exit(0);
