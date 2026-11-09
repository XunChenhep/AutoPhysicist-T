import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import type { AuthorProfile, ModelConfig } from "../types.js";
import type { V4WorkspaceAuthorDefaults } from "./workspaceAuthorDefaults.js";
import { fixedManualProvider } from "../../../shared/model-capacity.mjs";
import { workspaceChatCommand } from "../../../shared/workspace-chat-command.mjs";
import { WORKSPACE_ACQUISITION_ENABLED, WORKSPACE_ACQUISITION_FIXED_MESSAGE } from "../../../shared/workspace-acquisition-policy.mjs";
import { V4Controller, V4CommandConflictError } from "./controller.js";
import { fingerprintForSession, V4_STAGE_IDS } from "./contract.js";
import { V4AutomaticDriver, type V4AutomaticSnapshot } from "./automaticDriver.js";
import { V4WorkspaceProjects, publicDraft, type V4WorkspaceProject, type V4WorkspaceRetrievalClaim } from "./workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "./workspaceMetadata.js";
import { buildSourcePackage, buildAcquiredSourcePackage, readSourcePackageSeed, type SourcePackageUpload } from "./sourcePackage.js";
import { acquireArxivSource } from "./sourceAcquisition.js";
import { workspaceSourceReference } from "./workspaceSourceReference.js";
import { retrieveLiveLiterature, assertTrustedLiveLiteratureResult, type LiveLiteratureQuery, type LiveLiteratureResult } from "./liveLiterature.js";
import { retrieveLiveFullText, assertTrustedLiveFullTextResult, validateStoredLiveFullTextResult, LIVE_FULL_TEXT_LIMITS, LEGACY_FULL_TEXT_LIMITS, type LiveFullTextResult } from "./liveFullText.js";
import { hasFlowHardeningPolicy } from "./flowHardeningPolicy.js";
import type { ForkCheckpointInput } from "./forkedCheckpoint.js";
import { prepareExternalEvidence } from "./externalEvidence.js";
import { MANUAL_RESEARCH_LIMITS, MANUAL_RESEARCH_PROTOCOL_ID, MANUAL_RESEARCH_EVIDENCE_COUNT } from "./manualResearchPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "./sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "./literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "./ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "./dataDerivationAssessmentPolicy.js";
import { dataDerivationProtocolGuidance } from "./dataDerivationProtocolGuidance.js";
import type { V4Session, V4PendingWorkspaceTool, V4WorkspaceToolOutcome } from "./types.js";
import type { createExecutionBridge } from "./executionBridge.js";
import type { createConfigurableExecutionBridge } from "./configurableExecutionBridge.js";
import { admittedExecutionArtifacts } from "./manualResearchProtocol.js";
import { currentProgramAmendment } from "./programAmendmentBindings.js";
import { workspaceRetrievalBudget, projectWorkspaceRetrievalBudget } from "./workspaceRetrievalBudget.js";
import { workspaceToolPolicyRecord, workspaceFullTextPolicyRecord, fullTextQueries, workspaceToolReceiptBinding } from "./workspaceToolRequests.js";
import { contributionEvidencePolicyRecord, contributionAllowsDoi, CONTRIBUTION_EVIDENCE_STAGES, FULL_TEXT_ACQUISITION_STAGES } from "./contributionEvidencePolicy.js";
import type { V4AutomaticExtendInput } from "./automaticRequestDeadline.js";
import { checkWorkspaceToolContinuationContext, checkWorkspaceFullTextReadingRoute } from "./workspaceToolContext.js";
import { createFullTextResourceRecords } from "./fullTextResources.js";
import { createDataSupplyResourceRecords } from "./dataSupplyResources.js";
import { parentPrimaryReuseClaimIds, createParentPrimaryBindingRecords, PARENT_PRIMARY_REUSE_POLICY, type ParentPrimaryReuseInput, type ParentPrimaryReceipt } from "./parentPrimaryReuse.js";
import { hasRetrievalIncrementPolicy } from "./retrievalIncrementPolicy.js";
import { buildRetrievalGrant, selectRetrievalFunding } from "./retrievalIncrementLedger.js";
import { hasDataSourceDiscoveryPolicy, workspaceDataDiscoveryPolicyRecord } from "./dataSourceDiscoveryPolicy.js";
import { dataSupplyPolicyForAttempt } from "./dataSupplyPolicy.js";
import { contributionFullTextRecoveryEnabled } from "./fullTextReading.js";
import { dataReadingProgress, type DataReadingView } from "./dataReadingProgress.js";
import { FORWARD_RUNTIME_POLICY, hasForwardRuntimePolicy } from "./forwardRuntimePolicy.js";
import { FULL_TEXT_READING_ROUTE, fullTextContextRouting, validFullTextContextRouting } from "./fullTextContextRouting.js";
import { hasStageContinuityPolicy } from "./stageContinuityPolicy.js";
import { hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { providerInputAdmissionForAttempt } from "./providerInputAdmission.js";
import { LEGACY_SOURCE_ACQUISITION_ERROR, SOURCE_PREPARATION_INTERRUPTED_ERROR, SOURCE_REQUIRED_MESSAGE,
  SOURCE_UPLOAD_RECOVERY, isSourceStartupError, sourceAcquisitionFailureMessage, providerFailureGuidance } from "./workspaceRecoveryGuidance.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const evidenceId = (requestId: string) => `external:${sha(JSON.stringify(requestId))}`;
interface ExecutionRetry {
  runId: string; receiptSha256: string; expectedExecutionRevision: number;
}
function executionRetryInput(value: unknown): ExecutionRetry {
  if (!plain(value) || Object.keys(value).sort().join() !== "expectedExecutionRevision,receiptSha256,runId"
    || typeof value.runId !== "string" || !/^run-[1-9][0-9]{0,8}$/.test(value.runId)
    || typeof value.receiptSha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.receiptSha256)
    || !Number.isSafeInteger(value.expectedExecutionRevision) || Number(value.expectedExecutionRevision) < 0)
    throw new TypeError("Execution retry requires the exact failed run, sealed receipt hash and execution revision.");
  return structuredClone(value) as unknown as ExecutionRetry;
}
const retryReceiptAdmitted = (session: V4Session, retry: ExecutionRetry) => admittedExecutionArtifacts(session.artifacts)
  .some(artifact => plain(artifact.content.record) && artifact.content.record.runId === retry.runId
    && artifact.content.record.receiptSha256 === retry.receiptSha256);
interface ToolOutcomeRecord {
  operationalFactsVersion?: "4.1.9";
  schemaVersion: "v4-workspace-tool-recorded-outcome-v1";
  pending: V4PendingWorkspaceTool; sourceScopeSha256: string; outcome: V4WorkspaceToolOutcome;
  retrievalResult?: LiveLiteratureResult | LiveFullTextResult; rejectedRetrievalResult?: LiveLiteratureResult | LiveFullTextResult; error?: string;
  contextNonAdmission?: { code: "complete_followup_context_exceeds_fixed_capacity" | "complete_followup_preparation_failed" | typeof FULL_TEXT_READING_ROUTE;
    reason: string; resultSha256: string; resultBytes: number; routingPolicy?: NonNullable<ReturnType<typeof fullTextContextRouting>> };
}
export function toolResultRecords(pending: V4PendingWorkspaceTool, stored: ToolOutcomeRecord, claim: V4WorkspaceRetrievalClaim, sessionId: string): Record<string, unknown>[] {
  const binding = workspaceToolReceiptBinding(pending, stored.outcome);
  if (stored.contextNonAdmission) {
    const result = stored.retrievalResult;
    const routed = stored.contextNonAdmission.code === FULL_TEXT_READING_ROUTE;
    if (pending.tool !== "arxiv_full_text" || (routed ? stored.outcome !== "completed" || !validFullTextContextRouting(stored.contextNonAdmission.routingPolicy) : stored.outcome === "completed")
      || !result || stored.rejectedRetrievalResult
      || !["complete_followup_context_exceeds_fixed_capacity", "complete_followup_preparation_failed", FULL_TEXT_READING_ROUTE].includes(stored.contextNonAdmission.code)
      || !stored.contextNonAdmission.reason || stored.contextNonAdmission.resultSha256 !== sha(JSON.stringify(result))
      || stored.contextNonAdmission.resultBytes !== Buffer.byteLength(JSON.stringify(result))) throw new Error("Stored full-text non-admission lost its complete immutable result binding.");
    return [{ schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding,
      ...(routed ? { contextRoutingReason: stored.contextNonAdmission.reason } : { error: stored.contextNonAdmission.reason }),
      unadmittedRetrieval: { reason: stored.contextNonAdmission.code, claimId: claim.id, storedOutcomeBlob: claim.receipt ?? null,
        ...(routed ? { routingPolicy: structuredClone(stored.contextNonAdmission.routingPolicy) } : {}),
        resultSha256: stored.contextNonAdmission.resultSha256, resultBytes: stored.contextNonAdmission.resultBytes,
        sourceScopeSha256: stored.sourceScopeSha256, queries: pending.queries,
        // Keep every acquisition outcome visible even when successful bodies
        // move into a separate reading library. This is transport metadata,
        // never a claim that the documents themselves were read.
        acquisitionOutcomes: (result as LiveFullTextResult).receipt.observations.map(observation => ({
          queryId: observation.queryId, requestedId: observation.requestedId, resolvedId: observation.resolvedId,
          status: observation.status, issues: observation.issues, limitations: observation.limitations,
          ...(stored.operationalFactsVersion === "4.1.9" ? { decodedTextBytes: observation.decodedTextBytes, representation: observation.representation,
            httpStatuses: observation.cacheProvenance ? [] : [...new Set(observation.acquisitionReceipt?.http.observations.map(item => item.httpStatus).filter(status => status !== null) ?? [])],
            ...(observation.cacheProvenance ? { cacheProvenance: observation.cacheProvenance,
              originalHttpStatuses: [...new Set(observation.acquisitionReceipt?.http.observations.map(item => item.httpStatus).filter(status => status !== null) ?? [])] } : {}) } : {}),
        })),
        receiptDownloadUrl: `/api/v4/workspace/projects/${sessionId}/retrieval-receipts/${encodeURIComponent(claim.id)}`,
        notice: routed ? stored.contextNonAdmission.routingPolicy!.notice : "The complete raw result is retained in this immutable local receipt. No returned document was admitted or supplied as read; this is an operational context-preparation failure, not unavailable source bytes, a scientific verdict, or permission to bypass context limits." } }];
  }
  return [{ schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding,
    ...(stored.retrievalResult ? { retrievalResult: stored.retrievalResult } : {}),
    ...(stored.rejectedRetrievalResult ? { rejectedRetrievalResult: stored.rejectedRetrievalResult } : {}), ...(stored.error ? { error: stored.error } : {}) },
    ...(stored.retrievalResult?.evidenceRecords ?? []).map(record => ({ ...record, workspaceToolBinding: binding }))];
}
function exactQueries(value: unknown): LiveLiteratureQuery[] {
  if (!Array.isArray(value) || !value.length || value.length > 2
    || new Set(value.map(query => plain(query) ? query.id : null)).size !== value.length
    || value.some(query => !plain(query) || Object.keys(query).some(key => !["id", "provider", "query", "maxResults"].includes(key))
      || typeof query.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,80}$/.test(query.id)
      || !["arxiv", "inspire"].includes(String(query.provider)) || typeof query.query !== "string" || !query.query.trim() || query.query.length > 4096
      || [...query.query].some(c => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)))
      || query.maxResults !== undefined && (!Number.isSafeInteger(query.maxResults) || Number(query.maxResults) < 1 || Number(query.maxResults) > 10)))
    throw new TypeError("Supply one or two exact queries, each requesting at most ten results; oversized plans are never silently truncated.");
  return structuredClone(value) as LiveLiteratureQuery[];
}
export interface V4WorkspaceRuntimeSnapshot {
  busy: boolean; autoResearchEnabled: boolean; externalDataAcquisitionEnabled: boolean;
  selectedModelId: string | null; error: string | null; automatic: V4AutomaticSnapshot | null;
  execution?: Awaited<ReturnType<ReturnType<typeof createExecutionBridge>["snapshot"]>>;
  dataReading?: DataReadingView | null;
  workspaceRetrievalBudget?: import("./types.js").V4WorkspaceRetrievalBudget;
}
export interface V4WorkspaceConversation {
  sessionId: string; projectRevision: number;
  messages: Array<{ id: string; content: string; createdAt: number }>;
}
interface Options {
  projects: V4WorkspaceProjects; controller: V4Controller; driver: V4AutomaticDriver; metadata: V4WorkspaceMetadataStore;
  readModels: () => Promise<ModelConfig[]>; workspacePath: () => Promise<string>;
  authorDefaults?: V4WorkspaceAuthorDefaults;
  acquire?: typeof acquireArxivSource; retrieve?: typeof retrieveLiveLiterature; retrieveFullText?: typeof retrieveLiveFullText;
  execution?: Pick<ReturnType<typeof createExecutionBridge>, "interrupt"> & Partial<Pick<ReturnType<typeof createConfigurableExecutionBridge>,
    "snapshot" | "read" | "configuration" | "configure" | "prepare" | "runForTask" | "admit" | "recover" | "extend">>;
  /** Existing workspace runtime discovery only, invoked by intentional execution scheduling, never a read. */
  existingPython?: (workspacePath: string) => Promise<string | null>;
}
/** UI orchestration owns scheduling only. All science goes through the same frozen forward controller.
 * Merely starting a server or reading a project NEVER re-enables a saved automatic run.
 */
