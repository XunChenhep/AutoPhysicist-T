import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { resolveWorkflowTimeoutConfigFromEnv } from "../../../shared/workflow-timeouts.mjs";
import { assertLegacySessionId, assertLegacySessionRecord, V4LegacyBoundaryError } from "../v4/legacyBoundary.js";
import { parseJournalFitStatus } from "./journalFitReview.js";
import { isRepairReceiptPayloadBindingValid } from "./repairReceiptPayload.js";
import { CandidateNoveltyClosureError, mergeCandidateNoveltyClosures, normalizeCandidateNoveltyClosure } from "./candidateNoveltyClosure.js";
import { isModelCredentialPlaceholder, modelCredentialOriginsMatch, requireStoredModelCredentialOrigin } from "./modelCredentialOrigin.js";
import {
  REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS,
  REGISTRY_STANDARD_MAX_OUTPUT_TOKENS,
} from "./modelTokenBudget.js";
import type {
  ActivityEvent,
  AppSettings,
  AuthorProfile,
  ResearchArtifactPolicyStamp,
  IsolatedCodingAgentRun,
  IsolatedCodingRun,
  ModelConfig,
  PendingCommandProposal,
  PendingWriteProposal,
  PythonRuntimeInfo,
  ResearchDerivationDimensionScores,
  ResearchDerivationNote,
  ResearchCitationPlanEntry,
  ResearchClaimEvidenceContract,
  ResearchClaimEvidenceRepairRoute,
  ResearchClaimReconciliationArtifact,
  ResearchCalculationNeedCheckArtifact,
  ResearchComputationReviewArtifact,
  ResearchDataArtifact,
  ResearchDataAutoAcquisitionArtifact,
  ResearchExternalDataManifest,
  ResearchDataIntakeValidationArtifact,
  ResearchDataNeedItem,
  ResearchDataNeedCheckArtifact,
  ResearchDataNeedRepairRoute,
  ResearchDataUploadManifest,
  ResearchEvidenceLedgerArtifact,
  ResearchExportArtifact,
  ResearchExportGateArtifact,
  ResearchGeneratedDataEntry,
  ResearchIdea,
  ResearchIdeaDimensionScores,
  ResearchIdeaLedgerEntry,
  ResearchIdeaSelectionContract,
  ResearchFinalReportArtifact,
  ResearchJournalFitReviewArtifact,
  ResearchManuscriptClaimSchema,
  ResearchManuscriptReviewArtifact,
  ResearchProgramCheckArtifact,
  ResearchPaperCheckArtifact,
  ResearchPaperEvidencePack,
  ResearchProgramPlanArtifact,
  ResearchReference,
  ResearchPaperDimensionScores,
  ResearchPaperDraft,
  ResearchPaperRunState,
  ResearchPlan,
  ResearchPlanDimensionScores,
  ResearchProgramFileArtifact,
  ResearchProgramDimensionScores,
  ResearchProgramDraft,
  ResearchProgramRunState,
  ResearchRepairHistoryRecord,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchRepairRouterArtifact,
  ResearchSourceAuthorityStage,
  ResearchSourceJsonResponseReceiptReference,
  ResearchWorkflowGenerationRunState,
  ResearchValidationGateDecision,
  ResearchValidationGateId,
  ResearchWorkflowStage,
  ResearchWorkflowState,
  ResearchSession,
  RuntimeInfo,
  SessionDocument,
  SessionArtifactContainer,
  SessionMessage,
  SessionSummary,
} from "../types.js";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import {
  CURRENT_RESEARCH_SESSION_SCHEMA_VERSION,
  migrateResearchSessionRecord,
} from "./sessionMigrations.js";
import { parseManuscriptFigureDisposition } from "./manuscriptFigureDisposition.js";

const VALIDATION_GATE_REPAIR_LIMIT = 1;
const SOURCE_AUTHORITY_STAGES: readonly ResearchSourceAuthorityStage[] = [
  "source_digest",
  "source_formula_ledger",
];
const VALIDATION_GATE_IDS: readonly ResearchValidationGateId[] = [
  "data_need_check",
  "novelty_context_check",
  "publication_viability",
  "data_contract",
  "data_intake_validation",
  "derivation_review",
  "calculation_need_check",
  "computation_review",
  "evidence_ledger",
  "claim_reconciliation",
  "manuscript_review",
  "journal_fit_review",
];

function clampValidationGateRepairRounds(value: unknown): number {
  return Math.min(
    VALIDATION_GATE_REPAIR_LIMIT,
    Math.max(0, Number(value ?? 0) || 0),
  );
}

function normalizeSourceAuthorityJsonRepairRounds(
  value: ResearchWorkflowState["sourceAuthorityJsonRepairRounds"] | undefined,
): Partial<Record<ResearchSourceAuthorityStage, number>> {
  return Object.fromEntries(
    SOURCE_AUTHORITY_STAGES.map((stage) => [
      stage,
      Math.max(0, Math.floor(Number(value?.[stage] ?? 0) || 0)),
    ]),
  ) as Partial<Record<ResearchSourceAuthorityStage, number>>;
}

function normalizeSourceJsonResponseReceiptReferences(
  value: unknown,
): ResearchSourceJsonResponseReceiptReference[] {
  if (!Array.isArray(value)) return [];
  const byCallId = new Map<string, ResearchSourceJsonResponseReceiptReference>();
  const statusRank: Record<ResearchSourceJsonResponseReceiptReference["status"], number> = {
    provider_pending: 0,
    provider_failed: 1,
    rejected: 2,
    accepted: 3,
  };
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const entry = candidate as Partial<ResearchSourceJsonResponseReceiptReference>;
    const callId = String(entry.callId ?? "").trim();
    const receiptPath = String(entry.receiptPath ?? "").trim();
    if (
      !callId ||
      !receiptPath ||
      !SOURCE_AUTHORITY_STAGES.includes(entry.sourceStage as ResearchSourceAuthorityStage) ||
      (entry.phase !== "primary" && entry.phase !== "json_repair") ||
      !["provider_pending", "provider_failed", "rejected", "accepted"].includes(String(entry.status)) ||
      !["pending", "passed", "failed"].includes(String(entry.parseStatus))
    ) {
      continue;
    }
    const normalized: ResearchSourceJsonResponseReceiptReference = {
      callId,
      sourceStage: entry.sourceStage as ResearchSourceAuthorityStage,
      phase: entry.phase,
      receiptPath,
      status: entry.status as ResearchSourceJsonResponseReceiptReference["status"],
      parseStatus: entry.parseStatus as ResearchSourceJsonResponseReceiptReference["parseStatus"],
      defectCount: Math.max(0, Math.floor(Number(entry.defectCount ?? 0) || 0)),
      acceptedArtifactSha256: typeof entry.acceptedArtifactSha256 === "string" &&
          /^[a-f0-9]{64}$/i.test(entry.acceptedArtifactSha256)
        ? entry.acceptedArtifactSha256.toLowerCase()
        : undefined,
      updatedAt: String(entry.updatedAt ?? "").trim() || new Date(0).toISOString(),
    };
    const existing = byCallId.get(callId);
    if (
      !existing ||
      statusRank[normalized.status] > statusRank[existing.status] ||
      (statusRank[normalized.status] === statusRank[existing.status] &&
        Date.parse(normalized.updatedAt) >= Date.parse(existing.updatedAt))
    ) {
      byCallId.set(callId, normalized);
    }
  }
  return [...byCallId.values()].sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
}

export function resolveValidationGateDecisionId(
  decision: Omit<ResearchValidationGateDecision, "decisionId"> & { decisionId?: string },
): string {
  const explicitDecisionId = typeof decision.decisionId === "string"
    ? decision.decisionId.trim()
    : "";
  if (explicitDecisionId) {
    return explicitDecisionId;
  }

  // Pre-decisionId sessions still need a durable identity so a resolution
  // tombstone can defeat a stale snapshot. Hash only normalized, persisted
  // fields in a fixed property order; repeated loads therefore derive the same
  // id without inventing a new UUID on every normalization pass.
  const legacyIdentity = JSON.stringify({
    schemaVersion: "autophysicist-validation-gate-decision-v1",
    gateId: decision.gateId,
    gateLabel: decision.gateLabel,
    recommendedRoute: decision.recommendedRoute,
    continueStage: decision.continueStage,
    summary: decision.summary,
    issues: decision.issues,
    artifactPaths: decision.artifactPaths ?? [],
    automaticRepairRounds: decision.automaticRepairRounds,
    maxAutomaticRepairRounds: decision.maxAutomaticRepairRounds,
    createdAt: decision.createdAt,
  });
  return `validationGateDecision_v1:${createHash("sha256").update(legacyIdentity).digest("hex")}`;
}

function normalizeValidationGateDecision(
  decision: ResearchValidationGateDecision | undefined,
  validationGateIds: readonly ResearchValidationGateId[],
): ResearchValidationGateDecision | undefined {
  if (
    !decision ||
    !validationGateIds.includes(decision.gateId) ||
    typeof decision.recommendedRoute !== "string"
  ) {
    return undefined;
  }

  const normalizedDecision: ResearchValidationGateDecision = {
    ...decision,
    issues: Array.isArray(decision.issues)
      ? decision.issues.map((issue) => String(issue)).filter(Boolean)
      : [],
    artifactPaths: Array.isArray(decision.artifactPaths)
      ? decision.artifactPaths.map((entry) => String(entry)).filter(Boolean)
      : [],
    inlineVerdictJson:
      decision.inlineVerdictJson &&
      typeof decision.inlineVerdictJson === "object" &&
      !Array.isArray(decision.inlineVerdictJson)
        ? JSON.parse(JSON.stringify(decision.inlineVerdictJson)) as Record<string, unknown>
        : undefined,
    automaticRepairRounds: clampValidationGateRepairRounds(decision.automaticRepairRounds),
    maxAutomaticRepairRounds: 1,
  };
  normalizedDecision.decisionId = resolveValidationGateDecisionId(normalizedDecision);
  return normalizedDecision;
}

function normalizeResolvedValidationGateDecisionIds(value: string[] | undefined): string[] {
  return Array.from(new Set(
    (Array.isArray(value) ? value : [])
      .map((decisionId) => String(decisionId).trim())
      .filter(Boolean),
  ));
}
import {
  attachWorkflowNavigatorProjection,
  projectWorkflowNavigator,
} from "./workflowNavigatorProjection.js";
import { normalizeScientificPlainText } from "../utils/documentText.js";
import { syncWorkflowArtifactClassificationManifest } from "./workflowArtifactClassification.js";
import { syncWorkflowArtifactCatalogClassifications } from "./workflowArtifactStore.js";
import {
  normalizeProgramExecutionApprovalReceipts,
  normalizeProgramExecutionApprovalRequest,
} from "./programExecutionApproval.js";
import { requireSafeSessionId, resolveSessionStorageTarget } from "./sessionIdentity.js";
import {
  normalizeCarriedCaveatRecords,
  normalizeStageRerunFailureStageLabelList,
  normalizeStageRerunFailureStageLabels,
  unionStageRerunFailureStageLabels,
} from "./workflow/stageRerunFuse.js";
import { sessionMessagesShareIdempotencyScope } from "./workflowMessageMetadata.js";

const APP_ROOT = path.resolve(process.cwd(), "..");
const DATA_ROOT = path.join(APP_ROOT, "app-data");
const DEFAULT_RESEARCH_WORKSPACE = path.join(APP_ROOT, "research-workspace");
const SESSIONS_DIR = path.join(DATA_ROOT, "sessions");
const SANDBOXES_DIR = path.join(DATA_ROOT, "sandboxes");
const UPLOADS_DIR = path.join(DATA_ROOT, "uploads");
const SETTINGS_PATH = path.join(DATA_ROOT, "settings.json");
const MODELS_PATH = path.join(APP_ROOT, "data", "models.json");
const MODELS_EXAMPLE_PATH = path.join(APP_ROOT, "data", "models.example.json");
const MODEL_KEY_PATH = path.join(DATA_ROOT, "model-key.bin");
const SETTINGS_EXAMPLE_PATH = path.join(APP_ROOT, "data", "settings.example.json");
const TERMINAL_TIMEOUT_MS = 120_000;
const OUTPUT_LIMIT = 24_000;
const RUNTIME_PROBE_TIMEOUT_MS = 8_000;
const WORKFLOW_STEP_TIMEOUT_SECONDS = Math.ceil(
  resolveWorkflowTimeoutConfigFromEnv(process.env).workflowStepMs / 1000,
);
const PROGRAM_RUN_DEFAULT_TIMEOUT_SECONDS = 7_200;
const DOCUMENT_EXCERPT_LIMIT = 8_000;
const DOCUMENT_CHUNK_LIMIT = 12_000;
const MODEL_KEY_VERSION = "enc-v1";
const MODEL_KEY_BYTES = 32;
const MAX_PERSISTED_ACTIVITY_ENTRIES = 250;
const MAX_PERSISTED_SESSION_MESSAGES = 800;
const MAX_PERSISTED_TEXT_CHARS = 4_000;
const JSON_WRITE_RETRY_DELAYS_MS = [0, 25, 75, 150, 300, 600];
const RETRYABLE_JSON_WRITE_ERROR_CODES = new Set(["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]);
const REPAIR_STATUS_RANK: Record<ResearchRepairPacket["status"], number> = {
  active: 1,
  receipt_recorded: 2,
  superseded: 3,
  closed: 4,
};
const jsonWriteQueue = new Map<string, Promise<void>>();
const sessionMutationQueue = new Map<string, Promise<void>>();
const sessionMutationContext = new AsyncLocalStorage<Set<string>>();

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isRetryableJsonWriteError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const code = "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  return RETRYABLE_JSON_WRITE_ERROR_CODES.has(code);
}

function trimTrailingText(value: string | undefined, maxChars = MAX_PERSISTED_TEXT_CHARS): string | undefined {
  if (typeof value !== "string") {
    return value;
  }

  if (value.length <= maxChars) {
    return value;
  }

  return `...${value.slice(-(maxChars - 3))}`;
}

function compactWorkflowForPersistence(workflow: ResearchWorkflowState): ResearchWorkflowState {
  return {
    ...workflow,
    // Feedback and issue histories can carry API-authored corrections and repair
    // evidence. Preserve them completely; UI/chat compaction must not erase a
    // scientific instruction that a later stage still needs.
    literatureSurveyNotes: [...(workflow.literatureSurveyNotes ?? [])],
    planUserFeedbackNotes: [...(workflow.planUserFeedbackNotes ?? [])],
    derivationUserFeedbackNotes: [...(workflow.derivationUserFeedbackNotes ?? [])],
    dataUserFeedbackNotes: [...(workflow.dataUserFeedbackNotes ?? [])],
    programPlanUserFeedbackNotes: [...(workflow.programPlanUserFeedbackNotes ?? [])],
    programUserFeedbackNotes: [...(workflow.programUserFeedbackNotes ?? [])],
    paperUserFeedbackNotes: [...(workflow.paperUserFeedbackNotes ?? [])],
    programRun: workflow.programRun
      ? {
          ...workflow.programRun,
          latestStdout: trimTrailingText(workflow.programRun.latestStdout),
          latestStderr: trimTrailingText(workflow.programRun.latestStderr),
          // Generated-file paths are the execution evidence index. Keep the complete list;
          // truncating it made the persisted run disagree with the on-disk manifest and could
          // hide load-bearing tables or figures from Computation Review.
          generatedFiles: [...new Set(workflow.programRun.generatedFiles ?? [])],
          issues: [...(workflow.programRun.issues ?? [])],
        }
      : undefined,
    paperRun: workflow.paperRun
      ? {
          ...workflow.paperRun,
          issues: [...(workflow.paperRun.issues ?? [])],
        }
      : undefined,
    generationRun: workflow.generationRun
      ? {
          ...workflow.generationRun,
          issues: [...(workflow.generationRun.issues ?? [])],
        }
      : undefined,
  };
}

function getProgressMessageHeading(content: string): string | null {
  const heading =
    content.trim().match(/^###\s+([^\r\n]+)/)?.[1]?.trim() ||
    content.trim().match(/^\\(?:section|subsection|subsubsection)\*?\{([^{}]+)\}/)?.[1]?.trim();
  if (!heading) {
    return null;
  }

  if (
    /^(Literature Survey|Idea Generation|Plan Generation|Derivation Generation|Data Extraction|Program Generation|Program Revision|Program Validation Running|Paper Drafting|Paper Revision|Paper Check)\b/i.test(
      heading,
    )
  ) {
    return heading.toLowerCase();
  }

  return null;
}

async function readJsonFile<T>(filePath: string): Promise<T> {
  const backupPath = `${filePath}.bak`;
  let primaryError: unknown;

  try {
    const raw = await readFile(filePath, "utf8");
    return parseJsonFileText<T>(raw);
  } catch (error) {
    primaryError = error;
  }

  try {
    const backupRaw = await readFile(backupPath, "utf8");
    return parseJsonFileText<T>(backupRaw);
  } catch {
    throw primaryError;
  }
}

function parseJsonFileText<T>(raw: string): T {
  const normalized = raw.replace(/^\uFEFF/, "");
  try {
    return JSON.parse(normalized) as T;
  } catch (error) {
    const repaired = repairBareJsonBackslashEscapes(normalized);
    if (repaired === normalized) {
      throw error;
    }
    return JSON.parse(repaired) as T;
  }
}

function repairBareJsonBackslashEscapes(raw: string): string {
  const validJsonEscapes = new Set(['"', "\\", "/", "b", "f", "n", "r", "t", "u"]);
  let repaired = "";
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char !== "\\") {
      repaired += char;
      continue;
    }

    const previous = index > 0 ? raw[index - 1] : "";
    const next = index + 1 < raw.length ? raw[index + 1] : "";
    if (previous !== "\\" && !validJsonEscapes.has(next)) {
      repaired += "\\\\";
      continue;
    }
    repaired += char;
  }
  return repaired;
}

