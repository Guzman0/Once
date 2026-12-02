# Once

**KYC you hand over once, that no single insider can read.**

Built for Build Before Q-Day, the QoreChain Developer Fest (Encrypted Apps).

## Judges start here

- **Live on QoreChain testnet:** OnceRegistry at [`0xbCaa5A46Ce5fc9B115f3B6DCca01f1fA06Af0024`](https://explore.qore.network/tx/C4301B6A424396425572E742FA1C0D5EBE86390F6192DDE8EB28B54875A61992) (`qorechain-diana`). Every request and approval carries the officer's ML-DSA-87 signature, which the contract verifies on chain through QoreChain's PQC precompiles.
- **Every track requirement mapped to its evidence, and the full live run with transaction links:** [JUDGES.md](JUDGES.md).
- **The key moment:** a bribed compliance officer cannot open a passport with her one share (cryptography), and cannot approve her own request; and someone who has broken an officer's secp256k1 key still cannot approve without that officer's ML-DSA-87 key ([both refused by the contract on chain](JUDGES.md#the-live-run-1-dec-2026)).
- **What is and isn't cryptographic:** [Security model](#security-model). Once uses Shamir 2-of-3 key splitting, not threshold decryption, and says exactly what that does and does not protect.
- **Watch the demo:** [youtu.be/qhsG0uKI7bE](https://youtu.be/qhsG0uKI7bE) (2:18).
- **Try it in your browser:** [once-kyc.netlify.app](https://once-kyc.netlify.app/). The encryption, the 2-of-3 split and the ML-DSA-87 signatures are real; the officers' keys are generated in the page and a copy of the registry's rules runs locally, so no wallet is needed. The page lists the same flow on testnet, with every transaction.
- **Or in a terminal, offline, in a minute:** `npm install && npm run demo`.
- **Check the evidence yourself:** `npm run live -- verify` rebuilds the contract from this source and compares it byte for byte with the deployed code, checks every recorded transaction on chain, and re-verifies each ML-DSA-87 signature against the officer's registered key.
- **Audit record:** [AUDIT.md](AUDIT.md) lists what was checked, how, and what was fixed.

## The problem

Every crypto user sends passport scans and selfies to platform after platform, and each copy sits in a database waiting to leak. The biggest risk is not hackers but insiders: in 2025, bribed support agents at a major exchange copied customers' government ID images, and those customers were then targeted by scammers posing as the exchange.

ID documents never expire in an attacker's hands. A passport number and a face stay the same for decades, which makes KYC data the ideal target for "harvest now, decrypt later".

## What Once does

1. **Seal once.** The user encrypts their ID document on their own device with a fresh key. Nothing readable leaves the device.
2. **No single officer can decrypt it.** The document key is split 2-of-3 with Shamir secret sharing, and each share is sealed with QoreSeal to one of the platform's three compliance officers, each with a different key. The sealing mode is explicit and recorded in the parcel: hybrid (ML-KEM-1024 + X25519) by default, or ML-KEM-1024 alone when sealing to keys read from the chain's registry, which publishes ML-KEM-1024 keys only. One share reveals nothing about the key.
3. **Share by consent.** The user records consent on QoreChain: which platform, for what purpose, until when, and the fingerprint of the exact parcel they handed over.
4. **Two officers to open, through the registry.** One officer requests access with a reason. A different officer approves by re-sealing their share to the requester for that one request, and records the fingerprint of that grant on chain. Before opening, the requester's software checks the registry's record: approved, her request, decided by the officer whose grant she holds, consent active, grant matching the recorded fingerprint. Then it rebuilds the key from two shares and opens the document. Officers who collude can skip this step; see the [security model](#security-model).
5. **The user sees every request and can end access.** Every request, approval and denial made through the registry is public. After revocation or the end date, the contract refuses new requests and approvals. Ending access cannot take back a document that was already opened.

## Try it (offline)

Requires Node.js 20 or newer.

```sh
npm install
npm run demo   # the whole story: sealing, consent, a bribed agent refused, a 2-officer review, revocation
npm test       # 53 tests: cryptography, contract (with its ML-DSA-87 checks) and the web app's registry
```

The demo uses the real cryptography, real ML-DSA-87 signatures and the real contract, on an in-memory EVM. QoreChain's PQC precompiles are stood in for there ([`lib/localpqc.mjs`](lib/localpqc.mjs)): the stand-in accepts only signatures already verified with real ML-DSA-87. On testnet the real precompiles verify them.

## Run it live (QoreChain testnet, `qorechain-diana`)

Five demo accounts play the parts: the exchange admin, Ada (the user) and three compliance officers. They are created fresh, for testnet only, and kept in `.once/` (never committed).

```sh
npm install
npm run live -- setup     # creates the demo accounts and prints the admin's qor1 address
#   paste that address into https://dashboard.qorechain.io/faucet (100 test QOR)
npm run live -- prepare   # funds the others; registers ML-DSA-87 keys; officers publish ML-KEM-1024 keys; opens the admin's EVM window
npm run live -- pqcheck   # read-only, free: checks the chain's PQC precompiles with the officers' real keys
npm run live -- deploy    # deploys OnceRegistry and registers the exchange's three officers
npm run live -- demo      # the whole story on chain, with explorer links
npm run live -- status    # balances, keys and windows at any time
npm run live -- verify    # anyone: checks the deployed code and every evidence transaction on chain (no accounts needed)
```

What happens on chain:

- Every native transaction is hybrid-signed (secp256k1 + ML-DSA-87), except each account's one-time ML-DSA-87 key registration, which carries a proof of possession.
- The contract calls (consent, requests, approvals, revocation) are EVM transactions and are signed with classical secp256k1, as all EVM-lane transactions are; the explorer marks them "not quantum-safe". Each runs in a post-quantum-authorized window, and **requests and approvals also carry the officer's ML-DSA-87 signature, which the contract verifies** with the PQC Key Status (`0x0a02`) and PQC Verify (`0x0a01`) precompiles. The run includes an approval sent from Ben's account without his ML-DSA-87 key, refused with `BadPqSignature` (see [SECURITY.md](SECURITY.md#signatures-on-chain)).
- Each officer publishes an ML-KEM-1024 key in QoreChain's key registry. Ada reads those keys from the chain and seals to them; she never takes a key from the officers directly.
- Ada's and the officers' EVM windows are scoped to the OnceRegistry address, so their accounts cannot send EVM transactions anywhere else.
- The transactions are saved to `evidence/testnet-run.json` and `evidence/testnet-deployment.json`, and the sealed parcel Ada consented to in `evidence/sample-parcel.json` (sealed in ML-KEM-1024 mode; its fingerprint matches the consent on chain, which `verify` checks). The first deployment, from before the contract checked ML-DSA-87 signatures, is kept in `evidence/archive/`.

## How it is built

| Part | Where | What it does |
|---|---|---|
| Cryptography | [`lib/once.mjs`](lib/once.mjs) | AES-256-GCM document encryption, 2-of-3 Shamir split of the key, each share sealed with QoreSeal to one officer, grants re-sealed to the requester. Every ciphertext is bound (AAD) to the chain, platform, document, officer and request, so nothing can be replayed elsewhere. |
| Contract | [`contracts/OnceRegistry.sol`](contracts/OnceRegistry.sol) | Platforms and their three officers, consent with purpose and expiry, revocation, two-officer access with the grant fingerprint, ML-DSA-87 signature checks on every request and approval (QoreChain PQC precompiles), and read functions for the user's dashboard. |
| Signing | [`lib/pqsign.mjs`](lib/pqsign.mjs), [`lib/pqtext.mjs`](lib/pqtext.mjs) | The exact texts officers sign, ML-DSA-87 signing in QoreSign's message format, and an independent check of a transaction's signature against the officer's key on chain. |
| Tests | [`test/`](test) | The bribed agent alone, an outsider, replayed grants, tampered parcels, self-approval, revoked and expired consent, late approvals, and forged, replayed or swapped ML-DSA-87 signatures. |
| Demo | [`scripts/demo.mjs`](scripts/demo.mjs) | The full flow, end to end, offline. |
| Testnet | [`lib/chain.mjs`](lib/chain.mjs), [`scripts/live.mjs`](scripts/live.mjs) | Accounts, hybrid-signed native transactions, key registration (ML-DSA-87 and ML-KEM-1024), scoped EVM windows, deployment and the live run. |

## Security model

The full model, with the threat model and contract notes, is in [SECURITY.md](SECURITY.md). In short:

- **Enforced by cryptography:** client-side encryption; no single officer can decrypt (Shamir 2-of-3, each share sealed to a different officer key); no replay across documents, requests or officers; no silent downgrade from hybrid sealing.
- **Enforced by the registry, for officers who use it:** consent per platform and document with an end date, revocation, and approval by a second officer, each request and approval signed with the officer's ML-DSA-87 key and verified by the contract. This is procedural: two officers who collude can exchange shares outside Once and leave no record.
- **Not provided:** threshold decryption (the approved officer rebuilds the whole key on her device), proof of opening, taking back an opened document, hidden metadata.
- **Scope of the demos:** the testnet run used keys registered on chain (ML-KEM-1024 mode, ML-DSA-87 keys with proof of possession) and the deployed contract. The web page seals in hybrid mode but generates the officers' keys in the browser and runs a copy of the registry's rules, including the ML-DSA-87 check, locally.

## Status

- [x] Client-side sealing and 2-of-3 key split
- [x] Consent registry contract
- [x] Two-officer access flow (request plus approval by a different officer), recorded on chain
- [x] Attack demo: a single officer cannot open a file
- [x] Tests (53) and offline demo
- [x] Hardening from an external review: explicit sealing mode, distinct officer keys, duplicate-share and approval checks before opening
- [x] Testnet scripts: key registration, scoped windows, deployment, live run
- [x] Live run on QoreChain testnet (`qorechain-diana`) with transaction evidence
- [x] ML-DSA-87 signatures on requests and approvals, verified inside the contract (redeployed and rerun on testnet, 1 Dec 2026)
- [x] Web app: Ada's side, the compliance desk and her access record (`web/`, built to `docs/` and hosted on Netlify; run locally with `npm run web`)
- [x] Demo video: [youtu.be/qhsG0uKI7bE](https://youtu.be/qhsG0uKI7bE)

## Credits

- [QoreSeal](https://github.com/qorechain/qoreseal) (`@qorechain/qoreseal`, Apache-2.0) for ML-KEM-1024 sealing.
- The QoreChain SDK and EVM helpers (`@qorechain/sdk`, `@qorechain/evm`) for hybrid signing, key registration and EVM windows.
- [shamir-secret-sharing](https://github.com/privy-io/shamir-secret-sharing) (Apache-2.0) for the 2-of-3 split.
- [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) and [@noble/hashes](https://github.com/paulmillr/noble-hashes) (MIT) for AES-256-GCM and SHA-256.
- QoreChain's [Build Before Q-Day workshops](https://github.com/qorechain/build-before-qday) for the patterns this builds on.
- Built with the help of Claude (Anthropic) as an AI coding assistant; see [AI_USAGE.md](AI_USAGE.md).

## Licence

MIT. See [LICENSE](LICENSE).
