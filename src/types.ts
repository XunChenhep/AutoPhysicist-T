import type { ResearchWorkflowStageId } from "../server/src/generated/workflowDefinition.generated";

export type MessageRole = "user" | "assistant" | "tool";
export type WorkflowGenerationMessageEvent = "started" | "ready" | "completed";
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
  provider: "openai-compatible" | "ollama";
  model: string;
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  encryptedApiKey?: string;
  hasStoredApiKey?: boolean;
  clearStoredApiKey?: boolean;
  temperatureOverride?: number;
  /** Compatibility field; registry/runtime resolution always uses the fixed project output policy. */
  maxOutputTokens?: number;
  /** Compatibility field; registry/runtime resolution always uses the fixed total-context policy. */
  contextWindowTokens?: number;
}

export interface ModelCatalogEntry {
  id: string;
  label: string;
}

export type ResearchWorkflowStage = ResearchWorkflowStageId;

export type ResearchValidationGateId =
  | "data_need_check"
  | "novelty_context_check"
  | "publication_viability"
  | "data_contract"
  | "data_intake_validation"
  | "derivation_review"
  | "calculation_need_check"
  | "computation_review"
  | "evidence_ledger"
  | "claim_reconciliation"
  | "manuscript_review"
  | "journal_fit_review";

/** Engine-owned internal run closure; never a scientific Final Report or target authority. */
export interface ResearchCandidateNoveltyClosure {
  schemaVersion: "candidate-novelty-closure-v1";
  closureId: string;
  status: "closed" | "reopened";
  createdAt: string;
  reopenedAt?: string;
  reopenRepairId?: string;
  outcome: "no_publishable_target_selected";
  terminalClass: "internal_report_closure";
  artifactPath: string;
  artifactSha256: string;
  sourceStage: ResearchWorkflowStage;
  sourceDecision: ResearchValidationGateDecision;
}

export interface ResearchValidationGateDecision {
  /** Explicit operator recovery after an attempted DIV repair produced no effective change; not budget exhaustion. */
  noEffectiveChange?: { runId: string; repairId: string; packetSha256: string; recordedAt: string; reason: string };
  gateId: ResearchValidationGateId;
  gateLabel: string;
  recommendedRoute: string;
  continueStage: ResearchWorkflowStage;
  summary: string;
  issues: string[];
  artifactPaths?: string[];
  /** Lossless API verdict fallback when a stable evidence file cannot be recovered yet. */
  inlineVerdictJson?: Record<string, unknown>;
  automaticRepairRounds: number;
  maxAutomaticRepairRounds: 1;
  createdAt: string;
  originSite?: "stage_rerun_fuse";
}

export type ResearchWorkflowCarriedCaveatOriginSite =
  | "stage_rerun_fuse"
  | "validation_gate"
  | "review_advisory"
  | "operator_diagnostic_continuation";

export interface ResearchWorkflowCarriedCaveatRecord {
  gateId?: ResearchValidationGateId;
  originSite: ResearchWorkflowCarriedCaveatOriginSite;
  validationId?: string;
  text: string;
  createdAt: string;
}

export interface ResearchRepairPacketIssue {
  id: string;
  text: string;
}

export interface ResearchRepairPacketArtifact {
  path: string;
  sha256: string;
  byteSize: number;
  mediaType: "utf8" | "binary" | "missing";
  exactText?: string;
}

export interface ResearchRepairPayloadSnapshot {
  hashDomain: "autophysicist-repair-target-payload-v1";
  sessionId: string;
  targetRoute: string;
  artifacts: Array<{ path: string; sourcePath?: string; byteSize: number; sha256: string; payloadSha256: string }>;
  payloadSha256: string;
}

export interface ResearchRepairReceiptPayloadBinding {
  hashDomain: "autophysicist-repair-target-payload-v1";
  sessionId: string;
  repairId: string;
  packetSha256: string;
  targetRoute: string;
  before: ResearchRepairPayloadSnapshot;
  after: ResearchRepairPayloadSnapshot;
  changedArtifactPaths: string[];
}

export interface ResearchRepairPacket {
  /** Engine-only, hash-bound original DIV data handoff; never a replacement scientific verdict. */
  /** Immutable DIV v1 data handoff or v2 same-selection RC invalidation witness; included in packet hash. */
  dataIntakeContinuationSnapshot?: { path: string; byteSize: number; sha256: string; schemaVersion?: "data-intake-repair-continuation-v2" };
  derivationReviewContinuationSnapshot?: { path: string; byteSize: number; sha256: string; schemaVersion: "derivation-review-repair-continuation-v1" };
  schemaVersion: "autophysicist-repair-packet-v1";
  repairId: string;
  sourceGateId: string;
  sourceGateLabel: string;
  targetRoute: string;
  targetStage: ResearchWorkflowStage;
  mode: "automatic" | "manual";
  attempt: number;
  maxAttempts: 1;
  summary: string;
  issues: ResearchRepairPacketIssue[];
  verdictArtifacts: ResearchRepairPacketArtifact[];
  targetPayloadBaseline?: ResearchRepairPayloadSnapshot;
  packetSha256: string;
  status: "active" | "receipt_recorded" | "closed" | "superseded";
  createdAt: string;
  updatedAt: string;
}

export interface ResearchRepairReceipt {
  schemaVersion: "autophysicist-repair-receipt-v1" | "autophysicist-repair-receipt-v2";
  repairId: string;
  reviewedPacketSha256: string;
  reviewedVerdictHashes: string[];
  addressedIssueIds: string[];
  unresolvedIssueIds: string[];
  revisedArtifactIds: string[];
  effectiveChangeStatus: "changed" | "new_evidence" | "unchanged";
  payloadBinding?: ResearchRepairReceiptPayloadBinding;
  revisionEvidence: Array<{
    artifactId: string;
    changeKind: "content_changed" | "new_evidence";
    beforeSha256: string;
    afterSha256: string;
    afterSha256Source?: "engine_response_hash";
    hashDomain?: "autophysicist-repair-target-payload-v1";
    summary: string;
  }>;
  apiModelId?: string;
  apiModelLabel?: string;
  stageLabel: string;
  createdAt: string;
}

