export type ProviderKind = "openai-compatible" | "ollama";
export type MessageRole = "user" | "assistant" | "tool";
export type ProposalStatus = "pending" | "approved" | "rejected";
export type ActivityStatus = "info" | "success" | "warning" | "error";
export type IsolatedRunStatus = "running" | "completed" | "failed";
export type ActivityKind =
  | "session"
  | "user_message"
  | "assistant_message"
  | "tool_request"
  | "tool_result"
  | "document_upload"
  | "proposal_created"
  | "proposal_approved"
  | "proposal_rejected"
  | "isolated_run";

export interface ModelConfig {
  id: string;
  label: string;
  provider: ProviderKind;
  model: string;
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  encryptedApiKey?: string;
  hasStoredApiKey?: boolean;
  clearStoredApiKey?: boolean;
  temperatureOverride?: number;
  maxOutputTokens?: number;
}

export interface ModelCatalogEntry {
  id: string;
  label: string;
}

export type ResearchWorkflowStage =
  | "topic_input"
  | "topic_confirmation"
  | "paper_style_confirmation"
  | "literature_confirmation"
  | "idea_generation_confirmation"
  | "idea_check_confirmation"
  | "idea_confirm_selection"
  | "idea_scoring_choice"
  | "user_scoring"
  | "idea_selection"
  | "idea_custom_confirmation"
  | "idea_selected"
  | "claim_evidence_contract"
  | "data_need_check"
  | "data_contract"
  | "data_auto_acquisition"
  | "data_intake_validation"
  | "plan_feedback_choice"
  | "plan_user_feedback"
  | "plan_selection"
  | "plan_custom_confirmation"
  | "plan_selected"
  | "derivation_review"
  | "calculation_need_check"
  | "derivation_feedback_choice"
  | "derivation_user_feedback"
  | "data_feedback_choice"
  | "data_revision"
  | "data_user_feedback"
  | "program_plan_feedback_choice"
  | "program_plan_user_feedback"
  | "program_data_preparation"
  | "program_feedback_choice"
  | "program_user_feedback"
  | "program_scoring_choice"
  | "program_user_scoring"
  | "computation_review"
  | "evidence_ledger"
  | "claim_reconciliation"
  | "manuscript_draft"
  | "manuscript_review"
  | "repair_router"
  | "journal_fit_review"
  | "paper_feedback_choice"
  | "paper_user_feedback"
  | "paper_scoring_choice"
  | "paper_user_scoring"
  | "export_complete"
  | "final_report";

export type ResearchWorkflowUserScoringState = "undecided" | "included" | "skipped";
export type ResearchWorkflowReviewerType = "ai" | "user";
export type ResearchPaperStyle = "letter" | "article" | "review" | "conference";
export type ResearchLiteratureSurveyMode = "background" | "selected_idea";
export type ResearchWorkflowPlanFeedbackState = "undecided" | "included" | "skipped";
export type ResearchWorkflowFeedbackState = "undecided" | "included" | "skipped";

export interface ResearchIdeaDimensionScores {
  novelty: number;
  feasibility: number;
  researchValue: number;
  total: number;
}

export interface ResearchIdeaScore {
  reviewerId: string;
  reviewerLabel: string;
  reviewerType: ResearchWorkflowReviewerType;
  scores: ResearchIdeaDimensionScores;
  comment: string;
}

export interface ResearchReference {
  title: string;
  url: string;
  source?: string;
  note?: string;
  bibtexKey?: string;
  authors?: string;
  year?: string;
  journal?: string;
  doi?: string;
}

export type ResearchManuscriptReadiness = "internal_draft" | "arxiv_ready" | "journal_ready";

export interface ResearchArtifactPolicyStamp {
  policyVersion: string;
  programLanguage: "python";
  figureFormat: ".pdf";
  manuscriptReadiness: ResearchManuscriptReadiness;
  generatedAt: string;
  note: string;
}

export type ResearchCitationBucket =
  | "core_method"
  | "physics_background"
  | "directly_related"
  | "data_model_source";

export interface ResearchCitationPlanEntry {
  bucket: ResearchCitationBucket;
  label: string;
  rationale: string;
  targetSections: string[];
  minimumCitationCount: number;
  references: ResearchReference[];
}

export interface ResearchIdea {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  proposerType?: ResearchWorkflowReviewerType;
  title: string;
  summary: string;
  summaryLatex?: string;
  motivation: string;
  motivationLatex?: string;
  firstStep: string;
  firstStepLatex?: string;
  risks: string;
  risksLatex?: string;
  requiredSourceData?: string;
  requiredSourceDataLatex?: string;
  optionalData?: string;
  optionalDataLatex?: string;
  dataSufficiency?: string;
  dataSufficiencyLatex?: string;
  revisionNote?: string;
  sourcePaperSummary?: string;
  sourcePaperSummaryLatex?: string;
  references: ResearchReference[];
  aiScores: ResearchIdeaScore[];
  userScore?: ResearchIdeaScore;
  aggregateScore: ResearchIdeaDimensionScores;
  rank?: number;
}

