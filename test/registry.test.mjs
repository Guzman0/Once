// OnceRegistry tests on an in-memory EVM (ganache). Run: npm test
import { test, before } from "node:test";
import assert from "node:assert/strict";
import ganache from "ganache";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import { BrowserProvider, ContractFactory, Contract, toUtf8Bytes, hexlify } from "ethers";
import { pqKeyFromSeed, messagePqSignBytes, pqVerify } from "@qorechain/qoresign";
import { compile } from "../scripts/compile.mjs";
import { requestText, approvalText, signText } from "../lib/pqsign.mjs";

const require = createRequire(import.meta.url);
const solc = require("solc");

const CHAIN = "qorechain-diana";
const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
const PQC_STATUS = "0x0000000000000000000000000000000000000a02";

let provider, accounts, registry, artifact, verifyMock, statusMock;
let user, admin, o0, o1, o2, stranger;
const pq = new Map(); // address -> ML-DSA-87 key pair
const DAY = 86400;
const H = (n) => "0x" + n.toString(16).padStart(64, "0");

async function now() {
  return (await provider.getBlock("latest")).timestamp;
}

async function warp(seconds) {
  await provider.send("evm_increaseTime", [seconds]);
  await provider.send("evm_mine", []);
}

function as(signer) {
  return registry.connect(signer);
}

// Expect `signer` calling `method(...args)` to revert with the custom error `errorName`.
// Checked with eth_call (deterministic), then the real transaction must fail too.
async function reverts(signer, method, args, errorName) {
  const c = as(signer);
  let name;
  try {
    await c[method].staticCall(...args);
  } catch (e) {
    const raw = e?.data ?? e?.info?.error?.data?.result ?? e?.info?.error?.data ?? e?.error?.data;
    name = e?.revert?.name ?? (typeof raw === "string" && raw.length >= 10 ? registry.interface.parseError(raw)?.name : undefined);
  }
  assert.equal(name, errorName, `${method}: expected ${errorName}, got ${name ?? "no revert"}`);
  await assert.rejects(async () => (await c[method](...args)).wait());
}