export interface ResearchRepairHistoryRecord {
  repairId: string;
  sourceGateId: string;
  sourceGateLabel: string;
  targetRoute: string;
  targetStage: ResearchWorkflowStage;
  packetPath: string;
  receiptPath?: string;
  status: ResearchRepairPacket["status"];
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export type ResearchWorkflowUserScoringState = "undecided" | "included" | "skipped";
export type ResearchWorkflowReviewerType = "ai" | "user";
export type ResearchPaperStyle = "letter" | "article" | "review" | "conference";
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
  abstract?: string;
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

export type ResearchIdeaDependencyAuthorityStatus =
  | "available_in_source"
  | "available_in_public_authority"
  | "requires_new_derivation"
  | "requires_external_data"
  | "unresolved";

export interface ResearchIdeaLoadBearingDependency {
  id: string;
  description: string;
  role: string;
  authorityStatus: ResearchIdeaDependencyAuthorityStatus;
  evidenceRoute: string;
  failureConsequence: string;
}

export interface ResearchIdeaLoadBearingFeasibility {
  centralDeliverable: string;
  dependencies: ResearchIdeaLoadBearingDependency[];
  verdict: "plausible" | "fragile" | "blocked";
  rationale: string;
  journalLevelFallback: string;
  retargetTrigger: string;
}

export type ResearchIdeaSelectionMode = "none" | "single" | "composite";

export interface ResearchIdeaSelectionConstituent {
  ideaId: string;
  ideaTitle: string;
  ideaSemanticSignature?: string;
  contribution: string;
  noveltyStatus: "provisionally_novel" | "incremental" | "too_close" | "needs_human_review";
  recommendation?: "advance" | "reserve";
  standaloneRecommendation?: "advance" | "reserve" | "standalone_insufficient";
  synthesisEligibility?: "constituent_eligible" | "companion_only" | "hard_exclusion";
  evidenceAnchorIdentifiers: string[];
  riskAdvisories?: ResearchNoveltyRiskAdvisory[];
  prohibitedOverclaims?: string[];
  unresolvedObligations?: string[];
  remainingRisk: string;
}

export interface ResearchIdeaSelectionCompanionSection {
  ideaId: string;
  ideaTitle: string;
  ideaSemanticSignature: string;
  standaloneRecommendation: "advance" | "reserve" | "standalone_insufficient";
  synthesisEligibility: "constituent_eligible" | "companion_only";
  sectionScope: string;
  scientificPurpose: string;
  incrementalCost: string;
  costJustification: string;
  evidenceAnchorIdentifiers: string[];
  riskAdvisories: ResearchNoveltyRiskAdvisory[];
  prohibitedOverclaims: string[];
  unresolvedObligations: string[];
  removalTest: {
    centralQuestionUnchanged: true;
    primaryObservableUnchanged: true;
    centralClaimUnchanged: true;
    minimumEvidencePackageUnchanged: true;
    journalTargetClassUnchanged: true;
    rationale: string;
  };
}

export interface ResearchIdeaSelectionConsolidatedTarget {
  id: string;
  title: string;
  summary: string;
  motivation: string;
  firstStep: string;
  risks: string;
  requiredSourceData: string;
  optionalData: string;
  dataSufficiency: string;
  loadBearingFeasibility: ResearchIdeaLoadBearingFeasibility;
  references: ResearchReference[];
}

export interface ResearchIdeaSelectionContract {
  schemaVersion: "autophysicist-idea-selection-v1" | "autophysicist-idea-selection-v2";
  selectionMode: ResearchIdeaSelectionMode;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  constituentIdeaIds: string[];
  constituents: ResearchIdeaSelectionConstituent[];
  synergyIncrement: string;
  loadBearingIntegrationMechanism?: string;
  minimalSufficiencyRationale: string;
  antiBundlingRationale: string;
  journalLevelPotential: "journal_candidate" | "regenerate_required";
  consolidatedNoveltyBoundary: string;
  requiresConsolidatedNoveltyRecheck: boolean;
  selectionRationale: string;
  companionSections?: ResearchIdeaSelectionCompanionSection[];
  consolidatedIdea?: ResearchIdeaSelectionConsolidatedTarget;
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
  requiredSourceDataLatex?: string;
  optionalDataLatex?: string;
  dataSufficiencyLatex?: string;
  loadBearingFeasibility?: ResearchIdeaLoadBearingFeasibility;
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
  | "prior_art_unverified"
  | "prior_art_provisional"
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
  steps: string[];
  checkpoints: string[];
  risks: string;
  revisionNote?: string;
  aiScores: ResearchPlanScore[];
  aggregateScore: ResearchPlanDimensionScores;
  artifactJson?: Record<string, unknown>;
  artifactLatex?: string;
  jsonPath?: string;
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
  artifactJson?: Record<string, unknown>;
  artifactLatex?: string;
  jsonPath?: string;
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
  authorityBoundary?: ResearchProgramPlanAuthorityBoundary;
  handoffCoverage?: ResearchProgramPlanHandoffCoverageEntry[];
  publicationViabilityGate?: ResearchProgramPublicationViabilityGate;
  revisionNote?: string;
  pdfPath?: string;
  markdownPath?: string;
  jsonPath?: string;
  rank?: number;
}

export interface ResearchProgramPlanAuthorityBoundary {
  currentRunDisposition: string;
  promotionAllowed: boolean;
  authorizedCalculationIds: string[];
  prohibitedCalculationIds: string[];
  executionBindingIds?: string[];
}

export type ResearchProgramPlanHandoffCoverageKind =
  | "authorized_calculation"
  | "prohibited_calculation"
  | "program_requirement"
  | "expected_output"
  | "blocker"
  | "execution_materialization"
  | "execution_binding"
  | "validation_gate"
  | "repair_route"
  | "conflict";

export interface ResearchProgramPlanHandoffCoverageEntry {
  kind: ResearchProgramPlanHandoffCoverageKind;
  id: string;
  sourceRefs: string[];
  planRefs: string[];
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
  authorizedCalculationIds?: string[];
  materializationIds?: string[];
  outputIds?: string[];
  executionBindingIds?: string[];
}

export interface ResearchProgramPublicationViabilityGate {
  manuscriptDraftingRequirements: string[];
  blockingConditions: string[];
  repairRoutes: string[];
  currentRunDisposition?: string;
  promotionAllowed?: boolean;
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

export interface ResearchProgramExecutionApprovalRequest {
  schemaVersion: "autophysicist-program-execution-approval-request-v1";
  status: "awaiting_approval";
  programId: string;
  packageSha256: string;
  requestedAt: string;
}

export interface ResearchProgramExecutionApprovalReceipt {
  schemaVersion: "autophysicist-program-execution-approval-receipt-v1";
  receiptId: string;
  programId: string;
  packageSha256: string;
  approvedAt: string;
  approvedBy: "user";
  approvalSource: "workflow_continue" | "manual_endpoint";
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
  /** Exact Target evidenceDependencies[].id when this requirement carries that dependency. */
  sourceDependencyId?: string;
  kind: "source" | "literature" | "data" | "derivation" | "program" | "review";
  role?: "load_bearing" | "supporting" | "optional";
  description: string;
  status: "available" | "required" | "candidate" | "missing" | "deferred";
  provenance: string;
  validationGate?: string;
  nextStage: string;
}

export interface ResearchClaimEvidenceRepairRoute {
  target:
    | "Novelty Context Check"
    | "Research Contract"
    | "Research Target Contract"
    | "Data-Need Check"
    | "Derivation Plan"
    | "Calculation-Need Check"
    | "Manuscript Review";
  trigger: string;
  action: string;
}

export interface ResearchContractNoveltyObligation {
  sourceObligationIndex: number;
  id: string;
  limitation: string;
  requiredAction: string;
  validationStage: string;
  claimConstraint: string;
  evidenceIds: string[];
}

export interface ResearchNoveltyRiskAdvisory {
  identifier: string;
  title: string;
  riskLevel: string;
  reason: string;
  humanVerificationRecommendation: string;
}

export interface ResearchNoveltyObligationDisposition {
  obligationId: string;
  disposition: "current_target" | "archival_only";
  rationale: string;
}

export interface ResearchNoveltyObligationClosure {
  obligationId: string;
  status: "abstract_screened" | "metadata_only" | "unresolved";
  evidenceAnchors: string[];
  consequence: string;
}

export interface ResearchPostTargetNoveltyAuthority {
  authorityKind: "research_target_recheck";
  researchTargetSignature: string;
  metadataIdentityScheme: string;
  metadataCandidateCount: number;
  providerFailureCount: number;
  recommendedIdeaId: string;
  recommendedIdeaTitle: string;
  targetRecommendation: "advance";
  unresolvedSearchGaps: string[];
  riskAdvisories: ResearchNoveltyRiskAdvisory[];
  obligationDisposition: ResearchNoveltyObligationDisposition[];
  obligationClosure: ResearchNoveltyObligationClosure[];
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
  /** Engine-bound identity of the exact accepted Research Target that authorized this CEC. */
  researchTargetSignature?: string;
  /** Changes on every accepted Target artifact, including same-science repairs. */
  researchTargetAcceptanceId?: string;
  /** SHA binding of the exact Target JSON artifact accepted for this CEC. */
  researchTargetArtifactSignature?: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  claimBoundarySummary: string;
  noveltyEvidenceStatus: string;
  activeNoveltyObligations: ResearchContractNoveltyObligation[];
  archivalNoveltyObligations: ResearchContractNoveltyObligation[];
  noveltyRiskAdvisories: ResearchNoveltyRiskAdvisory[];
  postTargetNoveltyAuthority?: ResearchPostTargetNoveltyAuthority;
  allowedClaims: ResearchClaimEvidenceItem[];
  forbiddenClaims: string[];
  evidenceRequirements: ResearchClaimEvidenceRequirement[];
  dataNeedPreview: string[];
  derivationNeedPreview: string[];
  programNeedPreview: string[];
  journalEvidencePackage: string[];
  manuscriptRules: string[];
  stopConditions: string[];
  repairRoutes: Array<ResearchClaimEvidenceRepairRoute | string>;
  nextStageHandoff: string[];
}

export interface ResearchDataNeedItem {
  id: string;
  label: string;
  purpose: string;
  requiredForClaimIds: string[];
  requiredEvidenceIds: string[];
  role?: "load_bearing" | "supporting" | "optional";
  inputKind?:
    | "source_material"
    | "literature_evidence"
    | "numerical_data"
    | "theory_authority"
    | "optional_context";
  provenanceClass?: "source_explicit" | "source_visual_only" | "source_implicit" | "external";
  expectedFields: string[];
  sourceCandidates: string[];
  status:
    | "available"
    | "candidate_needs_extraction"
    | "requires_api_acquisition"
    | "missing"
    | "deferred";
  extractionRoute: string;
  validationCheck: string;
  fallbackIfMissing: string;
}

export interface ResearchDataNeedRepairRoute {
  target: "Research Contract" | "Research Target Contract" | "Idea Generation" | "Data-Need Check";
  trigger: string;
  action: string;
}

export interface ResearchDataNeedCheckArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  overallStatus:
    | "ready_for_derivation_plan"
    | "ready_for_derivation_plan_no_data_handoff"
    | "needs_extraction_before_derivation"
    | "blocked_needs_api_acquisition";
  summary: string;
  inputs: ResearchDataNeedItem[];
  availableEvidenceIds: string[];
  downstreamGeneratedEvidenceIds: string[];
  blockers: string[];
  userDataTemplate: string[];
  recommendedNextStage: string;
  repairRoutes: Array<ResearchDataNeedRepairRoute | string>;
}

export type ResearchDataAutoAcquisitionStatus =
  | "ready_for_data_intake"
  | "partial_source_only"
  | "partial_public_sources_only"
  | "needs_api_acquisition"
  | "blocked_no_source"
  | "blocked_no_public_source";

export interface ResearchDataAutoAcquisitionSource {
  id: string;
  dataNeedId: string;
  inputKind:
    | "source_material"
    | "literature_evidence"
    | "numerical_data"
    | "theory_authority"
    | "optional_context";
  title: string;
  url: string;
  sourceType: "arxiv" | "zenodo" | "inspire" | "hepdata" | "doi" | "repository" | "literature" | "source_paper" | "other";
  status:
    | "candidate"
    | "selected_for_download"
    | "usable_for_extraction"
    | "already_available"
    | "insufficient"
    | "missing";
  materialType:
    | "source_package"
    | "scholarly_full_text"
    | "numeric_payload"
    | "repository_record"
    | "metadata_only"
    | "other";
  evidenceLevel: "source_exact" | "full_text" | "excerpt" | "metadata_only" | "none";
  stableIdentifier?: string;
  datasetId?: string;
  version?: string;
  accessDate?: string;
  license?: string;
  schema?: string[];
  units?: string[];
  normalization?: string;
  uncertainty?: string;
  provenance?: string;
  sourceMaterialProfile?: {
    manifestEntryIds: string[];
    ledgerRecordIds: string[];
  };
  scholarlyAuthorityProfile?: {
    bibliographicIdentifier: string;
    fullTextUrl: string;
    requiredInspection: string;
    validationOwner: string;
  };
  numericalDataProfile?: {
    datasetId: string;
    version: string;
    payloadUrl: string;
    schema: string[];
    units: string[];
    normalization: string;
    uncertainty: string;
    license: string;
  };
  notes: string;
}

export interface ResearchDataAutoAcquisitionNeedResult {
  dataNeedId: string;
  inputKind: NonNullable<ResearchDataNeedItem["inputKind"]>;
  upstreamStatus: ResearchDataNeedItem["status"];
  disposition:
    | "already_available"
    | "selected_for_download"
    | "candidates_only"
    | "unresolved"
    | "deferred";
  candidateSourceIds: string[];
  validationOwner: string;
  notes: string;
}

export interface ResearchDataAutoAcquisitionCsvBinding {
  dataNeedId: string;
  sourceCandidateId: string;
  fileName: string;
  filePath: string;
  sha256: string;
}

export interface ResearchDataAutoAcquisitionArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  status: ResearchDataAutoAcquisitionStatus;
  summary: string;
  dataNeedResults: ResearchDataAutoAcquisitionNeedResult[];
  candidateSources: ResearchDataAutoAcquisitionSource[];
  generatedCsvFiles: string[];
  /** Added in v2; legacy persisted artifacts may contain generatedCsvFiles only. */
  generatedCsvBindings?: ResearchDataAutoAcquisitionCsvBinding[];
  unresolvedDataNeeds: string[];
  issues: string[];
  nextStageRecommendation: string;
}

