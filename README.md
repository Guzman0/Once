# Once

**KYC you hand over once, that no single insider can read.**

Built for Build Before Q-Day, the QoreChain Developer Fest (Encrypted Apps).

> Work in progress. This README will grow as the build lands.

## The problem

Every crypto user sends passport scans and selfies to platform after platform, and each copy sits in a database waiting to leak. The biggest risk is not hackers but insiders: in 2025, bribed support agents at a major exchange copied customers' government ID images, and those customers were then targeted by scammers.

ID documents never expire in an attacker's hands. A passport number and a face stay the same for decades, which makes KYC data the ideal target for "harvest now, decrypt later".

## What Once does

1. **Seal once.** The user encrypts their ID documents on their own device with ML-KEM-1024 (QoreSeal). Nothing readable leaves the device.
2. **Share by consent.** When a platform needs KYC, the user seals a copy to that platform and records the consent on QoreChain: who, why, and until when.
3. **No single insider can open it.** Each document key is split 2-of-3 across the platform's compliance officers. One officer alone, or one bribed agent, gets nothing.
4. **Every opening is logged.** Access requests and approvals are recorded on chain, so the user can see who opened their ID and when.
5. **Revoke and expire.** The user can withdraw consent at any time.

## Status

- [ ] Client-side sealing and 2-of-3 key split
- [ ] Consent registry contract (QoreChain EVM)
- [ ] 2-of-3 access flow with on-chain log
- [ ] User dashboard
- [ ] Attack demo: a single officer cannot open a file
- [ ] Tests, threat model, demo video

## Licence

MIT. See [LICENSE](LICENSE).