async function writeJsonFileUnsafe(filePath: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${randomUUID()}`;
  const backupPath = `${filePath}.bak`;
  const serialized = JSON.stringify(data, null, 2);
  await writeFile(tempPath, serialized, "utf8");

  let lastError: unknown;
  for (let attempt = 0; attempt < JSON_WRITE_RETRY_DELAYS_MS.length; attempt += 1) {
    const waitMs = JSON_WRITE_RETRY_DELAYS_MS[attempt];
    if (waitMs > 0) {
      await delay(waitMs);
    }

    try {
      await rename(tempPath, filePath);
      await writeFile(backupPath, serialized, "utf8").catch(() => undefined);
      return;
    } catch (error) {
      lastError = error;
      if (!isRetryableJsonWriteError(error)) {
        break;
      }

      if (attempt >= 2) {
        try {
          await rm(filePath, { force: true });
          await rename(tempPath, filePath);
          await writeFile(backupPath, serialized, "utf8").catch(() => undefined);
          return;
        } catch (renameAfterDeleteError) {
          lastError = renameAfterDeleteError;
          if (!isRetryableJsonWriteError(renameAfterDeleteError)) {
            break;
          }
        }
      }
    }
  }

  await rm(tempPath, { force: true }).catch(() => undefined);
  throw lastError;
}

async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  const queuedWrite = jsonWriteQueue.get(filePath) ?? Promise.resolve();
  const nextWrite = queuedWrite
    .catch(() => undefined)
    .then(() => writeJsonFileUnsafe(filePath, data));

  jsonWriteQueue.set(filePath, nextWrite);

  try {
    await nextWrite;
  } finally {
    if (jsonWriteQueue.get(filePath) === nextWrite) {
      jsonWriteQueue.delete(filePath);
    }
  }
}

async function runQueuedSessionMutation<T>(sessionId: string, worker: () => Promise<T>): Promise<T> {
  const filePath = sessionPath(sessionId);
  const activeMutations = sessionMutationContext.getStore();
  if (activeMutations?.has(filePath)) {
    return worker();
  }

  const queuedMutation = sessionMutationQueue.get(filePath) ?? Promise.resolve();
  let result!: T;
  const nextMutation = queuedMutation
    .catch(() => undefined)
    .then(async () => {
      const nestedMutations = new Set(activeMutations ?? []);
      nestedMutations.add(filePath);
      result = await sessionMutationContext.run(nestedMutations, worker);
    });

  sessionMutationQueue.set(filePath, nextMutation);

  try {
    await nextMutation;
    return result;
  } finally {
    if (sessionMutationQueue.get(filePath) === nextMutation) {
      sessionMutationQueue.delete(filePath);
    }
  }
}

async function readOptionalText(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

function sessionPath(sessionId: string): string {
  assertLegacySessionId(sessionId);
  return resolveSessionStorageTarget(SESSIONS_DIR, sessionId, ".json");
}

function normalizePendingWriteProposal(proposal: PendingWriteProposal): PendingWriteProposal {
  return {
    ...proposal,
    existingContent: proposal.existingContent,
    fileExisted: proposal.fileExisted ?? typeof proposal.existingContent === "string",
  };
}

function normalizeAgentRun(agent: IsolatedCodingAgentRun): IsolatedCodingAgentRun {
  agent.messages ??= [];
  agent.pendingWrites ??= [];
  agent.pendingCommands ??= [];
  agent.activity ??= [];
  agent.pendingWrites = agent.pendingWrites.map((proposal) => normalizePendingWriteProposal(proposal));
  return agent;
}

function compactSessionForPersistence(session: ResearchSession): ResearchSession {
  return {
    ...session,
    messages: session.messages.slice(-MAX_PERSISTED_SESSION_MESSAGES),
    pendingWrites: session.pendingWrites.filter((proposal) => proposal.status === "pending"),
    pendingCommands: session.pendingCommands.filter((proposal) => proposal.status === "pending"),
    activity: session.activity.slice(0, MAX_PERSISTED_ACTIVITY_ENTRIES),
    workflow: compactWorkflowForPersistence(session.workflow),
  };
}

function sessionNeedsPersistenceCompaction(session: ResearchSession): boolean {
  if (session.messages.length > MAX_PERSISTED_SESSION_MESSAGES) {
    return true;
  }

  if (session.activity.length > MAX_PERSISTED_ACTIVITY_ENTRIES) {
    return true;
  }

  if (session.pendingWrites.some((proposal) => proposal.status !== "pending")) {
    return true;
  }

  if (session.pendingCommands.some((proposal) => proposal.status !== "pending")) {
    return true;
  }

  const programRun = session.workflow.programRun;

  return (
    (programRun?.latestStdout?.length ?? 0) > MAX_PERSISTED_TEXT_CHARS ||
    (programRun?.latestStderr?.length ?? 0) > MAX_PERSISTED_TEXT_CHARS
  );
}

const WORKFLOW_STAGE_ORDER: ResearchWorkflowStage[] = [...WORKFLOW_DEFINITION.runtimeStageOrder];

function getWorkflowStageRank(stage: ResearchWorkflowStage): number {
  const index = WORKFLOW_STAGE_ORDER.indexOf(stage);
  return index >= 0 ? index : 0;
}

function getRunStatusRank(status?: "running" | "completed" | "failed" | "stopped"): number {
  switch (status) {
    case "completed":
      return 3;
    case "running":
      return 2;
    case "failed":
    case "stopped":
      return 1;
    default:
      return 0;
  }
}

function getCheckStatusRank(status?: string): number {
  switch (status) {
    case "execution_complete":
    case "research_pass":
      return 5;
    case "passed":
    case "blocked_missing_data":
    case "blocked_data_readiness":
      return 4;
    case "running":
      return 2;
    case "failed":
      return 1;
    default:
      return 0;
  }
}

function compareNumber(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  return left > right ? 1 : -1;
}

function getIsoTimestampMs(value?: string): number {
  const parsed = Date.parse(value ?? "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function getRunFreshnessTimestamp(run?: {
  startedAt?: string;
  updatedAt?: string;
  finishedAt?: string;
  lastProgressAt?: string;
}): number {
  return Math.max(
    getIsoTimestampMs(run?.startedAt),
    getIsoTimestampMs(run?.updatedAt),
    getIsoTimestampMs(run?.finishedAt),
    getIsoTimestampMs(run?.lastProgressAt),
  );
}

function getCheckFreshnessTimestamp(check?: { checkedAt?: string }): number {
  return getIsoTimestampMs(check?.checkedAt);
}

function shouldProtectLatestFreshWorkflowRuntime(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): boolean {
  if (compareWorkflowProgressForPersistence(incomingWorkflow, latestWorkflow) > 0) {
    return false;
  }

  const latestGenerationFreshness = getRunFreshnessTimestamp(latestWorkflow.generationRun);
  const incomingGenerationFreshness = getRunFreshnessTimestamp(incomingWorkflow.generationRun);
  if (
    latestGenerationFreshness > incomingGenerationFreshness &&
    getRunStatusRank(latestWorkflow.generationRun?.status) >= getRunStatusRank(incomingWorkflow.generationRun?.status)
  ) {
    return true;
  }

  const latestProgramRunFreshness = getRunFreshnessTimestamp(latestWorkflow.programRun);
  const incomingProgramRunFreshness = getRunFreshnessTimestamp(incomingWorkflow.programRun);
  if (
    latestProgramRunFreshness > incomingProgramRunFreshness &&
    getRunStatusRank(latestWorkflow.programRun?.status) >= getRunStatusRank(incomingWorkflow.programRun?.status)
  ) {
    return true;
  }

  const latestPaperRunFreshness = getRunFreshnessTimestamp(latestWorkflow.paperRun);
  const incomingPaperRunFreshness = getRunFreshnessTimestamp(incomingWorkflow.paperRun);
  if (
    latestPaperRunFreshness > incomingPaperRunFreshness &&
    getRunStatusRank(latestWorkflow.paperRun?.status) >= getRunStatusRank(incomingWorkflow.paperRun?.status)
  ) {
    return true;
  }

  const latestProgramCheckFreshness = getCheckFreshnessTimestamp(latestWorkflow.programCheck);
  const incomingProgramCheckFreshness = getCheckFreshnessTimestamp(incomingWorkflow.programCheck);
  if (
    latestProgramCheckFreshness > incomingProgramCheckFreshness &&
    getCheckStatusRank(latestWorkflow.programCheck?.status) >= getCheckStatusRank(incomingWorkflow.programCheck?.status)
  ) {
    return true;
  }

  const latestPaperCheckFreshness = getCheckFreshnessTimestamp(latestWorkflow.paperCheck);
  const incomingPaperCheckFreshness = getCheckFreshnessTimestamp(incomingWorkflow.paperCheck);
  if (
    latestPaperCheckFreshness > incomingPaperCheckFreshness &&
    getCheckStatusRank(latestWorkflow.paperCheck?.status) >= getCheckStatusRank(incomingWorkflow.paperCheck?.status)
  ) {
    return true;
  }

  return false;
}

function shouldPreferIncomingWorkflowOverStalePaperCheck(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): boolean {
  const latestPaperCheckFailed = latestWorkflow.paperCheck?.status === "failed";
  const incomingPaperCheckPending = !incomingWorkflow.paperCheck;
  const incomingPaperRunStatus = incomingWorkflow.paperRun?.status;
  const incomingPaperRunIsLive =
    incomingPaperRunStatus === "running" || incomingPaperRunStatus === "completed";

  if (!latestPaperCheckFailed || !incomingPaperCheckPending || !incomingPaperRunIsLive) {
    return false;
  }

  const latestRunFreshness = getRunFreshnessTimestamp(latestWorkflow.paperRun);
  const incomingRunFreshness = getRunFreshnessTimestamp(incomingWorkflow.paperRun);
  const incomingRunId = incomingWorkflow.paperRun?.id;
  const latestRunId = latestWorkflow.paperRun?.id;

  if (incomingRunId && latestRunId && incomingRunId !== latestRunId) {
    return true;
  }

  return incomingRunFreshness >= latestRunFreshness;
}

function shouldPreferIncomingWorkflowOverStaleGenerationRun(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): boolean {
  const latestStatus = latestWorkflow.generationRun?.status;
  const incomingStatus = incomingWorkflow.generationRun?.status;
  const latestIsTerminal = latestStatus === "failed" || latestStatus === "stopped";
  const incomingIsActiveOrCompleted = incomingStatus === "running" || incomingStatus === "completed";

  if (!latestIsTerminal || !incomingIsActiveOrCompleted) {
    return false;
  }

  const latestRunId = latestWorkflow.generationRun?.id;
  const incomingRunId = incomingWorkflow.generationRun?.id;
  if (incomingRunId && latestRunId && incomingRunId !== latestRunId) {
    return true;
  }

  const latestRunFreshness = getRunFreshnessTimestamp(latestWorkflow.generationRun);
  const incomingRunFreshness = getRunFreshnessTimestamp(incomingWorkflow.generationRun);
  return incomingRunFreshness >= latestRunFreshness;
}

export function compareWorkflowProgressForPersistence(
  left: ResearchWorkflowState,
  right: ResearchWorkflowState,
): number {
  const comparisons = [
    compareNumber(getWorkflowStageRank(left.stage), getWorkflowStageRank(right.stage)),
    compareNumber(getCheckStatusRank(left.exportGate?.status), getCheckStatusRank(right.exportGate?.status)),
    compareNumber(left.exportArtifact?.status === "pdf_generated" ? 1 : 0, right.exportArtifact?.status === "pdf_generated" ? 1 : 0),
    compareNumber(getCheckStatusRank(left.paperCheck?.status), getCheckStatusRank(right.paperCheck?.status)),
    compareNumber(getRunStatusRank(left.paperRun?.status), getRunStatusRank(right.paperRun?.status)),
    compareNumber(getCheckStatusRank(left.programCheck?.status), getCheckStatusRank(right.programCheck?.status)),
    compareNumber(getRunStatusRank(left.programRun?.status), getRunStatusRank(right.programRun?.status)),
    compareNumber(getRunStatusRank(left.generationRun?.status), getRunStatusRank(right.generationRun?.status)),
    compareNumber(getWorkflowArtifactPointerCount(left), getWorkflowArtifactPointerCount(right)),
    compareNumber(getWorkflowGeneratedDataEntryCount(left), getWorkflowGeneratedDataEntryCount(right)),
    compareNumber(left.papers.length, right.papers.length),
    compareNumber(left.programs.length, right.programs.length),
    compareNumber(left.programPlans.length, right.programPlans.length),
    compareNumber(left.dataArtifacts.length, right.dataArtifacts.length),
    compareNumber(left.derivations.length, right.derivations.length),
    compareNumber(left.plans.length, right.plans.length),
    compareNumber(left.ideas.length, right.ideas.length),
    compareNumber(left.literatureSurveyRound ?? 0, right.literatureSurveyRound ?? 0),
    compareNumber((left.literatureBibEntries ?? []).length, (right.literatureBibEntries ?? []).length),
    compareNumber(left.literatureCitationPlan.length, right.literatureCitationPlan.length),
    compareNumber(left.literatureReferences.length, right.literatureReferences.length),
  ];

  for (const comparison of comparisons) {
    if (comparison !== 0) {
      return comparison;
    }
  }

  return 0;
}

function getWorkflowArtifactPointerCount(workflow: ResearchWorkflowState): number {
  const record = workflow as unknown as Record<string, unknown>;
  let count = 0;
  for (const [key, value] of Object.entries(record)) {
    if (!/(?:Path|Paths)$/.test(key)) {
      continue;
    }
    if (typeof value === "string" && value.trim()) {
      count += 1;
    } else if (Array.isArray(value)) {
      count += value.filter((entry) => typeof entry === "string" && entry.trim()).length;
    }
  }

  const exportArtifact = workflow.exportArtifact;
  if (exportArtifact?.pdfPath) {
    count += 1;
  }
  if (exportArtifact?.texPath) {
    count += 1;
  }
  if (exportArtifact?.bibPath) {
    count += 1;
  }
  return count;
}

function getWorkflowGeneratedDataEntryCount(workflow: ResearchWorkflowState): number {
  return (workflow.dataArtifacts ?? []).reduce((total, artifact) => {
    return total + (artifact.generatedDataEntries?.length ?? 0) + (artifact.generatedDataFiles?.length ?? 0);
  }, 0);
}

function mergeItemsById<T extends { id: string; createdAt?: string }>(
  latestItems: T[],
  incomingItems: T[],
  order: "asc" | "desc",
): T[] {
  const byId = new Map<string, T>();
  for (const item of latestItems) {
    byId.set(item.id, item);
  }
  for (const item of incomingItems) {
    byId.set(item.id, item);
  }

  return [...byId.values()].sort((left, right) => {
    const leftTime = Date.parse(left.createdAt ?? "") || 0;
    const rightTime = Date.parse(right.createdAt ?? "") || 0;
    return order === "asc" ? leftTime - rightTime : rightTime - leftTime;
  });
}

function mergePendingProposalsById<T extends { id: string; createdAt: string }>(latestItems: T[], incomingItems: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of latestItems) {
    byId.set(item.id, item);
  }
  for (const item of incomingItems) {
    byId.set(item.id, item);
  }

  return [...byId.values()].sort((left, right) => {
    const leftTime = Date.parse(left.createdAt) || 0;
    const rightTime = Date.parse(right.createdAt) || 0;
    return rightTime - leftTime;
  });
}

function shouldProtectLatestWorkflow(
  latestSession: ResearchSession,
  incomingSession: ResearchSession,
  previousIncomingUpdatedAt: string,
): boolean {
  const latestWorkflowRevision = Math.max(0, Number(latestSession.workflowRevision ?? 0) || 0);
  const incomingWorkflowRevision = Math.max(0, Number(incomingSession.workflowRevision ?? 0) || 0);
  if (latestWorkflowRevision < incomingWorkflowRevision) {
    return false;
  }
  const revisionProvesLatestIsNewer = latestWorkflowRevision > incomingWorkflowRevision;
  const latestUpdatedAtMs = Date.parse(latestSession.updatedAt || "");
  const previousIncomingUpdatedAtMs = Date.parse(previousIncomingUpdatedAt || "");
  if (
    !revisionProvesLatestIsNewer &&
    (!Number.isFinite(latestUpdatedAtMs) || !Number.isFinite(previousIncomingUpdatedAtMs))
  ) {
    return false;
  }

  if (!revisionProvesLatestIsNewer && latestUpdatedAtMs <= previousIncomingUpdatedAtMs) {
    return false;
  }

  // A newer Target authority, an already-resolved exhausted decision, or a
  // newly opened/receipt-recorded repair transaction outranks linear stage
  // progress. In particular, an old Final Report snapshot must not overwrite a
  // newer Target acceptance or a deliberate repair jump back to idea_selected.
  if (
    latestWorkflowCarriesAuthorityBoundaryOverIncoming(
      latestSession.workflow,
      incomingSession.workflow,
    )
  ) {
    return true;
  }

  if (shouldPreferIncomingWorkflowOverStalePaperCheck(latestSession.workflow, incomingSession.workflow)) {
    return false;
  }

  if (shouldPreferIncomingWorkflowOverStaleGenerationRun(latestSession.workflow, incomingSession.workflow)) {
    return false;
  }

  if (shouldProtectLatestFreshWorkflowRuntime(latestSession.workflow, incomingSession.workflow)) {
    return true;
  }

  return compareWorkflowProgressForPersistence(latestSession.workflow, incomingSession.workflow) > 0;
}

function getLatestAutoResearchIntent(
  session: ResearchSession,
): { enabled: boolean; timestampMs: number } | null {
  const activities = Array.isArray(session.activity) ? session.activity : [];
  let latestIntent: { enabled: boolean; timestampMs: number } | null = null;

  for (const activity of activities) {
    if (activity.kind !== "session" || typeof activity.summary !== "string") {
      continue;
    }

    let enabled: boolean | null = null;
    if (activity.summary.startsWith("Auto research enabled.")) {
      enabled = true;
    } else if (activity.summary.startsWith("Auto research disabled.")) {
      enabled = false;
    }

    if (enabled === null) {
      continue;
    }

    const timestampMs = Date.parse(activity.createdAt || "");
    if (!Number.isFinite(timestampMs)) {
      continue;
    }

    if (!latestIntent || timestampMs > latestIntent.timestampMs) {
      latestIntent = { enabled, timestampMs };
    }
  }

  return latestIntent;
}

export function resolveAutoResearchEnabledForPersistence(
  latestSession: ResearchSession,
  incomingSession: ResearchSession,
  previousIncomingUpdatedAt: string,
): boolean {
  const latestUpdatedAtMs = Date.parse(latestSession.updatedAt || "");
  const previousIncomingUpdatedAtMs = Date.parse(previousIncomingUpdatedAt || "");
  const latestIsNewer =
    Number.isFinite(latestUpdatedAtMs) &&
    Number.isFinite(previousIncomingUpdatedAtMs) &&
    latestUpdatedAtMs > previousIncomingUpdatedAtMs;
  if (!latestIsNewer) {
    // The caller started from the latest persisted snapshot, so a changed boolean is
    // an intentional transition even when the caller did not append an activity entry.
    return Boolean(incomingSession.autoResearchEnabled);
  }

  const latestIntent = getLatestAutoResearchIntent(latestSession);
  const incomingIntent = getLatestAutoResearchIntent(incomingSession);
  if (incomingIntent && (!latestIntent || incomingIntent.timestampMs > latestIntent.timestampMs)) {
    return incomingIntent.enabled;
  }

  // A fresher persisted session wins over a stale background writer. This preserves
  // both user pause and user resume actions instead of making either boolean sticky.
  return Boolean(latestSession.autoResearchEnabled);
}

function getLatestAuthorMetadataIntent(session: ResearchSession): { timestampMs: number } | null {
  const activities = Array.isArray(session.activity) ? session.activity : [];
  let latestIntent: { timestampMs: number } | null = null;

  for (const activity of activities) {
    if (
      activity.kind !== "session" ||
      typeof activity.summary !== "string" ||
      !activity.summary.startsWith("Author metadata updated for ")
    ) {
      continue;
    }

    const timestampMs = Date.parse(activity.createdAt || "");
    if (!Number.isFinite(timestampMs)) {
      continue;
    }

    if (!latestIntent || timestampMs > latestIntent.timestampMs) {
      latestIntent = { timestampMs };
    }
  }

  return latestIntent;
}

function workflowRepairLineageStatusRank(
  workflow: ResearchWorkflowState,
  repairId: string,
): number {
  let rank = 0;
  if (workflow.activeRepairPacket?.repairId === repairId) {
    rank = Math.max(rank, REPAIR_STATUS_RANK[workflow.activeRepairPacket.status] ?? 0);
  }
  for (const historyEntry of workflow.repairHistory ?? []) {
    if (historyEntry.repairId === repairId) {
      rank = Math.max(rank, REPAIR_STATUS_RANK[historyEntry.status] ?? 0);
    }
  }
  return rank;
}

function latestWorkflowCarriesAuthorityBoundaryOverIncoming(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): boolean {
  if (!workflowsShareValidationTarget(latestWorkflow, incomingWorkflow)) {
    return true;
  }
  if (!workflowsShareResearchTargetAcceptance(latestWorkflow, incomingWorkflow)) {
    return true;
  }
  if (
    Math.max(0, latestWorkflow.programExecutionEpoch ?? 0) >
    Math.max(0, incomingWorkflow.programExecutionEpoch ?? 0)
  ) {
    return true;
  }

  const latestResolvedDecisionIds = normalizeResolvedValidationGateDecisionIds(
    latestWorkflow.resolvedValidationGateDecisionIds,
  );
  const incomingResolvedDecisionIdSet = new Set(
    normalizeResolvedValidationGateDecisionIds(
      incomingWorkflow.resolvedValidationGateDecisionIds,
    ),
  );
  if (
    latestResolvedDecisionIds.some(
      (decisionId) => !incomingResolvedDecisionIdSet.has(decisionId),
    )
  ) {
    return true;
  }

  const incomingPendingDecision = incomingWorkflow.pendingValidationGateDecision;
  if (incomingPendingDecision) {
    const incomingDecisionId = resolveValidationGateDecisionId(incomingPendingDecision);
    if (latestResolvedDecisionIds.includes(incomingDecisionId)) {
      return true;
    }
  }

  const latestRepairIds = new Set(
    (latestWorkflow.repairHistory ?? []).map((entry) => entry.repairId),
  );
  if (latestWorkflow.activeRepairPacket?.repairId) {
    latestRepairIds.add(latestWorkflow.activeRepairPacket.repairId);
  }
  for (const repairId of latestRepairIds) {
    if (
      workflowRepairLineageStatusRank(latestWorkflow, repairId) >
      workflowRepairLineageStatusRank(incomingWorkflow, repairId)
    ) {
      return true;
    }
  }
  return false;
}

function mergeSessionForPersistence(latestSession: ResearchSession, incomingSession: ResearchSession): ResearchSession {
  const preserveLatestWorkflowExactly = latestWorkflowCarriesAuthorityBoundaryOverIncoming(
    latestSession.workflow,
    incomingSession.workflow,
  );
  return {
    ...latestSession,
    ...incomingSession,
    autoResearchEnabled: incomingSession.autoResearchEnabled,
    workflow: preserveLatestWorkflowExactly
      ? { ...latestSession.workflow }
      : mergeProtectedWorkflowForPersistence(latestSession.workflow, incomingSession.workflow),
    documents: latestSession.documents,
    messages: mergeItemsById(latestSession.messages, incomingSession.messages, "asc"),
    pendingWrites: mergePendingProposalsById(latestSession.pendingWrites, incomingSession.pendingWrites),
    pendingCommands: mergePendingProposalsById(latestSession.pendingCommands, incomingSession.pendingCommands),
    isolatedRuns: mergeItemsById(latestSession.isolatedRuns, incomingSession.isolatedRuns, "desc"),
    activity: mergeItemsById(latestSession.activity, incomingSession.activity, "desc"),
  };
}

function workflowValueIsPresent(value: unknown): boolean {
  if (typeof value === "string") {
    return Boolean(value.trim());
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return value !== undefined && value !== null;
}

function carriesAuthoritativeDataIntakeResumeBoundary(
  workflow: ResearchWorkflowState,
): boolean {
  const validation = workflow.dataIntakeValidation;
  return Boolean(
    workflow.generationRun?.kind === "data_intake_validation" &&
    workflow.generationRun.status === "completed" &&
    validation &&
    validation.authorityChangeImpact &&
    validation.authorityChangeImpact !== "not_applicable" &&
    validation.authorityChangeImpact !== "unresolved" &&
    (validation.recommendedResumeStage === "derivation_plan" ||
      validation.recommendedResumeStage === "program_data_preparation"),
  );
}

function carriesCompletedProgramDataPreparationBoundary(
  workflow: ResearchWorkflowState,
): boolean {
  return Boolean(
    workflow.stage === "program_data_preparation" &&
    workflow.programDataPreparationJsonPath &&
    workflow.programDataBindingManifestPath &&
    !workflow.generationRun,
  );
}

export function mergeProtectedWorkflowForPersistence(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): ResearchWorkflowState {
  // Program Data Preparation completion is an explicit forward transaction:
  // the API artifact and binding manifest have been saved, stale code state has
  // been cleared, and the next user action must enter Program Execution. A
  // progress save made while the long API call was running can otherwise keep
  // the older Data Intake resume pointer and make `continue` repeat preparation.
  if (carriesCompletedProgramDataPreparationBoundary(incomingWorkflow)) {
    return { ...incomingWorkflow };
  }

  // An accepted API-authored Data Intake revalidation is an explicit invalidation
  // transaction. The API-selected resume boundary intentionally clears stale
  // downstream artifacts. A receipt or progress save made earlier in the same
  // transaction can otherwise look "newer" and resurrect those paths here.
  // Preserve the complete incoming workflow at this boundary; monotonic repair
  // counters and receipts are reconciled immediately afterward.
  if (carriesAuthoritativeDataIntakeResumeBoundary(incomingWorkflow)) {
    return { ...incomingWorkflow };
  }

  const merged: ResearchWorkflowState = { ...latestWorkflow };
  const latestRecord = merged as unknown as Record<string, unknown>;
  const incomingRecord = incomingWorkflow as unknown as Record<string, unknown>;

  for (const [key, value] of Object.entries(incomingRecord)) {
    if (!/(?:Path|Paths)$/.test(key) || !workflowValueIsPresent(value)) {
      continue;
    }
    if (!workflowValueIsPresent(latestRecord[key])) {
      latestRecord[key] = value;
    }
  }

  if (getWorkflowStageRank(incomingWorkflow.stage) > getWorkflowStageRank(latestWorkflow.stage)) {
    merged.stage = incomingWorkflow.stage;
  }

  if (getWorkflowGeneratedDataEntryCount(incomingWorkflow) > getWorkflowGeneratedDataEntryCount(latestWorkflow)) {
    merged.dataArtifacts = incomingWorkflow.dataArtifacts;
    merged.topDataId = incomingWorkflow.topDataId;
  }

  if ((incomingWorkflow.programPlans ?? []).length > (latestWorkflow.programPlans ?? []).length) {
    merged.programPlans = incomingWorkflow.programPlans;
    merged.topProgramPlanId = incomingWorkflow.topProgramPlanId;
  }
  if ((incomingWorkflow.programs ?? []).length > (latestWorkflow.programs ?? []).length) {
    merged.programs = incomingWorkflow.programs;
    merged.topProgramId = incomingWorkflow.topProgramId;
  }
  if ((incomingWorkflow.papers ?? []).length > (latestWorkflow.papers ?? []).length) {
    merged.papers = incomingWorkflow.papers;
    merged.topPaperId = incomingWorkflow.topPaperId;
  }

  return merged;
}

function shouldRespectProgramRevisionCounterReset(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): boolean {
  const latestCount = latestWorkflow.programRevisionCount ?? 0;
  const incomingCount = incomingWorkflow.programRevisionCount ?? 0;
  if (incomingCount >= latestCount) {
    return false;
  }

  const incomingClearedProgramState =
    !incomingWorkflow.topProgramId &&
    !(incomingWorkflow.programs ?? []).length &&
    !incomingWorkflow.programRun &&
    !incomingWorkflow.programCheck;
  const planChanged = Boolean(
    latestWorkflow.topProgramPlanId &&
      incomingWorkflow.topProgramPlanId &&
      latestWorkflow.topProgramPlanId !== incomingWorkflow.topProgramPlanId,
  );
  const startingFreshProgramRun =
    incomingWorkflow.generationRun?.kind === "program" &&
    incomingWorkflow.generationRun.status === "running" &&
    incomingClearedProgramState;
  const explicitFeedbackReset =
    incomingClearedProgramState &&
    incomingWorkflow.programFeedbackState === "undecided" &&
    !(incomingWorkflow.programUserFeedbackNotes ?? []).length;

  return planChanged || startingFreshProgramRun || explicitFeedbackReset;
}

function shouldRespectPlanRevisionCounterReset(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): boolean {
  const latestCount = latestWorkflow.planRevisionCount ?? 0;
  const incomingCount = incomingWorkflow.planRevisionCount ?? 0;
  if (incomingCount >= latestCount) {
    return false;
  }

  const incomingClearedPlanState =
    !incomingWorkflow.topPlanIds?.length &&
    !incomingWorkflow.selectedPlanId &&
    !(incomingWorkflow.plans ?? []).length &&
    !incomingWorkflow.topDerivationId &&
    !(incomingWorkflow.derivations ?? []).length;
  const planningBoundaryKind = incomingWorkflow.generationRun?.kind;
  const completedPlanningBoundary =
    incomingWorkflow.generationRun?.status === "completed" &&
    (planningBoundaryKind === "research_target_contract" || planningBoundaryKind === "data_intake_validation");

  // Research Contract and accepted Data Intake Validation deliberately start a new
  // target-scoped planning budget. Persistence normally keeps counters monotonic to protect
  // concurrent writes, but preserving an older target's count here would block the first plan
  // for the new target. This is workflow bookkeeping only; it does not inspect scientific prose.
  return incomingClearedPlanState && completedPlanningBoundary;
}

function shouldRespectLiteratureSurveyAbortCounterReset(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): boolean {
  const latestCount = latestWorkflow.literatureSurveyAbortCount ?? 0;
  const incomingCount = incomingWorkflow.literatureSurveyAbortCount ?? 0;
  if (incomingCount >= latestCount) {
    return false;
  }

  // Only the two events that legitimately re-arm the fuse may lower it: an explicit
  // survey-budget restart (every reset site also sets literatureSurveyRound = 0 - the
  // fresh literature kickoff after topic confirmation, the paper-style entry, and the
  // forced-forward junction clears, which are saved while the failed epoch's round is
  // still 0), or an accepted survey artifact. The operator rerun is deliberately NOT a
  // reset site: rerunning never resets a counter, so it restarts the round budget but
  // carries the abort count forward. Bookkeeping only; no scientific content is inspected.
  const restartedSurveyBudget = (incomingWorkflow.literatureSurveyRound ?? 0) === 0;
  const acceptedSurveyArtifact =
    Boolean(incomingWorkflow.literatureSurveyPdfPath) &&
    incomingWorkflow.generationRun?.kind === "literature" &&
    incomingWorkflow.generationRun.status === "completed";
  return restartedSurveyBudget || acceptedSurveyArtifact;
}

/**
 * Target-scoped persistence state may merge only when both snapshots carry the
 * same scientific-target authority. Once either side has the canonical active
 * signature, a legacy fallback key on the other side is not sufficient proof
 * of identity. Before Target Definition exists, the legacy validation key keeps
 * old sessions backward compatible (including the shared empty pre-target key).
 */
export function workflowsShareValidationTarget(
  leftWorkflow: ResearchWorkflowState,
  rightWorkflow: ResearchWorkflowState,
): boolean {
  const leftActiveSignature = leftWorkflow.activeResearchTargetSignature?.trim() ?? "";
  const rightActiveSignature = rightWorkflow.activeResearchTargetSignature?.trim() ?? "";
  if (leftActiveSignature || rightActiveSignature) {
    return Boolean(
      leftActiveSignature &&
      rightActiveSignature &&
      leftActiveSignature === rightActiveSignature
    );
  }
  return (leftWorkflow.validationGateTargetSignature?.trim() ?? "") ===
    (rightWorkflow.validationGateTargetSignature?.trim() ?? "");
}

function workflowsShareResearchTargetAcceptance(
  leftWorkflow: ResearchWorkflowState,
  rightWorkflow: ResearchWorkflowState,
): boolean {
  const leftAcceptanceId = leftWorkflow.researchTargetAcceptanceId?.trim() ?? "";
  const rightAcceptanceId = rightWorkflow.researchTargetAcceptanceId?.trim() ?? "";
  if (leftAcceptanceId || rightAcceptanceId) {
    return Boolean(
      leftAcceptanceId &&
      rightAcceptanceId &&
      leftAcceptanceId === rightAcceptanceId
    );
  }
  return true;
}

export function mergeMonotonicWorkflowCounters(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): ResearchWorkflowState {
  const candidateNoveltyClosure = mergeCandidateNoveltyClosures(
    latestWorkflow.candidateNoveltyClosure, incomingWorkflow.candidateNoveltyClosure,
  );
  if (candidateNoveltyClosure?.status === "closed" &&
    latestWorkflow.candidateNoveltyClosure?.status === "closed" &&
    candidateNoveltyClosure.closureId === latestWorkflow.candidateNoveltyClosure.closureId) {
    // A stale scientific writer cannot change the failed board, counters, or
    // stage behind an immutable terminal marker. Only the exact explicit reopen
    // transition (merged above) releases this fence.
    return {
      ...latestWorkflow, candidateNoveltyClosure, stage: "final_report",
      pendingValidationGateDecision: undefined,
    };
  }
  if (latestWorkflow.candidateNoveltyClosure?.status === "reopened" &&
    incomingWorkflow.candidateNoveltyClosure?.status === "closed" &&
    latestWorkflow.candidateNoveltyClosure.closureId === incomingWorkflow.candidateNoveltyClosure.closureId) {
    return { ...latestWorkflow, candidateNoveltyClosure };
  }
  const sameValidationTarget = workflowsShareValidationTarget(
    latestWorkflow,
    incomingWorkflow,
  );
  const sameTargetAcceptance = sameValidationTarget &&
    workflowsShareResearchTargetAcceptance(latestWorkflow, incomingWorkflow);
  const latestSourceJsonRepairRounds = normalizeSourceAuthorityJsonRepairRounds(
    latestWorkflow.sourceAuthorityJsonRepairRounds,
  );
  const incomingSourceJsonRepairRounds = normalizeSourceAuthorityJsonRepairRounds(
    incomingWorkflow.sourceAuthorityJsonRepairRounds,
  );
  const sourceAuthorityJsonRepairRounds = Object.fromEntries(
    SOURCE_AUTHORITY_STAGES.map((stage) => [
      stage,
      Math.max(
        latestSourceJsonRepairRounds[stage] ?? 0,
        incomingSourceJsonRepairRounds[stage] ?? 0,
      ),
    ]),
  ) as Partial<Record<ResearchSourceAuthorityStage, number>>;
  const sourceAuthorityResponseReceipts = normalizeSourceJsonResponseReceiptReferences([
    ...(latestWorkflow.sourceAuthorityResponseReceipts ?? []),
    ...(incomingWorkflow.sourceAuthorityResponseReceipts ?? []),
  ]);
  for (const stage of SOURCE_AUTHORITY_STAGES) {
    const receiptCount = new Set(
      sourceAuthorityResponseReceipts
        .filter((entry) => entry.sourceStage === stage && entry.phase === "json_repair")
        .map((entry) => entry.callId),
    ).size;
    sourceAuthorityJsonRepairRounds[stage] = Math.max(
      sourceAuthorityJsonRepairRounds[stage] ?? 0,
      receiptCount,
    );
  }
  const mergeTargetScopedCounter = (
    latestValue: number | undefined,
    incomingValue: number | undefined,
  ): number => sameValidationTarget
    ? Math.max(latestValue ?? 0, incomingValue ?? 0)
    : incomingValue ?? 0;
  const programExecutionApprovalReceipts = normalizeProgramExecutionApprovalReceipts([
    ...(sameValidationTarget ? latestWorkflow.programExecutionApprovalReceipts ?? [] : []),
    ...(incomingWorkflow.programExecutionApprovalReceipts ?? []),
  ]);
  const programExecutionApprovalRequest = [
    normalizeProgramExecutionApprovalRequest(incomingWorkflow.programExecutionApprovalRequest),
    ...(sameTargetAcceptance
      ? [normalizeProgramExecutionApprovalRequest(latestWorkflow.programExecutionApprovalRequest)]
      : []),
  ]
    .filter((entry) => entry !== undefined)
    .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt))[0];
  const unresolvedProgramExecutionApprovalRequest = programExecutionApprovalRequest &&
    !programExecutionApprovalReceipts.some(
      (receipt) =>
        receipt.programId === programExecutionApprovalRequest.programId &&
        receipt.packageSha256 === programExecutionApprovalRequest.packageSha256,
    )
      ? programExecutionApprovalRequest
      : undefined;
  const repairHistoryById = new Map<string, ResearchRepairHistoryRecord>();
  for (const entry of [...(latestWorkflow.repairHistory ?? []), ...(incomingWorkflow.repairHistory ?? [])]) {
    const existing = repairHistoryById.get(entry.repairId);
    if (
      !existing ||
      REPAIR_STATUS_RANK[entry.status] > REPAIR_STATUS_RANK[existing.status] ||
      (REPAIR_STATUS_RANK[entry.status] === REPAIR_STATUS_RANK[existing.status] &&
        Date.parse(entry.updatedAt || "") >= Date.parse(existing.updatedAt || ""))
    ) {
      repairHistoryById.set(entry.repairId, entry);
    }
  }
  const repairHistory = Array.from(repairHistoryById.values()).sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt),
  );
  const activeRepairCandidates = [
    ...(sameTargetAcceptance ? [{
      packet: latestWorkflow.activeRepairPacket,
      packetPath: latestWorkflow.activeRepairPacketPath,
      receipt: latestWorkflow.activeRepairReceipt,
      receiptPath: latestWorkflow.activeRepairReceiptPath,
    }] : []),
    {
      packet: incomingWorkflow.activeRepairPacket,
      packetPath: incomingWorkflow.activeRepairPacketPath,
      receipt: incomingWorkflow.activeRepairReceipt,
      receiptPath: incomingWorkflow.activeRepairReceiptPath,
    },
  ].filter((entry): entry is {
    packet: ResearchRepairPacket;
    packetPath: string | undefined;
    receipt: ResearchRepairReceipt | undefined;
    receiptPath: string | undefined;
  } => {
    if (!entry.packet) return false;
    const historyStatus = repairHistoryById.get(entry.packet.repairId)?.status ?? entry.packet.status;
    return historyStatus === "active" || historyStatus === "receipt_recorded";
  });
  activeRepairCandidates.sort((left, right) => {
    const creationDelta = right.packet.createdAt.localeCompare(left.packet.createdAt);
    if (creationDelta) return creationDelta;
    const statusDelta = REPAIR_STATUS_RANK[right.packet.status] - REPAIR_STATUS_RANK[left.packet.status];
    return statusDelta || right.packet.updatedAt.localeCompare(left.packet.updatedAt);
  });
  const activeRepair = activeRepairCandidates[0];
  const planRevisionCount = !sameValidationTarget ||
    shouldRespectPlanRevisionCounterReset(latestWorkflow, incomingWorkflow)
    ? incomingWorkflow.planRevisionCount ?? 0
    : Math.max(latestWorkflow.planRevisionCount ?? 0, incomingWorkflow.planRevisionCount ?? 0);
  const programRevisionCount = !sameValidationTarget ||
    shouldRespectProgramRevisionCounterReset(latestWorkflow, incomingWorkflow)
    ? incomingWorkflow.programRevisionCount ?? 0
    : Math.max(latestWorkflow.programRevisionCount ?? 0, incomingWorkflow.programRevisionCount ?? 0);
  const literatureSurveyAbortCount = shouldRespectLiteratureSurveyAbortCounterReset(
    latestWorkflow,
    incomingWorkflow,
  )
    ? incomingWorkflow.literatureSurveyAbortCount ?? 0
    : Math.max(
        latestWorkflow.literatureSurveyAbortCount ?? 0,
        incomingWorkflow.literatureSurveyAbortCount ?? 0,
      );
  const incomingAttemptPlanId = incomingWorkflow.programExecutionPlanId;
  const latestAttemptPlanId = latestWorkflow.programExecutionPlanId;
  const incomingCurrentPlanId = incomingWorkflow.topProgramPlanId;
  const programAttemptPlanChanged = Boolean(
    incomingCurrentPlanId && latestAttemptPlanId && incomingCurrentPlanId !== latestAttemptPlanId,
  );
  // Every legitimate reset of the attempt counter advances the epoch token in the same
  // write, so a higher incoming epoch is the one signal that a lower incoming count is a
  // granted fresh budget rather than a stale snapshot. Without it, a same-plan reset (the
  // Computation Review code_generation routing, the no-artifact recovery grant, an
  // operator rerun) was erased by the monotonic Math.max on the very next save. A stale
  // writer cannot fake this: its epoch is at most the persisted one.
  const latestProgramEpoch = Math.max(0, latestWorkflow.programExecutionEpoch ?? 0);
  const incomingProgramEpoch = Math.max(0, incomingWorkflow.programExecutionEpoch ?? 0);
  const programEpochAdvanced = incomingProgramEpoch > latestProgramEpoch;
  const programExecutionEpoch = Math.max(latestProgramEpoch, incomingProgramEpoch);
  const programExecutionAttemptsTotal = programAttemptPlanChanged || programEpochAdvanced
    ? Math.max(0, incomingWorkflow.programExecutionAttemptsTotal ?? 0)
    : Math.max(
        latestWorkflow.programExecutionAttemptsTotal ?? 0,
        incomingWorkflow.programExecutionAttemptsTotal ?? 0,
      );
  const programExecutionPlanId = programAttemptPlanChanged
    ? incomingAttemptPlanId
    : incomingAttemptPlanId ?? latestAttemptPlanId;
  const validationGateRepairRounds = sameValidationTarget
    ? Object.fromEntries(
        Array.from(
          new Set([
            ...Object.keys(latestWorkflow.validationGateRepairRounds ?? {}),
            ...Object.keys(incomingWorkflow.validationGateRepairRounds ?? {}),
          ]),
        ).map((gateId) => [
          gateId,
          clampValidationGateRepairRounds(Math.max(
            latestWorkflow.validationGateRepairRounds?.[gateId as ResearchValidationGateId] ?? 0,
            incomingWorkflow.validationGateRepairRounds?.[gateId as ResearchValidationGateId] ?? 0,
          )),
        ]),
      )
    : Object.fromEntries(
        Object.entries(incomingWorkflow.validationGateRepairRounds ?? {}).map(([gateId, rounds]) => [
          gateId,
          clampValidationGateRepairRounds(rounds),
        ]),
      );
  // DNC's one opportunity belongs to this research session, including its own
  // upstream idea/Target rebuild. A target-key rotation must not mint a new round.
  const dataNeedRounds = clampValidationGateRepairRounds(Math.max(
    latestWorkflow.validationGateRepairRounds?.data_need_check ?? 0,
    incomingWorkflow.validationGateRepairRounds?.data_need_check ?? 0,
  ));
  if (dataNeedRounds > 0) validationGateRepairRounds.data_need_check = dataNeedRounds;
  const continuedValidationGateIds = sameTargetAcceptance
    ? Array.from(new Set([
        ...(latestWorkflow.continuedValidationGateIds ?? []),
        ...(incomingWorkflow.continuedValidationGateIds ?? []),
      ]))
    : [...(incomingWorkflow.continuedValidationGateIds ?? [])];
  const resolvedValidationGateDecisionIds = sameValidationTarget
    ? normalizeResolvedValidationGateDecisionIds([
        ...(latestWorkflow.resolvedValidationGateDecisionIds ?? []),
        ...(incomingWorkflow.resolvedValidationGateDecisionIds ?? []),
      ])
    : normalizeResolvedValidationGateDecisionIds(
        incomingWorkflow.resolvedValidationGateDecisionIds,
      );
  const resolvedValidationGateDecisionIdSet = new Set(resolvedValidationGateDecisionIds);
  const pendingValidationGateDecisionCandidates = [
    ...(sameTargetAcceptance
      ? [normalizeValidationGateDecision(
          latestWorkflow.pendingValidationGateDecision,
          VALIDATION_GATE_IDS,
        )]
      : []),
    normalizeValidationGateDecision(
      incomingWorkflow.pendingValidationGateDecision,
      VALIDATION_GATE_IDS,
    ),
  ]
    .filter((decision): decision is ResearchValidationGateDecision => Boolean(
      decision?.decisionId && !resolvedValidationGateDecisionIdSet.has(decision.decisionId),
    ))
    .sort((left, right) => {
      const timeDelta = (Date.parse(right.createdAt || "") || 0) -
        (Date.parse(left.createdAt || "") || 0);
      if (timeDelta) return timeDelta;
      return (right.decisionId ?? "").localeCompare(left.decisionId ?? "");
    });
  const stageRerunFuse = sameValidationTarget
    ? mergeStageRerunFuseState(
        latestWorkflow.stageRerunFailures,
        latestWorkflow.stageRerunFuseResetEpochs,
        incomingWorkflow.stageRerunFailures,
        incomingWorkflow.stageRerunFuseResetEpochs,
        latestWorkflow.stageRerunFailureStageLabels,
        incomingWorkflow.stageRerunFailureStageLabels,
      )
    : undefined;
  return {
    ...incomingWorkflow,
    ...(candidateNoveltyClosure?.status === "closed" ? { stage: "final_report" as const } : {}),
    candidateNoveltyClosure,
    pendingValidationGateDecision: candidateNoveltyClosure?.status === "closed"
      ? undefined : pendingValidationGateDecisionCandidates[0],
    resolvedValidationGateDecisionIds,
    programExecutionApprovalRequest: unresolvedProgramExecutionApprovalRequest,
    programExecutionApprovalReceipts,
    activeRepairPacket: activeRepair?.packet,
    activeRepairPacketPath: activeRepair?.packetPath,
    activeRepairReceipt: activeRepair?.receipt,
    activeRepairReceiptPath: activeRepair?.receiptPath,
    repairHistory,
    validationGateRepairRounds,
    sourceAuthorityJsonRepairRounds,
    sourceAuthorityResponseReceipts,
    continuedValidationGateIds,
    topicRevisionCount: Math.max(latestWorkflow.topicRevisionCount ?? 0, incomingWorkflow.topicRevisionCount ?? 0),
    ideaRevisionCount: Math.max(latestWorkflow.ideaRevisionCount ?? 0, incomingWorkflow.ideaRevisionCount ?? 0),
    researchTargetExternalOffRegenerationCount: mergeTargetScopedCounter(
      latestWorkflow.researchTargetExternalOffRegenerationCount,
      incomingWorkflow.researchTargetExternalOffRegenerationCount,
    ),
    planRevisionCount,
    literatureSurveyAbortCount,
    // The id scopes the counter, so it follows whichever side's count won. On a tie a
    // writer that carries no id must not silently clear it: an absent id would make the
    // next junction entry treat the count as belonging to another idea and reset it,
    // which is exactly the disarm this fuse exists to prevent.
    literatureSurveyAbortIdeaId:
      literatureSurveyAbortCount === (incomingWorkflow.literatureSurveyAbortCount ?? 0)
        ? incomingWorkflow.literatureSurveyAbortIdeaId
          ?? latestWorkflow.literatureSurveyAbortIdeaId
        : latestWorkflow.literatureSurveyAbortIdeaId,
    derivationRevisionCount: mergeTargetScopedCounter(
      latestWorkflow.derivationRevisionCount,
      incomingWorkflow.derivationRevisionCount,
    ),
    dataRevisionCount: mergeTargetScopedCounter(
      latestWorkflow.dataRevisionCount,
      incomingWorkflow.dataRevisionCount,
    ),
    dataAutoAcquisitionDowngradeCount: mergeTargetScopedCounter(
      latestWorkflow.dataAutoAcquisitionDowngradeCount,
      incomingWorkflow.dataAutoAcquisitionDowngradeCount,
    ),
    dataIntakeReacquisitionRounds: mergeTargetScopedCounter(
      latestWorkflow.dataIntakeReacquisitionRounds,
      incomingWorkflow.dataIntakeReacquisitionRounds,
    ),
    programRevisionCount,
    // Monotonic only within one API-authored Program Plan. A replacement plan gets a fresh bounded
    // attempt; the independent Computation Review counter still caps outer repair loops.
    programExecutionAttemptsTotal,
    programExecutionPlanId,
    programExecutionEpoch,
    paperRevisionCount: mergeTargetScopedCounter(
      latestWorkflow.paperRevisionCount,
      incomingWorkflow.paperRevisionCount,
    ),
    paperCheckAttemptCount: mergeTargetScopedCounter(
      latestWorkflow.paperCheckAttemptCount,
      incomingWorkflow.paperCheckAttemptCount,
    ),
    targetNoveltyClosureRetries: mergeTargetScopedCounter(
      latestWorkflow.targetNoveltyClosureRetries,
      incomingWorkflow.targetNoveltyClosureRetries,
    ),
    stageRerunFailures: stageRerunFuse
      ? stageRerunFuse.counts
      : { ...(incomingWorkflow.stageRerunFailures ?? {}) },
    stageRerunFuseResetEpochs: stageRerunFuse
      ? stageRerunFuse.epochs
      : { ...(incomingWorkflow.stageRerunFuseResetEpochs ?? {}) },
    stageRerunFailureStageLabels: stageRerunFuse
      ? stageRerunFuse.labels
      : normalizeStageRerunFailureStageLabels(incomingWorkflow.stageRerunFailureStageLabels),
    degradedArtifactRuns: sameValidationTarget
      ? mergeDegradedArtifactRunRecords(latestWorkflow.degradedArtifactRuns, incomingWorkflow.degradedArtifactRuns)
      : incomingWorkflow.degradedArtifactRuns,
    claimEvidenceContractAttempts: mergeTargetScopedCounter(
      latestWorkflow.claimEvidenceContractAttempts,
      incomingWorkflow.claimEvidenceContractAttempts,
    ),
    computationReviewRepairRounds: mergeTargetScopedCounter(
      latestWorkflow.computationReviewRepairRounds,
      incomingWorkflow.computationReviewRepairRounds,
    ),
    claimReconciliationRepairRounds: mergeTargetScopedCounter(
      latestWorkflow.claimReconciliationRepairRounds,
      incomingWorkflow.claimReconciliationRepairRounds,
    ),
    manuscriptDraftBestEffortRounds: mergeTargetScopedCounter(
      latestWorkflow.manuscriptDraftBestEffortRounds,
      incomingWorkflow.manuscriptDraftBestEffortRounds,
    ),
    // Citation-precheck fuse: max-merged within the same validation target so a stale writer
    // cannot re-arm a second precheck revision; a new target takes the incoming (reset) value.
    manuscriptDraftCitationPrecheckRounds: mergeTargetScopedCounter(
      latestWorkflow.manuscriptDraftCitationPrecheckRounds,
      incomingWorkflow.manuscriptDraftCitationPrecheckRounds,
    ),
    manuscriptReviewBestEffortRounds: mergeTargetScopedCounter(
      latestWorkflow.manuscriptReviewBestEffortRounds,
      incomingWorkflow.manuscriptReviewBestEffortRounds,
    ),
    repairRouterBestEffortRounds: mergeTargetScopedCounter(
      latestWorkflow.repairRouterBestEffortRounds,
      incomingWorkflow.repairRouterBestEffortRounds,
    ),
    repairRouterActivationsTotal: mergeTargetScopedCounter(
      latestWorkflow.repairRouterActivationsTotal,
      incomingWorkflow.repairRouterActivationsTotal,
    ),
    journalFitReviewBestEffortRounds: mergeTargetScopedCounter(
      latestWorkflow.journalFitReviewBestEffortRounds,
      incomingWorkflow.journalFitReviewBestEffortRounds,
    ),
    evidenceLedgerBestEffortRounds: mergeTargetScopedCounter(
      latestWorkflow.evidenceLedgerBestEffortRounds,
      incomingWorkflow.evidenceLedgerBestEffortRounds,
    ),
    supplementalComputationRounds: mergeTargetScopedCounter(
      latestWorkflow.supplementalComputationRounds,
      incomingWorkflow.supplementalComputationRounds,
    ),
    journalFitRouteExecutionRounds: mergeTargetScopedCounter(
      latestWorkflow.journalFitRouteExecutionRounds,
      incomingWorkflow.journalFitRouteExecutionRounds,
    ),
  };
}

function createEmptyAuthorProfile(): AuthorProfile {
  return {
    id: randomUUID(),
    name: "",
    affiliation: "",
    address: "",
    email: "",
    orcid: "",
    fund: "",
  };
}

function emptyIdeaScore(): ResearchIdeaDimensionScores {
  return {
    novelty: 0,
    feasibility: 0,
    researchValue: 0,
    total: 0,
  };
}

function emptyPlanScore(): ResearchPlanDimensionScores {
  return {
    feasibility: 0,
    rigor: 0,
    researchValue: 0,
    total: 0,
  };
}

function emptyDerivationScore(): ResearchDerivationDimensionScores {
  return {
    rigor: 0,
    consistency: 0,
    researchValue: 0,
    total: 0,
  };
}

function emptyProgramScore(): ResearchProgramDimensionScores {
  return {
    correctness: 0,
    reproducibility: 0,
    researchValue: 0,
    total: 0,
  };
}

function normalizeNotebookCellSource(source: unknown): string {
  if (Array.isArray(source)) {
    return source.map((entry) => (typeof entry === "string" ? entry : "")).join("");
  }
  return typeof source === "string" ? source : "";
}

function normalizeAsciiProgramCode(value: string): string {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .trim();
}

function extractEmbeddedProgramCode(rawSource: string): string {
  const trimmed = rawSource.trim();
  if (!trimmed) {
    return "";
  }
  return extractEmbeddedProgramCodeRecursive(trimmed, 0);
}

function stringifyProgramArtifactContent(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value === "object") {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return "";
    }
  }
  return "";
}

function decodeLooseJsonStringFragment(fragment: string): string {
  if (!fragment.trim()) {
    return "";
  }
  try {
    return JSON.parse(`"${fragment}"`);
  } catch {
    return fragment
      .replace(/\\r\\n(?![a-z])/g, "\n")
      .replace(/\\n(?![a-z])/g, "\n")
      .replace(/\\t(?![a-z])/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function looksLikeStandalonePythonSourceForStorage(content: string): boolean {
  const normalized = content.trim();
  if (
    !normalized ||
    looksLikeStructuredProgramPayload(normalized) ||
    looksLikeSerializedProgramEnvelope(normalized)
  ) {
    return false;
  }
  return (
    /(?:^|\n)\s*import\s+\w+/m.test(normalized) ||
    /(?:^|\n)\s*from\s+\w+\s+import\s+/m.test(normalized) ||
    /(?:^|\n)\s*def\s+\w+\s*\(/m.test(normalized) ||
    /(?:^|\n)\s*if __name__ == ['"]__main__['"]:/m.test(normalized)
  );
}

function extractEmbeddedProgramCodeRecursive(rawSource: string, depth: number): string {
  const trimmed = rawSource.trim();
  if (!trimmed || depth > 3) {
    return "";
  }
  // GUARD (loop-audit fix): standalone Python source is not an envelope; the regex
  // fallbacks below would otherwise match manifest-writing string literals inside a
  // valid program and replace the whole file with a quoted fragment.
  if (looksLikeStandalonePythonSourceForStorage(trimmed)) {
    return "";
  }

  try {
    const embedded = JSON.parse(trimmed) as Record<string, unknown>;
    const directCode = normalizeAsciiProgramCode(stringifyProgramArtifactContent(embedded.code ?? ""));
    if (directCode) {
      return extractEmbeddedProgramCodeRecursive(directCode, depth + 1) || directCode;
    }

    const directNotebook = stringifyProgramArtifactContent(embedded.notebookJson ?? embedded.notebook ?? "");
    if (directNotebook) {
      const notebookCode = extractCodeFromProgramNotebook(directNotebook, depth + 1);
      if (notebookCode) {
        return notebookCode;
      }
      const nestedCode = extractEmbeddedProgramCodeRecursive(directNotebook, depth + 1);
      if (nestedCode) {
        return nestedCode;
      }
    }

    if (Array.isArray(embedded.files)) {
      for (const entry of embedded.files) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          continue;
        }
        const record = entry as Record<string, unknown>;
        const entryContent = stringifyProgramArtifactContent(record.content ?? record.source ?? "");
        if (!entryContent.trim()) {
          continue;
        }
        const rawType = String(record.type ?? "").trim().toLowerCase();
        const rawPath = String(record.path ?? record.name ?? "").trim().toLowerCase();
        if (rawType === "python" || rawPath.endsWith(".py")) {
          const nestedCode = extractEmbeddedProgramCodeRecursive(entryContent, depth + 1);
          if (nestedCode) {
            return nestedCode;
          }
          if (!looksLikeStructuredProgramPayload(entryContent)) {
            return normalizeAsciiProgramCode(entryContent);
          }
        }
        if (rawType === "notebook" || rawPath.endsWith(".ipynb")) {
          const notebookCode = extractCodeFromProgramNotebook(entryContent, depth + 1);
          if (notebookCode) {
            return notebookCode;
          }
          const nestedCode = extractEmbeddedProgramCodeRecursive(entryContent, depth + 1);
          if (nestedCode) {
            return nestedCode;
          }
        }
      }
    }
  } catch {
    // Fall through to regex-based recovery for malformed payloads.
  }

  const fieldIndex = trimmed.search(/"code"\s*:\s*"/i);
  if (fieldIndex < 0) {
    const pythonFileMatch =
      trimmed.match(/"path"\s*:\s*"[^"]*\.py"\s*,[\s\S]*?"content"\s*:\s*"((?:\\.|[^"\\])*)"/i) ||
      trimmed.match(/"type"\s*:\s*"python"\s*,[\s\S]*?"content"\s*:\s*"((?:\\.|[^"\\])*)"/i) ||
      trimmed.match(/"content"\s*:\s*"((?:\\.|[^"\\])*)"\s*,[\s\S]*?"type"\s*:\s*"python"/i);
    if (pythonFileMatch?.[1]) {
      const decodedContent = decodeLooseJsonStringFragment(pythonFileMatch[1]);
      const nestedCode = extractEmbeddedProgramCodeRecursive(decodedContent, depth + 1);
      if (nestedCode) {
        return nestedCode;
      }
      if (!looksLikeStructuredProgramPayload(decodedContent)) {
        return normalizeAsciiProgramCode(decodedContent);
      }
    }
    return "";
  }
  const openingQuoteIndex = trimmed.indexOf('"', fieldIndex + trimmed.slice(fieldIndex).indexOf(":") + 1);
  if (openingQuoteIndex < 0) {
    return "";
  }

  let escaped = false;
  let value = "";
  for (let index = openingQuoteIndex + 1; index < trimmed.length; index += 1) {
    const character = trimmed[index];
    if (escaped) {
      value += character;
      escaped = false;
      continue;
    }
    if (character === "\\") {
      value += character;
      escaped = true;
      continue;
    }
    if (character === '"') {
      break;
    }
    value += character;
  }

  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return "";
  }
}

function looksLikeSerializedProgramEnvelope(rawSource: string): boolean {
  const trimmed = rawSource.trim();
  if (!trimmed.startsWith("{")) {
    return false;
  }
  return (
    /"title"\s*:/.test(trimmed) &&
    /"summary"\s*:/.test(trimmed) &&
    (/"code"\s*:/.test(trimmed) || /"files"\s*:/.test(trimmed) || /"notebook(?:Json)?"\s*:/.test(trimmed))
  );
}

function looksLikeStructuredProgramPayload(content: string): boolean {
  const normalized = content.trim().toLowerCase();
  return (
    normalized.startsWith("{") ||
    normalized.startsWith("[") ||
    normalized.startsWith("```json") ||
    normalized.startsWith("```") ||
    (normalized.includes("\"title\"") && normalized.includes("\"summary\""))
  );
}

function extractEmbeddedProgramNotebook(rawSource: string, title: string, summary: string, fallbackCode: string): string {
  return extractEmbeddedProgramNotebookRecursive(rawSource, title, summary, fallbackCode, 0);
}