export type ResearchExternalDataFileStatus = "saved" | "failed" | "skipped";

export interface ResearchExternalDataDownloadAttempt {
  attempt: number;
  url: string;
  redirectUrls: string[];
  status?: number;
  retryReason?: "http_429" | "http_5xx" | "network" | "body_read" | "timeout";
  retryDelayMs?: number;
  retryDelaySource?: "retry_after" | "deterministic_default";
  outcome: "success" | "retry_scheduled" | "terminal" | "aborted";
  error?: string;
}

export interface ResearchExternalDataDownloadDiagnostics {
  operation: "payload" | "hepdata_record" | "hepdata_data";
  totalBudgetMs: number;
  maxAttempts: number;
  redirectCount: number;
  retryDelaysMs: number[];
  attempts: ResearchExternalDataDownloadAttempt[];
  terminationReason?: string;
}

export interface ResearchExternalDataFile {
  dataNeedId: string;
  sourceTitle: string;
  sourceUrl: string;
  resolvedUrl?: string;
  candidateStatus: ResearchDataAutoAcquisitionSource["status"];
  status: ResearchExternalDataFileStatus;
  fileName?: string;
  filePath?: string;
  contentType?: string;
  byteSize?: number;
  sha256?: string;
  fetchedAt?: string;
  textRepresentationPath?: string;
  textRepresentationKind?: "arxiv_source_bundle" | "pdf_text";
  textRepresentationSha256?: string;
  downloadDiagnostics?: ResearchExternalDataDownloadDiagnostics[];
  error?: string;
}

