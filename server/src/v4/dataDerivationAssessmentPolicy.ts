import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Native Data and Derivation authoring is independently bound at session creation. */
export const DATA_DERIVATION_ASSESSMENT_POLICY = Object.freeze(WORKFLOW_DEFINITION.dataDerivationAssessmentPolicy);
export const DATA_DERIVATION_ASSESSMENT_BINDING = Object.freeze({ version: DATA_DERIVATION_ASSESSMENT_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(DATA_DERIVATION_ASSESSMENT_POLICY)).digest("hex") });
export function validDataDerivationAssessmentPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, DATA_DERIVATION_ASSESSMENT_BINDING);
}
export function hasDataDerivationAssessmentPolicy(value: { dataDerivationAssessmentPolicy?: unknown }): boolean {
  if (!validDataDerivationAssessmentPolicy(value.dataDerivationAssessmentPolicy)) throw new TypeError("Unknown Data and Derivation assessment policy; no implicit migration.");
  return value.dataDerivationAssessmentPolicy !== undefined;
}
