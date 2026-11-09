import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const projectRoot = path.resolve("..");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const storageText = fs.readFileSync(path.resolve("src/services/storage.ts"), "utf8");
const serverIndexText = fs.readFileSync(path.resolve("src/index.ts"), "utf8");
const serverTypesText = fs.readFileSync(path.resolve("src/types.ts"), "utf8");
const clientAppText = fs.readFileSync(path.join(projectRoot, "src/App.tsx"), "utf8");
const programPreparationText = fs.readFileSync(
  path.resolve("src/services/programDataPreparation.ts"),
  "utf8",
);
const finalReportModuleText = fs.readFileSync(
  path.resolve("src/services/finalReport.ts"),
  "utf8",
);
const workflowAuthorityEnvelopeText = fs.readFileSync(
  path.resolve("src/services/workflowAuthorityEnvelope.ts"),
  "utf8",
);
const dataContractText = fs.readFileSync(
  path.resolve("src/services/dataContract.ts"),
  "utf8",
);
const computationReviewEvidenceText = fs.readFileSync(
  path.resolve("src/services/computationReviewEvidence.ts"),
  "utf8",
);
const codeGenerationArtifactText = fs.readFileSync(
  path.resolve("src/services/codeGenerationArtifact.ts"),
  "utf8",
);
const manuscriptReviewRoutingText = fs.readFileSync(
  path.resolve("src/services/manuscriptReviewRouting.ts"),
  "utf8",
);
const designCharterText = fs.readFileSync(
  path.join(projectRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"),
  "utf8",
);
const architectureOverviewText = fs.readFileSync(
  path.join(projectRoot, "docs/autophysicist-architecture-overview.md"),
  "utf8",
);
const workflowPromptCatalogText = fs.readFileSync(
  path.join(projectRoot, "docs/autophysicist_workflow_prompts.txt"),
  "utf8",
);
const workflowDefinition = JSON.parse(
  fs.readFileSync(path.join(projectRoot, "workflow-definition.json"), "utf8"),
) as {
  navigatorStages: Array<{ id: string; label: string; phase: string }>;
  runtimeStageOrder: string[];
  manuscriptReviewRepairTargetStageIds: string[];
};

const sourceFile = ts.createSourceFile(
  orchestratorPath,
  orchestratorText,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

function functionText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.getText(sourceFile) === name
    ) {
      return statement.getText(sourceFile);
    }
  }
  assert.fail(`Function ${name} was not found.`);
}

function constantText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.name.getText(sourceFile) === name) {
        return statement.getText(sourceFile);
      }
    }
  }
  assert.fail(`Constant ${name} was not found.`);
}

test("the canonical navigator exposes only the merged derivation and program stages", () => {
  const stageIds = workflowDefinition.navigatorStages.map((stage) => stage.id);
  assert.ok(stageIds.includes("derivation_execution"));
  assert.ok(stageIds.includes("program_execution"));
  for (const retiredStage of [
    "equation_lock",
    "algebra_draft",
    "algebra_review",
    "core_numerical_implementation",
    "core_numerical_validation",
    "scientific_code_expansion",
    "figure_outputs",
  ]) {
    assert.equal(stageIds.includes(retiredStage), false, retiredStage);
    assert.equal(workflowDefinition.runtimeStageOrder.includes(retiredStage), false, retiredStage);
  }
});

test("retired program phase state is absent from types and persistence", () => {
  for (const retiredField of [
    "programBuildPhase",
    "programExpansionRequired",
    "coreProgram",
    "coreProgramRun",
    "coreProgramCheck",
    "coreNumericalValidationRepairRounds",
    "programExecutionReview",
    "validatedCoreEvidenceIndexPath",
  ]) {
    assert.doesNotMatch(serverTypesText, new RegExp(`\\b${retiredField}\\b`));
    assert.doesNotMatch(storageText, new RegExp(`\\b${retiredField}\\b`));
  }
});

test("Derivation Execution is one API-authored scientific artifact", () => {
  const generation = methodText("generateDerivationBoard");
  const acceptedScholarship = methodText("buildAcceptedScholarlyAuthorityInputsForDerivationStages");
  const review = methodText("generateApiDerivationReviewPayload");
  const prompt = functionText("buildDerivationGenerationPrompt");
  assert.match(generation, /buildDerivationGenerationPrompt/);
  assert.match(generation, /buildAcceptedScholarlyAuthorityInputsForDerivationStages/);
  assert.match(review, /buildAcceptedScholarlyAuthorityInputsForDerivationStages/);
  assert.match(review, /\.\.\.acceptedScholarlyAuthorityInputs/);
  assert.match(review, /validation summary alone is not equation-level proof/i);
  assert.match(acceptedScholarship, /dataIntakeValidation\?\.validationRecords/);
  assert.match(acceptedScholarship, /acceptedValidationByDataNeedId/);
  assert.match(acceptedScholarship, /dataAutoAcquisitionFetchManifest\?\.files/);
  assert.match(acceptedScholarship, /acceptedValidationByDataNeedId\.get\(dataNeedId\)/);
  assert.match(acceptedScholarship, /file\.status !== "saved"/);
  assert.match(acceptedScholarship, /textRepresentationPath/);
  assert.doesNotMatch(acceptedScholarship, /matchedStableIdentifier|matchedExactTitle/);
  assert.doesNotMatch(acceptedScholarship, /idea-novelty-search|full-text-manifest\.json/);
  assert.match(acceptedScholarship, /role \?\? ""/);
  assert.doesNotMatch(acceptedScholarship, /2208\.07380|quadratic|ringdown|black hole/i);
  assert.match(orchestratorText, /derivation-execution-checkpoint/);
  assert.doesNotMatch(generation, /Equation Lock|Algebra Draft|Algebra Review/);
  assert.doesNotMatch(orchestratorText, /inspectEquationLockMechanicalConsistency/);
  assert.match(generation, /ensureCanonicalRepairReceiptArtifactBinding/);
  assert.doesNotMatch(generation, /derivation-active-repair-packet/);
  assert.doesNotMatch(generation, /derivation-active-repair-receipt/);
  assert.match(prompt, /Canonical selected-plan coverage index/);
  assert.doesNotMatch(prompt, /pdfLatex must/);
});

test("idea selection and Research Contract expose load-bearing feasibility before downstream work", () => {
  const ideaPrompt = functionText("buildChairIdeaSeedPrompt");
  const contractPrompt = methodText("generateApiResearchTargetContractMarkdown");
  const contractValidator = functionText("validateResearchContractLoadBearingFeasibility");

  assert.match(ideaPrompt, /WORKFLOW_IDEA_DUAL_OUTPUT_REQUIREMENTS/);
  assert.match(orchestratorText, /central journal-level deliverable/);
  assert.match(orchestratorText, /failure would invalidate/);
  assert.match(contractPrompt, /minimumPublishableDependencyGraph/);
  assert.match(contractPrompt, /critical path/);
  assert.match(contractPrompt, /retarget/);
  assert.match(contractPrompt, /abstract_metadata_reviewed_provisional_boundary/);
  assert.match(contractPrompt, /Do not invent pending metadata-search work/);
  assert.match(orchestratorText, /records no unresolved novelty-evidence obligations/);
  assert.match(orchestratorText, /unresolvedNoveltyObligationCount/);
  assert.match(contractValidator, /minimumPublishableDependencyGraph\.nodes/);
  assert.match(contractValidator, /references an unknown node/);
  assert.match(contractValidator, /plausible, fragile, or blocked/);
  assert.match(contractValidator, /validateIdeaGenerationNoveltyEvidenceBoundary/);
});