export interface ResearchExternalDataManifest {
  id: string;
  createdAt: string;
  files: ResearchExternalDataFile[];
}

export interface ResearchDataIntakeValidationRecord {
  dataNeedId: string;
  role: "load_bearing" | "supporting" | "optional";
  decision: "accepted" | "accepted_with_limitations" | "deferred_optional" | "unresolved";
  inspectedArtifacts: string[];
  acceptedEvidenceIds: string[];
  provenanceChecks: string[];
  schemaUnitsNormalizationChecks: string[];
  uncertaintyChecks: string[];
  acceptedUse: string;
  materializationRequired?: boolean;
  usabilityProbe?: {
    status: "materialized" | "not_required" | "blocked";
    readerOrTool: string;
    readerVersionOrDependency: string;
    objectLocatorOrSchema: string;
    representativeQuantity: string;
    observedShapeOrType: string;
    unitsOrNormalization: string;
    evidenceArtifact: string;
    evidenceSha256: string;
    reason: string;
    issues: string[];
  };
  issues: string[];
}

export interface ResearchDataIntakeValidationArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  status:
    | "ready_for_declared_scope"
    | "ready_with_documented_limitations"
    | "needs_api_data_revision"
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
  acceptedDataNeedIds?: string[];
  unresolvedDataNeedIds?: string[];
  validationRecords: ResearchDataIntakeValidationRecord[];
  declaredScopeReady: boolean;
  loadBearingInputsReady: boolean;
  loadBearingUsabilityStatus?: "demonstrated" | "not_required" | "blocked";
  authorityChangeImpact?:
    | "not_applicable"
    | "transport_only"
    | "scientific_semantics_changed"
    | "unresolved";
  recommendedResumeStage?: "derivation_plan" | "program_data_preparation";
  reacquisitionRequests?: Array<{ dataNeedId: string; reason: string }>;
  supportingOrOptionalGaps: string[];
  issues: string[];
  repairRoute?: string;
  nextStageRecommendation: string;
}

