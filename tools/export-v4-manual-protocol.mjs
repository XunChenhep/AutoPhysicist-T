import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Exact source catalogue, not an extra hand-maintained scientific template or a runnable prompt. */
export function syncV4ManualProtocolCatalog(checkOnly) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const paths = ["server/src/v4/forwardRuntimePolicy.ts", "server/src/v4/forwardCompletion.ts", "server/src/v4/manualResearchPolicy.ts", "server/src/v4/manualResearchProtocol.ts", "server/src/v4/researchAuthoringGuidance.ts", "server/src/v4/workspaceToolRequests.ts", "server/src/v4/contributionEvidencePolicy.ts", "server/src/v4/losslessContextEncoding.ts",
    "server/src/v4/contextRecoveryPolicy.ts", "server/src/v4/contextAdmissionPolicy.ts", "server/src/v4/providerInputAdmission.ts", "server/src/v4/contextEvidenceReading.ts", "server/src/v4/contextCapacityFailure.ts", "server/src/v4/linkedContinuation.ts",
    "server/src/v4/responseRecoveryPolicy.ts", "server/src/v4/responseRecoveryTypes.ts", "server/src/v4/sameStageCorrection.ts", "server/src/v4/responseCorrectionSource.ts", "server/src/v4/responseRecoveryGuidance.ts", "server/src/v4/jsonSyntaxLocation.ts", "server/src/v4/rejectedResponseDiagnostics.ts", "server/src/v4/researchRequiredInputs.ts", "server/src/v4/unacceptedStageRecovery.ts", "server/src/v4/maintenanceStageRecovery.ts",
    "server/src/v4/stageContinuityPolicy.ts", "server/src/v4/stageContinuityTypes.ts", "server/src/v4/stageContinuityAdmission.ts", "server/src/v4/stageContinuationSource.ts", "server/src/v4/scientificRepairDiagnostics.ts", "server/src/v4/dataDependencyResponsibilities.ts", "server/src/v4/retrievalOperationalFacts.ts",
    "server/src/v4/evidenceIntegrityPolicy.ts", "server/src/v4/scientificEvidenceIntegrity.ts", "server/src/v4/recordedScientificStatus.ts", "server/src/v4/fullTextCache.ts",
    "server/src/v4/contractAlignmentGuidance.ts", "server/src/v4/scientificBindingGuidance.ts", "server/src/v4/reviewRecordGuidance.ts",
    "server/src/v4/manuscriptDeliveryGuidance.ts", "server/src/v4/manuscriptDeliveryInspection.ts", "server/src/v4/manuscriptAuthorFormat.ts", "server/src/v4/manuscriptMathPresentation.ts",
    "server/src/v4/flowHardeningPolicy.ts", "server/src/v4/contextEconomyPolicy.ts", "server/src/v4/dataSupplyPolicy.ts", "server/src/v4/dataSupplyResources.ts", "server/src/v4/capacityNarrowing.ts", "server/src/v4/forkedCheckpoint.ts", "server/src/v4/derivationAcceptanceWindow.ts",
    "server/src/v4/supplementHistory.ts", "server/src/v4/supplementHistoryProtocol.ts", "server/src/v4/parentPrimaryReuse.ts",
    "server/src/v4/dataSourceDiscoveryPolicy.ts", "server/src/v4/dataSourceDiscovery.ts", "server/src/v4/retrievalIncrementPolicy.ts", "server/src/v4/retrievalIncrementLedger.ts",
    "server/src/v4/workspaceRetrievalBudget.ts", "server/src/v4/sourceAcquisition.ts", "server/src/v4/acquisitionHttp.ts", "server/src/v4/arxivVersionResolution.ts", "server/src/v4/doiSourceIdentity.ts", "server/src/v4/fullTextSourceIdentity.ts", "server/src/v4/liveFullTextEvidence.ts",
    "server/src/v4/losslessNumericJsonText.ts", "server/src/v4/losslessNumericPrefixes.ts",
    "server/src/v4/losslessTextFragments.ts", "server/src/v4/losslessWireReferences.ts", "server/src/v4/losslessStructuralWire.ts", "server/src/v4/losslessStructuralPacking.ts", "server/src/v4/losslessPromptSections.ts", "server/src/v4/researchContext.ts", "server/src/v4/evidenceTextRepresentation.ts",
    "server/src/v4/manualLiteratureStage.ts", "server/src/v4/literatureAssessmentPolicy.ts", "server/src/v4/literatureAssessmentProtocol.ts", "server/src/v4/ideaAssessmentPolicy.ts", "server/src/v4/ideaAssessmentProtocol.ts", "server/src/v4/compactAssessmentJson.ts", "server/src/v4/liveFullText.ts", "server/src/v4/fullTextResources.ts", "server/src/v4/fullTextReading.ts", "server/src/v4/fullTextReadingRecovery.ts", "server/src/v4/fullTextContextRouting.ts", "server/src/v4/manualSourceStages.ts", "server/src/v4/providedSourceProtocol.ts", "server/src/v4/sourceAuthoringTemplate.ts", "server/src/v4/sourceAssessmentPolicy.ts", "server/src/v4/sourceAssessmentProtocol.ts",
    "server/src/v4/dataDerivationAssessmentPolicy.ts", "server/src/v4/dataDerivationAssessmentAdoption.ts", "server/src/v4/dataDerivationProtocolGuidance.ts", "server/src/v4/protocolAdoptionCorrection.ts", "server/src/v4/dataDerivationAssessmentProtocol.ts", "server/src/v4/dataAssessmentBindings.ts", "server/src/v4/derivationAssessmentBindings.ts", "server/src/v4/derivationSourceUse.ts",
    "server/src/v4/scientificSchemas.ts", "server/src/v4/scientificValidation.ts", "server/src/v4/scientificValidationDiagnostics.ts", "server/src/v4/scientificCorrectionPatch.ts", "server/src/v4/maintenanceContextProbe.ts", "server/src/v4/scientificScope.ts",
    "server/src/v4/sourcePackage.ts", "server/src/v4/externalEvidence.ts", "server/src/v4/pdfExternalEvidence.ts",
    "server/src/v4/programReliabilityGuidance.ts", "server/src/v4/programAmendmentPolicy.ts", "server/src/v4/programAmendment.ts", "server/src/v4/programAmendmentBindings.ts", "server/src/v4/programPackage.ts", "server/src/v4/execution.ts", "server/src/v4/executionStore.ts", "server/src/v4/executionBridge.ts"];
  const machine = JSON.parse(fs.readFileSync(path.join(root, "workflow-definition.json"), "utf8"));
  const definition = machine.forwardWorkflow;
  const blocks = ["AUTOPHYSICIST V4 MANUAL RESEARCH PROTOCOL SOURCE CATALOGUE", "",
    "Generated from exact production sources. This is an inspection catalogue, NOT a scientific answer or a request to execute code.",
    "For an actual handoff, export the already reserved /api/v4/sessions/:id/manual-request. Do not paste this entire catalogue into a model.",
    `Workflow: ${definition.workflowVersion}; historical/outer manual limits: ${JSON.stringify(definition.manualValidationLimits)}`,
    `New complete research sessions bind the additive runtime policy: ${JSON.stringify(machine.forwardRuntimePolicy)}`,
    `Provider-enforced input admission (explicit creation binding or paused-checkpoint adoption, future requests only): ${JSON.stringify(machine.providerInputAdmissionPolicy)}`,
    `Current-stage program amendment (append-only, shared one-time allowance, explicit old-checkpoint adoption): ${JSON.stringify(machine.programAmendmentPolicy)}`,
    `Data supply and current-stage technical hold (creation-bound; availability is not reading): ${JSON.stringify(machine.dataSupplyPolicy)}`,
    `Explicit pristine-fork history admission (historical records only; no current primary-text or reading grant): ${JSON.stringify(machine.supplementHistoryPolicy)}`,
    `Data source discovery before contract acceptance (creation-bound, exact authored query intent, no implicit reading): ${JSON.stringify(machine.dataSourceDiscoveryPolicy)}`,
    `Explicit retrieval increments (separate ledger, fixed branch ownership, no renewed request or time budget): ${JSON.stringify(machine.retrievalIncrementPolicy)}`,
    `Explicit frozen-parent primary reuse (verified saved bytes, unchanged retrieval usage, current contract adapter, available but not read): ${JSON.stringify(machine.parentPrimaryReusePolicy)}`,
    `New-session response recovery policy (historical absence is immutable): ${JSON.stringify(machine.responseRecoveryPolicy)}`,
    `Native source assessment policy (explicit creation binding only): ${JSON.stringify(machine.sourceAssessmentPolicy)}`,
    `Native literature assessment policy (explicit creation binding only): ${JSON.stringify(machine.literatureAssessmentPolicy)}`,
    `Native four-stage Idea assessment policy (explicit creation binding only): ${JSON.stringify(machine.ideaAssessmentPolicy)}`,
    `Native Data and Derivation assessment policy (explicit creation binding only): ${JSON.stringify(machine.dataDerivationAssessmentPolicy)}`,
    `Explicit paused-checkpoint Data and Derivation adoption (separate receipt, future requests only): ${JSON.stringify(machine.dataDerivationAssessmentAdoptionPolicy)}`,
    `Unaccepted-stage recovery and prepared native correction exhaustion (no new allowance): ${JSON.stringify(machine.unacceptedStageRecoveryPolicy)}`,
    `Explicit bounded maintenance grant (operator-bound checkpoint only, no usage refund or scientific acceptance): ${JSON.stringify(machine.maintenanceStageRecoveryPolicy)}`,
    `Explicit second reference-repair maintenance grant (separate policy, prior grant preserved, shared caps unchanged): ${JSON.stringify(machine.referenceRepairMaintenancePolicy)}`,
    `Typed source use and conditional-result recording (new prepared capability, no automatic scientific support): ${JSON.stringify(machine.derivationSourceUsePolicy)}`,
    `Explicit source-use repair maintenance grant (two correction-only stage slots, task limits unchanged): ${JSON.stringify(machine.sourceUseConditionalMaintenancePolicy)}`,
    `Rule-owned scientific correction and exact native patch (new prepared capability only): ${JSON.stringify(machine.scientificCorrectionPolicy)}`,
    `Explicit scientific-routing maintenance grant (one science-only slot, no format allowance): ${JSON.stringify(machine.scientificRoutingMaintenancePolicy)}`,
    `New-session stage continuity policy (historical absence is immutable): ${JSON.stringify(machine.stageContinuityPolicy)}`,
    `New-session evidence integrity policy (historical absence is immutable): ${JSON.stringify(machine.evidenceIntegrityPolicy)}`, ""];
  for (const relative of paths) {
    const text = fs.readFileSync(path.join(root, relative), "utf8");
    blocks.push(`SOURCE ${relative}`, `SHA256 ${crypto.createHash("sha256").update(text).digest("hex")}`, text.trimEnd(), "");
  }
  const filename = path.join(root, "docs/v4-manual-research-protocol-catalog.txt");
  const value = `${blocks.join("\n")}\n`;
  if (checkOnly) {
    if (!fs.existsSync(filename) || fs.readFileSync(filename, "utf8") !== value) throw new Error("V4 manual scientific protocol catalogue is stale. Run npm run export:prompts.");
  } else fs.writeFileSync(filename, value, "utf8");
  console.log(`${checkOnly ? "Verified" : "Wrote"} v4 manual protocol catalogue (${paths.length} exact production sources).`);
}
