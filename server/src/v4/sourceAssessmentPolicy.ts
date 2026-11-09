import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Native short-source authoring is explicitly bound at creation, never adopted by an old answer. */
export const SOURCE_ASSESSMENT_POLICY = Object.freeze(WORKFLOW_DEFINITION.sourceAssessmentPolicy);
export const SOURCE_ASSESSMENT_BINDING = Object.freeze({ version: SOURCE_ASSESSMENT_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(SOURCE_ASSESSMENT_POLICY)).digest("hex") });
export function validSourceAssessmentPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, SOURCE_ASSESSMENT_BINDING);
}
export function hasSourceAssessmentPolicy(value: { sourceAssessmentPolicy?: unknown }): boolean {
  if (!validSourceAssessmentPolicy(value.sourceAssessmentPolicy)) throw new TypeError("Unknown Source assessment policy; no implicit migration.");
  return value.sourceAssessmentPolicy !== undefined;
}

/** Only the exact native Source artifact's top-level audit copies are inert. Other evidence remains traversable. */
export function sourceAssessmentReferenceView(artifact: { kind: string; stageId: string; content: Record<string, unknown> }, enabled: boolean): Record<string, unknown> {
  if (!enabled || !["source_resolution_digest", "source_formula_ledger"].includes(artifact.kind)
    || artifact.stageId !== artifact.kind || artifact.content.schemaVersion !== "v4-source-assessment-v1") return artifact.content;
  return Object.fromEntries(Object.entries(artifact.content).filter(([key]) => !["sourceAuthoring", "quarantinedAssessments"].includes(key)));
}
