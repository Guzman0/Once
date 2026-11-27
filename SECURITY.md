# Once: security model and threat model

Once protects ID documents that a platform must hold for KYC. This file says exactly what is enforced by cryptography, what is enforced by the OnceRegistry contract for anyone who uses it, and what is not provided. Once is a hackathon build: it has not been audited, and QoreSeal is itself pending external review before 1.0.

## Parties

- **The user** (Ada) encrypts her document on her own device and records consent.
- **The platform** (an exchange) stores the encrypted parcel. It holds no key.
- **Three compliance officers** each hold one ML-KEM-1024 key (and, in hybrid mode, an X25519 key) and receive one sealed share of the document key.
- **OnceRegistry**, a contract on QoreChain, records consent and every access request and decision.

There is no key server or release service. Shares move directly between officers, sealed to each other.

## Enforced by cryptography

- **Client-side encryption.** The document is encrypted on the user's device with AES-256-GCM under a fresh random key and nonce. The platform and the chain never see it in the clear.
- **No single officer can decrypt.** The document key is split 2-of-3 with Shamir secret sharing (GF(2^8), the audited `shamir-secret-sharing` library). Each share is sealed with QoreSeal to one officer. One share reveals nothing about the key.
- **Three officers means three keys.** Sealing refuses officers whose ML-KEM-1024 (or X25519) keys repeat, so one person holding two addresses cannot collect two shares.
- **No reuse.** Every ciphertext is bound (AAD) to the chain, platform, document, officer and request. A share or grant cannot be replayed into another document, request or officer.
- **Wrong shares fail loudly.** A fake, duplicated or tampered share produces a wrong key, and AES-GCM authentication rejects it; the same share given twice is refused before combining.
- **No silent downgrade.** The QoreSeal mode is chosen once per parcel, explicitly, and recorded in it. Hybrid (ML-KEM-1024 + X25519) is the default and fails if a recipient's X25519 key is missing; ML-KEM-1024 alone must be asked for. Envelopes sealed in another mode than the parcel's are refused when opened.

## Enforced by the registry, for officers who use it

- Consent is per platform and per parcel (by fingerprint), with a purpose and an end date. Only the user can revoke it.
- A request needs active consent and must come from one of the platform's three officers. An approval or denial must come from a **different** officer, within a day of the request, while consent is still active. A request is decided once.
- An approval records the fingerprint of the share the approver re-sealed to the requester.
- Before opening, the requester's software checks the registry's record (`checkApproval` in `lib/once.mjs`): the request is approved, it is hers, it was decided by the officer whose grant she holds, the consent is for this parcel and still active, and the grant matches the recorded fingerprint.

**This is a procedural control, not a cryptographic one.** Two officers who collude can exchange their shares outside Once, rebuild the key and never touch the registry. What the registry gives the user is a public record of every access that goes through it, and a contract that refuses the ones it should.

## Signatures on chain

- **Native-lane transactions are hybrid-signed** (secp256k1 + ML-DSA-87): every account's key registration, each officer's ML-KEM-1024 key publication, the funding transfers and every EVM window opening. Each account's one-time ML-DSA-87 key registration carries a proof of possession.
- **Contract calls are not post-quantum signed.** Consent, requests, approvals and revocation are EVM transactions, signed with classical secp256k1 (EIP-155), as every EVM-lane transaction on QoreChain is. The explorer marks them "not quantum-safe". Their authority is bounded in advance by an EVM window opened with a hybrid ML-DSA-87 signature, which for Ada and the officers admits transactions to OnceRegistry only, for a limited number of transactions, blocks and value. The explorer shows this as "Post-quantum authorized window".
- So an attacker who could forge secp256k1 signatures could not act outside such a window, or send to any contract but OnceRegistry, but could act within an open window until it expires or is used up.

## Not provided

