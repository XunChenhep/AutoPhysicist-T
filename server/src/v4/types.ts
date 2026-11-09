import type { V4PreparedInput } from "./stageProtocol.js";

export type V4CallKind = "author" | "scientific_repair" | "format_repair" | "transport_retry" | "artifact_access" | "continuation";
export type V4ScientificOutcome = "manuscript_candidate" | "evidence_insufficient" | "invalid_premise";
export type V4TerminalKind = V4ScientificOutcome | "technical_stop" | "cancelled";
export interface V4ForwardCompletion {
  outcome: Exclude<V4TerminalKind, "manuscript_candidate">;
  issues: Array<{ stageId: string; kind: Exclude<V4TerminalKind, "manuscript_candidate">; reason: string; decisionAttemptId: string | null }>;
}
export type V4StageStatus = "not_started" | "active" | "accepted" | "skipped" | "failed" | "not_executed";
export type V4Subject = { kind: "source_scope" | "candidate_board" | "research_target"; artifactId: string };

export interface V4Artifact {
  id: string;
  stageId: string;
  kind: string;
  content: Record<string, unknown>;
  sha256: string;
  author: "user_seed" | "simulated_api" | "local_mechanical" | "externally_supplied";
}

export interface V4Decision {
  summary: string;
  evidenceIds: string[];
  readArtifactIds: string[];
  unresolvedIssues: string[];
  blockingIssues: string[];
  reviewStatus: "complete" | "not_required" | "unreviewed";
  remainingClaims: "supported" | "insufficient" | "unassessed";
  remainingContribution: "supported" | "insufficient" | "unassessed";
}

export interface V4StageResult {
  schemaVersion: "autophysicist-v4-stage-result-v1";
  stageId: string;
  disposition: "advance" | "retry_current" | "no_calculation_required" | "close_evidence_insufficient" | "close_invalid_premise" | "finish_manuscript_candidate" | "finish_limited_report";
  artifacts: Array<{ kind: string; content: Record<string, unknown> }>;
  decision: V4Decision;
  /** Optional echo fields: omitted values are engine-bound, conflicting values are rejected. */
  subject?: V4Subject;
  inputFingerprint?: string;
  /** An authored scientific fallback, not a locally inferred conversion of failure into science. */
  onExhaustion?: "evidence_insufficient" | "invalid_premise";
}

export interface V4BudgetLimits {
  stageRequests: number;
  taskRequests: number;
  scientificRepairs: number;
  formatRepairs: number;
  transportRetries: number;
  artifactAccess: number;
  continuations: number;
  stageMs: number;
  taskMs: number;
  requestMs: number;
  retryBackoffMs: number;
}

export interface V4StageState {
  status: V4StageStatus;
  startedAt: number | null;
  requests: number;
  calls: Record<V4CallKind, number>;
  acceptedArtifactIds: string[];
  reason: string | null;
}

export interface V4WorkspaceToolQuery { id: string; provider: "arxiv" | "inspire"; query: string; maxResults?: number }
export type V4WorkspaceToolOutcome = "completed" | "failed" | "outcome_unknown" | "cancelled";
export interface V4DataSourceDiscoveryBinding {
  schemaVersion: "v4-data-source-discovery-v1";
  dataNeedArtifactId: string; dataNeedArtifactSha256: string; dataNeedId: string;
  researchContractArtifactId: string; researchContractArtifactSha256: string;
  scientificObject: string; sourceRequirements: string;
}
/** An operational request is not a scientific result, accepted artifact, or permission to execute code. */
export interface V4PendingWorkspaceTool {
  schemaVersion: "v4-pending-workspace-tool-v1";
  attemptId: string; responseSha256: string; stageId: string; inputFingerprint: string;
  policyArtifactId: string; policySha256: string; tool: "literature_search" | "arxiv_full_text"; queries: V4WorkspaceToolQuery[];
  dataDiscovery?: V4DataSourceDiscoveryBinding;
}

