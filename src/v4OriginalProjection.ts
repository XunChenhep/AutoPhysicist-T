import { WORKFLOW_DEFINITION, type ResearchWorkflowStageId, type V4ForwardStageId } from "../server/src/generated/workflowDefinition.generated";
import type { V4Artifact, V4Attempt, V4Session, V4SessionSummary, V4StageStatus } from "../server/src/v4/types";
import type { AuthorProfile, ResearchSession, ResearchWorkflowNavigatorProjection, ResearchWorkflowState, SessionDocument, SessionMessage, SessionSummary } from "./types";
import { selectV4ActiveApiReceipt } from "./v4RequestTiming";
import { isV4DiagnosticMessage, projectV4AssistantMessages, projectV4FollowupMessage } from "./v4Conversation";
import { WORKSPACE_ACQUISITION_ENABLED } from "../shared/workspace-acquisition-policy.mjs";
import { legacyExportHref } from "./lightweight/legacyExports";

/** Workspace-only information, never scientific input or a mutation of a v4 journal. */
export interface V4OriginalMetadata { title?: string; authors?: AuthorProfile[]; updatedAt?: string | number }
export interface V4WorkspaceDraft {
  id: string; revision: number; createdAt: number; updatedAt: number; title: string; authors: AuthorProfile[]; archived: boolean;
  sourceFiles: Array<{ id: string; fileName: string; mediaType: string; rawBytes: number; rawSha256: string }>;
  messages: Array<{ id: string; content: string; createdAt: number }>;
}
export interface V4WorkspaceRuntime {
  workspaceRetrievalBudget?: import("../server/src/v4/types").V4WorkspaceRetrievalBudget;
  dataReading?: import("../shared/data-reading-progress").DataReadingView | null;
  busy: boolean; autoResearchEnabled: boolean; externalDataAcquisitionEnabled: boolean; selectedModelId: string | null; error: string | null;
  automatic: { revision: number; dispatchCount: number; notice: string; sessionId?: string; binding?: { enabled: boolean } | null;
    receipts: Array<{ attemptId: string; model: { model: string; id?: string }; status: string; error: string | null;
      startedAt?: number; deadlineAt?: number; requestTimeoutMs?: number; completedAt?: number | null; responseSha256?: string | null;
      effectiveDeadlineAt?: number; requestExtensions?: Array<{ requestId: string; payloadSha256: string; recordedAt: number;
      previousDeadlineAt: number; effectiveDeadlineAt: number; requestedAdditionalMs: number; addedMs: number; hardDeadlineAt: number }> }> } | null;
  execution?: {
    sessionId: string; revision: number; runId: string; status: string;
    initiatedAt?: number; startedAt: number | null; originalDeadlineAt: number; effectiveDeadlineAt: number; deadlineAt: number; timeoutMs: number;
    hardDeadlineAt: number | null;
    deadlineExtensions: Array<{ requestIdSha256: string; recordedAt: number; additionalMs: number; previousDeadlineAt: number;
      effectiveDeadlineAt: number; provenance: string }>;
    deadlineDeliveries: Array<{ requestIdSha256: string; recordedAt: number; status: "applied" | "not_applied"; reason: string | null }>;
    scopeSha256: string; receiptSha256: string | null; issues: string[];
  } | null;
}
export interface V4WorkspaceProjection extends ResearchSession {
  v4Draft?: { revision: number; projectionOnly: true };
  v4Workspace?: V4WorkspaceRuntime;
}
export function isV4DraftSession(value: ResearchSession | null): value is V4WorkspaceProjection & { v4Draft: NonNullable<V4WorkspaceProjection["v4Draft"]> } {
  return Boolean(value && "v4Draft" in value && value.v4Draft);
}
export function workspaceRuntime(value: ResearchSession | null): V4WorkspaceRuntime | null {
  return value && "v4Workspace" in value ? (value as V4WorkspaceProjection).v4Workspace ?? null : null;
}
export interface V4OriginalArtifact {
  id: string; stageId: string; kind: string; sha256: string; author: V4Artifact["author"];
  accepted: boolean; href: string;
}
export interface V4OriginalDocument extends SessionDocument {
  v4Document: {
    artifactId: string; sourceIndex: number | null; rawBytes: number;
    pageCount: number | null; charCount: number | null; uploadedAt: number | null; originalHref: string | null;
    registrationHref: string; origin: "source" | "external_evidence";
    registeredAt: number | null; sourceRole: "source" | "literature" | "data" | "supporting" | null;
    acquisitionOrigin: "operator_upload" | "program_acquisition" | "injected_test_acquisition" | null;
    sourceUrl: string | null; retrievedAt: string | null; retrievalTimeStatus: "recorded" | "not_recorded" | "invalid";
  };
}
export interface V4DraftDocument extends SessionDocument { v4DraftFile: { rawBytes: number; rawSha256: string; href: string } }
export function isV4DraftDocument(value: SessionDocument): value is V4DraftDocument { return "v4DraftFile" in value; }
export interface V4OriginalSummary extends SessionSummary {
  v4Summary: {
    schemaVersion: "v4-original-summary-v1"; projectionOnly: true;
    revision: number; stageId: string; status: V4Session["status"];
    totalRequests: number; artifactCount: number; terminalKind: V4SessionSummary["terminalKind"];
    /** Compact journal listings contain neither messages nor uploaded-file inventories. */
    countsKnown: boolean;
  };
}
export interface V4OriginalSession extends ResearchSession, V4OriginalSummary {
  documents: V4OriginalDocument[];
  v4Projection: {
    schemaVersion: "v4-original-session-projection-v1"; engine: "v4-forward"; projectionOnly: true;
    stageId: string; status: V4Session["status"]; stageReason: string | null;
    terminalKind: V4SessionSummary["terminalKind"]; activeAttemptId: string | null;
    activeAttemptStatus: V4Attempt["status"] | null;
    activeAttemptStartedAt: number | null; activeAttemptDeadlineAt: number | null;
    stageDeadlineAt?: number | null;
    totalRequests: number; deadlineAt: number; unknownDocumentRecords: number;
    artifacts: V4OriginalArtifact[];
    followupMessage?: SessionMessage | null;
  };
}

