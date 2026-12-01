// QoreChain's PQC precompiles, stood in for on a local in-memory chain (the
// offline demo and the tests). Solidity cannot verify ML-DSA-87 itself, so the
// stand-in at 0x0a01 accepts only (pubkey, signature, message) triples that have
// already been verified here with real ML-DSA-87; the one at 0x0a02 answers with
// the keys registered through `registerKey`. On testnet the real precompiles do
// this work, and `npm run live -- pqcheck` checks them.

import fs from "node:fs";
import { createRequire } from "node:module";
import { Contract, hexlify } from "ethers";
import { messagePqSignBytes, pqVerify } from "@qorechain/qoresign";

const require = createRequire(import.meta.url);
const solc = require("solc");

export const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
export const PQC_STATUS = "0x0000000000000000000000000000000000000a02";

export function compileMocks() {
  const input = {
    language: "Solidity",
    sources: { "MockPqc.sol": { content: fs.readFileSync(new URL("../test/MockPqc.sol", import.meta.url), "utf8") } },
    settings: { evmVersion: "paris", outputSelection: { "*": { "*": ["abi", "evm.deployedBytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  return out.contracts["MockPqc.sol"];
}

/** Put the stand-ins at 0x0a01 and 0x0a02 on a ganache chain. */
export async function installLocalPqc(provider, signer) {
  const mocks = compileMocks();
  const place = async (address, compiled) => {
    await provider.send("evm_setAccountCode", [address, "0x" + compiled.evm.deployedBytecode.object]);
    return new Contract(address, compiled.abi, signer);
  };
  const verify = await place(PQC_VERIFY, mocks.MockPqcVerify);
  const status = await place(PQC_STATUS, mocks.MockPqcStatus);
  return {
    verify,
    status,
    /** Register an account's ML-DSA-87 key (algorithm 1, with proof of possession by default). */
    async registerKey(address, keypair, { alg = 1, proven = true } = {}) {
      await (await status.set(address, alg, hexlify(keypair.publicKey), proven)).wait();
    },
    /** Let the verify stand-in accept a signature, after checking it with real ML-DSA-87. */
    async accept(keypair, chainId, textBytesOrString, signatureHex) {
      const message = messagePqSignBytes(chainId, textBytesOrString);
      if (!pqVerify(keypair.publicKey, message, Buffer.from(signatureHex.slice(2), "hex"))) return false;
      await (await verify.allow(hexlify(keypair.publicKey), signatureHex, hexlify(message))).wait();
      return true;
    },
  };
}
