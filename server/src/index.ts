import express from "express";
import cors from "cors";
import path from "node:path";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { PDFParse } from "pdf-parse";
import { StorageService } from "./services/storage.js";
import { OrchestratorService } from "./services/orchestrator.js";
import { normalizeScientificPlainText } from "./utils/documentText.js";
import { fetchOpenAICompatibleModelCatalog, scanOllamaModelCatalog } from "./services/modelCatalog.js";
import { RequestRuntimeRegistry } from "./services/requestRuntime.js";
import { ProgramRunRuntimeRegistry } from "./services/programRunRuntime.js";
import { PaperRunRuntimeRegistry } from "./services/paperRunRuntime.js";
import { AutoResearchRuntimeRegistry } from "./services/autoResearchRuntime.js";
import { WorkflowGenerationRunRuntimeRegistry } from "./services/workflowGenerationRunRuntime.js";
import type {
  EarlyFlowRunResult,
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

const app = express();
const storage = new StorageService();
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
const DEFAULT_REQUEST_TIMEOUT_SECONDS = 1_800;
const MAX_SESSION_MESSAGES_IN_RESPONSE = 400;
const AUTO_RESEARCH_STALE_LOCK_MS = 30 * 60 * 1000;
const AUTO_RESEARCH_IDLE_LOCK_MS = 20 * 1000;
const VALID_MODEL_PROVIDERS = new Set<ModelConfig["provider"]>(["openai-compatible", "ollama"]);
const APP_ROOT = path.resolve(process.cwd(), "..");
const DEFAULT_EARLY_FLOW_ROOT = path.join(APP_ROOT, "early-flow");
const EARLY_FLOW_ROOT = path.resolve(process.env.AUTOPHYSICIST_EARLY_FLOW_ROOT ?? DEFAULT_EARLY_FLOW_ROOT);
const EARLY_FLOW_SCRIPT = path.join(EARLY_FLOW_ROOT, "src", "early_api_flow.py");
const EARLY_FLOW_PYTHON = process.env.AUTOPHYSICIST_EARLY_FLOW_PYTHON ?? "python";
const EARLY_FLOW_MODEL = process.env.APV2_EARLY_API_MODEL ?? "moonshot-v1-32k";
const EARLY_FLOW_NOVELTY_MODEL = process.env.APV2_EARLY_NOVELTY_MODEL ?? "moonshot-v1-32k";
const EARLY_FLOW_TIMEOUT_MS = Number(process.env.AUTOPHYSICIST_EARLY_FLOW_TIMEOUT_MS ?? 30 * 60 * 1000);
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
  | "source_digest_pdf"
  | "source_manifest_json"
  | "source_bibliography_bib"
  | "source_citation_keys_json"
  | "source_formula_ledger_pdf"
  | "derivation_pdf"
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
  | "repair_router_pdf"
  | "repair_router_json"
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

type EarlyFlowArtifactLinks = {
  literatureSurveyPdf?: string;
  literatureSurveyMarkdown?: string;
  ideaConfirmationPdf?: string;
  researchTargetContractPdf?: string;
  ideaConfirmationMarkdown?: string;
  researchTargetContractMarkdown?: string;
};

function buildSourceUploadReadyMessage(
  uploadKind: string,
  documentName: string,
  autoResearchEnabled: boolean,
  earlyFlow?: EarlyFlowRunResult,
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

  if (earlyFlow?.status === "passed") {
    const artifactLines = [
      earlyFlow.artifacts.literatureSurveyPdf
        ? `- Literature Survey PDF: ${earlyFlow.artifacts.literatureSurveyPdf}`
        : "",
      earlyFlow.artifacts.ideaConfirmationPdf
        ? `- Idea confirmation PDF: ${earlyFlow.artifacts.ideaConfirmationPdf}`
        : "",
      earlyFlow.artifacts.researchTargetContractPdf
        ? `- Research Target Contract PDF: ${earlyFlow.artifacts.researchTargetContractPdf}`
        : "",
    ].filter(Boolean);

    return [
      "### Research Target Contract Completed",
      `Uploaded ${uploadKind}: ${documentName}.`,
      ...sourceResolutionLines,
      "",
      "Auto Research completed the early skeleton flow through Research Target Contract.",
      "",
      ...artifactLines,
      "",
      "> Next step: review the PDFs, then reply `continue` or `1` to move to the next stage, or reply `rerun` or `2` to rerun the current stage.",
    ].join("\n");
  }

  return [
    "### Source Uploaded",
    `Uploaded ${uploadKind}: ${documentName}.`,
    ...sourceResolutionLines,
    "",
    earlyFlow?.error
      ? `The early skeleton flow did not complete cleanly: ${earlyFlow.error}`
      : "The early skeleton flow did not complete cleanly.",
    "",
    "> Next step: reply `continue` or `1` to retry or continue from the uploaded source, or reply `rerun` or `2` to rerun the current stage.",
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

function dataNeedText(input: ResearchDataNeedItem): string {
  return [
    input.id,
    input.label,
    input.purpose,
    input.expectedFields.join(" "),
    input.sourceCandidates.join(" "),
    input.extractionRoute,
    input.validationCheck,
    input.fallbackIfMissing,
  ].join(" ").toLowerCase();
}

function dataNeedLooksOptionalForUserUpload(input: ResearchDataNeedItem): boolean {
  const primaryText = [
    input.id,
    input.label,
    input.purpose,
    input.status,
    input.expectedFields.join(" "),
    input.sourceCandidates.join(" "),
    input.extractionRoute,
    input.validationCheck,
  ].join(" ").toLowerCase();
  if (input.status === "deferred" || /\b(optional|conditional|context only|if available)\b/i.test(primaryText)) {
    return true;
  }
  return (
    input.status === "requires_user_or_external_data" &&
    /\b(proceed without|omit|keep .*conditional|remain conditional|conditional)\b/i.test(input.fallbackIfMissing)
  );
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
  const findNeed = (pattern: RegExp) => dataNeeds.find((input) => pattern.test(dataNeedText(input)));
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

  const hasColumns = (fields: string[]) => fields.every((field) => columnSet.has(normalizeCsvColumnName(field)));
  const hasAnyColumn = (fields: string[]) => fields.some((field) => columnSet.has(normalizeCsvColumnName(field)));
  const quantityValues = new Set(rows.map((row) => (row.quantity ?? row.name ?? row.parameter ?? "").trim().toLowerCase()).filter(Boolean));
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
    const hasMeasuredValue = hasAnyColumn(["value", "y", "observable", "model_value", "reference_value", "rho", "chi_2_b", "c_s_2"]);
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

  if (
    /cornell|baseline/i.test(fileName) ||
    (hasColumns(["quantity", "value", "unit"]) && ["a", "b", "c", "epsilon", "r0", "r1"].some((entry) => quantityValues.has(entry)))
  ) {
    const input = findNeed(/cornell|baseline/);
    const requiredFields = ["quantity", "value", "unit"];
    const expectedQuantities = ["A", "B", "C", "epsilon", "r0", "r1"];
    const presentQuantities = expectedQuantities.filter((entry) => quantityValues.has(entry.toLowerCase()));
    const missingQuantities = expectedQuantities.filter((entry) => !quantityValues.has(entry.toLowerCase()));
    const warnings = [
      ...(!hasColumns(requiredFields) ? [`Missing required CSV columns: ${requiredFields.filter((field) => !columnSet.has(field)).join(", ")}.`] : []),
      ...(missingQuantities.length ? [`Missing baseline quantity rows: ${missingQuantities.join(", ")}.`] : []),
    ];
    return makeMatch(
      input,
      warnings.length ? "needs_revision" : "accepted",
      requiredFields,
      warnings,
      presentQuantities.length
        ? [`Recognized baseline quantity rows: ${presentQuantities.join(", ")}.`]
        : ["Matched as a baseline-parameter CSV from filename and columns."],
    );
  }

  if (
    /curve|digit|sample|series/i.test(fileName) ||
    (columnSet.has("l_fm") && hasAnyColumn(["value", "y", "observable", "model_value", "reference_value"]))
  ) {
    const input =
      dataNeeds.find((entry) => /(?:potential\s+curve|curve\s+sample)/i.test(`${entry.label} ${entry.purpose}`)) ??
      findNeed(/potential curve|curve samples|digit/);
    const requiredFields = ["L_fm"];
    const valueColumns = ["value", "y", "observable", "model_value", "reference_value"];
    const warnings = [
      ...(!hasColumns(requiredFields) ? ["Missing required curve coordinate column: L_fm."] : []),
      ...(!hasAnyColumn(valueColumns) ? ["Missing at least one curve value column, such as value, y, observable, model_value, or reference_value."] : []),
    ];
    return makeMatch(
      input,
      warnings.length ? "needs_revision" : "accepted",
      [...requiredFields, ...valueColumns],
      warnings,
      ["Matched as a curve-sample CSV. Semantic acceptance still belongs to the API/Data Intake Validation stage."],
    );
  }

  if (
    /source|parameter|equation|normalization|model|benchmark/i.test(fileName) ||
    hasColumns(["parameter_group", "name", "value", "unit"]) ||
    (hasColumns(["name", "value", "unit"]) && hasAnyColumn(["source_location", "notes"]))
  ) {
    const input = findNeed(/parameter|equation|surrogate|normalization|baseline|model|benchmark/);
    const requiredFields = hasColumns(["parameter_group", "name", "value", "unit"])
      ? ["parameter_group", "name", "value", "unit"]
      : ["name", "value", "unit"];
    const warnings = !hasColumns(requiredFields)
      ? [`Missing required parameter columns: ${requiredFields.filter((field) => !columnSet.has(normalizeCsvColumnName(field))).join(", ")}.`]
      : [];
    return makeMatch(
      input,
      warnings.length ? "needs_revision" : "accepted_with_warnings",
      requiredFields,
      warnings,
      [
        "Matched as a source-parameter or model-input CSV. Semantic acceptance still belongs to the API/Data Intake Validation stage.",
      ],
    );
  }

  return makeMatch(undefined, "unmapped", [], ["Could not map this CSV to an existing Data-Need item."], [
    "Upload kept as a data file; the API can still inspect it in a later turn.",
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
  const match = classifyDataNeedForCsvUpload(dataNeeds, document, document.columnNames ?? [], rows);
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
  const acceptedDataNeedIds = Array.from(
    new Set(
      uploads
        .filter((upload) => upload.matchedDataNeedId && ["accepted", "accepted_with_warnings"].includes(upload.status))
        .map((upload) => upload.matchedDataNeedId as string),
    ),
  );
  const missingRequired = dataNeeds
    .filter((input) => input.status === "missing" || input.status === "requires_user_or_external_data")
    .filter((input) => !dataNeedLooksOptionalForUserUpload(input))
    .filter((input) => !acceptedDataNeedIds.includes(input.id))
    .map((input) => `${input.id}: ${input.label}`);
  const missingOptional = dataNeeds
    .filter((input) => ["requires_user_or_external_data", "deferred"].includes(input.status))
    .filter((input) => dataNeedLooksOptionalForUserUpload(input))
    .filter((input) => !acceptedDataNeedIds.includes(input.id))
    .map((input) => `${input.id}: ${input.label}`);
  const readyForNextStage = missingRequired.length === 0 && match.status !== "needs_revision" && match.status !== "unmapped";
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
    summary: readyForNextStage
      ? "CSV upload was mapped to a data need and no required user-provided CSV is blocking the next stage."
      : "CSV upload needs revision or could not yet satisfy all required user-provided data needs.",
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
  const missingRequiredLines = missingRequired.length ? missingRequired.map((item) => `- ${item}`) : ["- None"];
  const missingOptionalLines = missingOptional.length ? missingOptional.map((item) => `- ${item}`) : ["- None"];
  const warningLines = match.warnings.length ? match.warnings.map((item) => `- ${item}`) : ["- None"];

  return [
    "### CSV Data Intake Mini-Check Completed",
    `Uploaded CSV: ${document.name}`,
    `Matched data need: ${matchedLine}`,
    `Status: ${match.status}`,
    `Rows checked: ${match.rowCount}`,
    "",
    "Warnings:",
    ...warningLines,
    "",
    "Still missing required user-provided CSV data:",
    ...missingRequiredLines,
    "",
    "Optional or conditional data still missing:",
    ...missingOptionalLines,
    "",
    `Data Upload Manifest: ${manifestPath}`,
    "",
    readyForNextStage
      ? "> Next step: upload another CSV if you want to support optional claims, or reply `continue` / `1` to enter Data Contract or Data Intake Validation."
      : "> Next step: revise this CSV or upload another file that matches the missing data need. You can also ask the API to inspect an unmapped CSV.",
  ].join("\n");
}

function sanitizeUploadName(originalName: string): string {
  const fallback = "source.tex";
  const normalized = path.basename(originalName || fallback).replace(/[^\w.-]+/g, "_");
  return normalized || fallback;
}

function createEarlyFlowRunId(originalName: string): string {
  const stem = sanitizeUploadName(originalName).replace(/\.[^.]+$/, "") || "source";
  const compactStem = stem.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "source";
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  return `web_${stamp}_${compactStem}_${randomUUID().slice(0, 8)}`;
}

function resolveEarlyFlowRunDir(runId: string): string {
  if (!/^[a-zA-Z0-9_.-]+$/.test(runId)) {
    throw new Error("Invalid early-flow run id.");
  }
  const resolved = path.resolve(EARLY_FLOW_ROOT, "runs", runId);
  const runsRoot = path.resolve(EARLY_FLOW_ROOT, "runs");
  if (!resolved.startsWith(`${runsRoot}${path.sep}`)) {
    throw new Error("Invalid early-flow run path.");
  }
  return resolved;
}

function earlyFlowArtifactPath(runId: string, kind: string): string {
  const runDir = resolveEarlyFlowRunDir(runId);
  const knownArtifacts: Record<string, string> = {
    literature_survey_pdf: path.join(runDir, "stages", "literature_survey", "literature_survey.pdf"),
    literature_survey_md: path.join(runDir, "stages", "literature_survey", "literature_survey.tex"),
    literature_survey_tex: path.join(runDir, "stages", "literature_survey", "literature_survey.tex"),
    idea_confirmation_pdf: path.join(runDir, "stages", "novelty_context_check", "idea_confirmation.pdf"),
    idea_confirmation_md: path.join(runDir, "stages", "novelty_context_check", "idea_confirmation.tex"),
    idea_confirmation_tex: path.join(runDir, "stages", "novelty_context_check", "idea_confirmation.tex"),
    research_target_contract_pdf: path.join(runDir, "stages", "research_target_contract", "research_target_contract.pdf"),
    research_target_contract_md: path.join(runDir, "stages", "research_target_contract", "research_target_contract.tex"),
    research_target_contract_tex: path.join(runDir, "stages", "research_target_contract", "research_target_contract.tex"),
    state: path.join(runDir, "state.json"),
  };
  const target = knownArtifacts[kind];
  if (!target) {
    throw new Error("Unknown early-flow artifact kind.");
  }
  return target;
}

function readEarlyFlowArtifactLinks(runId: string): EarlyFlowArtifactLinks {
  return {
    literatureSurveyPdf: `/api/early-flow/runs/${encodeURIComponent(runId)}/artifacts/literature_survey_pdf`,
    literatureSurveyMarkdown: `/api/early-flow/runs/${encodeURIComponent(runId)}/artifacts/literature_survey_md`,
    ideaConfirmationPdf: `/api/early-flow/runs/${encodeURIComponent(runId)}/artifacts/idea_confirmation_pdf`,
    researchTargetContractPdf: `/api/early-flow/runs/${encodeURIComponent(runId)}/artifacts/research_target_contract_pdf`,
    ideaConfirmationMarkdown: `/api/early-flow/runs/${encodeURIComponent(runId)}/artifacts/idea_confirmation_md`,
    researchTargetContractMarkdown: `/api/early-flow/runs/${encodeURIComponent(runId)}/artifacts/research_target_contract_md`,
  };
}

async function runEarlyFlowPython(sourcePath: string, runId: string): Promise<{ stdout: string; stderr: string }> {
  const args = [
    EARLY_FLOW_SCRIPT,
    "--source-file",
    sourcePath,
    "--run-id",
    runId,
    "--model",
    EARLY_FLOW_MODEL,
    "--novelty-model",
    EARLY_FLOW_NOVELTY_MODEL,
  ];

  return await new Promise((resolve, reject) => {
    const child = spawn(EARLY_FLOW_PYTHON, args, {
      cwd: EARLY_FLOW_ROOT,
      env: process.env,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Early-flow run timed out after ${Math.round(EARLY_FLOW_TIMEOUT_MS / 1000)} seconds.`));
    }, EARLY_FLOW_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(`Early-flow Python exited with code ${code}.\n${stderr || stdout}`));
    });
  });
}

async function readEarlyFlowResult(
  runId: string,
  sourcePath: string,
  stdout = "",
  stderr = "",
): Promise<EarlyFlowRunResult> {
  const runDir = resolveEarlyFlowRunDir(runId);
  const stateRaw = await readFile(path.join(runDir, "state.json"), "utf8");
  const state = JSON.parse(stateRaw) as {
    stageStatuses?: Record<string, string>;
    currentStage?: string;
    updatedAt?: string;
  };

  return {
    runId,
    runDirectory: runDir,
    sourcePath,
    status: "passed",
    currentStage: state.currentStage,
    updatedAt: state.updatedAt,
    stageStatuses: state.stageStatuses ?? {},
    artifacts: readEarlyFlowArtifactLinks(runId),
    stdout,
    stderr,
  };
}

async function runEarlyFlowForUploadedSource(sourcePath: string, originalName: string): Promise<EarlyFlowRunResult> {
  const runId = createEarlyFlowRunId(originalName);
  const runDir = resolveEarlyFlowRunDir(runId);
  try {
    const { stdout, stderr } = await runEarlyFlowPython(sourcePath, runId);
    return await readEarlyFlowResult(runId, sourcePath, stdout, stderr);
  } catch (error) {
    return {
      runId,
      runDirectory: runDir,
      sourcePath,
      status: "failed",
      currentStage: "failed",
      stageStatuses: {},
      artifacts: {},
      error: error instanceof Error ? error.message : "Early skeleton flow failed.",
    };
  }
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

function isGzipBuffer(buffer: Buffer): boolean {
  return buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
}

function isTarBuffer(buffer: Buffer): boolean {
  if (buffer.length < 512) {
    return false;
  }
  if (buffer.slice(257, 262).toString("ascii") === "ustar") {
    return true;
  }
  const name = readTarString(buffer, 0, 100);
  const sizeRaw = buffer.slice(124, 136).toString("ascii");
  return Boolean(name) && /^[\x20-\x7e]+$/.test(name) && /^[0-7\0 ]+$/.test(sizeRaw);
}

function readTarString(buffer: Buffer, start: number, length: number): string {
  const slice = buffer.slice(start, start + length);
  const end = slice.indexOf(0);
  return slice.slice(0, end >= 0 ? end : slice.length).toString("utf8").trim();
}

function readTarOctal(buffer: Buffer, start: number, length: number): number {
  const raw = readTarString(buffer, start, length).replace(/[^0-7]/g, "");
  return raw ? Number.parseInt(raw, 8) : 0;
}

function extractTexEntriesFromTar(buffer: Buffer): Array<{ name: string; text: string }> {
  const entries: Array<{ name: string; text: string }> = [];
  for (let offset = 0; offset + 512 <= buffer.length;) {
    const name = readTarString(buffer, offset, 100);
    if (!name) {
      break;
    }
    const size = readTarOctal(buffer, offset + 124, 12);
    const typeFlag = readTarString(buffer, offset + 156, 1);
    const prefix = readTarString(buffer, offset + 345, 155);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const contentStart = offset + 512;
    const contentEnd = Math.min(contentStart + size, buffer.length);
    if ((typeFlag === "" || typeFlag === "0") && /\.tex$/i.test(fullName)) {
      entries.push({
        name: fullName,
        text: buffer.slice(contentStart, contentEnd).toString("utf8"),
      });
    }
    offset = contentStart + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function chooseMainTexEntry(entries: Array<{ name: string; text: string }>): { name: string; text: string } | null {
  let best: { name: string; text: string; score: number } | null = null;
  for (const entry of entries) {
    const lowerName = entry.name.toLowerCase();
    const text = entry.text;
    let score = Math.min(60, text.length / 1200);
    if (/\\documentclass\b/.test(text)) score += 120;
    if (/\\begin\{document\}/.test(text)) score += 90;
    if (/\\title\b/.test(text)) score += 20;
    if (/\\bibliography\b|\\begin\{thebibliography\}/.test(text)) score += 10;
    if (/supp|appendix|response|reply|cover|revise|diff/.test(lowerName)) score -= 45;
    if (!best || score > best.score) {
      best = { ...entry, score };
    }
  }
  return best ? { name: best.name, text: best.text } : null;
}

function extractMainTexFromArxivSource(buffer: Buffer): { text: string; fileName: string; archiveExtension: string } | null {
  const candidates: Array<{ buffer: Buffer; archiveExtension: string }> = [{ buffer, archiveExtension: ".src" }];
  if (isGzipBuffer(buffer)) {
    try {
      candidates.unshift({ buffer: gunzipSync(buffer), archiveExtension: ".tar.gz" });
    } catch {
      // Keep the raw candidate below.
    }
  }

  for (const candidate of candidates) {
    if (isTarBuffer(candidate.buffer)) {
      const entry = chooseMainTexEntry(extractTexEntriesFromTar(candidate.buffer));
      if (entry) {
        return { text: entry.text, fileName: path.basename(entry.name), archiveExtension: candidate.archiveExtension };
      }
    }

    const text = candidate.buffer.toString("utf8");
    if (/\\documentclass\b|\\begin\{document\}/.test(text)) {
      return { text, fileName: "source.tex", archiveExtension: candidate.archiveExtension };
    }
  }

  return null;
}

async function downloadArxivTexSource(arxivId: string): Promise<{
  arxivId: string;
  texText: string;
  texFileName: string;
  archiveBuffer: Buffer;
  archiveExtension: string;
} | null> {
  const normalizedId = normalizeArxivId(arxivId);
  if (!normalizedId) {
    return null;
  }
  const response = await fetchWithTimeout(`${ARXIV_EPRINT_URL}/${encodeURIComponent(normalizedId)}`, ARXIV_SOURCE_TIMEOUT_MS);
  if (!response.ok) {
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
    sourceResolutionNote: `arXiv:${source.arxivId} TeX source was downloaded and will be used for source digest.`,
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

  if (/\.(tex|ltx|txt)$/i.test(loweredName) || (mimeType.startsWith("text/") && mimeType !== "text/markdown")) {
    return parseTextSourceUpload(buffer, originalName);
  }

  throw new Error("Only PDF, TeX, plain text, and CSV uploads are supported right now.");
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
        sourceResolutionNote: `arXiv:${source.arxivId} TeX source was downloaded and will be used for source digest.`,
      },
    };
  }

  const response = await fetchWithTimeout(`https://arxiv.org/pdf/${encodeURIComponent(normalizedId)}`, ARXIV_SOURCE_TIMEOUT_MS);
  if (!response.ok) {
    throw new Error(`Could not download arXiv:${normalizedId}.`);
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
): string {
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
    const normalized = value.replace(/\\/g, "/");
    const fileName = path.basename(normalized).toLowerCase();
    if (!/\.pdf$/i.test(fileName)) {
      return false;
    }
    if (/(?:report|review|ledger|contract|summary|diagnostic_report|calculation_diagnostic_report)/i.test(fileName)) {
      return false;
    }
    return /(?:^|\/)figures?\//i.test(normalized) || /(?:^fig(?:ure)?|[_-]fig(?:ure)?|plot|chart|residual|curve)/i.test(fileName);
  };
  const resolveFirstExistingProgramFigurePath = (): string | undefined => {
    const workspacePath = session.workspacePath || process.cwd();
    const requestedFigureCandidates = requestedArtifactFile && looksLikeProgramFigurePath(requestedArtifactFile)
      ? [requestedArtifactFile]
      : [];
    const outputCandidates = [
      ...requestedFigureCandidates,
      ...(topProgram?.outputs ?? []),
      ...(session.workflow.programRun?.generatedFiles ?? []),
    ].filter(looksLikeProgramFigurePath);
    const cwdCandidates = [
      artifact?.programPath ? path.dirname(artifact.programPath) : undefined,
      session.workflow.programRun?.absoluteCwd,
      session.workflow.programRun?.relativeCwd ? path.resolve(session.workflow.programRun.relativeCwd) : undefined,
      path.resolve(workspacePath, "autophysicist-output", session.id, "program"),
      path.resolve(workspacePath, "autophysicist-output", session.id, "bounded-program"),
      path.resolve(workspacePath, "autophysicist-output", session.id),
      path.resolve("autophysicist-output", session.id, "program"),
      path.resolve("autophysicist-output", session.id, "bounded-program"),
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
    return (
      candidates.find((candidate) => /(?:^|[\\/])figures?[\\/]/i.test(candidate) && existsSync(candidate)) ??
      candidates.find((candidate) => existsSync(candidate)) ??
      candidates[0]
    );
  };
  let target: string | undefined;
  switch (kind) {
    case "derivation_pdf":
      target = topDerivation?.pdfPath ?? topPlan?.pdfPath;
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
    case "repair_router_pdf":
      target = session.workflow.repairRouterPath;
      break;
    case "repair_router_json":
      target = session.workflow.repairRouterJsonPath;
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

  if (!target) {
    throw new Error(`No ${kind} artifact is available for this session yet.`);
  }

  return path.resolve(target);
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

  return session.workflow.stage !== "export_complete";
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

  const hasBackgroundWorkflowRun =
    session.workflow.programRun?.status === "running" ||
    session.workflow.paperRun?.status === "running" ||
    session.workflow.generationRun?.status === "running";
  const lastAssistantContent =
    [...session.messages].reverse().find((message) => message.role === "assistant")?.content?.trim() ?? "";

  if (autoResearchRuntimeRegistry.get(session.id) && !hasBackgroundWorkflowRun) {
    autoResearchRuntimeRegistry.release(session.id);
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
      latestSession.workflow.stage === "export_complete" ||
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
      if (!session.autoResearchEnabled || session.workflow.stage === "export_complete") {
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

app.use(cors());
app.use(express.json({ limit: "3mb" }));

app.use((request, _response, next) => {
  if (request.body && typeof request.body === "object" && !Array.isArray(request.body)) {
    const body = request.body as Record<string, unknown>;
    if (typeof body.pdfLatex === "string" && typeof body.pdfMarkdown !== "string") {
      body.pdfMarkdown = body.pdfLatex;
    }
    if (typeof body.artifactLatex === "string" && typeof body.artifactMarkdown !== "string") {
      body.artifactMarkdown = body.artifactLatex;
    }
  }
  next();
});

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

app.get("/api/bootstrap", asyncRoute(async (_request, response) => {
  await storage.ensureSession();
  const [models, settings, sessions, runtime] = await Promise.all([
    storage.loadModels(),
    storage.loadSettings(),
    storage.listSessions(),
    storage.getRuntimeInfo(),
  ]);
  response.json({ models, settings, sessions, runtime });
}));

app.get("/api/runtime", asyncRoute(async (request, response) => {
  const refresh = String(request.query.refresh ?? "") === "1";
  response.json(await storage.getRuntimeInfo(refresh));
}));

app.post("/api/early-flow/run", upload.single("file"), asyncRoute(async (request, response) => {
  const file = request.file;
  if (!file) {
    response.status(400).send("A TeX or plain-text source file is required.");
    return;
  }

  const originalName = String(file.originalname ?? "source.tex").trim();
  if (!/\.(tex|ltx|txt)$/i.test(originalName)) {
    response.status(400).send("Please upload a .tex, .ltx, or .txt source file for the skeleton flow.");
    return;
  }

  const runId = createEarlyFlowRunId(originalName);
  const inputDirectory = path.join(EARLY_FLOW_ROOT, "inputs", "web_uploads", runId);
  await mkdir(inputDirectory, { recursive: true });
  const sourcePath = path.join(inputDirectory, sanitizeUploadName(originalName));
  await writeFile(sourcePath, file.buffer);

  const { stdout, stderr } = await runEarlyFlowPython(sourcePath, runId);
  response.json(await readEarlyFlowResult(runId, sourcePath, stdout, stderr));
}));

app.get("/api/early-flow/runs/:runId/artifacts/:kind", asyncRoute(async (request, response) => {
  const runId = readRouteParam(request.params.runId);
  const kind = readRouteParam(request.params.kind);
  const artifactPath = earlyFlowArtifactPath(runId, kind);
  const content = await readFile(artifactPath);

  if (artifactPath.toLowerCase().endsWith(".pdf")) {
    response.type("application/pdf");
  } else if (artifactPath.toLowerCase().endsWith(".tex")) {
    response.type("text/x-tex; charset=utf-8");
  } else if (artifactPath.toLowerCase().endsWith(".json")) {
    response.type("application/json; charset=utf-8");
  }
  response.send(content);
}));

app.post("/api/requests/:id/extend", asyncRoute(async (request, response) => {
  const requestId = readRouteParam(request.params.id);
  const additionalSeconds = Number(request.body?.additionalSeconds ?? 0);
  if (!Number.isFinite(additionalSeconds) || additionalSeconds <= 0) {
    response.status(400).send("additionalSeconds must be a positive number.");
    return;
  }

  const snapshot = requestRuntimeRegistry.extend(requestId, Math.round(additionalSeconds * 1000));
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
  const provider =
    typeof request.body?.provider === "string" && VALID_MODEL_PROVIDERS.has(request.body.provider as ModelConfig["provider"])
      ? (request.body.provider as ModelConfig["provider"])
      : "openai-compatible";
  const existingModelId = typeof request.body?.existingModelId === "string" ? request.body.existingModelId.trim() : "";
  const allowStoredApiKey = request.body?.allowStoredApiKey !== false;

  if (!baseUrl) {
    response.status(400).send("baseUrl is required.");
    return;
  }

  let storedApiKey: string | undefined;
  let storedApiKeyEnv: string | undefined;
  if (!apiKey && allowStoredApiKey && existingModelId) {
    const storedModels = await storage.loadModelsForRuntime();
    const existingModel = storedModels.find((model) => model.id === existingModelId);
    storedApiKey = existingModel?.apiKey;
    storedApiKeyEnv = existingModel?.apiKeyEnv;
  }

  const models = await fetchOpenAICompatibleModelCatalog({
    baseUrl,
    apiKey: apiKey || storedApiKey,
    apiKeyEnv: apiKeyEnv || storedApiKeyEnv,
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

app.delete("/api/sessions", asyncRoute(async (_request, response) => {
  const sessions = await storage.listSessions();
  for (const session of sessions) {
    autoResearchRuntimeRegistry.release(session.id);
  }
  const deleted = await storage.deleteAllSessions();
  const session = await storage.createSession();
  response.json({ ok: true, deleted, session: prepareSessionResponse(session) });
}));

app.get("/api/sessions/:id", asyncRoute(async (request, response) => {
  const sessionId = readRouteParam(request.params.id);
  const session = await storage.getSession(sessionId).catch(() => null);
  if (!session) {
    response.status(404).json({ error: "Session not found", sessionId });
    return;
  }
  const reconciledSession = await orchestrator.reconcileWorkflowRuntime(session);
  scheduleAutoResearchResume(reconciledSession);
  response.json(prepareSessionResponse(reconciledSession));
}));

app.post("/api/sessions/:id/workflow/program-run/extend", asyncRoute(async (request, response) => {
  const additionalSeconds = Number(request.body?.additionalSeconds ?? 0);
  if (!Number.isFinite(additionalSeconds) || additionalSeconds <= 0) {
    response.status(400).send("additionalSeconds must be a positive number.");
    return;
  }

  const session = await storage.getSession(readRouteParam(request.params.id));
  response.json(await orchestrator.extendWorkflowProgramRun(session, Math.round(additionalSeconds)));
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
    const session = await storage.updateAutoResearch(sessionId, false);
    response.json(session);
    return;
  }

  const currentSessionForLock = await storage.getSession(sessionId);
  if (autoResearchRuntimeRegistry.get(sessionId) && isStaleAutoResearchSession(currentSessionForLock)) {
    autoResearchRuntimeRegistry.release(sessionId);
  }

  const session = await storage.updateAutoResearch(sessionId, true);
  void scheduleAutoResearchResumeById(session.id);
  response.json(prepareSessionResponse(session));
}));

app.delete("/api/sessions/:id", asyncRoute(async (request, response) => {
  await storage.deleteSession(readRouteParam(request.params.id));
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
  const requestRuntime = requestRuntimeRegistry.start(requestId, timeoutSeconds * 1000);

  try {
    const nextSession = await orchestrator.runSingleTurn(session, model, content, requestRuntime.signal);
    if (!requestRuntime.signal.aborted && !response.headersSent) {
      response.json(nextSession);
    }
  } catch (error) {
    if (requestRuntime.signal.aborted) {
      return;
    }
    throw error;
  } finally {
    requestRuntimeRegistry.release(requestId);
  }
}));

app.post("/api/sessions/:id/documents", upload.single("file"), asyncRoute(async (request, response) => {
  const file = request.file;
  if (!file) {
    response.status(400).send("A PDF or CSV file is required.");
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

    if (session.autoResearchEnabled && parsed.fileType !== "csv") {
      const earlyFlowSourcePath =
        document.sourceTexPath ??
        (parsed.fileType === "pdf" ? document.textPath : document.filePath ?? document.textPath);
      document.earlyFlow = await runEarlyFlowForUploadedSource(earlyFlowSourcePath, document.name);
    }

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
        document.earlyFlow,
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

  if (!content || !modelIds.length) {
    response.status(400).send("content and at least one modelId are required.");
    return;
  }

  const sessionId = readRouteParam(request.params.id);
  let [session, models] = await Promise.all([storage.getSession(sessionId), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));
  if (!selectedModels.length) {
    response.status(400).send("No configured workflow models were selected.");
    return;
  }

  const requestId = readRequestId(request.body);
  const timeoutSeconds = readTimeoutSeconds(request.body);
  const requestRuntime = requestRuntimeRegistry.start(requestId, timeoutSeconds * 1000);

  try {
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
          undefined,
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
    if (!requestRuntime.signal.aborted && !response.headersSent) {
      response.json(nextSession);
    }
  } catch (error) {
    if (requestRuntime.signal.aborted) {
      return;
    }
    throw error;
  } finally {
    requestRuntimeRegistry.release(requestId);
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
  const sourceFormulaLedgerMarkdown =
    typeof request.body?.sourceFormulaLedgerMarkdown === "string" ? request.body.sourceFormulaLedgerMarkdown : undefined;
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
      sourceFormulaLedgerMarkdown,
      modelId,
      userContent,
      authorLabel,
      externalApiCalled,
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
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualLiteratureSurvey(session, {
      references,
      citationPlan,
      modelId,
      userContent,
      appendRound,
      artifactMarkdown,
      pdfMarkdown,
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
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualIdeaGeneration(session, {
      ideas,
      modelId,
      userContent,
      artifactMarkdown,
      pdfMarkdown,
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
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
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
      artifactMarkdown,
      pdfMarkdown,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/research-target-contract", asyncRoute(async (request, response) => {
  const ideaId = typeof request.body?.ideaId === "string" ? request.body.ideaId.trim() : undefined;
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualResearchTargetContract(session, {
      ideaId,
      modelId,
      userContent,
      artifactMarkdown,
      pdfMarkdown,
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
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualDataContract(session, {
      modelId,
      userContent,
      contract,
      csvRows,
      artifactMarkdown,
      pdfMarkdown,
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
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualDataIntakeValidation(session, {
      modelId,
      userContent,
      dataCsvPaths,
      artifact,
      artifactMarkdown,
      pdfMarkdown,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-derivation-plan", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedDerivationPlan(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-derivation-execution", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const addendumMarkdown = typeof request.body?.addendumMarkdown === "string" ? request.body.addendumMarkdown : undefined;
  const addendumJson = request.body?.addendumJson;
  const addendumPdfMarkdown = typeof request.body?.addendumPdfMarkdown === "string" ? request.body.addendumPdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedDerivationExecution(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      addendumMarkdown,
      addendumJson,
      addendumPdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/derivation-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualDerivationReview(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/calculation-need-check", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualCalculationNeedCheck(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-programming-plan", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedProgrammingPlan(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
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
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/bounded-program-execution", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualBoundedProgramExecution(session, {
      modelId,
      userContent,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/computation-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactLatex = typeof request.body?.artifactLatex === "string" ? request.body.artifactLatex : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfLatex = typeof request.body?.pdfLatex === "string" ? request.body.pdfLatex : undefined;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualComputationReview(session, {
      modelId,
      userContent,
      artifactLatex,
      artifactMarkdown,
      artifactJson,
      pdfLatex,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/evidence-ledger", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualEvidenceLedger(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/claim-reconciliation", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualClaimReconciliation(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/manuscript-draft", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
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
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
      reviewIssues,
      revisionOfReviewId,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/manuscript-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualManuscriptReview(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/repair-router", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualRepairRouter(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/journal-fit-review", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualJournalFitReview(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/export-paper", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualExportPaper(session, {
      modelId,
      userContent,
    });
  });

  response.json(prepareSessionResponse(savedSession));
}));

app.post("/api/sessions/:id/workflow/manual/final-report", asyncRoute(async (request, response) => {
  const modelId = String(request.body?.modelId ?? "codex-manual-api").trim() || "codex-manual-api";
  const userContent = typeof request.body?.userContent === "string" ? request.body.userContent : undefined;
  const artifactMarkdown = typeof request.body?.artifactMarkdown === "string" ? request.body.artifactMarkdown : undefined;
  const artifactJson = request.body?.artifactJson;
  const pdfMarkdown = typeof request.body?.pdfMarkdown === "string" ? request.body.pdfMarkdown : undefined;
  const authorLabel = typeof request.body?.authorLabel === "string" ? request.body.authorLabel : undefined;
  const externalApiCalled = Boolean(request.body?.externalApiCalled);
  const sessionId = readRouteParam(request.params.id);

  const savedSession = await storage.runSessionMutation(sessionId, async () => {
    const session = await storage.getSession(sessionId);
    return orchestrator.applyManualFinalReport(session, {
      modelId,
      userContent,
      artifactMarkdown,
      artifactJson,
      pdfMarkdown,
      authorLabel,
      externalApiCalled,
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

app.post("/api/sessions/:id/workflow/control", asyncRoute(async (request, response) => {
  const action = String(request.body?.action ?? "").trim();
  const chairAiModelId = readChairAiModelId(request.body);
  const modelIds = Array.isArray(request.body?.modelIds)
    ? request.body.modelIds.filter((entry: unknown): entry is string => typeof entry === "string")
    : [];

  const [session, models] = await Promise.all([storage.getSession(readRouteParam(request.params.id)), storage.loadModelsForRuntime()]);
  const selectedModels = models.filter((model) => modelIds.includes(model.id));

  if (action === "resume_auto" || action === "retry_stage" || action === "regenerate_top3") {
    if (!selectedModels.length) {
      response.status(400).send("modelIds are required for this workflow control action.");
      return;
    }
  }

  if (action === "pause_auto") {
    response.json(await orchestrator.pauseWorkflowAutomation(session, chairAiModelId || undefined));
    return;
  }

  if (action === "resume_auto") {
    session.autoResearchEnabled = true;
    response.json(await orchestrator.resumeWorkflowAutomation(session, selectedModels, chairAiModelId || undefined));
    return;
  }

  if (action === "retry_stage") {
    response.json(await orchestrator.retryWorkflowStage(session, selectedModels, chairAiModelId || undefined));
    return;
  }

  if (action === "regenerate_top3") {
    response.json(await orchestrator.regenerateWorkflowTopThree(session, selectedModels, chairAiModelId || undefined));
    return;
  }

  response.status(400).send("Unsupported workflow control action.");
}));

app.get("/api/sessions/:id/workflow/artifacts/:kind", asyncRoute(async (request, response) => {
  const kind = readRouteParam(request.params.kind);
  if (!["note", "program", "figures", "tex", "bib", "pdf", "source_digest_pdf", "source_manifest_json", "source_bibliography_bib", "source_citation_keys_json", "source_formula_ledger_pdf", "derivation_pdf", "derivation_review_pdf", "derivation_review_json", "derivation_addendum_pdf", "derivation_addendum_json", "literature_pdf", "idea_report_pdf", "novelty_context_check_pdf", "research_target_contract_pdf", "claim_evidence_contract_pdf", "claim_evidence_contract_json", "data_need_check_pdf", "data_need_check_json", "data_contract_pdf", "data_contract_json", "data_contract_csv", "data_auto_acquisition_pdf", "data_auto_acquisition_json", "data_upload_manifest_json", "data_intake_validation_pdf", "data_intake_validation_json", "calculation_need_check_pdf", "calculation_need_check_json", "program_planning_handoff_pdf", "program_planning_handoff_json", "program_plan_pdf", "program_plan_json", "program_data_preparation_pdf", "program_data_preparation_json", "program_data_binding_manifest_json", "computation_review_pdf", "computation_review_json", "evidence_ledger_pdf", "evidence_ledger_json", "claim_reconciliation_pdf", "claim_reconciliation_json", "manuscript_draft_pdf", "manuscript_draft_tex", "manuscript_draft_json", "manuscript_review_pdf", "manuscript_review_json", "repair_router_pdf", "repair_router_json", "journal_fit_review_pdf", "journal_fit_review_json", "final_report_pdf", "final_report_json"].includes(kind)) {
    response.status(400).send("Unknown workflow artifact kind.");
    return;
  }

  const session = await storage.getSession(readRouteParam(request.params.id));
  const requestedArtifactFile = typeof request.query.file === "string" ? request.query.file : undefined;
  const resolvedPath = resolveWorkflowArtifactPath(session, kind as WorkflowArtifactKind, requestedArtifactFile);
  const shouldDownload = String(request.query.download ?? "") === "1";
  if (shouldDownload) {
    response.download(resolvedPath);
    return;
  }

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
  const requestRuntime = requestRuntimeRegistry.start(requestId, timeoutSeconds * 1000);
  const disconnectSignal = createRequestAbortSignal(request, response);
  const abortOnDisconnect = () => requestRuntime.abort("The request was stopped by the client.");
  disconnectSignal.addEventListener("abort", abortOnDisconnect, { once: true });

  try {
    const nextSession = await orchestrator.runIsolatedCoding(session, selectedModels, content, chairAiModelId, requestRuntime.signal);
    if (!requestRuntime.signal.aborted && !response.headersSent) {
      response.json(nextSession);
    }
  } catch (error) {
    if (requestRuntime.signal.aborted) {
      return;
    }
    throw error;
  } finally {
    requestRuntimeRegistry.release(requestId);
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

app.use(
  (
    error: Error,
    _request: express.Request,
    response: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error(error.stack ?? error.message);
    response.status(500).send(error.message);
  },
);

const port = Number(process.env.PORT ?? 8787);

await storage.init();
app.listen(port, () => {
  console.log(`AutoPhysicist server listening on http://127.0.0.1:${port}`);
});