/** Frozen operational task usage at request preparation; not scientific input or a new allowance. */
export interface V4WorkspaceRetrievalBudget {
  limit: number; used: number; remaining: number;
  /** Separate explicit grants; the legacy fields always describe only the original four operations. */
  increments?: {
    policy: { version: string; sha256: string };
    projectId: string;
    grants: Array<{
      id: string; ownerSessionId: string; operations: number; purpose: string;
      stageIds: string[]; tools: Array<"literature_search" | "arxiv_full_text">;
      used: number; remaining: number; spendable: boolean;
    }>;
  };
}

export interface V4Attempt {
  id: string;
  commandKey: string;
  stageId: string;
  kind: V4CallKind;
  modelId: string;
  ownerId: string;
  ownerPid: number;
  status: "dispatching" | "waiting_manual" | "response_recorded" | "accepted" | "rejected" | "outcome_unknown" | "tool_requested" | "reading_recorded" | "revision_requested" | "revision_recorded";
  inputFingerprint: string;
  subject: V4Subject;
  startedAt: number;
  deadlineAt: number;
  response: string | null;
  responseSha256: string | null;
  error: string | null;
  /** Exact validation issues for this rejected answer, not a later transport failure. */
  rejectionIssues?: string[];
  preparedInput?: V4PreparedInput;
  workspaceRetrievalBudget?: V4WorkspaceRetrievalBudget;
  manualSubmission?: {
    requestIdSha256: string;
    payloadSha256: string;
    recordedAt: number;
    usage: { status: "operator_reported" | "unknown"; inputTokens: number | null; outputTokens: number | null; cost: null };
  };
  workspaceToolCompletion?: {
    outcome: V4WorkspaceToolOutcome; receiptArtifactIds: string[]; completedAt: number; payloadSha256: string;
  };
}

/** Operator declaration, not measured provider capability. It never grants network permission. */
export interface V4ManualProviderConfig {
  modelId: string;
  contextTokens: number;
  maxOutputTokens: number;
  safetyTokens: number;
}

/** Explicit operator migration of future request capacity; the original binding and history stay immutable. */
export interface V4CapacityPolicyAdoption {
  policyId: "autophysicist-deepseek-v4-fixed-v1";
  previousRevision: number;
  adoptedAt: number;
  previousManualProviderSha256: string;
  manualProvider: V4ManualProviderConfig;
  manualProviderSha256: string;
}

/** Explicit future-request protocol adoption; creation policy and historical responses stay unchanged. */
export interface V4DataDerivationAssessmentAdoption {
  schemaVersion: "v4-data-derivation-assessment-adoption-v1";
  sessionId: string;
  policyId: string;
  binding: { version: string; sha256: string };
  previousRevision: number;
  previousSessionSha256: string;
  previousAttemptIds: string[];
  stageId: string;
  adoptedAt: number;
}

/** Explicit future-input adoption. Kept as data-only types for browser projections. */
export interface ProviderInputAdmissionAdoption {
  schemaVersion: "v4-provider-input-admission-adoption-v1";
  sessionId: string;
  policyId: string;
  binding: { version: string; sha256: string };
  previousRevision: number;
  previousSessionSha256: string;
  previousAttemptIds: string[];
  stageId: string;
  adoptedAt: number;
}

/** Exact paused pre-program checkpoint adoption; historical requests stay unchanged. */
export interface ProgramAmendmentAdoption {
  schemaVersion: "v4-program-amendment-adoption-v1";
  sessionId: string;
  policyId: string;
  binding: { version: string; sha256: string };
  previousRevision: number;
  previousSessionSha256: string;
  previousAttemptIds: string[];
  stageId: "programming_plan";
  adoptedAt: number;
}

/** A paused, unaccepted-stage window using only an already available scientific repair. */
export interface V4UnacceptedStageRecovery {
  schemaVersion: "v4-unaccepted-stage-recovery-v1";
  policyId: string; sessionId: string;
  previousRevision: number; previousSessionSha256: string; admittedAt: number;
  fromStageId: string; stageId: string;
  sourceAttemptId: string; sourceResponseSha256: string; sourcePreparedInputSha256: string; sourceInputFingerprint: string;
  failureArtifactId: string; failureArtifactSha256: string; failurePayloadSha256: string;
  sourceArtifactCount: number; sourceArtifactsSha256: string; sourceForwardIssueCount: number; previousAttemptCount: number; scientificRepairsUsed: number;
}