export function isV4SessionId(value: unknown): value is string {
  return typeof value === "string" && /^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(value);
}
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
export function isV4OriginalSession(value: unknown): value is V4OriginalSession {
  return record(value) && isV4SessionId(value.id) && record(value.v4Projection)
    && value.v4Projection.schemaVersion === "v4-original-session-projection-v1"
    && value.v4Projection.engine === "v4-forward" && value.v4Projection.projectionOnly === true;
}
export function isV4OriginalDocument(value: SessionDocument): value is V4OriginalDocument {
  return "v4Document" in value && record(value.v4Document);
}
const iso = (value: number) => {
  if (!Number.isFinite(value)) throw new TypeError("Invalid recorded timestamp; no current timestamp was substituted.");
  return new Date(value).toISOString();
};
function validRecordedTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts || !Number.isFinite(Date.parse(value))) return false;
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1] && hour < 24 && minute < 60 && second < 60;
}
const updated = (value: number, metadata?: V4OriginalMetadata) => {
  if (metadata?.updatedAt === undefined) return iso(value);
  const supplied = typeof metadata.updatedAt === "number" ? metadata.updatedAt : Date.parse(metadata.updatedAt);
  if (!Number.isFinite(supplied)) throw new TypeError("Invalid workspace metadata timestamp.");
  return iso(Math.max(value, supplied));
};
function requireIdentity(session: { id: string; stageProtocolId?: string }): void {
  if (!isV4SessionId(session.id) || session.stageProtocolId !== "manual-research-v1") {
    throw new TypeError("The original workspace accepts only identified v4 manual-research sessions; no legacy or mock workflow was projected.");
  }
}
const label = (stageId: string) => WORKFLOW_DEFINITION.navigatorStages.find(stage => stage.id === stageId)?.label ?? stageId;
const basePath = (id: string) => `/api/v4/sessions/${encodeURIComponent(id)}`;
const artifactPath = (id: string, artifactId: string) => `${basePath(id)}/artifacts/${encodeURIComponent(artifactId)}`;

