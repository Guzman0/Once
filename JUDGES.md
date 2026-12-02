# Once: notes for judges

**Track:** Encrypted Apps. **Network:** QoreChain testnet `qorechain-diana`. **Contract:** OnceRegistry at [`0xbCaa5A46Ce5fc9B115f3B6DCca01f1fA06Af0024`](https://explore.qore.network/tx/C4301B6A424396425572E742FA1C0D5EBE86390F6192DDE8EB28B54875A61992). Every request and approval carries the officer's **ML-DSA-87 signature, verified inside the contract** through QoreChain's PQC precompiles.

Explorer links open on `explore.qore.network`; switch the explorer to **Testnet** if a link shows nothing. The explorer looks transactions up by their native QoreChain hash, so EVM transactions are linked by theirs; the table shows the EVM (`0x`) hash as the link text. The mapping is in [`evidence/explorer-links.json`](evidence/explorer-links.json). The contract link opens its deployment transaction.

**Live app:** [once-kyc.netlify.app](https://once-kyc.netlify.app/). **Demo video:** [youtu.be/qhsG0uKI7bE](https://youtu.be/qhsG0uKI7bE) (2:18; its closing testnet scenes show the first deployment, before the on-chain ML-DSA-87 check; the current run is below). **Check the evidence yourself:** `npm install && npm run live -- verify` (no accounts needed; it rebuilds the contract from source, checks every transaction, and re-verifies every ML-DSA-87 signature against the officer's key on chain).

## How it works

```mermaid
flowchart LR
  subgraph Ada["Ada's device"]
    D[ID document] -->|AES-256-GCM, fresh key| C[Ciphertext]
    K[Document key] -->|Shamir 2-of-3| S1[Share 1]
    K --> S2[Share 2]
    K --> S3[Share 3]
  end
  S1 -->|QoreSeal, ML-KEM-1024| Sarah
  S2 -->|QoreSeal, ML-KEM-1024| Ben
  S3 -->|QoreSeal, ML-KEM-1024| Tom
  C --> X[(Exchange stores the parcel)]
  subgraph Chain["QoreChain: OnceRegistry"]
    R1[Consent: platform, parcel fingerprint, purpose, end date]
    R2[Request by Sarah]
    R3[Approval by a different officer + grant fingerprint]
  end
  Ben -->|re-seals his share to Sarah for one request| Sarah
  Sarah -->|2 shares rebuild the key| Open[Document opens on Sarah's device]
```

One share cannot rebuild the key (cryptography). The registry refuses self-approval and anything after revocation or the end date (contract). Officers' ML-KEM-1024 keys are read from QoreChain's key registry. Each request and approval must be signed with the officer's registered ML-DSA-87 key, and the contract checks that signature itself (precompiles `0x0a02` for the key, `0x0a01` to verify), so a broken secp256k1 key is not enough to approve.

## Two minutes

1. Read the problem: [README](README.md#the-problem). Bribed insiders, not hackers, leaked customers' passport scans at a major exchange in 2025.
2. Watch the bribed agent fail, on chain: [`evidence/testnet-run.json`](evidence/testnet-run.json), steps 5 to 7 below, including an approval from Ben's account without his ML-DSA-87 key, refused by the contract.
3. Try it in your browser at [once-kyc.netlify.app](https://once-kyc.netlify.app/), or run it yourself, offline, in under a minute: `npm install && npm run demo`, then `npm test` (53 tests).

## Track requirements, with evidence

| Requirement | How Once meets it | Evidence |
|---|---|---|
| **ML-KEM-1024 encryption** | Each of the three key shares of a document is sealed with QoreSeal to one officer's ML-KEM-1024 key. Approvals re-seal a share to the requesting officer the same way. The mode is explicit and recorded in the parcel: the testnet run uses ML-KEM-1024 alone, because the chain's registry publishes ML-KEM-1024 keys only; the web app uses hybrid (ML-KEM-1024 + X25519). Nothing downgrades silently. | [`lib/once.mjs`](lib/once.mjs) (`createParcel`, `grantShare`); a real sealed parcel from the live run: [`evidence/sample-parcel.json`](evidence/sample-parcel.json) |
| **Registered recipient keys** | The three officers publish their ML-KEM-1024 keys in QoreChain's key registry. Ada reads the keys from the chain (`fetchKemKey`) and seals to them; she never receives a key from the officers directly. | Registrations: [Sarah](https://explore.qore.network/tx/CB9B52927D0AE6845F78987F51220BCA088EE917D4984733861081D58C7C17FB), [Ben](https://explore.qore.network/tx/62CE253387A62DD930E3F6298C33BA470187B3913ECBAF80C2C63982F9A64E0A), [Tom](https://explore.qore.network/tx/75B83507DAC6FE70AF67DC91EEAAB6B6D22DC80DE9FAECF6C86AE15853C86BFF); code: [`lib/chain.mjs`](lib/chain.mjs) (`registerKemKey`, `registeredKemKey`) |
| **ML-DSA key binding** | Every account first registers its ML-DSA-87 key with a proof of possession. Each officer's ML-KEM-1024 key is then published by a hybrid-signed transaction (secp256k1 + ML-DSA-87), so the encryption key is bound to the account's post-quantum signing key by the chain itself. **The contract then uses that same key:** `requestAccess` and `approveAccess` take an ML-DSA-87 signature over text the contract rebuilds from the call (registry, officer, consent or request, nonce or grant fingerprint), and verify it on chain with the PQC precompiles; keys without proof of possession are refused. | Contract: [`contracts/OnceRegistry.sol`](contracts/OnceRegistry.sol) (`_checkPq`); refused forged approval in step 7 below. ML-DSA-87 registrations: [Ada](https://explore.qore.network/tx/44E59614468703F4353147A92E1F9799A745C692BE49D58E92846CDAC3FCFDB9), [Sarah](https://explore.qore.network/tx/4EEEFDD505A2A91001C2CE2C77D3DF4FDAC1CEBD0890C0F35BCACEF21E711F63), [Ben](https://explore.qore.network/tx/5AA79D8F0B53E67C8549F23BF3E9555CF9D90B6250DA757FE3011AED6ACEC082), [Tom](https://explore.qore.network/tx/E462D3C44158ED05C21F20991A461592C647B10F5FC845A1EE5E25F40CC35BBD); all in [`evidence/testnet-setup.json`](evidence/testnet-setup.json) |
| **Client-side encryption and decryption** | The document is encrypted on the user's device (AES-256-GCM under a fresh key, split 2-of-3); officers open their shares and the document on their own devices. Only fingerprints go on chain. The parcel holds no readable personal data, which a test checks. | [`lib/once.mjs`](lib/once.mjs); test "the parcel holds no readable personal data" in [`test/once.test.mjs`](test/once.test.mjs) |

## The live run (1 Dec 2026)

| # | Step | Transaction |
|---|---|---|
| 1 | OnceRegistry deployed (accepts ML-DSA-87 signatures for `qorechain-diana` only) | [0xca30a53d…](https://explore.qore.network/tx/C4301B6A424396425572E742FA1C0D5EBE86390F6192DDE8EB28B54875A61992) |
| 2 | Example Exchange registers its three officers | [0x0fea3684…](https://explore.qore.network/tx/57CEE31A5B3EAC4A1BE2FBF7C07E23F3C25B2AE208834136BEA162DF3BCFD6E8) |
| 3 | Ada, Sarah and Ben open EVM windows **scoped to OnceRegistry only** (hybrid-signed) | [Ada](https://explore.qore.network/tx/E321441CC7569F5029C380C1705F4644577A0A1FFDAB2F8371BED4369F4E233A), [Sarah](https://explore.qore.network/tx/90ED1C4E2BBA31DE27FAD0281FBDD083C1F4269EE9DD8A00A5EEB77AA57F8E12), [Ben](https://explore.qore.network/tx/79AB4E2401CB856CA29785A04F6885A86CA8232BE073ABA655CB57D7152F02A6) |
| 4 | Ada seals her passport to the officers' on-chain keys and grants consent: "account opening", 90 days | [0x7be58a14…](https://explore.qore.network/tx/2E48E0CBF1B01037B38C0267F6B78E7F45566B7AFD544D350F7FA1D9544531E5) |
| 5 | **The bribed agent.** Sarah, alone, cannot rebuild the key from her one share. She files request #0 "quick look", signed with her ML-DSA-87 key, checked on chain… | [0xf6f52f7c…](https://explore.qore.network/tx/8C0E2C608FE8AB5E3FBDD90FECE246A1C1B49D561AD824189121FF51B0605FC6) |
| 6 | …and tries to approve it herself: **refused by the contract (`SelfApproval`)**. | no transaction (refused) |
| 7 | **After Q-Day.** Someone who has broken Ben's secp256k1 key sends an approval from his account, but cannot sign with his ML-DSA-87 key: **refused by the contract (`BadPqSignature`)**. Request #0 stays unapproved, in public. | no transaction (refused) |
| 8 | A real review: Sarah files request #1 "large withdrawal review", ML-DSA-87 signed | [0x4e0a3817…](https://explore.qore.network/tx/659B06F7E72FA2A0909BF8FE46E4DD962201ECF9EB5C8BB759B4F3F3EEB73CB8) |
| 9 | Ben re-seals his share to Sarah for request #1 only; his approval, ML-DSA-87 signed and checked on chain, records the grant fingerprint; Sarah opens the passport | [0xd01d31b2…](https://explore.qore.network/tx/2EE0263D96A6ACFC5087DE887EE23EAA6D0E435C802E488B9EE9E74A340468FE) |
| 10 | Ada revokes consent | [0xd8919d10…](https://explore.qore.network/tx/B461777002750ECC1C06505A29137882A5A39286AFF13A00B1EBB7857B7BAAB9) |
| 11 | Ben asks again: **refused by the contract (`ConsentInactive`)** | no transaction (refused) |

Steps 6, 7 and 11 are refusals: the script runs each call against the deployed contract without sending it and records the contract's error. The first deployment (27 Nov, before the contract checked ML-DSA-87 signatures) is kept in [`evidence/archive/`](evidence/archive/).

Machine-readable: [`evidence/testnet-deployment.json`](evidence/testnet-deployment.json), [`evidence/testnet-run.json`](evidence/testnet-run.json), [`evidence/testnet-setup.json`](evidence/testnet-setup.json).

**What the explorer shows for the EVM transactions (steps 1, 2, 4, 5, 8, 9 and 10):** they are signed with classical secp256k1, like every EVM-lane transaction on QoreChain, so the explorer marks them "not quantum-safe". Each ran inside a "Post-quantum authorized window" opened by a hybrid ML-DSA-87 transaction: the admin's window for steps 1 and 2, and for steps 4 to 10 Ada's, Sarah's and Ben's windows from step 3, which admit transactions to OnceRegistry only. On top of that, the two actions that give access, the request (steps 5 and 8) and the approval (step 9), carry the officer's ML-DSA-87 signature in their calldata, verified by the contract; step 7 shows what happens without it. Consent and revocation (steps 4 and 10) are not ML-DSA-signed in the contract. Details: [SECURITY.md](SECURITY.md#signatures-on-chain).

## What is new here

- **2-of-3 key splitting over QoreSeal.** QoreSeal seals to recipients; Once splits the document key 2-of-3 (Shamir) and seals one share to each officer, so no single officer can decrypt. This is key splitting, not threshold decryption: the approved officer rebuilds the key on her device.
- **Grants bound to one request.** An approval re-seals a share for one requester, one document and one request (bound with AAD), and its fingerprint is recorded on chain, so an approval cannot be reused or swapped.
- **Consent, purpose and expiry on chain,** with revocation enforced by the contract.
- **Scoped windows.** Users' and officers' EVM windows admit transactions to OnceRegistry only.
- **Post-quantum approvals inside the contract.** The two-officer rule is enforced on ML-DSA-87 signatures, not only on secp256k1 senders, so it survives a break of the classical key.

## Honest limits

See the full [security model and threat model](SECURITY.md).

- One officer alone cannot decrypt: that is enforced by cryptography. The two-officer approval, consent and revocation are enforced by the contract for officers who use it; two officers who collude can exchange shares outside Once and leave no record.
- Once is not threshold decryption. The approved officer rebuilds the key on her device and could keep it or the document. Ending access stops new access only.
- The chain records approvals, not openings.
- Anyone can register a platform on this demo contract; a real deployment needs verified platform identities.
- Who granted consent to which platform, and when, is public metadata. Documents and their contents never touch the chain.
- The demo uses five generated testnet accounts, and its "passport" is demo text.
