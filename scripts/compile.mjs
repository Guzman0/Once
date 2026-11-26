// Compile contracts/OnceRegistry.sol with solc 0.8.28 (the version the QoreChain
// workshops use) and write build/OnceRegistry.json: { abi, bytecode }.
//
//   node scripts/compile.mjs

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const solc = require("solc");

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC = path.join(ROOT, "contracts", "OnceRegistry.sol");
const OUT = path.join(ROOT, "build", "OnceRegistry.json");

export function compile() {
  const input = {
    language: "Solidity",
    sources: { "OnceRegistry.sol": { content: fs.readFileSync(SRC, "utf8") } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const c = out.contracts["OnceRegistry.sol"].OnceRegistry;
  const artifact = { contractName: "OnceRegistry", compiler: solc.version(), abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2) + "\n");
  return artifact;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = compile();
  console.log(`compiled OnceRegistry with solc ${a.compiler}: ${(a.bytecode.length - 2) / 2} bytes -> build/OnceRegistry.json`);
}
