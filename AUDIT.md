# Once: audit record

A pass over the code, the contract, the web app and the evidence, against two external review checklists (27 Nov 2026). Each item is marked **Verified** (checked, nothing to change), **Fixed** (a real issue, now changed, with a test where one fits), **Documented** (a limit, now stated in [SECURITY.md](SECURITY.md)) or **Open** (needs the owner or the live network).

This is a self-review, not an independent security audit. Neither Once nor QoreSeal has been audited by a third party.

## 1. Cryptography (`lib/once.mjs`)

| Item | Status | How |
|---|---|---|
| Fresh random 256-bit key and 96-bit nonce per parcel | Verified | `randomBytes` from `crypto.getRandomValues`; one key, one nonce, one encryption |
| File name, type and size encrypted with the document | Verified | Encrypted inside the AES-GCM payload |
| Tampered or wrong-key ciphertext fails safely | Verified | AES-GCM authentication; test "a changed parcel does not open" |
| Key and shares wiped on every path, including failures | Fixed | `try/finally` around encryption, splitting, sealing and granting; shares wiped after opening. JavaScript wiping is best effort (documented) |
| Empty, non-byte and oversized documents | Fixed | Refused; 10 MB limit; tests |
| All two-share pairs, all three shares, one share | Verified | Tests for 0+2, 2+1, 1+0, 0+1+2, and one share alone |
| Duplicate share counted twice | Fixed | Refused before combining; test |
| Shares from different documents | Verified | Combine to a wrong key, which AES-GCM rejects; test |
| Duplicate officer keys collapsing the threshold | Fixed | Refused at sealing; tests |
| Silent hybrid to ML-KEM-only downgrade | Fixed | Mode explicit and recorded; hybrid default fails without X25519; mismatched envelopes refused; tests |
| Malformed recipient keys and envelopes | Verified | QoreSeal refuses them (`INVALID_KEY`, `MALFORMED_ENVELOPE`); tests |
| Context binding: chain, platform, document, officer, request, requester and approver | Verified | AAD on every ciphertext; tests for another chain, platform, document, request and officer |
| Opening checks the registry first (approved, requester, approver, consent active, parcel, grant fingerprint) | Fixed | `checkApproval`, used by the web app, the terminal demo and the testnet script; tests for each failure |
| Shamir implementation | Verified | `shamir-secret-sharing` 0.0.4 (GF(2^8), audited by its authors), pinned, used unmodified |
| Key rotation | Documented | Old parcels need the old key; not re-sealed automatically |

## 2. Approval workflow and the single insider

| Item | Status | How |
|---|---|---|
| One officer cannot decrypt with her own share | Verified | Test, web app, testnet run |
| Self-approval and self-denial refused | Verified | Contract tests; testnet run (`SelfApproval`) |
| Outsiders cannot request, approve or deny | Verified | Contract tests (`NotOfficer`) |
| A decided request cannot be decided again, or an approval overwritten | Verified | Contract test (`AlreadyDecided`) |
| Approval needs active consent; consent revoked or ended while pending blocks approval | Verified | Contract tests |
| Late approvals (after one day) refused | Verified | Contract test (`RequestExpired`) |
| Officer identity: index comes from the sender's address, not from input | Verified | `officerIndex(platformId, msg.sender)` |
| Two colluding officers | Documented | Procedural control only; stated in SECURITY.md, README, JUDGES.md and on the page |
| A grant held after revocation | Fixed | Opening refuses when consent is no longer active (client check) |

## 3. Contract (`contracts/OnceRegistry.sol`)

| Item | Status | How |
|---|---|---|
| Consent only for a registered platform, future end date, non-empty fingerprint | Verified | Tests |
| Revocation only by the consent owner; cannot be reactivated; fingerprint unchangeable | Verified | No setter exists; tests |
| Three distinct, non-zero officers | Verified | Tests (`DuplicateOfficer`, `ZeroAddress`) |
| Events for every state change | Verified | Six events; opening is off chain by design (documented) |
| No external calls or reentrancy surface | Verified | State only |
| Compiles with no warnings | Verified | solc 0.8.28; the build now prints any warnings |
| Gas | Verified | Measured in a test and recorded in SECURITY.md |
| Open platform registration; unbounded strings; several consents per parcel; one error name for self-approval and self-denial; officers fixed per platform | Documented | Kept as deployed: changing the contract would mean a new deployment and a new testnet run |
| Deployed code matches this source | Verified (first deployment) | `npm run live -- verify` against testnet, 28 Nov 2026, for the first deployment `0x7fCC…8788`, now in `evidence/archive/`: the code at the contract address matches `contracts/OnceRegistry.sol` as built from this repository |