/** Explicit one-time maintenance authorization, never a reset of the original ledger. */
export interface V4MaintenanceStageRecovery {
  schemaVersion: "v4-maintenance-stage-recovery-v1";
  policyId: string; sessionId: string; previousRevision: number; previousSessionSha256: string; admittedAt: number;
  fromStageId: string; stageId: string; stopAfterStageId: string;
  sourceAttemptId: string; sourceModelId: string; sourceResponseSha256: string; sourceResponsePayloadSha256: string;
  sourcePreparedInputSha256: string; sourceInputFingerprint: string;
  failureArtifactId: string; failureArtifactSha256: string; failurePayloadSha256: string;
  sourceArtifactCount: number; sourceArtifactsSha256: string; sourceForwardIssueCount: number; previousAttemptCount: number;
  additionalCalls: { scientific_repair: 1; format_repair: 0 | 1 };
  callsAtAdmission: { scientific_repair: number; format_repair: number };
  /** Present only on explicit shared-stage extensions; each policy fixes its exact amount and allowed kinds. */
  sharedStageRequestAllowance?: { additional: 1 | 2; requestsAtAdmission: number; ceilingBefore: number };
  /** Only the explicitly authorized fourth grant may bind its single scientific risk probe. */
  contextProbeAuthorization?: { version: string; sha256: string };
  reopenedStages: Array<{ stageId: string; previous: V4StageState }>;
  previousStopBoundary: { afterStageId: string; paused: boolean } | null;
}

export interface V4ManualSubmission {
  requestId: string;
  attemptId: string;
  inputFingerprint: string;
  promptSha256: string;
  response: string;
  usage?: { inputTokens: number | null; outputTokens: number | null };
}

export interface V4CommandReceipt {
  key: string;
  payloadSha256: string;
  status: "running" | "completed" | "interrupted";
  revisionStarted: number;
}

export interface V4Terminal {
  kind: V4TerminalKind;
  at: number;
  stageId: string;
  reason: string;
  /** Null means there was no accepted scientific disposition. */
  decisionAttemptId: string | null;
  subject: V4Subject;
  simulation: true;
  publicationReady: false;
  reportText: string;
}