function compileMocks() {
  const input = {
    language: "Solidity",
    sources: { "MockPqc.sol": { content: fs.readFileSync(new URL("./MockPqc.sol", import.meta.url), "utf8") } },
    settings: { evmVersion: "paris", outputSelection: { "*": { "*": ["abi", "evm.deployedBytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  return out.contracts["MockPqc.sol"];
}

// Put a mock's runtime code at a precompile address, as QoreChain has the real one there.
async function placeAt(address, compiled, signer) {
  await provider.send("evm_setAccountCode", [address, "0x" + compiled.evm.deployedBytecode.object]);
  return new Contract(address, compiled.abi, signer);
}

async function registerPqKey(who, { alg = 1, proven = true } = {}) {
  const kp = pq.get(who.address);
  await (await statusMock.set(who.address, alg, hexlify(kp.publicKey), proven)).wait();
}

// Sign `text` for `who` with their ML-DSA-87 key, verify it for real, and let
// the verify mock accept exactly that (pubkey, signature, message).
async function pqSign(who, text, { chain = CHAIN, keyOf = who } = {}) {
  const kp = pq.get(keyOf.address);
  const { signature, message } = signText(kp, chain, text);
  assert.ok(pqVerify(kp.publicKey, messagePqSignBytes(chain, text), Buffer.from(signature.slice(2), "hex")));
  await (await verifyMock.allow(hexlify(kp.publicKey), signature, message)).wait();
  return signature;
}

async function reqArgs(officer, consentId, reason, opts = {}) {
  const nonce = opts.nonce ?? (await registry.requestNonce(officer.address));
  const text = requestText({ registry: await registry.getAddress(), consentId, officer: officer.address, nonce, reason });
  return [consentId, reason, await pqSign(officer, text, opts)];
}

async function apprArgs(officer, requestId, grantHash, opts = {}) {
  const text = approvalText({ registry: await registry.getAddress(), requestId, officer: officer.address, grantHash });
  return [requestId, grantHash, await pqSign(officer, opts.signHash ? approvalText({ registry: await registry.getAddress(), requestId, officer: officer.address, grantHash: opts.signHash }) : text, opts)];
}

before(async () => {
  artifact = compile();
  const eth = ganache.provider({ logging: { quiet: true }, chain: { hardfork: "shanghai" }, wallet: { totalAccounts: 8 } });
  provider = new BrowserProvider(eth);
  accounts = await provider.listAccounts();
  [user, admin, o0, o1, o2, stranger] = accounts;
  for (const a of accounts) pq.set(a.address, pqKeyFromSeed(randomBytes(32)));
  const mocks = compileMocks();
  verifyMock = await placeAt(PQC_VERIFY, mocks.MockPqcVerify, admin);
  statusMock = await placeAt(PQC_STATUS, mocks.MockPqcStatus, admin);
  for (const o of [o0, o1, o2]) await registerPqKey(o);
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, admin);
  registry = await factory.deploy(CHAIN);
  await registry.waitForDeployment();
  await (await as(admin).registerPlatform("Example Exchange", [o0.address, o1.address, o2.address])).wait();
});

async function freshConsent(days = 30) {
  const id = await as(user).grantConsent.staticCall(0, H(0xabc), "account opening", (await now()) + days * DAY);
  await (await as(user).grantConsent(0, H(0xabc), "account opening", (await now()) + days * DAY)).wait();
  return id;
}

async function freshRequest(consentId, officer = o0) {
  const args = await reqArgs(officer, consentId, "withdrawal review");
  const id = await as(officer).requestAccess.staticCall(...args);
  await (await as(officer).requestAccess(...args)).wait();
  return id;
}

test("a platform registers three distinct officers", async () => {
  const p = await registry.getPlatform(0);
  assert.equal(p.name, "Example Exchange");
  assert.deepEqual([...p.officers], [o0.address, o1.address, o2.address]);
  assert.equal(await registry.officerIndex(0, o2.address), 2n);
  await reverts(admin, "registerPlatform", ["Bad", [o0.address, o0.address, o2.address]], "DuplicateOfficer");
  await reverts(admin, "registerPlatform", ["", [o0.address, o1.address, o2.address]], "EmptyName");
});

test("a user grants consent with a purpose and expiry", async () => {
  const id = await freshConsent();
  const c = await registry.getConsent(id);
  assert.equal(c.user, user.address);
  assert.equal(c.parcelHash, H(0xabc));
  assert.equal(c.purpose, "account opening");
  assert.equal(await registry.isActive(id), true);
  assert.deepEqual((await registry.consentsOf(user.address)).map(Number).includes(Number(id)), true);
  await reverts(user, "grantConsent", [0, H(0), "x", (await now()) + DAY], "EmptyParcel");
  await reverts(user, "grantConsent", [0, H(1), "x", (await now()) - 1], "BadExpiry");
  await reverts(user, "grantConsent", [9, H(1), "x", (await now()) + DAY], "UnknownPlatform");
});

test("two different officers: one requests, another approves with a grant hash", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await (await as(o1).approveAccess(...(await apprArgs(o1, rid, H(0x6a))))).wait();
  const r = await registry.getRequest(rid);
  assert.equal(r.status, 2n); // Approved
  assert.equal(r.requester, o0.address);
  assert.equal(r.decidedBy, o1.address);
  assert.equal(r.grantHash, H(0x6a));
  assert.deepEqual((await registry.requestsOf(cid)).map(Number), [Number(rid)]);
});

test("the bribed agent cannot approve their own request", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(o0, "approveAccess", await apprArgs(o0, rid, H(1)), "SelfApproval");
});

test("someone who is not an officer can neither request nor approve", async () => {
  const cid = await freshConsent();
  await reverts(stranger, "requestAccess", await reqArgs(stranger, cid, "curious"), "NotOfficer");
  const rid = await freshRequest(cid, o0);
  await reverts(stranger, "approveAccess", await apprArgs(stranger, rid, H(1)), "NotOfficer");
});

test("a request is decided once", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o1);
  await (await as(o2).denyAccess(rid)).wait();
  assert.equal((await registry.getRequest(rid)).status, 3n); // Denied
  await reverts(o0, "approveAccess", await apprArgs(o0, rid, H(1)), "AlreadyDecided");
});

test("an approval needs a grant hash", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(o1, "approveAccess", await apprArgs(o1, rid, H(0)), "EmptyGrant");
});

test("after revocation nothing can be requested or approved", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(stranger, "revokeConsent", [cid], "NotConsentOwner");
  await (await as(user).revokeConsent(cid)).wait();
  assert.equal(await registry.isActive(cid), false);
  await reverts(o1, "approveAccess", await apprArgs(o1, rid, H(1)), "ConsentInactive");
  await reverts(o2, "requestAccess", await reqArgs(o2, cid, "again"), "ConsentInactive");
  await reverts(user, "revokeConsent", [cid], "ConsentInactive");
});

