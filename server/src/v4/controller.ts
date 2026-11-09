import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { V4StoreConflictError } from "./sessionStore.js";
import {
  V4_DEFINITION_SHA256, V4_POLICY, V4_STAGE_IDS, fingerprintForSession, forwardTransition,
  stageContract, subjectForSession, validateV4Result,
  manualProviderHash, validManualProvider, sourceSubjectIdentityOnly, effectiveManualProvider, validCapacityPolicyAdoption, manualResponseByteLimitForAttempt,
} from "./contract.js";
import type {
  V4Artifact, V4Attempt, V4BudgetLimits, V4CallKind, V4Command, V4Provider,
  V4ProviderRequest, V4Session, V4StageResult, V4Store, V4TerminalKind,
  V4ManualProviderConfig, V4ManualSubmission, V4SessionList, V4PendingWorkspaceTool, V4WorkspaceToolOutcome, V4WorkspaceRetrievalBudget,
} from "./types.js";
import type { V4PreparedInput, V4StageProtocol, V4DetailedValidation } from "./stageProtocol.js";
import { hasPreparedScientificCorrection, validDetailedValidation, SCIENTIFIC_CONSISTENCY_REPAIR_NOTICE, FORMAT_REPAIR_ONLY_NOTICE } from "./scientificValidationDiagnostics.js";
import { MANUAL_RESEARCH_PROTOCOL_ID, MANUAL_RESEARCH_SEED_BYTES,
  MANUAL_RESEARCH_EVIDENCE_BYTES, MANUAL_RESEARCH_EVIDENCE_COUNT, V4OperatorActionRequired } from "./manualResearchPolicy.js";
import { MODEL_CAPACITY_POLICY, fixedManualProvider } from "../../../shared/model-capacity.mjs";
import { parseWorkspaceToolRequest, validateWorkspaceToolReceipts, workspaceToolReceiptBinding, WORKSPACE_TOOL_OUTCOMES } from "./workspaceToolRequests.js";
import { materializeFullTextReading, FULL_TEXT_READING_KIND } from "./fullTextReading.js";
import { researchContextReadingHistory } from "./researchContext.js";
import { FORWARD_RUNTIME_POLICY_BINDING, hasForwardRuntimePolicy, validForwardRuntimePolicyBinding, stageCallLimit, remainingTaskRequests, remainingStageRequests } from "./forwardRuntimePolicy.js";
import { finalArtifact, isLimitedFinalRequest, localFinalReportContent, prepareLimitedFinalReport, validateLimitedFinalReport } from "./forwardCompletion.js";
import { blockedEmptyCalculationRouting } from "./emptyCalculationRouting.js";
import { CONTEXT_RECOVERY_BINDING, validContextRecoveryPolicy, hasContextRecoveryPolicy } from "./contextRecoveryPolicy.js";
import { CONTEXT_ADMISSION_BINDING, CONTEXT_ADMISSION_POLICY, contextAdmissionHash, hasContextAdmissionPolicy, validContextAdmissionSession, validInputAdmission } from "./contextAdmissionPolicy.js";
import { PROVIDER_INPUT_ADMISSION_BINDING, PROVIDER_INPUT_ADMISSION_POLICY, providerInputAdmissionForAttempt,
  validProviderInputAdmissionSession, providerInputAdmissionAdoptionBlocker, providerInputAdmissionSnapshotSha256,
  validProviderInputAdmissionAdoptionTransition } from "./providerInputAdmission.js";
import { maintenanceContextProbeFor, requestMaintenanceContextProbe, validMaintenanceContextProbeHistory } from "./maintenanceContextProbe.js";
import { admittedExecutionArtifacts } from "./manualResearchProtocol.js";
import { materializeContextReading, CONTEXT_READING_KIND, limitedReportReadingHistory } from "./contextEvidenceReading.js";
import { CONTEXT_CAPACITY_FAILURE } from "./contextCapacityFailure.js";
import { buildLinkedContinuation, linkedContinuationId } from "./linkedContinuation.js";
import { FLOW_HARDENING_BINDING, validFlowHardeningPolicy, hasFlowHardeningPolicy, FLOW_HARDENING_POLICY } from "./flowHardeningPolicy.js";
import { PROGRAM_AMENDMENT_BINDING, PROGRAM_AMENDMENT_POLICY, validProgramAmendmentSession,
  programAmendmentAdoptionBlocker, programAmendmentSnapshotSha256, programAmendmentPolicyForAttempt,
  validProgramAmendmentAdoptionTransition } from "./programAmendmentPolicy.js";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_POLICY, contextEconomyVersion, validContextEconomyPolicy } from "./contextEconomyPolicy.js";
import { DATA_SOURCE_DISCOVERY_BINDING, validDataSourceDiscoveryPolicy } from "./dataSourceDiscoveryPolicy.js";
import { RETRIEVAL_INCREMENT_BINDING, validRetrievalIncrementPolicy, hasRetrievalIncrementPolicy } from "./retrievalIncrementPolicy.js";
import { DATA_SUPPLY_BINDING, dataSupplyPolicyForAttempt, dataSupplyStage, validDataSupplySession } from "./dataSupplyPolicy.js";
import { projectResearchScope } from "./scientificScope.js";
import { buildForkedSession, forkedSessionId, readForkedCheckpointSources, isRecordedStageOutput, FORKED_CHECKPOINT_SCHEMA, FORKED_CHECKPOINT_KIND, FORKED_CHECKPOINT_ORIGIN_ID, type ForkCheckpointInput } from "./forkedCheckpoint.js";
import { buildSupplementHistoryArtifacts, validateSupplementHistoryStructure, type SupplementHistoryInput } from "./supplementHistory.js";
import { buildParentPrimaryReuseArtifacts, validateParentPrimaryReuseStructure, type ParentPrimaryReuseInput, type ParentPrimaryReceipt } from "./parentPrimaryReuse.js";
import { materializeSupplementHistoryHold } from "./supplementHistoryProtocol.js";
import { parseDerivationWindowResponse, validateDerivationFinalReview, derivationWindowPhase, DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REVISION_KIND } from "./derivationAcceptanceWindow.js";
import { parseProgramAmendmentResponse, validateProgramAmendmentFinalAssessment, programAmendmentVersionArtifacts } from "./programAmendment.js";
import { currentProgramAmendment, PROGRAM_AMENDMENT_INITIAL_KIND } from "./programAmendmentBindings.js";
import { validWorkspaceRetrievalBudget, validSessionRetrievalBudget, workspaceRetrievalRemaining } from "./workspaceRetrievalBudget.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING, validContributionEvidenceBinding } from "./contributionEvidencePolicy.js";
import { RESPONSE_RECOVERY_BINDING, validResponseRecoveryPolicy, hasResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import { SOURCE_ASSESSMENT_BINDING, validSourceAssessmentPolicy, hasSourceAssessmentPolicy } from "./sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING, validLiteratureAssessmentPolicy } from "./literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING, validIdeaAssessmentPolicy } from "./ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING, validDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID, dataDerivationAssessmentAdoptionBlocker, dataDerivationAssessmentAdoptionSnapshotSha256,
  effectiveDataDerivationAssessmentPolicy, validDataDerivationAssessmentAdoptionSession, validDataDerivationAssessmentAdoptionTransition } from "./dataDerivationAssessmentAdoption.js";
