import express from "express";
import cors from "cors";
import path from "node:path";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { PDFParse } from "pdf-parse";
import { DEFAULT_OPERATION_TIMEOUT_MS, resolveWorkflowTimeoutConfigFromEnv } from "../../shared/workflow-timeouts.mjs";
import { candidateNoveltyMechanicalControl } from "../../shared/candidate-novelty-presentation.mjs";
import { isAllowedLocalBrowserOrigin, LOCAL_RUNTIME } from "../../shared/local-runtime.mjs";
import { requireLocalRuntimeWorkingDirectory } from "../../shared/local-runtime-paths.mjs";
import { MODEL_CAPACITY_HTTP_JSON_BYTES } from "../../shared/model-capacity.mjs";
import { rejectV4LegacySessionRequest } from "./v4/legacyBoundary.js";
import { enforceV4RuntimeApiSurface } from "./v4/runtimeBoundary.js";
import { StorageService } from "./services/storage.js";
import { OrchestratorService } from "./services/orchestrator.js";
import { normalizeScientificPlainText } from "./utils/documentText.js";
import { buildSourceBundleFromArchive } from "./utils/sourceBundle.js";
import { projectWorkflowNavigator } from "./services/workflowNavigatorProjection.js";
import { fetchOpenAICompatibleModelCatalog, scanOllamaModelCatalog } from "./services/modelCatalog.js";
import {
  handleRequestRuntimeConflict,
  RequestRuntimeRegistry,
} from "./services/requestRuntime.js";
import { ProgramRunRuntimeRegistry } from "./services/programRunRuntime.js";
import { PaperRunRuntimeRegistry } from "./services/paperRunRuntime.js";
import { AutoResearchRuntimeRegistry } from "./services/autoResearchRuntime.js";
import { WorkflowGenerationRunRuntimeRegistry } from "./services/workflowGenerationRunRuntime.js";
import { secondsToRuntimeMilliseconds } from "./services/runtimeDeadline.js";
import { createSessionAccessRouter, enforceSafeSessionId } from "./routes/sessionAccess.js";
import { createWorkflowGenerationRunConflictHandler } from "./routes/workflowGenerationRunConflict.js";
import { createStartupServer } from "./services/serverStartup.js";
import { V4Controller } from "./v4/controller.js";
import { V4SessionStore } from "./v4/sessionStore.js";
import { V4MockProvider } from "./v4/mockProvider.js";
import { createV4Router } from "./v4/routes.js";
import { sourceLabProtocol } from "./v4/sourceLabProtocol.js";
import { providedSourceProtocol } from "./v4/providedSourceProtocol.js";
import { manualResearchProtocol } from "./v4/manualResearchProtocol.js";
import { V4BlobStore } from "./v4/blobStore.js";
import { CompactSessionStore } from "./v4/compactSessionStore.js";
import { createConfigurableExecutionBridge } from "./v4/configurableExecutionBridge.js";
import { preparePdfExternalEvidence } from "./v4/pdfExternalEvidence.js";
import { V4SourceLabProvider } from "./v4/sourceLabProvider.js";
import { V4PresentationService } from "./v4/presentation.js";
import { V4WorkspaceMetadataStore } from "./v4/workspaceMetadata.js";
import { createSettingsAuthorDefaults } from "./v4/workspaceAuthorDefaults.js";
import { V4WorkspaceProjects } from "./v4/workspaceProjects.js";
import { V4AutomaticDriver } from "./v4/automaticDriver.js";
import { V4OriginalWorkspaceRuntime } from "./v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "./v4/originalWorkspaceRoutes.js";
import { BACKEND_RELEASE_CONTRACT } from "./services/releaseContract.js";
import { createReleaseWriteGuard } from "./services/releaseWriteGuard.js";
import { resolveModelCatalogCredentials } from "./services/modelCredentialOrigin.js";
import { DurableWorkflowRequestRegistry, handleWorkflowRequestReceiptConflict, WorkflowRequestReceiptConflictError, type ClaimedWorkflowRequest } from "./services/workflowRequestReceipts.js";
import type {
  ModelConfig,
  ResearchCitationPlanEntry,
  ResearchDataNeedItem,
  ResearchDataUploadManifest,
  ResearchDataUploadMatch,
  ResearchIdea,
  ResearchReference,
  ResearchSession,
  SessionDocument,
} from "./types.js";
// lightweight-flow:begin
import { createLightweightAuthorDefaults } from "./lightweight/authorDefaults.js";
import { createLightweightFlow, mountLegacyGuard, mountLightweight } from "./lightweight/mount.js";
import { V4StoreConflictError } from "./v4/sessionStore.js";
import { V4WorkspaceMetadataInputError, V4WorkspaceMetadataNotFoundError } from "./v4/workspaceMetadata.js";
import { legacyRootsFromEnvironment, mountLightweightLegacyHistory, prepareLightweightLegacyIndex } from "./lightweightLegacyReads.js";
import { LegacyTaskReader } from "./lightweight/legacy/taskReader.js";
import { mountLightweightLegacyExports } from "./lightweightLegacyExports.js";
import { projectFinalDelivery } from "./v4/workspaceViews.js";
// lightweight-flow:end

const APP_ROOT = requireLocalRuntimeWorkingDirectory(import.meta.url, process.cwd(), "backend");
const app = express();
// A separate simulation-only controller; constructors perform no session writes or model calls.
const v4ControlMock = new V4MockProvider();
const v4SourceMock = new V4SourceLabProvider();
const v4Controller = new V4Controller({
  store: new CompactSessionStore({ store: new V4SessionStore(path.join(APP_ROOT, "app-data", "v4", "sessions")),
    blobs: new V4BlobStore({ rootPath: path.join(APP_ROOT, "app-data", "v4", "blobs") }) }),
  stageProtocols: [sourceLabProtocol, providedSourceProtocol, manualResearchProtocol],
  provider: { mode: "simulation", complete: request => request.preparedInput
    ? v4SourceMock.complete(request) : v4ControlMock.complete(request) },
});
// Explicit absolute configuration only. Constructors perform no execution or package installation.
const v4WorkspaceProjects = new V4WorkspaceProjects(path.join(APP_ROOT, "app-data", "v4", "projects"));
const v4Execution = createConfigurableExecutionBridge({ projects: v4WorkspaceProjects, controller: v4Controller,
  ...(process.env.AUTOPHYSICIST_V4_PYTHON ? { legacy: { rootPath: path.join(APP_ROOT, "app-data", "v4", "executions"),
    pythonExecutable: process.env.AUTOPHYSICIST_V4_PYTHON } } : {}) });
const workflowTimeoutConfig = resolveWorkflowTimeoutConfigFromEnv(process.env);
const storage = new StorageService();
const v4AuthorDefaults = createSettingsAuthorDefaults(storage);
const v4WorkspaceMetadata = new V4WorkspaceMetadataStore({ rootPath: path.join(APP_ROOT, "app-data", "v4", "workspace-metadata") });
const v4Presentation = new V4PresentationService({ rootPath: path.join(APP_ROOT, "app-data", "v4", "presentations"),
  readSession: id => v4Controller.read(id),
  readAuthors: async id => (await v4WorkspaceMetadata.read()).items.find(item => item.sessionId === id)?.authors ?? [] });
const v4Automatic = new V4AutomaticDriver({ rootPath: path.join(APP_ROOT, "app-data", "v4", "automatic-provider"), controller: v4Controller,
  requestTimeoutMs: DEFAULT_OPERATION_TIMEOUT_MS,
  readModels: () => storage.readModelsForDisplay(), resolveModel: async id => {
    const model = (await storage.loadModelsForRuntime()).find(item => item.id === id);
    if (!model) throw new Error("The selected API model is no longer registered."); return model;
  } });
const v4OriginalWorkspace = new V4OriginalWorkspaceRuntime({ controller: v4Controller, driver: v4Automatic, metadata: v4WorkspaceMetadata,
  authorDefaults: v4AuthorDefaults,
  projects: v4WorkspaceProjects, execution: v4Execution,
  existingPython: async workspacePath => {
    const python = (await storage.getRuntimeInfo(false, workspacePath)).python;
    return python.detected && python.executable && path.isAbsolute(python.executable) ? python.executable : null;
  },
  readModels: () => storage.readModelsForDisplay(), workspacePath: async () => (await storage.loadSettings()).workspacePath });
// lightweight-flow:begin
// The release starts the lightweight workflow and guards the historical v4 routes on every launch.
const lightweightAuthorDefaults = createLightweightAuthorDefaults(storage);
const lightweight = createLightweightFlow({
  appDataRoot: path.join(APP_ROOT, "app-data"), applicationRoot: APP_ROOT, models: storage, readDefaultAuthors: lightweightAuthorDefaults.read,
  saveDefaultAuthors: lightweightAuthorDefaults.save,
  detectPython: async () => {
    const python = (await storage.getRuntimeInfo(false)).python;
    return python.detected && python.executable && path.isAbsolute(python.executable) ? python.executable : null;
  },
  legacyMetadata: v4WorkspaceMetadata, readLegacySession: id => v4Controller.read(id),
  readLegacyDraft: async id => Boolean(await v4WorkspaceProjects.read(id)),
  legacyErrors: { input: message => new V4WorkspaceMetadataInputError(message), notFound: message => new V4WorkspaceMetadataNotFoundError(message),
    conflict: message => new V4StoreConflictError(message) },
  legacyPresentation: v4Presentation,
  createLegacyPresentation: (rootPath, readAuthors) => new V4PresentationService({ rootPath, readSession: id => v4Controller.read(id), readAuthors }),
});
const v4RouterPresentation = lightweight.legacy.presentation as unknown as V4PresentationService;
const v4RouterMetadata = lightweight.legacy.metadata as unknown as V4WorkspaceMetadataStore;
const lightweightConfig = { lightweightFlow: true };
const lightweightLegacyReader = new LegacyTaskReader(legacyRootsFromEnvironment(path.join(APP_ROOT, "app-data", "v4"), process.env.AP_LW_LEGACY_ROOTS));
// lightweight-flow:end
const requestRuntimeRegistry = new RequestRuntimeRegistry();
const programRunRuntimeRegistry = new ProgramRunRuntimeRegistry();
const paperRunRuntimeRegistry = new PaperRunRuntimeRegistry();
const autoResearchRuntimeRegistry = new AutoResearchRuntimeRegistry();
const workflowGenerationRunRuntimeRegistry = new WorkflowGenerationRunRuntimeRegistry();
const orchestrator = new OrchestratorService(
  storage,
  programRunRuntimeRegistry,
  paperRunRuntimeRegistry,
  workflowGenerationRunRuntimeRegistry,
);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
  },
});
const DEFAULT_REQUEST_TIMEOUT_SECONDS = Math.ceil(workflowTimeoutConfig.requestMs / 1000);
const MAX_SESSION_MESSAGES_IN_RESPONSE = 400;
const AUTO_RESEARCH_STALE_LOCK_MS = workflowTimeoutConfig.requestMs;
const AUTO_RESEARCH_IDLE_LOCK_MS = 20 * 1000;
const VALID_MODEL_PROVIDERS = new Set<ModelConfig["provider"]>(["openai-compatible", "ollama"]);
const workflowRequestReceiptRegistry = new DurableWorkflowRequestRegistry(path.join(APP_ROOT, "app-data", "workflow-request-receipts"));
const SERVER_HOST = "127.0.0.1";
const ARXIV_API_URL = "https://export.arxiv.org/api/query";
const ARXIV_EPRINT_URL = "https://export.arxiv.org/e-print";
const ARXIV_SOURCE_TIMEOUT_MS = 5 * 60_000;
const ARXIV_TITLE_MATCH_THRESHOLD = 0.72;
type WorkflowArtifactKind =
  | "note"
  | "program"
  | "figures"
  | "tex"
  | "bib"
  | "pdf"
  | "source_file"
  | "repair_packet_json"
  | "repair_receipt_json"
  | "source_digest_pdf"
  | "source_manifest_json"
  | "source_bibliography_bib"
  | "source_citation_keys_json"
  | "source_formula_ledger_pdf"
  | "derivation_pdf"
  | "derivation_plan_pdf"
  | "derivation_execution_pdf"
  | "derivation_review_pdf"
  | "derivation_review_json"
  | "derivation_addendum_pdf"
  | "derivation_addendum_json"
  | "literature_pdf"
  | "idea_report_pdf"
  | "novelty_context_check_pdf"
  | "research_target_contract_pdf"
  | "claim_evidence_contract_pdf"
  | "claim_evidence_contract_json"
  | "data_need_check_pdf"
  | "data_need_check_json"
  | "data_contract_pdf"
  | "data_contract_json"
  | "data_contract_csv"
  | "data_auto_acquisition_pdf"
  | "data_auto_acquisition_json"
  | "data_auto_acquisition_raw_manifest_json"
  | "data_upload_manifest_json"
  | "data_intake_validation_pdf"
  | "data_intake_validation_json"
  | "calculation_need_check_pdf"
  | "calculation_need_check_json"
  | "program_planning_handoff_pdf"
  | "program_planning_handoff_json"
  | "program_plan_pdf"
  | "program_plan_json"
  | "program_data_preparation_pdf"
  | "program_data_preparation_json"
  | "program_data_binding_manifest_json"
  | "computation_review_pdf"
  | "computation_review_json"
  | "evidence_ledger_pdf"
  | "evidence_ledger_json"
  | "claim_reconciliation_pdf"
  | "claim_reconciliation_json"
  | "manuscript_draft_pdf"
  | "manuscript_draft_tex"
  | "manuscript_draft_json"
  | "manuscript_review_pdf"
  | "manuscript_review_json"
  | "journal_fit_review_pdf"
  | "journal_fit_review_json"
  | "final_report_pdf"
  | "final_report_json";

const CONVENTIONAL_WORKFLOW_ARTIFACT_PATHS: Partial<Record<WorkflowArtifactKind, string[]>> = {
  source_digest_pdf: ["source-resolution", "source_digest.pdf"],
  source_manifest_json: ["source-resolution", "source_manifest.json"],
  source_bibliography_bib: ["source-resolution", "source_bibliography.bib"],
  source_citation_keys_json: ["source-resolution", "source_citation_keys.json"],
  source_formula_ledger_pdf: ["source-formula-ledger", "source_formula_ledger.pdf"],
  literature_pdf: ["literature-survey", "literature_survey.pdf"],
};