- **Threshold decryption.** Once uses key splitting, not threshold decryption. The approved officer rebuilds the whole key on her device. From then on she could reopen the document, keep the key or pass it on.
- **Proof of opening.** Opening happens on the officer's device. The chain records approvals, not openings.
- **Taking back an opened document.** Revocation and the end date stop new requests and approvals only.
- **Hidden metadata.** Who consented to which platform, and who asked and approved when, is public. Documents and their contents never touch the chain.
- **Protection from a compromised officer device**, or from a platform that saves a document after two officers open it.
- **Protection inside a compromised browser.** Malicious extensions or a compromised browser can read what the page reads. JavaScript cannot guarantee memory is wiped: Once overwrites keys and shares when it is done with them, including when something fails, but copies the engine makes are outside its control.

## The web page

- No third-party requests: fonts are bundled, and no analytics or trackers are loaded. A browser test confirms every request during a full run goes to the page's own origin.
- A Content-Security-Policy (`web/public/_headers`, served by Netlify) allows scripts, styles and fonts from the page's own origin only, and no outgoing connections.
- Nothing is stored in localStorage, sessionStorage, IndexedDB or cookies, and nothing is logged to the console.
- Uploads: PNG, JPEG, WebP or PDF, up to 10 MB, read into memory only. File names are shown as text, never as HTML. PDFs are not rendered.
- No source maps are published.

## Keys and officers over time

- The contract fixes a platform's three officers at registration; it has no way to change them. A new set of officers means a new platform registration and new consents.
- An officer who replaces her ML-KEM-1024 key on chain cannot open shares sealed to the old key unless she keeps it. Parcels are not re-sealed automatically.

## Contract notes (`contracts/OnceRegistry.sol`)

- **Open registration.** Anyone can call `registerPlatform`; names are not unique and are not verified business identities. The admin may list itself as one of the officers. A real deployment would need an allow-list or verified platform identities. The demo registers one platform.
- **Strings.** `purpose` and `reason` have no length limit or minimum; the caller pays for long strings in gas.
- **Several consents per parcel and platform are allowed**, on purpose: a user can consent again after revoking. Each consent has its own id, record and end date.
- **Error naming.** An officer who tries to approve **or deny** her own request gets `SelfApproval`; the deployed contract uses that one name for both.
- **Bounds.** Approvals must come within `REQUEST_TTL` (one day). Consent end dates have no maximum.
- **No external calls**, so no reentrancy surface. Every state change emits an event: `PlatformRegistered`, `ConsentGranted`, `ConsentRevoked`, `AccessRequested`, `AccessApproved`, `AccessDenied`.
- The deployed contract is at `0x7fCC5E7bea3aE992239F290468cD3D1B37756788` on `qorechain-diana`. Its source has not been verified on the explorer; instead, `npm run live -- verify` compares the code deployed there with `contracts/OnceRegistry.sol` as built from this repository, and checks every evidence transaction. It needs no accounts.
- Gas measured in the tests: consent about 153,000, request about 182,000, approval about 95,000 (95,000 on testnet too), revocation about 35,000; deployment about 1.4 million on testnet.

## The two demos

- **Testnet run.** Officers' ML-KEM-1024 keys were registered on chain and read from there; the contract above enforced the rules. The chain's key registry publishes ML-KEM-1024 keys only, so the testnet parcel is sealed in ML-KEM-1024 mode (chosen explicitly). Hybrid sealing on testnet would need recipient cards carrying each officer's X25519 key, which is future work.
- **Web app.** Real encryption, 2-of-3 splitting and hybrid sealing, but the officers' keys are generated in the browser and the registry's rules run locally.

## Tested

`npm test` (42 tests: offline, on the real cryptography and the real contract in an in-memory EVM) covers: one officer alone, an outsider, self-approval and self-denial, decided requests, revoked and ended consent, late approvals, replayed and swapped grants, tampered parcels, duplicate keys, duplicate shares, mode mismatches and missing X25519 keys, each check made before opening, all three two-share pairs and all three shares, shares from different documents, parcels moved to another chain or platform, grants redirected to another officer, malformed envelopes, grants and keys, oversized documents, outsiders deciding, consent ending while a request is pending, and zero or duplicate officer addresses.
