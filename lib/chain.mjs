// Once on QoreChain testnet (qorechain-diana): accounts, native-lane
// transactions (hybrid secp256k1 + ML-DSA-87), the ML-KEM-1024 key registry,
// EVM authorisation windows, and the OnceRegistry contract.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner, buildRegisterPqcKeyMsg, deriveUnifiedAccount, fetchKemKey, fetchPqcStatus, getNetwork,
  isRegisteredPqcKey, openEvmWindowMsg, signProofOfPossession, KEM_ALGORITHM_ML_KEM_1024, REGISTER_KEM_KEY_TYPE_URL,
} from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import { deriveSealKeys, toHex } from "@qorechain/qoreseal";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Contract, ContractFactory, JsonRpcProvider, Wallet } from "ethers";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const NET = getNetwork("testnet");
export const REST = process.env.QORE_REST ?? NET.endpoints.rest;
export const RPC = process.env.QORE_RPC ?? NET.endpoints.rpc;
export const EVM_RPC = process.env.QORE_EVM_RPC ?? NET.endpoints.evmRpc;
export const CHAIN_ID = NET.chainId; // qorechain-diana
export const EVM_CHAIN_ID = NET.evmChainId; // 9800
export const EXPLORER = "https://explore.qore.network/tx/";

// Local state, never committed: the demo accounts' recovery phrases.
export const STATE_DIR = path.join(ROOT, ".once");
const ACCOUNTS_FILE = path.join(STATE_DIR, "testnet-accounts.json");
const DEPLOYMENT_FILE = path.join(STATE_DIR, "testnet-deployment.json");
// Public record of the live run, committed for the judges.
export const EVIDENCE_DIR = path.join(ROOT, "evidence");

// `key` names each account in .once/testnet-accounts.json; `name` is what people see.
export const ROLES = [
  { key: "admin", name: "Exchange admin", officer: null },
  { key: "ada", name: "Ada (user)", officer: null },
  { key: "amara", name: "Sarah (officer 0)", officer: 0 },
  { key: "bayo", name: "Ben (officer 1)", officer: 1 },
  { key: "chidi", name: "Tom (officer 2)", officer: 2 },
];

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const short = (a) => `${String(a).slice(0, 10)}…${String(a).slice(-6)}`;
export const link = (hash) => `${EXPLORER}${hash}`;

// ---------- accounts ----------

/** Create (once) a fresh recovery phrase for each demo role. Testnet only. */
export function createAccounts() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  if (fs.existsSync(ACCOUNTS_FILE)) return false;
  const saved = Object.fromEntries(ROLES.map((r) => [r.key, generateMnemonic(wordlist, 256)]));
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify({ network: CHAIN_ID, note: "TESTNET ONLY. Never put real funds on these.", accounts: saved }, null, 2), { mode: 0o600 });
  return true;
}

/** All demo accounts: unified (qor1 + 0x) address, ML-DSA-87 key, ML-KEM-1024 sealing keys. */
export async function loadAccounts() {
  if (!fs.existsSync(ACCOUNTS_FILE)) throw new Error("no demo accounts yet: run  npm run live -- setup");
  const { accounts } = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, "utf8"));
  const out = {};
  for (const role of ROLES) {
    const mnemonic = accounts[role.key];
    const acc = await deriveUnifiedAccount(mnemonic, 0);
    out[role.key] = { ...role, acc, qor: acc.cosmos, evm: acc.evm, sealKeys: deriveSealKeys({ mnemonic, index: 0 }) };
  }
  return out;
}

export function loadDeployment() {
  return fs.existsSync(DEPLOYMENT_FILE) ? JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8")) : null;
}

export function saveDeployment(d) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(DEPLOYMENT_FILE, JSON.stringify(d, null, 2));
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE_DIR, "testnet-deployment.json"), JSON.stringify(d, null, 2) + "\n");
}

// ---------- reads ----------