function extractEmbeddedProgramNotebookRecursive(
  rawSource: string,
  title: string,
  summary: string,
  fallbackCode: string,
  depth: number,
): string {
  const trimmed = (rawSource ?? "").trim();
  if (!trimmed || depth > 3) {
    return "";
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.cells)) {
        return normalizeProgramNotebookJson(trimmed, title, summary, fallbackCode);
      }

      const directNotebook = stringifyProgramArtifactContent(parsed.notebookJson ?? parsed.notebook ?? "");
      if (directNotebook.trim()) {
        const nestedNotebook = extractEmbeddedProgramNotebookRecursive(
          directNotebook,
          title,
          summary,
          fallbackCode,
          depth + 1,
        );
        if (nestedNotebook) {
          return nestedNotebook;
        }
      }

      if (Array.isArray(parsed.files)) {
        for (const entry of parsed.files) {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
            continue;
          }
          const record = entry as Record<string, unknown>;
          const rawType = String(record.type ?? "").trim().toLowerCase();
          const rawPath = String(record.path ?? record.name ?? "").trim().toLowerCase();
          if (!(rawType === "notebook" || rawPath.endsWith(".ipynb"))) {
            continue;
          }
          const entryContent = stringifyProgramArtifactContent(record.content ?? record.source ?? "");
          const nestedNotebook = extractEmbeddedProgramNotebookRecursive(
            entryContent,
            title,
            summary,
            fallbackCode,
            depth + 1,
          );
          if (nestedNotebook) {
            return nestedNotebook;
          }
        }
      }
    }
  } catch {
    // Ignore and fall through.
  }

  if (/"cells"\s*:/.test(trimmed) && /"nbformat"\s*:/.test(trimmed)) {
    return normalizeProgramNotebookJson(trimmed, title, summary, fallbackCode);
  }

  const notebookFileMatch =
    trimmed.match(/"path"\s*:\s*"[^"]*\.ipynb"\s*,[\s\S]*?"content"\s*:\s*"((?:\\.|[^"\\])*)"/i) ||
    trimmed.match(/"type"\s*:\s*"notebook"\s*,[\s\S]*?"content"\s*:\s*"((?:\\.|[^"\\])*)"/i) ||
    trimmed.match(/"content"\s*:\s*"((?:\\.|[^"\\])*)"\s*,[\s\S]*?"type"\s*:\s*"notebook"/i);
  if (notebookFileMatch?.[1]) {
    const decodedNotebook = decodeLooseJsonStringFragment(notebookFileMatch[1]);
    const nestedNotebook = extractEmbeddedProgramNotebookRecursive(
      decodedNotebook,
      title,
      summary,
      fallbackCode,
      depth + 1,
    );
    if (nestedNotebook) {
      return nestedNotebook;
    }
  }

  return "";
}

function extractCodeFromProgramNotebook(notebook: string, depth = 0): string {
  const trimmed = notebook.trim();
  if (!trimmed || depth > 3) {
    return "";
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.cells)) {
      return extractEmbeddedProgramCodeRecursive(trimmed, depth + 1);
    }

    const codeSections = parsed.cells
      .map((cell) => {
        if (!cell || typeof cell !== "object" || Array.isArray(cell)) {
          return "";
        }
        const record = cell as Record<string, unknown>;
        if (String(record.cell_type ?? "").trim().toLowerCase() !== "code") {
          return "";
        }
        const rawSource = normalizeNotebookCellSource(record.source).trim();
        if (!rawSource) {
          return "";
        }
        const embeddedCode = extractEmbeddedProgramCodeRecursive(rawSource, depth + 1);
        if (embeddedCode) {
          return embeddedCode;
        }
        return rawSource;
      })
      .filter((section) => section.trim().length > 0);

    return codeSections.join("\n\n").trim();
  } catch {
    return extractEmbeddedProgramCodeRecursive(trimmed, depth + 1);
  }
}

function buildProgramNotebookJson(title: string, summary: string, code: string): string {
  const heading = [`# ${title || "Program Notebook"}`, summary || ""].filter(Boolean).join("\n\n");
  const sourceLines = code
    .replace(/\r\n/g, "\n")
    .trimEnd()
    .split("\n")
    .map((line, index, arr) => (index < arr.length - 1 ? `${line}\n` : line));
  return JSON.stringify(
    {
      cells: [
        {
          cell_type: "markdown",
          metadata: {},
          source: heading
            ? heading.split("\n").map((line, index, arr) => (index < arr.length - 1 ? `${line}\n` : line))
            : [],
        },
        {
          cell_type: "code",
          execution_count: null,
          metadata: {},
          outputs: [],
          source: sourceLines.filter(Boolean),
        },
      ],
      metadata: {
        kernelspec: {
          display_name: "Python 3",
          language: "python",
          name: "python3",
        },
        language_info: {
          name: "python",
          file_extension: ".py",
          mimetype: "text/x-python",
          pygments_lexer: "ipython3",
        },
      },
      nbformat: 4,
      nbformat_minor: 5,
    },
    null,
    2,
  );
}

function normalizeProgramNotebookJson(notebook: string, title: string, summary: string, code: string): string {
  const fallback = buildProgramNotebookJson(title, summary, code);
  const trimmed = (notebook ?? "").trim();
  if (!trimmed) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.cells)) {
      return fallback;
    }
    const hasEmbeddedProgramEnvelope = parsed.cells.some((cell) => {
      if (!cell || typeof cell !== "object" || Array.isArray(cell)) {
        return false;
      }
      const record = cell as Record<string, unknown>;
      if (String(record.cell_type ?? "").trim().toLowerCase() !== "code") {
        return false;
      }
      const rawSource = normalizeNotebookCellSource(record.source);
      return looksLikeSerializedProgramEnvelope(rawSource);
    });
    if (hasEmbeddedProgramEnvelope) {
      return fallback;
    }
    const metadata =
      parsed.metadata && typeof parsed.metadata === "object" && !Array.isArray(parsed.metadata)
        ? (parsed.metadata as Record<string, unknown>)
        : {};
    const kernelspec =
      metadata.kernelspec && typeof metadata.kernelspec === "object" && !Array.isArray(metadata.kernelspec)
        ? (metadata.kernelspec as Record<string, unknown>)
        : {};
    const languageInfo =
      metadata.language_info && typeof metadata.language_info === "object" && !Array.isArray(metadata.language_info)
        ? (metadata.language_info as Record<string, unknown>)
        : {};
    return JSON.stringify(
      {
        ...parsed,
        metadata: {
          ...metadata,
          kernelspec: {
            display_name: "Python 3",
            language: "python",
            name: "python3",
            ...kernelspec,
          },
          language_info: {
            name: "python",
            file_extension: ".py",
            mimetype: "text/x-python",
            pygments_lexer: "ipython3",
            ...languageInfo,
          },
        },
        nbformat: typeof parsed.nbformat === "number" ? parsed.nbformat : 4,
        nbformat_minor: typeof parsed.nbformat_minor === "number" ? parsed.nbformat_minor : 5,
      },
      null,
      2,
    );
  } catch {
    return fallback;
  }
}

