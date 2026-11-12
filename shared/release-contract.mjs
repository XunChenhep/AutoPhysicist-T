/** Portable, read-only compatibility checks shared by the browser and backend. */
export const RELEASE_CONTRACT_SCHEMA = "autophysicist-release-contract-v1";
const HEX_SHA256 = /^[a-f0-9]{64}$/;
const HASH_FIELDS = ["sourceFingerprint", "workflowFingerprint", "capacityFingerprint", "fingerprint"];
const CAPACITY_FIELDS = ["contextTokens", "maxOutputTokens", "safetyTokens", "responseBytes", "httpJsonBytes"];

export class ReleaseContractMismatchError extends Error {
  constructor(message) {
    super(message);
    this.name = "ReleaseContractMismatchError";
  }
}

export function validateReleaseContract(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      value.schemaVersion !== RELEASE_CONTRACT_SCHEMA || value.application !== "autophysicist" ||
      typeof value.packageVersion !== "string" || !value.packageVersion ||
      !Number.isSafeInteger(value.sourceFileCount) || value.sourceFileCount <= 0 ||
      HASH_FIELDS.some(field => typeof value[field] !== "string" || !HEX_SHA256.test(value[field]))) return false;
  const capacity = value.modelCapacity;
  return Boolean(capacity && typeof capacity === "object" && !Array.isArray(capacity) &&
    typeof capacity.id === "string" && capacity.id &&
    CAPACITY_FIELDS.every(field => Number.isSafeInteger(capacity[field]) && capacity[field] > 0) &&
    capacity.contextTokens > capacity.maxOutputTokens + capacity.safetyTokens);
}

/** Missing or incompatible identities fail closed before any workspace hydration. */
export function assertReleaseCompatibility(expected, actual) {
  if (!validateReleaseContract(expected) || !validateReleaseContract(actual)) {
    throw new ReleaseContractMismatchError(
      "This frontend or backend has no valid AutoPhysicist release identity. Stop at a safe checkpoint, run npm run build, restart with start_autophysicist, then reload this page. No workspace request was sent.",
    );
  }
  const differing = [];
  if (expected.packageVersion !== actual.packageVersion) differing.push("application version");
  if (expected.workflowFingerprint !== actual.workflowFingerprint) differing.push("workflow definition");
  if (expected.capacityFingerprint !== actual.capacityFingerprint ||
      expected.modelCapacity.id !== actual.modelCapacity.id ||
      CAPACITY_FIELDS.some(field => expected.modelCapacity[field] !== actual.modelCapacity[field])) differing.push("fixed API capacity");
  if (expected.sourceFingerprint !== actual.sourceFingerprint || expected.sourceFileCount !== actual.sourceFileCount) differing.push("source snapshot");
  if (expected.fingerprint !== actual.fingerprint && differing.length === 0) differing.push("release fingerprint");
  if (differing.length) {
    throw new ReleaseContractMismatchError(
      `The frontend and backend do not match (${differing.join(", ")}). Stop at a safe checkpoint, run npm run build, restart with start_autophysicist, then reload this page. Existing processes and research records were not changed.`,
    );
  }
}