/** Old runtime names are display-shell compatibility only. Never submit them to a controller. */
export const legacyDisplayStage: Record<V4ForwardStageId, ResearchWorkflowStageId> = {
  reference_intake: "topic_input", source_resolution_digest: "topic_confirmation", source_formula_ledger: "literature_confirmation",
  literature_survey: "literature_confirmation", idea_generation: "idea_generation_confirmation", novelty_context_check: "idea_check_confirmation",
  idea_confirmation: "idea_confirm_selection", research_target_contract: "claim_evidence_contract", data_need_check: "data_need_check",
  data_contract: "data_contract", data_auto_acquisition: "data_auto_acquisition", data_intake_validation: "data_intake_validation",
  derivation_plan: "plan_selection", derivation_execution: "derivation_feedback_choice", derivation_review: "derivation_review",
  calculation_need_check: "calculation_need_check", programming_plan: "program_plan_feedback_choice", program_data_preparation: "program_data_preparation",
  program_execution: "program_feedback_choice", computation_review: "computation_review", evidence_synthesis: "claim_reconciliation",
  manuscript_draft: "manuscript_draft", manuscript_review: "manuscript_review", journal_fit_review: "journal_fit_review", final_report: "final_report",
};
function displayStage(id: string): ResearchWorkflowStageId {
  const known = WORKFLOW_DEFINITION.forwardWorkflow.stages.find(stage => stage.id === id);
  if (!known) throw new TypeError(`Unknown v4 stage: ${id}; no progress was inferred.`);
  return legacyDisplayStage[known.id];
}
export function emptyWorkflow(stage: ResearchWorkflowStageId): ResearchWorkflowState {
  // These empty fields satisfy the original view contract only. In particular, no
  // v4 artifact is cast to a legacy scientific schema or used to invent a pass.
  return {
    stage, topicPrompt: "", topicNotes: [], topicSummary: "", potentialDirections: [], documentSummary: "",
    literatureReferences: [], literatureCitationPlan: [], literatureSurveyNotes: [], literatureSurveyRound: 0,
    userScoringState: "undecided", ideas: [], ideaLedger: [], topIdeaIds: [], plans: [], topPlanIds: [],
    planFeedbackState: "undecided", planUserFeedbackNotes: [], derivations: [], derivationFeedbackState: "undecided",
    derivationUserFeedbackNotes: [], dataArtifacts: [], dataFeedbackState: "undecided", dataUserFeedbackNotes: [],
    programPlans: [], programPlanFeedbackState: "undecided", programPlanUserFeedbackNotes: [], programs: [],
    programFeedbackState: "undecided", programUserFeedbackNotes: [], programScoringState: "undecided",
    papers: [], paperFeedbackState: "undecided", paperUserFeedbackNotes: [], paperScoringState: "undecided",
  };
}

