// ML-DSA-87 signatures for OnceRegistry's request and approval.
//
// The contract rebuilds the text from the call's own arguments and checks the
// signature with QoreChain's PQC Verify precompile (0x0a01), against the key
// the officer registered on chain (PQC Key Status precompile, 0x0a02). The
// signed bytes are QoreSign's message format:
//   "qorechain-msg-v1|" + chainId + "|" + text
// These helpers build the same text in JavaScript; tests check that both agree
// byte for byte.

import { Interface } from "ethers";
import { messagePqSignBytes, pqSign, pqVerify } from "@qorechain/qoresign";

const lower = (a) => a.toLowerCase();

export function requestText({ registry, consentId, officer, nonce, reason }) {
  return [
    "Once: request access",
    `registry: ${lower(registry)}`,
    `consent: ${BigInt(consentId)}`,
    `officer: ${lower(officer)}`,
    `nonce: ${BigInt(nonce)}`,
    `reason: ${reason}`,
  ].join("\n");
}

export function approvalText({ registry, requestId, officer, grantHash }) {
  return [
    "Once: approve access",
    `registry: ${lower(registry)}`,
    `request: ${BigInt(requestId)}`,
    `officer: ${lower(officer)}`,
    `grant: ${lower(grantHash)}`,
  ].join("\n");
}

const hex = (u8) => "0x" + Buffer.from(u8).toString("hex");

/**
 * Sign `text` with an ML-DSA-87 key pair ({ publicKey, secretKey }).
 * Returns the signature as 0x-hex, plus the exact message bytes signed.
 */
export function signText(keypair, chainId, text) {
  const message = messagePqSignBytes(chainId, text);
  const signature = pqSign(keypair.secretKey, message);
  if (!pqVerify(keypair.publicKey, message, signature)) throw new Error("ML-DSA-87 signature failed its own check");
  return { signature: hex(signature), message: hex(message) };
}

// ---------- helpers for a deployed registry (ethers Contract) ----------


const PQC_STATUS = "0x0000000000000000000000000000000000000a02";
const STATUS_IFACE = new Interface(["function pqcKeyStatus(address) view returns (bool,uint8,bytes,bool)"]);
const STATUS3_IFACE = new Interface(["function pqcKeyStatus(address) view returns (bool,uint8,bytes)"]);
const bytesOf = (h) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
const textOf = (h) => new TextDecoder().decode(bytesOf(h));

/** Arguments for requestAccess, signed. The text is read from the contract and checked against requestText. */
export async function signRequestArgs(reg, { officer, keypair, chainId, consentId, reason }) {
  const nonce = await reg.requestNonce(officer);
  const text = textOf(await reg.requestText(consentId, officer, nonce, reason));
  if (text !== requestText({ registry: await reg.getAddress(), consentId, officer, nonce, reason })) {
    throw new Error("request text differs from the contract's");
  }
  return [consentId, reason, signText(keypair, chainId, text).signature];
}

/** Arguments for approveAccess, signed. */
export async function signApprovalArgs(reg, { officer, keypair, chainId, requestId, grantHash }) {
  const text = textOf(await reg.approvalText(requestId, officer, grantHash));
  if (text !== approvalText({ registry: await reg.getAddress(), requestId, officer, grantHash })) {
    throw new Error("approval text differs from the contract's");
  }
  return [requestId, grantHash, signText(keypair, chainId, text).signature];
}

/** The officer's registered ML-DSA-87 key, read from the key-status precompile (either answer shape). */
export async function registeredPqKey(provider, account) {
  const raw = await provider.call({ to: PQC_STATUS, data: STATUS_IFACE.encodeFunctionData("pqcKeyStatus", [account]) });
  if (raw === "0x") return null;
  const offset = Number(BigInt("0x" + raw.slice(2 + 128, 2 + 192)));
  const [registered, alg, pubkey, proven] =
    offset === 0x80 ? STATUS_IFACE.decodeFunctionResult("pqcKeyStatus", raw) : [...STATUS3_IFACE.decodeFunctionResult("pqcKeyStatus", raw), null];
  return { registered, algorithmId: Number(alg), publicKey: pubkey, proven };
}

/**
 * Independently check the ML-DSA-87 signature carried by a requestAccess or
 * approveAccess transaction: decode it from the calldata, rebuild the text the
 * contract signs over, and verify it here against the officer's registered key.
 */
export async function checkSignedTx(reg, txHash, chainId) {
  const provider = reg.runner?.provider ?? reg.runner;
  const tx = await provider.getTransaction(txHash);
  if (!tx) return { ok: false, detail: "transaction not found" };
  const call = reg.interface.parseTransaction({ data: tx.data });
  let text;
  if (call.name === "approveAccess") {
    text = await reg.approvalText(call.args[0], tx.from, call.args[1]);
  } else if (call.name === "requestAccess") {
    const receipt = await provider.getTransactionReceipt(txHash);
    const ev = receipt.logs.map((l) => { try { return reg.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "AccessRequested");
    if (!ev) return { ok: false, detail: "no AccessRequested event" };
    let nonce = 0n; // the officer's earlier requests
    for (let i = 0n; i < ev.args.requestId; i++) if ((await reg.getRequest(i)).requester.toLowerCase() === tx.from.toLowerCase()) nonce++;
    text = await reg.requestText(call.args[0], tx.from, nonce, call.args[1]);
  } else {
    return { ok: false, detail: `not a signed call (${call.name})` };
  }
  const key = await registeredPqKey(provider, tx.from);
  if (!key?.registered || key.algorithmId !== 1 || key.proven === false) return { ok: false, detail: "no proven ML-DSA-87 key for the sender" };
  const ok = pqVerify(bytesOf(key.publicKey), messagePqSignBytes(chainId, bytesOf(text)), bytesOf(call.args[2]));
  return { ok, detail: `${tx.from}, ${(call.args[2].length - 2) / 2}-byte signature` };
}