test("after expiry nothing can be requested", async () => {
  const cid = await freshConsent(1);
  await warp(DAY + 1);
  assert.equal(await registry.isActive(cid), false);
  await reverts(o0, "requestAccess", await reqArgs(o0, cid, "late"), "ConsentInactive");
});

test("an approval must come within a day of the request", async () => {
  const cid = await freshConsent(30);
  const rid = await freshRequest(cid, o0);
  await warp(DAY + 1);
  await reverts(o1, "approveAccess", await apprArgs(o1, rid, H(1)), "RequestExpired");
});

test("an officer cannot decide their own request either way", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  // The deployed contract names this SelfApproval for both approve and deny.
  await reverts(o0, "denyAccess", [rid], "SelfApproval");
});

test("a decided request cannot be decided again, so an approval cannot be overwritten", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await (await as(o1).approveAccess(...(await apprArgs(o1, rid, H(0x77))))).wait();
  await reverts(o2, "approveAccess", await apprArgs(o2, rid, H(0x88)), "AlreadyDecided");
  await reverts(o2, "denyAccess", [rid], "AlreadyDecided");
  assert.equal((await registry.getRequest(rid)).grantHash, H(0x77));
});

test("an outsider cannot deny a request", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(stranger, "denyAccess", [rid], "NotOfficer");
});

test("consent that ends while a request is pending blocks its approval", async () => {
  const cid = await freshConsent(1);
  const rid = await freshRequest(cid, o0);
  await warp(DAY + 1);
  await reverts(o1, "approveAccess", await apprArgs(o1, rid, H(1)), "ConsentInactive");
});

test("officers must be real, distinct addresses", async () => {
  await reverts(admin, "registerPlatform", ["Bad", [o0.address, o1.address, "0x0000000000000000000000000000000000000000"]], "ZeroAddress");
  await reverts(admin, "registerPlatform", ["Bad", [o0.address, o1.address, o0.address]], "DuplicateOfficer");
});

test("consent stays tied to its parcel fingerprint after revocation", async () => {
  const cid = await freshConsent();
  await (await as(user).revokeConsent(cid)).wait();
  const c = await registry.getConsent(cid);
  assert.equal(c.parcelHash, H(0xabc));
  assert.equal(c.revoked, true);
});

test("gas used by each action (for the record)", async () => {
  const cid = await freshConsent();
  const gas = {};
  const exp = (await now()) + 30 * DAY;
  gas.grantConsent = (await (await as(user).grantConsent(0, H(0xdef), "account opening", exp)).wait()).gasUsed;
  gas.requestAccess = (await (await as(o0).requestAccess(...(await reqArgs(o0, cid, "large withdrawal review")))).wait()).gasUsed;
  const rid = (await registry.requestCount()) - 1n;
  gas.approveAccess = (await (await as(o1).approveAccess(...(await apprArgs(o1, rid, H(0x99))))).wait()).gasUsed;
  gas.revokeConsent = (await (await as(user).revokeConsent(cid)).wait()).gasUsed;
  console.log("# gas", JSON.stringify(Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, Number(v)]))));
  // Request and approval carry a 4,627-byte ML-DSA-87 signature, and here the
  // mock key-status precompile reads a 2,592-byte key from storage, which the
  // real precompile does not; the testnet run records the real figures.
  assert.ok(gas.grantConsent < 300000n && gas.revokeConsent < 300000n);
  assert.ok(gas.requestAccess < 1500000n && gas.approveAccess < 1500000n);
});

// ---------- ML-DSA-87 checks inside the contract ----------

test("the contract and the app build the same signed text, byte for byte", async () => {
  const reg = await registry.getAddress();
  const onChainReq = await registry.requestText(7, o0.address, 3, "withdrawal review: £12,400");
  assert.equal(onChainReq, hexlify(toUtf8Bytes(requestText({ registry: reg, consentId: 7, officer: o0.address, nonce: 3, reason: "withdrawal review: £12,400" }))));
  const onChainAppr = await registry.approvalText(11, o1.address, H(0xbeef));
  assert.equal(onChainAppr, hexlify(toUtf8Bytes(approvalText({ registry: reg, requestId: 11, officer: o1.address, grantHash: H(0xbeef) }))));
  assert.equal(await registry.chainId(), CHAIN);
});