function normalizeProgramFilePath(filePath: string, type: ResearchProgramFileArtifact["type"]): string {
  const fallback = type === "notebook" ? "top-program.ipynb" : "top-program.py";
  const raw = (filePath ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = raw
    .split("/")
    .map((part) =>
      part
        .replace(/[^\w.-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, ""),
    )
    .filter((part) => part && part !== "." && part !== "..");
  let normalized = path.posix.normalize(parts.join("/")).replace(/^\/+/, "");
  if (normalized === ".") {
    normalized = "";
  }
  if (!normalized) {
    return fallback;
  }
  const directory = path.posix.dirname(normalized);
  const baseName = path.posix.basename(normalized);
  const lower = baseName.toLowerCase();
  const fileName =
    type === "python"
      ? lower.endsWith(".py")
        ? baseName
        : `${baseName}.py`
      : lower.endsWith(".ipynb")
        ? baseName
        : `${baseName}.ipynb`;
  return directory && directory !== "." ? path.posix.join(directory, fileName) : fileName;
}

function normalizeProgramFiles(
  files: ResearchProgramFileArtifact[] | undefined,
  title: string,
  summary: string,
  code: string,
  notebook: string,
): ResearchProgramFileArtifact[] {
  const rawFiles = Array.isArray(files) ? files : [];
  const normalizedByPath = new Map<string, ResearchProgramFileArtifact>();
  const addPythonFile = (rawPath: string, content: string, options: { forceTopProgram?: boolean } = {}) => {
    const normalizedRawPath = (rawPath ?? "").trim().replace(/\\/g, "/");
    const rawExtension = path.posix.extname(normalizedRawPath).toLowerCase();
    if (!options.forceTopProgram && rawExtension && rawExtension !== ".py") {
      return;
    }
    const normalizedContent = normalizeAsciiProgramCode(extractEmbeddedProgramCode(content) || content);
    if (!normalizedContent.trim() || looksLikeSerializedProgramEnvelope(normalizedContent)) {
      return;
    }
    const normalizedPath = options.forceTopProgram ? "top-program.py" : normalizeProgramFilePath(rawPath, "python");
    if (!normalizedByPath.has(normalizedPath)) {
      normalizedByPath.set(normalizedPath, {
        path: normalizedPath,
        type: "python",
        content: normalizedContent,
      });
    }
  };

  const pythonArtifacts = rawFiles.filter((file) => file?.type === "python");
  pythonArtifacts.forEach((file) => addPythonFile(file.path, file.content));
  const hasTopProgram = Array.from(normalizedByPath.keys()).some(
    (entry) => path.posix.basename(entry).toLowerCase() === "top-program.py",
  );
  if (!hasTopProgram && pythonArtifacts.length) {
    addPythonFile("top-program.py", pythonArtifacts[0].content, { forceTopProgram: true });
  }

  if (!Array.from(normalizedByPath.values()).some((file) => file.type === "python")) {
    const notebookArtifact = rawFiles.find((file) => file?.type === "notebook");
    const embeddedNotebook =
      extractEmbeddedProgramNotebook(notebookArtifact?.content ?? "", title, summary, code) ||
      extractEmbeddedProgramNotebook(notebook, title, summary, code);
    const notebookSource = embeddedNotebook || notebookArtifact?.content || notebook;
    const codeCandidates = [
      extractEmbeddedProgramCode(code),
      extractCodeFromProgramNotebook(notebookSource),
      code,
    ].map((candidate) => normalizeAsciiProgramCode(candidate));
    const normalizedCode =
      codeCandidates.find((candidate) => candidate.trim() && !looksLikeSerializedProgramEnvelope(candidate)) ||
      codeCandidates.find((candidate) => candidate.trim()) ||
      "";
    if (normalizedCode.trim()) {
      normalizedByPath.set("top-program.py", {
        path: "top-program.py",
        type: "python",
        content: normalizedCode,
      });
    }
  }

  for (const notebookArtifact of rawFiles.filter((file) => file?.type === "notebook")) {
    const notebookSource =
      extractEmbeddedProgramNotebook(notebookArtifact.content, title, summary, code) ||
      notebookArtifact.content;
    const normalizedNotebook = normalizeProgramNotebookJson(notebookSource, title, summary, code);
    if (!normalizedNotebook.trim()) {
      continue;
    }
    const normalizedPath = normalizeProgramFilePath(notebookArtifact.path, "notebook");
    normalizedByPath.set(normalizedPath, {
      path: normalizedPath,
      type: "notebook",
      content: normalizedNotebook,
    });
  }

  const normalized = Array.from(normalizedByPath.values());
  const topProgram = normalized.find(
    (file) => file.type === "python" && path.posix.basename(file.path).toLowerCase() === "top-program.py",
  );
  const pythonFiles = normalized
    .filter((file) => file.type === "python" && file !== topProgram)
    .sort((left, right) => left.path.localeCompare(right.path));
  const notebookFiles = normalized
    .filter((file) => file.type === "notebook")
    .sort((left, right) => left.path.localeCompare(right.path));
  return [...(topProgram ? [topProgram] : []), ...pythonFiles, ...notebookFiles];
}

function emptyPaperScore(): ResearchPaperDimensionScores {
  return {
    clarity: 0,
    completeness: 0,
    publishability: 0,
    total: 0,
  };
}

function normalizeReference(reference: ResearchReference): ResearchReference {
  return {
    title: normalizeScientificPlainText(reference.title ?? ""),
    url: reference.url ?? "",
    source: reference.source ? normalizeScientificPlainText(reference.source) : undefined,
    note: reference.note ? normalizeScientificPlainText(reference.note) : undefined,
    bibtexKey: reference.bibtexKey ?? undefined,
    authors: reference.authors ? normalizeScientificPlainText(reference.authors) : undefined,
    year: reference.year ? normalizeScientificPlainText(reference.year) : undefined,
    journal: reference.journal ? normalizeScientificPlainText(reference.journal) : undefined,
    doi: reference.doi ? normalizeScientificPlainText(reference.doi) : undefined,
  };
}

function normalizeManuscriptClaimSchema(
  schema?: ResearchManuscriptClaimSchema,
): ResearchManuscriptClaimSchema | undefined {
  if (!schema) {
    return undefined;
  }

  return {
    mainContribution: normalizeScientificPlainText(schema.mainContribution ?? ""),
    targetObservables: (schema.targetObservables ?? []).map((item) => normalizeScientificPlainText(item)),
    benchmarkTargets: (schema.benchmarkTargets ?? []).map((item) => normalizeScientificPlainText(item)),
    requiredMethodDetails: (schema.requiredMethodDetails ?? []).map((item) => normalizeScientificPlainText(item)),
    requiredQuantitativeOutputs: (schema.requiredQuantitativeOutputs ?? []).map((item) =>
      normalizeScientificPlainText(item),
    ),
    requiredDiscussionPoints: (schema.requiredDiscussionPoints ?? []).map((item) =>
      normalizeScientificPlainText(item),
    ),
  };
}

function normalizePaperEvidencePack(
  evidence?: ResearchPaperEvidencePack,
): ResearchPaperEvidencePack | undefined {
  if (!evidence) {
    return undefined;
  }

  return {
    summary: normalizeScientificPlainText(evidence.summary ?? ""),
    methodologyAnchors: (evidence.methodologyAnchors ?? []).map((item) => normalizeScientificPlainText(item)),
    quantitativeFindings: (evidence.quantitativeFindings ?? []).map((item) => normalizeScientificPlainText(item)),
    figureEvidence: (evidence.figureEvidence ?? []).map((item) => normalizeScientificPlainText(item)),
    runtimeEvidence: (evidence.runtimeEvidence ?? []).map((item) => normalizeScientificPlainText(item)),
    provenanceNotes: (evidence.provenanceNotes ?? []).map((item) => normalizeScientificPlainText(item)),
  };
}

function normalizeStringArray(entries?: string[]): string[] {
  return (entries ?? [])
    .map((item) => normalizeScientificPlainText(String(item ?? "")).trim())
    .filter(Boolean);
}

function normalizeClaimEvidenceRepairRoutes(
  entries?: ResearchClaimEvidenceContract["repairRoutes"],
): ResearchClaimEvidenceContract["repairRoutes"] {
  return (entries ?? [])
    .map((entry) => {
      if (typeof entry === "string") {
        return entry.trim();
      }
      if (!entry || typeof entry !== "object") {
        return undefined;
      }
      const target = String(entry.target ?? "").trim() as ResearchClaimEvidenceRepairRoute["target"];
      const trigger = String(entry.trigger ?? "").trim();
      const action = String(entry.action ?? "").trim();
      if (!target || !trigger || !action) {
        return undefined;
      }
      return { target, trigger, action };
    })
    .filter((entry): entry is ResearchClaimEvidenceRepairRoute | string => Boolean(entry));
}

function normalizeDataNeedRepairRoutes(
  entries?: ResearchDataNeedCheckArtifact["repairRoutes"],
): ResearchDataNeedCheckArtifact["repairRoutes"] {
  return (entries ?? [])
    .map((entry) => {
      if (typeof entry === "string") {
        return entry.trim();
      }
      if (!entry || typeof entry !== "object") {
        return undefined;
      }
      const target = String(entry.target ?? "").trim() as ResearchDataNeedRepairRoute["target"];
      const trigger = String(entry.trigger ?? "").trim();
      const action = String(entry.action ?? "").trim();
      if (!target || !trigger || !action) {
        return undefined;
      }
      return { target, trigger, action };
    })
    .filter((entry): entry is ResearchDataNeedRepairRoute | string => Boolean(entry));
}

function normalizeResearchContractNoveltyObligations(
  entries?: ResearchClaimEvidenceContract["activeNoveltyObligations"],
): ResearchClaimEvidenceContract["activeNoveltyObligations"] {
  return (entries ?? [])
    .map((entry) => {
      const sourceObligationIndex = Number(entry?.sourceObligationIndex);
      if (!entry || !Number.isInteger(sourceObligationIndex) || sourceObligationIndex < 1) {
        return undefined;
      }
      return {
        sourceObligationIndex,
        id: String(entry.id ?? "").trim(),
        limitation: String(entry.limitation ?? "").trim(),
        requiredAction: String(entry.requiredAction ?? "").trim(),
        validationStage: String(entry.validationStage ?? "").trim(),
        claimConstraint: String(entry.claimConstraint ?? "").trim(),
        evidenceIds: normalizeStringArray(entry.evidenceIds ?? []),
      };
    })
    .filter(
      (entry): entry is ResearchClaimEvidenceContract["activeNoveltyObligations"][number] =>
        Boolean(
          entry?.id &&
          entry.limitation &&
          entry.requiredAction &&
          entry.validationStage &&
          entry.claimConstraint,
        ),
    );
}

function normalizeClaimEvidenceContract(
  contract?: ResearchClaimEvidenceContract,
): ResearchClaimEvidenceContract | undefined {
  if (!contract) {
    return undefined;
  }

  return {
    id: String(contract.id ?? "").trim(),
    createdAt: String(contract.createdAt ?? "").trim(),
    researchTargetSignature: contract.researchTargetSignature
      ? String(contract.researchTargetSignature).trim()
      : undefined,
    researchTargetAcceptanceId: contract.researchTargetAcceptanceId
      ? String(contract.researchTargetAcceptanceId).trim()
      : undefined,
    researchTargetArtifactSignature: contract.researchTargetArtifactSignature
      ? String(contract.researchTargetArtifactSignature).trim()
      : undefined,
    selectedIdeaId: String(contract.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(contract.selectedIdeaTitle ?? ""),
    claimBoundarySummary: normalizeScientificPlainText(contract.claimBoundarySummary ?? ""),
    noveltyEvidenceStatus: String(contract.noveltyEvidenceStatus ?? "").trim(),
    activeNoveltyObligations: normalizeResearchContractNoveltyObligations(
      contract.activeNoveltyObligations,
    ),
    archivalNoveltyObligations: normalizeResearchContractNoveltyObligations(
      contract.archivalNoveltyObligations,
    ),
    // Older persisted Research Contracts predate non-blocking novelty advisories.
    // Preserve a stable empty-array migration instead of manufacturing an
    // obligation or requiring the legacy artifact to be regenerated.
    noveltyRiskAdvisories: (contract.noveltyRiskAdvisories ?? []).map((advisory) => ({
      identifier: String(advisory.identifier ?? "").trim(),
      title: normalizeScientificPlainText(advisory.title ?? ""),
      riskLevel: String(advisory.riskLevel ?? "").trim(),
      reason: normalizeScientificPlainText(advisory.reason ?? ""),
      humanVerificationRecommendation: normalizeScientificPlainText(
        advisory.humanVerificationRecommendation ?? "",
      ),
    })),
    postTargetNoveltyAuthority: contract.postTargetNoveltyAuthority
      ? {
          authorityKind: "research_target_recheck",
          researchTargetSignature: String(
            contract.postTargetNoveltyAuthority.researchTargetSignature ?? "",
          ).trim(),
          metadataIdentityScheme: String(
            contract.postTargetNoveltyAuthority.metadataIdentityScheme ?? "",
          ).trim(),
          metadataCandidateCount: Math.max(
            0,
            Number(contract.postTargetNoveltyAuthority.metadataCandidateCount ?? 0) || 0,
          ),
          noveltyEvidenceLevel: contract.postTargetNoveltyAuthority.noveltyEvidenceLevel,
          retrievalManifestStatus: contract.postTargetNoveltyAuthority.retrievalManifestStatus,
          providerFailureCount: Math.max(
            0,
            Number(contract.postTargetNoveltyAuthority.providerFailureCount ?? 0) || 0,
          ),
          // This count is part of the durable target-novelty authority. Do not
          // synthesize a zero for an older/incomplete record: downstream readers
          // must see the exact supplied value and fail closed when it is absent.
          providerTruncationCount:
            contract.postTargetNoveltyAuthority.providerTruncationCount,
          recommendedIdeaId: String(
            contract.postTargetNoveltyAuthority.recommendedIdeaId ?? "",
          ).trim(),
          recommendedIdeaTitle: normalizeScientificPlainText(
            contract.postTargetNoveltyAuthority.recommendedIdeaTitle ?? "",
          ),
          targetRecommendation: "advance",
          unresolvedSearchGaps: normalizeStringArray(
            contract.postTargetNoveltyAuthority.unresolvedSearchGaps ?? [],
          ),
          riskAdvisories: (contract.postTargetNoveltyAuthority.riskAdvisories ?? []).map(
            (advisory) => ({
              identifier: String(advisory.identifier ?? "").trim(),
              title: normalizeScientificPlainText(advisory.title ?? ""),
              riskLevel: String(advisory.riskLevel ?? "").trim(),
              reason: normalizeScientificPlainText(advisory.reason ?? ""),
              humanVerificationRecommendation: normalizeScientificPlainText(
                advisory.humanVerificationRecommendation ?? "",
              ),
            }),
          ),
          obligationDisposition: (
            contract.postTargetNoveltyAuthority.obligationDisposition ?? []
          ).map((entry) => ({
            obligationId: String(entry.obligationId ?? "").trim(),
            disposition: entry.disposition,
            rationale: normalizeScientificPlainText(entry.rationale ?? ""),
          })),
          obligationClosure: (contract.postTargetNoveltyAuthority.obligationClosure ?? []).map(
            (entry) => ({
              obligationId: String(entry.obligationId ?? "").trim(),
              status: entry.status,
              evidenceAnchors: normalizeStringArray(entry.evidenceAnchors ?? []),
              consequence: normalizeScientificPlainText(entry.consequence ?? ""),
            }),
          ),
        }
      : undefined,
    candidateNoveltyReuseReceipt: contract.candidateNoveltyReuseReceipt
      ? structuredClone(contract.candidateNoveltyReuseReceipt)
      : undefined,
    companionSectionBindings: contract.companionSectionBindings
      ? structuredClone(contract.companionSectionBindings)
      : undefined,
    companionEvidenceBindings: contract.companionEvidenceBindings
      ? structuredClone(contract.companionEvidenceBindings)
      : undefined,
    allowedClaims: (contract.allowedClaims ?? []).map((claim) => ({
      id: String(claim.id ?? "").trim(),
      statement: normalizeScientificPlainText(claim.statement ?? ""),
      evidenceIds: normalizeStringArray(claim.evidenceIds ?? []),
      originCompanionIdeaIds: Array.isArray(claim.originCompanionIdeaIds)
        ? normalizeStringArray(claim.originCompanionIdeaIds)
        : undefined,
      validationGate: normalizeScientificPlainText(claim.validationGate ?? ""),
      manuscriptUse: claim.manuscriptUse ?? "allowed_after_validation",
    })),
    forbiddenClaims: normalizeStringArray(contract.forbiddenClaims ?? []),
    evidenceRequirements: (contract.evidenceRequirements ?? []).map((requirement) => ({
      id: String(requirement.id ?? "").trim(),
      claimIds: normalizeStringArray(requirement.claimIds ?? []),
      sourceDependencyId: requirement.sourceDependencyId
        ? String(requirement.sourceDependencyId).trim()
        : undefined,
      originCompanionIdeaIds: Array.isArray(requirement.originCompanionIdeaIds)
        ? normalizeStringArray(requirement.originCompanionIdeaIds)
        : undefined,
      kind: requirement.kind ?? "review",
      role: requirement.role,
      description: normalizeScientificPlainText(requirement.description ?? ""),
      status: requirement.status ?? "required",
      provenance: normalizeScientificPlainText(requirement.provenance ?? ""),
      validationGate: normalizeScientificPlainText(requirement.validationGate ?? ""),
      nextStage: normalizeScientificPlainText(requirement.nextStage ?? ""),
    })),
    dataNeedPreview: normalizeStringArray(contract.dataNeedPreview ?? []),
    derivationNeedPreview: normalizeStringArray(contract.derivationNeedPreview ?? []),
    programNeedPreview: normalizeStringArray(contract.programNeedPreview ?? []),
    journalEvidencePackage: normalizeStringArray(contract.journalEvidencePackage ?? []),
    manuscriptRules: normalizeStringArray(contract.manuscriptRules ?? []),
    stopConditions: normalizeStringArray(contract.stopConditions ?? []),
    repairRoutes: normalizeClaimEvidenceRepairRoutes(contract.repairRoutes ?? []),
    nextStageHandoff: normalizeStringArray(contract.nextStageHandoff ?? []),
  };
}

function normalizeDataNeedCheckArtifact(
  artifact?: ResearchDataNeedCheckArtifact,
): ResearchDataNeedCheckArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  const rawArtifact = artifact as unknown as Record<string, unknown>;
  const rawOverallStatus = String(rawArtifact.overallStatus ?? "").trim();
  const overallStatus: ResearchDataNeedCheckArtifact["overallStatus"] =
    rawOverallStatus === "protocol_only"
      ? "ready_for_derivation_plan_no_data_handoff"
      : rawOverallStatus === "blocked_needs_user_data"
        ? "blocked_needs_api_acquisition"
        : new Set<ResearchDataNeedCheckArtifact["overallStatus"]>([
            "ready_for_derivation_plan",
            "ready_for_derivation_plan_no_data_handoff",
            "needs_extraction_before_derivation",
            "blocked_needs_api_acquisition",
          ]).has(rawOverallStatus as ResearchDataNeedCheckArtifact["overallStatus"])
          ? rawOverallStatus as ResearchDataNeedCheckArtifact["overallStatus"]
          : "needs_extraction_before_derivation";

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    overallStatus,
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    inputs: (artifact.inputs ?? []).map((input) => {
      const rawInput = input as unknown as Record<string, unknown>;
      const rawStatus = String(rawInput.status ?? "").trim();
      const status: ResearchDataNeedItem["status"] =
        rawStatus === "requires_user_or_external_data"
          ? "requires_api_acquisition"
          : new Set<ResearchDataNeedItem["status"]>([
              "available",
              "candidate_needs_extraction",
              "requires_api_acquisition",
              "missing",
              "deferred",
            ]).has(rawStatus as ResearchDataNeedItem["status"])
            ? rawStatus as ResearchDataNeedItem["status"]
            : "candidate_needs_extraction";
      return {
        id: String(input.id ?? "").trim(),
        label: normalizeScientificPlainText(input.label ?? ""),
        purpose: normalizeScientificPlainText(input.purpose ?? ""),
        requiredForClaimIds: normalizeStringArray(input.requiredForClaimIds ?? []),
        requiredEvidenceIds: normalizeStringArray(input.requiredEvidenceIds ?? []),
        role: input.role,
        inputKind: input.inputKind,
        provenanceClass: input.provenanceClass,
        expectedFields: normalizeStringArray(input.expectedFields ?? []),
        sourceCandidates: normalizeStringArray(input.sourceCandidates ?? []),
        status,
        extractionRoute: normalizeScientificPlainText(input.extractionRoute ?? ""),
        validationCheck: normalizeScientificPlainText(input.validationCheck ?? ""),
        fallbackIfMissing: normalizeScientificPlainText(input.fallbackIfMissing ?? ""),
      };
    }),
    availableEvidenceIds: normalizeStringArray(artifact.availableEvidenceIds ?? []),
    downstreamGeneratedEvidenceIds: normalizeStringArray(
      Array.isArray(rawArtifact.downstreamGeneratedEvidenceIds)
        ? rawArtifact.downstreamGeneratedEvidenceIds
        : [],
    ),
    blockers: normalizeStringArray(artifact.blockers ?? []),
    userDataTemplate: normalizeStringArray(artifact.userDataTemplate ?? []),
    recommendedNextStage: normalizeScientificPlainText(artifact.recommendedNextStage ?? ""),
    repairRoutes: normalizeDataNeedRepairRoutes(artifact.repairRoutes ?? []),
  };
}

function normalizeDataAutoAcquisitionArtifact(
  artifact?: ResearchDataAutoAcquisitionArtifact,
): ResearchDataAutoAcquisitionArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  const allowedStatuses = new Set<ResearchDataAutoAcquisitionArtifact["status"]>([
    "ready_for_data_intake",
    "partial_source_only",
    "partial_public_sources_only",
    "needs_api_acquisition",
    "blocked_no_source",
    "blocked_no_public_source",
  ]);
  const allowedSourceTypes = new Set<ResearchDataAutoAcquisitionArtifact["candidateSources"][number]["sourceType"]>([
    "arxiv",
    "zenodo",
    "inspire",
    "hepdata",
    "doi",
    "repository",
    "literature",
    "source_paper",
    "other",
  ]);
  const allowedSourceStatuses = new Set<ResearchDataAutoAcquisitionArtifact["candidateSources"][number]["status"]>([
    "candidate",
    "selected_for_download",
    "usable_for_extraction",
    "already_available",
    "insufficient",
    "missing",
  ]);
  const allowedInputKinds = new Set<ResearchDataAutoAcquisitionArtifact["candidateSources"][number]["inputKind"]>([
    "source_material",
    "literature_evidence",
    "numerical_data",
    "theory_authority",
    "optional_context",
  ]);
  const allowedMaterialTypes = new Set<ResearchDataAutoAcquisitionArtifact["candidateSources"][number]["materialType"]>([
    "source_package",
    "scholarly_full_text",
    "numeric_payload",
    "repository_record",
    "metadata_only",
    "other",
  ]);
  const allowedEvidenceLevels = new Set<ResearchDataAutoAcquisitionArtifact["candidateSources"][number]["evidenceLevel"]>([
    "source_exact",
    "full_text",
    "excerpt",
    "metadata_only",
    "none",
  ]);
  const allowedDispositions = new Set<ResearchDataAutoAcquisitionArtifact["dataNeedResults"][number]["disposition"]>([
    "already_available",
    "selected_for_download",
    "candidates_only",
    "unresolved",
    "deferred",
  ]);
  const allowedUpstreamStatuses = new Set<ResearchDataAutoAcquisitionArtifact["dataNeedResults"][number]["upstreamStatus"]>([
    "available",
    "candidate_needs_extraction",
    "requires_api_acquisition",
    "missing",
    "deferred",
  ]);

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    status: allowedStatuses.has(artifact.status)
      ? artifact.status
      : String(artifact.status) === "needs_operator_data"
        ? "needs_api_acquisition"
        : "partial_source_only",
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    dataNeedResults: (artifact.dataNeedResults ?? []).map((result) => ({
      dataNeedId: String(result.dataNeedId ?? "").trim(),
      inputKind: allowedInputKinds.has(result.inputKind) ? result.inputKind : "optional_context",
      upstreamStatus: allowedUpstreamStatuses.has(result.upstreamStatus)
        ? result.upstreamStatus
        : "missing",
      disposition: allowedDispositions.has(result.disposition) ? result.disposition : "unresolved",
      candidateSourceIds: normalizeStringArray(result.candidateSourceIds ?? []),
      validationOwner: normalizeScientificPlainText(result.validationOwner ?? ""),
      notes: normalizeScientificPlainText(result.notes ?? ""),
    })),
    candidateSources: (artifact.candidateSources ?? []).map((source) => ({
      id: String(source.id ?? "").trim(),
      dataNeedId: String(source.dataNeedId ?? "").trim(),
      inputKind: allowedInputKinds.has(source.inputKind) ? source.inputKind : "optional_context",
      title: normalizeScientificPlainText(source.title ?? ""),
      url: normalizeScientificPlainText(source.url ?? ""),
      sourceType: allowedSourceTypes.has(source.sourceType) ? source.sourceType : "other",
      status: allowedSourceStatuses.has(source.status) ? source.status : "candidate",
      materialType: allowedMaterialTypes.has(source.materialType) ? source.materialType : "other",
      evidenceLevel: allowedEvidenceLevels.has(source.evidenceLevel) ? source.evidenceLevel : "none",
      stableIdentifier: normalizeScientificPlainText(source.stableIdentifier ?? "") || undefined,
      datasetId: normalizeScientificPlainText(source.datasetId ?? "") || undefined,
      version: normalizeScientificPlainText(source.version ?? "") || undefined,
      accessDate: normalizeScientificPlainText(source.accessDate ?? "") || undefined,
      license: normalizeScientificPlainText(source.license ?? "") || undefined,
      schema: normalizeStringArray(source.schema ?? []),
      units: normalizeStringArray(source.units ?? []),
      normalization: normalizeScientificPlainText(source.normalization ?? "") || undefined,
      uncertainty: normalizeScientificPlainText(source.uncertainty ?? "") || undefined,
      provenance: normalizeScientificPlainText(source.provenance ?? "") || undefined,
      sourceMaterialProfile: source.sourceMaterialProfile
        ? {
            manifestEntryIds: normalizeStringArray(source.sourceMaterialProfile.manifestEntryIds ?? []),
            ledgerRecordIds: normalizeStringArray(source.sourceMaterialProfile.ledgerRecordIds ?? []),
          }
        : undefined,
      scholarlyAuthorityProfile: source.scholarlyAuthorityProfile
        ? {
            bibliographicIdentifier: normalizeScientificPlainText(
              source.scholarlyAuthorityProfile.bibliographicIdentifier ?? "",
            ),
            fullTextUrl: normalizeScientificPlainText(source.scholarlyAuthorityProfile.fullTextUrl ?? ""),
            requiredInspection: normalizeScientificPlainText(
              source.scholarlyAuthorityProfile.requiredInspection ?? "",
            ),
            validationOwner: normalizeScientificPlainText(
              source.scholarlyAuthorityProfile.validationOwner ?? "",
            ),
          }
        : undefined,
      numericalDataProfile: source.numericalDataProfile
        ? {
            datasetId: normalizeScientificPlainText(source.numericalDataProfile.datasetId ?? ""),
            version: normalizeScientificPlainText(source.numericalDataProfile.version ?? ""),
            payloadUrl: normalizeScientificPlainText(source.numericalDataProfile.payloadUrl ?? ""),
            schema: normalizeStringArray(source.numericalDataProfile.schema ?? []),
            units: normalizeStringArray(source.numericalDataProfile.units ?? []),
            normalization: normalizeScientificPlainText(source.numericalDataProfile.normalization ?? ""),
            uncertainty: normalizeScientificPlainText(source.numericalDataProfile.uncertainty ?? ""),
            license: normalizeScientificPlainText(source.numericalDataProfile.license ?? ""),
          }
        : undefined,
      notes: normalizeScientificPlainText(source.notes ?? ""),
    })),
    generatedCsvFiles: normalizeStringArray(artifact.generatedCsvFiles ?? []),
    generatedCsvBindings: (artifact.generatedCsvBindings ?? [])
      .map((binding) => ({
        dataNeedId: String(binding.dataNeedId ?? "").trim(),
        sourceCandidateId: String(binding.sourceCandidateId ?? "").trim(),
        fileName: normalizeScientificPlainText(binding.fileName ?? ""),
        filePath: normalizeScientificPlainText(binding.filePath ?? ""),
        sha256: String(binding.sha256 ?? "").trim().toLowerCase(),
      }))
      .filter((binding) =>
        Boolean(
          binding.dataNeedId &&
          binding.sourceCandidateId &&
          binding.fileName &&
          binding.filePath &&
          /^[a-f0-9]{64}$/.test(binding.sha256),
        )),
    unresolvedDataNeeds: normalizeStringArray(artifact.unresolvedDataNeeds ?? []),
    issues: normalizeStringArray(artifact.issues ?? []),
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeDataIntakeValidationArtifact(
  artifact?: ResearchDataIntakeValidationArtifact,
): ResearchDataIntakeValidationArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  const raw = artifact as unknown as Record<string, unknown>;
  const rawStatus = String(raw.status ?? "").trim();
  const legacyDeclaredScopeReady = Boolean(raw.boundedDiagnosticReady ?? raw.bounded_diagnostic_ready);
  const status: ResearchDataIntakeValidationArtifact["status"] =
    rawStatus === "ready_for_derivation"
      ? "ready_for_declared_scope"
      : rawStatus === "ready_for_bounded_diagnostic"
        ? "ready_with_documented_limitations"
        : rawStatus === "partial_ready_protocol_only"
          ? legacyDeclaredScopeReady
            ? "ready_with_documented_limitations"
            : "needs_api_data_revision"
          : rawStatus === "needs_user_data_revision"
            ? "needs_api_data_revision"
            : new Set<ResearchDataIntakeValidationArtifact["status"]>([
                "ready_for_declared_scope",
                "ready_with_documented_limitations",
                "needs_api_data_revision",
                "blocked_missing_required_data",
              ]).has(rawStatus as ResearchDataIntakeValidationArtifact["status"])
              ? rawStatus as ResearchDataIntakeValidationArtifact["status"]
              : "needs_api_data_revision";
  const declaredScopeReady =
    typeof raw.declaredScopeReady === "boolean"
      ? raw.declaredScopeReady
      : typeof raw.declared_scope_ready === "boolean"
        ? raw.declared_scope_ready
        : legacyDeclaredScopeReady || ["ready_for_declared_scope", "ready_with_documented_limitations"].includes(status);
  const loadBearingInputsReady =
    typeof raw.loadBearingInputsReady === "boolean"
      ? raw.loadBearingInputsReady
      : typeof raw.load_bearing_inputs_ready === "boolean"
        ? raw.load_bearing_inputs_ready
        : declaredScopeReady;
  const normalizeUnknownStringArray = (value: unknown): string[] =>
    normalizeStringArray(Array.isArray(value) ? value.map((entry) => String(entry ?? "")) : []);
  const allowedRoles = new Set(["load_bearing", "supporting", "optional"]);
  const allowedDecisions = new Set(["accepted", "accepted_with_limitations", "deferred_optional", "unresolved"]);
  const rawValidationRecords = raw.validationRecords ?? raw.validation_records;
  const validationRecords = Array.isArray(rawValidationRecords)
    ? rawValidationRecords.map((entry, index) => {
        const record = entry && typeof entry === "object" && !Array.isArray(entry)
          ? entry as Record<string, unknown>
          : {};
        const role = String(record.role ?? "optional").trim();
        const decision = String(record.decision ?? "unresolved").trim();
        const probeRecord =
          record.usabilityProbe &&
          typeof record.usabilityProbe === "object" &&
          !Array.isArray(record.usabilityProbe)
            ? record.usabilityProbe as Record<string, unknown>
            : undefined;
        const probeStatus = String(probeRecord?.status ?? "").trim();
        return {
          dataNeedId: String(record.dataNeedId ?? record.data_need_id ?? `D${index + 1}`).trim(),
          role: (allowedRoles.has(role) ? role : "optional") as "load_bearing" | "supporting" | "optional",
          decision: (allowedDecisions.has(decision) ? decision : "unresolved") as
            | "accepted"
            | "accepted_with_limitations"
            | "deferred_optional"
            | "unresolved",
          inspectedArtifacts: normalizeUnknownStringArray(record.inspectedArtifacts ?? record.inspected_artifacts),
          acceptedEvidenceIds: normalizeUnknownStringArray(record.acceptedEvidenceIds ?? record.accepted_evidence_ids),
          provenanceChecks: normalizeUnknownStringArray(record.provenanceChecks ?? record.provenance_checks),
          schemaUnitsNormalizationChecks: normalizeUnknownStringArray(
            record.schemaUnitsNormalizationChecks ?? record.schema_units_normalization_checks ?? [],
          ),
          uncertaintyChecks: normalizeUnknownStringArray(record.uncertaintyChecks ?? record.uncertainty_checks),
          acceptedUse: normalizeScientificPlainText(String(record.acceptedUse ?? record.accepted_use ?? "")),
          materializationRequired:
            typeof record.materializationRequired === "boolean"
              ? record.materializationRequired
              : typeof record.materialization_required === "boolean"
                ? record.materialization_required
                : undefined,
          usabilityProbe: probeRecord
            ? {
                status: (["materialized", "not_required", "blocked"].includes(probeStatus)
                  ? probeStatus
                  : "blocked") as "materialized" | "not_required" | "blocked",
                readerOrTool: normalizeScientificPlainText(
                  String(probeRecord.readerOrTool ?? probeRecord.reader_or_tool ?? ""),
                ),
                readerVersionOrDependency: normalizeScientificPlainText(
                  String(
                    probeRecord.readerVersionOrDependency ??
                    probeRecord.reader_version_or_dependency ??
                    "",
                  ),
                ),
                objectLocatorOrSchema: normalizeScientificPlainText(
                  String(probeRecord.objectLocatorOrSchema ?? probeRecord.object_locator_or_schema ?? ""),
                ),
                representativeQuantity: normalizeScientificPlainText(
                  String(probeRecord.representativeQuantity ?? probeRecord.representative_quantity ?? ""),
                ),
                observedShapeOrType: normalizeScientificPlainText(
                  String(probeRecord.observedShapeOrType ?? probeRecord.observed_shape_or_type ?? ""),
                ),
                unitsOrNormalization: normalizeScientificPlainText(
                  String(probeRecord.unitsOrNormalization ?? probeRecord.units_or_normalization ?? ""),
                ),
                evidenceArtifact: normalizePersistedArtifactPath(
                  String(probeRecord.evidenceArtifact ?? probeRecord.evidence_artifact ?? ""),
                ) ?? "",
                evidenceSha256: String(
                  probeRecord.evidenceSha256 ?? probeRecord.evidence_sha256 ?? "",
                ).trim().toLowerCase(),
                reason: normalizeScientificPlainText(String(probeRecord.reason ?? "")),
                issues: normalizeUnknownStringArray(probeRecord.issues),
              }
            : undefined,
          issues: normalizeUnknownStringArray(record.issues),
        };
      })
    : [];

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    status,
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    inputFiles: normalizeStringArray(artifact.inputFiles ?? []),
    rowCount: Math.max(0, Math.round(artifact.rowCount ?? 0)),
    verifiedRowCount: Math.max(0, Math.round(artifact.verifiedRowCount ?? 0)),
    correctedRowCount: Math.max(0, Math.round(artifact.correctedRowCount ?? 0)),
    unresolvedRowCount: Math.max(0, Math.round(artifact.unresolvedRowCount ?? 0)),
    missingRequiredFieldCount: Math.max(0, Math.round(artifact.missingRequiredFieldCount ?? 0)),
    optionalMissingCount: Math.max(0, Math.round(artifact.optionalMissingCount ?? 0)),
    externalSourceCount: Math.max(0, Math.round(artifact.externalSourceCount ?? 0)),
    acceptedEvidence: normalizeStringArray(artifact.acceptedEvidence ?? []),
    acceptedDataNeedIds: artifact.acceptedDataNeedIds
      ? normalizeStringArray(artifact.acceptedDataNeedIds)
      : undefined,
    unresolvedDataNeedIds: artifact.unresolvedDataNeedIds
      ? normalizeStringArray(artifact.unresolvedDataNeedIds)
      : undefined,
    validationRecords,
    declaredScopeReady,
    loadBearingInputsReady,
    loadBearingUsabilityStatus: ["demonstrated", "not_required", "blocked"].includes(
      String(raw.loadBearingUsabilityStatus ?? raw.load_bearing_usability_status ?? ""),
    )
      ? String(
          raw.loadBearingUsabilityStatus ?? raw.load_bearing_usability_status,
        ) as "demonstrated" | "not_required" | "blocked"
      : undefined,
    authorityChangeImpact: [
      "not_applicable",
      "transport_only",
      "scientific_semantics_changed",
      "unresolved",
    ].includes(String(raw.authorityChangeImpact ?? raw.authority_change_impact ?? ""))
      ? String(
          raw.authorityChangeImpact ?? raw.authority_change_impact,
        ) as
          | "not_applicable"
          | "transport_only"
          | "scientific_semantics_changed"
          | "unresolved"
      : undefined,
    recommendedResumeStage: ["derivation_plan", "program_data_preparation"].includes(
      String(raw.recommendedResumeStage ?? raw.recommended_resume_stage ?? ""),
    )
      ? String(
          raw.recommendedResumeStage ?? raw.recommended_resume_stage,
        ) as "derivation_plan" | "program_data_preparation"
      : undefined,
    reacquisitionRequests: (() => {
      const rawRequests = raw.reacquisitionRequests ?? raw.reacquisition_requests;
      if (!Array.isArray(rawRequests)) {
        return undefined;
      }
      const requests = rawRequests
        .map((entry) => {
          const request = entry && typeof entry === "object"
            ? entry as Record<string, unknown>
            : {};
          return {
            dataNeedId: String(request.dataNeedId ?? request.data_need_id ?? "").trim(),
            reason: normalizeScientificPlainText(String(request.reason ?? "")),
          };
        })
        .filter((entry) => entry.dataNeedId.length > 0 && entry.reason.length > 0);
      return requests.length > 0 ? requests : undefined;
    })(),
    supportingOrOptionalGaps: normalizeUnknownStringArray(
      raw.supportingOrOptionalGaps ?? raw.supporting_or_optional_gaps ?? raw.fullRefitBlockers ?? raw.full_refit_blockers ?? [],
    ),
    issues: normalizeStringArray(artifact.issues ?? []),
    repairRoute: normalizeScientificPlainText(String(raw.repairRoute ?? raw.repair_route ?? "")) || undefined,
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeDataUploadManifest(
  manifest?: ResearchDataUploadManifest,
): ResearchDataUploadManifest | undefined {
  if (!manifest) {
    return undefined;
  }

  return {
    id: String(manifest.id ?? "").trim() || randomUUID(),
    updatedAt: String(manifest.updatedAt ?? "").trim() || new Date().toISOString(),
    selectedIdeaId: String(manifest.selectedIdeaId ?? "").trim() || undefined,
    selectedIdeaTitle: normalizeScientificPlainText(manifest.selectedIdeaTitle ?? "") || undefined,
    uploads: (manifest.uploads ?? []).map((upload) => ({
      documentId: String(upload.documentId ?? "").trim(),
      fileName: normalizeScientificPlainText(upload.fileName ?? ""),
      filePath: normalizePersistedArtifactPath(upload.filePath),
      uploadedAt: String(upload.uploadedAt ?? "").trim(),
      matchedDataNeedId: String(upload.matchedDataNeedId ?? "").trim() || undefined,
      matchedDataNeedLabel: normalizeScientificPlainText(upload.matchedDataNeedLabel ?? "") || undefined,
      evidenceIds: normalizeStringArray(upload.evidenceIds ?? []),
      claimIds: normalizeStringArray(upload.claimIds ?? []),
      status: upload.status ?? "unmapped",
      columns: normalizeStringArray(upload.columns ?? []),
      rowCount: Math.max(0, Math.round(upload.rowCount ?? 0)),
      recognizedColumns: normalizeStringArray(upload.recognizedColumns ?? []),
      missingColumns: normalizeStringArray(upload.missingColumns ?? []),
      warnings: normalizeStringArray(upload.warnings ?? []),
      notes: normalizeStringArray(upload.notes ?? []),
    })),
    acceptedDataNeedIds: normalizeStringArray(manifest.acceptedDataNeedIds ?? []),
    apiAcceptedDataNeedIds: manifest.apiAcceptedDataNeedIds
      ? normalizeStringArray(manifest.apiAcceptedDataNeedIds)
      : undefined,
    apiUnresolvedDataNeedIds: manifest.apiUnresolvedDataNeedIds
      ? normalizeStringArray(manifest.apiUnresolvedDataNeedIds)
      : undefined,
    validationStatus: manifest.validationStatus,
    declaredScopeReady:
      typeof manifest.declaredScopeReady === "boolean"
        ? manifest.declaredScopeReady
        : Boolean((manifest as unknown as Record<string, unknown>).fullRefitReady ?? manifest.readyForNextStage),
    missingRequired: normalizeStringArray(manifest.missingRequired ?? []),
    missingOptional: normalizeStringArray(manifest.missingOptional ?? []),
    readyForNextStage: Boolean(manifest.readyForNextStage),
    summary: normalizeScientificPlainText(manifest.summary ?? ""),
  };
}

function normalizeCalculationNeedCheckArtifact(
  artifact?: ResearchCalculationNeedCheckArtifact,
): ResearchCalculationNeedCheckArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  const preserveStringArray = (values: unknown): string[] =>
    Array.isArray(values)
      ? values.map((entry) => String(entry ?? "").trim()).filter(Boolean)
      : [];
  const assumptionClasses = (artifact.assumptionClasses ?? []).map((entry, index) => ({
    id: String(entry?.id ?? `A${index + 1}`).trim(),
    label: String(entry?.label ?? "").trim(),
    provenance: String(entry?.provenance ?? "").trim(),
    assumptions: preserveStringArray(entry?.assumptions),
    comparisonRequired: entry?.comparisonRequired === true,
  }));
  const numericalSpecification = artifact.numericalSpecification
    ? {
        equations: preserveStringArray(artifact.numericalSpecification.equations),
        dimensionlessVariables: preserveStringArray(artifact.numericalSpecification.dimensionlessVariables),
        boundaryInitialConditions: preserveStringArray(artifact.numericalSpecification.boundaryInitialConditions),
        branchParameterizations: preserveStringArray(artifact.numericalSpecification.branchParameterizations),
        eventConditions: preserveStringArray(artifact.numericalSpecification.eventConditions),
        convergenceRequirements: preserveStringArray(artifact.numericalSpecification.convergenceRequirements),
        outputContracts: preserveStringArray(artifact.numericalSpecification.outputContracts),
      }
    : undefined;
  const scopeReconciliation = artifact.scopeReconciliation
    ? {
        contractedScope: String(artifact.scopeReconciliation.contractedScope ?? "").trim(),
        effectiveScope: String(artifact.scopeReconciliation.effectiveScope ?? "").trim(),
        differences: preserveStringArray(artifact.scopeReconciliation.differences),
        noveltyRefreshRequired: artifact.scopeReconciliation.noveltyRefreshRequired === true,
      }
    : undefined;

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    originalSelectedIdeaTitle: normalizeScientificPlainText(
      artifact.originalSelectedIdeaTitle ?? artifact.selectedIdeaTitle ?? "",
    ),
    researchTargetTitle: normalizeScientificPlainText(
      artifact.researchTargetTitle ?? artifact.selectedIdeaTitle ?? "",
    ),
    researchTargetSummary: normalizeScientificPlainText(artifact.researchTargetSummary ?? ""),
    derivationId: String(artifact.derivationId ?? "").trim(),
    derivationTitle: normalizeScientificPlainText(artifact.derivationTitle ?? ""),
    status: artifact.status ?? "blocked_return_to_derivation",
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    requiredCalculations: normalizeStringArray(artifact.requiredCalculations ?? []),
    prohibitedCalculations: normalizeStringArray(artifact.prohibitedCalculations ?? []),
    requiredInputs: normalizeStringArray(artifact.requiredInputs ?? []),
    expectedOutputs: normalizeStringArray(artifact.expectedOutputs ?? []),
    readinessChecks: normalizeStringArray(artifact.readinessChecks ?? []),
    assumptionClasses,
    numericalSpecification,
    scopeReconciliation,
    repairRoute:
      artifact.repairRoute === "Derivation Plan" ||
      artifact.repairRoute === "Data Intake Validation"
        ? artifact.repairRoute
        : "none",
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeIdea(idea: ResearchIdea): ResearchIdea {
  return {
    ...idea,
    title: normalizeScientificPlainText(idea.title ?? ""),
    summary: normalizeScientificPlainText(idea.summary ?? ""),
    motivation: normalizeScientificPlainText(idea.motivation ?? ""),
    firstStep: normalizeScientificPlainText(idea.firstStep ?? ""),
    risks: normalizeScientificPlainText(idea.risks ?? ""),
    requiredSourceData: normalizeScientificPlainText(idea.requiredSourceData ?? ""),
    optionalData: normalizeScientificPlainText(idea.optionalData ?? ""),
    dataSufficiency: normalizeScientificPlainText(idea.dataSufficiency ?? ""),
    scientificTargetIdentityProjection: idea.scientificTargetIdentityProjection
      ? structuredClone(idea.scientificTargetIdentityProjection)
      : undefined,
    revisionNote: normalizeScientificPlainText(idea.revisionNote ?? ""),
    sourcePaperSummary: normalizeScientificPlainText(idea.sourcePaperSummary ?? ""),
    references: (idea.references ?? []).map((reference) => normalizeReference(reference)),
    aiScores: idea.aiScores ?? [],
    aggregateScore: idea.aggregateScore ?? emptyIdeaScore(),
  };
}

function normalizeIdeaSelectionContract(
  contract?: ResearchIdeaSelectionContract,
): ResearchIdeaSelectionContract | undefined {
  if (
    !contract ||
    (
      contract.schemaVersion !== "autophysicist-idea-selection-v1" &&
      contract.schemaVersion !== "autophysicist-idea-selection-v2"
    )
  ) {
    return undefined;
  }
  // The Idea Selection contract is scientific authority, not display text.
  // Persist it losslessly: validators own enum/count/type legality and must fail
  // closed before commit. Storage must never truncate, coerce, deduplicate, or
  // default an invalid authored value into a legal-looking contract.
  return structuredClone(contract);
}

function normalizeIdeaLedgerEntry(entry: ResearchIdeaLedgerEntry): ResearchIdeaLedgerEntry {
  const statusSet = new Set<ResearchIdeaLedgerEntry["status"]>([
    "generated",
    "prior_art_passed",
    "prior_art_unverified",
    "prior_art_provisional",
    "prior_art_rejected",
    "selected",
    "not_selected",
  ]);
  const status = statusSet.has(entry.status) ? entry.status : "generated";
  return {
    id: entry.id?.trim() || randomUUID(),
    ideaId: entry.ideaId?.trim() || undefined,
    title: normalizeScientificPlainText(entry.title ?? ""),
    explanation: normalizeScientificPlainText(entry.explanation ?? ""),
    proposerLabel: normalizeScientificPlainText(entry.proposerLabel ?? ""),
    status,
    reason: normalizeScientificPlainText(entry.reason ?? ""),
    overlapSummary: normalizeScientificPlainText(entry.overlapSummary ?? ""),
    scoreSummary: normalizeScientificPlainText(entry.scoreSummary ?? ""),
    rank: typeof entry.rank === "number" && Number.isFinite(entry.rank) ? Math.max(1, Math.round(entry.rank)) : undefined,
    round: typeof entry.round === "number" && Number.isFinite(entry.round) ? Math.max(1, Math.round(entry.round)) : undefined,
    createdAt: entry.createdAt || new Date().toISOString(),
  };
}

function normalizePlan(plan: ResearchPlan): ResearchPlan {
  const normalizeList = (items: string[] | undefined): string[] =>
    (items ?? []).map((item) => normalizeScientificPlainText(item)).filter(Boolean);
  const stripLegacyPrefix = (value: string): string =>
    normalizeScientificPlainText(
      value
        .replace(/^task\s*\d+\s*[-:]\s*/i, "")
        .replace(/^gate\s*\d+\s*[-:]\s*/i, ""),
    );
  const legacySteps = normalizeList(plan.steps);
  const legacyCheckpoints = normalizeList(plan.checkpoints);
  const derivationFlow = normalizeList(plan.derivationFlow);
  const dataRequirements = normalizeList(plan.dataRequirements);
  const computationPlan = normalizeList(plan.computationPlan);
  const checks = normalizeList(plan.checks);

  if (!derivationFlow.length && !dataRequirements.length && !computationPlan.length) {
    for (const step of legacySteps) {
      const lowered = step.toLowerCase();
      if (/\b(?:input|data|source|variable|unit|provenance|contract|dataset)\b/.test(lowered)) {
        dataRequirements.push(stripLegacyPrefix(step));
        continue;
      }
      if (/\b(?:program|computation|computational|numerical|pipeline|script|figure|table|output|artifact)\b/.test(lowered)) {
        computationPlan.push(stripLegacyPrefix(step));
        continue;
      }
      derivationFlow.push(stripLegacyPrefix(step));
    }
  }

  const normalizedChecks = checks.length ? checks : legacyCheckpoints.map((item) => stripLegacyPrefix(item));
  const derivedLegacySteps = [
    ...derivationFlow.map((item) => `Derivation: ${item}`),
    ...dataRequirements.map((item) => `Data: ${item}`),
    ...computationPlan.map((item) => `Computation: ${item}`),
  ];
  const derivedLegacyCheckpoints = normalizedChecks.map((item) => `Check: ${item}`);

  return {
    ...plan,
    title: normalizeScientificPlainText(plan.title ?? ""),
    summary: normalizeScientificPlainText(plan.summary ?? ""),
    derivationFlow,
    dataRequirements,
    computationPlan,
    checks: normalizedChecks,
    steps: legacySteps.length ? legacySteps : derivedLegacySteps,
    checkpoints: legacyCheckpoints.length ? legacyCheckpoints : derivedLegacyCheckpoints,
    risks: normalizeScientificPlainText(plan.risks ?? ""),
    revisionNote: normalizeScientificPlainText(plan.revisionNote ?? ""),
    aiScores: plan.aiScores ?? [],
    aggregateScore: plan.aggregateScore ?? emptyPlanScore(),
  };
}

function stripMarkdownCodeFenceShell(value: string): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return "";
  }

  const fencedMatch = trimmed.match(/^```(?:json|latex|markdown|text)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim();
  }

  return trimmed
    .replace(/^```(?:json|latex|markdown|text)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function looksLikeStructuredArtifactNoise(value: string): boolean {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return false;
  }

  return (
    /^```(?:json|latex|markdown|text)?$/i.test(trimmed) ||
    /^```(?:json|latex|markdown|text)?/i.test(trimmed) ||
    /^[{[]$/.test(trimmed) ||
    /^"?\s*(?:title|summary|derivation|equations|symbolTable|dataRequirements|computationTargets|checks|revisionNote)"?\s*:/i.test(
      trimmed,
    )
  );
}

function normalizeScientificStringArray(values: unknown): string[] {
  return Array.isArray(values)
    ? values
        .map((item) => normalizeScientificPlainText(String(item ?? "")))
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
}

function tryParseEmbeddedDerivationPayload(
  value: string,
): Partial<
  Pick<
    ResearchDerivationNote,
    "title" | "summary" | "derivation" | "equations" | "symbolTable" | "dataRequirements" | "computationTargets" | "checks" | "revisionNote"
  >
> | null {
  const stripped = stripMarkdownCodeFenceShell(value);
  if (!stripped || !/^[{[]/.test(stripped)) {
    return null;
  }

  try {
    const parsed = JSON.parse(stripped) as Record<string, unknown>;
    return {
      title: normalizeScientificPlainText(String(parsed.title ?? "")),
      summary: normalizeScientificPlainText(String(parsed.summary ?? "")),
      derivation: normalizeScientificPlainText(String(parsed.derivation ?? "")),
      equations: normalizeScientificStringArray(parsed.equations),
      symbolTable: normalizeScientificStringArray(parsed.symbolTable),
      dataRequirements: normalizeScientificStringArray(parsed.dataRequirements),
      computationTargets: normalizeScientificStringArray(parsed.computationTargets),
      checks: normalizeScientificStringArray(parsed.checks),
      revisionNote: normalizeScientificPlainText(String(parsed.revisionNote ?? "")),
    };
  } catch {
    return null;
  }
}

function normalizeDerivation(derivation: ResearchDerivationNote): ResearchDerivationNote {
  const parsedPayload = tryParseEmbeddedDerivationPayload(derivation.derivation ?? "");
  const normalizedTitle = normalizeScientificPlainText(derivation.title ?? "");
  const normalizedSummary = normalizeScientificPlainText(derivation.summary ?? "");
  const normalizedDerivation = normalizeScientificPlainText(derivation.derivation ?? "");
  const shouldRecoverFromPayload =
    looksLikeStructuredArtifactNoise(normalizedTitle) ||
    looksLikeStructuredArtifactNoise(normalizedSummary) ||
    /^```(?:json|latex|markdown|text)?/i.test(String(derivation.derivation ?? "").trim());

  return {
    ...derivation,
    title:
      (shouldRecoverFromPayload ? parsedPayload?.title : "")?.trim() ||
      normalizedTitle ||
      parsedPayload?.title?.trim() ||
      "Untitled derivation note",
    summary:
      (shouldRecoverFromPayload ? parsedPayload?.summary : "")?.trim() ||
      normalizedSummary ||
      parsedPayload?.summary?.trim() ||
      "",
    derivation:
      (shouldRecoverFromPayload ? parsedPayload?.derivation : "")?.trim() ||
      normalizedDerivation ||
      parsedPayload?.derivation?.trim() ||
      "",
    equations:
      (shouldRecoverFromPayload ? parsedPayload?.equations : undefined) ??
      normalizeScientificStringArray(derivation.equations),
    symbolTable:
      (shouldRecoverFromPayload ? parsedPayload?.symbolTable : undefined) ??
      normalizeScientificStringArray(derivation.symbolTable),
    dataRequirements:
      (shouldRecoverFromPayload ? parsedPayload?.dataRequirements : undefined) ??
      normalizeScientificStringArray(derivation.dataRequirements),
    computationTargets:
      (shouldRecoverFromPayload ? parsedPayload?.computationTargets : undefined) ??
      normalizeScientificStringArray(derivation.computationTargets),
    checks:
      (shouldRecoverFromPayload ? parsedPayload?.checks : undefined) ??
      normalizeScientificStringArray(derivation.checks),
    figurePlan: (derivation.figurePlan ?? []).map((item) => normalizeScientificPlainText(item)),
    revisionNote:
      (shouldRecoverFromPayload ? parsedPayload?.revisionNote : "")?.trim() ||
      normalizeScientificPlainText(derivation.revisionNote ?? ""),
    aiScores: derivation.aiScores ?? [],
    aggregateScore: derivation.aggregateScore ?? emptyDerivationScore(),
  };
}

function normalizeDataArtifact(dataArtifact: ResearchDataArtifact): ResearchDataArtifact {
  return {
    ...dataArtifact,
    title: dataArtifact.title ?? "",
    summary: dataArtifact.summary ?? "",
    dataRequired: dataArtifact.dataRequired ?? false,
    skipReason: dataArtifact.skipReason ?? "",
    collectionPlan: dataArtifact.collectionPlan ?? [],
    sources: (dataArtifact.sources ?? []).map((reference) => normalizeReference(reference)),
    figureExtractionTargets: dataArtifact.figureExtractionTargets ?? [],
    generatedDataFiles: dataArtifact.generatedDataFiles ?? [],
    generatedDataEntries: (dataArtifact.generatedDataEntries ?? []).map((entry) => normalizeGeneratedDataEntry(entry)),
    datasetContracts: (dataArtifact.datasetContracts ?? []).map((contract) => normalizeDatasetContract(contract)),
    generatedDataSummary: dataArtifact.generatedDataSummary ?? "",
    generatedDataWarnings: dataArtifact.generatedDataWarnings ?? [],
    revisionNote: dataArtifact.revisionNote ?? "",
  };
}

function normalizeProgramPlanArtifact(programPlan: ResearchProgramPlanArtifact): ResearchProgramPlanArtifact {
  const normalizedProgramSteps = (programPlan.programSteps ?? []).map((step, index) => ({
    id: step.id || `step_${index + 1}`,
    title: step.title ?? "",
    goal: step.goal ?? "",
    requiredLocalInputs: step.requiredLocalInputs ?? [],
    codeScope: step.codeScope ?? "",
    expectedOutputs: step.expectedOutputs ?? [],
    acceptanceChecks: step.acceptanceChecks ?? [],
    fallback: step.fallback ?? "",
    ...(Object.prototype.hasOwnProperty.call(step, "authorizedCalculationIds")
      ? { authorizedCalculationIds: step.authorizedCalculationIds ?? [] }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(step, "materializationIds")
      ? { materializationIds: step.materializationIds ?? [] }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(step, "outputIds")
      ? { outputIds: step.outputIds ?? [] }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(step, "executionBindingIds")
      ? { executionBindingIds: step.executionBindingIds ?? [] }
      : {}),
  }));
  return {
    ...programPlan,
    title: programPlan.title ?? "",
    summary: programPlan.summary ?? "",
    objective: programPlan.objective ?? "",
    programSteps: normalizedProgramSteps,
    finalOutputs: programPlan.finalOutputs ?? programPlan.expectedOutputs ?? [],
    globalConstraints: programPlan.globalConstraints ?? programPlan.implementationConstraints ?? [],
    implementationStrategy: programPlan.implementationStrategy ?? [],
    requiredLocalInputs: programPlan.requiredLocalInputs ?? [],
    requiredDataBindings: programPlan.requiredDataBindings ?? [],
    implementationConstraints: programPlan.implementationConstraints ?? [],
    expectedOutputs: programPlan.expectedOutputs ?? [],
    smokeTestChecklist: programPlan.smokeTestChecklist ?? [],
    revisionNote: programPlan.revisionNote ?? "",
  };
}

function normalizeGeneratedDataEntry(entry: ResearchGeneratedDataEntry): ResearchGeneratedDataEntry {
  return {
    path: entry.path ?? "",
    kind: entry.kind ?? "data-file",
    sourceDocumentName: entry.sourceDocumentName ?? undefined,
    sourcePageLabel: entry.sourcePageLabel ?? undefined,
    sourceFigureLabel: entry.sourceFigureLabel ?? undefined,
    variables: entry.variables ?? [],
    note: entry.note ?? undefined,
    unitNotes: entry.unitNotes ?? undefined,
  };
}

function normalizeDatasetContract(
  contract: NonNullable<ResearchDataArtifact["datasetContracts"]>[number],
): NonNullable<ResearchDataArtifact["datasetContracts"]>[number] {
  return {
    label: contract.label ?? "",
    purpose: contract.purpose ?? "",
    sourceType: contract.sourceType ?? "unknown",
    requiredVariables: contract.requiredVariables ?? [],
    preferredFiles: contract.preferredFiles ?? [],
    provenance: contract.provenance ?? undefined,
    notes: contract.notes ?? undefined,
  };
}

function normalizeCitationPlanEntry(entry: ResearchCitationPlanEntry): ResearchCitationPlanEntry {
  return {
    bucket: entry.bucket ?? "directly_related",
    label: entry.label ?? "",
    rationale: entry.rationale ?? "",
    targetSections: entry.targetSections ?? [],
    minimumCitationCount: entry.minimumCitationCount ?? 1,
    references: (entry.references ?? []).map((reference) => normalizeReference(reference)),
  };
}

function normalizeProgram(program: ResearchProgramDraft): ResearchProgramDraft {
  const rawFiles = Array.isArray(program.files) ? program.files : [];
  const pythonArtifact = rawFiles.find((file) => file?.type === "python");
  const notebookArtifact = rawFiles.find((file) => file?.type === "notebook");
  const rawNotebook = program.notebook ?? "";
  const rawCode = (program.code ?? "").trim();
  const embeddedCode = extractEmbeddedProgramCode(rawCode);
  const notebookDerivedCode = extractCodeFromProgramNotebook(notebookArtifact?.content ?? "");
  const rawNotebookDerivedCode = extractCodeFromProgramNotebook(rawNotebook);
  const codeCandidates = [
    extractEmbeddedProgramCode(pythonArtifact?.content ?? ""),
    extractEmbeddedProgramCode(notebookArtifact?.content ?? ""),
    embeddedCode,
    extractEmbeddedProgramCode(notebookDerivedCode),
    notebookDerivedCode,
    extractEmbeddedProgramCode(rawNotebookDerivedCode),
    rawNotebookDerivedCode,
    rawCode,
  ].map((candidate) => normalizeAsciiProgramCode(candidate));
  const recoveredCode =
    codeCandidates.find((candidate) => candidate.trim() && !looksLikeSerializedProgramEnvelope(candidate)) ||
    codeCandidates.find((candidate) => candidate.trim()) ||
    "";
  const notebook =
    extractEmbeddedProgramNotebook(
      pythonArtifact?.content ?? "",
      program.title ?? "",
      program.summary ?? "",
      recoveredCode,
    ) ||
    extractEmbeddedProgramNotebook(
      notebookArtifact?.content ?? "",
      program.title ?? "",
      program.summary ?? "",
      recoveredCode,
    ) ||
    extractEmbeddedProgramNotebook(rawCode, program.title ?? "", program.summary ?? "", recoveredCode) ||
    extractEmbeddedProgramNotebook(rawNotebook, program.title ?? "", program.summary ?? "", recoveredCode) ||
    (looksLikeSerializedProgramEnvelope(rawNotebook)
      ? buildProgramNotebookJson(program.title ?? "", program.summary ?? "", recoveredCode)
      : rawNotebook);
  const normalizedFiles = normalizeProgramFiles(
    program.files,
    program.title ?? "",
    program.summary ?? "",
    recoveredCode,
    notebook,
  );
  const pythonFile = normalizedFiles.find((file) => file.type === "python");
  const notebookFile = normalizedFiles.find((file) => file.type === "notebook");
  return {
    ...program,
    title: program.title ?? "",
    summary: program.summary ?? "",
    language: program.language ?? "python",
    code: pythonFile?.content ?? recoveredCode,
    notebook: notebookFile?.content ?? notebook,
    files: normalizedFiles,
    outputs: program.outputs ?? [],
    revisionNote: program.revisionNote ?? "",
    aiScores: program.aiScores ?? [],
    aggregateScore: program.aggregateScore ?? emptyProgramScore(),
  };
}

function normalizePaperSectionRevisionTaskDetails(
  details?: ResearchPaperDraft["sectionRevisionTaskDetails"],
): NonNullable<ResearchPaperDraft["sectionRevisionTaskDetails"]> {
  return (details ?? [])
    .map((detail) => ({
      section: detail?.section?.trim() ?? "",
      issue: detail?.issue?.trim() ?? "",
      action: detail?.action?.trim() ?? "",
    }))
    .filter((detail) => detail.section || detail.issue || detail.action);
}

function normalizePaper(paper: ResearchPaperDraft): ResearchPaperDraft {
  return {
    ...paper,
    title: paper.title ?? "",
    abstract: paper.abstract ?? "",
    latex: paper.latex ?? "",
    sectionHeadings: paper.sectionHeadings ?? [],
    sectionCoverageNote: paper.sectionCoverageNote ?? "",
    sectionRevisionTasks: paper.sectionRevisionTasks ?? [],
    sectionRevisionTaskDetails: normalizePaperSectionRevisionTaskDetails(paper.sectionRevisionTaskDetails),
    revisionNote: paper.revisionNote ?? "",
    aiScores: paper.aiScores ?? [],
    aggregateScore: paper.aggregateScore ?? emptyPaperScore(),
  };
}

function normalizeArtifactPolicyStamp(stamp?: ResearchArtifactPolicyStamp): ResearchArtifactPolicyStamp | undefined {
  if (!stamp) {
    return undefined;
  }

  const readiness = ["internal_draft", "arxiv_ready", "journal_ready"].includes(stamp.manuscriptReadiness)
    ? stamp.manuscriptReadiness
    : "internal_draft";
  return {
    policyVersion: String(stamp.policyVersion ?? "autophysicist-output-policy-v2"),
    programLanguage: "python",
    figureFormat: ".pdf",
    manuscriptReadiness: readiness,
    generatedAt: stamp.generatedAt ?? new Date().toISOString(),
    note: normalizeScientificPlainText(stamp.note ?? "Executable programs must be Python .py files; generated figure assets must be PDF files."),
  };
}

function normalizeExportArtifact(exportArtifact?: ResearchExportArtifact): ResearchExportArtifact | undefined {
  if (!exportArtifact) {
    return undefined;
  }

  return {
    status: exportArtifact.status ?? "pending",
    artifactPolicy: normalizeArtifactPolicyStamp(exportArtifact.artifactPolicy),
    notePath: exportArtifact.notePath,
    programPath: exportArtifact.programPath,
    texPath: exportArtifact.texPath,
    bibPath: exportArtifact.bibPath,
    pdfPath: exportArtifact.pdfPath,
    log: exportArtifact.log,
    generatedAt: exportArtifact.generatedAt,
  };
}

function normalizePaperCheckArtifact(paperCheck?: ResearchPaperCheckArtifact): ResearchPaperCheckArtifact | undefined {
  if (!paperCheck) {
    return undefined;
  }

  return {
    status: paperCheck.status ?? "failed",
    checkedAt: paperCheck.checkedAt ?? new Date().toISOString(),
    summary: paperCheck.summary ?? "",
    overlapSummary: paperCheck.overlapSummary ?? "",
    formatPass: paperCheck.formatPass ?? false,
    originalityPass: paperCheck.originalityPass ?? false,
    citationCount: Math.max(0, Math.round(paperCheck.citationCount ?? 0)),
    targetCitationCount: Math.max(0, Math.round(paperCheck.targetCitationCount ?? 0)),
    localIssues: paperCheck.localIssues ?? [],
    missingCitationKeys: paperCheck.missingCitationKeys ?? [],
    technicalIssues: paperCheck.technicalIssues ?? [],
    scholarlyIssues: paperCheck.scholarlyIssues ?? [],
    technicalActions: paperCheck.technicalActions ?? [],
    scholarlyActions: paperCheck.scholarlyActions ?? [],
  };
}

function normalizeProgramCheckArtifact(
  programCheck?: ResearchProgramCheckArtifact,
): ResearchProgramCheckArtifact | undefined {
  if (!programCheck) {
    return undefined;
  }

  return {
    status: programCheck.status ?? "failed",
    checkedAt: programCheck.checkedAt ?? new Date().toISOString(),
    summary: programCheck.summary ?? "",
    programId: programCheck.programId ?? "",
    generatedFileCount: Math.max(0, Math.round(programCheck.generatedFileCount ?? 0)),
    expectedOutputCount: Math.max(0, Math.round(programCheck.expectedOutputCount ?? 0)),
    datasetContractCount: Math.max(0, Math.round(programCheck.datasetContractCount ?? 0)),
    technicalIssues: programCheck.technicalIssues ?? [],
    scholarlyIssues: programCheck.scholarlyIssues ?? [],
    technicalActions: programCheck.technicalActions ?? [],
    scholarlyActions: programCheck.scholarlyActions ?? [],
    repairRoute:
      programCheck.repairRoute === "derivation_plan" ||
      programCheck.repairRoute === "programming_plan" ||
      programCheck.repairRoute === "code_generation"
        ? programCheck.repairRoute
        : undefined,
  };
}

export function normalizeComputationReviewArtifactForPersistence(
  artifact?: ResearchComputationReviewArtifact,
): ResearchComputationReviewArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  return {
    id: artifact.id ?? randomUUID(),
    checkedAt: artifact.checkedAt ?? new Date().toISOString(),
    status: artifact.status === "needs_repair" ? "needs_repair" : "passed",
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    programId: artifact.programId,
    programTitle: normalizeScientificPlainText(artifact.programTitle ?? ""),
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    checkedOutputs: (artifact.checkedOutputs ?? []).map((entry) => String(entry ?? "")).filter(Boolean),
    missingOutputs: (artifact.missingOutputs ?? []).map((entry) => String(entry ?? "")).filter(Boolean),
    passedChecks: (artifact.passedChecks ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    failedChecks: (artifact.failedChecks ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    supplementalComputations: (artifact.supplementalComputations ?? [])
      .map((entry) => String(entry ?? "").trim())
      .filter(Boolean),
    allowedEvidence: (artifact.allowedEvidence ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    forbiddenClaims: (artifact.forbiddenClaims ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    manuscriptUse: (artifact.manuscriptUse ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    journalLevelStatus:
      artifact.journalLevelStatus === "needs_repair"
        ? "needs_repair"
        : artifact.journalLevelStatus === "minor_revision"
          ? "minor_revision"
          : artifact.journalLevelStatus === "journal_ready"
            ? "journal_ready"
            : undefined,
    journalLevelIssues: (artifact.journalLevelIssues ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    requiredJournalActions: (artifact.requiredJournalActions ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    journalLevelChecks: (artifact.journalLevelChecks ?? [])
      .map((entry) => String(entry ?? "").trim())
      .filter(Boolean),
    preRegistrationAudit: (artifact.preRegistrationAudit ?? [])
      .map((entry) => String(entry ?? "").trim())
      .filter(Boolean),
    figureAudit: (artifact.figureAudit ?? [])
      .filter((entry) => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        path: String(entry.path ?? "").trim(),
        pdfIntegrityStatus: String(entry.pdfIntegrityStatus ?? "").trim(),
        structuredEvidenceStatus: String(entry.structuredEvidenceStatus ?? "").trim(),
        directVisualInspectionStatus: String(entry.directVisualInspectionStatus ?? "").trim(),
        manuscriptReadiness: String(entry.manuscriptReadiness ?? "").trim(),
        notes: (entry.notes ?? []).map((note) => String(note ?? "").trim()).filter(Boolean),
      })),
    visualInspectionLimitations: (artifact.visualInspectionLimitations ?? [])
      .map((entry) => String(entry ?? "").trim())
      .filter(Boolean),
    contractCriteriaAudit: (artifact.contractCriteriaAudit ?? [])
      .filter((entry) => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        criterionId: String(entry.criterionId ?? "").trim(),
        criterion: String(entry.criterion ?? "").trim(),
        status:
          entry.status === "met" ||
          entry.status === "partially_met" ||
          entry.status === "not_met" ||
          entry.status === "not_applicable"
            ? entry.status
            : "not_met",
        evidence: (entry.evidence ?? []).map((item) => String(item ?? "").trim()).filter(Boolean),
        consequence: String(entry.consequence ?? "").trim(),
      })),
    centralClaimStatus:
      artifact.centralClaimStatus === "preserved" ||
      artifact.centralClaimStatus === "materially_narrowed" ||
      artifact.centralClaimStatus === "failed"
        ? artifact.centralClaimStatus
        : undefined,
    minimumPublishableProjectStatus:
      artifact.minimumPublishableProjectStatus === "met" ||
      artifact.minimumPublishableProjectStatus === "not_met_repairable" ||
      artifact.minimumPublishableProjectStatus === "not_met_requires_retargeting"
        ? artifact.minimumPublishableProjectStatus
        : undefined,
    implementationValidityStatus:
      artifact.implementationValidityStatus === "validated" ||
      artifact.implementationValidityStatus === "unresolved" ||
      artifact.implementationValidityStatus === "failed"
        ? artifact.implementationValidityStatus
        : undefined,
    negativeResultStatus:
      artifact.negativeResultStatus === "not_applicable" ||
      artifact.negativeResultStatus === "scientifically_interpretable" ||
      artifact.negativeResultStatus === "validation_failure_only"
        ? artifact.negativeResultStatus
        : undefined,
    scopeChangeRequired:
      typeof artifact.scopeChangeRequired === "boolean" ? artifact.scopeChangeRequired : undefined,
    blockingFailure: typeof artifact.blockingFailure === "boolean" ? artifact.blockingFailure : undefined,
    repairRoute:
      artifact.repairRoute === "evidence_ledger" ||
      artifact.repairRoute === "idea_generation" ||
      artifact.repairRoute === "research_target_contract" ||
      artifact.repairRoute === "data_need_check" ||
      artifact.repairRoute === "derivation_plan" ||
      artifact.repairRoute === "calculation_need_check" ||
      artifact.repairRoute === "programming_plan" ||
      artifact.repairRoute === "code_generation" ||
      artifact.repairRoute === "program_execution"
        ? artifact.repairRoute
        : undefined,
    repairAttempt: Number.isFinite(Number(artifact.repairAttempt))
      ? clampValidationGateRepairRounds(artifact.repairAttempt)
      : undefined,
    maxRepairAttempts: Number.isFinite(Number(artifact.maxRepairAttempts))
      ? clampValidationGateRepairRounds(artifact.maxRepairAttempts)
      : undefined,
    forcedProceedAfterMaxRepairs:
      typeof artifact.forcedProceedAfterMaxRepairs === "boolean"
        ? artifact.forcedProceedAfterMaxRepairs
        : undefined,
    allowedToProceed: typeof artifact.allowedToProceed === "boolean" ? artifact.allowedToProceed : undefined,
    artifactReadiness: typeof artifact.artifactReadiness === "string" ? artifact.artifactReadiness.trim() : undefined,
    projectPublicationReadiness:
      typeof artifact.projectPublicationReadiness === "string"
        ? artifact.projectPublicationReadiness.trim()
        : undefined,
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeEvidenceLedgerArtifact(
  artifact?: ResearchEvidenceLedgerArtifact,
): ResearchEvidenceLedgerArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  const rawRepairRoute = String(artifact.repairRoute ?? "").trim();
  const repairRoute: ResearchEvidenceLedgerArtifact["repairRoute"] =
    rawRepairRoute === "research_contract"
      ? "research_target_contract"
      : rawRepairRoute === "claim_evidence_contract" ||
          rawRepairRoute === "research_target_contract" ||
          rawRepairRoute === "data_need_check" ||
          rawRepairRoute === "derivation_plan" ||
          rawRepairRoute === "computation_review"
        ? rawRepairRoute
        : undefined;

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    status: artifact.status === "needs_repair" ? "needs_repair" : "ready_for_claim_reconciliation",
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    entries: (artifact.entries ?? [])
      .filter((entry) => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        id: entry.id?.trim() || randomUUID(),
        kind: ["source", "data", "derivation", "program", "review"].includes(entry.kind) ? entry.kind : "review",
        title: normalizeScientificPlainText(entry.title ?? ""),
        status: ["accepted", "limited", "blocked"].includes(entry.status) ? entry.status : "limited",
        evidencePath: normalizeEvidenceLedgerEntryPath(entry.evidencePath),
        supportsClaims: (entry.supportsClaims ?? [])
          .map((claimId) => normalizeScientificPlainText(String(claimId ?? "")))
          .filter(Boolean),
        limitations: (entry.limitations ?? [])
          .map((limitation) => normalizeScientificPlainText(String(limitation ?? "")))
          .filter(Boolean),
        manuscriptUse: normalizeScientificPlainText(entry.manuscriptUse ?? ""),
      })),
    allowedClaims: (artifact.allowedClaims ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    prohibitedClaims: (artifact.prohibitedClaims ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    unresolvedGaps: (artifact.unresolvedGaps ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    repairRoute,
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeClaimReconciliationArtifact(
  artifact?: ResearchClaimReconciliationArtifact,
): ResearchClaimReconciliationArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    status: artifact.status === "needs_repair" ? "needs_repair" : "ready_for_manuscript_draft",
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    decisions: (artifact.decisions ?? [])
      .filter((entry) => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        id: entry.id?.trim() || randomUUID(),
        sourceClaim: normalizeScientificPlainText(entry.sourceClaim ?? ""),
        decision: ["keep", "downgrade", "delete", "defer"].includes(entry.decision) ? entry.decision : "defer",
        reconciledClaim: normalizeScientificPlainText(entry.reconciledClaim ?? ""),
        evidenceIds: (entry.evidenceIds ?? [])
          .map((evidenceId) => normalizeScientificPlainText(String(evidenceId ?? "")))
          .filter(Boolean),
        objectCoverage: (entry.objectCoverage ?? [])
          .map((coverage) => normalizeScientificPlainText(String(coverage ?? "")))
          .filter(Boolean),
        rationale: normalizeScientificPlainText(entry.rationale ?? ""),
        manuscriptUse: normalizeScientificPlainText(entry.manuscriptUse ?? ""),
      })),
    manuscriptClaimSet: (artifact.manuscriptClaimSet ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    articleClaims: (artifact.articleClaims ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    centralClaim: normalizeScientificPlainText(artifact.centralClaim ?? ""),
    centralClaimOutcome: ["supported", "validated_negative", "inconclusive"].includes(artifact.centralClaimOutcome ?? "")
      ? artifact.centralClaimOutcome
      : undefined,
    secondaryClaims: (artifact.secondaryClaims ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    keyNumbersToReport: (artifact.keyNumbersToReport ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    figureClaimMap: (artifact.figureClaimMap ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    finalScopeNoveltyAssessment: (artifact.finalScopeNoveltyAssessment ?? [])
      .map((entry) => String(entry ?? "").trim())
      .filter(Boolean),
    contractAlignmentStatus: ["aligned", "within_authorized_scope", "requires_retargeting"].includes(
      artifact.contractAlignmentStatus ?? "",
    )
      ? artifact.contractAlignmentStatus
      : undefined,
    centralClaimStatus: ["preserved", "materially_narrowed", "failed"].includes(
      artifact.centralClaimStatus ?? "",
    )
      ? artifact.centralClaimStatus
      : undefined,
    minimumPublishableProjectStatus: ["met", "not_met_repairable", "not_met_requires_retargeting"].includes(
      artifact.minimumPublishableProjectStatus ?? "",
    )
      ? artifact.minimumPublishableProjectStatus
      : undefined,
    implementationValidityStatus: ["validated", "unresolved", "failed"].includes(
      artifact.implementationValidityStatus ?? "",
    )
      ? artifact.implementationValidityStatus
      : undefined,
    scopeChangeRequired:
      typeof artifact.scopeChangeRequired === "boolean" ? artifact.scopeChangeRequired : undefined,
    repairRoute: ["manuscript_draft", "research_target_contract", "idea_generation", "computation_review"].includes(
      artifact.repairRoute ?? "",
    )
      ? artifact.repairRoute
      : undefined,
    limitationsToState: (artifact.limitationsToState ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    doNotPhraseAs: (artifact.doNotPhraseAs ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    guardrails: (artifact.guardrails ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    removedOrForbiddenClaims: (artifact.removedOrForbiddenClaims ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    requiredLimitations: (artifact.requiredLimitations ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    unresolvedGaps: (artifact.unresolvedGaps ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeManuscriptReviewArtifact(
  artifact?: ResearchManuscriptReviewArtifact,
): ResearchManuscriptReviewArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    artifactPolicy: normalizeArtifactPolicyStamp(artifact.artifactPolicy),
    status:
      artifact.status === "needs_revision"
        ? "needs_revision"
        : artifact.status === "passed_clean"
          ? "passed_clean"
          : artifact.status === "passed_with_advisories"
            ? "passed_with_advisories"
            : "passed_with_minor_issues",
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    manuscriptDraftId: artifact.manuscriptDraftId,
    manuscriptTitle: normalizeScientificPlainText(artifact.manuscriptTitle ?? ""),
    manuscriptReadiness: ["internal_draft", "arxiv_ready", "journal_ready"].includes(artifact.manuscriptReadiness ?? "")
      ? artifact.manuscriptReadiness
      : undefined,
    journalLevelStatus:
      artifact.journalLevelStatus === "needs_repair"
        ? "needs_repair"
        : artifact.journalLevelStatus === "minor_revision"
          ? "minor_revision"
          : artifact.journalLevelStatus === "journal_ready"
            ? "journal_ready"
            : undefined,
    journalLevelIssues: (artifact.journalLevelIssues ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    requiredJournalActions: (artifact.requiredJournalActions ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    journalLevelChecks: (artifact.journalLevelChecks ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    contractAlignmentStatus: ["aligned", "materially_changed", "failed"].includes(
      artifact.contractAlignmentStatus ?? "",
    )
      ? artifact.contractAlignmentStatus
      : undefined,
    scientificContributionReadiness: ["journal_sufficient", "arxiv_only", "internal_only"].includes(
      artifact.scientificContributionReadiness ?? "",
    )
      ? artifact.scientificContributionReadiness
      : undefined,
    implementationValidityStatus: ["validated", "unresolved", "failed"].includes(
      artifact.implementationValidityStatus ?? "",
    )
      ? artifact.implementationValidityStatus
      : undefined,
    centralClaimStatus: ["preserved", "materially_narrowed", "failed"].includes(
      artifact.centralClaimStatus ?? "",
    )
      ? artifact.centralClaimStatus
      : undefined,
    minimumPublishableProjectStatus: [
      "met",
      "not_met_repairable",
      "not_met_requires_retargeting",
    ].includes(artifact.minimumPublishableProjectStatus ?? "")
      ? artifact.minimumPublishableProjectStatus
      : undefined,
    citationCoverageStatus: ["covered", "incomplete", "not_applicable"].includes(
      artifact.citationCoverageStatus ?? "",
    )
      ? artifact.citationCoverageStatus
      : undefined,
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    passedChecks: (artifact.passedChecks ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    failedChecks: (artifact.failedChecks ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    refereeFindings: (artifact.refereeFindings ?? [])
      .filter((entry) => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        severity: ["blocking", "major", "minor", "observation"].includes(entry.severity)
          ? entry.severity
          : "observation",
        category: normalizeScientificPlainText(entry.category ?? ""),
        location: normalizeScientificPlainText(entry.location ?? ""),
        finding: normalizeScientificPlainText(entry.finding ?? ""),
        requiredAction: normalizeScientificPlainText(entry.requiredAction ?? ""),
        repairTarget: normalizeScientificPlainText(entry.repairTarget ?? ""),
      })),
    advisories: Array.isArray(artifact.advisories)
      ? artifact.advisories
          .filter((entry) => Boolean(entry && typeof entry === "object"))
          .map((entry) => ({
            id: normalizeScientificPlainText(String(entry.id ?? "")),
            text: normalizeScientificPlainText(String(entry.text ?? "")),
            ...(entry.disposition ? { disposition: normalizeScientificPlainText(String(entry.disposition)) } : {}),
          }))
          .filter((entry) => entry.id && entry.text)
      : undefined,
    issues: (artifact.issues ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    requiredActions: (artifact.requiredActions ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    primaryRepairRoute: artifact.primaryRepairRoute
      ? {
          target: normalizeScientificPlainText(artifact.primaryRepairRoute.target ?? ""),
          reason: normalizeScientificPlainText(artifact.primaryRepairRoute.reason ?? ""),
          action: normalizeScientificPlainText(artifact.primaryRepairRoute.action ?? ""),
        }
      : undefined,
    allowedToProceed: Boolean(artifact.allowedToProceed),
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeRepairRouterArtifact(
  artifact?: ResearchRepairRouterArtifact,
): ResearchRepairRouterArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  const routes = (artifact.routes ?? [])
    .filter((entry) => Boolean(entry && typeof entry === "object"))
    .map((entry) => ({
      id: entry.id?.trim() || randomUUID(),
      target: normalizeScientificPlainText(entry.target ?? ""),
      status: ["inactive", "recommended", "required"].includes(entry.status) ? entry.status : "inactive",
      reason: normalizeScientificPlainText(entry.reason ?? ""),
      action: normalizeScientificPlainText(entry.action ?? ""),
    }));

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    artifactPolicy: normalizeArtifactPolicyStamp(artifact.artifactPolicy),
    status: artifact.status === "repair_required" ? "repair_required" : "proceed_with_minor_actions",
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    repairAttempt: Number.isFinite(Number(artifact.repairAttempt)) ? Number(artifact.repairAttempt) : undefined,
    maxRepairAttempts: Number.isFinite(Number(artifact.maxRepairAttempts)) ? Number(artifact.maxRepairAttempts) : undefined,
    forcedProceedToJournalFit: false,
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    routes,
    activeRouteIds: (artifact.activeRouteIds ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    allowedToProceed: Boolean(artifact.allowedToProceed),
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

export function normalizeJournalFitReviewArtifact(
  artifact?: ResearchJournalFitReviewArtifact,
): ResearchJournalFitReviewArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  // Export flags are engine echoes, never a higher authority than an explicit
  // scientific status. Unknown supplied statuses remain conservatively internal.
  const normalizedStatus = parseJournalFitStatus(artifact as unknown as Record<string, unknown>) ?? "internal_only";

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    artifactPolicy: normalizeArtifactPolicyStamp(artifact.artifactPolicy),
    status: normalizedStatus,
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    fitAttempt: Number.isFinite(Number(artifact.fitAttempt)) ? Number(artifact.fitAttempt) : undefined,
    maxFitAttempts: Number.isFinite(Number(artifact.maxFitAttempts)) ? Number(artifact.maxFitAttempts) : undefined,
    forcedProceedToExport: false,
    recommendedTarget: normalizeScientificPlainText(artifact.recommendedTarget ?? ""),
    alternativeTargets: (artifact.alternativeTargets ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    unsuitableTargets: (artifact.unsuitableTargets ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    fitRationale: normalizeScientificPlainText(artifact.fitRationale ?? ""),
    requiredPositioning: (artifact.requiredPositioning ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    risks: (artifact.risks ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    contractAlignmentStatus: ["aligned", "materially_changed", "failed"].includes(
      artifact.contractAlignmentStatus ?? "",
    )
      ? artifact.contractAlignmentStatus
      : undefined,
    implementationValidityStatus: ["validated", "unresolved", "failed"].includes(
      artifact.implementationValidityStatus ?? "",
    )
      ? artifact.implementationValidityStatus
      : undefined,
    scientificContributionReadiness: ["journal_sufficient", "arxiv_only", "internal_only"].includes(
      artifact.scientificContributionReadiness ?? "",
    )
      ? artifact.scientificContributionReadiness
      : undefined,
    submissionBlockers: (artifact.submissionBlockers ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    routes: (artifact.routes ?? [])
      .filter((entry) => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        id: entry.id?.trim() || randomUUID(),
        target: normalizeScientificPlainText(entry.target ?? ""),
        status: ["inactive", "recommended", "required"].includes(entry.status) ? entry.status : "inactive",
        reason: normalizeScientificPlainText(entry.reason ?? ""),
        action: normalizeScientificPlainText(entry.action ?? ""),
      })),
    activeRouteIds: (artifact.activeRouteIds ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    allowedToExport: true,
    allowedInternalExport: true,
    allowedArxivExport: normalizedStatus !== "internal_only",
    allowedJournalSubmission: normalizedStatus === "journal_ready",
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

export function normalizeFinalReportArtifact(
  artifact?: ResearchFinalReportArtifact,
): ResearchFinalReportArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  const rawAchievedLevel = String(
    (artifact as unknown as Record<string, unknown>).achievedLevel ?? artifact.artifactPolicy?.manuscriptReadiness ?? "",
  ).trim().toLowerCase();
  const achievedLevel: ResearchFinalReportArtifact["achievedLevel"] =
    rawAchievedLevel === "journal_ready"
      ? "journal_ready"
      : rawAchievedLevel === "arxiv_ready"
        ? "arxiv_ready"
        : "internal_only";
  const remainingWarnings = (artifact.remainingWarnings ?? [])
    .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
    .filter(Boolean);

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    artifactPolicy: normalizeArtifactPolicyStamp(artifact.artifactPolicy),
    status:
      remainingWarnings.length === 0 && artifact.status === "completed"
        ? "completed"
        : "completed_with_warnings",
    achievedLevel,
    contractAlignmentStatus: ["aligned", "materially_changed", "failed"].includes(
      artifact.contractAlignmentStatus ?? "",
    )
      ? artifact.contractAlignmentStatus
      : undefined,
    implementationValidityStatus: ["validated", "unresolved", "failed"].includes(
      artifact.implementationValidityStatus ?? "",
    )
      ? artifact.implementationValidityStatus
      : undefined,
    scientificContributionReadiness: ["journal_sufficient", "arxiv_only", "internal_only"].includes(
      artifact.scientificContributionReadiness ?? "",
    )
      ? artifact.scientificContributionReadiness
      : undefined,
    submissionBlockers: (artifact.submissionBlockers ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    completedStages: (artifact.completedStages ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    skippedStages: (artifact.skippedStages ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    workflowStageSummary: (artifact.workflowStageSummary ?? [])
      .filter((entry) => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        id: normalizeScientificPlainText(entry.id ?? ""),
        label: normalizeScientificPlainText(entry.label ?? ""),
        status: entry.status === "skipped" ? ("skipped" as const) : ("completed" as const),
        statusLabel: normalizeScientificPlainText(entry.statusLabel ?? ""),
      }))
      .filter((entry) => Boolean(entry.id && entry.label && entry.statusLabel)),
    keyArtifacts: (artifact.keyArtifacts ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    remainingWarnings,
    finalRecommendation: normalizeScientificPlainText(artifact.finalRecommendation ?? ""),
  };
}

function normalizeExportGateArtifact(
  exportGate?: ResearchExportGateArtifact,
): ResearchExportGateArtifact | undefined {
  if (!exportGate) {
    return undefined;
  }

  return {
    status: exportGate.status ?? "failed",
    checkedAt: exportGate.checkedAt ?? new Date().toISOString(),
    summary: exportGate.summary ?? "",
    usedCompileSafeFallback: exportGate.usedCompileSafeFallback ?? false,
    pdfGenerated: exportGate.pdfGenerated ?? false,
    generatedFigureCount: Math.max(0, Math.round(exportGate.generatedFigureCount ?? 0)),
    bibliographyEntryCount: Math.max(0, Math.round(exportGate.bibliographyEntryCount ?? 0)),
    technicalIssues: exportGate.technicalIssues ?? [],
    scholarlyIssues: exportGate.scholarlyIssues ?? [],
    technicalActions: exportGate.technicalActions ?? [],
    scholarlyActions: exportGate.scholarlyActions ?? [],
  };
}

function normalizeProgramRun(programRun?: ResearchProgramRunState): ResearchProgramRunState | undefined {
  if (!programRun) {
    return undefined;
  }

  return {
    id: programRun.id,
    mode: programRun.mode ?? "validation",
    status: programRun.status ?? "failed",
    programId: programRun.programId ?? "",
    programTitle: programRun.programTitle ?? "",
    participantModelIds: programRun.participantModelIds ?? [],
    chairAiModelId: programRun.chairAiModelId,
    command: programRun.command ?? "",
    absoluteCwd: programRun.absoluteCwd ?? "",
    relativeCwd: programRun.relativeCwd ?? ".",
    startedAt: programRun.startedAt ?? new Date().toISOString(),
    updatedAt: programRun.updatedAt ?? programRun.startedAt ?? new Date().toISOString(),
    finishedAt: programRun.finishedAt,
    timeoutSeconds: Math.max(
      1,
      Math.round(programRun.timeoutSeconds ?? PROGRAM_RUN_DEFAULT_TIMEOUT_SECONDS),
    ),
    expectedOutputs: programRun.expectedOutputs ?? [],
    generatedFiles: programRun.generatedFiles ?? [],
    latestStdout: programRun.latestStdout ?? "",
    latestStderr: programRun.latestStderr ?? "",
    lastProgressAt: programRun.lastProgressAt,
    summary: programRun.summary ?? "",
    issues: programRun.issues ?? [],
  };
}

function normalizePaperRun(paperRun?: ResearchPaperRunState): ResearchPaperRunState | undefined {
  if (!paperRun) {
    return undefined;
  }

  return {
    id: paperRun.id,
    mode: paperRun.mode ?? "drafting",
    status: paperRun.status ?? "failed",
    participantModelIds: paperRun.participantModelIds ?? [],
    chairAiModelId: paperRun.chairAiModelId,
    startedAt: paperRun.startedAt ?? new Date().toISOString(),
    updatedAt: paperRun.updatedAt ?? paperRun.startedAt ?? new Date().toISOString(),
    finishedAt: paperRun.finishedAt,
    lastProgressAt: paperRun.lastProgressAt,
    timeoutSeconds: Math.max(1, Math.round(paperRun.timeoutSeconds ?? WORKFLOW_STEP_TIMEOUT_SECONDS)),
    summary: paperRun.summary ?? "",
    issues: paperRun.issues ?? [],
  };
}

function normalizeGenerationRun(
  generationRun?: ResearchWorkflowGenerationRunState,
): ResearchWorkflowGenerationRunState | undefined {
  if (!generationRun) {
    return undefined;
  }

  const status = generationRun.status ?? "failed";
  const legacyRepairRouterRun = String(generationRun.kind ?? "") === "repair_router";
  const kind: ResearchWorkflowGenerationRunState["kind"] = legacyRepairRouterRun
    ? "manuscript_review"
    : generationRun.kind ?? "idea";
  const startedAt = generationRun.startedAt ?? new Date().toISOString();
  const updatedAt = generationRun.updatedAt ?? startedAt;
  const finishedAt = generationRun.finishedAt;
  return {
    id: generationRun.id,
    kind,
    status,
    participantModelIds: generationRun.participantModelIds ?? [],
    chairAiModelId: generationRun.chairAiModelId,
    startedAt,
    updatedAt,
    finishedAt,
    lastProgressAt:
      status === "running"
        ? generationRun.lastProgressAt
        : finishedAt ?? updatedAt,
    timeoutSeconds: Math.max(
      1,
      Math.round(generationRun.timeoutSeconds ?? WORKFLOW_STEP_TIMEOUT_SECONDS),
    ),
    summary: legacyRepairRouterRun
      ? (generationRun.summary ?? "").replace(
          /Repair Router/gi,
          "Manuscript Review repair routing (legacy)",
        )
      : generationRun.summary ?? "",
    issues: generationRun.issues ?? [],
    activity:
      status === "running"
        ? generationRun.activity
        : status === "stopped"
          ? "paused"
          : undefined,
    progress: generationRun.progress
      ? {
          phase: generationRun.progress.phase ?? "",
          completed: Math.max(0, Math.round(generationRun.progress.completed ?? 0)),
          total: Math.max(0, Math.round(generationRun.progress.total ?? 0)),
          reused: Math.max(0, Math.round(generationRun.progress.reused ?? 0)),
          authored: Math.max(
            0,
            Math.round(generationRun.progress.authored ?? generationRun.progress.completed ?? 0),
          ),
          accepted: Math.max(
            0,
            Math.round(generationRun.progress.accepted ?? generationRun.progress.completed ?? 0),
          ),
          activeItem: generationRun.progress.activeItem,
        }
      : undefined,
    artifactCommitAuthorityCheckpointToken:
      /^[a-f0-9]{64}$/i.test(generationRun.artifactCommitAuthorityCheckpointToken ?? "")
        ? generationRun.artifactCommitAuthorityCheckpointToken
        : undefined,
    // Audit-only presentation-failure record (API LaTeX did not compile; the accepted
    // artifact was rendered locally). Carried verbatim when well-formed; never consulted
    // for routing. Legacy runs omit it.
    presentationFailure:
      generationRun.presentationFailure &&
      typeof generationRun.presentationFailure === "object" &&
      typeof generationRun.presentationFailure.stageLabel === "string" &&
      typeof generationRun.presentationFailure.rejectedLatexSha256 === "string"
        ? {
            stageLabel: generationRun.presentationFailure.stageLabel,
            recordedAt: String(generationRun.presentationFailure.recordedAt ?? updatedAt),
            reason: "api_latex_compile_failed",
            ...(typeof generationRun.presentationFailure.transport === "string"
              ? { transport: generationRun.presentationFailure.transport }
              : {}),
            rejectedLatexSha256: generationRun.presentationFailure.rejectedLatexSha256,
            ...(typeof generationRun.presentationFailure.compileErrorExcerpt === "string"
              ? { compileErrorExcerpt: generationRun.presentationFailure.compileErrorExcerpt }
              : {}),
            localFallbackUsed: generationRun.presentationFailure.localFallbackUsed === true,
          }
        : undefined,
  };
}

function normalizeGenerationRunForWorkflow(
  workflow: ResearchWorkflowState,
  generationRun?: ResearchWorkflowGenerationRunState,
): ResearchWorkflowGenerationRunState | undefined {
  const normalized = normalizeGenerationRun(generationRun);
  // A running workflow generation must be finalized only by the orchestrator
  // that owns the live API call. Pre-existing artifacts from an earlier run are
  // not evidence that a rerun completed; auto-completing here can silently hide
  // failed or interrupted API generations.
  void workflow;
  return normalized;
}

async function pathExists(targetPath?: string): Promise<boolean> {
  if (!targetPath) {
    return false;
  }

  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

function createEmptyWorkflow(): ResearchWorkflowState {
  return {
    stage: "topic_input",
    artifactPolicy: undefined,
    topicPrompt: "",
    topicNotes: [],
    topicSummary: "",
    potentialDirections: [],
    documentSummary: "",
    // New sessions pin the current source prompt layering policy; legacy sessions lack the field
    // and resolve to v1 so their persisted chunk ids and digest fingerprints stay stable.
    sourcePromptPolicyVersion: "v2",
    // New sessions pin the wave-1 per-stage attachment policy; legacy sessions lack the field and
    // attach every upstream artifact in full, so their in-flight checkpoint fingerprints stay stable.
    attachmentPolicyVersion: "v1",
    sourceManifestPath: undefined,
    sourceDigestMarkdownPath: undefined,
    sourceDigestPdfPath: undefined,
    sourceBibliographyPath: undefined,
    sourceCitationKeysPath: undefined,
    sourceFormulaLedgerMarkdownPath: undefined,
    sourceFormulaLedgerPath: undefined,
    topicRevisionCount: 0,
    paperStyle: "article",
    literatureReferences: [],
    literatureCitationPlan: [],
    literatureBibEntries: [],
    literatureBibPath: undefined,
    literatureCandidateReferencesPath: undefined,
    literatureSelectedReferencesPath: undefined,
    literatureSurveyMarkdownPath: undefined,
    literatureSurveyJsonPath: undefined,
    literatureSurveyPdfPath: undefined,
    literatureNoGrowthCount: 0,
    literatureSurveyAbortCount: 0,
    literatureSurveyAbortIdeaId: undefined,
    literatureSurveyMode: "background",
    selectedIdeaLiteratureCompletedForIdeaId: undefined,
    manuscriptClaimSchema: undefined,
    paperEvidence: undefined,
    literatureSurveyNotes: [],
    literatureSurveyRound: 0,
    userScoringState: "undecided",
    ideas: [],
    ideaLedger: [],
    ideaReportPath: undefined,
    ideaReportJsonPath: undefined,
    noveltyContextCheckPath: undefined,
    noveltyContextCheckMarkdownPath: undefined,
    noveltyContextCheckJsonPath: undefined,
    researchTargetContractPath: undefined,
    researchTargetContractMarkdownPath: undefined,
    claimEvidenceContract: undefined,
    claimEvidenceContractPath: undefined,
    claimEvidenceContractMarkdownPath: undefined,
    claimEvidenceContractJsonPath: undefined,
    dataNeedCheck: undefined,
    dataNeedCheckPath: undefined,
    dataNeedCheckMarkdownPath: undefined,
    dataNeedCheckJsonPath: undefined,
    dataContractPath: undefined,
    dataContractMarkdownPath: undefined,
    dataContractJsonPath: undefined,
    dataContractCsvPath: undefined,
    dataAutoAcquisition: undefined,
    dataAutoAcquisitionPath: undefined,
    dataAutoAcquisitionMarkdownPath: undefined,
    dataAutoAcquisitionJsonPath: undefined,
    dataAutoAcquisitionCsvPaths: [],
    dataAutoAcquisitionRawPaths: [],
    dataAutoAcquisitionFetchManifest: undefined,
    dataAutoAcquisitionFetchManifestPath: undefined,
    dataIntakeValidation: undefined,
    dataIntakeValidationPath: undefined,
    dataIntakeValidationMarkdownPath: undefined,
    dataIntakeValidationJsonPath: undefined,
    dataUploadManifest: undefined,
    dataUploadManifestPath: undefined,
    calculationNeedCheck: undefined,
    calculationNeedCheckPath: undefined,
    calculationNeedCheckMarkdownPath: undefined,
    calculationNeedCheckJsonPath: undefined,
    derivationReviewPath: undefined,
    derivationReviewMarkdownPath: undefined,
    derivationReviewJsonPath: undefined,
    derivationAddendumPath: undefined,
    derivationAddendumMarkdownPath: undefined,
    derivationAddendumJsonPath: undefined,
    topIdeaIds: [],
    rejectedIdeaIds: [],
    ideaSelectionContract: undefined,
    ideaRevisionCount: 0,
    researchTargetExternalOffRegenerationCount: 0,
    pendingCustomIdeaText: "",
    plans: [],
    topPlanIds: [],
    planRevisionCount: 0,
    pendingCustomPlanText: "",
    planFeedbackState: "undecided",
    savedIdeasNoticeShown: false,
    planUserFeedbackNotes: [],
    derivations: [],
    derivationFeedbackState: "undecided",
    derivationUserFeedbackNotes: [],
    derivationRevisionCount: 0,
    derivationRevisionFeedbackCount: 0,
    derivationReviewRepairRounds: 0,
    derivationPlanRepairPending: false,
    scientificRepairContext: undefined,
    stageRetryRepairContexts: undefined,
    degradedArtifactRuns: undefined,
    activeRepairPacket: undefined,
    activeRepairPacketPath: undefined,
    activeRepairReceipt: undefined,
    activeRepairReceiptPath: undefined,
    repairHistory: [],
    dataArtifacts: [],
    dataFeedbackState: "undecided",
    dataUserFeedbackNotes: [],
    dataRevisionCount: 0,
    dataRevisionFeedbackCount: 0,
    programPlans: [],
    programPlanFeedbackState: "undecided",
    programPlanUserFeedbackNotes: [],
    programPlanRevisionCount: 0,
    programPlanRevisionFeedbackCount: 0,
    programs: [],
    rejectedProgramIds: [],
    programFeedbackState: "undecided",
    programUserFeedbackNotes: [],
    programRevisionCount: 0,
    programRevisionFeedbackCount: 0,
    programScoringState: "undecided",
    papers: [],
    paperFeedbackState: "undecided",
    paperUserFeedbackNotes: [],
    paperRevisionCount: 0,
    paperRevisionFeedbackCount: 0,
    paperScoringState: "undecided",
    programCheck: undefined,
    computationReview: undefined,
    computationReviewPath: undefined,
    computationReviewMarkdownPath: undefined,
    computationReviewJsonPath: undefined,
    paperRun: undefined,
    generationRun: undefined,
    paperCheck: undefined,
    paperCheckAttemptCount: 0,
    claimEvidenceContractAttempts: 0,
    targetNoveltyClosureRetries: 0,
    stageRerunFailures: {},
    stageRerunFuseResetEpochs: {},
    stageRerunFailureStageLabels: {},
    exportGate: undefined,
    exportArtifact: undefined,
  };
}

function normalizeWorkflowFreeText(value: string | undefined): string {
  return (value ?? "").replace(/\r\n?/g, "\n").trim();
}

function workflowChatMarkdownToLatex(content: string): string {
  const original = normalizeWorkflowFreeText(content);
  if (!original) {
    return original;
  }

  const hasMarkdownStructure =
    /(^|\n)\s*#{1,4}\s+/.test(original) ||
    /(^|\n)\s*[-*]\s+/.test(original) ||
    /(^|\n)\s*>\s+/.test(original) ||
    /\*\*[^*\n]+\*\*/.test(original) ||
    /`[^`\n]+`/.test(original);
  const alreadyLatexStructured =
    /\\(?:section|subsection|subsubsection|paragraph|begin\{itemize\}|begin\{enumerate\})\b/.test(original);
  if (!hasMarkdownStructure && alreadyLatexStructured) {
    return original;
  }

  const convertInline = (value: string): string =>
    value
      .replace(/\*\*([^*\n]+)\*\*/g, "\\textbf{$1}")
      .replace(/`([^`\n]+)`/g, "\\texttt{$1}")
      .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, "\\href{$2}{$1}");

  const output: string[] = [];
  let inItems = false;
  let inQuote = false;
  const closeItems = () => {
    if (inItems) {
      output.push("\\end{itemize}");
      inItems = false;
    }
  };
  const closeQuote = () => {
    if (inQuote) {
      output.push("\\end{quote}");
      inQuote = false;
    }
  };

  for (const rawLine of original.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      closeItems();
      closeQuote();
      output.push("");
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch?.[2]) {
      closeItems();
      closeQuote();
      const depth = headingMatch[1].length;
      const title = convertInline(headingMatch[2].replace(/\*\*/g, ""));
      output.push(depth <= 1 ? `\\section*{${title}}` : depth === 2 ? `\\subsection*{${title}}` : `\\subsubsection*{${title}}`);
      continue;
    }

    const nextStepMatch = trimmed.match(/^>\s*Next step:\s*(.+)$/i) || trimmed.match(/^Next step:\s*(.+)$/i);
    if (nextStepMatch?.[1]) {
      closeItems();
      closeQuote();
      output.push(`\\paragraph{Next step.} ${convertInline(nextStepMatch[1])}`);
      continue;
    }

    const quoteMatch = trimmed.match(/^>\s+(.+)$/);
    if (quoteMatch?.[1]) {
      closeItems();
      if (!inQuote) {
        output.push("\\begin{quote}");
        inQuote = true;
      }
      output.push(`${convertInline(quoteMatch[1])}\\par`);
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (bulletMatch?.[1]) {
      closeQuote();
      if (!inItems) {
        output.push("\\begin{itemize}");
        inItems = true;
      }
      output.push(`\\item ${convertInline(bulletMatch[1])}`);
      continue;
    }

    closeItems();
    closeQuote();
    output.push(`${convertInline(trimmed)}\\par`);
  }
  closeItems();
  closeQuote();

  return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function applyAutonomousWorkflowChatPolicy(
  session: SessionArtifactContainer,
  content: string,
): string {
  const researchSession = session as Partial<ResearchSession>;
  const hasInitialSource = Boolean(
    researchSession.documents?.some((document) => document.fileType !== "csv") ||
      (researchSession.workflow && researchSession.workflow.stage !== "topic_input"),
  );
  if (!researchSession.autoResearchEnabled || !hasInitialSource) {
    return content;
  }

  // Provider/configuration failures are the only checkpoints that genuinely require human action.
  // Ordinary scientific/data routing is autonomous after the initial source submission.
  if (/provider unreachable|model unavailable|api key|no configured model|all selected ai models.*unavailable/i.test(content)) {
    return content;
  }

  const automaticContinuation =
    "\\paragraph{Automatic continuation.} AutoPhysicist is continuing to the next workflow stage without user action. Data search, acquisition, filling, validation, repair routing, and stage confirmation are handled by the API.\\par";
  return content
    .replace(/\\paragraph\{Next step\.\}[^\n]*/gi, automaticContinuation)
    .replace(/^\s*>?\s*Next step:\s*.*$/gim, automaticContinuation);
}

export function normalizeWorkflow(workflow?: ResearchWorkflowState): ResearchWorkflowState {
  const next = workflow ?? createEmptyWorkflow();
  const candidateNoveltyClosure = normalizeCandidateNoveltyClosure(next.candidateNoveltyClosure);
  const derivationUserFeedbackNotes = next.derivationUserFeedbackNotes ?? [];
  const dataUserFeedbackNotes = next.dataUserFeedbackNotes ?? [];
  const programPlanUserFeedbackNotes = next.programPlanUserFeedbackNotes ?? [];
  const programUserFeedbackNotes = next.programUserFeedbackNotes ?? [];
  const paperUserFeedbackNotes = next.paperUserFeedbackNotes ?? [];
  const clampFeedbackCount = (count: number | undefined, notes: string[]) =>
    Math.min(Math.max(count ?? 0, 0), notes.length);
  const normalizedPrograms = (next.programs ?? []).map((program) => normalizeProgram(program));
  const resolvedTopProgramId =
    normalizedPrograms.find((program) => program.id === next.topProgramId)?.id ??
    normalizedPrograms.at(-1)?.id;
  const validationGateRepairRounds = Object.fromEntries(
    VALIDATION_GATE_IDS.map((gateId) => [
      gateId,
      clampValidationGateRepairRounds(next.validationGateRepairRounds?.[gateId]),
    ]),
  ) as Partial<Record<ResearchValidationGateId, number>>;
  const sourceAuthorityJsonRepairRounds = normalizeSourceAuthorityJsonRepairRounds(
    next.sourceAuthorityJsonRepairRounds,
  );
  const sourceAuthorityResponseReceipts = normalizeSourceJsonResponseReceiptReferences(
    next.sourceAuthorityResponseReceipts,
  );
  const resolvedValidationGateDecisionIds = normalizeResolvedValidationGateDecisionIds(
    next.resolvedValidationGateDecisionIds,
  );
  const normalizedPendingValidationGateDecision = normalizeValidationGateDecision(
    next.pendingValidationGateDecision,
    VALIDATION_GATE_IDS,
  );
  const pendingValidationGateDecision = normalizedPendingValidationGateDecision?.decisionId &&
    !resolvedValidationGateDecisionIds.includes(normalizedPendingValidationGateDecision.decisionId)
      ? normalizedPendingValidationGateDecision
      : undefined;
  const compatibilityRepairRounds: Partial<Record<ResearchValidationGateId, number>> = {
    derivation_review: clampValidationGateRepairRounds(next.derivationReviewRepairRounds),
    computation_review: clampValidationGateRepairRounds(next.computationReviewRepairRounds),
    claim_reconciliation: clampValidationGateRepairRounds(next.claimReconciliationRepairRounds),
    journal_fit_review: clampValidationGateRepairRounds(next.journalFitRouteExecutionRounds),
  };
  for (const [gateId, repairRounds] of Object.entries(compatibilityRepairRounds)) {
    const typedGateId = gateId as ResearchValidationGateId;
    validationGateRepairRounds[typedGateId] = clampValidationGateRepairRounds(Math.max(
      validationGateRepairRounds[typedGateId] ?? 0,
      repairRounds ?? 0,
    ));
  }
  if (pendingValidationGateDecision) {
    validationGateRepairRounds[pendingValidationGateDecision.gateId] = clampValidationGateRepairRounds(Math.max(
      validationGateRepairRounds[pendingValidationGateDecision.gateId] ?? 0,
      pendingValidationGateDecision.automaticRepairRounds,
    ));
  }
  const receiptRecordedRepairGateId = next.activeRepairPacket?.status === "receipt_recorded" &&
    Boolean(next.activeRepairPacket.repairId) &&
    Boolean(next.activeRepairPacket.packetSha256) &&
    next.activeRepairReceipt?.repairId === next.activeRepairPacket.repairId &&
    next.activeRepairReceipt.reviewedPacketSha256 === next.activeRepairPacket.packetSha256 &&
    VALIDATION_GATE_IDS.includes(next.activeRepairPacket.sourceGateId as ResearchValidationGateId)
      ? next.activeRepairPacket.sourceGateId as ResearchValidationGateId
      : undefined;
  if (receiptRecordedRepairGateId) {
    // A validated Repair Receipt is the durable proof that the routed scientific repair
    // completed. Recover its monotonic attempt after restart even if an older writer reset
    // validationGateRepairRounds while committing the repaired upstream artifact.
    validationGateRepairRounds[receiptRecordedRepairGateId] = clampValidationGateRepairRounds(
      Math.max(
        validationGateRepairRounds[receiptRecordedRepairGateId] ?? 0,
        next.activeRepairPacket?.attempt ?? 0,
      ),
    );
  }
  const activeManualValidationGateRoute = VALIDATION_GATE_IDS.includes(
    next.activeManualValidationGateRoute as ResearchValidationGateId,
  )
    ? next.activeManualValidationGateRoute
    : undefined;
  const continuedValidationGateIds = Array.from(new Set(
    (next.continuedValidationGateIds ?? []).filter((gateId) => VALIDATION_GATE_IDS.includes(gateId)),
  ));
  const legacyRepairRouter = normalizeRepairRouterArtifact(next.repairRouter);
  const legacyActiveRouteIds = new Set(legacyRepairRouter?.activeRouteIds ?? []);
  const legacyPrimaryRepairRoute =
    legacyRepairRouter?.routes.find(
      (route) =>
        legacyActiveRouteIds.has(route.id) &&
        (route.status === "required" || route.status === "recommended"),
    ) ??
    legacyRepairRouter?.routes.find(
      (route) => route.status === "required" || route.status === "recommended",
    );
  const normalizedManuscriptReview = normalizeManuscriptReviewArtifact(next.manuscriptReview);
  if (normalizedManuscriptReview && !normalizedManuscriptReview.primaryRepairRoute && legacyPrimaryRepairRoute) {
    normalizedManuscriptReview.primaryRepairRoute = {
      target: legacyPrimaryRepairRoute.target,
      reason: legacyPrimaryRepairRoute.reason,
      action: legacyPrimaryRepairRoute.action,
    };
    if (!normalizedManuscriptReview.allowedToProceed) {
      normalizedManuscriptReview.nextStageRecommendation = legacyPrimaryRepairRoute.target;
    }
  }
  const normalizedStage =
    String(next.stage ?? "topic_input") === "repair_router"
      ? "manuscript_review"
      : next.stage ?? "topic_input";
  return {
    stage: candidateNoveltyClosure?.status === "closed" ? "final_report" : normalizedStage,
    candidateNoveltyClosure,
    artifactPolicy: normalizeArtifactPolicyStamp(next.artifactPolicy),
    // Carry-forward operator caveats and the computation/program repair-round fuse counter must survive
    // normalization (this function rebuilds the workflow field-by-field, so any field omitted here is
    // silently dropped on every load). Without these two lines the caveat chain and the repair fuse reset
    // on every read.
    carriedCaveats: next.carriedCaveats,
    // Provenance twins of the caveat strings; a record whose string is no longer carried is
    // dropped here so the two lists can never disagree after a filter or reset.
    carriedCaveatRecords: normalizeCarriedCaveatRecords(next.carriedCaveatRecords, next.carriedCaveats),
    validationGateRepairRounds,
    sourceAuthorityJsonRepairRounds,
    sourceAuthorityResponseReceipts,
    pendingValidationGateDecision: candidateNoveltyClosure?.status === "closed" ? undefined : pendingValidationGateDecision,
    resolvedValidationGateDecisionIds,
    activeManualValidationGateRoute,
    continuedValidationGateIds,
    validationGateTargetSignature: next.validationGateTargetSignature,
    computationReviewRepairRounds: validationGateRepairRounds.computation_review ?? 0,
    claimReconciliationRepairRounds: validationGateRepairRounds.claim_reconciliation ?? 0,
    manuscriptDraftBestEffortRounds: next.manuscriptDraftBestEffortRounds,
    // Citation-precheck fuse and its recorded shortfall lines — rebuilt field-by-field here, so
    // both must be carried explicitly or the precheck re-arms on every disk read.
    manuscriptDraftCitationPrecheckRounds: next.manuscriptDraftCitationPrecheckRounds,
    manuscriptDraftCitationShortfall: next.manuscriptDraftCitationShortfall,
    manuscriptReviewBestEffortRounds: next.manuscriptReviewBestEffortRounds,
    repairRouterBestEffortRounds: next.repairRouterBestEffortRounds,
    // Monotonic absolute repair-router fuse — must survive load or the backward-route loop is unbounded.
    repairRouterActivationsTotal: Math.max(0, Number(next.repairRouterActivationsTotal ?? 0) || 0),
    journalFitReviewBestEffortRounds: next.journalFitReviewBestEffortRounds,
    evidenceLedgerBestEffortRounds: next.evidenceLedgerBestEffortRounds,
    // Cross-poll transport-failure fuse — must survive load (field-by-field rebuild) or the halt
    // threshold can never be reached across scheduler polls. NOT in the monotonic merge: the streak
    // legitimately resets to zero on any recovery, and a Math.max merge would break that reset.
    transportFailureStreak: next.transportFailureStreak,
    transportFailureStage: next.transportFailureStage,
    // One-shot / bounded route-execution fuses (supplemental computations, journal-fit required
    // routes) — must survive load or their loops lose the ceiling.
    supplementalComputationRounds: next.supplementalComputationRounds,
    journalFitRouteExecutionRounds: validationGateRepairRounds.journal_fit_review ?? 0,
    // Manuscript rejection feedback — must survive load so the regeneration prompt can carry it.
    manuscriptDraftLastIssues: next.manuscriptDraftLastIssues,
    // Structured claim-downscope audit trail. This field is rebuilt field-by-field here, so it must be
    // carried forward explicitly or it is silently dropped on every disk read (same class of bug that bit
    // carriedCaveats). Local code only records the API-authored gate's decisions; it judges no science.
    downscopeDecisions: next.downscopeDecisions ?? [],
    topicPrompt: next.topicPrompt ?? "",
    topicNotes: next.topicNotes ?? [],
    topicSummary: normalizeWorkflowFreeText(next.topicSummary),
    activeResearchTargetTitle: normalizeScientificPlainText(next.activeResearchTargetTitle ?? "") || undefined,
    activeResearchTargetSummary: normalizeWorkflowFreeText(next.activeResearchTargetSummary) || undefined,
    // These two values are one atomic scientific identity authority. Preserve them
    // losslessly; title/summary normalization must never be allowed to recreate it.
    activeResearchTargetSemanticProjection: next.activeResearchTargetSemanticProjection
      ? structuredClone(next.activeResearchTargetSemanticProjection)
      : undefined,
    activeResearchTargetScientificIdentityHash:
      typeof next.activeResearchTargetScientificIdentityHash === "string"
        ? next.activeResearchTargetScientificIdentityHash
        : undefined,
    activeResearchTargetSignature:
      typeof next.activeResearchTargetSignature === "string"
        ? next.activeResearchTargetSignature
        : undefined,
    researchTargetAcceptanceId:
      typeof next.researchTargetAcceptanceId === "string"
        ? next.researchTargetAcceptanceId
        : undefined,
    activeResearchTargetUsesSelectionCompanionBindings:
      typeof next.activeResearchTargetUsesSelectionCompanionBindings === "boolean"
        ? next.activeResearchTargetUsesSelectionCompanionBindings
        : undefined,
    activeCandidateNoveltyReuseReceipt: next.activeCandidateNoveltyReuseReceipt
      ? structuredClone(next.activeCandidateNoveltyReuseReceipt)
      : undefined,
    activeResearchTargetSemanticSignature:
      typeof next.activeResearchTargetSemanticSignature === "string"
        ? next.activeResearchTargetSemanticSignature
        : undefined,
    researchTargetNoveltyCheckRequired: next.researchTargetNoveltyCheckRequired === true,
    researchTargetNoveltyRepairRequired: next.researchTargetNoveltyRepairRequired === true,
    noveltyContextRouteRetryRequired: next.noveltyContextRouteRetryRequired === true,
    publicationViabilityRouteRetryRequired: next.publicationViabilityRouteRetryRequired === true,
    researchTargetNoveltyCheckedSignature:
      typeof next.researchTargetNoveltyCheckedSignature === "string"
        ? next.researchTargetNoveltyCheckedSignature
        : undefined,
    // Preserve the API-authored reason for a cross-stage route back to Research Contract.
    // Without this field the fresh contract prompt loses the blocking review that triggered it and can
    // accidentally recreate the same unsupported target.
    researchTargetRepairContext:
      typeof next.researchTargetRepairContext === "string"
        ? next.researchTargetRepairContext
        : undefined,
    // Same shape and same purpose as the entry above, and omitted here by oversight: this
    // rebuild is exhaustive with no spread, so an unlisted field is dropped on every save.
    // The engine writes this one at eleven repair-routing sites and reads it back into the
    // regeneration prompts, but normalizeSession runs on save as well as load, so it never
    // reached disk and every one of those reads saw undefined. A stage re-entered as a
    // repair therefore carried no statement of what it was repairing.
    scientificRepairContext:
      typeof next.scientificRepairContext === "string" ? next.scientificRepairContext : undefined,
    // Operator-retry repair markers (rejected-artifact sidecars offered back for repair).
    // Field-by-field rebuild: an unlisted field is dropped on every save, so it is carried here
    // explicitly; malformed entries are dropped and legacy sessions simply have none.
    stageRetryRepairContexts: Array.isArray(next.stageRetryRepairContexts)
      ? next.stageRetryRepairContexts
          .filter(
            (entry) =>
              Boolean(entry) &&
              typeof entry === "object" &&
              typeof entry.stageLabel === "string" &&
              entry.stageLabel.trim().length > 0 &&
              entry.retryMode === "repair_from_previous" &&
              typeof entry.rejectedArtifactPath === "string" &&
              entry.rejectedArtifactPath.trim().length > 0,
          )
          .map((entry) => ({
            stageLabel: entry.stageLabel,
            retryMode: "repair_from_previous" as const,
            rejectedArtifactPath:
              normalizePersistedArtifactPath(entry.rejectedArtifactPath) ?? entry.rejectedArtifactPath,
            requestedAt: typeof entry.requestedAt === "string" ? entry.requestedAt : "",
          }))
      : undefined,
    // Committed runs whose artifact calls carried the degraded-artifact directive. Carried
    // explicitly for the same field-by-field-rebuild reason; malformed entries are dropped
    // and legacy sessions simply have none.
    degradedArtifactRuns: Array.isArray(next.degradedArtifactRuns)
      ? next.degradedArtifactRuns
          .filter(
            (entry) =>
              Boolean(entry) &&
              typeof entry === "object" &&
              typeof entry.generationKind === "string" &&
              entry.generationKind.trim().length > 0 &&
              typeof entry.runId === "string" &&
              entry.runId.trim().length > 0 &&
              entry.directive === "degraded_artifact",
          )
          .map((entry) => ({
            generationKind: entry.generationKind,
            runId: entry.runId,
            failedRounds: Math.max(0, Number(entry.failedRounds ?? 0) || 0),
            directive: "degraded_artifact" as const,
            committedAt: typeof entry.committedAt === "string" ? entry.committedAt : "",
          }))
      : undefined,
    activeRepairPacket: next.activeRepairPacket,
    activeRepairPacketPath: normalizePersistedArtifactPath(next.activeRepairPacketPath),
    activeRepairReceipt: next.activeRepairReceipt,
    activeRepairReceiptPath: normalizePersistedArtifactPath(next.activeRepairReceiptPath),
    repairHistory: (next.repairHistory ?? []).map((entry) => ({
      ...entry,
      packetPath: normalizePersistedArtifactPath(entry.packetPath) ?? entry.packetPath,
      receiptPath: normalizePersistedArtifactPath(entry.receiptPath),
    })),
    potentialDirections: (next.potentialDirections ?? [])
      .map((direction) => normalizeScientificPlainText(String(direction ?? "")).trim())
      .filter(Boolean),
    documentSummary: normalizeWorkflowFreeText(next.documentSummary),
    // Pinned source prompt layering policy — must survive the field-by-field rebuild or every v2
    // session would silently fall back to v1 chunk assembly on the next load. Legacy sessions keep
    // the field absent (v1 behavior); unknown values are dropped rather than promoted.
    sourcePromptPolicyVersion: next.sourcePromptPolicyVersion === "v2"
      ? "v2"
      : next.sourcePromptPolicyVersion === "v1"
        ? "v1"
        : undefined,
    // Pinned per-stage attachment policy — carried explicitly for the same reason. Legacy sessions
    // keep the field absent (every attachment in full); unknown values are dropped, never promoted.
    attachmentPolicyVersion: next.attachmentPolicyVersion === "v2"
      ? "v2"
      : next.attachmentPolicyVersion === "v1"
        ? "v1"
        : undefined,
    sourceManifestPath: normalizePersistedArtifactPath(next.sourceManifestPath),
    sourceDigestMarkdownPath: normalizePersistedArtifactPath(next.sourceDigestMarkdownPath),
    sourceDigestJsonPath: normalizePersistedArtifactPath(next.sourceDigestJsonPath),
    sourceDigestPdfPath: normalizePersistedArtifactPath(next.sourceDigestPdfPath),
    sourceBibliographyPath: normalizePersistedArtifactPath(next.sourceBibliographyPath),
    sourceCitationKeysPath: normalizePersistedArtifactPath(next.sourceCitationKeysPath),
    sourceFormulaLedgerMarkdownPath: normalizePersistedArtifactPath(next.sourceFormulaLedgerMarkdownPath),
    sourceFormulaLedgerJsonPath: normalizePersistedArtifactPath(next.sourceFormulaLedgerJsonPath),
    sourceFormulaLedgerPath: normalizePersistedArtifactPath(next.sourceFormulaLedgerPath),
    topicRevisionCount: next.topicRevisionCount ?? 0,
    paperStyle: next.paperStyle ?? "article",
    literatureReferences: (next.literatureReferences ?? []).map((reference) => normalizeReference(reference)),
    literatureCitationPlan: (next.literatureCitationPlan ?? []).map((entry) => normalizeCitationPlanEntry(entry)),
    literatureBibEntries: next.literatureBibEntries ?? [],
    literatureBibPath: normalizePersistedArtifactPath(next.literatureBibPath),
    literatureCandidateReferencesPath: normalizePersistedArtifactPath(next.literatureCandidateReferencesPath),
    literatureSelectedReferencesPath: normalizePersistedArtifactPath(next.literatureSelectedReferencesPath),
    literatureSurveyMarkdownPath: normalizePersistedArtifactPath(next.literatureSurveyMarkdownPath),
    literatureSurveyJsonPath: normalizePersistedArtifactPath(next.literatureSurveyJsonPath),
    literatureSurveyPdfPath: normalizePersistedArtifactPath(next.literatureSurveyPdfPath),
    literatureNoGrowthCount: next.literatureNoGrowthCount ?? 0,
    // Mandatory: this rebuild is field-by-field, so an omitted counter is dropped on every
    // disk read and the abort fuse would reset on each load.
    literatureSurveyAbortCount: next.literatureSurveyAbortCount ?? 0,
    literatureSurveyAbortIdeaId: next.literatureSurveyAbortIdeaId,
    literatureSurveyMode: next.literatureSurveyMode === "selected_idea" ? "selected_idea" : "background",
    selectedIdeaLiteratureCompletedForIdeaId: next.selectedIdeaLiteratureCompletedForIdeaId,
    manuscriptClaimSchema: normalizeManuscriptClaimSchema(next.manuscriptClaimSchema),
    paperEvidence: normalizePaperEvidencePack(next.paperEvidence),
    literatureSurveyNotes: next.literatureSurveyNotes ?? [],
    literatureSurveyRound: next.literatureSurveyRound ?? 0,
    userScoringState: next.userScoringState ?? "undecided",
    ideas: (next.ideas ?? []).map((idea) => normalizeIdea(idea)),
    ideaLedger: (next.ideaLedger ?? []).map((entry) => normalizeIdeaLedgerEntry(entry)),
    ideaReportPath: normalizePersistedArtifactPath(next.ideaReportPath),
    ideaReportJsonPath: normalizePersistedArtifactPath(next.ideaReportJsonPath),
    noveltyContextCheckPath: normalizePersistedArtifactPath(next.noveltyContextCheckPath),
    noveltyContextCheckMarkdownPath: normalizePersistedArtifactPath(next.noveltyContextCheckMarkdownPath),
    noveltyContextCheckJsonPath: normalizePersistedArtifactPath(next.noveltyContextCheckJsonPath),
    researchTargetContractPath: normalizePersistedArtifactPath(next.researchTargetContractPath),
    researchTargetContractMarkdownPath: normalizePersistedArtifactPath(next.researchTargetContractMarkdownPath),
    researchTargetContractJsonPath: normalizePersistedArtifactPath(next.researchTargetContractJsonPath),
    claimEvidenceContract: normalizeClaimEvidenceContract(next.claimEvidenceContract),
    claimEvidenceContractPath: normalizePersistedArtifactPath(next.claimEvidenceContractPath),
    claimEvidenceContractMarkdownPath: normalizePersistedArtifactPath(next.claimEvidenceContractMarkdownPath),
    claimEvidenceContractJsonPath: normalizePersistedArtifactPath(next.claimEvidenceContractJsonPath),
    dataNeedCheck: normalizeDataNeedCheckArtifact(next.dataNeedCheck),
    dataNeedCheckPath: normalizePersistedArtifactPath(next.dataNeedCheckPath),
    dataNeedCheckMarkdownPath: normalizePersistedArtifactPath(next.dataNeedCheckMarkdownPath),
    dataNeedCheckJsonPath: normalizePersistedArtifactPath(next.dataNeedCheckJsonPath),
    dataContractPath: normalizePersistedArtifactPath(next.dataContractPath),
    dataContractMarkdownPath: normalizePersistedArtifactPath(next.dataContractMarkdownPath),
    dataContractJsonPath: normalizePersistedArtifactPath(next.dataContractJsonPath),
    dataContractCsvPath: normalizePersistedArtifactPath(next.dataContractCsvPath),
    dataAutoAcquisition: normalizeDataAutoAcquisitionArtifact(next.dataAutoAcquisition),
    dataAutoAcquisitionPath: normalizePersistedArtifactPath(next.dataAutoAcquisitionPath),
    dataAutoAcquisitionMarkdownPath: normalizePersistedArtifactPath(next.dataAutoAcquisitionMarkdownPath),
    dataAutoAcquisitionJsonPath: normalizePersistedArtifactPath(next.dataAutoAcquisitionJsonPath),
    dataAutoAcquisitionCsvPaths: (next.dataAutoAcquisitionCsvPaths ?? [])
      .map((entry) => normalizePersistedArtifactPath(entry))
      .filter((entry): entry is string => Boolean(entry)),
    dataAutoAcquisitionRawPaths: (next.dataAutoAcquisitionRawPaths ?? [])
      .map((entry) => normalizePersistedArtifactPath(entry))
      .filter((entry): entry is string => Boolean(entry)),
    dataAutoAcquisitionFetchManifest: next.dataAutoAcquisitionFetchManifest,
    dataAutoAcquisitionFetchManifestPath: normalizePersistedArtifactPath(
      next.dataAutoAcquisitionFetchManifestPath,
    ),
    dataAutoAcquisitionAttemptCount: Math.max(0, Number(next.dataAutoAcquisitionAttemptCount ?? 0) || 0),
    // Monotonic downgrade fuse — must survive load or the source-only auto downgrade loop is unbounded.
    dataAutoAcquisitionDowngradeCount: Math.max(0, Number(next.dataAutoAcquisitionDowngradeCount ?? 0) || 0),
    // Monotonic re-acquisition fuse — must survive load or the DIV -> DAA rotation loop is unbounded.
    dataIntakeReacquisitionRounds: Math.max(0, Number(next.dataIntakeReacquisitionRounds ?? 0) || 0),
    dataAutoAcquisitionDowngradeRequired: Boolean(next.dataAutoAcquisitionDowngradeRequired),
    dataAutoAcquisitionDowngradeNote: typeof next.dataAutoAcquisitionDowngradeNote === "string"
      ? next.dataAutoAcquisitionDowngradeNote
      : undefined,
    dataIntakeValidation: normalizeDataIntakeValidationArtifact(next.dataIntakeValidation),
    dataIntakeValidationPath: normalizePersistedArtifactPath(next.dataIntakeValidationPath),
    dataIntakeValidationMarkdownPath: normalizePersistedArtifactPath(next.dataIntakeValidationMarkdownPath),
    dataIntakeValidationJsonPath: normalizePersistedArtifactPath(next.dataIntakeValidationJsonPath),
    dataUploadManifest: normalizeDataUploadManifest(next.dataUploadManifest),
    dataUploadManifestPath: normalizePersistedArtifactPath(next.dataUploadManifestPath),
    calculationNeedCheck: normalizeCalculationNeedCheckArtifact(next.calculationNeedCheck),
    calculationNeedCheckPath: normalizePersistedArtifactPath(next.calculationNeedCheckPath),
    calculationNeedCheckMarkdownPath: normalizePersistedArtifactPath(next.calculationNeedCheckMarkdownPath),
    calculationNeedCheckJsonPath: normalizePersistedArtifactPath(next.calculationNeedCheckJsonPath),
    derivationReviewPath: normalizePersistedArtifactPath(next.derivationReviewPath),
    derivationReviewMarkdownPath: normalizePersistedArtifactPath(next.derivationReviewMarkdownPath),
    derivationReviewJsonPath: normalizePersistedArtifactPath(next.derivationReviewJsonPath),
    derivationAddendumPath: normalizePersistedArtifactPath(next.derivationAddendumPath),
    derivationAddendumMarkdownPath: normalizePersistedArtifactPath(next.derivationAddendumMarkdownPath),
    derivationAddendumJsonPath: normalizePersistedArtifactPath(next.derivationAddendumJsonPath),
    topIdeaIds: next.topIdeaIds ?? [],
    rejectedIdeaIds: next.rejectedIdeaIds ?? [],
    selectedIdeaId: next.selectedIdeaId,
    ideaSelectionContract: normalizeIdeaSelectionContract(next.ideaSelectionContract),
    ideaRevisionCount: next.ideaRevisionCount ?? 0,
    researchTargetExternalOffRegenerationCount: next.researchTargetExternalOffRegenerationCount ?? 0,
    pendingCustomIdeaText: next.pendingCustomIdeaText ?? "",
    pendingCustomIdea: next.pendingCustomIdea ? normalizeIdea(next.pendingCustomIdea) : undefined,
    plans: (next.plans ?? []).map((plan) => normalizePlan(plan)),
    topPlanIds: next.topPlanIds ?? [],
    selectedPlanId: next.selectedPlanId,
    planRevisionCount: next.planRevisionCount ?? 0,
    pendingCustomPlanText: next.pendingCustomPlanText ?? "",
    pendingCustomPlan: next.pendingCustomPlan ? normalizePlan(next.pendingCustomPlan) : undefined,
    planFeedbackState: next.planFeedbackState ?? "undecided",
    savedIdeasNoticeShown: next.savedIdeasNoticeShown ?? false,
    planUserFeedbackNotes: next.planUserFeedbackNotes ?? [],
    derivations: (next.derivations ?? []).map((derivation) => normalizeDerivation(derivation)),
    topDerivationId: next.topDerivationId,
    derivationFeedbackState: next.derivationFeedbackState ?? "undecided",
    derivationUserFeedbackNotes,
    derivationRevisionCount: next.derivationRevisionCount ?? 0,
    derivationRevisionFeedbackCount: clampFeedbackCount(next.derivationRevisionFeedbackCount, derivationUserFeedbackNotes),
    derivationReviewRepairRounds: validationGateRepairRounds.derivation_review ?? 0,
    derivationPlanRepairPending: next.derivationPlanRepairPending ?? false,
    dataArtifacts: (next.dataArtifacts ?? []).map((artifact) => normalizeDataArtifact(artifact)),
    topDataId: next.topDataId,
    dataFeedbackState: next.dataFeedbackState ?? "undecided",
    dataUserFeedbackNotes,
    dataRevisionCount: next.dataRevisionCount ?? 0,
    dataRevisionFeedbackCount: clampFeedbackCount(next.dataRevisionFeedbackCount, dataUserFeedbackNotes),
    programPlans: (next.programPlans ?? []).map((entry) => normalizeProgramPlanArtifact(entry)),
    topProgramPlanId: next.topProgramPlanId,
    programPlanningHandoffPath: normalizePersistedArtifactPath(next.programPlanningHandoffPath),
    programPlanningHandoffMarkdownPath: normalizePersistedArtifactPath(next.programPlanningHandoffMarkdownPath),
    programPlanningHandoffJsonPath: normalizePersistedArtifactPath(next.programPlanningHandoffJsonPath),
    programPlanPath: normalizePersistedArtifactPath(next.programPlanPath),
    programPlanMarkdownPath: normalizePersistedArtifactPath(next.programPlanMarkdownPath),
    programPlanJsonPath: normalizePersistedArtifactPath(next.programPlanJsonPath),
    programDataPreparationPath: normalizePersistedArtifactPath(next.programDataPreparationPath),
    programDataPreparationMarkdownPath: normalizePersistedArtifactPath(next.programDataPreparationMarkdownPath),
    programDataPreparationJsonPath: normalizePersistedArtifactPath(next.programDataPreparationJsonPath),
    programDataBindingManifestPath: normalizePersistedArtifactPath(next.programDataBindingManifestPath),
    programGenerationUpstreamRepairRoute:
      typeof next.programGenerationUpstreamRepairRoute === "string"
        ? next.programGenerationUpstreamRepairRoute
        : undefined,
    programGenerationUpstreamRepairArtifact: next.programGenerationUpstreamRepairArtifact,
    programPlanFeedbackState: next.programPlanFeedbackState ?? "undecided",
    programPlanUserFeedbackNotes,
    programPlanRevisionCount: next.programPlanRevisionCount ?? 0,
    programPlanRevisionFeedbackCount: clampFeedbackCount(
      next.programPlanRevisionFeedbackCount,
      programPlanUserFeedbackNotes,
    ),
    programs: normalizedPrograms,
    topProgramId: resolvedTopProgramId,
    programExecutionApprovalRequest: normalizeProgramExecutionApprovalRequest(
      next.programExecutionApprovalRequest,
    ),
    programExecutionApprovalReceipts: normalizeProgramExecutionApprovalReceipts(
      next.programExecutionApprovalReceipts,
    ),
    rejectedProgramIds: next.rejectedProgramIds ?? [],
    programFeedbackState: next.programFeedbackState ?? "undecided",
    programUserFeedbackNotes,
    programRevisionCount: next.programRevisionCount ?? 0,
    // Plan-scoped program-regeneration fuse. The paired plan id permits a bounded fresh attempt after
    // an API-authored re-plan while still surviving disk reads and restarts for the same plan.
    programExecutionAttemptsTotal: Math.max(0, next.programExecutionAttemptsTotal ?? 0),
    programExecutionPlanId: next.programExecutionPlanId,
    programExecutionEpoch: Math.max(0, next.programExecutionEpoch ?? 0),
    programRevisionFeedbackCount: clampFeedbackCount(next.programRevisionFeedbackCount, programUserFeedbackNotes),
    programScoringState: next.programScoringState ?? "undecided",
    programCheck: normalizeProgramCheckArtifact(next.programCheck),
    computationReview: normalizeComputationReviewArtifactForPersistence(next.computationReview),
    computationReviewPath: normalizePersistedArtifactPath(next.computationReviewPath),
    computationReviewMarkdownPath: normalizePersistedArtifactPath(next.computationReviewMarkdownPath),
    computationReviewJsonPath: normalizePersistedArtifactPath(next.computationReviewJsonPath),
    evidenceLedger: normalizeEvidenceLedgerArtifact(next.evidenceLedger),
    evidenceLedgerPath: normalizePersistedArtifactPath(next.evidenceLedgerPath),
    evidenceLedgerMarkdownPath: normalizePersistedArtifactPath(next.evidenceLedgerMarkdownPath),
    evidenceLedgerJsonPath: normalizePersistedArtifactPath(next.evidenceLedgerJsonPath),
    claimReconciliation: normalizeClaimReconciliationArtifact(next.claimReconciliation),
    claimReconciliationPath: normalizePersistedArtifactPath(next.claimReconciliationPath),
    claimReconciliationMarkdownPath: normalizePersistedArtifactPath(next.claimReconciliationMarkdownPath),
    claimReconciliationJsonPath: normalizePersistedArtifactPath(next.claimReconciliationJsonPath),
    manuscriptDraftPath: normalizePersistedArtifactPath(next.manuscriptDraftPath),
    manuscriptDraftMarkdownPath: normalizePersistedArtifactPath(next.manuscriptDraftMarkdownPath),
    manuscriptDraftTexPath: normalizePersistedArtifactPath(next.manuscriptDraftTexPath),
    manuscriptDraftJsonPath: normalizePersistedArtifactPath(next.manuscriptDraftJsonPath),
    // F5 accept-on-disk fuse and F1 program-step validation ledger must be carried forward explicitly:
    // normalizeWorkflow rebuilds the workflow field-by-field, so any field omitted here is silently
    // dropped on every disk read (same class of bug the carriedCaveats/repair-fuse comment above warns
    // about). Without these, the `accept`/`recheck` guard never sees the recoverable flag on the next
    // turn and the surgical-repair ledger resets on every load.
    manuscriptDraftCompileFailedRecoverable: next.manuscriptDraftCompileFailedRecoverable,
    manuscriptDraftRepairPending: Boolean(next.manuscriptDraftRepairPending),
    manuscriptDraftRepairCompleted: Boolean(next.manuscriptDraftRepairCompleted),
    programPlanStepValidation: next.programPlanStepValidation,
    manuscriptReview: normalizedManuscriptReview,
    manuscriptReviewPath: normalizePersistedArtifactPath(next.manuscriptReviewPath),
    manuscriptReviewMarkdownPath: normalizePersistedArtifactPath(next.manuscriptReviewMarkdownPath),
    manuscriptReviewJsonPath: normalizePersistedArtifactPath(next.manuscriptReviewJsonPath),
    // Legacy Router artifacts remain readable for provenance, but are no longer an active stage.
    repairRouter: legacyRepairRouter,
    repairRouterPath: normalizePersistedArtifactPath(next.repairRouterPath),
    repairRouterMarkdownPath: normalizePersistedArtifactPath(next.repairRouterMarkdownPath),
    repairRouterJsonPath: normalizePersistedArtifactPath(next.repairRouterJsonPath),
    journalFitReview: normalizeJournalFitReviewArtifact(next.journalFitReview),
    journalFitReviewPath: normalizePersistedArtifactPath(next.journalFitReviewPath),
    journalFitReviewMarkdownPath: normalizePersistedArtifactPath(next.journalFitReviewMarkdownPath),
    journalFitReviewJsonPath: normalizePersistedArtifactPath(next.journalFitReviewJsonPath),
    finalReport: normalizeFinalReportArtifact(next.finalReport),
    finalReportPath: normalizePersistedArtifactPath(next.finalReportPath),
    finalReportMarkdownPath: normalizePersistedArtifactPath(next.finalReportMarkdownPath),
    finalReportJsonPath: normalizePersistedArtifactPath(next.finalReportJsonPath),
    papers: (next.papers ?? []).map((paper) => normalizePaper(paper)),
    topPaperId: next.topPaperId,
    paperFeedbackState: next.paperFeedbackState ?? "undecided",
    paperUserFeedbackNotes,
    paperRevisionCount: next.paperRevisionCount ?? 0,
    paperRevisionFeedbackCount: clampFeedbackCount(next.paperRevisionFeedbackCount, paperUserFeedbackNotes),
    paperScoringState: next.paperScoringState ?? "undecided",
    programRun: normalizeProgramRun(next.programRun),
    paperRun: normalizePaperRun(next.paperRun),
    generationRun: normalizeGenerationRunForWorkflow(next, next.generationRun),
    paperCheck: normalizePaperCheckArtifact(next.paperCheck),
    paperCheckAttemptCount: next.paperCheckAttemptCount ?? 0,
    claimEvidenceContractAttempts: Math.max(0, Number(next.claimEvidenceContractAttempts ?? 0) || 0),
    targetNoveltyClosureRetries: Math.max(0, Number(next.targetNoveltyClosureRetries ?? 0) || 0),
    stageRerunFailures: mergeStageRerunFailures(next.stageRerunFailures, undefined),
    stageRerunFuseResetEpochs: mergeStageRerunFailures(next.stageRerunFuseResetEpochs, undefined),
    stageRerunFailureStageLabels: normalizeStageRerunFailureStageLabels(next.stageRerunFailureStageLabels),
    exportGate: normalizeExportGateArtifact(next.exportGate),
    exportArtifact: normalizeExportArtifact(next.exportArtifact),
  };
}

function normalizeAuthors(authors?: AuthorProfile[]): AuthorProfile[] {
  const normalized = (authors ?? [])
    .filter((author): author is AuthorProfile => Boolean(author && typeof author === "object"))
    .map((author) => ({
      id: author.id?.trim() || randomUUID(),
      name: author.name ?? "",
      affiliation: author.affiliation ?? "",
      address: author.address ?? "",
      email: author.email ?? "",
      orcid: author.orcid ?? "",
      fund: author.fund ?? "",
    }));

  return normalized.length ? normalized : [createEmptyAuthorProfile()];
}

function normalizeWorkspacePath(workspacePath?: string): string {
  const trimmed = repairPersistedPathMojibake(workspacePath ?? "").trim();
  return path.resolve(trimmed || ".");
}

export function resolveNewSessionWorkspacePath(configuredWorkspacePath: string): string {
  const configured = path.resolve(configuredWorkspacePath);
  const relativeToDataRoot = path.relative(DATA_ROOT, configured);
  const insidePrivateAppData =
    relativeToDataRoot === "" ||
    (!relativeToDataRoot.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeToDataRoot));
  // Legacy installs used the repository root as both code/data storage and the
  // model-visible research workspace. Preserve old session pointers for audit,
  // but every newly created session gets a physically separate allowed root.
  return configured === APP_ROOT || insidePrivateAppData
    ? DEFAULT_RESEARCH_WORKSPACE
    : configured;
}

function normalizeRelativeWorkflowPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\/+/, "");
}

function toRelativeWorkflowArtifactPath(filePath: string): string | undefined {
  const normalized = repairPersistedPathMojibake(filePath).trim();
  if (!normalized) {
    return undefined;
  }
  const match = normalized.replace(/\\/g, "/").match(/(?:^|\/)(autophysicist-output\/.+)$/i);
  return match?.[1] ? normalizeRelativeWorkflowPath(match[1]) : undefined;
}

function normalizePersistedArtifactPath(filePath?: string): string | undefined {
  const trimmed = repairPersistedPathMojibake(filePath ?? "").trim();
  if (!trimmed) {
    return undefined;
  }
  return toRelativeWorkflowArtifactPath(trimmed) ?? (path.isAbsolute(trimmed) ? path.normalize(trimmed) : normalizeRelativeWorkflowPath(trimmed));
}

export function resolveExplicitWorkflowArtifactPath(
  workspacePath: string,
  persistedPath: string | undefined,
): string | undefined {
  const normalizedPointer = persistedPath?.trim();
  if (!normalizedPointer) {
    return undefined;
  }
  return path.isAbsolute(normalizedPointer)
    ? normalizedPointer
    : path.join(workspacePath, normalizedPointer);
}

function normalizeEvidenceLedgerEntryPath(filePath?: string): string | undefined {
  const trimmed = repairPersistedPathMojibake(filePath ?? "").trim();
  if (!trimmed) {
    return undefined;
  }
  return toRelativeWorkflowArtifactPath(trimmed) ?? (path.isAbsolute(trimmed) ? path.normalize(trimmed) : normalizeRelativeWorkflowPath(trimmed));
}

function repairPersistedPathMojibake(value: string): string {
  return value.replace(
    /([A-Za-z]:[\\/])(?:\u9420\u56ec\u7b96[^\\/]*|\u7487\u9e43[^\\/]*|\?\?)(?=[\\/])/g,
    (_match, drivePrefix: string) => {
      const appRootMatch = APP_ROOT.match(/^([A-Za-z]:[\\/])([^\\/]+)(?=[\\/]|$)/);
      const appRootDrive = appRootMatch?.[1]?.toLowerCase();
      const appRootSegment = appRootMatch?.[2] || "\u8bfe\u9898";
      return `${drivePrefix}${drivePrefix.toLowerCase() === appRootDrive ? appRootSegment : "\u8bfe\u9898"}`;
    },
  );
}

function normalizeSettings(settings: AppSettings): AppSettings {
  return {
    workspacePath: normalizeWorkspacePath(settings.workspacePath),
    defaultAuthors: settings.lightweightAuthorDefaultsSaved === true && settings.defaultAuthors?.length === 0
      ? [] : normalizeAuthors(settings.defaultAuthors),
    ...(settings.lightweightAuthorDefaultsSaved === true ? { lightweightAuthorDefaultsSaved: true as const } : {}),
  };
}

function normalizeDocument(document: SessionDocument): SessionDocument {
  const filePath = repairPersistedPathMojibake(document.filePath ?? document.pdfPath);
  const extension = path.extname(document.name || filePath || "").toLowerCase();
  const fileType =
    document.fileType ??
    (document.mimeType === "application/pdf" || extension === ".pdf"
      ? "pdf"
      : extension === ".csv"
        ? "csv"
        : extension === ".tsv"
          ? "tsv"
          : [".tex", ".ltx", ".txt", ".md"].includes(extension)
            ? "source"
          : ["image/png", "image/jpeg", "image/webp"].includes(document.mimeType ?? "") ||
              [".png", ".jpg", ".jpeg", ".webp"].includes(extension)
            ? "image"
            : "data");
  return {
    ...document,
    fileType,
    filePath,
    pdfPath: repairPersistedPathMojibake(document.pdfPath),
    textPath: repairPersistedPathMojibake(document.textPath),
    sourceTexPath: document.sourceTexPath ? repairPersistedPathMojibake(document.sourceTexPath) : undefined,
    sourceArchivePath: document.sourceArchivePath ? repairPersistedPathMojibake(document.sourceArchivePath) : undefined,
    excerpt: normalizeScientificPlainText(document.excerpt ?? ""),
  };
}

function formatUploadedDocumentKind(document: SessionDocument): string {
  switch (document.fileType) {
    case "pdf":
      return "PDF";
    case "csv":
      return "CSV";
    case "tsv":
      return "TSV";
    case "image":
      return "image";
    case "source":
      return "source file";
    default:
      return "source file";
  }
}

function normalizeSession(session: ResearchSession): ResearchSession {
  session.schemaVersion = CURRENT_RESEARCH_SESSION_SCHEMA_VERSION;
  session.workspacePath = normalizeWorkspacePath(session.workspacePath);
  session.autoResearchEnabled ??= false;
  session.externalDataAcquisitionEnabled ??= true;
  session.workflow = normalizeWorkflow(session.workflow);
  session.authors = normalizeAuthors(session.authors);
  session.documents = (session.documents ?? []).map((document) => normalizeDocument(document));
  session.messages = (session.messages ?? []).map((message) => ({
    ...message,
    content: normalizeWorkflowFreeText(message.content),
  }));
  session.activity ??= [];
  session.pendingWrites ??= [];
  session.pendingCommands ??= [];
  session.isolatedRuns ??= [];
  session.pendingWrites = session.pendingWrites.map((proposal) => normalizePendingWriteProposal(proposal));
  session.isolatedRuns = session.isolatedRuns.map((run) => ({
    ...run,
    agents: (run.agents ?? []).map((agent) => normalizeAgentRun(agent)),
  }));
  return attachWorkflowNavigatorProjection(
    session,
    Math.max(0, Number(session.workflowRevision ?? 0) || 0),
  );
}

interface StoredModelConfig extends Omit<ModelConfig, "hasStoredApiKey" | "clearStoredApiKey"> {
  encryptedApiKey?: string;
}

function providerUsesStoredSecret(provider: ModelConfig["provider"]): boolean {
  return provider === "openai-compatible";
}

/**
 * Every registry projection uses the shared fixed application capacity. Old declarations
 * cannot override it. This policy is not provider capability discovery; credential and
 * endpoint handling stay independent from token planning.
 */
function toStoredModelBase(model: ModelConfig): StoredModelConfig {
  return {
    id: model.id.trim(),
    label: model.label.trim(),
    provider: model.provider,
    model: model.model.trim(),
    baseUrl: model.baseUrl.trim(),
    apiKeyEnv: model.apiKeyEnv?.trim() || undefined,
    temperatureOverride:
      typeof model.temperatureOverride === "number" && Number.isFinite(model.temperatureOverride)
        ? model.temperatureOverride
        : undefined,
    contextWindowTokens: REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS,
    maxOutputTokens: REGISTRY_STANDARD_MAX_OUTPUT_TOKENS,
  };
}

/** Runtime/save paths persist the fixed policy; display-only reads remain non-mutating. */
function storedModelNeedsFixedTokenPolicy(model: StoredModelConfig): boolean {
  return (
    model.contextWindowTokens !== REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS ||
    model.maxOutputTokens !== REGISTRY_STANDARD_MAX_OUTPUT_TOKENS
  );
}

function toClientModel(model: StoredModelConfig): ModelConfig {
  return {
    id: model.id,
    label: model.label,
    provider: model.provider,
    model: model.model,
    baseUrl: model.baseUrl,
    apiKeyEnv: model.apiKeyEnv,
    temperatureOverride: model.temperatureOverride,
    contextWindowTokens: REGISTRY_STANDARD_CONTEXT_WINDOW_TOKENS,
    maxOutputTokens: REGISTRY_STANDARD_MAX_OUTPUT_TOKENS,
    hasStoredApiKey: Boolean(model.encryptedApiKey || model.apiKey),
  };
}

function resolveRuntimeModelApiKey(model: StoredModelConfig, key: Buffer): string | undefined {
  let storedApiKey = "";
  if (model.encryptedApiKey) {
    try {
      storedApiKey = decryptSecret(model.encryptedApiKey, key).trim();
    } catch {
      storedApiKey = "";
    }
  }
  if (storedApiKey) {
    return storedApiKey;
  }

  const envApiKey = model.apiKeyEnv ? process.env[model.apiKeyEnv]?.trim() : "";
  return envApiKey || undefined;
}

function encryptSecret(secret: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    MODEL_KEY_VERSION,
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

function decryptSecret(payload: string, key: Buffer): string {
  const [version, ivBase64, authTagBase64, encryptedBase64] = payload.split(":");
  if (version !== MODEL_KEY_VERSION || !ivBase64 || !authTagBase64 || !encryptedBase64) {
    return payload;
  }

  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivBase64, "base64"));
  decipher.setAuthTag(Buffer.from(authTagBase64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedBase64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

function buildTitle(title: string | undefined): string {
  const source = title?.trim() || "Project Name";
  return source.length > 48 ? `${source.slice(0, 45)}...` : source;
}

function buildChairpersonKickoff(): string {
  return [
    "Which source paper should AutoPhysicist start from?",
    "",
    "Start with an arXiv ID, a TeX/source file, or a reference PDF.",
    "",
    "Uploading a file starts source processing automatically. If you paste an arXiv ID, press Send.",
    "",
    "PDF uploads are supported, but equations and complex layouts may not always be parsed completely.",
  ].join("\n");
}

function toPowerShellLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function buildPythonCandidates(
  workspacePath: string,
  appRoot = APP_ROOT,
  environment: NodeJS.ProcessEnv = process.env,
): Array<{ executable: string; source: string }> {
  const localAppData = environment.LOCALAPPDATA ?? "";
  const userProfile = environment.USERPROFILE ?? "";
  const condaPrefix = environment.CONDA_PREFIX ?? "";
  const envCandidates = [environment.PYTHON_EXECUTABLE, environment.PYTHON_PATH].filter(
    (entry): entry is string => Boolean(entry?.trim()),
  );

  const candidateList = [
    ...envCandidates.map((entry) => ({ executable: entry, source: "environment" })),
    { executable: path.join(workspacePath, ".venv", "Scripts", "python.exe"), source: "workspace .venv" },
    { executable: path.join(workspacePath, "venv", "Scripts", "python.exe"), source: "workspace venv" },
    { executable: path.join(workspacePath, ".venv", "bin", "python"), source: "workspace .venv" },
    { executable: path.join(workspacePath, "venv", "bin", "python"), source: "workspace venv" },
    // The launcher prepares the application environment, while research outputs
    // normally live in a separate workspace. Keep explicit/workspace overrides,
    // then use that prepared environment before falling back to system Python.
    { executable: path.join(appRoot, ".venv", "Scripts", "python.exe"), source: "application .venv" },
    { executable: path.join(appRoot, ".venv", "bin", "python"), source: "application .venv" },
    { executable: path.join(workspacePath, "Libs", "Python", "python3", "python.exe"), source: "workspace bundled Python" },
    {
      executable: path.join(path.dirname(workspacePath), "Libs", "Python", "python3", "python.exe"),
      source: "parent workspace bundled Python",
    },
    ...(condaPrefix.trim() ? [{ executable: path.join(condaPrefix, "python.exe"), source: "conda prefix" }] : []),
    { executable: "py", source: "python launcher" },
    { executable: "python", source: "PATH" },
    { executable: "python3", source: "PATH" },
    { executable: "D:\\python\\python.exe", source: "common install" },
    ...(userProfile.trim() ? [
      { executable: path.join(userProfile, "anaconda3", "python.exe"), source: "anaconda" },
      { executable: path.join(userProfile, "miniconda3", "python.exe"), source: "miniconda" },
    ] : []),
    ...(localAppData.trim() ? ["Python313", "Python312", "Python311", "Python310", "Python39"].map(version => ({
      executable: path.join(localAppData, "Programs", "Python", version, "python.exe"), source: "user install",
    })) : []),
    { executable: "C:\\Python313\\python.exe", source: "common install" },
    { executable: "C:\\Python312\\python.exe", source: "common install" },
    { executable: "C:\\Python311\\python.exe", source: "common install" },
    { executable: "C:\\Python310\\python.exe", source: "common install" },
    { executable: "C:\\Python39\\python.exe", source: "common install" },
  ];

  const seen = new Set<string>();
  return candidateList.filter((candidate) => {
    const key = candidate.executable.trim().toLowerCase();
    if (!key || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function looksLikeFilesystemPath(executable: string): boolean {
  return /^[a-z]:\\/i.test(executable) || executable.includes("/") || executable.includes("\\");
}

function decodingNoiseScore(value: string): number {
  return (
    (value.match(/�/g) ?? []).length * 4 +
    (value.match(/锟/g) ?? []).length * 3 +
    (value.split("\u0000").length - 1) * 3
  );
}

function decodeProcessOutput(chunks: Buffer[]): string {
  if (!chunks.length) {
    return "";
  }

  const combined = Buffer.concat(chunks);
  const utf8 = combined.toString("utf8");
  const utf8Score = decodingNoiseScore(utf8);

  try {
    const gbk = new TextDecoder("gbk").decode(combined);
    const gbkScore = decodingNoiseScore(gbk);
    if (gbkScore < utf8Score) {
      return gbk;
    }
  } catch {
    // Ignore decoder fallback failures and keep utf8.
  }

  return utf8;
}

async function probePythonCandidate(
  executable: string,
  source: string,
): Promise<PythonRuntimeInfo | null> {
  if (looksLikeFilesystemPath(executable)) {
    try {
      await stat(executable);
    } catch {
      return null;
    }
  }

  return new Promise((resolve) => {
    // A launcher/PATH command is not an executable identity. Ask the interpreter
    // itself, without user-site/cwd startup hooks, and retain a venv's launch path.
    const child = spawn(executable, ["-I", "-S", "-c", 'import json, sys; print(json.dumps({"executable": sys.executable, "version": "Python " + sys.version.split()[0]}, ensure_ascii=True))'], {
      windowsHide: true,
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const finish = (value: PythonRuntimeInfo | null) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, RUNTIME_PROBE_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    child.stderr.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    child.on("error", () => finish(null));

    child.on("close", async (exitCode) => {
      const stdout = decodeProcessOutput(stdoutChunks);
      if (settled || exitCode !== 0) {
        finish(null);
        return;
      }
      try {
        const result: unknown = JSON.parse(stdout.trim());
        if (!result || typeof result !== "object" || Array.isArray(result)) {
          finish(null);
          return;
        }
        const { executable: resolvedExecutable, version } = result as Record<string, unknown>;
        if (typeof resolvedExecutable !== "string" || !path.isAbsolute(resolvedExecutable) || [...resolvedExecutable].some(character => character.charCodeAt(0) < 32)
          || typeof version !== "string" || !/^Python \d+\.\d+[\w.+-]*$/.test(version)
          || !(await stat(resolvedExecutable)).isFile()) {
          finish(null);
          return;
        }
        finish({
          detected: true,
          executable: resolvedExecutable,
          version,
          source,
          checkedAt: new Date().toISOString(),
        });
      } catch {
        finish(null);
      }
    });
  });
}

function truncateOutput(value: string): string {
  if (value.length <= OUTPUT_LIMIT) {
    return value;
  }
  const remainder = value.length - OUTPUT_LIMIT;
  return `${value.slice(0, OUTPUT_LIMIT)}\n...[truncated ${remainder} chars]`;
}

function previewText(value: string, maxLength = 96): string {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return "[empty]";
  }
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 3)}...` : normalized;
}

function sanitizeDocumentName(value: string): string {
  const base = path.basename(value || "document.pdf");
  return base.replace(/[<>:"/\\|?*\p{Cc}]+/gu, "_");
}

function buildDocumentExcerpt(value: string, maxLength = DOCUMENT_EXCERPT_LIMIT): string {
  const normalized = normalizeScientificPlainText(value);
  if (!normalized) {
    return "[No extractable text was found in this PDF.]";
  }
  return truncateDocumentTextAtBoundary(normalized, maxLength);
}

function truncateDocumentTextAtBoundary(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  const hardLimit = Math.max(0, maxLength - 3);
  const window = value.slice(0, hardLimit);
  const sentenceBoundary = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("? "),
    window.lastIndexOf("! "),
    window.lastIndexOf("。"),
    window.lastIndexOf("？"),
    window.lastIndexOf("！"),
  );
  if (sentenceBoundary > Math.floor(hardLimit * 0.55)) {
    return `${window.slice(0, sentenceBoundary + 1).trimEnd()}...`;
  }

  const wordBoundary = window.search(/\s+\S*$/u);
  const fallbackEnd = wordBoundary > Math.floor(hardLimit * 0.55) ? wordBoundary : hardLimit;
  return `${window.slice(0, fallbackEnd).trimEnd()}...`;
}

function stripUnsupportedFallbackChain(command: string): string {
  const fallbackIndex = command.indexOf("||");
  if (fallbackIndex < 0) {
    return command;
  }
  return command.slice(0, fallbackIndex).trimEnd();
}

function formatCommandResult(proposal: PendingCommandProposal): string {
  const sections = [
    `Command executed in ${proposal.relativeCwd}.`,
    `Command: ${proposal.command}`,
    proposal.resolvedCommand ? `Executed as: ${proposal.resolvedCommand}` : "",
    `Exit code: ${proposal.exitCode ?? "unknown"}`,
  ].filter(Boolean);

  if (proposal.stdout) {
    sections.push("", "STDOUT:", proposal.stdout);
  }

  if (proposal.stderr) {
    sections.push("", "STDERR:", proposal.stderr);
  }

  return sections.join("\n");
}

function resolveDocumentById(documents: SessionDocument[], documentId: string): SessionDocument {
  const document = documents.find((entry) => entry.id === documentId);
  if (!document) {
    throw new Error(`Unknown uploaded document: ${documentId}`);
  }
  return document;
}

function containsBlockedCommand(command: string): string | null {
  const checks: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /\bgit\s+reset\s+--hard\b/i, label: "git reset --hard" },
    { pattern: /\bgit\s+clean\s+-f/i, label: "git clean -f" },
    { pattern: /\brm\s+-rf\b/i, label: "rm -rf" },
    { pattern: /\bdel\b/i, label: "del" },
    { pattern: /\bremove-item\b/i, label: "Remove-Item" },
    { pattern: /\bshutdown\b/i, label: "shutdown" },
    { pattern: /\brestart-computer\b/i, label: "Restart-Computer" },
    { pattern: /\bstop-computer\b/i, label: "Stop-Computer" },
    { pattern: /\bformat\b/i, label: "format" },
  ];

  const blocked = checks.find((entry) => entry.pattern.test(command));
  return blocked?.label ?? null;
}

async function executeTerminalCommand(
  command: string,
  cwd: string,
  pythonRuntime?: PythonRuntimeInfo,
): Promise<{ stdout: string; stderr: string; exitCode: number | null; resolvedCommand: string }> {
  const blockedLabel = containsBlockedCommand(command);
  if (blockedLabel) {
    throw new Error(`Blocked command pattern detected: ${blockedLabel}`);
  }

  const resolvedCommand = resolveTerminalCommand(command, pythonRuntime);

  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", resolvedCommand],
      {
        cwd,
        windowsHide: true,
      },
    );

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, TERMINAL_TIMEOUT_MS);

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    child.stderr.on("data", (chunk: Buffer | string) => {
      stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (exitCode) => {
      clearTimeout(timer);
      const stdout = decodeProcessOutput(stdoutChunks);
      const stderr = decodeProcessOutput(stderrChunks);
      const normalizedStdout = truncateOutput(stdout.trim());
      const timeoutSuffix = timedOut ? "\n[process timed out after 120 seconds]" : "";
      const normalizedStderr = truncateOutput(`${stderr.trim()}${timeoutSuffix}`.trim());
      resolve({
        stdout: normalizedStdout,
        stderr: normalizedStderr,
        exitCode: timedOut ? null : exitCode,
        resolvedCommand,
      });
    });
  });
}