export type ResearchIdeaLedgerStatus =
  | "generated"
  | "prior_art_passed"
  | "prior_art_rejected"
  | "selected"
  | "not_selected";

export interface ResearchIdeaLedgerEntry {
  id: string;
  ideaId?: string;
  title: string;
  explanation: string;
  proposerLabel?: string;
  status: ResearchIdeaLedgerStatus;
  reason?: string;
  overlapSummary?: string;
  scoreSummary?: string;
  rank?: number;
  round?: number;
  createdAt: string;
}

export interface ResearchPlanDimensionScores {
  feasibility: number;
  rigor: number;
  researchValue: number;
  total: number;
}

export interface ResearchPlanScore {
  reviewerId: string;
  reviewerLabel: string;
  reviewerType: ResearchWorkflowReviewerType;
  scores: ResearchPlanDimensionScores;
  comment: string;
}

export interface ResearchPlan {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  proposerType?: ResearchWorkflowReviewerType;
  title: string;
  summary: string;
  derivationFlow: string[];
  dataRequirements: string[];
  computationPlan: string[];
  checks: string[];
  steps: string[];
  checkpoints: string[];
  risks: string;
  revisionNote?: string;
  aiScores: ResearchPlanScore[];
  aggregateScore: ResearchPlanDimensionScores;
  texPath?: string;
  pdfPath?: string;
  rank?: number;
}

export interface ResearchDerivationDimensionScores {
  rigor: number;
  consistency: number;
  researchValue: number;
  total: number;
}

export interface ResearchDerivationScore {
  reviewerId: string;
  reviewerLabel: string;
  reviewerType: ResearchWorkflowReviewerType;
  scores: ResearchDerivationDimensionScores;
  comment: string;
}

export interface ResearchDerivationNote {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  proposerType?: ResearchWorkflowReviewerType;
  title: string;
  summary: string;
  derivation: string;
  equations?: string[];
  symbolTable?: string[];
  dataRequirements?: string[];
  computationTargets?: string[];
  checks: string[];
  figurePlan: string[];
  revisionNote?: string;
  aiScores: ResearchDerivationScore[];
  aggregateScore: ResearchDerivationDimensionScores;
  texPath?: string;
  pdfPath?: string;
  rank?: number;
}

export interface ResearchDataArtifact {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  proposerType?: ResearchWorkflowReviewerType;
  title: string;
  summary: string;
  dataRequired: boolean;
  skipReason?: string;
  collectionPlan: string[];
  sources: ResearchReference[];
  figureExtractionTargets: string[];
  generatedDataFiles: string[];
  generatedDataEntries?: ResearchGeneratedDataEntry[];
  datasetContracts?: ResearchDatasetContract[];
  generatedDataSummary?: string;
  generatedDataWarnings?: string[];
  revisionNote?: string;
  rank?: number;
}

export type ResearchDatasetContractSourceType =
  | "prepared_file"
  | "digitized_figure"
  | "external_source"
  | "synthetic"
  | "unknown";

export interface ResearchDatasetContract {
  label: string;
  purpose: string;
  sourceType: ResearchDatasetContractSourceType;
  requiredVariables: string[];
  preferredFiles?: string[];
  provenance?: string;
  notes?: string;
}

export interface ResearchGeneratedDataEntry {
  path: string;
  kind: string;
  sourceDocumentName?: string;
  sourcePageLabel?: string;
  sourceFigureLabel?: string;
  variables?: string[];
  note?: string;
  unitNotes?: string;
}

export interface ResearchProgramPlanArtifact {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  proposerType?: ResearchWorkflowReviewerType;
  title: string;
  summary: string;
  objective: string;
  programSteps: ResearchProgramPlanStep[];
  finalOutputs: string[];
  globalConstraints: string[];
  implementationStrategy: string[];
  requiredLocalInputs: string[];
  requiredDataBindings: string[];
  implementationConstraints: string[];
  expectedOutputs: string[];
  smokeTestChecklist: string[];
  revisionNote?: string;
  pdfPath?: string;
  markdownPath?: string;
  jsonPath?: string;
  rank?: number;
}

export interface ResearchProgramPlanStep {
  id: string;
  title: string;
  goal: string;
  requiredLocalInputs: string[];
  codeScope: string;
  expectedOutputs: string[];
  acceptanceChecks: string[];
  fallback: string;
}

export interface ResearchProgramDimensionScores {
  correctness: number;
  reproducibility: number;
  researchValue: number;
  total: number;
}

export interface ResearchProgramScore {
  reviewerId: string;
  reviewerLabel: string;
  reviewerType: ResearchWorkflowReviewerType;
  scores: ResearchProgramDimensionScores;
  comment: string;
}

// "notebook" is retained only for legacy import/parsing compatibility.
// Official workflow program artifacts are plain Python files.
export type ResearchProgramFileType = "python" | "notebook";