test("an approval signed with another officer's ML-DSA-87 key is refused", async () => {
  // Tom holds Ben's broken secp256k1 key but not Ben's ML-DSA-87 key: he signs with his own.
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(o1, "approveAccess", await apprArgs(o1, rid, H(0x51), { keyOf: o2 }), "BadPqSignature");
  assert.equal((await registry.getRequest(rid)).status, 1n); // still Pending
});

test("an approval signature covers its grant hash: swapping the grant is refused", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(o1, "approveAccess", await apprArgs(o1, rid, H(0x52), { signHash: H(0x53) }), "BadPqSignature");
});

test("a signature made for another chain is refused", async () => {
  const cid = await freshConsent();
  await reverts(o0, "requestAccess", await reqArgs(o0, cid, "review", { chain: "qorechain-vladi" }), "BadPqSignature");
});

test("a request signature cannot be replayed", async () => {
  const cid = await freshConsent();
  const args = await reqArgs(o0, cid, "same reason");
  await (await as(o0).requestAccess(...args)).wait();
  await reverts(o0, "requestAccess", args, "BadPqSignature");
});

test("an officer with no ML-DSA-87 key registered cannot request or approve", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await (await statusMock.clear(o2.address)).wait();
  try {
    await reverts(o2, "requestAccess", await reqArgs(o2, cid, "review"), "NoPqcKey");
    await reverts(o2, "approveAccess", await apprArgs(o2, rid, H(0x54)), "NoPqcKey");
  } finally {
    await registerPqKey(o2);
  }
});

test("a key registered without proof of possession, or of another algorithm, is refused", async () => {
  const cid = await freshConsent();
  try {
    await registerPqKey(o2, { proven: false });
    await reverts(o2, "requestAccess", await reqArgs(o2, cid, "review"), "NoProofOfPossession");
    await registerPqKey(o2, { alg: 2 });
    await reverts(o2, "requestAccess", await reqArgs(o2, cid, "review"), "NoPqcKey");
  } finally {
    await registerPqKey(o2);
  }
});

test("the key-status answer is read in both documented shapes", async () => {
  // The SDK documents (registered, algorithmId, pubkey); the live chain adds `proven`.
  const cid = await freshConsent();
  await (await statusMock.setThreeValues(true)).wait();
  try {
    const rid = await freshRequest(cid, o0);
    await (await as(o1).approveAccess(...(await apprArgs(o1, rid, H(0x55))))).wait();
    assert.equal((await registry.getRequest(rid)).status, 2n);
  } finally {
    await (await statusMock.setThreeValues(false)).wait();
  }
});

test("the testnet script's signing and checking helpers agree with the contract", async () => {
  const { signRequestArgs, signApprovalArgs, checkSignedTx } = await import("../lib/pqsign.mjs");
  const allow = async (who, args, text) => {
    const kp = pq.get(who.address);
    await (await verifyMock.allow(hexlify(kp.publicKey), args[2], hexlify(messagePqSignBytes(CHAIN, text)))).wait();
  };
  const dec = (h) => new TextDecoder().decode(Buffer.from(h.slice(2), "hex"));
  const cid = await freshConsent();
  await freshRequest(cid, o0); // so o0's nonce is not 0
  const rArgs = await signRequestArgs(as(o0), { officer: o0.address, keypair: pq.get(o0.address), chainId: CHAIN, consentId: cid, reason: "large withdrawal review" });
  await allow(o0, rArgs, dec(await registry.requestText(cid, o0.address, await registry.requestNonce(o0.address), "large withdrawal review")));
  const rTx = await (await as(o0).requestAccess(...rArgs)).wait();
  const rid = (await registry.requestCount()) - 1n;
  const aArgs = await signApprovalArgs(as(o1), { officer: o1.address, keypair: pq.get(o1.address), chainId: CHAIN, requestId: rid, grantHash: H(0x66) });
  await allow(o1, aArgs, dec(await registry.approvalText(rid, o1.address, H(0x66))));
  const aTx = await (await as(o1).approveAccess(...aArgs)).wait();
  const view = registry.connect(provider);
  assert.equal((await checkSignedTx(view, rTx.hash, CHAIN)).ok, true);
  assert.equal((await checkSignedTx(view, aTx.hash, CHAIN)).ok, true);
  assert.equal((await checkSignedTx(view, aTx.hash, "qorechain-vladi")).ok, false);
});