function resolveTerminalCommand(command: string, pythonRuntime?: PythonRuntimeInfo): string {
  const normalizedCommand = stripUnsupportedFallbackChain(command);

  if (!pythonRuntime?.detected || !pythonRuntime.executable) {
    return normalizedCommand;
  }

  const trimmed = normalizedCommand.trimStart();
  const pythonAliasMatch = trimmed.match(/^(python(?:3)?|py)\b/i);
  if (!pythonAliasMatch) {
    return normalizedCommand;
  }

  const rest = trimmed.slice(pythonAliasMatch[0].length).trimStart();
  return `& ${toPowerShellLiteral(pythonRuntime.executable)}${rest ? ` ${rest}` : ""}`;
}

/**
 * Merge two per-stage rerun-failure maps, keeping the larger count for each stage so a
 * spent retry can never be handed back by a concurrent write.
 */
function mergeStageRerunFailures(
  left: Record<string, number> | undefined,
  right: Record<string, number> | undefined,
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const source of [left, right]) {
    if (!source || typeof source !== "object") continue;
    for (const [key, value] of Object.entries(source)) {
      const count = Math.max(0, Number(value ?? 0) || 0);
      if (count > (merged[key] ?? 0)) merged[key] = count;
    }
  }
  return merged;
}

// Epoch-aware fuse merge: per kind, the side with the HIGHER reset epoch owns the
// count (a committed success bumps the epoch when it re-arms the fuse, so a stale
// concurrent save cannot Math.max a cleared count back to life); equal epochs keep
// the conservative Math.max behaviour.
function mergeStageRerunFuseState(
  leftCounts: Record<string, number> | undefined,
  leftEpochs: Record<string, number> | undefined,
  rightCounts: Record<string, number> | undefined,
  rightEpochs: Record<string, number> | undefined,
  leftLabels?: Record<string, string[]>,
  rightLabels?: Record<string, string[]>,
): { counts: Record<string, number>; epochs: Record<string, number>; labels: Record<string, string[]> } {
  const normalizeCount = (value: unknown): number => Math.max(0, Number(value ?? 0) || 0);
  const kinds = new Set([
    ...Object.keys(leftCounts ?? {}),
    ...Object.keys(rightCounts ?? {}),
    ...Object.keys(leftEpochs ?? {}),
    ...Object.keys(rightEpochs ?? {}),
    ...Object.keys(leftLabels ?? {}),
    ...Object.keys(rightLabels ?? {}),
  ]);
  const counts: Record<string, number> = {};
  const epochs: Record<string, number> = {};
  const labels: Record<string, string[]> = {};
  for (const kind of kinds) {
    const leftEpoch = normalizeCount(leftEpochs?.[kind]);
    const rightEpoch = normalizeCount(rightEpochs?.[kind]);
    const leftCount = normalizeCount(leftCounts?.[kind]);
    const rightCount = normalizeCount(rightCounts?.[kind]);
    const epoch = Math.max(leftEpoch, rightEpoch);
    const count = leftEpoch === rightEpoch
      ? Math.max(leftCount, rightCount)
      : leftEpoch > rightEpoch ? leftCount : rightCount;
    // The failed-call labels follow the same epoch rule as the count they annotate:
    // the reset that cleared the count also cleared its labels, so a stale writer with
    // an older epoch cannot revive them; equal epochs keep the union.
    const kindLabels = leftEpoch === rightEpoch
      ? unionStageRerunFailureStageLabels(leftLabels?.[kind], rightLabels?.[kind])
      : leftEpoch > rightEpoch
        ? normalizeStageRerunFailureStageLabelList(leftLabels?.[kind])
        : normalizeStageRerunFailureStageLabelList(rightLabels?.[kind]);
    if (epoch > 0) epochs[kind] = epoch;
    if (count > 0) counts[kind] = count;
    if (kindLabels.length) labels[kind] = kindLabels;
  }
  return { counts, epochs, labels };
}