function resolveConventionalWorkflowArtifactPath(session: ResearchSession, kind: WorkflowArtifactKind): string | undefined {
  const relativePath = CONVENTIONAL_WORKFLOW_ARTIFACT_PATHS[kind];
  if (!relativePath) {
    return undefined;
  }
  const workspaceCandidates = [session.workspacePath, APP_ROOT]
    .filter((entry): entry is string => Boolean(entry))
    .map((entry) => path.resolve(entry));
  for (const workspacePath of workspaceCandidates) {
    const candidate = path.join(workspacePath, "autophysicist-output", session.id, ...relativePath);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function workspacePathCandidates(session: ResearchSession): string[] {
  const candidates = [session.workspacePath, APP_ROOT, process.cwd()]
    .filter((entry): entry is string => Boolean(entry))
    .map((entry) => path.resolve(entry));
  return Array.from(new Set(candidates));
}

function isPathInsideRoot(candidatePath: string, rootPath: string): boolean {
  const relative = path.relative(path.resolve(rootPath), path.resolve(candidatePath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function isAllowedWorkflowArtifactPath(session: ResearchSession, candidatePath: string): boolean {
  const allowedRoots = workspacePathCandidates(session).map((workspacePath) =>
    path.join(workspacePath, "autophysicist-output", session.id),
  );
  return allowedRoots.some((rootPath) => isPathInsideRoot(candidatePath, rootPath));
}

async function isAllowedWorkflowArtifactRealPath(session: ResearchSession, candidatePath: string): Promise<boolean> {
  if (!isAllowedWorkflowArtifactPath(session, candidatePath)) {
    return false;
  }
  const candidateRealPath = await realpath(candidatePath).catch(() => undefined);
  if (!candidateRealPath) {
    return true;
  }
  for (const workspacePath of workspacePathCandidates(session)) {
    const rootPath = path.join(workspacePath, "autophysicist-output", session.id);
    const rootRealPath = await realpath(rootPath).catch(() => path.resolve(rootPath));
    if (isPathInsideRoot(candidateRealPath, rootRealPath)) {
      return true;
    }
  }
  return false;
}

function sessionDocumentArtifactPaths(session: ResearchSession): string[] {
  return Array.from(
    new Set(
      session.documents.flatMap((document) =>
        [
          document.sourceTexPath,
          document.sourceArchivePath,
          document.filePath,
          document.pdfPath,
          document.textPath,
        ].filter((entry): entry is string => Boolean(entry)),
      ),
    ),
  );
}

async function isAllowedSessionDocumentRealPath(
  session: ResearchSession,
  candidatePath: string,
): Promise<boolean> {
  const resolvedCandidate = path.resolve(candidatePath);
  const registeredPaths = sessionDocumentArtifactPaths(session);
  if (!registeredPaths.some((entry) => path.resolve(entry) === resolvedCandidate)) {
    return false;
  }

  const candidateRealPath = await realpath(resolvedCandidate).catch(() => undefined);
  if (!candidateRealPath) {
    return false;
  }
  for (const registeredPath of registeredPaths) {
    const registeredRealPath = await realpath(registeredPath).catch(() => undefined);
    if (registeredRealPath && path.resolve(registeredRealPath) === path.resolve(candidateRealPath)) {
      return true;
    }
  }
  return false;
}

function relativeWorkflowArtifactTail(candidatePath: string): string | undefined {
  const normalized = candidatePath.replace(/\\/g, "/");
  const match = normalized.match(/(?:^|\/)(autophysicist-output\/.+)$/i);
  return match?.[1];
}

function resolveStoredWorkflowArtifactPath(
  session: ResearchSession,
  candidatePath?: string,
): string | undefined {
  const trimmed = String(candidatePath ?? "").trim();
  if (!trimmed) {
    return undefined;
  }

  const candidates: string[] = [];
  const artifactTail = relativeWorkflowArtifactTail(trimmed);
  if (artifactTail) {
    candidates.push(
      ...workspacePathCandidates(session).map((workspacePath) => path.resolve(workspacePath, artifactTail)),
    );
  }

  if (path.isAbsolute(trimmed)) {
    candidates.push(path.resolve(trimmed));
  } else {
    const normalizedRelative = trimmed.replace(/\\/g, path.sep).replace(new RegExp(`^${path.sep.replace(/\\/g, "\\\\")}+`), "");
    candidates.push(
      ...workspacePathCandidates(session).map((workspacePath) => path.resolve(workspacePath, normalizedRelative)),
      path.resolve(normalizedRelative),
    );
  }

  return Array.from(new Set(candidates)).find((candidate) => existsSync(candidate)) ?? candidates[0];
}

type ParsedUploadFile = {
  text: string;
  pageCount: number;
  fileType: "pdf" | "csv" | "source";
  rowCount?: number;
  columnNames?: string[];
  sourceTexText?: string;
  sourceTexFileName?: string;
  sourceArchiveBuffer?: Buffer;
  sourceArchiveExtension?: string;
  sourceArxivId?: string;
  sourceResolution?: "arxiv_tex" | "pdf_text" | "uploaded_source";
  sourceResolutionNote?: string;
};

function buildSourceUploadReadyMessage(
  uploadKind: string,
  documentName: string,
  autoResearchEnabled: boolean,
  sourceResolutionNote?: string,
): string {
  const sourceLine = `Source file: ${documentName}`;
  const sourceResolutionLines = sourceResolutionNote ? ["", `Source handling: ${sourceResolutionNote}`] : [];
  if (!autoResearchEnabled) {
    return [
      "### Reference Intake Completed",
      "Completed stage: Reference Intake.",
      sourceLine,
      ...sourceResolutionLines,
      "",
      "Auto Research is Off, so I paused after receiving the source.",
      "",
      "> Next step: reply `continue` or `1` to start Source Resolution and Source Digest. After a stage completes, reply `rerun` or `2` to rerun the current stage. You can also upload more files before continuing.",
    ].join("\n");
  }

  return [
    "### Reference Intake Completed",
    "Completed stage: Reference Intake.",
    `Source file: ${documentName}`,
    ...sourceResolutionLines,
    "",
    `Auto Research is On. AutoPhysicist will continue autonomously from this ${uploadKind} through the complete canonical workflow.`,
    "",
    "> No further user action is required. The API will perform data search, acquisition, filling, validation, repair routing, and all later stage transitions.",
  ].join("\n");
}

function normalizeCsvColumnName(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? "";
    const next = line[index + 1] ?? "";
    if (char === "\"" && inQuotes && next === "\"") {
      current += "\"";
      index += 1;
      continue;
    }
    if (char === "\"") {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function parseCsvRows(text: string): Array<Record<string, string>> {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith("#") && !line.startsWith("%"));
  const headers = splitCsvLine(lines[0] ?? "");
  if (!headers.length) {
    return [];
  }
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[normalizeCsvColumnName(header)] = cells[index] ?? "";
    });
    return row;
  });
}

function classifyDataNeedForCsvUpload(
  dataNeeds: ResearchDataNeedItem[],
  document: SessionDocument,
  columnNames: string[],
  rows: Array<Record<string, string>>,
): ResearchDataUploadMatch {
  const normalizedColumns = columnNames.map(normalizeCsvColumnName).filter(Boolean);
  const columnSet = new Set(normalizedColumns);
  const fileName = document.name.toLowerCase();
  const makeMatch = (input: ResearchDataNeedItem | undefined, status: ResearchDataUploadMatch["status"], fields: string[], warnings: string[], notes: string[]): ResearchDataUploadMatch => {
    const recognizedColumns = fields.filter((field) => columnSet.has(normalizeCsvColumnName(field)));
    const missingColumns = fields.filter((field) => !columnSet.has(normalizeCsvColumnName(field)));
    return {
      documentId: document.id,
      fileName: document.name,
      filePath: document.filePath,
      uploadedAt: document.uploadedAt,
      matchedDataNeedId: input?.id,
      matchedDataNeedLabel: input?.label,
      evidenceIds: input?.requiredEvidenceIds ?? [],
      claimIds: input?.requiredForClaimIds ?? [],
      status,
      columns: columnNames,
      rowCount: document.rowCount ?? rows.length,
      recognizedColumns,
      missingColumns,
      warnings,
      notes,
    };
  };

  const hasAnyColumn = (fields: string[]) => fields.some((field) => columnSet.has(normalizeCsvColumnName(field)));
  const validNeedIds = new Map(dataNeeds.map((input) => [input.id.toLowerCase(), input]));
  const fileNameNeed = dataNeeds.find((input) => {
    const id = input.id.toLowerCase();
    return fileName === `${id}.csv` || fileName.startsWith(`${id}_`) || fileName.startsWith(`${id}-`);
  });
  const explicitNeedIds = new Set<ResearchDataNeedItem>();
  for (const row of rows) {
    for (const key of ["data_need_id", "input_id", "dataset_id", "required_by"]) {
      const normalizedKey = normalizeCsvColumnName(key);
      const rawValue =
        row[key] ??
        row[normalizedKey] ??
        row[columnNames.find((column) => normalizeCsvColumnName(column) === normalizedKey) ?? ""];
      const input = validNeedIds.get(String(rawValue ?? "").trim().toLowerCase());
      if (input) {
        explicitNeedIds.add(input);
      }
    }
  }
  if (fileNameNeed || explicitNeedIds.size === 1) {
    const input = fileNameNeed ?? Array.from(explicitNeedIds)[0];
    const requiredFields = ["value", "source"];
    const hasMeasuredValue = hasAnyColumn(["value", "y", "observable", "measurement", "model_value", "reference_value"]);
    const hasSource = hasAnyColumn(["source", "source_title", "source_url", "source_location", "provenance_status"]);
    const warnings = [
      ...(rows.length ? [] : ["CSV contains no data rows."]),
      ...(hasMeasuredValue ? [] : ["CSV does not expose a recognizable numeric value column."]),
      ...(hasSource ? [] : ["CSV does not expose a recognizable source/provenance column."]),
    ];
    return makeMatch(
      input,
      warnings.length ? "needs_revision" : "accepted_with_warnings",
      requiredFields,
      warnings,
      [
        "Matched by explicit data-need id in filename or CSV columns. Scientific acceptance still belongs to the API/Data Intake Validation stage.",
      ],
    );
  }
  if (explicitNeedIds.size > 1) {
    return makeMatch(undefined, "accepted_with_warnings", [], [], [
      `Recognized a returned-data index covering multiple data needs: ${Array.from(explicitNeedIds).map((input) => input.id).join(", ")}.`,
      "This index file is retained for API inspection but does not by itself satisfy one individual data need.",
    ]);
  }

  return makeMatch(undefined, "unmapped", [], ["Could not map this CSV to an existing Data-Need item."], [
    "Local code does not infer scientific meaning from filenames, symbols, or domain-specific column names. The upload is retained for API-authored Data Intake Validation.",
  ]);
}

async function applyCsvDataUploadMiniValidation(
  session: ResearchSession,
  document: SessionDocument,
): Promise<string | undefined> {
  const dataNeedCheck = session.workflow.dataNeedCheck;
  const dataNeeds = dataNeedCheck?.inputs ?? [];
  if (document.fileType !== "csv" || !dataNeedCheck || !dataNeeds.length) {
    return undefined;
  }

  const csvText = await readFile(document.textPath, "utf8").catch(() => document.excerpt ?? "");
  const rows = parseCsvRows(csvText);
  const classifiedMatch = classifyDataNeedForCsvUpload(dataNeeds, document, document.columnNames ?? [], rows);
  const match: ResearchDataUploadMatch = {
    ...classifiedMatch,
    status: "pending_api_review",
    notes: [
      ...classifiedMatch.notes,
      "Local upload handling records file structure and an explicit data-need identifier only. Scientific acceptance is pending API-authored Data Intake Validation.",
    ],
  };
  const previousUploads = session.workflow.dataUploadManifest?.uploads ?? [];
  const uploads = [
    match,
    ...previousUploads.filter((upload) => {
      if (upload.documentId === document.id) {
        return false;
      }
      if (upload.fileName.toLowerCase() === match.fileName.toLowerCase()) {
        return false;
      }
      if (match.matchedDataNeedId && upload.matchedDataNeedId === match.matchedDataNeedId) {
        return false;
      }
      return true;
    }),
  ];
  const acceptedDataNeedIds: string[] = [];
  const missingRequired: string[] = [];
  const missingOptional: string[] = [];
  const readyForNextStage = false;
  const manifest: ResearchDataUploadManifest = {
    id: session.workflow.dataUploadManifest?.id ?? `data-upload-manifest-${session.id}`,
    updatedAt: new Date().toISOString(),
    selectedIdeaId: dataNeedCheck.selectedIdeaId,
    selectedIdeaTitle: dataNeedCheck.selectedIdeaTitle,
    uploads,
    acceptedDataNeedIds,
    missingRequired,
    missingOptional,
    readyForNextStage,
    summary:
      "The CSV payload and any explicit data-need identifier were recorded mechanically. API-authored Data Intake Validation must decide scientific sufficiency and the next-stage route.",
  };

  const manifestDirectory = path.join(APP_ROOT, "autophysicist-output", session.id, "data-upload-manifest");
  await mkdir(manifestDirectory, { recursive: true });
  const manifestPath = path.join(manifestDirectory, "data_upload_manifest.json");
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  session.workflow.dataUploadManifest = manifest;
  session.workflow.dataUploadManifestPath = manifestPath;

  const matchedLine = match.matchedDataNeedId
    ? `${match.matchedDataNeedId} - ${match.matchedDataNeedLabel ?? "matched data need"}`
    : "unmapped";
  const warningLines = match.warnings.length ? match.warnings.map((item) => `- ${item}`) : ["- None"];

  return [
    "### CSV Data Intake Registration Completed",
    `Uploaded CSV: ${document.name}`,
    `Matched data need: ${matchedLine}`,
    "Status: pending API review",
    `Rows checked: ${match.rowCount}`,
    "",
    "Warnings:",
    ...warningLines,
    "",
    `Data Upload Manifest: ${manifestPath}`,
    "",
    "> AutoPhysicist will validate this optional payload and continue automatically; no further user upload or confirmation is required.",
  ].join("\n");
}

async function extractPdfText(buffer: Buffer): Promise<{ text: string; pageCount: number }> {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return {
      text: normalizeScientificPlainText(result.text),
      pageCount: result.total,
    };
  } finally {
    await parser.destroy();
  }
}

function inferDelimitedUploadType(originalName: string, mimeType: string): "csv" | null {
  const loweredName = originalName.toLowerCase();
  const loweredMime = mimeType.toLowerCase();
  if (loweredName.endsWith(".csv") || loweredMime === "text/csv" || loweredMime === "application/csv") {
    return "csv";
  }
  return null;
}

function parseDelimitedUpload(buffer: Buffer, fileType: "csv"): ParsedUploadFile {
  const rawText = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const normalizedText = normalizeScientificPlainText(rawText);
  const lines = normalizedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !line.startsWith("#") && !line.startsWith("%"));
  const delimiter = ",";
  const headerLine = lines[0] ?? "";
  const columnNames = headerLine
    ? headerLine.split(delimiter).map((entry) => entry.trim()).filter(Boolean).slice(0, 80)
    : [];
  const rowCount = Math.max(0, lines.length - (columnNames.length ? 1 : 0));
  return {
    text: normalizedText,
    pageCount: 0,
    fileType,
    rowCount,
    columnNames,
  };
}

function stripLatexComments(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      let escaped = false;
      for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (char === "\\" && !escaped) {
          escaped = true;
          continue;
        }
        if (char === "%" && !escaped) {
          return line.slice(0, index);
        }
        escaped = false;
      }
      return line;
    })
    .join("\n");
}

function replaceLatexCommandArgument(text: string, command: string, prefix = ""): string {
  return text.replace(new RegExp(`\\\\${command}\\*?(?:\\[[^\\]]*\\])?\\s*\\{([^{}]*(?:\\{[^{}]*\\}[^{}]*)*)\\}`, "gi"), (_, body: string) => {
    return `${prefix}${body.replace(/[{}]/g, " ")}`;
  });
}