/** An editable intake draft is not a scientific session and has no accepted stage. */
export function projectV4Draft(draft: V4WorkspaceDraft, runtime: V4WorkspaceRuntime, workspacePath = ""): V4WorkspaceProjection {
  if (!isV4SessionId(draft.id) || !Number.isSafeInteger(draft.revision) || draft.revision < 0 ||
      !Array.isArray(draft.sourceFiles) || !Array.isArray(draft.messages) || !Array.isArray(draft.authors)) throw new Error("Invalid workspace draft identity.");
  return {
    schemaVersion: "autophysicist-research-session-v1", id: draft.id, title: draft.title,
    createdAt: iso(draft.createdAt), updatedAt: iso(draft.updatedAt), workspacePath,
    documentCount: draft.sourceFiles.length, messageCount: draft.messages.length,
    pendingWriteCount: 0, pendingCommandCount: 0, activityCount: 0,
    authors: structuredClone(draft.authors), autoResearchEnabled: runtime.autoResearchEnabled,
    externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED, workflowRevision: draft.revision,
    workflow: emptyWorkflow("topic_input"), workflowProjection: {
      schemaVersion: "autophysicist-workflow-navigator-projection-v1", revision: draft.revision,
      generatedAt: iso(draft.updatedAt), runtimeStage: "topic_input", activeStageId: "reference_intake",
      badge: "Reference Intake · Draft", reason: "checkpoint", invariantIssues: [],
      stages: WORKFLOW_DEFINITION.navigatorStages.map(stage => ({ id: stage.id, status: "upcoming", statusLabel: "Not started" })),
    },
    documents: draft.sourceFiles.map(file => ({ id: file.id, name: file.fileName, mimeType: file.mediaType,
      fileType: file.mediaType === "application/pdf" ? "pdf" : "source", uploadedAt: "", pageCount: 0, charCount: 0,
      pdfPath: "", textPath: "", excerpt: "", sourceResolutionNote: `${file.rawBytes} original bytes · Draft source; Reference Intake has not been accepted. Page count and upload timestamp are not recorded.`,
      v4DraftFile: { rawBytes: file.rawBytes, rawSha256: file.rawSha256, href: `/api/v4/workspace/projects/${encodeURIComponent(draft.id)}/files/${encodeURIComponent(file.id)}` } })),
    messages: draft.messages.map(message => ({ id: message.id, content: message.content, createdAt: iso(message.createdAt), role: "user" })),
    pendingWrites: [], pendingCommands: [], isolatedRuns: [], activity: [],
    v4Draft: { revision: draft.revision, projectionOnly: true }, v4Workspace: { ...structuredClone(runtime), externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED },
  };
}