// Committed degraded-artifact runs are append-only provenance: within a validation
// target both sides' records are kept (same run id: the incoming record wins), so a
// protected merge that prefers the fresher snapshot cannot erase a record the caller
// wrote in the same save as its fuse reset.
function mergeDegradedArtifactRunRecords(
  latest: ResearchWorkflowState["degradedArtifactRuns"],
  incoming: ResearchWorkflowState["degradedArtifactRuns"],
): ResearchWorkflowState["degradedArtifactRuns"] {
  const latestList = Array.isArray(latest) ? latest : [];
  const incomingList = Array.isArray(incoming) ? incoming : [];
  if (!latestList.length && !incomingList.length) {
    return incoming === undefined ? latest : incoming;
  }
  const incomingRunIds = new Set(incomingList.map((record) => record?.runId));
  return [
    ...latestList.filter((record) => record && !incomingRunIds.has(record.runId)),
    ...incomingList,
  ];
}

export class StorageService {
  private runtimeCache: RuntimeInfo | null = null;
  private runtimeCacheWorkspacePath = "";
  private modelKeyCache: Buffer | null = null;

  private async readSessionRecord(filePath: string, persistMigration = true): Promise<ResearchSession> {
    const raw = await readJsonFile<unknown>(filePath);
    assertLegacySessionRecord(raw);
    const migration = migrateResearchSessionRecord(raw);
    const normalized = normalizeSession(migration.session);
    if (migration.migrated && persistMigration) {
      await writeJsonFile(filePath, compactSessionForPersistence(normalized));
    }
    return normalized;
  }