## 4. Web app (`web/`)

| Item | Status | How |
|---|---|---|
| XSS: names, reasons and purposes rendered as text | Verified | `textContent` throughout; `innerHTML` only for fixed markup |
| Third-party requests | Fixed | Google Fonts replaced with bundled fonts; browser test shows every request goes to the page's own origin |
| Content-Security-Policy and security headers | Fixed | `web/public/_headers`; full run tested under the policy with no errors |
| Browser storage, cookies, console logging | Verified | None used |
| Upload types, size, broken images, PDFs | Fixed | PNG, JPEG, WebP, PDF up to 10 MB; clear messages; PDFs encrypted but not rendered |
| Object URLs for opened documents | Fixed | Revoked when replaced or when access ends |
| Denial flow | Fixed | "Deny, as Ben" added; the requester can file a new request |
| Simulation unmistakable | Fixed | "Simulated in your browser" note on the desk; "On chain" note on the live section; record column separates registry rows from app rows |
| Approver told what approving does | Fixed | Note in the review panel |
| Source maps | Verified | Not published |

## 5. Testnet evidence

| Item | Status | How |
|---|---|---|
| Explorer links resolve | Fixed | Explorer needs native hashes; EVM hashes mapped (`npm run live -- links`); deployment and approval links opened and confirmed |
| Every evidence transaction succeeded | Verified | `verify`, 28 Nov 2026: all 7 EVM transactions and every native transaction (key registrations, funding, window openings) found with success status; all three officers' ML-KEM-1024 keys present in the chain's registry |
| Consent on chain is for the published parcel | Verified | `verify`, 28 Nov 2026: the consent's fingerprint on chain matches `evidence/sample-parcel.json`; the consent is revoked; request #1 was made by Sarah and approved by Ben with the recorded grant fingerprint; request #0 was never approved |
| Which transactions are post-quantum signed | Documented | Native transactions hybrid (ML-DSA-87); contract calls classical secp256k1 inside post-quantum-authorized, scoped windows |
| Scoped windows admit OnceRegistry only | Documented | Opened with `allowedTargets`; a call to another contract was not attempted on testnet |
| Re-run from fresh accounts | Open | Possible with the scripts; not repeated |

### Second deployment (1 Dec 2026): on-chain ML-DSA-87 checks

| Item | Status | How |
|---|---|---|
| Redeployed with ML-DSA-87 checks on requests and approvals | Done | `0xbCaa5A46Ce5fc9B115f3B6DCca01f1fA06Af0024`; full run recorded in `evidence/` (17 transactions, three refusals) |
| Contract calls the PQC precompiles | Verified | QoreChain's "First contract with a PQC check" badge, checked by the organisers on the deployment transaction |
| Deployed code is this source | Verified locally | Rebuilding `contracts/OnceRegistry.sol` with Windows line endings reproduces the deployed build artifact byte for byte |
| `verify` on testnet with the new signature re-check | Verified | `npm run live -- verify`, 3 Dec 2026: deployed code, every evidence transaction, and each request's and approval's ML-DSA-87 signature re-verified against the officer's registered key on chain. "Every check passed." |
| Tests | Verified | 53 passing, including forged, swapped, replayed and cross-chain signatures |

## 6. Repository

| Item | Status | How |
|---|---|---|
| Secrets in history | Verified | All 17+ commits scanned: no recovery phrases, keys, `.env` or `.once/` ever committed |
| `.gitignore` | Verified | `node_modules/`, `.env`, `.once/` |
| Dependencies pinned | Verified | Exact versions in `package.json`, plus `package-lock.json` |
| `npm audit` | Verified | `npm audit --omit=dev`: 0 vulnerabilities in what Once ships or runs on testnet. The 9 reported in a full install (1 critical, 6 high) are all inside dev-only test tools: ganache (the in-memory EVM for contract tests, no longer maintained upstream; via `elliptic`, `secp256k1`, `ws`, `lodash`, `bn.js`) and solc-js (via `tmp`). They run only locally in tests, on throwaway keys, and are not in the web app bundle. `npm audit fix --force` is not used, because it would downgrade or break those tools |
| Blocked install scripts (`bufferutil`, `utf-8-validate`) | Verified | Optional native speed-ups for ganache's websocket library; it falls back to plain JavaScript |
| Fresh clone works | Verified | `npm ci`, `npm test`, `npm run demo` from a clean clone |
| Licence, README, AI disclosure | Verified | MIT; README; AI_USAGE.md |
| Repository description and topics | Open | Set on GitHub (owner) |
| Cover image and demo video | Done | Cover on the project page; video at https://youtu.be/qhsG0uKI7bE |