export type ResearchDataUploadMatchStatus =
  | "pending_api_review"
  | "accepted"
  | "accepted_with_warnings"
  | "needs_revision"
  | "unmapped";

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
  apiAcceptedDataNeedIds?: string[];
  apiUnresolvedDataNeedIds?: string[];
  validationStatus?: ResearchDataIntakeValidationArtifact["status"];
  declaredScopeReady?: boolean;
  missingRequired: string[];
  missingOptional: string[];
  readyForNextStage: boolean;
  summary: string;
}

export interface ResearchCalculationAssumptionClass {
  id: string;
  label: string;
  provenance: string;
  assumptions: string[];
  comparisonRequired: boolean;
}

export interface ResearchNumericalSpecification {
  equations: string[];
  dimensionlessVariables: string[];
  boundaryInitialConditions: string[];
  branchParameterizations: string[];
  eventConditions: string[];
  convergenceRequirements: string[];
  outputContracts: string[];
}

export interface ResearchScopeReconciliation {
  contractedScope: string;
  effectiveScope: string;
  differences: string[];
  noveltyRefreshRequired: boolean;
}

export type ResearchCalculationNeedRepairRoute =
  | "none"
  | "Derivation Plan"
  | "Data Intake Validation";

export interface ResearchCalculationNeedCheckArtifact {
  id: string;
  createdAt: string;
  selectedIdeaId: string;
  selectedIdeaTitle: string;
  originalSelectedIdeaTitle?: string;
  researchTargetTitle?: string;
  researchTargetSummary?: string;
  derivationId: string;
  derivationTitle: string;
  status: "bounded_calculation_required" | "no_calculation_required" | "blocked_return_to_derivation";
  summary: string;
  requiredCalculations: string[];
  prohibitedCalculations: string[];
  requiredInputs: string[];
  expectedOutputs: string[];
  readinessChecks: string[];
  assumptionClasses?: ResearchCalculationAssumptionClass[];
  numericalSpecification?: ResearchNumericalSpecification;
  scopeReconciliation?: ResearchScopeReconciliation;
  repairRoute: ResearchCalculationNeedRepairRoute;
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

export interface ResearchManuscriptFigureDisposition {
  file: string;
  disposition: "main_text" | "supplemental" | "omitted";
  rationale: string;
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
  | "execution_complete"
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
  repairRoute?: "derivation_plan" | "programming_plan" | "code_generation";
}

export type ResearchComputationReviewStatus = "passed" | "needs_repair";
export type ResearchJournalLevelGateStatus = "journal_ready" | "minor_revision" | "needs_repair";
export type ResearchCentralClaimStatus = "preserved" | "materially_narrowed" | "failed";
export type ResearchMinimumPublishableProjectStatus = "met" | "not_met_repairable" | "not_met_requires_retargeting";
export type ResearchImplementationValidityStatus = "validated" | "unresolved" | "failed";
export type ResearchNegativeResultStatus = "not_applicable" | "scientifically_interpretable" | "validation_failure_only";
export type ResearchComputationRepairRoute =
  | "evidence_ledger"
  | "idea_generation"
  | "research_target_contract"
  | "data_need_check"
  | "data_intake_validation"
  | "derivation_plan"
  | "calculation_need_check"
  | "programming_plan"
  | "code_generation"
  | "program_execution";
export type ResearchContractCriterionStatus = "met" | "partially_met" | "not_met" | "not_applicable";

export interface ResearchContractCriterionAudit {
  criterionId: string;
  criterion: string;
  status: ResearchContractCriterionStatus;
  evidence: string[];
  consequence: string;
}

export type ResearchComputationRepairLineageDisposition = "resolved" | "still_open" | "not_applicable";

export interface ResearchComputationRepairLineageAudit {
  issueId: string;
  priorIssue: string;
  disposition: ResearchComputationRepairLineageDisposition;
  currentEvidence: string[];
  consequence: string;
}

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
  supplementalComputations?: string[];
  allowedEvidence: string[];
  forbiddenClaims: string[];
  manuscriptUse: string[];
  journalLevelStatus?: ResearchJournalLevelGateStatus;
  journalLevelIssues?: string[];
  requiredJournalActions?: string[];
  journalLevelChecks?: string[];
  preRegistrationAudit?: string[];
  contractCriteriaAudit?: ResearchContractCriterionAudit[];
  repairLineageAudit?: ResearchComputationRepairLineageAudit[];
  centralClaimStatus?: ResearchCentralClaimStatus;
  minimumPublishableProjectStatus?: ResearchMinimumPublishableProjectStatus;
  implementationValidityStatus?: ResearchImplementationValidityStatus;
  negativeResultStatus?: ResearchNegativeResultStatus;
  scopeChangeRequired?: boolean;
  blockingFailure?: boolean;
  repairRoute?: ResearchComputationRepairRoute;
  repairAttempt?: number;
  maxRepairAttempts?: number;
  forcedProceedAfterMaxRepairs?: boolean;
  allowedToProceed?: boolean;
  artifactReadiness?: string;
  projectPublicationReadiness?: string;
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
  repairRoute?:
    | "claim_evidence_contract"
    | "research_target_contract"
    | "data_need_check"
    | "derivation_plan"
    | "computation_review";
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
  finalScopeNoveltyAssessment?: string[];
  contractAlignmentStatus?: "aligned" | "within_authorized_scope" | "requires_retargeting";
  centralClaimStatus?: ResearchCentralClaimStatus;
  minimumPublishableProjectStatus?: ResearchMinimumPublishableProjectStatus;
  implementationValidityStatus?: ResearchImplementationValidityStatus;
  scopeChangeRequired?: boolean;
  repairRoute?: "manuscript_draft" | "research_target_contract" | "idea_generation" | "computation_review";
  limitationsToState?: string[];
  doNotPhraseAs?: string[];
  guardrails?: string[];
  removedOrForbiddenClaims: string[];
  requiredLimitations: string[];
  unresolvedGaps: string[];
  nextStageRecommendation: string;
}