  private async persistSessionSnapshot(session: ResearchSession): Promise<void> {
    assertLegacySessionRecord(session);
    const normalizedSession = normalizeSession(session);
    await writeJsonFile(sessionPath(session.id), compactSessionForPersistence(normalizedSession));
  }

  private async reconcileCanonicalRepairArtifacts(session: ResearchSession): Promise<boolean> {
    const workflow = session.workflow;
    const currentPacket = workflow.activeRepairPacket;
    const persistedPacketPath = workflow.activeRepairPacketPath;
    if (!currentPacket || !persistedPacketPath) {
      return false;
    }

    const absolutePacketPath = path.isAbsolute(persistedPacketPath)
      ? persistedPacketPath
      : path.join(session.workspacePath, persistedPacketPath);
    if (!(await pathExists(absolutePacketPath))) {
      return false;
    }

    try {
      const exactPacket = await readJsonFile<ResearchRepairPacket>(absolutePacketPath);
      if (
        exactPacket.schemaVersion !== "autophysicist-repair-packet-v1" ||
        typeof exactPacket.repairId !== "string" ||
        exactPacket.repairId.trim().length === 0 ||
        typeof exactPacket.packetSha256 !== "string" ||
        exactPacket.packetSha256.trim().length === 0 ||
        exactPacket.repairId !== currentPacket.repairId ||
        !(exactPacket.status in REPAIR_STATUS_RANK)
      ) {
        return false;
      }

      const candidateReceiptPath = workflow.activeRepairReceiptPath
        ? path.isAbsolute(workflow.activeRepairReceiptPath)
          ? workflow.activeRepairReceiptPath
          : path.join(session.workspacePath, workflow.activeRepairReceiptPath)
        : path.join(path.dirname(absolutePacketPath), "repair-receipt.json");
      let receipt: ResearchRepairReceipt | undefined;
      if (await pathExists(candidateReceiptPath)) {
        const parsedReceipt = await readJsonFile<ResearchRepairReceipt>(candidateReceiptPath).catch(() => undefined);
        if (
          (parsedReceipt?.schemaVersion === "autophysicist-repair-receipt-v1" ||
            parsedReceipt?.schemaVersion === "autophysicist-repair-receipt-v2" &&
            isRepairReceiptPayloadBindingValid(parsedReceipt.payloadBinding, { sessionId: session.id,
              repairId: exactPacket.repairId, packetSha256: exactPacket.packetSha256,
              targetRoute: exactPacket.targetRoute.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() })) &&
          parsedReceipt.effectiveChangeStatus !== "unchanged" &&
          parsedReceipt.repairId === exactPacket.repairId &&
          parsedReceipt.reviewedPacketSha256 === exactPacket.packetSha256
        ) {
          receipt = parsedReceipt;
        }
      }

      const recoveredStatus =
        receipt && exactPacket.status === "active" ? "receipt_recorded" : exactPacket.status;
      if (recoveredStatus === "receipt_recorded" && !receipt) {
        return false;
      }
      const persistedSessionReceipt = workflow.activeRepairReceipt;
      const persistedSessionCarriesReceiptCommit = Boolean(
        (persistedSessionReceipt?.schemaVersion === "autophysicist-repair-receipt-v1" ||
          persistedSessionReceipt?.schemaVersion === "autophysicist-repair-receipt-v2" &&
          isRepairReceiptPayloadBindingValid(persistedSessionReceipt.payloadBinding, { sessionId: session.id,
            repairId: currentPacket.repairId, packetSha256: currentPacket.packetSha256,
            targetRoute: currentPacket.targetRoute.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() })) &&
        persistedSessionReceipt.effectiveChangeStatus !== "unchanged" &&
        persistedSessionReceipt.repairId === currentPacket.repairId &&
        persistedSessionReceipt.reviewedPacketSha256 === currentPacket.packetSha256,
      );
      if (
        currentPacket.status === "active" &&
        REPAIR_STATUS_RANK[recoveredStatus] > REPAIR_STATUS_RANK[currentPacket.status] &&
        !persistedSessionCarriesReceiptCommit
      ) {
        // Packet/receipt sidecars become visible before the session commit. A crash in that
        // interval leaves a valid-looking but unaccepted receipt on disk, so the persisted
        // session remains the commit authority and disk files alone may not spend a repair
        // round. Legacy sessions remain recoverable when they already persisted either the
        // advanced packet status or a matching embedded receipt.
        return false;
      }
      if (REPAIR_STATUS_RANK[recoveredStatus] < REPAIR_STATUS_RANK[currentPacket.status]) {
        return false;
      }

      const recoveredPacket: ResearchRepairPacket = {
        ...exactPacket,
        status: recoveredStatus,
        updatedAt: receipt?.createdAt ?? exactPacket.updatedAt,
        verdictArtifacts: (exactPacket.verdictArtifacts ?? []).map((artifact) => {
          const persistedArtifact = { ...artifact };
          delete persistedArtifact.exactText;
          return persistedArtifact;
        }),
      };
      const normalizedPacketPath = normalizePersistedArtifactPath(absolutePacketPath) ?? persistedPacketPath;
      const normalizedReceiptPath = receipt
        ? normalizePersistedArtifactPath(candidateReceiptPath)
        : undefined;
      const historyRecord: ResearchRepairHistoryRecord = {
        repairId: recoveredPacket.repairId,
        sourceGateId: recoveredPacket.sourceGateId,
        sourceGateLabel: recoveredPacket.sourceGateLabel,
        targetRoute: recoveredPacket.targetRoute,
        targetStage: recoveredPacket.targetStage,
        packetPath: normalizedPacketPath,
        receiptPath: normalizedReceiptPath,
        status: recoveredPacket.status,
        createdAt: recoveredPacket.createdAt,
        updatedAt: recoveredPacket.updatedAt,
        closedAt: recoveredPacket.status === "closed" ? recoveredPacket.updatedAt : undefined,
      };
      const repairHistory = [...(workflow.repairHistory ?? [])];
      const existingHistoryIndex = repairHistory.findIndex((entry) => entry.repairId === recoveredPacket.repairId);
      if (existingHistoryIndex >= 0) {
        repairHistory[existingHistoryIndex] = historyRecord;
      } else {
        repairHistory.push(historyRecord);
      }
      repairHistory.sort((left, right) => left.createdAt.localeCompare(right.createdAt));

      const previousState = JSON.stringify({
        packet: workflow.activeRepairPacket,
        packetPath: workflow.activeRepairPacketPath,
        receipt: workflow.activeRepairReceipt,
        receiptPath: workflow.activeRepairReceiptPath,
        history: workflow.repairHistory,
      });
      if (recoveredPacket.status === "closed" || recoveredPacket.status === "superseded") {
        workflow.activeRepairPacket = undefined;
        workflow.activeRepairPacketPath = undefined;
        workflow.activeRepairReceipt = undefined;
        workflow.activeRepairReceiptPath = undefined;
      } else {
        workflow.activeRepairPacket = recoveredPacket;
        workflow.activeRepairPacketPath = normalizedPacketPath;
        workflow.activeRepairReceipt = receipt;
        workflow.activeRepairReceiptPath = normalizedReceiptPath;
      }
      workflow.repairHistory = repairHistory;

      return previousState !== JSON.stringify({
        packet: workflow.activeRepairPacket,
        packetPath: workflow.activeRepairPacketPath,
        receipt: workflow.activeRepairReceipt,
        receiptPath: workflow.activeRepairReceiptPath,
        history: workflow.repairHistory,
      });
    } catch {
      // Repair artifacts are authoritative only when both their identity and JSON structure are readable.
      return false;
    }
  }