export function attachV4WorkspaceRuntime(session: ResearchSession, runtime: V4WorkspaceRuntime): V4WorkspaceProjection {
  const messages = session.messages.filter(message => message.toolName !== "v4_followup_guidance");
  const projected = { ...session, v4Workspace: { ...structuredClone(runtime), externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED }, autoResearchEnabled: runtime.autoResearchEnabled,
    externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED, messages,
    messageCount: messages.filter(message => !isV4DiagnosticMessage(message)).length };
  if (!isV4OriginalSession(session) || !session.workflowProjection) return projected;
  const checkpoint = session.v4Projection;
  // The shared manual protocol records a waiting request as paused. Its live
  // transport is a display overlay, never a rewrite of that durable checkpoint.
  const awaitingApi = selectV4ActiveApiReceipt(session, runtime) !== null;
  if (checkpoint.terminalKind !== null || checkpoint.status === "terminal") return projected;
  const stageName = label(checkpoint.stageId);
  const statusLabel = awaitingApi ? "Awaiting API response"
    : checkpoint.status === "paused" ? "Paused" : checkpoint.status === "running" ? "Running" : "Ready";
  projected.workflowProjection = { ...session.workflowProjection, badge: `${stageName} · ${statusLabel}`,
    reason: awaitingApi || checkpoint.status === "running" ? "running" : "checkpoint",
    stages: session.workflowProjection.stages.map(stage => stage.id === checkpoint.stageId && stage.status === "current"
      ? { ...stage, statusLabel: awaitingApi ? statusLabel : "Current stage" } : { ...stage }) };
  // Refresh only the derived current-checkpoint heading. Prior attempt receipts,
  // raw responses, timestamps, counts and recorded reasons remain byte-for-byte.
  projected.messages = messages.map(message => {
    if (message.toolName !== "v4_checkpoint_projection" || message.id !== `${session.id}:checkpoint:${session.workflowRevision}`) return message;
    const rest = message.content.indexOf("\n");
    return { ...message, content: `${stageName} · ${awaitingApi ? statusLabel : checkpoint.status}${rest < 0 ? "" : message.content.slice(rest)}` };
  });
  if (!runtime.autoResearchEnabled && !runtime.busy && !runtime.error && !awaitingApi && checkpoint.status === "ready"
    && checkpoint.activeAttemptId === null && checkpoint.followupMessage) projected.messages.push(checkpoint.followupMessage);
  projected.messageCount = projected.messages.filter(message => !isV4DiagnosticMessage(message)).length;
  return projected;
}
const stageStatus: Record<V4StageStatus, ResearchWorkflowNavigatorProjection["stages"][number]> = {
  accepted: { id: "", status: "done", statusLabel: "Accepted" },
  active: { id: "", status: "current", statusLabel: "Current stage" },
  failed: { id: "", status: "failed", statusLabel: "Not accepted" },
  skipped: { id: "", status: "skipped", statusLabel: "Skipped by recorded rule" },
  not_executed: { id: "", status: "skipped", statusLabel: "Not executed" },
  not_started: { id: "", status: "upcoming", statusLabel: "Not started" },
};
function navigator(session: V4Session, runtimeStage: ResearchWorkflowStageId): ResearchWorkflowNavigatorProjection {
  const stageName = label(session.stageId);
  const closed = session.terminal !== null;
  return {
    schemaVersion: "autophysicist-workflow-navigator-projection-v1", revision: session.revision,
    generatedAt: iso(session.lastObservedAt), runtimeStage,
    ...(!closed ? { activeStageId: session.stageId } : {}),
    badge: closed ? `Closed · ${session.terminal!.kind.replace(/_/g, " ")} · not publication approval`
      : `${stageName} · ${session.status === "paused" ? "Paused" : session.status === "running" ? "Running" : "Ready"}`,
    reason: closed ? "complete" : session.status === "running" ? "running" : "checkpoint",
    stages: WORKFLOW_DEFINITION.navigatorStages.map(stage => {
      const saved = session.stages[stage.id];
      if (!saved || !Object.prototype.hasOwnProperty.call(stageStatus, saved.status)) throw new TypeError(`Missing or invalid recorded stage: ${stage.id}.`);
      return { ...stageStatus[saved.status], id: stage.id };
    }),
    invariantIssues: [],
  };
}

export function projectV4Summary(session: V4SessionSummary, metadata?: V4OriginalMetadata, workspacePath = "", historicalStorageReadOnly = false): V4OriginalSummary {
  if (historicalStorageReadOnly) {
    if (!isV4SessionId(session.id)) throw new Error("Invalid historical directory identity; no scientific session was inferred.");
  } else requireIdentity(session);
  return {
    schemaVersion: "autophysicist-research-session-v1", id: session.id,
    title: metadata?.title?.trim() || session.title, createdAt: iso(session.createdAt), updatedAt: updated(session.lastObservedAt, metadata), workspacePath,
    // Unknown compact-list counts are placeholders, not measurements. The original
    // Projects card must display v4Summary's actual requests/artifactCount instead.
    documentCount: 0, messageCount: 0, pendingWriteCount: 0, pendingCommandCount: 0, activityCount: 0,
    v4Summary: { schemaVersion: "v4-original-summary-v1", projectionOnly: true, revision: session.revision,
      stageId: session.stageId, status: session.status, totalRequests: session.totalRequests, artifactCount: session.artifactCount,
      terminalKind: session.terminalKind, countsKnown: false },
  };
}

