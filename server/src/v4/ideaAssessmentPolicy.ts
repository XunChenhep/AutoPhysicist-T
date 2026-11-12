import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Native Idea authoring is independently and explicitly bound at session creation. */
export const IDEA_ASSESSMENT_POLICY = Object.freeze(WORKFLOW_DEFINITION.ideaAssessmentPolicy);
export const IDEA_ASSESSMENT_BINDING = Object.freeze({ version: IDEA_ASSESSMENT_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(IDEA_ASSESSMENT_POLICY)).digest("hex") });
export function validIdeaAssessmentPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, IDEA_ASSESSMENT_BINDING);
}
export function hasIdeaAssessmentPolicy(value: { ideaAssessmentPolicy?: unknown }): boolean {
  if (!validIdeaAssessmentPolicy(value.ideaAssessmentPolicy)) throw new TypeError("Unknown Idea assessment policy; no implicit migration.");
  return value.ideaAssessmentPolicy !== undefined;
}
