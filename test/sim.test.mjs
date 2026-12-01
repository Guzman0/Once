// The web app's in-browser registry (web/sim.mjs) must enforce what the
// contract enforces, including the ML-DSA-87 check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { pqKeyFromSeed, pqSign, messagePqSignBytes } from "@qorechain/qoresign";
import { SimRegistry, SIM_REGISTRY } from "../web/sim.mjs";
import { requestText, approvalText } from "../lib/pqtext.mjs";

const CHAIN = "qorechain-diana";
function setup() {
  const reg = new SimRegistry(CHAIN);
  const officers = ["Sarah", "Ben", "Tom"];
  const keys = Object.fromEntries(officers.map((n) => [n, pqKeyFromSeed(randomBytes(32))]));
  for (const n of officers) reg.registerPqKey(n, keys[n].publicKey);
  const pid = reg.registerPlatform("Example Exchange", officers);
  const cid = reg.grantConsent("Ada", pid, "0x" + "ab".repeat(32), "account opening", reg.now() + 86400);
  const sign = (kp, text, chain = CHAIN) => pqSign(kp.secretKey, messagePqSignBytes(chain, text));
  const reqSig = (n, reason, kp = keys[n]) => sign(kp, requestText({ registry: SIM_REGISTRY, consentId: cid, officer: n, nonce: reg.nonceOf(n), reason }));
  const apprSig = (n, rid, g, kp = keys[n]) => sign(kp, approvalText({ registry: SIM_REGISTRY, requestId: rid, officer: n, grantHash: g }));
  return { reg, cid, keys, sign, reqSig, apprSig };
}
const G = "0x" + "66".repeat(32);
const refusedWith = (fn, name) => assert.throws(fn, (e) => e.name === name);

test("in-browser registry: signed request and approval go through", () => {
  const { reg, cid, reqSig, apprSig } = setup();
  const rid = reg.requestAccess("Sarah", cid, "review", reqSig("Sarah", "review"));
  reg.approveAccess("Ben", rid, G, apprSig("Ben", rid, G));
  assert.equal(reg.requests[rid].status, "approved");
});

test("in-browser registry: wrong key, swapped grant, replay and self-approval are refused", () => {
  const { reg, cid, keys, reqSig, apprSig } = setup();
  refusedWith(() => reg.requestAccess("Sarah", cid, "review", reqSig("Sarah", "review", keys.Tom)), "BadPqSignature");
  const sig = reqSig("Sarah", "review");
  const rid = reg.requestAccess("Sarah", cid, "review", sig);
  refusedWith(() => reg.requestAccess("Sarah", cid, "review", sig), "BadPqSignature"); // replay
  refusedWith(() => reg.approveAccess("Ben", rid, G, apprSig("Ben", rid, G, keys.Tom)), "BadPqSignature");
  refusedWith(() => reg.approveAccess("Ben", rid, G, apprSig("Ben", rid, "0x" + "77".repeat(32))), "BadPqSignature");
  refusedWith(() => reg.approveAccess("Sarah", rid, G, apprSig("Sarah", rid, G)), "SelfApproval");
  assert.equal(reg.requests[rid].status, "pending");
  assert.equal(reg.requests[rid].decidedBy, undefined);
});
