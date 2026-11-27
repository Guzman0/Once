// An in-browser copy of OnceRegistry's rules (contracts/OnceRegistry.sol), so
// the demo runs without a wallet. Same rules, same error names. The real
// contract ran the same flow on QoreChain testnet; see the live run section.

export class RegistryError extends Error {
  constructor(name, message) {
    super(message);
    this.name = name;
  }
}

const REQUEST_TTL = 86400;

export class SimRegistry {
  constructor() {
    this.platforms = [];
    this.consents = [];
    this.requests = [];
    this.now = () => Math.floor(Date.now() / 1000);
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

  requestAccess(officer, consentId, reason) {
    if (!this.isActive(consentId)) throw new RegistryError("ConsentInactive", "Consent was revoked or has expired, so nobody can ask to open this document.");
    const idx = this.officerIndex(this.consents[consentId].platformId, officer);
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
    r.decidedBy = officer;
    r.deciderIndex = idx;
    r.decidedAt = this.now();
    return r;
  }

  approveAccess(officer, requestId, grantHash) {
    const r = this.#decide(officer, requestId);
    r.status = "approved";
    r.grantHash = grantHash;
  }

  denyAccess(officer, requestId) {
    const r = this.#decide(officer, requestId);
    r.status = "denied";
  }
}