function latexSourceToReadableText(source: string): string {
  let text = stripLatexComments(source).replace(/\r\n?/g, "\n");
  const beginDocument = text.search(/\\begin\{document\}/i);
  if (beginDocument >= 0) {
    text = text.slice(beginDocument).replace(/\\begin\{document\}/i, "\n");
  }
  text = text
    .replace(/\\end\{document\}[\s\S]*$/i, "")
    .replace(/\\begin\{thebibliography\}[\s\S]*$/i, "")
    .replace(/\\bibliography\{[^}]*\}[\s\S]*$/i, "")
    .replace(
      /\\(?:topmargin|textheight|textwidth|oddsidemargin|evensidemargin|hoffset|voffset|baselineskip|parindent|parskip|columnsep|footskip|headsep|headheight)\s*=?\s*[-+]?\d+(?:\.\d+)?\s*(?:pt|pc|in|bp|cm|mm|dd|cc|em|ex)\b/gi,
      " ",
    )
    .replace(
      /\\(?:vspace|hspace|vskip|hskip|kern)\*?(?:\[[^\]]*\])?\s*(?:\{[^{}]*\}|[-+]?\d+(?:\.\d+)?\s*(?:pt|pc|in|bp|cm|mm|dd|cc|em|ex)\b)/gi,
      " ",
    )
    .replace(/\\maketitle\b/gi, "\n")
    .replace(/\\begin\{(figure|table|widetext)\}[\s\S]*?\\end\{\1\}/gi, "\n");

  for (const [command, prefix] of [
    ["title", "Title: "],
    ["author", "Author: "],
    ["affiliation", "Affiliation: "],
    ["section", "\nSection: "],
    ["subsection", "\nSubsection: "],
    ["subsubsection", "\nSubsubsection: "],
    ["paragraph", "\nParagraph: "],
  ] as const) {
    text = replaceLatexCommandArgument(text, command, prefix);
  }

  text = text
    .replace(/\\begin\{abstract\}/gi, "\nAbstract:\n")
    .replace(/\\end\{abstract\}/gi, "\n")
    .replace(/\\begin\{(?:equation|align|eqnarray|gather|multline)\*?\}/gi, "\nEquation: ")
    .replace(/\\end\{(?:equation|align|eqnarray|gather|multline)\*?\}/gi, "\n")
    .replace(/\\begin\{[^}]+\}/gi, "\n")
    .replace(/\\end\{[^}]+\}/gi, "\n")
    .replace(/\\(?:cite|citet|citep|ref|eqref|label|url|href)(?:\[[^\]]*\])?\{[^}]*\}/gi, " ")
    .replace(/\\(?:textbf|textit|emph|mathrm|mathbf|mathit|mathcal|operatorname)\{([^{}]*)\}/gi, "$1")
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/gi, "($1)/($2)")
    .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/[{}]/g, " ")
    .replace(/\$+/g, " ")
    .replace(/~|\\,/g, " ")
    .replace(
      /(^|\n)\s*[-+]?\d+(?:\.\d+)?\s*(?:pt|pc|in|bp|cm|mm|dd|cc|em|ex)\s*(?=\n?\s*(?:Title|Author|Affiliation|Abstract|Section|Subsection):)/gi,
      "$1",
    )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return normalizeScientificPlainText(text || source);
}

function parseTextSourceUpload(buffer: Buffer, originalName = ""): ParsedUploadFile {
  const rawText = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const normalizedText = normalizeScientificPlainText(rawText);
  const looksLikeTex = /\.(tex|ltx)$/i.test(originalName) || /\\(?:documentclass|begin\{document\}|title\{)/i.test(rawText);
  return {
    text: looksLikeTex ? latexSourceToReadableText(rawText) : normalizedText,
    pageCount: 0,
    fileType: "source",
    sourceTexText: looksLikeTex ? normalizedText : undefined,
    sourceTexFileName: looksLikeTex ? path.basename(originalName || "source.tex") : undefined,
    sourceResolution: "uploaded_source",
    sourceResolutionNote: "Uploaded source text will be used directly.",
  };
}

function decodeXmlText(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeArxivId(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/arxiv\.org\/abs\//i, "")
    .replace(/^arxiv:/i, "")
    .replace(/\s+/g, "")
    .replace(/[).,;]+$/g, "");
}

function extractArxivIdsFromText(text: string): string[] {
  const ids = new Set<string>();
  const regex = /(?:arXiv:\s*|arxiv\.org\/abs\/)((?:[a-z-]+(?:\.[A-Z]{2})?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?)/gi;
  for (const match of text.matchAll(regex)) {
    if (match[1]) {
      ids.add(normalizeArxivId(match[1]));
    }
  }
  return [...ids];
}

function extractStandaloneArxivInput(text: string): string | null {
  const normalized = text
    .trim()
    .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "")
    .replace(/^arxiv:\s*/i, "")
    .replace(/[).,;]+$/g, "")
    .trim();
  return /^(?:[a-z-]+(?:\.[A-Z]{2})?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?$/i.test(normalized)
    ? normalizeArxivId(normalized)
    : null;
}

function extractSourceArxivIdFromPdfText(text: string): string | null {
  const frontMatter = text
    .slice(0, Math.min(text.length, 22_000))
    .replace(/\n\s*(?:references|bibliography)\b[\s\S]*$/i, "");
  return extractArxivIdsFromText(frontMatter)[0] ?? null;
}

function extractLikelyPdfTitle(text: string, originalName: string): string {
  const lines = normalizeScientificPlainText(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 28);
  const titleLines: string[] = [];
  for (const line of lines) {
    if (/^(?:abstract|introduction|keywords?|pacs|dated:|\(?dated:)/i.test(line)) {
      break;
    }
    if (
      titleLines.length > 0 &&
      /(?:\bSchool\b|\bUniversity\b|\bDepartment\b|\bInstitute\b|\bCollaboration\b|@|,\s*\d|\(\s*Dated|\band\b.+\d)/i.test(line)
    ) {
      break;
    }
    if (!/[A-Za-z]/.test(line) || line.length < 6) {
      continue;
    }
    titleLines.push(line.replace(/\s+/g, " "));
    if (titleLines.join(" ").length >= 180 || titleLines.length >= 4) {
      break;
    }
  }
  const title = titleLines.join(" ").replace(/\s+/g, " ").trim();
  if (title.length >= 12) {
    return title;
  }
  return originalName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
}

function normalizeTitleForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/\\[a-z]+\*?(?:\[[^\]]*\])?(?:\{([^{}]*)\})?/gi, "$1")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleMatchScore(left: string, right: string): number {
  const normalizedLeft = normalizeTitleForMatch(left);
  const normalizedRight = normalizeTitleForMatch(right);
  if (!normalizedLeft || !normalizedRight) {
    return 0;
  }
  if (normalizedLeft === normalizedRight) {
    return 1;
  }
  const leftTokens = new Set(normalizedLeft.split(" ").filter((token) => token.length > 2));
  const rightTokens = new Set(normalizedRight.split(" ").filter((token) => token.length > 2));
  const overlap = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const union = new Set([...leftTokens, ...rightTokens]).size || 1;
  const containment = Math.max(
    overlap / Math.max(1, leftTokens.size),
    overlap / Math.max(1, rightTokens.size),
  );
  const jaccard = overlap / union;
  const substringBonus =
    normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft) ? 0.18 : 0;
  return Math.min(1, jaccard * 0.65 + containment * 0.35 + substringBonus);
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "AutoPhysicist/0.1 (source-resolution; contact: local-user)",
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function arxivRetryDelayMs(retryAfter: string | null, attempt: number): number {
  const headerSeconds = retryAfter ? Number(retryAfter.trim()) : NaN;
  if (Number.isFinite(headerSeconds) && headerSeconds > 0) {
    return Math.min(headerSeconds * 1000, 30_000);
  }
  return Math.min(2_000 * 2 ** (attempt - 1), 20_000);
}

// arXiv's e-print endpoint rate-limits automated requests with HTTP 429. A single failure must NOT be
// treated as "no TeX source exists" — retry 429/5xx and transient network errors with backoff that
// respects Retry-After, so a rate-limited source download recovers instead of silently falling back to
// the PDF. A non-retryable status (e.g. 404 = genuinely no source) is returned immediately.
async function fetchArxivEprintWithRetry(url: string, timeoutMs: number, maxAttempts = 4): Promise<Response | null> {
  let lastResponse: Response | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetchWithTimeout(url, timeoutMs);
    } catch {
      if (attempt >= maxAttempts) {
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, arxivRetryDelayMs(null, attempt)));
      continue;
    }
    if (response.ok) {
      return response;
    }
    lastResponse = response;
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt >= maxAttempts) {
      return response;
    }
    await new Promise((resolve) => setTimeout(resolve, arxivRetryDelayMs(response.headers.get("retry-after"), attempt)));
  }
  return lastResponse;
}