function documents(session: V4Session): { known: V4OriginalDocument[]; unknown: number } {
  const known: V4OriginalDocument[] = [];
  let unknown = 0;
  const add = (artifact: V4Artifact, value: unknown, sourceIndex: number | null) => {
    if (!record(value) || typeof value.fileName !== "string" || !value.fileName.trim()
      || typeof value.mediaType !== "string" || !value.mediaType.trim()
      || !Number.isSafeInteger(value.rawBytes) || Number(value.rawBytes) < 0) { unknown++; return; }
    const extraction = record(value.extraction) ? value.extraction : null;
    const pages = extraction && Number.isSafeInteger(extraction.pageCount) && Number(extraction.pageCount) > 0 ? Number(extraction.pageCount) : null;
    const chars = typeof value.text === "string" ? value.text.length : null;
    const originalHref = sourceIndex === null ? null : legacyExportHref(`${basePath(session.id)}/source-files/${sourceIndex}`, session.id, session.revision);
    const registrationHref = legacyExportHref(artifactPath(session.id, artifact.id), session.id, session.revision);
    const fileType = value.mediaType === "application/pdf" ? "pdf" : value.mediaType === "text/csv" ? "csv"
      : value.mediaType === "text/tab-separated-values" ? "tsv" : sourceIndex !== null ? "source" : "data";
    const provenance = record(value.provenance) ? value.provenance : null;
    const sourceRole: V4OriginalDocument["v4Document"]["sourceRole"] = ["source", "literature", "data", "supporting"].includes(String(value.role))
      ? value.role as NonNullable<V4OriginalDocument["v4Document"]["sourceRole"]> : null;
    const acquisitionOrigin: V4OriginalDocument["v4Document"]["acquisitionOrigin"] = sourceIndex === null ? "operator_upload"
      : ["operator_upload", "program_acquisition", "injected_test_acquisition"].includes(String(provenance?.origin))
        ? provenance!.origin as NonNullable<V4OriginalDocument["v4Document"]["acquisitionOrigin"]> : null;
    const sourceUrl = typeof provenance?.sourceUrl === "string" && provenance.sourceUrl.trim() ? provenance.sourceUrl : null;
    const recordedTime = provenance?.retrievedAt;
    const retrievalTimeStatus: V4OriginalDocument["v4Document"]["retrievalTimeStatus"] = recordedTime === undefined || recordedTime === null || recordedTime === ""
      ? "not_recorded" : validRecordedTimestamp(recordedTime) ? "recorded" : "invalid";
    const retrievedAt = retrievalTimeStatus === "recorded" ? String(recordedTime) : null;
    const originLabel = acquisitionOrigin === "program_acquisition" ? "Retrieved by AutoPhysicist"
      : acquisitionOrigin === "injected_test_acquisition" ? "Injected test acquisition; not live retrieval"
        : acquisitionOrigin === "operator_upload" ? sourceIndex === null ? "Operator-supplied evidence" : "Operator-uploaded source"
          : "Registered source; acquisition origin not recorded";
    const roleLabel = sourceRole === "supporting" ? "Supporting package member (inventory only; not admitted scientific evidence). "
      : sourceRole === "source" ? "Primary source role. " : sourceRole ? `Declared ${sourceRole} role. ` : "Source role not recorded. ";
    const timeLabel = acquisitionOrigin === "program_acquisition" ? "Recorded retrieval time"
      : acquisitionOrigin === "injected_test_acquisition" ? "Recorded test retrieval time"
        : acquisitionOrigin === "operator_upload" ? "Operator-reported retrieval time" : "Recorded retrieval time (origin unverified)";
    const retrievalNote = retrievedAt ? `${timeLabel}: ${retrievedAt}. ` : retrievalTimeStatus === "invalid"
      ? "Recorded retrieval timestamp is invalid; no replacement was inferred. " : "Retrieval time not recorded. ";
    known.push({ id: `${artifact.id}:file:${sourceIndex ?? "external"}`, name: value.fileName,
      mimeType: value.mediaType, fileType, uploadedAt: "",
      // Original types cannot express null. The v4Document facts and explicit note
      // must be used by the original view instead of treating placeholders as data.
      pageCount: pages ?? 0, charCount: chars ?? 0, pdfPath: value.mediaType === "application/pdf" ? originalHref ?? "" : "",
      textPath: "", filePath: originalHref ?? undefined, excerpt: "",
      sourceResolutionNote: `${Number(value.rawBytes)} original bytes · ${originLabel}. ${roleLabel}`
        + (sourceUrl ? `Recorded source URL: ${sourceUrl}. ` : "") + retrievalNote
        + (sourceIndex === null ? "" : `Source package registered: ${iso(session.createdAt)} (not the retrieval or per-file upload time). `)
        + `${pages === null ? "Page count not recorded. " : `Recorded pages: ${pages}. `}${chars === null ? "Text count not recorded. " : ""}`
        + "Acquisition or registration does not establish scientific validation or visual inspection. Per-file upload timestamp is not recorded.",
      v4Document: { artifactId: artifact.id, sourceIndex, rawBytes: Number(value.rawBytes), pageCount: pages, charCount: chars,
        uploadedAt: null, registeredAt: sourceIndex === null ? null : session.createdAt, sourceRole,
        acquisitionOrigin, sourceUrl, retrievedAt, retrievalTimeStatus,
        originalHref, registrationHref, origin: sourceIndex === null ? "external_evidence" : "source" },
    });
  };
  const seeds = session.artifacts.filter(artifact => artifact.author === "user_seed");
  for (const seed of seeds) {
    if (seeds.length === 1 && seed.content.schemaVersion === "v4-source-package-v1" && Array.isArray(seed.content.files) && seed.content.files.length)
      seed.content.files.forEach((file, index) => add(seed, file, index));
    else unknown++;
  }
  for (const artifact of session.artifacts.filter(item => item.kind === "external_evidence")) {
    if (artifact.content.schemaVersion === "v4-external-evidence-v1") add(artifact, artifact.content.record, null);
    else unknown++;
  }
  return { known, unknown };
}

