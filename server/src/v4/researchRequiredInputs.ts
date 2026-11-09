import { researchStageSchema } from "./scientificSchemas.js";
import { hasResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import { hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { hasSourceAssessmentPolicy } from "./sourceAssessmentPolicy.js";
import type { V4ProviderRequest } from "./types.js";

/** Supplementary declarations add no authority burden to ordinary text-only reviews. */
export function researchRequiredInputKinds(request: Pick<V4ProviderRequest, "stageId" | "artifacts" | "responseRecoveryPolicy" | "evidenceIntegrityPolicy" | "sourceAssessmentPolicy">): string[] {
  if (request.stageId === "literature_survey") return hasSourceAssessmentPolicy(request)
    ? ["source_resolution_digest", "reference_intake", ...(request.artifacts.some(artifact => artifact.kind === "source_formula_ledger") ? ["source_formula_ledger"] : [])]
    : ["source_resolution_digest", "source_formula_ledger", "reference_intake"];
  const enabled = hasResponseRecoveryPolicy(request), kinds = [...researchStageSchema(request.stageId, enabled, hasEvidenceIntegrityPolicy(request)).requiredInputKinds];
  const hasIllustrations = enabled && request.stageId === "computation_review" && request.artifacts.some(artifact =>
    artifact.kind === "program_data_preparation" && Array.isArray(artifact.content.supplementaryOutputs) && artifact.content.supplementaryOutputs.length > 0);
  if (hasIllustrations && !kinds.includes("programming_plan")) kinds.push("programming_plan");
  return kinds;
}