async function lookupArxivIdByTitle(title: string): Promise<string | null> {
  const compactTitle = title.replace(/["]/g, " ").replace(/\s+/g, " ").trim();
  if (compactTitle.length < 12) {
    return null;
  }
  const query = `ti:"${compactTitle}"`;
  const url = `${ARXIV_API_URL}?search_query=${encodeURIComponent(query)}&start=0&max_results=5`;
  const response = await fetchWithTimeout(url, ARXIV_SOURCE_TIMEOUT_MS);
  if (!response.ok) {
    return null;
  }
  const xml = await response.text();
  let best: { id: string; score: number } | null = null;
  for (const entryMatch of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const entry = entryMatch[1] ?? "";
    const id = normalizeArxivId(entry.match(/<id>\s*https?:\/\/arxiv\.org\/abs\/([^<]+)<\/id>/i)?.[1] ?? "");
    const entryTitle = decodeXmlText(entry.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    const score = titleMatchScore(compactTitle, entryTitle);
    if (id && (!best || score > best.score)) {
      best = { id, score };
    }
  }
  return best && best.score >= ARXIV_TITLE_MATCH_THRESHOLD ? best.id : null;
}

function extractMainTexFromArxivSource(buffer: Buffer): {
  text: string;
  fileName: string;
  archiveExtension: string;
  sourceTextFileCount: number;
  sourceCoverageStatus: "complete" | "incomplete";
} | null {
  const bundle = buildSourceBundleFromArchive(buffer);
  if (!bundle) {
    return null;
  }
  const mainFile = bundle.mainFile;
  const mainEntry = mainFile ? bundle.files.find((entry) => entry.path === mainFile) : undefined;
  if (!mainEntry?.content.trim()) {
    return null;
  }
  return {
    text: mainEntry.content,
    fileName: path.posix.basename(mainEntry.path),
    archiveExtension: buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b ? ".tar.gz" : ".src",
    sourceTextFileCount: bundle.files.length,
    sourceCoverageStatus: bundle.coverageStatus,
  };
}

async function downloadArxivTexSource(arxivId: string): Promise<{
  arxivId: string;
  texText: string;
  texFileName: string;
  archiveBuffer: Buffer;
  archiveExtension: string;
  sourceTextFileCount: number;
  sourceCoverageStatus: "complete" | "incomplete";
} | null> {
  const normalizedId = normalizeArxivId(arxivId);
  if (!normalizedId) {
    return null;
  }
  const response = await fetchArxivEprintWithRetry(`${ARXIV_EPRINT_URL}/${encodeURIComponent(normalizedId)}`, ARXIV_SOURCE_TIMEOUT_MS);
  if (!response || !response.ok) {
    return null;
  }
  const archiveBuffer = Buffer.from(await response.arrayBuffer());
  if (archiveBuffer.length < 32) {
    return null;
  }
  const extracted = extractMainTexFromArxivSource(archiveBuffer);
  if (!extracted?.text.trim()) {
    return null;
  }
  return {
    arxivId: normalizedId,
    texText: normalizeScientificPlainText(extracted.text),
    texFileName: extracted.fileName,
    archiveBuffer,
    archiveExtension: extracted.archiveExtension,
    sourceTextFileCount: extracted.sourceTextFileCount,
    sourceCoverageStatus: extracted.sourceCoverageStatus,
  };
}

async function resolvePdfPreferredSource(
  pdfText: string,
  originalName: string,
): Promise<Pick<
  ParsedUploadFile,
  | "text"
  | "sourceTexText"
  | "sourceTexFileName"
  | "sourceArchiveBuffer"
  | "sourceArchiveExtension"
  | "sourceArxivId"
  | "sourceResolution"
  | "sourceResolutionNote"
> | null> {
  const directArxivId = extractSourceArxivIdFromPdfText(pdfText);
  const title = extractLikelyPdfTitle(pdfText, originalName);
  const arxivId = directArxivId ?? (await lookupArxivIdByTitle(title).catch(() => null));
  if (!arxivId) {
    return {
      text: pdfText,
      sourceResolution: "pdf_text",
      sourceResolutionNote: "No high-confidence arXiv source match was found; PDF text is used.",
    };
  }

  const source = await downloadArxivTexSource(arxivId).catch(() => null);
  if (!source) {
    return {
      text: pdfText,
      sourceArxivId: normalizeArxivId(arxivId),
      sourceResolution: "pdf_text",
      sourceResolutionNote: `arXiv:${normalizeArxivId(arxivId)} was identified, but its TeX source could not be downloaded; PDF text is used.`,
    };
  }

  return {
    text: latexSourceToReadableText(source.texText),
    sourceTexText: source.texText,
    sourceTexFileName: source.texFileName,
    sourceArchiveBuffer: source.archiveBuffer,
    sourceArchiveExtension: source.archiveExtension,
    sourceArxivId: source.arxivId,
    sourceResolution: "arxiv_tex",
    sourceResolutionNote: `arXiv:${source.arxivId} source archive resolved ${source.sourceTextFileCount} text file(s); dependency coverage is ${source.sourceCoverageStatus}.`,
  };
}

async function parseUploadedSourceFile(
  buffer: Buffer,
  originalName: string,
  mimeType: string,
): Promise<ParsedUploadFile> {
  const loweredName = originalName.toLowerCase();
  const looksLikePdf = mimeType === "application/pdf" || originalName.toLowerCase().endsWith(".pdf");
  if (looksLikePdf) {
    const parsed = await extractPdfText(buffer);
    const source = await resolvePdfPreferredSource(parsed.text, originalName);
    return { ...parsed, ...(source ?? {}), fileType: "pdf" };
  }

  const delimitedType = inferDelimitedUploadType(originalName, mimeType);
  if (delimitedType) {
    return parseDelimitedUpload(buffer, delimitedType);
  }

  const looksLikeSourceArchive =
    /\.(?:tar|tar\.gz|tgz|src)$/i.test(loweredName) ||
    ["application/gzip", "application/x-gzip", "application/x-tar"].includes(mimeType);
  if (looksLikeSourceArchive) {
    const bundle = buildSourceBundleFromArchive(buffer);
    const mainEntry = bundle?.mainFile
      ? bundle.files.find((entry) => entry.path === bundle.mainFile)
      : undefined;
    if (!bundle || !mainEntry) {
      throw new Error("The uploaded source archive does not contain a readable main TeX document.");
    }
    const archiveExtension = loweredName.endsWith(".tar.gz")
      ? ".tar.gz"
      : loweredName.endsWith(".tgz")
        ? ".tgz"
        : path.extname(loweredName) || ".src";
    return {
      text: latexSourceToReadableText(mainEntry.content),
      pageCount: 0,
      fileType: "source",
      sourceTexText: mainEntry.content,
      sourceTexFileName: path.posix.basename(mainEntry.path),
      sourceArchiveBuffer: buffer,
      sourceArchiveExtension: archiveExtension,
      sourceResolution: "uploaded_source",
      sourceResolutionNote: `Uploaded source archive resolved ${bundle.files.length} text file(s); dependency coverage is ${bundle.coverageStatus}.`,
    };
  }

  if (/\.(tex|ltx|txt)$/i.test(loweredName) || (mimeType.startsWith("text/") && mimeType !== "text/markdown")) {
    return parseTextSourceUpload(buffer, originalName);
  }

  throw new Error("Only PDF, TeX, plain text, arXiv-style source archives, and CSV uploads are supported right now.");
}

async function buildArxivUploadPayload(arxivId: string): Promise<{
  originalName: string;
  mimeType: string;
  buffer: Buffer;
  parsed: ParsedUploadFile;
}> {
  const normalizedId = normalizeArxivId(arxivId);
  const safeId = normalizedId.replace(/[^\w.-]+/g, "_");
  const source = await downloadArxivTexSource(normalizedId).catch(() => null);
  if (source) {
    const buffer = Buffer.from(source.texText, "utf8");
    const readableText = latexSourceToReadableText(source.texText);
    return {
      originalName: `arxiv-${safeId}.tex`,
      mimeType: "text/x-tex",
      buffer,
      parsed: {
        text: readableText,
        pageCount: 0,
        fileType: "source",
        sourceTexText: source.texText,
        sourceTexFileName: source.texFileName,
        sourceArchiveBuffer: source.archiveBuffer,
        sourceArchiveExtension: source.archiveExtension,
        sourceArxivId: source.arxivId,
        sourceResolution: "arxiv_tex",
        sourceResolutionNote: `arXiv:${source.arxivId} source archive resolved ${source.sourceTextFileCount} text file(s); dependency coverage is ${source.sourceCoverageStatus}.`,
      },
    };
  }

  const response = await fetchArxivEprintWithRetry(`https://arxiv.org/pdf/${encodeURIComponent(normalizedId)}`, ARXIV_SOURCE_TIMEOUT_MS);
  if (!response || !response.ok) {
    throw new Error(
      response?.status === 429
        ? `arXiv is rate-limiting downloads right now (HTTP 429), so arXiv:${normalizedId} could not be fetched even after retries. Please wait a few minutes and try again, or upload the paper's PDF/TeX file directly.`
        : `Could not download arXiv:${normalizedId} (HTTP ${response?.status ?? "no response"}). Please try again shortly, or upload the file directly.`,
    );
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  const parsed = await parseUploadedSourceFile(buffer, `arxiv-${safeId}.pdf`, "application/pdf");
  parsed.sourceArxivId ??= normalizedId;
  parsed.sourceResolutionNote ??= `arXiv:${normalizedId} PDF was downloaded and parsed.`;
  return {
    originalName: `arxiv-${safeId}.pdf`,
    mimeType: "application/pdf",
    buffer,
    parsed,
  };
}

function readChairAiModelId(body: unknown): string {
  if (!body || typeof body !== "object") {
    return "";
  }

  const payload = body as Record<string, unknown>;
  const nextValue =
    typeof payload.chairAiModelId === "string"
      ? payload.chairAiModelId
      : typeof payload.chairpersonModelId === "string"
        ? payload.chairpersonModelId
        : "";

  return nextValue.trim();
}

type ManualCanonicalRepairTransport = {
  repairReceipt?: Record<string, unknown>;
  canonicalRepairOperationScope?: string;
};

function readManualCanonicalRepairTransport(body: unknown): ManualCanonicalRepairTransport {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {};
  }

  const payload = body as Record<string, unknown>;
  const repairReceipt =
    payload.repairReceipt &&
    typeof payload.repairReceipt === "object" &&
    !Array.isArray(payload.repairReceipt)
      ? payload.repairReceipt as Record<string, unknown>
      : undefined;
  const canonicalRepairOperationScope =
    typeof payload.canonicalRepairOperationScope === "string"
      ? payload.canonicalRepairOperationScope.trim()
      : "";
  return {
    ...(repairReceipt ? { repairReceipt } : {}),
    ...(canonicalRepairOperationScope ? { canonicalRepairOperationScope } : {}),
  };
}

function readRouteParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return String(value[0] ?? "").trim();
  }

  return String(value ?? "").trim();
}

function resolveWorkflowArtifactPath(
  session: Awaited<ReturnType<StorageService["getSession"]>>,
  kind: WorkflowArtifactKind,
  requestedArtifactFile?: string,
): string | undefined {
  const artifact = session.workflow.exportArtifact;
  const topPlan =
    session.workflow.plans.find((entry) => entry.id === session.workflow.selectedPlanId) ??
    session.workflow.plans.find((entry) => session.workflow.topPlanIds.includes(entry.id)) ??
    [...session.workflow.plans].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  const topDerivation =
    session.workflow.derivations.find((entry) => entry.id === session.workflow.topDerivationId) ??
    [...session.workflow.derivations].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  const topProgram =
    session.workflow.programs.find((entry) => entry.id === session.workflow.topProgramId) ??
    [...session.workflow.programs].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  const resolveFirstExistingProgramPath = (): string | undefined => {
    const declaredPath = topProgram?.files?.find((file) => file.type === "python")?.path ?? topProgram?.files?.[0]?.path;
    const declaredFileName = declaredPath ? path.basename(declaredPath) : "top-program.py";
    const candidates = [
      artifact?.programPath,
      declaredPath,
      session.workflow.programRun?.absoluteCwd ? path.join(session.workflow.programRun.absoluteCwd, declaredFileName) : undefined,
      session.workflow.programRun?.relativeCwd ? path.resolve(session.workflow.programRun.relativeCwd, declaredFileName) : undefined,
      path.resolve("autophysicist-output", session.id, "program", declaredFileName),
      path.resolve("autophysicist-output", session.id, "bounded-program", declaredFileName),
      path.resolve("autophysicist-output", session.id, declaredFileName),
    ]
      .filter((entry): entry is string => Boolean(entry))
      .flatMap((entry) => {
        const resolved = resolveStoredWorkflowArtifactPath(session, entry);
        return resolved ? [resolved] : path.isAbsolute(entry) ? [entry] : [path.resolve(entry)];
      });
    return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
  };
  const looksLikeProgramFigurePath = (value: string): boolean => {
    // Entries reaching this filter come from the program's declared outputs and
    // generated files, which is already a figure contract: a declared PDF counts
    // unless it carries an administrative name. The fig/plot-style name allowlist
    // must not veto declared outputs (it silently 404'd every declared figure whose
    // name lacked a fig/plot token).
    const normalized = value.replace(/\\/g, "/");
    const fileName = path.basename(normalized).toLowerCase();
    if (!/\.pdf$/i.test(fileName)) {
      return false;
    }
    return !/(?:report|review|ledger|contract|summary|manifest|diagnostic_report|calculation_diagnostic_report)/i.test(fileName);
  };
  const resolveFirstExistingProgramFigurePath = (): string | undefined => {
    const workspacePath = session.workspacePath || process.cwd();
    // A specific ?file= request (kind === "figures") scopes resolution to EXACTLY that file,
    // regardless of whether its name looks figure-y -- declared figures like validation_V_vs_L.pdf
    // carry no fig/plot token, and the figures route already established the intent. Mixing in the
    // broad outputs list let a request for a figure the program never produced (it crashed) fall
    // through to the FIRST existing figure, so every missing declared figure was served as a
    // duplicate of the one real figure. Do NOT figure-name-filter a specific request (that would
    // also drop a genuinely-produced figure whose name has no fig/plot token).
    const hasSpecificFigureRequest = Boolean(requestedArtifactFile);
    const declaredFigureOutputs = [
      ...(topProgram?.outputs ?? []),
      ...(session.workflow.programRun?.generatedFiles ?? []),
    ];
    // Prefer a declared-output entry whose basename matches the request: it carries the correct
    // relative path (e.g. figures/foo.pdf) so the file resolves on disk. The bare requested name is
    // only a fallback. The basename gate below still refuses to serve any DIFFERENT figure, so a
    // figure the program never produced returns not-found instead of a duplicate of the real one.
    const outputCandidates = hasSpecificFigureRequest
      ? [
          ...declaredFigureOutputs.filter(
            (entry) => path.basename(entry).toLowerCase() === path.basename(requestedArtifactFile as string).toLowerCase(),
          ),
          requestedArtifactFile as string,
        ]
      : declaredFigureOutputs.filter(looksLikeProgramFigurePath);
    const cwdCandidates = [
      artifact?.programPath ? path.dirname(artifact.programPath) : undefined,
      session.workflow.programRun?.absoluteCwd,
      session.workflow.programRun?.relativeCwd ? path.resolve(session.workflow.programRun.relativeCwd) : undefined,
      path.resolve(workspacePath, "autophysicist-output", session.id, "program"),
      path.resolve(workspacePath, "autophysicist-output", session.id, "bounded-program"),
      path.resolve(workspacePath, "autophysicist-output", session.id, "program-check"),
      path.resolve(workspacePath, "autophysicist-output", session.id),
      path.resolve("autophysicist-output", session.id, "program"),
      path.resolve("autophysicist-output", session.id, "bounded-program"),
      path.resolve("autophysicist-output", session.id, "program-check"),
      path.resolve("autophysicist-output", session.id),
    ].filter((entry): entry is string => Boolean(entry));
    const candidates = outputCandidates
      .flatMap((entry) => {
        if (path.isAbsolute(entry)) {
          return [entry];
        }
        const resolved = resolveStoredWorkflowArtifactPath(session, entry);
        return [
          ...(resolved ? [resolved] : []),
          path.resolve(entry),
          ...cwdCandidates.map((cwd) => path.resolve(cwd, entry)),
          ...cwdCandidates.map((cwd) => path.resolve(cwd, path.basename(entry))),
        ];
      });
    if (hasSpecificFigureRequest) {
      // Fail-distinct: only return a path whose basename matches the requested file. Never
      // substitute a DIFFERENT figure -- that is what produced the misleading identical duplicates
      // in the UI when most declared figures were never generated (the program crashed early).
      const requestedBase = path.basename(requestedArtifactFile as string).toLowerCase();
      return candidates.find(
        (candidate) => existsSync(candidate) && path.basename(candidate).toLowerCase() === requestedBase,
      );
    }
    return (
      candidates.find((candidate) => /(?:^|[\\/])figures?[\\/]/i.test(candidate) && existsSync(candidate)) ??
      candidates.find((candidate) => existsSync(candidate)) ??
      candidates[0]
    );
  };
  let target: string | undefined;
  switch (kind) {
    case "source_file": {
      const sourceDocument =
        session.documents.find((document) => Boolean(document.sourceTexPath)) ??
        session.documents.find((document) => document.fileType === "source" && Boolean(document.filePath)) ??
        session.documents.find((document) => Boolean(document.filePath || document.pdfPath));
      target =
        sourceDocument?.sourceTexPath ??
        sourceDocument?.filePath ??
        sourceDocument?.pdfPath;
      break;
    }
    case "derivation_pdf":
      target = topDerivation?.pdfPath ?? topPlan?.pdfPath;
      break;
    case "derivation_plan_pdf":
      target = topPlan?.pdfPath;
      break;
    case "derivation_execution_pdf":
      target = topDerivation?.pdfPath;
      break;
    case "derivation_review_pdf":
      target = session.workflow.derivationReviewPath;
      break;
    case "derivation_review_json":
      target = session.workflow.derivationReviewJsonPath;
      break;
    case "derivation_addendum_pdf":
      target = session.workflow.derivationAddendumPath;
      break;
    case "derivation_addendum_json":
      target = session.workflow.derivationAddendumJsonPath;
      break;
    case "literature_pdf":
      target = session.workflow.literatureSurveyPdfPath;
      break;
    case "source_digest_pdf":
      target = session.workflow.sourceDigestPdfPath;
      break;
    case "source_manifest_json":
      target = session.workflow.sourceManifestPath;
      break;
    case "source_bibliography_bib":
      target = session.workflow.sourceBibliographyPath;
      break;
    case "source_citation_keys_json":
      target = session.workflow.sourceCitationKeysPath;
      break;
    case "source_formula_ledger_pdf":
      target = session.workflow.sourceFormulaLedgerPath;
      break;
    case "idea_report_pdf":
      target = session.workflow.ideaReportPath;
      break;
    case "novelty_context_check_pdf":
      target = session.workflow.noveltyContextCheckPath;
      break;
    case "research_target_contract_pdf":
      target = session.workflow.researchTargetContractPath;
      break;
    case "claim_evidence_contract_pdf":
      target = session.workflow.claimEvidenceContractPath;
      break;
    case "claim_evidence_contract_json":
      target = session.workflow.claimEvidenceContractJsonPath;
      break;
    case "data_need_check_pdf":
      target = session.workflow.dataNeedCheckPath;
      break;
    case "data_need_check_json":
      target = session.workflow.dataNeedCheckJsonPath;
      break;
    case "data_contract_pdf":
      target = session.workflow.dataContractPath;
      break;
    case "data_contract_json":
      target = session.workflow.dataContractJsonPath;
      break;
    case "data_contract_csv":
      target = session.workflow.dataContractCsvPath;
      break;
    case "data_auto_acquisition_pdf":
      target = session.workflow.dataAutoAcquisitionPath;
      break;
    case "data_auto_acquisition_json":
      target = session.workflow.dataAutoAcquisitionJsonPath;
      break;
    case "data_auto_acquisition_raw_manifest_json":
      target = session.workflow.dataAutoAcquisitionFetchManifestPath;
      break;
    case "data_upload_manifest_json":
      target = session.workflow.dataUploadManifestPath;
      break;
    case "data_intake_validation_pdf":
      target = session.workflow.dataIntakeValidationPath;
      break;
    case "data_intake_validation_json":
      target = session.workflow.dataIntakeValidationJsonPath;
      break;
    case "calculation_need_check_pdf":
      target = session.workflow.calculationNeedCheckPath;
      break;
    case "calculation_need_check_json":
      target = session.workflow.calculationNeedCheckJsonPath;
      break;
    case "program_planning_handoff_pdf":
      target = session.workflow.programPlanningHandoffPath;
      break;
    case "program_planning_handoff_json":
      target = session.workflow.programPlanningHandoffJsonPath;
      break;
    case "program_plan_pdf":
      target = session.workflow.programPlanPath;
      break;
    case "program_plan_json":
      target = session.workflow.programPlanJsonPath;
      break;
    case "program_data_preparation_pdf":
      target = session.workflow.programDataPreparationPath;
      break;
    case "program_data_preparation_json":
      target = session.workflow.programDataPreparationJsonPath;
      break;
    case "program_data_binding_manifest_json":
      target = session.workflow.programDataBindingManifestPath;
      break;
    case "computation_review_pdf":
      target = session.workflow.computationReviewPath;
      break;
    case "computation_review_json":
      target = session.workflow.computationReviewJsonPath;
      break;
    case "evidence_ledger_pdf":
      target = session.workflow.evidenceLedgerPath;
      break;
    case "evidence_ledger_json":
      target = session.workflow.evidenceLedgerJsonPath;
      break;
    case "claim_reconciliation_pdf":
      target = session.workflow.claimReconciliationPath;
      break;
    case "claim_reconciliation_json":
      target = session.workflow.claimReconciliationJsonPath;
      break;
    case "manuscript_draft_pdf":
      target = session.workflow.manuscriptDraftPath;
      break;
    case "manuscript_draft_tex":
      target = session.workflow.manuscriptDraftTexPath;
      break;
    case "manuscript_draft_json":
      target = session.workflow.manuscriptDraftJsonPath;
      break;
    case "manuscript_review_pdf":
      target = session.workflow.manuscriptReviewPath;
      break;
    case "manuscript_review_json":
      target = session.workflow.manuscriptReviewJsonPath;
      break;
    case "journal_fit_review_pdf":
      target = session.workflow.journalFitReviewPath;
      break;
    case "journal_fit_review_json":
      target = session.workflow.journalFitReviewJsonPath;
      break;
    case "final_report_pdf":
      target = session.workflow.finalReportPath;
      break;
    case "final_report_json":
      target = session.workflow.finalReportJsonPath;
      break;
    case "repair_packet_json":
      target = session.workflow.activeRepairPacketPath;
      break;
    case "repair_receipt_json":
      target = session.workflow.activeRepairReceiptPath;
      break;
    case "note":
      target = artifact?.notePath;
      break;
    case "program":
      target = resolveFirstExistingProgramPath();
      break;
    case "figures":
      target = resolveFirstExistingProgramFigurePath();
      break;
    case "tex":
      target = artifact?.texPath;
      break;
    case "bib":
      target = artifact?.bibPath;
      break;
    case "pdf":
      target = artifact?.pdfPath;
      break;
  }

  target = resolveStoredWorkflowArtifactPath(session, target) ?? resolveConventionalWorkflowArtifactPath(session, kind) ?? target;

  return target ? path.resolve(target) : undefined;
}

function createRequestAbortSignal(request: express.Request, response: express.Response): AbortSignal {
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) {
      controller.abort(new Error("The request was stopped by the client."));
    }
  };

  request.once("aborted", abort);
  response.once("close", () => {
    if (!response.writableEnded) {
      abort();
    }
  });
  return controller.signal;
}