function messages(session: V4Session): SessionMessage[] {
  const rows: SessionMessage[] = [];
  const sourceAccepted = session.stages.reference_intake?.status === "accepted";
  rows.push({ id: `${session.id}:source-receipt`, role: sourceAccepted ? "assistant" : "tool", createdAt: iso(session.stages.reference_intake?.startedAt ?? session.createdAt),
    content: sourceAccepted ? "### Reference Intake Completed\nThe source has been registered and accepted for processing. This confirms intake only, not scientific validity or formula accuracy."
      : "Source package registered. Reference Intake has not been accepted.", toolName: "v4_source_receipt" });
  for (const attempt of session.attempts) {
    rows.push({ id: `${attempt.id}:receipt`, role: "tool", toolName: "v4_attempt_receipt", createdAt: iso(attempt.startedAt),
      content: `${label(attempt.stageId)} · ${attempt.kind} · ${attempt.status}\nAttempt: ${attempt.id}`
        + `\nModel: ${attempt.modelId}\nInput fingerprint: ${attempt.inputFingerprint}`
        + (attempt.error ? `\nRecorded issue: ${attempt.error}` : "") });
    // Verbatim string, including whitespace and rejected/invalid JSON. Tool rendering
    // prevents the legacy LaTeX display normalizer from rewriting API response bytes.
    if (attempt.response !== null) rows.push({ id: `${attempt.id}:raw-response`, role: "tool", toolName: "v4_raw_response",
      createdAt: iso(attempt.manualSubmission?.recordedAt ?? attempt.startedAt), content: attempt.response, modelId: attempt.modelId });
  }
  rows.push({ id: `${session.id}:checkpoint:${session.revision}`, role: "tool", toolName: "v4_checkpoint_projection", createdAt: iso(session.lastObservedAt),
    content: session.terminal ? `Closed: ${session.terminal.kind}\n${session.terminal.reason}\n${session.terminal.reportText}`
      : `${label(session.stageId)} · ${session.status}\nRequests: ${session.totalRequests}/${session.limits.taskRequests}`
        + (session.capacityPolicyAdoption ? `\nFixed capacity adopted: ${session.capacityPolicyAdoption.manualProvider.contextTokens.toLocaleString("en-US")} total context / ${session.capacityPolicyAdoption.manualProvider.maxOutputTokens.toLocaleString("en-US")} maximum output tokens. Adoption did not advance research.`
          + (session.revision === session.capacityPolicyAdoption.previousRevision + 1 ? "\nHistorical pause reason (before capacity-policy adoption):" : "\nRecorded checkpoint issue:") : "")
        + `\n${session.stages[session.stageId]?.reason ?? "No additional checkpoint issue recorded."}` });
  return [...rows, ...projectV4AssistantMessages(session)];
}

