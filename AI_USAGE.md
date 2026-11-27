# How AI was used to build Once

Once was built by Guzman with Claude (Anthropic) as an AI assistant, in conversation, over the last week of the fest.

## Who did what

**Guzman (human):**

- Chose to enter the Encrypted Apps track after comparing tracks, prize pools and the competing entries.
- Reviewed the existing Encrypted Apps projects to find an unserved problem, rejected two earlier ideas (fair-exchange data delivery, and seed-phrase recovery, which overlapped an existing entry) and chose Once: KYC that no single insider can read.
- Set up the testnet accounts, ran every testnet step on his own machine (`prepare`, `deploy`, `demo`), checked the results and pushed the evidence.
- Owns the project, the decisions and the submission.

**Claude (AI):**

- Researched the fest rules, the workshop examples and the QoreSeal and QoreChain SDK APIs.
- Wrote the code: the cryptography (`lib/once.mjs`), the contract (`contracts/OnceRegistry.sol`), the tests, the offline demo, and the testnet scripts (`lib/chain.mjs`, `scripts/live.mjs`).
- Wrote the README, `JUDGES.md` and this file.
- Diagnosed issues from terminal screenshots during the live run.

## How the AI's work was checked

- **Tests, not trust.** 31 automated tests (`npm test`) cover the cryptography and the contract, including the attacks Once is meant to stop: one officer alone, an outsider, self-approval, replayed and swapped grants, tampered parcels, revoked and expired consent.
- **A test caught a real bug before the live run.** Sealing to keys read from the chain's registry (ML-KEM-1024 only, no X25519 key) failed in QoreSeal's default hybrid mode; a test written for that case found it, and the code now picks the right mode.
- **An external review was acted on.** A checklist review of the code flagged a silent fallback from hybrid to ML-KEM-only sealing, a missing check that the three officers' keys differ, and opening without checking the registry's record of who approved. All three were fixed with tests, and the claims in the docs were tightened ([SECURITY.md](SECURITY.md)).
- **The live run is the final check.** Every step ran on QoreChain testnet; the transactions are linked in [JUDGES.md](JUDGES.md) and saved in [`evidence/`](evidence).

## Tools

- Claude (Anthropic), Opus model, through the Claude app: research, code, documents.
- Node.js, solc 0.8.28 (solc-js) and an in-memory EVM (ganache) for the contract tests.