function readRequestId(body: unknown): string {
  if (!body || typeof body !== "object") {
    return randomUUID();
  }

  const payload = body as Record<string, unknown>;
  const requestId = typeof payload.requestId === "string" ? payload.requestId.trim() : "";
  return requestId || randomUUID();
}

function readTimeoutSeconds(body: unknown): number {
  if (!body || typeof body !== "object") {
    return DEFAULT_REQUEST_TIMEOUT_SECONDS;
  }

  const payload = body as Record<string, unknown>;
  const rawValue = Number(payload.timeoutSeconds ?? DEFAULT_REQUEST_TIMEOUT_SECONDS);
  if (!Number.isFinite(rawValue) || rawValue <= 0) {
    return DEFAULT_REQUEST_TIMEOUT_SECONDS;
  }

  return Math.max(1, Math.round(rawValue));
}

function inferChairAiModelId(session: ResearchSession, models: ModelConfig[]): string | undefined {
  return (
    session.workflow.generationRun?.chairAiModelId ??
    session.workflow.paperRun?.chairAiModelId ??
    session.workflow.programRun?.chairAiModelId ??
    [...session.messages].reverse().find((message) => message.role === "assistant" && message.modelId)?.modelId ??
    models[0]?.id
  );
}

function shouldScheduleAutoResearchResume(session: ResearchSession): boolean {
  if (!session.autoResearchEnabled) {
    return false;
  }

  const hasBackgroundWorkflowRun =
    session.workflow.programRun?.status === "running" ||
    session.workflow.paperRun?.status === "running" ||
    session.workflow.generationRun?.status === "running";
  const lastAssistantContent =
    [...session.messages].reverse().find((message) => message.role === "assistant")?.content?.trim() ?? "";
  if (
    isAutoResearchInProgressMessage(lastAssistantContent) &&
    autoResearchRuntimeRegistry.get(session.id) &&
    hasBackgroundWorkflowRun &&
    !isStaleAutoResearchSession(session)
  ) {
    return false;
  }

  if (hasBackgroundWorkflowRun) {
    return false;
  }

  if (session.workflow.stage === "topic_input") {
    return canAutoResearchStartFromTopicInput(session);
  }

  return session.workflow.stage !== "final_report";
}

function canAutoResearchStartFromTopicInput(session: ResearchSession): boolean {
  return Boolean(
    session.workflow.topicPrompt.trim() ||
      session.workflow.topicNotes.some((note) => note.trim()) ||
      session.documents.some((document) => document.fileType !== "csv"),
  );
}

function isAutoResearchInProgressMessage(content: string): boolean {
  if (!content) {
    return false;
  }

  return /^###\s+(Literature Survey|Idea Generation|Idea Novelty Check|Plan Generation|Derivation Generation|Data Extraction|Program Generation|Program Revision|Program Validation Running|Paper Drafting|Paper Revision|Paper Check)\b/im.test(
    content,
  );
}

function isOrphanCompletedPaperStage(session: ResearchSession): boolean {
  return Boolean(
    session.autoResearchEnabled &&
      session.workflow.stage === "paper_feedback_choice" &&
      session.workflow.paperRun?.status === "completed" &&
      !session.workflow.paperCheck &&
      !session.workflow.exportGate &&
      !session.workflow.exportArtifact,
  );
}

function isStaleAutoResearchSession(session: ResearchSession): boolean {
  const hasBackgroundWorkflowRun =
    session.workflow.programRun?.status === "running" ||
    session.workflow.paperRun?.status === "running" ||
    session.workflow.generationRun?.status === "running";

  if (autoResearchRuntimeRegistry.isFresh(session.id, AUTO_RESEARCH_STALE_LOCK_MS)) {
    if (hasBackgroundWorkflowRun) {
      return false;
    }

    const updatedAtMs = Date.parse(session.updatedAt || "");
    if (!Number.isFinite(updatedAtMs)) {
      return false;
    }

    return Date.now() - updatedAtMs >= AUTO_RESEARCH_IDLE_LOCK_MS;
  }

  const updatedAtMs = Date.parse(session.updatedAt || "");
  if (!Number.isFinite(updatedAtMs)) {
    return false;
  }

  return Date.now() - updatedAtMs >= AUTO_RESEARCH_STALE_LOCK_MS;
}

function prepareSessionResponse(session: ResearchSession): ResearchSession {
  const lastAssistantContent =
    [...session.messages].reverse().find((message) => message.role === "assistant")?.content?.trim() ?? "";
  const autoResearchHeartbeatAt =
    isAutoResearchInProgressMessage(lastAssistantContent)
      ? autoResearchRuntimeRegistry.getLastHeartbeatAt(session.id)
      : null;
  const responseUpdatedAt =
    autoResearchHeartbeatAt && Number.isFinite(Date.parse(session.updatedAt || ""))
      ? new Date(Math.max(Date.parse(session.updatedAt || ""), autoResearchHeartbeatAt)).toISOString()
      : autoResearchHeartbeatAt
        ? new Date(autoResearchHeartbeatAt).toISOString()
        : session.updatedAt;

  return {
    ...session,
    updatedAt: responseUpdatedAt,
    workflowProjection: projectWorkflowNavigator(
      {
        ...session,
        updatedAt: responseUpdatedAt,
      },
      session.workflowRevision ?? 0,
    ),
    messages: session.messages.slice(-MAX_SESSION_MESSAGES_IN_RESPONSE),
    workflow: {
      ...session.workflow,
      programs: (session.workflow.programs ?? []).map((program) => ({
        ...program,
        code: "",
      })),
      papers: (session.workflow.papers ?? []).map((paper) => ({
        ...paper,
        latex: "",
      })),
    },
    pendingWrites: (session.pendingWrites ?? []).map((proposal) => ({
      ...proposal,
      content: "",
      existingContent: undefined,
    })),
    pendingCommands: (session.pendingCommands ?? []).map((proposal) => ({
      ...proposal,
      stdout: proposal.stdout ? "" : proposal.stdout,
      stderr: proposal.stderr ? "" : proposal.stderr,
    })),
    isolatedRuns: [],
    activity: session.activity.slice(0, 200),
  };
}

function scheduleAutoResearchResume(session: ResearchSession): void {
  if (!shouldScheduleAutoResearchResume(session)) {
    return;
  }

  if (
    autoResearchRuntimeRegistry.get(session.id) &&
    (isOrphanCompletedPaperStage(session) || isStaleAutoResearchSession(session))
  ) {
    autoResearchRuntimeRegistry.release(session.id);
  }

  void autoResearchRuntimeRegistry.runExclusive(session.id, async () => {
    let latestSession = await storage.getSession(session.id).catch(() => session);
    latestSession = await orchestrator.reconcileWorkflowRuntime(latestSession);

    if (
      !latestSession.autoResearchEnabled ||
      (latestSession.workflow.stage === "topic_input" && !canAutoResearchStartFromTopicInput(latestSession)) ||
      latestSession.workflow.stage === "final_report" ||
      latestSession.workflow.programRun?.status === "running" ||
      latestSession.workflow.paperRun?.status === "running" ||
      latestSession.workflow.generationRun?.status === "running"
    ) {
      return latestSession;
    }

    const models = await storage.loadModelsForRuntime();
    if (!models.length) {
      return latestSession;
    }

    const chairAiModelId = inferChairAiModelId(latestSession, models);
    if (!chairAiModelId) {
      return latestSession;
    }

    try {
      latestSession = await orchestrator.resumeWorkflowAutomation(latestSession, models, chairAiModelId);
    } catch (error) {
      console.error("[auto-research] resume failed", {
        sessionId: latestSession.id,
        stage: latestSession.workflow.stage,
        error: error instanceof Error ? error.stack ?? error.message : String(error),
      });
      // Leave the session as-is so the next poll or explicit action can retry.
    }

    return storage.getSession(latestSession.id).catch(() => latestSession);
  }).catch(() => undefined);
}

