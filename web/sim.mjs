// An in-browser copy of OnceRegistry's rules (contracts/OnceRegistry.sol), so
// the demo runs without a wallet. Same rules, same error names, and the same
// ML-DSA-87 check on every request and approval: the same signed texts, the
// same QoreSign message format, verified here with real ML-DSA-87 where the
// contract uses QoreChain's PQC precompiles. The real contract ran the same
// flow on QoreChain testnet; see the live run section.

import { messagePqSignBytes, pqVerify } from "@qorechain/qoresign";
import { requestText, approvalText } from "../lib/pqtext.mjs";

export class RegistryError extends Error {
  constructor(name, message) {
    super(message);
    this.name = name;
  }
}

const REQUEST_TTL = 86400;

// This copy's stand-in for a contract address, used in the signed texts.
export const SIM_REGISTRY = "0x0000000000000000000000000000000000000000";

export class SimRegistry {
  constructor(chainId) {
    this.chainId = chainId;
    this.platforms = [];
    this.consents = [];
    this.requests = [];
    this.pqKeys = new Map(); // officer -> registered ML-DSA-87 public key
    this.requestNonce = new Map();
    this.now = () => Math.floor(Date.now() / 1000);
  }

  /** As on chain: an officer registers an ML-DSA-87 key (with proof of possession). */
  registerPqKey(officer, publicKey) {
    this.pqKeys.set(officer, publicKey);
  }

  nonceOf(officer) {
    return this.requestNonce.get(officer) ?? 0;
  }

  #checkPq(officer, text, signature) {
    const key = this.pqKeys.get(officer);
    if (!key) throw new RegistryError("NoPqcKey", `${officer} has no ML-DSA-87 key registered.`);
    if (!signature || !pqVerify(key, messagePqSignBytes(this.chainId, text), signature)) {
      throw new RegistryError("BadPqSignature", `The ML-DSA-87 signature is not ${officer}'s.`);
    }
  }

  registerPlatform(name, officers) {
    if (new Set(officers).size !== 3) throw new RegistryError("DuplicateOfficer", "A platform needs three different officers.");
    this.platforms.push({ name, officers });
    return this.platforms.length - 1;
  }

  officerIndex(platformId, who) {
    const i = this.platforms[platformId].officers.indexOf(who);
    if (i < 0) throw new RegistryError("NotOfficer", `${who} is not a compliance officer of this platform.`);
    return i;
  }

  grantConsent(user, platformId, parcelHash, purpose, expiresAt) {
    if (expiresAt <= this.now()) throw new RegistryError("BadExpiry", "Consent must end in the future.");
    this.consents.push({ user, platformId, parcelHash, purpose, grantedAt: this.now(), expiresAt, revoked: false });
    return this.consents.length - 1;
  }

  revokeConsent(user, consentId) {
    const c = this.consents[consentId];
    if (c.user !== user) throw new RegistryError("NotConsentOwner", "Only the person who gave consent can revoke it.");
    if (c.revoked) throw new RegistryError("ConsentInactive", "This consent is already revoked.");
    c.revoked = true;
  }

  isActive(consentId) {
    const c = this.consents[consentId];
    return !c.revoked && this.now() < c.expiresAt;
  }

  requestAccess(officer, consentId, reason, signature) {
    if (!this.isActive(consentId)) throw new RegistryError("ConsentInactive", "Consent was revoked or has expired, so nobody can ask to open this document.");
    const idx = this.officerIndex(this.consents[consentId].platformId, officer);
    const nonce = this.nonceOf(officer);
    this.#checkPq(officer, requestText({ registry: SIM_REGISTRY, consentId, officer, nonce, reason }), signature);
    this.requestNonce.set(officer, nonce + 1);
    this.requests.push({ consentId, requester: officer, requesterIndex: idx, reason, requestedAt: this.now(), status: "pending" });
    return this.requests.length - 1;
  }

  #decide(officer, requestId) {
    const r = this.requests[requestId];
    if (r.status !== "pending") throw new RegistryError("AlreadyDecided", "This request was already decided.");
    if (!this.isActive(r.consentId)) throw new RegistryError("ConsentInactive", "Consent was revoked or has expired.");
    if (this.now() > r.requestedAt + REQUEST_TTL) throw new RegistryError("RequestExpired", "Approvals must come within a day of the request.");
    const idx = this.officerIndex(this.consents[r.consentId].platformId, officer);
    if (officer === r.requester) throw new RegistryError("SelfApproval", "An officer cannot approve their own request. A second officer has to.");
    return { r, idx };
  }

  #record(r, officer, idx, status) {
    r.decidedBy = officer;
    r.deciderIndex = idx;
    r.decidedAt = this.now();
    r.status = status;
  }

  approveAccess(officer, requestId, grantHash, signature) {
    const { r, idx } = this.#decide(officer, requestId);
    if (!grantHash || /^0x0*$/.test(grantHash)) throw new RegistryError("EmptyGrant", "An approval needs the fingerprint of the re-sealed share.");
    this.#checkPq(officer, approvalText({ registry: SIM_REGISTRY, requestId, officer, grantHash }), signature);
    this.#record(r, officer, idx, "approved");
    r.grantHash = grantHash;
  }

  denyAccess(officer, requestId) {
    const { r, idx } = this.#decide(officer, requestId);
    this.#record(r, officer, idx, "denied");
  }
}