export type ResearchManuscriptReviewStatus = "passed_clean" | "passed_with_minor_issues" | "needs_revision";

export interface ResearchManuscriptReviewFinding {
  severity: "blocking" | "major" | "minor" | "observation";
  category: string;
  location: string;
  finding: string;
  requiredAction: string;
  repairTarget: string;
}

export interface ResearchManuscriptReviewRepairRoute {
  target: string;
  reason: string;
  action: string;
}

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
  contractAlignmentStatus?: "aligned" | "materially_changed" | "failed";
  scientificContributionReadiness?: "journal_sufficient" | "arxiv_only" | "internal_only";
  implementationValidityStatus?: ResearchImplementationValidityStatus;
  centralClaimStatus?: ResearchCentralClaimStatus;
  minimumPublishableProjectStatus?: ResearchMinimumPublishableProjectStatus;
  summary: string;
  passedChecks: string[];
  failedChecks: string[];
  refereeFindings: ResearchManuscriptReviewFinding[];
  issues: string[];
  requiredActions: string[];
  primaryRepairRoute?: ResearchManuscriptReviewRepairRoute;
  allowedToProceed: boolean;
  nextStageRecommendation: string;
}

/** @deprecated Read-only compatibility for sessions created before routing moved into Manuscript Review. */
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

export type ResearchJournalFitReviewStatus = "journal_ready" | "arxiv_ready" | "internal_only";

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
  alternativeTargets: string[];
  unsuitableTargets: string[];
  fitRationale: string;
  requiredPositioning: string[];
  risks: string[];
  contractAlignmentStatus?: "aligned" | "materially_changed" | "failed";
  implementationValidityStatus?: ResearchImplementationValidityStatus;
  scientificContributionReadiness?: "journal_sufficient" | "arxiv_only" | "internal_only";
  submissionBlockers?: string[];
  routes?: ResearchRepairRoute[];
  activeRouteIds?: string[];
  allowedToExport: boolean;
  allowedInternalExport?: boolean;
  allowedArxivExport?: boolean;
  allowedJournalSubmission?: boolean;
  nextStageRecommendation: string;
}

export type ResearchFinalReportStatus = "completed" | "completed_with_warnings";

export interface ResearchFinalReportStageSummaryEntry {
  id: string;
  label: string;
  status: "completed" | "skipped";
  statusLabel: string;
}

export interface ResearchFinalReportArtifact {
  id: string;
  createdAt: string;
  artifactPolicy?: ResearchArtifactPolicyStamp;
  status: ResearchFinalReportStatus;
  achievedLevel: "journal_ready" | "arxiv_ready" | "internal_only";
  contractAlignmentStatus?: "aligned" | "materially_changed" | "failed";
  implementationValidityStatus?: ResearchImplementationValidityStatus;
  scientificContributionReadiness?: "journal_sufficient" | "arxiv_only" | "internal_only";
  submissionBlockers?: string[];
  selectedIdeaId?: string;
  selectedIdeaTitle?: string;
  summary: string;
  completedStages: string[];
  skippedStages?: string[];
  workflowStageSummary?: ResearchFinalReportStageSummaryEntry[];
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
  | "program"
  | "computation_review"
  | "evidence_ledger"
  | "claim_reconciliation"
  | "manuscript_draft"
  | "manuscript_review"
  | "journal_fit_review"
  | "export"
  | "final_report";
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
  timeoutSeconds?: number;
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
  timeoutSeconds?: number;
  summary?: string;
  issues?: string[];
  activity?: "running" | "waiting_for_model" | "resuming" | "finalizing" | "paused";
  progress?: {
    phase: string;
    completed: number;
    total: number;
    reused?: number;
    authored?: number;
    accepted?: number;
    activeItem?: string;
  };
  /** Exact engine-owned workflow authority after a durable generation checkpoint. */
  artifactCommitAuthorityCheckpointToken?: string;
  /**
   * Audit-only record that a report-class presentation (the API-authored LaTeX of an
   * accepted artifactJson) failed to compile during this run and the accepted artifact was
   * rendered by the deterministic local fallback instead. Never routes or counts as a
   * stage failure; legacy runs omit it.
   */
  presentationFailure?: ResearchWorkflowPresentationFailureRecord;
}

