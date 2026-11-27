// OnceRegistry tests on an in-memory EVM (ganache). Run: npm test
import { test, before } from "node:test";
import assert from "node:assert/strict";
import ganache from "ganache";
import { BrowserProvider, ContractFactory, Contract } from "ethers";
import { compile } from "../scripts/compile.mjs";

let provider, accounts, registry, artifact;
let user, admin, o0, o1, o2, stranger;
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

before(async () => {
  artifact = compile();
  const eth = ganache.provider({ logging: { quiet: true }, chain: { hardfork: "shanghai" }, wallet: { totalAccounts: 8 } });
  provider = new BrowserProvider(eth);
  accounts = await provider.listAccounts();
  [user, admin, o0, o1, o2, stranger] = accounts;
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, admin);
  registry = await factory.deploy();
  await registry.waitForDeployment();
  await (await as(admin).registerPlatform("Example Exchange", [o0.address, o1.address, o2.address])).wait();
});

async function freshConsent(days = 30) {
  const id = await as(user).grantConsent.staticCall(0, H(0xabc), "account opening", (await now()) + days * DAY);
  await (await as(user).grantConsent(0, H(0xabc), "account opening", (await now()) + days * DAY)).wait();
  return id;
}

async function freshRequest(consentId, officer = o0) {
  const id = await as(officer).requestAccess.staticCall(consentId, "withdrawal review");
  await (await as(officer).requestAccess(consentId, "withdrawal review")).wait();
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
  await (await as(o1).approveAccess(rid, H(0x6a)))
    .wait();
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
  await reverts(o0, "approveAccess", [rid, H(1)], "SelfApproval");
});

test("someone who is not an officer can neither request nor approve", async () => {
  const cid = await freshConsent();
  await reverts(stranger, "requestAccess", [cid, "curious"], "NotOfficer");
  const rid = await freshRequest(cid, o0);
  await reverts(stranger, "approveAccess", [rid, H(1)], "NotOfficer");
});

test("a request is decided once", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o1);
  await (await as(o2).denyAccess(rid)).wait();
  assert.equal((await registry.getRequest(rid)).status, 3n); // Denied
  await reverts(o0, "approveAccess", [rid, H(1)], "AlreadyDecided");
});

test("an approval needs a grant hash", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(o1, "approveAccess", [rid, H(0)], "EmptyGrant");
});

test("after revocation nothing can be requested or approved", async () => {
  const cid = await freshConsent();
  const rid = await freshRequest(cid, o0);
  await reverts(stranger, "revokeConsent", [cid], "NotConsentOwner");
  await (await as(user).revokeConsent(cid)).wait();
  assert.equal(await registry.isActive(cid), false);
  await reverts(o1, "approveAccess", [rid, H(1)], "ConsentInactive");
  await reverts(o2, "requestAccess", [cid, "again"], "ConsentInactive");
  await reverts(user, "revokeConsent", [cid], "ConsentInactive");
});

test("after expiry nothing can be requested", async () => {
  const cid = await freshConsent(1);
  await warp(DAY + 1);
  assert.equal(await registry.isActive(cid), false);
  await reverts(o0, "requestAccess", [cid, "late"], "ConsentInactive");
});

test("an approval must come within a day of the request", async () => {
  const cid = await freshConsent(30);
  const rid = await freshRequest(cid, o0);
  await warp(DAY + 1);
  await reverts(o1, "approveAccess", [rid, H(1)], "RequestExpired");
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
  await (await as(o1).approveAccess(rid, H(0x77))).wait();
  await reverts(o2, "approveAccess", [rid, H(0x88)], "AlreadyDecided");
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
  await reverts(o1, "approveAccess", [rid, H(1)], "ConsentInactive");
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
  gas.requestAccess = (await (await as(o0).requestAccess(cid, "large withdrawal review")).wait()).gasUsed;
  const rid = (await registry.requestCount()) - 1n;
  gas.approveAccess = (await (await as(o1).approveAccess(rid, H(0x99))).wait()).gasUsed;
  gas.revokeConsent = (await (await as(user).revokeConsent(cid)).wait()).gasUsed;
  for (const v of Object.values(gas)) assert.ok(v < 300000n);
  console.log("# gas", JSON.stringify(Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, Number(v)]))));
});