/** Pure, deterministic display adapter. Does not recover, advance, hydrate blobs, or call a legacy engine. */
export function projectV4Session(session: V4Session, metadata?: V4OriginalMetadata, workspacePath = ""): V4OriginalSession {
  requireIdentity(session);
  if (session.engine !== "v4-forward" || session.schemaVersion !== "autophysicist-v4-session-v1"
    || (session.status === "terminal") !== Boolean(session.terminal)) throw new TypeError("Invalid v4 journal identity or terminal metadata.");
  const summary = projectV4Summary({ id: session.id, title: session.id, revision: session.revision,
    stageId: session.stageId, stageProtocolId: session.stageProtocolId, status: session.status,
    createdAt: session.createdAt, lastObservedAt: session.lastObservedAt, totalRequests: session.totalRequests,
    artifactCount: session.artifacts.length, terminalKind: session.terminal?.kind ?? null }, metadata, workspacePath);
  const files = documents(session);
  const history = messages(session);
  const runtimeStage = displayStage(session.stageId);
  const activeAttempts = session.attempts.filter(attempt => attempt.id === session.activeAttemptId);
  const activeAttempt = activeAttempts.length === 1 && activeAttempts[0].stageId === session.stageId ? activeAttempts[0] : null;
  return {
    ...summary, v4Summary: { ...summary.v4Summary, countsKnown: files.unknown === 0 },
    documentCount: files.known.length, messageCount: history.filter(message => !isV4DiagnosticMessage(message)).length, activityCount: session.commands.length,
    // Current retrieval permission does not claim any past acquisition or change
    // frozen request capabilities. Historical reads never start automatic work.
    autoResearchEnabled: false, externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED,
    workflowRevision: session.revision, workflowProjection: navigator(session, runtimeStage), workflow: emptyWorkflow(runtimeStage),
    authors: structuredClone(metadata?.authors ?? []), documents: files.known, messages: history,
    pendingWrites: [], pendingCommands: [], isolatedRuns: [],
    activity: session.commands.map(command => ({ id: command.key, kind: "session", status: "info", createdAt: "",
      summary: `Recorded command ${command.status}; starting revision ${command.revisionStarted}. Command timestamp is not recorded. Key: ${command.key}` })),
    v4Projection: { schemaVersion: "v4-original-session-projection-v1", engine: "v4-forward", projectionOnly: true,
      stageId: session.stageId, status: session.status, stageReason: session.stages[session.stageId]?.reason ?? null,
      terminalKind: session.terminal?.kind ?? null, activeAttemptId: session.activeAttemptId, totalRequests: session.totalRequests,
      activeAttemptStatus: activeAttempt?.status ?? null,
      activeAttemptStartedAt: activeAttempt?.startedAt ?? null, activeAttemptDeadlineAt: activeAttempt?.deadlineAt ?? null,
      stageDeadlineAt: session.stages[session.stageId]?.startedAt == null ? null : session.stages[session.stageId].startedAt! + session.limits.stageMs,
      deadlineAt: session.deadlineAt, unknownDocumentRecords: files.unknown,
      followupMessage: projectV4FollowupMessage(session),
      artifacts: session.artifacts.map(artifact => ({ id: artifact.id, stageId: artifact.stageId, kind: artifact.kind,
        sha256: artifact.sha256, author: artifact.author, accepted: session.stages[artifact.stageId]?.acceptedArtifactIds.includes(artifact.id) ?? false,
        href: artifactPath(session.id, artifact.id) })),
    },
  };
}
