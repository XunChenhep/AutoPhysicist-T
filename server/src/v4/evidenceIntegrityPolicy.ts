import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Additive creation-only capability. Historical absence is a preserved policy, not an invitation to migrate. */
export const EVIDENCE_INTEGRITY_POLICY = Object.freeze(WORKFLOW_DEFINITION.evidenceIntegrityPolicy);
export const EVIDENCE_INTEGRITY_BINDING = Object.freeze({ version: EVIDENCE_INTEGRITY_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(EVIDENCE_INTEGRITY_POLICY)).digest("hex") });
export const validEvidenceIntegrityPolicy = (value: unknown): boolean => value === undefined || isDeepStrictEqual(value, EVIDENCE_INTEGRITY_BINDING);
export function hasEvidenceIntegrityPolicy(value: { evidenceIntegrityPolicy?: unknown }): boolean {
  if (!validEvidenceIntegrityPolicy(value.evidenceIntegrityPolicy)) throw new TypeError("Unknown evidence integrity policy; no implicit migration.");
  return value.evidenceIntegrityPolicy !== undefined;
}
