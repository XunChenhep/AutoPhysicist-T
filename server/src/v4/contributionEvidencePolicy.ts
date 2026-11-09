import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import type { V4Artifact } from "./types.js";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";

/** Additive permission, never an upgrade of a historical search/full-text policy. */
const definition = WORKFLOW_DEFINITION.contributionEvidencePolicy;
export const CONTRIBUTION_EVIDENCE_POLICY_BINDING = Object.freeze({ version: definition.version,
  sha256: createHash("sha256").update(JSON.stringify(definition)).digest("hex") });
export function validContributionEvidenceBinding(value: unknown): boolean {
  return isDeepStrictEqual(value, CONTRIBUTION_EVIDENCE_POLICY_BINDING);
}
export const CONTRIBUTION_EVIDENCE_STAGES: readonly string[] = Object.freeze([...definition.stages]);
export const FULL_TEXT_ACQUISITION_STAGES = Object.freeze(["data_auto_acquisition", ...CONTRIBUTION_EVIDENCE_STAGES]);
export const FULL_TEXT_READING_STAGES = Object.freeze(["data_intake_validation", ...CONTRIBUTION_EVIDENCE_STAGES]);
export function contributionEvidencePolicyRecord(enabled: boolean, legacy = false): Record<string, unknown> {
  if (typeof enabled !== "boolean") throw new TypeError("An explicit workspace tool preference is required.");
  return { schemaVersion: legacy ? "v4-contribution-evidence-policy-v1" : "v4-contribution-evidence-policy-v2", category: "supporting_document", accessLevel: "supporting_material", enabled,
    allowedStages: [...CONTRIBUTION_EVIDENCE_STAGES], tools: [...definition.tools],
    budget: definition.budgetRule, targetRule: definition.targetRule,
    ...(legacy ? {} : { fullTextIdentities: [...definition.fullTextIdentities] }) };
}
export function isContributionEvidencePolicyRecord(value: unknown): boolean {
  return [contributionEvidencePolicyRecord(true), contributionEvidencePolicyRecord(true, true)].some(policy => isDeepStrictEqual(value, policy));
}
export function contributionAllowsDoi(value: unknown): boolean {
  return isDeepStrictEqual(value, contributionEvidencePolicyRecord(true));
}
export function contributionEvidencePolicy(stageId: string, artifacts: readonly V4Artifact[], reads: readonly string[]) {
  if (!CONTRIBUTION_EVIDENCE_STAGES.includes(stageId)) return null;
  const latest = artifacts.filter(item => reads.includes(item.id) && item.kind === "external_evidence" && item.author === "local_mechanical"
    && item.content.admission === "engine_observed" && String((item.content.record as Record<string, unknown>)?.schemaVersion).startsWith("v4-contribution-evidence-policy-")).at(-1);
  if (!latest || !/^[a-f0-9]{64}$/.test(latest.sha256) || !isContributionEvidencePolicyRecord(latest.content.record)) return null;
  return latest;
}
export function fullTextAuthorityKind(stageId: string): string | null {
  return stageId === "data_auto_acquisition" ? "data_contract" : stageId === "novelty_context_check" ? "idea_board"
    : stageId === "evidence_synthesis" ? "research_contract_bundle" : null;
}