export interface ResearchProgramFileArtifact {
  path: string;
  type: ResearchProgramFileType;
  content: string;
}

export interface ResearchProgramDraft {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  proposerType?: ResearchWorkflowReviewerType;
  title: string;
  summary: string;
  language: string;
  code: string;
  notebook: string;
  files?: ResearchProgramFileArtifact[];
  outputs: string[];
  revisionNote?: string;
  aiScores: ResearchProgramScore[];
  userScore?: ResearchProgramScore;
  aggregateScore: ResearchProgramDimensionScores;
  rank?: number;
}

export interface ResearchPaperDimensionScores {
  clarity: number;
  completeness: number;
  publishability: number;
  total: number;
}

export interface ResearchPaperScore {
  reviewerId: string;
  reviewerLabel: string;
  reviewerType: ResearchWorkflowReviewerType;
  scores: ResearchPaperDimensionScores;
  comment: string;
}

export interface ResearchPaperSectionRevisionTask {
  section: string;
  issue: string;
  action: string;
}

export interface ResearchManuscriptClaimSchema {
  mainContribution: string;
  targetObservables: string[];
  benchmarkTargets: string[];
  requiredMethodDetails: string[];
  requiredQuantitativeOutputs: string[];
  requiredDiscussionPoints: string[];
}

export interface ResearchPaperEvidencePack {
  summary: string;
  methodologyAnchors: string[];
  quantitativeFindings: string[];
  figureEvidence: string[];
  runtimeEvidence: string[];
  provenanceNotes: string[];
}

export interface ResearchClaimEvidenceRequirement {
  id: string;
  claimIds: string[];
  kind: "source" | "literature" | "data" | "derivation" | "program" | "review";
  description: string;
  status: "available" | "required" | "candidate" | "missing" | "deferred";
  provenance: string;
  nextStage: string;
}

export interface ResearchClaimEvidenceItem {
  id: string;
  statement: string;
  evidenceIds: string[];
  validationGate: string;
  manuscriptUse: "allowed_after_validation" | "allowed_as_protocol" | "allowed_as_negative_result";
}

export interface ResearchClaimEvidenceContract {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  claimBoundarySummary: string;
  allowedClaims: ResearchClaimEvidenceItem[];
  forbiddenClaims: string[];
  evidenceRequirements: ResearchClaimEvidenceRequirement[];
  dataNeedPreview: string[];
  derivationNeedPreview: string[];
  programNeedPreview: string[];
  manuscriptRules: string[];
  stopConditions: string[];
  repairRoutes: string[];
  nextStageHandoff: string[];
}

export interface ResearchDataNeedItem {
  id: string;
  label: string;
  purpose: string;
  requiredForClaimIds: string[];
  requiredEvidenceIds: string[];
  expectedFields: string[];
  sourceCandidates: string[];
  status: "available" | "candidate_needs_extraction" | "requires_user_or_external_data" | "missing" | "deferred";
  extractionRoute: string;
  validationCheck: string;
  fallbackIfMissing: string;
}

export interface ResearchDataNeedCheckArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  overallStatus: "ready_for_derivation_plan" | "needs_extraction_before_derivation" | "blocked_needs_user_data" | "protocol_only";
  summary: string;
  inputs: ResearchDataNeedItem[];
  availableEvidenceIds: string[];
  blockers: string[];
  userDataTemplate: string[];
  recommendedNextStage: string;
  repairRoutes: string[];
}

export type ResearchDataAutoAcquisitionStatus =
  | "ready_for_data_intake"
  | "partial_source_only"
  | "partial_public_sources_only"
  | "needs_operator_data"
  | "blocked_no_source"
  | "blocked_no_public_source";

export interface ResearchDataAutoAcquisitionSource {
  dataNeedId: string;
  title: string;
  url: string;
  sourceType: "arxiv" | "zenodo" | "inspire" | "literature" | "source_paper" | "other";
  status: "candidate" | "usable_for_extraction" | "insufficient" | "missing";
  notes: string;
}

export interface ResearchDataAutoAcquisitionArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  status: ResearchDataAutoAcquisitionStatus;
  summary: string;
  candidateSources: ResearchDataAutoAcquisitionSource[];
  generatedCsvFiles: string[];
  unresolvedDataNeeds: string[];
  issues: string[];
  nextStageRecommendation: string;
}

export interface ResearchDataIntakeValidationArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  status:
    | "ready_for_derivation"
    | "ready_for_bounded_diagnostic"
    | "needs_user_data_revision"
    | "partial_ready_protocol_only"
    | "blocked_missing_required_data";
  summary: string;
  inputFiles: string[];
  rowCount: number;
  verifiedRowCount: number;
  correctedRowCount: number;
  unresolvedRowCount: number;
  missingRequiredFieldCount: number;
  optionalMissingCount: number;
  externalSourceCount: number;
  acceptedEvidence: string[];
  boundedDiagnosticReady?: boolean;
  fullRefitReady?: boolean;
  fullRefitBlockers?: string[];
  issues: string[];
  nextStageRecommendation: string;
}