async function scheduleAutoResearchResumeById(sessionId: string): Promise<void> {
  const existingRun = autoResearchRuntimeRegistry.get(sessionId);
  if (existingRun) {
    return;
  }

  try {
    while (true) {
      const session = await orchestrator.reconcileWorkflowRuntime(await storage.getSession(sessionId));
      if (!session.autoResearchEnabled || session.workflow.stage === "final_report") {
        return;
      }

      const hasBackgroundWorkflowRun =
        session.workflow.generationRun?.status === "running" ||
        session.workflow.programRun?.status === "running" ||
        session.workflow.paperRun?.status === "running";

      if (!hasBackgroundWorkflowRun) {
        scheduleAutoResearchResume(session);
        const startedRun = autoResearchRuntimeRegistry.get(sessionId);
        if (startedRun) {
          await startedRun.catch(() => undefined);
        } else {
          const models = await storage.loadModelsForRuntime();
          if (!models.length) {
            return;
          }

          const chairAiModelId = inferChairAiModelId(session, models);
          if (!chairAiModelId) {
            return;
          }

          try {
            await orchestrator.resumeWorkflowAutomation(session, models, chairAiModelId);
          } catch {
            // Leave the workflow as-is so the next poll or explicit action can retry.
          }
        }
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  } catch {
    // Leave the workflow as-is so the next poll or explicit action can retry.
  }
}

async function explicitlyResumeAutoResearch(sessionId: string): Promise<ResearchSession | null> {
  const currentSession = await storage.getSession(sessionId).catch(() => null);
  if (!currentSession) {
    return null;
  }

  if (autoResearchRuntimeRegistry.get(sessionId) && isStaleAutoResearchSession(currentSession)) {
    autoResearchRuntimeRegistry.release(sessionId);
  }

  const session = await storage.updateAutoResearch(sessionId, true);
  void scheduleAutoResearchResumeById(session.id);
  return session;
}

orchestrator.setAutoResearchResumeScheduler(scheduleAutoResearchResumeById);

function asyncRoute(
  handler: (
    request: express.Request,
    response: express.Response,
    next: express.NextFunction,
  ) => Promise<void>,
): express.RequestHandler {
  return (request, response, next) => {
    void Promise.resolve(handler(request, response, next)).catch(next);
  };
}

app.use(cors({
  origin(origin, callback) {
    callback(null, isAllowedLocalBrowserOrigin(origin));
  },
}));
app.use((request, response, next) => {
  if (!isAllowedLocalBrowserOrigin(request.headers.origin)) {
    response.status(403).send("Cross-origin access is restricted to the local AutoPhysicist UI.");
    return;
  }
  next();
});
// Deny all retired scientific transports, including non-v4 IDs, before request parsing or handlers.
app.use("/api", enforceV4RuntimeApiSurface);
// Bounded v4 source/response transport includes JSON escaping overhead; shared settings retain their original cap.
app.use("/api", createReleaseWriteGuard(BACKEND_RELEASE_CONTRACT.fingerprint));
// lightweight-flow:begin
mountLegacyGuard(app, lightweight);
// lightweight-flow:end
app.use("/api/v4", express.json({ limit: MODEL_CAPACITY_HTTP_JSON_BYTES }));
app.use(express.json({ limit: "3mb" }));
// lightweight-flow:begin
mountLightweight(app, lightweight);
mountLightweightLegacyHistory(app, lightweight, lightweightLegacyReader, { project: id => v4OriginalWorkspace.read(id), session: id => v4Controller.read(id), list: () => v4Controller.list() });
mountLightweightLegacyExports(app, lightweight, lightweightLegacyReader, {
  presentation: ({ rootPath, readSession }) => new V4PresentationService({ rootPath,
    readSession: async id => await readSession(id) as Parameters<typeof projectFinalDelivery>[0] | null,
    compiler: async () => { throw new Error("Historical exports never compile or update saved files."); } }),
  finalDelivery: session => projectFinalDelivery(session as unknown as Parameters<typeof projectFinalDelivery>[0]),
});
// lightweight-flow:end
app.use("/api/v4/workspace/projects", createOriginalWorkspaceRouter(v4OriginalWorkspace, { execution: v4Execution }));
app.use("/api/v4", createV4Router(v4Controller, { sourceLab: true, providedSource: true, manualResearch: true,
  beforeInterrupt: id => v4OriginalWorkspace.cancelScheduling(id),
  presentation: v4RouterPresentation, execution: v4Execution, preparePdfEvidence: preparePdfExternalEvidence,
  workspaceMetadataStore: v4RouterMetadata, authorDefaults: v4AuthorDefaults }));

// Original frontend configuration, without legacy ensureSession or workflow bootstrap.
app.get("/api/v4/workspace/config", asyncRoute(async (_request, response) => {
  const [models, settings, runtime] = await Promise.all([
    storage.readModelsForDisplay(), storage.loadSettings(), storage.getRuntimeInfo(),
  ]);
  response.setHeader("Cache-Control", "no-store");
  response.json({ models, settings, runtime, timeoutPolicy: workflowTimeoutConfig, workspaceProjects: true,
    releaseContract: BACKEND_RELEASE_CONTRACT, ...lightweightConfig });
}));

app.get("/api/bootstrap", asyncRoute(async (_request, response) => {
  await storage.ensureSession();
  const [models, settings, sessions, runtime] = await Promise.all([
    storage.loadModels(),
    storage.loadSettings(),
    storage.listSessions(),
    storage.getRuntimeInfo(),
  ]);
  response.json({ models, settings, sessions, runtime, timeoutPolicy: workflowTimeoutConfig });
}));

app.get("/api/runtime", asyncRoute(async (request, response) => {
  const refresh = String(request.query.refresh ?? "") === "1";
  response.json(await storage.getRuntimeInfo(refresh));
}));

app.post("/api/requests/:id/extend", asyncRoute(async (request, response) => {
  const requestId = readRouteParam(request.params.id);
  const additionalSeconds = Number(request.body?.additionalSeconds ?? 0);
  if (!Number.isFinite(additionalSeconds) || additionalSeconds <= 0) {
    response.status(400).send("additionalSeconds must be a positive number.");
    return;
  }

  const snapshot = requestRuntimeRegistry.extend(requestId, secondsToRuntimeMilliseconds(additionalSeconds));
  if (!snapshot) {
    response.status(404).send("Active request not found.");
    return;
  }

  response.json({
    requestId: snapshot.requestId,
    timeoutSeconds: Math.round(snapshot.totalTimeoutMs / 1000),
    remainingSeconds: Math.max(0, Math.ceil(snapshot.remainingMs / 1000)),
  });
}));

app.post("/api/requests/:id/stop", asyncRoute(async (request, response) => {
  const requestId = readRouteParam(request.params.id);
  const stopped = requestRuntimeRegistry.abort(requestId, "The request was stopped by the user.");
  response.json({ requestId, stopped });
}));

app.get("/api/models", asyncRoute(async (_request, response) => {
  response.json(await storage.loadModels());
}));

app.post("/api/models", asyncRoute(async (request, response) => {
  const payload = Array.isArray(request.body?.models) ? request.body.models : null;
  if (!payload) {
    response.status(400).send("models array is required.");
    return;
  }

  if (payload.length > 5) {
    response.status(400).send("Model Registry supports up to 5 models.");
    return;
  }

  const invalid = payload.find(
    (entry: unknown) =>
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as Record<string, unknown>).id !== "string" ||
      typeof (entry as Record<string, unknown>).label !== "string" ||
      typeof (entry as Record<string, unknown>).provider !== "string" ||
      typeof (entry as Record<string, unknown>).model !== "string" ||
      typeof (entry as Record<string, unknown>).baseUrl !== "string",
  );

  if (invalid) {
    response.status(400).send("each model must include id, label, provider, model, and baseUrl.");
    return;
  }

  const invalidProvider = payload.find((entry: ModelConfig) => !VALID_MODEL_PROVIDERS.has(entry.provider));
  if (invalidProvider) {
    response.status(400).send("provider must be one of: openai-compatible, ollama.");
    return;
  }

  response.json(await storage.saveModels(payload));
}));

app.post("/api/models/fetch", asyncRoute(async (request, response) => {
  const baseUrl = String(request.body?.baseUrl ?? "").trim();
  const apiKey = typeof request.body?.apiKey === "string" ? request.body.apiKey.trim() : "";
  const apiKeyEnv = typeof request.body?.apiKeyEnv === "string" ? request.body.apiKeyEnv.trim() : "";
  const existingModelId = typeof request.body?.existingModelId === "string" ? request.body.existingModelId.trim() : "";
  const allowStoredApiKey = request.body?.allowStoredApiKey !== false;

  if (!baseUrl) {
    response.status(400).send("baseUrl is required.");
    return;
  }

  const existingModel = existingModelId
    ? (await storage.loadModelsForRuntime()).find((model) => model.id === existingModelId)
    : undefined;
  const credentials = resolveModelCatalogCredentials({ baseUrl, apiKey, apiKeyEnv, existingModel, allowStoredApiKey });
  const models = await fetchOpenAICompatibleModelCatalog({
    baseUrl,
    ...credentials,
  });
  response.json(models);
}));

app.post("/api/models/scan-local", asyncRoute(async (request, response) => {
  const baseUrl = String(request.body?.baseUrl ?? "").trim();
  if (!baseUrl) {
    response.status(400).send("baseUrl is required.");
    return;
  }

  response.json(await scanOllamaModelCatalog(baseUrl));
}));

app.get("/api/sessions", asyncRoute(async (_request, response) => {
  response.json(await storage.listSessions());
}));

app.post("/api/sessions", asyncRoute(async (request, response) => {
  const title = typeof request.body?.title === "string" ? request.body.title : undefined;
  const chairAiModelId = readChairAiModelId(request.body) || undefined;
  response.json(await storage.createSession(title, chairAiModelId));
}));

// Deleting a session while one of its background runs is still alive lets that run's
// next storage.getSession() reject with ENOENT on a fire-and-forget promise, which
// used to crash the whole server process. Always stop every background run (and drop
// the auto-research lock) BEFORE removing the session files.
async function stopSessionBackgroundRunsBeforeDelete(sessionId: string): Promise<void> {
  autoResearchRuntimeRegistry.release(sessionId);
  const session = await storage.getSession(sessionId).catch(() => null);
  if (!session) {
    return;
  }
  const stops = [
    () => orchestrator.stopWorkflowGenerationRun(session),
    () => orchestrator.stopWorkflowProgramRun(session),
    () => orchestrator.stopWorkflowPaperRun(session),
  ];
  for (const stop of stops) {
    try {
      await stop();
    } catch {
      // A failed stop must never block deletion; the global rejection guard and the
      // background runs' own missing-session tolerance cover the remainder.
    }
  }
}

app.delete("/api/sessions", asyncRoute(async (_request, response) => {
  const sessions = await storage.listSessions();
  for (const session of sessions) {
    await stopSessionBackgroundRunsBeforeDelete(session.id);
  }
  const deleted = await storage.deleteAllSessions();
  const session = await storage.createSession();
  response.json({ ok: true, deleted, session: prepareSessionResponse(session) });
}));

// Every id-bearing session route shares one HTTP boundary before it can reach
// storage, runtime registries, upload handling, or destructive operations.
app.use("/api/sessions/:id", enforceSafeSessionId);
app.use("/api/sessions/:id", rejectV4LegacySessionRequest);

app.use("/api/sessions", createSessionAccessRouter({
  getSession: (sessionId) => storage.readSession(sessionId).catch(() => null),
  resumeAutoResearch: explicitlyResumeAutoResearch,
  prepareSessionResponse,
}));

app.post("/api/sessions/:id/workflow/program-run/extend", asyncRoute(async (request, response) => {
  const additionalSeconds = Number(request.body?.additionalSeconds ?? 0);
  if (!Number.isFinite(additionalSeconds) || additionalSeconds <= 0) {
    response.status(400).send("additionalSeconds must be a positive number.");
    return;
  }

  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(await orchestrator.extendWorkflowProgramRun(session, additionalSeconds));
}));

app.post("/api/sessions/:id/workflow/generation-run/extend", asyncRoute(async (request, response) => {
  const additionalSeconds = Number(request.body?.additionalSeconds ?? 0);
  if (!Number.isFinite(additionalSeconds) || additionalSeconds <= 0) {
    response.status(400).send("additionalSeconds must be a positive number.");
    return;
  }

  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(await orchestrator.extendWorkflowGenerationRun(session, additionalSeconds));
}));

app.post("/api/sessions/:id/workflow/paper-run/extend", asyncRoute(async (request, response) => {
  const additionalSeconds = Number(request.body?.additionalSeconds ?? 0);
  if (!Number.isFinite(additionalSeconds) || additionalSeconds <= 0) {
    response.status(400).send("additionalSeconds must be a positive number.");
    return;
  }

  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(await orchestrator.extendWorkflowPaperRun(session, additionalSeconds));
}));

app.post("/api/sessions/:id/workflow/program-run/stop", asyncRoute(async (request, response) => {
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(await orchestrator.stopWorkflowProgramRun(session));
}));

app.post("/api/sessions/:id/workflow/paper-run/stop", asyncRoute(async (request, response) => {
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(await orchestrator.stopWorkflowPaperRun(session));
}));

app.post("/api/sessions/:id/workflow/generation-run/stop", asyncRoute(async (request, response) => {
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(await orchestrator.stopWorkflowGenerationRun(session));
}));

app.patch("/api/sessions/:id", asyncRoute(async (request, response) => {
  const title = String(request.body?.title ?? "").trim();
  if (!title) {
    response.status(400).send("title is required.");
    return;
  }

  response.json(await storage.renameSession(readRouteParam(request.params.id), title));
}));

app.put("/api/sessions/:id/authors", asyncRoute(async (request, response) => {
  const authors = Array.isArray(request.body?.authors) ? request.body.authors : null;
  if (!authors) {
    response.status(400).send("authors array is required.");
    return;
  }

  const hasAuthorContent = authors.some((author: unknown) => {
    if (!author || typeof author !== "object") {
      return false;
    }
    const candidate = author as Record<string, unknown>;
    return ["name", "affiliation", "address", "email", "orcid", "fund"].some((field) => {
      const value = candidate[field];
      return typeof value === "string" && value.trim().length > 0;
    });
  });
  if (!hasAuthorContent) {
    response.status(400).send("Refusing to replace author information with an entirely blank form.");
    return;
  }

  response.json(await storage.updateAuthors(readRouteParam(request.params.id), authors));
}));

app.patch("/api/sessions/:id/auto-research", asyncRoute(async (request, response) => {
  if (typeof request.body?.autoResearchEnabled !== "boolean") {
    response.status(400).send("autoResearchEnabled boolean is required.");
    return;
  }

  const sessionId = readRouteParam(request.params.id);
  const enabled = request.body.autoResearchEnabled;

  if (!enabled) {
    autoResearchRuntimeRegistry.release(sessionId);
    const session = await storage.getSession(sessionId);
    response.json(await orchestrator.pauseWorkflowAutomation(session));
    return;
  }

  const session = await explicitlyResumeAutoResearch(sessionId);
  if (!session) {
    response.status(404).json({ error: "Session not found", sessionId });
    return;
  }
  response.json(prepareSessionResponse(session));
}));

app.patch("/api/sessions/:id/external-data-acquisition", asyncRoute(async (request, response) => {
  if (typeof request.body?.externalDataAcquisitionEnabled !== "boolean") {
    response.status(400).send("externalDataAcquisitionEnabled boolean is required.");
    return;
  }

  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.updateExternalDataAcquisitionMode(
      session,
      request.body.externalDataAcquisitionEnabled,
    ),
  );
}));

app.delete("/api/sessions/:id", asyncRoute(async (request, response) => {
  const sessionId = readRouteParam(request.params.id);
  await stopSessionBackgroundRunsBeforeDelete(sessionId);
  await storage.deleteSession(sessionId);
  response.json({ ok: true });
}));

app.post("/api/settings/workspace", asyncRoute(async (request, response) => {
  const workspacePath = String(request.body?.workspacePath ?? "").trim();
  if (!workspacePath) {
    response.status(400).send("workspacePath is required.");
    return;
  }
  const resolvedWorkspacePath = path.resolve(workspacePath);
  await storage.saveSettings({ workspacePath: resolvedWorkspacePath });
  await storage.getRuntimeInfo(true, resolvedWorkspacePath);
  response.json({ workspacePath: resolvedWorkspacePath });
}));

app.post("/api/sessions/:id/messages", asyncRoute(async (request, response) => {
  const content = String(request.body?.content ?? "").trim();
  const modelId = String(request.body?.modelId ?? "").trim();
  if (!content || !modelId) {
    response.status(400).send("content and modelId are required.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const model = models.find((entry) => entry.id === modelId);
  if (!model) {
    response.status(404).send(`Unknown model: ${modelId}`);
    return;
  }

  const requestId = readRequestId(request.body);
  const timeoutSeconds = readTimeoutSeconds(request.body);
  const requestRuntime = requestRuntimeRegistry.start(requestId, secondsToRuntimeMilliseconds(timeoutSeconds));

  let requestReceipt: ClaimedWorkflowRequest | undefined;
  try {
    requestReceipt = await workflowRequestReceiptRegistry.claim({
      sessionId: session.id, requestId, operation: "messages",
      payload: { ...request.body, requestId, content, modelId, timeoutSeconds },
    });
    if (requestReceipt.replayed) {
      response.json(prepareSessionResponse(await storage.readSession(session.id)));
      return;
    }
    const nextSession = await orchestrator.runSingleTurn(session, model, content, requestRuntime.signal);
    await requestReceipt.complete();
    if (!response.headersSent) {
      response.json(nextSession);
    }
  } catch (error) {
    if (error instanceof WorkflowRequestReceiptConflictError) throw error;
    if (requestRuntime.signal.aborted) {
      if (!response.headersSent && !response.writableEnded) {
        try {
          response.json(await storage.getSession(readRouteParam(request.params.id)));
        } catch {
          // The client likely disconnected after stopping; nothing more to send.
        }
      }
      return;
    }
    // Same graceful provider-error checkpoint as the workflow/turn route, so an inline back-half
    // provider failure (e.g. Insufficient Balance) degrades to a stay-at-stage checkpoint instead
    // of a raw HTTP 500. A non-provider error returns null and still rethrows.
    const providerCheckpoint = await orchestrator
      .tryApplyWorkflowProviderErrorCheckpoint(readRouteParam(request.params.id), error)
      .catch(() => null);
    if (providerCheckpoint) {
      await requestReceipt?.complete();
      if (!response.headersSent) {
        response.json(providerCheckpoint);
      }
      return;
    }
    throw error;
  } finally {
    requestRuntimeRegistry.release(requestRuntime);
    // The original failure remains primary; an interrupted durable claim already blocks
    // automatic replay if recording the failed disposition cannot finish.
    await requestReceipt?.fail().catch(() => undefined);
  }
}));

app.post("/api/sessions/:id/documents", upload.single("file"), asyncRoute(async (request, response) => {
  const file = request.file;
  if (!file) {
    response.status(400).send("A source-paper file or a structured dataset is required.");
    return;
  }

  const originalName = String(file.originalname ?? "").trim();
  let parsed: ParsedUploadFile;
  try {
    parsed = await parseUploadedSourceFile(file.buffer, originalName, file.mimetype || "");
  } catch (error) {
    response.status(400).send(error instanceof Error ? error.message : "Unsupported upload.");
    return;
  }

  const sessionId = String(request.params.id);
  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    const fallbackExtension = parsed.fileType === "csv" ? "csv" : parsed.fileType === "source" ? "txt" : "pdf";
    const document = await storage.saveUploadedDocument(session, {
      originalName: originalName || `uploaded.${fallbackExtension}`,
      mimeType:
        file.mimetype ||
        (parsed.fileType === "pdf" ? "application/pdf" : parsed.fileType === "csv" ? "text/csv" : "text/plain"),
      fileType: parsed.fileType,
      buffer: file.buffer,
      extractedText: parsed.text,
      pageCount: parsed.pageCount,
      rowCount: parsed.rowCount,
      columnNames: parsed.columnNames,
      sourceTexText: parsed.sourceTexText,
      sourceTexFileName: parsed.sourceTexFileName,
      sourceArchiveBuffer: parsed.sourceArchiveBuffer,
      sourceArchiveExtension: parsed.sourceArchiveExtension,
      sourceArxivId: parsed.sourceArxivId,
      sourceResolution: parsed.sourceResolution,
      sourceResolutionNote: parsed.sourceResolutionNote,
    });

    session.workflow.documentSummary = "";
    const uploadKind = parsed.fileType === "pdf" ? "PDF" : parsed.fileType === "csv" ? "CSV" : "source file";
    const dataUploadMessage = parsed.fileType === "csv"
      ? await applyCsvDataUploadMiniValidation(session, document)
      : undefined;

    storage.logMessageActivity(session, "tool", `Uploaded ${uploadKind} ${document.name}`, {
      kind: "tool_result",
      toolName: "upload_document",
    });
    const uploadReadyMessage =
      dataUploadMessage ??
      buildSourceUploadReadyMessage(
        uploadKind,
        document.name,
        Boolean(session.autoResearchEnabled),
        document.sourceResolutionNote,
      );
    storage.appendMessage(session, {
      role: "assistant",
      content: uploadReadyMessage,
    });
    storage.logMessageActivity(session, "assistant", uploadReadyMessage);

    return storage.saveSession(session);
  });

  response.json(savedSession);
}));

app.delete("/api/sessions/:id/documents/:documentId", asyncRoute(async (request, response) => {
  const sessionId = String(request.params.id);
  const documentId = String(request.params.documentId);
  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    await storage.deleteUploadedDocument(session, documentId);
    session.workflow.documentSummary = "";
    return storage.saveSession(session);
  });
  response.json(savedSession);
}));