async function getJson(p) {
  const r = await fetch(`${REST}${p}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`QoreChain REST ${p}: HTTP ${r.status}`);
  return r.json();
}

/** Balance in QOR (native lane, uqor / 1e6). */
export async function balance(address) {
  const b = await getJson(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  return Number(b?.balance?.amount ?? 0) / 1e6;
}

async function accountSequence(address) {
  const body = await getJson(`/cosmos/auth/v1beta1/accounts/${address}`);
  if (!body) throw new Error(`${address} does not exist on chain yet: send it some test QOR first`);
  const a = body.account?.base_account ?? body.account ?? {};
  return { accountNumber: BigInt(a.account_number ?? "0"), sequence: BigInt(a.sequence ?? "0") };
}

export async function pqcRegistered(who) {
  const s = await fetchPqcStatus({ rest: REST, address: who.qor });
  return s.registered ? isRegisteredPqcKey(s, who.acc.pqc.publicKey) !== false : false;
}

export async function kemRegistered(who) {
  const k = await fetchKemKey({ rest: REST, address: who.qor });
  return Boolean(k.found && k.key && toHex(k.key.publicKey) === toHex(who.sealKeys.mlkemPublicKey));
}

/** An officer's ML-KEM-1024 encryption key, read from the chain's key registry. */
export async function registeredKemKey(address) {
  const k = await fetchKemKey({ rest: REST, address });
  if (!k.found || !k.key) throw new Error(`${address} has no ML-KEM-1024 key registered on chain`);
  return k.key.publicKey;
}

export function windowStatus(who) {
  return evmWindowStatus({ rest: REST, address: who.qor });
}

// ---------- native-lane transactions ----------

const FEE = { amount: [{ denom: "uqor", amount: "250000" }], gas: "2000000" };

/** Sign and broadcast native messages; hybrid (secp256k1 + ML-DSA-87) unless classical. */
export async function broadcast(who, messages, mode = "hybrid") {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { accountNumber, sequence } = await accountSequence(who.qor);
    const signer = new EthNativeSigner(who.acc, { signMode: mode, rest: REST });
    const transport = await StargateClient.connect(RPC);
    try {
      const res = await signer.signAndBroadcast(transport, { chainId: CHAIN_ID, accountNumber, sequence, fee: FEE, messages });
      if (res.code !== 0) throw new Error(`refused (code ${res.code}): ${res.rawLog ?? ""}`);
      await sleep(1500);
      return res.transactionHash;
    } catch (e) {
      lastErr = e;
      if (!/sequence|nonce|timed out|mempool/i.test(String(e?.message))) throw e;
      await sleep(4000);
    } finally {
      transport.disconnect();
    }
  }
  throw lastErr;
}

export function sendQor(from, toQor, qor) {
  const amount = String(Math.round(qor * 1e6));
  return broadcast(from, [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: from.qor, toAddress: toQor, amount: [{ denom: "uqor", amount }] } }]);
}

/** Register the account's ML-DSA-87 key (the one message accepted classically). */
export function registerPqcKey(who) {
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: who.qor, keypair: who.acc.pqc });
  return broadcast(who, [buildRegisterPqcKeyMsg(who.qor, { pqcKeypair: who.acc.pqc, proofOfPossession })], "classical");
}

/** Publish the account's ML-KEM-1024 encryption key, authenticated by a hybrid signature. */
export function registerKemKey(who) {
  return broadcast(who, [{
    typeUrl: REGISTER_KEM_KEY_TYPE_URL,
    value: { sender: who.qor, algorithmId: KEM_ALGORITHM_ML_KEM_1024, publicKey: who.sealKeys.mlkemPublicKey },
  }]);
}

/**
 * Open an EVM authorisation window (hybrid-signed). With `targets`, the window
 * only admits transactions to those contracts.
 */
export async function openWindow(who, { blocks = 6000, maxTxs = 20, targets } = {}) {
  const perTx = evmWindowCost({ gas: 3_000_000n, maxFeePerGas: 250_000_000_000n });
  const msg = openEvmWindowMsg({
    sender: who.qor, blocks, maxTxs, maxValue: (perTx * BigInt(maxTxs)).toString(),
    ...(targets?.length ? { allowedTargets: targets } : {}),
  });
  const hash = await broadcast(who, [msg]);
  await sleep(8000); // let the window take effect before the first EVM transaction
  return hash;
}

/** Make sure `who` can send `need` more EVM transactions; reopen the window if not. */
export async function ensureWindow(who, need, opts = {}) {
  const w = await windowStatus(who);
  const scopedOk = !opts.targets?.length || (w.allowedTargets ?? []).map((t) => t.toLowerCase()).join() === opts.targets.map((t) => t.toLowerCase()).join();
  if (w.found && w.live && w.remainingTxs >= BigInt(need) && w.remainingBlocks > 200n && scopedOk) return null;
  return openWindow(who, opts);
}

// ---------- EVM ----------

export const evmProvider = () => new JsonRpcProvider(EVM_RPC, EVM_CHAIN_ID, { staticNetwork: true });

export function wallet(who, provider = evmProvider()) {
  return new Wallet(who.acc.privateKey, provider);
}

export function artifact() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "build", "OnceRegistry.json"), "utf8"));
}

export async function deployRegistry(admin) {
  const a = artifact();
  const factory = new ContractFactory(a.abi, a.bytecode, wallet(admin));
  // The registry only accepts ML-DSA-87 signatures made for this chain.
  const contract = await factory.deploy(CHAIN_ID);
  const receipt = await contract.deploymentTransaction().wait();
  return { address: await contract.getAddress(), hash: receipt.hash, block: receipt.blockNumber };
}

export function registryAs(who, address) {
  return new Contract(address, artifact().abi, who ? wallet(who) : evmProvider());
}

/** Send a contract call, wait for it, and return its hash. Surfaces the contract's error name. */
export async function send(contract, method, args) {
  try {
    const gas = await contract[method].estimateGas(...args);
    const tx = await contract[method](...args, { gasLimit: (gas * 13n) / 10n });
    const r = await tx.wait();
    if (r.status !== 1) throw new Error(`${method} failed`);
    return r.hash;
  } catch (e) {
    throw new Error(`${method} refused: ${errorName(contract, e)}`);
  }
}

/** Run a call without sending it; return the contract's error name, or null if it would succeed. */
export async function wouldRevert(contract, method, args) {
  try {
    await contract[method].staticCall(...args);
    return null;
  } catch (e) {
    return errorName(contract, e);
  }
}

export function errorName(contract, e) {
  if (e?.revert?.name) return e.revert.name;
  const data = e?.data ?? e?.info?.error?.data;
  if (typeof data === "string" && data.length >= 10) {
    try { return contract.interface.parseError(data)?.name ?? data.slice(0, 10); } catch { /* fall through */ }
  }
  return e?.shortMessage ?? e?.message ?? String(e);
}
