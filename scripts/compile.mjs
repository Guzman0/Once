// Compile contracts/OnceRegistry.sol with solc 0.8.28 (the version the QoreChain
// workshops use) and write build/OnceRegistry.json: { abi, bytecode }.
//
//   node scripts/compile.mjs

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const solc = require("solc");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "contracts", "OnceRegistry.sol");
const OUT = path.join(ROOT, "build", "OnceRegistry.json");

/**
 * Compile contracts/OnceRegistry.sol and write build/OnceRegistry.json.
 * `eol` forces line endings ("lf" or "crlf") before compiling, without writing:
 * solc's metadata hash covers the source text, so a checkout with Windows line
 * endings gives the same code with a different metadata hash at the end.
 */
export function compile({ eol } = {}) {
  let source = fs.readFileSync(SRC, "utf8");
  if (eol) source = source.replace(/\r\n/g, "\n").replace(/\n/g, eol === "crlf" ? "\r\n" : "\n");
  const input = {
    language: "Solidity",
    sources: { "OnceRegistry.sol": { content: source } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  const warnings = (out.errors ?? []).filter((e) => e.severity !== "error");
  if (warnings.length) console.warn(warnings.map((w) => w.formattedMessage).join("\n"));
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const c = out.contracts["OnceRegistry.sol"].OnceRegistry;
  const artifact = {
    contractName: "OnceRegistry", compiler: solc.version(), abi: c.abi,
    bytecode: "0x" + c.evm.bytecode.object, deployedBytecode: "0x" + c.evm.deployedBytecode.object,
  };
  if (eol) return artifact;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(artifact, null, 2) + "\n");
  return artifact;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = compile();
  console.log(`compiled OnceRegistry with solc ${a.compiler}: ${(a.bytecode.length - 2) / 2} bytes -> build/OnceRegistry.json`);
}