app.post("/api/sessions/:id/workflow/turn", asyncRoute(async (request, response) => {
  const content = String(request.body?.content ?? "").trim();
  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];

  if (!content) {
    response.status(400).send("content is required.");
    return;
  }

  const sessionId = readRouteParam(request.params.id);
  const [loadedSession, models] = await Promise.all([storage.getSession(sessionId), storage.loadModelsForRuntime()]);
  let session = loadedSession;
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  // Explicit internal closure is mechanical. This narrow transport exception
  // never authorizes a scientific rerun; the engine still checks closure eligibility.
  const mechanicalCandidateControl = candidateNoveltyMechanicalControl(session.workflow, content);
  if (!selectedModels.length && !mechanicalCandidateControl) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  const requestId = readRequestId(request.body);
  const timeoutSeconds = readTimeoutSeconds(request.body);
  const requestRuntime = requestRuntimeRegistry.start(requestId, secondsToRuntimeMilliseconds(timeoutSeconds));

  let requestReceipt: ClaimedWorkflowRequest | undefined;
  try {
    requestReceipt = await workflowRequestReceiptRegistry.claim({
      sessionId, requestId, operation: "workflow_turn",
      payload: { ...request.body, requestId, content, modelIds, chairAiModelId, timeoutSeconds },
    });
    if (requestReceipt.replayed) {
      response.json(prepareSessionResponse(await storage.readSession(sessionId)));
      return;
    }
    const directArxivId = extractStandaloneArxivInput(content);
    let userMessageAlreadyLogged = false;
    if (
      directArxivId &&
      session.workflow.stage === "topic_input" &&
      !session.documents.some((document) => document.sourceArxivId === directArxivId)
    ) {
      session = await storage.runSessionMutation(sessionId, async () => {
        const latestSession = await storage.getSession(sessionId);
        storage.appendMessage(latestSession, { role: "user", content });
        storage.logMessageActivity(latestSession, "user", content);
        storage.retitleFromFirstUserMessage(latestSession);
        return storage.saveSession(latestSession);
      });
      userMessageAlreadyLogged = true;
      const upload = await buildArxivUploadPayload(directArxivId);
      session = await storage.runSessionMutation(sessionId, async () => {
        const latestSession = await storage.getSession(sessionId);
        if (latestSession.documents.some((document) => document.sourceArxivId === directArxivId)) {
          return latestSession;
        }
        const document = await storage.saveUploadedDocument(latestSession, {
          originalName: upload.originalName,
          mimeType: upload.mimeType,
          fileType: upload.parsed.fileType,
          buffer: upload.buffer,
          extractedText: upload.parsed.text,
          pageCount: upload.parsed.pageCount,
          rowCount: upload.parsed.rowCount,
          columnNames: upload.parsed.columnNames,
          sourceTexText: upload.parsed.sourceTexText,
          sourceTexFileName: upload.parsed.sourceTexFileName,
          sourceArchiveBuffer: upload.parsed.sourceArchiveBuffer,
          sourceArchiveExtension: upload.parsed.sourceArchiveExtension,
          sourceArxivId: upload.parsed.sourceArxivId,
          sourceResolution: upload.parsed.sourceResolution,
          sourceResolutionNote: upload.parsed.sourceResolutionNote,
        });
        latestSession.workflow.documentSummary = "";
        const message = buildSourceUploadReadyMessage(
          document.fileType === "pdf" ? "PDF" : "source file",
          document.name,
          Boolean(latestSession.autoResearchEnabled),
          document.sourceResolutionNote,
        );
        storage.appendMessage(latestSession, {
          role: "assistant",
          content: message,
        });
        storage.logMessageActivity(latestSession, "assistant", message);
        return storage.saveSession(latestSession);
      });
      if (!session.autoResearchEnabled) {
        await requestReceipt.complete();
        if (!requestRuntime.signal.aborted && !response.headersSent) {
          response.json(session);
        }
        return;
      }
    }
    const nextSession = await orchestrator.advanceResearchWorkflow(
      session,
      selectedModels,
      content,
      chairAiModelId,
      requestRuntime.signal,
      { skipUserMessage: userMessageAlreadyLogged },
    );
    await requestReceipt.complete();
    if (!response.headersSent) {
      response.json(nextSession);
    }
  } catch (error) {
    if (error instanceof WorkflowRequestReceiptConflictError) throw error;
    if (requestRuntime.signal.aborted) {
      if (!response.headersSent && !response.writableEnded) {
        try {
          response.json(await storage.getSession(sessionId));
        } catch {
          // The client likely disconnected after stopping; nothing more to send.
        }
      }
      return;
    }
    // A provider error (e.g. Insufficient Balance, transient overload) thrown by an inline
    // back-half workflow stage would otherwise bubble to the global error middleware as a raw
    // HTTP 500. Convert it into a graceful stay-at-stage checkpoint (HTTP 200) instead; a genuine
    // bug (not a recognised provider error) returns null here and still rethrows.
    const providerCheckpoint = await orchestrator
      .tryApplyWorkflowProviderErrorCheckpoint(sessionId, error)
      .catch(() => null);
    if (providerCheckpoint) {
      await requestReceipt?.complete();
      if (!response.headersSent) {
        response.json(providerCheckpoint);
      }
      return;
    }
    throw error;
  } finally {
    requestRuntimeRegistry.release(requestRuntime);
    await requestReceipt?.fail().catch(() => undefined);
  }
}));