test("canonical PDF publication is candidate-first and preserves accepted files on failure", () => {
  const singlePromotion = functionText("promoteValidatedWorkflowFile");
  const bundlePromotion = functionText("promoteValidatedWorkflowFiles");
  const authorityPromotion = methodText("promoteAndCommitWorkflowFiles");
  const renderer = methodText("writeWorkflowPdfFallback");
  const literaturePendingDirectoryGuard = functionText(
    "assertLiteratureSurveyPendingDirectory",
  );
  const createLiteraturePendingDirectory = functionText(
    "createLiteratureSurveyPendingDirectory",
  );
  const removeLiteraturePendingDirectory = functionText(
    "removeLiteratureSurveyPendingDirectory",
  );
  const manualLiterature = methodText("applyManualLiteratureSurvey");
  const automaticLiterature = methodText("runWorkflowLiteratureSurvey");
  const manuscriptReview = methodText("applyManualManuscriptReviewInner");
  const journalFitReview = methodText("applyManualJournalFitReviewInner");
  const finalReport = methodText("applyManualFinalReportInner");
  const finalCleanup = methodText("cleanupFinalizedWorkflowTransientOutputs");

  assert.match(singlePromotion, /pendingPath/);
  assert.match(singlePromotion, /backupPath/);
  assert.match(singlePromotion, /renameFile\(backupPath, targetPath\)/);
  assert.match(singlePromotion, /accepted backup was retained/);
  assert.match(bundlePromotion, /prepared/);
  assert.match(bundlePromotion, /for \(const entry of \[\.\.\.prepared\]\.reverse\(\)\)/);
  assert.match(bundlePromotion, /rollback was incomplete/);
  assert.match(bundlePromotion, /runWithWorkflowFilePromotionLocks/);
  assert.match(bundlePromotion, /options\.commit \? await options\.commit\(\)/);
  assert.match(bundlePromotion, /options\.commit[\s\S]*?rm\(entry\.backupPath/);
  assert.doesNotMatch(bundlePromotion, /finally[\s\S]*?rm\(entry\.backupPath/);
  assert.ok(
    authorityPromotion.indexOf("this.storage.runSessionMutation(") <
      authorityPromotion.indexOf("promoteValidatedWorkflowFiles("),
    "Every authority writer must acquire the session mutation before target-file locks.",
  );
  assert.doesNotMatch(renderer, /fs\.rm\(pdfPath/);
  assert.match(renderer, /local scientific PDF fallback is disabled/);
  assert.match(
    literaturePendingDirectoryGuard,
    /workflowFilePromotionLockKey\(path\.dirname\(resolvedPendingDirectory\)\)/,
  );
  assert.match(literaturePendingDirectoryGuard, /LITERATURE_SURVEY_PENDING_UUID_PATTERN\.test/);
  assert.match(createLiteraturePendingDirectory, /\.literature-survey\.\$\{kind\}-pending-\$\{randomUUID\(\)\}/);
  assert.match(
    createLiteraturePendingDirectory,
    /assertLiteratureSurveyPendingDirectory\(literatureDirectory, pendingDirectory, kind\)/,
  );
  assert.match(
    createLiteraturePendingDirectory,
    /fs\.mkdir\(pendingDirectory, \{ recursive: false \}\)/,
  );
  assert.match(
    removeLiteraturePendingDirectory,
    /assertLiteratureSurveyPendingDirectory\(literatureDirectory, pendingDirectory, kind\)/,
  );
  assert.match(removeLiteraturePendingDirectory, /fs\.lstat\(pendingDirectory\)/);
  assert.match(
    removeLiteraturePendingDirectory,
    /!stats\.isDirectory\(\) \|\| stats\.isSymbolicLink\(\)/,
  );
  assert.match(
    removeLiteraturePendingDirectory,
    /fs\.rm\(pendingDirectory, \{ recursive: true, force: true \}\)/,
  );
  for (const [label, applyMethod, acceptedAssignment] of [
    ["Manual Literature Survey", manualLiterature, "workflow.literatureBibPath = literatureBibPath"],
    ["Automatic Literature Survey", automaticLiterature, "workflow.literatureBibPath = literatureBibPath"],
  ] as const) {
    assert.match(applyMethod, /createLiteratureSurveyPendingDirectory/);
    assert.match(applyMethod, /removeLiteratureSurveyPendingDirectory/);
    assert.doesNotMatch(applyMethod, /const pendingStem/);
    assert.match(applyMethod, /promoteAndCommitWorkflowFiles/);
    assert.match(applyMethod, /commit:\s*async \(\) =>/);
    assert.match(applyMethod, /this\.storage\.saveSession/);
    assert.ok(
      applyMethod.indexOf("promoteAndCommitWorkflowFiles(") <
        applyMethod.indexOf(acceptedAssignment),
      `${label} must promote its complete dedicated-directory candidate bundle before replacing accepted workflow authority.`,
    );
  }
  assert.match(
    manualLiterature,
    /createLiteratureSurveyPendingDirectory\(\s*literatureDirectory,\s*"manual"/,
  );
  assert.match(
    manualLiterature,
    /removeLiteratureSurveyPendingDirectory\(\s*literatureDirectory,\s*pendingLiteratureDirectory,\s*"manual"/,
  );
  assert.match(
    automaticLiterature,
    /createLiteratureSurveyPendingDirectory\(\s*literatureDirectory,\s*"auto"/,
  );
  assert.match(
    automaticLiterature,
    /removeLiteratureSurveyPendingDirectory\(\s*literatureDirectory,\s*pendingLiteratureDirectory,\s*"auto"/,
  );
  for (const [label, applyMethod, acceptedAssignment] of [
    ["Manuscript Review", manuscriptReview, "workflowToCommit.manuscriptReview = artifact"],
    ["Journal-Fit Review", journalFitReview, "workflowToCommit.journalFitReview = artifact"],
    ["Final Report", finalReport, "workflowToCommit.finalReport = artifact"],
  ] as const) {
    assert.match(applyMethod, /pendingStem/);
    assert.match(applyMethod, /promoteAndCommitWorkflowFiles/);
    assert.match(applyMethod, /commit:\s*async \(\) =>/);
    assert.match(applyMethod, /this\.storage\.saveSession/);
    assert.ok(
      applyMethod.indexOf("promoteAndCommitWorkflowFiles(") <
        applyMethod.indexOf(acceptedAssignment),
      `${label} must promote its complete candidate bundle before replacing accepted workflow authority.`,
    );
  }
  assert.equal(
    (automaticLiterature.match(/this\.storage\.saveSession\(/g) ?? []).length,
    1,
    "Automatic Literature Survey must commit its latest-session merge exactly once.",
  );
  assert.match(automaticLiterature, /latestGenerationRun\?\.id !== acceptedGenerationRunId/);
  assert.match(automaticLiterature, /workflowAuthorityCommitToken\(latestSession\) !== acceptedAuthorityToken/);
  assert.doesNotMatch(automaticLiterature, /sessionToCommit\.workflow = structuredClone\(workflow\)/);
  for (const [label, applyMethod] of [
    ["Manuscript Review", manuscriptReview],
    ["Journal-Fit Review", journalFitReview],
    ["Final Report", finalReport],
  ] as const) {
    assert.match(
      applyMethod,
      /workflowAuthorityCommitToken\(latestSession\) !== acceptedAuthorityToken/,
      `${label} must reject a stale candidate inside the session/file transaction.`,
    );
  }
  assert.ok(
    finalReport.indexOf("this.storage.saveSession(sessionToCommit)") <
      finalReport.indexOf("this.cleanupFinalizedWorkflowTransientOutputs(savedSession"),
    "Final Report must durably commit its authority before starting best-effort transient cleanup.",
  );
  assert.doesNotMatch(
    finalReport.slice(
      finalReport.indexOf("commit: async () =>"),
      finalReport.indexOf("this.storage.saveSession(sessionToCommit)") +
        "this.storage.saveSession(sessionToCommit)".length,
    ),
    /cleanupFinalizedWorkflowTransientOutputs/,
  );
  assert.ok(
    finalCleanup.indexOf("promoteGeneratedProgramValidationFiles(") <
      finalCleanup.indexOf("this.storage.saveSession(sessionWithCanonicalProgramOutputs)"),
    "Final cleanup must copy evidence before saving remapped paths.",
  );
  assert.ok(
    finalCleanup.indexOf("this.storage.saveSession(sessionWithCanonicalProgramOutputs)") <
      finalCleanup.indexOf("fs.rm(programCheckDirectory"),
    "Final cleanup must retain program-check until the remapped session save succeeds.",
  );
  assert.ok(
    finalCleanup.indexOf("this.storage.runSessionMutation(session.id") <
      finalCleanup.indexOf("this.storage.getSession(session.id)"),
    "Final cleanup must serialize and reload the latest session before remapping program outputs.",
  );
  assert.match(finalCleanup, /finalReportCleanupAuthorityToken\(latestSession\)/);
  assert.match(finalCleanup, /structuredClone\(latestSession\)/);
  assert.doesNotMatch(finalCleanup, /structuredClone\(session\)/);
  assert.match(finalCleanup, /persistedGeneratedFiles/);
  assert.match(
    finalCleanup,
    /fs\.rm\(programCheckDirectory,[\s\S]*?\.catch\(\(\) => undefined\)/,
  );
  assert.match(
    finalReport,
    /\.catch\(\(\) => this\.storage\.getSession\(session\.id\)\.catch\(\(\) => savedSession\)\)/,
  );
});

test("manual review wrappers persist only typed artifact-contract failures", () => {
  for (const [publicName, innerName] of [
    ["applyManualManuscriptReview", "applyManualManuscriptReviewInner"],
    ["applyManualJournalFitReview", "applyManualJournalFitReviewInner"],
    ["applyManualFinalReport", "applyManualFinalReportInner"],
  ] as const) {
    const wrapper = methodText(publicName);
    assert.match(wrapper, new RegExp(`this\\.${innerName}\\(`));
    assert.match(wrapper, /error instanceof WorkflowArtifactContractError/);
    assert.match(wrapper, /throw error/);
    assert.match(wrapper, /persistManualReviewContractFailure/);
  }
});

test("failed back-half review generations retry before any accepted artifact can be consumed", () => {
  const advance = methodText("advanceResearchWorkflow");

  assert.match(
    advance,
    /const journalFitRetryPending = workflowGenerationNeedsRetry\(\s*workflow\.generationRun,\s*"journal_fit_review",?\s*\)/,
  );
  assert.match(
    advance,
    /continueRequested && \(journalFitRetryPending \|\| !workflow\.journalFitReview\)/,
  );
  assert.ok(
    advance.indexOf("journalFitRetryPending || !workflow.journalFitReview") <
      advance.indexOf("const review = workflow.journalFitReview"),
    "A failed Journal-Fit generation must regenerate before an older accepted review is read.",
  );

  assert.match(
    advance,
    /const finalReportRetryPending = workflowGenerationNeedsRetry\(\s*workflow\.generationRun,\s*"final_report",?\s*\)/,
  );
  assert.match(
    advance,
    /looksLikeWorkflowContinue\(trimmed\) && \(finalReportRetryPending \|\| !workflow\.finalReport\)/,
  );
});

test("an explicitly empty requiredJournalActions array remains authoritative", () => {
  const journalGate = functionText("buildJournalLevelGateFromRecord");

  assert.match(journalGate, /Array\.isArray\(source\.requiredJournalActions\)/);
  assert.match(
    journalGate,
    /Array\.isArray\(source\.requiredJournalActions\)[\s\S]*?readWorkflowRecordStringArray\(source, \["requiredJournalActions"\]\)[\s\S]*?: readWorkflowRecordStringArray/,
  );
});

test("selected bibliography metadata and citation obligations stay on one authority set", () => {
  const bibliography = functionText("prepareLiteratureBibliography");
  const planIntegrity = functionText("assertLiteratureCitationPlanStructuralIntegrity");
  const literatureSurvey = methodText("runWorkflowLiteratureSurvey");

  assert.match(bibliography, /normalizedReference\.authors = remoteAuthors/);
  assert.match(bibliography, /normalizedReference\.year = verifiedYear/);
  assert.match(bibliography, /normalizedReference\.journal = remoteVenue/);
  assert.match(bibliography, /normalizedReference\.doi = remoteDoi/);
  assert.match(literatureSurvey, /const stagedCandidateNumberSet = new Set/);
  assert.match(literatureSurvey, /unselectedCandidateNumbers\.length/);
  assert.match(literatureSurvey, /were not selected into references\.bib/);
  assert.match(planIntegrity, /allowedBibliographyKeys/);
  assert.doesNotMatch(
    literatureSurvey,
    /minimumCitationCount:\s*Math\.min/,
    "The engine must reject an impossible citation minimum instead of silently weakening it.",
  );
});

test("local Python execution pauses automation for explicit package approval", () => {
  const codeGeneration = methodText("applyManualBoundedCodeGenerationWithoutRepairRollback");
  const programExecution = methodText("applyManualBoundedProgramExecutionWithoutRepairRollback");
  const backgroundExecution = methodText("startBackgroundProgramCheck");
  const approvalPersistence = methodText("persistProgramExecutionApproval");

  assert.match(codeGeneration, /setProgramExecutionAwaitingApproval/);
  assert.match(codeGeneration, /Package SHA-256/);
  assert.match(programExecution, /explicitProgramExecutionApprovalMatches\(payload\.approval, approvalTarget\)/);
  assert.match(programExecution, /persistProgramExecutionApproval/);
  assert.match(backgroundExecution, /hasValidProgramExecutionApproval/);
  assert.ok(
    backgroundExecution.indexOf("hasValidProgramExecutionApproval") <
      backgroundExecution.indexOf("preparation = await this.prepareProgramValidationWorkspace"),
    "The exact-package receipt must be checked before workspace preparation and runtime creation.",
  );
  assert.ok(
    programExecution.indexOf("persistProgramExecutionApproval") <
      programExecution.indexOf("prepareProgramValidationWorkspace") &&
      programExecution.indexOf("persistProgramExecutionApproval") <
        programExecution.indexOf("spawn(pythonExecutable"),
    "The manual endpoint must durably record the exact-package receipt before preparation or spawn.",
  );
  assert.match(approvalPersistence, /return this\.storage\.saveSession\(session\)/);
  assert.doesNotMatch(programExecution, /if \(session\.autoResearchEnabled\)/);
  assert.match(serverIndexText, /request\.body\?\.approval/);
  assert.equal(
    (orchestratorText.match(/runPythonPackageSyntaxPreflight\(/g) ?? []).length,
    2,
    "Local Python syntax preflight may be defined once and invoked only by the post-approval background runner.",
  );
});

test("Auto Research spends one repair and then continues only with the failed caveat", () => {
  const gateFailure = methodText("handleApiValidationGateFailure");
  const pendingDecision = methodText("handlePendingValidationGateDecision");

  assert.match(gateFailure, /VALIDATION_GATE_AUTO_REPAIR_LIMIT/);
  assert.match(gateFailure, /const autoResolve = session\.autoResearchEnabled/);
  assert.match(gateFailure, /"continue"/);
  assert.match(pendingDecision, /carries[\s\S]*failed verdict forward automatically/);
  assert.doesNotMatch(gateFailure, /status\s*=\s*["']passed["']/);
});

test("Manuscript Review receives exact compiled evidence without duplicate presentation artifacts", () => {
  const manuscriptReview = methodText("generateApiManuscriptReviewPayload");
  const manuscriptReviewApply = methodText("applyManualManuscriptReviewInner");
  assert.match(manuscriptReview, /buildManuscriptReviewEvidenceBundle/);
  assert.match(manuscriptReview, /Complete Manuscript Draft TeX/);
  assert.match(manuscriptReview, /Manuscript Draft JSON Handoff/);
  assert.match(manuscriptReview, /Resolved Compiled Bibliography/);
  assert.match(manuscriptReview, /Manuscript Compile and Render Audit JSON/);
  assert.match(manuscriptReview, /Derivation Review JSON Handoff/);
  assert.match(manuscriptReview, /Figure Evidence Manifest JSON/);
  assert.match(manuscriptReview, /complete extracted compiled reading-order text for every page/);
  assert.match(manuscriptReview, /inspect every attached page/);
  assert.match(manuscriptReview, /directPixelInspectionAvailable/);
  assert.match(manuscriptReview, /image-transport downgrade notice/);
  assert.match(manuscriptReview, /allowedToProceed must be the JSON boolean true if and only if/);
  assert.match(manuscriptReview, /citationPlan: workflow\.literatureCitationPlan/);
  assert.match(manuscriptReview, /citationPlanCoverageFacts/);
  assert.match(manuscriptReview, /citationCoverageStatus=incomplete/);
  assert.match(manuscriptReviewApply, /mechanicallyJournalReady/);
  assert.match(manuscriptReviewApply, /collectManuscriptReviewEvidenceSchemaIssues/);
  assert.ok(
    manuscriptReviewApply.indexOf("collectManuscriptReviewEvidenceSchemaIssues") <
      manuscriptReviewApply.indexOf("promoteAndCommitWorkflowFiles("),
    "Manuscript Review must validate all evidence arrays before promoting candidate files.",
  );
  // Single-source citation facts: the applier reuses the generator's frozen facts only under the
  // identical tex/bib/plan SHA-256 identity and otherwise recomputes through the same helper,
  // which is the one caller of the alias-aware coverage computation.
  assert.match(manuscriptReviewApply, /const frozenCitationFacts = payload\.frozenCitationFacts;/);
  assert.match(manuscriptReviewApply, /frozenCitationFacts\.inputShas\.tex === diskCitationInputShas\.tex/);
  assert.match(manuscriptReviewApply, /frozenCitationFacts\.inputShas\.bib === diskCitationInputShas\.bib/);
  assert.match(manuscriptReviewApply, /frozenCitationFacts\.inputShas\.plan === diskCitationInputShas\.plan/);
  assert.match(manuscriptReviewApply, /: buildManuscriptCitationFacts\(citationFactInputs\);/);
  assert.match(manuscriptReviewApply, /const citationPlanCoverageFacts = citationFacts\.coverageFacts;/);
  const manuscriptReviewEvidenceText = fs.readFileSync(
    path.resolve("src/services/manuscriptReviewEvidence.ts"),
    "utf8",
  );
  const citationFactsHelper = manuscriptReviewEvidenceText.slice(
    manuscriptReviewEvidenceText.indexOf("export function buildManuscriptCitationFacts("),
  );
  assert.match(citationFactsHelper, /buildManuscriptCitationPlanCoverageFacts\(\s*options\.citationPlan,\s*citationKeysUsedByManuscript,\s*citationKeyAliases,\s*\)/);
  assert.match(manuscriptReview, /if \(!citationFacts\.planSatisfiableWithStagedBibliography\) \{\s*throw workflowArtifactContractError\(/);
  assert.match(manuscriptReview, /buildManuscriptReviewArtifactJsonValidationId\(citationFacts\.inputShas\)/);
  assert.match(manuscriptReview, /collectManuscriptReviewTransportConjunctIssues\(json, citationFacts\)/);
  assert.match(manuscriptReview, /return \{ \.\.\.manuscriptReviewPayload, frozenCitationFacts: citationFacts \};/);
  assert.match(manuscriptReviewApply, /citationCoverageStatus !== "covered"/);
  assert.match(manuscriptReviewApply, /if \(allowedToProceed && !mechanicallyJournalReady\)/);
  assert.doesNotMatch(manuscriptReviewApply, /allowedToProceed !== mechanicallyJournalReady/);
  assert.match(manuscriptReviewApply, /if \(!citationPlanSatisfiableWithStagedBibliography\)/);
  assert.match(
    manuscriptReviewApply,
    /cannot be satisfied by the final staged references\.bib/,
  );
  assert.doesNotMatch(
    manuscriptReviewApply,
    /allApiMinimumsMet === true\s*\|\|\s*!citationPlanSatisfiableWithStagedBibliography/,
  );
  assert.match(manuscriptReviewApply, /failedChecks\.length === 0/);
  assert.match(manuscriptReviewApply, /!hasBlockingManuscriptRefereeFinding\(refereeFindings\)/);
  assert.match(manuscriptReviewApply, /nextStageRecommendation must be/);
  assert.doesNotMatch(manuscriptReview, /label:\s*"Computation Review TeX"/);
  assert.doesNotMatch(manuscriptReview, /label:\s*"Selected Bibliography",/);
  assert.doesNotMatch(manuscriptReview, /label:\s*"Source Bibliography",/);
  assert.doesNotMatch(manuscriptReview, /label:\s*"Exact Compiled Manuscript Bibliography"/);
});

test("figure artifacts reject status-page placeholders and keep verbose rationale collapsed", () => {
  assert.match(orchestratorText, /Never create a title-and-message page/);
  assert.match(orchestratorText, /A title-and-message page, empty axes, all-missing panel/);
  assert.match(clientAppText, /<summary>Reason<\/summary>/);
  assert.match(clientAppText, /generated · \$\{usedRows\.length\} manuscript/);
});

test("manuscript prompts require clickable author-adjacent ORCID icons", () => {
  assert.match(orchestratorText, /standard orcidlink package/);
  assert.match(orchestratorText, /clickable \\\\orcidlink/);
  assert.match(orchestratorText, /must not be placed in \\\\email/);
  assert.match(orchestratorText, /ORCID \\\\thanks footnote/);
});

test("Manuscript Review owns repair routing and Repair Router is not a stage", () => {
  const manuscriptReview = methodText("generateApiManuscriptReviewPayload");
  const manuscriptReviewApply = methodText("applyManualManuscriptReviewInner");
  const stageIds = workflowDefinition.navigatorStages.map((stage) => stage.id);

  assert.match(manuscriptReview, /primaryRepairRoute/);
  assert.match(manuscriptReview, /scientific root-cause ownership/);
  assert.match(manuscriptReview, /MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS/);
  assert.match(manuscriptReviewApply, /validateManuscriptReviewPrimaryRepairRoute/);
  assert.match(manuscriptReviewApply, /parseManuscriptReviewPrimaryRepairRoute/);
  assert.match(manuscriptReviewRoutingText, /primaryRepairRoute must be supplied/);
  assert.ok(workflowDefinition.manuscriptReviewRepairTargetStageIds.includes("derivation_execution"));
  assert.ok(workflowDefinition.manuscriptReviewRepairTargetStageIds.includes("program_execution"));
  assert.equal(workflowDefinition.manuscriptReviewRepairTargetStageIds.includes("code_generation"), false);
  assert.equal(stageIds.includes("repair_router"), false);
  assert.equal(workflowDefinition.runtimeStageOrder.includes("repair_router"), false);
  assert.doesNotMatch(serverIndexText, /workflow\/manual\/repair-router/);
});

test("retired manual repair and export implementations cannot re-enter the workflow", () => {
  for (const retiredMethod of [
    "generateApiRepairRouterPayload",
    "applyManualRepairRouter",
    "applyManualExportPaper",
  ]) {
    assert.doesNotMatch(orchestratorText, new RegExp(`\\b${retiredMethod}\\b`));
  }
});

test("unavailable workflow artifacts return a stable 404 response", () => {
  assert.match(
    serverIndexText,
    /function resolveWorkflowArtifactPath\([\s\S]*?\): string \| undefined/,
  );
  assert.match(
    serverIndexText,
    /if \(!session\) \{[\s\S]*?response\.status\(404\)\.json\(\{ error: "Session not found", sessionId \}\)/,
  );
  assert.match(
    serverIndexText,
    /if \(!resolvedPath \|\| !existsSync\(resolvedPath\)\) \{[\s\S]*?response\.status\(404\)\.json\(\{[\s\S]*?error: "Workflow artifact not found"/,
  );
});

test("Artifact Actions separates primary results from optional support files", () => {
  assert.match(clientAppText, /const primaryArtifactActionItems:/);
  assert.match(clientAppText, /const supportingArtifactActionItems:/);
  assert.match(clientAppText, /visibleSupportingArtifactItems = currentArtifactItems\(supportingArtifactActionItems\)/);
  assert.match(clientAppText, /const currentArtifactItems[\s\S]*?candidateNoveltyArtifactIsCurrent[\s\S]*?\.filter\(hasArtifactFiles\)/);
  assert.match(clientAppText, /<details className="artifact-supporting-files">/);
  assert.match(clientAppText, /generatedArtifactFileCount\} files/);
  assert.match(clientAppText, /label: "Evidence Synthesis"[\s\S]*?Inventory PDF[\s\S]*?Claim Decisions PDF/);
  assert.match(clientAppText, /label: "Manuscript Draft"[\s\S]*?label: "PDF"[\s\S]*?label: "LaTeX"/);
  assert.doesNotMatch(clientAppText, /label: "Active Repair Packet"/);
  assert.doesNotMatch(clientAppText, /label: "Active Repair Receipt"/);
});

test("Figures distinguishes manuscript use from API disposition and incomplete classification", () => {
  assert.match(clientAppText, /workflow\.manuscriptFigureDisposition/);
  assert.match(clientAppText, /Used in manuscript/);
  assert.match(clientAppText, /Omitted from manuscript/);
  assert.match(clientAppText, /Unclassified generated figure/);
  assert.doesNotMatch(clientAppText, /Additional figure \$\{/);
  assert.match(storageText, /parseManuscriptFigureDisposition/);
  assert.match(orchestratorText, /auditManuscriptFigureDisposition/);
});

test("source files can be opened only through registered session document paths", () => {
  assert.match(serverIndexText, /\| "source_file"/);
  assert.match(serverIndexText, /function sessionDocumentArtifactPaths\(session: ResearchSession\)/);
  assert.match(serverIndexText, /function isAllowedSessionDocumentRealPath\(/);
  assert.match(serverIndexText, /kind === "source_file"[\s\S]*?isAllowedSessionDocumentRealPath/);
  assert.match(clientAppText, /artifactKind: sourceFilePath \? "source_file" : undefined/);
});

test("Journal-Fit Review is a final venue classification, not another repair gate", () => {
  const journalFitReview = methodText("generateApiJournalFitReviewPayload");
  const journalFitReviewApply = methodText("applyManualJournalFitReviewInner");

  assert.match(journalFitReview, /nextStageRecommendation:\s*"Final Report"/);
  assert.match(journalFitReview, /final venue-fit classification/i);
  assert.match(journalFitReview, /buildManuscriptReviewEvidenceBundle/);
  assert.match(journalFitReview, /Complete Manuscript Draft TeX/);
  assert.match(journalFitReview, /Manuscript Compile and Render Audit JSON/);
  assert.match(journalFitReview, /Research Contract Target Definition JSON/);
  assert.match(journalFitReview, /Research Contract Claim-Evidence Map JSON/);
  assert.match(journalFitReview, /Evidence Synthesis Claim Decisions JSON/);
  assert.match(journalFitReview, /Evidence Synthesis Inventory JSON/);
  assert.match(journalFitReview, /Derivation Review JSON Handoff/);
  assert.match(journalFitReview, /Computation Review JSON/);
  assert.match(journalFitReview, /Manuscript Review JSON/);
  assert.match(journalFitReview, /artifactCoverageScope:\s*"current_call"/);
  assert.doesNotMatch(journalFitReview, /artifactCoverageScope:\s*"complete_catalog"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Source Digest JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Source Formula Ledger JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Literature Survey JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Novelty Context Check JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Data Intake Validation JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Derivation Plan JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Derivation Execution JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Program Planning Handoff JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Programming Plan JSON"/);
  assert.doesNotMatch(journalFitReview, /label:\s*"Program Data Preparation JSON"/);
  assert.doesNotMatch(journalFitReview, /Complete current Python package/);
  assert.doesNotMatch(journalFitReview, /Complete readable program execution evidence/);
  assert.doesNotMatch(journalFitReview, /activeRouteIds/);
  assert.doesNotMatch(journalFitReview, /maxFitAttempts/);
  assert.match(journalFitReviewApply, /nextStageRecommendation must be Final Report/);
  assert.match(journalFitReviewApply, /validateJournalFitReadinessCeiling/);
  assert.match(journalFitReviewApply, /collectJournalFitReviewEvidenceSchemaIssues/);
  assert.match(journalFitReview, /operator-forced traversal across a failed target-specific Novelty Context Check/);
  assert.match(journalFitReview, /status=internal_only and scientificContributionReadiness=internal_only/);
  assert.match(journalFitReviewApply, /TARGET_NOVELTY_DIAGNOSTIC_CONTINUATION_MARKER/);
  assert.match(journalFitReviewApply, /status !== "internal_only"/);
  assert.ok(
    journalFitReviewApply.indexOf("collectJournalFitReviewEvidenceSchemaIssues") <
      journalFitReviewApply.indexOf("promoteAndCommitWorkflowFiles("),
    "Journal-Fit Review must validate submission blockers before promoting candidate files.",
  );
  assert.doesNotMatch(journalFitReviewApply, /activeRouteIds/);
});

test("Final Report receives the complete final authority set and cannot rewrite Journal-Fit readiness", () => {
  const finalReport = methodText("generateApiFinalReportPayload");
  const finalReportApply = methodText("applyManualFinalReportInner");
  const finalReportEchoResolverStart = finalReportModuleText.indexOf(
    "export function resolveFinalReportEngineEchoFields(",
  );
  assert.ok(finalReportEchoResolverStart >= 0, "finalReport.ts exports the shared echo resolver");
  const finalReportEchoResolver = finalReportModuleText.slice(
    finalReportEchoResolverStart,
    finalReportModuleText.indexOf("export function materializeFinalReportArtifactJson("),
  );

  assert.match(finalReport, /Current Research Contract Claim-Evidence JSON/);
  assert.match(finalReport, /Research Contract Target Definition JSON/);
  assert.match(finalReport, /Data Intake Validation JSON/);
  assert.match(finalReport, /Derivation Review JSON/);
  assert.match(finalReport, /Computation Review JSON/);
  assert.match(finalReport, /Evidence Synthesis Claim Decisions JSON/);
  assert.match(finalReport, /Manuscript Review JSON/);
  assert.match(finalReport, /Journal-Fit Review JSON/);
  assert.match(finalReport, /buildFinalReportWorkflowStatusSnapshot/);
  assert.match(finalReport, /validateFinalReportAuthorityEcho/);
  assert.match(finalReport, /validateFinalReportStageEcho/);
  assert.match(finalReport, /validateFinalReportCompletionStatus/);
  assert.match(finalReport, /operator-forced diagnostic traversal/);
  assert.match(finalReport, /TARGET_NOVELTY_DIAGNOSTIC_CONTINUATION_MARKER/);
  assert.match(finalReport, /artifactCoverageScope:\s*"current_call"/);
  assert.doesNotMatch(finalReport, /artifactCoverageScope:\s*"complete_catalog"/);
  assert.doesNotMatch(finalReport, /"Code Generation"/);

  // The echo values (Journal-Fit blocker list, snapshot stage lists, status) reach the saved
  // record through the one resolver the generation hook also uses; the resolver itself
  // still reads them from the Journal-Fit Review and the canonical snapshot.
  assert.match(finalReportApply, /resolveFinalReportEngineEchoFields\(\{/);
  assert.match(finalReportApply, /engineEcho\.submissionBlockers/);
  assert.match(finalReportApply, /engineEcho\.completedStages/);
  assert.match(finalReportApply, /engineEcho\.skippedStages/);
  assert.match(finalReportApply, /canonicalWarningsExist: remainingWarnings\.length > 0/);
  assert.match(finalReportEchoResolver, /journalFitReview\.submissionBlockers/);
  assert.match(finalReportEchoResolver, /workflowStatusSnapshot\.completedStages/);
  assert.match(finalReportEchoResolver, /workflowStatusSnapshot\.skippedStages/);
  assert.match(finalReport, /materializeFinalReportArtifactJson\(/);
  assert.match(finalReport, /autophysicist-final-report-v3-/);
  assert.doesNotMatch(finalReport, /autophysicist-final-report-v2-/);
  assert.match(finalReport, /status is engine-echoed/);
  assert.match(finalReport, /These three lists are engine-echoed/);
  assert.match(finalReport, /submissionBlockers is engine-echoed/);
  assert.match(finalReport, /achievedLevel is engine-echoed only when you leave it empty/);
  assert.match(finalReportApply, /expectedStatus/);
  assert.match(finalReportApply, /resolveCurrentFinalReportJournalFitAuthority\(workflow\)/);
  assert.match(functionText("resolveCurrentFinalReportJournalFitAuthority"), /hasCaveatedTargetNoveltyContinuation[\s\S]*blocked_return_to_derivation/);
  assert.match(finalReportApply, /must terminate as internal_only/);
  assert.match(finalReportApply, /const pendingStem = `final-report\.pending-\$\{randomUUID\(\)\}`/);
  assert.match(finalReportApply, /writeWorkflowPdfFallback\(\s*pendingPdfPath/);
  assert.match(finalReportApply, /promoteAndCommitWorkflowFiles/);
  assert.ok(
    finalReportApply.indexOf("writeWorkflowPdfFallback(") <
      finalReportApply.indexOf("workflowToCommit.finalReport = artifact"),
    "Final Report must compile successfully before the workflow records completion.",
  );
  assert.match(finalReportApply, /\\subsection\*\{Final Report Completed\}/);
  assert.doesNotMatch(finalReportApply, /"### Final Report Completed"/);
});

test("Derivation Plan uses current evidence authority and defers software design", () => {
  const generation = methodText("generatePlanBoard");
  const context = methodText("buildDerivationPlanContextForPrompt");
  const acceptedEvidence = methodText("buildValidatedEvidenceArtifactInputsForDerivationPlan");
  const acceptedScholarship = methodText("buildAcceptedScholarlyAuthorityInputsForDerivationStages");
  const exportArtifact = methodText("exportWorkflowPlanArtifacts");
  const requirements = functionText("buildExecutablePlanRequirements");

  assert.match(generation, /const rawFinalPlan:[\s\S]*?id: currentPlan\.id/);
  assert.ok(
    (generation.match(/forceArtifactAccess:\s*true/g) ?? []).length >= 3,
    "Plan drafting, peer revision, and finalization must all use on-demand Artifact Store access.",
  );
  assert.ok(
    (generation.match(/artifactCoverageScope:\s*"current_call"/g) ?? []).length >= 3,
    "Every Derivation Plan call must classify the current authority set without preloading workflow history.",
  );
  assert.match(context, /Current Novelty Context Check JSON/);
  assert.match(context, /materialization and readiness are superseded by Data Intake Validation/);
  assert.doesNotMatch(context, /label: "Data Auto Acquisition JSON"/);
  assert.match(context, /validatedEvidenceArtifacts/);
  assert.match(context, /buildAcceptedScholarlyAuthorityInputsForDerivationStages/);
  assert.match(context, /\.\.\.acceptedScholarlyAuthorityArtifacts/);
  assert.match(context, /derivation-plan-repair-current-execution/);
  assert.match(context, /Current Derivation Execution JSON diagnostic baseline[\s\S]*required: true/);
  assert.match(acceptedEvidence, /accepted_with_limitations/);
  assert.match(acceptedEvidence, /textRepresentationPath \|\| file\.filePath/);
  assert.match(acceptedEvidence, /dataAutoAcquisitionFetchManifestPath/);
  assert.match(acceptedEvidence, /acceptedDataNeedIds/);
  assert.doesNotMatch(acceptedEvidence, /idea-novelty-search|full-text-manifest\.json/);
  assert.doesNotMatch(acceptedEvidence, /API-selected novelty full text/);
  assert.match(acceptedScholarship, /Data Intake Validation/);
  assert.match(acceptedScholarship, /textRepresentationPath/);
  assert.match(requirements, /latest Novelty Context Check controls current prior-art search coverage/);
  assert.match(requirements, /dataRequirements is a validated-input handoff/);
  assert.match(requirements, /computationPlan is a calculation-obligation handoff/);
  assert.match(requirements, /Do not choose software architecture, libraries, module boundaries/);
  assert.match(requirements, /stable step ID/);
  assert.match(requirements, /stable gate ID/);
  assert.match(exportArtifact, /\{ models, chairAiModelId, signal \}/);
  assert.match(orchestratorText, /exportWorkflowPlanArtifacts\([\s\S]*?models,[\s\S]*?chairAiModelId,[\s\S]*?runtime\.signal/);
});

test("Theory Derivation Addendum remains an output after Derivation Review", () => {
  const addendum = methodText("generateAndExportTheoryDerivationAddendum");
  const backgroundGeneration = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  const artifactBuilder = functionText("buildTheoryDerivationAddendumArtifact");
  const structuralValidation = functionText("validateTheoryDerivationAddendumArtifactJson");
  const requirements = functionText("buildTheoryDerivationAddendumRequirements");
  assert.match(addendum, /Derivation Review has passed/);
  assert.match(addendum, /finalDerivation/);
  assert.match(addendum, /derivationAddendumJsonPath/);
  assert.match(addendum, /validateTheoryDerivationAddendumArtifactJson\(checkpointArtifactJson\)/);
  assert.match(artifactBuilder, /validateTheoryDerivationAddendumArtifactJson\(parsed\)/);
  assert.match(structuralValidation, /THEORY_DERIVATION_ADDENDUM_PROVENANCE_VALUES/);
  assert.match(structuralValidation, /derivedFromEquationIds/);
  assert.match(structuralValidation, /sourceCitations/);
  assert.match(structuralValidation, /BODY_METADATA_PATTERNS/);
  assert.match(requirements, /equation IDs must be globally unique/);
  assert.match(requirements, /raw status metadata/);
  assert.match(
    backgroundGeneration,
    /generationRun\.activity = "finalizing";\s*generationRun\.summary =\s*"Derivation Review passed; generating the manuscript-facing Theory Derivation Addendum output\.";[\s\S]*?generateAndExportTheoryDerivationAddendum/,
  );
  assert.equal(
    workflowDefinition.navigatorStages.some((stage) => /addendum/i.test(stage.id)),
    false,
  );
  assert.match(
    clientAppText,
    /getGenerationRunNavigatorSubactivityLabel\([\s\S]*?session\?\.workflow\.generationRun/,
  );
});

test("inherited v3 compatibility: Derivation Review uses one complete pre-computation review contract", () => {
  const generation = methodText("generateApiDerivationReviewPayload");
  const artifactBuilder = functionText("buildApiAuthoredDerivationReviewArtifact");
  const structuralValidation = functionText("validateDerivationReviewArtifactJson");
  const routeReader = functionText("readDerivationReviewRepairRoute");
  const dualTransport = functionText("completeSplitWorkflowDualArtifact");

  assert.match(generation, /Complete Original Source Package/);
  assert.match(generation, /Source Manifest JSON/);
  assert.match(generation, /Source Formula Ledger JSON/);
  assert.match(generation, /Unified Derivation Execution JSON/);
  assert.match(generation, /validateArtifactJson: validateDerivationReviewArtifactJson/);
  assert.match(generation, /forceArtifactAccess:\s*true/);
  assert.match(generation, /artifactCoverageScope:\s*"current_call"/);
  assert.doesNotMatch(generation, /artifactCoverageScope:\s*"complete_catalog"/);
  assert.match(generation, /WORKFLOW_PRECOMPUTATION_ANALYTIC_CLAIM_REVIEW_RULE/);
  assert.doesNotMatch(generation, /WORKFLOW_ANALYTIC_CLAIM_REVIEW_RULE/);
  assert.match(generation, /derived_here \| adopted_from_source \| asserted_unproven/);
  assert.match(artifactBuilder, /DERIVATION_REVIEW_REPAIR_ROUTES/);
  assert.match(routeReader, /DERIVATION_REVIEW_REPAIR_ROUTES/);
  assert.match(structuralValidation, /DERIVATION_REVIEW_REPAIR_ROUTES/);
  assert.match(structuralValidation, /loadBearingStepAudit/);
  assert.match(generation, /safe to proceed to Calculation-Need Check[\s\S]*repairRoute=none/);
  assert.match(generation, /repairRoute is reserved for an active upstream repair after needs_revision/);
  assert.doesNotMatch(generation, /safe to proceed to calculation, use repairRoute=calculation_need_check/i);
  assert.match(dualTransport, /resolveDefaultMaxOutputTokens\(model\)/);
  assert.doesNotMatch(dualTransport, /DEEPSEEK_V4_MAX_OUTPUT_TOKENS|maxOutputTokens:\s*Math\.max/);
  assert.match(designCharterText, /must not demand a not-yet-executed numerical result/);
});

test("Calculation-Need Check reconciles current data authority and honors API repair routing", () => {
  const generation = methodText("generateApiCalculationNeedCheckPayload");
  const artifactBuilder = functionText("buildApiAuthoredCalculationNeedCheckArtifact");
  const structuralValidation = functionText("validateCalculationNeedCheckArtifactJson");
  const dataAuthority = functionText("buildValidatedDataAuthorityForPrompt");
  const manualApplication = methodText("applyManualCalculationNeedCheckWithoutRepairRollback");
  const dataIntakeGeneration = methodText("generateApiDataIntakeValidationArtifact");

  assert.match(generation, /Current Data Authority Precedence JSON/);
  assert.match(generation, /latest Data Intake Validation controls current acceptance/);
  assert.match(generation, /artifactJsonValidationId: "autophysicist-calculation-need-check-v2"/);
  assert.match(generation, /validateArtifactJson: validateCalculationNeedCheckArtifactJson/);
  assert.match(generation, /Required JSON shape/);
  assert.match(generation, /repairRoute: "none \| Derivation Plan \| Data Intake Validation"/);
  assert.match(dataAuthority, /historicalPreValidationState/);
  assert.match(dataAuthority, /currentValidatedState/);
  assert.match(dataAuthority, /older needs_materialization or needs_api_acquisition status/);
  assert.match(structuralValidation, /must not be empty when calculation is required/);
  assert.match(structuralValidation, /blocked_return_to_derivation requires one upstream repairRoute/);
  assert.match(artifactBuilder, /CALCULATION_NEED_REPAIR_ROUTES/);
  assert.match(manualApplication, /workflow\.stage = "calculation_need_check"/);
  assert.match(manualApplication, /gateId: "calculation_need_check"/);
  assert.match(manualApplication, /continueStage: "final_report"/);
  assert.doesNotMatch(manualApplication, /activateDerivationPlanRepairHandoff|workflow\.stage = "data_intake_validation"/);
  assert.match(methodText("advanceResearchWorkflow"), /gateId: "calculation_need_check",[\s\S]*?routeTarget: workflow\.calculationNeedCheck\.repairRoute/);
  assert.match(dataIntakeGeneration, /data-intake-current-repair-context/);
});

test("Calculation-Need Check requires Data Intake authority only outside the legal no-data short circuit", () => {
  const generation = methodText("generateApiCalculationNeedCheckPayload");
  const dataIntakeArtifact = generation.match(
    /\{\s*id:\s*"calculation-need-data-intake",[\s\S]*?\n\s*\},/,
  )?.[0] ?? "";

  assert.match(
    dataIntakeArtifact,
    /required:\s*!shouldShortCircuitDataStages\(workflow\.dataNeedCheck\)/,
  );
});

test("Programming Plan uses reconciled authority, complete artifact coverage, and split dual transport", () => {
  const handoff = methodText("writeProgramPlanningHandoffArtifact");
  const generation = methodText("generateProgramPlanArtifacts");
  const prompt = functionText("buildProgramPlanGenerationPrompt");
  const programPlanBuilder = functionText("buildApiAuthoredProgramPlanArtifact");
  const dualTransport = functionText("completeSplitWorkflowDualArtifact");

  assert.match(handoff, /Current Data Authority Precedence JSON/);
  assert.match(handoff, /buildValidatedDataAuthorityForPrompt/);
  assert.match(handoff, /Latest Data Intake Validation JSON \(current acceptance authority\)/);
  assert.match(handoff, /Data Upload Manifest JSON \(mechanical bindings, not final acceptance\)/);
  assert.match(handoff, /historical needs_materialization or needs_api_acquisition statuses do not override/);
  assert.match(handoff, /collectWorkflowArtifactPackIds\(prompt\)/);
  assert.match(handoff, /program-planning-handoff-v5/);
  assert.doesNotMatch(handoff, /program-planning-handoff-v4/);
  // Engine-injected echo fields share the validator's own registry (one context, built once).
  assert.match(
    handoff,
    /materializeArtifactJson: \(artifactJson\) =>\s*materializeProgramPlanningHandoffArtifactJson\(artifactJson, handoffValidationContext\),/,
  );
  assert.match(handoff, /sha256, required, and sourcePath are engine-echoed/);
  assert.match(handoff, /sourceArtifacts\[\]\.sha256 is engine-echoed/);
  assert.match(handoff, /This object is engine-echoed/);
  assert.match(handoff, /This value is engine-echoed/);
  assert.match(handoff, /inputArtifactAliasIds = Object\.keys\(\{\s*\.\.\.collectWorkflowArtifactAliasIdentityMap\(prompt\),\s*\.\.\.collectHeadWindowTransportAliases\(prompt\),\s*\}\)/);
  assert.match(
    handoff,
    /id:\s*"program-planning-derivation-addendum"[\s\S]*?required:\s*false/,
  );
  assert.match(
    handoff,
    /artifactId\.startsWith\("program-planning-derivation-execution-"\)/,
  );
  assert.match(handoff, /handoffValidationContext\.calculationNeedAuthority\?\.artifactId/);
  assert.match(handoff, /derivationExecutionAuthorityId/);
  assert.match(
    handoff,
    /artifactId\.startsWith\("program-planning-source-formula-ledger-"\)/,
  );
  assert.match(handoff, /requiredArtifactReadContracts:\s*sourceFormulaLedgerAuthorityId/);
  assert.match(handoff, /value:\s*"\/equations"/);
  assert.match(handoff, /value:\s*"\/parametersAndQuantities"/);
  assert.match(handoff, /value:\s*"\/statementsAndConstraints"/);
  assert.match(handoff, /WORKFLOW_DUAL_ARTIFACT_RULE/);
  assert.match(handoff, /immutable registries, not automatic executable allowlists/);
  assert.match(handoff, /matching reference count is not semantic authority/);
  assert.match(handoff, /issue-ID-only list is not a complete handoff/);
  assert.match(handoff, /selectedTarget\.currentRunDisposition must be exactly/);
  assert.match(handoff, /currentRunDisposition = hasCaveatedTargetNoveltyContinuation/);
  assert.match(handoff, /expectedCurrentRunDisposition:\s*currentRunDisposition/);
  assert.match(handoff, /executableEquations must be an array of exactly one object/);
  assert.match(handoff, /conditional_executable_allowlist/);
  assert.match(handoff, /registry_only_non_executable/);
  assert.match(handoff, /suppressed_guard_only/);
  assert.match(handoff, /derivationHandoff\.immutableExecutionBindings must be exactly bound/);
  assert.match(handoff, /executionBindings must be a non-empty API-authored array/);
  assert.match(handoff, /document_NNN path=/);
  assert.match(handoff, /Program Planning Handoff input authority is incomplete/);

  assert.match(prompt, /WORKFLOW_DUAL_ARTIFACT_RULE/);
  assert.match(prompt, /WORKFLOW_PHASE_BOUND_OUTPUT_RULE/);
  assert.match(prompt, /Carry every validationGates\.id literally/);
  assert.match(prompt, /Carry every repairRoutes\.routeId literally/);
  assert.match(prompt, /Carry every conflicts\.id literally/);
  assert.match(prompt, /ID ranges such as VG-01--VG-11/);
  assert.match(prompt, /Keep every dedicated route separately identifiable and reachable/);
  assert.match(prompt, /HARD AUTHORITY PRECEDENCE/);
  assert.match(prompt, /post_reveal_internal_only/);
  assert.match(prompt, /authorityBoundary\.authorizedCalculationIds must be the exact unique set/);
  assert.match(prompt, /authorityBoundary\.executionBindingIds must be the exact unique set/);
  assert.match(prompt, /Every programStep must include executionBindingIds, authorizedCalculationIds, materializationIds, and outputIds arrays/);
  assert.match(prompt, /exact set unions projected from that step's executionBindingIds/);
  assert.match(prompt, /handoffCoverage must contain exactly one entry/);
  assert.match(prompt, /Validator context - handoffCoverage entries the validator will require/);
  assert.match(generation, /describeProgramPlanExpectedCoverage\(programPlanValidationContext\)/);
  assert.match(
    generation,
    /buildProgramPlanValidationContext\(\s*programPlanningHandoff\.artifact,\s*\{ handoffInputArtifactAliasIds: programPlanningHandoff\.inputArtifactAliasIds \},?\s*\)/,
  );
  assert.match(generation, /autophysicist-programming-plan-v5-/);
  assert.doesNotMatch(generation, /autophysicist-programming-plan-v4-/);
  assert.match(prompt, /The engine rejects an id-shaped top-level entry/);
  assert.match(generation, /JSON\.stringify\(programPlanValidationContext\)/);
  assert.match(generation, /artifactJsonValidationId: programPlanArtifactJsonValidationId/);
  assert.match(
    generation,
    /validateArtifactJson: \(artifactJson\) => validateProgramPlanArtifactJson\(\s*artifactJson,\s*programPlanValidationContext,?\s*\)/,
  );
  assert.match(generation, /parseWorkflowDualArtifactResponse\(completion\)/);
  assert.match(generation, /buildApiAuthoredProgramPlanArtifact/);
  assert.match(programPlanBuilder, /normalizeProgramPlanAuthorityBoundary/);
  assert.match(programPlanBuilder, /normalizeProgramPlanHandoffCoverage/);
  assert.match(programPlanBuilder, /normalizeProgramPlanStepAuthorityBindings/);
  assert.doesNotMatch(generation, /buildProgramPlanLatexGenerationPrompt/);
  assert.match(dualTransport, /OUTPUT PHASE 1 OF 2/);
  assert.match(dualTransport, /OUTPUT PHASE 2 OF 2/);
  assert.match(dualTransport, /separate_json_and_latex_api_calls/);
});

test("Program Data Preparation defines one complete-package handoff", () => {
  for (const requiredField of [
    "must_read",
    "may_read",
    "required_code_modules",
    "output_contract",
    "output_obligations",
    "runtime_records",
    "upstream_repair_route",
  ]) {
    assert.match(programPreparationText, new RegExp(`"${requiredField}"`));
  }
  assert.match(programPreparationText, /whole_package_first/);
  assert.match(orchestratorText, /semantic_bindings/);
  assert.match(orchestratorText, /binding_type=numeric_scalar or numeric_table/);
  assert.match(orchestratorText, /Every runtime_records\[\]\.path and every output_obligations\[\]\.evidenceOutputs path/);
  assert.match(orchestratorText, /workflow\.dataIntakeValidation\?\.inputFiles/);
  assert.match(orchestratorText, /record\.usabilityProbe\?\.evidenceArtifact/);
  assert.match(orchestratorText, /\.filter\(isConcreteWorkflowArtifactPath\)/);
  assert.doesNotMatch(programPreparationText, /core_must_read|expansion_must_read/);
  assert.doesNotMatch(programPreparationText, /staged_core_then_expansion/);

  // Engine-injected echo fields share the validator's own context (one object, built once),
  // the contract identity is bumped, and every echoed field is announced in the prompt.
  const preparation = methodText("applyProgramDataPreparationWithoutRepairRollback");
  assert.match(
    preparation,
    /materializeArtifactJson: \(artifactJson\) => materializeProgramDataPreparationArtifactJson\(\s*artifactJson,\s*programDataPreparationValidationContext,?\s*\)/,
  );
  assert.match(
    preparation,
    /validateArtifactJson: \(artifactJson\) => validateProgramDataPreparationArtifactJson\(\s*artifactJson,\s*programDataPreparationValidationContext,?\s*\)/,
  );
  assert.match(preparation, /program-data-preparation-v4-/);
  assert.doesNotMatch(preparation, /program-data-preparation-v3-/);
  // The `/` selector probe runs inside the synchronous validator on preloaded current-call
  // JSON sources (one repair round), and the prompt states the probe and the grouped-note shape.
  assert.match(preparation, /sourceTextsById: probeSourceTextsById,/);
  assert.match(preparation, /for \(const marker of parseWorkflowArtifactMarkers\(programDataPreparationPrompt\)\)/);
  assert.match(preparation, /collectHeadWindowTransportAliases\(/);
  assert.match(preparation, /const currentArtifactCatalog = \(await readWorkflowArtifactCatalog\(workspacePath, session\.id\)\) \?\? artifactCatalog;/);
  assert.match(preparation, /PROGRAM_DATA_PREPARATION_MESSAGES\.bindingSelectorDoesNotResolve\(field, selector, artifactId\)/);
  assert.match(orchestratorText, /Selector probe contract: in formula_bindings, numeric_bindings, and semantic_bindings/);
  assert.match(orchestratorText, /"concise_notes":\[\{"itemIds":\["exact pdp-\* id","\.\.\."\]/);
  assert.match(orchestratorText, /must point to ONE concise_notes entry whose itemIds array lists each of their exact itemIds/);
  assert.match(orchestratorText, /category and sourcePointer are engine-echoed per itemId/);
  assert.match(orchestratorText, /program_plan_id and source_data_artifact_id \(engine-echoed/);
  assert.match(orchestratorText, /that empty string is engine-echoed when you omit the field on a ready artifact/);
  assert.match(orchestratorText, /sha256, and sourcePath\/path are engine-echoed for every artifactId in the current catalog/);
  // An id-shaped declaration no catalog entry carries is an unregistered id without a
  // source path; it is never resolved locally by hash or name.
  assert.match(preparation, /Programming Plan required input \(unregistered artifact id\)/);
  assert.match(preparation, /isProgramPlanArtifactIdShapedInput\(declaredInput\)/);
  assert.doesNotMatch(preparation, /catalogBySha256|resolveBySha256|bySha256/);
});

test("Program Data Preparation promotes required materialization probes and canonicalizes transport aliases", () => {
  const preparation = methodText("applyProgramDataPreparationWithoutRepairRollback");
  const preparedPack = methodText("buildCompletePreparedDataArtifactPack");
  const planning = methodText("writeProgramPlanningHandoffArtifact");

  assert.match(preparation, /record\.materializationRequired === true/);
  assert.match(preparation, /record\.usabilityProbe\?\.evidenceArtifact/);
  assert.match(
    preparation,
    /buildCompletePreparedDataArtifactPack\([\s\S]*?requiredMaterializationEvidencePaths/,
  );
  assert.match(preparation, /missingRequiredMaterializationEvidenceDataNeedIds/);
  assert.match(
    preparedPack,
    /Missing required materialization evidence artifact for Data-Need/,
  );
  assert.match(
    preparedPack,
    /requiredMaterializationPaths: Array<string \| undefined> = \[\]/,
  );
  assert.match(
    preparedPack,
    /const required = requiredMaterializationPathKeys\.has\(resolvePathKey\(filePath\)\);/,
  );
  assert.doesNotMatch(
    planning,
    /buildCompletePreparedDataArtifactPack\([\s\S]*?requiredMaterializationEvidencePaths/,
  );
  assert.match(preparation, /collectWorkflowArtifactAliasIdentityMap/);
  assert.match(preparation, /artifactAliasToCanonicalId/);
  assert.match(preparation, /JSON\.stringify\(\{[\s\S]*?artifactAliasToCanonicalId/);
  assert.match(programPreparationText, /AP_ARTIFACT_REFERENCE transport alias/);
  assert.match(programPreparationText, /use canonical artifactId/);
});

test("inherited v3 compatibility: program handoffs preserve upstream data as a baseline and delegate conflict resolution to the API", () => {
  assert.ok(
    (orchestratorText.match(/buildWorkflowDataAuthorityEnvelope\(/g) ?? []).length >= 2,
    "Program Planning and Program Data Preparation should share the authority-envelope mechanism.",
  );
  assert.doesNotMatch(orchestratorText, /Complete current API-authored data state JSON/);
  assert.doesNotMatch(orchestratorText, /label: "Current API-authored data state JSON"/);
  assert.match(orchestratorText, /upstream data-baseline authority envelope/);
  assert.match(orchestratorText, /Record every material conflict explicitly in conflicts/);
  assert.match(workflowAuthorityEnvelopeText, /upstream_workflow_snapshot/);
  assert.match(workflowAuthorityEnvelopeText, /Local code does not decide scientific authority/);
  assert.match(designCharterText, /provenance baseline rather than a reconciled current state/);
  assert.match(architectureOverviewText, /data-authority envelope instead of a locally named "current data state."/);
});

test("Code Generation tries the complete package before capacity fallbacks", () => {
  // generateProgramPackage is the checkpoint-cache wrapper (M11); package authoring itself
  // lives in authorProgramPackageFromCheckpoints, which the wrapper calls inside try/finally.
  const wrapper = methodText("generateProgramPackage");
  assert.match(wrapper, /restoreCodeGenerationCheckpointCache\(/);
  assert.match(wrapper, /this\.authorProgramPackageFromCheckpoints\(/);
  assert.match(wrapper, /finally \{[\s\S]*?persistCodeGenerationCheckpointCache\(/);
  const generation = methodText("authorProgramPackageFromCheckpoints");
  const routingPrompt = functionText("buildCodeGenerationHandoffForPrompt");
  const formulaRules = functionText("buildCodeGenerationFormulaAuthorityRules");
  const wholePackageIndex = generation.indexOf("buildCodeGenerationWholePackagePrompt");
  const wholeModuleIndex = generation.indexOf("buildCodeGenerationWholeModulePrompt");
  const chunkIndex = generation.indexOf("buildCodeGenerationModuleChunkPrompt");
  assert.ok(wholePackageIndex >= 0);
  assert.ok(wholeModuleIndex > wholePackageIndex);
  assert.ok(chunkIndex > wholeModuleIndex);
  assert.match(generation, /schemaVersion:\s*CODE_GENERATION_ACCEPTED_PACKAGE_SCHEMA_VERSION/);
  assert.match(
    codeGenerationArtifactText,
    /CODE_GENERATION_ACCEPTED_PACKAGE_SCHEMA_VERSION\s*=\s*\r?\n?\s*"autophysicist-code-generation-accepted-package-v2"/,
  );
  assert.doesNotMatch(generation, /validated core|Scientific Code Expansion|buildPhase/);
  assert.match(routingPrompt, /dedicated entry, configuration, or data-binding layer/);
  assert.doesNotMatch(routingPrompt, /Every Python file must read/);
  assert.match(formulaRules, /API-declared authority or provenance runtime record/);
  assert.doesNotMatch(formulaRules, /validation_gate_report\.json|def A\(z\)|EMD/);
});

test("Program Execution hands factual results to the sole Computation Review gate", () => {
  const transition = methodText("continueProgramExecutionToComputationReview");
  assert.match(transition, /execution_complete/);
  assert.match(transition, /computation_review/);
  assert.doesNotMatch(transition, /scientific.*passed|journal.*ready/i);
  assert.match(
    orchestratorText,
    /Computation Review is the sole scientific gate for numerical closure, claim support, completeness, and manuscript readiness/,
  );
});

test("Computation Review follows the accepted output contract without legacy filename assumptions", () => {
  const computationReview = methodText("generateApiComputationReviewPayload");
  assert.doesNotMatch(computationReview, /program_step_status\.json/);
  assert.doesNotMatch(computationReview, /program_summary\.json/);
  assert.match(computationReview, /Do not require legacy fixed filenames/);
  assert.match(computationReview, /Do not assume a fixed summary or step-status filename/);
  assert.match(computationReview, /figureAudit/);
  assert.match(computationReview, /visualInspectionLimitations/);
  assert.match(computationReview, /figurePreviewPixelTransport/);
  assert.match(
    computationReview,
    /"attached_as_openai_compatible_image_content"[\s\S]*?: "not_attached"/,
  );
  assert.match(computationReview, /imageAttachments: directFigurePixelsAttached/);
  assert.match(computationReview, /For status=passed use repairRoute=evidence_synthesis/);
  assert.match(computationReview, /active-computation-review-repair-packet/);
  assert.match(computationReview, /active-computation-review-repair-receipt/);
  assert.match(computationReview, /prior-computation-review-json/);
  assert.match(computationReview, /repairLineageAudit/);
  assert.match(computationReview, /repair receipt records what the repair stage intended or left unresolved; it is not proof/);
  assert.doesNotMatch(computationReview, /selectedIdea\.summary|selectedIdea\.firstStep|selectedIdea\.risks/);
  assert.doesNotMatch(computationReview, /programCheck\.scholarlyIssues|programCheck\.scholarlyActions|programCheck\.repairRoute/);
  assert.match(orchestratorText, /requestedRepairRoute === "evidence_synthesis"/);
  assert.match(
    computationReview,
    /buildWorkflowArtifactPack\(\[\s*\.\.\.upstreamArtifactInputs,\s*\.\.\.evidenceInventory\.artifactInputs/,
  );
});

test("Code Generation repair keeps the failed package and API-reviewed execution evidence", () => {
  const preparedInput = functionText("buildPreparedProgramDataPreview");
  assert.match(preparedInput, /code-generation-prior-execution-state/);
  assert.match(preparedInput, /workflow\.computationReview\?\.checkedOutputs/);
  assert.match(preparedInput, /program-file-catalog\.json/);
  assert.match(preparedInput, /Current API-authored program module/);
  assert.match(preparedInput, /required: activeCodeGenerationRepair/);

  const advance = methodText("advanceResearchWorkflow");
  const directRouteStart = advance.indexOf('primaryRepairRoute === "code_generation"');
  const directRouteEnd = advance.indexOf("workflow.programPlanUserFeedbackNotes ??=", directRouteStart);
  assert.ok(directRouteStart >= 0 && directRouteEnd > directRouteStart);
  const directRoute = advance.slice(directRouteStart, directRouteEnd);
  assert.doesNotMatch(directRoute, /workflow\.programs\s*=\s*\[\]/);
  assert.doesNotMatch(directRoute, /workflow\.topProgramId\s*=\s*undefined/);
  assert.doesNotMatch(directRoute, /workflow\.programRun\s*=\s*undefined/);
  assert.doesNotMatch(directRoute, /workflow\.programCheck\s*=\s*undefined/);
  assert.match(directRoute, /Keep the failed package, run state, and mechanical check intact/);

  const backgroundStart = methodText("startBackgroundWorkflowGenerationRun");
  assert.match(backgroundStart, /preservePriorExecutionForCodeRepair/);
  assert.match(
    backgroundStart,
    /hasCanonicalRepairTargetLineage\(workflow,\s*"Code Generation"\)/,
  );
  assert.match(
    backgroundStart,
    /effectiveKind === "program" && !preservePriorExecutionForCodeRepair/,
  );
});

test("a scientific repair round and its API Repair Receipt commit only at accepted-artifact boundaries", () => {
  const gateFailure = methodText("handleApiValidationGateFailure");
  const completionAudit = methodText("getWorkflowCompletionAuditOptions");
  const receiptRequest = methodText("ensureCanonicalRepairReceipt");
  const receiptStateCommit = methodText("applyCanonicalRepairReceiptState");
  const repairPromotion = methodText("prepareCanonicalRepairPromotion");
  const runFinalizer = methodText("finalizeGenerationRunWithWorkflowFiles");
  const manualFinalizer = methodText("finishManualStageArtifact");
  const sourceScopeCleanup = methodText("withCanonicalRepairOperationScopeCleanup");
  const computationReview = methodText("applyManualComputationReview");
  const manuscriptReview = methodText("applyManualManuscriptReviewInner");
  const journalFitReview = methodText("applyManualJournalFitReviewInner");
  const programDataPreparation = methodText("applyProgramDataPreparationWithoutRepairRollback");
  const packetCommit = functionText("commitCanonicalRepairAttemptIfValidationGate");
  const targetCall = functionText("isCanonicalRepairTargetCall");
  assert.doesNotMatch(gateFailure, /recordValidationGateRepair\(workflow,\s*input\.gateId\)/);
  assert.match(gateFailure, /completedRepairRounds \+ 1/);
  assert.match(completionAudit, /stageCanonicalRepairCompletion/);
  assert.doesNotMatch(completionAudit, /artifactCommitAuthorityCheckpointToken/);
  assert.doesNotMatch(receiptRequest, /persistCanonicalRepairReceipt/);
  assert.doesNotMatch(receiptRequest, /storage\.saveSession/);
  assert.doesNotMatch(receiptRequest, /artifactCommitAuthorityCheckpointToken/);
  assert.match(receiptStateCommit, /commitCanonicalRepairAttemptIfValidationGate/);
  assert.match(repairPromotion, /repair-receipt\.json/);
  assert.match(repairPromotion, /repair-packet\.json/);
  assert.match(runFinalizer, /prepareCanonicalRepairPromotion/);
  assert.match(runFinalizer, /promoteValidatedWorkflowFiles/);
  assert.match(manualFinalizer, /prepareCanonicalRepairPromotion/);
  assert.match(manualFinalizer, /promoteAndCommitWorkflowFiles/);
  assert.match(sourceScopeCleanup, /clearStagedCanonicalRepairCompletionsForScope/);
  assert.match(computationReview, /withCanonicalRepairOperationScopeCleanup/);
  assert.match(programDataPreparation, /canonicalRepairOperationScope/);
  assert.match(programDataPreparation, /prepareCanonicalRepairPromotion/);
  assert.match(programDataPreparation, /preparedCanonicalRepair\?\.entries/);
  assert.match(programDataPreparation, /promoteAndCommitWorkflowFiles/);
  for (const sourceReview of [manuscriptReview, journalFitReview]) {
    assert.match(sourceReview, /ensureAcceptedCanonicalRepairSourceReviewCompletion/);
    assert.match(sourceReview, /\.\.\.\(preparedCanonicalRepair\?\.entries \?\? \[\]\)/);
    assert.match(sourceReview, /applyCanonicalRepairReceiptState/);
    assert.match(sourceReview, /closeCanonicalRepairPacket/);
    assert.match(sourceReview, /finalizeCanonicalRepairPacketFile/);
  }
  assert.match(packetCommit, /commitValidationGateRepair/);
  assert.match(packetCommit, /packet\.attempt/);
  assert.match(
    targetCall,
    /target === "research target contract"[\s\S]*?stage === "research contract target definition"/,
  );
});

test("completed local program repairs spend once but caveated continuation never spends an incomplete repair", () => {
  const localProgramRepair = functionText("commitCompletedLocalProgramRepairIfActive");
  const manualProgramExecution = methodText("applyManualBoundedProgramExecutionWithoutRepairRollback");
  const packetClose = methodText("closeCanonicalRepairPacket");
  const pendingDecision = methodText("handlePendingValidationGateDecision");

  assert.match(
    localProgramRepair,
    /normalizeRepairStageLabel\(packet\.targetRoute\) === "program execution"/,
  );
  assert.match(localProgramRepair, /commitCanonicalRepairAttemptIfValidationGate\(workflow,\s*packet\)/);
  assert.match(
    manualProgramExecution,
    /commitCompletedLocalProgramRepairIfActive\(workflow\)/,
  );
  assert.doesNotMatch(
    manualProgramExecution,
    /saveAcceptedManualArtifactWithCanonicalRepair/,
  );
  assert.match(packetClose, /commitCanonicalRepairAttemptIfValidationGate\(session\.workflow,\s*closedPacket\)/);
  assert.match(pendingDecision, /status:\s*"superseded"/);
  assert.doesNotMatch(pendingDecision, /commitCanonicalRepairAttemptIfValidationGate\(/);
});

test("Computation Review evidence hints do not truncate figure text or companion candidates", () => {
  assert.doesNotMatch(computationReviewEvidenceText, /\.slice\(0,\s*24\)/);
  assert.doesNotMatch(computationReviewEvidenceText, /\.slice\(0,\s*4_000\)/);
  assert.match(
    computationReviewEvidenceText,
    /previewTransport: "local_preview_files_available_for_optional_api_attachment"/,
  );
});

test("current code-generation checkpoints have no staged legacy namespace", () => {
  assert.match(
    orchestratorText,
    /const CODE_GENERATION_CHECKPOINT_VERSION = "autophysicist-code-generation-v4"/,
  );
  assert.doesNotMatch(orchestratorText, /autophysicist-staged-code-generation/);
  assert.doesNotMatch(orchestratorText, /code-generation-staged/);
});

test("inherited v3 compatibility: governing documents preserve the project boundaries", () => {
  const governance = `${designCharterText}\n${architectureOverviewText}`.toLowerCase();
  assert.match(governance, /domain-neutral/);
  assert.match(governance, /api-authored/);
  assert.match(governance, /direct-first/);
  assert.match(governance, /independent, monotonic automatic-repair budget/);
  assert.match(governance, /no first-n/);
  assert.match(governance, /external data acquisition/);
  assert.match(governance, /scientific seed/);
  assert.match(governance, /not a closed/);
  assert.match(governance, /must never download or read candidate paper bodies/);
  assert.match(governance, /title, abstract, provider coverage, and retrieval diagnostics only/);
  assert.match(governance, /strongest close-work risks/);
});

test("inherited v3 compatibility: Source authority documents and prompt catalog preserve the JSON-only local-presentation exception", () => {
  assert.match(architectureOverviewText, /explicit source-authority exception/i);
  assert.match(architectureOverviewText, /one JSON-only call apiece/i);
  assert.match(
    architectureOverviewText,
    /Source Digest and Source Formula Ledger are deterministic local views of their accepted JSON/i,
  );
  assert.match(designCharterText, /presentation pipeline itself\s+never calls the scientific API/i);
  assert.match(designCharterText, /infrastructure failure rather than\s+entering an API formatting-repair loop/i);
  assert.doesNotMatch(designCharterText, /Presentation failure never triggers a\s+new scientific API call/i);
  assert.match(designCharterText, /provider-pending receipt is written before each\s+call/i);
  assert.match(designCharterText, /without claiming that every\s+contract defect is merely JSON syntax/i);
  assert.match(clientAppText, /Source JSON contract audit/);
  assert.match(clientAppText, /validation-gate repair budget unchanged/);
  assert.match(workflowPromptCatalogText, /This is one complete-source request even when the mechanical bundle has several chunk markers/);
  assert.match(workflowPromptCatalogText, /Expected ordered source chunk IDs/);
});

test("inherited v3 compatibility: External Data Acquisition preferences remain persisted without rewriting historical sessions", () => {
  assert.match(serverIndexText, /request\.body\.externalDataAcquisitionEnabled/);
  assert.doesNotMatch(serverIndexText, /External Data Acquisition is temporarily locked Off/);
  assert.match(storageText, /session\.externalDataAcquisitionEnabled \?\?= true/);
  assert.doesNotMatch(
    storageText,
    /session\.externalDataAcquisitionEnabled = false;\s*session\.workflow = normalizeWorkflow/,
  );
  assert.match(
    orchestratorText,
    /return Boolean\(session\?\.externalDataAcquisitionEnabled\)/,
  );
  assert.doesNotMatch(orchestratorText, /External Data Acquisition is temporarily locked Off/);
});

test("v4 External Data Acquisition is always available without a UI toggle or rewriting frozen request permissions", () => {
  const policyText = fs.readFileSync(path.join(projectRoot, "shared/workspace-acquisition-policy.mjs"), "utf8");
  const runtimeText = fs.readFileSync(path.resolve("src/v4/originalWorkspaceRuntime.ts"), "utf8");
  const projectsText = fs.readFileSync(path.resolve("src/v4/workspaceProjects.ts"), "utf8");
  assert.doesNotMatch(clientAppText, /External Data Acquisition|handleSetExternalDataAcquisition|updateSessionExternalDataAcquisition/);
  assert.match(clientAppText, /aria-label="Auto Research mode"/);
  assert.match(policyText, /WORKSPACE_ACQUISITION_ENABLED = true/);
  assert.match(policyText, /cannot be turned off.*No request was dispatched and no research record was changed/);
  assert.match(runtimeText, /externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED/);
  assert.match(projectsText, /externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED/);
  assert.match(projectsText, /typeof value\.externalDataAcquisitionEnabled !== "boolean"/, "Historical false values remain valid stored facts.");
  assert.match(runtimeText, /if \(input\.action === "external-data"\) \{\s*if \(input\.enabled !== true\) throw new TypeError\(WORKSPACE_ACQUISITION_FIXED_MESSAGE\);[\s\S]{0,260}return this\.exact\(id, input\.expectedRevision\);/);
  assert.doesNotMatch(runtimeText, /(?:project\??\.|next\.)externalDataAcquisitionEnabled\s*(?:=|\)|\|\||&&)/);
  const policyAt = runtimeText.indexOf("private async policy(session: V4Session)"); assert(policyAt >= 0);
  const policy = runtimeText.slice(policyAt, runtimeText.indexOf("private async transportDisclosure", policyAt));
  assert.match(policy, /if \(session\.activeAttemptId \|\| session\.pendingWorkspaceTool \|\| session\.terminal\) return session/);
  assert.match(policy, /const enabled = WORKSPACE_ACQUISITION_ENABLED/);
  assert.match(policy, /controller\.appendEvidence/);
});

test("new sessions pause Auto Research and enable External Data Acquisition by default", () => {
  assert.match(storageText, /session\.autoResearchEnabled \?\?= false/);
  assert.match(
    storageText,
    /autoResearchEnabled: false,\s*externalDataAcquisitionEnabled: true,\s*workflow: createEmptyWorkflow\(\)/,
  );
  assert.doesNotMatch(
    serverIndexText,
    /parsed\.fileType !== "csv"[\s\S]{0,120}session\.autoResearchEnabled = true/,
  );
  assert.doesNotMatch(
    serverIndexText,
    /latestSession\.autoResearchEnabled = true;\s*latestSession\.workflow\.documentSummary/,
  );
});

test("Literature Survey separates lossless screening evidence from concise API presentation", () => {
  const queryPrompt = functionText("buildLiteratureSurveyQueryPrompt");
  const artifactPrompt = functionText("buildApiAuthoredLiteratureSurveyPrompt");
  const surveyRun = methodText("runWorkflowLiteratureSurvey");

  assert.match(queryPrompt, /sourcePaperIdentity/);
  assert.match(queryPrompt, /sourceCitationKeys/);
  assert.doesNotMatch(queryPrompt, /documentSummary/);
  assert.doesNotMatch(artifactPrompt, /authors:\s*reference\.authors/);
  assert.doesNotMatch(artifactPrompt, /session\.workflow\.documentSummary/);
  assert.match(artifactPrompt, /candidate_references\.json/);
  assert.match(artifactPrompt, /Marginal and excluded records remain complete in artifactJson/);
  assert.match(artifactPrompt, /This is a ceiling, not a quota/);
  assert.match(surveyRun, /prepareLiteratureCandidateBibliography/);
  assert.doesNotMatch(surveyRun, /trimLiteratureReferencesToPolicy/);
  // The four structural clauses moved into one shared collector so the in-transport
  // completeness validator and the post-call acceptance gate cannot drift. The carry-forward
  // limit must stay a ceiling and never a quota: a defect is reported only ABOVE the ceiling,
  // the exact complement of the `<= ceiling` accept clause this contract used to pin here.
  const structuralIssues = functionText("collectLiteratureArtifactStructuralIssues");
  assert.match(surveyRun, /collectLiteratureArtifactStructuralIssues\(\{/);
  assert.match(structuralIssues, /carriedNonSourceCandidateCount > MAX_NON_SOURCE_LITERATURE_REFERENCE_COUNT/);
  assert.doesNotMatch(structuralIssues, /carriedNonSourceCandidateCount < MAX_NON_SOURCE_LITERATURE_REFERENCE_COUNT/);
  assert.match(
    surveyRun,
    /candidateReferences\.filter\(\(reference\) => isSourceOrUploadedLiteratureReference\(reference\)\)/,
  );
  assert.match(surveyRun, /latexPresentationInstructions/);
  assert.doesNotMatch(surveyRun, /workflow\.documentSummary/);
});

test("the source-authority status vocabulary is glossed for every stage that reports it", () => {
  // artifactJson.status=incomplete_source is a hard Literature Survey block, while the
  // mechanical bundle/source-package coverage word is file-assembly transport metadata.
  // Nothing told the API the two vocabularies were different, so a bundle assembly note
  // could be mirrored into status and halt the run. One shared constant, spread into both
  // source-authority builders, so the two cannot drift.
  const digestPrompt = functionText("buildTopicSummaryPrompt");
  const ledgerPrompt = functionText("buildSourceFormulaLedgerPrompt");
  const completeSourceContext = functionText("buildCompleteWorkflowSourceContext");
  const sourcePackageManifest = functionText("buildWorkflowSourcePackageManifest");
  const sourceBundleText = fs.readFileSync(path.resolve("src/utils/sourceBundle.ts"), "utf8");

  assert.match(orchestratorText, /const WORKFLOW_SOURCE_STATUS_VOCABULARY_RULE = \[/);
  assert.match(
    orchestratorText,
    /status=incomplete_source means at least one listed source chunk was NOT reviewed/,
  );
  assert.match(
    orchestratorText,
    /stays in coverage\.unresolvedMaterial with status=complete/,
  );
  assert.match(digestPrompt, /\.\.\.WORKFLOW_SOURCE_STATUS_VOCABULARY_RULE/);
  assert.match(ledgerPrompt, /\.\.\.WORKFLOW_SOURCE_STATUS_VOCABULARY_RULE/);

  // The transport-level coverage word must not collide with the artifact status vocabulary.
  assert.doesNotMatch(sourceBundleText, /BUNDLE COVERAGE STATUS/);
  assert.match(sourceBundleText, /BUNDLE FILE-ASSEMBLY STATUS/);
  assert.match(completeSourceContext, /MECHANICAL SOURCE BUNDLE MANIFEST/);
  assert.match(completeSourceContext, /COMPLETE RESOLVED SOURCE CHUNKS/);
  assert.match(sourcePackageManifest, /coverageStatus: sourcePackage\.coverageStatus/);
  assert.match(sourcePackageManifest, /coverageIssues: sourcePackage\.coverageIssues/);

  // A name ending in RULE is mirrored into the generated audit catalog's shared section.
  assert.match(workflowPromptCatalogText, /WORKFLOW_SOURCE_STATUS_VOCABULARY_RULE/);
});

test("the locator source manifest is pinned to policy v2 and leaves the hash manifest and acceptance gates intact", () => {
  // The in-prompt manifest under policy v2 is a locator projection (no content hashes, the
  // inventory-only asset list printed once per document). The complete hash manifest keeps
  // feeding the persisted source manifest and the digest fingerprint, and the acceptance
  // gates keep reading the untouched package chunks.
  const completeSourceContext = functionText("buildCompleteWorkflowSourceContext");
  const sourcePackageManifest = functionText("buildWorkflowSourcePackageManifest");
  const locatorManifest = functionText("buildWorkflowSourcePackageLocatorManifest");
  const manifestDetail = functionText("resolveWorkflowSourceManifestDetail");
  const locatorChunkTexts = functionText("projectWorkflowSourceChunkTextsForLocatorManifest");
  const fingerprint = functionText("sourceDigestInputFingerprint");
  const sourceExport = methodText("generateAndExportSourceResolutionArtifacts");
  const ledgerExport = methodText("generateAndExportSourceFormulaLedger");
  const backgroundRun = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  const sourceBundleText = fs.readFileSync(path.resolve("src/utils/sourceBundle.ts"), "utf8");

  // Legacy literals and the complete manifest are unchanged.
  assert.match(completeSourceContext, /MECHANICAL SOURCE BUNDLE MANIFEST/);
  assert.match(sourcePackageManifest, /fileSha256: part\.fileSha256/);
  assert.match(sourcePackageManifest, /partSha256: part\.partSha256/);
  assert.match(sourcePackageManifest, /bundle: sourceBundleManifest\(entry\.bundle\)/);
  assert.match(sourceBundleText, /^export function sourceBundleManifest\(/m);
  assert.match(sourceBundleText, /^export function sourceBundleLocatorManifest\(/m);
  // The locator projection carries no hash field at all (its hashNote only says where they live).
  assert.doesNotMatch(locatorManifest, /[sS]ha256:/);
  assert.doesNotMatch(locatorManifest, /part\.(?:file|part)Sha256/);
  assert.match(locatorManifest, /manifestDetail: "locator"/);
  assert.match(locatorManifest, /bundle: sourceBundleLocatorManifest\(entry\.bundle\)/);
  // Mode selection is the pinned policy: v2 -> locator, everything else -> full.
  assert.match(manifestDetail, /resolveSourcePromptPolicyVersion\(sourcePromptPolicyVersion\) === "v2" \? "locator" : "full"/);
  assert.match(completeSourceContext, /options\.manifestDetail === "locator"/);
  assert.match(completeSourceContext, /: sourcePackage\.chunks\.map\(\(chunk\) => chunk\.text\)/);
  // Both prompt call sites resolve the mode from the session's pinned policy.
  assert.match(
    backgroundRun,
    /buildCompleteWorkflowSourceContext\(sourceInputPackage, \{\s*manifestDetail: resolveWorkflowSourceManifestDetail\(\s*latestSession\.workflow\.sourcePromptPolicyVersion,?\s*\),?\s*\}\)/,
  );
  assert.match(
    ledgerExport,
    /buildCompleteWorkflowSourceContext\(sourcePackage, \{\s*manifestDetail: resolveWorkflowSourceManifestDetail\(session\.workflow\.sourcePromptPolicyVersion\),?\s*\}\)/,
  );
  // Persisted manifest and fingerprint stay on the complete hash manifest.
  assert.match(fingerprint, /sourcePackage: buildWorkflowSourcePackageManifest\(sourcePackage\)/);
  assert.doesNotMatch(fingerprint, /LocatorManifest/);
  assert.match(sourceExport, /\.\.\.buildWorkflowSourcePackageManifest\(sourcePackage\)/);
  assert.doesNotMatch(sourceExport, /LocatorManifest/);
  // Inventory projection touches only the header line; part markers and the caution line stay.
  assert.match(locatorChunkTexts, /projectSourceBundleChunkInventoryForLocatorPrompt\(chunk\.text, \{ listedUnderChunkId \}\)/);
  assert.match(sourceBundleText, /const SOURCE_BUNDLE_PART_MARKER = "\\nBEGIN SOURCE FILE PART "/);
  assert.match(sourceBundleText, /Do not claim visual inspection from metadata alone\./);
  // Acceptance gates keep validating against the package chunks, never the prompt text.
  assert.match(ledgerExport, /validateSourceFormulaLedgerAgainstResolvedTexChunks\(\s*artifactJson,\s*sourcePackage\.chunks,?\s*\)/);
});

test("inherited v3 compatibility: the Ledger prompt sends template and candidate projections keyed by templateId only", () => {
  // The join in materializeSourceFormulaLedgerArtifactJson is keyed by templateId and copies
  // every other engine field from the engine rows, so the prompt no longer ships
  // suggestedId/sourceChunkId/index/path transport fields; inline candidates are grouped
  // under their chunk id with context only for repeated bodies inside one chunk.
  const ledgerExport = methodText("generateAndExportSourceFormulaLedger");
  const fidelityText = fs.readFileSync(path.resolve("src/services/sourceFormulaLedgerFidelity.ts"), "utf8");

  assert.match(ledgerExport, /const exactDisplayTemplate = buildSourceFormulaLedgerExactDisplayTemplate\(sourcePackage\.chunks\)/);
  assert.match(ledgerExport, /projectSourceFormulaLedgerExactDisplayTemplateForPrompt\(\s*exactDisplayTemplate,?\s*\)/);
  assert.match(ledgerExport, /groupSourceFormulaLedgerInlineMathCandidatesForPrompt\(\s*inlineMathCandidates,?\s*\)/);
  assert.match(ledgerExport, /JSON\.stringify\(exactDisplayPromptTemplate\)/);
  assert.match(ledgerExport, /JSON\.stringify\(inlineMathPromptCandidateGroups\)/);
  assert.doesNotMatch(ledgerExport, /JSON\.stringify\(exactDisplayTemplate\)/);
  assert.doesNotMatch(ledgerExport, /inlineIndexInChunk: candidate\.inlineIndexInChunk/);
  assert.doesNotMatch(ledgerExport, /sourcePartPath: candidate\.sourcePartPath/);
  // The materialization still receives the complete engine rows.
  assert.match(ledgerExport, /\{ exactDisplayTemplate, inlineMathCandidates \}/);
  assert.match(ledgerExport, /Candidates are grouped under their source chunk id/);
  assert.match(ledgerExport, /Each row carries only templateId, environmentKind, and sourceExactTex/);

  // Projection shape: three display fields; inline entries keep the complete templateId and
  // attach bounded context only when a body repeats within the chunk.
  const displayProjection = fidelityText.slice(
    fidelityText.indexOf("export function projectSourceFormulaLedgerExactDisplayTemplateForPrompt("),
    fidelityText.indexOf("export const SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS"),
  );
  assert.match(displayProjection, /templateId: exactDisplayTemplateId\(row\)/);
  assert.match(displayProjection, /environmentKind: row\.environmentKind/);
  assert.match(displayProjection, /sourceExactTex: row\.sourceExactTex/);
  assert.doesNotMatch(displayProjection, /suggestedId:|sourceChunkId:|displayIndexInChunk:/);
  assert.match(fidelityText, /export const SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS = 40;/);
  const inlineGrouping = fidelityText.slice(
    fidelityText.indexOf("export function groupSourceFormulaLedgerInlineMathCandidatesForPrompt("),
    fidelityText.indexOf("export function extractSourceFormulaLedgerDisplayEnvironments("),
  );
  assert.match(inlineGrouping, /templateId: candidate\.templateId/);
  assert.match(inlineGrouping, /\(groups\[candidate\.sourceChunkId\] \?\?= \[\]\)\.push\(projected\)/);
  assert.match(inlineGrouping, /candidate\.contextBefore\.slice\(-SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS\)/);
  assert.match(inlineGrouping, /candidate\.contextAfter\.slice\(0, SOURCE_FORMULA_LEDGER_INLINE_PROMPT_CONTEXT_CHARS\)/);
  // The join keys stay untouched: templateId lookups on the engine rows, never on prompt fields.
  assert.match(fidelityText, /const candidateById = new Map\(candidates\.map\(\(candidate\) => \[candidate\.templateId, candidate\]\)\)/);
  assert.match(fidelityText, /return compact\(row\.templateId\) \|\| row\.suggestedId;/);
  assert.match(designCharterText, /locator projection/);
});

test("inherited v3 compatibility: the Digest-to-Ledger handoff is orientation-only prompt text and the persisted handoff drops inventories and hashes", () => {
  // P2-1: the Ledger prompt ends with the three accepted Digest orientation sections, copied
  // verbatim and labelled as superseded by the complete-source review; no gate reads them.
  // P2-2: the persisted documentSummary handoff carries chunk/part locators and bundle facts
  // but no per-file inventory and no content hash; the complete hash manifest still feeds
  // the digest fingerprint and the persisted source manifest.
  const orientation = functionText("buildSourceFormulaLedgerDigestOrientationPromptSection");
  const ledgerExport = methodText("generateAndExportSourceFormulaLedger");
  const handoff = functionText("buildSourceDigestDownstreamHandoff");
  const handoffCoverage = functionText("buildSourceDigestHandoffCoverage");
  const handoffBundle = functionText("buildSourceDigestHandoffBundleCoverage");
  const sourcePackageManifest = functionText("buildWorkflowSourcePackageManifest");
  const fingerprint = functionText("sourceDigestInputFingerprint");
  const sourceExport = methodText("generateAndExportSourceResolutionArtifacts");

  // Orientation section: the three digest keys, verbatim, appended last, gate-free.
  assert.match(
    constantText("SOURCE_FORMULA_LEDGER_DIGEST_ORIENTATION_KEYS"),
    /"formulaLedgerPriorities",\s*"dataAndValidationAnchors",\s*"calibrationAndInferenceAudit",?\s*\] as const/,
  );
  assert.match(orientation, /upstream orientation only; your complete-source review supersedes it/);
  assert.match(orientation, /do not manufacture or delete provenance/);
  assert.match(orientation, /sourceConsistencyFindings and in coverage\.unresolvedMaterial/);
  // The prompt states the mechanical consequence the existing Source-ready cross-check enforces
  // (sourceArtifactContracts.collectSourceReadyPrerequisiteIssues), which is unchanged.
  assert.match(
    orientation,
    /The Source-ready cross-check still requires the digest applicability and this ledger's calibrationAndInferenceProvenance to agree/,
  );
  assert.match(orientation, /the Source stage stops instead of advancing/);
  assert.match(orientation, /JSON\.stringify\(orientation, null, 2\)/);
  assert.match(orientation, /if \(!Object\.keys\(orientation\)\.length\) \{\s*return \[\];/);
  assert.match(ledgerExport, /sourceDigestHandoff\?: Record<string, unknown>,/);
  assert.match(
    ledgerExport,
    /JSON\.stringify\(inlineMathPromptCandidateGroups\),\s*\.\.\.buildSourceFormulaLedgerDigestOrientationPromptSection\(sourceDigestHandoff\),\s*\]\.join\("\\n"\);/,
  );
  assert.equal((ledgerExport.match(/sourceDigestHandoff/g) ?? []).length, 2, "declared once, spread once, read by no gate");
  assert.equal(
    (orchestratorText.match(/generateAndExportSourceFormulaLedger\(/g) ?? []).length,
    2,
    "one definition and one call site",
  );
  assert.match(
    orchestratorText,
    /canonicalSourceFormulaLedgerDirectory,\s*sourceDigestEnvelope\.artifactJson,\s*\);/,
  );

  // Persisted handoff: slim coverage projection, both documentSummary producers route through it.
  assert.match(handoff, /sourceBundleCoverage: buildSourceDigestHandoffCoverage\(sourcePackage\)/);
  assert.doesNotMatch(handoff, /buildWorkflowSourcePackageManifest/);
  assert.doesNotMatch(handoffCoverage, /[sS]ha256/);
  assert.match(handoffCoverage, /bundle: buildSourceDigestHandoffBundleCoverage\(entry\.bundle\)/);
  assert.match(handoffBundle, /sourceBundleManifest\(bundle\)/);
  // Allowlist projection (the locator manifest's key list), never a spread of the complete
  // manifest: a hash-bearing top-level field added later cannot leak into the persisted handoff.
  assert.match(handoffBundle, /for \(const key of SOURCE_BUNDLE_LOCATOR_MANIFEST_TOP_LEVEL_KEYS\)/);
  assert.doesNotMatch(handoffBundle, /Object\.entries\(|\.\.\.complete|\.\.\.sourceBundleManifest/);
  assert.doesNotMatch(orchestratorText, /SOURCE_DIGEST_HANDOFF_BUNDLE_INVENTORY_KEYS/);
  assert.equal(
    (orchestratorText.match(/buildSourceDigestDownstreamHandoff\(/g) ?? []).length,
    3,
    "one definition and both documentSummary producers (manual and automatic Source completion)",
  );
  assert.doesNotMatch(orchestratorText, /documentSummary = JSON\.stringify\(/);
  // The complete hash manifest is unchanged and still feeds the fingerprint and the persisted manifest.
  assert.match(sourcePackageManifest, /fileSha256: part\.fileSha256/);
  assert.match(sourcePackageManifest, /bundle: sourceBundleManifest\(entry\.bundle\)/);
  assert.match(fingerprint, /sourcePackage: buildWorkflowSourcePackageManifest\(sourcePackage\)/);
  assert.match(sourceExport, /\.\.\.buildWorkflowSourcePackageManifest\(sourcePackage\)/);
  // documentSummary stays a free-text workflow field, so an existing handoff is preserved as written.
  assert.match(storageText, /documentSummary: normalizeWorkflowFreeText\(next\.documentSummary\)/);
  assert.match(designCharterText, /upstream orientation/);
});

test("inherited v3 compatibility: source calibration and inference provenance stays conditional from intake through publication review", () => {
  const digestPrompt = functionText("buildTopicSummaryPrompt");
  const ledgerPrompt = functionText("buildSourceFormulaLedgerPrompt");
  const exactDisplayTemplate = functionText("buildSourceFormulaLedgerExactDisplayTemplate");
  const ideaPrompt = functionText("buildChairIdeaSeedPrompt");
  const compactIdeaPrompt = functionText("buildChairIdeaSeedCompactPrompt");
  const ledgerExport = methodText("generateAndExportSourceFormulaLedger");
  const manualSourceCompletion = methodText("applyManualSourceDigest");

  assert.match(orchestratorText, /Calibration\/inference provenance fidelity/);
  assert.match(orchestratorText, /source_reported_baseline and extrapolationUse=conditional/);
  assert.match(orchestratorText, /parameterUncertaintyAndCovariance/);
  assert.match(
    orchestratorText,
    /only Source Digest and Source Formula Ledger declare calibrationAndInferenceAudit or calibrationAndInferenceProvenance fields/,
  );
  assert.match(orchestratorText, /Do not add Source-only top-level fields to a downstream schema/);
  assert.match(digestPrompt, /calibrationAndInferenceAudit/);
  assert.match(digestPrompt, /source_reported_baseline_with_conditional_extrapolation/);
  assert.match(digestPrompt, /source-visible fit, calibration, optimization, estimation, inference/);
  assert.match(ledgerPrompt, /calibrationAndInferenceProvenance/);
  assert.match(ledgerPrompt, /derived_from_calibrated_inputs/);
  assert.match(ledgerPrompt, /objectiveFunction/);
  assert.match(ledgerPrompt, /initializationBoundsAndConvergence/);
  assert.match(ledgerPrompt, /calibration-authority:<provenance-id>:<dimension>/);
  // The validator compares the tag byte-for-byte against the chunk-qualified provenance record id,
  // so the prompt must say explicitly that <provenance-id> is the complete id and must not be shortened.
  assert.match(
    ledgerPrompt,
    /<provenance-id> is the complete id of that calibrationAndInferenceProvenance record[^"]*it already includes the source chunk id[^"]*never shorten it/,
  );
  assert.match(ledgerPrompt, /calibration-authority:<chunk-id>:<local-id>:<dimension>/);
  assert.match(
    ledgerExport,
    /every calibration-authority tag must embed that complete record id unchanged: calibration-authority:<chunk-id>:<local-id>:<dimension>/,
  );
  assert.match(ideaPrompt, /\.\.\.WORKFLOW_SOURCE_FIDELITY_RULES/);
  assert.match(compactIdeaPrompt, /\.\.\.WORKFLOW_SOURCE_FIDELITY_RULES/);
  assert.match(exactDisplayTemplate, /extractSourceFormulaLedgerDisplayEnvironments/);
  assert.match(exactDisplayTemplate, /sourceExactTex: display\.body/);
  assert.match(
    ledgerExport,
    /Every API-authored machine id in artifactJson\.parametersAndQuantities, artifactJson\.statementsAndConstraints, artifactJson\.reportedTables/,
  );
  assert.match(ledgerExport, /Local code generates the reverse provenanceIds projection/);
  assert.match(ledgerExport, /materializeSourceFormulaLedgerArtifactJson/);
  assert.match(ledgerExport, /buildSourceFormulaLedgerInlineMathCandidateTemplate/);
  assert.match(ledgerPrompt, /Do not return provenanceIds: local code derives the reverse projection/);
  assert.match(ledgerPrompt, /effectiveExecutableStatus=partial/);
  assert.match(ledgerPrompt, /cells nested without ids/);
  assert.match(manualSourceCompletion, /materializeSourceFormulaLedgerArtifactJson/);
  assert.match(manualSourceCompletion, /requireMaterializedFields: true/);
  assert.match(designCharterText, /source-reported calibration baseline/);
  assert.match(architectureOverviewText, /calibration-and-inference provenance/);
  assert.match(workflowPromptCatalogText, /calibrationAndInferenceProvenance/);
});

test("inherited v3 compatibility: source-authority-only fidelity rules are spread into the Digest and Ledger builders and into no downstream prompt", () => {
  // The six-dimension audit vocabulary and the Source-only schema scope describe fields that only
  // Source Digest and Source Formula Ledger declare. Downstream stages carry the shorter subset so
  // they never receive the vocabulary they are forbidden to add to their own schemas.
  const downstreamRules = constantText("WORKFLOW_SOURCE_FIDELITY_RULES");
  const authorityOnlyRules = constantText("WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES");
  const sourceOnlyVocabulary =
    /objectiveFunction|parameterUncertaintyAndCovariance|calibrationAndInferenceAudit|calibrationAndInferenceProvenance|Source-authority schema scope/;
  const bulletCount = (text: string) => (text.match(/^\s+"- /gm) ?? []).length;

  assert.equal(bulletCount(downstreamRules), 5);
  assert.match(downstreamRules, /"- Source-locator fidelity:/);
  assert.match(downstreamRules, /"- Source-transcription completeness:/);
  assert.match(downstreamRules, /"- Calibration\/inference provenance fidelity:/);
  assert.match(downstreamRules, /"- Calibrated or inferred parameters must remain sourceAuthorityRole=source_reported_baseline/);
  assert.match(downstreamRules, /"- Downstream schema scope:/);
  assert.doesNotMatch(downstreamRules, sourceOnlyVocabulary);

  assert.equal(bulletCount(authorityOnlyRules), 2);
  assert.match(
    authorityOnlyRules,
    /"- Audit every source-visible calibration\/inference group across exactly these authority dimensions: objectiveFunction, dataSelectionAndRange, weightingAndErrorModel, optimizerAndHyperparameters, initializationBoundsAndConvergence, and parameterUncertaintyAndCovariance\./,
  );
  assert.match(authorityOnlyRules, /"- Source-authority schema scope: only Source Digest and Source Formula Ledger declare/);

  // Exactly the two source-authority builders spread the authority-only rules, directly after the
  // downstream subset.
  const sourceAuthorityBuilders = ["buildTopicSummaryPrompt", "buildSourceFormulaLedgerPrompt"];
  for (const name of sourceAuthorityBuilders) {
    assert.match(
      functionText(name),
      /\.\.\.WORKFLOW_SOURCE_FIDELITY_RULES,\s*\.\.\.WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES,/,
      name,
    );
  }
  assert.equal(
    (orchestratorText.match(/\.\.\.WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES/g) ?? []).length,
    sourceAuthorityBuilders.length,
  );

  // Every downstream spread site keeps the subset and gains nothing Source-only.
  const downstreamFunctions = [
    "buildDerivationGroundingRequirements",
    "buildChairIdeaSeedPrompt",
    "buildChairIdeaSeedCompactPrompt",
  ];
  const downstreamMethods = [
    "generateApiDerivationReviewPayload",
    "generateApiManuscriptDraftPayload",
    "generateApiManuscriptReviewPayload",
    "generateApiJournalFitReviewPayload",
    "generateApiResearchTargetContractMarkdown",
    "generateApiClaimEvidenceContract",
    "generateApiDataNeedCheckArtifact",
    "generateApiDataIntakeValidationArtifact",
    "generateApiDataAutoAcquisitionArtifact",
    "generateApiDataContractArtifact",
  ];
  const downstreamTexts = [
    ...downstreamFunctions.map((name) => [name, functionText(name)] as const),
    ...downstreamMethods.map((name) => [name, methodText(name)] as const),
  ];
  for (const [name, text] of downstreamTexts) {
    assert.match(text, /\.\.\.WORKFLOW_SOURCE_FIDELITY_RULES,/, name);
    assert.doesNotMatch(text, /WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES/, name);
    assert.doesNotMatch(text, sourceOnlyVocabulary, name);
  }
  assert.equal(
    (orchestratorText.match(/\.\.\.WORKFLOW_SOURCE_FIDELITY_RULES,/g) ?? []).length,
    downstreamTexts.length + sourceAuthorityBuilders.length,
  );

  // Both constants end in RULES, so the generated audit catalog mirrors both in its shared section.
  assert.match(workflowPromptCatalogText, /\[\d+\] WORKFLOW_SOURCE_FIDELITY_RULES\n/);
  assert.match(workflowPromptCatalogText, /\[\d+\] WORKFLOW_SOURCE_AUTHORITY_ONLY_FIDELITY_RULES\n/);
  assert.match(designCharterText, /source-authority-only fidelity rules/);

  // A stale catalog fails the server check script, not only the root check.
  const serverPackageJson = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  assert.match(serverPackageJson.scripts.check, /tsc -p tsconfig\.json --noEmit && npm --prefix \.\. run check:prompts/);
  const rootPackageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  assert.equal(rootPackageJson.scripts["check:prompts"], "node tools/export-workflow-prompts.mjs --check");
});

test("a repeated literature scan round is told what the earlier rounds already spent", () => {
  // Round 2 was byte-identical to round 1 because the builder received no round information
  // at all, so it re-issued the same queries against the same pool. The prior-round block is
  // additive: with priorRoundIndex 0 the rendered prompt is unchanged.
  const queryPrompt = functionText("buildLiteratureSurveyQueryPrompt");
  const surveyRun = methodText("runWorkflowLiteratureSurvey");
  const poolReader = functionText("readPersistedLiteratureCandidatePool");

  assert.match(queryPrompt, /priorRoundIndex: number = 0/);
  assert.match(queryPrompt, /alreadyExecutedQueries: string\[\] = \[\]/);
  assert.match(queryPrompt, /PREVIOUSLY ATTEMPTED QUERIES/);
  assert.match(queryPrompt, /\.\.\.\(priorRoundIndex > 0/);
  assert.doesNotMatch(queryPrompt, /documentSummary/);

  // The persisted candidate artifact is the only lossless record of the previous round's
  // queries and pool; workflow state keeps neither across a selection commit or a retry.
  assert.match(poolReader, /autophysicist-literature-candidates-v1/);
  assert.match(surveyRun, /readPersistedLiteratureCandidatePool/);
  assert.match(surveyRun, /persistedCandidatePool\.executedQueries/);
  assert.match(surveyRun, /persistedPoolCandidates/);
  assert.match(surveyRun, /surveyRound: reportedSurveyRound \+ 1/);
  assert.match(surveyRun, /queryHistory: cumulativeQueryHistory/);
  assert.match(poolReader, /record\.queryHistory/);
  // The budget counter itself must keep its current semantics.
  assert.match(surveyRun, /workflow\.literatureSurveyRound = \(workflow\.literatureSurveyRound \?\? 0\) \+ 1;/);
});

test("the degraded-artifact directive only rides calls whose schema can record degradation", () => {
  // The audit-options object is built once per stage and spread into every model call of
  // that stage, including helpers whose entire schema is a bare list with no status or
  // limitations field. Such a call cannot honour the directive; it is held for the stage's
  // next artifact-contract call rather than wasted.
  const exporterText = fs.readFileSync(
    path.join(projectRoot, "tools/export-workflow-prompts.mjs"),
    "utf8",
  );
  const transport = orchestratorText.slice(
    orchestratorText.indexOf("auditOptions?.degradedArtifactDirective) {"),
  ).slice(0, 500);

  assert.match(
    orchestratorText,
    /isWorkflowArtifactContractRequest\(messages\) &&\s*\n\s*auditOptions\?\.degradedArtifactDirective\) \{/,
    "the directive must be gated on an artifact-contract request",
  );
  assert.match(transport, /content: auditOptions\.degradedArtifactDirective/);

  // Degradation must not be read as permission to emit an empty required structure.
  const directive = functionText("buildDegradedArtifactDirective");
  assert.match(directive, /Degradation does not relax this stage's structural gates/);
  assert.match(directive, /citationPlan must carry at least one API-authored bucket/);
  assert.ok(
    directive.indexOf("Degradation does not relax") <
      directive.indexOf("do not fabricate data, evidence, results, or passing verdicts"),
    "the fabrication ban must remain the final constraint",
  );

  // The single most consequential system-message directive must be visible in the catalog.
  assert.match(exporterText, /name === "buildDegradedArtifactDirective"/);
  assert.match(workflowPromptCatalogText, /buildDegradedArtifactDirective/);
});

test("citation-plan and open-question defects are reported in one batch, not one per rerun", () => {
  const collector = functionText("collectLiteratureCitationPlanStructuralIssues");
  const asserter = functionText("assertLiteratureCitationPlanStructuralIntegrity");
  const surveyRun = methodText("runWorkflowLiteratureSurvey");
  const fidelity = functionText("collectLiteratureOpenQuestionLatexFidelityIssues");

  // The per-bucket checks accumulate; only the wrapper throws, carrying the complete list.
  assert.doesNotMatch(collector, /throw new Error/);
  assert.match(collector, /allowedBibliographyKeys/);
  assert.match(asserter, /allowedBibliographyKeys/);
  assert.match(asserter, /attachWorkflowDiagnosticIssues\(new Error\(issues\[0\]!\), issues\)/);

  // The citation-plan map no longer aborts on the first offending bucket.
  assert.match(surveyRun, /const citationPlanIssues: string\[\] = \[\]/);
  assert.match(surveyRun, /unselectedCandidateNumbers\.length/);
  assert.match(surveyRun, /were not selected into references\.bib/);
  assert.doesNotMatch(
    surveyRun,
    /unselectedCandidateNumbers\.length\) \{\s*\n\s*throw new Error/,
  );

  // A defective candidate-number syntax reports itself and keeps inspecting the same label.
  assert.match(fidelity, /unparseableFragments/);
  assert.doesNotMatch(
    fidelity,
    /use an explicit candidate\(s\) or ref\(s\) number list\.`,\s*\n\s*\);\s*\n\s*continue;/,
  );
});

test("inherited v3 compatibility: a rejected Literature Survey artifact is reported before the citation plan it emptied", () => {
  const surveyRun = methodText("runWorkflowLiteratureSurvey");
  const artifactGuard = surveyRun.indexOf(
    'new Error("Literature Survey did not return a complete API-authored JSON/LaTeX artifact.")',
  );
  const citationPlanBatchThrow = surveyRun.indexOf("throw attachWorkflowDiagnosticIssues(new Error(citationPlanIssues[0]!)");
  const citationPlanAssert = surveyRun.indexOf("assertLiteratureCitationPlanStructuralIntegrity(");
  assert.ok(artifactGuard > 0 && citationPlanBatchThrow > 0 && citationPlanAssert > 0);
  assert.ok(
    artifactGuard < citationPlanBatchThrow && artifactGuard < citationPlanAssert,
    "with no accepted artifact the citation plan is empty as a consequence; reporting the plan first sends the operator to fix something that was never the problem",
  );

  // The defect list must reach the API too, not only the operator: the in-transport
  // completeness validator is what tells the model which candidateNumber it missed.
  assert.match(surveyRun, /artifactJsonValidationId: `literature-survey-structural-v2-/);
  assert.match(surveyRun, /validateArtifactJson: \(artifactJson\) => \{/);
  // The mechanical inventory facts are materialized inside the split transport before the
  // validator runs, on the initial artifact and on the repaired one alike; the repair echo is
  // the API's own pre-materialization artifact; and the projection authors no classification
  // of its own - a non-source label can only be the API's assessment copied verbatim.
  assert.match(
    surveyRun,
    /materializeArtifactJson: \(artifactJson\) =>\s*materializeLiteratureSurveyInventoryArtifact\(artifactJson, candidateReferences\),/,
  );
  const dualTransport = functionText("completeSplitWorkflowDualArtifact");
  assert.equal(
    (dualTransport.match(/materializeParsedArtifactJson\(apiAuthoredArtifactJson\)/g) ?? []).length,
    2,
    "materialization runs on the initial JSON-phase artifact and again on the repaired one",
  );
  assert.ok(
    dualTransport.indexOf("materializeParsedArtifactJson(apiAuthoredArtifactJson)") <
      dualTransport.indexOf("validateArtifactJson?.(artifactJson)"),
    "materialization must precede validation so the validator judges the accepted artifact",
  );
  assert.match(dualTransport, /JSON\.stringify\(apiAuthoredArtifactJson, null, 2\)/);
  assert.doesNotMatch(dualTransport, /JSON\.stringify\(artifactJson, null, 2\),\s*\n\s*\]\.join\("\\n"\);\s*\n\s*jsonCompletion = await completeWithTimeout/);
  // The materialization audit sidecar is computed after the last repair and before the
  // LaTeX normalization (so it describes the accepted artifact, not its rendering form),
  // is written only when a value changed, and is never placed on the artifact or the
  // accepted-artifact record.
  const diffRecordIndex = dualTransport.indexOf(
    "buildArtifactJsonMaterializationDiffRecord(stageLabel, apiAuthoredArtifactJson, artifactJson)",
  );
  assert.ok(diffRecordIndex >= 0, "the dual transport builds the materialization diff record");
  assert.ok(
    dualTransport.lastIndexOf("materializeParsedArtifactJson(apiAuthoredArtifactJson)") < diffRecordIndex &&
      dualTransport.lastIndexOf("validateArtifactJson?.(artifactJson)") < diffRecordIndex,
    "the diff is computed after materialization and validation of the accepted artifact",
  );
  assert.ok(
    diffRecordIndex < dualTransport.indexOf("auditOptions.normalizeArtifactJsonForLatex(artifactJson)"),
    "the diff is computed before the LaTeX normalization",
  );
  assert.match(
    dualTransport,
    /if \(materializationDiffRecord\) \{\s*await fs\.writeFile\(\s*path\.join\(dualAuditDirectory, "materialization-diff\.json"\)/,
  );
  const acceptedRecordWrite = dualTransport.slice(
    dualTransport.indexOf('"accepted-artifact-json.json"'),
    dualTransport.indexOf('"dual-artifact-binding.json"'),
  );
  assert.ok(acceptedRecordWrite.length > 0, "the accepted-artifact record write precedes the binding write");
  assert.doesNotMatch(acceptedRecordWrite, /materializationDiff/);
  assert.doesNotMatch(dualTransport, /artifactJson\.materializationDiff/);
  const inventoryMaterialization = functionText("materializeLiteratureSurveyInventoryArtifact");
  assert.match(inventoryMaterialization, /isSourceOrUploadedLiteratureReference\(/);
  assert.match(inventoryMaterialization, /"preserved_source_context"/);
  assert.doesNotMatch(inventoryMaterialization, /"(?:core|supporting|marginal|excluded)"/);
  assert.match(inventoryMaterialization, /structuredClone\(artifactRecord\)/);
  assert.match(designCharterText, /Inventory metadata is engine projection; classification is API-authored/);
  // The gate and the validator must read one shared extraction so they cannot drift; only the
  // post-call gate may judge the LaTeX clause, which the JSON phase cannot see.
  assert.equal(
    (surveyRun.match(/readLiteratureArtifactStructuralFacts\(/g) ?? []).length,
    2,
    "both the in-transport validator and the post-call gate must read the same facts",
  );
  assert.match(surveyRun, /reportLatexLength: undefined,/);
  assert.match(surveyRun, /reportLatexLength: reportLatex\.length,/);

  // v2: the citation-plan staging and minimum-count clauses are projected into the same
  // in-transport validator (one JSON repair round instead of a whole-stage rerun), while the
  // post-call citation-plan path stays in place as the acceptance authority.
  assert.match(surveyRun, /\.\.\.collectLiteratureCitationPlanIssues\(artifactJson, candidateReferences\),/);
  assert.equal(
    (surveyRun.match(/collectLiteratureCitationPlanIssues\(/g) ?? []).length,
    1,
    "the projection is read once, inside validateArtifactJson; the post-call gate keeps its own inline clauses",
  );
  assert.match(surveyRun, /const stagedCandidateNumberSet = new Set\(/);
  assert.match(surveyRun, /declaredMinimumCitationCount > referencesForEntry\.length/);
  const projection = functionText("collectLiteratureCitationPlanIssues");
  // The projection may never be stricter than the gate: it counts the pre-enrichment bucket
  // and must not consult the enriched bibliography or return early per bucket.
  assert.doesNotMatch(projection, /enrichedReferenceByIdentity/);
  assert.doesNotMatch(projection, /return undefined/);
  assert.match(projection, /isPlaceholderLiteratureReference\(/);
  assert.match(projection, /were not selected into references\.bib/);
  // Same staged set, derived the same way, in both places: source/uploaded candidates plus the
  // carried-forward numbers. If the gate ever switches its staged derivation (say, to the
  // referenceAssessments records) the projection must move with it or it becomes stricter.
  const stagedDerivation = /isSourceOrUploadedLiteratureReference\(reference\) \|\|\s+selectedCandidateNumberSet\.has\(index \+ 1\)/;
  assert.match(surveyRun, stagedDerivation);
  assert.match(projection, stagedDerivation);
  // The gate filters placeholders BEFORE the enrichment lookup, so its bucket count can only be
  // smaller than or equal to the projection's pre-enrichment placeholder-filtered count.
  const placeholderFilterAt = surveyRun.indexOf(
    ".filter((reference) => !isPlaceholderLiteratureReference(reference))",
  );
  const enrichmentLookupAt = surveyRun.indexOf("enrichedReferenceByIdentity.get(");
  assert.ok(placeholderFilterAt >= 0 && enrichmentLookupAt >= 0);
  assert.ok(
    placeholderFilterAt < enrichmentLookupAt,
    "placeholder filtering must precede enrichment so the post-call bound never exceeds the projection bound",
  );
});

test("a Literature Survey that aborts is counted on the persisted session, never on its clone", () => {
  const surveyRun = methodText("runWorkflowLiteratureSurvey");
  const backgroundRun = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  const selectedIdeaLiterature = methodText("transitionToSelectedIdeaLiteratureWorkflow");
  const literatureJunction = methodText("continueFromLiteratureToIdeaWorkflow");

  // The survey body assembles a structuredClone that is merged only in its own commit
  // callback, so a throw discards every write it made. The counter therefore cannot be
  // incremented there; the survey may only clear it on an accepted commit.
  assert.doesNotMatch(surveyRun, /literatureSurveyAbortCount\s*=\s*\(/);
  assert.match(surveyRun, /workflowToCommit\.literatureSurveyAbortCount = 0;/);

  // The generation-run failure handler holds the reloaded persisted session.
  assert.match(
    backgroundRun,
    /if \(kind === "literature" && !transientProviderIssue && !isStopLikeWorkflowError\(failureError\)\) \{\s*\n\s*latestSession\.workflow\.literatureSurveyAbortCount =/,
  );

  // Both relaunch junctions must consult the fuse. The selected-idea route resets the survey
  // budget on every lap, so reading the fuse after those resets would restore the loop.
  assert.match(literatureJunction, /surveyAbortCount > MAX_LITERATURE_SURVEY_ABORT_AUTO_ROUNDS/);
  assert.ok(
    selectedIdeaLiterature.indexOf("literatureSurveyAbortCount ?? 0) > MAX_LITERATURE_SURVEY_ABORT_AUTO_ROUNDS") <
      selectedIdeaLiterature.indexOf("workflow.literatureSurveyRound = 0;"),
    "the selected-idea route must read the abort fuse before it restarts the survey budget",
  );
});

test("the abort fuse is cleared only where it cannot disarm itself", () => {
  const selectedIdeaLiterature = methodText("transitionToSelectedIdeaLiteratureWorkflow");
  const literatureJunction = methodText("continueFromLiteratureToIdeaWorkflow");

  // The selected-idea junction is re-entered by the resume path after every abort. An
  // unconditional reset there would clear the fuse on the same lap it is meant to arm, and
  // the counter would oscillate below its cap forever. The reset must therefore be scoped
  // to a genuinely different idea. Ordering alone does not encode this: the broken version
  // read the fuse first too, then reset it regardless.
  assert.doesNotMatch(
    selectedIdeaLiterature,
    /\n\s*workflow\.literatureSurveyAbortCount = 0;\n\s*workflow\.stage = "idea_selected";\n\s*const message/,
    "the selected-idea junction must not reset the abort fuse unconditionally on entry",
  );
  assert.match(
    selectedIdeaLiterature,
    /if \(workflow\.literatureSurveyAbortIdeaId !== selectedIdea\.id\) \{\s*\n\s*workflow\.literatureSurveyAbortCount = 0;\s*\n\s*workflow\.literatureSurveyAbortIdeaId = selectedIdea\.id;/,
    "the selected-idea reset must be scoped to a different idea than the one being counted",
  );

  // Both forward routes must clear the spent fuse. A repair route that keeps the same
  // selected idea re-enters this junction with the completion flag cleared; a counter left
  // at its cap would skip that survey with zero attempts while claiming attempts were made.
  const selectedIdeaForward = selectedIdeaLiterature.slice(
    selectedIdeaLiterature.indexOf("literatureSurveyAbortCount ?? 0) > MAX_LITERATURE_SURVEY_ABORT_AUTO_ROUNDS"),
    selectedIdeaLiterature.indexOf("workflow.literatureSurveyMode = \"selected_idea\";"),
  );
  assert.match(
    selectedIdeaForward,
    /workflow\.literatureSurveyAbortCount = 0;/,
    "the selected-idea forward route must clear the spent abort fuse before advancing",
  );
  assert.match(
    selectedIdeaForward,
    /workflow\.literatureSurveyAbortIdeaId = undefined;/,
    "the selected-idea forward route must release the idea the spent fuse was scoped to",
  );

  assert.match(
    literatureJunction,
    /workflow\.literatureSurveyAbortCount = 0;\s*\n\s*return continueToNextStage\(\);/,
    "the background forward route must clear the spent abort fuse before advancing",
  );
  assert.ok(
    literatureJunction.indexOf("surveyAbortCount > MAX_LITERATURE_SURVEY_ABORT_AUTO_ROUNDS") <
      literatureJunction.indexOf("workflow.literatureSurveyAbortCount = 0;"),
    "the background clear must sit inside the fuse's own forward route, not before the gate",
  );
});

test("an operator rerun restarts the survey round budget but never the abort fuse", () => {
  // Charter counting rules: rerunning never resets a counter. The rerun branch wipes the
  // superseded survey artifacts and restarts the ROUND budget (which is what lets the
  // relaunch start at all), but the abort fuse rides through - a rerun that succeeds
  // re-arms it at commit time, and one that aborts again lands on the bounded forward
  // route instead of back at this checkpoint. The weak-model drill showed the old reset
  // made the abort cap unreachable through the rerun path.
  const retryStage = methodText("retryWorkflowStage");
  const literatureBranch = retryStage.slice(
    retryStage.indexOf('stage === "literature_confirmation"'),
    retryStage.indexOf('stage === "idea_generation_confirmation"'),
  );
  assert.ok(literatureBranch.length > 0, "the literature rerun branch must exist");
  assert.match(literatureBranch, /literatureSurveyRound = 0;/);
  assert.match(literatureBranch, /literatureNoGrowthCount = 0;/);
  assert.doesNotMatch(
    literatureBranch,
    /literatureSurveyAbortCount\s*=/,
    "rerunning never resets a counter: the abort fuse must survive the operator rerun",
  );
});

test("the degraded-artifact directive rides every artifact-contract call, not only dual-artifact ones", () => {
  // The idea board embeds its dual-output schema without WORKFLOW_DUAL_ARTIFACT_RULE, and
  // an injection gate keyed on the rule alone silently made its "degraded attempt" a
  // byte-identical full-strength request - observed live in the weak-model drill. The gate
  // must use the artifact-contract marker set, while the split-transport decision stays on
  // the dual-artifact rule alone.
  assert.match(
    orchestratorText,
    /isWorkflowArtifactContractRequest\(messages\) &&\s*\n\s*auditOptions\?\.degradedArtifactDirective/,
    "the directive injection gate must accept every artifact-contract call",
  );
  const markersStart = orchestratorText.indexOf("const WORKFLOW_ARTIFACT_CONTRACT_MARKERS");
  const markersEnd = orchestratorText.indexOf("function isWorkflowArtifactContractRequest");
  assert.ok(markersStart > 0 && markersEnd > markersStart, "the marker set must exist");
  const markersBlock = orchestratorText.slice(markersStart, markersEnd);
  for (const marker of [
    "WORKFLOW_DUAL_ARTIFACT_RULE",
    "WORKFLOW_IDEA_DUAL_OUTPUT_SCHEMA",
    "WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA",
    "WORKFLOW_DERIVATION_DUAL_OUTPUT_SCHEMA",
  ]) {
    assert.ok(markersBlock.includes(marker), `${marker} must be an artifact-contract marker`);
  }
  assert.match(
    orchestratorText,
    /isWorkflowDualArtifactRequest\(effectiveMessages\) && !auditOptions\?\.dualArtifactPhase/,
    "split transport is a separate decision and must stay keyed on the dual-artifact rule",
  );
  // The marker only covers the idea stage because its prompts actually embed the schema
  // constant; if the prompts stop embedding it, the directive silently stops riding again.
  const ideaSchemaEmbeds =
    (orchestratorText.match(/`Schema: \$\{WORKFLOW_IDEA_DUAL_OUTPUT_SCHEMA\}`/g) ?? []).length;
  assert.ok(
    ideaSchemaEmbeds >= 3,
    "the idea seed, compact, and repair prompts must embed the idea dual-output schema",
  );
});

test("the absolute program-generation backstop counts every launch and only the launcher counts", () => {
  // The backstop's cap is consumed at the program transition, but no code ever incremented
  // the counter - in this codebase or its predecessor - so the cap could never trip and the
  // operator-facing "absolute cap N/M" budget read 0 forever. The launcher is the single
  // increment site so a new program entry point cannot forget it.
  const launcher = methodText("startBackgroundWorkflowGenerationRun");
  assert.match(
    launcher,
    /programExecutionAttemptsTotal =\s*\n\s*\(session\.workflow\.programExecutionAttemptsTotal \?\? 0\) \+ 1;/,
    "the launcher must count every program launch attempt",
  );
  const increments = orchestratorText.match(/programExecutionAttemptsTotal \?\? 0\) \+ 1/g) ?? [];
  assert.equal(increments.length, 1, "the launcher must be the only increment site");

  // The persistence merge is monotonic within an epoch, so a reset that does not advance
  // the epoch is erased on the very next save. Every reset site must advance it in the
  // same write; the launcher's increment must not.
  const resetCount = (orchestratorText.match(/programExecutionAttemptsTotal = 0;/g) ?? []).length;
  const epochAdvances = (orchestratorText.match(/programExecutionEpoch \?\? 0\) \+ 1;/g) ?? []).length;
  assert.ok(resetCount > 0, "the reset sites must exist");
  assert.equal(
    epochAdvances,
    resetCount,
    "every attempt-counter reset must advance the epoch token in the same write",
  );
  assert.ok(
    /programExecutionAttemptsTotal = 0;\n\s*(session\.)?workflow\.programExecutionEpoch = \(/.test(orchestratorText),
    "the epoch advance must sit directly beside its reset",
  );
  assert.doesNotMatch(
    launcher.slice(launcher.indexOf("programExecutionAttemptsTotal")).slice(0, 200),
    /programExecutionEpoch/,
    "a launch is not an epoch boundary: the launcher must not advance the epoch",
  );
});

test("routed novelty repairs preserve the selected Research Contract and use polite retrieval", () => {
  const repairRoute = methodText("executeStructuredValidationRepairRoute");
  const arxivPageRetrieval = functionText("fetchArxivReferencePageWithDiagnostics");
  const arxivRetrieval = functionText("fetchArxivReferencesWithDiagnostics");
  const arxivHtmlFallback = functionText("fetchArxivSearchHtmlPageWithDiagnostics");
  const portableArxivQuery = functionText("compilePortableArxivSearchQuery");
  const generationFailureStage = methodText("getGenerationRunFailureStageForSession");
  const validationGateDecision = methodText("handlePendingValidationGateDecision");
  const resolveValidationGateDecision = functionText("markValidationGateDecisionResolved");

  assert.match(repairRoute, /routeStage === "idea_check_confirmation"/);
  assert.match(repairRoute, /researchTargetNoveltyCheckRequired = true/);
  assert.match(repairRoute, /targetedNoveltyRepairIdeaId/);
  assert.doesNotMatch(
    repairRoute,
    /routeStage === "idea_check_confirmation"[\s\S]{0,900}selectedIdeaId = undefined/,
  );

  assert.match(arxivPageRetrieval, /awaitArxivRequestTurn/);
  assert.match(arxivPageRetrieval, /ARXIV_FETCH_MAX_ATTEMPTS/);
  assert.match(arxivPageRetrieval, /retry-after/);
  assert.match(arxivPageRetrieval, /isRetryableArxivHttpStatus/);
  assert.match(arxivPageRetrieval, /computeArxivRetryDelayMs/);
  assert.match(arxivPageRetrieval, /waitForAbortableDelay/);
  assert.match(
    arxivPageRetrieval,
    /catch \(error\)[\s\S]*attempt < ARXIV_FETCH_MAX_ATTEMPTS[\s\S]*waitForAbortableDelay\(retryDelayMs, signal\)[\s\S]*continue;/,
  );
  assert.match(arxivPageRetrieval, /ARXIV_REQUEST_USER_AGENT/);
  assert.match(arxivPageRetrieval, /compilePortableArxivSearchQuery/);
  assert.match(arxivPageRetrieval, /fetchArxivSearchHtmlPageWithDiagnostics/);
  assert.doesNotMatch(arxivPageRetrieval, /setTimeout/);
  assert.match(orchestratorText, /const ARXIV_FETCH_MAX_ATTEMPTS = 3;/);
  assert.match(arxivHtmlFallback, /attempt <= ARXIV_FETCH_MAX_ATTEMPTS/);
  assert.match(arxivHtmlFallback, /isRetryableArxivHttpStatus/);
  assert.match(arxivHtmlFallback, /computeArxivRetryDelayMs/);
  assert.match(arxivHtmlFallback, /waitForAbortableDelay/);
  assert.match(
    arxivHtmlFallback,
    /catch \(error\)[\s\S]*attempt < ARXIV_FETCH_MAX_ATTEMPTS[\s\S]*waitForAbortableDelay\(retryDelayMs, signal\)[\s\S]*continue;/,
  );
  assert.match(arxivHtmlFallback, /precedingAtomAttemptCount/);
  assert.match(arxivHtmlFallback, /retryDelaysMs/);
  assert.match(arxivHtmlFallback, /ARXIV_HTML_REQUEST_POLICY/);
  assert.doesNotMatch(arxivHtmlFallback, /setTimeout/);
  assert.match(portableArxivQuery, /\.join\(" AND "\)/);
  assert.doesNotMatch(portableArxivQuery, /slice\(0,/);
  assert.match(arxivRetrieval, /while \(true\)/);
  assert.match(arxivRetrieval, /reported_total_reached/);
  assert.match(arxivRetrieval, /provider_exhausted/);
  assert.match(arxivRetrieval, /retrievalComplete: true/);
  assert.match(arxivRetrieval, /requestPolicy = page\.execution\.requestPolicy/);
  assert.match(arxivRetrieval, /transportNotices\.add/);
  assert.match(validationGateDecision, /completedTargetRepair/);
  assert.match(validationGateDecision, /activeRepairPacket\?\.status === "receipt_recorded"/);
  assert.match(validationGateDecision, /markValidationGateDecisionResolved/);
  assert.match(resolveValidationGateDecision, /pendingValidationGateDecision = undefined/);
  assert.match(validationGateDecision, /sourceGateStage === "computation_review"/);
  assert.match(validationGateDecision, /generateApiComputationReviewPayload\(session, chairAi\)/);
  assert.match(validationGateDecision, /applyManualComputationReview\(session, payload\)/);
  assert.match(validationGateDecision, /retryWorkflowStage\(session, models, chairAiModelId\)/);
  // A dispatch or completed failed review is not a passing source verdict.
  // Behavioral coverage for pending/running/failed rechecks lives in
  // fullWorkflowRepairAudit.test.ts; never reinstate unconditional closure here.
  assert.doesNotMatch(validationGateDecision, /closeCanonicalRepairPacket\(revalidated, decision\.gateId\)/);
  assert.match(
    generationFailureStage,
    /case "idea_check":[\s\S]*researchTargetNoveltyCheckRequired[\s\S]*return "idea_selected"/,
  );
});

test("Idea Generation keeps complete evidence on demand without recursive authorities or forced gap quotas", () => {
  const ideaPrompt = functionText("buildChairIdeaSeedPrompt");
  const compactIdeaPrompt = functionText("buildChairIdeaSeedCompactPrompt");
  const ideaContext = methodText("buildIdeaGenerationPromptContext");

  for (const prompt of [ideaPrompt, compactIdeaPrompt]) {
    assert.match(prompt, /physics theory and phenomenology/);
    assert.doesNotMatch(prompt, /at least TWO ideas/);
    assert.match(prompt, /distinct journal-level project/);
  }
  assert.match(ideaPrompt, /Do not force weak candidates merely to satisfy a count/);

  for (const retainedArtifact of [
    "complete-original-source-package",
    "source-manifest-json",
    "literature-survey-json",
    "candidate-literature-references-json",
  ]) {
    assert.match(ideaContext, new RegExp(retainedArtifact));
  }
  for (const recursiveArtifact of [
    "source-digest-json",
    "source-formula-ledger-json",
    "source-bibliography-bib",
    "source-citation-keys-json",
    "literature-bibliography-bib",
    "selected-literature-references-json",
  ]) {
    assert.doesNotMatch(ideaContext, new RegExp(recursiveArtifact));
  }
});

test("Idea Generation commits one strict five-candidate comparison board without filler", () => {
  const ideaPrompt = functionText("buildChairIdeaSeedPrompt");
  const compactIdeaPrompt = functionText("buildChairIdeaSeedCompactPrompt");
  const countValidation = functionText("validateIdeaGenerationCandidateCount");
  const ideaReportValidation = functionText("validateIdeaReportArtifactJson");

  assert.match(orchestratorText, /export const IDEA_GENERATION_CANDIDATE_COUNT = 5/);
  for (const prompt of [ideaPrompt, compactIdeaPrompt]) {
    assert.match(prompt, /Return exactly \$\{IDEA_GENERATION_CANDIDATE_COUNT\}/);
    assert.match(prompt, /scientifically distinct/);
    assert.match(prompt, /near-duplicates/);
  }
  assert.match(countValidation, /ideas\.length !== IDEA_GENERATION_CANDIDATE_COUNT/);
  assert.match(countValidation, /must contain exactly/);
  assert.match(ideaReportValidation, /validateIdeaGenerationCandidateCount/);
  assert.doesNotMatch(clientAppText, /(?:regenerate|redo|refresh) top 3/i);
  assert.doesNotMatch(clientAppText, /(?:重新生成|重排)top 3|重新生成前三/i);
});

test("Idea Generation forbids full-text novelty decisions while preserving later exact-evidence acquisition", () => {
  const ideaPrompt = functionText("buildChairIdeaSeedPrompt");
  const compactIdeaPrompt = functionText("buildChairIdeaSeedCompactPrompt");
  const repairPrompt = functionText("buildIdeaRepairPrompt");
  const boundaryValidation = functionText("validateIdeaGenerationNoveltyEvidenceBoundary");
  const countValidation = functionText("validateIdeaGenerationCandidateCount");
  const reportValidation = functionText("validateIdeaReportArtifactJson");
  const manualGeneration = methodText("applyManualIdeaGeneration");
  const automaticGeneration = methodText("generateIdeaCandidates");

  assert.match(orchestratorText, /Idea-stage novelty boundary/);
  assert.match(orchestratorText, /titles, abstracts, stable identifiers, and bibliographic metadata/);
  assert.match(orchestratorText, /later, separately contracted evidence route for an exact equation/);
  for (const prompt of [ideaPrompt, compactIdeaPrompt, repairPrompt]) {
    assert.match(prompt, /WORKFLOW_IDEA_DUAL_OUTPUT_REQUIREMENTS/);
  }
  assert.match(boundaryValidation, /IDEA_GENERATION_FULL_TEXT_EVIDENCE_PATTERN/);
  assert.match(boundaryValidation, /IDEA_GENERATION_NOVELTY_DECISION_PATTERN/);
  assert.match(countValidation, /validateIdeaGenerationNoveltyEvidenceBoundary/);
  assert.match(reportValidation, /validateIdeaGenerationNoveltyEvidenceBoundary/);
  assert.match(manualGeneration, /validateIdeaGenerationCandidateCount/);
  assert.match(automaticGeneration, /validateIdeaGenerationCandidateCount/);
  assert.match(workflowPromptCatalogText, /Idea-stage novelty boundary/);
  assert.match(workflowPromptCatalogText, /Full text remains legitimate only as a later/);
});

test("inherited v3 compatibility: Idea Selection authors one minimal one-to-three-constituent target after novelty review", () => {
  const priorArtBoard = methodText("buildIdeaPriorArtBoardFromNoveltyArtifact");
  const rankingEvidence = methodText("confirmIdeaBoard");
  const reportGeneration = methodText("generateApiIdeaReportArtifact");
  const selectionMessage = functionText("buildWorkflowIdeaSelectionMessage");
  const selectionValidation = functionText("validateIdeaSelectionContractArtifactJson");
  const selectionMaterialization = functionText("materializeIdeaSelectionContract");

  assert.match(priorArtBoard, /synthesisEligibility === "constituent_eligible"/);
  assert.match(priorArtBoard, /Legacy API recommendation/);
  assert.match(priorArtBoard, /selectionCandidates\.push\(idea\)/);
  assert.match(reportGeneration, /Choose the smallest sufficient central set/);
  assert.match(reportGeneration, /Assess the complete five-idea generated board without omission/);
  assert.match(reportGeneration, /excludedIdeas must contain every and only companion_only or hard_exclusion idea/);
  assert.match(reportGeneration, /two or at most three/);
  assert.match(reportGeneration, /one causal scientific argument rather than a bundle/);
  assert.match(reportGeneration, /Every constituent must copy ideaSemanticSignature, noveltyStatus, standaloneRecommendation, synthesisEligibility/);
  assert.match(reportGeneration, /every composite must set requiresConsolidatedNoveltyRecheck=true/);
  assert.match(selectionValidation, /between 1 and 3 constituent ideas/);
  assert.match(selectionValidation, /single selection must contain exactly one constituent idea/);
  assert.match(selectionValidation, /composite selection must contain two or three constituent ideas/);
  assert.match(selectionValidation, /requires synthesisEligibility=constituent_eligible/);
  assert.match(selectionValidation, /remainingRisk must be non-empty/);
  assert.match(selectionValidation, /must bind every closest-work identifier exactly once/);
  assert.match(selectionValidation, /single selection requires standaloneRecommendation=advance, synthesisEligibility=constituent_eligible, and noveltyStatus=provisionally_novel/);
  assert.match(selectionValidation, /composite selection requiresConsolidatedNoveltyRecheck must be true/);
  assert.match(selectionValidation, /cannot consist entirely of load-bearing-blocked ideas/);
  assert.match(selectionValidation, /validateIdeaGenerationNoveltyEvidenceBoundary/);
  assert.match(selectionMaterialization, /selectionMode === "single"/);
  assert.match(selectionMaterialization, /id: target\.id/);
  assert.match(selectionMaterialization, /proposerLabel: `\$\{selectionModel\.label\} \(Idea Selection synthesis\)`/);
  assert.match(rankingEvidence, /Highest-ranked evidence input/);
  assert.match(rankingEvidence, /final selection has not yet been made/);
  assert.doesNotMatch(rankingEvidence, /Default selection/);
  assert.match(selectionMessage, /Selection mode/);
  assert.match(selectionMessage, /Constituent authority and retained risks/);
  assert.match(selectionMessage, /Minimal sufficiency/);
  assert.match(selectionMessage, /score order was evidence, not an automatic winner rule/);

  assert.match(designCharterText, /five scientifically distinct candidate ideas/);
  assert.match(designCharterText, /smallest sufficient set of two or three/);
  assert.match(designCharterText, /Disconnected parallel projects, thematic bundling/);
  assert.match(designCharterText, /must never average away or overwrite a weak constituent's risk/);
  assert.match(architectureOverviewText, /Every multi-idea synthesis is marked for one consolidated-target pass/);
  assert.match(architectureOverviewText, /Claim-Evidence Contract and all later stages remain unavailable until that recheck passes/);

  assert.match(clientAppText, /Final Idea Selection/);
  assert.match(
    clientAppText,
    /workflowIdeaSelection\.selectionMode === "composite"[\s\S]*workflowIdeaSelection\.selectionMode === "single"[\s\S]*"No target"/,
  );
  assert.match(clientAppText, /workflowIdeaSelection\.constituentIdeaIds\.length/);
  assert.match(clientAppText, /\{workflowIdeaSelection \? \(/);
  assert.doesNotMatch(clientAppText, /workflowIdeaSelection && selectedWorkflowIdea \? \(/);
  assert.match(
    clientAppText,
    /\{selectedWorkflowIdea \? \([\s\S]*?title=\{selectedWorkflowIdea\.title\}[\s\S]*?Selection provenance: \{selectedWorkflowIdea\.title\}/,
  );
  assert.match(clientAppText, /Selection rationale: \{workflowIdeaSelection\.selectionRationale\}/);
  assert.match(
    clientAppText,
    /workflowIdeaSelection\.journalLevelPotential === "regenerate_required"[\s\S]*?"Regeneration required"/,
  );
  assert.match(clientAppText, /Selection provenance:/);
  assert.match(clientAppText, /Active Research Target:/);
  assert.match(clientAppText, /Bounded target novelty recheck required/);
  assert.match(clientAppText, /case "idea_confirm":[\s\S]{0,80}return "Idea Selection"/);
});

test("every invalidating Idea rerun clears the complete persisted selection authority", () => {
  const clearSelection = functionText("clearIdeaSelectionAuthority");
  const targetReset = functionText("resetWorkflowAfterResearchTarget");
  const boardReset = methodText("clearWorkflowArtifactsAfterIdeaBoardChange");
  const retryStage = methodText("retryWorkflowStage");
  const regenerateIdeas = methodText("regenerateWorkflowTopFive");

  assert.match(clearSelection, /workflow\.selectedIdeaId = undefined/);
  assert.match(clearSelection, /workflow\.ideaSelectionContract = undefined/);
  assert.match(clearSelection, /workflow\.pendingCustomIdea = undefined/);
  assert.match(
    clearSelection,
    /workflow\.ideaLedger = workflow\.ideaLedger\.filter\([\s\S]*entry\.status !== "selected" && entry\.status !== "not_selected"/,
  );
  assert.doesNotMatch(
    clearSelection,
    /if \(selectionContract\)[\s\S]*entry\.status !== "selected"/,
    "Legacy no-contract reruns must clear stale terminal selection rows too.",
  );
  assert.match(targetReset, /clearIdeaSelectionAuthority\(workflow\)/);
  assert.match(boardReset, /clearIdeaSelectionAuthority\(workflow\)/);
  assert.match(boardReset, /workflow\.resolvedValidationGateDecisionIds = \[\]/);
  assert.match(boardReset, /setWorkflowArtifactPolicy\(workflow, "internal_draft"\)/);
  assert.match(boardReset, /workflow\.programExecutionApprovalRequest = undefined/);
  assert.match(boardReset, /workflow\.programGenerationUpstreamRepairRoute = undefined/);
  assert.match(boardReset, /workflow\.programExecutionEpoch = \(workflow\.programExecutionEpoch \?\? 0\) \+ 1/);
  assert.ok(
    (retryStage.match(/clearIdeaSelectionAuthority\(session\.workflow\)/g) ?? []).length >= 4,
    "Idea Generation, Novelty Context, Idea Selection, and legacy idea retries must all clear the full selection authority.",
  );
  assert.match(regenerateIdeas, /clearWorkflowArtifactsAfterIdeaBoardChange\(session\.workflow\)/);
  assert.equal(
    (orchestratorText.match(/selectedIdeaId = undefined/g) ?? []).length,
    1,
    "selectedIdeaId must be cleared only by the helper that also clears ideaSelectionContract.",
  );
});

test("regenerate-required Idea Confirmation directs the user back to a strict five-idea board", () => {
  const nextStepPrompt = methodText("getManualCheckpointNextStepPrompt");

  assert.match(
    nextStepPrompt,
    /case "idea_confirm":[\s\S]*journalLevelPotential === "regenerate_required"[\s\S]*regenerate a new board of exactly/,
  );
  assert.match(nextStepPrompt, /IDEA_GENERATION_CANDIDATE_COUNT/);
  assert.match(
    nextStepPrompt,
    /reply `continue` or `1` to build the Research Contract/,
    "A journal-candidate selection must still advance to the Research Contract.",
  );
});

test("the regenerate-required client checkpoint exposes distinct continue and rerun actions", () => {
  const regenerationPromptIndex = clientAppText.indexOf(
    'session.workflow.ideaSelectionContract?.journalLevelPotential ===',
  );
  const genericActiveStagePromptIndex = clientAppText.indexOf(
    'if (session.workflowProjection?.activeStageId)',
  );

  assert.ok(regenerationPromptIndex >= 0, "the no-target client checkpoint prompt is missing");
  assert.ok(
    regenerationPromptIndex < genericActiveStagePromptIndex,
    "the no-target prompt must take precedence over the generic active-stage prompt",
  );
  const regenerationPrompt = clientAppText.slice(
    regenerationPromptIndex,
    genericActiveStagePromptIndex,
  );
  assert.match(regenerationPrompt, /continue or 1 to generate a new strict 5-item candidate board/);
  assert.match(regenerationPrompt, /rerun or 2 to rerun Idea Selection/);
});

test("every idea_selected continuation fails closed on the committed final-selection authority", () => {
  const chatAdvance = methodText("advanceResearchWorkflow");
  const autoResume = methodText("resumeWorkflowAutomationInner");
  const retryStage = methodText("retryWorkflowStage");
  const manualCheckpoint = methodText("appendManualCheckpointAfterGenerationRun");
  const skeletonStop = methodText("stopAtSkeletonResearchTargetContract");

  assert.match(
    chatAdvance,
    /if \(workflow\.stage === "idea_selected"\) \{\s*const selectedIdea = getCommittedFinalSelectionIdea\(workflow\);\s*if \(!selectedIdea\)/,
  );
  assert.match(
    autoResume,
    /session\.workflow\.stage === "idea_selected"\s*\? getCommittedFinalSelectionIdea\(session\.workflow\)[\s\S]{0,160}if \(session\.workflow\.stage === "idea_selected" && !committedIdeaSelectedAuthority\)/,
  );
  assert.match(
    autoResume,
    /stage === "idea_selected"\s*\? getCommittedFinalSelectionIdea\(currentSession\.workflow\)[\s\S]{0,160}if \(stage === "idea_selected" && !committedIdeaSelectedAuthority\)/,
  );
  assert.match(
    retryStage,
    /if \(stage === "idea_selected"\) \{\s*const selectedIdea = getCommittedFinalSelectionIdea\(session\.workflow\);\s*if \(!selectedIdea\)/,
  );
  for (const guardedPath of [chatAdvance, autoResume, retryStage]) {
    assert.match(guardedPath, /hasPersistedIdeaSelectionNoveltyBoard/);
  }
  assert.doesNotMatch(
    retryStage,
    /const rankedIdeas = \[\.\.\.session\.workflow\.ideas\]/,
    "Retry must never recover a final scientific target from local rank/top/first fallback.",
  );
  assert.match(
    manualCheckpoint,
    /kind === "idea_confirm"[\s\S]{0,160}hasCompletedSkeletonSourceContract\(session\)[\s\S]{0,160}getCommittedFinalSelectionIdea\(session\.workflow\)/,
  );
  assert.match(
    skeletonStop,
    /const selectedIdea = getCommittedFinalSelectionIdea\(session\.workflow\);\s*if \(!selectedIdea\) \{\s*throw new Error/,
  );
  assert.doesNotMatch(
    skeletonStop,
    /getSelectedWorkflowIdea/,
    "A skeleton checkpoint must not promote a local top/first idea after regenerate_required selection.",
  );
});

test("Idea Report mechanically preserves every current idea identity before export", () => {
  const ideaReportGeneration = methodText("generateApiIdeaReportArtifact");
  const manualIdeaReportGeneration = methodText("applyManualIdeaGeneration");
  const ideaReportValidation = functionText("validateIdeaReportArtifactJson");

  // P0 defect-message consolidation: the validator's defect wording lives in
  // the frozen IDEA_REPORT_MESSAGES constant, so wording anchors point at the
  // constant while call-site anchors prove the validator still emits each
  // defect through it.
  const ideaReportMessages = constantText("IDEA_REPORT_MESSAGES");

  assert.match(ideaReportGeneration, /validateIdeaReportArtifactJson/);
  assert.match(manualIdeaReportGeneration, /validateIdeaReportArtifactJson/);
  assert.match(ideaReportValidation, /IDEA_REPORT_MESSAGES/);
  assert.match(ideaReportMessages, /rankedIdeas count/);
  assert.match(ideaReportMessages, /preserve current rank order/);
  assert.match(ideaReportMessages, /title must exactly match the current rank/);
  assert.match(ideaReportValidation, /comparativeAssessment/);
  assert.match(ideaReportValidation, /loadBearingFeasibility/);
  assert.match(ideaReportMessages, /must exactly match the current selection/);
  assert.match(
    ideaReportValidation,
    /mustMatchCurrentSelection\("selectedOrProvisionalIdeaId"\)/,
  );
  assert.match(ideaReportMessages, /must be a non-empty string/);
  assert.match(ideaReportValidation, /mustBeNonEmptyString\("selectionRationale"\)/);
  assert.match(ideaReportMessages, /unresolvedIssues must be an explicit string array/);
  assert.match(ideaReportValidation, /unresolvedIssuesMustBeArray/);
  assert.match(ideaReportValidation, /Post-novelty Idea Report/);
  assert.match(ideaReportValidation, /validateIdeaGenerationNoveltyEvidenceBoundary/);
});

test("inherited v3 compatibility: Novelty Context Check uses observable title-abstract searches without starting a full-text sub-workflow", () => {
  const searchPreparation = methodText("prepareIdeaNoveltySearchArtifacts");
  const literatureProjection = functionText("buildNoveltyLiteratureSurveyProjection");
  const historicalProjection = functionText("buildPreviousNoveltyContextProjection");
  const searchPlanPrompt = functionText("buildIdeaNoveltySearchPlanPrompt");
  const searchPlanParser = functionText("parseIdeaNoveltySearchPlanResponse");
  const omittedRecordRequeryResolver = functionText(
    "resolveNoveltyOmittedRecordRequeryDeclaration",
  );
  const noveltyIdeaProjection = functionText("buildNoveltyIdeaRecords");
  const generationBoardRestore = functionText("restoreGeneratedIdeaBoardForNovelty");
  const noveltyAuthorityLoader = methodText("loadValidatedNoveltyAuthorityForResearchTarget");
  const noveltyGeneration = methodText("generateApiNoveltyContextCheckArtifact");
  const noveltyValidation = functionText("validateNoveltyContextArtifactJson");
  const readyMessage = functionText("buildWorkflowIdeaCheckReadyMessage");

  assert.match(searchPlanPrompt, /whitespace-separated lexical units[\s\S]*conjunctively/);
  assert.match(searchPlanPrompt, /smallest scientifically discriminative set of terms/);
  assert.match(searchPlanPrompt, /split orthogonal concepts into separate complementary queries/);
  assert.match(searchPlanPrompt, /sparse result set without establishing absence of prior art/);
  assert.match(searchPlanPrompt, /NOVELTY_METADATA_MAX_QUERIES_PER_IDEA/);
  assert.match(searchPlanPrompt, /bounded abstract-level risk screen, not an exhaustive systematic review/);
  assert.match(searchPlanPrompt, /citationSeedIdentifiers/);
  assert.match(searchPlanPrompt, /immutable historical novelty advisories or obligations/);
  assert.match(searchPlanPrompt, /Eligible current-target contract\/source citation seed authority registry/);
  assert.match(searchPlanPrompt, /citationSeedAuthorityRecords/);
  assert.match(searchPlanPrompt, /omittedRecordRequery=true/);
  assert.match(searchPlanPrompt, /omittedRecordRequery=false/);
  assert.match(searchPlanPrompt, /omittedRecordRequeryRequired \? "true" : "false"/);
  assert.match(searchPlanPrompt, /structured boolean, not a particular rationale phrase/);
  assert.match(searchPlanPrompt, /does not claim that every previously omitted record was recovered/);
  assert.match(searchPlanParser, /validateApiAuthoredNoveltyCitationSeedIdentifiers/);
  assert.match(searchPlanParser, /citationSeedSelectionStatus/);
  assert.match(searchPlanParser, /resolveNoveltyOmittedRecordRequeryDeclaration/);
  assert.match(searchPlanParser, /validationIssue/);
  assert.match(
    omittedRecordRequeryResolver,
    /omittedRecordRequery must be a boolean when supplied/,
  );
  assert.match(omittedRecordRequeryResolver, /legacy_text_fallback/);
  assert.match(orchestratorText, /NOVELTY_METADATA_MAX_QUERIES_PER_IDEA = 6/);
  assert.match(orchestratorText, /NOVELTY_METADATA_MAX_REFERENCES_PER_IDEA = 40/);
  assert.match(searchPreparation, /retrieval-manifest\.json/);
  assert.match(searchPreparation, /collectNoveltyCitationSeedAuthorityIdentifiers/);
  assert.match(searchPreparation, /citationSeedSelectionStatus/);
  assert.match(searchPreparation, /apiPlanDeclarationSource/);
  assert.match(searchPreparation, /resolveNoveltyOmittedRecordRequeryFulfillmentStatus/);
  assert.match(searchPreparation, /eligibleAuthorityRecords/);
  assert.doesNotMatch(searchPreparation, /collectNoveltyCitationChainSeedIdentifiers/);
  assert.match(searchPreparation, /buildCanonicalNoveltyMetadataAnchorRegistry/);
  assert.match(searchPreparation, /metadataIdentityScheme/);
  assert.match(searchPreparation, /metadataCandidateCount/);
  assert.match(searchPreparation, /noveltyAuthorityKind/);
  assert.match(searchPreparation, /researchTargetSignature/);
  assert.match(searchPreparation, /providerFailures/);
  assert.match(searchPreparation, /retrievalDiagnostics/);
  assert.match(searchPreparation, /literature-survey-novelty-projection\.json/);
  assert.match(searchPreparation, /exhaustive: false/);
  assert.match(searchPreparation, /NOVELTY_METADATA_MAX_REFERENCES_PER_IDEA/);
  assert.match(designCharterText, /omittedRecordRequery/);
  assert.match(architectureOverviewText, /omittedRecordRequery/);
  assert.match(searchPreparation, /perIdeaRetainedReferenceLimit/);
  assert.doesNotMatch(searchPreparation, /selectNoveltyFullTextAnchorsWithApi/);
  assert.doesNotMatch(searchPreparation, /persistNoveltyFullTextAnchors/);
  assert.doesNotMatch(searchPreparation, /full-text-selection\.json/);
  assert.doesNotMatch(searchPreparation, /full-text-manifest\.json/);
  assert.doesNotMatch(searchPreparation, /exhaustive: true/);
  assert.doesNotMatch(orchestratorText, /selectNoveltyFullTextAnchorsWithApi/);
  assert.doesNotMatch(orchestratorText, /persistNoveltyFullTextAnchors/);
  assert.match(noveltyAuthorityLoader, /buildCanonicalNoveltyMetadataAnchorRegistry/);
  assert.match(noveltyAuthorityLoader, /canonical paper identities recomputed from its referenced result artifacts/);
  assert.match(noveltyAuthorityLoader, /requireTargetNoveltyRecheck/);
  assert.match(noveltyAuthorityLoader, /must bind the exact current Research Target signature/);
  assert.match(generationBoardRestore, /entry\.status !== "generated"/);
  assert.match(generationBoardRestore, /aiScores: \[\]/);
  assert.match(generationBoardRestore, /aggregateScore: emptyResearchScores\(\)/);
  assert.doesNotMatch(noveltyIdeaProjection, /\.\.\.idea/);
  assert.doesNotMatch(noveltyIdeaProjection, /aiScores|aggregateScore|userScore|rank/);
  assert.match(literatureProjection, /complete_api_authored_reference_set/);
  assert.match(literatureProjection, /survey\.references/);
  assert.match(literatureProjection, /researchFronts/);
  assert.match(literatureProjection, /opportunityMap/);
  assert.match(literatureProjection, /no local scientific ranking/);
  assert.match(historicalProjection, /normalizeLiteratureReferenceField/);
  assert.match(historicalProjection, /transport-only encoding normalization/);
  assert.match(historicalProjection, /abstractReview/);
  assert.match(historicalProjection, /riskAdvisories/);
  assert.doesNotMatch(historicalProjection, /fullTextReview/);
  assert.match(noveltyGeneration, /idea-novelty-retrieval-manifest-json/);
  assert.doesNotMatch(noveltyGeneration, /novelty-full-text-selection-json/);
  assert.doesNotMatch(noveltyGeneration, /novelty-full-text-manifest-json/);
  assert.doesNotMatch(noveltyGeneration, /fullTextRepresentationPaths/);
  assert.match(noveltyGeneration, /abstract_metadata_review_complete/);
  assert.match(noveltyGeneration, /abstractReview/);
  assert.match(noveltyGeneration, /riskAdvisories/);
  assert.match(noveltyGeneration, /may read only titles, abstracts, stable identifiers, and structured bibliographic metadata/i);
  assert.match(
    noveltyGeneration,
    /(?:do not|never)[^\n]*(?:download|acquire)[^\n]*(?:paper bod(?:y|ies)|full.?text)/i,
  );
  assert.match(noveltyGeneration, /noveltyEvidenceLevel/);
  assert.match(noveltyGeneration, /obligationDisposition/);
  assert.match(noveltyGeneration, /obligationClosure/);
  assert.match(noveltyGeneration, /prospective, conditional JOURNAL-LEVEL-POTENTIAL verdict/);
  assert.match(noveltyGeneration, /not a claim that the decisive calculation or result already exists/);
  assert.match(noveltyGeneration, /decidable-before-committing rule as a requirement to name the bounded downstream pilot/);
  assert.match(noveltyGeneration, /outcome-dependent target may advance conditionally/);
  assert.match(noveltyGeneration, /never use 'not yet computed' by itself as a reason for reserve/);
  assert.match(noveltyGeneration, /engine-bound retrieval gap that this request explicitly says prevents advance/);
  assert.doesNotMatch(noveltyGeneration, /literature-candidate-references-json/);
  assert.match(noveltyGeneration, /closestLiteratureAnchors/);
  assert.match(noveltyGeneration, /artifactJsonValidationId/);
  assert.match(noveltyGeneration, /validateNoveltyContextArtifactJson/);
  assert.match(noveltyValidation, /duplicate ideaId/);
  assert.match(noveltyValidation, /recommendedIdeaId/);
  assert.match(noveltyValidation, /coverage\.ideaIdsReviewed/);
  assert.match(noveltyValidation, /retrievalManifestStatus/);
  assert.match(noveltyValidation, /abstract_metadata_review_complete/);
  assert.match(noveltyValidation, /riskAdvisories/);
  assert.match(noveltyValidation, /validateIdeaGenerationNoveltyEvidenceBoundary/);
  assert.doesNotMatch(noveltyValidation, /selectedFullTextAnchorCount/);
  assert.doesNotMatch(noveltyValidation, /acquiredFullTextAnchorIdentifiers/);
  assert.match(readyMessage, /eligible for Idea Selection \(advance or reserve\)/);
  assert.match(readyMessage, /"Rejected ideas:"/);
  assert.doesNotMatch(readyMessage, /Reserved or rejected ideas:/);
});

test("Data Intake maps literature-evidence needs from the current novelty verdict and provenance manifest", () => {
  const generation = methodText("generateApiDataIntakeValidationArtifact");
  const noveltyRepairProjection = functionText("buildNoveltyRecheckObligationsProjection");

  assert.match(generation, /data-intake-novelty-context-authority/);
  assert.doesNotMatch(generation, /data-intake-novelty-full-text-manifest/);
  assert.match(generation, /noveltyEvidenceLevel/);
  assert.match(generation, /abstractReview/);
  assert.match(generation, /riskAdvisories/);
  assert.match(generation, /must not be carried forward merely because it was previously unresolved/);
  assert.match(generation, /cannot validate a separate paper-body evidence requirement/);
  assert.match(generation, /supportingOrOptionalGaps/);
  assert.match(noveltyRepairProjection, /dataContract\?\.datasetContracts/);
  assert.match(noveltyRepairProjection, /dataContract\?\.requirements/);
  assert.match(noveltyRepairProjection, /inputKind=literature_evidence/);
  assert.match(noveltyRepairProjection, /currentContractObligations/);
  assert.match(noveltyRepairProjection, /historicalWorkflowObligations/);
  assert.match(noveltyRepairProjection, /requires_api_confirmation/);
  assert.doesNotMatch(noveltyRepairProjection, /if \(!datasetContracts\.length\) return undefined/);
  assert.match(
    orchestratorText,
    /dataIntakeAllowsDeclaredScope\(validationArtifact\.artifact\)[\s\S]{0,180}closeCanonicalRepairPacket\(sessionToSave, "data_intake_validation"\)/,
  );
});

test("Research Contract preserves abstract-only novelty risk as a provisional claim boundary", () => {
  const researchContractGeneration = methodText("generateApiResearchTargetContractMarkdown");
  const claimEvidenceMapping = methodText("generateApiClaimEvidenceContract");
  const claimEvidencePreflight = methodText("assertResearchTargetAuthorityReadyForClaimEvidence");
  const ideaSelectionMessage = functionText("buildWorkflowIdeaCheckPassedMessage");

  assert.match(researchContractGeneration, /noveltyEvidenceStatus/);
  assert.match(researchContractGeneration, /unresolvedNoveltyObligations/);
  assert.match(researchContractGeneration, /noveltyRiskAdvisories/);
  assert.match(researchContractGeneration, /every unresolvedSearchGaps entry without omission/);
  assert.match(researchContractGeneration, /provider failure, timeout, or missing abstract/);
  assert.match(
    researchContractGeneration,
    /Novelty Context Check \| Data Intake Validation \| Derivation Review \| Computation Review \| Manuscript Review/,
  );
  assert.match(
    researchContractGeneration,
    /do not mislabel them as data, derivation, or computation validation/,
  );
  assert.match(
    researchContractGeneration,
    /Do not promote a provisional novelty judgment to a submission-ready novelty claim/,
  );
  assert.match(ideaSelectionMessage, /Continuing the workflow does not convert provisional title\/abstract\/metadata evidence into submission-ready novelty/);
  assert.match(claimEvidenceMapping, /activeNoveltyObligations/);
  assert.match(claimEvidenceMapping, /projectActiveResearchTargetNoveltyObligations/);
  assert.match(claimEvidenceMapping, /archivalNoveltyObligations/);
  assert.match(claimEvidenceMapping, /noveltyRiskAdvisories/);
  assert.match(claimEvidenceMapping, /sourceObligationIndex/);
  assert.match(claimEvidenceMapping, /without duplicates or omissions/);
  assert.match(claimEvidencePreflight, /requireTargetNoveltyRecheck/);
  assert.match(claimEvidencePreflight, /noveltyRecheckRequired/);
  assert.match(claimEvidenceMapping, /Novelty Context Check \| Research Contract/);
  assert.match(claimEvidenceMapping, /Calculation-Need Check \| Manuscript Review/);
  assert.doesNotMatch(orchestratorText, /prior-art-cleared project/);
  assert.doesNotMatch(ideaSelectionMessage, /cleared the current-context novelty screen/);
});

test("Research Contract repair preserves the merged claim-evidence baseline and authoritative gate counts", () => {
  const researchContractGeneration = methodText("generateApiResearchTargetContractMarkdown");
  const researchTargetCommit = methodText("applyResearchTargetContractArtifactState");
  const researchTargetReset = functionText("resetWorkflowAfterResearchTarget");
  const researchTargetInvalidation = functionText("invalidateWorkflowAfterResearchTarget");
  const compatibilityProjection = functionText(
    "synchronizeValidationGateRepairCompatibilityMirrors",
  );

  assert.match(researchContractGeneration, /currentClaimEvidenceContractPath/);
  assert.match(researchContractGeneration, /"research-contract",\s*"research-contract\.json"/);
  assert.match(researchContractGeneration, /legacyClaimEvidenceContractPath/);
  assert.match(researchContractGeneration, /readPreferredWorkflowArtifactForPrompt/);
  assert.match(researchTargetReset, /invalidateWorkflowAfterResearchTarget/);
  assert.match(researchTargetInvalidation, /synchronizeValidationGateRepairCompatibilityMirrors/);
  assert.match(
    compatibilityProjection,
    /getValidationGateRepairRounds\(\s*workflow,\s*"computation_review"/,
  );
  assert.match(
    researchTargetCommit,
    /resetTargetScopedControlState: scientificTargetIdentityChanged/,
  );
  assert.match(researchTargetInvalidation, /preserveCompletedResearchTargetRepairLineage/);
  assert.match(researchTargetInvalidation, /workflow\.validationGateRepairRounds = preservedRepairGateId/);
});

test("inherited v3 compatibility: Data-Need Check separates existing inputs from evidence generated by later stages", () => {
  const generation = methodText("generateApiDataNeedCheckArtifact");

  assert.match(generation, /data-need-source-manifest-authority/);
  assert.match(generation, /sourceManifestPath/);
  assert.match(generation, /data-need-source-formula-authority/);
  assert.match(generation, /data-need-current-novelty-authority/);
  assert.match(generation, /noveltyContextCheckJsonPath/);
  assert.match(generation, /current Novelty Context Check JSON owns the latest provider status/);
  assert.match(generation, /must not be treated as still pending/);
  assert.match(generation, /neither numerical data nor a Data Auto Acquisition target/);
  assert.match(generation, /supporting or optional external comparison may be classified as deferred/);
  assert.doesNotMatch(generation, /data-need-source-digest-context/);
  assert.match(generation, /downstreamGeneratedEvidenceIds/);
  assert.match(generation, /must not appear in inputs/);
  assert.match(generation, /not Data Auto Acquisition targets/);
  assert.match(generation, /ready_for_derivation_plan_no_data_handoff/);
  assert.doesNotMatch(generation, /\bprotocol_only\b/);
  assert.match(generation, /artifactJsonValidationId/);
  assert.match(generation, /validateDataNeedCheckArtifactJson/);
  assert.match(storageText, /rawOverallStatus === "protocol_only"/);
  assert.match(storageText, /inputKind: input\.inputKind/);
  assert.match(designCharterText, /future derivation, program, and review evidence/);
  assert.match(architectureOverviewText, /downstream-generated evidence obligations/);
});

test("inherited v3 compatibility: Data Contract preserves the complete Data-Need identity boundary mechanically", () => {
  const generation = methodText("generateApiDataContractArtifact");
  const manualApplication = methodText("applyManualDataContractWithoutRepairRollback");

  assert.match(generation, /data-contract-source-manifest-authority/);
  assert.match(generation, /data-contract-current-novelty-authority/);
  assert.match(generation, /buildDataContractResearchTargetAuthorityForPrompt/);
  assert.match(generation, /buildDataContractClaimEvidenceAuthorityForPrompt/);
  assert.match(generation, /buildDataContractNoveltyAuthorityForPrompt/);
  assert.match(generation, /Novelty freshness boundary/);
  assert.match(generation, /sourceManifestPath/);
  assert.match(generation, /sourceDataNeedCheckId/);
  assert.match(generation, /requiredForClaimIds/);
  assert.match(generation, /requiredEvidenceIds/);
  assert.match(generation, /materializationStage/);
  assert.match(generation, /materializationRoute/);
  assert.match(generation, /authorityDependencies/);
  assert.match(generation, /source_formula_ledger/);
  assert.match(generation, /source_variable_mapping/);
  assert.match(generation, /downstreamGeneratedEvidenceIds/);
  assert.match(generation, /Branch acquisition by inputKind/);
  assert.match(generation, /artifactJsonValidationId/);
  assert.match(generation, /validateDataContractArtifactJson/);
  assert.match(manualApplication, /validateDataContractArtifactJson/);
  assert.match(dataContractText, /cover every current Data-Need Check ID exactly once/);
  assert.match(dataContractText, /scientifically sufficient, which source is authoritative/);
  assert.match(orchestratorText, /Enabling External Data Acquisition grants permission but does not reopen available or deferred inputs/);
  assert.match(designCharterText, /Data Contract preserves every current Data-Need ID exactly once/);
  assert.match(designCharterText, /authorityDependencies/);
  assert.match(designCharterText, /never discovers it from prose or scientific keywords/);
  assert.match(architectureOverviewText, /Data Contract receives the complete Data-Need Check/);
  assert.match(architectureOverviewText, /Local routing never derives that dependency from prose/);
});

test("inherited v3 compatibility: Data Intake Validation receives the abstract-level novelty authority without inventing paper-body provenance", () => {
  const generation = methodText("generateApiDataIntakeValidationArtifact");

  assert.match(generation, /buildDataIntakeResearchTargetAuthorityForPrompt/);
  assert.match(generation, /buildDataIntakeClaimEvidenceAuthorityForPrompt/);
  assert.match(generation, /buildDataIntakeDataNeedContinuityAuditForPrompt/);
  assert.match(generation, /buildDataIntakeNoveltyAuthorityForPrompt/);
  assert.match(generation, /resolveDataIntakeSourceAuthorityRequirements/);
  assert.match(generation, /needsSourceManifest/);
  assert.match(generation, /needsSourceFormulaLedger/);
  assert.match(generation, /sourceVariableMappingDataNeedIds/);
  assert.doesNotMatch(generation, /noveltyFullTextManifestPath/);
  assert.match(generation, /seenPayloadPaths/);
  assert.match(generation, /currentDataNeedIds\.has/);
  assert.match(generation, /!session\.workflow\.activeRepairPacket/);
  assert.match(generation, /materializationProbeDirectory/);
  assert.match(generation, /data-intake-materialization-probe-/);
  assert.match(generation, /mechanical evidence only/);
  assert.match(generation, /local probe success must never force an accepted verdict/);
  assert.doesNotMatch(generation, /noveltyFullTextRepresentationPaths/);
  assert.doesNotMatch(generation, /Novelty closest-work full-text representation/);
  assert.match(
    designCharterText,
    /does not select full-text anchors, acquire candidate papers, or inspect paper bodies/,
  );
  assert.match(
    architectureOverviewText,
    /does not select, download, extract, or send candidate paper bodies/,
  );
});

test("Source authority JSON is rendered once through the deterministic local presentation bundle", () => {
  const sourceDigestExport = methodText("generateAndExportSourceResolutionArtifacts");
  const formulaLedgerExport = methodText("generateAndExportSourceFormulaLedger");
  const sourcePresentation = methodText("writeSourceAuthorityPresentationBundle");

  assert.match(sourceDigestExport, /writeSourceAuthorityPresentationBundle/);
  assert.doesNotMatch(sourceDigestExport, /tryWriteWorkflowLatexBodyPdf/);
  assert.match(formulaLedgerExport, /writeSourceAuthorityPresentationBundle/);
  assert.doesNotMatch(formulaLedgerExport, /tryWriteWorkflowLatexBodyPdf/);
  assert.match(sourcePresentation, /writeSourceAuthorityCanonicalLatexPdf/);
  assert.doesNotMatch(sourcePresentation, /writeWorkflowPdfFallback/);
  assert.match(
    sourcePresentation,
    /source_authority_canonical_tex_compile_ladder-v1/,
  );
  assert.match(sourcePresentation, /writeSourceAuthorityJsonPdf/);
  assert.match(sourcePresentation, /writeSourceAuthorityPresentationBinding/);
  assert.match(orchestratorText, /standalone LaTeX\/TeX document with exactly one document title/);
  assert.match(orchestratorText, /hypersetup\{hidelinks\}/);
  assert.doesNotMatch(orchestratorText, /hypersetup\{[^}]*bookmarks=false/);
});

test("a recorded Program Data Preparation repair receipt prevents target replay", () => {
  const completedTarget = functionText("hasCompletedCanonicalRepairTarget");
  const exactReceiptBinding = functionText("canonicalRepairReceiptExactlyMatchesPacket");
  const pendingRepair = functionText("getPendingCodeGenerationUpstreamRepair");
  const advanceWorkflow = methodText("advanceResearchWorkflow");

  assert.match(completedTarget, /packet\.status === "receipt_recorded"/);
  assert.match(completedTarget, /canonicalRepairReceiptExactlyMatchesPacket\(packet, receipt\)/);
  assert.match(exactReceiptBinding, /receipt\.repairId/);
  assert.match(exactReceiptBinding, /packet\.repairId/);
  assert.match(exactReceiptBinding, /receipt\.reviewedPacketSha256/);
  assert.match(exactReceiptBinding, /packet\.packetSha256/);
  assert.match(completedTarget, /isCanonicalRepairTargetCall\(packet, stageLabel\)/);
  assert.match(
    pendingRepair,
    /hasCompletedCanonicalRepairTarget\(workflow, "Program Data Preparation"\)/,
  );
  assert.match(
    advanceWorkflow,
    /if \(hasCompletedCanonicalRepairTarget\(workflow, "Program Data Preparation"\)\)/,
  );
});

test("Evidence Synthesis carries failed-gate caveats and reads authorities before optional context", () => {
  const inventoryGeneration = methodText("generateApiEvidenceLedgerPayload");
  const claimDecisionGeneration = methodText("generateApiClaimReconciliationPayload");
  const inventoryParser = functionText("buildApiAuthoredEvidenceLedgerArtifact");
  const claimDecisionParser = functionText("buildApiAuthoredClaimReconciliationArtifact");
  const workflowAdvance = methodText("advanceResearchWorkflow");

  assert.match(inventoryGeneration, /evidence-synthesis-carried-caveats/);
  assert.match(inventoryGeneration, /workflow\.carriedCaveats/);
  assert.match(
    inventoryGeneration,
    /id: "evidence-synthesis-computation-review"[\s\S]*?required: true/,
  );
  assert.match(
    inventoryGeneration,
    /id: "evidence-synthesis-literature-survey"[\s\S]*?required: false/,
  );
  assert.match(
    inventoryGeneration,
    /id: "evidence-synthesis-program-data"[\s\S]*?required: false/,
  );
  assert.match(inventoryGeneration, /repairRoute: "research_contract \| data_need_check/);
  assert.match(
    inventoryGeneration,
    /Use research_contract for either target-definition or claim-evidence-map repair/,
  );
  assert.match(
    claimDecisionGeneration,
    /repairRoute: "manuscript_draft \| research_contract \| idea_generation/,
  );
  assert.match(inventoryParser, /rawRepairRoute === "research_contract"/);
  assert.match(claimDecisionParser, /"research_contract"[\s\S]*?"research_target_contract"/);
  assert.match(
    storageText,
    /function normalizeEvidenceLedgerArtifact[\s\S]*?rawRepairRoute === "research_contract"[\s\S]*?"research_target_contract"/,
  );
  assert.match(
    storageText,
    /function normalizeEvidenceLedgerArtifact[\s\S]*?rawRepairRoute === "computation_review"[\s\S]*?repairRoute,/,
  );
  assert.match(
    workflowAdvance,
    /const issues = uniqueWorkflowStrings\(reconciliation\.unresolvedGaps \?\? \[\]\)/,
  );
  assert.match(
    workflowAdvance,
    /Required scope and manuscript limitations to preserve as constraints, not independent repair blockers/,
  );
  assert.match(
    workflowAdvance,
    /Evidence Synthesis has already used its automatic repair opportunity/,
  );
  assert.match(
    claimDecisionParser,
    /minimumPublishableProjectStatus !== "met"[\s\S]*?implementationValidityStatus !== "validated"[\s\S]*?centralClaimStatus === "failed"/,
  );
  assert.match(
    workflowAdvance,
    /gateId: "claim_reconciliation"[\s\S]*?continueStage: "final_report"/,
  );
  assert.match(
    workflowAdvance,
    /internal Final Report and no submission manuscript/,
  );
  assert.doesNotMatch(
    workflowAdvance,
    /\.\.\.\(reconciliation\.requiredLimitations \?\? \[\]\)/,
  );
});

test("Manuscript Draft cannot silently override a failed Evidence Synthesis target", () => {
  const manuscriptGeneration = methodText("generateApiManuscriptDraftPayload");
  const manuscriptApply = methodText("applyManualManuscriptDraftWithoutRepairRollback");
  const workflowAdvance = methodText("advanceResearchWorkflow");

  assert.match(
    manuscriptGeneration,
    /\{ label: "Novelty Context Check JSON", path: workflow\.noveltyContextCheckJsonPath \}/,
  );
  assert.match(manuscriptGeneration, /Mandatory carried validation caveats/);
  // The caveats travel as provenance records (text byte-identical to the carried string,
  // plus the engine code path that recorded it), never as a bare string list (M10 e).
  assert.match(manuscriptGeneration, /caveats: buildCarriedCaveatPromptRecords\(workflow\)/);
  assert.match(manuscriptGeneration, /originSiteNote: CARRIED_CAVEAT_RECORD_ORIGIN_SITE_NOTE/);
  assert.doesNotMatch(manuscriptGeneration, /JSON\.stringify\(workflow\.carriedCaveats \?\? \[\], null, 2\)/);
  assert.match(
    manuscriptGeneration,
    /Operator-forced continuation does not convert that verdict into acceptance/,
  );
  assert.match(
    manuscriptGeneration,
    /treat the older active Research Contract title and summary as provenance only/,
  );
  assert.match(
    manuscriptGeneration,
    /When the surviving scope has not received a target-specific novelty check, do not claim novelty or journal readiness/,
  );
  assert.match(manuscriptGeneration, /hasCaveatedTargetNoveltyContinuation\(workflow\)/);
  assert.match(manuscriptGeneration, /diagnostic continuation cannot activate a submission Manuscript Draft/);
  assert.match(manuscriptApply, /hasCaveatedTargetNoveltyContinuation\(workflow\)/);
  assert.match(
    workflowAdvance,
    /hasCaveatedTargetNoveltyContinuation\(workflow\)[\s\S]*?generateApiFinalReportPayload/,
  );
});

test("review artifacts ask the API to repair LaTeX syntax without changing accepted science", () => {
  const latexRepairPrompt = functionText("buildLatexSyntaxRepairPrompt");
  const pdfWriter = methodText("writeWorkflowPdfFallback");
  const computationReview = methodText("applyManualComputationReviewWithoutRepairScopeCleanup");
  const evidenceInventory = methodText("applyManualEvidenceLedgerWithoutRepairScopeCleanup");
  const evidenceDecisions = methodText("applyManualClaimReconciliationWithoutRepairScopeCleanup");

  assert.match(latexRepairPrompt, /Immutable machine-readable scientific authority/);
  assert.match(latexRepairPrompt, /fragile command such as \\\\url, \\\\path, or \\\\nolinkurl/);
  assert.match(pdfWriter, /selfRepairContext\.artifactJson/);
  assert.match(pdfWriter, /canonicalTexPath/);
  assert.match(computationReview, /artifactJson: artifact/);
  assert.match(evidenceInventory, /artifactJson: artifact/);
  assert.match(evidenceDecisions, /artifactJson: artifact/);
});

test("inherited v3 compatibility: decoder and materialization failures can return to Data Intake without discarding valid derivation authority", () => {
  const computationReview = methodText("generateApiComputationReviewPayload");
  const routeExecutor = methodText("executeStructuredValidationRepairRoute");
  const workflowAdvance = methodText("advanceResearchWorkflow");
  const impactReconciliation = functionText(
    "reconcileWorkflowAfterAcceptedDataIntakeRevalidation",
  );

  assert.match(computationReview, /data_intake_validation/);
  assert.match(computationReview, /reader, representation, object[- ]locator/);
  assert.match(
    routeExecutor,
    /routeStage === "data_intake_validation"[\s\S]*?Preserve accepted downstream artifacts as immutable repair evidence/,
  );
  assert.match(
    workflowAdvance,
    /primaryRepairRoute === "data_intake_validation"[\s\S]*?startBackgroundWorkflowGenerationRun\([\s\S]*?"data_intake_validation"/,
  );
  assert.match(impactReconciliation, /dataIntakeResumesAtProgramDataPreparation/);
  assert.match(impactReconciliation, /resetWorkflowAfterProgramStageChange/);
  assert.match(impactReconciliation, /resetWorkflowAfterDerivationExecutionChange/);
  assert.match(designCharterText, /transport-only verdict/);
});

test("manual Data Intake reopen checkpoints immutable history before clearing the active intake pointer", () => {
  const reopen = methodText("reopenWorkflowAtDataIntakeValidation");
  const manualIntake = methodText("applyManualDataIntakeValidationWithoutRepairRollback");
  const snapshotIndex = reopen.indexOf("const priorWorkflowState");
  const clearIndex = reopen.indexOf("workflow.dataIntakeValidation = undefined");

  assert.ok(snapshotIndex >= 0 && clearIndex > snapshotIndex);
  assert.match(reopen, /autophysicist-workflow-reopen-checkpoint-v1/);
  assert.match(reopen, /priorWorkflowSha256/);
  assert.match(reopen, /artifactInventory/);
  assert.match(reopen, /activateCanonicalRepairPacket/);
  assert.match(reopen, /targetRoute: "Data Intake Validation"/);
  assert.doesNotMatch(reopen, /resetWorkflowAfterDerivationExecutionChange/);
  assert.doesNotMatch(reopen, /resetWorkflowAfterProgramStageChange/);
  assert.doesNotMatch(serverIndexText, /action === "reopen_data_intake_validation"/);
  assert.doesNotMatch(serverIndexText, /orchestrator\.reopenWorkflowAtDataIntakeValidation/);
  assert.match(serverIndexText, /app\.use\("\/api", enforceV4RuntimeApiSurface\)/);
  const exportIndex = manualIntake.indexOf("exportWorkflowDataIntakeValidation");
  const reconcileIndex = manualIntake.indexOf("reconcileWorkflowAfterAcceptedDataIntakeRevalidation");
  const receiptIndex = manualIntake.indexOf("prepareManualCanonicalRepairReceipt");
  const finalizerIndex = manualIntake.indexOf("finishManualStageArtifact");
  assert.ok(receiptIndex >= 0 && exportIndex > receiptIndex);
  assert.ok(reconcileIndex > exportIndex && finalizerIndex > reconcileIndex);
  assert.doesNotMatch(manualIntake, /persistCanonicalRepairReceipt/);
  assert.match(orchestratorText, /must include an API-authored Repair Receipt/);
  assert.match(orchestratorText, /normalizeCanonicalRepairReceipt/);
  assert.match(orchestratorText, /prepareCanonicalRepairPromotion/);
});

test("inherited v3 compatibility: Program Execution receives one API-authored fail-fast materialization smoke test per required input", () => {
  const preparationPrompt = functionText("buildApiAuthoredProgramDataPreparationPrompt");
  const packagePrompt = functionText("buildCodeGenerationPackageManifestPrompt");
  const integrationPrompt = functionText("buildCodeGenerationIntegrationReviewPrompt");

  assert.match(preparationPrompt, /materialization_smoke_tests/);
  assert.match(
    preparationPrompt,
    /block_expensive_execution_and_route_data_intake_validation/,
  );
  assert.match(programPreparationText, /validateMaterializationSmokeTests/);
  assert.match(packagePrompt, /materialization_smoke_tests/);
  assert.match(integrationPrompt, /materialization_smoke_tests/);
  assert.match(designCharterText, /pre-execution smoke-test contract/);
});

test("Data Intake can request one bounded candidate-rotation return to Data Auto Acquisition", () => {
  const intakeGeneration = methodText("generateApiDataIntakeValidationArtifact");
  const gate = functionText("dataIntakeRequestsBoundedReacquisition");
  const workflowAdvance = methodText("advanceResearchWorkflow");
  const automationResume = methodText("resumeWorkflowAutomationInner");
  const targetReset = functionText("resetWorkflowAfterResearchTarget");
  const targetInvalidation = functionText("invalidateWorkflowAfterResearchTarget");
  const dataNeedReset = functionText("resetWorkflowAfterDataNeedCheck");
  const routingValidator = functionText("collectDataIntakeRoutingStructureIssues");
  const revalidationValidator = functionText("collectDataIntakeRevalidationStructureIssues");

  // The DIV contract declares the new optional field and its usage rule.
  assert.match(intakeGeneration, /reacquisitionRequests/);
  assert.match(intakeGeneration, /Optional bounded re-acquisition request/);
  assert.match(workflowPromptCatalogText, /reacquisitionRequests/);
  assert.match(workflowPromptCatalogText, /Optional bounded re-acquisition request/);

  // The engine gate is bounded by the persisted monotonic fuse and only fires pre-consumer.
  assert.match(gate, /dataIntakeReacquisitionRounds \?\? 0\) >= MAX_DATA_INTAKE_REACQUISITION_ROUNDS/);
  assert.match(gate, /workflowHasDownstreamDataConsumers/);
  assert.match(gate, /dataIntakeIsActiveRepairTarget/);
  assert.match(gate, /dataContractRequiresAutoAcquisition/);
  assert.match(gate, /dataAutoAcquisitionJsonPath/);

  // Both real advance paths route through the same guarded branch; retryWorkflowStage stays untouched.
  assert.match(workflowAdvance, /dataIntakeRequestsBoundedReacquisition\(session, workflow\.dataIntakeValidation\)/);
  assert.match(workflowAdvance, /startBoundedDataIntakeReacquisition\(session, models, chairAi\.id\)/);
  assert.match(automationResume, /dataIntakeRequestsBoundedReacquisition\(currentSession, currentSession\.workflow\.dataIntakeValidation\)/);
  assert.match(automationResume, /startBoundedDataIntakeReacquisition\(currentSession, models, activeChairAiModelId\)/);
  assert.doesNotMatch(methodText("retryWorkflowStage"), /startBoundedDataIntakeReacquisition/);

  // Termination: target/data-need/new-board epochs may zero the fuse, while
  // persistence keeps it monotonic inside one target signature.
  assert.match(targetReset, /invalidateWorkflowAfterResearchTarget/);
  assert.match(targetInvalidation, /workflow\.dataIntakeReacquisitionRounds = 0;/);
  assert.match(dataNeedReset, /workflow\.dataIntakeReacquisitionRounds = 0;/);
  assert.match(storageText, /dataIntakeReacquisitionRounds: Math\.max\(0, Number\(next\.dataIntakeReacquisitionRounds \?\? 0\) \|\| 0\)/);
  assert.match(storageText, /dataIntakeReacquisitionRounds: mergeTargetScopedCounter\(\s*latestWorkflow\.dataIntakeReacquisitionRounds,\s*incomingWorkflow\.dataIntakeReacquisitionRounds/);
  const rotationZeroing = orchestratorText.match(/dataIntakeReacquisitionRounds = 0/g) ?? [];
  assert.equal(rotationZeroing.length, 3);

  // Fail-closed contract surface: unknown/duplicate IDs and revalidation misuse are structure issues.
  assert.match(routingValidator, /unknown reacquisitionRequests Data-Need IDs/);
  assert.match(routingValidator, /duplicate reacquisitionRequests Data-Need IDs/);
  assert.match(revalidationValidator, /must not carry reacquisitionRequests/);
});

test("the recommendedResumeStage contract keeps exactly its two forward values at every clamp site", () => {
  assert.match(
    serverTypesText,
    /recommendedResumeStage\?: "derivation_plan" \| "program_data_preparation";/,
  );
  assert.match(
    orchestratorText,
    /const recommendedResumeStage = new Set\(\[\s*"derivation_plan",\s*"program_data_preparation",\s*\]\)\.has\(rawRecommendedResumeStage\)/,
  );
  assert.match(
    storageText,
    /recommendedResumeStage: \["derivation_plan", "program_data_preparation"\]\.includes\(/,
  );
  // The rotation return must never ride the authoritative resume-boundary persistence override.
  assert.doesNotMatch(serverTypesText, /recommendedResumeStage\?:[^;]*data_auto_acquisition/);
  const resumeBoundary = orchestratorText.includes("carriesAuthoritativeDataIntakeResumeBoundary")
    ? orchestratorText
    : storageText;
  assert.match(resumeBoundary, /carriesAuthoritativeDataIntakeResumeBoundary/);
  assert.doesNotMatch(
    storageText,
    /carriesAuthoritativeDataIntakeResumeBoundary[\s\S]{0,2000}?reacquisitionRequests/,
  );
});

test("every workflow field the engine writes survives the persistence rebuild", () => {
  // normalizeWorkflow rebuilds the workflow field by field. It has no top-level spread, so
  // a declared field it omits is dropped, and because normalizeSession runs on save as well
  // as load, such a field never reaches disk at all: every read of it sees undefined no
  // matter how many places write it. scientificRepairContext was dead that way while being
  // written at eleven repair-routing sites, so a stage re-entered as a repair carried no
  // statement of what it was repairing. This pins the whole surface rather than that one
  // field, because the failure is silent and the next omission would be just as quiet.
  const parse = (filePath: string, text: string) =>
    ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);

  const declared: string[] = [];
  const typesSource = parse("types.ts", serverTypesText);
  const visitTypes = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === "ResearchWorkflowState") {
      for (const member of node.members) {
        if (ts.isPropertySignature(member) && member.name && ts.isIdentifier(member.name)) {
          declared.push(member.name.text);
        }
      }
    }
    ts.forEachChild(node, visitTypes);
  };
  visitTypes(typesSource);
  assert.ok(declared.length > 100, "ResearchWorkflowState declarations were not found");

  const storageSource = parse("storage.ts", storageText);
  let rebuild: ts.FunctionDeclaration | undefined;
  const findRebuild = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "normalizeWorkflow") {
      rebuild = node;
    }
    ts.forEachChild(node, findRebuild);
  };
  findRebuild(storageSource);
  assert.ok(rebuild, "normalizeWorkflow was not found");

  // Only the top-level properties of the returned object count. Nested literals belong to
  // map callbacks and sub-objects, and crediting their keys would score a workflow field as
  // handled whenever it happened to share a name with one - a false pass in the one
  // direction that hides this defect.
  const returnedLiterals: ts.ObjectLiteralExpression[] = [];
  const findReturns = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression) {
      const expression = ts.isParenthesizedExpression(node.expression)
        ? node.expression.expression
        : node.expression;
      if (ts.isObjectLiteralExpression(expression)) {
        returnedLiterals.push(expression);
      }
    }
    ts.forEachChild(node, findReturns);
  };
  findReturns(rebuild);
  assert.ok(returnedLiterals.length > 0, "normalizeWorkflow returns no object literal");
  const literal = [...returnedLiterals].sort(
    (left, right) => right.properties.length - left.properties.length,
  )[0];

  const assigned = new Set<string>();
  for (const property of literal.properties) {
    if (ts.isPropertyAssignment(property) && property.name && ts.isIdentifier(property.name)) {
      assigned.add(property.name.text);
    } else if (ts.isShorthandPropertyAssignment(property)) {
      assigned.add(property.name.text);
    } else if (ts.isSpreadAssignment(property)) {
      // A whole-object spread would carry unlisted fields and make this contract vacuous.
      // A member spread such as ...next.someField does not, and is allowed.
      assert.ok(
        !ts.isIdentifier(property.expression),
        "normalizeWorkflow spreads a whole source object; this contract assumes an exhaustive rebuild",
      );
    }
  }

  // Fields deliberately absent, each with a compensating path that must still exist. An
  // entry here is a claim that the omission is covered, and the claim is checked below.
  const compensated: Record<string, string> = {
    manuscriptFigurePaths: "manuscriptFigurePathsRecovered",
    manuscriptFigureDisposition: "manuscriptFigureDispositionRecovered",
  };

  const dropped = declared.filter((field) => !assigned.has(field));
  const unexplained = dropped.filter((field) => !(field in compensated));
  assert.deepEqual(
    unexplained,
    [],
    `these declared workflow fields are dropped on every save: ${unexplained.join(", ")}`,
  );

  // An exemption must not become an excuse: the compensating recovery has to be present.
  for (const [field, recoveryMarker] of Object.entries(compensated)) {
    if (!dropped.includes(field)) {
      continue;
    }
    assert.match(
      storageText,
      new RegExp(recoveryMarker),
      `${field} is omitted from the rebuild and its compensating recovery is gone`,
    );
  }
});

test("Data Intake revalidation receives a closed prior verdict only as hash-bound history", () => {
  const generation = methodText("generateApiDataIntakeValidationArtifact");
  assert.match(generation, /sourceGateId === "data_intake_validation"/);
  assert.match(generation, /entry\.status === "closed" \|\| entry\.status === "superseded"/);
  assert.match(generation, /data-intake-prior-repair-packet/);
  assert.match(generation, /hash-bound historical verdict and artifact locators; not current acceptance authority/);
  assert.match(generation, /It never becomes current merely because its files still exist/);
  assert.match(generation, /author a new current Data Intake verdict/);
});

test("Code Generation upstream-closure pre-flight routes upstream instead of stranding the checkpoint", () => {
  const board = methodText("generateProgramBoard");
  // The deterministic pre-flight over already-accepted upstream artifacts must not
  // throw a plain error: nothing a code-generation retry does can change accepted
  // artifacts, so a plain throw strands the workflow at this checkpoint forever.
  const preflight = board.indexOf("cannot construct a closed validation context");
  assert.ok(preflight >= 0, "closure pre-flight is missing from generateProgramBoard");
  assert.match(
    board,
    /issue\.startsWith\("accepted Programming Plan"\)[\s\S]*?issue\.startsWith\("accepted Program Planning Handoff"\)/,
  );
  assert.match(board, /throw new CodeGenerationUpstreamRouteError\(closureRoute/);
  // The route derivation offers exactly the two upstream owners of these artifacts.
  assert.match(board, /\? "Programming Plan"\s*\n\s*: "Program Data Preparation"/);
  // And the pre-flight happens before any package generation spends an attempt.
  const generation = board.indexOf("this.generateProgramPackage(");
  assert.ok(generation > preflight, "closure pre-flight must run before package generation");
});

test("Upstream route to the Programming Plan checkpoint delivers the diagnosis to the notes that stage reads", () => {
  // The Programming Plan generation prompt reads programPlanUserFeedbackNotes, not
  // programUserFeedbackNotes; a routed-upstream diagnosis parked only in the latter
  // never reaches the stage that was asked to repair it.
  const routedBlock = orchestratorText.match(
    /if \(routedStage === "program_plan_feedback_choice"\) \{[\s\S]{0,900}?\n {12}\}/,
  );
  assert.ok(routedBlock, "program_plan_feedback_choice routed branch is missing");
  assert.match(routedBlock[0], /programPlanUserFeedbackNotes\.push\(exactApiRepairHandoff\)/);
});

test("a committed generation run re-arms its stage-rerun fuse and stale run kinds cannot arm the degraded directive", () => {
  // Charter 6.3 symmetry: the fuse counts consecutive failures, so a kind that
  // commits a completed run clears its own count (with an epoch bump so the
  // monotonic merge honours the reset), and the degraded-artifact directive can
  // only be armed by the kind of a run that is still burning its budget - never
  // by the stale kind of an already-completed run.
  const continuation = methodText("continueAutoResearchAfterGenerationRun");
  assert.match(continuation, /stageRerunFailures\?\.\[kind\] \?\? 0\) > 0/);
  // The reset itself lives in one helper that every commit path calls (M10): the
  // continuation is the post-run fallback, finalize resets in the same save as the
  // completion, and the manual commit paths reset too.
  assert.match(continuation, /resetStageRerunFuseForCommittedKind\(latestSavedSession, kind, runId\)/);
  const reset = functionText("resetStageRerunFuseForCommittedKind");
  assert.match(reset, /delete rounds\[kind\]/);
  assert.match(reset, /delete labels\[kind\]/);
  assert.match(reset, /stageRerunFuseResetEpochs = fuseEpochs/);
  assert.match(reset, /fuseEpochs\[kind\] = \(fuseEpochs\[kind\] \?\? 0\) \+ 1/);

  const arming = orchestratorText.match(
    /const activeRunKind = session\.workflow\.generationRun\?\.status !== "completed"[\s\S]{0,200}?undefined;/,
  );
  assert.ok(arming, "degraded-directive arming must exclude completed (stale) run kinds");
});

test("an engine-timeout abort is accounted as a run failure, never swallowed as an operator stop", () => {
  // The generation-run catch used to treat EVERY abort as silent: an operator
  // stop and a supersede have their own accounting, but a watchdog abort (time
  // budget / no-progress) left the session persisted as running, and the next
  // reconcile pass orphan-marked it with a fabricated "server restarted"
  // attribution. The catch must route timeout aborts into ordinary failure
  // accounting with the watchdog's real reason.
  const idx = orchestratorText.indexOf("const engineTimeoutAbort =");
  assert.ok(idx >= 0, "the engine-timeout abort classifier is missing from the run catch");
  const region = orchestratorText.slice(idx - 1200, idx + 1200);
  assert.match(region, /time budget\|made no progress/);
  assert.match(region, /!engineTimeoutAbort &&\s*\n\s*\(runtime\.signal\.aborted/);
  // and the orphan-mark wording no longer asserts a restart it cannot know
  assert.doesNotMatch(orchestratorText, /has no active runtime[^(]*likely because the server restarted/);
});

test("a back-half payload contract failure becomes a recorded checkpoint, never an escaped throw", () => {
  // Observed live: a Manuscript Review mechanical-completeness failure thrown
  // from the dual-artifact repair path escaped the resumeOnce back-half
  // auto-drive, leaving the session parked with no failure record and
  // resume_auto returning HTTP 500. The repair-failure throw must be a typed
  // contract error, and the synthetic-continue call site must convert exactly
  // that type into an operator checkpoint (message + activity + auto pause).
  assert.match(
    orchestratorText,
    /throw workflowArtifactContractError\(\s*`\$\{stageLabel\} remained mechanically incomplete after one API repair/,
  );
  const driveIdx = orchestratorText.indexOf("const backHalfAutoDriveStages");
  assert.ok(driveIdx >= 0, "back-half auto-drive stage list is missing");
  const driveRegion = orchestratorText.slice(driveIdx, driveIdx + 4200);
  assert.match(driveRegion, /catch \(error\) \{/);
  assert.match(driveRegion, /error instanceof WorkflowArtifactContractError/);
  assert.match(driveRegion, /autoResearchEnabled = false/);
  assert.match(driveRegion, /logMessageActivity/);
});

test("byte-identical artifact-access planner responses stop the round budget early", () => {
  // A caller that replays one fixed answer (or a stuck model) used to burn all
  // twelve access rounds per stage with fails=0 and got=0. Three identical
  // responses in a row must terminate the conversation into the lossless
  // prompt fallback instead.
  assert.match(orchestratorText, /MAX_IDENTICAL_PLANNER_RESPONSES = 3/);
  const idx = orchestratorText.indexOf("identicalPlannerResponseStreak >= MAX_IDENTICAL_PLANNER_RESPONSES");
  assert.ok(idx >= 0, "identical-response early-termination guard is missing");
  const region = orchestratorText.slice(idx, idx + 600);
  assert.match(region, /byte-identical artifact-access planning responses/);
  assert.match(region, /break;/);
});

test("configured authors must be carried by the manuscript author declaration", () => {
  // Observed live: a session with configured authors accepted a manuscript whose
  // \author{} was empty — an unsubmittable paper slipped through silently. The
  // manuscript apply path must reject mechanically when any configured author
  // name is absent from the LaTeX (the authors are supplied in the request, so
  // this is transport completeness, not scientific judgment).
  const idx = orchestratorText.indexOf("const missingConfiguredAuthorNames");
  assert.ok(idx >= 0, "configured-author completeness check is missing from the draft applier");
  const region = orchestratorText.slice(idx - 600, idx + 1200);
  assert.match(region, /session\.authors/);
  assert.match(region, /\\author\b/);
  assert.match(region, /author declaration must reproduce every configured author/);
});

test("cite keys are canonicalized against the staged bibliography before compilation", () => {
  // The citation gates treat "key" and "keyvN" as one identity, but bibtex is
  // byte-exact, so an accepted manuscript could still print [?] for a version-
  // suffix mismatch (observed live). Compilation must first rewrite such keys
  // to the staged bibliography's exact form — a pure transport alignment.
  assert.match(orchestratorText, /canonicalizeLatexCiteKeysAgainstBibliography\(\s*latex/);
  const callIdx = orchestratorText.indexOf("this.canonicalizeLatexCiteKeysAgainstBibliography(latexContent");
  assert.ok(callIdx >= 0, "exportWorkflowLatexArtifact must canonicalize cite keys before styling");
  const region = orchestratorText.slice(callIdx - 800, callIdx + 800);
  assert.match(region, /references\.bib/);
  assert.match(region, /applyWorkflowHeadingStyleToCompleteLatexDocument\(citeCanonicalLatex\)/);
});

test("v4 scheduling has no legacy-session heartbeat or hidden upstream driver", () => {
  assert.doesNotMatch(serverIndexText, /AUTO_RESEARCH_HEARTBEAT_MS|autoResearchHeartbeatInFlight|heartbeatTimer/);
  assert.match(serverIndexText, /new V4OriginalWorkspaceRuntime\(/);
  assert.match(serverIndexText, /app\.use\("\/api", enforceV4RuntimeApiSurface\)/);
});

test("a self-referencing artifact marker never registers as a transport alias", async () => {
  // Observed live: a byte-identical AP_ARTIFACT_REFERENCE whose id equals its
  // duplicate_of put an identity mapping into artifactAliasToCanonicalId, and the
  // alias validators then rejected the canonical id itself ("use canonical X"
  // where X was the rejected id) - an unwinnable repair loop. Identity is not an
  // alias: the builder must skip self-references, and validators must forgive an
  // identity mapping if one ever reaches them from older data.
  const { collectWorkflowArtifactAliasIdentityMap } = await import("../src/services/workflowPromptInput");
  const sha = "a".repeat(64);
  const shaB = "b".repeat(64);
  const content = [
    '[[AP_ARTIFACT_BEGIN {"id":"prepared-data-x","label":"x","sha256":"' + sha + '","artifactClass":"canonical"}]]',
    "body",
    "[[AP_ARTIFACT_END id=prepared-data-x]]",
    "[[AP_ARTIFACT_REFERENCE id=prepared-data-x duplicate_of=prepared-data-x sha256=" + sha + "]]",
    '[[AP_ARTIFACT_BEGIN {"id":"canon-y","label":"y","sha256":"' + shaB + '","artifactClass":"canonical"}]]',
    "body2",
    "[[AP_ARTIFACT_END id=canon-y]]",
    "[[AP_ARTIFACT_REFERENCE id=alias-y duplicate_of=canon-y sha256=" + shaB + "]]",
  ].join(String.fromCharCode(10));
  const aliases = collectWorkflowArtifactAliasIdentityMap(content);
  assert.equal(aliases["prepared-data-x"], undefined, "self-reference must not become an alias");
  assert.equal(aliases["alias-y"], "canon-y", "a genuine byte-identical alias still maps to its canonical id");
  // Validator-side forgiveness: the alias rejections must be guarded by canonicalId !== id.
  assert.match(programPreparationText, /canonicalId && canonicalId !== id/);
  assert.match(programPreparationText, /canonicalId && canonicalId !== artifactId/);
});

test("manual/API and automatic Target-Novelty acceptance invalidate changed downstream authority", () => {
  const manualNovelty = methodText("applyManualIdeaNoveltyCheck");
  const background = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");

  assert.match(manualNovelty, /workflow\.stage === "idea_selected"/);
  assert.match(manualNovelty, /workflow\.researchTargetAcceptanceId/);
  assert.match(manualNovelty, /applyResearchTargetNoveltyGateVerdict\(/);
  assert.match(
    manualNovelty,
    /targetNoveltyAuthorityChanged[\s\S]{0,300}invalidateWorkflowAfterResearchTarget\(/,
  );
  assert.match(
    background,
    /targetNoveltyAuthorityChanged[\s\S]{0,300}invalidateWorkflowAfterResearchTarget\(/,
  );
  assert.match(background, /preserveActiveGenerationRun: true/);
});

test("publication viability uses one classifier and a destructive Idea Generation return clears the full board root", () => {
  const manualTarget = methodText("applyManualResearchTargetContract");
  const background = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  const classifier = functionText("classifyResearchTargetPublicationViability");
  const transition = functionText("applyResearchTargetPublicationViabilityGateVerdict");

  assert.match(classifier, /viability === "return_to_idea_generation"/);
  assert.match(classifier, /repairStage === "idea_generation_confirmation"/);
  assert.match(transition, /reserveValidationGateRepairAttempt\([\s\S]*"publication_viability"/);
  assert.match(transition, /queueExhaustedValidationGateDecision\(/);
  for (const implementation of [manualTarget, background]) {
    assert.match(implementation, /classifyResearchTargetPublicationViability\(/);
    assert.match(implementation, /applyResearchTargetPublicationViabilityGateVerdict\(/);
    assert.match(
      implementation,
      /(?:publicationViability\.repairStage|publicationViabilityRepairStage) === "idea_generation_confirmation"[\s\S]{0,450}clearWorkflowArtifactsAfterIdeaBoardChange\(/,
    );
    assert.match(implementation, /ideaLedger = \[\]/);
  }
});

test("every direct canonical repair writer is guarded before it mutates accepted artifacts", () => {
  const delegations = [
    ["applyManualDataNeedCheck", "applyManualDataNeedCheckWithoutRepairRollback"],
    ["applyManualDataContract", "applyManualDataContractWithoutRepairRollback"],
    ["applyManualDataIntakeValidation", "applyManualDataIntakeValidationWithoutRepairRollback"],
    ["applyManualBoundedDerivationPlan", "applyManualBoundedDerivationPlanWithoutRepairRollback"],
    ["applyManualBoundedDerivationExecution", "applyManualBoundedDerivationExecutionWithoutRepairRollback"],
    ["applyManualDerivationReview", "applyManualDerivationReviewWithoutRepairRollback"],
    ["applyManualCalculationNeedCheck", "applyManualCalculationNeedCheckWithoutRepairRollback"],
    ["applyManualBoundedProgrammingPlan", "applyManualBoundedProgrammingPlanWithoutRepairRollback"],
    ["applyProgramDataPreparation", "applyProgramDataPreparationWithoutRepairRollback"],
    ["applyManualBoundedCodeGeneration", "applyManualBoundedCodeGenerationWithoutRepairRollback"],
    ["applyManualBoundedProgramExecution", "applyManualBoundedProgramExecutionWithoutRepairRollback"],
    ["applyManualComputationReview", "applyManualComputationReviewWithoutRepairScopeCleanup"],
    ["applyManualEvidenceLedger", "applyManualEvidenceLedgerWithoutRepairScopeCleanup"],
    ["applyManualClaimReconciliation", "applyManualClaimReconciliationWithoutRepairScopeCleanup"],
    ["applyManualManuscriptDraft", "applyManualManuscriptDraftWithoutRepairRollback"],
  ] as const;
  for (const [publicMethod, implementationMethod] of delegations) {
    const wrapper = methodText(publicMethod);
    assert.match(wrapper, /withCanonicalRepairTargetRollback\(/, `${publicMethod} must acquire rollback first`);
    assert.match(wrapper, new RegExp(`${implementationMethod}\\(`));
  }

  const automaticWrapper = methodText("runWorkflowGenerationInBackground");
  assert.match(automaticWrapper, /runWorkflowGenerationInBackgroundWithoutRepairRollback\(/);
  assert.doesNotMatch(automaticWrapper, /withCanonicalRepairTargetRollback\(/);

  const automaticFinalizer = methodText("finalizeGenerationRunSession");
  assert.match(automaticFinalizer, /runSessionMutation\(/);
  assert.match(automaticFinalizer, /prepareCanonicalRepairTargetRollback\(/);
  assert.match(automaticFinalizer, /prepareCanonicalRepairPromotion\(/);

  const targetRegistry = methodText("canonicalRepairTargetArtifactPaths");
  assert.match(targetRegistry, /"derivation-plan", "plan"/);
  assert.match(targetRegistry, /"derivation-review", "theory-derivation-addendum"/);
  assert.match(targetRegistry, /"derivation-execution", "derivation", "theory-derivation-addendum"/);
  const rollback = methodText("prepareCanonicalRepairTargetRollback");
  assert.match(rollback, /prepareWorkflowStageArtifactRollback\(session, stageLabel\)/);
  const stageRollback = methodText("prepareWorkflowStageArtifactRollback");
  assert.match(stageRollback, /has no declared artifact rollback scope/);
  assert.match(stageRollback, /captureRootProgramBaseline\(\)/);
  assert.match(stageRollback, /programPackageRelativePaths\(\)/);
});

test("manual Programming Plan uses the accepted Handoff and the same validator before any write", () => {
  const implementation = methodText("applyManualBoundedProgrammingPlanWithoutRepairRollback");
  const handoffRead = implementation.indexOf("readWorkflowJsonRecord");
  const contextBuild = implementation.indexOf("buildProgramPlanValidationContext");
  const validation = implementation.indexOf("validateProgramPlanArtifactJson");
  const canonicalRepair = implementation.indexOf("prepareManualCanonicalRepairReceipt");
  const firstArtifactWrite = implementation.indexOf("writeWorkflowLatexArtifactText");

  assert.ok(handoffRead >= 0, "manual Programming Plan must read the accepted Handoff");
  assert.ok(contextBuild > handoffRead, "manual Programming Plan must build validation from that Handoff");
  assert.ok(validation > handoffRead, "manual Programming Plan must invoke the shared validator");
  assert.ok(canonicalRepair > validation, "validation must precede canonical repair promotion");
  assert.ok(firstArtifactWrite > validation, "validation must precede artifact writes");
  assert.match(implementation, /throw workflowArtifactContractError\(/);
});

test("Program Data Preparation is candidate-first through support-file and receipt acceptance", () => {
  const preparation = methodText("applyProgramDataPreparationWithoutRepairRollback");
  assert.match(preparation, /\.program-data-preparation\.pending-\$\{randomUUID\(\)\}/);
  assert.match(preparation, /acceptedArtifactPath/);
  assert.match(preparation, /collectWorkflowFilePromotionEntries\(/);
  assert.match(preparation, /preparedCanonicalRepair\?\.entries/);
  assert.match(preparation, /promoteAndCommitWorkflowFiles\(/);
  assert.match(preparation, /readSessionAuthorityRecord\(/);
  assert.match(preparation, /workflowAuthorityCommitToken\(latestSession\) !== launchAuthorityToken/);
  assert.match(preparation, /finalizeCanonicalRepairPacketFile\(/);
  assert.match(preparation, /fs\.rm\(artifactDirectory, \{ recursive: true, force: true \}\)/);
  assert.doesNotMatch(
    preparation,
    /const artifactDirectory = path\.join\(workspacePath, "autophysicist-output", session\.id, "program-data-preparation"\)/,
  );
});

test("the source prompt layering policy is pinned per session and threaded to every package builder", () => {
  const clientTypesText = fs.readFileSync(path.join(projectRoot, "src/types.ts"), "utf8");
  const sourceBundleText = fs.readFileSync(path.resolve("src/utils/sourceBundle.ts"), "utf8");
  // Additive type field on both sides; new sessions pin v2; the rebuild carries it and drops junk.
  assert.match(serverTypesText, /sourcePromptPolicyVersion\?: "v1" \| "v2";/);
  assert.match(clientTypesText, /sourcePromptPolicyVersion\?: "v1" \| "v2";/);
  assert.match(storageText, /sourcePromptPolicyVersion: "v2",/);
  assert.match(
    storageText,
    /sourcePromptPolicyVersion: next\.sourcePromptPolicyVersion === "v2"\s*\? "v2"\s*: next\.sourcePromptPolicyVersion === "v1"\s*\? "v1"\s*: undefined,/,
  );
  // Legacy default is v1; support text is a distinct promptRole that never enters chunk assembly.
  assert.match(sourceBundleText, /DEFAULT_SOURCE_PROMPT_POLICY_VERSION: SourcePromptPolicyVersion = "v1"/);
  assert.match(sourceBundleText, /promptRole: "source_text" \| "asset_text" \| "support_text";/);
  assert.match(sourceBundleText, /\.filter\(\(filePath\) => bundle\.files\.find\(\(file\) => file\.path === filePath\)\?\.promptRole === "source_text"\)/);
  assert.match(sourceBundleText, /SUPPORT TEXT FILES \(inventory-only\)/);
  assert.match(sourceBundleText, /promptRole !== "source_text" && promptRole !== "support_text"/);
  assert.doesNotMatch(sourceBundleText, /\.filter\(\(entry\) => !entry\.includedInPrompt\)/);

  // Every orchestrator call site passes the session's pinned policy. A single omission rebuilds the
  // other policy's chunk ids and hard-blocks the Literature gate on reviewedChunkIds mismatch.
  const callPattern = /\b(buildWorkflowSourceInputPackage|buildSourceFormulaLedgerContext)\(/g;
  const calls = [...orchestratorText.matchAll(callPattern)].filter((match) => {
    const lineStart = orchestratorText.lastIndexOf("\n", match.index ?? 0) + 1;
    return !orchestratorText.slice(lineStart, match.index).includes("async function ");
  });
  assert.ok(calls.length >= 12, `expected the package builders to be called at every source-consuming stage, saw ${calls.length}`);
  for (const match of calls) {
    const argumentText = orchestratorText.slice(match.index, (match.index ?? 0) + 400);
    assert.match(
      argumentText,
      /^\w+\(\s*(?:documents, sourcePromptPolicyVersion|(?:session|latestSession)\.documents,\s*(?:session|latestSession)\.workflow\.sourcePromptPolicyVersion)/,
      `call at offset ${match.index} does not pass sourcePromptPolicyVersion: ${argumentText.slice(0, 160)}`,
    );
  }
  assert.match(orchestratorText, /buildSourceBundleFromArchive\(archiveBuffer, bundleOptions\)/);
  assert.match(
    orchestratorText,
    /bundleOptions = \{ promptPolicyVersion: resolveSourcePromptPolicyVersion\(sourcePromptPolicyVersion\) \}/,
  );
  assert.equal((orchestratorText.match(/buildSourceBundleFromSingleText\(/g) ?? []).length, 2);
  assert.equal((orchestratorText.match(/bundleOptions,\n\s*\)/g) ?? []).length, 2);
  // The upload path keeps v1 semantics (no policy argument) and bibliography bytes are still extracted
  // by the independent archive scan, so source_bibliography.bib does not depend on the policy.
  assert.match(serverIndexText, /buildSourceBundleFromArchive\(buffer\)/);
  assert.doesNotMatch(serverIndexText, /buildSourceBundleFromArchive\(buffer, /);
  assert.match(orchestratorText, /function extractBibliographyTextsFromTarBuffer\(buffer: Buffer\): string\[\]/);
});

test("inherited v3 compatibility: style/class layering is a mechanical policy-v2 pass that only widens what stays in the prompt", () => {
  const sourceBundleText = fs.readFileSync(path.resolve("src/utils/sourceBundle.ts"), "utf8");
  const charterText = fs.readFileSync(path.join(projectRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");
  // The pass runs after reachability, only for v2 multi-file bundles; v1 and single-text never enter it.
  assert.match(
    sourceBundleText,
    /if \(promptPolicyVersion === "v2" && sourceType === "tar_archive"\) \{\n\s*applyStyleSupportTextLayering\(files, archiveEntries, mainFile !== undefined\);/,
  );
  assert.match(sourceBundleText, /STYLE_TEXT_EXTENSIONS = new Set\(\[".sty", ".cls"\]\)/);
  assert.match(sourceBundleText, /STYLE_CONFIGURATION_TEXT_EXTENSIONS = new Set\(\[".cfg", ".def", ".clo"\]\)/);
  // Only new definitions count; \renewcommand and \let are never matched as definitions.
  const definitionPattern = sourceBundleText.match(/TEX_NEW_COMMAND_DEFINITION_PATTERN =\n\s*(\/.*\/g);/)?.[1] ?? "";
  assert.match(definitionPattern, /newcommand\|providecommand\|DeclareMathOperator/);
  assert.match(definitionPattern, /DeclareRobustCommand\|NewDocumentCommand/);
  assert.match(definitionPattern, /\\\\def/);
  assert.doesNotMatch(definitionPattern, /renewcommand|RenewDocumentCommand|\\\\let/);
  // Style reachability retains its mechanical math scan; chunking now uses the
  // source-bound lexical catalog so declared aliases are protected as well.
  assert.match(sourceBundleText, /const catalog = preserveDisplayEnvironment \? scanTexDisplays\(file.content\) : undefined;/);
  assert.match(sourceBundleText, /TEX_DISPLAY_MATH_ENVIRONMENT_PATTERN = new RegExp\(\n\s*`[^`]*\$\{TEX_DISPLAY_MATH_ENVIRONMENT_ALTERNATION\}/);
  assert.match(sourceBundleText, /from "\.\/texDisplay\.js"/);
  assert.match(sourceBundleText, /catalog\?\.displays/);
  // Inline `$` pairing is local: verbatim spans are blanked first and an inline segment never crosses a
  // paragraph boundary, so one stray `$` cannot hide every later math-mode use of a command.
  assert.match(sourceBundleText, /\.replace\(TEX_VERBATIM_SPAN_PATTERN, blankTexSpanPreservingNewlines\)/);
  assert.match(sourceBundleText, /if \(char === "\\n" && \(open === "\$" \|\| open === "\\\\\("\)\) \{/);
  // A bundle with no body TeX file is left as classified instead of losing all of its prompt source text.
  assert.match(sourceBundleText, /if \(!bodyTexFiles\.length\) return;/);
  // Demotion never touches a file another retained file reaches, and archive entries mirror the final role.
  assert.match(sourceBundleText, /!protectedPaths\.has\(reached\.path\) &&\n\s*!definesUsedCommand\(reached\)/);
  assert.match(sourceBundleText, /entry\.includedInPrompt = file\.promptRole === "source_text";/);
  assert.match(charterText, /Style and class files of a multi-file bundle are treated the\nsame way unless they newly define a command/);
  // The charter's stability promise is scoped to the definition a session was created under: a policy
  // version may gain layering rules, and a session created before such a rule rebuilds its digest once.
  assert.match(charterText, /never\nshift for a session created under the current definition of its pinned policy/);
  assert.match(charterText, /rebuilds\s+its source digest once from the same pinned policy/);
});

test("inherited v3 compatibility: back-half in-transport validators, contract-error propagation, and accepted-artifact reuse are wired", () => {
  // (a) Derivation Execution: one shared contract feeds the transport validator and the post-call gate,
  // the identity binds plan/coverage/ledger ids, and a typed contract rejection is never re-read as a
  // truncated transport for the bounded continuation.
  const derivationBoard = methodText("generateDerivationBoard");
  assert.match(derivationBoard, /const derivationArtifactJsonValidationId = buildDerivationExecutionArtifactJsonValidationId\(\{/);
  assert.match(derivationBoard, /artifactJsonValidationId: derivationArtifactJsonValidationId,/);
  assert.match(
    derivationBoard,
    /validateArtifactJson: \(artifactJson\) =>\s*collectDerivationExecutionArtifactIssues\(artifactJson, derivationValidationOptions\),/,
  );
  assert.match(
    derivationBoard,
    /requireCompleteApiAuthoredDerivationPayload\(\s*parsed,[\s\S]*?derivationValidationOptions,\s*\);/,
  );
  const continuationGuardIndex = derivationBoard.indexOf("if (error instanceof WorkflowArtifactContractError) {");
  const continuationIndex = derivationBoard.indexOf("const continuationEligible =");
  assert.ok(
    continuationGuardIndex >= 0 && continuationIndex > continuationGuardIndex,
    "the contract-error rethrow precedes the continuation regex",
  );
  const derivationPrompt = functionText("buildDerivationGenerationPrompt");
  assert.match(derivationPrompt, /buildDerivationPlanCoverageKeyPairs\(planCoverageIndex\)/);
  assert.match(derivationPrompt, /sourceLedgerEntryIds\.join\(", "\)/);
  assert.match(derivationPrompt, /Classify each listed id exactly once as a sourceEntryId\. A duplicate sourceEntryId, and any listed id left unclassified, is rejected mechanically/);
  assert.doesNotMatch(derivationPrompt, /extra (?:ledger )?id[^\n]*rejected|additional id[^\n]*rejected/i);
  const derivationContractText = fs.readFileSync(path.resolve("src/services/derivationExecutionContract.ts"), "utf8");
  assert.match(derivationContractText, /export function collectDerivationExecutionArtifactIssues\(/);
  assert.match(
    derivationContractText,
    /export function validateDerivationExecutionArtifactJson\([\s\S]*?const issues = collectDerivationExecutionArtifactIssues\(value, options\);/,
  );

  // (b) Theory Derivation Addendum: constant identity, the shared validator, and the prompt table
  // generated from the validator's own pattern constant.
  const addendum = methodText("generateAndExportTheoryDerivationAddendum");
  assert.match(
    addendum,
    /artifactJsonValidationId: THEORY_DERIVATION_ADDENDUM_ARTIFACT_JSON_VALIDATION_ID,\s*validateArtifactJson: validateTheoryDerivationAddendumArtifactJson,/,
  );
  assert.match(constantText("THEORY_DERIVATION_ADDENDUM_ARTIFACT_JSON_VALIDATION_ID"), /"theory-derivation-addendum-v1"/);
  const addendumRequirements = functionText("buildTheoryDerivationAddendumRequirements");
  assert.match(addendumRequirements, /\.\.\.buildTheoryDerivationAddendumForbiddenTermTable\(\)/);
  assert.match(addendumRequirements, /adopted-from-source requires at least one sourceLocators entry/);
  assert.match(functionText("buildTheoryDerivationAddendumForbiddenTermTable"), /THEORY_DERIVATION_ADDENDUM_BODY_METADATA_PATTERNS\.map/);

  // (c) Computation Review: the collector rides the review audit options with a packet-bound identity.
  const computationReview = methodText("generateApiComputationReviewPayload");
  assert.match(
    computationReview,
    /artifactJsonValidationId: buildComputationReviewArtifactJsonValidationId\(\s*expectedComputationRepairIssues,\s*\),/,
  );
  assert.match(
    computationReview,
    /validateArtifactJson: \(artifactJson\) =>\s*collectComputationReviewArtifactIssues\(artifactJson, \{\s*expectedRepairIssues: expectedComputationRepairIssues,\s*\}\),/,
  );
  assert.match(functionText("collectComputationReviewArtifactIssues"), /expectedRepairIssueById/);

  // (d)(e) Evidence Synthesis: both calls carry their collector; the builders keep the alias line.
  const inventoryGeneration = methodText("generateApiEvidenceLedgerPayload");
  assert.match(
    inventoryGeneration,
    /artifactJsonValidationId: EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,\s*validateArtifactJson: collectEvidenceLedgerArtifactIssues,/,
  );
  assert.match(inventoryGeneration, /entry\.kind aliases literature and literature_evidence are read as source/);
  const claimDecisionGeneration = methodText("generateApiClaimReconciliationPayload");
  assert.match(
    claimDecisionGeneration,
    /artifactJsonValidationId: CLAIM_RECONCILIATION_ARTIFACT_JSON_VALIDATION_ID,\s*validateArtifactJson: collectClaimReconciliationArtifactIssues,/,
  );
  assert.match(claimDecisionGeneration, /every decision needs sourceClaim and rationale/);
  assert.match(claimDecisionGeneration, /is a legitimate outcome of this stage/);
  assert.match(functionText("collectEvidenceLedgerArtifactIssues"), /rawRepairRoute === "research_contract" \? "research_target_contract" : rawRepairRoute/);
  assert.match(functionText("buildApiAuthoredEvidenceLedgerArtifact"), /rawRepairRoute === "research_contract"/);

  // (f) prompt-only rules: Derivation Review journalLevelChecks non-empty; Calculation-Need Check's
  // eight bounded non-empty rules; the existing repairRoute display string is untouched.
  const derivationReview = methodText("generateApiDerivationReviewPayload");
  assert.match(derivationReview, /journalLevelChecks must be a non-empty array/);
  const calculationNeed = methodText("generateApiCalculationNeedCheckPayload");
  assert.match(
    calculationNeed,
    /MECHANICAL NON-EMPTY RULES for status=bounded_calculation_required: requiredCalculations, requiredInputs, expectedOutputs, readinessChecks, numericalSpecification\.equations, numericalSpecification\.boundaryInitialConditions, numericalSpecification\.convergenceRequirements, and numericalSpecification\.outputContracts/,
  );
  assert.equal((calculationNeed.match(/repairRoute: "none \| Derivation Plan \| Data Intake Validation"/g) ?? []).length, 1);

  // (g) chair failover: the contract error is rethrown before the abort check and the failover branch.
  const failover = methodText("completeWorkflowStageWithChairFailover");
  const failoverGuardIndex = failover.indexOf("if (error instanceof WorkflowArtifactContractError) {");
  const abortCheckIndex = failover.indexOf("if (signal?.aborted || isStopLikeWorkflowError(error)) {");
  const failoverBranchIndex = failover.indexOf("shouldAutoFailoverWorkflowChair(error)");
  assert.ok(failoverGuardIndex >= 0 && abortCheckIndex > failoverGuardIndex && failoverBranchIndex > abortCheckIndex);

  // (h) accepted-artifact reuse: the record carries the evidence hash and contract identity, the
  // transport consults the finder before Phase 1, and both bindings state the resumption.
  const dualTransport = functionText("completeSplitWorkflowDualArtifact");
  const finderIndex = dualTransport.indexOf("await findReusableAcceptedDualArtifactJson({");
  // The Phase 1 call may go out on the local-first-stripped copy of the stage messages
  // (jsonPhaseMessages.messages); the reuse finder still runs on the original messages first.
  const phase1Index = dualTransport.search(
    /appendWorkflowOutputPhaseInstruction\((?:jsonPhaseMessages\.)?messages, jsonPhaseInstruction\)/,
  );
  assert.ok(finderIndex >= 0 && phase1Index > finderIndex, "the finder runs before the Phase 1 call");
  const acceptedRecordWrite = dualTransport.slice(
    dualTransport.indexOf('"accepted-artifact-json.json"'),
    dualTransport.indexOf('"dual-artifact-binding.json"'),
  );
  assert.match(acceptedRecordWrite, /originalEvidenceSha256,/);
  assert.match(acceptedRecordWrite, /artifactJsonValidationId: acceptedArtifactJsonValidationId/);
  assert.equal((dualTransport.match(/acceptedArtifactJsonReuse: acceptedArtifactJsonReuse \?\? null,/g) ?? []).length, 2);
  const finder = functionText("findReusableAcceptedDualArtifactJson");
  assert.match(finder, /existsSync\(path\.join\(directory, DUAL_ARTIFACT_BINDING_FILE_NAME\)\)/);
  assert.match(finder, /isReusableAcceptedDualArtifactJsonEnvelope\(envelope, input\)/);
  assert.match(finder, /input\.validateArtifactJson\?\.\(artifactJson\)/);
  // Resumption is scoped to the session's own call-input root, names the Phase 1 author, and
  // clears the stage's rejected-artifact sidecar on the resumed path as well as the authored one.
  assert.match(finder, /if \(!input\.auditOptions\?\.sessionId\) \{\s*return undefined;/);
  assert.match(dualTransport, /phase1ModelId: reusableAccepted\.modelId \?\? null,/);
  const sidecarClearIndex = dualTransport.indexOf("await clearWorkflowRejectedArtifactJson(stageLabel, auditOptions);");
  const reuseRecordIndex = dualTransport.indexOf("const acceptedArtifactJsonReuse = reusableAccepted");
  assert.ok(
    sidecarClearIndex >= 0 && reuseRecordIndex > sidecarClearIndex,
    "the sidecar is cleared once, after both the authored and the resumed acceptance paths",
  );
  assert.equal((dualTransport.match(/await clearWorkflowRejectedArtifactJson\(stageLabel, auditOptions\);/g) ?? []).length, 1);
  assert.match(functionText("isReusableAcceptedDualArtifactJsonEnvelope"), /originalEvidenceSha256/);
  assert.match(designCharterText, /Eight back-half artifact calls validate the API-authored artifactJson inside the split\s+transport/);
  // Manuscript Review is the eighth: its identity binds the tex/bib/plan SHA-256s, its facts are
  // computed once, and every conjunct defect is emitted together before the gate.
  assert.match(designCharterText, /Manuscript Review\s+\(identity `manuscript-review-static-<sha16 of the SHA-256s of the manuscript TeX, the\s+staged references\.bib, and the citation plan>`/);
  assert.match(designCharterText, /`buildManuscriptCitationFacts` in\s+`manuscriptReviewEvidence\.ts`/);
  assert.match(designCharterText, /travels in the payload as `frozenCitationFacts`/);
  assert.match(designCharterText, /contradiction fails the stage as a `WorkflowArtifactContractError` BEFORE the call/);
  assert.match(designCharterText, /Manuscript Draft citation precheck:/);
  assert.match(designCharterText, /`manuscriptDraftCitationPrecheckRounds` \(max-merged on save\)/);
  assert.match(designCharterText, /acceptedArtifactJsonReuse/);
  assert.match(designCharterText, /Resumption is scoped to the session's own call-input root/);
});

test("inherited v3 compatibility: Data Intake Validation shares one candidate collector across the transport closure, the post-call gate, and the manual channel", () => {
  // (a) Generator: identity, retry-repair offer, the hook, and the closure ride the transport;
  // the post-call gate calls the same collector with the same inputs and keeps no inline copy.
  const generation = methodText("generateApiDataIntakeValidationArtifact");
  assert.match(
    generation,
    /const dataIntakeArtifactJsonValidationId = buildDataIntakeValidationArtifactJsonValidationId\(session\.workflow\);/,
  );
  assert.match(
    generation,
    /this\.resolveWorkflowStageRetryRepairContext\(\s*session,\s*DATA_INTAKE_VALIDATION_STAGE_LABEL,\s*dataIntakeArtifactJsonValidationId,\s*\)/,
  );
  assert.match(generation, /\.\.\.buildWorkflowStageRetryRepairPromptSection\(retryRepair\),/);
  assert.match(generation, /JSON\.stringify\(buildDataIntakeRevalidationContext\(session\.workflow\), null, 2\)/);
  assert.match(generation, /artifactJsonValidationId: dataIntakeArtifactJsonValidationId,/);
  assert.match(generation, /materializeArtifactJson: materializeDataIntakeValidationArtifactJson,/);
  assert.match(
    generation,
    /validateArtifactJson: \(artifactJson\) =>\s*collectDataIntakeCandidateArtifactIssues\(artifactJson, session\.workflow, dataIntakeIdentityDefaults\),/,
  );
  assert.match(
    generation,
    /const candidateIssues = collectDataIntakeCandidateArtifactIssues\(\s*artifactRecord,\s*session\.workflow,\s*dataIntakeIdentityDefaults,\s*\);/,
  );
  assert.match(
    generation,
    /normalizeDataIntakeValidationArtifactInput\(\s*applyDataIntakeValidationIdentityDefaults\(artifactRecord, dataIntakeIdentityDefaults\),\s*\)/,
  );
  assert.doesNotMatch(generation, /collectDataIntakeRoutingStructureIssues\(|collectDataIntakeRevalidationStructureIssues\(/);
  // Prompt: the formula, the initial-validation and revalidation constraints, the partition rule.
  assert.match(generation, /loadBearingUsabilityStatus is derived mechanically from your validationRecords and bound by the engine before validation/);
  assert.match(generation, /Initial validation constraint: when the mechanical revalidation context below reports downstreamDataConsumersExist=false and activeRepairTargetIsDataIntakeValidation=false/);
  assert.match(generation, /Revalidation constraint: when either of those flags is true/);
  assert.match(generation, /accepted and accepted_with_limitations decisions go in acceptedDataNeedIds; deferred_optional and unresolved decisions go in unresolvedDataNeedIds/);

  // (b) Manual channel: the same collector, surfaced verbatim, no inline copy.
  const manual = methodText("applyManualDataIntakeValidationWithoutRepairRollback");
  assert.match(manual, /const candidateIssues = collectDataIntakeCandidateArtifactIssues\(artifactRecord, workflow\);/);
  assert.match(manual, /Manual Data Intake Validation cannot be routed safely: \$\{candidateIssues\.join\("; "\)\}/);
  assert.doesNotMatch(manual, /collectDataIntakeRoutingStructureIssues\(|collectDataIntakeRevalidationStructureIssues\(/);

  // (c) Collector, formula, hook: one normalizer, one formula, no second copy of either.
  const collector = functionText("collectDataIntakeCandidateArtifactIssues");
  assert.match(collector, /applyDataIntakeValidationIdentityDefaults\(artifactJson, identityDefaults\)/);
  assert.match(collector, /normalizeDataIntakeValidationArtifactInput\(candidate\)/);
  assert.match(collector, /collectDataIntakeRoutingStructureIssues\(artifact, workflow\.dataNeedCheck\)/);
  assert.match(collector, /collectDataIntakeRevalidationStructureIssues\(artifact, workflow\)/);
  assert.match(
    functionText("collectDataIntakeRoutingStructureIssues"),
    /const expectedLoadBearingUsabilityStatus = deriveExpectedLoadBearingUsabilityStatus\(artifact\.validationRecords\);/,
  );
  assert.match(
    functionText("materializeDataIntakeValidationArtifactJson"),
    /loadBearingUsabilityStatus: deriveExpectedLoadBearingUsabilityStatus\(normalized\.validationRecords\)/,
  );
  assert.match(functionText("buildDataIntakeValidationArtifactJsonValidationId"), /`data-intake-validation-v1-\$\{createHash\("sha256"\)/);
  assert.match(functionText("buildDataIntakeValidationArtifactJsonValidationId"), /revalidation: buildDataIntakeRevalidationContext\(workflow\)/);

  // (d) The four data stages sit in the operator-retry label table after the Research Contract stages.
  assert.match(
    constantText("WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS"),
    /RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,\s*RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,\s*DATA_NEED_CHECK_STAGE_LABEL,\s*DATA_CONTRACT_STAGE_LABEL,\s*DATA_AUTO_ACQUISITION_STAGE_LABEL,\s*DATA_INTAKE_VALIDATION_STAGE_LABEL,/,
  );
  assert.match(constantText("DATA_INTAKE_VALIDATION_STAGE_LABEL"), /"Data Intake Validation"/);

  // (e) The stage failure is reported explicitly, naming the kept rejected artifact when its sidecar exists.
  const runner = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  assert.match(
    runner,
    /const dataIntakeRejectedArtifactPending =\s*kind === "data_intake_validation" &&\s*existsSync\(\s*resolveWorkflowRejectedArtifactJsonPath\(DATA_INTAKE_VALIDATION_STAGE_LABEL, \{/,
  );
  assert.match(runner, /"### Data Intake Validation Needs Retry",[\s\S]*?`Issue: \$\{reasonDetail\}`,[\s\S]*?dataIntakeRejectedArtifactPending\s*\? "Next step: reply `continue` or `rerun` to retry Data Intake Validation\. The rejected artifactJson from this stage's most recent mechanical rejection and its defect list were kept; either retry hands them back to the API for repair under the same contract identity instead of re-authoring from scratch\."/);
  // The recommended `continue` really arms the markers: the chat path's fresh-start branch for
  // the stage (no accepted artifact) and its rerun branch call the same arming helper that
  // retryWorkflowStage does, before the generation run starts.
  const advance = methodText("advanceResearchWorkflow");
  assert.match(
    advance,
    /if \(looksLikeWorkflowContinue\(userContent\) && !workflow\.dataIntakeValidation\) \{(?:\s*\/\/[^\n]*)*\s*await this\.armWorkflowStageRetryRepairContexts\(session\);\s*return this\.startBackgroundWorkflowGenerationRun\(session, models, "data_intake_validation", chairAi\.id\);/,
  );
  assert.match(
    advance,
    /if \(looksLikeWorkflowRerun\(userContent\)\) \{\s*await this\.armWorkflowStageRetryRepairContexts\(session\);\s*return this\.startBackgroundWorkflowGenerationRun\(session, models, "data_intake_validation", chairAi\.id\);/,
  );
  // The operator dispatcher's own data-stage rerun branches arm as well (their sidecars stay
  // inert until the generators bind an identity, but the chat path no longer bypasses arming).
  const dispatcher = methodText("dispatchOperatorWorkflowRerun");
  assert.match(
    dispatcher,
    /await this\.armWorkflowStageRetryRepairContexts\(session\);\s*return this\.startBackgroundWorkflowGenerationRun\(\s*session,\s*models,\s*"data_contract",/,
  );
  assert.match(
    dispatcher,
    /if \(stage === "data_auto_acquisition"\) \{\s*await this\.armWorkflowStageRetryRepairContexts\(session\);\s*return this\.startBackgroundWorkflowGenerationRun\(\s*session,\s*models,\s*"data_auto_acquisition",/,
  );
  assert.match(methodText("retryWorkflowStage"), /await this\.armWorkflowStageRetryRepairContexts\(session\);/);

  // (f) Charter.
  assert.match(designCharterText, /and Data Intake Validation \(identity\s+`data-intake-validation-v1-<hash of Data-Need ids\/roles \+ revalidation position>`/);
  assert.match(designCharterText, /the two Research Contract\s+stages, the four data stages: Data-Need Check, Data Contract, Data Auto Acquisition,\s+Data Intake Validation, and Manuscript Review\)/);
  // The Manuscript Review retry (its Needs Retry `continue`, and the review-checkpoint `rerun`)
  // arms the markers exactly as the data-stage retries do.
  assert.match(designCharterText, /and the Manuscript Review retry - the `continue` its\s+Needs Retry message recommends from the accepted draft, and the `rerun` at the review\s+checkpoint\) arms a `repair_from_previous` marker/);
  const manuscriptDraftChat = orchestratorText.slice(
    orchestratorText.indexOf('if (workflow.stage === "manuscript_draft") {'),
    orchestratorText.indexOf('if (workflow.stage === "manuscript_review") {'),
  );
  assert.match(
    manuscriptDraftChat,
    /await this\.armWorkflowStageRetryRepairContexts\(session\);\s*const manuscriptReviewPayload = await this\.generateApiManuscriptReviewPayload\(session, chairAi, signal\);/,
  );
  assert.match(
    orchestratorText,
    /if \(workflow\.stage === "manuscript_review"\) \{\s*if \(looksLikeWorkflowRerun\(userContent\)\) \{\s*await this\.armWorkflowStageRetryRepairContexts\(session\);\s*const manuscriptReviewPayload = await this\.generateApiManuscriptReviewPayload\(session, chairAi, signal\);/,
  );
});