export class V4OriginalWorkspaceRuntime {
  private readonly jobs = new Map<string, { cancelled: boolean; auto: boolean; abort: AbortController; promise: Promise<void> }>();
  private readonly retrievalAborts = new Map<string, AbortController>();
  private readonly pendingActions = new Map<string, AbortController>();
  private readonly operations = new Set<string>();
  private disposed = false;
  constructor(readonly options: Options) {}
  private async project(id: string, create = false): Promise<V4WorkspaceProject | null> {
    const project = await this.options.projects.read(id);
    if (project || !create) return project;
    if (!await this.options.controller.read(id)) throw new Error("Project not found.");
    return this.options.projects.create(await this.options.workspacePath(), id);
  }
  async read(id: string) {
    const [session, project] = await Promise.all([this.options.controller.read(id), this.project(id)]);
    if (!session && !project) throw new Error("Project not found.");
    const automatic = session ? await this.options.driver.read(id) : null;
    const runtime: V4WorkspaceRuntimeSnapshot = { busy: this.jobs.has(id) || this.operations.has(id), autoResearchEnabled: this.jobs.get(id)?.auto === true,
      externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED,
      selectedModelId: project?.selectedModelId ?? automatic?.binding?.model.id ?? null,
      error: project?.error ?? null, automatic,
      dataReading: session ? dataReadingProgress(session, Date.now()) : null,
      ...(project ? { workspaceRetrievalBudget: projectWorkspaceRetrievalBudget(project) } : {}),
      execution: session && this.options.execution?.snapshot ? await this.options.execution.snapshot(id) : null };
    // Re-explain historical failures in the existing page alert without editing
    // their saved errors, receipts or scientific states. Reads never retry.
    if (!session && project?.acquisitionReceipt && runtime.error === LEGACY_SOURCE_ACQUISITION_ERROR) {
      const receipt = JSON.parse((await this.options.projects.blobs.read(id, project.acquisitionReceipt)).toString("utf8"));
      runtime.error = sourceAcquisitionFailureMessage(receipt);
    }
    if (session && !runtime.busy && !session.activeAttemptId && !runtime.error)
      runtime.error = providerFailureGuidance(session, automatic);
    if (session && !runtime.busy && !session.activeAttemptId && !runtime.error)
      runtime.error = dataDerivationProtocolGuidance(session);
    // UI conversation is an exact, read-only projection of existing user messages, not scientific authority.
    // An older scientific session without project metadata has no recoverable chat history to invent here.
    const conversation: V4WorkspaceConversation | null = project
      ? { sessionId: project.id, projectRevision: project.revision, messages: structuredClone(project.messages) } : null;
    return { session, draft: session ? null : publicDraft(project!), conversation, runtime };
  }
  async list() {
    // Sidebar discovery needs journal identities, not every historical science blob.
    // Integrity issues remain visible through the session-list endpoint and must
    // never turn an existing, damaged session into a fresh editable draft.
    const [projects, listing] = await Promise.all([this.options.projects.list(), this.options.controller.list()]);
    const known = new Set([...listing.sessions.map(session => session.id), ...listing.issues.map(issue => issue.sessionId)]);
    const drafts = [];
    for (const project of projects) if (!project.archived && !known.has(project.id)
      // Recheck only draft candidates: a session may have activated during listing.
      && !await this.options.controller.read(project.id)) drafts.push(publicDraft(project));
    return { drafts };
  }
  async create() {
    // Only New Project inherits the preference. Existing/linked projects keep their own authors.
    const authors = await this.options.authorDefaults?.read() ?? [];
    const project = await this.options.projects.create(await this.options.workspacePath(), undefined, authors);
    return this.read(project.id);
  }
  async createLinkedContinuation(id: string, input: Record<string, unknown>) {
    if (Object.keys(input).sort().join() !== "expectedRevision,requestId" || !Number.isSafeInteger(input.expectedRevision)
      || typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160)
      throw new TypeError("An explicit sealed revision and unique continuation request identity are required.");
    if (this.jobs.has(id) || this.operations.has(id) || this.pendingActions.has(id)) throw new V4CommandConflictError("Source still has active workspace work.");
    const source = await this.options.projects.read(id);
    if (!source) throw new Error("Source project metadata is required to retain original source and retrieval usage.");
    const session = await this.options.controller.createLinkedContinuation(id, input as { expectedRevision: number; requestId: string });
    const project = await this.options.projects.createLinked(source, session.id);
    const metadata = await this.options.metadata.read();
    if (!metadata.items.some(item => item.sessionId === session.id))
      await this.options.metadata.edit(session.id, { expectedRevision: metadata.revision, title: project.title, authors: project.authors }, target => this.options.controller.read(target));
    // No job, provider binding, execution or automatic scheduling is started.
    return this.read(session.id);
  }
  /** Explicit new session from an accepted checkpoint of an idle source; nothing is dispatched, and the source stays unchanged. */
  async createForkedCheckpoint(id: string, input: Record<string, unknown>) {
    if (Object.keys(input).sort().join() !== "expectedRevision,fromStageId,requestId" || !Number.isSafeInteger(input.expectedRevision)
      || typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160
      || typeof input.fromStageId !== "string" || !V4_STAGE_IDS.includes(input.fromStageId))
      throw new TypeError("An explicit source revision, a known accepted checkpoint stage and a unique fork request identity are required.");
    if (this.jobs.has(id) || this.operations.has(id) || this.pendingActions.has(id)) throw new V4CommandConflictError("Source still has active workspace work.");
    const source = await this.options.projects.read(id);
    if (!source) throw new Error("Source project metadata is required to retain original source files and retrieval usage.");
    const session = await this.options.controller.createForkedCheckpoint(id, input as unknown as ForkCheckpointInput);
    const project = await this.options.projects.createLinked(source, session.id, ` / fork @ ${input.fromStageId}`);
    const metadata = await this.options.metadata.read();
    if (!metadata.items.some(item => item.sessionId === session.id))
      await this.options.metadata.edit(session.id, { expectedRevision: metadata.revision, title: project.title, authors: project.authors }, target => this.options.controller.read(target));
    // No job, provider binding, execution or automatic scheduling is started.
    return this.read(session.id);
  }
  /** Explicit history admission is idle configuration, never Start/Continue or a retrieval allowance. */
  async admitSupplementHistory(id: string, input: Record<string, unknown>) {
    if (this.jobs.has(id) || this.operations.has(id) || this.pendingActions.has(id))
      throw new V4CommandConflictError("History admission requires an idle workspace without scheduled work.");
    if (!await this.options.projects.read(id)) throw new Error("The existing fork project metadata is required.");
    await this.options.controller.admitSupplementHistory(id, input as unknown as Parameters<V4Controller["admitSupplementHistory"]>[1]);
    return this.read(id);
  }
  /** Reuse only the exact saved parent originals and the child's already charged retrieval journal. */
  async admitParentPrimaryReuse(id: string, input: Record<string, unknown>) {
    if (this.pendingActions.has(id)) throw new V4CommandConflictError("Primary reuse requires an idle workspace without scheduled work.");
    await this.lock(id, async () => {
      const child = await this.options.controller.read(id), project = await this.options.projects.read(id);
      if (!child?.forkedFrom || !project) throw new Error("Primary reuse requires an existing official fork and its project metadata.");
      const parentId = child.forkedFrom.sourceSessionId;
      if (this.jobs.has(parentId) || this.operations.has(parentId) || this.pendingActions.has(parentId))
        throw new V4CommandConflictError("The exact parent must be idle during primary reuse admission.");
      const parent = await this.options.controller.read(parentId), parentProject = await this.options.projects.read(parentId);
      if (!parent || !parentProject) throw new Error("The exact saved parent and its retrieval journal are required.");
      if (!isDeepStrictEqual(project.retrievalClaims ?? [], parentProject.retrievalClaims ?? []))
        throw new Error("The unused child must preserve the parent's complete cumulative retrieval journal without any renewal or omission.");
      const value = input as unknown as ParentPrimaryReuseInput;
      if (!Array.isArray(value.sourceArtifactIds) || !value.sourceArtifactIds.length || value.sourceArtifactIds.length > PARENT_PRIMARY_REUSE_POLICY.maximumResources
        || value.sourceArtifactIds.some(sourceId => typeof sourceId !== "string" || !sourceId || sourceId.length > 512))
        throw new TypeError("Select 1-16 exact parent primary artifact IDs; supplied URLs, paths and bodies are not admitted.");
      const receipts: ParentPrimaryReceipt[] = [];
      for (const claimId of parentPrimaryReuseClaimIds(parent, value.sourceArtifactIds)) {
        const parentClaims = (parentProject.retrievalClaims ?? []).filter(claim => claim.id === claimId);
        const childClaims = (project.retrievalClaims ?? []).filter(claim => claim.id === claimId);
        const claim = childClaims[0];
        if (parentClaims.length !== 1 || childClaims.length !== 1 || claim.state !== "recorded" || !claim.receipt
          || !isDeepStrictEqual(claim, parentClaims[0])) throw new Error("Parent and child must retain the same completed retrieval claim; no new claim or allowance is created.");
        const parentBytes = await this.options.projects.blobs.read(parentId, claim.receipt);
        const childBytes = await this.options.projects.blobs.read(id, claim.receipt);
        if (!parentBytes.equals(childBytes)) throw new Error("The child's recorded outcome bytes differ from its exact parent.");
        receipts.push({ claim: structuredClone(claim), outcomeJson: new TextDecoder("utf-8", { fatal: true }).decode(childBytes) });
      }
      // Metadata can be edited outside the workspace driver. Recheck its retrieval ledger before the session CAS.
      const currentProject = await this.options.projects.read(id), currentParent = await this.options.projects.read(parentId);
      if (!currentProject || !currentParent || !isDeepStrictEqual(currentProject.retrievalClaims, project.retrievalClaims)
        || !isDeepStrictEqual(currentParent.retrievalClaims, parentProject.retrievalClaims))
        throw new V4CommandConflictError("The saved retrieval ledger changed during primary reuse verification.");
      await this.options.controller.admitParentPrimaryReuse(id, value, receipts);
    });
    return this.read(id);
  }
  /** Deliberately available during the active job; the driver enforces exact live-attempt CAS and ceilings. */
  async grantRetrievalOperations(id: string, input: Record<string, unknown>) {
    if (this.pendingActions.has(id)) throw new V4CommandConflictError("Retrieval increments require an idle workspace without scheduled work.");
    await this.lock(id, async () => {
      const session = await this.options.controller.read(id), project = await this.options.projects.read(id);
      if (!session || !project || !hasRetrievalIncrementPolicy(session))
        throw new Error("Retrieval increments require an explicitly bound new session or checkpoint fork; historical absence is unchanged.");
      const grant = buildRetrievalGrant(project, session, input, Date.now());
      if (!grant) return; // An exact durable replay grants nothing a second time, even after the checkpoint changes.
      if (session.status !== "paused" || session.forwardOperatorPaused !== true || session.terminal
        || session.activeAttemptId || session.activeCommandKey
        || !["data_contract", "data_auto_acquisition"].includes(session.stageId)
        || !["not_started", "active"].includes(session.stages[session.stageId].status)
        || session.stageId === "data_contract" && !hasDataSourceDiscoveryPolicy(session)
        || session.stages[session.stageId].acceptedArtifactIds.length
        || !grant.stageIds.includes(session.stageId)
        || !grant.tools.includes(session.stageId === "data_contract" ? "literature_search" : "arxiv_full_text"))
        throw new V4CommandConflictError("Grant retrieval operations only at the displayed paused, unaccepted Data checkpoint with matching scope and no active request.");
      await this.options.controller.withRetrievalGrantCheckpoint(id, session.revision, async () => {
        await this.options.projects.update(id, project.revision, next => { (next.retrievalGrants ??= []).push(grant); });
      });
    });
    return this.read(id);
  }

