import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Native Literature authoring is explicitly bound at creation, independently of Source policy. */
export const LITERATURE_ASSESSMENT_POLICY = Object.freeze(WORKFLOW_DEFINITION.literatureAssessmentPolicy);
export const LITERATURE_ASSESSMENT_BINDING = Object.freeze({ version: LITERATURE_ASSESSMENT_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(LITERATURE_ASSESSMENT_POLICY)).digest("hex") });
export function validLiteratureAssessmentPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, LITERATURE_ASSESSMENT_BINDING);
}
export function hasLiteratureAssessmentPolicy(value: { literatureAssessmentPolicy?: unknown }): boolean {
  if (!validLiteratureAssessmentPolicy(value.literatureAssessmentPolicy)) throw new TypeError("Unknown Literature assessment policy; no implicit migration.");
  return value.literatureAssessmentPolicy !== undefined;
}
