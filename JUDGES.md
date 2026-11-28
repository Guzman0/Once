# Once: notes for judges

**Track:** Encrypted Apps. **Network:** QoreChain testnet `qorechain-diana`. **Contract:** OnceRegistry at [`0x7fCC5E7bea3aE992239F290468cD3D1B37756788`](https://explore.qore.network/tx/24E77EC58CD644873358AB4C361807FAF747B20FCDA132EA9E7C8C49767DAE0F).

Explorer links open on `explore.qore.network`; switch the explorer to **Testnet** if a link shows nothing. The explorer looks transactions up by their native QoreChain hash, so EVM transactions are linked by theirs; the table shows the EVM (`0x`) hash as the link text. The mapping is in [`evidence/explorer-links.json`](evidence/explorer-links.json). The contract link opens its deployment transaction.

**Live app:** [once-kyc.netlify.app](https://once-kyc.netlify.app/). **Demo video:** link coming before submission. **Check the evidence yourself:** `npm install && npm run live -- verify` (no accounts needed; last run 28 Nov 2026, every check passed).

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

One share cannot rebuild the key (cryptography). The registry refuses self-approval and anything after revocation or the end date (contract). Officers' ML-KEM-1024 keys are read from QoreChain's key registry.

## Two minutes

1. Read the problem: [README](README.md#the-problem). Bribed insiders, not hackers, leaked customers' passport scans at a major exchange in 2025.
2. Watch the bribed agent fail, on chain: [`evidence/testnet-run.json`](evidence/testnet-run.json), steps 5 and 6 below.
3. Try it in your browser at [once-kyc.netlify.app](https://once-kyc.netlify.app/), or run it yourself, offline, in under a minute: `npm install && npm run demo`, then `npm test` (31 tests).

## Track requirements, with evidence

| Requirement | How Once meets it | Evidence |
|---|---|---|
| **ML-KEM-1024 encryption** | Each of the three key shares of a document is sealed with QoreSeal to one officer's ML-KEM-1024 key. Approvals re-seal a share to the requesting officer the same way. The mode is explicit and recorded in the parcel: the testnet run uses ML-KEM-1024 alone, because the chain's registry publishes ML-KEM-1024 keys only; the web app uses hybrid (ML-KEM-1024 + X25519). Nothing downgrades silently. | [`lib/once.mjs`](lib/once.mjs) (`createParcel`, `grantShare`); a real sealed parcel from the live run: [`evidence/sample-parcel.json`](evidence/sample-parcel.json) |
| **Registered recipient keys** | The three officers publish their ML-KEM-1024 keys in QoreChain's key registry. Ada reads the keys from the chain (`fetchKemKey`) and seals to them; she never receives a key from the officers directly. | Registrations: [Sarah](https://explore.qore.network/tx/CB9B52927D0AE6845F78987F51220BCA088EE917D4984733861081D58C7C17FB), [Ben](https://explore.qore.network/tx/62CE253387A62DD930E3F6298C33BA470187B3913ECBAF80C2C63982F9A64E0A), [Tom](https://explore.qore.network/tx/75B83507DAC6FE70AF67DC91EEAAB6B6D22DC80DE9FAECF6C86AE15853C86BFF); code: [`lib/chain.mjs`](lib/chain.mjs) (`registerKemKey`, `registeredKemKey`) |
| **ML-DSA key binding** | Every account first registers its ML-DSA-87 key with a proof of possession. Each officer's ML-KEM-1024 key is then published by a hybrid-signed transaction (secp256k1 + ML-DSA-87), so the encryption key is bound to the account's post-quantum signing key by the chain itself. | ML-DSA-87 registrations: [Ada](https://explore.qore.network/tx/44E59614468703F4353147A92E1F9799A745C692BE49D58E92846CDAC3FCFDB9), [Sarah](https://explore.qore.network/tx/4EEEFDD505A2A91001C2CE2C77D3DF4FDAC1CEBD0890C0F35BCACEF21E711F63), [Ben](https://explore.qore.network/tx/5AA79D8F0B53E67C8549F23BF3E9555CF9D90B6250DA757FE3011AED6ACEC082), [Tom](https://explore.qore.network/tx/E462D3C44158ED05C21F20991A461592C647B10F5FC845A1EE5E25F40CC35BBD); all in [`evidence/testnet-setup.json`](evidence/testnet-setup.json) |
| **Client-side encryption and decryption** | The document is encrypted on the user's device (AES-256-GCM under a fresh key, split 2-of-3); officers open their shares and the document on their own devices. Only fingerprints go on chain. The parcel holds no readable personal data, which a test checks. | [`lib/once.mjs`](lib/once.mjs); test "the parcel holds no readable personal data" in [`test/once.test.mjs`](test/once.test.mjs) |

## The live run (27 Nov 2026)

| # | Step | Transaction |
|---|---|---|
| 1 | OnceRegistry deployed | [0x21f708b1…](https://explore.qore.network/tx/24E77EC58CD644873358AB4C361807FAF747B20FCDA132EA9E7C8C49767DAE0F) |
| 2 | Example Exchange registers its three officers | [0xb617b6a9…](https://explore.qore.network/tx/67817C639577186F34E394D6D51D67C0CAA504D7BD827F9F750F0EFA53C56361) |
| 3 | Ada, Sarah and Ben open EVM windows **scoped to OnceRegistry only** (hybrid-signed) | [Ada](https://explore.qore.network/tx/EF0721C46F41A19263733B8F9039E2F902447DE4689436F448F42C0C07DC1E64), [Sarah](https://explore.qore.network/tx/19FD35B5A8CA78BF7307847AD691368C4A36EEB53D9ADDB18F49BCA9F3AC109E), [Ben](https://explore.qore.network/tx/1A37E874FBA22CF92E036D865CA9796B88D80661628D048C3A572117D08F6058) |
| 4 | Ada seals her passport to the officers' on-chain keys and grants consent: "account opening", 90 days | [0x42226b96…](https://explore.qore.network/tx/73675D9CD192A5800BF201779C42382F797956D996CC0816A868D668F900167E) |
| 5 | **The bribed agent.** Sarah, alone, cannot rebuild the key from her one share. She files request #0 "quick look"… | [0xf032f0cf…](https://explore.qore.network/tx/AA54511140AA07DA11F705E038D0D597828DE78BA0C8E9FAE90124F34D2D1657) |
| 6 | …and tries to approve it herself: **refused by the contract (`SelfApproval`)**. Request #0 stays unapproved, in public. | no transaction (refused) |
| 7 | A real review: Sarah files request #1 "large withdrawal review" | [0xcfe2c39d…](https://explore.qore.network/tx/5D36860B3BB598C56D3EF983BE01A819A4504CE9AFF99D0F75EAAB36B63FE02B) |
| 8 | Ben re-seals his share to Sarah for request #1 only and records its fingerprint; Sarah opens the passport | [0xe370bbbc…](https://explore.qore.network/tx/080332ED7F3D766468F05D9EC99833910A983789A3836611C2050F5B935D774C) |
| 9 | Ada revokes consent | [0xb3335b7d…](https://explore.qore.network/tx/040E66502FFFAED9B85000BA424D34912C8B7350B5D7777680FC53A7697D947B) |
| 10 | Ben asks again: **refused by the contract (`ConsentInactive`)** | no transaction (refused) |

Machine-readable: [`evidence/testnet-deployment.json`](evidence/testnet-deployment.json), [`evidence/testnet-run.json`](evidence/testnet-run.json), [`evidence/testnet-setup.json`](evidence/testnet-setup.json).

**What the explorer shows for the EVM transactions (steps 1, 2, 4, 5, 7, 8 and 9):** they are signed with classical secp256k1, like every EVM-lane transaction on QoreChain, so the explorer marks them "not quantum-safe". It also shows that each ran inside a "Post-quantum authorized window" opened by a hybrid ML-DSA-87 transaction: the admin's window ([setup](evidence/testnet-setup.json)) for steps 1 and 2, and for steps 4 to 9 Ada's, Sarah's and Ben's windows from step 3, which admit transactions to OnceRegistry only. The post-quantum-signed transactions are the key registrations and the window openings. Details: [SECURITY.md](SECURITY.md#signatures-on-chain).

## What is new here

- **2-of-3 key splitting over QoreSeal.** QoreSeal seals to recipients; Once splits the document key 2-of-3 (Shamir) and seals one share to each officer, so no single officer can decrypt. This is key splitting, not threshold decryption: the approved officer rebuilds the key on her device.
- **Grants bound to one request.** An approval re-seals a share for one requester, one document and one request (bound with AAD), and its fingerprint is recorded on chain, so an approval cannot be reused or swapped.
- **Consent, purpose and expiry on chain,** with revocation enforced by the contract.
- **Scoped windows.** Users' and officers' EVM windows admit transactions to OnceRegistry only.

## Honest limits

See the full [security model and threat model](SECURITY.md).

- One officer alone cannot decrypt: that is enforced by cryptography. The two-officer approval, consent and revocation are enforced by the contract for officers who use it; two officers who collude can exchange shares outside Once and leave no record.
- Once is not threshold decryption. The approved officer rebuilds the key on her device and could keep it or the document. Ending access stops new access only.
- The chain records approvals, not openings.
- Anyone can register a platform on this demo contract; a real deployment needs verified platform identities.
- Who granted consent to which platform, and when, is public metadata. Documents and their contents never touch the chain.
- The demo uses five generated testnet accounts, and its "passport" is demo text.