app.post("/api/sessions/:id/workflow/manual/source-digest", asyncRoute(async (request, response) => {
  const topicSummary = typeof request.body?.topicSummary === "string" ? request.body.topicSummary.trim() : "";
  if (!topicSummary) {
    response.status(400).send("topicSummary is required.");
    return;
  }

  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const documentSummary = typeof request.body?.documentSummary === "string" ? request.body.documentSummary.trim() : "";
  const sourceDigestLatexBody =
    typeof request.body?.sourceDigestLatexBody === "string" ? request.body.sourceDigestLatexBody : undefined;
  const sourceDigestJson =
    request.body?.sourceDigestJson && typeof request.body.sourceDigestJson === "object" && !Array.isArray(request.body.sourceDigestJson)
      ? request.body.sourceDigestJson as Record<string, unknown>
      : undefined;
  const sourceFormulaLedgerLatex =
    typeof request.body?.sourceFormulaLedgerLatex === "string" ? request.body.sourceFormulaLedgerLatex : undefined;
  const sourceFormulaLedgerJson =
    request.body?.sourceFormulaLedgerJson &&
    typeof request.body.sourceFormulaLedgerJson === "object" &&
    !Array.isArray(request.body.sourceFormulaLedgerJson)
      ? request.body.sourceFormulaLedgerJson as Record<string, unknown>
      : undefined;
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualSourceDigest(session, {
      topicSummary,
      documentSummary,
      sourceDigestLatexBody,
      sourceDigestJson,
      sourceFormulaLedgerLatex,
      sourceFormulaLedgerJson,
      modelId,
      userContent,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/literature-survey", asyncRoute(async (request, response) => {
  const references = Array.isArray(request.body?.references)
    ? (request.body.references as ResearchReference[])
    : [];
  if (!references.length) {
    response.status(400).send("references array is required.");
    return;
  }

  const citationPlan = Array.isArray(request.body?.citationPlan)
    ? (request.body.citationPlan as ResearchCitationPlanEntry[])
    : [];
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const appendRound = request.body?.appendRound === true;
  const artifactJson =
    typeof request.body?.artifactJson === "object" &&
    request.body.artifactJson !== null &&
    !Array.isArray(request.body.artifactJson)
      ? request.body.artifactJson as Record<string, unknown>
      : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualLiteratureSurvey(session, {
      references,
      citationPlan,
      modelId,
      userContent,
      appendRound,
      artifactJson,
      artifactLatex,
      pdfLatex,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/ideas", asyncRoute(async (request, response) => {
  const ideas = Array.isArray(request.body?.ideas)
    ? (request.body.ideas as Array<Partial<ResearchIdea>>)
    : [];
  if (!ideas.length) {
    response.status(400).send("ideas array is required.");
    return;
  }

  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const artifactJson =
    request.body?.artifactJson && typeof request.body.artifactJson === "object" && !Array.isArray(request.body.artifactJson)
      ? (request.body.artifactJson as Record<string, unknown>)
      : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualIdeaGeneration(session, {
      ideas,
      modelId,
      userContent,
      artifactLatex,
      pdfLatex,
      artifactJson,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/idea-check", asyncRoute(async (request, response) => {
  const checks = Array.isArray(request.body?.checks)
    ? (request.body.checks as Array<Record<string, unknown>>)
    : [];
  if (!checks.length) {
    response.status(400).send("checks array is required.");
    return;
  }

  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const artifactJson =
    request.body?.artifactJson && typeof request.body.artifactJson === "object" && !Array.isArray(request.body.artifactJson)
      ? (request.body.artifactJson as Record<string, unknown>)
      : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualIdeaNoveltyCheck(session, {
      checks: checks.map((check) => ({
        ideaId: typeof check.ideaId === "string" ? check.ideaId : undefined,
        title: typeof check.title === "string" ? check.title : undefined,
        pass: typeof check.pass === "boolean" ? check.pass : undefined,
        reason: typeof check.reason === "string" ? check.reason : undefined,
        overlapSummary: typeof check.overlapSummary === "string" ? check.overlapSummary : undefined,
      })),
      modelId,
      userContent,
      artifactLatex,
      pdfLatex,
      artifactJson,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/research-target-contract", asyncRoute(async (request, response) => {
  const ideaId = typeof request.body?.ideaId === "string" ? request.body.ideaId.trim() : undefined;
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const artifactJson =
    request.body?.artifactJson && typeof request.body.artifactJson === "object" && !Array.isArray(request.body.artifactJson)
      ? (request.body.artifactJson as Record<string, unknown>)
      : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualResearchTargetContract(session, {
      ideaId,
      ideaSelectionContract:
        request.body?.ideaSelectionContract &&
        typeof request.body.ideaSelectionContract === "object" &&
        !Array.isArray(request.body.ideaSelectionContract)
          ? request.body.ideaSelectionContract
          : undefined,
      modelId,
      userContent,
      artifactLatex,
      pdfLatex,
      artifactJson,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/claim-evidence-contract", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const contract =
    request.body?.contract && typeof request.body.contract === "object" && !Array.isArray(request.body.contract)
      ? (request.body.contract as Record<string, unknown>)
      : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualClaimEvidenceContract(session, {
      modelId,
      userContent,
      contract,
      pdfLatex: typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined,
      artifactLatex: typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/data-need-check", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifact =
    request.body?.artifact && typeof request.body.artifact === "object" && !Array.isArray(request.body.artifact)
      ? (request.body.artifact as Record<string, unknown>)
      : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualDataNeedCheck(session, {
      modelId,
      userContent,
      artifact,
      pdfLatex: typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined,
      artifactLatex: typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/data-contract", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const contract =
    request.body?.contract && typeof request.body.contract === "object" && !Array.isArray(request.body.contract)
      ? (request.body.contract as Record<string, unknown>)
      : undefined;
  const csvRows = Array.isArray(request.body?.csvRows)
    ? (request.body.csvRows as Array<Record<string, unknown>>)
    : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualDataContract(session, {
      modelId,
      userContent,
      contract,
      csvRows,
      artifactLatex,
      pdfLatex,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/data-intake-validation", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const rawPaths = Array.isArray(request.body?.dataCsvPaths)
    ? request.body.dataCsvPaths
    : typeof request.body?.dataCsvPath === "string"
      ? [request.body.dataCsvPath]
      : [];
  const dataCsvPaths = rawPaths.map((entry: unknown) => String(entry ?? "").trim()).filter(Boolean);
  const artifact =
    request.body?.artifact && typeof request.body.artifact === "object" && !Array.isArray(request.body.artifact)
      ? (request.body.artifact as Record<string, unknown>)
      : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualDataIntakeValidation(session, {
      modelId,
      userContent,
      dataCsvPaths,
      artifact,
      artifactLatex,
      pdfLatex,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-derivation-plan", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedDerivationPlan(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-derivation-execution", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const addendumLatex = typeof request.body?.addendumLatex === "string" ? request.body.addendumLatex : undefined;
  const addendumJson = request.body?.addendumJson;
  const addendumPdfLatex = typeof request.body?.addendumPdfLatex === "string" ? request.body.addendumPdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedDerivationExecution(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      addendumLatex,
      addendumJson,
      addendumPdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/derivation-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualDerivationReview(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/calculation-need-check", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualCalculationNeedCheck(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-programming-plan", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedProgrammingPlan(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-code-generation", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const programCode = typeof request.body?.programCode === "string" ? request.body.programCode : undefined;
  const artifactJson = request.body?.artifactJson;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedCodeGeneration(session, {
      modelId,
      userContent,
      programCode,
      artifactJson,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-program-execution", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const approval =
    request.body?.approval && typeof request.body.approval === "object" && !Array.isArray(request.body.approval)
      ? (request.body.approval as Record<string, unknown>)
      : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedProgramExecution(session, {
      modelId,
      userContent,
      approval,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/computation-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualComputationReview(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/evidence-ledger", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualEvidenceLedger(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/claim-reconciliation", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualClaimReconciliation(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/manuscript-draft", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const reviewIssues = Array.isArray(request.body?.reviewIssues)
    ? request.body.reviewIssues.map((entry: unknown) => String(entry ?? "")).filter(Boolean)
    : undefined;
  const revisionOfReviewId = typeof request.body?.revisionOfReviewId === "string" ? request.body.revisionOfReviewId : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualManuscriptDraft(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      reviewIssues,
      revisionOfReviewId,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/manuscript-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualManuscriptReview(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/journal-fit-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualJournalFitReview(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/export-paper", asyncRoute(async (request, response) => {
  void request;
  response.status(410).json({
    error:
      "Export Paper is a retired compatibility stage. New runs proceed directly from Journal-Fit Review to Final Report.",
    nextEndpoint: "/api/sessions/:id/workflow/manual/final-report",
  });
}));

app.post("/api/sessions/:id/workflow/manual/final-report", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualFinalReport(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactJson,
      pdfLatex,
      authorLabel,
      externalApiCalled,
      ...readManualCanonicalRepairTransport(request.body),
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/user-scoring", asyncRoute(async (request, response) => {
  if (typeof request.body?.participate !== "boolean") {
    response.status(400).send("participate boolean is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.setWorkflowUserScoringPreference(session, request.body.participate, chairAiModelId || undefined),
  );
}));

app.post("/api/sessions/:id/workflow/paper-style", asyncRoute(async (request, response) => {
  const paperStyle = String(request.body?.paperStyle ?? "").trim();
  const validStyles = new Set(["letter", "article", "review", "conference"]);
  if (!validStyles.has(paperStyle)) {
    response.status(400).send("paperStyle must be one of letter, article, review, or conference.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];
  if (!modelIds.length) {
    response.status(400).send("modelIds are required when confirming paper style.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (!selectedModels.length) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  response.json(
    await orchestrator.setWorkflowPaperStyle(
      session,
      selectedModels,
      paperStyle as "letter" | "article" | "review" | "conference",
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/user-scores", asyncRoute(async (request, response) => {
  const scores = Array.isArray(request.body?.scores) ? request.body.scores : null;
  if (!scores) {
    response.status(400).send("scores array is required.");
    return;
  }

  const invalid = scores.find(
    (entry: unknown) =>
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as Record<string, unknown>).ideaId !== "string",
  );
  if (invalid) {
    response.status(400).send("each user score must include an ideaId.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.submitWorkflowUserScores(
      session,
      scores.map((entry: unknown) => {
        const record = entry as Record<string, unknown>;
        return {
          ideaId: String(record.ideaId),
          novelty: Number(record.novelty ?? 0),
          feasibility: Number(record.feasibility ?? 0),
          researchValue: Number(record.researchValue ?? 0),
        };
      }),
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/select-idea", asyncRoute(async (request, response) => {
  const ideaId = String(request.body?.ideaId ?? "").trim();
  if (!ideaId) {
    response.status(400).send("ideaId is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];
  if (!modelIds.length) {
    response.status(400).send("modelIds are required when selecting an idea.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (!selectedModels.length) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  response.json(await orchestrator.selectWorkflowIdea(session, selectedModels, ideaId, chairAiModelId || undefined));
}));

app.post("/api/sessions/:id/workflow/plan-feedback", asyncRoute(async (request, response) => {
  if (typeof request.body?.participate !== "boolean") {
    response.status(400).send("participate boolean is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.setWorkflowPlanFeedbackPreference(session, request.body.participate, chairAiModelId || undefined),
  );
}));

app.post("/api/sessions/:id/workflow/select-plan", asyncRoute(async (request, response) => {
  const planId = String(request.body?.planId ?? "").trim();
  if (!planId) {
    response.status(400).send("planId is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];
  if (!modelIds.length) {
    response.status(400).send("modelIds are required when selecting a plan.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (!selectedModels.length) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  response.json(await orchestrator.selectWorkflowPlan(session, selectedModels, planId, chairAiModelId || undefined));
}));

app.get("/api/sessions/:id/workflow/artifacts/:kind", asyncRoute(async (request, response) => {
  const kind = readRouteParam(request.params.kind);
  if (!["note", "program", "figures", "tex", "bib", "pdf", "source_file", "repair_packet_json", "repair_receipt_json", "source_digest_pdf", "source_manifest_json", "source_bibliography_bib", "source_citation_keys_json", "source_formula_ledger_pdf", "derivation_pdf", "derivation_plan_pdf", "derivation_execution_pdf", "derivation_review_pdf", "derivation_review_json", "derivation_addendum_pdf", "derivation_addendum_json", "literature_pdf", "idea_report_pdf", "novelty_context_check_pdf", "research_target_contract_pdf", "claim_evidence_contract_pdf", "claim_evidence_contract_json", "data_need_check_pdf", "data_need_check_json", "data_contract_pdf", "data_contract_json", "data_contract_csv", "data_auto_acquisition_pdf", "data_auto_acquisition_json", "data_auto_acquisition_raw_manifest_json", "data_upload_manifest_json", "data_intake_validation_pdf", "data_intake_validation_json", "calculation_need_check_pdf", "calculation_need_check_json", "program_planning_handoff_pdf", "program_planning_handoff_json", "program_plan_pdf", "program_plan_json", "program_data_preparation_pdf", "program_data_preparation_json", "program_data_binding_manifest_json", "computation_review_pdf", "computation_review_json", "evidence_ledger_pdf", "evidence_ledger_json", "claim_reconciliation_pdf", "claim_reconciliation_json", "manuscript_draft_pdf", "manuscript_draft_tex", "manuscript_draft_json", "manuscript_review_pdf", "manuscript_review_json", "journal_fit_review_pdf", "journal_fit_review_json", "final_report_pdf", "final_report_json"].includes(kind)) {
    response.status(400).send("Unknown workflow artifact kind.");
    return;
  }

  const sessionId = readRouteParam(request.params.id);
  const session = await storage.getSession(sessionId).catch(() => null);
  if (!session) {
    response.status(404).json({ error: "Session not found", sessionId });
    return;
  }
  const requestedArtifactFile = typeof request.query.file === "string" ? request.query.file : undefined;
  const resolvedPath = resolveWorkflowArtifactPath(session, kind as WorkflowArtifactKind, requestedArtifactFile);
  if (!resolvedPath || !existsSync(resolvedPath)) {
    response.status(404).json({
      error: "Workflow artifact not found",
      kind,
      sessionId,
    });
    return;
  }
  const isAllowedArtifact =
    kind === "source_file"
      ? await isAllowedSessionDocumentRealPath(session, resolvedPath)
      : await isAllowedWorkflowArtifactRealPath(session, resolvedPath);
  if (!isAllowedArtifact) {
    response.status(403).send("Artifact access is restricted to the current session output directory.");
    return;
  }
  const shouldDownload = String(request.query.download ?? "") === "1";
  if (shouldDownload) {
    response.download(resolvedPath);
    return;
  }

  // sendFile alone sets no Content-Disposition, so when the browser cannot preview an artifact inline
  // (e.g. a .tex source) it falls back to the URL's last path segment — the artifact KIND, e.g.
  // "manuscript_draft_tex" — as the saved filename, dropping the real extension. Pin the real basename
  // (e.g. manuscript-draft.tex) so the file keeps its extension and editors recognize it as LaTeX.
  response.setHeader(
    "Content-Disposition",
    `inline; filename="${path.basename(resolvedPath).replace(/["\\]/g, "")}"`,
  );
  response.sendFile(resolvedPath);
}));

app.post("/api/sessions/:id/workflow/derivation-feedback", asyncRoute(async (request, response) => {
  if (typeof request.body?.participate !== "boolean") {
    response.status(400).send("participate boolean is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];
  if (!modelIds.length) {
    response.status(400).send("modelIds are required when continuing derivation review.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (!selectedModels.length) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  response.json(
    await orchestrator.setWorkflowDerivationFeedbackPreference(
      session,
      selectedModels,
      request.body.participate,
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/program-feedback", asyncRoute(async (request, response) => {
  if (typeof request.body?.participate !== "boolean") {
    response.status(400).send("participate boolean is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.setWorkflowProgramFeedbackPreference(
      session,
      request.body.participate,
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/program-scoring", asyncRoute(async (request, response) => {
  if (typeof request.body?.participate !== "boolean") {
    response.status(400).send("participate boolean is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];
  if (!modelIds.length) {
    response.status(400).send("modelIds are required when continuing program scoring.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (!selectedModels.length) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  response.json(
    await orchestrator.setWorkflowProgramScoringPreference(
      session,
      selectedModels,
      request.body.participate,
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/program-scores", asyncRoute(async (request, response) => {
  const scores = Array.isArray(request.body?.scores) ? request.body.scores : null;
  if (!scores) {
    response.status(400).send("scores array is required.");
    return;
  }

  const invalid = scores.find(
    (entry: unknown) =>
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as Record<string, unknown>).programId !== "string",
  );
  if (invalid) {
    response.status(400).send("each program score must include a programId.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];
  if (!modelIds.length) {
    response.status(400).send("modelIds are required when submitting program scores.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (!selectedModels.length) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  response.json(
    await orchestrator.submitWorkflowProgramScores(
      session,
      selectedModels,
      scores.map((entry: unknown) => {
        const record = entry as Record<string, unknown>;
        return {
          programId: String(record.programId),
          correctness: Number(record.correctness ?? 0),
          reproducibility: Number(record.reproducibility ?? 0),
          researchValue: Number(record.researchValue ?? 0),
        };
      }),
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/paper-feedback", asyncRoute(async (request, response) => {
  if (typeof request.body?.participate !== "boolean") {
    response.status(400).send("participate boolean is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.setWorkflowPaperFeedbackPreference(
      session,
      request.body.participate,
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/paper-scoring", asyncRoute(async (request, response) => {
  if (typeof request.body?.participate !== "boolean") {
    response.status(400).send("participate boolean is required.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.setWorkflowPaperScoringPreference(
      session,
      request.body.participate,
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/workflow/paper-scores", asyncRoute(async (request, response) => {
  const scores = Array.isArray(request.body?.scores) ? request.body.scores : null;
  if (!scores) {
    response.status(400).send("scores array is required.");
    return;
  }

  const invalid = scores.find(
    (entry: unknown) =>
      !entry ||
      typeof entry !== "object" ||
      typeof (entry as Record<string, unknown>).paperId !== "string",
  );
  if (invalid) {
    response.status(400).send("each paper score must include a paperId.");
    return;
  }

  const chairAiModelId = readChairAiModelId(request.body);
  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(
    await orchestrator.submitWorkflowPaperScores(
      session,
      scores.map((entry: unknown) => {
        const record = entry as Record<string, unknown>;
        return {
          paperId: String(record.paperId),
          clarity: Number(record.clarity ?? 0),
          completeness: Number(record.completeness ?? 0),
          publishability: Number(record.publishability ?? 0),
        };
      }),
      chairAiModelId || undefined,
    ),
  );
}));

app.post("/api/sessions/:id/isolated-coding", asyncRoute(async (request, response) => {
  const content = String(request.body?.content ?? "").trim();
  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];

  if (!content || modelIds.length < 2) {
    response.status(400).send("content and at least two modelIds are required.");
    return;
  }

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (selectedModels.length < 2) {
    response.status(400).send("Not enough configured models were selected.");
    return;
  }

  const requestId = readRequestId(request.body);
  const timeoutSeconds = readTimeoutSeconds(request.body);
  const requestRuntime = requestRuntimeRegistry.start(requestId, secondsToRuntimeMilliseconds(timeoutSeconds));
  const disconnectSignal = createRequestAbortSignal(request, response);
  const abortOnDisconnect = () => requestRuntime.abort("The request was stopped by the client.");
  disconnectSignal.addEventListener("abort", abortOnDisconnect, { once: true });

  try {
    const nextSession = await orchestrator.runIsolatedCoding(session, selectedModels, content, chairAiModelId, requestRuntime.signal);
    if (!response.headersSent) {
      response.json(nextSession);
    }
  } catch (error) {
    if (requestRuntime.signal.aborted) {
      if (!response.headersSent && !response.writableEnded) {
        try {
          response.json(await storage.getSession(readRouteParam(request.params.id)));
        } catch {
          // The client likely disconnected after stopping; nothing more to send.
        }
      }
      return;
    }
    throw error;
  } finally {
    requestRuntimeRegistry.release(requestRuntime);
  }
}));

app.post("/api/sessions/:id/pending-writes/:proposalId/approve", asyncRoute(async (request, response) => {
  response.json(await storage.approveProposal(readRouteParam(request.params.id), readRouteParam(request.params.proposalId)));
}));

app.post("/api/sessions/:id/pending-writes/:proposalId/reject", asyncRoute(async (request, response) => {
  response.json(await storage.rejectProposal(readRouteParam(request.params.id), readRouteParam(request.params.proposalId)));
}));

app.post("/api/sessions/:id/pending-commands/:proposalId/approve", asyncRoute(async (request, response) => {
  response.json(await storage.approveCommandProposal(readRouteParam(request.params.id), readRouteParam(request.params.proposalId)));
}));

app.post("/api/sessions/:id/pending-commands/:proposalId/reject", asyncRoute(async (request, response) => {
  response.json(await storage.rejectCommandProposal(readRouteParam(request.params.id), readRouteParam(request.params.proposalId)));
}));

app.use(createWorkflowGenerationRunConflictHandler(prepareSessionResponse));
app.use(handleRequestRuntimeConflict);
app.use(handleWorkflowRequestReceiptConflict);

app.use(
  (
    error: Error,
    _request: express.Request,
    response: express.Response,
    _next: express.NextFunction,
  ) => {
    void _next;
    console.error(error.stack ?? error.message);
    response.status(500).send(error.message);
  },
);

const port = Number(process.env.PORT ?? LOCAL_RUNTIME.backendPort);
const startupServer = createStartupServer({ requestListener: app, projectRoot: APP_ROOT, releaseContract: BACKEND_RELEASE_CONTRACT });
const server = startupServer.server;

async function reconcilePersistedWorkflowGenerationRuns(
  trigger: "startup" | "shutdown",
  forceActiveRuntime = false,
): Promise<number> {
  const sessions = await storage.listSessions();
  let reconciledCount = 0;
  for (const session of sessions) {
    try {
      const result = await orchestrator.reconcileOrphanedWorkflowGenerationRun(session.id, {
        trigger,
        forceActiveRuntime,
      });
      if (result.reconciled) {
        reconciledCount += 1;
      }
    } catch (error) {
      // One unreadable or concurrently deleted project must not prevent the server
      // from recovering other sessions or completing a best-effort shutdown drain.
      console.error(`[workflow-generation:${trigger}] failed to reconcile session ${session.id}`, error);
    }
  }
  return reconciledCount;
}

let shutdownPromise: Promise<void> | undefined;

function beginGracefulShutdown(signalName: "SIGTERM" | "SIGINT"): void {
  if (shutdownPromise) {
    return;
  }

  const forcedExitTimer = setTimeout(() => {
    console.error(`[shutdown] ${signalName} drain exceeded 10s; forcing exit.`);
    process.exit(1);
  }, 10_000);
  forcedExitTimer.unref();

  shutdownPromise = (async () => {
    v4OriginalWorkspace.dispose();
    v4Controller.dispose();
    v4Presentation.dispose();
    v4Execution?.dispose();
    // lightweight-flow:begin
    lightweight.dispose();
    // lightweight-flow:end
    const closePromise = server
      ? new Promise<void>((resolve) => {
          server?.close(() => resolve());
        })
      : Promise.resolve();
    const reconciledCount = await reconcilePersistedWorkflowGenerationRuns("shutdown", true);
    if (reconciledCount > 0) {
      console.log(`[shutdown] marked ${reconciledCount} workflow generation run(s) as interrupted.`);
    }
    await closePromise;
  })()
    .catch((error) => {
      console.error(`[shutdown] ${signalName} drain failed`, error);
      process.exitCode = 1;
    })
    .finally(() => {
      clearTimeout(forcedExitTimer);
      process.exit(process.exitCode ?? 0);
    });
}

try {
  await startupServer.start({
    port,
    host: SERVER_HOST,
    initialize: async () => {
      await storage.init();
      // lightweight-flow:begin
      await prepareLightweightLegacyIndex(lightweight, lightweightLegacyReader,
        { expectedSha256: process.env.AP_LW_LEGACY_INDEX_SHA256 });
      await lightweight.service.start();
      await lightweight.service.prepareFirstProject(async () => {
        if ((await readdir(path.join(APP_ROOT, "app-data", "sessions"))).length) return true;
        for (const { key } of lightweightLegacyReader.roots) {
          for (const directory of ["sessions", "projects/records"]) {
            if ((await lightweightLegacyReader.listStorageDirectory(key, directory)).length) return true;
          }
        }
        return false;
      }).catch(error => console.warn("[startup] Could not prepare the initial project. New Project remains available.", error));
      // lightweight-flow:end
      const startupOrphanCount = await reconcilePersistedWorkflowGenerationRuns("startup");
      if (startupOrphanCount > 0) {
        console.log(`[startup] reconciled ${startupOrphanCount} orphaned workflow generation run(s).`);
      }
    },
  });
} catch (error) {
  // Startup failure must terminate; background-work fatal guards are not active yet.
  // The startup helper has already released any listener owned by this process.
  console.error(`[startup] Could not start AutoPhysicist on http://${SERVER_HOST}:${port}`, error);
  process.exit(1);
}

// Last-resort guards apply only after successful startup: a stray rejection on
// a background promise must not take down other sessions' active work. Startup
// exceptions must retain Node's fatal behavior and release the reserved port.
process.on("unhandledRejection", (reason) => {
  console.error("[fatal-guard] Unhandled promise rejection (process kept alive):", reason);
});
process.on("uncaughtException", (error) => {
  console.error("[fatal-guard] Uncaught exception (process kept alive):", error);
});
console.log(`AutoPhysicist server listening on http://${SERVER_HOST}:${port}`);
process.once("SIGTERM", () => beginGracefulShutdown("SIGTERM"));
process.once("SIGINT", () => beginGracefulShutdown("SIGINT"));

// The v4 workspace owns its bounded scheduler. No legacy-session heartbeat is installed.
