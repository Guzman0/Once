# Once

**KYC you hand over once, that no single insider can read.**

Built for Build Before Q-Day, the QoreChain Developer Fest (Encrypted Apps).

## Judges start here

- **Live on QoreChain testnet:** OnceRegistry at [`0x7fCC5E7bea3aE992239F290468cD3D1B37756788`](https://explore.qore.network/address/0x7fCC5E7bea3aE992239F290468cD3D1B37756788) (`qorechain-diana`).
- **Every track requirement mapped to its evidence, and the full live run with transaction links:** [JUDGES.md](JUDGES.md).
- **The key moment:** a bribed compliance officer cannot open a passport alone, and cannot approve her own request ([refused on chain](JUDGES.md#the-live-run-27-nov-2026)).
- **Try it in your browser:** [guzman0.github.io/once](https://guzman0.github.io/once/). Real ML-KEM-1024 sealing and 2-of-3 splitting in the page; the registry's rules run locally, and the page links the same flow live on testnet.
- **Or in a terminal, offline, in a minute:** `npm install && npm run demo`.

## The problem

Every crypto user sends passport scans and selfies to platform after platform, and each copy sits in a database waiting to leak. The biggest risk is not hackers but insiders: in 2025, bribed support agents at a major exchange copied customers' government ID images, and those customers were then targeted by scammers posing as the exchange.

ID documents never expire in an attacker's hands. A passport number and a face stay the same for decades, which makes KYC data the ideal target for "harvest now, decrypt later".

## What Once does

1. **Seal once.** The user encrypts their ID document on their own device with a fresh key. Nothing readable leaves the device.
2. **No single insider can open it.** The document key is split 2-of-3 (Shamir), and each share is sealed with QoreSeal (ML-KEM-1024 + X25519) to one of the platform's three compliance officers. One share alone reveals nothing.
3. **Share by consent.** The user records consent on QoreChain: which platform, for what purpose, until when, and the fingerprint of the exact parcel they handed over.
4. **Two officers to open, both on the record.** One officer requests access with a reason. A different officer approves by re-sealing their share to the requester for that one request, and records the fingerprint of that grant on chain. Only then can the document be opened.
5. **The user sees everything and can revoke.** Every request, approval and denial is public. After revocation or expiry, the contract refuses new requests and approvals.

## Try it (offline)

Requires Node.js 20 or newer.

```sh
npm install
npm run demo   # the whole story: sealing, consent, a bribed agent refused, a 2-officer review, revocation
npm test       # 22 tests: cryptography and contract
```

The demo uses the real cryptography and the real contract, on an in-memory EVM.

## Run it live (QoreChain testnet, `qorechain-diana`)

Five demo accounts play the parts: the exchange admin, Ada (the user) and three compliance officers. They are created fresh, for testnet only, and kept in `.once/` (never committed).

```sh
npm install
npm run live -- setup     # creates the demo accounts and prints the admin's qor1 address
#   paste that address into https://dashboard.qorechain.io/faucet (100 test QOR)
npm run live -- prepare   # funds the others; registers ML-DSA-87 keys; officers publish ML-KEM-1024 keys; opens the admin's EVM window
npm run live -- deploy    # deploys OnceRegistry and registers the exchange's three officers
npm run live -- demo      # the whole story on chain, with explorer links
npm run live -- status    # balances, keys and windows at any time
```

What happens on chain:

- Every native transaction is hybrid-signed (secp256k1 + ML-DSA-87), except each account's one-time ML-DSA-87 key registration, which carries a proof of possession.
- Each officer publishes an ML-KEM-1024 key in QoreChain's key registry. Ada reads those keys from the chain and seals to them; she never takes a key from the officers directly.
- Ada's and the officers' EVM windows are scoped to the OnceRegistry address, so their accounts cannot send EVM transactions anywhere else.
- The transactions are saved to `evidence/testnet-run.json` and `evidence/testnet-deployment.json`, and a sample sealed parcel to `evidence/sample-parcel.json`.

## How it is built

| Part | Where | What it does |
|---|---|---|
| Cryptography | [`lib/once.mjs`](lib/once.mjs) | AES-256-GCM document encryption, 2-of-3 Shamir split of the key, each share sealed with QoreSeal to one officer, grants re-sealed to the requester. Every ciphertext is bound (AAD) to the chain, platform, document, officer and request, so nothing can be replayed elsewhere. |
| Contract | [`contracts/OnceRegistry.sol`](contracts/OnceRegistry.sol) | Platforms and their three officers, consent with purpose and expiry, revocation, two-officer access with the grant fingerprint, and read functions for the user's dashboard. |
| Tests | [`test/`](test) | The bribed agent alone, an outsider, replayed grants, tampered parcels, self-approval, revoked and expired consent, late approvals. |
| Demo | [`scripts/demo.mjs`](scripts/demo.mjs) | The full flow, end to end, offline. |
| Testnet | [`lib/chain.mjs`](lib/chain.mjs), [`scripts/live.mjs`](scripts/live.mjs) | Accounts, hybrid-signed native transactions, key registration (ML-DSA-87 and ML-KEM-1024), scoped EVM windows, deployment and the live run. |

## Security notes

- **What Once stops:** a single insider (or anyone who bribes one) reading a document; reading a document without leaving a public record; reusing an approval for another document or request; opening anything after the user revokes consent.
- **What it does not stop:** two officers colluding, or an officer keeping a copy of a document they were allowed to open. Once removes the single point of failure and makes every access visible; it cannot make an authorised reader forget.
- **Metadata is public:** consents and access requests are on chain (who, which platform, when). The documents and their contents never are.
- QoreSeal is pending external review before 1.0, as its authors note.

## Status

- [x] Client-side sealing and 2-of-3 key split
- [x] Consent registry contract
- [x] 2-of-3 access flow with on-chain log
- [x] Attack demo: a single officer cannot open a file
- [x] Tests (22) and offline demo
- [x] Testnet scripts: key registration, scoped windows, deployment, live run
- [x] Live run on QoreChain testnet (`qorechain-diana`) with transaction evidence
- [x] Web app: Ada's side, the compliance desk and her access record (`web/`, built to `docs/`; run locally with `npm run web`)
- [ ] Demo video

## Credits

- [QoreSeal](https://github.com/qorechain/qoreseal) (`@qorechain/qoreseal`, Apache-2.0) for ML-KEM-1024 sealing.
- The QoreChain SDK and EVM helpers (`@qorechain/sdk`, `@qorechain/evm`) for hybrid signing, key registration and EVM windows.
- [shamir-secret-sharing](https://github.com/privy-io/shamir-secret-sharing) (Apache-2.0) for the 2-of-3 split.
- [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) and [@noble/hashes](https://github.com/paulmillr/noble-hashes) (MIT) for AES-256-GCM and SHA-256.
- QoreChain's [Build Before Q-Day workshops](https://github.com/qorechain/build-before-qday) for the patterns this builds on.
- Built with the help of Claude (Anthropic) as an AI coding assistant; see [AI_USAGE.md](AI_USAGE.md).

## Licence

MIT. See [LICENSE](LICENSE).