export type ResearchDataUploadMatchStatus = "accepted" | "accepted_with_warnings" | "needs_revision" | "unmapped";

export interface ResearchDataUploadMatch {
  documentId: string;
  fileName: string;
  filePath?: string;
  uploadedAt: string;
  matchedDataNeedId?: string;
  matchedDataNeedLabel?: string;
  evidenceIds: string[];
  claimIds: string[];
  status: ResearchDataUploadMatchStatus;
  columns: string[];
  rowCount: number;
  recognizedColumns: string[];
  missingColumns: string[];
  warnings: string[];
  notes: string[];
}

export interface ResearchDataUploadManifest {
  id: string;
  updatedAt: string;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  uploads: ResearchDataUploadMatch[];
  acceptedDataNeedIds: string[];
  missingRequired: string[];
  missingOptional: string[];
  readyForNextStage: boolean;
  summary: string;
}

export interface ResearchCalculationNeedCheckArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  derivationId: string;
  derivationTitle: string;
  status: "bounded_calculation_required" | "no_calculation_required" | "blocked_return_to_derivation";
  summary: string;
  requiredCalculations: string[];
  prohibitedCalculations: string[];
  requiredInputs: string[];
  expectedOutputs: string[];
  readinessChecks: string[];
  nextStageRecommendation: string;
}

export interface ResearchPaperDraft {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  proposerType?: ResearchWorkflowReviewerType;
  title: string;
  abstract: string;
  latex: string;
  sectionHeadings?: string[];
  sectionCoverageNote?: string;
  sectionRevisionTasks?: string[];
  sectionRevisionTaskDetails?: ResearchPaperSectionRevisionTask[];
  revisionNote?: string;
  aiScores: ResearchPaperScore[];
  userScore?: ResearchPaperScore;
  aggregateScore: ResearchPaperDimensionScores;
  rank?: number;
}

export interface ResearchExportArtifact {
  status: "pending" | "tex_only" | "pdf_generated" | "internal_draft_pdf_generated";
  artifactPolicy?: ResearchArtifactPolicyStamp;
  notePath?: string;
  programPath?: string;
  texPath?: string;
  bibPath?: string;
  pdfPath?: string;
  log?: string;
  generatedAt?: string;
}

export type ResearchPaperCheckStatus = "running" | "failed" | "passed";
export type ResearchProgramCheckStatus =
  | "running"
  | "failed"
  | "blocked_missing_data"
  | "blocked_data_readiness"
  | "research_pass"
  | "passed";
export type ResearchExportGateStatus = "running" | "failed" | "passed";

export interface ResearchProgramCheckArtifact {
  status: ResearchProgramCheckStatus;
  checkedAt: string;
  summary: string;
  programId?: string;
  generatedFileCount: number;
  expectedOutputCount: number;
  datasetContractCount: number;
  technicalIssues: string[];
  scholarlyIssues: string[];
  technicalActions: string[];
  scholarlyActions: string[];
}

export type ResearchComputationReviewStatus = "passed" | "needs_repair";
export type ResearchJournalLevelGateStatus = "journal_ready" | "minor_revision" | "needs_repair";

export interface ResearchComputationReviewArtifact {
  id: string;
  checkedAt: string;
  status: ResearchComputationReviewStatus;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  programId?: string;
  programTitle?: string;
  summary: string;
  checkedOutputs: string[];
  missingOutputs: string[];
  passedChecks: string[];
  failedChecks: string[];
  allowedEvidence: string[];
  forbiddenClaims: string[];
  manuscriptUse: string[];
  journalLevelStatus?: ResearchJournalLevelGateStatus;
  journalLevelIssues?: string[];
  requiredJournalActions?: string[];
  journalLevelChecks?: string[];
  repairAttempt?: number;
  maxRepairAttempts?: number;
  forcedProceedAfterMaxRepairs?: boolean;
  allowedToProceed?: boolean;
  nextStageRecommendation: string;
}

export type ResearchEvidenceLedgerStatus = "ready_for_claim_reconciliation" | "needs_repair";
export type ResearchEvidenceLedgerEntryKind = "source" | "data" | "derivation" | "program" | "review";
export type ResearchEvidenceLedgerEntryStatus = "accepted" | "limited" | "blocked";

export interface ResearchEvidenceLedgerEntry {
  id: string;
  kind: ResearchEvidenceLedgerEntryKind;
  title: string;
  status: ResearchEvidenceLedgerEntryStatus;
  evidencePath?: string;
  supportsClaims: string[];
  limitations: string[];
  manuscriptUse: string;
}

export interface ResearchEvidenceLedgerArtifact {
  id: string;
  createdAt: string;
  status: ResearchEvidenceLedgerStatus;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  summary: string;
  entries: ResearchEvidenceLedgerEntry[];
  allowedClaims: string[];
  prohibitedClaims: string[];
  unresolvedGaps: string[];
  nextStageRecommendation: string;
}

