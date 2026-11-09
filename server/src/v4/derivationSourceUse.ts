import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import type { V4Artifact, V4ProviderRequest } from "./types.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING, hasDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentPolicy.js";
import { hasSourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING } from "./sourceAssessmentPolicy.js";
import { scientificValidationIssue, type ScientificValidationReporter } from "./scientificValidationDiagnostics.js";
import { researchArtifact, researchRecord as rec, researchRows as rows, researchStrings as strings } from "./scientificScope.js";

export const DERIVATION_SOURCE_USE_POLICY_ID = WORKFLOW_DEFINITION.derivationSourceUsePolicy.version;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
export function hasPreparedDerivationSourceUse(request: V4ProviderRequest): boolean {
  return hasDataDerivationAssessmentPolicy(request) && hasSourceAssessmentPolicy(request)
    && isDeepStrictEqual(request.preparedInput?.responseTemplate.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING)
    && request.preparedInput?.responseTemplate.derivationSourceUsePolicy === DERIVATION_SOURCE_USE_POLICY_ID;
}
export function canPrepareDerivationSourceUse(request: V4ProviderRequest): boolean {
  return hasDataDerivationAssessmentPolicy(request) && hasSourceAssessmentPolicy(request)
    && (["derivation_execution", "derivation_review", "calculation_need_check"].includes(request.stageId)
      || trustedDerivationSourceUseArtifactIds(request.artifacts, request.artifacts.map(artifact => artifact.id)).length > 0);
}
/** Accepted native mapping, not an authored field or a catalog/status assertion. */
export function trustedDerivationSourceUseArtifactIds(artifacts: readonly V4Artifact[], readArtifactIds: readonly string[]): string[] {
  const originals = artifacts.filter(artifact => {
    const audit = rec(artifact.content.dataDerivationAssessment), content = { ...artifact.content }; delete content.dataDerivationAssessment;
    return readArtifactIds.includes(artifact.id) && artifact.id === "derivation_execution:derivation_execution"
      && artifact.stageId === "derivation_execution" && artifact.kind === "derivation_execution"
      && ["externally_supplied", "simulated_api"].includes(artifact.author) && artifact.sha256 === sha(canonical(artifact.content))
      && audit.schemaVersion === "v4-data-derivation-assessment-v1" && isDeepStrictEqual(audit.policy, DATA_DERIVATION_ASSESSMENT_BINDING)
      && audit.derivationSourceUsePolicy === DERIVATION_SOURCE_USE_POLICY_ID && audit.mappedContentSha256 === sha(JSON.stringify(content))
      && /^[a-f0-9]{64}$/.test(String(audit.rawResponseSha256)) && /^[a-f0-9]{64}$/.test(String(audit.directorySha256));
  });
  const ids = originals.map(artifact => artifact.id);
  // Existing accepted-version binding verifies original, candidate, final review
  // and effective proof. It cannot grant a capability absent from the original.
  const effective = researchArtifact(artifacts, "derivation_execution");
  if (effective?.kind === "reviewed_derivation" && readArtifactIds.includes(effective.id)) {
    const binding = artifacts.find(artifact => artifact.kind === "derivation_accepted_version");
    const candidate = artifacts.find(artifact => artifact.id === binding?.content.candidateId);
    if (binding && candidate && readArtifactIds.includes(binding.id) && readArtifactIds.includes(candidate.id)
      && ids.includes(String(binding.content.originalArtifactId)) && effective.sha256 === sha(canonical(effective.content))
      && candidate.sha256 === sha(canonical(candidate.content))) ids.push(effective.id);
  }
  return ids;
}
export interface DerivationSourceUseContext extends ScientificValidationReporter {
  artifacts: readonly V4Artifact[];
  readArtifactIds: readonly string[];
  /** Only for the currently validated native DE result or exact author revision. */
  allowTypedSourceUses?: boolean;
  /** Trusted current-read accepted-native lineage, never copied from API fields. */
  typedSourceUseArtifactIds?: readonly string[];
}
export function typedSourceUseEnabled(content: Record<string, unknown>, context: DerivationSourceUseContext): boolean {
  return context.allowTypedSourceUses === true || context.artifacts.some(artifact => context.typedSourceUseArtifactIds?.includes(artifact.id)
    && context.readArtifactIds.includes(artifact.id) && isDeepStrictEqual(artifact.content, content));
}
export function referenceOnlySourceUse(content: Record<string, unknown>, sourceEntryId: string, planStepId: string): boolean {
  return rows(rec(content.analysis).sourceUseAssessments).some(row => row.planStepId === planStepId && row.use === "reference_only"
    && strings(row.sourceEntryIds).includes(sourceEntryId));
}
export function typedSourceUseIssues(content: Record<string, unknown>, context: DerivationSourceUseContext): string[] {
  if (!typedSourceUseEnabled(content, context)) return [];
  const issues: string[] = [], steps = rows(researchArtifact(context.artifacts, "derivation_plan")?.content.steps);
  const analysis = rec(content.analysis), closure = rows(analysis.sourceDependencyClosure), seen = new Map<string, unknown>();
  for (const [useIndex, row] of rows(analysis.sourceUseAssessments).entries()) {
    const step = steps.find(step => step.id === row.planStepId), ids = strings(row.sourceEntryIds);
    if (!step || !ids.length || ids.length !== new Set(ids).size || typeof row.reason !== "string" || !row.reason.trim()
      || !["reference_only", "logical_dependency"].includes(String(row.use))) {
      issues.push("A source-use assessment needs an exact planned step, unique selected source IDs, explicit use and scientific reason."); continue;
    }
    for (const id of ids) {
      const assessment = closure.find(item => item.sourceEntryId === id), key = JSON.stringify([row.planStepId, id]);
      if (seen.has(key)) {
        const message = `Source-use pair ${row.planStepId}/${id} is duplicated or conflicting.`;
        if (seen.get(key) !== row.use) scientificValidationIssue(context, issues, "source_use_conflicting_declarations",
          `/analysis/sourceUseAssessments/${useIndex}/use`, [String(row.planStepId), id], message);
        else issues.push(message);
      }
      seen.set(key, row.use);
      if (!assessment || !strings(step.sourceEntryIds).includes(id)) issues.push(`Source-use pair ${row.planStepId}/${id} must be present in the frozen plan and selected source closure.`);
      if (row.use === "reference_only" && strings(assessment?.downstreamUses).includes(String(row.planStepId)))
        scientificValidationIssue(context, issues, "source_use_actual_conflict", `/analysis/sourceUseAssessments/${useIndex}/use`, [id, String(row.planStepId)],
          `Reference-only source ${id} cannot also declare logical downstream use by ${row.planStepId}.`);
    }
  }
  for (const [stepIndex, result] of rows(content.stepResults).entries()) {
    const conditions = rows(result.conditionalSources), ids = conditions.map(row => String(row.sourceEntryId));
    if (ids.length !== new Set(ids).size) issues.push(`Conditional source premises for ${result.planStepId} must be unique.`);
    for (const [conditionIndex, condition] of conditions.entries()) {
      const assessment = closure.find(row => row.sourceEntryId === condition.sourceEntryId), step = steps.find(row => row.id === result.planStepId);
      if (result.status !== "conditional" || !assessment || assessment.dependencyRole !== "unresolved"
        || ![...strings(step?.sourceEntryIds), ...closure.filter(row => strings(row.downstreamUses).includes(String(result.planStepId))).map(row => String(row.sourceEntryId))].includes(String(condition.sourceEntryId))
        || referenceOnlySourceUse(content, String(condition.sourceEntryId), String(result.planStepId))
        || typeof condition.assumption !== "string" || !condition.assumption.trim())
      {
        const message = `Conditional premise ${condition.sourceEntryId} for ${result.planStepId} needs an explicit assumption on its actual unresolved logical source; no invented or reference-only premise.`;
        if (assessment && step && typeof condition.assumption === "string" && condition.assumption.trim()
          && (result.status !== "conditional" || assessment.dependencyRole !== "unresolved"
            || referenceOnlySourceUse(content, String(condition.sourceEntryId), String(result.planStepId))))
          scientificValidationIssue(context, issues, "conditional_source_contract_conflict", `/stepResults/${stepIndex}/conditionalSources/${conditionIndex}`,
            [String(condition.sourceEntryId), String(result.planStepId)], message);
        else issues.push(message);
      }
    }
    if (conditions.length && rows(analysis.coverageManifest).find(row => row.planStepId === result.planStepId)?.status !== "unresolved")
      scientificValidationIssue(context, issues, "conditional_source_coverage_complete", `/stepResults/${stepIndex}/conditionalSources`, [String(result.planStepId), ...ids],
        `Conditional source algebra for ${result.planStepId} must retain unresolved overall coverage, not completed premises or numerical work.`);
  }
  return issues;
}
export function declaredConditionalSource(content: Record<string, unknown>, sourceEntryId: string, planStepId: string): boolean {
  const step = rows(content.stepResults).find(row => row.planStepId === planStepId);
  return step?.status === "conditional" && rows(step.conditionalSources).some(row => row.sourceEntryId === sourceEntryId
    && typeof row.assumption === "string" && row.assumption.trim())
    && rows(rec(content.analysis).coverageManifest).find(row => row.planStepId === planStepId)?.status === "unresolved";
}