export interface ResearchWorkflowPresentationFailureRecord {
  stageLabel: string;
  recordedAt: string;
  reason: "api_latex_compile_failed";
  transport?: string;
  rejectedLatexSha256: string;
  compileErrorExcerpt?: string;
  localFallbackUsed: boolean;
}

export type ResearchWorkflowNavigatorStageStatus =
  | "done"
  | "current"
  | "failed"
  | "skipped"
  | "upcoming";

export interface ResearchWorkflowNavigatorStageProjection {
  id: string;
  status: ResearchWorkflowNavigatorStageStatus;
  statusLabel: string;
}

export interface ResearchWorkflowNavigatorProjection {
  schemaVersion: "autophysicist-workflow-navigator-projection-v1";
  revision: number;
  generatedAt: string;
  runtimeStage: ResearchWorkflowStage;
  activeStageId?: string;
  nextStageId?: string;
  badge: string;
  reason:
    | "waiting_for_source"
    | "running"
    | "repair"
    | "gate_decision"
    | "checkpoint"
    | "complete";
  stages: ResearchWorkflowNavigatorStageProjection[];
  invariantIssues: string[];
}

export type ResearchSourceAuthorityStage = "source_digest" | "source_formula_ledger";

export type ResearchSourceJsonResponseReceiptPhase = "primary" | "json_repair";

export type ResearchSourceJsonResponseReceiptStatus =
  | "provider_pending"
  | "provider_failed"
  | "rejected"
  | "accepted";

export interface ResearchSourceJsonResponseReceiptReference {
  callId: string;
  sourceStage: ResearchSourceAuthorityStage;
  phase: ResearchSourceJsonResponseReceiptPhase;
  receiptPath: string;
  status: ResearchSourceJsonResponseReceiptStatus;
  parseStatus: "pending" | "passed" | "failed";
  defectCount: number;
  acceptedArtifactSha256?: string;
  updatedAt: string;
}

export interface ResearchWorkflowStageRetryRepairContext {
  stageLabel: string;
  retryMode: "repair_from_previous";
  rejectedArtifactPath: string;
  requestedAt: string;
}

export interface ResearchWorkflowDegradedArtifactRunRecord {
  generationKind: ResearchWorkflowGenerationKind;
  runId: string;
  failedRounds: number;
  directive: "degraded_artifact";
  committedAt: string;
}

