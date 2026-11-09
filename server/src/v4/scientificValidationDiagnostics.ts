import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "./dataDerivationAssessmentPolicy.js";
import type { V4ProviderRequest } from "./types.js";
import type { V4DetailedValidation, V4ValidationFinding } from "./stageProtocol.js";

export const SCIENTIFIC_CORRECTION_POLICY = Object.freeze(WORKFLOW_DEFINITION.scientificCorrectionPolicy);
export const SCIENTIFIC_CORRECTION_BINDING = Object.freeze({ version: SCIENTIFIC_CORRECTION_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(SCIENTIFIC_CORRECTION_POLICY)).digest("hex") });
export const SCIENTIFIC_VALIDATION_CODES = ["selected_source_step_unresolved", "selected_source_coverage_complete",
  "selected_source_not_applicable_use", "source_use_actual_conflict", "source_use_conflicting_declarations",
  "conditional_source_contract_conflict", "conditional_source_coverage_complete", "conditional_target_support",
  "diagnostic_calculation_claims", "required_calculation_unclaimed", "review_pass_step_support", "review_pass_adverse_checks"] as const;
export interface ScientificValidationReporter { reportValidationFinding?: (finding: V4ValidationFinding) => void }
export function scientificValidationIssue(context: ScientificValidationReporter, issues: string[],
  code: typeof SCIENTIFIC_VALIDATION_CODES[number], path: string, relatedIds: string[], message: string): void {
  issues.push(message);
  context.reportValidationFinding?.({ code, category: "scientific_consistency", path, relatedIds: [...new Set(relatedIds)], message });
}
export function hasPreparedScientificCorrection(request: V4ProviderRequest): boolean {
  return request.stageProtocolId === "manual-research-v1"
    && (SCIENTIFIC_CORRECTION_POLICY.validationStages as readonly string[]).includes(request.stageId)
    && isDeepStrictEqual(request.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING)
    && request.preparedInput?.responseTemplate.templateKind === "data_derivation_assessment_slots_v1"
    && isDeepStrictEqual(request.preparedInput.responseTemplate.scientificCorrectionPolicy, SCIENTIFIC_CORRECTION_BINDING);
}
export function validDetailedValidation(value: V4DetailedValidation): boolean {
  return !!value && Array.isArray(value.issues) && value.issues.every(issue => typeof issue === "string")
    && Array.isArray(value.findings) && value.findings.every(finding => !!finding
      && (SCIENTIFIC_VALIDATION_CODES as readonly string[]).includes(finding.code) && finding.category === "scientific_consistency"
      && typeof finding.path === "string" && finding.path.startsWith("/") && Array.isArray(finding.relatedIds)
      && finding.relatedIds.every(id => typeof id === "string") && typeof finding.message === "string" && value.issues.includes(finding.message));
}
export const FORMAT_REPAIR_ONLY_NOTICE = "FORMAT CORRECTION: this call carries no scientific-revision allowance. Correct only the defects listed in CORRECTION_ISSUES; where an issue names a wire key or a JSON path, fill exactly that key. Several stages additionally reject a format repair that rewrites the authored summary or judgment, so keep your science as authored unless an issue asks for that exact change, and no allowance is refunded for a rejected attempt. Whether any further correction remains is stated by this stage's own remaining allowances, not by this notice.";
export const SCIENTIFIC_CONSISTENCY_REPAIR_NOTICE = "SCIENTIFIC CONSISTENCY CORRECTION REQUIRED: the current rule-emitted conflicts require the existing scientific_repair route, not a format-only rewrite. Address the exact rule-emitted scientific findings listed in CORRECTION_ISSUES (source/step classification, review status, or calculation role/claim conflicts) while preserving frozen upstream work and the full rejected history. No scientific acceptance, additional allowance or capacity exception is granted. If that allowance is exhausted, retain the rejection and continue through the existing forward boundary without spending a format call.";