export type ResearchClaimReconciliationStatus = "ready_for_manuscript_draft" | "needs_repair";
export type ResearchClaimReconciliationDecision = "keep" | "downgrade" | "delete" | "defer";

export interface ResearchClaimReconciliationItem {
  id: string;
  sourceClaim: string;
  decision: ResearchClaimReconciliationDecision;
  reconciledClaim?: string;
  evidenceIds: string[];
  rationale: string;
  manuscriptUse: string;
}

export interface ResearchClaimReconciliationArtifact {
  id: string;
  createdAt: string;
  status: ResearchClaimReconciliationStatus;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  summary: string;
  decisions: ResearchClaimReconciliationItem[];
  manuscriptClaimSet: string[];
  articleClaims?: string[];
  centralClaim?: string;
  secondaryClaims?: string[];
  keyNumbersToReport?: string[];
  figureClaimMap?: string[];
  limitationsToState?: string[];
  doNotPhraseAs?: string[];
  guardrails?: string[];
  removedOrForbiddenClaims: string[];
  requiredLimitations: string[];
  unresolvedGaps: string[];
  nextStageRecommendation: string;
}

export type ResearchManuscriptReviewStatus = "passed_clean" | "passed_with_minor_issues" | "needs_revision";

export interface ResearchManuscriptReviewArtifact {
  id: string;
  createdAt: string;
  artifactPolicy?: ResearchArtifactPolicyStamp;
  status: ResearchManuscriptReviewStatus;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  manuscriptDraftId?: string;
  manuscriptTitle?: string;
  manuscriptReadiness?: ResearchManuscriptReadiness;
  journalLevelStatus?: ResearchJournalLevelGateStatus;
  journalLevelIssues?: string[];
  requiredJournalActions?: string[];
  journalLevelChecks?: string[];
  summary: string;
  passedChecks: string[];
  issues: string[];
  requiredActions: string[];
  allowedToProceed: boolean;
  nextStageRecommendation: string;
}

export type ResearchRepairRouterStatus = "proceed_with_minor_actions" | "repair_required";
export type ResearchRepairRouteStatus = "inactive" | "recommended" | "required";

export interface ResearchRepairRoute {
  id: string;
  target: string;
  status: ResearchRepairRouteStatus;
  reason: string;
  action: string;
}

export interface ResearchRepairRouterArtifact {
  id: string;
  createdAt: string;
  artifactPolicy?: ResearchArtifactPolicyStamp;
  status: ResearchRepairRouterStatus;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  repairAttempt?: number;
  maxRepairAttempts?: number;
  forcedProceedToJournalFit?: boolean;
  summary: string;
  routes: ResearchRepairRoute[];
  activeRouteIds: string[];
  allowedToProceed: boolean;
  nextStageRecommendation: string;
}

export type ResearchJournalFitReviewStatus = "fit_for_preprint_or_note" | "needs_reframing";

export interface ResearchJournalFitReviewArtifact {
  id: string;
  createdAt: string;
  artifactPolicy?: ResearchArtifactPolicyStamp;
  status: ResearchJournalFitReviewStatus;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  fitAttempt?: number;
  maxFitAttempts?: number;
  forcedProceedToExport?: boolean;
  recommendedTarget: string;
  unsuitableTargets: string[];
  fitRationale: string;
  requiredPositioning: string[];
  risks: string[];
  routes?: ResearchRepairRoute[];
  activeRouteIds?: string[];
  allowedToExport: boolean;
  allowedInternalExport?: boolean;
  allowedArxivExport?: boolean;
  allowedJournalSubmission?: boolean;
  nextStageRecommendation: string;
}

export type ResearchFinalReportStatus = "completed" | "completed_with_warnings";

export interface ResearchFinalReportArtifact {
  id: string;
  createdAt: string;
  artifactPolicy?: ResearchArtifactPolicyStamp;
  status: ResearchFinalReportStatus;
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  summary: string;
  completedStages: string[];
  keyArtifacts: string[];
  remainingWarnings: string[];
  finalRecommendation: string;
}

export interface ResearchPaperCheckArtifact {
  status: ResearchPaperCheckStatus;
  checkedAt: string;
  summary: string;
  overlapSummary?: string;
  formatPass: boolean;
  originalityPass: boolean;
  citationCount: number;
  targetCitationCount: number;
  localIssues: string[];
  missingCitationKeys: string[];
  technicalIssues: string[];
  scholarlyIssues: string[];
  technicalActions: string[];
  scholarlyActions: string[];
}

export interface ResearchExportGateArtifact {
  status: ResearchExportGateStatus;
  checkedAt: string;
  summary: string;
  usedCompileSafeFallback: boolean;
  pdfGenerated: boolean;
  generatedFigureCount: number;
  bibliographyEntryCount: number;
  technicalIssues: string[];
  scholarlyIssues: string[];
  technicalActions: string[];
  scholarlyActions: string[];
}