  /** Deliberately available during the active job; the driver enforces exact live-attempt CAS and ceilings. */
  async extendRequest(id: string, attemptId: string, input: Record<string, unknown>) {
    if (Object.hasOwn(input, "attemptId")) throw new TypeError("The URL identifies the exact request; no second attempt identity is accepted.");
    const result = await this.options.driver.extendRequest(id, { ...input, attemptId } as unknown as V4AutomaticExtendInput);
    return { ...await this.read(id), requestExtension: result.extension };
  }
  /** The original timer controls grant time to the same active local run, not a new execution attempt. */
  async extendExecution(id: string, runId: string, input: Record<string, unknown>) {
    if (Object.keys(input).sort().join() !== "additionalSeconds,expectedDeadlineAt,expectedExecutionRevision,expectedRevision,requestId"
      || typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160
      || !/^run-[1-9][0-9]{0,8}$/.test(runId) || ![1800, 3600].includes(Number(input.additionalSeconds))
      || typeof input.additionalSeconds !== "number"
      || [input.expectedRevision, input.expectedExecutionRevision, input.expectedDeadlineAt].some(value => !Number.isSafeInteger(value) || Number(value) < 0))
      throw new TypeError("Execution time extension requires the exact displayed run, revisions and deadline, plus +30 minutes or +1 hour.");
    const execution = this.options.execution;
    if (!execution?.extend || !execution.read) throw new Error("Local execution time controls are unavailable.");
    const journal = await execution.read(id);
    const replay = journal?.attempts.some(attempt => attempt.deadlineExtensions?.some(extension => extension.requestIdSha256 === sha(input.requestId as string)));
    // An exact durable replay stays idempotent even after a later scientific revision.
    // The engine compares run, increment and original displayed CAS before replaying.
    if (!replay) await this.exact(id, input.expectedRevision);
    const attempt = await execution.extend(id, { requestId: input.requestId, runId,
      additionalMs: input.additionalSeconds * 1000 as 1800000 | 3600000,
      expectedExecutionRevision: input.expectedExecutionRevision as number, expectedDeadlineAt: input.expectedDeadlineAt as number,
      expectedResearchRevision: input.expectedRevision as number });
    return { ...await this.read(id), executionExtension: attempt.deadlineExtensions?.find(extension => extension.requestIdSha256 === sha(input.requestId as string)) ?? null };
  }
  private async exact(id: string, expectedRevision: unknown) {
    const view = await this.read(id);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== (view.session?.revision ?? view.draft?.revision))
      throw new V4CommandConflictError("Project checkpoint changed. Refresh before this explicit action; nothing was retried.");
    return view;
  }
  private async lock<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (this.disposed || this.operations.has(id) || this.jobs.has(id)) throw new V4CommandConflictError("This project already has an active operation. Pause or wait before changing it.");
    this.operations.add(id); try { return await run(); } finally { this.operations.delete(id); }
  }
  async atIdleCheckpoint<T>(id: string, expectedRevision: unknown, run: () => Promise<T>): Promise<T> {
    return this.lock(id, async () => { await this.exact(id, expectedRevision); return run(); });
  }
  /** Shared by original controls and explicit manual-controller interrupts. Does not create a controller command. */
  async cancelScheduling(id: string): Promise<void> {
    const job = this.jobs.get(id); if (job) { job.cancelled = true; job.auto = false; job.abort.abort(); }
    this.pendingActions.get(id)?.abort(); this.retrievalAborts.get(id)?.abort();
    const cancellations = await Promise.allSettled([
      (async () => { if ((await this.options.controller.read(id))?.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID) await this.options.driver.cancel(id); })(),
      this.options.execution?.interrupt(id, { requestId: `workspace-scheduling:${randomUUID()}` }),
    ]);
    const failures = cancellations.filter((item): item is PromiseRejectedResult => item.status === "rejected");
    if (failures.length) throw new Error(`Some operation cancellations could not be confirmed: ${failures.map(item => message(item.reason)).join("; ")}`);
  }
  async edit(id: string, input: Record<string, unknown>) {
    return this.lock(id, async () => {
      const view = await this.exact(id, input.expectedRevision);
      if (view.session) throw new Error("Accepted project metadata uses the separate workspace metadata editor.");
      if (Object.keys(input).some(key => !["expectedRevision", "title", "authors", "archived"].includes(key))) throw new TypeError("Unsupported draft field.");
      if (input.title !== undefined && (typeof input.title !== "string" || !input.title.trim() || input.title.length > 500 || [...input.title].some(c => c.charCodeAt(0) < 32))) throw new TypeError("A plain title of 1 to 500 characters is required.");
      if (input.authors !== undefined && (!Array.isArray(input.authors) || input.authors.length > 50 || input.authors.some(author => !plain(author)
        || Object.keys(author).sort().join() !== "address,affiliation,email,fund,id,name,orcid" || !String(author.id).trim()
        || Object.values(author).some(value => typeof value !== "string" || value.length > 2000)))) throw new TypeError("Complete bounded author profiles are required.");
      if (input.archived !== undefined && typeof input.archived !== "boolean") throw new TypeError("archived must be boolean.");
      const project = (await this.project(id))!;
      const saved = await this.options.projects.update(id, project.revision, next => {
        if (input.title !== undefined) next.title = String(input.title).trim();
        if (input.authors !== undefined) next.authors = structuredClone(input.authors as AuthorProfile[]);
        if (input.archived !== undefined) next.archived = input.archived as boolean;
      });
      if (Object.hasOwn(input, "authors")) await this.options.authorDefaults?.save(saved.authors);
      return this.read(id);
    });
  }
  async file(id: string, input: Record<string, unknown>, removeId?: string) {
    return this.lock(id, async () => {
      const view = await this.exact(id, input.expectedRevision);
      if (view.session) throw new Error("Accepted sources are frozen. Add supporting evidence using Manual API tools; source deletion and upstream reruns are unavailable.");
      if (Object.keys(input).some(key => !(removeId ? ["expectedRevision"] : ["expectedRevision", "fileName", "mediaType", "contentBase64"]).includes(key))) throw new TypeError("Unsupported source upload field.");
      const project = (await this.project(id))!;
      const source = await this.options.projects.source(project);
      if (removeId) {
        const selected = project.sourceFiles.find(file => file.id === removeId);
        if (!selected) throw new Error("Draft source file not found.");
        source.files = source.files.filter(file => file.fileName !== selected.fileName);
        if (source.mainSourcePath === selected.fileName) delete source.mainSourcePath;
      } else {
        const file = { fileName: input.fileName, mediaType: input.mediaType, contentBase64: input.contentBase64, role: "source" } as SourcePackageUpload;
        if (source.files.some(item => item.fileName === file.fileName)) throw new Error("A source with this name already exists; explicitly remove the draft file before replacing it.");
        source.files.push(file);
      }
      // Validate/extract before publishing. Empty drafts are valid, empty scientific seeds are not.
      const seed = source.files.length ? await buildSourcePackage(source) : null;
      let saved = await this.options.projects.saveSource(project, source);
      const ref = seed ? await this.options.projects.blobs.put(id, Buffer.from(JSON.stringify(seed))) : undefined;
      saved = await this.options.projects.update(id, saved.revision, next => {
        if (ref) {
          next.preparedSeed = ref;
          // Clear only a resolved source-start alert, and only after successful
          // preparation. Historical revisions and failed receipt bytes stay intact.
          if (isSourceStartupError(next.error)) next.error = null;
        } else delete next.preparedSeed;
      });
      return this.read(saved.id);
    });
  }
  private async select(id: string, modelId: unknown, signal: AbortSignal): Promise<V4WorkspaceProject> {
    if (typeof modelId !== "string" || !(await this.options.readModels()).some(model => model.id === modelId)) throw new TypeError("Select a configured Chair AI model before starting research.");
    signal.throwIfAborted();
    let project = (await this.project(id, true))!;
    const session = await this.options.controller.read(id);
    signal.throwIfAborted();
    if (session) await this.options.driver.configure(id, { expectedRevision: session.revision, modelId, enabled: true });
    if (signal.aborted) { if (session) await this.options.driver.cancel(id); signal.throwIfAborted(); }
    if (project.selectedModelId !== modelId || project.error) project = await this.options.projects.update(id, project.revision, next => { next.selectedModelId = modelId; next.error = null; });
    return project;
  }
  /** A payment refusal stops scheduling before the ordinary failure ingress can
   * advance to another stage. Preserve its transport fact, never invent science
   * or spend another request on Final Report while the account is unavailable. */
  private async recordProviderFailure(id: string, failure: Parameters<V4Controller["failManualDispatch"]>[1],
    snapshot: V4AutomaticSnapshot): Promise<{ session: V4Session; accountBlocked: boolean }> {
    const receipt = snapshot.receipts.find(item => item.attemptId === failure.attemptId);
    const accountBlocked = receipt?.wire?.httpStatus === 402;
    if (accountBlocked) {
      // dispatch/recover has already returned. cancel() only disables transport
      // here; its enabled event is idempotent and no completed request is replayed.
      await this.options.driver.cancel(id);
      await this.options.controller.command(id, { requestId: `provider-balance:${failure.attemptId}`, action: "pause" });
    }
    // With forwardOperatorPaused persisted, normal technical failure accounting
    // stays at this failed checkpoint rather than routing into more model calls.
    const session = await this.options.controller.failManualDispatch(id, failure);
    return { session, accountBlocked };
  }
  async action(id: string, input: Record<string, unknown>) {
    if (Object.keys(input).some(key => !["action", "expectedRevision", "content", "modelId", "enabled", "executionRetry", "stopAfterStageId"].includes(key))
      || !["turn", "pause", "stop", "resume", "auto", "external-data", "model"].includes(String(input.action))) throw new TypeError("Unknown workspace action.");
    if (input.content !== undefined && (typeof input.content !== "string" || Buffer.byteLength(input.content) > 64 * 1024)) throw new TypeError("User instruction exceeds the 64 KiB complete-text allowance.");
    if (["auto", "external-data"].includes(String(input.action)) && typeof input.enabled !== "boolean") throw new TypeError("An explicit enabled boolean is required.");
    // Exact chat commands retain the original controls' meaning. Natural-language
    // questions are never guessed to be cancellation or execution instructions.
    if (input.action === "turn" && typeof input.content === "string") {
      const command = workspaceChatCommand(input.content);
      if (command) input = { ...input, action: command === "pause" || command === "stop" ? command : "resume" };
    }
    const executionRetry = Object.hasOwn(input, "executionRetry") ? executionRetryInput(input.executionRetry) : undefined;
    const hasBoundary = Object.hasOwn(input, "stopAfterStageId");
    if (hasBoundary && (!['turn', 'resume', 'auto'].includes(String(input.action)) || input.action === 'auto' && input.enabled !== true
      || input.stopAfterStageId !== null && !V4_STAGE_IDS.includes(input.stopAfterStageId as string))) throw new TypeError("Stage scope requires an explicit Start/Continue/Auto action and a known stage or null.");
    if (executionRetry && !["turn", "resume"].includes(String(input.action)))
      throw new TypeError("Execution retry is available only through explicit task Start/Continue, never automatic or unrelated actions.");
    if (input.action === "external-data") {
      if (input.enabled !== true) throw new TypeError(WORKSPACE_ACQUISITION_FIXED_MESSAGE);
      // Compatibility acknowledgement only: no metadata rewrite, policy append,
      // model selection, scheduling or alteration of an already prepared request.
      return this.exact(id, input.expectedRevision);
    }
    // Interrupts are deliberately independent of an in-flight action revision; they can only stop work.
    if (["pause", "stop"].includes(String(input.action)) || input.action === "auto" && input.enabled === false) {
      let interruptionFailure: unknown;
      try { await this.cancelScheduling(id); } catch (error) { interruptionFailure = error; }
      const session = await this.options.controller.read(id);
      if (session) {
        await this.options.controller.command(id, { requestId: randomUUID(), action: input.action === "stop" ? "stop" : "pause" });
        if (interruptionFailure) throw new Error(`Research pause/stop was recorded, but not every operation cancellation was confirmed: ${message(interruptionFailure)}`);
      }
      return this.read(id);
    }
    const pending = new AbortController();
    return this.lock(id, async () => {
      this.pendingActions.set(id, pending);
      const view = await this.exact(id, input.expectedRevision);
      pending.signal.throwIfAborted();
      // Continue aliases must keep the closed-task guidance and must not enter
      // recovery, clear a scope boundary or silently succeed on a sealed task.
      if (input.action === "resume" && view.session?.terminal)
        throw new Error("This research task is already closed. Use New Project and supply the source again to start a new test. Sending text or Continue cannot reopen this task or rerun its failed stages. No model binding was changed and no provider request was started.");
      // Only a new explicit user Continue may release a reached boundary. Internal
      // driver commands and crash recovery cannot extend the requested run scope.
      const releaseBoundary = input.action === "resume" && view.session?.stageStopBoundary?.paused && !hasBoundary;
      if (hasBoundary || releaseBoundary) {
        const afterStageId = hasBoundary ? input.stopAfterStageId as string | null : null;
        if (view.session) await this.options.controller.setStageStopBoundary(id, { expectedRevision: view.session.revision, afterStageId });
        const scopedProject = (await this.project(id, true))!;
        await this.options.projects.update(id, scopedProject.revision, next => {
          if (afterStageId === null) delete next.stopAfterStageId; else next.stopAfterStageId = afterStageId;
        });
        pending.signal.throwIfAborted();
      }
      if (executionRetry) {
        await this.validateExecutionRetry(view.session, executionRetry, pending.signal);
        const admitted = await this.options.execution!.admit!(id, { runId: executionRetry.runId });
        pending.signal.throwIfAborted();
        if (!retryReceiptAdmitted(admitted.session, executionRetry))
          throw new V4CommandConflictError("The exact failed execution receipt was not admitted; no retry was scheduled.");
      }
      if (input.action === "resume" && !executionRetry && await this.options.controller.read(id)) {
        // Recovery is an explicit local replay of a recorded answer, never a network resend.
        const recovered = await this.options.driver.recover(id);
        pending.signal.throwIfAborted();
        if (recovered.failure && recovered.session.activeAttemptId === recovered.failure.attemptId) {
          const failure = await this.recordProviderFailure(id, recovered.failure, recovered.snapshot);
          // Recovery is not permission to re-enable a payment-blocked account.
          if (failure.accountBlocked) return this.read(id);
        }
        if (recovered.kind === "recorded" && recovered.snapshot.binding) {
          const current = (await this.options.controller.read(id))!;
          pending.signal.throwIfAborted();
          await this.options.driver.configure(id, { expectedRevision: current.revision, modelId: recovered.snapshot.binding.model.id, enabled: true });
          if (pending.signal.aborted) { await this.options.driver.cancel(id); pending.signal.throwIfAborted(); }
          await this.options.driver.recover(id);
        }
        const current = (await this.options.controller.read(id))!;
        pending.signal.throwIfAborted();
        if (current.attempts.some(attempt => attempt.id === current.activeAttemptId && attempt.status === "response_recorded"))
          await this.options.controller.command(id, { requestId: randomUUID(), action: "recover" });
        if ((await this.options.controller.read(id))?.terminal) return this.read(id);
      }
      const project = await this.select(id, input.modelId ?? (await this.project(id))?.selectedModelId, pending.signal);
      if (pending.signal.aborted) { if (await this.options.controller.read(id)) await this.options.driver.cancel(id); pending.signal.throwIfAborted(); }
      if (input.action === "model") return this.read(id);
      const content = typeof input.content === "string" ? input.content : "";
      const job = { cancelled: false, auto: input.action === "auto", abort: pending, promise: Promise.resolve() };
      this.jobs.set(id, job);
      job.promise = this.run(id, project, content, job, executionRetry).finally(async () => {
        // A completed disk admission can win its CAS just after Pause. Keep the final scheduling state paused, never resume work.
        if (job.cancelled || pending.signal.aborted) {
          const current = await this.options.controller.read(id);
          if (current && !current.terminal && current.status !== "paused") await this.options.controller.command(id, { requestId: randomUUID(), action: "pause" });
        }
      }).catch(async error => {
        const latest = await this.project(id);
        if (latest) await this.options.projects.update(id, latest.revision, next => { next.error = message(error).slice(0, 4000); }).catch(() => undefined);
      }).finally(() => { if (this.jobs.get(id) === job) this.jobs.delete(id); });
      return this.read(id);
    }).finally(() => { if (this.pendingActions.get(id) === pending) this.pendingActions.delete(id); });
  }
  private async activate(id: string, project: V4WorkspaceProject, content: string, cancelled: () => boolean, signal: AbortSignal): Promise<V4Session | null> {
    const existing = await this.options.controller.read(id); if (existing) return existing;
    const arxiv = workspaceSourceReference(content);
    let seed;
    if (arxiv) {
      if (project.sourceFiles.length) throw new Error("A draft source already exists. Remove its draft files explicitly before choosing another arXiv source.");
      const acquired = await (this.options.acquire ?? acquireArxivSource)({ arxivId: arxiv, representation: "prefer_tex" }, { signal });
      // A paused retrieval can finish its bounded read; retain receipts but never activate or dispatch afterward.
      const receiptRef = await this.options.projects.blobs.put(id, Buffer.from(JSON.stringify(acquired.acquisitionReceipt)));
      project = await this.options.projects.update(id, project.revision, next => { next.acquisitionReceipt = receiptRef; });
      if (!acquired.sourcePackageInput) throw new Error(sourceAcquisitionFailureMessage(acquired.acquisitionReceipt));
      seed = await buildAcquiredSourcePackage(acquired.sourcePackageInput, acquired.acquisitionReceipt);
      project = await this.options.projects.saveSource(project, acquired.sourcePackageInput, acquired.acquisitionReceipt);
      const preparedSeed = await this.options.projects.blobs.put(id, Buffer.from(JSON.stringify(seed)));
      project = await this.options.projects.update(id, project.revision, next => { next.preparedSeed = preparedSeed; });
    } else if (project.preparedSeed) seed = readSourcePackageSeed(JSON.parse((await this.options.projects.blobs.read(id, project.preparedSeed)).toString("utf8")));
    else {
      if (project.acquisitionReceipt) throw new Error(`${SOURCE_PREPARATION_INTERRUPTED_ERROR} Its bytes and receipt are retained. ${SOURCE_UPLOAD_RECOVERY}`);
      const source = await this.options.projects.source(project);
      if (!source.files.length) { if (cancelled()) return null; throw new Error(SOURCE_REQUIRED_MESSAGE); }
      seed = await buildSourcePackage(source);
    }
    if (cancelled()) return null;
    const session = await this.options.controller.create({ id, seed, stageProtocolId: MANUAL_RESEARCH_PROTOCOL_ID, sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING },
      literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING },
      ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING },
      dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING },
      manualProvider: fixedManualProvider(project.selectedModelId!), limits: MANUAL_RESEARCH_LIMITS,
      ...(project.stopAfterStageId ? {stopAfterStageId:project.stopAfterStageId} : {}) });
    if (cancelled()) return this.options.controller.command(id, { requestId: randomUUID(), action: "pause" });
    const metadata = await this.options.metadata.read();
    await this.options.metadata.edit(id, { expectedRevision: metadata.revision, title: project.title, authors: project.authors }, target => this.options.controller.read(target));
    return session;
  }
  private async admitUserText(session: V4Session, content: string): Promise<V4Session> {
    if (!content.trim() || workspaceChatCommand(content) || /^start$/i.test(content.trim())) return session;
    if (session.activeAttemptId || session.pendingWorkspaceTool) throw new Error("A request or tool receipt is already pending. Complete or stop it before adding a new instruction; its exact input is frozen.");
    const record = prepareExternalEvidence({ category: "supporting_document", title: "Complete user instruction", accessLevel: "supporting_material",
      fileName: "user-instruction.txt", mediaType: "text/plain", observedAt: new Date().toISOString(), contentBase64: Buffer.from(content).toString("base64") });
    return this.options.controller.appendEvidence(session.id, { requestId: `user:${randomUUID()}`, inputFingerprint: fingerprintForSession(session), content: record });
  }
  private async authors(session: V4Session): Promise<V4Session> {
    if (session.stageId !== "manuscript_draft" || session.activeAttemptId) return session;
    const authors = (await this.options.metadata.read()).items.find(item => item.sessionId === session.id)?.authors ?? [];
    if (!authors.length) return session;
    const identity = sha(JSON.stringify(authors));
    if (session.artifacts.some(item => item.kind === "external_evidence" && plain(item.content.record) && item.content.record.authorProfileSha256 === identity)) return session;
    const record = prepareExternalEvidence({ category: "supporting_document", title: "User supplied manuscript author profiles", accessLevel: "supporting_material",
      fileName: "manuscript-authors.json", mediaType: "application/json", observedAt: new Date().toISOString(), contentBase64: Buffer.from(JSON.stringify(authors)).toString("base64") });
    return this.options.controller.appendEvidence(session.id, { requestId: `authors:${identity}`, inputFingerprint: fingerprintForSession(session), content: { ...record, authorProfileSha256: identity } });
  }
  private async policy(session: V4Session): Promise<V4Session> {
    // The always-on runtime permission applies only to new requests. Historical
    // disabled policy records and already exported capabilities remain exact.
    if (session.activeAttemptId || session.pendingWorkspaceTool || session.terminal) return session;
    const enabled = WORKSPACE_ACQUISITION_ENABLED;
    const records = [workspaceToolPolicyRecord(enabled),
      ...(session.stageId === "data_contract" && hasDataSourceDiscoveryPolicy(session) ? [workspaceDataDiscoveryPolicyRecord(enabled)] : []), ...(session.stageId === "data_auto_acquisition" ? [workspaceFullTextPolicyRecord(enabled, !hasFlowHardeningPolicy(session))] : []),
      ...(CONTRIBUTION_EVIDENCE_STAGES.includes(session.stageId) ? [contributionEvidencePolicyRecord(enabled, !session.contributionEvidencePolicy)] : [])];
    for (const record of records) {
      const previous = session.artifacts.filter(item => item.kind === "external_evidence" && item.author === "local_mechanical" && item.content.admission === "engine_observed"
        && plain(item.content.record) && item.content.record.schemaVersion === record.schemaVersion).at(-1);
      if (isDeepStrictEqual(previous?.content.record, record)) continue;
      session = await this.options.controller.appendEvidence(session.id, { requestId: `tool-policy:${sha(JSON.stringify([previous?.id ?? null, record]))}`,
        inputFingerprint: fingerprintForSession(session), content: record }, true);
    }
    return session;
  }
  private async transportDisclosure(session: V4Session): Promise<V4Session> {
    if (session.activeAttemptId || session.pendingWorkspaceTool || session.terminal) return session;
    const binding = (await this.options.driver.read(session.id)).binding;
    if (!binding) return session;
    const previous = session.artifacts.filter(item => item.kind === "external_evidence" && item.content.admission === "engine_observed"
      && plain(item.content.record) && item.content.record.schemaVersion === "v4-workspace-transport-binding-v1").at(-1);
    if (isDeepStrictEqual((previous?.content.record as Record<string, unknown> | undefined)?.actualModel, binding.model)) return session;
    const record = { schemaVersion: "v4-workspace-transport-binding-v1", category: "supporting_document", accessLevel: "supporting_material",
      actualModel: binding.model, frozenLogicalModelId: session.manualProvider?.modelId ?? null,
      previousActualModel: plain(previous?.content.record) ? previous.content.record.actualModel : null,
      notice: "This is the explicitly selected registry transport for future requests, not a rewrite of historical logical model declarations. Actual per-attempt dispatch and provider-reported usage remain in immutable transport receipts. A model change is not an independent scientific review." };
    return this.options.controller.appendEvidence(session.id, { requestId: `transport-binding:${sha(JSON.stringify([previous?.id ?? null, binding.model]))}`,
      inputFingerprint: fingerprintForSession(session), content: record }, true);
  }
  private async validateExecutionRetry(session: V4Session | null, retry: ExecutionRetry, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    if (!session || session.stageId !== "program_execution" || !["ready", "paused"].includes(session.status)
      || session.activeAttemptId || session.activeCommandKey || session.pendingWorkspaceTool || session.terminal)
      throw new V4CommandConflictError("Execution retry requires the idle Program Execution checkpoint before any active scientific request.");
    const execution = this.options.execution;
    if (!execution?.read || !execution.prepare || !execution.admit || !execution.runForTask)
      throw new Error("Explicit execution retry controls are unavailable.");
    const journal = await execution.read(session.id);
    const requestId = `workspace-retry:${sha(JSON.stringify([session.id, retry.runId, retry.receiptSha256]))}`;
    if (journal?.attempts.some(attempt => attempt.requestIdSha256 === sha(requestId)))
      throw new V4CommandConflictError("This execution retry was already reserved. Inspect or admit its existing result; no further attempt was scheduled.");
    const latest = journal?.attempts.at(-1), receipt = latest?.receipt;
    if (!journal || journal.revision !== retry.expectedExecutionRevision || latest?.runId !== retry.runId
      || !receipt || receipt.receiptSha256 !== retry.receiptSha256 || receipt.runId !== latest.runId || receipt.sessionId !== session.id
      || receipt.status !== latest.status || !["failed", "timed_out", "output_limit"].includes(latest.status)
      || receipt.processExitConfirmed !== true || journal.attempts.some(attempt => ["reserved", "running"].includes(attempt.status)))
      throw new V4CommandConflictError("The exact latest sealed failed execution with confirmed process exit is required; refresh the execution checkpoint.");
    if (journal.attempts.length >= journal.attemptLimit)
      throw new V4CommandConflictError("Execution attempt budget exhausted; retry cannot refund or reset it.");
    const scope = await execution.prepare(session.id);
    // Receipt admission/new user context changes the input fingerprint, never
    // permission to change the approved program, environment, or fixed limits.
    const { inputFingerprint: _oldInput, scopeSha256: _oldHash, hardDeadlineAt: oldDeadline, ...previousPlan } = latest.scope;
    const { inputFingerprint: _newInput, scopeSha256: _newHash, hardDeadlineAt: newDeadline, ...currentPlan } = scope;
    void _oldInput; void _oldHash; void _newInput; void _newHash;
    // A stage may acquire its stricter existing ceiling after the first run;
    // retaining that ceiling is allowed, extending any outer deadline is not.
    if (!isDeepStrictEqual(previousPlan, currentPlan)
      || (newDeadline ?? Number.MAX_SAFE_INTEGER) > (oldDeadline ?? Number.MAX_SAFE_INTEGER))
      throw new V4CommandConflictError("Execution retry cannot change the prior code, inputs, command, interpreter, workspace, runtime policy or limits.");
    signal.throwIfAborted();
    return requestId;
  }
  private async executeCurrentPackage(session: V4Session, signal: AbortSignal, retry?: ExecutionRetry): Promise<V4Session> {
    if (retry) {
      const requestId = await this.validateExecutionRetry(session, retry, signal);
      if (!retryReceiptAdmitted(session, retry)) throw new V4CommandConflictError("The failed execution receipt must be admitted before retry.");
      signal.throwIfAborted();
      const result = await this.options.execution!.runForTask!(session.id, { requestId });
      if (!result.evidenceArtifactId) throw new Error("Execution retry has no sealed observed receipt; its reservation is retained and no API result was inferred.");
      return result.session;
    }
    const amendment = currentProgramAmendment(session);
    if (session.stageId !== "program_execution" && !amendment || session.activeAttemptId || session.terminal || session.forwardCompletion
      || (amendment ? !amendment.needsExecution : admittedExecutionArtifacts(session.artifacts).length > 0)) return session;
    signal.throwIfAborted();
    const execution = this.options.execution;
    if (!execution?.read || !execution.runForTask || !execution.admit || !execution.recover) {
      const reason = "Local execution is not available; the accepted program remains unchanged and no author call was reserved.";
      if (hasForwardRuntimePolicy(session)) return this.options.controller.recordOperationFailure(session.id, { expectedRevision: session.revision, stageId: session.stageId, reason });
      throw new Error(reason);
    }
    if (execution.configuration) {
      const config = await execution.configuration(session.id);
      if (!config.configured) {
        if (!execution.configure || !this.options.existingPython) throw new Error("Configure an existing Python interpreter in Workspace settings before continuing; no dependency installation was attempted.");
        const workspacePath = await this.options.workspacePath();
        const pythonExecutable = await this.options.existingPython(workspacePath);
        signal.throwIfAborted();
        if (!pythonExecutable) throw new Error("Workspace settings have no detected absolute Python interpreter. Select an existing interpreter before continuing; no installation or guessed fallback occurred.");
        await execution.configure(session.id, { expectedRevision: session.revision, expectedConfigRevision: config.revision, pythonExecutable, workspacePath });
      }
    }
    signal.throwIfAborted();
    const journal = await execution.read(session.id);
    // An existing original-program receipt cannot satisfy a new candidate. The
    // candidate consumes the same journal's remaining allowance under its exact
    // immutable identity, never a replacement journal or hidden retry.
    const latest = amendment ? journal?.attempts.find(attempt => attempt.scope.packageArtifactId === amendment.artifact.id
      && attempt.scope.packageArtifactSha256 === amendment.artifact.sha256) : journal?.attempts.at(-1);
    if (latest) {
      if (latest.receipt) {
        if (amendment) {
          // A crash after sealing may leave admission until after expiry. Keep
          // that exact journal receipt, but let the original budgets close the
          // window instead of retrying a permanently late admission forever.
          session = await this.options.controller.settleProgramAmendmentExecutionBudget(session.id);
          signal.throwIfAborted();
          if (session.terminal || session.forwardCompletion || session.forwardOperatorPaused || session.activeAttemptId
            || !currentProgramAmendment(session)?.needsExecution) return session;
        }
        return (await execution.admit(session.id, { runId: latest.runId })).session;
      }
      if (["reserved", "running"].includes(latest.status)) {
        // Explicit Continue may recover an orphan, but must never run its code again.
        await execution.recover(session.id, { requestId: `workspace-recover:${session.id}:${latest.runId}` });
      }
      throw new Error(`Execution ${latest.runId} has no sealed observed receipt. Its reservation is retained; Continue did not rerun uncertain code.`);
    }
    if (amendment && (!journal?.attempts.length || journal.attempts.some(attempt => attempt.receipt?.processExitConfirmed !== true)))
      throw new V4CommandConflictError("Program amendment execution requires confirmed exit of every original attempt; uncertain or live execution was not retried.");
    signal.throwIfAborted();
    if (amendment) {
      // The controller owns expiry and forward delivery. A rejected late process
      // launch must not leave the candidate permanently waiting for execution.
      session = await this.options.controller.settleProgramAmendmentExecutionBudget(session.id);
      signal.throwIfAborted();
      if (session.terminal || session.forwardCompletion || session.forwardOperatorPaused || session.activeAttemptId
        || !currentProgramAmendment(session)?.needsExecution) return session;
      if (journal!.attempts.length >= journal!.attemptLimit) {
        const reason = "The original cumulative execution-attempt allowance is exhausted; the appended candidate remains unexecuted and cannot support a scientific conclusion.";
        return this.options.controller.recordOperationFailure(session.id, { expectedRevision: session.revision, stageId: session.stageId, reason });
      }
    }
    const pkg = amendment?.artifact ?? session.artifacts.find(artifact => artifact.kind === "program_data_preparation");
    if (!pkg) throw new Error("The accepted program package is missing; no execution was scheduled.");
    const result = await execution.runForTask(session.id, { requestId: `workspace-run:${sha(`${session.id}:${pkg.sha256}`)}` });
    if (!result.evidenceArtifactId) throw new Error("Execution finished without a sealed observed receipt; no provider result or rerun was inferred.");
    return result.session;
  }
  private async continueWithRetrievalBudget(id: string): Promise<V4Session> {
    const project = await this.project(id);
    return this.options.controller.command(id, { requestId: randomUUID(), action: "continue" },
      { workspaceRetrievalBudget: project ? projectWorkspaceRetrievalBudget(project) : workspaceRetrievalBudget(0) });
  }
  private async run(id: string, initial: V4WorkspaceProject, content: string, job: { cancelled: boolean; auto: boolean; abort: AbortController }, executionRetry?: ExecutionRetry) {
    const cancelled = () => job.cancelled || job.abort.signal.aborted || this.disposed;
    let project = initial;
    if (content.trim()) project = await this.options.projects.update(id, project.revision, next => { next.messages.push({ id: randomUUID(), content, createdAt: Date.now() }); });
    let session = await this.activate(id, project, content, cancelled, job.abort.signal);
    if (!session || cancelled()) return;
    if (session.stageStopBoundary?.paused) return;
    const forwardPolicy = hasForwardRuntimePolicy(session);
    // An explicitly reopened checkpoint can start at Acquisition with inherited
    // originals but no descriptors. Admit their identities before the first
    // Continue reserves its author request, including operator-paused forks.
    if (session.stageId === "data_auto_acquisition" && dataSupplyPolicyForAttempt(session)) {
      session = await this.admitDataSupplyResources(session, job.abort.signal);
      if (cancelled()) return;
    }
    // This method is entered only by an explicit task action. Resume the saved
    // attempt before enabling transport; passive reads and background polling
    // must never clear the operator's pause or reserve a replacement request.
    if (forwardPolicy && session.forwardOperatorPaused) {
      await this.policy(session);
      if (cancelled()) return;
      session = await this.continueWithRetrievalBudget(id);
      if (cancelled() || session.terminal || session.stageStopBoundary?.paused) return;
    }
    await this.options.driver.configure(id, { expectedRevision: session.revision, modelId: project.selectedModelId!, enabled: true });
    if (cancelled()) { await this.options.driver.cancel(id); return; }
    session = await this.admitUserText(session, content);
    // A scheduling turn can advance a local stage without making a provider
    // request. Preserve room for every forward edge and the final local commit;
    // the controller remains the sole owner of the actual request allowance.
    const schedulingTurns = forwardPolicy
      ? Math.min(session.limits.taskRequests, FORWARD_RUNTIME_POLICY.limits.taskRequests) + Object.keys(session.stages).length + 1
      : MANUAL_RESEARCH_LIMITS.taskRequests;
    for (let turn = 0; turn < schedulingTurns && !cancelled() && !session.terminal; turn++) {
      if (forwardPolicy && session.forwardCompletion) session = await this.options.controller.advanceDegradedCheckpoint(id);
      if (cancelled() || session.terminal || session.forwardOperatorPaused) break;
      // Preserve the original input fingerprint for any sealed receipt waiting
      // after restart. Receipt admission precedes new optional context records.
      session = await this.executeCurrentPackage(session, job.abort.signal, executionRetry);
      executionRetry = undefined; // One explicit request cannot authorize another loop iteration.
      if (cancelled()) break;
      if (session.pendingWorkspaceTool) {
        session = await this.workspaceTool(session, job.abort.signal);
        // An explicit one-step recovery performs local receipt recovery/retrieval only, never another API call.
        if (cancelled() || !job.auto || session.terminal) break;
      }
      session = await this.recoverFullTextResources(session, job.abort.signal);
      session = await this.policy(session);
      if (cancelled()) break;
      session = await this.transportDisclosure(session);
      session = await this.authors(session);
      if (cancelled()) break;
      const beforeStage = session.stageId;
      if (!session.activeAttemptId) session = await this.continueWithRetrievalBudget(id);
      if (cancelled() || session.terminal) break;
      if (!session.activeAttemptId) {
        // Mechanical intake has no API invocation. A one-step turn still reaches its first real author request.
        if (session.stageId !== beforeStage) continue;
        break;
      }
      const result = await this.options.driver.dispatch(id);
      session = result.session;
      if (cancelled()) break;
      if (result.failure) {
        const failure = await this.recordProviderFailure(id, result.failure, result.snapshot);
        session = failure.session;
        // The read-only provider guidance explains this paused payment boundary;
        // do not replace it with the generic stage-reason error at the loop exit.
        if (failure.accountBlocked) { job.auto = false; return; }
        // A known failed dispatch may now lead forward to a reduced report or a
        // bounded transport retry. An uncertain response is never redispatched
        // by this loop, and a pause/one-step action cannot enable more research.
        if (!forwardPolicy || !job.auto || cancelled() || session.terminal
          || session.activeAttemptId || session.status === "paused" || result.kind === "outcome_unknown") break;
      }
      if (session.pendingWorkspaceTool) session = await this.workspaceTool(session, job.abort.signal);
      if (cancelled()) break;
      if (result.kind === "outcome_unknown" || result.kind === "recorded" || result.kind === "idle" || !job.auto) break;
      const wait = Math.max(0, session.nextEligibleAt - Date.now());
      if (wait) await new Promise(resolve => setTimeout(resolve, Math.min(wait, 60_000)));
    }
    if (!cancelled() && !session.terminal && !session.activeAttemptId && session.stages[session.stageId]?.reason) throw new Error(session.stages[session.stageId].reason!);
  }
  async search(id: string, input: Record<string, unknown>) {
    const abort = new AbortController();
    return this.lock(id, async () => {
      this.retrievalAborts.set(id, abort);
      if (Object.keys(input).some(key => !["expectedRevision", "queries"].includes(key))) throw new TypeError("Search accepts only exact user/API supplied queries.");
      const view = await this.exact(id, input.expectedRevision), project = (await this.project(id, true))!;
      const session = view.session;
      if (!session || session.activeAttemptId || session.pendingWorkspaceTool || session.terminal) throw new Error("Submit a bounded query plan only at an idle accepted-source checkpoint with remaining retrieval allowance.");
      const queries = exactQueries(input.queries);
      this.retrievalRoom(session, queries);
      const seed = readSourcePackageSeed(session.artifacts.find(item => item.id === "seed")?.content);
      // Reserve durable operation budget BEFORE network; an uncertain restart is never silently replayed.
      if (projectWorkspaceRetrievalBudget(project).remaining <= 0) throw new Error("The task's four retrieval-operation allowance is exhausted. Saved evidence remains available.");
      const claimId = randomUUID();
      abort.signal.throwIfAborted();
      await this.options.projects.update(id, project.revision, next => { next.error = null; (next.retrievalClaims ??= []).push({ id: claimId, state: "claimed" }); });
      abort.signal.throwIfAborted();
      const result = await this.boundedSearch(session, seed.sourceScopeSha256, queries, abort.signal);
      const receipt = await this.options.projects.blobs.put(id, Buffer.from(JSON.stringify(result)));
      const current = (await this.project(id))!;
      await this.options.projects.update(id, current.revision, next => { const claim = next.retrievalClaims!.find(item => item.id === claimId)!; claim.state = "recorded"; claim.receipt = receipt; });
      const overflow = this.retrievalOverflow(result, queries);
      if (overflow) throw new Error(overflow);
      const latest = (await this.options.controller.read(id))!;
      if (abort.signal.aborted || latest.revision !== session.revision) throw new V4CommandConflictError("Research changed or was paused while retrieving. The receipt was saved but not admitted into a different checkpoint.");
      let admission = await this.options.controller.appendEvidence(id, { requestId: `retrieval:${claimId}`, inputFingerprint: fingerprintForSession(session),
        content: { schemaVersion: "v4-workspace-retrieval-evidence-v1", category: "supporting_document", accessLevel: "supporting_material", receipt: result.receipt } }, true);
      for (const [index, record] of result.evidenceRecords.entries()) {
        if (abort.signal.aborted) throw new V4CommandConflictError("Retrieval admission was paused; every downloaded record remains in its immutable receipt.");
        admission = await this.options.controller.appendEvidence(id, { requestId: `retrieval:${claimId}:${index}`, inputFingerprint: fingerprintForSession(admission), content: record }, true);
      }
      return this.read(id);
    }).finally(() => { if (this.retrievalAborts.get(id) === abort) this.retrievalAborts.delete(id); });
  }
  private remainingMs(session: V4Session): number {
    const now = Date.now(), stage = session.stages[session.stageId];
    if (now < session.lastObservedAt) throw new Error("The task clock moved backwards; no retrieval was dispatched.");
    return Math.min(session.deadlineAt, stage.startedAt === null ? session.deadlineAt : stage.startedAt + session.limits.stageMs) - now;
  }
  private retrievalRoom(session: V4Session, queries: LiveLiteratureQuery[]) {
    const maximumRecords = 1 + queries.reduce((count, query) => count + 1 + Number(query.maxResults ?? 10), 0);
    if (session.artifacts.filter(item => item.kind === "external_evidence").length + maximumRecords > 64)
      throw new Error("Insufficient remaining evidence slots for this complete query plan. Narrow the explicit plan; no retrieval was attempted.");
    if (this.remainingMs(session) <= 0) throw new Error("The fixed task/stage clock expired; no retrieval was dispatched.");
  }
  private toolRoom(session: V4Session, pending: V4PendingWorkspaceTool): void {
    if (pending.tool === "literature_search") { this.retrievalRoom(session, exactQueries(pending.queries)); return; }
    const policy = session.artifacts.find(item => item.id === pending.policyArtifactId);
    const queries = fullTextQueries(pending.queries, contributionAllowsDoi(policy?.content.record));
    if (session.artifacts.filter(item => item.kind === "external_evidence").length + queries.length + 1 > 64)
      throw new Error("Insufficient evidence slots for the complete full-text plan. No retrieval was dispatched.");
    if (this.remainingMs(session) <= 0) throw new Error("The fixed task/stage clock expired; no retrieval was dispatched.");
  }
  private async boundedFullText(session: V4Session, sourceScopeSha256: string, pending: V4PendingWorkspaceTool, signal: AbortSignal): Promise<LiveFullTextResult> {
    signal.throwIfAborted();
    const latest = (await this.options.controller.read(session.id))!;
    if (latest.revision !== session.revision || latest.terminal) throw new V4CommandConflictError("Full-text checkpoint changed before dispatch; nothing was retried.");
    const preflight = await this.options.controller.preflightWorkspaceTool(session.id);
    if (!isDeepStrictEqual(preflight.pending, pending) || preflight.currentFingerprint !== fingerprintForSession(latest)) throw new V4CommandConflictError("Full-text request binding changed before dispatch.");
    const remaining = Math.floor(Math.min(this.remainingMs(latest), preflight.remainingMs));
    if (remaining <= 0) throw new Error("The fixed task/stage clock expired; no retrieval was dispatched.");
    const policy = latest.artifacts.find(item => item.id === pending.policyArtifactId);
    const result = await (this.options.retrieveFullText ?? retrieveLiveFullText)({ sourceScopeSha256,
      queries: fullTextQueries(pending.queries, contributionAllowsDoi(policy?.content.record)),
      limits: { maxResponseBytes: (hasFlowHardeningPolicy(latest) ? LIVE_FULL_TEXT_LIMITS : LEGACY_FULL_TEXT_LIMITS).maxResponseBytes,
        maxTotalBytes: (hasFlowHardeningPolicy(latest) ? LIVE_FULL_TEXT_LIMITS : LEGACY_FULL_TEXT_LIMITS).maxTotalBytes,
        requestMs: Math.min(30_000, remaining), totalMs: Math.min(120_000, remaining) } }, { signal,
        ...(hasEvidenceIntegrityPolicy(latest) ? { fullTextCache: { enabled: true as const,
          directory: path.join(this.options.projects.rootPath, "verified-full-text-cache") } } : {}) });
    assertTrustedLiveFullTextResult(result);
    validateStoredLiveFullTextResult(result);
    if (result.receipt.sourceScopeSha256 !== sourceScopeSha256 || !isDeepStrictEqual(result.receipt.queries, pending.queries)
      || result.receipt.planSha256 !== sha(JSON.stringify(pending.queries))) throw new Error("Observed full text changed its bound source or exact plan.");
    return result;
  }
  private retrievalOverflow(result: LiveLiteratureResult, queries: LiveLiteratureQuery[]): string | null {
    const allowance = queries.reduce((count, query) => count + 1 + Number(query.maxResults ?? 10), 0);
    if (result.evidenceRecords.length > allowance || result.receipt.observations.some(observation => {
      const query = queries.find(item => item.id === observation.queryId);
      return !query || observation.hits.length > (query.maxResults ?? 10) || observation.rawHitCount !== null && observation.rawHitCount > (query.maxResults ?? 10);
    })) return "The provider exceeded the exact requested result allowance. Its complete bounded result is retained for inspection; no selective subset was silently admitted or called an exhaustive search.";
    return null;
  }
  /** Shared internal search path, always under the caller's operation/job lock. No retries or recursive public action. */
  private async boundedSearch(session: V4Session, sourceScopeSha256: string, queries: LiveLiteratureQuery[], signal: AbortSignal): Promise<LiveLiteratureResult> {
    signal.throwIfAborted();
    const latest = (await this.options.controller.read(session.id))!;
    if (latest.revision !== session.revision || latest.terminal) throw new V4CommandConflictError("Retrieval checkpoint changed before dispatch; nothing was retried.");
    const preflight = latest.pendingWorkspaceTool ? await this.options.controller.preflightWorkspaceTool(session.id) : null;
    if (preflight && preflight.currentFingerprint !== fingerprintForSession(latest)) throw new V4CommandConflictError("Search request binding changed before dispatch.");
    const remaining = Math.floor(Math.min(this.remainingMs(latest), preflight?.remainingMs ?? Infinity));
    if (remaining <= 0) throw new Error("The fixed task/stage clock expired; no retrieval was dispatched.");
    const result = await (this.options.retrieve ?? retrieveLiveLiterature)({ sourceScopeSha256, queries,
      limits: { maxRequests: queries.length * 4, maxResponseBytes: 64 * 1024, maxTotalBytes: 128 * 1024,
        requestMs: Math.min(30_000, remaining), totalMs: Math.min(120_000, remaining), maxRedirects: 3 } }, { signal });
    assertTrustedLiveLiteratureResult(result);
    if (result.receipt.sourceScopeSha256 !== sourceScopeSha256 || !isDeepStrictEqual(result.receipt.queries, queries)
      || result.receipt.planSha256 !== sha(JSON.stringify(queries))) throw new Error("The observed retrieval result changed its bound source or exact query plan.");
    return result;
  }
  private async saveToolOutcome(id: string, claimId: string, outcome: ToolOutcomeRecord): Promise<V4WorkspaceRetrievalClaim> {
    const receipt = await this.options.projects.blobs.put(id, Buffer.from(JSON.stringify(outcome)));
    const project = (await this.project(id))!;
    const saved = await this.options.projects.update(id, project.revision, next => {
      const claim = next.retrievalClaims!.find(item => item.id === claimId)!;
      if (claim.state !== "claimed") throw new V4CommandConflictError("This retrieval already owns an immutable result; no replacement was written.");
      claim.state = "recorded"; claim.receipt = receipt;
    });
    return saved.retrievalClaims!.find(item => item.id === claimId)!;
  }
  private async admitToolRecord(session: V4Session, requestId: string, record: Record<string, unknown>, signal: AbortSignal): Promise<V4Session> {
    signal.throwIfAborted();
    const previous = session.artifacts.find(item => item.id === evidenceId(requestId));
    if (previous) {
      if (previous.kind !== "external_evidence" || previous.author !== "local_mechanical" || previous.stageId !== session.stageId
        || previous.content.admission !== "engine_observed" || !isDeepStrictEqual(previous.content.record, record))
        throw new V4CommandConflictError("A tool receipt key already binds different immutable evidence; recovery did not overwrite it.");
      return session;
    }
    return this.options.controller.appendEvidence(session.id, { requestId, inputFingerprint: fingerprintForSession(session), content: record }, true);
  }
  /** Explicit idle continuation only: recover already acquired bytes, never repeat HTTP or rewrite the original failure. */
  private async recoverFullTextResources(session: V4Session, signal: AbortSignal): Promise<V4Session> {
    if (!FULL_TEXT_ACQUISITION_STAGES.includes(session.stageId) || session.activeAttemptId || session.activeCommandKey || session.pendingWorkspaceTool || session.terminal) return session;
    const roots = session.artifacts.filter(item => item.kind === "external_evidence" && item.content.admission === "engine_observed"
      && item.stageId === session.stageId && plain(item.content.record) && plain(item.content.record.unadmittedRetrieval)
      && ["complete_followup_context_exceeds_fixed_capacity", FULL_TEXT_READING_ROUTE].includes(String(item.content.record.unadmittedRetrieval.reason)));
    for (const root of roots) {
      signal.throwIfAborted();
      const descriptor = (root.content.record as Record<string, unknown>).unadmittedRetrieval as Record<string, unknown>;
      const project = (await this.project(session.id))!;
      const claim = project.retrievalClaims?.find(item => item.id === descriptor.claimId);
      if (!claim?.receipt || claim.workspaceTool?.tool !== "arxiv_full_text") continue;
      if (!isDeepStrictEqual(claim.receipt, descriptor.storedOutcomeBlob)) throw new Error("Saved full-text receipt identity changed; recovery did not modify research records.");
      const stored = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await this.options.projects.blobs.read(session.id, claim.receipt)));
      const records = createFullTextResourceRecords({ session, storedOutcome: stored, claimId: claim.id, blobRef: claim.receipt });
      const batch = [records.index, ...records.resources];
      const missing = batch.filter(record => !session.artifacts.some(item => item.id === record.artifactId));
      if (session.artifacts.filter(item => item.kind === "external_evidence").length + missing.length > MANUAL_RESEARCH_EVIDENCE_COUNT)
        throw new Error("The complete full-text resource library cannot fit the original evidence-record allowance. No partial library was appended or allowance renewed.");
      for (const record of batch) session = await this.admitToolRecord(session, record.requestId, record.record, signal);
    }
    return this.admitDataSupplyResources(session, signal);
  }
  private async admitDataSupplyResources(session: V4Session, signal: AbortSignal): Promise<V4Session> {
    const batch = [...createDataSupplyResourceRecords(session).flatMap(group => [group.index, ...group.resources]), ...createParentPrimaryBindingRecords(session)];
    const missing = batch.filter(record => !session.artifacts.some(item => item.id === record.artifactId));
    if (session.artifacts.filter(item => item.kind === "external_evidence").length + missing.length > MANUAL_RESEARCH_EVIDENCE_COUNT)
      throw new Error("The complete Data supply descriptor inventory cannot fit the original evidence-record allowance. No partial inventory was appended or allowance renewed.");
    for (const item of batch) session = await this.admitToolRecord(session, item.requestId, item.record, signal);
    return session;
  }
  private async replayTool(session: V4Session, claim: V4WorkspaceRetrievalClaim, signal: AbortSignal): Promise<V4Session> {
    const id = session.id, pending = session.pendingWorkspaceTool!;
    if (!claim.receipt || !isDeepStrictEqual(claim.workspaceTool, pending)) throw new Error("Tool recovery has no matching immutable local claim.");
    // No public trust-upgrade helper exists: only a hash-verified blob referenced by the pre-HTTP claim reaches this path.
    const stored = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await this.options.projects.blobs.read(id, claim.receipt))) as ToolOutcomeRecord;
    if (stored.schemaVersion !== "v4-workspace-tool-recorded-outcome-v1" || !isDeepStrictEqual(stored.pending, pending)
      || stored.sourceScopeSha256 !== claim.sourceScopeSha256 || !["completed", "failed", "cancelled", "outcome_unknown"].includes(stored.outcome)
      || stored.retrievalResult && stored.rejectedRetrievalResult || stored.outcome === "completed" && !stored.retrievalResult
      || stored.retrievalResult && (stored.retrievalResult.receipt.sourceScopeSha256 !== claim.sourceScopeSha256
        || !isDeepStrictEqual(stored.retrievalResult.receipt.queries, pending.queries)
        || stored.retrievalResult.receipt.planSha256 !== sha(JSON.stringify(pending.queries)))
      || stored.rejectedRetrievalResult && (stored.rejectedRetrievalResult.receipt.sourceScopeSha256 !== claim.sourceScopeSha256
        || !isDeepStrictEqual(stored.rejectedRetrievalResult.receipt.queries, pending.queries)
        || stored.rejectedRetrievalResult.receipt.planSha256 !== sha(JSON.stringify(pending.queries))))
      throw new Error("Recorded tool result does not match its immutable source, authored plan or outcome.");
    if (pending.tool === "arxiv_full_text" && stored.retrievalResult) validateStoredLiveFullTextResult(stored.retrievalResult);
    const records = toolResultRecords(pending, stored, claim, id);
    const keys = records.map((_record, index) => index === 0 ? `retrieval:${claim.id}` : `retrieval:${claim.id}:${index - 1}`);
    const ids = keys.map(evidenceId);
    const withoutOwnReceipts = { ...session, artifacts: session.artifacts.filter(item => !ids.includes(item.id)) };
    if (fingerprintForSession(withoutOwnReceipts) !== claim.checkpointFingerprint || session.stageId !== pending.stageId
      || readSourcePackageSeed(session.artifacts.find(item => item.id === "seed")?.content).sourceScopeSha256 !== claim.sourceScopeSha256)
      throw new V4CommandConflictError("Research inputs changed outside this receipt's exact checkpoint; recovery cannot admit it elsewhere.");
    for (const [index, record] of records.entries()) session = await this.admitToolRecord(session, keys[index], record, signal);
    signal.throwIfAborted();
    session = await this.options.controller.completeWorkspaceTool(id, { attemptId: pending.attemptId, responseSha256: pending.responseSha256,
      inputFingerprint: fingerprintForSession(session), receiptArtifactIds: ids, outcome: stored.outcome });
    session = await this.admitDataSupplyResources(session, signal);
    const project = (await this.project(id))!;
    await this.options.projects.update(id, project.revision, next => { next.error = null; });
    return session;
  }
  private async workspaceTool(session: V4Session, signal: AbortSignal): Promise<V4Session> {
    signal.throwIfAborted();
    const id = session.id, pending = session.pendingWorkspaceTool!;
    const claimId = `tool:${sha(`${pending.attemptId}\0${pending.responseSha256}`)}`;
    const project = (await this.project(id))!;
    let claim = project.retrievalClaims?.find(item => item.id === claimId);
    const sourceScopeSha256 = readSourcePackageSeed(session.artifacts.find(item => item.id === "seed")?.content).sourceScopeSha256;
    if (claim) {
      if (!isDeepStrictEqual(claim.workspaceTool, pending) || claim.sourceScopeSha256 !== sourceScopeSha256) throw new Error("Retrieval claim binding mismatch; nothing was dispatched.");
      if (claim.state === "claimed") claim = await this.saveToolOutcome(id, claimId, { schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending,
        sourceScopeSha256, outcome: "outcome_unknown", error: "A previous runtime durably claimed this retrieval but did not publish its outcome. It may have reached the provider; no HTTP request was resent and its retrieval budget was not refunded." });
      return this.replayTool(session, claim, signal);
    }
    let failure: string | undefined;
    let outcome: V4WorkspaceToolOutcome = "failed";
    try { await this.options.controller.preflightWorkspaceTool(id); this.toolRoom(session, pending); }
    catch (error) { failure = message(error); }
    // The operational reply already consumed its API reservation. A denied fifth retrieval still needs a truthful receipt to unblock continuation.
    const funding = selectRetrievalFunding(project, pending.stageId, pending.tool);
    if (!funding && hasRetrievalIncrementPolicy(session) && ["data_contract", "data_auto_acquisition"].includes(pending.stageId))
      return this.options.controller.holdWorkspaceRetrieval(id, pending);
    if (!funding) {
      const record = { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
        workspaceToolBinding: workspaceToolReceiptBinding(pending, "failed"), error: "The task's four retrieval-operation allowance is exhausted. No HTTP request was dispatched; saved evidence remains available." };
      const key = `tool-denied:${claimId}`;
      session = await this.admitToolRecord(session, key, record, signal);
      return this.options.controller.completeWorkspaceTool(id, { attemptId: pending.attemptId, responseSha256: pending.responseSha256,
        inputFingerprint: fingerprintForSession(session), receiptArtifactIds: [evidenceId(key)], outcome: "failed" });
    }
    signal.throwIfAborted();
    await this.options.projects.update(id, project.revision, next => {
      next.error = null;
      (next.retrievalClaims ??= []).push({ id: claimId, state: "claimed", ...funding, workspaceTool: structuredClone(pending), sourceScopeSha256, checkpointFingerprint: fingerprintForSession(session) });
    });
    let retrievalResult: LiveLiteratureResult | LiveFullTextResult | undefined, rejectedRetrievalResult: LiveLiteratureResult | LiveFullTextResult | undefined;
    let contextNonAdmission: ToolOutcomeRecord["contextNonAdmission"];
    if (!failure) {
      try {
        signal.throwIfAborted();
        await this.options.controller.preflightWorkspaceTool(id);
        if (pending.tool === "arxiv_full_text") {
          retrievalResult = await this.boundedFullText(session, sourceScopeSha256, pending, signal);
          outcome = signal.aborted ? "cancelled" : retrievalResult.evidenceRecords.length ? "completed" : "failed";
          // This pure preview also runs for a saved cancelled partial result: a later explicit recovery must not admit an oversized context.
          {
            const proposed: ToolOutcomeRecord = { schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256, outcome, retrievalResult,
              ...(hasStageContinuityPolicy(session) ? { operationalFactsVersion: "4.1.9" } : {}) };
            const recordPlan = toolResultRecords(pending, proposed, { id: claimId, state: "claimed" }, id)
              .map((content, index) => ({ requestId: index === 0 ? `retrieval:${claimId}` : `retrieval:${claimId}:${index - 1}`, content }));
            const claimedProject = (await this.project(id))!;
            const preview = checkWorkspaceToolContinuationContext(session, pending, recordPlan,
              projectWorkspaceRetrievalBudget(claimedProject));
            if (!preview.fits) {
              contextNonAdmission = { code: "complete_followup_context_exceeds_fixed_capacity", reason: preview.reason, resultSha256: sha(JSON.stringify(retrievalResult)), resultBytes: Buffer.byteLength(JSON.stringify(retrievalResult)) };
              outcome = signal.aborted ? "cancelled" : "failed";
            } else if (outcome === "completed" && hasForwardRuntimePolicy(session) && !providerInputAdmissionForAttempt(session)
              && !(session.stageId === "data_auto_acquisition" && dataSupplyPolicyForAttempt(session))) {
              const routingPolicy = fullTextContextRouting(preview.inputBytes,
                retrievalResult.evidenceRecords.reduce((sum, item) => sum + item.textBytes, 0), retrievalResult.evidenceRecords.length, session.contextAdmissionPolicy);
              if (routingPolicy) {
                const proposedRouting: NonNullable<ToolOutcomeRecord["contextNonAdmission"]> = { code: FULL_TEXT_READING_ROUTE, reason: routingPolicy.notice,
                  resultSha256: sha(JSON.stringify(retrievalResult)), resultBytes: Buffer.byteLength(JSON.stringify(retrievalResult)), routingPolicy };
                const routed: ToolOutcomeRecord = { ...proposed, contextNonAdmission: proposedRouting };
                const serialized = JSON.stringify(routed), blobRef = { schemaVersion: "v4-blob-ref-v1" as const,
                  sha256: sha(serialized), byteLength: Buffer.byteLength(serialized) };
                // These bytes are a pure hypothetical completion, not a blob write or a new claim.
                // Retain the already admitted complete direct prompt when economy reading cannot finish.
                if (!contributionFullTextRecoveryEnabled(session) || checkWorkspaceFullTextReadingRoute({ session, pending,
                  records: toolResultRecords(pending, routed, { id: claimId, state: "recorded", receipt: blobRef }, id)
                    .map(content => ({ requestId: `retrieval:${claimId}`, content })),
                  storedOutcome: routed, claimId, blobRef, retrievalBudget: projectWorkspaceRetrievalBudget(claimedProject) }))
                  contextNonAdmission = proposedRouting;
              }
            }
          }
        } else {
          retrievalResult = await this.boundedSearch(session, sourceScopeSha256, pending.queries, signal);
          outcome = signal.aborted ? "cancelled" : retrievalResult.receipt.observations.some(item => ["hits", "zero_hits", "partial_invalid_records"].includes(item.status)) ? "completed" : "failed";
          const overflow = this.retrievalOverflow(retrievalResult, pending.queries);
          if (overflow) { rejectedRetrievalResult = retrievalResult; retrievalResult = undefined; failure = overflow; outcome = "failed"; }
        }
      } catch (error) {
        outcome = signal.aborted ? "cancelled" : "outcome_unknown"; failure = message(error).slice(0, 4000);
        if (pending.tool === "arxiv_full_text" && retrievalResult && !contextNonAdmission)
          contextNonAdmission = { code: "complete_followup_preparation_failed", reason: failure,
            resultSha256: sha(JSON.stringify(retrievalResult)), resultBytes: Buffer.byteLength(JSON.stringify(retrievalResult)) };
      }
    }
    claim = await this.saveToolOutcome(id, claimId, { schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256,
      ...(hasStageContinuityPolicy(session) ? { operationalFactsVersion: "4.1.9" } : {}),
      outcome, ...(retrievalResult ? { retrievalResult } : {}), ...(rejectedRetrievalResult ? { rejectedRetrievalResult } : {}),
      ...(contextNonAdmission ? { contextNonAdmission } : {}), ...(failure ? { error: failure } : {}) });
    signal.throwIfAborted();
    const latest = (await this.options.controller.read(id))!;
    if (latest.revision !== session.revision) throw new V4CommandConflictError("Research changed or was paused while retrieving. Its complete result is saved; explicit recovery is required before admission.");
    return this.replayTool(latest, claim, signal);
  }
  async settle(id: string): Promise<void> { await this.jobs.get(id)?.promise; }
  dispose(): void { this.disposed = true; for (const abort of [...this.retrievalAborts.values(), ...this.pendingActions.values()]) abort.abort(); for (const [id, job] of this.jobs) { job.cancelled = true; job.auto = false; job.abort.abort(); void this.options.driver.cancel(id).catch(() => undefined); void this.options.execution?.interrupt(id, { requestId: `workspace-dispose:${randomUUID()}` }).catch(() => undefined); } }
}
