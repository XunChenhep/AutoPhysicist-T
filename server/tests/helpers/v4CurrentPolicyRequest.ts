/** Test-only current creation bindings. Historical fixtures are deliberately unchanged. */
import { fixedManualProvider } from "../../../shared/model-capacity.mjs";
import { SOURCE_ASSESSMENT_BINDING } from "../../src/v4/sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../../src/v4/literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "../../src/v4/ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../../src/v4/dataDerivationAssessmentPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../../src/v4/forwardRuntimePolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../../src/v4/responseRecoveryPolicy.js";
import { STAGE_CONTINUITY_BINDING } from "../../src/v4/stageContinuityPolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../../src/v4/evidenceIntegrityPolicy.js";
import { CONTEXT_ECONOMY_BINDING } from "../../src/v4/contextEconomyPolicy.js";
import { FLOW_HARDENING_BINDING } from "../../src/v4/flowHardeningPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../../src/v4/contextRecoveryPolicy.js";
import { CONTEXT_ADMISSION_BINDING } from "../../src/v4/contextAdmissionPolicy.js";
import { PROVIDER_INPUT_ADMISSION_BINDING } from "../../src/v4/providerInputAdmission.js";
import { PROGRAM_AMENDMENT_BINDING } from "../../src/v4/programAmendmentPolicy.js";
import { DATA_SOURCE_DISCOVERY_BINDING } from "../../src/v4/dataSourceDiscoveryPolicy.js";
import { RETRIEVAL_INCREMENT_BINDING } from "../../src/v4/retrievalIncrementPolicy.js";
import { DATA_SUPPLY_BINDING } from "../../src/v4/dataSupplyPolicy.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING } from "../../src/v4/contributionEvidencePolicy.js";
import type { V4ProviderRequest } from "../../src/v4/types.js";

export const CURRENT_AUDIT_POLICY_BINDINGS = Object.freeze({
  sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING,
  literatureAssessmentPolicy: LITERATURE_ASSESSMENT_BINDING,
  ideaAssessmentPolicy: IDEA_ASSESSMENT_BINDING,
  dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
  forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING,
  responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
  stageContinuityPolicy: STAGE_CONTINUITY_BINDING,
  evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING,
  contextEconomyPolicy: CONTEXT_ECONOMY_BINDING,
  flowHardeningPolicy: FLOW_HARDENING_BINDING,
  contextRecoveryPolicy: CONTEXT_RECOVERY_BINDING,
  contextAdmissionPolicy: CONTEXT_ADMISSION_BINDING,
  providerInputAdmissionPolicy: PROVIDER_INPUT_ADMISSION_BINDING,
  programAmendmentPolicy: PROGRAM_AMENDMENT_BINDING,
  dataSupplyPolicy: DATA_SUPPLY_BINDING,
  dataSourceDiscoveryPolicy: DATA_SOURCE_DISCOVERY_BINDING,
  retrievalIncrementPolicy: RETRIEVAL_INCREMENT_BINDING,
  contributionEvidencePolicy: CONTRIBUTION_EVIDENCE_POLICY_BINDING,
});

/** Scenario allowances, NOT the remaining allowances of a real session. */
export const AUDIT_SCENARIO_BUDGET = Object.freeze({
  remainingReadingBudget: { requests: 8, artifactAccess: 2, scientificRepairs: 1 },
  workspaceRetrievalBudget: { limit: 4, used: 0, remaining: 4 },
});

export function currentPolicyRequest(request: V4ProviderRequest): V4ProviderRequest {
  return { ...request, ...structuredClone(CURRENT_AUDIT_POLICY_BINDINGS),
    ...structuredClone(AUDIT_SCENARIO_BUDGET), manualProvider: fixedManualProvider(request.modelId) };
}