export type ResearchProgramRunMode = "validation" | "export";
export type ResearchProgramRunStatus = "running" | "completed" | "failed" | "stopped";
export type ResearchPaperRunMode = "drafting" | "revision";
export type ResearchPaperRunStatus = "running" | "completed" | "failed" | "stopped";
export type ResearchWorkflowGenerationKind =
  | "topic"
  | "literature"
  | "idea_generation"
  | "idea_check"
  | "idea_confirm"
  | "research_target_contract"
  | "claim_evidence_contract"
  | "data_need_check"
  | "data_contract"
  | "data_auto_acquisition"
  | "data_intake_validation"
  | "program_plan"
  | "idea"
  | "plan"
  | "derivation"
  | "derivation_review"
  | "calculation_need_check"
  | "data"
  | "program";
export type ResearchWorkflowGenerationRunStatus = "running" | "completed" | "failed" | "stopped";

export interface ResearchProgramRunState {
  id: string;
  mode: ResearchProgramRunMode;
  status: ResearchProgramRunStatus;
  programId: string;
  programTitle: string;
  participantModelIds: string[];
  chairAiModelId?: string;
  command: string;
  absoluteCwd: string;
  relativeCwd: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  timeoutSeconds: number;
  expectedOutputs: string[];
  generatedFiles: string[];
  latestStdout?: string;
  latestStderr?: string;
  lastProgressAt?: string;
  summary?: string;
  issues?: string[];
}

export interface ResearchPaperRunState {
  id: string;
  mode: ResearchPaperRunMode;
  status: ResearchPaperRunStatus;
  participantModelIds: string[];
  chairAiModelId?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  lastProgressAt?: string;
  summary?: string;
  issues?: string[];
}

export interface ResearchWorkflowGenerationRunState {
  id: string;
  kind: ResearchWorkflowGenerationKind;
  status: ResearchWorkflowGenerationRunStatus;
  participantModelIds: string[];
  chairAiModelId?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  lastProgressAt?: string;
  summary?: string;
  issues?: string[];
}