export interface V4Session {
  schemaVersion: "autophysicist-v4-session-v1";
  engine: "v4-forward";
  mode: "simulation";
  id: string;
  revision: number;
  definitionSha256: string;
  workflowVersion: string;
  artifactProtocolVersion: string;
  budgetVersion: string;
  /** Creation-only binding; historical sessions have no implicit policy migration. */
  sourceAssessmentPolicy?: { version: string; sha256: string };
  /** Independent creation-only Literature binding; absence remains historical. */
  literatureAssessmentPolicy?: { version: string; sha256: string };
  /** Independent creation-only Idea binding; absence remains historical. */
  ideaAssessmentPolicy?: { version: string; sha256: string };
  /** Independent creation-only Data and Derivation binding; absence remains historical. */
  dataDerivationAssessmentPolicy?: { version: string; sha256: string };
  dataDerivationAssessmentAdoption?: V4DataDerivationAssessmentAdoption;
  unacceptedStageRecoveries?: V4UnacceptedStageRecovery[];
  maintenanceStageRecoveries?: V4MaintenanceStageRecovery[];
  forwardRuntimePolicy?: { version: string; sha256: string };
  contextRecoveryPolicy?: { version: string; sha256: string };
  flowHardeningPolicy?: { version: string; sha256: string };
  contributionEvidencePolicy?: { version: string; sha256: string };
  responseRecoveryPolicy?: { version: string; sha256: string };
  stageContinuityPolicy?: { version: string; sha256: string };
  evidenceIntegrityPolicy?: { version: string; sha256: string };
  contextAdmissionPolicy?: { version: string; sha256: string };
  /** Creation-only context economy binding; absence remains historical. */
  contextEconomyPolicy?: { version: string; sha256: string };
  /** Supply-only descriptors and current-stage technical holds; absence keeps historical behavior. */
  dataSupplyPolicy?: { version: string; sha256: string };
  dataSourceDiscoveryPolicy?: { version: string; sha256: string };
  retrievalIncrementPolicy?: { version: string; sha256: string };
  dataStageHold?: { schemaVersion: "v4-data-stage-hold-v1"; stageId: string; reason: string;
    recovery: "retry_preparation" | "inspect_technical_failure" | "await_retrieval_increment"; at: number };
  contextAdmissionAdoption?: { schemaVersion: "v4-context-admission-adoption-v1"; previousRevision: number; adoptedAt: number; previousSessionSha256: string; requestIdSha256: string };
  /** Independent creation binding; explicit adoption affects only newly prepared attempts. */
  providerInputAdmissionPolicy?: { version: string; sha256: string };
  providerInputAdmissionAdoption?: ProviderInputAdmissionAdoption;
  programAmendmentPolicy?: { version: string; sha256: string };
  programAmendmentAdoption?: ProgramAmendmentAdoption;
  contextRecoveryLimit?: { stageId: string; inputBytes: number; attemptId: string; receiptSha256: string };
  linkedContinuation?: { schemaVersion: string; sourceSessionId: string; sourceRevision: number; sourceSnapshotSha256: string;
    sourceFinalReportSha256: string; sourceOutcome: string; startStageId: string; requestIdSha256: string; createdAt: number;
    inheritedRequests: number; inheritedAttemptCount: number; inheritedArtifacts: Array<{ id: string; sha256: string }>; notice: string };
  /** Creation-only lineage of a session forked from an accepted checkpoint; the source stays unchanged and separately charged. */
  forkedFrom?: { schemaVersion: string; sourceSessionId: string; sourceRevision: number; sourceSnapshotSha256: string; sourceStatus: string; sourceTerminalKind: string | null;
    checkpointStageId: string; startStageId: string; requestIdSha256: string; createdAt: number; inheritedArtifacts: Array<{ id: string; sha256: string }>;
    sourceTotalRequests: number; sourceAttemptCount: number; budgetReset: true; notice: string;
    /** Exact prior origin from the bound source snapshot; historical provenance only. */
    sourceOrigin?: V4Artifact };
  forwardCompletion?: V4ForwardCompletion;
  forwardOperatorPaused?: boolean;
  /** Operator scheduling scope, not scientific acceptance or a renewed budget. */
  stageStopBoundary?: { afterStageId: string; paused: boolean };
  stageProtocolId?: string;
  stageProtocolSha256?: string;
  manualProvider?: V4ManualProviderConfig;
  manualProviderSha256?: string;
  capacityPolicyAdoption?: V4CapacityPolicyAdoption;
  createdAt: number;
  lastObservedAt: number;
  deadlineAt: number;
  status: "ready" | "running" | "paused" | "terminal";
  stageId: string;
  stages: Record<string, V4StageState>;
  limits: V4BudgetLimits;
  totalRequests: number;
  usage: { status: "simulated_not_billable_measurement" | "manual_external_usage_unknown"; inputTokens: null; outputTokens: null; cost: null };
  artifacts: V4Artifact[];
  attempts: V4Attempt[];
  activeAttemptId: string | null;
  activeCommandKey: string | null;
  commands: V4CommandReceipt[];
  nextCallKind: V4CallKind;
  nextEligibleAt: number;
  repairIssues: string[];
  terminal: V4Terminal | null;
  pendingWorkspaceTool?: V4PendingWorkspaceTool;
}

export type V4CommandAction = "continue" | "auto" | "pause" | "recover" | "stop";
export interface V4Command {
  requestId: string;
  action: V4CommandAction;
  modelId?: string;
}

/** Verified previous accepted reads, not evidence read by the current request. Internal controller metadata only. */
export interface V4ContextReadingHistory {
  attemptId: string;
  stageId: string;
  promptSha256: string;
  responseSha256: string;
  acceptedArtifactIds: string[];
  readArtifacts: Array<{ id: string; sha256: string }>;
}

/** Controller-verified provenance for a report view, never scientific/reviewer acceptance. */
export interface V4LimitedReportReadingHistory {
  version: "v4-limited-report-prior-synthesis-reading-v1";
  subject: V4Subject;
  assessment: { artifactId: string; artifactSha256: string; attemptId: string; promptSha256: string; responseSha256: string };
  authorities: Array<{ id: string; sha256: string }>;
  readings: Array<{ artifactId: string; artifactSha256: string; attemptId: string; promptSha256: string; responseSha256: string }>;
}

