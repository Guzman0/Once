// The texts an officer signs with ML-DSA-87, exactly as OnceRegistry rebuilds
// them (requestText / approvalText in contracts/OnceRegistry.sol). No
// dependencies, so the web app's in-browser registry can use them too.

const lower = (a) => a.toLowerCase();

export function requestText({ registry, consentId, officer, nonce, reason }) {
  return [
    "Once: request access",
    `registry: ${lower(registry)}`,
    `consent: ${BigInt(consentId)}`,
    `officer: ${lower(officer)}`,
    `nonce: ${BigInt(nonce)}`,
    `reason: ${reason}`,
  ].join("\n");
}

export function approvalText({ registry, requestId, officer, grantHash }) {
  return [
    "Once: approve access",
    `registry: ${lower(registry)}`,
    `request: ${BigInt(requestId)}`,
    `officer: ${lower(officer)}`,
    `grant: ${lower(grantHash)}`,
  ].join("\n");
}