export interface ResearchWorkflowState {
  stage: ResearchWorkflowStage;
  artifactPolicy?: ResearchArtifactPolicyStamp;
  topicPrompt: string;
  topicNotes: string[];
  topicSummary: string;
  potentialDirections: string[];
  documentSummary: string;
  sourceManifestPath?: string;
  sourceDigestMarkdownPath?: string;
  sourceDigestPdfPath?: string;
  sourceBibliographyPath?: string;
  sourceCitationKeysPath?: string;
  sourceFormulaLedgerMarkdownPath?: string;
  sourceFormulaLedgerPath?: string;
  topicRevisionCount?: number;
  paperStyle?: ResearchPaperStyle;
  literatureReferences: ResearchReference[];
  literatureCitationPlan: ResearchCitationPlanEntry[];
  literatureBibEntries?: string[];
  literatureBibPath?: string;
  literatureCandidateReferencesPath?: string;
  literatureSelectedReferencesPath?: string;
  literatureSurveyMarkdownPath?: string;
  literatureSurveyPdfPath?: string;
  literatureNoGrowthCount?: number;
  literatureSurveyMode?: ResearchLiteratureSurveyMode;
  selectedIdeaLiteratureCompletedForIdeaId?: string;
  manuscriptClaimSchema?: ResearchManuscriptClaimSchema;
  paperEvidence?: ResearchPaperEvidencePack;
  literatureSurveyNotes: string[];
  literatureSurveyRound: number;
  userScoringState: ResearchWorkflowUserScoringState;
  ideas: ResearchIdea[];
  ideaLedger: ResearchIdeaLedgerEntry[];
  ideaReportPath?: string;
  noveltyContextCheckPath?: string;
  noveltyContextCheckMarkdownPath?: string;
  researchTargetContractPath?: string;
  researchTargetContractMarkdownPath?: string;
  claimEvidenceContract?: ResearchClaimEvidenceContract;
  claimEvidenceContractPath?: string;
  claimEvidenceContractMarkdownPath?: string;
  claimEvidenceContractJsonPath?: string;
  dataNeedCheck?: ResearchDataNeedCheckArtifact;
  dataNeedCheckPath?: string;
  dataNeedCheckMarkdownPath?: string;
  dataNeedCheckJsonPath?: string;
  dataContractPath?: string;
  dataContractMarkdownPath?: string;
  dataContractJsonPath?: string;
  dataContractCsvPath?: string;
  dataAutoAcquisition?: ResearchDataAutoAcquisitionArtifact;
  dataAutoAcquisitionPath?: string;
  dataAutoAcquisitionMarkdownPath?: string;
  dataAutoAcquisitionJsonPath?: string;
  dataAutoAcquisitionCsvPaths?: string[];
  dataAutoAcquisitionAttemptCount?: number;
  dataAutoAcquisitionDowngradeRequired?: boolean;
  dataAutoAcquisitionDowngradeNote?: string;
  dataIntakeValidation?: ResearchDataIntakeValidationArtifact;
  dataIntakeValidationPath?: string;
  dataIntakeValidationMarkdownPath?: string;
  dataIntakeValidationJsonPath?: string;
  dataUploadManifest?: ResearchDataUploadManifest;
  dataUploadManifestPath?: string;
  calculationNeedCheck?: ResearchCalculationNeedCheckArtifact;
  calculationNeedCheckPath?: string;
  calculationNeedCheckMarkdownPath?: string;
  calculationNeedCheckJsonPath?: string;
  derivationReviewPath?: string;
  derivationReviewMarkdownPath?: string;
  derivationReviewJsonPath?: string;
  derivationAddendumPath?: string;
  derivationAddendumMarkdownPath?: string;
  derivationAddendumJsonPath?: string;
  topIdeaIds: string[];
  rejectedIdeaIds?: string[];
  selectedIdeaId?: string;
  ideaRevisionCount?: number;
  researchTargetExternalOffRegenerationCount?: number;
  pendingCustomIdeaText?: string;
  pendingCustomIdea?: ResearchIdea;
  plans: ResearchPlan[];
  topPlanIds: string[];
  selectedPlanId?: string;
  planRevisionCount?: number;
  pendingCustomPlanText?: string;
  pendingCustomPlan?: ResearchPlan;
  planFeedbackState: ResearchWorkflowPlanFeedbackState;
  savedIdeasNoticeShown?: boolean;
  planUserFeedbackNotes: string[];
  derivations: ResearchDerivationNote[];
  topDerivationId?: string;
  derivationFeedbackState: ResearchWorkflowFeedbackState;
  derivationUserFeedbackNotes: string[];
  derivationRevisionCount?: number;
  derivationRevisionFeedbackCount?: number;
  dataArtifacts: ResearchDataArtifact[];
  topDataId?: string;
  dataFeedbackState: ResearchWorkflowFeedbackState;
  dataUserFeedbackNotes: string[];
  dataRevisionCount?: number;
  dataRevisionFeedbackCount?: number;
  programPlans: ResearchProgramPlanArtifact[];
  topProgramPlanId?: string;
  programPlanningHandoffPath?: string;
  programPlanningHandoffMarkdownPath?: string;
  programPlanningHandoffJsonPath?: string;
  programPlanPath?: string;
  programPlanMarkdownPath?: string;
  programPlanJsonPath?: string;
  programDataPreparationPath?: string;
  programDataPreparationMarkdownPath?: string;
  programDataPreparationJsonPath?: string;
  programDataBindingManifestPath?: string;
  programPlanFeedbackState: ResearchWorkflowFeedbackState;
  programPlanUserFeedbackNotes: string[];
  programPlanRevisionCount?: number;
  programPlanRevisionFeedbackCount?: number;
  programs: ResearchProgramDraft[];
  rejectedProgramIds?: string[];
  topProgramId?: string;
  programFeedbackState: ResearchWorkflowFeedbackState;
  programUserFeedbackNotes: string[];
  programRevisionCount?: number;
  programRevisionFeedbackCount?: number;
  programScoringState: ResearchWorkflowUserScoringState;
  papers: ResearchPaperDraft[];
  topPaperId?: string;
  paperFeedbackState: ResearchWorkflowFeedbackState;
  paperUserFeedbackNotes: string[];
  paperRevisionCount?: number;
  paperRevisionFeedbackCount?: number;
  paperScoringState: ResearchWorkflowUserScoringState;
  programRun?: ResearchProgramRunState;
  programCheck?: ResearchProgramCheckArtifact;
  computationReview?: ResearchComputationReviewArtifact;
  computationReviewPath?: string;
  computationReviewMarkdownPath?: string;
  computationReviewJsonPath?: string;
  evidenceLedger?: ResearchEvidenceLedgerArtifact;
  evidenceLedgerPath?: string;
  evidenceLedgerMarkdownPath?: string;
  evidenceLedgerJsonPath?: string;
  claimReconciliation?: ResearchClaimReconciliationArtifact;
  claimReconciliationPath?: string;
  claimReconciliationMarkdownPath?: string;
  claimReconciliationJsonPath?: string;
  manuscriptDraftPath?: string;
  manuscriptDraftMarkdownPath?: string;
  manuscriptDraftTexPath?: string;
  manuscriptDraftJsonPath?: string;
  manuscriptReview?: ResearchManuscriptReviewArtifact;
  manuscriptReviewPath?: string;
  manuscriptReviewMarkdownPath?: string;
  manuscriptReviewJsonPath?: string;
  repairRouter?: ResearchRepairRouterArtifact;
  repairRouterPath?: string;
  repairRouterMarkdownPath?: string;
  repairRouterJsonPath?: string;
  journalFitReview?: ResearchJournalFitReviewArtifact;
  journalFitReviewPath?: string;
  journalFitReviewMarkdownPath?: string;
  journalFitReviewJsonPath?: string;
  finalReport?: ResearchFinalReportArtifact;
  finalReportPath?: string;
  finalReportMarkdownPath?: string;
  finalReportJsonPath?: string;
  paperRun?: ResearchPaperRunState;
  generationRun?: ResearchWorkflowGenerationRunState;
  paperCheck?: ResearchPaperCheckArtifact;
  paperCheckAttemptCount?: number;
  exportGate?: ResearchExportGateArtifact;
  exportArtifact?: ResearchExportArtifact;
}