import { decodeManualResearchResponse } from "./manualResearchProtocol.js";
import { responseCorrectionSource } from "./responseCorrectionSource.js";
import { sameStageCorrectionAdmission } from "./sameStageCorrection.js";
import { STAGE_CONTINUITY_BINDING, validStageContinuityPolicy, hasStageContinuityPolicy } from "./stageContinuityPolicy.js";
import { EVIDENCE_INTEGRITY_BINDING, validEvidenceIntegrityPolicy, hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { recordedScientificStatus, renderRecordedScientificStatus, structuredScientificClosureReason } from "./recordedScientificStatus.js";
import { stageContinuationSource } from "./stageContinuationSource.js";
import { scientificRepairDiagnostic, assertScientificRepairDiagnosticPrompt, bindScientificRepairPreparedInput } from "./scientificRepairDiagnostics.js";
import { MAINTENANCE_STAGE_RECOVERY_POLICY_ID, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID, SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID, SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID, MAINTENANCE_STAGE_RECOVERY_STOP_STAGE, buildMaintenanceStageRecovery,
  maintenanceStageRecoverySnapshotSha256, validMaintenanceStageRecoveries, validMaintenanceStageRecoveryTransition } from "./maintenanceStageRecovery.js";
import { stageContinuationAdmission } from "./stageContinuityAdmission.js";
import { retrievalOperationalFacts, renderRetrievalOperationalFactsAppendix } from "./retrievalOperationalFacts.js";
import { rejectedResponseDiagnostic, stageRejectedResponseDiagnostics, unansweredRejectionIssues } from "./rejectedResponseDiagnostics.js";
import { researchRequiredInputKinds } from "./researchRequiredInputs.js";
import { UNACCEPTED_STAGE_RECOVERY_POLICY_ID, buildUnacceptedStageRecovery, unacceptedStageRecoverySnapshotSha256,
  validUnacceptedStageRecoveries, validUnacceptedStageRecoveryTransition, canUseRemainingScientificCorrection,
  REMAINING_SCIENTIFIC_CORRECTION_NOTICE, nativeScientificCorrectionExhaustionReason } from "./unacceptedStageRecovery.js";

export class V4CommandConflictError extends Error {}
export class V4ProtocolError extends Error {}
class V4StageValidationError extends V4ProtocolError {
  readonly issues: string[];
  readonly findings: V4DetailedValidation["findings"];
  constructor(detail: V4DetailedValidation) {
    super(`Invalid stage artifact: ${detail.issues.join("; ")}`);
    this.issues = [...detail.issues]; this.findings = structuredClone(detail.findings);
  }
}

/** A single invocation denotes one outward request; retries in old adapters must not bypass this boundary. */
export class V4ProviderError extends Error {
  constructor(message: string, readonly retryable = true) { super(message); }
}

const CALL_KINDS: V4CallKind[] = ["author", "scientific_repair", "format_repair", "transport_retry", "artifact_access", "continuation"];
const liveRequests = new Map<string, AbortController>();
const MAX_RESPONSE_BYTES = 128 * 1024;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function digest(value: unknown): string { return createHash("sha256").update(canonical(value)).digest("hex"); }
function responseHash(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function emptyCalls(): Record<V4CallKind, number> {
  return Object.fromEntries(CALL_KINDS.map(kind => [kind, 0])) as Record<V4CallKind, number>;
}
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }

function requirePlainJson(value: unknown): void {
  const visit = (node: unknown, depth: number, ancestors: Set<object>): void => {
    if (node === null || typeof node === "string" || typeof node === "boolean") return;
    if (typeof node === "number" && Number.isFinite(node)) return;
    if (!node || typeof node !== "object" || depth > 64 || ancestors.has(node)
      || (!Array.isArray(node) && Object.getPrototypeOf(node) !== Object.prototype && Object.getPrototypeOf(node) !== null))
      throw new V4ProtocolError("Stage protocol values must be bounded, finite, non-cyclic plain JSON.");
    ancestors.add(node);
    for (const child of Array.isArray(node) ? node : Object.values(node)) visit(child, depth + 1, ancestors);
    ancestors.delete(node);
  };
  visit(value, 0, new Set());
}

/** A materializer may add engine-owned fields but never replace authored values. */
function requirePreservedValues(original: unknown, materialized: unknown): void {
  if (Array.isArray(original)) {
    if (!Array.isArray(materialized) || materialized.length !== original.length) throw new V4ProtocolError("Materialization changed an authored array.");
    original.forEach((item, index) => requirePreservedValues(item, materialized[index]));
  } else if (original !== null && typeof original === "object") {
    if (!materialized || typeof materialized !== "object" || Array.isArray(materialized)) throw new V4ProtocolError("Materialization replaced an authored record.");
    for (const [key, value] of Object.entries(original)) {
      if (!Object.hasOwn(materialized, key)) throw new V4ProtocolError("Materialization removed an authored field.");
      requirePreservedValues(value, (materialized as Record<string, unknown>)[key]);
    }
  } else if (!Object.is(original, materialized)) throw new V4ProtocolError("Materialization changed an authored value.");
}

export class V4Controller {
  private readonly store: V4Store;
  private readonly provider: V4Provider;
  private readonly now: () => number;
  private readonly stageProtocols = new Map<string, V4StageProtocol>();
  private readonly ownerId = randomUUID();
  private readonly ownedRequests = new Set<string>();
  private readonly retrievalGrantCheckpoints = new Set<string>();
  private readonly mutatingSessions = new Map<string, number>();
  private sessionListRead: Promise<V4SessionList> | undefined;
  private disposed = false;

  constructor(options: { store: V4Store; provider: V4Provider; now?: () => number; stageProtocols?: readonly V4StageProtocol[] }) {
    if (options.provider.mode !== "simulation") throw new V4ProtocolError("Real scientific adapters are not adopted; this controller entry is simulation-only.");
    this.store = options.store;
    this.provider = options.provider;
    this.now = options.now ?? Date.now;
    for (const protocol of options.stageProtocols ?? []) {
      if (!protocol || typeof protocol.id !== "string" || !protocol.id.trim() || !/^[a-f0-9]{64}$/.test(protocol.definitionSha256)
        || this.stageProtocols.has(protocol.id) || !Array.isArray(protocol.stageIds) || !protocol.stageIds.length
        || new Set(protocol.stageIds).size !== protocol.stageIds.length || protocol.stageIds.some(id => !V4_STAGE_IDS.includes(id))
        || typeof protocol.prepare !== "function" || typeof protocol.validate !== "function"
        || (protocol.validateDetailed !== undefined && typeof protocol.validateDetailed !== "function")
        || (protocol.materialize !== undefined && typeof protocol.materialize !== "function")
        || (protocol.localIntake !== undefined && typeof protocol.localIntake !== "function"))
        throw new V4ProtocolError("Invalid or duplicate stage protocol registration.");
      this.stageProtocols.set(protocol.id, Object.freeze({
        id: protocol.id, definitionSha256: protocol.definitionSha256, stageIds: Object.freeze([...protocol.stageIds]),
        prepare: protocol.prepare.bind(protocol), validate: protocol.validate.bind(protocol),
        ...(protocol.validateDetailed ? { validateDetailed: protocol.validateDetailed.bind(protocol) } : {}),
        ...(protocol.materialize ? { materialize: protocol.materialize.bind(protocol) } : {}),
        ...(protocol.localIntake ? { localIntake: protocol.localIntake.bind(protocol) } : {}),
      }));
    }
  }

  private assertLive(): void {
    if (this.disposed) throw new V4CommandConflictError("This runtime is disposed. Explicit recovery through a new runtime is required.");
  }

  private validateSession(session: V4Session): void {
    if (session.schemaVersion !== "autophysicist-v4-session-v1" || session.engine !== "v4-forward" || session.mode !== "simulation"
      || session.definitionSha256 !== V4_DEFINITION_SHA256 || session.workflowVersion !== V4_POLICY.workflowVersion
      || session.artifactProtocolVersion !== V4_POLICY.artifactProtocolVersion || session.budgetVersion !== V4_POLICY.budgetVersion
      || !V4_STAGE_IDS.includes(session.stageId)) {
      throw new V4ProtocolError("Unknown or mismatched workflow/artifact/budget version. No migration or provider dispatch was performed.");
    }
    this.protocolForSession(session);
    if ((session.manualProvider !== undefined || session.manualProviderSha256 !== undefined)
      && (!session.stageProtocolId || !validManualProvider(session.manualProvider)
        || session.manualProviderSha256 !== manualProviderHash(session.manualProvider)))
      throw new V4ProtocolError("Invalid pinned manual provider declaration.");
    if (!validCapacityPolicyAdoption(session)) throw new V4ProtocolError("Invalid fixed capacity policy adoption receipt.");
    if (!validForwardRuntimePolicyBinding(session)) throw new V4ProtocolError("Unknown or changed forward runtime policy; no legacy fallback or migration is allowed.");
    if (!validContextRecoveryPolicy(session.contextRecoveryPolicy)) throw new V4ProtocolError("Unknown context recovery policy.");
    if (!validFlowHardeningPolicy(session.flowHardeningPolicy)) throw new V4ProtocolError("Unknown flow hardening policy.");
    if (!validProgramAmendmentSession(session)) throw new V4ProtocolError("Unknown program amendment policy or invalid adoption receipt.");
    if (!validContextEconomyPolicy(session.contextEconomyPolicy)) throw new V4ProtocolError("Unknown context economy policy; no historical migration.");
    if (!validDataSupplySession(session)) throw new V4ProtocolError("Unknown data supply policy; no historical migration.");
    validateSupplementHistoryStructure(session.artifacts);
    validateParentPrimaryReuseStructure(session);
    if (!validResponseRecoveryPolicy(session.responseRecoveryPolicy)) throw new V4ProtocolError("Unknown response recovery policy; no historical migration.");
    if (!validSourceAssessmentPolicy(session.sourceAssessmentPolicy)) throw new V4ProtocolError("Unknown Source assessment policy; no historical migration.");
    if (!validLiteratureAssessmentPolicy(session.literatureAssessmentPolicy)) throw new V4ProtocolError("Unknown Literature assessment policy; no historical migration.");
    if (!validIdeaAssessmentPolicy(session.ideaAssessmentPolicy)) throw new V4ProtocolError("Unknown Idea assessment policy; no historical migration.");
    if (!validDataSourceDiscoveryPolicy(session.dataSourceDiscoveryPolicy) || !validRetrievalIncrementPolicy(session.retrievalIncrementPolicy)) throw new V4ProtocolError("Unknown discovery or retrieval increment policy.");
    if (!validDataDerivationAssessmentPolicy(session.dataDerivationAssessmentPolicy)) throw new V4ProtocolError("Unknown Data and Derivation assessment policy; no historical migration.");
    if (!validDataDerivationAssessmentAdoptionSession(session)) throw new V4ProtocolError("Invalid Data and Derivation assessment adoption receipt.");
    if (!validUnacceptedStageRecoveries(session)) throw new V4ProtocolError("Invalid unaccepted-stage recovery receipt.");
    if (!validMaintenanceStageRecoveries(session)) throw new V4ProtocolError("Invalid maintenance-stage recovery receipt.");
    if (!validMaintenanceContextProbeHistory(session)) throw new V4ProtocolError("Invalid exact maintenance context probe history.");
    if (!validStageContinuityPolicy(session.stageContinuityPolicy)) throw new V4ProtocolError("Unknown stage continuity policy; no historical migration.");
    if (!validEvidenceIntegrityPolicy(session.evidenceIntegrityPolicy)) throw new V4ProtocolError("Unknown evidence integrity policy; no historical migration.");
    if (session.contributionEvidencePolicy !== undefined && !validContributionEvidenceBinding(session.contributionEvidencePolicy)) throw new V4ProtocolError("Unknown contribution evidence policy; no historical session capability was upgraded.");
    if (!validContextAdmissionSession(session)) throw new V4ProtocolError("Invalid context admission policy or adoption receipt.");
    if (!validProviderInputAdmissionSession(session)) throw new V4ProtocolError("Invalid provider-enforced input policy or adoption receipt.");
    if (session.linkedContinuation) {
      const link = session.linkedContinuation, origin = session.artifacts.find(a => a.kind === "linked_continuation_record");
      if (link.schemaVersion !== "v4-linked-context-continuation-v1" || link.sourceSessionId === session.id
        || !Number.isSafeInteger(link.sourceRevision) || link.sourceRevision < 0
        || ![link.sourceSnapshotSha256, link.sourceFinalReportSha256, link.requestIdSha256].every(h => /^[a-f0-9]{64}$/.test(h))
        || !Number.isSafeInteger(link.inheritedRequests) || link.inheritedRequests > session.totalRequests
        || !Number.isSafeInteger(link.inheritedAttemptCount) || link.inheritedAttemptCount > session.attempts.length
        || !origin || origin.author !== "local_mechanical" || !isDeepStrictEqual(origin.content, link)
        || !Array.isArray(link.inheritedArtifacts) || link.inheritedArtifacts.some((a, i) => a.id !== session.artifacts[i]?.id || a.sha256 !== session.artifacts[i]?.sha256))
        throw new V4ProtocolError("Linked continuation lost its exact retained origin, evidence or charged usage.");
    }
    const forkOrigins = session.artifacts.filter(a => a.kind === FORKED_CHECKPOINT_KIND);
    if (!session.forkedFrom && forkOrigins.length) throw new V4ProtocolError("A forked checkpoint record requires its creation-only lineage.");
    if (session.forkedFrom) {
      const link = session.forkedFrom, origin = forkOrigins[0];
      if (link.schemaVersion !== FORKED_CHECKPOINT_SCHEMA || link.sourceSessionId === session.id
        || !Number.isSafeInteger(link.sourceRevision) || link.sourceRevision < 0 || link.budgetReset !== true
        || ![link.sourceSnapshotSha256, link.requestIdSha256].every(h => /^[a-f0-9]{64}$/.test(h))
        || !V4_STAGE_IDS.includes(link.checkpointStageId) || !V4_STAGE_IDS.includes(link.startStageId)
        || V4_STAGE_IDS.indexOf(link.startStageId) <= V4_STAGE_IDS.indexOf(link.checkpointStageId)
        || !Number.isSafeInteger(link.sourceTotalRequests) || link.sourceTotalRequests < 0 || !Number.isSafeInteger(link.sourceAttemptCount) || link.sourceAttemptCount < 0
        || forkOrigins.length !== 1 || !origin || origin.id !== FORKED_CHECKPOINT_ORIGIN_ID || origin.author !== "local_mechanical" || origin.stageId !== link.startStageId
        || !isDeepStrictEqual(origin.content, link)
        || !Array.isArray(link.inheritedArtifacts) || link.inheritedArtifacts.some((a, i) => a.id !== session.artifacts[i]?.id || a.sha256 !== session.artifacts[i]?.sha256)
        || session.artifacts[link.inheritedArtifacts.length]?.id !== FORKED_CHECKPOINT_ORIGIN_ID)
        throw new V4ProtocolError("Forked checkpoint lost its exact origin record or inherited evidence.");
    }
    for (const artifact of session.artifacts.filter(a => a.kind === "supplement_history_reading_note")) {
      const binding = artifact.content.readingBinding as { attemptId?: string } | undefined;
      const attempt = session.attempts.find(item => item.id === binding?.attemptId);
      if (!attempt || attempt.status !== "reading_recorded" || !attempt.response || attempt.responseSha256 !== responseHash(attempt.response)
        || attempt.stageId !== artifact.stageId || !attempt.preparedInput || artifact.author !== "externally_supplied" || artifact.sha256 !== digest(artifact.content))
        throw new V4ProtocolError("Historical reading hold requires its exact counted response and prepared request.");
      const expected = materializeSupplementHistoryHold(attempt.response, this.providerRequest(session, attempt, new AbortController().signal));
      if (!expected || expected.id !== artifact.id || !isDeepStrictEqual(expected.content, artifact.content))
        throw new V4ProtocolError("Historical reading hold differs from the author's recorded response.");
    }
    for (const artifact of session.artifacts.filter(a => a.kind === CONTEXT_READING_KIND)) {
      const binding = artifact.content.readingBinding as { attemptId?: string } | undefined;
      const attempt = session.attempts.find(a => a.id === binding?.attemptId);
      if (!attempt || attempt.status !== "reading_recorded" || !attempt.response || attempt.responseSha256 !== responseHash(attempt.response)
        || attempt.stageId !== artifact.stageId || !attempt.preparedInput)
        throw new V4ProtocolError("Execution reading note has no exact completed response and original counted request.");
      const expected = materializeContextReading(attempt.response, this.providerRequest(session, attempt, new AbortController().signal));
      if (!expected || expected.id !== artifact.id || !isDeepStrictEqual(expected.content, artifact.content))
        throw new V4ProtocolError("Execution reading note differs from the actually recorded response.");
    }
    if (session.contextRecoveryLimit && (!hasContextRecoveryPolicy(session) || !V4_STAGE_IDS.includes(session.contextRecoveryLimit.stageId)
      || !Number.isSafeInteger(session.contextRecoveryLimit.inputBytes) || session.contextRecoveryLimit.inputBytes < 1
      || !session.attempts.some(a => a.id === session.contextRecoveryLimit!.attemptId && a.stageId === session.contextRecoveryLimit!.stageId)
      || !/^[a-f0-9]{64}$/.test(session.contextRecoveryLimit.receiptSha256))) throw new V4ProtocolError("Invalid context rejection recovery receipt.");
    if (session.stageStopBoundary !== undefined && (!session.stageStopBoundary
      || Object.keys(session.stageStopBoundary).sort().join() !== "afterStageId,paused"
      || !V4_STAGE_IDS.includes(session.stageStopBoundary.afterStageId) || typeof session.stageStopBoundary.paused !== "boolean"))
      throw new V4ProtocolError("Invalid persisted operator stage boundary.");
    if (session.pendingWorkspaceTool !== undefined) this.workspaceToolPending(session);
    for (const [index, attempt] of session.attempts.entries()) {
      if (!validSessionRetrievalBudget(attempt.workspaceRetrievalBudget, session, index)
        || !isDeepStrictEqual(attempt.workspaceRetrievalBudget, attempt.preparedInput?.workspaceRetrievalBudget))
        throw new V4ProtocolError("Stored request retrieval budget differs from its frozen prepared input.");
    }
  }

  private protocolForSession(session: V4Session): V4StageProtocol | undefined {
    if (session.stageProtocolId === undefined && session.stageProtocolSha256 === undefined) return undefined;
    const protocol = typeof session.stageProtocolId === "string" ? this.stageProtocols.get(session.stageProtocolId) : undefined;
    if (!protocol || protocol.definitionSha256 !== session.stageProtocolSha256)
      throw new V4ProtocolError("Unknown or changed stage protocol binding. No prepared input was reconstructed or dispatched.");
    return protocol;
  }

  private outsideProtocolScope(session: V4Session): boolean {
    const protocol = this.protocolForSession(session);
    return !!protocol && !protocol.stageIds.includes(session.stageId);
  }

  async read(id: string): Promise<V4Session | null> {
    const session = await this.store.read(id);
    if (session) this.validateSession(session);
    return session;
  }

  async list(): Promise<V4SessionList> {
    if (!this.store.list) throw new V4ProtocolError("This store does not support passive workspace listing; no empty list was inferred.");
    // Coalesce only overlapping reads. No TTL/cache survives completion, and
    // callers receive separate values. This never hydrates or certifies blobs.
    const pending = this.sessionListRead ??= this.store.list();
    try { return structuredClone(await pending); }
    finally { if (this.sessionListRead === pending) this.sessionListRead = undefined; }
  }

  private async writeStore(write: () => Promise<void>): Promise<void> {
    // Reads begun before/during publication cannot become a later caller's list.
    this.sessionListRead = undefined;
    try { await write(); }
    finally { this.sessionListRead = undefined; }
  }

  async createLinkedContinuation(sourceId: string, input: { expectedRevision: number; requestId: string }): Promise<V4Session> {
    this.assertLive();
    const source = await this.read(sourceId);
    if (!source) throw new V4ProtocolError("Linked source session not found.");
    const next = buildLinkedContinuation(source, input, this.now()), id = linkedContinuationId(sourceId, input.requestId);
    const existing = await this.read(id);
    if (existing) {
      if (existing.linkedContinuation?.sourceSnapshotSha256 !== next.linkedContinuation!.sourceSnapshotSha256
        || existing.linkedContinuation.requestIdSha256 !== next.linkedContinuation!.requestIdSha256)
        throw new V4CommandConflictError("Continuation request identity already binds a different source checkpoint.");
      return existing;
    }
    this.validateSession(next);
    try { await this.writeStore(() => this.store.create(next)); }
    catch (error) {
      const raced = await this.read(id);
      if (raced?.linkedContinuation?.sourceSnapshotSha256 === next.linkedContinuation!.sourceSnapshotSha256
        && raced.linkedContinuation.requestIdSha256 === next.linkedContinuation!.requestIdSha256) return raced;
      throw error;
    }
    return structuredClone(next);
  }

  /** Explicit new session from an accepted checkpoint; the source is only read, never committed. */
  async createForkedCheckpoint(sourceId: string, input: ForkCheckpointInput): Promise<V4Session> {
    this.assertLive();
    const source = await this.read(sourceId);
    if (!source) throw new V4ProtocolError("Fork source session not found.");
    if (source.activeAttemptId || source.activeCommandKey || source.pendingWorkspaceTool || source.commands.some(command => command.status === "running"))
      throw new V4CommandConflictError("Fork requires an idle source checkpoint without active work.");
    const ancestors = await readForkedCheckpointSources(source, id => this.read(id));
    const next = buildForkedSession(source, input, this.now(), ancestors), id = forkedSessionId(sourceId, input.requestId);
    const existing = await this.read(id);
    if (existing) {
      if (existing.forkedFrom?.sourceSnapshotSha256 !== next.forkedFrom!.sourceSnapshotSha256 || existing.forkedFrom.requestIdSha256 !== next.forkedFrom!.requestIdSha256
        || existing.forkedFrom.checkpointStageId !== next.forkedFrom!.checkpointStageId)
        throw new V4CommandConflictError("Fork request identity already binds a different source checkpoint.");
      return existing;
    }
    this.validateSession(next);
    try { await this.writeStore(() => this.store.create(next)); }
    catch (error) {
      const raced = await this.read(id);
      if (raced?.forkedFrom?.sourceSnapshotSha256 === next.forkedFrom!.sourceSnapshotSha256 && raced.forkedFrom.requestIdSha256 === next.forkedFrom!.requestIdSha256
        && raced.forkedFrom.checkpointStageId === next.forkedFrom!.checkpointStageId) return raced;
      throw error;
    }
    return structuredClone(next);
  }

  /** Copy exact saved parent history before the first request; never author science or resume the child. */
  async admitSupplementHistory(id: string, input: SupplementHistoryInput): Promise<V4Session> {
    this.assertLive();
    const current = await this.required(id);
    const sources = await readForkedCheckpointSources(current, sourceId => this.read(sourceId));
    return this.mutate(id, session => {
      const additions = buildSupplementHistoryArtifacts(session, input, sources);
      if (!additions.length) return false;
      session.artifacts.push(...additions);
      return true;
    });
  }

  /** Runtime-only ingress after verifying parent and child retrieval journal/blob bytes. */
  async admitParentPrimaryReuse(id: string, input: ParentPrimaryReuseInput, receipts: readonly ParentPrimaryReceipt[]): Promise<V4Session> {
    this.assertLive();
    const current = await this.required(id);
    const sources = await readForkedCheckpointSources(current, sourceId => this.read(sourceId));
    return this.mutate(id, session => {
      const additions = buildParentPrimaryReuseArtifacts(session, input, sources, receipts);
      if (!additions.length) return false;
      session.artifacts.push(...additions);
      return true;
    });
  }

  /** Explicit driver-only mechanical routing, before any optional execution/retrieval. Never called by reads. */
  async advanceDegradedCheckpoint(id: string): Promise<V4Session> {
    this.assertLive();
    return this.mutate(id, session => {
      if (!hasForwardRuntimePolicy(session) || !session.forwardCompletion || session.terminal || session.forwardOperatorPaused
        || session.activeAttemptId || session.pendingWorkspaceTool) return false;
      let changed = false;
      for (let step = 0; step < V4_STAGE_IDS.length && this.bypassUnavailableStage(session); step++) changed = true;
      return changed;
    });
  }

  /** Explicit idle CAS only. Polling, recovery and internal Continue never remove a boundary. */
  async setStageStopBoundary(id: string, input: { expectedRevision: number; afterStageId: string | null }): Promise<V4Session> {
    this.assertLive();
    if (!Number.isSafeInteger(input.expectedRevision) || input.afterStageId !== null && !V4_STAGE_IDS.includes(input.afterStageId))
      throw new V4ProtocolError("A known stage boundary and exact revision are required.");
    return this.mutate(id, session => {
      if (session.revision !== input.expectedRevision || session.terminal || session.activeAttemptId || session.activeCommandKey || session.pendingWorkspaceTool)
        throw new V4CommandConflictError("Stage scope can change only at the exact idle nonterminal checkpoint.");
      if ((session.stageStopBoundary?.afterStageId ?? null) === input.afterStageId) return false;
      if (input.afterStageId === null) delete session.stageStopBoundary;
      else {
        if (V4_STAGE_IDS.indexOf(input.afterStageId) < V4_STAGE_IDS.indexOf(session.stageId))
          throw new V4ProtocolError("A stage boundary cannot rewind completed work.");
        session.stageStopBoundary = { afterStageId: input.afterStageId, paused: false };
      }
      return true;
    });
  }

  private pauseAtStageBoundary(session: V4Session, deferFinalReport = false): boolean {
    const boundary = session.stageStopBoundary;
    if (!boundary || boundary.afterStageId === "final_report" || session.terminal) return false;
    if (!boundary.paused && !deferFinalReport && V4_STAGE_IDS.indexOf(session.stageId) <= V4_STAGE_IDS.indexOf(boundary.afterStageId)) return false;
    boundary.paused = true; session.status = "paused"; session.forwardOperatorPaused = true;
    if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
    return true;
  }

  /** A known pre-dispatch local failure is a technical fact, not a fabricated provider/scientific response. */
  async recordOperationFailure(id: string, input: { expectedRevision: number; stageId: string; reason: string }): Promise<V4Session> {
    this.assertLive();
    return this.mutate(id, session => {
      if (!hasForwardRuntimePolicy(session) || session.revision !== input.expectedRevision || session.stageId !== input.stageId
        || session.terminal || session.forwardOperatorPaused || session.activeAttemptId || session.pendingWorkspaceTool)
        throw new V4CommandConflictError("The local failure no longer binds to the exact idle forward checkpoint.");
      if (typeof input.reason !== "string" || !input.reason.trim() || input.reason.length > 8000)
        throw new V4ProtocolError("A bounded actual operational failure reason is required.");
      this.terminalize(session, "technical_stop", input.reason);
      return true;
    });
  }

  /** One explicit CAS publication, with no drive, recovery, dispatch, deadline reset or scientific mutation. */
  async adoptCapacityPolicy(id: string, input: { expectedRevision: number; policyId: string }): Promise<V4Session> {
    this.assertLive();
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => !["expectedRevision", "policyId"].includes(key))
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || input.policyId !== MODEL_CAPACITY_POLICY.id)
      throw new V4ProtocolError("Capacity adoption requires an exact expected revision and the fixed application policy identity.");
    const current = await this.required(id);
    this.assertLive();
    if (!current.manualProvider) throw new V4ProtocolError("Capacity adoption requires an existing manual provider binding.");
    // Retrying the same completed adoption is passive, even if later explicit work has advanced the session.
    if (current.capacityPolicyAdoption && (input.expectedRevision === current.capacityPolicyAdoption.previousRevision || input.expectedRevision === current.revision))
      return current;
    if (current.revision !== input.expectedRevision) throw new V4StoreConflictError();
    if (current.terminal || !["ready", "paused"].includes(current.status)
      || current.activeAttemptId !== null || current.activeCommandKey !== null || current.commands.some(command => command.status === "running"))
      throw new V4CommandConflictError("Capacity adoption requires an idle, nonterminal checkpoint with no pending request or command.");
    const provider = fixedManualProvider(current.manualProvider.modelId);
    if (manualProviderHash(provider) === current.manualProviderSha256) return current;
    if (current.stageId === "program_execution")
      throw new V4CommandConflictError("Capacity adoption cannot invalidate an execution approval or receipt. Finish the explicit execution checkpoint before adopting a new capacity policy.");
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < current.lastObservedAt) throw new V4ProtocolError("Invalid adoption clock; no existing deadline was changed.");
    const next = structuredClone(current);
    next.revision = current.revision + 1;
    next.capacityPolicyAdoption = { policyId: MODEL_CAPACITY_POLICY.id, previousRevision: current.revision, adoptedAt: at,
      previousManualProviderSha256: current.manualProviderSha256!, manualProvider: provider, manualProviderSha256: manualProviderHash(provider) };
    await this.writeStore(() => this.store.commit(id, current.revision, next));
    return next;
  }

  private async required(id: string): Promise<V4Session> {
    const session = await this.read(id);
    if (!session) throw new V4ProtocolError("V4 session not found.");
    return session;
  }

  /** Explicit pause-point adoption, not research continuation or clock renewal. */
  async adoptContextAdmissionPolicy(id: string, input: { expectedRevision: number; requestId: string }): Promise<V4Session> {
    this.assertLive();
    if (!input || Object.keys(input).sort().join() !== "expectedRevision,requestId" || !Number.isSafeInteger(input.expectedRevision)
      || typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160)
      throw new V4ProtocolError("Context admission adoption requires an exact paused revision and explicit request identity.");
    const current = await this.required(id), requestIdSha256 = contextAdmissionHash(input.requestId);
    if (current.contextAdmissionAdoption?.requestIdSha256 === requestIdSha256 && current.contextAdmissionAdoption.previousRevision === input.expectedRevision) return current;
    if (current.revision !== input.expectedRevision) throw new V4StoreConflictError();
    if (hasContextAdmissionPolicy(current)) return current;
    if (!hasContextRecoveryPolicy(current) || current.terminal || current.status !== "paused" || !current.forwardOperatorPaused
      || current.activeAttemptId || current.activeCommandKey || current.pendingWorkspaceTool || current.commands.some(c => c.status === "running")
      || current.stageId === "program_execution" && !admittedExecutionArtifacts(current.artifacts).length)
      throw new V4CommandConflictError("Adoption requires an operator-paused checkpoint with no pending API/tool/execution and unchanged evidence.");
    const next = structuredClone(current);
    next.revision++; next.contextAdmissionPolicy = { ...CONTEXT_ADMISSION_BINDING };
    next.contextAdmissionAdoption = { schemaVersion: "v4-context-admission-adoption-v1", previousRevision: current.revision,
      adoptedAt: this.now(), previousSessionSha256: contextAdmissionHash(current), requestIdSha256 };
    this.validateSession(next); await this.writeStore(() => this.store.commit(id, current.revision, next)); return next;
  }

  /** Explicit idle-checkpoint adoption changes future admission only, never recorded requests or budgets. */
  async adoptProviderInputAdmissionPolicy(id: string, input: { expectedRevision: number; policyId: string; version: string; previousSessionSha256: string }): Promise<V4Session> {
    this.assertLive();
    if (!input || Object.keys(input).sort().join() !== "expectedRevision,policyId,previousSessionSha256,version"
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
      || input.policyId !== PROVIDER_INPUT_ADMISSION_POLICY.id || input.version !== PROVIDER_INPUT_ADMISSION_POLICY.version
      || !/^[a-f0-9]{64}$/.test(input.previousSessionSha256))
      throw new V4ProtocolError("Provider input adoption requires an exact paused revision, known policy/version and snapshot hash.");
    const current = await this.required(id), prior = current.providerInputAdmissionAdoption;
    if (prior) {
      if (prior.previousRevision === input.expectedRevision && prior.previousSessionSha256 === input.previousSessionSha256
        && prior.policyId === input.policyId && prior.binding.version === input.version) return current;
      throw new V4CommandConflictError("Provider input admission already binds a different checkpoint.");
    }
    if (current.revision !== input.expectedRevision) throw new V4StoreConflictError();
    const blocked = providerInputAdmissionAdoptionBlocker(current);
    if (blocked) throw new V4CommandConflictError(blocked);
    if (providerInputAdmissionSnapshotSha256(current) !== input.previousSessionSha256)
      throw new V4CommandConflictError("Provider input adoption snapshot changed; no research state was modified.");
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < current.lastObservedAt) throw new V4ProtocolError("Invalid adoption clock; no deadline was renewed.");
    const next = structuredClone(current);
    next.revision++;
    next.providerInputAdmissionAdoption = { schemaVersion: "v4-provider-input-admission-adoption-v1", sessionId: current.id,
      policyId: input.policyId, binding: { ...PROVIDER_INPUT_ADMISSION_BINDING }, previousRevision: current.revision,
      previousSessionSha256: input.previousSessionSha256, previousAttemptIds: current.attempts.map(a => a.id), stageId: current.stageId, adoptedAt: at };
    if (!validProviderInputAdmissionAdoptionTransition(current, next)) throw new V4ProtocolError("Provider input adoption changed its frozen checkpoint.");
    this.validateSession(next); await this.writeStore(() => this.store.commit(id, current.revision, next)); return next;
  }

  /** One passive CAS adoption before Programming Plan; never reinterprets an existing prepared request. */
  async adoptProgramAmendmentPolicy(id: string, input: { expectedRevision: number; policyId: string; version: string; previousSessionSha256: string }): Promise<V4Session> {
    this.assertLive();
    if (!input || Object.keys(input).sort().join() !== "expectedRevision,policyId,previousSessionSha256,version"
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
      || input.policyId !== PROGRAM_AMENDMENT_POLICY.id || input.version !== PROGRAM_AMENDMENT_POLICY.version
      || !/^[a-f0-9]{64}$/.test(input.previousSessionSha256))
      throw new V4ProtocolError("Program amendment adoption requires an exact paused revision, known policy/version and snapshot hash.");
    const current = await this.required(id), prior = current.programAmendmentAdoption;
    if (prior) {
      if (prior.previousRevision === input.expectedRevision && prior.previousSessionSha256 === input.previousSessionSha256
        && prior.policyId === input.policyId && prior.binding.version === input.version) return current;
      throw new V4CommandConflictError("Program amendment adoption already binds a different checkpoint.");
    }
    if (current.revision !== input.expectedRevision) throw new V4StoreConflictError();
    const blocked = programAmendmentAdoptionBlocker(current);
    if (blocked) throw new V4CommandConflictError(blocked);
    if (programAmendmentSnapshotSha256(current) !== input.previousSessionSha256)
      throw new V4CommandConflictError("Program amendment checkpoint changed; nothing was adopted.");
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < current.lastObservedAt || at >= current.deadlineAt)
      throw new V4CommandConflictError("Program amendment adoption requires a valid unexpired task clock; deadlines cannot be renewed.");
    const next = structuredClone(current); next.revision++;
    next.programAmendmentAdoption = { schemaVersion: "v4-program-amendment-adoption-v1", sessionId: current.id,
      policyId: input.policyId, binding: { ...PROGRAM_AMENDMENT_BINDING }, previousRevision: current.revision,
      previousSessionSha256: input.previousSessionSha256, previousAttemptIds: current.attempts.map(a => a.id),
      stageId: "programming_plan", adoptedAt: at };
    if (!validProgramAmendmentAdoptionTransition(current, next)) throw new V4ProtocolError("Program amendment adoption changed its frozen checkpoint.");
    this.validateSession(next); await this.writeStore(() => this.store.commit(id, current.revision, next)); return next;
  }

  /** Explicit CAS only: records future authoring policy without dispatching or renewing a budget. */
  async adoptDataDerivationAssessmentPolicy(id: string, input: { expectedRevision: number; policyId: string; version: string; previousSessionSha256: string }): Promise<V4Session> {
    this.assertLive();
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).sort().join() !== "expectedRevision,policyId,previousSessionSha256,version"
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
      || input.policyId !== DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID || input.version !== DATA_DERIVATION_ASSESSMENT_BINDING.version
      || typeof input.previousSessionSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.previousSessionSha256))
      throw new V4ProtocolError("Data and Derivation adoption requires an exact revision, known policy/version and paused snapshot SHA-256.");
    const current = await this.required(id), previousAdoption = current.dataDerivationAssessmentAdoption;
    this.assertLive();
    if (previousAdoption) {
      if (previousAdoption.previousRevision === input.expectedRevision && previousAdoption.previousSessionSha256 === input.previousSessionSha256
        && previousAdoption.policyId === input.policyId && previousAdoption.binding.version === input.version) return current;
      throw new V4CommandConflictError("Data and Derivation adoption already binds a different explicit checkpoint; it cannot be replaced.");
    }
    if (current.revision !== input.expectedRevision) throw new V4StoreConflictError();
    const blocker = dataDerivationAssessmentAdoptionBlocker(current);
    if (blocker) throw new V4CommandConflictError(blocker);
    if (dataDerivationAssessmentAdoptionSnapshotSha256(current) !== input.previousSessionSha256)
      throw new V4CommandConflictError("Data and Derivation adoption snapshot changed; no policy, request or research record was changed.");
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < current.lastObservedAt) throw new V4ProtocolError("Invalid adoption clock; no deadline was renewed.");
    const next = structuredClone(current); next.revision++;
    next.dataDerivationAssessmentAdoption = { schemaVersion: "v4-data-derivation-assessment-adoption-v1", sessionId: current.id, policyId: input.policyId,
      binding: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, previousRevision: current.revision, previousSessionSha256: input.previousSessionSha256,
      previousAttemptIds: current.attempts.map(attempt => attempt.id), stageId: current.stageId, adoptedAt: at };
    if (!validDataDerivationAssessmentAdoptionTransition(current, next)) throw new V4ProtocolError("Data and Derivation adoption failed exact checkpoint validation.");
    this.validateSession(next); await this.writeStore(() => this.store.commit(id, current.revision, next)); return next;
  }

  /** Open only an explicit, unaccepted adjacent window. A later Continue consumes
   * the existing scientific slot; this operation itself never prepares a request. */
  async recoverUnacceptedStage(id: string, input: { expectedRevision: number; policyId: string; stageId: string; attemptId: string; previousSessionSha256: string }): Promise<V4Session> {
    this.assertLive();
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).sort().join() !== "attemptId,expectedRevision,policyId,previousSessionSha256,stageId"
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || input.policyId !== UNACCEPTED_STAGE_RECOVERY_POLICY_ID
      || !V4_STAGE_IDS.includes(input.stageId) || typeof input.attemptId !== "string" || !input.attemptId
      || typeof input.previousSessionSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.previousSessionSha256))
      throw new V4ProtocolError("Explicit unaccepted-stage recovery requires its policy, stage, rejected attempt and exact paused revision/snapshot.");
    const current = await this.required(id); this.assertLive();
    const existing = current.unacceptedStageRecoveries?.find(receipt => receipt.sourceAttemptId === input.attemptId);
    if (existing) {
      if (existing.previousRevision === input.expectedRevision && existing.previousSessionSha256 === input.previousSessionSha256
        && existing.stageId === input.stageId && existing.policyId === input.policyId) return current;
      throw new V4CommandConflictError("That rejected answer already binds a different recovery checkpoint; no allowance was renewed.");
    }
    if (current.revision !== input.expectedRevision) throw new V4StoreConflictError();
    if (current.attempts.at(-1)?.id !== input.attemptId || current.forwardCompletion?.issues.at(-1)?.stageId !== input.stageId
      || unacceptedStageRecoverySnapshotSha256(current) !== input.previousSessionSha256)
      throw new V4CommandConflictError("The exact rejected-stage recovery checkpoint changed; nothing was retried.");
    let next: V4Session;
    try { next = buildUnacceptedStageRecovery(current, this.now()); }
    catch (error) { throw new V4CommandConflictError(errorMessage(error)); }
    if (!validUnacceptedStageRecoveryTransition(current, next)) throw new V4ProtocolError("Unaccepted-stage recovery failed exact immutable checkpoint validation.");
    this.validateSession(next); await this.writeStore(() => this.store.commit(id, current.revision, next)); return next;
  }

  /** Explicit maintenance admission is passive; only a later Continue may use its exact policy-bound extra slots. */
  async recoverMaintenanceStage(id: string, input: { expectedRevision: number; policyId: string; stageId: string; attemptId: string; previousSessionSha256: string; stopAfterStageId: string }): Promise<V4Session> {
    this.assertLive();
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).sort().join() !== "attemptId,expectedRevision,policyId,previousSessionSha256,stageId,stopAfterStageId"
      || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0
      || !([MAINTENANCE_STAGE_RECOVERY_POLICY_ID, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID, SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID, SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID] as readonly string[]).includes(input.policyId)
      || input.stopAfterStageId !== MAINTENANCE_STAGE_RECOVERY_STOP_STAGE || !V4_STAGE_IDS.includes(input.stageId)
      || typeof input.attemptId !== "string" || !input.attemptId || typeof input.previousSessionSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.previousSessionSha256))
      throw new V4ProtocolError("Explicit maintenance recovery requires its fixed policy, stop boundary, rejected stage/attempt and exact paused revision/snapshot.");
    const current = await this.required(id); this.assertLive();
    const existing = current.maintenanceStageRecoveries?.find(receipt => receipt.stageId === input.stageId && receipt.policyId === input.policyId);
    if (existing) {
      if (existing.previousRevision === input.expectedRevision && existing.previousSessionSha256 === input.previousSessionSha256
        && existing.sourceAttemptId === input.attemptId && existing.policyId === input.policyId && existing.stopAfterStageId === input.stopAfterStageId) return current;
      throw new V4CommandConflictError("That stage already has its one maintenance grant for this policy; no further allowance was added.");
    }
    if (current.revision !== input.expectedRevision) throw new V4StoreConflictError();
    if (current.attempts.at(-1)?.id !== input.attemptId || current.forwardCompletion?.issues.at(-1)?.stageId !== input.stageId
      || maintenanceStageRecoverySnapshotSha256(current) !== input.previousSessionSha256)
      throw new V4CommandConflictError("The exact maintenance checkpoint changed; no request was prepared or retried.");
    let next: V4Session;
    try { next = buildMaintenanceStageRecovery(current, this.now(), input.policyId); } catch (error) { throw new V4CommandConflictError(errorMessage(error)); }
    if (!validMaintenanceStageRecoveryTransition(current, next)) throw new V4ProtocolError("Maintenance recovery failed exact immutable checkpoint validation.");
    this.validateSession(next); await this.writeStore(() => this.store.commit(id, current.revision, next)); return next;
  }

  async create(input: { seed: Record<string, unknown>; limits?: Partial<V4BudgetLimits>; stageProtocolId?: string; manualProvider?: V4ManualProviderConfig; id?: string; stopAfterStageId?: string; sourceAssessmentPolicy?: V4Session["sourceAssessmentPolicy"]; literatureAssessmentPolicy?: V4Session["literatureAssessmentPolicy"]; ideaAssessmentPolicy?: V4Session["ideaAssessmentPolicy"]; dataDerivationAssessmentPolicy?: V4Session["dataDerivationAssessmentPolicy"] }): Promise<V4Session> {
    this.assertLive();
    if (!validSourceAssessmentPolicy(input.sourceAssessmentPolicy) || input.sourceAssessmentPolicy && input.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID)
      throw new V4ProtocolError("Source assessment requires the exact creation-only manual-research policy.");
    if (!validLiteratureAssessmentPolicy(input.literatureAssessmentPolicy) || input.literatureAssessmentPolicy && input.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID)
      throw new V4ProtocolError("Literature assessment requires the exact creation-only manual-research policy.");
    if (!validIdeaAssessmentPolicy(input.ideaAssessmentPolicy) || input.ideaAssessmentPolicy && input.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID)
      throw new V4ProtocolError("Idea assessment requires the exact creation-only manual-research policy.");
    if (!validDataDerivationAssessmentPolicy(input.dataDerivationAssessmentPolicy) || input.dataDerivationAssessmentPolicy && input.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID)
      throw new V4ProtocolError("Data and Derivation assessment requires the exact creation-only manual-research policy.");
    if (input.stopAfterStageId !== undefined && !V4_STAGE_IDS.includes(input.stopAfterStageId)) throw new V4ProtocolError("Unknown operator stage boundary.");
    // Trusted workspace draft activation only. HTTP creation does not accept a caller-selected id.
    if (input.id !== undefined && !/^v4-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id))
      throw new V4ProtocolError("A server-issued v4 project identity is required.");
    const protocol = input.stageProtocolId === undefined ? undefined : this.stageProtocols.get(input.stageProtocolId);
    if (input.stageProtocolId !== undefined && !protocol) throw new V4ProtocolError("Unknown stage protocol id.");
    if (input.manualProvider !== undefined && (!protocol || !validManualProvider(input.manualProvider)))
      throw new V4ProtocolError("Manual handoff requires a registered stage protocol and explicit bounded capacity declaration.");
    const seedByteLimit = input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? MANUAL_RESEARCH_SEED_BYTES : 64 * 1024;
    if (input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID && !input.manualProvider)
      throw new V4ProtocolError("The manual research validation profile requires an explicit manual provider declaration.");
    if (!input.seed || Array.isArray(input.seed) || typeof input.seed !== "object" || !Object.keys(input.seed).length
      || Buffer.byteLength(canonical(input.seed)) > seedByteLimit) throw new V4ProtocolError("A nonempty, bounded simulation seed object is required.");
    const limits = { ...V4_POLICY.limits, ...input.limits };
    for (const [key, value] of Object.entries(limits)) {
      if (!Object.hasOwn(V4_POLICY.limits, key) || !Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647)
        throw new V4ProtocolError(`Invalid budget value: ${key}.`);
    }
    for (const key of ["stageRequests", "taskRequests", "stageMs", "taskMs", "requestMs"] as const)
      if (limits[key] === 0) throw new V4ProtocolError(`${key} must be positive.`);
    if (limits.taskRequests > 1000 || limits.stageRequests > 100 || limits.retryBackoffMs > 60_000)
      throw new V4ProtocolError("Simulation budget is outside the bounded control-test envelope.");
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < 0) throw new V4ProtocolError("Invalid clock.");
    const seed: V4Artifact = { id: "seed", stageId: "reference_intake", kind: "source_seed", content: structuredClone(input.seed), sha256: digest(input.seed), author: "user_seed" };
    const session: V4Session = {
      schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: input.id ?? `v4-${randomUUID()}`, revision: 0,
      definitionSha256: V4_DEFINITION_SHA256, workflowVersion: V4_POLICY.workflowVersion,
      artifactProtocolVersion: V4_POLICY.artifactProtocolVersion, budgetVersion: V4_POLICY.budgetVersion,
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { providerInputAdmissionPolicy: { ...PROVIDER_INPUT_ADMISSION_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { dataSupplyPolicy: { ...DATA_SUPPLY_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { flowHardeningPolicy: { ...FLOW_HARDENING_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { programAmendmentPolicy: { ...PROGRAM_AMENDMENT_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { contributionEvidencePolicy: { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { stageContinuityPolicy: { ...STAGE_CONTINUITY_BINDING } } : {}),
      ...(input.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { evidenceIntegrityPolicy: { ...EVIDENCE_INTEGRITY_BINDING } } : {}),
      ...(input.sourceAssessmentPolicy ? { sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } } : {}),
      ...(input.literatureAssessmentPolicy ? { literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING } } : {}),
      ...(input.ideaAssessmentPolicy ? { ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } } : {}),
      ...(input.dataDerivationAssessmentPolicy ? { dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING },
        dataSourceDiscoveryPolicy: { ...DATA_SOURCE_DISCOVERY_BINDING }, retrievalIncrementPolicy: { ...RETRIEVAL_INCREMENT_BINDING } } : {}),
      ...(protocol ? { stageProtocolId: protocol.id, stageProtocolSha256: protocol.definitionSha256 } : {}),
      ...(input.manualProvider ? { manualProvider: structuredClone(input.manualProvider), manualProviderSha256: manualProviderHash(input.manualProvider) } : {}),
      ...(input.stopAfterStageId ? { stageStopBoundary: { afterStageId: input.stopAfterStageId, paused: false } } : {}),
      createdAt: at, lastObservedAt: at, deadlineAt: at + limits.taskMs, status: "ready", stageId: V4_STAGE_IDS[0],
      stages: Object.fromEntries(V4_STAGE_IDS.map(id => [id, { status: "not_started", startedAt: null, requests: 0, calls: emptyCalls(), acceptedArtifactIds: [], reason: null }])),
      limits, totalRequests: 0, usage: { status: input.manualProvider ? "manual_external_usage_unknown" : "simulated_not_billable_measurement", inputTokens: null, outputTokens: null, cost: null },
      artifacts: [seed], attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author",
      nextEligibleAt: at, repairIssues: [], terminal: null,
    };
    if (this.outsideProtocolScope(session)) session.status = "paused";
    await this.writeStore(() => this.store.create(session));
    return structuredClone(session);
  }

  /** Synchronous mutation plus immutable compare-and-publish: no provider call occurs inside a retried transaction. */
  private async mutate(id: string, update: (next: V4Session) => boolean): Promise<V4Session> {
    if (this.retrievalGrantCheckpoints.has(id)) throw new V4CommandConflictError("The exact paused checkpoint is publishing an explicit retrieval grant; refresh before changing it.");
    this.mutatingSessions.set(id, (this.mutatingSessions.get(id) ?? 0) + 1);
    try {
    for (let retry = 0; retry < 5; retry += 1) {
      const current = await this.required(id);
      // A shutdown may occur while disk reads are pending. Do not turn that late
      // read into a new dispatch reservation or scientific acceptance decision.
      if (this.disposed) return current;
      const next = structuredClone(current);
      if (!update(next)) return current;
      // Late evidence/transport/tool receipts may be persisted after Pause, but
      // none of those callbacks is authority to resume the scientific driver.
      if (next.forwardOperatorPaused && !next.terminal) next.status = "paused";
      next.revision = current.revision + 1;
      try { await this.writeStore(() => this.store.commit(id, current.revision, next)); return next; }
      catch (error) { if (!(error instanceof V4StoreConflictError)) throw error; }
    }
    throw new V4CommandConflictError("Concurrent workflow state changed repeatedly. Refresh the checkpoint; nothing was dispatched by this transaction.");
    } finally {
      const remaining = (this.mutatingSessions.get(id) ?? 1) - 1;
      if (remaining) this.mutatingSessions.set(id, remaining); else this.mutatingSessions.delete(id);
    }
  }

  private requestKey(sessionId: string, attemptId: string): string {
    const root = process.platform === "win32" ? this.store.rootPath.toLowerCase() : this.store.rootPath;
    return `${root}\0${sessionId}\0${attemptId}`;
  }

  private attemptIsLive(session: V4Session, attempt: V4Attempt): boolean {
    // A manual handoff has no process-owned network invocation to steal.
    if (session.manualProvider) return false;
    if (attempt.ownerPid === process.pid) return liveRequests.has(this.requestKey(session.id, attempt.id));
    try { process.kill(attempt.ownerPid, 0); return true; }
    catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
  }

  private completeCommand(session: V4Session, key: string, interrupted = false): void {
    const receipt = session.commands.find(item => item.key === key);
    if (receipt?.status === "running") receipt.status = interrupted ? "interrupted" : "completed";
    if (session.activeCommandKey === key) session.activeCommandKey = null;
  }

  private safeRecordTime(session: V4Session): number {
    const at = this.now();
    return Number.isSafeInteger(at) ? Math.max(at, session.lastObservedAt) : session.lastObservedAt;
  }

  private terminalize(session: V4Session, kind: V4TerminalKind, reason: string, decisionAttemptId: string | null = null): void {
    if (session.terminal) return;
    if (kind === "technical_stop" && decisionAttemptId === null && dataSupplyStage(session)) {
      this.holdDataStage(session, reason, "inspect_technical_failure");
      return;
    }
    if (session.dataStageHold) reason += ` Preserved Data technical hold at ${session.dataStageHold.stageId}: ${session.dataStageHold.reason}`;
    delete session.dataStageHold;
    if (hasForwardRuntimePolicy(session) && !(session.stageId === "final_report" && finalArtifact(session))) {
      if (kind === "manuscript_candidate") throw new V4ProtocolError("A candidate cannot finish without the accepted Final Report body.");
      this.recordDowngrade(session, kind, reason, decisionAttemptId);
      if (session.forwardOperatorPaused && kind !== "cancelled") { session.status = "paused"; return; }
      const at = this.now();
      if (kind === "cancelled") delete session.stageStopBoundary;
      if (kind === "cancelled" || session.stageId === "final_report" || !Number.isSafeInteger(at) || at < session.lastObservedAt
        || at >= session.deadlineAt || session.commands.length >= 1000) this.completeLocalReport(session);
      else this.advanceAfterDowngrade(session);
      return;
    }
    const origin = session.stageId;
    const pending = session.attempts.find(item => item.id === session.activeAttemptId);
    if (pending?.status === "dispatching" || pending?.status === "waiting_manual") { pending.status = "outcome_unknown"; pending.error = reason; }
    for (const [id, stage] of Object.entries(session.stages)) {
      if (id === origin && stage.status !== "accepted" && stage.status !== "skipped") { stage.status = "failed"; stage.reason = reason; }
      else if (stage.status === "not_started") stage.status = "not_executed";
    }
    if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
    session.status = "terminal";
    session.activeAttemptId = null;
    session.terminal = {
      kind, at: this.safeRecordTime(session), stageId: origin, reason, decisionAttemptId,
      // A closing diagnostic may contain a new board/contract. It must not
      // retroactively change the subject that the author actually reviewed.
      subject: structuredClone(decisionAttemptId
        ? session.attempts.find(item => item.id === decisionAttemptId)!.subject
        : subjectForSession(session)), simulation: true, publicationReady: false,
      reportText: [session.manualProvider ? "FORWARD WORKFLOW — Final control record; not a scientific paper or publication assessment."
        : "SIMULATION ONLY — Final control record; not a scientific paper or publication assessment.",
        `Outcome: ${kind}`, `Origin stage: ${origin}`, `Reason: ${reason}`,
        decisionAttemptId ? `Bound ${session.manualProvider ? "externally supplied" : "simulated API"} decision: ${decisionAttemptId}` : "No accepted scientific conclusion was obtained.",
        session.manualProvider ? `Reserved external-response requests: ${session.totalRequests}; consult separate automatic-provider receipts for application HTTP dispatches and provider-reported usage. External cost is unknown / not measured.`
          : `Reserved outward requests (including uncertain dispatches): ${session.totalRequests}; real cost: unknown / not measured.`,
        ...V4_STAGE_IDS.map(id => `${id}: ${session.stages[id].status}`)].join("\n"),
    };
    if (hasForwardRuntimePolicy(session)) {
      const report = finalArtifact(session);
      if (!report || typeof report.content.report !== "string" || !report.content.report.trim())
        throw new V4ProtocolError("Final Report body must be persisted atomically before the terminal checkpoint.");
      session.terminal.reportText = report.content.report;
      if (hasEvidenceIntegrityPolicy(session)) {
        const facts = recordedScientificStatus(session.artifacts), appendix = renderRecordedScientificStatus(facts);
        if (facts && appendix) {
          const content = { ...facts, report: appendix };
          session.artifacts.push({ id: "final_report:recorded_scientific_status", stageId: "final_report", kind: "recorded_scientific_status",
            author: "local_mechanical", content, sha256: digest(content) });
          if (!session.terminal.reportText.endsWith(appendix)) session.terminal.reportText += `\n\n${appendix}`;
        }
      }
      if (hasStageContinuityPolicy(session)) {
        const facts = retrievalOperationalFacts(session.artifacts), appendix = renderRetrievalOperationalFactsAppendix(facts);
        if (appendix) {
          const content = { schemaVersion: "v4-engine-retrieval-appendix-v1", title: "Engine retrieval operations (not a scientific assessment)",
            facts, report: appendix, scientificAcceptance: false };
          session.artifacts.push({ id: "final_report:retrieval_operational_facts", stageId: "final_report", kind: "retrieval_operational_facts",
            author: "local_mechanical", content, sha256: digest(content) });
          if (!session.terminal.reportText.endsWith(appendix)) session.terminal.reportText += `\n\n${appendix}`;
        }
      }
    }
  }

  private recordDowngrade(session: V4Session, kind: Exclude<V4TerminalKind, "manuscript_candidate">, reason: string, decisionAttemptId: string | null): void {
    const pending = session.attempts.find(item => item.id === session.activeAttemptId);
    if (pending?.status === "dispatching" || pending?.status === "waiting_manual") { pending.status = "outcome_unknown"; pending.error = reason; }
    const issue = { stageId: session.stageId, kind, reason, decisionAttemptId };
    if (!session.forwardCompletion) session.forwardCompletion = { outcome: kind, issues: [] };
    if (kind === "cancelled" || session.forwardCompletion.outcome === "technical_stop" && kind !== "technical_stop") session.forwardCompletion.outcome = kind;
    session.forwardCompletion.issues.push(issue);
    const stage = session.stages[session.stageId];
    if (stage.status !== "accepted" && stage.status !== "skipped") { stage.status = "failed"; stage.reason = reason; }
    const attempt = decisionAttemptId ? session.attempts.find(item => item.id === decisionAttemptId) : undefined;
    const rejectedDiagnostics = stageRejectedResponseDiagnostics(session);
    const content = { schemaVersion: "v4-forward-downgrade-record-v1", ...issue,
      authoredResponse: attempt?.response ?? null,
      responseSha256: attempt?.responseSha256 ?? null, scientificAcceptance: false,
      ...(rejectedDiagnostics.length ? { rejectedResponseDiagnostics: rejectedDiagnostics } : {}) };
    const id = `${session.stageId}:workflow_downgrade:${session.forwardCompletion.issues.length}`;
    session.artifacts.push({ id, stageId: session.stageId, kind: "workflow_downgrade", content, sha256: digest(content), author: "local_mechanical" });
    session.activeAttemptId = null;
    delete session.pendingWorkspaceTool;
  }

  /** An incomplete Data operation is a durable current-stage hold, not an authored adverse conclusion. */
  private holdDataStage(session: V4Session, reason: string, recovery: NonNullable<V4Session["dataStageHold"]>["recovery"]): void {
    const pending = session.attempts.find(item => item.id === session.activeAttemptId);
    if (pending?.status === "dispatching" || pending?.status === "waiting_manual") {
      pending.status = "outcome_unknown"; pending.error = reason;
      session.nextCallKind = "transport_retry";
    }
    if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
    session.activeAttemptId = null;
    session.status = "paused"; session.forwardOperatorPaused = true;
    session.lastObservedAt = this.safeRecordTime(session);
    session.stages[session.stageId].reason = reason;
    session.dataStageHold = { schemaVersion: "v4-data-stage-hold-v1", stageId: session.stageId, reason, recovery, at: session.lastObservedAt };
  }

  private advanceAfterDowngrade(session: V4Session): void {
    const index = V4_STAGE_IDS.indexOf(session.stageId);
    session.stageId = V4_STAGE_IDS[Math.min(index + 1, V4_STAGE_IDS.length - 1)];
    session.status = "ready"; session.nextCallKind = "author";
    session.nextEligibleAt = this.safeRecordTime(session); session.repairIssues = [];
    this.pauseAtStageBoundary(session);
  }

  private completeLocalReport(session: V4Session): void {
    // Mandatory final delivery is deferred, never fabricated or sealed outside the user's partial-run scope.
    if (this.pauseAtStageBoundary(session, true)) return;
    for (const [id, stage] of Object.entries(session.stages)) if (id !== "final_report" && stage.status === "not_started") {
      stage.status = "not_executed"; stage.reason = "No further scientific operation is authorized or available; mandatory factual Final Report remains required.";
    }
    session.stageId = "final_report";
    const stage = session.stages.final_report;
    if (stage.startedAt === null) stage.startedAt = this.safeRecordTime(session);
    const content = localFinalReportContent(session), id = "final_report:final_report";
    if (finalArtifact(session)) throw new V4ProtocolError("An existing final report cannot be overwritten by a fallback.");
    session.artifacts.push({ id, stageId: "final_report", kind: "final_report", content, sha256: digest(content), author: "local_mechanical" });
    stage.acceptedArtifactIds.push(id); stage.status = "accepted";
    stage.reason = "Final report delivered locally as factual records; no API scientific acceptance was inferred.";
    this.terminalize(session, session.forwardCompletion?.outcome ?? "technical_stop", stage.reason);
  }

  /** Availability is an exact recorded output, not its scientific pass status.
   * A validated adverse artifact can inform unaffected downstream work; a raw
   * response, downgrade diagnostic or unrecorded same-kind object cannot. */
  private bypassUnavailableStage(session: V4Session): boolean {
    if (!hasForwardRuntimePolicy(session) || !session.forwardCompletion || session.stageId === "final_report"
      || session.forwardOperatorPaused || this.pauseAtStageBoundary(session)) return false;
    const isRecordedOutput = (artifact: V4Artifact): boolean => isRecordedStageOutput(session, artifact);
    // An exact completed adverse assessment may select no executable task. Keep
    // its failure and obligations, and omit only pristine program work, one stage
    // at a time so every operator stop boundary remains effective.
    const emptyCalculation = blockedEmptyCalculationRouting(session);
    if (emptyCalculation) {
      session.stages[session.stageId].status = "not_executed";
      session.stages[session.stageId].reason = emptyCalculation.reason;
      this.advanceAfterDowngrade(session);
      return true;
    }
    // Respect the API's already recorded contribution decision. Candidate-only
    // writing/review is inapplicable, not another opportunity to seek a pass.
    // Unaffected scientific work and the mandatory final report are never skipped.
    if (["manuscript_draft", "manuscript_review", "journal_fit_review"].includes(session.stageId)) {
      const synthesis = session.artifacts.find(artifact => artifact.stageId === "evidence_synthesis"
        && artifact.kind === "evidence_synthesis" && ["externally_supplied", "simulated_api"].includes(artifact.author)
        && artifact.content.contributionStatus === "insufficient" && isRecordedOutput(artifact));
      if (synthesis) {
        session.stages[session.stageId].status = "not_executed";
        session.stages[session.stageId].reason = `Recorded insufficient contribution in ${synthesis.id} (${synthesis.sha256}); candidate-only stage is not applicable. No new scientific assessment or model reservation; mandatory Final Report remains required.`;
        this.advanceAfterDowngrade(session);
        return true;
      }
    }
    let required: readonly string[];
    if (["reference_intake", "source_resolution_digest", "source_formula_ledger"].includes(session.stageId))
      required = session.stageId === "source_formula_ledger" ? ["source_resolution_digest"] : ["source_seed"];
    else required = session.stageId === "literature_survey" ? ["source_resolution_digest", ...(!hasSourceAssessmentPolicy(session) ? ["source_formula_ledger"] : [])] : researchRequiredInputKinds(session);
    const missing = required.filter(kind => !session.artifacts.some(artifact => {
      if (artifact.kind !== kind) return false;
      if (artifact.author === "user_seed") return kind === "source_seed" && artifact.id === "seed" && artifact.stageId === "reference_intake";
      return isRecordedOutput(artifact);
    }));
    if (!missing.length) return false;
    session.stages[session.stageId].status = "not_executed";
    session.stages[session.stageId].reason = `Unavailable accepted prerequisites: ${missing.join(", ")}. No substituted science or fake pass.`;
    this.advanceAfterDowngrade(session);
    return true;
  }

  private callLimit(session: V4Session, kind: V4CallKind): number {
    if (hasForwardRuntimePolicy(session)) return stageCallLimit(session, kind);
    return ({ author: 1, scientific_repair: session.limits.scientificRepairs, format_repair: session.limits.formatRepairs,
      transport_retry: session.limits.transportRetries, artifact_access: session.limits.artifactAccess, continuation: session.limits.continuations })[kind];
  }

  private budgetReason(session: V4Session): string | null {
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < session.lastObservedAt) return "Clock moved backwards or became invalid; stopped conservatively without renewing a deadline.";
    session.lastObservedAt = at;
    if (at >= session.deadlineAt) return "Task wall-clock budget exhausted.";
    const stage = session.stages[session.stageId];
    if (stage.startedAt !== null && at >= stage.startedAt + session.limits.stageMs) return "Stage wall-clock budget exhausted.";
    if (session.totalRequests >= session.limits.taskRequests) return "Task request budget exhausted.";
    if (hasForwardRuntimePolicy(session) && remainingTaskRequests(session, session.stageId, session.nextCallKind) <= 0)
      return "Available task request budget exhausted; the exclusive Final Report reservation cannot be consumed upstream.";
    if (!hasForwardRuntimePolicy(session) && stage.requests >= session.limits.stageRequests) return "Stage request budget exhausted.";
    if (hasForwardRuntimePolicy(session) && remainingStageRequests(session, session.stageId, session.nextCallKind) <= 0) return "Stage request budget exhausted.";
    if (stage.calls[session.nextCallKind] >= this.callLimit(session, session.nextCallKind))
      return nativeScientificCorrectionExhaustionReason(session) ?? `${session.nextCallKind} budget exhausted.`;
    return null;
  }

  private providerRequest(session: V4Session, attempt: V4Attempt, signal: AbortSignal): V4ProviderRequest {
    const provider = effectiveManualProvider(session);
    const providerInputPolicy = providerInputAdmissionForAttempt(session, attempt);
    const programAmendmentPolicy = programAmendmentPolicyForAttempt(session, attempt);
    const dataSupplyPolicy = dataSupplyPolicyForAttempt(session);
    const maintenanceProbe = maintenanceContextProbeFor(session, attempt);
    const dataDerivationPolicy = effectiveDataDerivationAssessmentPolicy(session, attempt);
    const responseCorrection = responseCorrectionSource(session, attempt);
    const stageContinuation = stageContinuationSource(session, attempt);
    const position = session.attempts.findIndex(row => row.id === attempt.id);
    const previousAttempt = (position < 0 ? session.attempts : session.attempts.slice(0, position)).filter(row => row.stageId === attempt.stageId).at(-1);
    const rejectedDiagnostic = scientificRepairDiagnostic(session, attempt,
      hasResponseRecoveryPolicy(session) && session.repairIssues.length && previousAttempt
        ? rejectedResponseDiagnostic(previousAttempt, session.repairIssues) : undefined);
    return {
      ...(session.responseRecoveryPolicy ? { responseRecoveryPolicy: { ...session.responseRecoveryPolicy } } : {}),
      ...(session.sourceAssessmentPolicy ? { sourceAssessmentPolicy: { ...session.sourceAssessmentPolicy } } : {}),
      ...(session.literatureAssessmentPolicy ? { literatureAssessmentPolicy: { ...session.literatureAssessmentPolicy } } : {}),
      ...(session.ideaAssessmentPolicy ? { ideaAssessmentPolicy: { ...session.ideaAssessmentPolicy } } : {}),
      ...(dataDerivationPolicy ? { dataDerivationAssessmentPolicy: dataDerivationPolicy } : {}),
      ...(session.stageContinuityPolicy ? { stageContinuityPolicy: { ...session.stageContinuityPolicy } } : {}),
      ...(session.evidenceIntegrityPolicy ? { evidenceIntegrityPolicy: { ...session.evidenceIntegrityPolicy } } : {}),
      ...(stageContinuation ? { stageContinuation } : {}),
      ...(responseCorrection ? { responseCorrection } : {}),
      ...(rejectedDiagnostic ? { rejectedResponseDiagnostic: rejectedDiagnostic } : {}),
      ...(session.forwardRuntimePolicy ? { forwardRuntimePolicy: { ...session.forwardRuntimePolicy } } : {}),
      ...(session.contextRecoveryPolicy ? { contextRecoveryPolicy: { ...session.contextRecoveryPolicy } } : {}),
      ...(session.flowHardeningPolicy ? { flowHardeningPolicy: { ...session.flowHardeningPolicy } } : {}),
      ...(session.contributionEvidencePolicy ? { contributionEvidencePolicy: { ...session.contributionEvidencePolicy } } : {}),
      ...(session.contextAdmissionPolicy ? { contextAdmissionPolicy: { ...session.contextAdmissionPolicy }, contextRiskProbeUsed: session.attempts.some(a => a.id !== attempt.id
        && a.stageId === attempt.stageId && a.preparedInput?.contextAdmission?.mode === "bounded_risk_probe") } : {}),
      ...(providerInputPolicy ? { providerInputAdmissionPolicy: { ...providerInputPolicy } } : {}),
      ...(programAmendmentPolicy ? { programAmendmentPolicy } : {}),
      ...(dataSupplyPolicy ? { dataSupplyPolicy } : {}),
      ...(session.dataSourceDiscoveryPolicy ? { dataSourceDiscoveryPolicy: { ...session.dataSourceDiscoveryPolicy } } : {}),
      ...(session.retrievalIncrementPolicy ? { retrievalIncrementPolicy: { ...session.retrievalIncrementPolicy } } : {}),
      ...(maintenanceProbe ? { maintenanceContextProbe: maintenanceProbe } : {}),
      ...(session.contextEconomyPolicy ? { contextEconomyPolicy: { ...session.contextEconomyPolicy } } : {}),
      ...(session.contextRecoveryLimit ? { contextRecoveryLimit: { ...session.contextRecoveryLimit } } : {}),
      ...(session.forwardCompletion ? { forwardCompletion: structuredClone(session.forwardCompletion) } : {}),
      ...(session.stageProtocolId ? { stageProtocolId: session.stageProtocolId } : {}),
      sessionId: session.id, attemptId: attempt.id, stageId: attempt.stageId, kind: attempt.kind, modelId: attempt.modelId,
      ...(attempt.workspaceRetrievalBudget ? { workspaceRetrievalBudget: structuredClone(attempt.workspaceRetrievalBudget) } : {}),
      inputFingerprint: attempt.inputFingerprint, subject: structuredClone(attempt.subject), artifacts: structuredClone(session.artifacts),
      ...(session.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID ? { contextReadingHistory: researchContextReadingHistory(session) } : {}),
      ...(session.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID && attempt.stageId === "final_report" && session.forwardCompletion
        ? { limitedReportReadingHistory: limitedReportReadingHistory(session) } : {}),
      requiredArtifactKinds: [...stageContract(attempt.stageId).requiredArtifactKinds], repairIssues: [...session.repairIssues], signal,
      remainingReadingBudget: {
        // A maintenance-only science/format extension is not material-reading capacity.
        requests: Math.max(0, Math.min(hasForwardRuntimePolicy(session) ? remainingTaskRequests(session, attempt.stageId, attempt.kind) : session.limits.taskRequests - session.totalRequests,
          session.limits.stageRequests - session.stages[attempt.stageId].requests)),
        artifactAccess: stageCallLimit(session, "artifact_access", attempt.stageId) - session.stages[attempt.stageId].calls.artifact_access,
        // Preview the conditional author/recheck pair, without granting extra
        // ordinary reviewer self-corrections before a valid window is recorded.
        scientificRepairs: (hasFlowHardeningPolicy(session) && attempt.stageId === "derivation_review" && session.limits.scientificRepairs > 0
          ? FLOW_HARDENING_POLICY.derivationRevisionCalls : stageCallLimit(session, "scientific_repair", attempt.stageId)) - session.stages[attempt.stageId].calls.scientific_repair,
      },
      ...(attempt.preparedInput ? { preparedInput: structuredClone(attempt.preparedInput) } : {}),
      ...(provider ? { manualProvider: structuredClone(provider) } : {}),
    };
  }

  private copyRequest(request: V4ProviderRequest): V4ProviderRequest {
    return { ...request, subject: structuredClone(request.subject), artifacts: structuredClone(request.artifacts),
      ...(request.responseRecoveryPolicy ? { responseRecoveryPolicy: { ...request.responseRecoveryPolicy } } : {}),
      ...(request.sourceAssessmentPolicy ? { sourceAssessmentPolicy: { ...request.sourceAssessmentPolicy } } : {}),
      ...(request.literatureAssessmentPolicy ? { literatureAssessmentPolicy: { ...request.literatureAssessmentPolicy } } : {}),
      ...(request.ideaAssessmentPolicy ? { ideaAssessmentPolicy: { ...request.ideaAssessmentPolicy } } : {}),
      ...(request.dataDerivationAssessmentPolicy ? { dataDerivationAssessmentPolicy: { ...request.dataDerivationAssessmentPolicy } } : {}),
      ...(request.dataSourceDiscoveryPolicy ? { dataSourceDiscoveryPolicy: { ...request.dataSourceDiscoveryPolicy } } : {}),
      ...(request.retrievalIncrementPolicy ? { retrievalIncrementPolicy: { ...request.retrievalIncrementPolicy } } : {}),
      ...(request.stageContinuityPolicy ? { stageContinuityPolicy: { ...request.stageContinuityPolicy } } : {}),
      ...(request.evidenceIntegrityPolicy ? { evidenceIntegrityPolicy: { ...request.evidenceIntegrityPolicy } } : {}),
      ...(request.stageContinuation ? { stageContinuation: structuredClone(request.stageContinuation) } : {}),
      ...(request.responseCorrection ? { responseCorrection: structuredClone(request.responseCorrection) } : {}),
      ...(request.maintenanceContextProbe ? { maintenanceContextProbe: structuredClone(request.maintenanceContextProbe) } : {}),
      ...(request.rejectedResponseDiagnostic ? { rejectedResponseDiagnostic: structuredClone(request.rejectedResponseDiagnostic) } : {}),
      ...(request.contextReadingHistory ? { contextReadingHistory: structuredClone(request.contextReadingHistory) } : {}),
      ...(request.limitedReportReadingHistory ? { limitedReportReadingHistory: structuredClone(request.limitedReportReadingHistory) } : {}),
      ...(request.workspaceRetrievalBudget ? { workspaceRetrievalBudget: structuredClone(request.workspaceRetrievalBudget) } : {}),
      requiredArtifactKinds: [...request.requiredArtifactKinds], repairIssues: [...request.repairIssues],
      ...(request.preparedInput ? { preparedInput: structuredClone(request.preparedInput) } : {}),
      ...(request.manualProvider ? { manualProvider: structuredClone(request.manualProvider) } : {}) };
  }

  private checkedPreparedInput(value: V4PreparedInput, protocol: V4StageProtocol, request: V4ProviderRequest): V4PreparedInput {
    requirePlainJson(value);
    assertScientificRepairDiagnosticPrompt(request, value?.prompt, value?.responseTemplate);
    if (value?.contextAdmission?.maintenanceProbe !== undefined
      && !isDeepStrictEqual(value.contextAdmission.maintenanceProbe, requestMaintenanceContextProbe(request)))
      throw new V4ProtocolError("Maintenance context probe must bind the exact explicitly granted scientific request; no other call may borrow its admission.");
    if (value?.contextAdmission?.mode === "bounded_stage_continuation"
      && !isDeepStrictEqual(value.contextAdmission.stageContinuation, stageContinuationAdmission(request, value.prompt)))
      throw new V4ProtocolError("Stage continuation must bind exact completed history, unchanged scientific authorities and counted request purpose.");
    if (value?.contextAdmission?.mode === "bounded_same_stage_correction"
      && (!hasResponseRecoveryPolicy(request) || !isDeepStrictEqual(value.contextAdmission.responseRecovery, sameStageCorrectionAdmission(request, value.prompt))))
      throw new V4ProtocolError("Same-stage correction admission must bind the exact durable rejected response, unchanged authorities, provider and feedback.");
    if (!isDeepStrictEqual(request.workspaceRetrievalBudget, value?.workspaceRetrievalBudget)
      || request.workspaceRetrievalBudget && (typeof value?.prompt !== "string"
        || !value.prompt.includes(`TASK RETRIEVAL BUDGET: ${JSON.stringify(request.workspaceRetrievalBudget)}.`)))
      throw new V4ProtocolError("Prepared input lost its frozen workspace retrieval budget.");
    if (!value || value.protocolId !== protocol.id || value.protocolSha256 !== protocol.definitionSha256
      || typeof value.prompt !== "string" || !value.prompt.trim() || value.promptSha256 !== responseHash(value.prompt)
      || value.estimateKind !== "utf8_byte_upper_bound") throw new V4ProtocolError("Prepared input has an invalid protocol/prompt binding.");
    const bytes = Buffer.byteLength(value.prompt, "utf8");
    const numeric = [value.inputBytes, value.inputTokenUpperBound, value.contextTokens, value.maxOutputTokens, value.safetyTokens];
    const total = value.inputTokenUpperBound + value.maxOutputTokens + value.safetyTokens;
    if (request.manualProvider && (request.modelId !== request.manualProvider.modelId
      || ["contextTokens", "maxOutputTokens", "safetyTokens"].some(key => value[key as keyof V4PreparedInput] !== request.manualProvider![key as keyof V4ManualProviderConfig])))
      throw new V4ProtocolError("Prepared capacity must exactly match the immutable manual provider declaration.");
    if (numeric.some(item => !Number.isSafeInteger(item) || item < 0) || value.inputBytes !== bytes || value.inputTokenUpperBound < bytes
      || value.contextTokens === 0 || value.maxOutputTokens === 0 || !Number.isSafeInteger(total) || !validInputAdmission(value))
      throw new V4ProtocolError("Prepared input violates its bound admission policy or transport-byte safeguard.");
    if (value.contextAdmission && (!isDeepStrictEqual(value.contextAdmission.policy,
      value.contextAdmission.mode === "provider_enforced_input" ? request.providerInputAdmissionPolicy : request.contextAdmissionPolicy)
      || value.contextAdmission.attemptId !== request.attemptId || value.contextAdmission.stageId !== request.stageId
      || value.contextAdmission.inputFingerprint !== request.inputFingerprint))
      throw new V4ProtocolError("Context admission must bind the exact policy and prepared attempt; historical requests cannot acquire an exception.");
    const ids = new Set(request.artifacts.map(artifact => artifact.id));
    if (!Array.isArray(value.readArtifactIds) || new Set(value.readArtifactIds).size !== value.readArtifactIds.length
      || value.readArtifactIds.some(id => typeof id !== "string" || !ids.has(id)))
      throw new V4ProtocolError("Prepared input read coverage must reference unique supplied artifacts and the exact subject.");
    if (!Array.isArray(value.sourceReceipts) || value.sourceReceipts.some(item => !item || typeof item !== "object" || Array.isArray(item))
      || !value.responseTemplate || typeof value.responseTemplate !== "object" || Array.isArray(value.responseTemplate))
      throw new V4ProtocolError("Prepared input requires source receipts and a response-template record.");
    if (!value.readArtifactIds.includes(request.subject.artifactId) && !sourceSubjectIdentityOnly({ ...request, preparedInput: value }))
      throw new V4ProtocolError("Prepared input read coverage must include the exact subject unless its original Source is explicitly bound as an unread identity.");
    return structuredClone(value);
  }

  private validateStageResult(raw: string, session: V4Session, request: V4ProviderRequest, localMechanical = false): V4StageResult {
    if (isLimitedFinalRequest(request)) {
      this.checkedPreparedInput(request.preparedInput!, this.protocolForSession(session)!, request);
      return validateLimitedFinalReport(raw, request);
    }
    let result = localMechanical ? validateV4Result(raw, request) : decodeManualResearchResponse(raw, request);
    if (hasForwardRuntimePolicy(session) && request.stageId === "final_report" && result.disposition !== "retry_current"
      && !result.artifacts.some(item => item.kind === "final_report" && typeof item.content.report === "string" && item.content.report.trim()))
      throw new V4ProtocolError("Final Report requires its real report body; an empty closing diagnostic cannot end the task.");
    const protocol = this.protocolForSession(session);
    if (!protocol) return result;
    if (!protocol.stageIds.includes(request.stageId)) throw new V4ProtocolError("This stage is outside the bound protocol.");
    if (!localMechanical) {
      if (!request.preparedInput) throw new V4ProtocolError("The recorded attempt has no prepared input; regeneration is not permitted.");
      this.checkedPreparedInput(request.preparedInput, protocol, request);
    }
    if (protocol.materialize) {
      const materialized = protocol.materialize(structuredClone(result), this.copyRequest(request));
      requirePlainJson(materialized);
      requirePreservedValues(result, materialized);
      result = validateV4Result(JSON.stringify(materialized), request);
    }
    if (hasPreparedScientificCorrection(request) && protocol.validateDetailed) {
      const detail = protocol.validateDetailed(structuredClone(result), this.copyRequest(request));
      if (!validDetailedValidation(detail)) throw new V4ProtocolError("Stage validation must return synchronous rule-bound structured diagnostics.");
      if (detail.issues.length) throw new V4StageValidationError(detail);
    } else {
      const issues = protocol.validate(structuredClone(result), this.copyRequest(request));
      if (!Array.isArray(issues) || issues.some(issue => typeof issue !== "string")) throw new V4ProtocolError("Stage validation must return a synchronous issue list.");
      if (issues.length) throw Object.assign(new V4ProtocolError(`Invalid stage artifact: ${issues.join("; ")}`), { issues: [...issues] });
    }
    validateDerivationFinalReview(result, request);
    validateProgramAmendmentFinalAssessment(result, request);
    return result;
  }

  private acceptStageResult(session: V4Session, result: V4StageResult, author: V4Artifact["author"], attemptId: string | null): void {
    const stage = session.stages[session.stageId];
    for (const artifact of result.artifacts) {
      const artifactId = `${session.stageId}:${artifact.kind}`;
      if (session.artifacts.some(item => item.id === artifactId)) throw new V4ProtocolError("An accepted artifact cannot be overwritten.");
      session.artifacts.push({ id: artifactId, stageId: session.stageId, kind: artifact.kind,
        content: structuredClone(artifact.content), sha256: digest(artifact.content), author });
      stage.acceptedArtifactIds.push(artifactId);
    }
    session.activeAttemptId = null;
    if (result.disposition === "finish_limited_report") {
      if (!hasForwardRuntimePolicy(session) || session.stageId !== "final_report" || !session.forwardCompletion)
        throw new V4ProtocolError("Limited completion is restricted to the pinned degraded Final Report.");
      stage.status = "accepted"; stage.reason = "API-authored limited report delivered; not candidate-paper acceptance.";
      this.terminalize(session, session.forwardCompletion.outcome, result.decision.summary, attemptId);
    } else if (result.disposition === "close_evidence_insufficient" || result.disposition === "close_invalid_premise") {
      if (hasForwardRuntimePolicy(session) && session.stageId === "final_report") stage.status = "accepted";
      this.terminalize(session, result.disposition === "close_evidence_insufficient" ? "evidence_insufficient" : "invalid_premise", structuredScientificClosureReason(session, result), attemptId);
    } else {
      stage.status = "accepted";
      stage.reason = null;
      if (result.disposition === "finish_manuscript_candidate") this.terminalize(session, "manuscript_candidate", result.decision.summary, attemptId);
      else {
        const transition = forwardTransition(session.stageId, result.disposition);
        for (const skippedId of transition.skippedStageIds) {
          session.stages[skippedId].status = "skipped";
          session.stages[skippedId].reason = result.decision.summary;
        }
        session.stageId = transition.nextStageId;
        session.status = this.outsideProtocolScope(session) ? "paused" : "ready";
        session.nextCallKind = "author";
        session.nextEligibleAt = this.safeRecordTime(session);
        session.repairIssues = [];
        this.pauseAtStageBoundary(session);
        if (session.status === "paused" && session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
        this.completeEmptyDataStages(session);
      }
    }
  }

  /** An accepted Data Contract with no requirement leaves Data Auto Acquisition and Data Intake Validation nothing to do:
   * record both mechanically (engine inventory, not scientific assessment) instead of spending two API calls. */
  private completeEmptyDataStages(session: V4Session): void {
    if (!hasForwardRuntimePolicy(session) || contextEconomyVersion(session) < 2 || !CONTEXT_ECONOMY_POLICY.mechanicalEmptyDataStages) return;
    if (!["data_auto_acquisition", "data_intake_validation"].includes(session.stageId) || session.terminal || session.status === "paused" || session.activeAttemptId) return;
    const contract = session.artifacts.find(item => item.id === "data_contract:data_contract");
    if (!contract || !Array.isArray(contract.content.requirements) || contract.content.requirements.length) return;
    // A pending data-kind dependency needs the API's explicit intake judgement; nothing scientific is decided mechanically.
    const scope = projectResearchScope(session.artifacts);
    if (scope.dependencies.some(dependency => dependency.kind === "data" && scope.dependencyStatuses[dependency.id] === "unresolved")) return;
    // Resume intake only when this same mechanical route recorded acquisition before an explicit boundary.
    if (session.stageId === "data_intake_validation") {
      const acquisition = session.artifacts.find(item => item.id === "data_auto_acquisition:data_auto_acquisition");
      if (acquisition?.author !== "local_mechanical" || session.stages.data_auto_acquisition.status !== "accepted"
        || !session.stages.data_auto_acquisition.acceptedArtifactIds.includes(acquisition.id)) return;
    }
    const summary = "Mechanical completion: the accepted Data Contract binds no external data requirement, so this stage has nothing to acquire or validate. No API call was made; this record is an engine inventory, not a scientific assessment.";
    const decision = { summary, evidenceIds: [], readArtifactIds: [], unresolvedIssues: [], blockingIssues: [],
      reviewStatus: "not_required" as const, remainingClaims: "unassessed" as const, remainingContribution: "unassessed" as const };
    const limitations = ["No requirement was contracted; nothing was acquired or validated. Supplied source definitions remain the only inputs."];
    // acceptStageResult re-enters this helper after checking the next boundary; complete only the current stage here.
    if (session.stageId === "data_auto_acquisition") {
      this.acceptStageResult(session, { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "data_auto_acquisition", disposition: "advance",
        artifacts: [{ kind: "data_auto_acquisition", content: { summary, limitations, scopeChanges: [], acquisitions: [] } }], decision }, "local_mechanical", null);
    } else {
      this.acceptStageResult(session, { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "data_intake_validation", disposition: "advance",
        artifacts: [{ kind: "data_intake_validation", content: { summary, limitations, scopeChanges: [], status: "usable", validations: [] } }], decision }, "local_mechanical", null);
    }
  }

  private closeExhausted(session: V4Session, reason: string): void {
    const previous = [...session.attempts].reverse().find(item => item.stageId === session.stageId && item.response && item.status === "rejected");
    if (previous?.response && previous.inputFingerprint === fingerprintForSession(session)) {
      try {
        const result = this.validateStageResult(previous.response, session, this.providerRequest(session, previous, new AbortController().signal));
        if (result.disposition === "retry_current" && result.onExhaustion) {
          this.terminalize(session, result.onExhaustion, `${reason} Authored fallback: ${result.decision.summary}`, previous.id);
          return;
        }
      } catch { /* A malformed response cannot supply a scientific terminal. */ }
    }
    this.terminalize(session, "technical_stop", reason);
  }

  /** Before launching an amendment or recovering a sealed receipt, settle the
   * existing budgets without reserving a provider call or resuming an operator
   * pause. Expiry preserves the execution journal without claiming acceptance. */
  async settleProgramAmendmentExecutionBudget(id: string): Promise<V4Session> {
    this.assertLive();
    return this.mutate(id, session => {
      if (session.terminal || session.forwardCompletion || session.forwardOperatorPaused || session.activeAttemptId
        || !currentProgramAmendment(session)?.needsExecution) return false;
      const before = session.lastObservedAt, reason = this.budgetReason(session);
      if (reason) { this.closeExhausted(session, reason); return true; }
      return before !== session.lastObservedAt;
    });
  }

  private manualDeadlineIssue(session: V4Session, attempt: V4Attempt): string | null {
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < session.lastObservedAt) return "Manual handoff clock became invalid; its fixed deadline was not renewed.";
    if (at >= attempt.deadlineAt) return "Manual handoff fixed deadline expired; no response was accepted and no application HTTP call was made.";
    return null;
  }

  private workspaceToolPending(session: V4Session): V4PendingWorkspaceTool {
    const pending = session.pendingWorkspaceTool;
    const attempt = pending && session.attempts.find(item => item.id === pending.attemptId);
    if (!pending || !attempt || attempt.status !== "tool_requested" || attempt.workspaceToolCompletion || session.activeAttemptId !== null
      || session.stageId !== pending.stageId || attempt.response === null || attempt.responseSha256 !== pending.responseSha256
      || !isDeepStrictEqual(parseWorkspaceToolRequest(attempt.response, this.providerRequest(session, attempt, new AbortController().signal)), pending))
      throw new V4ProtocolError("Pending workspace tool request lost its exact saved response/policy binding.");
    return pending;
  }

  private workspaceToolBudgetIssue(session: V4Session, pending: V4PendingWorkspaceTool, at: number): string | null {
    const attempt = session.attempts.find(item => item.id === pending.attemptId)!, stage = session.stages[pending.stageId];
    if (!Number.isSafeInteger(at) || at < session.lastObservedAt) return "Workspace tool clock became invalid; no deadline was renewed.";
    if (at >= session.deadlineAt) return "Task wall-clock budget exhausted before workspace tool continuation.";
    if (stage.startedAt === null || at >= stage.startedAt + session.limits.stageMs) return "Stage wall-clock budget exhausted before workspace tool continuation.";
    if (at >= attempt.deadlineAt) return "Original request deadline exhausted before workspace tool continuation.";
    if (session.totalRequests >= session.limits.taskRequests
      || hasForwardRuntimePolicy(session) && remainingTaskRequests(session, session.stageId, "artifact_access") <= 0)
      return "Task request budget exhausted before workspace tool continuation; the Final Report reservation remains exclusive.";
    if (stage.requests >= session.limits.stageRequests) return "Stage request budget exhausted before workspace tool continuation.";
    if (stage.calls.artifact_access >= stageCallLimit(session, "artifact_access", pending.stageId)) return "artifact_access budget exhausted before workspace tool continuation.";
    return null;
  }

  /** Runtime-only metadata admission; excludes concurrent commands without changing the scientific journal. */
  async withRetrievalGrantCheckpoint<T>(id: string, expectedRevision: number, publish: (session: V4Session) => Promise<T>): Promise<T> {
    this.assertLive();
    if (this.retrievalGrantCheckpoints.has(id) || this.mutatingSessions.has(id))
      throw new V4CommandConflictError("Research work is changing this checkpoint; no retrieval increment was granted.");
    this.retrievalGrantCheckpoints.add(id);
    try {
      const session = await this.required(id);
      if (session.revision !== expectedRevision || !hasRetrievalIncrementPolicy(session)
        || session.status !== "paused" || session.forwardOperatorPaused !== true || session.terminal
        || session.activeAttemptId || session.activeCommandKey)
        throw new V4CommandConflictError("Retrieval increments require the exact idle paused checkpoint.");
      const issue = session.pendingWorkspaceTool
        ? this.workspaceToolBudgetIssue(session, this.workspaceToolPending(session), this.now())
        : this.budgetReason(structuredClone(session));
      if (issue) throw new V4CommandConflictError(`No usable retrieval increment: ${issue} No original allowance or deadline was renewed.`);
      return await publish(session);
    } finally { this.retrievalGrantCheckpoints.delete(id); }
  }

  /** The unfunded intent stays intact and creates neither a retrieval receipt nor a scientific verdict. */
  async holdWorkspaceRetrieval(id: string, pending: V4PendingWorkspaceTool): Promise<V4Session> {
    this.assertLive();
    return this.mutate(id, session => {
      if (!hasRetrievalIncrementPolicy(session) || !dataSupplyStage(session) || session.terminal
        || !isDeepStrictEqual(this.workspaceToolPending(session), pending))
        throw new V4ProtocolError("A retrieval hold requires the exact current pending Data operation and creation-bound increment policy.");
      if (session.dataStageHold?.recovery === "await_retrieval_increment") return false;
      this.holdDataStage(session, "The saved source request has no eligible retrieval allowance. It remains pending without dispatch or a scientific verdict; an explicit scoped increment and Continue are required within the original deadlines.", "await_retrieval_increment");
      return true;
    });
  }

  /** Read-only operational preflight; neither a grant nor a hold renews these deadlines. */
  async preflightWorkspaceTool(id: string): Promise<{ pending: V4PendingWorkspaceTool; currentFingerprint: string; remainingMs: number }> {
    this.assertLive();
    const session = await this.required(id), pending = this.workspaceToolPending(session);
    if (session.terminal) throw new V4CommandConflictError("A stopped session cannot dispatch a workspace tool.");
    const at = this.now(), issue = this.workspaceToolBudgetIssue(session, pending, at);
    if (issue) throw new V4CommandConflictError(issue);
    const attempt = session.attempts.find(item => item.id === pending.attemptId)!;
    return { pending: structuredClone(pending), currentFingerprint: fingerprintForSession(session),
      remainingMs: Math.min(session.deadlineAt, session.stages[pending.stageId].startedAt! + session.limits.stageMs, attempt.deadlineAt) - at };
  }

  /** Trusted internal completion only: HTTP uploads have no route to this method or engine-observed receipt admission. */
  async completeWorkspaceTool(id: string, input: { attemptId: string; responseSha256: string; inputFingerprint: string;
    receiptArtifactIds: string[]; outcome: V4WorkspaceToolOutcome }): Promise<V4Session> {
    this.assertLive(); requirePlainJson(input);
    if (!input || Object.keys(input).sort().join() !== "attemptId,inputFingerprint,outcome,receiptArtifactIds,responseSha256"
      || typeof input.attemptId !== "string" || !input.attemptId || !/^[a-f0-9]{64}$/.test(input.responseSha256)
      || !/^[a-f0-9]{64}$/.test(input.inputFingerprint) || !WORKSPACE_TOOL_OUTCOMES.includes(input.outcome)
      || !Array.isArray(input.receiptArtifactIds) || !input.receiptArtifactIds.length || input.receiptArtifactIds.length > 23
      || input.receiptArtifactIds.some(value => typeof value !== "string" || !value) || new Set(input.receiptArtifactIds).size !== input.receiptArtifactIds.length)
      throw new V4ProtocolError("Workspace tool completion requires exact binding, outcome and complete receipt identities.");
    const copy = structuredClone(input);
    const payloadSha256 = digest({ attemptId: copy.attemptId, responseSha256: copy.responseSha256, receiptArtifactIds: copy.receiptArtifactIds, outcome: copy.outcome });
    return this.mutate(id, session => {
      const attempt = session.attempts.find(item => item.id === copy.attemptId);
      if (attempt?.workspaceToolCompletion) {
        if (attempt.workspaceToolCompletion.payloadSha256 !== payloadSha256) throw new V4CommandConflictError("This tool request already has a different immutable completion.");
        return false;
      }
      if (session.terminal) throw new V4CommandConflictError("A stopped scientific session cannot admit a tool completion.");
      const pending = this.workspaceToolPending(session);
      if (pending.attemptId !== copy.attemptId || pending.responseSha256 !== copy.responseSha256 || fingerprintForSession(session) !== copy.inputFingerprint)
        throw new V4CommandConflictError("Tool completion refers to a different pending request or evidence checkpoint.");
      validateWorkspaceToolReceipts(pending, copy.outcome, session.artifacts, copy.receiptArtifactIds);
      if (copy.receiptArtifactIds.some(artifactId => { const artifact = session.artifacts.find(item => item.id === artifactId)!; return artifact.sha256 !== digest(artifact.content); }))
        throw new V4ProtocolError("Tool completion evidence content/hash binding changed.");
      const at = this.now(), issue = this.workspaceToolBudgetIssue(session, pending, at);
      attempt!.workspaceToolCompletion = { outcome: copy.outcome, receiptArtifactIds: copy.receiptArtifactIds, completedAt: this.safeRecordTime(session), payloadSha256 };
      delete session.pendingWorkspaceTool;
      session.nextCallKind = "artifact_access";
      session.activeAttemptId = null;
      session.status = copy.outcome === "cancelled" ? "paused" : "ready";
      session.stages[session.stageId].reason = null;
      session.repairIssues = [];
      session.lastObservedAt = this.safeRecordTime(session);
      session.nextEligibleAt = session.lastObservedAt;
      if (issue) this.terminalize(session, "technical_stop", issue);
      return true;
    });
  }

  /** Persist the exact external answer before the same validation used by simulated providers.
   * This offline ingress is not a network adapter, measured usage receipt, or bypass of stage acceptance.
   */
  async submitManual(id: string, input: V4ManualSubmission): Promise<V4Session> {
    this.assertLive();
    const initial = await this.required(id);
    const responseByteLimit = manualResponseByteLimitForAttempt(initial, input?.attemptId);
    requirePlainJson(input);
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => !["requestId", "attemptId", "inputFingerprint", "promptSha256", "response", "usage"].includes(key))
      || typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160
      || typeof input.attemptId !== "string" || !input.attemptId.trim() || input.attemptId.length > 160
      || typeof input.inputFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(input.inputFingerprint)
      || typeof input.promptSha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.promptSha256)
      || typeof input.response !== "string" || Buffer.byteLength(input.response, "utf8") > responseByteLimit)
      throw new V4ProtocolError(`Malformed or oversized manual submission; complete response must fit the ${responseByteLimit / 1024} KiB profile envelope.`);
    if (input.usage !== undefined && (!input.usage || Array.isArray(input.usage) || typeof input.usage !== "object"
      || Object.keys(input.usage).length !== 2 || Object.keys(input.usage).some(key => !["inputTokens", "outputTokens"].includes(key))
      || [input.usage.inputTokens, input.usage.outputTokens].some(value => value !== null && (!Number.isSafeInteger(value) || value < 0))))
      throw new V4ProtocolError("Manual usage must provide nullable nonnegative integer input/output counts; it is operator-reported, not measured cost.");
    const requestIdSha256 = digest(input.requestId);
    input = structuredClone(input);
    const usage = { status: input.usage === undefined ? "unknown" as const : "operator_reported" as const,
      inputTokens: input.usage?.inputTokens ?? null, outputTokens: input.usage?.outputTokens ?? null, cost: null };
    const payloadSha256 = digest({ attemptId: input.attemptId, inputFingerprint: input.inputFingerprint,
      promptSha256: input.promptSha256, responseSha256: responseHash(input.response), usage });
    let finalize = false;
    let deadlineIssue: string | null = null;
    const recorded = await this.mutate(id, session => {
      finalize = false; deadlineIssue = null;
      if (!session.manualProvider) throw new V4ProtocolError("This session has no manual provider binding.");
      const attempt = session.attempts.find(item => item.id === input.attemptId);
      const usedKey = session.attempts.find(item => item.manualSubmission?.requestIdSha256 === requestIdSha256);
      if (usedKey && usedKey.id !== input.attemptId) throw new V4CommandConflictError("This manual requestId is already bound to a different attempt.");
      if (!attempt || input.inputFingerprint !== attempt.inputFingerprint || input.promptSha256 !== attempt.preparedInput?.promptSha256)
        throw new V4CommandConflictError("Manual answer does not match the exact reserved attempt and prompt.");
      if (attempt.manualSubmission) {
        if (attempt.manualSubmission.payloadSha256 !== payloadSha256 || attempt.response !== input.response)
          throw new V4CommandConflictError("This manual attempt already has a different immutable answer or usage declaration.");
        // Only the first durably recorded key reserves an attempt identity. A new
        // key repeating these same bytes/usage is a passive no-op, not a stored alias.
        // Timely recorded bytes may finish after a restart; never re-prepare or re-reserve.
        if (attempt.status === "response_recorded" && session.activeAttemptId === attempt.id && !session.terminal && session.status !== "paused") finalize = true;
        return false;
      }
      if (session.terminal || session.activeAttemptId !== attempt.id || attempt.status !== "waiting_manual"
        || session.stageId !== attempt.stageId || fingerprintForSession(session) !== attempt.inputFingerprint)
        throw new V4CommandConflictError("The manual request is stopped, superseded, or no longer bound to the current stage.");
      const protocol = this.protocolForSession(session)!;
      this.checkedPreparedInput(attempt.preparedInput!, protocol, this.providerRequest(session, attempt, new AbortController().signal));
      deadlineIssue = this.manualDeadlineIssue(session, attempt);
      if (deadlineIssue) { if (!this.expireMaintenanceProbe(session, attempt, deadlineIssue)) this.terminalize(session, "technical_stop", deadlineIssue); return true; }
      const recordedAt = this.now();
      // Read the clock once more before publication, but do not accept a backwards/late reading.
      if (!Number.isSafeInteger(recordedAt) || recordedAt < session.lastObservedAt || recordedAt >= attempt.deadlineAt) {
        deadlineIssue = "Manual answer arrived outside the fixed clock/deadline boundary.";
        if (!this.expireMaintenanceProbe(session, attempt, deadlineIssue)) this.terminalize(session, "technical_stop", deadlineIssue); return true;
      }
      attempt.response = input.response;
      attempt.responseSha256 = responseHash(input.response);
      attempt.manualSubmission = { requestIdSha256, payloadSha256, recordedAt, usage };
      attempt.status = "response_recorded";
      session.status = session.forwardOperatorPaused ? "paused" : "running";
      session.lastObservedAt = recordedAt;
      finalize = !session.forwardOperatorPaused;
      return true;
    });
    if (deadlineIssue) throw new V4CommandConflictError(deadlineIssue);
    if (!finalize || this.disposed) return recorded;
    await this.finalizeRecorded(id);
    return this.required(id);
  }

  /** Explicit evidence import, before an author request. The caller validates the mechanical receipt;
   * this path never accepts a scientific stage, changes a subject or grants code execution authority.
   * Engine-observed receipts use a separate trusted call site; HTTP uploads cannot choose that author.
   */
  async appendEvidence(id: string, input: { requestId: string; inputFingerprint: string; content: Record<string, unknown>; replaceWaitingAttemptId?: string },
    engineObserved = false): Promise<V4Session> {
    this.assertLive();
    requirePlainJson(input);
    if (!input || typeof input !== "object" || Array.isArray(input)
      || Object.keys(input).some(key => !["requestId", "inputFingerprint", "content", "replaceWaitingAttemptId"].includes(key))
      || typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160
      || typeof input.inputFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(input.inputFingerprint)
      || input.replaceWaitingAttemptId !== undefined && (typeof input.replaceWaitingAttemptId !== "string" || !input.replaceWaitingAttemptId.trim())
      || !input.content || typeof input.content !== "object" || Array.isArray(input.content)
      || Buffer.byteLength(canonical(input.content)) > (engineObserved ? MANUAL_RESEARCH_SEED_BYTES : MANUAL_RESEARCH_EVIDENCE_BYTES))
      throw new V4ProtocolError("Evidence import requires a bounded complete record and exact current input binding.");
    const copy = structuredClone(input);
    const evidenceId = `external:${digest(copy.requestId)}`;
    const content = { schemaVersion: "v4-external-evidence-v1", admission: engineObserved ? "engine_observed" : "operator_supplied",
      sourceInputFingerprint: copy.inputFingerprint, record: copy.content,
      ...(copy.replaceWaitingAttemptId ? { supersededManualAttemptId: copy.replaceWaitingAttemptId } : {}) };
    return this.mutate(id, session => {
      if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID) throw new V4ProtocolError("Evidence import is only available in the explicit manual research profile.");
      const previous = session.artifacts.find(item => item.id === evidenceId);
      if (previous) {
        if (previous.sha256 !== digest(content)) throw new V4CommandConflictError("This import key already binds a different immutable record.");
        return false;
      }
      if (session.pendingWorkspaceTool && !engineObserved) throw new V4CommandConflictError("Resolve the pending workspace tool receipt before importing new operator evidence.");
      const waiting = session.attempts.find(item => item.id === session.activeAttemptId && item.status === "waiting_manual");
      const explicitReplacement = !engineObserved && waiting && copy.replaceWaitingAttemptId === waiting.id;
      if (session.terminal || (session.activeAttemptId && !explicitReplacement) || session.activeCommandKey)
        throw new V4CommandConflictError("Evidence can only be attached at an idle, nonterminal stage before a prepared request.");
      if (copy.replaceWaitingAttemptId && !explicitReplacement) throw new V4CommandConflictError("Only the exact currently waiting manual request can be explicitly superseded for new evidence.");
      if (fingerprintForSession(session) !== copy.inputFingerprint) throw new V4CommandConflictError("Evidence refers to a superseded stage/input binding; refresh before an explicit import.");
      if (session.artifacts.filter(item => item.kind === "external_evidence").length >= MANUAL_RESEARCH_EVIDENCE_COUNT)
        throw new V4ProtocolError("The fixed external evidence record budget is exhausted; imports cannot renew it.");
      const boundToolReceipt = engineObserved && session.pendingWorkspaceTool && WORKSPACE_TOOL_OUTCOMES.some(outcome =>
        isDeepStrictEqual(copy.content.workspaceToolBinding, workspaceToolReceiptBinding(session.pendingWorkspaceTool!, outcome)));
      // Late operational receipts may close an exhausted tool barrier, never renew science or its budgets.
      const at = boundToolReceipt ? this.safeRecordTime(session) : this.now();
      if (!boundToolReceipt && (!Number.isSafeInteger(at) || at < session.lastObservedAt || at >= session.deadlineAt))
        throw new V4CommandConflictError("The fixed task clock has expired or is invalid; imports cannot extend it.");
      const stage = session.stages[session.stageId];
      if (!boundToolReceipt && stage.startedAt !== null && at >= stage.startedAt + session.limits.stageMs)
        throw new V4CommandConflictError("The stage deadline expired; evidence import cannot renew it.");
      if (explicitReplacement) {
        if (this.manualDeadlineIssue(session, waiting) || stage.calls.artifact_access >= stageCallLimit(session, "artifact_access"))
          throw new V4CommandConflictError("This manual handoff expired or its shared evidence-access allowance is exhausted.");
        waiting.status = "outcome_unknown";
        waiting.error = "Operator explicitly superseded the exported manual request to attach new evidence; its reservation and unknown external usage remain recorded.";
        session.activeAttemptId = null;
        session.nextCallKind = "artifact_access";
        session.repairIssues = [waiting.error];
      }
      session.artifacts.push({ id: evidenceId, stageId: session.stageId, kind: "external_evidence", content,
        sha256: digest(content), author: "local_mechanical" });
      session.lastObservedAt = at;
      // A trusted operational budget amendment is an idle configuration action,
      // not Start/Continue intent. Preserve an explicitly paused checkpoint.
      // Ordinary evidence/receipt admission keeps its existing readiness semantics.
      const preserveRuntimePause = engineObserved && session.status === "paused" && session.stageId === "program_execution"
        && copy.content.schemaVersion === "v4-execution-runtime-amendment-v1"
        && copy.content.provenance === "explicit_user_runtime_budget_change"
        && copy.content.policy === "v4-single-operation-30m-v1" && copy.content.scientificChangeAuthorized === false;
      const preserveAmendmentPause = engineObserved && session.status === "paused" && session.forwardOperatorPaused
        && copy.content.schemaVersion === "v4-execution-receipt-v1" && currentProgramAmendment(session) !== null;
      if (!preserveRuntimePause && !preserveAmendmentPause) session.status = "ready";
      return true;
    });
  }

  async command(id: string, command: V4Command, operational: { workspaceRetrievalBudget?: V4WorkspaceRetrievalBudget } = {}): Promise<V4Session> {
    this.assertLive();
    if (!command || typeof command.requestId !== "string" || !command.requestId.trim() || command.requestId.length > 160
      || !["continue", "auto", "pause", "recover", "stop"].includes(command.action)
      || Object.keys(command).some(key => !["requestId", "action", "modelId"].includes(key))
      || (command.modelId !== undefined && (typeof command.modelId !== "string" || !command.modelId.trim() || command.modelId.length > 160)))
      throw new V4ProtocolError("Unknown command or malformed command identity. No fallback to legacy controls is allowed.");
    if (Object.keys(operational).some(key => key !== "workspaceRetrievalBudget")
      || operational.workspaceRetrievalBudget !== undefined && (!validWorkspaceRetrievalBudget(operational.workspaceRetrievalBudget)
        || !["continue", "auto"].includes(command.action)))
      throw new V4ProtocolError("Only internal request preparation accepts an exact workspace retrieval snapshot.");
    const retrievalBudget = operational.workspaceRetrievalBudget ? structuredClone(operational.workspaceRetrievalBudget) : undefined;
    const key = digest(command.requestId);
    const payload = digest({ action: command.action, modelId: command.modelId ?? "mock-default" });
    let admitted = false;
    let abortKey: string | null = null;
    let recoverRaw = false;
    const initial = await this.mutate(id, session => {
      admitted = false; abortKey = null; recoverRaw = false;
      let resumedPause = false;
      if (!validSessionRetrievalBudget(retrievalBudget, session)) throw new V4ProtocolError("Retrieval budget must belong to this session and its exact creation policy.");
      if (session.manualProvider && command.modelId !== undefined && command.modelId !== session.manualProvider.modelId)
        throw new V4ProtocolError("A manual session cannot change its pinned model or capacity declaration.");
      const existing = session.commands.find(item => item.key === key);
      if (existing && existing.payloadSha256 !== payload) throw new V4CommandConflictError("This requestId is already bound to a different command or model.");
      if (session.terminal || existing) return false;
      const failedProbe = session.attempts.at(-1);
      if (["continue", "auto", "recover"].includes(command.action) && !session.activeAttemptId
        && failedProbe?.status === "outcome_unknown" && failedProbe.preparedInput?.contextAdmission?.maintenanceProbe
        && maintenanceContextProbeFor(session, failedProbe)) return false;
      if (command.action !== "stop" && session.stageStopBoundary?.paused) return false;
      if (session.dataStageHold && ["continue", "auto", "recover"].includes(command.action)) {
        if (session.dataStageHold.recovery === "await_retrieval_increment" && session.pendingWorkspaceTool
          && (!retrievalBudget || workspaceRetrievalRemaining(retrievalBudget, session.stageId, session.pendingWorkspaceTool.tool) <= 0))
          throw new V4CommandConflictError("The saved source request is still unfunded. Grant an explicit scoped retrieval increment before Continue; no provider request was reserved.");
        // Explicit continuation retries only this current stage, within its original allowance.
        // Reading/preparation can recover after an external repair; exhaustion needs a separately identified checkpoint fork.
        const reason = this.budgetReason(session);
        if (reason) throw new V4CommandConflictError(`Data stage remains paused: ${reason} No allowance was renewed. Inspect the checkpoint, explicitly stop for a factual report, or start a separately identified checkpoint fork.`);
        if (command.action === "recover") return false;
        delete session.dataStageHold;
      }
      if (hasForwardRuntimePolicy(session) && command.action === "pause") {
        const pending = session.attempts.find(item => item.id === session.activeAttemptId);
        if (pending?.status === "dispatching") {
          abortKey = this.requestKey(id, pending.id); pending.status = "outcome_unknown";
          pending.error = "Operator paused the active request; no new dispatch or scientific verdict is authorized.";
          session.activeAttemptId = null; session.nextCallKind = "transport_retry";
          this.pauseMaintenanceProbeFailure(session, pending);
        }
        if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey, true);
        session.status = "paused"; session.forwardOperatorPaused = true;
        if (session.commands.length < 1000) session.commands.push({ key, payloadSha256: payload, status: "completed", revisionStarted: session.revision });
        return true;
      }
      if (hasForwardRuntimePolicy(session) && ["continue", "auto", "recover"].includes(command.action)) {
        resumedPause = session.forwardOperatorPaused === true;
        session.forwardOperatorPaused = false;
        if (command.action !== "recover" && session.forwardCompletion && session.stages[session.stageId].status === "failed" && session.stageId !== "final_report") this.advanceAfterDowngrade(session);
      }
      if (session.pendingWorkspaceTool && ["continue", "auto", "recover"].includes(command.action)) {
        const pending = this.workspaceToolPending(session), reason = this.workspaceToolBudgetIssue(session, pending, this.now());
        if (reason) { this.terminalize(session, "technical_stop", reason); return true; }
        const message = "Workspace literature request awaits its exact operational receipt; no scientific stage or new API request was accepted.";
        if (session.status === "paused" && session.stages[session.stageId].reason === message) return resumedPause;
        session.status = "paused"; session.stages[session.stageId].reason = message;
        return true;
      }
      // A bounded profile ends before the next unsupported stage. Repeated controls
      // must not create receipts until their cap turns a safe checkpoint terminal.
      if (command.action !== "stop" && this.outsideProtocolScope(session)) return false;
      const waiting = session.attempts.find(item => item.id === session.activeAttemptId && item.status === "waiting_manual");
      if (waiting && command.action !== "stop") {
        const issue = this.manualDeadlineIssue(session, waiting);
        if (!issue) return resumedPause;
        if (this.expireMaintenanceProbe(session, waiting, issue)) return true;
        this.terminalize(session, "technical_stop", issue);
        return true;
      }
      if (session.commands.length >= 1000) {
        const pending = session.attempts.find(item => item.id === session.activeAttemptId);
        if (pending) abortKey = this.requestKey(id, pending.id);
        this.terminalize(session, command.action === "stop" ? "cancelled" : "technical_stop",
          command.action === "stop" ? "Operator stopped the simulation; no scientific verdict is inferred."
            : "Control receipt budget exhausted; no additional command or provider loop was opened.");
        return true;
      }
      const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
      if (command.action === "continue" || command.action === "auto") {
        if (hasForwardRuntimePolicy(session) && attempt?.status === "response_recorded" && !session.activeCommandKey) {
          recoverRaw = true; session.status = "running";
        } else {
          if (session.activeCommandKey || attempt) throw new V4CommandConflictError("An active or interrupted attempt exists. Inspect it or explicitly recover; do not redispatch it.");
          session.status = "ready";
        }
        session.activeCommandKey = key;
      } else if (command.action === "recover") {
        if (attempt && this.attemptIsLive(session, attempt)) throw new V4CommandConflictError("The previous attempt still has a live runtime owner; recovery cannot steal it.");
        if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey, true);
        if (attempt?.status === "response_recorded") {
          recoverRaw = true;
          session.activeCommandKey = key;
          session.status = "running";
        } else {
          if (attempt) {
            attempt.status = "outcome_unknown";
            attempt.error = "Explicit orphan recovery: prior dispatch may have executed; budget is not refunded.";
            session.nextCallKind = "transport_retry";
            session.repairIssues = [attempt.error];
          }
          session.activeAttemptId = null;
          session.status = "paused";
          if (attempt) this.pauseMaintenanceProbeFailure(session, attempt);
        }
      } else {
        if (attempt) {
          abortKey = this.requestKey(id, attempt.id);
          if (attempt.status === "dispatching") {
            attempt.status = "outcome_unknown";
            attempt.error = "Operator interrupted the attempt; dispatch outcome may be unknown.";
            session.activeAttemptId = null;
            session.nextCallKind = "transport_retry";
          }
        }
        if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey, true);
        session.status = "paused";
      }
      session.commands.push({ key, payloadSha256: payload, status: "running", revisionStarted: session.revision });
      if (command.action === "stop") this.terminalize(session, "cancelled", "Operator stopped the simulation; no scientific verdict is inferred.");
      if (!["continue", "auto"].includes(command.action) && !recoverRaw) this.completeCommand(session, key);
      admitted = true;
      return true;
    });
    if (abortKey) liveRequests.get(abortKey)?.abort();
    if (!admitted || initial.terminal) return initial;
    if (recoverRaw) {
      await this.finalizeRecorded(id);
      return this.finishDrive(id, key);
    }
    if (command.action !== "continue" && command.action !== "auto") return initial;
    // Persistence failures propagate unchanged, retaining their exact checkpoint
    // for explicit recovery; they are never reinterpreted as scientific verdicts.
    const maxSteps = command.action === "auto" ? initial.limits.taskRequests + V4_STAGE_IDS.length + 1 : 1;
    for (let step = 0; step < maxSteps; step += 1) {
      this.assertLive();
      let session = await this.required(id);
      if (session.terminal || session.status === "paused" || session.activeCommandKey !== key) break;
      const wait = session.nextEligibleAt - this.now();
      if (wait > 0) {
        if (wait > session.limits.retryBackoffMs || wait > 60_000) {
          await this.mutate(id, current => { this.terminalize(current, "technical_stop", "Invalid or backwards retry clock."); return true; });
          break;
        }
        await new Promise(resolve => setTimeout(resolve, wait));
        session = await this.required(id);
        if (session.status === "paused" || session.terminal || session.activeCommandKey !== key) break;
      }
      await this.executeOne(id, key, command.modelId ?? "mock-default", retrievalBudget);
    }
    return this.finishDrive(id, key);
  }

  private async finishDrive(id: string, key: string): Promise<V4Session> {
    if (this.disposed) return this.required(id);
    return this.mutate(id, session => {
      if (session.terminal || session.activeCommandKey !== key) return false;
      this.completeCommand(session, key);
      return true;
    });
  }

  private async executeOne(id: string, commandKey: string, modelId: string, retrievalBudget?: V4WorkspaceRetrievalBudget): Promise<void> {
    const attemptId = randomUUID();
    const liveKey = this.requestKey(id, attemptId);
    const abort = new AbortController();
    liveRequests.set(liveKey, abort);
    this.ownedRequests.add(liveKey);
    try {
      const reserved = await this.mutate(id, session => {
        if (session.terminal || session.status === "paused" || session.activeCommandKey !== commandKey) return false;
        if (session.activeAttemptId) throw new V4CommandConflictError("Another stage attempt already owns the next dispatch.");
        if (currentProgramAmendment(session)?.needsExecution) {
          // Waiting for a real run must not bypass the original clocks or shared
          // allowance and strand an expired candidate behind an endless pause.
          const reason = this.budgetReason(session);
          if (reason) { this.closeExhausted(session, reason); return true; }
          session.status = "paused";
          session.stages[session.stageId].reason = "The appended program candidate awaits its actual engine execution; no assessor request or scientific acceptance was prepared.";
          this.completeCommand(session, commandKey);
          return true;
        }
        // Sessions that reach an empty-contract acquisition stage by fork or resume complete it here, before any reservation.
        const stageBefore = session.stageId; this.completeEmptyDataStages(session); if (session.stageId !== stageBefore) return true;
        if (this.bypassUnavailableStage(session)) return true;
        const reason = this.budgetReason(session);
        if (reason) { this.closeExhausted(session, reason); return true; }
        const at = session.lastObservedAt;
        const stage = session.stages[session.stageId];
        if (stage.startedAt === null) stage.startedAt = at;
        if (hasForwardRuntimePolicy(session) && session.forwardCompletion && session.stageId === "final_report"
          && !session.artifacts.some(item => item.id === "final_report:workflow_completion_record")) {
          const content = localFinalReportContent(session);
          session.artifacts.push({ id: "final_report:workflow_completion_record", stageId: "final_report", kind: "workflow_completion_record",
            content, sha256: digest(content), author: "local_mechanical" });
        }
        // An interrupted attempt answered nothing, so the validator issues it was sent to fix are still owed.
        // Restore them here, in the same mutation and before providerRequest below, so the prompt,
        // REQUEST_BINDING and every correctionFeedbackSha256 derived from this list are built from one array.
        // The append is idempotent and bounded: unansweredRejectionIssues returns [] unless a trailing run of
        // outcome_unknown attempts sits directly on a same-fingerprint rejected attempt, so at most one
        // rejection's frozen list is ever restored and issues already present are filtered out. A preflight
        // pause below can persist the extended list without an attempt consuming it, and a later invocation's
        // closeExhausted (:1437) may then revalidate a stored response against it; that cannot admit anything,
        // because closeExhausted reads only result.onExhaustion and the licence this list grants is strictly
        // smaller than today's once the accepted set moves to a reference-only line.
        const owedIssues = unansweredRejectionIssues(session);
        if (owedIssues.length) session.repairIssues = [...session.repairIssues, ...owedIssues];
        const attempt: V4Attempt = { id: attemptId, commandKey, stageId: session.stageId, kind: session.nextCallKind, modelId: session.manualProvider?.modelId ?? modelId,
          ownerId: this.ownerId, ownerPid: process.pid, status: "dispatching", inputFingerprint: fingerprintForSession(session),
          subject: subjectForSession(session), startedAt: at,
          deadlineAt: Math.min(at + session.limits.requestMs, stage.startedAt + session.limits.stageMs, session.deadlineAt),
          response: null, responseSha256: null, error: null,
          ...(retrievalBudget ? { workspaceRetrievalBudget: structuredClone(retrievalBudget) } : {}) };
        const protocol = this.protocolForSession(session);
        if (protocol) {
          const request = this.providerRequest(session, attempt, abort.signal);
          try {
            if (session.stageId === "reference_intake" && protocol.localIntake) {
              const raw = protocol.localIntake(this.copyRequest(request));
              requirePlainJson(raw);
              const result = this.validateStageResult(JSON.stringify(raw), session, request, true);
              if (result.disposition !== "advance" || result.onExhaustion !== undefined || result.decision.reviewStatus !== "not_required"
                || result.decision.remainingClaims !== "unassessed" || result.decision.remainingContribution !== "unassessed")
                throw new V4ProtocolError("Local intake may only accept a mechanical reference manifest, not a scientific decision.");
              this.acceptStageResult(session, result, "local_mechanical", null);
              return true;
            }
            attempt.preparedInput = this.checkedPreparedInput(bindScientificRepairPreparedInput(request, isLimitedFinalRequest(request)
              ? prepareLimitedFinalReport(this.copyRequest(request), protocol) : protocol.prepare(this.copyRequest(request))), protocol, request);
          } catch (error) {
            if (request.maintenanceContextProbe) {
              session.status = "paused"; session.forwardOperatorPaused = true;
              stage.reason = `The explicitly authorized scientific context probe could not be prepared: ${errorMessage(error)} No provider request was reserved; no input was truncated or allowance renewed.`;
              this.completeCommand(session, commandKey);
              return true;
            }
            if (error instanceof V4OperatorActionRequired) {
              if (dataSupplyStage(session)) {
                this.holdDataStage(session, error.message, "retry_preparation");
                return true;
              }
              if (hasForwardRuntimePolicy(session) && /capacity|input bytes|allowance|overflow/i.test(error.message)) {
                this.terminalize(session, "technical_stop", `Bounded complete-input preflight failed: ${error.message}`);
                return true;
              }
              session.status = "paused";
              stage.reason = error.message;
              this.completeCommand(session, commandKey);
              return true;
            }
            this.terminalize(session, "technical_stop", `Local stage preflight failed before any provider reservation: ${errorMessage(error)}`);
            return true;
          }
        }
        stage.status = "active";
        stage.reason = null;
        stage.requests += 1;
        stage.calls[session.nextCallKind] += 1;
        session.totalRequests += 1;
        session.attempts.push(attempt);
        session.activeAttemptId = attemptId;
        session.status = session.manualProvider ? "paused" : "running";
        if (session.manualProvider) {
          attempt.status = "waiting_manual";
          this.completeCommand(session, commandKey);
        }
        return true;
      });
      if (reserved.activeAttemptId !== attemptId || reserved.terminal || this.disposed || abort.signal.aborted) return;
      const attempt = reserved.attempts.find(item => item.id === attemptId)!;
      if (attempt.status === "waiting_manual") return;
      let raw: string;
      try { raw = await this.dispatch(this.providerRequest(reserved, attempt, abort.signal), attempt.startedAt, attempt.deadlineAt, abort); }
      catch (error) {
        if (this.disposed) return;
        await this.recordFailure(id, attemptId, error);
        return;
      }
      if (this.disposed || abort.signal.aborted) return;
      if (typeof raw !== "string" || Buffer.byteLength(raw) > MAX_RESPONSE_BYTES) {
        await this.recordFailure(id, attemptId, new V4ProviderError("Response exceeds the declared simulation transport envelope.", false));
        return;
      }
      await this.mutate(id, session => {
        if (session.terminal || session.activeAttemptId !== attemptId) return false;
        const active = session.attempts.find(item => item.id === attemptId)!;
        if (active.status !== "dispatching" || active.ownerId !== this.ownerId) return false;
        active.response = raw;
        active.responseSha256 = responseHash(raw);
        active.status = "response_recorded";
        const receivedAt = this.now();
        if (!Number.isSafeInteger(receivedAt) || receivedAt < session.lastObservedAt || receivedAt >= active.deadlineAt) {
          this.terminalize(session, "technical_stop", "Response arrived outside the fixed clock/deadline boundary; raw response preserved without scientific acceptance.");
        } else session.lastObservedAt = receivedAt;
        return true;
      });
      if (!this.disposed) await this.finalizeRecorded(id);
    } finally {
      liveRequests.delete(liveKey);
      this.ownedRequests.delete(liveKey);
    }
  }

  private async dispatch(request: V4ProviderRequest, startedAt: number, deadline: number, abort: AbortController): Promise<string> {
    const beforeDispatch = this.now();
    if (!Number.isSafeInteger(beforeDispatch) || beforeDispatch < startedAt)
      throw new V4ProviderError("Clock moved backwards or became invalid before provider dispatch; no outward call was made.", false);
    if (beforeDispatch >= deadline)
      throw new V4ProviderError("Fixed deadline expired before provider dispatch; no outward call was made.", false);
    const timeout = Math.max(1, Math.min(2_147_483_647, deadline - beforeDispatch));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(() => {
          if (abort.signal.aborted || this.disposed) throw new V4ProviderError("Dispatch interrupted.");
          const dispatchAt = this.now();
          if (!Number.isSafeInteger(dispatchAt) || dispatchAt < beforeDispatch)
            throw new V4ProviderError("Clock moved backwards or became invalid before provider dispatch; no outward call was made.", false);
          if (dispatchAt >= deadline) throw new V4ProviderError("Fixed deadline expired before provider dispatch; no outward call was made.", false);
          return this.provider.complete(request);
        }),
        new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(new V4ProviderError("Dispatch interrupted; its outcome may be unknown."));
          abort.signal.addEventListener("abort", onAbort, { once: true });
          timer = setTimeout(() => { reject(new V4ProviderError("Provider deadline exceeded; dispatch outcome may be unknown.")); abort.abort(); }, timeout);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) abort.signal.removeEventListener("abort", onAbort);
    }
  }

  /** Trusted transport ingress: a durable dispatch receipt, not an authored scientific response.
   * No public route accepts this operation. A new retry consumes the existing transport allowance.
   */
  async failManualDispatch(id: string, input: { attemptId: string; inputFingerprint: string; error: string; retryable: boolean; receiptSha256: string }): Promise<V4Session> {
    this.assertLive();
    if (!/^[a-f0-9]{64}$/.test(input.receiptSha256) || typeof input.error !== "string" || !input.error || typeof input.retryable !== "boolean")
      throw new V4ProtocolError("A durable transport failure receipt is required.");
    return this.mutate(id, session => {
      const attempt = session.attempts.find(item => item.id === input.attemptId);
      if (!attempt || attempt.inputFingerprint !== input.inputFingerprint)
        throw new V4CommandConflictError("The failure receipt does not bind to the exact reserved input.");
      const receipt = `Transport receipt ${input.receiptSha256} (retryable=${input.retryable}): ${input.error.slice(0, 3500)}`;
      if (attempt?.status === "outcome_unknown" && attempt.error === receipt) return false;
      if (session.terminal || !session.manualProvider || session.activeAttemptId !== input.attemptId || attempt?.status !== "waiting_manual"
        || attempt.inputFingerprint !== input.inputFingerprint || input.inputFingerprint !== fingerprintForSession(session))
        throw new V4CommandConflictError("The transport failure no longer binds to the waiting request. No checkpoint was changed.");
      attempt.status = "outcome_unknown";
      attempt.error = receipt;
      session.activeAttemptId = null;
      session.nextCallKind = "transport_retry";
      session.repairIssues = [receipt];
      session.status = "paused";
      session.nextEligibleAt = this.safeRecordTime(session) + session.limits.retryBackoffMs;
      if (this.pauseMaintenanceProbeFailure(session, attempt)) return true;
      if (input.error.startsWith(CONTEXT_CAPACITY_FAILURE) && hasContextRecoveryPolicy(session) && attempt.preparedInput) {
        // A smaller batching target, not a newly claimed provider capability or
        // a change to the fixed model envelope. The failed send stays charged.
        const recoveryBytes = hasContextAdmissionPolicy(session) && attempt.preparedInput.contextAdmission?.mode === "bounded_risk_probe"
          ? CONTEXT_ADMISSION_POLICY.softInputBytes : Math.max(1, Math.floor(attempt.preparedInput.inputBytes * 0.75));
        session.contextRecoveryLimit = { stageId: session.stageId, inputBytes: recoveryBytes,
          attemptId: attempt.id, receiptSha256: input.receiptSha256 };
        session.nextCallKind = "artifact_access";
        session.status = session.forwardOperatorPaused ? "paused" : "ready";
        const reason = this.budgetReason(session); if (reason) this.closeExhausted(session, reason);
        return true;
      }
      if (!input.retryable) this.terminalize(session, "technical_stop", receipt);
      else { const reason = this.budgetReason(session); if (reason) this.closeExhausted(session, reason); }
      return true;
    });
  }

  private async recordFailure(id: string, attemptId: string, error: unknown): Promise<void> {
    await this.mutate(id, session => {
      if (session.terminal || session.activeAttemptId !== attemptId) return false;
      const attempt = session.attempts.find(item => item.id === attemptId)!;
      attempt.status = "outcome_unknown";
      attempt.error = errorMessage(error).slice(0, 4000);
      session.activeAttemptId = null;
      session.nextCallKind = "transport_retry";
      session.repairIssues = [attempt.error];
      session.status = "ready";
      session.nextEligibleAt = this.safeRecordTime(session) + session.limits.retryBackoffMs;
      if (this.pauseMaintenanceProbeFailure(session, attempt)) return true;
      if (error instanceof V4ProviderError && !error.retryable) this.terminalize(session, "technical_stop", attempt.error);
      else {
        const reason = this.budgetReason(session);
        if (reason) this.closeExhausted(session, reason);
      }
      return true;
    });
  }

  /** This explicitly granted attempt has no transport or material follow-up.
   * An error is an operational failure, never a scientific answer or quota refund. */
  private pauseMaintenanceProbeFailure(session: V4Session, attempt: V4Attempt): boolean {
    if (attempt.preparedInput?.contextAdmission?.maintenanceProbe === undefined) return false;
    if (!maintenanceContextProbeFor(session, attempt)) throw new V4ProtocolError("Failed maintenance probe no longer matches its immutable one-request grant.");
    session.status = "paused"; session.forwardOperatorPaused = true; session.nextCallKind = "scientific_repair";
    if (attempt.error) session.repairIssues = [attempt.error];
    session.stages[attempt.stageId].reason = "The one explicitly authorized scientific context probe failed or its transport outcome is unknown. Its request remains charged. Operator action is required; no automatic retry, reading, quota refund or scientific conclusion was made.";
    if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
    return true;
  }

  private expireMaintenanceProbe(session: V4Session, attempt: V4Attempt, issue: string): boolean {
    if (attempt.preparedInput?.contextAdmission?.maintenanceProbe === undefined) return false;
    attempt.status = "outcome_unknown"; attempt.error = `Fixed maintenance request boundary: ${issue} Any external outcome remains unverified; no response was accepted.`;
    session.activeAttemptId = null;
    return this.pauseMaintenanceProbeFailure(session, attempt);
  }

  private async finalizeRecorded(id: string): Promise<void> {
    await this.mutate(id, session => {
      if (session.terminal || session.status === "paused") return false;
      const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
      if (!attempt || attempt.status !== "response_recorded" || attempt.response === null) return false;
      if (attempt.inputFingerprint !== fingerprintForSession(session) || attempt.responseSha256 !== responseHash(attempt.response))
        throw new V4ProtocolError("Stored response does not bind to the current immutable authority.");
      let result: V4StageResult;
      let request: V4ProviderRequest;
      try {
        request = this.providerRequest(session, attempt, new AbortController().signal);
        const amendment = parseProgramAmendmentResponse(attempt.response, request, raw => this.validateStageResult(raw, session, request));
        if (amendment) {
          if (session.attempts.filter(item => item.stageId === attempt.stageId && item.id !== attempt.id).at(-1)?.status === "outcome_unknown")
            throw new V4CommandConflictError("An unresolved prior outcome cannot open or advance a program amendment.");
          this.checkedPreparedInput(attempt.preparedInput!, this.protocolForSession(session)!, request);
          session.artifacts.push({ id: `${amendment.kind}:${attempt.id}`, stageId: attempt.stageId, kind: amendment.kind,
            content: amendment.content, sha256: digest(amendment.content), author: "externally_supplied" });
          attempt.status = amendment.kind === PROGRAM_AMENDMENT_INITIAL_KIND ? "revision_requested" : "revision_recorded";
          attempt.error = null; session.activeAttemptId = null; session.status = "ready"; session.nextCallKind = "scientific_repair";
          session.repairIssues = [];
          session.stages[session.stageId].reason = "Current-stage program amendment recorded; original science and failures remain immutable, and new code needs actual execution and a fresh assessment.";
          if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
          return true;
        }
        const revision = parseDerivationWindowResponse(attempt.response, request, raw => this.validateStageResult(raw, session, request));
        if (revision) {
          this.checkedPreparedInput(attempt.preparedInput!, this.protocolForSession(session)!, request);
          session.artifacts.push({ id: `${revision.kind}:${attempt.id}`, stageId: attempt.stageId, kind: revision.kind,
            content: revision.content, sha256: digest(revision.content), author: "externally_supplied" });
          attempt.status = revision.kind === DERIVATION_INITIAL_REVIEW_KIND ? "revision_requested" : "revision_recorded";
          attempt.error = null; session.activeAttemptId = null; session.status = "ready"; session.nextCallKind = "scientific_repair";
          session.repairIssues = []; session.stages[session.stageId].reason = "Pre-acceptance derivation window; no upstream transition or final scientific support.";
          if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
          return true;
        }
        const historyHold = materializeSupplementHistoryHold(attempt.response, request);
        if (historyHold) {
          this.checkedPreparedInput(attempt.preparedInput!, this.protocolForSession(session)!, request);
          if (session.artifacts.some(item => item.id === historyHold.id)) throw new V4ProtocolError("History reading already has its immutable current-attempt record.");
          session.artifacts.push({ id: historyHold.id, stageId: attempt.stageId, kind: "supplement_history_reading_note",
            content: historyHold.content, sha256: digest(historyHold.content), author: "externally_supplied" });
          attempt.status = "reading_recorded"; attempt.error = null;
          session.activeAttemptId = null; session.nextCallKind = "artifact_access"; session.repairIssues = [];
          this.holdDataStage(session, "Required historical records remain unread or partially read. Preserve the author's exact reading note and continue this stage explicitly within its original allowance; no scientific insufficiency was inferred.", "retry_preparation");
          return true;
        }
        const contextReading = materializeContextReading(attempt.response, request);
        const reading = contextReading ?? materializeFullTextReading(attempt.response, request);
        if (reading) {
          this.checkedPreparedInput(attempt.preparedInput!, this.protocolForSession(session)!, request);
          if (session.artifacts.some(item => item.id === reading.id)) throw new V4ProtocolError("This reading attempt already has an immutable note.");
          session.artifacts.push({ id: reading.id, stageId: attempt.stageId, kind: contextReading ? CONTEXT_READING_KIND : FULL_TEXT_READING_KIND,
            content: reading.content, sha256: digest(reading.content), author: "externally_supplied" });
          attempt.status = "reading_recorded"; attempt.error = null;
          session.activeAttemptId = null; session.status = "ready"; session.nextCallKind = "artifact_access";
          session.repairIssues = []; session.stages[session.stageId].reason = null;
          if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
          return true;
        }
        const tool = parseWorkspaceToolRequest(attempt.response, request);
        if (tool) {
          if (session.artifacts.filter(artifact => artifact.kind === "external_evidence").length >= MANUAL_RESEARCH_EVIDENCE_COUNT)
            throw new V4ProtocolError("A workspace tool request requires capacity for its durable operational root receipt; evidence limits cannot be renewed.");
          attempt.status = "tool_requested"; attempt.error = null;
          session.pendingWorkspaceTool = tool; session.activeAttemptId = null;
          session.nextCallKind = "artifact_access"; session.status = "paused"; session.repairIssues = [];
          session.stages[session.stageId].reason = "Workspace literature request awaits its exact operational receipt; no scientific stage or new API request was accepted.";
          if (session.activeCommandKey) this.completeCommand(session, session.activeCommandKey);
          return true;
        }
        result = this.validateStageResult(attempt.response, session, request);
      }
      catch (error) {
        attempt.status = "rejected";
        attempt.error = errorMessage(error).slice(0, 4000);
        session.repairIssues = (error as { issues?: string[] }).issues ?? [attempt.error];
        if (hasResponseRecoveryPolicy(session)) attempt.rejectionIssues = [...session.repairIssues];
        session.activeAttemptId = null;
        session.status = "ready";
        session.nextCallKind = "format_repair";
        session.repairIssues.push(FORMAT_REPAIR_ONLY_NOTICE);
        if (error instanceof V4StageValidationError && error.findings.length) {
          // The real validator, not API text or an error keyword, owns this
          // classification. Budget exhaustion must not fall back to a format
          // call that is unable to change the conflicting scientific fields.
          session.nextCallKind = "scientific_repair";
          session.repairIssues = session.repairIssues.filter(issue => issue !== FORMAT_REPAIR_ONLY_NOTICE);
          session.repairIssues.push(SCIENTIFIC_CONSISTENCY_REPAIR_NOTICE);
        } else if (canUseRemainingScientificCorrection(session, attempt, this.now())) {
          session.nextCallKind = "scientific_repair";
          session.repairIssues = session.repairIssues.filter(issue => issue !== FORMAT_REPAIR_ONLY_NOTICE);
          session.repairIssues.push(REMAINING_SCIENTIFIC_CORRECTION_NOTICE);
        }
        const reason = this.budgetReason(session);
        if (reason) this.closeExhausted(session, reason);
        return true;
      }
      if (result.disposition === "retry_current") {
        attempt.status = "rejected";
        attempt.error = result.decision.summary;
        session.repairIssues = [...result.decision.blockingIssues, result.decision.summary];
        if (hasResponseRecoveryPolicy(session)) attempt.rejectionIssues = [...session.repairIssues];
        session.nextCallKind = "scientific_repair";
        session.activeAttemptId = null;
        session.status = "ready";
        const reason = this.budgetReason(session);
        if (reason) this.closeExhausted(session, reason);
        return true;
      }
      const programVersions = programAmendmentVersionArtifacts(result, request!);
      attempt.status = "accepted";
      this.acceptStageResult(session, result, session.manualProvider ? "externally_supplied" : "simulated_api", attempt.id);
      session.artifacts.push(...programVersions);
      // Bind the complete author revision only after its final passed review.
      // The original, preliminary review and candidate remain immutable history.
      if (attempt.stageId === "derivation_review" && result.disposition === "advance"
        && result.artifacts.some(a => a.kind === "derivation_review" && a.content.status === "passed")
        // Reuse the pre-acceptance request: acceptance already cleared repairIssues, and rebuilding the request here would
        // recompute the scientific-correction diagnostic history against an attempt whose prepared template still binds it.
        && derivationWindowPhase({ ...request!, artifacts: structuredClone(session.artifacts), stageId: attempt.stageId }) === "final_review") {
        const candidate = session.artifacts.find(a => a.kind === DERIVATION_REVISION_KIND)!;
        const review = session.artifacts.find(a => a.id === "derivation_review:derivation_review")!;
        const proof = { id: "derivation_review:reviewed_derivation", stageId: "derivation_review", kind: "reviewed_derivation",
          content: structuredClone(candidate.content.content) as Record<string, unknown>, sha256: digest(candidate.content.content), author: candidate.author };
        const binding = { schemaVersion: "v4-derivation-accepted-version-v1", candidateId: candidate.id, candidateSha256: candidate.sha256,
          proofId: proof.id, proofSha256: proof.sha256, reviewId: review.id, reviewSha256: review.sha256,
          originalArtifactId: candidate.content.originalArtifactId, originalSha256: candidate.content.originalSha256 };
        session.artifacts.push(proof, { id: "derivation_review:accepted_version", stageId: "derivation_review", kind: "derivation_accepted_version",
          content: binding, sha256: digest(binding), author: "local_mechanical" });
      }
      return true;
    });
  }

  /** Shutdown releases live ownership and aborts waits. Persisted in-flight records require explicit recovery. */
  dispose(): void {
    this.disposed = true;
    for (const key of this.ownedRequests) { liveRequests.get(key)?.abort(); liveRequests.delete(key); }
    this.ownedRequests.clear();
  }
}
