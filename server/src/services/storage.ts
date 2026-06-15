import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import type {
  ActivityEvent,
  ActivityKind,
  ActivityStatus,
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
  ResearchClaimReconciliationArtifact,
  ResearchCalculationNeedCheckArtifact,
  ResearchComputationReviewArtifact,
  ResearchDataArtifact,
  ResearchDataAutoAcquisitionArtifact,
  ResearchDataIntakeValidationArtifact,
  ResearchDataNeedCheckArtifact,
  ResearchDataUploadManifest,
  ResearchEvidenceLedgerArtifact,
  ResearchExportArtifact,
  ResearchExportGateArtifact,
  ResearchGeneratedDataEntry,
  ResearchIdea,
  ResearchIdeaDimensionScores,
  ResearchIdeaLedgerEntry,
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
  ResearchRepairRouterArtifact,
  ResearchWorkflowGenerationRunState,
  ResearchWorkflowStage,
  ResearchWorkflowState,
  ResearchSession,
  RuntimeInfo,
  SessionDocument,
  SessionArtifactContainer,
  SessionMessage,
  SessionSummary,
} from "../types.js";
import { normalizeScientificPlainText } from "../utils/documentText.js";

const APP_ROOT = path.resolve(process.cwd(), "..");
const DATA_ROOT = path.join(APP_ROOT, "app-data");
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
const DOCUMENT_EXCERPT_LIMIT = 8_000;
const DOCUMENT_CHUNK_LIMIT = 12_000;
const MODEL_KEY_VERSION = "enc-v1";
const MODEL_KEY_BYTES = 32;
const MAX_PERSISTED_ACTIVITY_ENTRIES = 250;
const MAX_PERSISTED_SESSION_MESSAGES = 800;
const MAX_PERSISTED_TEXT_CHARS = 4_000;
const MAX_PERSISTED_GENERATED_FILES = 40;
const MAX_PERSISTED_ISSUES = 20;
const MAX_PERSISTED_FEEDBACK_NOTES = 24;
const JSON_WRITE_RETRY_DELAYS_MS = [0, 25, 75, 150, 300, 600];
const RETRYABLE_JSON_WRITE_ERROR_CODES = new Set(["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]);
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
    literatureSurveyNotes: (workflow.literatureSurveyNotes ?? []).slice(-MAX_PERSISTED_FEEDBACK_NOTES),
    planUserFeedbackNotes: (workflow.planUserFeedbackNotes ?? []).slice(-MAX_PERSISTED_FEEDBACK_NOTES),
    derivationUserFeedbackNotes: (workflow.derivationUserFeedbackNotes ?? []).slice(-MAX_PERSISTED_FEEDBACK_NOTES),
    dataUserFeedbackNotes: (workflow.dataUserFeedbackNotes ?? []).slice(-MAX_PERSISTED_FEEDBACK_NOTES),
    programPlanUserFeedbackNotes: (workflow.programPlanUserFeedbackNotes ?? []).slice(-MAX_PERSISTED_FEEDBACK_NOTES),
    programUserFeedbackNotes: (workflow.programUserFeedbackNotes ?? []).slice(-MAX_PERSISTED_FEEDBACK_NOTES),
    paperUserFeedbackNotes: (workflow.paperUserFeedbackNotes ?? []).slice(-MAX_PERSISTED_FEEDBACK_NOTES),
    programRun: workflow.programRun
      ? {
          ...workflow.programRun,
          latestStdout: trimTrailingText(workflow.programRun.latestStdout),
          latestStderr: trimTrailingText(workflow.programRun.latestStderr),
          generatedFiles: (workflow.programRun.generatedFiles ?? []).slice(-MAX_PERSISTED_GENERATED_FILES),
          issues: (workflow.programRun.issues ?? []).slice(-MAX_PERSISTED_ISSUES),
        }
      : undefined,
    paperRun: workflow.paperRun
      ? {
          ...workflow.paperRun,
          issues: (workflow.paperRun.issues ?? []).slice(-MAX_PERSISTED_ISSUES),
        }
      : undefined,
    generationRun: workflow.generationRun
      ? {
          ...workflow.generationRun,
          issues: (workflow.generationRun.issues ?? []).slice(-MAX_PERSISTED_ISSUES),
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
  return path.join(SESSIONS_DIR, `${sessionId}.json`);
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

  const workflow = session.workflow;
  if (
    (workflow.literatureSurveyNotes?.length ?? 0) > MAX_PERSISTED_FEEDBACK_NOTES ||
    (workflow.planUserFeedbackNotes?.length ?? 0) > MAX_PERSISTED_FEEDBACK_NOTES ||
    (workflow.derivationUserFeedbackNotes?.length ?? 0) > MAX_PERSISTED_FEEDBACK_NOTES ||
    (workflow.dataUserFeedbackNotes?.length ?? 0) > MAX_PERSISTED_FEEDBACK_NOTES ||
    (workflow.programUserFeedbackNotes?.length ?? 0) > MAX_PERSISTED_FEEDBACK_NOTES ||
    (workflow.paperUserFeedbackNotes?.length ?? 0) > MAX_PERSISTED_FEEDBACK_NOTES
  ) {
    return true;
  }

  const programRun = workflow.programRun;

  return (
    (programRun?.latestStdout?.length ?? 0) > MAX_PERSISTED_TEXT_CHARS ||
    (programRun?.latestStderr?.length ?? 0) > MAX_PERSISTED_TEXT_CHARS ||
    (programRun?.generatedFiles?.length ?? 0) > MAX_PERSISTED_GENERATED_FILES ||
    (programRun?.issues?.length ?? 0) > MAX_PERSISTED_ISSUES ||
    (workflow.paperRun?.issues?.length ?? 0) > MAX_PERSISTED_ISSUES ||
    (workflow.generationRun?.issues?.length ?? 0) > MAX_PERSISTED_ISSUES
  );
}

const WORKFLOW_STAGE_ORDER: ResearchWorkflowStage[] = [
  "topic_input",
  "topic_confirmation",
  "paper_style_confirmation",
  "literature_confirmation",
  "idea_generation_confirmation",
  "idea_check_confirmation",
  "idea_confirm_selection",
  "idea_scoring_choice",
  "user_scoring",
  "idea_selection",
  "idea_custom_confirmation",
  "idea_selected",
  "claim_evidence_contract",
  "data_need_check",
  "data_contract",
  "data_auto_acquisition",
  "data_intake_validation",
  "plan_feedback_choice",
  "plan_user_feedback",
  "plan_selection",
  "plan_custom_confirmation",
  "plan_selected",
  "derivation_review",
  "calculation_need_check",
  "derivation_feedback_choice",
  "derivation_user_feedback",
  "data_feedback_choice",
  "data_revision",
  "data_user_feedback",
  "program_plan_feedback_choice",
  "program_plan_user_feedback",
  "program_data_preparation",
  "program_feedback_choice",
  "program_user_feedback",
  "program_scoring_choice",
  "program_user_scoring",
  "computation_review",
  "evidence_ledger",
  "claim_reconciliation",
  "manuscript_draft",
  "manuscript_review",
  "repair_router",
  "journal_fit_review",
  "paper_feedback_choice",
  "paper_user_feedback",
  "paper_scoring_choice",
  "paper_user_scoring",
  "export_complete",
  "final_report",
];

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
  if (compareWorkflowProgress(incomingWorkflow, latestWorkflow) > 0) {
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

function compareWorkflowProgress(left: ResearchWorkflowState, right: ResearchWorkflowState): number {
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
  const latestUpdatedAtMs = Date.parse(latestSession.updatedAt || "");
  const previousIncomingUpdatedAtMs = Date.parse(previousIncomingUpdatedAt || "");
  if (!Number.isFinite(latestUpdatedAtMs) || !Number.isFinite(previousIncomingUpdatedAtMs)) {
    return false;
  }

  if (latestUpdatedAtMs <= previousIncomingUpdatedAtMs) {
    return false;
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

  return compareWorkflowProgress(latestSession.workflow, incomingSession.workflow) > 0;
}

function shouldProtectLatestAutoResearchFlag(
  latestSession: ResearchSession,
  incomingSession: ResearchSession,
  previousIncomingUpdatedAt: string,
): boolean {
  const latestUpdatedAtMs = Date.parse(latestSession.updatedAt || "");
  const previousIncomingUpdatedAtMs = Date.parse(previousIncomingUpdatedAt || "");
  if (!Number.isFinite(latestUpdatedAtMs) || !Number.isFinite(previousIncomingUpdatedAtMs)) {
    return false;
  }

  if (latestUpdatedAtMs <= previousIncomingUpdatedAtMs) {
    return false;
  }

  return Boolean(latestSession.autoResearchEnabled) && !incomingSession.autoResearchEnabled;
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

function mergeSessionForPersistence(latestSession: ResearchSession, incomingSession: ResearchSession): ResearchSession {
  return {
    ...latestSession,
    ...incomingSession,
    autoResearchEnabled: latestSession.autoResearchEnabled || incomingSession.autoResearchEnabled,
    workflow: mergeProtectedWorkflowForPersistence(latestSession.workflow, incomingSession.workflow),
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

function mergeProtectedWorkflowForPersistence(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): ResearchWorkflowState {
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

function mergeMonotonicWorkflowCounters(
  latestWorkflow: ResearchWorkflowState,
  incomingWorkflow: ResearchWorkflowState,
): ResearchWorkflowState {
  const programRevisionCount = shouldRespectProgramRevisionCounterReset(latestWorkflow, incomingWorkflow)
    ? incomingWorkflow.programRevisionCount ?? 0
    : Math.max(latestWorkflow.programRevisionCount ?? 0, incomingWorkflow.programRevisionCount ?? 0);

  return {
    ...incomingWorkflow,
    topicRevisionCount: Math.max(latestWorkflow.topicRevisionCount ?? 0, incomingWorkflow.topicRevisionCount ?? 0),
    ideaRevisionCount: Math.max(latestWorkflow.ideaRevisionCount ?? 0, incomingWorkflow.ideaRevisionCount ?? 0),
    researchTargetExternalOffRegenerationCount: Math.max(
      latestWorkflow.researchTargetExternalOffRegenerationCount ?? 0,
      incomingWorkflow.researchTargetExternalOffRegenerationCount ?? 0,
    ),
    planRevisionCount: Math.max(latestWorkflow.planRevisionCount ?? 0, incomingWorkflow.planRevisionCount ?? 0),
    derivationRevisionCount: Math.max(
      latestWorkflow.derivationRevisionCount ?? 0,
      incomingWorkflow.derivationRevisionCount ?? 0,
    ),
    dataRevisionCount: Math.max(latestWorkflow.dataRevisionCount ?? 0, incomingWorkflow.dataRevisionCount ?? 0),
    programRevisionCount,
    paperRevisionCount: Math.max(latestWorkflow.paperRevisionCount ?? 0, incomingWorkflow.paperRevisionCount ?? 0),
    paperCheckAttemptCount: Math.max(
      latestWorkflow.paperCheckAttemptCount ?? 0,
      incomingWorkflow.paperCheckAttemptCount ?? 0,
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

function isLegacyPlaceholderAuthor(author: AuthorProfile): boolean {
  const name = author.name.trim().toLowerCase();
  const affiliation = author.affiliation.trim().toLowerCase();
  const address = author.address.trim().toLowerCase();
  const email = author.email.trim().toLowerCase();
  const fund = author.fund.trim().toLowerCase();

  const hasLegacyName = name === "autophysiccist" || name === "autophysicist";
  const hasLegacyAffiliation = affiliation.includes("university of xxx") || affiliation === "xxx";
  const hasLegacyAddress = address.includes("xxx");
  const hasLegacyEmail = email.includes("xxx.com");
  const hasLegacyFunding = fund === "none" || fund.includes("xxx");

  return hasLegacyName && (hasLegacyAffiliation || hasLegacyAddress || hasLegacyEmail || hasLegacyFunding);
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
      .replace(/\\r\\n/g, "\n")
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function extractEmbeddedProgramCodeRecursive(rawSource: string, depth: number): string {
  const trimmed = rawSource.trim();
  if (!trimmed || depth > 3) {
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

function normalizeClaimEvidenceContract(
  contract?: ResearchClaimEvidenceContract,
): ResearchClaimEvidenceContract | undefined {
  if (!contract) {
    return undefined;
  }

  return {
    id: String(contract.id ?? "").trim(),
    createdAt: String(contract.createdAt ?? "").trim(),
    selectedIdeaId: String(contract.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(contract.selectedIdeaTitle ?? ""),
    claimBoundarySummary: normalizeScientificPlainText(contract.claimBoundarySummary ?? ""),
    allowedClaims: (contract.allowedClaims ?? []).map((claim) => ({
      id: String(claim.id ?? "").trim(),
      statement: normalizeScientificPlainText(claim.statement ?? ""),
      evidenceIds: normalizeStringArray(claim.evidenceIds ?? []),
      validationGate: normalizeScientificPlainText(claim.validationGate ?? ""),
      manuscriptUse: claim.manuscriptUse ?? "allowed_after_validation",
    })),
    forbiddenClaims: normalizeStringArray(contract.forbiddenClaims ?? []),
    evidenceRequirements: (contract.evidenceRequirements ?? []).map((requirement) => ({
      id: String(requirement.id ?? "").trim(),
      claimIds: normalizeStringArray(requirement.claimIds ?? []),
      kind: requirement.kind ?? "review",
      description: normalizeScientificPlainText(requirement.description ?? ""),
      status: requirement.status ?? "required",
      provenance: normalizeScientificPlainText(requirement.provenance ?? ""),
      nextStage: normalizeScientificPlainText(requirement.nextStage ?? ""),
    })),
    dataNeedPreview: normalizeStringArray(contract.dataNeedPreview ?? []),
    derivationNeedPreview: normalizeStringArray(contract.derivationNeedPreview ?? []),
    programNeedPreview: normalizeStringArray(contract.programNeedPreview ?? []),
    manuscriptRules: normalizeStringArray(contract.manuscriptRules ?? []),
    stopConditions: normalizeStringArray(contract.stopConditions ?? []),
    repairRoutes: normalizeStringArray(contract.repairRoutes ?? []),
    nextStageHandoff: normalizeStringArray(contract.nextStageHandoff ?? []),
  };
}

function normalizeDataNeedCheckArtifact(
  artifact?: ResearchDataNeedCheckArtifact,
): ResearchDataNeedCheckArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    overallStatus: artifact.overallStatus ?? "needs_extraction_before_derivation",
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    inputs: (artifact.inputs ?? []).map((input) => ({
      id: String(input.id ?? "").trim(),
      label: normalizeScientificPlainText(input.label ?? ""),
      purpose: normalizeScientificPlainText(input.purpose ?? ""),
      requiredForClaimIds: normalizeStringArray(input.requiredForClaimIds ?? []),
      requiredEvidenceIds: normalizeStringArray(input.requiredEvidenceIds ?? []),
      expectedFields: normalizeStringArray(input.expectedFields ?? []),
      sourceCandidates: normalizeStringArray(input.sourceCandidates ?? []),
      status: input.status ?? "candidate_needs_extraction",
      extractionRoute: normalizeScientificPlainText(input.extractionRoute ?? ""),
      validationCheck: normalizeScientificPlainText(input.validationCheck ?? ""),
      fallbackIfMissing: normalizeScientificPlainText(input.fallbackIfMissing ?? ""),
    })),
    availableEvidenceIds: normalizeStringArray(artifact.availableEvidenceIds ?? []),
    blockers: normalizeStringArray(artifact.blockers ?? []),
    userDataTemplate: normalizeStringArray(artifact.userDataTemplate ?? []),
    recommendedNextStage: normalizeScientificPlainText(artifact.recommendedNextStage ?? ""),
    repairRoutes: normalizeStringArray(artifact.repairRoutes ?? []),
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
    "needs_operator_data",
    "blocked_no_source",
    "blocked_no_public_source",
  ]);
  const allowedSourceTypes = new Set<ResearchDataAutoAcquisitionArtifact["candidateSources"][number]["sourceType"]>([
    "arxiv",
    "zenodo",
    "inspire",
    "literature",
    "source_paper",
    "other",
  ]);
  const allowedSourceStatuses = new Set<ResearchDataAutoAcquisitionArtifact["candidateSources"][number]["status"]>([
    "candidate",
    "usable_for_extraction",
    "insufficient",
    "missing",
  ]);

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    status: allowedStatuses.has(artifact.status) ? artifact.status : "partial_source_only",
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    candidateSources: (artifact.candidateSources ?? []).map((source) => ({
      dataNeedId: String(source.dataNeedId ?? "").trim(),
      title: normalizeScientificPlainText(source.title ?? ""),
      url: normalizeScientificPlainText(source.url ?? ""),
      sourceType: allowedSourceTypes.has(source.sourceType) ? source.sourceType : "other",
      status: allowedSourceStatuses.has(source.status) ? source.status : "candidate",
      notes: normalizeScientificPlainText(source.notes ?? ""),
    })),
    generatedCsvFiles: normalizeStringArray(artifact.generatedCsvFiles ?? []),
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

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    status: artifact.status ?? "needs_user_data_revision",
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
    issues: normalizeStringArray(artifact.issues ?? []),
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

  return {
    id: String(artifact.id ?? "").trim(),
    createdAt: String(artifact.createdAt ?? "").trim(),
    selectedIdeaId: String(artifact.selectedIdeaId ?? "").trim(),
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    derivationId: String(artifact.derivationId ?? "").trim(),
    derivationTitle: normalizeScientificPlainText(artifact.derivationTitle ?? ""),
    status: artifact.status ?? "blocked_return_to_derivation",
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    requiredCalculations: normalizeStringArray(artifact.requiredCalculations ?? []),
    prohibitedCalculations: normalizeStringArray(artifact.prohibitedCalculations ?? []),
    requiredInputs: normalizeStringArray(artifact.requiredInputs ?? []),
    expectedOutputs: normalizeStringArray(artifact.expectedOutputs ?? []),
    readinessChecks: normalizeStringArray(artifact.readinessChecks ?? []),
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
    revisionNote: normalizeScientificPlainText(idea.revisionNote ?? ""),
    sourcePaperSummary: normalizeScientificPlainText(idea.sourcePaperSummary ?? ""),
    references: (idea.references ?? []).map((reference) => normalizeReference(reference)),
    aiScores: idea.aiScores ?? [],
    aggregateScore: idea.aggregateScore ?? emptyIdeaScore(),
  };
}

function normalizeIdeaLedgerEntry(entry: ResearchIdeaLedgerEntry): ResearchIdeaLedgerEntry {
  const statusSet = new Set<ResearchIdeaLedgerEntry["status"]>([
    "generated",
    "prior_art_passed",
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
    /^[\[{]$/.test(trimmed) ||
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
  if (!stripped || !/^[\[{]/.test(stripped)) {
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
  };
}

function normalizeComputationReviewArtifact(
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
    repairAttempt: Number.isFinite(Number(artifact.repairAttempt)) ? Number(artifact.repairAttempt) : undefined,
    maxRepairAttempts: Number.isFinite(Number(artifact.maxRepairAttempts)) ? Number(artifact.maxRepairAttempts) : undefined,
    forcedProceedAfterMaxRepairs: Boolean(artifact.forcedProceedAfterMaxRepairs),
    allowedToProceed: typeof artifact.allowedToProceed === "boolean" ? artifact.allowedToProceed : undefined,
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeEvidenceLedgerArtifact(
  artifact?: ResearchEvidenceLedgerArtifact,
): ResearchEvidenceLedgerArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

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
    secondaryClaims: (artifact.secondaryClaims ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    keyNumbersToReport: (artifact.keyNumbersToReport ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    figureClaimMap: (artifact.figureClaimMap ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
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
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    passedChecks: (artifact.passedChecks ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    issues: (artifact.issues ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    requiredActions: (artifact.requiredActions ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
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
    forcedProceedToJournalFit: Boolean(artifact.forcedProceedToJournalFit),
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    routes,
    activeRouteIds: (artifact.activeRouteIds ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    allowedToProceed: Boolean(artifact.allowedToProceed),
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeJournalFitReviewArtifact(
  artifact?: ResearchJournalFitReviewArtifact,
): ResearchJournalFitReviewArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    artifactPolicy: normalizeArtifactPolicyStamp(artifact.artifactPolicy),
    status: artifact.status === "needs_reframing" ? "needs_reframing" : "fit_for_preprint_or_note",
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    fitAttempt: Number.isFinite(Number(artifact.fitAttempt)) ? Number(artifact.fitAttempt) : undefined,
    maxFitAttempts: Number.isFinite(Number(artifact.maxFitAttempts)) ? Number(artifact.maxFitAttempts) : undefined,
    forcedProceedToExport: Boolean(artifact.forcedProceedToExport),
    recommendedTarget: normalizeScientificPlainText(artifact.recommendedTarget ?? ""),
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
    allowedToExport: Boolean(artifact.allowedToExport),
    allowedInternalExport: Boolean(artifact.allowedInternalExport),
    allowedArxivExport: Boolean(artifact.allowedArxivExport),
    allowedJournalSubmission: Boolean(artifact.allowedJournalSubmission),
    nextStageRecommendation: normalizeScientificPlainText(artifact.nextStageRecommendation ?? ""),
  };
}

function normalizeFinalReportArtifact(
  artifact?: ResearchFinalReportArtifact,
): ResearchFinalReportArtifact | undefined {
  if (!artifact) {
    return undefined;
  }

  return {
    id: artifact.id ?? randomUUID(),
    createdAt: artifact.createdAt ?? new Date().toISOString(),
    artifactPolicy: normalizeArtifactPolicyStamp(artifact.artifactPolicy),
    status: artifact.status === "completed" ? "completed" : "completed_with_warnings",
    selectedIdeaId: artifact.selectedIdeaId,
    selectedIdeaTitle: normalizeScientificPlainText(artifact.selectedIdeaTitle ?? ""),
    summary: normalizeScientificPlainText(artifact.summary ?? ""),
    completedStages: (artifact.completedStages ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    keyArtifacts: (artifact.keyArtifacts ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
    remainingWarnings: (artifact.remainingWarnings ?? [])
      .map((entry) => normalizeScientificPlainText(String(entry ?? "")))
      .filter(Boolean),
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
    timeoutSeconds: Math.max(1, Math.round(programRun.timeoutSeconds ?? 1_800)),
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

  return {
    id: generationRun.id,
    kind: generationRun.kind ?? "idea",
    status: generationRun.status ?? "failed",
    participantModelIds: generationRun.participantModelIds ?? [],
    chairAiModelId: generationRun.chairAiModelId,
    startedAt: generationRun.startedAt ?? new Date().toISOString(),
    updatedAt: generationRun.updatedAt ?? generationRun.startedAt ?? new Date().toISOString(),
    finishedAt: generationRun.finishedAt,
    lastProgressAt: generationRun.lastProgressAt,
    summary: generationRun.summary ?? "",
    issues: generationRun.issues ?? [],
  };
}

function workflowStageAtLeast(stage: ResearchWorkflowStage, expectedStage: ResearchWorkflowStage): boolean {
  return getWorkflowStageRank(stage) >= getWorkflowStageRank(expectedStage);
}

function hasWorkflowArtifactEvidence(...values: unknown[]): boolean {
  return values.some((value) => {
    if (Array.isArray(value)) {
      return value.length > 0;
    }
    return typeof value === "string" ? value.trim().length > 0 : Boolean(value);
  });
}

function getGenerationRunCompletionEvidence(
  workflow: ResearchWorkflowState,
  kind: ResearchWorkflowGenerationRunState["kind"],
): { expectedStage: ResearchWorkflowStage; hasEvidence: boolean; summary: string } | undefined {
  switch (kind) {
    case "topic":
      return {
        expectedStage: "topic_confirmation",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.sourceManifestPath, workflow.sourceDigestPdfPath),
        summary: "Source resolution/source digest completed.",
      };
    case "literature":
      return {
        expectedStage: "literature_confirmation",
        hasEvidence: hasWorkflowArtifactEvidence(
          workflow.literatureSurveyPdfPath,
          workflow.literatureReferences,
          workflow.literatureBibEntries,
        ),
        summary: "Literature survey completed.",
      };
    case "idea":
    case "idea_generation":
      return {
        expectedStage: "idea_generation_confirmation",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.ideaReportPath, workflow.ideas),
        summary: "Idea generation completed.",
      };
    case "idea_check":
      return {
        expectedStage: "idea_check_confirmation",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.noveltyContextCheckPath, workflow.topIdeaIds),
        summary: "Novelty context check completed.",
      };
    case "idea_confirm":
      return {
        expectedStage: "idea_selected",
        hasEvidence: hasWorkflowArtifactEvidence(
          workflow.researchTargetContractPath,
          workflow.selectedIdeaId,
          workflow.topIdeaIds,
        ),
        summary: "Research target contract completed.",
      };
    case "claim_evidence_contract":
      return {
        expectedStage: "claim_evidence_contract",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.claimEvidenceContractPath, workflow.claimEvidenceContract),
        summary: "Claim-evidence contract completed.",
      };
    case "data_need_check":
      return {
        expectedStage: "data_need_check",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.dataNeedCheckPath, workflow.dataNeedCheck),
        summary: "Data-need check completed.",
      };
    case "data_contract":
      return {
        expectedStage: "data_contract",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.dataContractPath, workflow.dataContractJsonPath),
        summary: "Data contract completed.",
      };
    case "data_auto_acquisition":
      return {
        expectedStage: "data_auto_acquisition",
        hasEvidence: hasWorkflowArtifactEvidence(
          workflow.dataAutoAcquisitionPath,
          workflow.dataAutoAcquisitionJsonPath,
          workflow.dataAutoAcquisition,
        ),
        summary: "Data auto acquisition completed.",
      };
    case "data_intake_validation":
      return {
        expectedStage: "data_intake_validation",
        hasEvidence: hasWorkflowArtifactEvidence(
          workflow.dataIntakeValidationPath,
          workflow.dataIntakeValidationJsonPath,
          workflow.dataIntakeValidation,
        ),
        summary: "Data intake validation completed.",
      };
    case "plan":
      return {
        expectedStage: "plan_feedback_choice",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.plans, workflow.topPlanIds),
        summary: "Derivation plan completed.",
      };
    case "derivation":
      return {
        expectedStage: "derivation_feedback_choice",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.derivations, workflow.topDerivationId),
        summary: "Derivation generation completed.",
      };
    case "derivation_review":
      return {
        expectedStage: "derivation_review",
        hasEvidence: hasWorkflowArtifactEvidence(
          workflow.derivationReviewPath,
          workflow.derivationReviewJsonPath,
        ),
        summary: "Derivation review completed.",
      };
    case "calculation_need_check":
      return {
        expectedStage: "calculation_need_check",
        hasEvidence: hasWorkflowArtifactEvidence(
          workflow.calculationNeedCheckPath,
          workflow.calculationNeedCheckJsonPath,
          workflow.calculationNeedCheck,
        ),
        summary: "Calculation-need check completed.",
      };
    case "data":
      return {
        expectedStage: "data_feedback_choice",
        hasEvidence: hasWorkflowArtifactEvidence(workflow.dataArtifacts, workflow.topDataId),
        summary: "Data artifact generation completed.",
      };
    case "program_plan":
      return {
        expectedStage: "program_plan_feedback_choice",
        hasEvidence: hasWorkflowArtifactEvidence(
          workflow.programPlanPath,
          workflow.programPlanJsonPath,
          workflow.programPlans,
          workflow.topProgramPlanId,
        ),
        summary: "Program planning completed.",
      };
    case "program":
      return {
        expectedStage: "program_feedback_choice",
        // A pre-existing program draft is not evidence that the current
        // Program Generation/Revision run saved a new API-authored package.
        // Orchestrator finalization performs the run-local package/file checks.
        hasEvidence: false,
        summary: "Program generation completed after saving a verified API-authored Python package.",
      };
    default:
      return undefined;
  }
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
    literatureSurveyPdfPath: undefined,
    literatureNoGrowthCount: 0,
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
    exportGate: undefined,
    exportArtifact: undefined,
  };
}

function normalizeWorkflowFreeText(value: string | undefined): string {
  let normalized = normalizeScientificPlainText(value ?? "");
  normalized = normalized
    .split(String.fromCharCode(0x8133))
    .join(" x ")
    .split(String.fromCharCode(0x80c3))
    .join("theta")
    .split(String.fromCharCode(0x85db))
    .join("hat ")
    .split(String.fromCharCode(0x8645))
    .join("bar ");
  return normalized
    .replace(/\s+x\s+10([+-]?\d+)/g, " x 10^$1")
    .replace(/\bAdS5\b/g, "AdS_5")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function workflowChatMarkdownToLatex(content: string): string {
  const original = normalizeWorkflowFreeText(content);
  if (!original) {
    return original;
  }

  const hasMarkdownStructure =
    /(^|\n)\s*#{1,4}\s+/.test(original) ||
    /(^|\n)\s*[-*]\s+/.test(original) ||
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
  const closeItems = () => {
    if (inItems) {
      output.push("\\end{itemize}");
      inItems = false;
    }
  };

  for (const rawLine of original.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) {
      closeItems();
      output.push("");
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch?.[2]) {
      closeItems();
      const depth = headingMatch[1].length;
      const title = convertInline(headingMatch[2].replace(/\*\*/g, ""));
      output.push(depth <= 1 ? `\\section*{${title}}` : depth === 2 ? `\\subsection*{${title}}` : `\\subsubsection*{${title}}`);
      continue;
    }

    const nextStepMatch = trimmed.match(/^>\s*Next step:\s*(.+)$/i) || trimmed.match(/^Next step:\s*(.+)$/i);
    if (nextStepMatch?.[1]) {
      closeItems();
      output.push(`\\paragraph{Next step.} ${convertInline(nextStepMatch[1])}`);
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (bulletMatch?.[1]) {
      if (!inItems) {
        output.push("\\begin{itemize}");
        inItems = true;
      }
      output.push(`\\item ${convertInline(bulletMatch[1])}`);
      continue;
    }

    closeItems();
    output.push(`${convertInline(trimmed)}\\par`);
  }
  closeItems();

  return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function normalizeWorkflow(workflow?: ResearchWorkflowState): ResearchWorkflowState {
  const next = workflow ?? createEmptyWorkflow();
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
  return {
    stage: next.stage ?? "topic_input",
    artifactPolicy: normalizeArtifactPolicyStamp(next.artifactPolicy),
    topicPrompt: next.topicPrompt ?? "",
    topicNotes: next.topicNotes ?? [],
    topicSummary: normalizeWorkflowFreeText(next.topicSummary),
    potentialDirections: (next.potentialDirections ?? [])
      .map((direction) => normalizeScientificPlainText(String(direction ?? "")).trim())
      .filter(Boolean)
      .slice(0, 8),
    documentSummary: normalizeWorkflowFreeText(next.documentSummary),
    sourceManifestPath: normalizePersistedArtifactPath(next.sourceManifestPath),
    sourceDigestMarkdownPath: normalizePersistedArtifactPath(next.sourceDigestMarkdownPath),
    sourceDigestPdfPath: normalizePersistedArtifactPath(next.sourceDigestPdfPath),
    sourceBibliographyPath: normalizePersistedArtifactPath(next.sourceBibliographyPath),
    sourceCitationKeysPath: normalizePersistedArtifactPath(next.sourceCitationKeysPath),
    sourceFormulaLedgerMarkdownPath: normalizePersistedArtifactPath(next.sourceFormulaLedgerMarkdownPath),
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
    literatureSurveyPdfPath: normalizePersistedArtifactPath(next.literatureSurveyPdfPath),
    literatureNoGrowthCount: next.literatureNoGrowthCount ?? 0,
    literatureSurveyMode: next.literatureSurveyMode === "selected_idea" ? "selected_idea" : "background",
    selectedIdeaLiteratureCompletedForIdeaId: next.selectedIdeaLiteratureCompletedForIdeaId,
    manuscriptClaimSchema: normalizeManuscriptClaimSchema(next.manuscriptClaimSchema),
    paperEvidence: normalizePaperEvidencePack(next.paperEvidence),
    literatureSurveyNotes: next.literatureSurveyNotes ?? [],
    literatureSurveyRound: next.literatureSurveyRound ?? 0,
    userScoringState: next.userScoringState ?? "undecided",
    ideas: (next.ideas ?? []).map((idea) => normalizeIdea(idea)),
    ideaLedger: (next.ideaLedger ?? []).map((entry) => normalizeIdeaLedgerEntry(entry)).slice(-160),
    ideaReportPath: normalizePersistedArtifactPath(next.ideaReportPath),
    noveltyContextCheckPath: normalizePersistedArtifactPath(next.noveltyContextCheckPath),
    noveltyContextCheckMarkdownPath: normalizePersistedArtifactPath(next.noveltyContextCheckMarkdownPath),
    researchTargetContractPath: normalizePersistedArtifactPath(next.researchTargetContractPath),
    researchTargetContractMarkdownPath: normalizePersistedArtifactPath(next.researchTargetContractMarkdownPath),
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
    dataAutoAcquisitionAttemptCount: Math.max(0, Number(next.dataAutoAcquisitionAttemptCount ?? 0) || 0),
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
    programPlanFeedbackState: next.programPlanFeedbackState ?? "undecided",
    programPlanUserFeedbackNotes,
    programPlanRevisionCount: next.programPlanRevisionCount ?? 0,
    programPlanRevisionFeedbackCount: clampFeedbackCount(
      next.programPlanRevisionFeedbackCount,
      programPlanUserFeedbackNotes,
    ),
    programs: normalizedPrograms,
    topProgramId: resolvedTopProgramId,
    rejectedProgramIds: next.rejectedProgramIds ?? [],
    programFeedbackState: next.programFeedbackState ?? "undecided",
    programUserFeedbackNotes,
    programRevisionCount: next.programRevisionCount ?? 0,
    programRevisionFeedbackCount: clampFeedbackCount(next.programRevisionFeedbackCount, programUserFeedbackNotes),
    programScoringState: next.programScoringState ?? "undecided",
    programCheck: normalizeProgramCheckArtifact(next.programCheck),
    computationReview: normalizeComputationReviewArtifact(next.computationReview),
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
    manuscriptReview: normalizeManuscriptReviewArtifact(next.manuscriptReview),
    manuscriptReviewPath: normalizePersistedArtifactPath(next.manuscriptReviewPath),
    manuscriptReviewMarkdownPath: normalizePersistedArtifactPath(next.manuscriptReviewMarkdownPath),
    manuscriptReviewJsonPath: normalizePersistedArtifactPath(next.manuscriptReviewJsonPath),
    repairRouter: normalizeRepairRouterArtifact(next.repairRouter),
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
    }))
    .map((author) => (isLegacyPlaceholderAuthor(author) ? createEmptyAuthorProfile() : author));

  return normalized.length ? normalized : [createEmptyAuthorProfile()];
}

function normalizeWorkspacePath(workspacePath?: string): string {
  const trimmed = repairPersistedPathMojibake(workspacePath ?? "").trim();
  return path.resolve(trimmed || ".");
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
    defaultAuthors: normalizeAuthors(settings.defaultAuthors),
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
  session.workspacePath = normalizeWorkspacePath(session.workspacePath);
  session.autoResearchEnabled ??= false;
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
  return session;
}

interface StoredModelConfig extends Omit<ModelConfig, "hasStoredApiKey" | "clearStoredApiKey"> {
  encryptedApiKey?: string;
}

function providerUsesStoredSecret(provider: ModelConfig["provider"]): boolean {
  return provider === "openai-compatible";
}

function toStoredModelBase(model: ModelConfig): StoredModelConfig {
  return {
    id: model.id.trim(),
    label: model.label.trim(),
    provider: model.provider,
    model: model.model.trim(),
    baseUrl: model.baseUrl.trim(),
    apiKeyEnv: model.apiKeyEnv?.trim() || undefined,
  };
}

function toClientModel(model: StoredModelConfig): ModelConfig {
  return {
    id: model.id,
    label: model.label,
    provider: model.provider,
    model: model.model,
    baseUrl: model.baseUrl,
    apiKeyEnv: model.apiKeyEnv,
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

function buildTitle(title: string | undefined, firstMessage?: string): string {
  const source = title?.trim() || "Project Name";
  return source.length > 48 ? `${source.slice(0, 45)}...` : source;
}

function buildChairpersonKickoff(): string {
  return [
    "Which source paper should AutoPhysicist start from?",
    "",
    "> Start with an arXiv ID, a TeX/source file, or a reference PDF.",
    "> Uploading a file starts source processing automatically. If you paste an arXiv ID, press Send.",
  ].join("\n");
}

function toPowerShellLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function buildPythonCandidates(workspacePath: string): Array<{ executable: string; source: string }> {
  const localAppData = process.env.LOCALAPPDATA ?? "";
  const userProfile = process.env.USERPROFILE ?? "";
  const condaPrefix = process.env.CONDA_PREFIX ?? "";
  const envCandidates = [process.env.PYTHON_EXECUTABLE, process.env.PYTHON_PATH].filter(
    (entry): entry is string => Boolean(entry?.trim()),
  );

  const candidateList = [
    ...envCandidates.map((entry) => ({ executable: entry, source: "environment" })),
    { executable: path.join(workspacePath, ".venv", "Scripts", "python.exe"), source: "workspace .venv" },
    { executable: path.join(workspacePath, "venv", "Scripts", "python.exe"), source: "workspace venv" },
    { executable: path.join(workspacePath, ".venv", "bin", "python"), source: "workspace .venv" },
    { executable: path.join(workspacePath, "venv", "bin", "python"), source: "workspace venv" },
    { executable: path.join(workspacePath, "Libs", "Python", "python3", "python.exe"), source: "workspace bundled Python" },
    {
      executable: path.join(path.dirname(workspacePath), "Libs", "Python", "python3", "python.exe"),
      source: "parent workspace bundled Python",
    },
    { executable: path.join(condaPrefix, "python.exe"), source: "conda prefix" },
    { executable: "py", source: "python launcher" },
    { executable: "python", source: "PATH" },
    { executable: "python3", source: "PATH" },
    { executable: "D:\\python\\python.exe", source: "common install" },
    { executable: path.join(userProfile, "anaconda3", "python.exe"), source: "anaconda" },
    { executable: path.join(userProfile, "miniconda3", "python.exe"), source: "miniconda" },
    { executable: path.join(localAppData, "Programs", "Python", "Python313", "python.exe"), source: "user install" },
    { executable: path.join(localAppData, "Programs", "Python", "Python312", "python.exe"), source: "user install" },
    { executable: path.join(localAppData, "Programs", "Python", "Python311", "python.exe"), source: "user install" },
    { executable: path.join(localAppData, "Programs", "Python", "Python310", "python.exe"), source: "user install" },
    { executable: path.join(localAppData, "Programs", "Python", "Python39", "python.exe"), source: "user install" },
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
    (value.match(/\u0000/g) ?? []).length * 3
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
    const child = spawn(executable, ["--version"], {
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

    child.on("close", (exitCode) => {
      const stdout = decodeProcessOutput(stdoutChunks);
      const stderr = decodeProcessOutput(stderrChunks);
      const version = `${stdout}\n${stderr}`.trim().replace(/\s+/g, " ");
      if (exitCode === 0 && version.toLowerCase().includes("python")) {
        finish({
          detected: true,
          executable,
          version,
          source,
          checkedAt: new Date().toISOString(),
        });
        return;
      }
      finish(null);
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
  return base.replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_");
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

export class StorageService {
  private runtimeCache: RuntimeInfo | null = null;
  private runtimeCacheWorkspacePath = "";
  private modelKeyCache: Buffer | null = null;

  private async persistSessionSnapshot(session: ResearchSession): Promise<void> {
    const normalizedSession = normalizeSession(session);
    await writeJsonFile(sessionPath(session.id), compactSessionForPersistence(normalizedSession));
  }

  private async reconcileSessionExportArtifact(session: ResearchSession): Promise<ResearchSession> {
    const artifact = session.workflow.exportArtifact;
    if (!artifact) {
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

    let changed = false;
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

    if (changed) {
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
      const nextApiKey = model.apiKey?.trim() || undefined;
      const clearStoredApiKey = Boolean(model.clearStoredApiKey);
      let encryptedApiKey = existingModel?.encryptedApiKey;

      if (!providerUsesStoredSecret(model.provider)) {
        encryptedApiKey = undefined;
      } else if (nextApiKey) {
        encryptedApiKey = encryptSecret(nextApiKey, key);
      } else if (clearStoredApiKey) {
        encryptedApiKey = undefined;
      }

      return {
        ...base,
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
              const session = await readJsonFile<ResearchSession>(path.join(SESSIONS_DIR, file));
              return this.reconcileSessionExportArtifact(normalizeSession(session));
            } catch {
              return null;
            }
          }),
      )
    ).filter((session): session is ResearchSession => Boolean(session));

    return sessions
      .map((session) => ({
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
    const now = new Date().toISOString();
    const session: ResearchSession = {
      id: randomUUID(),
      title: buildTitle(title),
      createdAt: now,
      updatedAt: now,
      workspacePath: settings.workspacePath,
      autoResearchEnabled: false,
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

  async getSession(sessionId: string): Promise<ResearchSession> {
    const session = await readJsonFile<ResearchSession>(sessionPath(sessionId));
    const normalizedSession = await this.reconcileSessionExportArtifact(normalizeSession(session));
    if (sessionNeedsPersistenceCompaction(normalizedSession)) {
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
    const session = await this.getSession(sessionId);
    session.authors = normalizeAuthors(authors);
    const settings = await this.loadSettings();
    await this.saveSettings({
      ...settings,
      defaultAuthors: session.authors,
    });
    this.appendActivity(session, {
      kind: "session",
      status: "info",
      summary: `Author metadata updated for ${session.authors.length} author${session.authors.length === 1 ? "" : "s"}.`,
    });
    return this.saveSession(session);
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
    const session = await this.getSession(sessionId).catch(() => null);
    const sessionFiles = await readdir(SESSIONS_DIR).catch(() => []);
    await Promise.all(
      sessionFiles
        .filter((file) => file.startsWith(sessionId) && (file.endsWith(".json") || file.endsWith(".json.bak")))
        .map((file) => rm(path.join(SESSIONS_DIR, file), { force: true })),
    );
    await rm(sessionPath(sessionId), { force: true });
    await rm(path.join(UPLOADS_DIR, sessionId), { recursive: true, force: true });
    await rm(path.join(SANDBOXES_DIR, sessionId), { recursive: true, force: true });
    if (session?.workspacePath) {
      await rm(path.join(session.workspacePath, "autophysicist-output", sessionId), { recursive: true, force: true });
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
    const sessionDirectory = path.join(UPLOADS_DIR, session.id);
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

      let content = "";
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
    return runQueuedSessionMutation(session.id, async () => {
      const previousIncomingUpdatedAt = session.updatedAt;
      let sessionToPersist = session;
      try {
        const latestPersistedSession = normalizeSession(
          await readJsonFile<ResearchSession>(sessionPath(session.id)),
        );
        const latestAutoIntent = getLatestAutoResearchIntent(latestPersistedSession);
        const incomingAutoIntent = getLatestAutoResearchIntent(sessionToPersist);
        if (shouldProtectLatestWorkflow(latestPersistedSession, session, previousIncomingUpdatedAt)) {
          sessionToPersist = mergeSessionForPersistence(latestPersistedSession, session);
        }
        if (
          latestPersistedSession.autoResearchEnabled !== sessionToPersist.autoResearchEnabled &&
          latestAutoIntent &&
          (!incomingAutoIntent || latestAutoIntent.timestampMs >= incomingAutoIntent.timestampMs)
        ) {
          sessionToPersist.autoResearchEnabled = latestAutoIntent.enabled;
        }
        if (shouldProtectLatestAutoResearchFlag(latestPersistedSession, sessionToPersist, previousIncomingUpdatedAt)) {
          sessionToPersist.autoResearchEnabled = true;
        }

        sessionToPersist.workflow = mergeMonotonicWorkflowCounters(
          latestPersistedSession.workflow,
          sessionToPersist.workflow,
        );
      } catch {
        // No previously persisted session is available; save the incoming one as-is.
      }

      sessionToPersist = normalizeSession(sessionToPersist);
      sessionToPersist.updatedAt = new Date().toISOString();
      const compactedSession = compactSessionForPersistence(sessionToPersist);
      await writeJsonFile(sessionPath(session.id), compactedSession);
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
    const now = new Date().toISOString();
    const safeModelId = modelId.replace(/[^a-z0-9._-]+/gi, "-");
    const sandboxPath = path.join(SANDBOXES_DIR, sessionId, runId, safeModelId);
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
        ? { ...payload, content: workflowChatMarkdownToLatex(payload.content) }
        : payload;
    const lastMessage = session.messages.at(-1);
    if (
      lastMessage &&
      lastMessage.role === normalizedPayload.role &&
      (lastMessage.modelId ?? "") === (normalizedPayload.modelId ?? "") &&
      (lastMessage.toolName ?? "") === (normalizedPayload.toolName ?? "") &&
      (lastMessage.kind ?? "") === (normalizedPayload.kind ?? "") &&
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
      (lastMessage.kind ?? "") === (normalizedPayload.kind ?? "")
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