  private async reconcileSessionExportArtifact(
    session: ResearchSession,
    persistChanges = true,
  ): Promise<ResearchSession> {
    let changed = false;
    const workflow = session.workflow;
    const persistedClaimEvidencePath = workflow.claimEvidenceContractJsonPath;
    const claimEvidencePath = persistedClaimEvidencePath
      ? path.isAbsolute(persistedClaimEvidencePath)
        ? persistedClaimEvidencePath
        : path.join(session.workspacePath, persistedClaimEvidencePath)
      : undefined;

    if (claimEvidencePath && (await pathExists(claimEvidencePath))) {
      try {
        const artifact = await readJsonFile<ResearchClaimEvidenceContract>(claimEvidencePath);
        const normalizedArtifact = normalizeClaimEvidenceContract(artifact);
        if (
          normalizedArtifact &&
          JSON.stringify(workflow.claimEvidenceContract) !== JSON.stringify(normalizedArtifact)
        ) {
          workflow.claimEvidenceContract = normalizedArtifact;
          changed = true;
        }
      } catch {
        // Keep the persisted session state when the API-authored artifact cannot be read.
      }
    }

    const persistedDataNeedPath = workflow.dataNeedCheckJsonPath;
    const dataNeedPath = persistedDataNeedPath
      ? path.isAbsolute(persistedDataNeedPath)
        ? persistedDataNeedPath
        : path.join(session.workspacePath, persistedDataNeedPath)
      : undefined;

    if (dataNeedPath && (await pathExists(dataNeedPath))) {
      try {
        const artifact = await readJsonFile<ResearchDataNeedCheckArtifact>(dataNeedPath);
        const normalizedArtifact = normalizeDataNeedCheckArtifact(artifact);
        if (normalizedArtifact && JSON.stringify(workflow.dataNeedCheck) !== JSON.stringify(normalizedArtifact)) {
          workflow.dataNeedCheck = normalizedArtifact;
          changed = true;
        }
      } catch {
        // Keep the persisted session state when the API-authored artifact cannot be read.
      }
    }

    // The standalone API-authored JSON is the durable scientific record. Rehydrate the
    // session projection from it so older session schemas, interrupted saves, or a stale
    // field-by-field normalizer cannot silently erase review judgments or repair routing.
    const persistedComputationReviewPath = workflow.computationReviewJsonPath;
    const computationReviewPath = persistedComputationReviewPath
      ? path.isAbsolute(persistedComputationReviewPath)
        ? persistedComputationReviewPath
        : path.join(session.workspacePath, persistedComputationReviewPath)
      : undefined;

    if (computationReviewPath && (await pathExists(computationReviewPath))) {
      try {
        const artifact = await readJsonFile<ResearchComputationReviewArtifact>(computationReviewPath);
        const normalizedArtifact = normalizeComputationReviewArtifactForPersistence(artifact);
        if (
          normalizedArtifact &&
          JSON.stringify(workflow.computationReview) !== JSON.stringify(normalizedArtifact)
        ) {
          workflow.computationReview = normalizedArtifact;
          changed = true;
        }
      } catch {
        // Keep the persisted session projection when the authoritative JSON cannot be read.
      }
    }

    const persistedJournalFitReviewPath = workflow.journalFitReviewJsonPath;
    const journalFitReviewPath = resolveExplicitWorkflowArtifactPath(
      session.workspacePath,
      persistedJournalFitReviewPath,
    );

    if (journalFitReviewPath && (await pathExists(journalFitReviewPath))) {
      try {
        const artifact = await readJsonFile<ResearchJournalFitReviewArtifact>(journalFitReviewPath);
        const normalizedArtifact = normalizeJournalFitReviewArtifact(artifact);
        if (
          normalizedArtifact &&
          JSON.stringify(workflow.journalFitReview) !== JSON.stringify(normalizedArtifact)
        ) {
          // The standalone API-authored JSON is the scientific authority. This
          // migration only restores fields lost by an older session normalizer.
          workflow.journalFitReview = normalizedArtifact;
          changed = true;
        }
      } catch {
        // Keep the persisted session projection when the authoritative JSON cannot be read.
      }
    }

    // Rehydrate only artifacts that the current workflow snapshot still points
    // to. An upstream repair deliberately clears these pointers while leaving
    // the immutable files on disk for provenance. Probing a conventional output
    // path here would resurrect a superseded artifact and make the navigator
    // jump past stages that have not run for the revised target.
    const persistedClaimReconciliationPath = workflow.claimReconciliationJsonPath;
    const claimReconciliationPath = resolveExplicitWorkflowArtifactPath(
      session.workspacePath,
      persistedClaimReconciliationPath,
    );

    if (claimReconciliationPath && (await pathExists(claimReconciliationPath))) {
      try {
        const artifact = await readJsonFile<ResearchClaimReconciliationArtifact>(claimReconciliationPath);
        const normalizedArtifact = normalizeClaimReconciliationArtifact(artifact);
        if (
          normalizedArtifact &&
          JSON.stringify(workflow.claimReconciliation) !== JSON.stringify(normalizedArtifact)
        ) {
          workflow.claimReconciliation = normalizedArtifact;
          changed = true;
        }
        const normalizedJsonPath = normalizePersistedArtifactPath(claimReconciliationPath);
        if (workflow.claimReconciliationJsonPath !== normalizedJsonPath) {
          workflow.claimReconciliationJsonPath = normalizedJsonPath;
          changed = true;
        }
        const artifactDirectory = path.dirname(claimReconciliationPath);
        const texPath = path.join(artifactDirectory, "claim-reconciliation.tex");
        if (await pathExists(texPath)) {
          const normalizedTexPath = normalizePersistedArtifactPath(texPath);
          if (workflow.claimReconciliationMarkdownPath !== normalizedTexPath) {
            workflow.claimReconciliationMarkdownPath = normalizedTexPath;
            changed = true;
          }
        }
        const pdfPath = path.join(artifactDirectory, "claim-reconciliation.pdf");
        if (await pathExists(pdfPath)) {
          const normalizedPdfPath = normalizePersistedArtifactPath(pdfPath);
          if (workflow.claimReconciliationPath !== normalizedPdfPath) {
            workflow.claimReconciliationPath = normalizedPdfPath;
            changed = true;
          }
        }
      } catch {
        // Keep the persisted session projection when the authoritative JSON cannot be read.
      }
    }

    const persistedRawManifestPath = workflow.dataAutoAcquisitionFetchManifestPath;
    const rawManifestPath = resolveExplicitWorkflowArtifactPath(
      session.workspacePath,
      persistedRawManifestPath,
    );

    if (rawManifestPath && (await pathExists(rawManifestPath))) {
      try {
        const manifest = await readJsonFile<ResearchExternalDataManifest>(rawManifestPath);
        if (manifest && Array.isArray(manifest.files)) {
          const normalizedManifestPath = normalizePersistedArtifactPath(rawManifestPath);
          const normalizedRawPaths = manifest.files
            .filter((entry) => entry.status === "saved" && Boolean(entry.filePath))
            .map((entry) => normalizePersistedArtifactPath(entry.filePath))
            .filter((entry): entry is string => Boolean(entry));
          if (workflow.dataAutoAcquisitionFetchManifestPath !== normalizedManifestPath) {
            workflow.dataAutoAcquisitionFetchManifestPath = normalizedManifestPath;
            changed = true;
          }
          if (JSON.stringify(workflow.dataAutoAcquisitionFetchManifest) !== JSON.stringify(manifest)) {
            workflow.dataAutoAcquisitionFetchManifest = manifest;
            changed = true;
          }
          if (JSON.stringify(workflow.dataAutoAcquisitionRawPaths ?? []) !== JSON.stringify(normalizedRawPaths)) {
            workflow.dataAutoAcquisitionRawPaths = normalizedRawPaths;
            changed = true;
          }
        }
      } catch {
        // Leave an unreadable manifest untouched; Data Intake Validation will not treat it as evidence.
      }
    }

    const artifact = session.workflow.exportArtifact;
    if (!artifact) {
      if (changed && persistChanges) {
        await this.persistSessionSnapshot(session);
      }
      return session;
    }

    const exportGate = session.workflow.exportGate;
    const hasFatalExportLog =
      typeof artifact.log === "string" &&
      /! Missing \$ inserted\.|No pages of output\.|Emergency stop\.|Fatal error|Citation [`'][^`']+['`] undefined/i.test(
        artifact.log,
      );

    const candidatePdfPath =
      artifact.pdfPath ||
      (artifact.texPath ? path.join(path.dirname(artifact.texPath), "manuscript.pdf") : undefined);
    const texExists = await pathExists(artifact.texPath);
    const noteExists = await pathExists(artifact.notePath);
    const programExists = await pathExists(artifact.programPath);
    const pdfExists = await pathExists(candidatePdfPath);

    const shouldTrustPdf =
      pdfExists &&
      !hasFatalExportLog &&
      exportGate?.status !== "failed" &&
      (exportGate?.pdfGenerated !== false);

    if (pdfExists && candidatePdfPath && artifact.pdfPath !== candidatePdfPath) {
      artifact.pdfPath = candidatePdfPath;
      changed = true;
    }

    if (shouldTrustPdf && artifact.status !== "pdf_generated") {
      artifact.status = "pdf_generated";
      changed = true;
    }

    if ((!shouldTrustPdf || !pdfExists) && artifact.status === "pdf_generated") {
      artifact.status = texExists ? "tex_only" : "pending";
      artifact.pdfPath = undefined;
      changed = true;
    }

    if (!texExists && artifact.texPath) {
      artifact.status = pdfExists ? "pdf_generated" : "pending";
      changed = true;
    }

    if (!noteExists && artifact.notePath) {
      artifact.notePath = undefined;
      changed = true;
    }

    if (!(await pathExists(artifact.bibPath)) && artifact.bibPath) {
      artifact.bibPath = undefined;
      changed = true;
    }

    if (!programExists && artifact.programPath) {
      artifact.programPath = undefined;
      changed = true;
    }

    if (changed && persistChanges) {
      await this.persistSessionSnapshot(session);
    }

    return session;
  }

  async init(): Promise<void> {
    await mkdir(SESSIONS_DIR, { recursive: true });
    await mkdir(SANDBOXES_DIR, { recursive: true });
    await mkdir(UPLOADS_DIR, { recursive: true });
    try {
      await stat(SETTINGS_PATH);
    } catch {
      const example = await readJsonFile<AppSettings>(SETTINGS_EXAMPLE_PATH);
      await writeJsonFile(SETTINGS_PATH, example);
    }
  }

  private async getModelEncryptionKey(): Promise<Buffer> {
    if (this.modelKeyCache) {
      return this.modelKeyCache;
    }

    await mkdir(DATA_ROOT, { recursive: true });

    try {
      const existing = (await readFile(MODEL_KEY_PATH, "utf8")).trim();
      const parsed = Buffer.from(existing, "base64");
      if (parsed.length === MODEL_KEY_BYTES) {
        this.modelKeyCache = parsed;
        return parsed;
      }
    } catch {
      // Fall through to key generation.
    }

    const created = randomBytes(MODEL_KEY_BYTES);
    await writeFile(MODEL_KEY_PATH, created.toString("base64"), "utf8");
    this.modelKeyCache = created;
    return created;
  }

  private async readStoredModels(): Promise<StoredModelConfig[]> {
    try {
      const stored = await readJsonFile<StoredModelConfig[]>(MODELS_PATH);
      let migrated = false;
      const key = await this.getModelEncryptionKey();

      const normalized = stored.map((model) => {
        const base = toStoredModelBase(model);
        let encryptedApiKey = model.encryptedApiKey?.trim() || undefined;
        const legacyApiKey = model.apiKey?.trim() || undefined;

        if (!encryptedApiKey && legacyApiKey) {
          encryptedApiKey = encryptSecret(legacyApiKey, key);
          migrated = true;
        }
        // Persist the fixed envelope during an explicit runtime/save registry operation.
        // Page hydration uses readModelsForDisplay and never migrates the registry.
        if (storedModelNeedsFixedTokenPolicy(model)) {
          migrated = true;
        }

        return {
          ...base,
          encryptedApiKey,
        };
      });

      if (migrated) {
        await writeJsonFile(MODELS_PATH, normalized);
      }

      return normalized;
    } catch {
      return readJsonFile<StoredModelConfig[]>(MODELS_EXAMPLE_PATH);
    }
  }

  async loadModels(): Promise<ModelConfig[]> {
    const stored = await this.readStoredModels();
    return stored.map((model) => toClientModel(model));
  }

  /** Display-only read: never create an encryption key or migrate the registry on page hydration. */
  async readModelsForDisplay(): Promise<ModelConfig[]> {
    let stored: StoredModelConfig[];
    try { stored = await readJsonFile<StoredModelConfig[]>(MODELS_PATH); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      stored = await readJsonFile<StoredModelConfig[]>(MODELS_EXAMPLE_PATH);
    }
    if (!Array.isArray(stored)) throw new Error("The model registry is invalid; no display defaults or migration were saved.");
    return stored.map(model => toClientModel(model));
  }

  async loadModelsForRuntime(): Promise<ModelConfig[]> {
    const stored = await this.readStoredModels();
    const key = await this.getModelEncryptionKey();

    return stored.map((model) => ({
      ...toClientModel(model),
      apiKey: resolveRuntimeModelApiKey(model, key),
    }));
  }

  async saveModels(models: ModelConfig[]): Promise<ModelConfig[]> {
    const existing = new Map((await this.readStoredModels()).map((model) => [model.id, model]));
    const key = await this.getModelEncryptionKey();

    const normalized = models.map((model) => {
      const base = toStoredModelBase(model);
      const existingModel = existing.get(base.id);
      const nextApiKey = isModelCredentialPlaceholder(model.apiKey) ? undefined : model.apiKey?.trim() || undefined;
      const clearStoredApiKey = Boolean(model.clearStoredApiKey);
      let encryptedApiKey = existingModel?.encryptedApiKey;

      if (existingModel && providerUsesStoredSecret(model.provider) &&
        !modelCredentialOriginsMatch(existingModel.baseUrl, base.baseUrl)) {
        const changedEnvironmentKey = Boolean(base.apiKeyEnv && base.apiKeyEnv !== existingModel.apiKeyEnv);
        if ((existingModel.encryptedApiKey || existingModel.apiKey || existingModel.apiKeyEnv) &&
          !nextApiKey && !clearStoredApiKey && !changedEnvironmentKey) {
          requireStoredModelCredentialOrigin(existingModel.baseUrl, base.baseUrl);
        }
        // Never carry an old stored secret over an origin change. An explicitly new
        // environment key can replace it, and an explicit clear removes inherited env use.
        encryptedApiKey = undefined;
        if (base.apiKeyEnv === existingModel.apiKeyEnv) base.apiKeyEnv = undefined;
      }

      if (!providerUsesStoredSecret(model.provider)) {
        encryptedApiKey = undefined;
      } else if (nextApiKey) {
        encryptedApiKey = encryptSecret(nextApiKey, key);
      } else if (clearStoredApiKey) {
        encryptedApiKey = undefined;
      }

      return {
        ...base,
        // The base already pins both capacity fields; neither an old stored value nor
        // a submitted per-model override can change the shared application policy.
        encryptedApiKey,
      };
    });

    await writeJsonFile(MODELS_PATH, normalized);
    return normalized.map((model) => toClientModel(model));
  }

  async loadSettings(): Promise<AppSettings> {
    return normalizeSettings(await readJsonFile<AppSettings>(SETTINGS_PATH));
  }

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    const currentSettings = await this.loadSettings();
    const nextSettings = normalizeSettings({
      ...currentSettings,
      ...settings,
    });
    await writeJsonFile(SETTINGS_PATH, nextSettings);
    this.runtimeCache = null;
    this.runtimeCacheWorkspacePath = "";
    return nextSettings;
  }

  async getRuntimeInfo(forceRefresh = false, workspacePath?: string): Promise<RuntimeInfo> {
    const effectiveWorkspacePath = workspacePath ?? (await this.loadSettings()).workspacePath;
    if (
      !forceRefresh &&
      this.runtimeCache &&
      this.runtimeCacheWorkspacePath === path.resolve(effectiveWorkspacePath)
    ) {
      return this.runtimeCache;
    }

    const runtime: RuntimeInfo = {
      python: await this.detectPythonRuntime(effectiveWorkspacePath),
    };
    this.runtimeCache = runtime;
    this.runtimeCacheWorkspacePath = path.resolve(effectiveWorkspacePath);
    return runtime;
  }

  async listSessions(): Promise<SessionSummary[]> {
    await mkdir(SESSIONS_DIR, { recursive: true });
    const files = await readdir(SESSIONS_DIR);
    const sessions = (
      await Promise.all(
        files
          .filter((file) => file.endsWith(".json"))
          .map(async (file) => {
            try {
              const session = await this.readSessionRecord(path.join(SESSIONS_DIR, file), false);
              return this.reconcileSessionExportArtifact(session, false);
            } catch {
              return null;
            }
          }),
      )
    ).filter((session): session is ResearchSession => Boolean(session));

    return sessions
      .map((session) => ({
        schemaVersion: session.schemaVersion,
        id: session.id,
        title: session.title,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        workspacePath: session.workspacePath,
        documentCount: session.documents.length,
        messageCount: session.messages.length,
        pendingWriteCount: session.pendingWrites.filter((entry) => entry.status === "pending").length,
        pendingCommandCount: session.pendingCommands.filter((entry) => entry.status === "pending").length,
        activityCount: session.activity.length,
      }))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async createSession(title?: string, chairAiModelId?: string): Promise<ResearchSession> {
    const settings = await this.loadSettings();
    const sessionWorkspacePath = resolveNewSessionWorkspacePath(settings.workspacePath);
    await mkdir(sessionWorkspacePath, { recursive: true });
    const now = new Date().toISOString();
    const session: ResearchSession = {
      schemaVersion: CURRENT_RESEARCH_SESSION_SCHEMA_VERSION,
      id: randomUUID(),
      title: buildTitle(title),
      createdAt: now,
      updatedAt: now,
      workspacePath: sessionWorkspacePath,
      autoResearchEnabled: false,
      externalDataAcquisitionEnabled: true,
      workflow: createEmptyWorkflow(),
      authors: normalizeAuthors(settings.defaultAuthors),
      documents: [],
      messages: [],
      pendingWrites: [],
      pendingCommands: [],
      isolatedRuns: [],
      activity: [],
    };

    this.appendActivity(session, {
      kind: "session",
      status: "info",
      summary: "Session created.",
    });

    const kickoff = buildChairpersonKickoff();
    this.appendMessage(session, {
      role: "assistant",
      content: kickoff,
      modelId: chairAiModelId?.trim() || undefined,
    });
    this.logMessageActivity(session, "assistant", kickoff, {
      modelId: chairAiModelId?.trim() || undefined,
    });

    await this.saveSession(session);
    return session;
  }

  async ensureSession(title?: string, chairAiModelId?: string): Promise<ResearchSession> {
    const sessions = await this.listSessions();
    if (sessions[0]) {
      return this.getSession(sessions[0].id);
    }
    return this.createSession(title, chairAiModelId);
  }

  async readSession(sessionId: string): Promise<ResearchSession> {
    return this.loadSession(sessionId, false);
  }

  /**
   * Read the persisted session record that owns workflow commit authority without
   * projecting canonical artifact files back into it. During an artifact
   * transaction, candidate files are moved onto their canonical paths before the
   * session pointer is committed. A normal getSession() in that interval would
   * mistake those uncommitted candidate bytes for accepted scientific authority.
   */
  async readSessionAuthorityRecord(sessionId: string): Promise<ResearchSession> {
    return this.readSessionRecord(sessionPath(sessionId), false);
  }

  async getSession(sessionId: string): Promise<ResearchSession> {
    // Recovery is a mutation whenever it projects durable artifact state back into
    // the session record. Keep the entire read/reconcile/write cycle on the same
    // per-session queue as saveSession(); otherwise a slow recovery that read
    // acceptance A can overwrite a subsequently committed acceptance B with its
    // stale full-session snapshot. runQueuedSessionMutation is AsyncLocalStorage-
    // aware, so callers already inside this session's mutation remain re-entrant.
    return runQueuedSessionMutation(sessionId, () => this.loadSession(sessionId, true));
  }

  private async loadSession(sessionId: string, persistRecoveredState: boolean): Promise<ResearchSession> {
    const session = await this.readSessionRecord(sessionPath(sessionId), persistRecoveredState);
    const normalizedSession = await this.reconcileSessionExportArtifact(session, persistRecoveredState);
    const canonicalRepairStateRecovered = await this.reconcileCanonicalRepairArtifacts(normalizedSession);
    let manuscriptFigurePathsRecovered = false;
    let manuscriptFigureDispositionRecovered = false;
    if (normalizedSession.workflow.manuscriptFigurePaths === undefined) {
      const storedTexPath = normalizedSession.workflow.manuscriptDraftTexPath;
      if (storedTexPath) {
        const absoluteTexPath = path.isAbsolute(storedTexPath)
          ? storedTexPath
          : path.join(normalizedSession.workspacePath, storedTexPath);
        const manuscriptLatex = await readFile(absoluteTexPath, "utf8").catch(() => "");
        if (manuscriptLatex) {
          normalizedSession.workflow.manuscriptFigurePaths = Array.from(
            new Set(
              [...manuscriptLatex.matchAll(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g)]
                .map((match) => match[1]?.trim())
                .filter((value): value is string => Boolean(value)),
            ),
          );
          manuscriptFigurePathsRecovered = true;
        }
      }
    }
    if (
      normalizedSession.workflow.manuscriptFigureDisposition === undefined &&
      normalizedSession.workflow.manuscriptDraftJsonPath
    ) {
      const storedJsonPath = normalizedSession.workflow.manuscriptDraftJsonPath;
      const absoluteJsonPath = path.isAbsolute(storedJsonPath)
        ? storedJsonPath
        : path.join(normalizedSession.workspacePath, storedJsonPath);
      const storedJson = await readFile(absoluteJsonPath, "utf8").catch(() => "");
      if (storedJson) {
        try {
          const parsed = JSON.parse(storedJson) as Record<string, unknown>;
          const apiArtifact =
            parsed.apiArtifact && typeof parsed.apiArtifact === "object" && !Array.isArray(parsed.apiArtifact)
              ? parsed.apiArtifact as Record<string, unknown>
              : undefined;
          const rawDisposition = apiArtifact?.figureDisposition ?? parsed.figureDisposition;
          if (Array.isArray(rawDisposition)) {
            normalizedSession.workflow.manuscriptFigureDisposition =
              parseManuscriptFigureDisposition(rawDisposition);
            manuscriptFigureDispositionRecovered = true;
          }
        } catch {
          // Keep legacy sessions readable when an old manuscript JSON file is malformed.
        }
      }
    }
    if (
      persistRecoveredState &&
      (
        canonicalRepairStateRecovered ||
        manuscriptFigurePathsRecovered ||
        manuscriptFigureDispositionRecovered ||
        sessionNeedsPersistenceCompaction(normalizedSession)
      )
    ) {
      await writeJsonFile(sessionPath(sessionId), compactSessionForPersistence(normalizedSession));
    }
    return normalizedSession;
  }

  async renameSession(sessionId: string, title: string): Promise<ResearchSession> {
    const session = await this.getSession(sessionId);
    session.title = buildTitle(title);
    this.appendActivity(session, {
      kind: "session",
      status: "info",
      summary: `Session title updated to ${session.title}.`,
    });
    return this.saveSession(session);
  }

  async updateAuthors(sessionId: string, authors: AuthorProfile[]): Promise<ResearchSession> {
    return runQueuedSessionMutation(sessionId, async () => {
      const session = await this.getSession(sessionId);
      session.authors = normalizeAuthors(authors);
      const populatedFieldCount = session.authors.reduce(
        (count, author) =>
          count + [author.name, author.affiliation, author.address, author.email, author.orcid, author.fund]
            .filter((value) => value.trim().length > 0).length,
        0,
      );
      this.appendActivity(session, {
        kind: "session",
        status: "info",
        summary: `Author metadata updated for ${session.authors.length} author${session.authors.length === 1 ? "" : "s"} (${populatedFieldCount} populated fields).`,
      });
      const persistedSession = await this.saveSession(session);
      const settings = await this.loadSettings();
      await this.saveSettings({
        ...settings,
        defaultAuthors: persistedSession.authors,
      });
      return persistedSession;
    });
  }

  async updateAutoResearch(sessionId: string, enabled: boolean): Promise<ResearchSession> {
    return runQueuedSessionMutation(sessionId, async () => {
      const session = await this.getSession(sessionId);
      session.autoResearchEnabled = enabled;
      this.appendActivity(session, {
        kind: "session",
        status: "info",
        summary: enabled
          ? "Auto research enabled. The chairperson will keep driving the workflow autonomously."
          : "Auto research disabled. The chairperson will pause at major checkpoints for user input.",
      });
      return this.saveSession(session);
    });
  }

  async runSessionMutation<T>(sessionId: string, worker: () => Promise<T>): Promise<T> {
    return runQueuedSessionMutation(sessionId, worker);
  }

  async deleteSession(sessionId: string): Promise<void> {
    assertLegacySessionId(sessionId);
    const safeSessionId = requireSafeSessionId(sessionId);
    const primarySessionPath = resolveSessionStorageTarget(SESSIONS_DIR, safeSessionId, ".json");
    const backupSessionPath = resolveSessionStorageTarget(SESSIONS_DIR, safeSessionId, ".json.bak");
    const uploadDirectory = resolveSessionStorageTarget(UPLOADS_DIR, safeSessionId);
    const sandboxDirectory = resolveSessionStorageTarget(SANDBOXES_DIR, safeSessionId);
    // Deletion is best-effort: a just-stopped background compile can still hold a lock
    // on an output subdirectory for a moment (EBUSY on Windows). Retry once after a
    // short pause, then swallow the error - an orphaned output directory is harmless,
    // while letting the rejection escape turns the DELETE request into an HTTP 500.
    const rmWithRetry = async (target: string, recursive: boolean): Promise<void> => {
      try {
        await rm(target, { recursive, force: true });
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 750));
        await rm(target, { recursive, force: true }).catch(() => undefined);
      }
    };
    const session = await this.getSession(safeSessionId).catch(() => null);
    await Promise.all([
      rmWithRetry(primarySessionPath, false),
      rmWithRetry(backupSessionPath, false),
    ]);
    await rmWithRetry(uploadDirectory, true);
    await rmWithRetry(sandboxDirectory, true);
    if (session?.workspacePath) {
      const outputRoot = path.resolve(session.workspacePath, "autophysicist-output");
      await rmWithRetry(resolveSessionStorageTarget(outputRoot, safeSessionId), true);
    }
  }

  async deleteAllSessions(): Promise<number> {
    const sessions = await this.listSessions();
    for (const session of sessions) {
      await this.deleteSession(session.id);
    }
    return sessions.length;
  }

  async saveUploadedDocument(
    session: ResearchSession,
    payload: {
      originalName: string;
      mimeType: string;
      fileType?: SessionDocument["fileType"];
      buffer: Buffer;
      extractedText: string;
      pageCount: number;
      rowCount?: number;
      columnNames?: string[];
      sourceTexText?: string;
      sourceTexFileName?: string;
      sourceArchiveBuffer?: Buffer;
      sourceArchiveExtension?: string;
      sourceArxivId?: string;
      sourceResolution?: SessionDocument["sourceResolution"];
      sourceResolutionNote?: string;
    },
  ): Promise<SessionDocument> {
    const id = randomUUID();
    const safeName = sanitizeDocumentName(payload.originalName);
    const extension = path.extname(safeName) || ".pdf";
    const sessionDirectory = resolveSessionStorageTarget(UPLOADS_DIR, session.id);
    const filePath = path.join(sessionDirectory, `${id}${extension.toLowerCase()}`);
    const textPath = path.join(sessionDirectory, `${id}.txt`);
    const normalizedText = normalizeScientificPlainText(payload.extractedText);
    const sourceTexPath = payload.sourceTexText ? path.join(sessionDirectory, `${id}.source.tex`) : undefined;
    const sourceArchivePath = payload.sourceArchiveBuffer
      ? path.join(sessionDirectory, `${id}.arxiv-source${payload.sourceArchiveExtension || ".src"}`)
      : undefined;

    await mkdir(sessionDirectory, { recursive: true });
    await writeFile(filePath, payload.buffer);
    await writeFile(textPath, normalizedText, "utf8");
    if (sourceTexPath && payload.sourceTexText) {
      await writeFile(sourceTexPath, payload.sourceTexText, "utf8");
    }
    if (sourceArchivePath && payload.sourceArchiveBuffer) {
      await writeFile(sourceArchivePath, payload.sourceArchiveBuffer);
    }

    const document: SessionDocument = {
      id,
      name: safeName,
      mimeType: payload.mimeType,
      fileType: payload.fileType,
      uploadedAt: new Date().toISOString(),
      pageCount: payload.pageCount,
      charCount: normalizedText.length,
      rowCount: payload.rowCount,
      columnNames: payload.columnNames,
      filePath,
      pdfPath: filePath,
      textPath,
      sourceTexPath,
      sourceArchivePath,
      sourceArxivId: payload.sourceArxivId,
      sourceResolution: payload.sourceResolution,
      sourceResolutionNote: payload.sourceResolutionNote,
      excerpt: buildDocumentExcerpt(normalizedText),
    };
    const normalizedDocument = normalizeDocument(document);

    session.documents.unshift(normalizedDocument);
    this.appendActivity(session, {
      kind: "document_upload",
      status: "success",
      summary: `Uploaded ${formatUploadedDocumentKind(normalizedDocument)}: ${normalizedDocument.name}.`,
    });
    return normalizedDocument;
  }

  async deleteUploadedDocument(session: ResearchSession, documentId: string): Promise<void> {
    const document = resolveDocumentById(session.documents, documentId);
    session.documents = session.documents.filter((entry) => entry.id !== documentId);

    await rm(document.filePath ?? document.pdfPath, { force: true });
    await rm(document.textPath, { force: true });
    if (document.sourceTexPath) {
      await rm(document.sourceTexPath, { force: true });
    }
    if (document.sourceArchivePath) {
      await rm(document.sourceArchivePath, { force: true });
    }

    this.appendActivity(session, {
      kind: "document_upload",
      status: "info",
      summary: `Deleted ${formatUploadedDocumentKind(document)}: ${document.name}.`,
    });
  }

  async readDocumentChunk(
    documents: SessionDocument[],
    documentId: string,
    start = 0,
    maxChars = DOCUMENT_CHUNK_LIMIT,
  ): Promise<{
    document: SessionDocument;
    text: string;
    start: number;
    end: number;
    totalChars: number;
  }> {
    const document = resolveDocumentById(documents, documentId);
    const content = normalizeScientificPlainText(await readFile(document.textPath, "utf8"));
    const safeStart = Number.isFinite(start) ? Math.max(0, Math.min(start, content.length)) : 0;
    const safeMaxChars = Number.isFinite(maxChars)
      ? Math.max(500, Math.min(maxChars, DOCUMENT_CHUNK_LIMIT))
      : DOCUMENT_CHUNK_LIMIT;
    const end = Math.min(content.length, safeStart + safeMaxChars);

    return {
      document,
      text: content.slice(safeStart, end),
      start: safeStart,
      end,
      totalChars: content.length,
    };
  }

  async searchDocuments(
    documents: SessionDocument[],
    query: string,
    documentId?: string,
  ): Promise<
    Array<{
      document: SessionDocument;
      snippet: string;
      start: number;
      end: number;
    }>
  > {
    const loweredQuery = query.trim().toLowerCase();
    if (!loweredQuery) {
      return [];
    }

    const scope = documentId ? [resolveDocumentById(documents, documentId)] : documents;
    const matches: Array<{
      document: SessionDocument;
      snippet: string;
      start: number;
      end: number;
    }> = [];

    for (const document of scope) {
      if (matches.length >= 12) {
        break;
      }

      let content: string;
      try {
        content = normalizeScientificPlainText(await readFile(document.textPath, "utf8"));
      } catch {
        continue;
      }

      const index = content.toLowerCase().indexOf(loweredQuery);
      if (index < 0) {
        continue;
      }

      const start = Math.max(0, index - 240);
      const end = Math.min(content.length, index + Math.max(360, query.length + 240));
      matches.push({
        document,
        snippet: content.slice(start, end),
        start,
        end,
      });
    }

    return matches;
  }

  async saveSession(session: ResearchSession): Promise<ResearchSession> {
    assertLegacySessionRecord(session);
    return runQueuedSessionMutation(session.id, async () => {
      const previousIncomingUpdatedAt = session.updatedAt;
      // Preserve the caller's canonical repair transaction even when stale-session
      // protection selects the fresher workflow snapshot for all ordinary fields.
      // mergeMonotonicWorkflowCounters resolves active/closed precedence from repair
      // history, so a stale active packet still cannot reopen a closed repair.
      const incomingCanonicalRepairState = {
        candidateNoveltyClosure: session.workflow.candidateNoveltyClosure,
        activeRepairPacket: session.workflow.activeRepairPacket,
        activeRepairPacketPath: session.workflow.activeRepairPacketPath,
        activeRepairReceipt: session.workflow.activeRepairReceipt,
        activeRepairReceiptPath: session.workflow.activeRepairReceiptPath,
        repairHistory: session.workflow.repairHistory,
        pendingValidationGateDecision: session.workflow.pendingValidationGateDecision,
        resolvedValidationGateDecisionIds: session.workflow.resolvedValidationGateDecisionIds,
        programExecutionApprovalRequest: session.workflow.programExecutionApprovalRequest,
        programExecutionApprovalReceipts: session.workflow.programExecutionApprovalReceipts,
        // The stage-rerun fuse and its committed degraded-run records are epoch/append
        // merged below; they must reach that merge from the ORIGINAL caller even when the
        // protected snapshot replaced every ordinary field. Without this a fuse reset
        // written in the same save as a run's completion was silently discarded whenever
        // any other writer had bumped the revision in between (live: program_plan stayed
        // at 3 failures, epoch absent, no degraded record, after its run committed).
        stageRerunFailures: session.workflow.stageRerunFailures,
        stageRerunFuseResetEpochs: session.workflow.stageRerunFuseResetEpochs,
        stageRerunFailureStageLabels: session.workflow.stageRerunFailureStageLabels,
        degradedArtifactRuns: session.workflow.degradedArtifactRuns,
      };
      let sessionToPersist = session;
      let latestWorkflowRevision = Math.max(0, Number(session.workflowRevision ?? 0) || 0);
      try {
        const latestPersistedSession = await this.readSessionRecord(sessionPath(session.id));
        latestWorkflowRevision = Math.max(
          latestWorkflowRevision,
          Number(latestPersistedSession.workflowRevision ?? 0) || 0,
        );
        const resolvedAutoResearchEnabled = resolveAutoResearchEnabledForPersistence(
          latestPersistedSession,
          sessionToPersist,
          previousIncomingUpdatedAt,
        );
        const latestAuthorIntent = getLatestAuthorMetadataIntent(latestPersistedSession);
        const incomingAuthorIntent = getLatestAuthorMetadataIntent(session);
        if (shouldProtectLatestWorkflow(latestPersistedSession, session, previousIncomingUpdatedAt)) {
          sessionToPersist = mergeSessionForPersistence(latestPersistedSession, session);
        }
        if (
          latestAuthorIntent &&
          (!incomingAuthorIntent || latestAuthorIntent.timestampMs >= incomingAuthorIntent.timestampMs)
        ) {
          sessionToPersist.authors = latestPersistedSession.authors;
        }
        sessionToPersist.autoResearchEnabled = resolvedAutoResearchEnabled;

        // `sessionToPersist` may now be the newer persisted Target after stale-
        // workflow protection. Canonical repair/decision/approval fields from the
        // original caller are authoritative only for that caller's Target; never
        // spread an old Target's packet over the selected new-Target snapshot and
        // then let the monotonic merge mistake both sides for the same Target.
        const incomingCanonicalRepairOverlay = workflowsShareValidationTarget(
          session.workflow,
          sessionToPersist.workflow,
        ) && !latestWorkflowCarriesAuthorityBoundaryOverIncoming(
          sessionToPersist.workflow,
          session.workflow,
        )
          ? incomingCanonicalRepairState
          : {};

        sessionToPersist.workflow = mergeMonotonicWorkflowCounters(
          latestPersistedSession.workflow,
          {
            ...sessionToPersist.workflow,
            ...incomingCanonicalRepairOverlay,
            // A terminal closure survives stale-writer protection even when no Target
            // was ever selected. Its explicit reopen is monotonic for that same record.
            candidateNoveltyClosure: mergeCandidateNoveltyClosures(
              sessionToPersist.workflow.candidateNoveltyClosure,
              incomingCanonicalRepairState.candidateNoveltyClosure,
            ),
          },
        );
        if (latestPersistedSession.workflow.candidateNoveltyClosure?.status === "closed" &&
          incomingCanonicalRepairState.candidateNoveltyClosure?.status === "reopened" &&
          latestPersistedSession.workflow.candidateNoveltyClosure.closureId === incomingCanonicalRepairState.candidateNoveltyClosure.closureId &&
          sessionToPersist.workflow.candidateNoveltyClosure?.status === "reopened") {
          sessionToPersist.workflow.stage = session.workflow.stage;
        }
      } catch (error) {
        // A malformed terminal marker is not an absent session. Never erase its
        // fence by falling back to an older marker-less scientific writer.
        if (error instanceof CandidateNoveltyClosureError || error instanceof V4LegacyBoundaryError) throw error;
        // No previously persisted session is available; save the incoming one as-is.
      }

      sessionToPersist = normalizeSession(sessionToPersist);
      if (sessionToPersist.workflow.candidateNoveltyClosure?.status === "closed") {
        sessionToPersist.autoResearchEnabled = false;
      }
      sessionToPersist.updatedAt = new Date().toISOString();
      sessionToPersist.workflowRevision = latestWorkflowRevision + 1;
      sessionToPersist.workflowProjection = projectWorkflowNavigator(
        sessionToPersist,
        sessionToPersist.workflowRevision,
      );
      const compactedSession = compactSessionForPersistence(sessionToPersist);
      await writeJsonFile(sessionPath(session.id), compactedSession);
      const classification = await syncWorkflowArtifactClassificationManifest({
        workspacePath: compactedSession.workspacePath || APP_ROOT,
        session: compactedSession,
      }).catch((error) => {
        console.warn(
          `Artifact classification manifest update failed for session ${session.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return undefined;
      });
      if (classification) {
        await syncWorkflowArtifactCatalogClassifications(
          compactedSession.workspacePath || APP_ROOT,
          compactedSession.id,
        ).catch((error) => {
          console.warn(
            `Artifact Store classification update failed for session ${session.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });
      }
      return compactedSession;
    });
  }

  createIsolatedCodingRun(session: ResearchSession, prompt: string): IsolatedCodingRun {
    const now = new Date().toISOString();
    const run: IsolatedCodingRun = {
      id: randomUUID(),
      prompt,
      createdAt: now,
      updatedAt: now,
      status: "running",
      agents: [],
    };
    session.isolatedRuns.unshift(run);
    this.appendActivity(session, {
      kind: "isolated_run",
      status: "info",
      summary: "Isolated coding run started.",
    });
    return run;
  }

  async createIsolatedAgentRun(
    sessionId: string,
    runId: string,
    modelId: string,
    workspacePath: string,
  ): Promise<IsolatedCodingAgentRun> {
    const sessionSandboxRoot = resolveSessionStorageTarget(SANDBOXES_DIR, sessionId);
    const now = new Date().toISOString();
    const safeModelId = modelId.replace(/[^a-z0-9._-]+/gi, "-");
    const sandboxPath = path.join(sessionSandboxRoot, runId, safeModelId);
    await mkdir(sandboxPath, { recursive: true });
    return {
      id: randomUUID(),
      modelId,
      sandboxPath,
      baseWorkspacePath: workspacePath,
      createdAt: now,
      updatedAt: now,
      status: "running",
      messages: [],
      pendingWrites: [],
      pendingCommands: [],
      activity: [],
    };
  }

  finalizeIsolatedAgentRun(
    agent: IsolatedCodingAgentRun,
    status: "completed" | "failed",
    error?: string,
  ): IsolatedCodingAgentRun {
    agent.status = status;
    agent.updatedAt = new Date().toISOString();
    if (error) {
      agent.error = error;
    }
    return agent;
  }

  finalizeIsolatedCodingRun(run: IsolatedCodingRun): IsolatedCodingRun {
    run.updatedAt = new Date().toISOString();
    run.status = run.agents.some((agent) => agent.status === "failed") ? "failed" : "completed";
    return run;
  }

  appendMessage(
    session: SessionArtifactContainer,
    payload: Omit<SessionMessage, "id" | "createdAt">,
  ): SessionMessage {
    const normalizedPayload =
      payload.role === "assistant" && typeof payload.content === "string"
        ? {
            ...payload,
            content: applyAutonomousWorkflowChatPolicy(
              session,
              workflowChatMarkdownToLatex(payload.content),
            ),
          }
        : payload;
    const lastMessage = session.messages.at(-1);
    if (
      // Every user submission is a distinct durable intent, even when two
      // consecutive controls have identical text (for example, two reruns).
      // Assistant/tool lifecycle events remain content-idempotent below.
      normalizedPayload.role !== "user" &&
      lastMessage &&
      lastMessage.role === normalizedPayload.role &&
      (lastMessage.modelId ?? "") === (normalizedPayload.modelId ?? "") &&
      (lastMessage.toolName ?? "") === (normalizedPayload.toolName ?? "") &&
      (lastMessage.kind ?? "") === (normalizedPayload.kind ?? "") &&
      sessionMessagesShareIdempotencyScope(lastMessage, normalizedPayload) &&
      lastMessage.content === normalizedPayload.content
    ) {
      return lastMessage;
    }

    const nextProgressHeading =
      normalizedPayload.role === "assistant" && typeof normalizedPayload.content === "string"
        ? getProgressMessageHeading(normalizedPayload.content)
        : null;
    const lastProgressHeading =
      lastMessage?.role === "assistant" && typeof lastMessage.content === "string"
        ? getProgressMessageHeading(lastMessage.content)
        : null;
    if (
      normalizedPayload.role === "assistant" &&
      lastMessage &&
      nextProgressHeading &&
      lastProgressHeading === nextProgressHeading &&
      (lastMessage.modelId ?? "") === (normalizedPayload.modelId ?? "") &&
      (lastMessage.toolName ?? "") === (normalizedPayload.toolName ?? "") &&
      (lastMessage.kind ?? "") === (normalizedPayload.kind ?? "") &&
      sessionMessagesShareIdempotencyScope(lastMessage, normalizedPayload)
    ) {
      lastMessage.content = normalizedPayload.content;
      lastMessage.createdAt = new Date().toISOString();
      return lastMessage;
    }

    const message: SessionMessage = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      ...normalizedPayload,
    };
    session.messages.push(message);
    return message;
  }

  appendActivity(
    session: SessionArtifactContainer,
    payload: Omit<ActivityEvent, "id" | "createdAt">,
  ): ActivityEvent {
    const activity: ActivityEvent = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      ...payload,
    };
    session.activity.unshift(activity);
    return activity;
  }

  async createWriteProposal(
    session: SessionArtifactContainer,
    payload: Omit<PendingWriteProposal, "id" | "createdAt" | "status" | "existingContent" | "fileExisted"> & {
      existingContent?: string;
      fileExisted?: boolean;
    },
  ): Promise<PendingWriteProposal> {
    const existingContent = payload.existingContent ?? (await readOptionalText(payload.absolutePath));
    const proposal: PendingWriteProposal = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: "pending",
      existingContent,
      fileExisted: payload.fileExisted ?? typeof existingContent === "string",
      ...payload,
    };
    session.pendingWrites.unshift(proposal);
    this.appendActivity(session, {
      kind: "proposal_created",
      status: "warning",
      summary: `Write proposal prepared for ${proposal.relativePath}.`,
      proposalId: proposal.id,
    });
    return proposal;
  }

  async createCommandProposal(
    session: SessionArtifactContainer,
    payload: Omit<
      PendingCommandProposal,
      "id" | "createdAt" | "status" | "stdout" | "stderr" | "exitCode"
    >,
  ): Promise<PendingCommandProposal> {
    const proposal: PendingCommandProposal = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: "pending",
      ...payload,
    };
    session.pendingCommands.unshift(proposal);
    this.appendActivity(session, {
      kind: "proposal_created",
      status: "warning",
      summary: `Command proposal prepared: ${previewText(proposal.command, 72)}.`,
      proposalId: proposal.id,
    });
    return proposal;
  }

  async runCommandDirect(
    session: SessionArtifactContainer,
    workspacePath: string,
    payload: Omit<
      PendingCommandProposal,
      "id" | "createdAt" | "status" | "stdout" | "stderr" | "exitCode" | "resolvedCommand"
    >,
  ): Promise<PendingCommandProposal> {
    const runtime = await this.getRuntimeInfo(false, workspacePath);
    const result = await executeTerminalCommand(payload.command, payload.absoluteCwd, runtime.python);
    const proposal: PendingCommandProposal = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: "approved",
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      resolvedCommand: result.resolvedCommand,
      ...payload,
    };

    session.pendingCommands.unshift(proposal);
    this.appendActivity(session, {
      kind: "proposal_approved",
      status: result.exitCode === 0 ? "success" : "warning",
      summary:
        result.exitCode === 0
          ? `Executed command directly: ${previewText(proposal.command, 68)}.`
          : `Direct command finished with issues: ${previewText(proposal.command, 60)}.`,
      proposalId: proposal.id,
    });
    return proposal;
  }

  async writeFileDirect(
    session: SessionArtifactContainer,
    payload: Omit<PendingWriteProposal, "id" | "createdAt" | "status" | "existingContent" | "fileExisted"> & {
      existingContent?: string;
      fileExisted?: boolean;
    },
  ): Promise<PendingWriteProposal> {
    const existingContent = payload.existingContent ?? (await readOptionalText(payload.absolutePath));
    const proposal: PendingWriteProposal = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: "approved",
      existingContent,
      fileExisted: payload.fileExisted ?? typeof existingContent === "string",
      ...payload,
    };

    await mkdir(path.dirname(proposal.absolutePath), { recursive: true });
    await writeFile(proposal.absolutePath, proposal.content, "utf8");
    session.pendingWrites.unshift(proposal);
    this.appendActivity(session, {
      kind: "proposal_approved",
      status: "success",
      summary: `Wrote ${proposal.relativePath} directly to disk.`,
      proposalId: proposal.id,
    });
    return proposal;
  }

  async approveProposal(sessionId: string, proposalId: string): Promise<ResearchSession> {
    const session = await this.getSession(sessionId);
    const proposal = session.pendingWrites.find((entry) => entry.id === proposalId);
    if (!proposal || proposal.status !== "pending") {
      throw new Error("Pending proposal not found.");
    }

    await mkdir(path.dirname(proposal.absolutePath), { recursive: true });
    await writeFile(proposal.absolutePath, proposal.content, "utf8");
    proposal.status = "approved";

    this.appendMessage(session, {
      role: "tool",
      toolName: "write_file",
      kind: "tool_result",
      content: `Approved write to ${proposal.relativePath}. File saved to disk.`,
    });
    this.appendActivity(session, {
      kind: "proposal_approved",
      status: "success",
      summary: `Approved and wrote ${proposal.relativePath}.`,
      proposalId: proposal.id,
    });

    return this.saveSession(session);
  }

  async approveCommandProposal(sessionId: string, proposalId: string): Promise<ResearchSession> {
    const session = await this.getSession(sessionId);
    const proposal = session.pendingCommands.find((entry) => entry.id === proposalId);
    if (!proposal || proposal.status !== "pending") {
      throw new Error("Pending command proposal not found.");
    }

    const runtime = await this.getRuntimeInfo(false, session.workspacePath);
    const result = await executeTerminalCommand(proposal.command, proposal.absoluteCwd, runtime.python);
    proposal.status = "approved";
    proposal.stdout = result.stdout;
    proposal.stderr = result.stderr;
    proposal.exitCode = result.exitCode;
    proposal.resolvedCommand = result.resolvedCommand;

    this.appendMessage(session, {
      role: "tool",
      toolName: "run_terminal",
      kind: "tool_result",
      content: formatCommandResult(proposal),
    });
    this.appendActivity(session, {
      kind: "proposal_approved",
      status: result.exitCode === 0 ? "success" : "warning",
      summary:
        result.exitCode === 0
          ? `Executed command: ${previewText(proposal.command, 68)}.`
          : `Command finished with issues: ${previewText(proposal.command, 60)}.`,
      proposalId: proposal.id,
    });

    return this.saveSession(session);
  }

  async rejectProposal(sessionId: string, proposalId: string): Promise<ResearchSession> {
    const session = await this.getSession(sessionId);
    const proposal = session.pendingWrites.find((entry) => entry.id === proposalId);
    if (!proposal || proposal.status !== "pending") {
      throw new Error("Pending proposal not found.");
    }

    proposal.status = "rejected";
    this.appendMessage(session, {
      role: "tool",
      toolName: "write_file",
      kind: "tool_result",
      content: `Rejected write to ${proposal.relativePath}.`,
    });
    this.appendActivity(session, {
      kind: "proposal_rejected",
      status: "warning",
      summary: `Rejected write proposal for ${proposal.relativePath}.`,
      proposalId: proposal.id,
    });

    return this.saveSession(session);
  }

  async rejectCommandProposal(sessionId: string, proposalId: string): Promise<ResearchSession> {
    const session = await this.getSession(sessionId);
    const proposal = session.pendingCommands.find((entry) => entry.id === proposalId);
    if (!proposal || proposal.status !== "pending") {
      throw new Error("Pending command proposal not found.");
    }

    proposal.status = "rejected";
    this.appendMessage(session, {
      role: "tool",
      toolName: "run_terminal",
      kind: "tool_result",
      content: `Rejected terminal command in ${proposal.relativeCwd}:\n${proposal.command}`,
    });
    this.appendActivity(session, {
      kind: "proposal_rejected",
      status: "warning",
      summary: `Rejected command proposal: ${previewText(proposal.command, 64)}.`,
      proposalId: proposal.id,
    });

    return this.saveSession(session);
  }

  private async detectPythonRuntime(workspacePath: string): Promise<PythonRuntimeInfo> {
    const candidates = buildPythonCandidates(path.resolve(workspacePath));
    for (const candidate of candidates) {
      const runtime = await probePythonCandidate(candidate.executable, candidate.source);
      if (runtime) {
        return runtime;
      }
    }

    return {
      detected: false,
      checkedAt: new Date().toISOString(),
      error: "No usable Python interpreter was detected.",
    };
  }

  retitleFromFirstUserMessage(session: ResearchSession): void {
    void session;
  }

  logMessageActivity(
    session: SessionArtifactContainer,
    role: SessionMessage["role"],
    content: string,
    extras: {
      modelId?: string;
      toolName?: string;
      proposalId?: string;
      kind?: SessionMessage["kind"];
    } = {},
  ): void {
    const normalized = content.trim().replace(/\s+/g, " ");
    const preview = normalized.length > 110 ? `${normalized.slice(0, 107)}...` : normalized;

    const activity = this.describeActivity(role, preview, extras);
    this.appendActivity(session, activity);
  }

  private describeActivity(
    role: SessionMessage["role"],
    preview: string,
    extras: {
      modelId?: string;
      toolName?: string;
      proposalId?: string;
      kind?: SessionMessage["kind"];
    },
  ): Omit<ActivityEvent, "id" | "createdAt"> {
    if (role === "user") {
      return {
        kind: "user_message",
        status: "info",
        summary: `User prompt: ${preview || "[empty]"}`,
      };
    }

    if (role === "assistant") {
      return {
        kind: "assistant_message",
        status: "success",
        summary: `${extras.modelId ?? "Assistant"} replied.`,
        modelId: extras.modelId,
      };
    }

    if (extras.kind === "tool_request") {
      return {
        kind: "tool_request",
        status: "info",
        summary: `Tool requested: ${extras.toolName ?? "unknown"}`,
        toolName: extras.toolName,
        proposalId: extras.proposalId,
      };
    }

    return {
      kind: "tool_result",
      status: "success",
      summary: `Tool finished: ${extras.toolName ?? "unknown"}`,
      toolName: extras.toolName,
      proposalId: extras.proposalId,
    };
  }
}