export interface AuthorProfile {
  id: string;
  name: string;
  affiliation: string;
  address: string;
  email: string;
  orcid: string;
  fund: string;
}

export interface AppSettings {
  workspacePath: string;
  defaultAuthors?: AuthorProfile[];
}

export interface PythonRuntimeInfo {
  detected: boolean;
  executable?: string;
  version?: string;
  source?: string;
  checkedAt: string;
  error?: string;
}

export interface RuntimeInfo {
  python: PythonRuntimeInfo;
}

export interface EarlyFlowArtifactLinks {
  literatureSurveyPdf?: string;
  literatureSurveyMarkdown?: string;
  ideaConfirmationPdf?: string;
  researchTargetContractPdf?: string;
  ideaConfirmationMarkdown?: string;
  researchTargetContractMarkdown?: string;
}

export interface EarlyFlowRunResult {
  runId: string;
  runDirectory: string;
  sourcePath: string;
  status?: "passed" | "failed";
  currentStage?: string;
  updatedAt?: string;
  stageStatuses: Record<string, string>;
  artifacts: EarlyFlowArtifactLinks;
  stdout?: string;
  stderr?: string;
  error?: string;
}

export interface SessionDocument {
  id: string;
  name: string;
  mimeType: string;
  fileType?: "pdf" | "csv" | "tsv" | "image" | "data" | "source";
  uploadedAt: string;
  pageCount: number;
  charCount: number;
  rowCount?: number;
  columnNames?: string[];
  filePath?: string;
  pdfPath: string;
  textPath: string;
  sourceTexPath?: string;
  sourceArchivePath?: string;
  sourceArxivId?: string;
  sourceResolution?: "arxiv_tex" | "pdf_text" | "uploaded_source";
  sourceResolutionNote?: string;
  excerpt: string;
  earlyFlow?: EarlyFlowRunResult;
}

export interface SessionMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  modelId?: string;
  toolName?: string;
  kind?: "tool_request" | "tool_result";
}

export interface PendingWriteProposal {
  id: string;
  relativePath: string;
  absolutePath: string;
  content: string;
  existingContent?: string;
  fileExisted: boolean;
  rationale?: string;
  createdAt: string;
  status: ProposalStatus;
}

export interface PendingCommandProposal {
  id: string;
  command: string;
  resolvedCommand?: string;
  relativeCwd: string;
  absoluteCwd: string;
  rationale?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  createdAt: string;
  status: ProposalStatus;
}

export interface SessionArtifactContainer {
  messages: SessionMessage[];
  pendingWrites: PendingWriteProposal[];
  pendingCommands: PendingCommandProposal[];
  activity: ActivityEvent[];
}

export interface IsolatedCodingAgentRun extends SessionArtifactContainer {
  id: string;
  modelId: string;
  sandboxPath: string;
  baseWorkspacePath: string;
  createdAt: string;
  updatedAt: string;
  status: IsolatedRunStatus;
  error?: string;
}

export interface IsolatedCodingRun {
  id: string;
  prompt: string;
  createdAt: string;
  updatedAt: string;
  status: IsolatedRunStatus;
  agents: IsolatedCodingAgentRun[];
}

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  status: ActivityStatus;
  summary: string;
  createdAt: string;
  modelId?: string;
  toolName?: string;
  proposalId?: string;
}

export interface ResearchSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  workspacePath: string;
  autoResearchEnabled: boolean;
  workflow: ResearchWorkflowState;
  authors: AuthorProfile[];
  documents: SessionDocument[];
  messages: SessionMessage[];
  pendingWrites: PendingWriteProposal[];
  pendingCommands: PendingCommandProposal[];
  isolatedRuns: IsolatedCodingRun[];
  activity: ActivityEvent[];
}

export interface SessionSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  workspacePath: string;
  documentCount: number;
  messageCount: number;
  pendingWriteCount: number;
  pendingCommandCount: number;
  activityCount: number;
}

export interface NormalizedModelMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ToolCall {
  type: "tool_call";
  tool:
    | "list_documents"
    | "read_document"
    | "search_documents"
    | "list_files"
    | "read_file"
    | "search_files"
    | "write_file"
    | "run_terminal";
  args: Record<string, unknown>;
}

export interface ToolRunContext {
  workspacePath: string;
  session: SessionArtifactContainer;
  documents?: SessionDocument[];
  sandboxPath?: string;
  allowTerminal?: boolean;
}

export interface ToolResult {
  tool: ToolCall["tool"];
  ok: boolean;
  summary: string;
  requiresApproval?: boolean;
  proposalId?: string;
}