export interface V4ProviderRequest {
  dataSupplyPolicy?: { version: string; sha256: string };
  dataSourceDiscoveryPolicy?: { version: string; sha256: string };
  retrievalIncrementPolicy?: { version: string; sha256: string };
  programAmendmentPolicy?: { version: string; sha256: string };
  providerInputAdmissionPolicy?: { version: string; sha256: string };
  sourceAssessmentPolicy?: { version: string; sha256: string };
  literatureAssessmentPolicy?: { version: string; sha256: string };
  ideaAssessmentPolicy?: { version: string; sha256: string };
  dataDerivationAssessmentPolicy?: { version: string; sha256: string };
  evidenceIntegrityPolicy?: { version: string; sha256: string };
  stageContinuityPolicy?: { version: string; sha256: string };
  stageContinuation?: import("./stageContinuityTypes.js").StageContinuationSource;
  responseRecoveryPolicy?: { version: string; sha256: string };
  responseCorrection?: import("./responseRecoveryTypes.js").SameStageCorrectionSource;
  rejectedResponseDiagnostic?: import("./responseRecoveryTypes.js").RejectedResponseDiagnostic;
  contributionEvidencePolicy?: { version: string; sha256: string };
  flowHardeningPolicy?: { version: string; sha256: string };
  forwardRuntimePolicy?: { version: string; sha256: string };
  contextRecoveryPolicy?: { version: string; sha256: string };
  contextAdmissionPolicy?: { version: string; sha256: string };
  contextEconomyPolicy?: { version: string; sha256: string };
  contextRiskProbeUsed?: boolean;
  maintenanceContextProbe?: import("./responseRecoveryTypes.js").MaintenanceContextProbe;
  contextRecoveryLimit?: { stageId: string; inputBytes: number; attemptId: string; receiptSha256: string };
  forwardCompletion?: V4ForwardCompletion;
  contextReadingHistory?: V4ContextReadingHistory[];
  limitedReportReadingHistory?: V4LimitedReportReadingHistory;
  stageProtocolId?: string;
  sessionId: string;
  attemptId: string;
  stageId: string;
  kind: V4CallKind;
  modelId: string;
  inputFingerprint: string;
  subject: V4Subject;
  artifacts: V4Artifact[];
  requiredArtifactKinds: string[];
  repairIssues: string[];
  signal: AbortSignal;
  /** Remaining reservations before this prepare, not a new allowance or a refund. */
  remainingReadingBudget?: { requests: number; artifactAccess: number; scientificRepairs?: number };
  workspaceRetrievalBudget?: V4WorkspaceRetrievalBudget;
  preparedInput?: V4PreparedInput;
  manualProvider?: V4ManualProviderConfig;
}

/** Exactly one outward dispatch per invocation. Existing adapters with hidden retry loops are NOT compatible. */
export interface V4Provider {
  readonly mode: "simulation";
  complete(request: V4ProviderRequest): Promise<string>;
}

export interface V4Store {
  readonly rootPath: string;
  /** Passive journal metadata only; no blob hydration, recovery or directory creation. */
  list?(): Promise<V4SessionList>;
  create(session: V4Session): Promise<void>;
  read(id: string): Promise<V4Session | null>;
  commit(id: string, expectedRevision: number, next: V4Session): Promise<void>;
}

export interface V4SessionSummary {
  id: string;
  title: string;
  revision: number;
  status: V4Session["status"];
  stageId: string;
  stageProtocolId?: string;
  createdAt: number;
  lastObservedAt: number;
  totalRequests: number;
  artifactCount: number;
  terminalKind: V4TerminalKind | null;
}

export interface V4SessionList {
  schemaVersion: "v4-workspace-sessions-v1";
  /** Blob bytes are checked on opening a session, not re-read for a sidebar list. */
  integrityScope: "revision_metadata_only";
  sessions: V4SessionSummary[];
  issues: Array<{ sessionId: string; code: "integrity_error"; message: string }>;
}