export interface ResearchWorkflowState {
  researchTargetRepairContext?: string;
  scientificRepairContext?: string;
  stageRetryRepairContexts?: ResearchWorkflowStageRetryRepairContext[];
  degradedArtifactRuns?: ResearchWorkflowDegradedArtifactRunRecord[];
  activeRepairPacket?: ResearchRepairPacket;
  activeRepairPacketPath?: string;
  activeRepairReceipt?: ResearchRepairReceipt;
  activeRepairReceiptPath?: string;
  repairHistory?: ResearchRepairHistoryRecord[];
  stage: ResearchWorkflowStage;
  artifactPolicy?: ResearchArtifactPolicyStamp;
  carriedCaveats?: string[];
  carriedCaveatRecords?: ResearchWorkflowCarriedCaveatRecord[];
  validationGateRepairRounds?: Partial<Record<ResearchValidationGateId, number>>;
  /** Source JSON contract retries; never part of a scientific validation-gate repair budget. */
  sourceAuthorityJsonRepairRounds?: Partial<Record<ResearchSourceAuthorityStage, number>>;
  sourceAuthorityResponseReceipts?: ResearchSourceJsonResponseReceiptReference[];
  pendingValidationGateDecision?: ResearchValidationGateDecision;
  candidateNoveltyClosure?: ResearchCandidateNoveltyClosure;
  activeManualValidationGateRoute?: ResearchValidationGateId;
  continuedValidationGateIds?: ResearchValidationGateId[];
  validationGateTargetSignature?: string;
  topicPrompt: string;
  topicNotes: string[];
  topicSummary: string;
  activeResearchTargetTitle?: string;
  activeResearchTargetSummary?: string;
  researchTargetNoveltyCheckRequired?: boolean;
  researchTargetNoveltyRepairRequired?: boolean;
  noveltyContextRouteRetryRequired?: boolean;
  publicationViabilityRouteRetryRequired?: boolean;
  researchTargetNoveltyCheckedSignature?: string;
  potentialDirections: string[];
  documentSummary: string;
  /** Source prompt layering policy pinned at session creation; absent on legacy (v1) sessions. */
  sourcePromptPolicyVersion?: "v1" | "v2";
  /** Per-stage attachment policy pinned at session creation; absent on legacy (full-attachment) sessions. */
  attachmentPolicyVersion?: "v1" | "v2";
  sourceManifestPath?: string;
  sourceDigestMarkdownPath?: string;
  sourceDigestJsonPath?: string;
  sourceDigestPdfPath?: string;
  sourceBibliographyPath?: string;
  sourceCitationKeysPath?: string;
  sourceFormulaLedgerMarkdownPath?: string;
  sourceFormulaLedgerJsonPath?: string;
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
  literatureSurveyJsonPath?: string;
  literatureSurveyPdfPath?: string;
  literatureNoGrowthCount?: number;
  manuscriptClaimSchema?: ResearchManuscriptClaimSchema;
  paperEvidence?: ResearchPaperEvidencePack;
  literatureSurveyNotes: string[];
  literatureSurveyRound: number;
  userScoringState: ResearchWorkflowUserScoringState;
  ideas: ResearchIdea[];
  ideaLedger: ResearchIdeaLedgerEntry[];
  ideaReportPath?: string;
  ideaReportJsonPath?: string;
  noveltyContextCheckPath?: string;
  noveltyContextCheckMarkdownPath?: string;
  noveltyContextCheckJsonPath?: string;
  researchTargetContractPath?: string;
  researchTargetContractMarkdownPath?: string;
  researchTargetContractJsonPath?: string;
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
  dataAutoAcquisitionRawPaths?: string[];
  dataAutoAcquisitionFetchManifest?: ResearchExternalDataManifest;
  dataAutoAcquisitionFetchManifestPath?: string;
  dataAutoAcquisitionAttemptCount?: number;
  dataAutoAcquisitionDowngradeRequired?: boolean;
  dataAutoAcquisitionDowngradeNote?: string;
  dataAutoAcquisitionDowngradeCount?: number;
  /** Monotonic, persisted fuse: bounded DIV -> Data Auto Acquisition candidate-rotation returns. */
  dataIntakeReacquisitionRounds?: number;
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
  ideaSelectionContract?: ResearchIdeaSelectionContract;
  ideaRevisionCount?: number;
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
  derivationReviewRepairRounds?: number;
  /** True while any API-routed Derivation Plan repair is being regenerated; the originating validation gate owns the repair count. */
  derivationPlanRepairPending?: boolean;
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
  /** Current exact package awaiting an explicit local-execution approval. */
  programExecutionApprovalRequest?: ResearchProgramExecutionApprovalRequest;
  /** Append-only audit receipts. A receipt is usable only for its exact program id and package hash. */
  programExecutionApprovalReceipts?: ResearchProgramExecutionApprovalReceipt[];
  topProgramId?: string;
  programFeedbackState: ResearchWorkflowFeedbackState;
  programUserFeedbackNotes: string[];
  /** API-authored upstream owner selected by Code Generation integration review. */
  programGenerationUpstreamRepairRoute?: string;
  /** Exact API-authored integration review retained until the upstream replacement is saved. */
  programGenerationUpstreamRepairArtifact?: Record<string, unknown>;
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
  manuscriptFigurePaths?: string[];
  manuscriptFigureDisposition?: ResearchManuscriptFigureDisposition[];
  manuscriptDraftRepairPending?: boolean;
  manuscriptDraftRepairCompleted?: boolean;
  manuscriptDraftCompileFailedRecoverable?: boolean;
  /** @deprecated Legacy provider/artifact-generation counter; no loop is bounded by it. */
  manuscriptDraftBestEffortRounds?: number;
  manuscriptDraftLastIssues?: string[];
  manuscriptDraftCitationPrecheckRounds?: number;
  manuscriptDraftCitationShortfall?: string[];
  /** @deprecated See manuscriptDraftBestEffortRounds. */
  manuscriptReviewBestEffortRounds?: number;
  /** @deprecated See manuscriptDraftBestEffortRounds. */
  repairRouterBestEffortRounds?: number;
  /** @deprecated See manuscriptDraftBestEffortRounds. */
  journalFitReviewBestEffortRounds?: number;
  /** @deprecated See manuscriptDraftBestEffortRounds. */
  evidenceLedgerBestEffortRounds?: number;
  computationReviewRepairRounds?: number;
  programExecutionAttemptsTotal?: number;
  transportFailureStreak?: number;
  transportFailureStage?: ResearchWorkflowStage;
  manuscriptReview?: ResearchManuscriptReviewArtifact;
  manuscriptReviewPath?: string;
  manuscriptReviewMarkdownPath?: string;
  manuscriptReviewJsonPath?: string;
  repairRouter?: ResearchRepairRouterArtifact;
  repairRouterPath?: string;
  repairRouterMarkdownPath?: string;
  repairRouterJsonPath?: string;
  repairRouterActivationsTotal?: number;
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
  literatureSurveyAbortCount?: number;
  claimEvidenceContractAttempts?: number;
  stageRerunFailures?: Record<string, number>;
  stageRerunFuseResetEpochs?: Record<string, number>;
  stageRerunFailureStageLabels?: Record<string, string[]>;
  targetNoveltyClosureRetries?: number;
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

export interface SessionMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  modelId?: string;
  /** Durable idempotency scope for user-visible background-generation lifecycle messages. */
  generationRunId?: string;
  generationRunEvent?: WorkflowGenerationMessageEvent;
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

export interface SessionSummary {
  schemaVersion: "autophysicist-research-session-v1";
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

export interface ResearchSession extends SessionSummary {
  autoResearchEnabled: boolean;
  externalDataAcquisitionEnabled: boolean;
  /** Monotonic server-side workflow state version used to reject stale UI responses. */
  workflowRevision?: number;
  /** Canonical server-authored Stage Navigator state. */
  workflowProjection?: ResearchWorkflowNavigatorProjection;
  workflow: ResearchWorkflowState;
  authors: AuthorProfile[];
  documents: SessionDocument[];
  messages: SessionMessage[];
  pendingWrites: PendingWriteProposal[];
  pendingCommands: PendingCommandProposal[];
  isolatedRuns: IsolatedCodingRun[];
  activity: ActivityEvent[];
}

export interface AppSettings {
  workspacePath: string;
  defaultAuthors?: AuthorProfile[];
  /** Lightweight defaults were explicitly saved, including an intentional empty list. */
  lightweightAuthorDefaultsSaved?: true;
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

export interface BootstrapResponse {
  models: ModelConfig[];
  settings: AppSettings;
  sessions: SessionSummary[];
  /** The explicit lightweight project was checked against the current lightweight list. */
  projectListDeferred?: true;
  runtime: RuntimeInfo;
  timeoutPolicy: {
    unit: "milliseconds";
    workflowStepMs: number;
    requestMs: number;
    liveRelayWaitMs: number;
    safetyMarginMs: number;
    liveRelaySocketMarginMs: number;
  };
}
