import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import { useRef } from "react";
import type { ReactNode } from "react";
import { WORKFLOW_DEFINITION } from "../server/src/generated/workflowDefinition.generated";
import {
  candidateNoveltyClosureStage,
  candidateNoveltyControlHint,
  candidateNoveltyMechanicalControl,
  candidateNoveltyArtifactIsCurrent,
} from "../shared/candidate-novelty-presentation.mjs";
import { dataNeedCheckRoutingControlHint, dataNeedCheckRoutingHold } from "../shared/data-need-routing.mjs";
import { BROWSER_STORAGE_KEYS } from "../shared/local-runtime.mjs";
import { lightweightChatCommand, workspaceChatCommand } from "../shared/workspace-chat-command.mjs";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_WORKFLOW_STEP_TIMEOUT_MS,
} from "../shared/workflow-timeouts.mjs";
import autoPhysicistLogoMark from "./assets/autophysicist-logo-mark.svg";
import { extendV4WorkspaceExecution, extendV4WorkspaceRequest, fetchV4OriginalSession, getV4OriginalSnapshot, originalWorkspaceFetch, originalWorkspaceProjectsEnabled, rememberV4OriginalSnapshot, submitV4OriginalText, v4WorkspaceAction } from "./v4OriginalApi";
import { V4OriginalArtifacts, V4OriginalTools } from "./V4OriginalTools";
import { V4ReadingProgress } from "./V4ReadingProgress";
import type { V4Session } from "../server/src/v4/types";
import { isV4DraftDocument, isV4DraftSession, isV4OriginalDocument, isV4OriginalSession, workspaceRuntime, type V4OriginalSummary } from "./v4OriginalProjection";
import { projectV4ExecutionTiming, projectV4RequestTiming } from "./v4RequestTiming";
import { isV4DiagnosticMessage } from "./v4Conversation";
// lightweight-flow (M6): every element below renders only for lw tasks or with config.lightweightFlow; flag off, none does.
import { originalWorkspaceLegacyReadOnly, originalWorkspaceLightweightEnabled } from "./v4OriginalApi";
import { LightweightArtifacts } from "./lightweight/LightweightArtifacts";
import { LegacyFrozenBanner } from "./lightweight/LegacyLinkedRun";
import {
  LightweightComposerHint, LightweightDefaultAuthors, LightweightListNotices, LightweightManualHandoff,
  LightweightPausePanel,
} from "./lightweight/LightweightPanels";
import {
  LEGACY_READ_ONLY_HINT, lightweightAutoOffUnsaved, lightweightChipClass, lightweightChipTitle, lightweightDeleteAllConfirmTitle, lightweightDocument, lightweightDocumentStats,
  lightweightFileButtonLabel, lightweightFileUnuseConfirmation, lightweightFlowLabel, lightweightInterruptDraft, lightweightPhaseClass, lightweightStartSourceRefusal, lightweightStopNotice,
} from "./lightweight/display";
import { isLightweightSession, isLightweightSummary, isLightweightTaskId, lightweightComposerPlaceholder, lightweightPhaseSummary, projectLightweightStageTiming, projectLightweightTiming } from "./lightweight/projection";
import { LightweightInlineHint } from "./lightweight/client";
import { noteLightweightDraftEdit, noteLightweightHint } from "./lightweight/uiState";
import {
  configureWorkspaceTransport,
  createSession,
  advanceResearchWorkflow,
  deleteAllSessions,
  deleteSourceDocument,
  deleteSession,
  extendWorkflowProgramRun,
  extendWorkflowGenerationRun,
  extendWorkflowPaperRun,
  fetchApiModels,
  extendActiveRequest,
  fetchRuntime,
  fetchSession,
  refreshSessions,
  resumeSessionAutoResearch,
  saveModels,
  scanLocalModels,
  sendMessage,
  updateSessionAutoResearch,
  updateSessionAuthors,
  updateSessionTitle,
  updateWorkspace,
  uploadSourceDocument,
  stopActiveRequest,
  stopWorkflowPaperRun,
  stopWorkflowGenerationRun,
  stopWorkflowProgramRun,
} from "./api";
import {
  describeStartupConnectionError,
  loadStartupConnection,
  type StartupConnectionProgress,
} from "./startupConnection";
import type {
  AuthorProfile,
  ModelCatalogEntry,
  ModelConfig,
  ResearchPaperRunState,
  ResearchWorkflowGenerationRunState,
  ResearchProgramRunState,
  ResearchValidationGateId,
  ResearchWorkflowStage,
  ResearchSession,
  RuntimeInfo,
  SessionDocument,
  SessionMessage,
  SessionSummary,
} from "./types";

configureWorkspaceTransport(originalWorkspaceFetch);

const SELECTED_MODEL_STORAGE_KEY = BROWSER_STORAGE_KEYS.selectedModel;
const ACTIVE_REQUEST_STORAGE_KEY = BROWSER_STORAGE_KEYS.activeRequest;
const AUTHOR_DRAFT_STORAGE_KEY_PREFIX = BROWSER_STORAGE_KEYS.authorDraftPrefix;
const CHAIR_AI_KICKOFF_PROMPT = "Which source paper should AutoPhysicist start from?";
const PDF_UPLOAD_WARNING =
  "PDF uploads are supported, but equations and complex layouts may not always be parsed completely.";
const DEFAULT_REQUEST_TIMEOUT_SECONDS = Math.ceil(DEFAULT_REQUEST_TIMEOUT_MS / 1000);
const DEFAULT_WORKFLOW_STEP_TIMEOUT_SECONDS = Math.ceil(
  DEFAULT_WORKFLOW_STEP_TIMEOUT_MS / 1000,
);
const MAX_MODEL_REGISTRY_ENTRIES = 5;
const SKELETON_FLOW_STAGES = WORKFLOW_DEFINITION.navigatorStages;
type SkeletonFlowStageId = typeof SKELETON_FLOW_STAGES[number]["id"];
const VALIDATION_GATE_SKELETON_STAGE: Record<ResearchValidationGateId, SkeletonFlowStageId> = {
  novelty_context_check: "novelty_context_check",
  publication_viability: "research_target_contract",
  data_need_check: "data_need_check",
  data_contract: "data_contract",
  data_intake_validation: "data_intake_validation",
  derivation_review: "derivation_review",
  calculation_need_check: "calculation_need_check",
  computation_review: "computation_review",
  evidence_ledger: "evidence_synthesis",
  claim_reconciliation: "evidence_synthesis",
  manuscript_review: "manuscript_review",
  journal_fit_review: "journal_fit_review",
};
const SKELETON_FLOW_PHASES = WORKFLOW_DEFINITION.navigatorPhases;
const SKELETON_STAGE_ACTIVE_LABELS: Record<string, string> = {
  reference_intake: "receiving",
  source_resolution_digest: "resolving",
  source_formula_ledger: "extracting",
  literature_survey: "surveying",
  idea_generation: "generating",
  novelty_context_check: "reviewing",
  idea_confirmation: "selecting",
  research_target_contract: "authoring",
  data_need_check: "assessing",
  data_contract: "authoring",
  data_auto_acquisition: "acquiring",
  data_intake_validation: "validating",
  derivation_plan: "planning",
  derivation_execution: "deriving",
  derivation_review: "reviewing",
  calculation_need_check: "assessing",
  programming_plan: "planning",
  program_data_preparation: "preparing",
  program_execution: "executing",
  computation_review: "reviewing",
  evidence_synthesis: "synthesizing",
  manuscript_draft: "drafting",
  manuscript_review: "reviewing",
  journal_fit_review: "reviewing",
  final_report: "finalizing",
};
const SKELETON_STAGE_DONE_LABELS: Record<string, string> = {
  reference_intake: "received",
  source_resolution_digest: "resolved",
  source_formula_ledger: "extracted",
  literature_survey: "completed",
  idea_generation: "generated",
  novelty_context_check: "reviewed",
  idea_confirmation: "selected",
  research_target_contract: "authored",
  data_need_check: "assessed",
  data_contract: "authored",
  data_auto_acquisition: "acquired",
  data_intake_validation: "validated",
  derivation_plan: "authored",
  derivation_execution: "completed",
  derivation_review: "reviewed",
  calculation_need_check: "assessed",
  programming_plan: "authored",
  program_data_preparation: "prepared",
  program_execution: "completed",
  computation_review: "reviewed",
  evidence_synthesis: "synthesized",
  manuscript_draft: "drafted",
  manuscript_review: "reviewed",
  journal_fit_review: "reviewed",
  final_report: "completed",
};
const SKELETON_STAGE_IDS = SKELETON_FLOW_STAGES.map((stage) => stage.id);
const NO_CALCULATION_PROGRAM_STAGE_IDS = new Set<string>([
  "programming_plan",
  "program_data_preparation",
  "program_execution",
  "computation_review",
]);
const SKELETON_COMPLETED_STAGE_LABELS: Record<string, typeof SKELETON_FLOW_STAGES[number]["id"]> = {
  "reference intake": "reference_intake",
  "source resolution": "source_resolution_digest",
  "source digest": "source_resolution_digest",
  "source resolution source digest": "source_resolution_digest",
  "source resolution/source digest": "source_resolution_digest",
  "source resolution / source digest": "source_resolution_digest",
  "source formula ledger": "source_formula_ledger",
  "literature survey": "literature_survey",
  "literature context check": "literature_survey",
  "idea generation": "idea_generation",
  "novelty context check": "novelty_context_check",
  "idea confirmation": "idea_confirmation",
  "idea confirm": "idea_confirmation",
  "final idea": "idea_confirmation",
  "final idea ready": "idea_confirmation",
  "idea selection": "idea_confirmation",
  "research contract": "research_target_contract",
  "research target contract": "research_target_contract",
  "publication viability gate": "research_target_contract",
  "publication-viability gate": "research_target_contract",
  "claim evidence contract": "research_target_contract",
  "claim-evidence contract": "research_target_contract",
  "data need check": "data_need_check",
  "data-need check": "data_need_check",
  "data contract": "data_contract",
  "data auto acquisition": "data_auto_acquisition",
  "public data acquisition": "data_auto_acquisition",
  "source data acquisition": "data_auto_acquisition",
  "data intake validation": "data_intake_validation",
  "data validation": "data_intake_validation",
  "research plan": "derivation_plan",
  "derivation plan": "derivation_plan",
  derivation: "derivation_review",
  "derivation execution": "derivation_execution",
  "derivation review": "derivation_review",
  "calculation need check": "calculation_need_check",
  "calculation-need check": "calculation_need_check",
  "programming plan": "programming_plan",
  "program data preparation": "program_data_preparation",
  "data binding manifest": "program_data_preparation",
  "data binding": "program_data_preparation",
  "code generation": "program_execution",
  "program execution": "program_execution",
  figures: "program_execution",
  "program figures": "program_execution",
  "figure generation": "program_execution",
  "generated figures": "program_execution",
  "computation review": "computation_review",
  "evidence synthesis": "evidence_synthesis",
  "evidence ledger": "evidence_synthesis",
  "claim reconciliation": "evidence_synthesis",
  "manuscript draft": "manuscript_draft",
  "manuscript review": "manuscript_review",
  "journal-fit review": "journal_fit_review",
  "journal fit review": "journal_fit_review",
  "final report": "final_report",
};
// Authoritative floor: maps the durable workflow.stage to the SKELETON_FLOW_STAGES id that
// must already be reached once that stage is active. Used so the displayed progress can never
// fall below the real workflow.stage even when a stale program-stage cap would clamp it lower.
// Every value below is an id that exists in SKELETON_FLOW_STAGES.
const WORKFLOW_STAGE_SKELETON_FLOOR: Partial<Record<ResearchWorkflowStage, typeof SKELETON_FLOW_STAGES[number]["id"]>> = {
  literature_confirmation: "literature_survey",
  idea_generation_confirmation: "idea_generation",
  idea_check_confirmation: "novelty_context_check",
  idea_confirm_selection: "idea_confirmation",
  idea_scoring_choice: "idea_confirmation",
  user_scoring: "idea_confirmation",
  idea_selection: "idea_confirmation",
  idea_custom_confirmation: "idea_confirmation",
  idea_selected: "idea_confirmation",
  claim_evidence_contract: "research_target_contract",
  data_need_check: "research_target_contract",
  data_contract: "data_need_check",
  data_auto_acquisition: "data_contract",
  data_intake_validation: "data_auto_acquisition",
  plan_feedback_choice: "data_intake_validation",
  plan_user_feedback: "data_intake_validation",
  plan_selection: "derivation_plan",
  plan_custom_confirmation: "data_intake_validation",
  plan_selected: "derivation_plan",
  derivation_review: "derivation_execution",
  derivation_feedback_choice: "derivation_execution",
  derivation_user_feedback: "derivation_execution",
  data_feedback_choice: "data_intake_validation",
  data_revision: "data_intake_validation",
  data_user_feedback: "data_intake_validation",
  calculation_need_check: "derivation_review",
  program_plan_feedback_choice: "calculation_need_check",
  program_plan_user_feedback: "calculation_need_check",
  program_data_preparation: "programming_plan",
  program_feedback_choice: "program_data_preparation",
  program_user_feedback: "program_data_preparation",
  program_scoring_choice: "program_data_preparation",
  program_user_scoring: "program_data_preparation",
  computation_review: "program_execution",
  evidence_ledger: "computation_review",
  claim_reconciliation: "computation_review",
  manuscript_draft: "evidence_synthesis",
  manuscript_review: "manuscript_draft",
  journal_fit_review: "manuscript_review",
  paper_feedback_choice: "journal_fit_review",
  paper_user_feedback: "journal_fit_review",
  paper_scoring_choice: "journal_fit_review",
  paper_user_scoring: "journal_fit_review",
  export_complete: "final_report",
  final_report: "final_report",
};

function isProgramGeneratedFigurePath(value: string | undefined | null): boolean {
  const normalized = String(value ?? "").replace(/\\/g, "/");
  if (!normalized || ["*", "?", "[", "]", "{", "}", "!"].some((token) => normalized.includes(token))) {
    return false;
  }
  const fileName = normalized.split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  if (!/\.pdf$/i.test(fileName)) {
    return false;
  }
  if (/(?:^|\/)figures?\//i.test(normalized)) {
    return true;
  }
  if (/(?:report|review|ledger|contract|summary|diagnostic_report|calculation_diagnostic_report)/i.test(fileName)) {
    return false;
  }
  return /(?:^fig(?:ure)?|[_-]fig(?:ure)?|plot|chart|residual|curve)/i.test(fileName);
}

function getWorkflowProgramFigurePath(session?: ResearchSession | null): string {
  return getWorkflowProgramFigurePaths(session)[0] ?? "";
}

function getWorkflowProgramFigurePaths(session?: ResearchSession | null): string[] {
  if (!session) {
    return [];
  }
  const candidates = [
    ...(session.workflow.programRun?.generatedFiles ?? []),
    ...(session.workflow.manuscriptFigurePaths ?? []),
  ];
  const prioritized = [
    ...candidates.filter((candidate) => /(?:^|[\\/])figures?[\\/]/i.test(candidate) && isProgramGeneratedFigurePath(candidate)),
    ...candidates.filter(isProgramGeneratedFigurePath),
  ];
  // De-duplicate by file BASENAME, not full path. The same generated figure exists both in the program's
  // figures/ dir (the original) and, after a manuscript compile, in manuscript-draft/figures/ (an identical
  // staging copy). Path-string dedup keeps both and double-counts one figure as "2 generated figures".
  // Order program-figures originals before manuscript-draft staging copies so the original survives.
  const orderedForDedup = [
    ...prioritized.filter((candidate) => !/manuscript-draft/i.test(candidate)),
    ...prioritized.filter((candidate) => /manuscript-draft/i.test(candidate)),
  ];
  const seenBasenames = new Set<string>();
  const deduped: string[] = [];
  for (const candidate of orderedForDedup) {
    const basename = candidate.replace(/^.*[\\/]/, "").toLowerCase();
    if (seenBasenames.has(basename)) {
      continue;
    }
    seenBasenames.add(basename);
    deduped.push(candidate);
  }
  return deduped;
}

function workflowExpectsProgramFigures(session?: ResearchSession | null): boolean {
  if (!session) {
    return false;
  }
  const topProgram =
    session.workflow.programs.find((entry) => entry.id === session.workflow.topProgramId) ??
    [...session.workflow.programs].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  const topDerivation =
    session.workflow.derivations.find((entry) => entry.id === session.workflow.topDerivationId) ??
    [...session.workflow.derivations].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  return [...(topProgram?.outputs ?? []), ...(topDerivation?.figurePlan ?? [])].some((value) =>
    /\.pdf(?:\b|$)/i.test(String(value ?? "")),
  );
}

function getWorkflowManuscriptFigureStems(session?: ResearchSession | null): Set<string> {
  if (!session) {
    return new Set();
  }
  const recordedFigurePaths = session.workflow.manuscriptFigurePaths ?? [];
  const topPaper =
    session.workflow.papers.find((entry) => entry.id === session.workflow.topPaperId) ??
    [...session.workflow.papers].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  const latex = topPaper?.latex ?? "";
  const stems = new Set<string>();
  for (const recordedPath of recordedFigurePaths) {
    const fileName = recordedPath.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "";
    const stem = fileName.replace(/\.(?:pdf|png|jpe?g)$/i, "").toLowerCase();
    if (stem) {
      stems.add(stem);
    }
  }
  const pattern = /\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g;
  for (const match of latex.matchAll(pattern)) {
    const fileName = (match[1] ?? "").replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "";
    const stem = fileName.replace(/\.(?:pdf|png|jpe?g)$/i, "").toLowerCase();
    if (stem) {
      stems.add(stem);
    }
  }
  return stems;
}

function resolveLocalArtifactPath(workspacePath: string | undefined, artifactPath: string): string {
  const trimmedPath = artifactPath.trim();
  if (
    !trimmedPath ||
    /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmedPath) ||
    /^[A-Za-z]:[\\/]/.test(trimmedPath) ||
    /^\\\\/.test(trimmedPath) ||
    trimmedPath.startsWith("/")
  ) {
    return trimmedPath;
  }

  const root = (workspacePath ?? "").trim().replace(/[\\/]+$/, "");
  if (!root) {
    return trimmedPath;
  }
  const separator = root.includes("\\") ? "\\" : "/";
  const normalizedRelativePath = trimmedPath.replace(/[\\/]+/g, separator).replace(/^[\\/]+/, "");
  return `${root}${separator}${normalizedRelativePath}`;
}

type ArtifactReviewTone = "neutral" | "success" | "warning" | "danger";

function humanizeArtifactStatus(status: string): string {
  return status.trim().replace(/_/g, " ");
}

function getArtifactReviewTone(status: string): ArtifactReviewTone {
  const normalized = status.trim().toLowerCase();
  if (
    /(?:failed|blocked|needs_repair|needs_revision|not_met|validation_failure)/.test(normalized)
  ) {
    return "danger";
  }
  if (
    /(?:warning|limitation|partial|minor_revision|arxiv_ready|internal_only|deferred|unresolved)/.test(normalized)
  ) {
    return "warning";
  }
  if (
    /(?:passed|ready|accepted|validated|completed|synthesized|journal_ready)/.test(normalized)
  ) {
    return "success";
  }
  return "neutral";
}

const LATEX_MATH_PATTERN = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(^|[^\\])\$([^\s$][^$\n]{0,260}?[^\\])\$)/g;

function stripMathDelimiters(value: string): { expression: string; block: boolean } {
  if (value.startsWith("$$") && value.endsWith("$$")) {
    return { expression: value.slice(2, -2), block: true };
  }
  if (value.startsWith("\\[") && value.endsWith("\\]")) {
    return { expression: value.slice(2, -2), block: true };
  }
  if (value.startsWith("\\(") && value.endsWith("\\)")) {
    return { expression: value.slice(2, -2), block: false };
  }

  const dollarMatch = value.match(/^(.*?)(^|[^\\])\$([\s\S]*)\$$/);
  if (dollarMatch) {
    return { expression: dollarMatch[3], block: false };
  }
  return { expression: value, block: false };
}

function formatLatexMathPreview(value: string): string {
  let formatted = value.trim();
  for (let pass = 0; pass < 3; pass += 1) {
    formatted = formatted
      .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "($1)/($2)")
      .replace(/\\sqrt\s*\{([^{}]+)\}/g, "\u221a($1)")
      .replace(/\\(?:mathrm|operatorname|text|mathbf|mathcal|rm)\s*\{([^{}]+)\}/g, "$1")
      .replace(/\\bar\s*\{([^{}]+)\}/g, "$1\u0305");
  }
  const replacements: Array<[RegExp, string]> = [
    [/\\pm\b/g, "\u00b1"],
    [/\\mp\b/g, "\u2213"],
    [/\\times\b/g, "\u00d7"],
    [/\\cdot\b/g, "\u00b7"],
    [/\\leq?\b/g, "\u2264"],
    [/\\geq?\b/g, "\u2265"],
    [/\\neq\b/g, "\u2260"],
    [/\\approx\b/g, "\u2248"],
    [/\\sim\b/g, "\u223c"],
    [/\\to\b|\\rightarrow\b/g, "\u2192"],
    [/\\left\b|\\right\b/g, ""],
    [/\\[,;:]/g, " "],
    [/\\alpha\b/g, "\u03b1"],
    [/\\beta\b/g, "\u03b2"],
    [/\\gamma\b/g, "\u03b3"],
    [/\\delta\b/g, "\u03b4"],
    [/\\epsilon\b|\\varepsilon\b/g, "\u03b5"],
    [/\\theta\b/g, "\u03b8"],
    [/\\lambda\b/g, "\u03bb"],
    [/\\mu\b/g, "\u03bc"],
    [/\\nu\b/g, "\u03bd"],
    [/\\rho\b/g, "\u03c1"],
    [/\\sigma\b/g, "\u03c3"],
    [/\\tau\b/g, "\u03c4"],
    [/\\phi\b|\\varphi\b/g, "\u03c6"],
    [/\\chi\b/g, "\u03c7"],
    [/\\ell\b/g, "\u2113"],
    [/\\pi\b/g, "\u03c0"],
    [/\\Delta\b/g, "\u0394"],
    [/\\Gamma\b/g, "\u0393"],
    [/\\Lambda\b/g, "\u039b"],
    [/\\infty\b/g, "\u221e"],
  ];
  formatted = replacements.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), formatted);
  return formatted
    .replace(/_\{([^{}]+)\}/g, "_$1")
    .replace(/\^\{([^{}]+)\}/g, "^$1")
    .replace(/\{([^{}]+)\}/g, "$1")
    .replace(/\\([A-Za-z]+)/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function unescapeLatexTextOutsideMath(value: string): string {
  const decodeText = (segment: string) =>
    segment
      .replace(/\\textbackslash\{\}/g, "\\")
      .replace(/\\textasciitilde\{\}/g, "~")
      .replace(/\\textasciicircum\{\}/g, "^")
      .replace(/\\([_%&#{}])/g, "$1");
  const pattern = new RegExp(LATEX_MATH_PATTERN.source, "g");
  let decoded = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    decoded += decodeText(value.slice(lastIndex, match.index));
    decoded += match[0];
    lastIndex = match.index + match[0].length;
  }
  return decoded + decodeText(value.slice(lastIndex));
}

function renderTextWithMath(value: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const pattern = new RegExp(LATEX_MATH_PATTERN.source, "g");

  while ((match = pattern.exec(value)) !== null) {
    const matchedText = match[0];
    const leadingText = match[2] && matchedText.startsWith(match[2]) ? match[2] : "";
    const mathText = leadingText ? matchedText.slice(leadingText.length) : matchedText;
    const mathStart = match.index + leadingText.length;

    if (mathStart > lastIndex) {
      nodes.push(value.slice(lastIndex, mathStart));
    }
    if (leadingText) {
      nodes.push(leadingText);
    }

    const { expression, block } = stripMathDelimiters(mathText);
    nodes.push(
      <span
        className={block ? "math-block" : "math-inline"}
        title={expression.trim()}
        key={`${keyPrefix}-math-${match.index}`}
      >
        {formatLatexMathPreview(expression)}
      </span>,
    );
    lastIndex = match.index + matchedText.length;
  }

  if (lastIndex < value.length) {
    nodes.push(value.slice(lastIndex));
  }
  return nodes.length ? nodes : [value];
}

function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createEmptyDraft(provider: ModelConfig["provider"] = "openai-compatible"): ModelConfig {
  return {
    id: "",
    label: "",
    provider,
    model: "",
    baseUrl: "",
    apiKey: "",
    apiKeyEnv: "",
    hasStoredApiKey: false,
    clearStoredApiKey: false,
  };
}

function createModelSavePayload(model: ModelConfig): ModelConfig {
  return {
    id: model.id,
    label: model.label,
    provider: model.provider,
    model: model.model,
    baseUrl: model.baseUrl,
    apiKey: model.apiKey,
    apiKeyEnv: model.apiKeyEnv,
    hasStoredApiKey: model.hasStoredApiKey,
    clearStoredApiKey: model.clearStoredApiKey,
    temperatureOverride: model.temperatureOverride,
  };
}

function providerUsesGatewayToken(provider: ModelConfig["provider"]): boolean {
  return provider === "openai-compatible";
}

function getProviderDefaultBaseUrl(provider: ModelConfig["provider"]): string {
  if (provider === "ollama") {
    return "http://127.0.0.1:11434";
  }

  return "https://api.openai.com/v1";
}

function getProviderModelPlaceholder(provider: ModelConfig["provider"]): string {
  if (provider === "ollama") {
    return "e.g. qwen2.5:14b";
  }

  return "e.g. ep-xxxxxxxx or provider model ID";
}

function getProviderBaseUrlPlaceholder(provider: ModelConfig["provider"]): string {
  if (provider === "ollama") {
    return "e.g. http://127.0.0.1:11434";
  }

  return "e.g. https://api.openai.com/v1";
}

function getProviderApiKeyLabel(): string {
  return "API key";
}

function getProviderApiKeyPlaceholder(
  hasStoredApiKey: boolean,
  clearStoredApiKey: boolean,
): string {
  if (hasStoredApiKey && !clearStoredApiKey) {
    return "A saved key already exists. Paste a new key here to replace it.";
  }

  return "Paste the API key for this provider";
}

function getProviderApiKeyEnvPlaceholder(): string {
  return "Optional: environment variable name, e.g. OPENAI_API_KEY";
}

function createEmptyAuthorProfile(): AuthorProfile {
  return {
    id: createClientId(),
    name: "",
    affiliation: "",
    address: "",
    email: "",
    orcid: "",
    fund: "",
  };
}

const AUTHOR_PROFILE_FIELDS: Array<keyof Omit<AuthorProfile, "id">> = [
  "name",
  "affiliation",
  "address",
  "email",
  "orcid",
  "fund",
];

function hasMeaningfulAuthorData(authors: AuthorProfile[]): boolean {
  return authors.some((author) => AUTHOR_PROFILE_FIELDS.some((field) => author[field].trim().length > 0));
}

function normalizeAuthorProfiles(authors: AuthorProfile[]): AuthorProfile[] {
  const normalized = authors.map((author) => ({
    ...author,
    ...Object.fromEntries(AUTHOR_PROFILE_FIELDS.map((field) => [field, author[field].trim()])),
  })) as AuthorProfile[];
  return normalized.length ? normalized : [createEmptyAuthorProfile()];
}

function authorProfilesMatch(left: AuthorProfile[], right: AuthorProfile[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((author, index) =>
    AUTHOR_PROFILE_FIELDS.every((field) => author[field].trim() === (right[index]?.[field] ?? "").trim()),
  );
}

function readAuthorDraftBackup(sessionId: string): AuthorProfile[] | null {
  try {
    const raw = window.localStorage.getItem(`${AUTHOR_DRAFT_STORAGE_KEY_PREFIX}${sessionId}`);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as AuthorProfile[];
    if (!Array.isArray(parsed)) {
      return null;
    }
    const normalized = normalizeAuthorProfiles(
      parsed
        .filter((author): author is AuthorProfile => Boolean(author && typeof author === "object"))
        .map((author) => ({
          id: typeof author.id === "string" && author.id.trim() ? author.id : createClientId(),
          name: typeof author.name === "string" ? author.name : "",
          affiliation: typeof author.affiliation === "string" ? author.affiliation : "",
          address: typeof author.address === "string" ? author.address : "",
          email: typeof author.email === "string" ? author.email : "",
          orcid: typeof author.orcid === "string" ? author.orcid : "",
          fund: typeof author.fund === "string" ? author.fund : "",
        })),
    );
    return hasMeaningfulAuthorData(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

function writeAuthorDraftBackup(sessionId: string, authors: AuthorProfile[]): void {
  try {
    window.localStorage.setItem(
      `${AUTHOR_DRAFT_STORAGE_KEY_PREFIX}${sessionId}`,
      JSON.stringify(normalizeAuthorProfiles(authors)),
    );
  } catch {
    // The server save remains available when browser storage is disabled.
  }
}

function clearAuthorDraftBackup(sessionId: string): void {
  try {
    window.localStorage.removeItem(`${AUTHOR_DRAFT_STORAGE_KEY_PREFIX}${sessionId}`);
  } catch {
    // Ignore unavailable browser storage after a confirmed server save.
  }
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isHumanLiveRelay(model: ModelConfig): boolean {
  try {
    const url = new URL(model.baseUrl);
    const loopback = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname.toLowerCase());
    return loopback && /(?:^|[-_])live$/i.test(model.id || model.model);
  } catch {
    return false;
  }
}

function formatProviderLabel(model: ModelConfig): string {
  if (isHumanLiveRelay(model)) {
    return "Live Relay";
  }
  if (model.provider === "ollama") {
    return "Local Model";
  }

  return "API";
}

function createCatalogEntry(id: string, label?: string): ModelCatalogEntry {
  const trimmedId = id.trim();
  const trimmedLabel = label?.trim();
  return {
    id: trimmedId,
    label: trimmedLabel && trimmedLabel !== trimmedId ? trimmedLabel : trimmedId,
  };
}

function reorderModelConfigs(models: ModelConfig[], fromId: string, toId: string): ModelConfig[] {
  if (!fromId || !toId || fromId === toId) {
    return models;
  }

  const fromIndex = models.findIndex((model) => model.id === fromId);
  const toIndex = models.findIndex((model) => model.id === toId);

  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
    return models;
  }

  const next = [...models];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function reconcileSelectedModel(nextModels: ModelConfig[], currentSelectedId: string) {
  const validIds = new Set(nextModels.map((model) => model.id));
  const nextSelectedId = validIds.has(currentSelectedId) ? currentSelectedId : nextModels[0]?.id ?? "";
  return { nextSelectedId };
}

function normalizeWorkflowMessageForDisplay(message: SessionMessage): string {
  let content = message.content;
  if (message.role === "user") {
    const workflowEchoMatch = content.trim().match(/^\?+\s*(Research Contract|Research Target Contract|Publication Viability Gate|Claim-Evidence Contract|Data-Need Check|Data Contract|Data Auto Acquisition|Data Intake Validation|Derivation Plan|Derivation Execution|Derivation Review|Calculation-Need Check|Programming Plan|Program Data Preparation|Code Generation|Program Execution|Computation Review|Evidence Synthesis|Evidence Ledger|Claim Reconciliation|Manuscript Draft|Manuscript Review|Journal-Fit Review|Final Report)\s*$/i);
    if (workflowEchoMatch?.[1]) {
      return `Workflow command: ${workflowEchoMatch[1]}`;
    }
  }

  if (message.role !== "assistant") {
    return content;
  }

  if (content.trim().startsWith(CHAIR_AI_KICKOFF_PROMPT)) {
    const normalizedKickoff = content
      .replace(/\\(?:begin|end)\{quote\}/g, "")
      .replace(/\\par\b/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return normalizedKickoff.includes(PDF_UPLOAD_WARNING)
      ? normalizedKickoff
      : `${normalizedKickoff}\n\n${PDF_UPLOAD_WARNING}`;
  }

  content = content.replace(/\bReply\s+erun\b/g, "Reply `rerun`");
  return content
    .split(/\r?\n/)
    .map((line) => {
      const indent = line.match(/^\s*/)?.[0] ?? "";
      const trimmed = line.trimStart();
      if (/^>\s*Next step:/i.test(trimmed)) {
        return line;
      }
      if (/^Next step:/i.test(trimmed)) {
        return `${indent}> ${trimmed}`;
      }
      return line;
    })
    .join("\n");
}

type LatexMessageDisplayBlock = {
  kind: "heading1" | "heading2" | "heading3" | "item" | "notice" | "paragraph";
  text: string;
};

function parseLatexMessageBlocks(content: string): LatexMessageDisplayBlock[] {
  let text = (content || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const documentMatch = text.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/i);
  if (documentMatch?.[1]) {
    text = documentMatch[1];
  }
  text = text
    .replace(/\\maketitle\b/g, "")
    .replace(/\\title\{([^{}]*)\}/g, "\n@@AP_H1@@$1\n")
    .replace(/\\author\{([^{}]*)\}/g, "\n$1\n")
    .replace(/\\date\{[^{}]*\}/g, "")
    .replace(/\\section\*?\{([^{}]*)\}/g, "\n@@AP_H1@@$1\n")
    .replace(/\\subsection\*?\{([^{}]*)\}/g, "\n@@AP_H2@@$1\n")
    .replace(/\\subsubsection\*?\{([^{}]*)\}/g, "\n@@AP_H3@@$1\n")
    .replace(/\\paragraph\*?\{([^{}]*)\}/g, "\n@@AP_H3@@$1\n")
    .replace(/^[ \t]*\\item\s+/gm, "@@AP_ITEM@@")
    .replace(/\\begin\{(?:itemize|enumerate)\}|\\end\{(?:itemize|enumerate)\}/g, "\n")
    .replace(/\\noindent\b/g, "")
    .replace(/\\par\b/g, "\n\n")
    .replace(/\\href\{([^{}]+)\}\{([^{}]+)\}/g, "$2 ($1)")
    .replace(/\\url\{([^{}]+)\}/g, "$1")
    .replace(/\\path\{([^{}]+)\}/g, "$1");
  for (let pass = 0; pass < 3; pass += 1) {
    text = text.replace(/\\(?:textbf|emph|textit|texttt)\s*\{([^{}]*)\}/g, "$1");
  }

  const blocks: LatexMessageDisplayBlock[] = [];
  let paragraph: string[] = [];
  const flushParagraph = () => {
    const value = paragraph.join("\n").trim();
    if (value) {
      blocks.push({ kind: "paragraph", text: value });
    }
    paragraph = [];
  };
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }
    const latexMarker = line.match(/^@@AP_(H1|H2|H3|ITEM)@@(.*)$/);
    const legacyHeading = line.match(/^(#{1,4})\s+(.*)$/);
    const legacyItem = line.match(/^[-*]\s+(.*)$/);
    const notice = line.match(/^>\s*(.*)$/);
    if (latexMarker || legacyHeading || legacyItem || notice) {
      flushParagraph();
      if (latexMarker) {
        const kind = latexMarker[1] === "H1" ? "heading1" : latexMarker[1] === "H2" ? "heading2" : latexMarker[1] === "H3" ? "heading3" : "item";
        blocks.push({ kind, text: latexMarker[2].trim() });
      } else if (legacyHeading) {
        const kind = legacyHeading[1].length === 1 ? "heading1" : legacyHeading[1].length === 2 ? "heading2" : "heading3";
        blocks.push({ kind, text: legacyHeading[2].trim() });
      } else if (legacyItem) {
        blocks.push({ kind: "item", text: legacyItem[1].trim() });
      } else if (notice) {
        blocks.push({ kind: "notice", text: notice[1].trim() });
      }
      continue;
    }
    paragraph.push(rawLine);
  }
  flushParagraph();
  return blocks;
}

function LatexMessageBlock({ content }: { content: string }) {
  const blocks = parseLatexMessageBlocks(content);
  return (
    <div className="latex-body">
      {blocks.map((block, index) => {
        const children = renderTextWithMath(unescapeLatexTextOutsideMath(block.text), `latex-${index}`);
        if (block.kind === "heading1") return <h1 key={index}>{children}</h1>;
        if (block.kind === "heading2") return <h2 key={index}>{children}</h2>;
        if (block.kind === "heading3") return <h3 key={index}>{children}</h3>;
        if (block.kind === "item") return <div className="latex-list-item" key={index}>{children}</div>;
        if (block.kind === "notice") return <blockquote key={index}>{children}</blockquote>;
        return <p key={index}>{children}</p>;
      })}
    </div>
  );
}

function formatMessageLabel(message: SessionMessage, models: ModelConfig[]): string {
  if (message.role === "assistant") {
    return models.find((model) => model.id === message.modelId)?.label ?? "AutoPhysicist";
  }
  if (message.role === "tool") {
    return "AutoPhysicist Tool";
  }
  return "You";
}

function parseUploadDocumentMessage(content: string): { fileName: string; status: string } {
  const firstLine = content
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);

  if (!firstLine) {
    return { fileName: "source file", status: "Uploaded" };
  }

  const match = firstLine.match(/^uploaded\s+(?:pdf|csv|source file|document):\s*(.+)$/i);
  if (match?.[1]) {
    return { fileName: match[1].trim(), status: "Uploaded" };
  }

  return { fileName: firstLine, status: "Uploaded" };
}

function MessageCard({
  message,
  models,
}: {
  message: SessionMessage;
  models: ModelConfig[];
}) {
  const isKickoffPrompt =
    message.role === "assistant" && message.content.trim().startsWith(CHAIR_AI_KICKOFF_PROMPT);
  const label = formatMessageLabel(message, models);
  const timestamp = message.createdAt ? new Date(message.createdAt).toLocaleTimeString() : "Time not recorded";
  const uploadDocumentMeta = message.role === "tool" && (message.toolName === "upload_pdf" || message.toolName === "upload_document")
    ? parseUploadDocumentMessage(message.content)
    : null;

  return (
    <article className={`message-card role-${message.role}${isKickoffPrompt ? " kickoff-message" : ""}`}>
      <div className="message-topline">
        <div>
          <strong>
            {isKickoffPrompt ? (
              <span className="autophysicist-wordmark" aria-label="AutoPhysicist-T">
                <span className="autophysicist-wordmark-auto">Auto</span>
                <span className="autophysicist-wordmark-physicist">Physicist</span>
                <span className="autophysicist-wordmark-suffix">-T</span>
              </span>
            ) : label}
          </strong>
          <span>{timestamp}</span>
        </div>
        {uploadDocumentMeta ? (
          <span className="status-badge approved">{uploadDocumentMeta.status}</span>
        ) : message.kind ? (
          <span className="kind-pill">{message.kind.replace("_", " ")}</span>
        ) : null}
      </div>
      {uploadDocumentMeta ? (
        <div className="tool-status-card">
          <strong>{uploadDocumentMeta.fileName}</strong>
          <span className="muted">Source file ready</span>
        </div>
      ) : message.toolName === "v4_raw_response" ? (
        <details><summary>Original API response (complete JSON)</summary><pre className="tool-payload">{message.content}</pre></details>
      ) : message.role === "tool" ? (
        <pre className="tool-payload">{message.content}</pre>
      ) : (
        <LatexMessageBlock content={normalizeWorkflowMessageForDisplay(message)} />
      )}
    </article>
  );
}

function shouldDisplayMessage(message: SessionMessage): boolean {
  return !isV4DiagnosticMessage(message) && !(message.role === "tool" && message.toolName === "upload_document");
}

function hasVisibleUploadReadyMessage(session: ResearchSession): boolean {
  return session.messages.some(
    (message) =>
      message.role === "assistant" &&
      /(?:###\s+(?:Reference Intake Completed|Research Contract Completed|Research Target Contract Completed|Source Uploaded)\b|\\subsubsection\*\{(?:Reference Intake Completed|Research Contract Completed|Research Target Contract Completed|Source Uploaded)\})/i.test(message.content),
  );
}

function shouldShowSourceUploadPrompt(session: ResearchSession): boolean {
  if (isV4OriginalSession(session) || isV4DraftSession(session) || isLightweightSession(session)) return false;
  return session.documents.length > 0 && !hasVisibleUploadReadyMessage(session);
}

function SourceUploadPromptCard({ session }: { session: ResearchSession }) {
  const latestDocument = session.documents[0];
  const timestamp = latestDocument?.uploadedAt
    ? new Date(latestDocument.uploadedAt).toLocaleTimeString()
    : new Date(session.updatedAt).toLocaleTimeString();
  const content = [
    "### Reference Intake Completed",
    "Completed stage: Reference Intake.",
    latestDocument ? `Source file: ${latestDocument.name}` : "Source file received.",
    "",
    session.autoResearchEnabled
      ? "Auto Research is On. If the canonical workflow is still running, wait for the next completion message."
      : "Auto Research is Off, so I paused after receiving the source.",
    "",
    "> Next step: reply `continue` or `1` to start Source Resolution and Source Digest. You can also upload more files before continuing.",
  ].join("\n");

  return (
    <article className="message-card role-assistant">
      <div className="message-topline">
        <div>
          <strong className="autophysicist-wordmark">
            <span className="autophysicist-wordmark-auto">Auto</span>
            <span className="autophysicist-wordmark-physicist">Physicist</span>
          </strong>
          <span>{timestamp}</span>
        </div>
        <span className="status-badge approved">Ready</span>
      </div>
      <LatexMessageBlock content={content} />
    </article>
  );
}

function formatDocumentStats(document: SessionDocument): string {
  if (isV4DraftDocument(document)) return `${document.v4DraftFile.rawBytes} bytes · editable draft source`;
  if (isV4OriginalDocument(document)) return `${document.v4Document.rawBytes} bytes${document.v4Document.pageCount === null ? "" : ` · ${document.v4Document.pageCount} pages`}`;
  if (document.fileType === "csv" || document.fileType === "tsv") {
    const rows = typeof document.rowCount === "number" ? `${document.rowCount.toLocaleString()} rows` : "tabular data";
    const columns = document.columnNames?.length ? `${document.columnNames.length} cols` : "columns unknown";
    return `${rows} | ${columns} | ${document.charCount.toLocaleString()} chars`;
  }
  if (document.fileType === "image") {
    return `image | ${document.charCount.toLocaleString()} chars`;
  }
  if (document.fileType === "source") {
    return `source | ${document.charCount.toLocaleString()} chars`;
  }
  return `${document.pageCount} pages | ${document.charCount.toLocaleString()} chars`;
}

function formatGenerationRunLabel(kind: ResearchWorkflowGenerationRunState["kind"]): string {
  switch (kind) {
    case "calculation_need_check":
      return "Calculation-Need Check";
    case "derivation_review":
      return "Derivation Review";
    case "data_need_check":
      return "Data-Need Check";
    case "data_contract":
      return "Data Contract";
    case "data_auto_acquisition":
      return "Data Auto Acquisition";
    case "data_intake_validation":
      return "Data Intake Validation";
    case "claim_evidence_contract":
    case "research_target_contract":
      return "Research Contract";
    case "idea_generation":
      return "Idea Generation";
    case "idea_check":
      return "Novelty Context Check";
    case "idea_confirm":
      return "Idea Selection";
    case "program_plan":
      return "Programming Plan";
    case "program":
      return "Code Generation";
    default:
      return kind
        .split("_")
        .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : part))
        .join(" ");
  }
}

function formatGenerationRunProgress(run: ResearchWorkflowGenerationRunState): string {
  const progress = run.progress;
  if (!progress) return "";
  const parts: string[] = [];
  if (progress.total > 0) {
    const authored = Math.min(progress.authored ?? progress.completed, progress.total);
    const accepted = Math.min(progress.accepted ?? progress.completed, progress.total);
    parts.push(`${authored}/${progress.total} authored`);
    parts.push(`${accepted}/${progress.total} accepted`);
  } else if (progress.phase) {
    parts.push(progress.phase.replace(/_/g, " "));
  }
  if ((progress.reused ?? 0) > 0) {
    parts.push(`${progress.reused} reused`);
  }
  if (progress.activeItem) {
    parts.push(progress.activeItem.split(/[\\/]/).filter(Boolean).pop() || progress.activeItem);
  }
  return parts.join(" | ");
}

function getGenerationRunNavigatorSubactivityLabel(
  run: ResearchWorkflowGenerationRunState | null | undefined,
): string | null {
  if (run?.status !== "running") return null;
  switch (run.activity) {
    case "waiting_for_model":
      return "waiting for model";
    case "resuming":
      return "resuming checkpoints";
    case "finalizing":
      return "finalizing";
    case "paused":
      return "paused";
    default:
      return null;
  }
}

function formatGenerationRunActivity(run: ResearchWorkflowGenerationRunState): string {
  return getGenerationRunNavigatorSubactivityLabel(run) ?? "active";
}

function getDefaultRequestTimeoutSeconds(configuredTimeoutSeconds: number): number {
  return Number.isFinite(configuredTimeoutSeconds) && configuredTimeoutSeconds > 0
    ? configuredTimeoutSeconds
    : DEFAULT_REQUEST_TIMEOUT_SECONDS;
}

function shouldAcceptSessionSnapshot(
  current: ResearchSession | null,
  incoming: ResearchSession,
): boolean {
  if (!current || current.id !== incoming.id) {
    return true;
  }
  // Draft revisions and scientific journal revisions are different domains. A real
  // activation may start at journal revision zero; an old draft can never replace it.
  if ("v4Draft" in current && "v4Projection" in incoming) return true;
  if ("v4Projection" in current && "v4Draft" in incoming) return false;

  const currentRevision = Math.max(0, Number(current.workflowRevision ?? 0) || 0);
  const incomingRevision = Math.max(0, Number(incoming.workflowRevision ?? 0) || 0);
  if (incomingRevision !== currentRevision) {
    return incomingRevision > currentRevision;
  }

  const currentUpdatedAt = Date.parse(current.updatedAt || "");
  const incomingUpdatedAt = Date.parse(incoming.updatedAt || "");
  if (!Number.isFinite(currentUpdatedAt) || !Number.isFinite(incomingUpdatedAt)) {
    return true;
  }
  return incomingUpdatedAt >= currentUpdatedAt;
}

function formatElapsedTime(totalSeconds: number): string {
  const boundedSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(boundedSeconds / 60);
  const seconds = boundedSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function hasUploadedResearchSource(session?: ResearchSession | null): boolean {
  return Boolean(
    session?.documents.some((document) => !["csv", "tsv", "data"].includes(document.fileType ?? "")),
  );
}

function normalizeSkeletonCompletedStageLabel(label: string): string {
  return label
    .trim()
    .replace(/[`*_#>]+/g, "")
    .replace(/[\s_]+/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function getSkeletonStageIndex(stageId: string): number {
  return (SKELETON_STAGE_IDS as readonly string[]).indexOf(stageId);
}

function hasCompletedNoveltyContextCheck(session: ResearchSession): boolean {
  const checkedLedgerStatuses = new Set([
    "prior_art_passed",
    "prior_art_unverified",
    "prior_art_provisional",
    "prior_art_rejected",
  ]);
  return (
    Boolean(session.workflow.noveltyContextCheckPath || session.workflow.researchTargetContractPath) ||
    session.workflow.ideaLedger.some((entry) => checkedLedgerStatuses.has(entry.status)) ||
    [
      "idea_check_confirmation",
      "idea_scoring_choice",
      "user_scoring",
      "idea_selection",
      "idea_custom_confirmation",
      "idea_selected",
      "plan_feedback_choice",
      "plan_user_feedback",
      "plan_selection",
      "plan_custom_confirmation",
      "plan_selected",
      "derivation_feedback_choice",
      "derivation_user_feedback",
      "data_feedback_choice",
      "data_revision",
      "data_user_feedback",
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
      "journal_fit_review",
      "paper_feedback_choice",
      "paper_user_feedback",
      "paper_scoring_choice",
      "paper_user_scoring",
      "export_complete",
      "final_report",
    ].includes(session.workflow.stage)
  );
}

function computationReviewAllowsWorkflowProgress(session?: ResearchSession | null): boolean {
  return session?.workflow.computationReview?.status === "passed";
}

function programExecutionCompleted(session?: ResearchSession | null): boolean {
  return Boolean(
    session && (
      session.workflow.programRun?.status === "completed" ||
      session.workflow.programCheck?.status === "execution_complete" ||
      session.workflow.programCheck?.status === "research_pass" ||
      session.workflow.programCheck?.status === "passed"
    ),
  );
}

function getPendingWorkflowRepairStageId(session?: ResearchSession | null): SkeletonFlowStageId | null {
  if (!session) {
    return null;
  }

  const workflow = session.workflow;
  // A recorded receipt means the repair target has already produced its replacement artifact.
  // The packet remains attached for provenance and downstream review, but it must not pin the navigator.
  if (workflow.activeRepairPacket?.status === "active") {
    const normalizedRoute = normalizeSkeletonCompletedStageLabel(workflow.activeRepairPacket.targetRoute);
    const routedStage = SKELETON_COMPLETED_STAGE_LABELS[normalizedRoute];
    if (routedStage) {
      return routedStage;
    }
  }
  if (workflow.derivationPlanRepairPending) {
    return "derivation_plan";
  }
  if (workflow.manuscriptDraftRepairPending) {
    return "manuscript_draft";
  }

  // Code-generation integration reviews may route to any upstream owner. The API artifact is
  // retained until that owner saves a replacement, so it is a stronger current-position signal
  // than historical completion messages or superseded downstream artifacts.
  if (workflow.programGenerationUpstreamRepairArtifact && workflow.programGenerationUpstreamRepairRoute) {
    const normalizedRoute = normalizeSkeletonCompletedStageLabel(workflow.programGenerationUpstreamRepairRoute);
    return SKELETON_COMPLETED_STAGE_LABELS[normalizedRoute] ?? null;
  }

  return null;
}

function getWorkflowProgressCapStageId(session: ResearchSession): typeof SKELETON_FLOW_STAGES[number]["id"] | null {
  const workflow = session.workflow;
  const workflowStage = workflow.stage as string;

  if (workflowStage === "data_contract" && !workflow.dataContractPath) {
    return "data_need_check";
  }
  if (workflowStage === "data_auto_acquisition" && !workflow.dataAutoAcquisitionPath && !workflow.dataAutoAcquisition) {
    return "data_contract";
  }
  if (workflowStage === "data_intake_validation" && !workflow.dataIntakeValidationPath && !workflow.dataIntakeValidation) {
    return "data_auto_acquisition";
  }

  if (workflowStage === "idea_generation_confirmation" && !workflow.noveltyContextCheckPath) {
    return "idea_generation";
  }
  if (workflowStage === "idea_check_confirmation" && !workflow.selectedIdeaId && !workflow.researchTargetContractPath) {
    return "novelty_context_check";
  }
  if (workflowStage === "idea_confirm_selection" && !workflow.researchTargetContractPath) {
    return "idea_confirmation";
  }
  if (workflowStage === "idea_selected" && workflow.researchTargetContractPath && !workflow.claimEvidenceContractPath) {
    return "research_target_contract";
  }

  if (!workflow.researchTargetContractPath && !workflow.selectedIdeaId) {
    if (workflow.noveltyContextCheckPath) {
      return "novelty_context_check";
    }
    if (workflow.ideas.length) {
      return "idea_generation";
    }
  }
  if (workflow.researchTargetContractPath && !workflow.claimEvidenceContractPath && !workflow.claimEvidenceContract) {
    return "research_target_contract";
  }
  if ((workflow.claimEvidenceContractPath || workflow.claimEvidenceContract) && !workflow.dataNeedCheckPath && !workflow.dataNeedCheck) {
    return "research_target_contract";
  }
  if ((workflow.dataNeedCheckPath || workflow.dataNeedCheck) && !workflow.dataContractPath) {
    return "data_need_check";
  }
  if (workflow.dataContractPath && !workflow.dataAutoAcquisitionPath && !workflow.dataIntakeValidationPath) {
    return "data_contract";
  }
  if ((workflow.dataAutoAcquisitionPath || workflow.dataAutoAcquisition) && !workflow.dataIntakeValidationPath && !workflow.dataIntakeValidation) {
    return "data_auto_acquisition";
  }
  if ((workflow.dataIntakeValidationPath || workflow.dataIntakeValidation) && !workflow.plans.length && !workflow.selectedPlanId) {
    return "data_intake_validation";
  }
  if (workflowStage === "plan_selection" && (workflow.plans.length || workflow.selectedPlanId)) {
    return "derivation_plan";
  }
  if (
    workflow.selectedPlanId &&
    !workflow.derivations.length &&
    !workflow.topDerivationId &&
    workflowStage === "plan_selected"
  ) {
    return "derivation_plan";
  }
  if (workflowStage === "program_plan_feedback_choice" || workflowStage === "program_plan_user_feedback") {
    return "programming_plan";
  }
  if (workflowStage === "program_data_preparation") {
    return "program_data_preparation";
  }
  if (
    workflowStage === "program_feedback_choice" ||
    workflowStage === "program_user_feedback" ||
    workflowStage === "program_scoring_choice" ||
    workflowStage === "program_user_scoring"
  ) {
    return workflow.programs.length || workflow.topProgramId
      ? "program_execution"
      : "program_data_preparation";
  }
  if (workflowStage === "computation_review" && !computationReviewAllowsWorkflowProgress(session)) {
    return "program_execution";
  }
  if (workflow.computationReview && !computationReviewAllowsWorkflowProgress(session)) {
    if (workflowStage === "program_plan_feedback_choice" || workflowStage === "program_plan_user_feedback") {
      return "programming_plan";
    }
    if (workflowStage === "program_data_preparation") {
      return "program_data_preparation";
    }
    if (
      workflowStage === "program_feedback_choice" ||
      workflowStage === "program_user_feedback" ||
      workflowStage === "program_scoring_choice" ||
      workflowStage === "program_user_scoring"
    ) {
      return workflow.programs.length || workflow.topProgramId
        ? "program_execution"
        : "program_data_preparation";
    }
    return "program_execution";
  }

  return null;
}

function getManualSkeletonCompletedIndex(session?: ResearchSession | null): number {
  if (!session) {
    return -1;
  }

  if (session.workflowProjection) {
    return session.workflowProjection.stages.reduce((highest, stage) => {
      if (stage.status !== "done" && stage.status !== "skipped") {
        return highest;
      }
      return Math.max(highest, getSkeletonStageIndex(stage.id));
    }, -1);
  }

  let completedIndex = -1;
  for (const message of session.messages) {
    if (message.role !== "assistant") {
      continue;
    }

    const matches = [
      ...message.content.matchAll(/Completed stage:\s*([^\n.]+)/gi),
      ...message.content.matchAll(/^###\s*([^\n#]+?)\s+Completed\b/gim),
      ...message.content.matchAll(/\\subsubsection\*\{([^{}]+?)\s+Completed\}/gim),
    ];
    for (const match of matches) {
      const label = normalizeSkeletonCompletedStageLabel(match[1] ?? "");
      const stageId = SKELETON_COMPLETED_STAGE_LABELS[label];
      if (!stageId) {
        continue;
      }
      completedIndex = Math.max(completedIndex, getSkeletonStageIndex(stageId));
    }
  }

  if (
    session.workflow.topicSummary?.trim() ||
    (session.workflow.generationRun?.kind === "topic" && session.workflow.generationRun.status === "completed")
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("source_resolution_digest"));
  }
  if (session.workflow.sourceFormulaLedgerPath) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("source_formula_ledger"));
  }
  if (session.workflow.literatureReferences.length || session.workflow.literatureSurveyPdfPath) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("literature_survey"));
  }
  if (session.workflow.ideas.length) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("idea_generation"));
  }
  if (hasCompletedNoveltyContextCheck(session)) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("novelty_context_check"));
  }
  if (session.workflow.selectedIdeaId || session.workflow.researchTargetContractPath) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("idea_confirmation"));
  }
  if (
    session.workflow.researchTargetContractPath &&
    (session.workflow.claimEvidenceContractPath || session.workflow.claimEvidenceContract)
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("research_target_contract"));
  }
  if (session.workflow.dataNeedCheckPath || session.workflow.dataNeedCheck) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("data_need_check"));
  }
  if (
    session.workflow.stage === "data_contract" ||
    session.workflow.stage === "data_auto_acquisition" ||
    session.workflow.dataAutoAcquisitionPath ||
    session.workflow.dataIntakeValidationPath ||
    session.workflow.dataIntakeValidation
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("data_contract"));
  }
  if (session.workflow.dataAutoAcquisitionPath || session.workflow.dataAutoAcquisition) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("data_auto_acquisition"));
  }
  if (session.workflow.dataIntakeValidationPath || session.workflow.dataIntakeValidation) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("data_intake_validation"));
  }
  if (session.workflow.plans.length || session.workflow.selectedPlanId) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("derivation_plan"));
  }
  if (session.workflow.derivations.length || session.workflow.topDerivationId) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("derivation_execution"));
  }
  if (session.workflow.stage === "calculation_need_check") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("derivation_review"));
  }
  if (
    session.workflow.calculationNeedCheckPath ||
    session.workflow.calculationNeedCheck ||
    session.workflow.stage === "program_plan_feedback_choice" ||
    session.workflow.stage === "program_plan_user_feedback"
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("calculation_need_check"));
  }
  if (session.workflow.programPlans.length || session.workflow.topProgramPlanId) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("programming_plan"));
  }
  if (session.workflow.programDataPreparationPath || session.workflow.programDataPreparationJsonPath || session.workflow.programDataBindingManifestPath) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("program_data_preparation"));
  }
  if (
    session.workflow.programRun?.status === "completed" ||
      session.workflow.programCheck?.status === "execution_complete" ||
      session.workflow.programCheck?.status === "research_pass" ||
      session.workflow.programCheck?.status === "passed"
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("program_execution"));
  }
  if (
    computationReviewAllowsWorkflowProgress(session) &&
      (session.workflow.computationReviewPath || session.workflow.computationReview || session.workflow.stage === "computation_review")
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("computation_review"));
  }
  if (session.workflow.claimReconciliationPath || session.workflow.claimReconciliation || session.workflow.stage === "claim_reconciliation") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("evidence_synthesis"));
  }
  if (session.workflow.manuscriptDraftPath || session.workflow.manuscriptDraftTexPath || session.workflow.stage === "manuscript_draft") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("manuscript_draft"));
  }
  if (session.workflow.manuscriptReviewPath || session.workflow.manuscriptReview || session.workflow.stage === "manuscript_review") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("manuscript_review"));
  }
  if (session.workflow.journalFitReviewPath || session.workflow.journalFitReview || session.workflow.stage === "journal_fit_review") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("journal_fit_review"));
  }
  if (session.workflow.finalReportPath || session.workflow.finalReport || session.workflow.stage === "final_report") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("final_report"));
  }

  const capStageId = getWorkflowProgressCapStageId(session);
  if (capStageId) {
    completedIndex = Math.min(completedIndex, getSkeletonStageIndex(capStageId));
  }

  // Authoritative floor: the durable workflow.stage always pins progress to at least its
  // corresponding skeleton stage, so a stale/orphan program-stage cap (or missing message
  // labels) can never leave a terminal/advanced stage (e.g. final_report) stuck at an earlier
  // program phase such as Program Execution while its figure outputs are still pending.
  const floorStageId = WORKFLOW_STAGE_SKELETON_FLOOR[session.workflow.stage];
  if (floorStageId) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex(floorStageId));
  }

  // An API-directed upstream repair makes every retained artifact at and after the repair target
  // historical evidence, not current progress. Keep the target itself active until its replacement
  // is saved, even when older messages say a downstream stage was completed.
  const repairStageId = getPendingWorkflowRepairStageId(session);
  if (repairStageId) {
    completedIndex = Math.min(completedIndex, getSkeletonStageIndex(repairStageId) - 1);
  }

  return completedIndex;
}

function getRunningSkeletonStageId(session?: ResearchSession | null): typeof SKELETON_FLOW_STAGES[number]["id"] | null {
  if (!session) {
    return null;
  }

  if (session.workflow.generationRun?.status === "running") {
    switch (session.workflow.generationRun.kind) {
      case "topic":
        return "source_resolution_digest";
      case "literature":
        return "literature_survey";
      case "idea_generation":
      case "idea":
        return "idea_generation";
      case "idea_check":
        return "novelty_context_check";
      case "idea_confirm":
        return "idea_confirmation";
      case "research_target_contract":
        return "research_target_contract";
      case "claim_evidence_contract":
        return "research_target_contract";
      case "data_need_check":
        return "data_need_check";
      case "data_contract":
        return "data_contract";
      case "data_auto_acquisition":
        return "data_auto_acquisition";
      case "data_intake_validation":
        return "data_intake_validation";
      case "plan":
        return "derivation_plan";
      case "derivation":
        return "derivation_execution";
      case "derivation_review":
        return "derivation_review";
      case "calculation_need_check":
        return "calculation_need_check";
      case "program_plan":
        return "programming_plan";
      case "program":
        return "program_execution";
      case "computation_review":
        return "computation_review";
      case "evidence_ledger":
      case "claim_reconciliation":
        return "evidence_synthesis";
      case "manuscript_draft":
        return "manuscript_draft";
      case "manuscript_review":
        return "manuscript_review";
      case "journal_fit_review":
      case "export":
        return "journal_fit_review";
      case "final_report":
        return "final_report";
      default:
        return null;
    }
  }

  if (session.workflow.programRun?.status === "running") {
    return "program_execution";
  }

  if (session.workflow.paperRun?.status === "running") {
    return "manuscript_draft";
  }

  return null;
}

function hasDerivationReviewNoEffectiveChangeDecision(session?: ResearchSession | null): boolean {
  const workflow = session?.workflow;
  const decision = workflow?.pendingValidationGateDecision;
  const marker = decision?.noEffectiveChange;
  const packet = workflow?.activeRepairPacket;
  const run = workflow?.generationRun;
  // Presentation only: the engine additionally verifies the immutable snapshot
  // and exact authority bytes before restoring or continuing this narrow route.
  return Boolean(
    decision?.gateId === "derivation_review" && decision.continueStage === "calculation_need_check" &&
    marker && packet?.sourceGateId === "derivation_review" && packet.status === "active" &&
    packet.targetStage === "idea_selected" &&
    packet.derivationReviewContinuationSnapshot?.schemaVersion === "derivation-review-repair-continuation-v1" &&
    packet.repairId === marker.repairId && packet.packetSha256 === marker.packetSha256 &&
    run?.id === marker.runId && run.kind === "research_target_contract" &&
    run.status === "stopped" && Boolean(run.finishedAt) && run.finishedAt === marker.recordedAt,
  );
}

function getSkeletonFlowBadge(session?: ResearchSession | null): string {
  if (session?.workflow.candidateNoveltyClosure?.status === "closed") {
    return "Internally closed / no publishable target";
  }
  if (session?.workflowProjection) {
    return session.workflowProjection.badge;
  }
  const pendingDecision = session?.workflow.pendingValidationGateDecision;
  if (pendingDecision) {
    if (pendingDecision.gateId === "data_intake_validation" && pendingDecision.noEffectiveChange) {
      return "Data Intake Validation repair paused / no effective change";
    }
    if (pendingDecision.gateId === "derivation_review" && hasDerivationReviewNoEffectiveChangeDecision(session)) {
      return "Derivation Review repair paused / no effective change";
    }
    return `${pendingDecision.gateLabel} repair decision`;
  }
  if (session?.workflow.noveltyContextRouteRetryRequired) {
    return "Novelty Context Check route required";
  }
  if (session?.workflow.publicationViabilityRouteRetryRequired) {
    return "Publication Viability route required";
  }
  const runningStageId = getRunningSkeletonStageId(session);
  if (runningStageId) {
    return SKELETON_FLOW_STAGES.find((stage) => stage.id === runningStageId)?.label ?? "Running";
  }
  const repairStageId = getPendingWorkflowRepairStageId(session);
  if (repairStageId) {
    return SKELETON_FLOW_STAGES.find((stage) => stage.id === repairStageId)?.label ?? "Upstream repair";
  }
  if (session && dataNeedCheckRoutingHold(session.workflow)) return "Data-Need Check";

  const manualCompletedIndex = getManualSkeletonCompletedIndex(session);
  if (!hasUploadedResearchSource(session)) {
    return "Waiting for source";
  }
  const nextStage = SKELETON_FLOW_STAGES[manualCompletedIndex + 1];
  return nextStage ? nextStage.label : "Flow complete";
}

function getSkeletonFlowStageDisplayStatus(
  session: ResearchSession | null | undefined,
  stageId: string,
  stageIndex: number,
): "done" | "current" | "failed" | "skipped" | "upcoming" {
  const closureStage = candidateNoveltyClosureStage(session?.workflow, stageId, hasUploadedResearchSource(session));
  if (closureStage) return closureStage.status;
  const projectedStage = session?.workflowProjection?.stages.find((stage) => stage.id === stageId);
  if (projectedStage) {
    return projectedStage.status;
  }
  const isSkipped = (): boolean => {
    if (!session) {
      return false;
    }
    const workflow = session.workflow;
    if (
      workflow.calculationNeedCheck?.status === "no_calculation_required" &&
      NO_CALCULATION_PROGRAM_STAGE_IDS.has(stageId)
    ) {
      return true;
    }
    if (stageId === "data_auto_acquisition") {
      const downstreamReached = Boolean(
        workflow.dataIntakeValidationPath ||
          workflow.dataIntakeValidation ||
          workflow.plans.length ||
          workflow.selectedPlanId,
      );
      return downstreamReached && !workflow.dataAutoAcquisitionPath && !workflow.dataAutoAcquisition;
    }
    return false;
  };
  const figureOutputBlocked = Boolean(
    session &&
      stageId === "program_execution" &&
      programExecutionCompleted(session) &&
      workflowExpectsProgramFigures(session) &&
      !getWorkflowProgramFigurePath(session),
  );
  const pendingGateId = session?.workflow.pendingValidationGateDecision?.gateId;
  if (pendingGateId) {
    const pendingStageId = VALIDATION_GATE_SKELETON_STAGE[pendingGateId];
    const pendingStageIndex = getSkeletonStageIndex(pendingStageId);
    if (stageId === pendingStageId) {
      return "failed";
    }
    if (stageIndex < pendingStageIndex) {
      return isSkipped() ? "skipped" : "done";
    }
    return "upcoming";
  }
  const missingRouteStageId = session?.workflow.noveltyContextRouteRetryRequired
    ? "novelty_context_check"
    : session?.workflow.publicationViabilityRouteRetryRequired
      ? "research_target_contract"
      : null;
  if (missingRouteStageId) {
    const missingRouteStageIndex = getSkeletonStageIndex(missingRouteStageId);
    if (stageId === missingRouteStageId) {
      return "failed";
    }
    if (stageIndex < missingRouteStageIndex) {
      return isSkipped() ? "skipped" : "done";
    }
    return "upcoming";
  }
  if (figureOutputBlocked) {
    return "failed";
  }
  const runningStageId = getRunningSkeletonStageId(session);
  if (runningStageId) {
    const runningStageIndex = getSkeletonStageIndex(runningStageId);
    if (stageId === runningStageId) {
      return "current";
    }
    if (stageIndex < runningStageIndex && isSkipped()) {
      return "skipped";
    }
    return stageIndex < runningStageIndex ? "done" : "upcoming";
  }

  const repairStageId = getPendingWorkflowRepairStageId(session);
  if (repairStageId) {
    const repairStageIndex = getSkeletonStageIndex(repairStageId);
    if (stageId === repairStageId) {
      return "current";
    }
    if (stageIndex < repairStageIndex) {
      return isSkipped() ? "skipped" : "done";
    }
    return "upcoming";
  }
  if (session && dataNeedCheckRoutingHold(session.workflow)) {
    const dataNeedIndex = getSkeletonStageIndex("data_need_check");
    if (stageId === "data_need_check") return "current";
    return stageIndex < dataNeedIndex ? (isSkipped() ? "skipped" : "done") : "upcoming";
  }

  const manualCompletedIndex = getManualSkeletonCompletedIndex(session);
  if (!hasUploadedResearchSource(session)) {
    return stageIndex === 0 ? "current" : "upcoming";
  }
  const completedIndex = Math.max(manualCompletedIndex, 0);
  if (stageIndex <= completedIndex) {
    if (isSkipped()) {
      return "skipped";
    }
    return "done";
  }
  return stageIndex === completedIndex + 1 ? "current" : "upcoming";
}

function getSkeletonFlowStageStatusLabel(
  session: ResearchSession | null | undefined,
  stageId: string,
  status: "done" | "current" | "failed" | "skipped" | "upcoming",
): string {
  const closureStage = candidateNoveltyClosureStage(session?.workflow, stageId, hasUploadedResearchSource(session));
  if (closureStage) return closureStage.statusLabel;
  const projectedStage = session?.workflowProjection?.stages.find((stage) => stage.id === stageId);
  if (projectedStage) {
    return projectedStage.statusLabel;
  }
  const ideaSelection = session?.workflow.ideaSelectionContract;
  const constituentCount = ideaSelection?.constituentIdeaIds.length ?? 0;
  if (status === "failed") {
    const pendingDecision = session?.workflow.pendingValidationGateDecision;
    if (stageId === "data_intake_validation" && pendingDecision?.gateId === "data_intake_validation" && pendingDecision.noEffectiveChange) {
      return `paused / no effective change / budget ${pendingDecision.automaticRepairRounds}/${pendingDecision.maxAutomaticRepairRounds} used`;
    }
    if (stageId === "derivation_review" && pendingDecision?.gateId === "derivation_review" && hasDerivationReviewNoEffectiveChangeDecision(session)) {
      return `paused / no effective change / budget ${pendingDecision.automaticRepairRounds}/${pendingDecision.maxAutomaticRepairRounds} used`;
    }
    if (stageId === "data_need_check" && session?.workflow.pendingValidationGateDecision?.gateId === "data_need_check") {
      return "needs repair / automatic 1/1 exhausted";
    }
    return stageId === "program_execution" && session && programExecutionCompleted(session)
      ? "needs figure outputs"
      : "needs repair";
  }
  if (status === "skipped") {
    return "skipped";
  }
  if (status === "upcoming") {
    if (
      stageId === "idea_confirmation" &&
      ideaSelection?.selectionMode === "composite" &&
      session?.workflow.researchTargetNoveltyCheckRequired
    ) {
      return `combined ${constituentCount} ideas / awaiting target review`;
    }
    return "waiting";
  }
  if (status === "current") {
    if (stageId === "data_need_check" && session) {
      const hold = dataNeedCheckRoutingHold(session.workflow);
      if (hold) {
        if (hold.kind === "invalid") return "held / route conflict";
        return (session.workflow.validationGateRepairRounds?.data_need_check ?? 0) >= 1
          ? "repair exhausted / automatic 1/1"
          : "repair ready / automatic 0/1";
      }
    }
    const subactivityLabel = getGenerationRunNavigatorSubactivityLabel(
      session?.workflow.generationRun,
    );
    if (subactivityLabel) {
      return subactivityLabel;
    }
    if (
      stageId === "idea_confirmation" &&
      ideaSelection?.journalLevelPotential === "regenerate_required"
    ) {
      return "regeneration required";
    }
    if (
      stageId === "novelty_context_check" &&
      ideaSelection?.selectionMode === "composite" &&
      session?.workflow.researchTargetNoveltyCheckRequired
    ) {
      return `reviewing combined ${constituentCount}-idea target`;
    }
    return SKELETON_STAGE_ACTIVE_LABELS[stageId] ?? "active";
  }

  if (stageId === "data_need_check" && session?.workflow.continuedValidationGateIds?.includes("data_need_check")) {
    return "assessed / unresolved caveat";
  }
  if (stageId === "derivation_review" && session?.workflow.continuedValidationGateIds?.includes("derivation_review")) {
    return "reviewed / continued with caveat";
  }

  switch (stageId) {
    case "program_execution":
      return session?.workflow.programRun?.issues?.length
        ? "completed / issues recorded"
        : "completed";
    case "idea_confirmation":
      if (ideaSelection) {
        if (ideaSelection.journalLevelPotential === "regenerate_required") {
          return "regeneration required";
        }
        return ideaSelection.selectionMode === "composite"
          ? `combined ${constituentCount} ideas`
          : "selected 1 idea";
      }
      return SKELETON_STAGE_DONE_LABELS[stageId] ?? "completed";
    default:
      return SKELETON_STAGE_DONE_LABELS[stageId] ?? "completed";
  }
}

function getSkeletonComposerPlaceholder(session?: ResearchSession | null): string {
  if (!session) {
    return "Upload a source paper or paste an arXiv ID...";
  }
  if (isLightweightSession(session)) return lightweightComposerPlaceholder(session);

  // A v4 projection must never inherit v3 rerun or upstream-repair instructions.
  if ("v4Projection" in session && isV4OriginalSession(session)) {
    const checkpoint = session.v4Projection;
    if (checkpoint.terminalKind || checkpoint.status === "terminal") {
      return "This research task is closed. Start a new task for further investigation; its accepted evidence remains preserved.";
    }
    if (workspaceRuntime(session)?.busy) {
      return "AutoPhysicist is running the current stage. Wait for its result, or use Stop to interrupt the current request.";
    }
    if (checkpoint.status === "paused") {
      return "This task is paused at its saved checkpoint. Type 1 or Continue, then Send, to continue with the recorded budgets.";
    }
    if (checkpoint.activeAttemptId) {
      return "The current stage has a pending API request. Wait for its response, or stop the current request before continuing.";
    }
    const stageLabel = SKELETON_FLOW_STAGES.find(stage => stage.id === checkpoint.stageId)?.label ?? "the current stage";
    return `Type 1 or Continue, then Send, to proceed to ${stageLabel} from the current checkpoint. Accepted stages remain frozen.`;
  }
  if ("v4Draft" in session && isV4DraftSession(session)) {
    return session.documents.length
      ? "Source files are ready. Type 1 or Continue, then Send, to start the research workflow, or add source files before starting."
      : "Upload a TeX/PDF source file or paste an arXiv ID...";
  }

  const candidateControlHint = candidateNoveltyControlHint(session.workflow);
  if (session.workflow.candidateNoveltyClosure?.status === "closed") return candidateControlHint!;

  const hasSource = hasUploadedResearchSource(session);
  const isRunning =
    session.workflow.generationRun?.status === "running" ||
    session.workflow.programRun?.status === "running" ||
    session.workflow.paperRun?.status === "running";
  if (isRunning) {
    return "AutoPhysicist is running the current stage. Please wait for the stage-completion message...";
  }

  if (!hasSource) {
    return "Upload a TeX/PDF source file or paste an arXiv ID...";
  }

  const dataNeedRoutingHint = dataNeedCheckRoutingControlHint(session.workflow);
  if (dataNeedRoutingHint) return dataNeedRoutingHint;

  const pendingDecision = session.workflow.pendingValidationGateDecision;
  if (pendingDecision) {
    if (candidateControlHint) return candidateControlHint;
    if (pendingDecision.gateId === "data_intake_validation" && pendingDecision.noEffectiveChange) {
      return `Data Intake Validation repair made no effective change (${pendingDecision.automaticRepairRounds}/${pendingDecision.maxAutomaticRepairRounds} budget used; this attempt consumed no round). Reply continue or 1 to abandon this unfinished repair and move to Derivation with the original non-passing finding and caveat; reply rerun or 2 to retry the same repair packet. The budget stays unchanged. Auto Research waits for your explicit choice.`;
    }
    if (pendingDecision.gateId === "derivation_review" && hasDerivationReviewNoEffectiveChangeDecision(session)) {
      return `Derivation Review repair made no effective change (${pendingDecision.automaticRepairRounds}/${pendingDecision.maxAutomaticRepairRounds} budget used; this attempt consumed no round). Reply continue or 1 to abandon this unfinished repair and move to Calculation-Need Check with the original failed Review and caveat. The complete Plan, derivation, Source and Data evidence remain preserved in the bound snapshot; continuing restores that unchanged chain, not a scientific pass or permission to use failed load-bearing equations. Reply rerun or 2 to retry the same repair packet. The budget stays unchanged. Auto Research waits for your explicit choice.`;
    }
    if (pendingDecision.gateId === "calculation_need_check") {
      return "Reply 1 to close this blocked calculation route with an internal Final Report, or 2 to run its API-recommended upstream repair again. No journal readiness is implied.";
    }
    return `Reply 1 to continue with the unresolved ${pendingDecision.gateLabel} caveat, or 2 to execute its API-recommended repair route.`;
  }
  if (session.workflow.noveltyContextRouteRetryRequired) {
    return "Reply rerun or 2 to rerun Novelty Context Check and request its missing structured repair route.";
  }
  if (session.workflow.publicationViabilityRouteRetryRequired) {
    return "Reply rerun or 2 to regenerate the Research Contract target definition with a complete publication-viability verdict and route.";
  }
  const repairStageId = getPendingWorkflowRepairStageId(session);
  if (repairStageId) {
    const repairStageLabel = SKELETON_FLOW_STAGES.find((stage) => stage.id === repairStageId)?.label ?? "the upstream repair stage";
    return `Reply continue or 1 to run the API-directed ${repairStageLabel} repair; reply rerun or 2 to rerun the routing stage.`;
  }

  if (session.workflowProjection?.reason === "gate_decision") {
    const gateStage = session.workflowProjection.stages.find(
      (stage) => stage.id === session.workflowProjection?.activeStageId,
    );
    if (gateStage?.status === "failed") {
      const gateStageLabel = SKELETON_FLOW_STAGES.find((stage) => stage.id === gateStage.id)?.label ?? "current review";
      return `Reply continue or 1 to execute the API-authored repair route from ${gateStageLabel}; reply rerun or 2 to rerun ${gateStageLabel} without changing upstream artifacts.`;
    }
  }

  if (
    session.workflow.ideaSelectionContract?.journalLevelPotential ===
    "regenerate_required"
  ) {
    return "Reply continue or 1 to generate a new strict 5-item candidate board; reply rerun or 2 to rerun Idea Selection against the current candidate board.";
  }

  if (session.workflowProjection?.activeStageId) {
    const nextStageLabel = SKELETON_FLOW_STAGES.find(
      (stage) => stage.id === session.workflowProjection?.activeStageId,
    )?.label;
    if (nextStageLabel) {
      return `Reply continue or 1 to run ${nextStageLabel}; reply rerun or 2 to rerun the current stage.`;
    }
  }

  const completedIndex = Math.max(getManualSkeletonCompletedIndex(session), 0);
  const nextStage = SKELETON_FLOW_STAGES[completedIndex + 1];
  if (nextStage) {
    return `Reply continue or 1 to run ${nextStage.label}; reply rerun or 2 to rerun the current stage.`;
  }

  return "The research workflow is complete. You can ask for a summary or request revisions...";
}

function looksLikeChairAiControlCommand(content: string): boolean {
  const normalized = content.trim().toLowerCase().replace(/\s+/g, " ");
  const stripped = normalized.replace(/^[`"'“”‘’\s,.:;!?-]+|[`"'“”‘’\s,.:;!?-]+$/g, "").trim();
  if (!stripped) {
    return false;
  }

  const phrases = new Set([
    "2",
    "rerun",
    "retry",
    "redo",
    "pause auto research",
    "disable auto research",
    "turn off auto research",
    "stop auto research",
    "manual mode",
    "resume auto research",
    "enable auto research",
    "turn on auto research",
    "continue automatically",
    "full auto",
    "retry this stage",
    "rerun this stage",
    "retry stage",
    "rerun stage",
    "rerun current stage",
    "retry current stage",
    "regenerate top 5",
    "redo top 5",
    "refresh top 5",
    "暂停自动研究",
    "关闭自动研究",
    "停止自动研究",
    "切换手动模式",
    "恢复自动研究",
    "开启自动研究",
    "继续自动研究",
    "全自动研究",
    "重试当前阶段",
    "重跑当前阶段",
    "重跑",
    "重试",
    "重新运行",
    "重新运行这一阶段",
    "重试这一阶段",
    "重新生成top 5",
    "重排top 5",
    "重新生成前五",
  ]);

  return phrases.has(stripped) || phrases.has(stripped.replace(/^please\s+/, ""));
}

const WORKSPACE_PAGES = [
  { id: "research", label: "Research" },
  { id: "projects", label: "Projects" },
  { id: "files", label: "Files & Manuscript" },
  { id: "models", label: "Models" },
  { id: "settings", label: "Settings" },
] as const;
type WorkspacePage = typeof WORKSPACE_PAGES[number]["id"];

type AppearancePreference = "night" | "day" | "system";
const APPEARANCE_STORAGE_KEY = "autophysicist:v4:appearance";

function readAppearancePreference(): AppearancePreference {
  try {
    const saved = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (saved === "night" || saved === "day" || saved === "system") return saved;
  } catch { /* Storage can be unavailable; keep a working in-memory preference. */ }
  return "system";
}

function systemPrefersNight(): boolean {
  try { return window.matchMedia("(prefers-color-scheme: dark)").matches; }
  catch { return false; }
}

export default function App() {
  const [workspacePage, setWorkspacePage] = useState<WorkspacePage>("research");
  const [appearancePreference, setAppearancePreference] = useState<AppearancePreference>(readAppearancePreference);
  const [systemNight, setSystemNight] = useState(systemPrefersNight);
  useEffect(() => {
    let media: MediaQueryList;
    try { media = window.matchMedia("(prefers-color-scheme: dark)"); } catch { return; }
    const update = () => setSystemNight(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  const resolvedAppearance = appearancePreference === "system" ? (systemNight ? "night" : "day") : appearancePreference;
  function handleAppearanceChange(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value as AppearancePreference;
    setAppearancePreference(next);
    try { localStorage.setItem(APPEARANCE_STORAGE_KEY, next); }
    catch { /* Appearance still changes for this page when storage is blocked. */ }
  }
  const [v4Tools, setV4Tools] = useState<"evidence" | null>(null);
  const [v4UploadFile, setV4UploadFile] = useState<File | undefined>(undefined);
  const v4DraftBinding = useRef<{ sessionId: string; attemptId: string | null } | null>(null);
  const activeProjectRef = useRef<string | null>(null);
  const navigationEpoch = useRef(0);
  const creatingProject = useRef(false);
  const projectListRefreshPending = useRef(false);
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<ResearchSession | null>(null);
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [workspacePath, setWorkspacePath] = useState("");
  const [draft, setDraft] = useState("");
  const [editingSessionId, setEditingSessionId] = useState("");
  const [sessionTitleDraft, setSessionTitleDraft] = useState("");
  const [deleteAllConfirmArmed, setDeleteAllConfirmArmed] = useState(false);
  const [selectedModelId, setSelectedModelId] = useState("");
  const [editingModelId, setEditingModelId] = useState<string>("");
  const [modelDraft, setModelDraft] = useState<ModelConfig>(createEmptyDraft());
  const [modelCatalog, setModelCatalog] = useState<ModelCatalogEntry[]>([]);
  const [modelCatalogBusy, setModelCatalogBusy] = useState(false);
  const [modelCatalogStatus, setModelCatalogStatus] = useState("");
  const [modelCatalogStatusTone, setModelCatalogStatusTone] = useState<"success" | "error" | "info">("info");
  const [draggedModelId, setDraggedModelId] = useState("");
  const [dragOverModelId, setDragOverModelId] = useState("");
  const [authorDrafts, setAuthorDrafts] = useState<AuthorProfile[]>([createEmptyAuthorProfile()]);
  const [authorsDirty, setAuthorsDirty] = useState(false);
  const [authorsSaving, setAuthorsSaving] = useState(false);
  const [authorSaveStatus, setAuthorSaveStatus] = useState("");
  const [chairAiPreferenceReady, setChairAiPreferenceReady] = useState(false);
  const [connectionProgress, setConnectionProgress] = useState<StartupConnectionProgress | null>({
    resource: "workspace", phase: "connecting", attempt: 1, maxAttempts: 5,
  });
  const [connectionError, setConnectionError] = useState("");
  const [connectionRetryKey, setConnectionRetryKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sourceUploadStatus, setSourceUploadStatus] = useState("");
  const [sourceUploadStartedAt, setSourceUploadStartedAt] = useState<number | null>(null);
  const [sourceUploadElapsedSeconds, setSourceUploadElapsedSeconds] = useState(0);
  const [error, setError] = useState("");
  const [activeRequestId, setActiveRequestId] = useState("");
  const [configuredRequestTimeoutSeconds, setConfiguredRequestTimeoutSeconds] = useState(
    DEFAULT_REQUEST_TIMEOUT_SECONDS,
  );
  const [configuredWorkflowStepTimeoutSeconds, setConfiguredWorkflowStepTimeoutSeconds] = useState(
    DEFAULT_WORKFLOW_STEP_TIMEOUT_SECONDS,
  );
  const [requestTimeoutSeconds, setRequestTimeoutSeconds] = useState(DEFAULT_REQUEST_TIMEOUT_SECONDS);
  const [requestStartedAt, setRequestStartedAt] = useState<number | null>(null);
  const [requestElapsedSeconds, setRequestElapsedSeconds] = useState(0);
  const [backgroundRunElapsedSeconds, setBackgroundRunElapsedSeconds] = useState(0);
  const [v4Clock, setV4Clock] = useState(Date.now);
  const [v4ExtensionBusy, setV4ExtensionBusy] = useState(false);
  const v4InterruptLock = useRef(false);
  const v4ExtensionLock = useRef(false);
  const requestAbortRef = useRef<AbortController | null>(null);
  const composerFormRef = useRef<HTMLFormElement | null>(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const activeProgramRun: ResearchProgramRunState | null =
    activeSession?.workflow.programRun?.status === "running" ? activeSession.workflow.programRun : null;
  const activePaperRun: ResearchPaperRunState | null =
    activeSession?.workflow.paperRun?.status === "running" ? activeSession.workflow.paperRun : null;
  const activeGenerationRun: ResearchWorkflowGenerationRunState | null =
    activeSession?.workflow.generationRun?.status === "running" ? activeSession.workflow.generationRun : null;
  const authorDraftSessionIdRef = useRef("");
  const authorDraftsRef = useRef<AuthorProfile[]>(authorDrafts);
  const authorsDirtyRef = useRef(false);
  const authorFormRef = useRef<HTMLFormElement | null>(null);
  const activeSessionId = activeSession?.id ?? "";
  const v4Session = getV4OriginalSnapshot(activeSessionId);
  const v4Runtime = workspaceRuntime(activeSession);
  const v4RuntimeBusy = Boolean(v4Runtime?.busy);
  const v4RequestTiming = projectV4RequestTiming(isV4OriginalSession(activeSession) ? activeSession : null, v4Runtime, v4Clock)
    ?? projectV4ExecutionTiming(isV4OriginalSession(activeSession) ? activeSession : null, v4Runtime, v4Clock)
    ?? projectLightweightTiming(isLightweightSession(activeSession) ? activeSession : null, v4Clock);
  const lightweightSession = isLightweightSession(activeSession) ? activeSession : null;
  const lightweightRunInProgress = Boolean(lightweightSession && v4RuntimeBusy);
  const legacyReadOnly = Boolean(activeSession && originalWorkspaceLegacyReadOnly(activeSession.id));
  const activeSessionAuthors = activeSession?.authors;
  const activeSessionAutoResearchEnabled = Boolean(activeSession?.autoResearchEnabled);
  const activeGenerationRunId = activeGenerationRun?.id ?? "";
  const activePaperRunId = activePaperRun?.id ?? "";
  const activeProgramRunId = activeProgramRun?.id ?? "";
  const activeSessionMessageCount = activeSession?.messages.length ?? 0;
  const latestActiveMessageId = activeSessionMessageCount
    ? activeSession?.messages[activeSessionMessageCount - 1]?.id ?? ""
    : "";
  const activeSessionWorkflowStage = activeSession?.workflow.stage ?? "";

  useEffect(() => {
    if (!chairAiPreferenceReady) return;
    const url = new URL(window.location.href);
    if (activeSessionId) url.searchParams.set("session", activeSessionId); else url.searchParams.delete("session");
    window.history.replaceState(null, "", url);
  }, [activeSessionId, chairAiPreferenceReady]);

  function applyActiveSession(nextSession: ResearchSession | null, select = false) {
    if (select) { activeProjectRef.current = nextSession?.id ?? null; navigationEpoch.current += 1; }
    else if (nextSession?.id !== activeProjectRef.current) return;
    if (nextSession && "v4Workspace" in nextSession) {
      const selected = workspaceRuntime(nextSession)?.selectedModelId;
      if (selected) setSelectedModelId(selected);
    }
    setActiveSession((currentSession) => {
      if (!nextSession) {
        return null;
      }
      return shouldAcceptSessionSnapshot(currentSession, nextSession)
        ? nextSession
        : currentSession;
    });
  }

  useEffect(() => {
    authorDraftsRef.current = authorDrafts;
  }, [authorDrafts]);

  const modelCatalogOptions = useMemo(() => {
    const merged = new Map<string, ModelCatalogEntry>();
    for (const entry of modelCatalog) {
      const normalized = createCatalogEntry(entry.id, entry.label);
      if (normalized.id) {
        merged.set(normalized.id, normalized);
      }
    }

    const currentModelId = modelDraft.model.trim();
    if (currentModelId && !merged.has(currentModelId)) {
      merged.set(currentModelId, createCatalogEntry(currentModelId));
    }

    return [...merged.values()].sort((left, right) => left.label.localeCompare(right.label));
  }, [modelCatalog, modelDraft.model]);

  function handlePrimaryModelChange(modelId: string) {
    if (!activeSession || !originalWorkspaceProjectsEnabled()) { setSelectedModelId(modelId); return; }
    setBusy(true); setError("");
    void v4WorkspaceAction(activeSession.id, "model", { modelId }).then(next => {
      applyActiveSession(next); setSelectedModelId(modelId);
    }).catch(caught => setError(caught instanceof Error ? caught.message : String(caught))).finally(() => setBusy(false));
  }

  function resetModelCatalog(modelId = "", status = "") {
    const nextCatalog = modelId.trim() ? [createCatalogEntry(modelId)] : [];
    setModelCatalog(nextCatalog);
    setModelCatalogStatus(status);
    setModelCatalogStatusTone("info");
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { bootstrap, session } = await loadStartupConnection({
          signal: controller.signal,
          onProgress: (progress) => {
            if (!controller.signal.aborted) setConnectionProgress(progress);
          },
        });
        if (controller.signal.aborted) return;
        // Commit hydration only after all initial reads succeed. A failed or
        // cancelled startup must not erase the saved ChairAI preference.
        const storedModelId =
          window.localStorage.getItem(SELECTED_MODEL_STORAGE_KEY) ??
          "";
        const defaultModelId = bootstrap.models.some((model) => model.id === storedModelId)
          ? storedModelId
          : bootstrap.models[0]?.id ?? "";
        setModels(bootstrap.models);
        setSessions(bootstrap.sessions);
        projectListRefreshPending.current = Boolean(bootstrap.projectListDeferred);
        setWorkspacePath(bootstrap.settings.workspacePath);
        setRuntime(bootstrap.runtime);
        const bootstrapRequestTimeoutSeconds = Math.ceil(bootstrap.timeoutPolicy.requestMs / 1000);
        const bootstrapWorkflowStepTimeoutSeconds = Math.ceil(
          bootstrap.timeoutPolicy.workflowStepMs / 1000,
        );
        setConfiguredRequestTimeoutSeconds(bootstrapRequestTimeoutSeconds);
        setConfiguredWorkflowStepTimeoutSeconds(bootstrapWorkflowStepTimeoutSeconds);
        setRequestTimeoutSeconds(bootstrapRequestTimeoutSeconds);
        setSelectedModelId(defaultModelId);
        applyActiveSession(session, true);
        setChairAiPreferenceReady(true);
        setConnectionError("");
        setConnectionProgress(null);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setConnectionError(describeStartupConnectionError(caught));
        setConnectionProgress(null);
      }
    })();
    return () => controller.abort();
  }, [connectionRetryKey]);

  useEffect(() => {
    if (!chairAiPreferenceReady) {
      return;
    }

    if (!selectedModelId) {
      window.localStorage.removeItem(SELECTED_MODEL_STORAGE_KEY);
      return;
    }

    window.localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, selectedModelId);
  }, [chairAiPreferenceReady, selectedModelId]);

  useEffect(() => {
    let hydrationTimer: number | undefined;
    try {
      const raw = window.localStorage.getItem(ACTIVE_REQUEST_STORAGE_KEY);
      if (!raw) {
        return;
      }
      const stored = JSON.parse(raw) as {
        requestId?: string;
        startedAt?: number;
        timeoutSeconds?: number;
      };
      const requestId = typeof stored.requestId === "string" ? stored.requestId.trim() : "";
      const startedAt = Number(stored.startedAt ?? 0);
      const timeoutSeconds = Number(stored.timeoutSeconds ?? DEFAULT_REQUEST_TIMEOUT_SECONDS);
      const maxRecoverableAgeMs = Math.max(timeoutSeconds, DEFAULT_REQUEST_TIMEOUT_SECONDS) * 1000 * 2;
      if (!requestId || !Number.isFinite(startedAt) || Date.now() - startedAt > maxRecoverableAgeMs) {
        window.localStorage.removeItem(ACTIVE_REQUEST_STORAGE_KEY);
        return;
      }
      hydrationTimer = window.setTimeout(() => {
        setActiveRequestId(requestId);
        setRequestStartedAt(startedAt);
        setRequestTimeoutSeconds(Number.isFinite(timeoutSeconds) && timeoutSeconds > 0 ? timeoutSeconds : DEFAULT_REQUEST_TIMEOUT_SECONDS);
      }, 0);
    } catch {
      window.localStorage.removeItem(ACTIVE_REQUEST_STORAGE_KEY);
    }
    return () => {
      if (hydrationTimer !== undefined) {
        window.clearTimeout(hydrationTimer);
      }
    };
  }, []);

  useEffect(() => {
    const scheduleAuthorState = (
      nextAuthors: AuthorProfile[],
      dirty: boolean,
      saveStatus?: string,
    ) => {
      authorDraftsRef.current = nextAuthors;
      authorsDirtyRef.current = dirty;
      const timer = window.setTimeout(() => {
        setAuthorDrafts(nextAuthors);
        setAuthorsDirty(dirty);
        if (saveStatus !== undefined) {
          setAuthorSaveStatus(saveStatus);
        }
      }, 0);
      return () => window.clearTimeout(timer);
    };

    if (!activeSessionId || !activeSessionAuthors) {
      authorDraftSessionIdRef.current = "";
      return scheduleAuthorState([createEmptyAuthorProfile()], false);
    }

    const sessionChanged = authorDraftSessionIdRef.current !== activeSessionId;
    if (sessionChanged) {
      authorDraftSessionIdRef.current = activeSessionId;
      const savedAuthors = activeSessionAuthors.length ? activeSessionAuthors : [createEmptyAuthorProfile()];
      const pendingDraft = readAuthorDraftBackup(activeSessionId);
      const nextAuthors = pendingDraft ?? savedAuthors;
      return scheduleAuthorState(
        nextAuthors,
        Boolean(pendingDraft),
        pendingDraft ? "Unsaved author draft restored." : "",
      );
    }

    if (authorsDirtyRef.current || authorsDirty) {
      return;
    }

    const savedAuthors = activeSessionAuthors.length ? activeSessionAuthors : [createEmptyAuthorProfile()];
    return scheduleAuthorState(savedAuthors, false);
  }, [activeSessionId, activeSessionAuthors, authorsDirty]);

  useEffect(() => {
    if (!v4RuntimeBusy) return;
    const update = () => setV4Clock(Date.now());
    const initial = window.setTimeout(update, 0);
    const interval = window.setInterval(update, 1000);
    return () => { window.clearTimeout(initial); window.clearInterval(interval); };
  }, [activeSessionId, v4RuntimeBusy]);

  useEffect(() => {
    if (requestStartedAt == null) {
      const resetTimer = window.setTimeout(() => setRequestElapsedSeconds(0), 0);
      return () => window.clearTimeout(resetTimer);
    }

    const updateElapsed = () => {
      setRequestElapsedSeconds(Math.max(0, Math.floor((Date.now() - requestStartedAt) / 1000)));
    };
    const initialTimer = window.setTimeout(updateElapsed, 0);
    const interval = window.setInterval(updateElapsed, 1000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [requestStartedAt]);

  useEffect(() => {
    if (sourceUploadStartedAt == null) {
      const resetTimer = window.setTimeout(() => setSourceUploadElapsedSeconds(0), 0);
      return () => window.clearTimeout(resetTimer);
    }

    const updateElapsed = () => {
      setSourceUploadElapsedSeconds(Math.max(0, Math.floor((Date.now() - sourceUploadStartedAt) / 1000)));
    };
    const initialTimer = window.setTimeout(updateElapsed, 0);
    const interval = window.setInterval(updateElapsed, 1000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [sourceUploadStartedAt]);

  const activeBackgroundRunStartedAt =
    activeProgramRun?.startedAt ?? activePaperRun?.startedAt ?? activeGenerationRun?.startedAt ?? null;

  useEffect(() => {
    if (!activeBackgroundRunStartedAt) {
      const resetTimer = window.setTimeout(() => setBackgroundRunElapsedSeconds(0), 0);
      return () => window.clearTimeout(resetTimer);
    }

    const startedAt = new Date(activeBackgroundRunStartedAt).getTime();
    if (!Number.isFinite(startedAt)) {
      const resetTimer = window.setTimeout(() => setBackgroundRunElapsedSeconds(0), 0);
      return () => window.clearTimeout(resetTimer);
    }

    const updateElapsed = () => {
      setBackgroundRunElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    const initialTimer = window.setTimeout(updateElapsed, 0);
    const interval = window.setInterval(updateElapsed, 1000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [activeBackgroundRunStartedAt, activeGenerationRunId, activePaperRunId, activeProgramRunId]);

  useEffect(() => {
    if (busy) {
      return;
    }

    const resetTimer = window.setTimeout(
      () => setRequestTimeoutSeconds(getDefaultRequestTimeoutSeconds(configuredRequestTimeoutSeconds)),
      0,
    );
    return () => window.clearTimeout(resetTimer);
  }, [busy, configuredRequestTimeoutSeconds]);

  useEffect(() => {
    const messageList = messageListRef.current;
    if (!messageList) {
      return;
    }
    const scrollToLatestMessage = () => {
      messageList.scrollTop = messageList.scrollHeight;
    };
    window.requestAnimationFrame(scrollToLatestMessage);
    const timeout = window.setTimeout(scrollToLatestMessage, 80);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [
    activeSessionId,
    activeSessionMessageCount,
    latestActiveMessageId,
    activeSessionWorkflowStage,
  ]);

  const selectedModel = useMemo(
    () => models.find((model) => model.id === selectedModelId) ?? null,
    [models, selectedModelId],
  );
  const selectedChairAiModelIds = useMemo(() => [selectedModelId].filter(Boolean), [selectedModelId]);

  const pendingProposalCount = activeSession?.pendingWrites.filter((proposal) => proposal.status === "pending").length ?? 0;
  const pendingCommandCount =
    activeSession?.pendingCommands.filter((proposal) => proposal.status === "pending").length ?? 0;
  const pendingActionCount = pendingProposalCount + pendingCommandCount;
  const workflowPlans = useMemo(
    () => [...(activeSession?.workflow.plans ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowPlans = useMemo(
    () =>
      workflowPlans.filter((plan) => activeSession?.workflow.topPlanIds.includes(plan.id)).slice(0, 3),
    [activeSession, workflowPlans],
  );
  const selectedWorkflowPlan = useMemo(
    () => workflowPlans.find((plan) => plan.id === activeSession?.workflow.selectedPlanId) ?? null,
    [activeSession, workflowPlans],
  );
  const workflowIdeaSelection = activeSession?.workflow.ideaSelectionContract;
  const selectedWorkflowIdea = activeSession?.workflow.ideas.find(
    (idea) => idea.id === activeSession.workflow.selectedIdeaId,
  );
  const workflowDerivations = useMemo(
    () => [...(activeSession?.workflow.derivations ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowDerivation = useMemo(
    () => workflowDerivations.find((entry) => entry.id === activeSession?.workflow.topDerivationId) ?? workflowDerivations[0] ?? null,
    [activeSession, workflowDerivations],
  );
  const workflowPrograms = useMemo(
    () => [...(activeSession?.workflow.programs ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowProgram = useMemo(
    () => workflowPrograms.find((entry) => entry.id === activeSession?.workflow.topProgramId) ?? workflowPrograms[0] ?? null,
    [activeSession, workflowPrograms],
  );
  const workflowIdeaReportPdfPath = activeSession?.workflow.ideaReportPath ?? "";
  const ideaPdfPath = workflowIdeaReportPdfPath;
  const workflowResearchTargetContractPdfPath = activeSession?.workflow.researchTargetContractPath ?? "";
  const researchTargetContractPdfPath = workflowResearchTargetContractPdfPath;
  const workflowClaimEvidenceContractPdfPath = activeSession?.workflow.claimEvidenceContractPath ?? "";
  const workflowDataNeedCheckPdfPath = activeSession?.workflow.dataNeedCheckPath ?? "";
  const workflowDataContractPdfPath = activeSession?.workflow.dataContractPath ?? "";
  const workflowDataContractCsvPath = activeSession?.workflow.dataContractCsvPath ?? "";
  const workflowDataAutoAcquisitionPdfPath = activeSession?.workflow.dataAutoAcquisitionPath ?? "";
  const workflowDataAutoAcquisitionRawManifestPath = activeSession?.workflow.dataAutoAcquisitionFetchManifestPath ?? "";
  const workflowDataUploadManifestJsonPath = activeSession?.workflow.dataUploadManifestPath ?? "";
  const workflowDataIntakeValidationPdfPath = activeSession?.workflow.dataIntakeValidationPath ?? "";
  const workflowCalculationNeedCheckPdfPath = activeSession?.workflow.calculationNeedCheckPath ?? "";
  const workflowProgramPlanningHandoffPdfPath = activeSession?.workflow.programPlanningHandoffPath ?? "";
  const workflowProgramPlanPdfPath = activeSession?.workflow.programPlanPath ?? "";
  const workflowProgramDataPreparationPdfPath = activeSession?.workflow.programDataPreparationPath ?? "";
  const workflowProgramDataBindingManifestPath = activeSession?.workflow.programDataBindingManifestPath ?? "";
  const workflowComputationReviewPdfPath = activeSession?.workflow.computationReviewPath ?? "";
  const workflowEvidenceLedgerPdfPath = activeSession?.workflow.evidenceLedgerPath ?? "";
  const workflowClaimReconciliationPdfPath = activeSession?.workflow.claimReconciliationPath ?? "";
  const workflowManuscriptDraftPdfPath = activeSession?.workflow.manuscriptDraftPath ?? "";
  const workflowManuscriptDraftTexPath = activeSession?.workflow.manuscriptDraftTexPath ?? "";
  const workflowManuscriptReviewPdfPath = activeSession?.workflow.manuscriptReviewPath ?? "";
  const workflowJournalFitReviewPdfPath = activeSession?.workflow.journalFitReviewPath ?? "";
  const workflowFinalReportPdfPath = activeSession?.workflow.finalReportPath ?? "";
  const workflowLiteratureSurveyPdfPath = activeSession?.workflow.literatureSurveyPdfPath ?? "";
  const literatureSurveyPdfPath = workflowLiteratureSurveyPdfPath;
  const sourceDocument =
    activeSession?.documents.find((document) => Boolean(document.sourceTexPath)) ??
    activeSession?.documents.find((document) => document.fileType === "source" && Boolean(document.filePath)) ??
    activeSession?.documents.find((document) => Boolean(document.filePath || document.pdfPath));
  const sourceFilePath =
    sourceDocument?.sourceTexPath ??
    sourceDocument?.filePath ??
    sourceDocument?.pdfPath ??
    "";
  const exportArtifact = activeSession?.workflow.exportArtifact ?? null;
  const topWorkflowProgramFilePath =
    topWorkflowProgram?.files?.find((file) => file.type === "python")?.path ??
    topWorkflowProgram?.files?.[0]?.path ??
    "";
  const topWorkflowProgramFileName = topWorkflowProgramFilePath.split(/[\\/]/).filter(Boolean).pop() || "top-program.py";
  const workflowProgramPath =
    exportArtifact?.programPath ??
    (activeSession?.workflow.programRun?.relativeCwd
      ? `${activeSession.workflow.programRun.relativeCwd.replace(/[\\/]+$/, "")}\\${topWorkflowProgramFileName}`
      : topWorkflowProgramFilePath);
  const workflowFiguresPath = getWorkflowProgramFigurePath(activeSession);
  const workflowFigurePaths = getWorkflowProgramFigurePaths(activeSession);
  const workflowManuscriptFigureStems = getWorkflowManuscriptFigureStems(activeSession);
  const showExecutionControls =
    v4RuntimeBusy ||
    busy ||
    Boolean(activeRequestId) ||
    requestStartedAt != null ||
    Boolean(activeGenerationRun) ||
    Boolean(activeProgramRun) ||
    Boolean(activePaperRun);
  const executionElapsedSeconds = v4RequestTiming?.elapsedSeconds ?? (requestStartedAt != null ? requestElapsedSeconds : backgroundRunElapsedSeconds);
  const stageElapsed = projectLightweightStageTiming(isLightweightSession(activeSession) ? activeSession : null, v4Clock);
  const showInlineElapsedTimer = sourceUploadStartedAt != null || Boolean(stageElapsed) || (originalWorkspaceProjectsEnabled() ? Boolean(v4RequestTiming) : showExecutionControls);
  const inlineElapsedSeconds = sourceUploadStartedAt != null ? sourceUploadElapsedSeconds : stageElapsed?.elapsedSeconds ?? executionElapsedSeconds;
  const inlineElapsedLabel = sourceUploadStartedAt != null ? "Upload" : "Elapsed";
  const executionSummary =
    v4RuntimeBusy
      ? "The current operation is running. Stop interrupts it and keeps the project available to continue."
      : requestStartedAt != null
      ? "A request is running. Stop cancels the active API request when it is still available on the server, and clears stale request state after a refresh."
      : activeProgramRun
        ? activeProgramRun.summary ||
          `Program validation is running in ${activeProgramRun.relativeCwd}.`
        : activeGenerationRun
          ? activeGenerationRun.summary ||
            `Workflow ${activeGenerationRun.kind} generation is running in the background.`
        : activePaperRun
          ? activePaperRun.summary ||
            (activePaperRun.mode === "revision"
              ? "Paper revision is running in the background."
              : "Paper drafting is running in the background.")
          : "";

  async function persistAuthorsBeforeProjectChange(): Promise<boolean> {
    if (!activeSession || !authorsDirtyRef.current) {
      return true;
    }
    return Boolean(await persistAuthorDrafts(activeSession));
  }

  async function handleCreateSession() {
    if (creatingProject.current) return;
    creatingProject.current = true;
    setBusy(true);
    setError("");
    try {
      if (!(await persistAuthorsBeforeProjectChange())) {
        return;
      }
      const created = await createSession(undefined, selectedModelId);
      applyActiveSession(created, true);
      if (isLightweightSession(created)) {
        setSessions(current => [created, ...current.filter(item => item.id !== created.id)]
          .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)));
        projectListRefreshPending.current = true;
      } else {
        setSessions(await refreshSessions());
      }
      setV4UploadFile(undefined); setV4Tools(null); setDraft("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to create session.");
    } finally {
      creatingProject.current = false;
      setBusy(false);
    }
  }

  async function refreshSessionsOrCreateFallback(preferredSession?: ResearchSession): Promise<{
    sessions: SessionSummary[];
    activeSession: ResearchSession | null;
  }> {
    const nextSessions = await refreshSessions();
    if (preferredSession) {
      const preferredListed = nextSessions.some((session) => session.id === preferredSession.id);
      if (preferredListed) {
        return { sessions: nextSessions, activeSession: preferredSession };
      }
    }

    if (nextSessions[0]) {
      return { sessions: nextSessions, activeSession: await fetchSession(nextSessions[0].id) };
    }

    return { sessions: nextSessions, activeSession: null };
  }

  async function handleSelectSession(id: string) {
    if (activeSession?.id === id) {
      return;
    }
    setBusy(true);
    setError("");
    const epoch = ++navigationEpoch.current;
    const previousId = activeProjectRef.current;
    activeProjectRef.current = id;
    try {
      if (!(await persistAuthorsBeforeProjectChange())) {
        if (navigationEpoch.current === epoch) activeProjectRef.current = previousId;
        return;
      }
      const selected = await fetchSession(id);
      if (navigationEpoch.current === epoch && activeProjectRef.current === id) applyActiveSession(selected);
    } catch (caught) {
      if (navigationEpoch.current === epoch) activeProjectRef.current = previousId;
      setError(caught instanceof Error ? caught.message : "Failed to load session.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSession(session: SessionSummary) {
    const recovery = originalWorkspaceLightweightEnabled() && isLightweightTaskId(session.id)
      ? "Its complete task folder will be moved to the Windows Recycle Bin."
      : "Its research history and files are preserved in a recoverable archive.";
    if (!window.confirm(`Remove project "${session.title}" from this workspace? ${recovery} Active requests must be stopped first.`)) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      if (activeSession?.id === session.id && !(await persistAuthorsBeforeProjectChange())) {
        return;
      }
      await deleteSession(session.id);
      const nextState = await refreshSessionsOrCreateFallback();
      setSessions(nextState.sessions);

      if (editingSessionId === session.id) {
        cancelRenameSession();
      }

      if (activeSession?.id === session.id) {
        applyActiveSession(nextState.activeSession, true);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to delete project.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAllSessions() {
    if (!sessions.length && !originalWorkspaceLightweightEnabled()) {
      setDeleteAllConfirmArmed(false);
      return;
    }

    if (!deleteAllConfirmArmed) {
      setError("");
      setDeleteAllConfirmArmed(true);
      window.setTimeout(() => setDeleteAllConfirmArmed(false), 8_000);
      return;
    }

    setBusy(true);
    setError("");
    try {
      if (!(await persistAuthorsBeforeProjectChange())) {
        return;
      }
      const deletedResult = await deleteAllSessions();
      const nextState = await refreshSessionsOrCreateFallback(deletedResult.session);
      setSessions(nextState.sessions);
      cancelRenameSession();
      setDeleteAllConfirmArmed(false);
      applyActiveSession(nextState.activeSession, true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to delete all projects.");
    } finally {
      setBusy(false);
    }
  }

  function beginRenameSession(session: SessionSummary | ResearchSession) {
    setEditingSessionId(session.id);
    setSessionTitleDraft(session.title);
  }

  function cancelRenameSession() {
    setEditingSessionId("");
    setSessionTitleDraft("");
  }

  async function commitSessionTitle(sessionId: string) {
    const nextTitle = sessionTitleDraft.trim();
    if (!nextTitle) {
      cancelRenameSession();
      return;
    }

    setBusy(true);
    setError("");
    try {
      const renamedSession = await updateSessionTitle(sessionId, nextTitle);
      if (activeSession?.id === sessionId) {
        applyActiveSession(renamedSession);
      }
      setSessions(await refreshSessions());
      cancelRenameSession();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to rename session.");
    } finally {
      setBusy(false);
    }
  }

  function handleSessionTitleKeyDown(event: KeyboardEvent<HTMLInputElement>, sessionId: string) {
    if (event.key === "Enter") {
      event.preventDefault();
      void commitSessionTitle(sessionId);
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      cancelRenameSession();
    }
  }

  async function handleSaveWorkspace() {
    setBusy(true);
    setError("");
    try {
      await updateWorkspace({ workspacePath });
      setRuntime(await fetchRuntime(true));
      if (activeSession) {
        const refreshed = await fetchSession(activeSession.id);
        applyActiveSession(refreshed);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to save workspace.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshRuntime() {
    setBusy(true);
    setError("");
    try {
      setRuntime(await fetchRuntime(true));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to rescan Python.");
    } finally {
      setBusy(false);
    }
  }

  function updateAuthorDraft(authorId: string, field: keyof Omit<AuthorProfile, "id">, value: string) {
    const nextAuthors = authorDraftsRef.current.map((author) =>
      author.id === authorId ? { ...author, [field]: value } : author,
    );
    authorDraftsRef.current = nextAuthors;
    setAuthorDrafts(nextAuthors);
    if (activeSession) {
      writeAuthorDraftBackup(activeSession.id, nextAuthors);
    }
    authorsDirtyRef.current = true;
    setAuthorsDirty(true);
    setAuthorSaveStatus("");
  }

  function handleAddAuthor() {
    const nextAuthors = [...authorDraftsRef.current, createEmptyAuthorProfile()];
    authorDraftsRef.current = nextAuthors;
    setAuthorDrafts(nextAuthors);
    if (activeSession) {
      writeAuthorDraftBackup(activeSession.id, nextAuthors);
    }
    authorsDirtyRef.current = true;
    setAuthorsDirty(true);
    setAuthorSaveStatus("");
  }

  function handleRemoveAuthor(authorId: string) {
    const filtered = authorDraftsRef.current.filter((author) => author.id !== authorId);
    const nextAuthors = filtered.length ? filtered : [createEmptyAuthorProfile()];
    authorDraftsRef.current = nextAuthors;
    setAuthorDrafts(nextAuthors);
    if (activeSession) {
      writeAuthorDraftBackup(activeSession.id, nextAuthors);
    }
    authorsDirtyRef.current = true;
    setAuthorsDirty(true);
    setAuthorSaveStatus("");
  }

  function moveAuthor(authorId: string, direction: "up" | "down") {
    const index = authorDraftsRef.current.findIndex((author) => author.id === authorId);
    if (index < 0) {
      return;
    }

    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= authorDraftsRef.current.length) {
      return;
    }

    const nextAuthors = [...authorDraftsRef.current];
    const [author] = nextAuthors.splice(index, 1);
    nextAuthors.splice(targetIndex, 0, author);
    authorDraftsRef.current = nextAuthors;
    setAuthorDrafts(nextAuthors);
    if (activeSession) {
      writeAuthorDraftBackup(activeSession.id, nextAuthors);
    }
    authorsDirtyRef.current = true;
    setAuthorsDirty(true);
    setAuthorSaveStatus("");
  }

  async function persistAuthorDrafts(sessionOverride?: ResearchSession | null): Promise<ResearchSession | null> {
    const session = sessionOverride ?? activeSession;
    if (!session) {
      return null;
    }

    const formData = authorFormRef.current ? new FormData(authorFormRef.current) : null;
    const readFormValue = (index: number, field: keyof Omit<AuthorProfile, "id">, fallback: string) => {
      const value = formData?.get(`authors.${index}.${field}`);
      return typeof value === "string" ? value : fallback;
    };
    const formAuthors = authorDraftsRef.current.map((author, index) => ({
      ...author,
      name: readFormValue(index, "name", author.name).trim(),
      affiliation: readFormValue(index, "affiliation", author.affiliation).trim(),
      address: readFormValue(index, "address", author.address).trim(),
      email: readFormValue(index, "email", author.email).trim(),
      orcid: readFormValue(index, "orcid", author.orcid).trim(),
      fund: readFormValue(index, "fund", author.fund).trim(),
    }));
    const pendingDraft = readAuthorDraftBackup(session.id);
    const normalizedAuthors = normalizeAuthorProfiles(
      hasMeaningfulAuthorData(formAuthors)
        ? formAuthors
        : hasMeaningfulAuthorData(authorDraftsRef.current)
          ? authorDraftsRef.current
          : pendingDraft ?? formAuthors,
    );

    if (!hasMeaningfulAuthorData(normalizedAuthors)) {
      authorsDirtyRef.current = true;
      setAuthorsDirty(true);
      setAuthorSaveStatus("Nothing was saved because the author form was empty. Your draft was not replaced.");
      return null;
    }

    authorDraftsRef.current = normalizedAuthors;
    setAuthorDrafts(normalizedAuthors);
    writeAuthorDraftBackup(session.id, normalizedAuthors);
    setAuthorsSaving(true);
    setAuthorSaveStatus("");
    try {
      const nextSession = await updateSessionAuthors(session.id, normalizedAuthors);
      if (!authorProfilesMatch(normalizedAuthors, nextSession.authors)) {
        throw new Error("The server did not return the same author information that was submitted.");
      }
      authorDraftSessionIdRef.current = nextSession.id;
      applyActiveSession(nextSession);
      setSessions(await refreshSessions());
      authorDraftsRef.current = nextSession.authors;
      setAuthorDrafts(nextSession.authors);
      clearAuthorDraftBackup(session.id);
      authorsDirtyRef.current = false;
      setAuthorsDirty(false);
      setAuthorSaveStatus("Saved");
      return nextSession;
    } catch (caught) {
      authorDraftsRef.current = normalizedAuthors;
      setAuthorDrafts(normalizedAuthors);
      authorsDirtyRef.current = true;
      setAuthorsDirty(true);
      setError(caught instanceof Error ? caught.message : "Failed to save author information.");
      setAuthorSaveStatus("Save failed; your entries are still in the form.");
      return null;
    } finally {
      setAuthorsSaving(false);
    }
  }

  async function getSessionForMutation(sessionOverride?: ResearchSession | null): Promise<ResearchSession | null> {
    const session = sessionOverride ?? activeSession;
    if (!session) {
      return null;
    }

    return authorsDirtyRef.current || authorsDirty ? persistAuthorDrafts(session) : session;
  }

  function buildArtifactUrl(kind: "note" | "program" | "figures" | "tex" | "bib" | "pdf" | "source_file" | "repair_packet_json" | "repair_receipt_json" | "source_digest_pdf" | "source_manifest_json" | "source_bibliography_bib" | "source_citation_keys_json" | "source_formula_ledger_pdf" | "derivation_pdf" | "derivation_plan_pdf" | "derivation_execution_pdf" | "derivation_review_pdf" | "derivation_review_json" | "derivation_addendum_pdf" | "derivation_addendum_json" | "literature_pdf" | "idea_report_pdf" | "novelty_context_check_pdf" | "research_target_contract_pdf" | "claim_evidence_contract_pdf" | "claim_evidence_contract_json" | "data_need_check_pdf" | "data_need_check_json" | "data_contract_pdf" | "data_contract_json" | "data_contract_csv" | "data_auto_acquisition_pdf" | "data_auto_acquisition_json" | "data_auto_acquisition_raw_manifest_json" | "data_upload_manifest_json" | "data_intake_validation_pdf" | "data_intake_validation_json" | "calculation_need_check_pdf" | "calculation_need_check_json" | "program_planning_handoff_pdf" | "program_planning_handoff_json" | "program_plan_pdf" | "program_plan_json" | "program_data_preparation_pdf" | "program_data_preparation_json" | "program_data_binding_manifest_json" | "computation_review_pdf" | "computation_review_json" | "evidence_ledger_pdf" | "evidence_ledger_json" | "claim_reconciliation_pdf" | "claim_reconciliation_json" | "manuscript_draft_pdf" | "manuscript_draft_tex" | "manuscript_draft_json" | "manuscript_review_pdf" | "manuscript_review_json" | "journal_fit_review_pdf" | "journal_fit_review_json" | "final_report_pdf" | "final_report_json", download = false): string {
    if (!activeSession) {
      return "#";
    }

    return `/api/sessions/${activeSession.id}/workflow/artifacts/${kind}${download ? "?download=1" : ""}`;
  }

  function buildFigureArtifactUrl(figurePath: string): string {
    if (!activeSession) {
      return "#";
    }
    return `/api/sessions/${activeSession.id}/workflow/artifacts/figures?file=${encodeURIComponent(figurePath)}`;
  }

  type ArtifactActionFile = {
    label: string;
    pathValue?: string;
    artifactKind?: Parameters<typeof buildArtifactUrl>[0];
    openHref?: string;
  };

  type ArtifactReviewIndicator = {
    label: string;
    tone: ArtifactReviewTone;
  };

  type ArtifactActionItem = {
    label: string;
    files: ArtifactActionFile[];
    review?: ArtifactReviewIndicator;
    fallback?: string;
  };

  function buildArtifactReview(
    label: string,
    status: string | undefined,
  ): ArtifactReviewIndicator | undefined {
    if (!status?.trim()) {
      return undefined;
    }
    return {
      label: `${label}: ${humanizeArtifactStatus(status)}`,
      tone: getArtifactReviewTone(status),
    };
  }

  function combineArtifactReviews(
    entries: Array<{ label: string; status?: string }>,
  ): ArtifactReviewIndicator | undefined {
    const availableEntries = entries.filter(
      (entry): entry is { label: string; status: string } => Boolean(entry.status?.trim()),
    );
    if (!availableEntries.length) {
      return undefined;
    }
    const tones = availableEntries.map((entry) => getArtifactReviewTone(entry.status));
    const tone: ArtifactReviewTone = tones.includes("danger")
      ? "danger"
      : tones.includes("warning")
        ? "warning"
        : tones.includes("success")
          ? "success"
          : "neutral";
    return {
      label: availableEntries
        .map((entry) => `${entry.label}: ${humanizeArtifactStatus(entry.status)}`)
        .join(" · "),
      tone,
    };
  }

  const dataAcquisitionReview = buildArtifactReview(
    "API acquisition",
    activeSession?.workflow.dataAutoAcquisition?.status,
  );
  const dataIntakeReview = buildArtifactReview(
    "API validation",
    activeSession?.workflow.dataIntakeValidation?.status,
  );
  const computationReviewIndicator = combineArtifactReviews([
    { label: "Computation Review", status: activeSession?.workflow.computationReview?.status },
    { label: "Journal gate", status: activeSession?.workflow.computationReview?.journalLevelStatus },
  ]);
  const evidenceReviewIndicator = combineArtifactReviews([
    { label: "Inventory", status: activeSession?.workflow.evidenceLedger?.status },
    { label: "Claim decisions", status: activeSession?.workflow.claimReconciliation?.status },
  ]);
  const manuscriptReviewIndicator = combineArtifactReviews([
    { label: "Manuscript Review", status: activeSession?.workflow.manuscriptReview?.status },
    { label: "Journal gate", status: activeSession?.workflow.manuscriptReview?.journalLevelStatus },
  ]);
  const journalFitReviewIndicator = buildArtifactReview(
    "API venue assessment",
    activeSession?.workflow.journalFitReview?.status,
  );
  const finalReportIndicator = combineArtifactReviews([
    { label: "Run", status: activeSession?.workflow.finalReport?.status },
    { label: "Scientific level", status: activeSession?.workflow.finalReport?.achievedLevel },
  ]);
  const sourceDigestJsonRepairRounds =
    activeSession?.workflow.sourceAuthorityJsonRepairRounds?.source_digest ?? 0;
  const sourceFormulaLedgerJsonRepairRounds =
    activeSession?.workflow.sourceAuthorityJsonRepairRounds?.source_formula_ledger ?? 0;
  const sourceJsonResponseReceiptCount =
    activeSession?.workflow.sourceAuthorityResponseReceipts?.length ?? 0;

  const primaryArtifactActionItems: ArtifactActionItem[] = [
    {
      label: "Source File",
      files: [
        {
          label: sourceDocument?.name ?? "Source",
          pathValue: sourceFilePath,
          artifactKind: sourceFilePath ? "source_file" : undefined,
        },
      ],
      fallback: "No arXiv TeX source found.",
    },
    {
      label: "Source Digest",
      files: [
        {
          label: "PDF",
          pathValue: activeSession?.workflow.sourceDigestPdfPath,
          artifactKind: activeSession?.workflow.sourceDigestPdfPath ? "source_digest_pdf" : undefined,
        },
      ],
      fallback: "Not generated yet.",
    },
    {
      label: "Source Formula Ledger",
      files: [
        {
          label: "PDF",
          pathValue: activeSession?.workflow.sourceFormulaLedgerPath,
          artifactKind: activeSession?.workflow.sourceFormulaLedgerPath ? "source_formula_ledger_pdf" : undefined,
        },
      ],
      fallback: "Not generated yet.",
    },
    {
      label: "Literature Survey",
      files: [
        {
          label: "PDF",
          pathValue: literatureSurveyPdfPath,
          artifactKind: workflowLiteratureSurveyPdfPath ? "literature_pdf" : undefined,
        },
      ],
    },
    {
      label: "Idea Generation",
      files: [
        {
          label: "PDF",
          pathValue: ideaPdfPath,
          artifactKind: workflowIdeaReportPdfPath ? "idea_report_pdf" : undefined,
        },
      ],
    },
    {
      label: "Novelty Context Check",
      files: [
        {
          label: "PDF",
          pathValue: activeSession?.workflow.noveltyContextCheckPath,
          artifactKind: activeSession?.workflow.noveltyContextCheckPath ? "novelty_context_check_pdf" : undefined,
        },
      ],
      fallback: "Not generated yet.",
    },
    {
      label: "Research Contract",
      files: [
        {
          label: "PDF",
          // Both candidates default to "" when absent, so nullish coalescing would keep the
          // empty string and hide the target-definition PDF until the claim-evidence
          // contract exists. Fall back on falsiness, matching the artifactKind ladder below.
          pathValue: workflowClaimEvidenceContractPdfPath || researchTargetContractPdfPath,
          artifactKind: workflowClaimEvidenceContractPdfPath
            ? "claim_evidence_contract_pdf"
            : workflowResearchTargetContractPdfPath
              ? "research_target_contract_pdf"
              : undefined,
        },
      ],
    },
    {
      label: "Data-Need Check",
      files: [{ label: "PDF", pathValue: workflowDataNeedCheckPdfPath, artifactKind: "data_need_check_pdf" }],
    },
    {
      label: "Data Contract",
      files: [{ label: "PDF", pathValue: workflowDataContractPdfPath, artifactKind: "data_contract_pdf" }],
    },
    {
      label: "Data Auto Acquisition",
      files: [{ label: "PDF", pathValue: workflowDataAutoAcquisitionPdfPath, artifactKind: "data_auto_acquisition_pdf" }],
      review: dataAcquisitionReview,
    },
    {
      label: "Data Intake Validation",
      files: [{ label: "PDF", pathValue: workflowDataIntakeValidationPdfPath, artifactKind: "data_intake_validation_pdf" }],
      review: dataIntakeReview,
    },
    {
      label: "Derivation Plan",
      files: [
        {
          label: "PDF",
          // Same fallback hazard: a plan record present but carrying an empty pdfPath would
          // otherwise suppress the first available plan PDF.
          pathValue: selectedWorkflowPlan?.pdfPath || topWorkflowPlans[0]?.pdfPath,
          artifactKind: "derivation_plan_pdf",
        },
      ],
    },
    {
      label: "Derivation Execution",
      files: [{ label: "PDF", pathValue: topWorkflowDerivation?.pdfPath, artifactKind: "derivation_execution_pdf" }],
    },
    {
      label: "Derivation Review",
      files: [
        { label: "Review PDF", pathValue: activeSession?.workflow.derivationReviewPath, artifactKind: "derivation_review_pdf" },
        {
          label: "Theory Addendum PDF",
          pathValue: activeSession?.workflow.derivationAddendumPath,
          artifactKind: "derivation_addendum_pdf",
        },
      ],
    },
    {
      label: "Calculation-Need Check",
      files: [{ label: "PDF", pathValue: workflowCalculationNeedCheckPdfPath, artifactKind: "calculation_need_check_pdf" }],
    },
    {
      label: "Programming Plan",
      files: [{ label: "PDF", pathValue: workflowProgramPlanPdfPath, artifactKind: "program_plan_pdf" }],
    },
    {
      label: "Program Data Preparation",
      files: [
        {
          label: "PDF",
          pathValue: workflowProgramDataPreparationPdfPath,
          artifactKind: "program_data_preparation_pdf",
        },
      ],
    },
    {
      label: "Program",
      files: [{ label: "Python package", pathValue: workflowProgramPath, artifactKind: "program" }],
      review: computationReviewIndicator,
      fallback: "Not generated yet.",
    },
    {
      label: "Computation Review",
      files: [{ label: "PDF", pathValue: workflowComputationReviewPdfPath, artifactKind: "computation_review_pdf" }],
      review: computationReviewIndicator,
    },
    {
      label: "Evidence Synthesis",
      files: [
        { label: "Inventory PDF", pathValue: workflowEvidenceLedgerPdfPath, artifactKind: "evidence_ledger_pdf" },
        {
          label: "Claim Decisions PDF",
          pathValue: workflowClaimReconciliationPdfPath,
          artifactKind: "claim_reconciliation_pdf",
        },
      ],
      review: evidenceReviewIndicator,
    },
    {
      label: "Manuscript Draft",
      files: [
        { label: "PDF", pathValue: workflowManuscriptDraftPdfPath, artifactKind: "manuscript_draft_pdf" },
        { label: "LaTeX", pathValue: workflowManuscriptDraftTexPath, artifactKind: "manuscript_draft_tex" },
      ],
      review: manuscriptReviewIndicator,
      fallback: "Not generated yet.",
    },
    {
      label: "Manuscript Review",
      files: [{ label: "PDF", pathValue: workflowManuscriptReviewPdfPath, artifactKind: "manuscript_review_pdf" }],
      review: manuscriptReviewIndicator,
    },
    {
      label: "Journal-Fit Review",
      files: [{ label: "PDF", pathValue: workflowJournalFitReviewPdfPath, artifactKind: "journal_fit_review_pdf" }],
      review: journalFitReviewIndicator,
    },
    {
      label: "Final Report",
      files: [{ label: "PDF", pathValue: workflowFinalReportPdfPath, artifactKind: "final_report_pdf" }],
      review: finalReportIndicator,
    },
  ];

  const supportingArtifactActionItems: ArtifactActionItem[] = [
    {
      label: "Source Support Files",
      files: [
        {
          label: "Source Manifest JSON",
          pathValue: activeSession?.workflow.sourceManifestPath,
          artifactKind: "source_manifest_json",
        },
        {
          label: "Citation Keys JSON",
          pathValue: activeSession?.workflow.sourceCitationKeysPath,
          artifactKind: "source_citation_keys_json",
        },
        {
          label: "Bibliography BibTeX",
          pathValue: activeSession?.workflow.sourceBibliographyPath,
          artifactKind: "source_bibliography_bib",
        },
      ],
    },
    {
      label: "Data Support Files",
      files: [
        { label: "Return Index CSV", pathValue: workflowDataContractCsvPath, artifactKind: "data_contract_csv" },
        {
          label: "Raw Data Manifest JSON",
          pathValue: workflowDataAutoAcquisitionRawManifestPath,
          artifactKind: "data_auto_acquisition_raw_manifest_json",
        },
        {
          label: "Upload Manifest JSON",
          pathValue: workflowDataUploadManifestJsonPath,
          artifactKind: "data_upload_manifest_json",
        },
      ],
    },
    {
      label: "Program Support Files",
      files: [
        {
          label: "Planning Handoff PDF",
          pathValue: workflowProgramPlanningHandoffPdfPath,
          artifactKind: "program_planning_handoff_pdf",
        },
        {
          label: "Data Binding Manifest JSON",
          pathValue: workflowProgramDataBindingManifestPath,
          artifactKind: "program_data_binding_manifest_json",
        },
      ],
    },
  ];

  const activeRepairArtifactItems: ArtifactActionItem[] = [
    {
      label: "Active Repair",
      files: [
        {
          label: "Repair Packet JSON",
          pathValue: activeSession?.workflow.activeRepairPacketPath,
          artifactKind: "repair_packet_json",
        },
        {
          label: "Repair Receipt JSON",
          pathValue: activeSession?.workflow.activeRepairReceiptPath,
          artifactKind: "repair_receipt_json",
        },
      ],
    },
  ];

  const hasArtifactFiles = (item: ArtifactActionItem): boolean =>
    item.files.some((file) => Boolean(file.pathValue));
  // A closed no-target record has no current downstream scientific authority.
  // Historical files remain on disk, but must not appear as this closure's results.
  const currentArtifactItems = (items: ArtifactActionItem[]): ArtifactActionItem[] => items.map((item) => ({
    ...item,
    files: item.files.filter((file) => candidateNoveltyArtifactIsCurrent(activeSession?.workflow, file.artifactKind)),
  })).filter(hasArtifactFiles);
  const visiblePrimaryArtifactItems = currentArtifactItems(primaryArtifactActionItems);
  const visibleSupportingArtifactItems = currentArtifactItems(supportingArtifactActionItems);
  const visibleActiveRepairArtifactItems = currentArtifactItems(activeRepairArtifactItems);
  const displayedWorkflowFigurePaths = activeSession?.workflow.candidateNoveltyClosure?.status === "closed"
    ? []
    : workflowFigurePaths.length
    ? workflowFigurePaths
    : workflowFiguresPath
      ? [workflowFiguresPath]
      : [];
  const countArtifactFiles = (items: ArtifactActionItem[]): number =>
    items.reduce(
      (count, item) => count + item.files.filter((file) => Boolean(file.pathValue)).length,
      0,
    );
  const generatedArtifactFileCount =
    countArtifactFiles(visiblePrimaryArtifactItems) +
    countArtifactFiles(visibleSupportingArtifactItems) +
    countArtifactFiles(visibleActiveRepairArtifactItems) +
    displayedWorkflowFigurePaths.length;

  function renderArtifactActionCard(item: ArtifactActionItem) {
    const availableFiles = item.files.filter(
      (file): file is ArtifactActionFile & { pathValue: string } => Boolean(file.pathValue),
    );

    return (
      <article className="workflow-action-card" key={item.label}>
        <div className="workflow-artifact-card-head">
          <strong>{item.label}</strong>
          {item.review ? (
            <span className={`workflow-artifact-review ${item.review.tone}`}>
              {item.review.label}
            </span>
          ) : null}
        </div>
        <p className="muted workflow-artifact-status">
          {availableFiles.length
            ? `${availableFiles.length} generated file${availableFiles.length === 1 ? "" : "s"}`
            : item.fallback ?? "Not generated yet."}
        </p>
        <div className="workflow-artifact-file-list">
          {availableFiles.map((file) => {
            const figureHref = isProgramGeneratedFigurePath(file.pathValue)
              ? buildFigureArtifactUrl(file.pathValue)
              : "";
            const openHref = file.artifactKind
              ? buildArtifactUrl(file.artifactKind)
              : file.openHref ?? figureHref;
            return (
              <div className="workflow-artifact-file-row" key={`${item.label}-${file.label}`}>
                <span className="workflow-artifact-file-label" title={file.label}>
                  {file.label}
                </span>
                <div className="workflow-action-row">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() =>
                      void copyToClipboard(
                        resolveLocalArtifactPath(activeSession?.workspacePath, file.pathValue),
                      )
                    }
                  >
                    Copy Path
                  </button>
                  {openHref ? (
                    <a className="button-link ghost" href={openHref} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </article>
    );
  }

  function renderFigureActionsCard() {
    const figureRows = displayedWorkflowFigurePaths;
    const dispositionByStem = new Map(
      (activeSession?.workflow.manuscriptFigureDisposition ?? []).map((entry) => {
        const figureName = entry.file.split(/[\\/]/).filter(Boolean).pop() ?? "";
        return [figureName.replace(/\.(?:pdf|png|jpe?g)$/i, "").toLowerCase(), entry] as const;
      }),
    );
    const classifiedRows = figureRows.map((figurePath) => {
      const figureName = figurePath.split(/[\\/]/).filter(Boolean).pop() ?? "figure.pdf";
      const figureStem = figureName.replace(/\.(?:pdf|png|jpe?g)$/i, "").toLowerCase();
      const apiDisposition = dispositionByStem.get(figureStem);
      const usedInManuscript = workflowManuscriptFigureStems.has(figureStem);
      const category =
        usedInManuscript
          ? "manuscript"
          : apiDisposition?.disposition === "supplemental"
            ? "supplemental"
            : apiDisposition?.disposition === "omitted"
              ? "omitted"
              : "unclassified";
      const mechanicalWarning =
        usedInManuscript && apiDisposition?.disposition === "omitted"
          ? "Mechanical mismatch: this file is referenced by the manuscript but the API disposition marks it omitted."
          : !usedInManuscript && apiDisposition?.disposition === "main_text"
            ? "Mechanical mismatch: the API disposition marks this file for the main text, but the manuscript does not reference it."
            : "";
      return {
        figurePath,
        figureName,
        usedInManuscript,
        category,
        rationale: mechanicalWarning || apiDisposition?.rationale || "",
      };
    });
    const manuscriptFigureOrder = new Map(
      (activeSession?.workflow.manuscriptFigurePaths ?? []).map((figurePath, index) => {
        const figureName = figurePath.split(/[\\/]/).filter(Boolean).pop() ?? "";
        return [figureName.replace(/\.(?:pdf|png|jpe?g)$/i, "").toLowerCase(), index];
      }),
    );
    const usedRows = classifiedRows
      .filter((row) => row.category === "manuscript")
      .sort((left, right) => {
        const leftStem = left.figureName.replace(/\.(?:pdf|png|jpe?g)$/i, "").toLowerCase();
        const rightStem = right.figureName.replace(/\.(?:pdf|png|jpe?g)$/i, "").toLowerCase();
        return (manuscriptFigureOrder.get(leftStem) ?? Number.MAX_SAFE_INTEGER) -
          (manuscriptFigureOrder.get(rightStem) ?? Number.MAX_SAFE_INTEGER);
      });
    const supplementalRows = classifiedRows.filter((row) => row.category === "supplemental");
    const omittedRows = classifiedRows.filter((row) => row.category === "omitted");
    const unclassifiedRows = classifiedRows.filter((row) => row.category === "unclassified");
    const orderedRows = [...usedRows, ...supplementalRows, ...omittedRows, ...unclassifiedRows];

    return (
      <article className="workflow-action-card workflow-figure-action-card" key="workflow-figures">
        <div className="workflow-artifact-card-head">
          <strong>Figures</strong>
          {computationReviewIndicator ? (
            <span className={`workflow-artifact-review ${computationReviewIndicator.tone}`}>
              {computationReviewIndicator.label}
            </span>
          ) : null}
        </div>
        <p className="muted workflow-artifact-status">
          {figureRows.length
            ? `${figureRows.length} generated · ${usedRows.length} manuscript · ${supplementalRows.length} supplemental · ${omittedRows.length} omitted · ${unclassifiedRows.length} unclassified`
            : "No program-generated figure yet."}
        </p>
        {orderedRows.length ? (
          <div className="workflow-figure-action-list">
            {orderedRows.map((row, index) => {
              const usedIndex = usedRows.findIndex((candidate) => candidate.figurePath === row.figurePath);
              const supplementalIndex = supplementalRows.findIndex((candidate) => candidate.figurePath === row.figurePath);
              const omittedIndex = omittedRows.findIndex((candidate) => candidate.figurePath === row.figurePath);
              const unclassifiedIndex = unclassifiedRows.findIndex((candidate) => candidate.figurePath === row.figurePath);
              const openHref = buildFigureArtifactUrl(row.figurePath);
              const label =
                row.category === "manuscript"
                  ? `Used in manuscript ${usedIndex + 1}: ${row.figureName}`
                  : row.category === "supplemental"
                    ? `Supplemental figure ${supplementalIndex + 1}: ${row.figureName}`
                    : row.category === "omitted"
                      ? `Omitted from manuscript ${omittedIndex + 1}: ${row.figureName}`
                      : `Unclassified generated figure ${unclassifiedIndex + 1}: ${row.figureName}`;
              return (
                <div className="workflow-figure-action-row" key={`${row.figurePath}-${index}`}>
                  <div className="workflow-figure-action-copy">
                    <span className="workflow-figure-action-name">{label}</span>
                    {row.rationale ? (
                      <details className="workflow-figure-action-rationale">
                        <summary>Reason</summary>
                        <p>{row.rationale}</p>
                      </details>
                    ) : null}
                  </div>
                  <div className="workflow-figure-action-buttons">
                    <button
                      type="button"
                      className="ghost"
                      onClick={() =>
                        void copyToClipboard(resolveLocalArtifactPath(activeSession?.workspacePath, row.figurePath))
                      }
                    >
                      Copy Path
                    </button>
                    <a className="button-link ghost" href={openHref} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </article>
    );
  }

  async function copyToClipboard(value: string) {
    if (!value) {
      return;
    }

    try {
      await navigator.clipboard.writeText(value);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to copy path.");
    }
  }

  async function handleSetAutoResearch(autoResearchEnabled: boolean) {
    if (!activeSession || (!autoResearchEnabled && !activeSession.autoResearchEnabled && !lightweightAutoOffUnsaved(activeSession))) {
      return;
    }
    if (originalWorkspaceLegacyReadOnly(activeSession.id)) { setError(LEGACY_READ_ONLY_HINT); return; }
    if (originalWorkspaceProjectsEnabled()) {
      const refusal = autoResearchEnabled && isLightweightSession(activeSession) && lightweightStartSourceRefusal(activeSession);
      if (refusal) { setError(refusal); return; }
      setBusy(true); setError("");
      try {
        const saved = autoResearchEnabled ? await getSessionForMutation(activeSession) : activeSession;
        if (!saved) return;
        const next = await v4WorkspaceAction(saved.id, "auto", { enabled: autoResearchEnabled, ...(selectedModelId ? { modelId: selectedModelId } : {}) });
        applyActiveSession(next); setSessions(await refreshSessions());
      } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
      finally { setBusy(false); }
      return;
    }

    const shouldTrackRequest = autoResearchEnabled;
    const requestRun = shouldTrackRequest ? beginRequestRun(autoResearchEnabled) : null;
    setBusy(true);
    setError("");
    let nextTimeoutAutoResearchEnabled = autoResearchEnabled;
    try {
      const nextSession = autoResearchEnabled
        ? await resumeSessionAutoResearch(activeSession.id, requestRun?.controller.signal)
        : await updateSessionAutoResearch(activeSession.id, false, requestRun?.controller.signal);
      const visibleSession = autoResearchEnabled
        ? await new Promise<ResearchSession>((resolve) => {
            window.setTimeout(() => {
              void fetchSession(nextSession.id).then(resolve).catch(() => resolve(nextSession));
            }, 1_000);
          })
        : nextSession;
      nextTimeoutAutoResearchEnabled = visibleSession.autoResearchEnabled;
      applyActiveSession(visibleSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(
        isAbortError(caught)
          ? "Request stopped."
          : caught instanceof Error
            ? caught.message
            : "Failed to update Auto Research mode.",
      );
    } finally {
      if (requestRun) {
        finishRequestRun(nextTimeoutAutoResearchEnabled);
      }
      setBusy(false);
    }
  }

  function beginRequestRun(autoResearchEnabled = activeSession?.autoResearchEnabled) {
    void autoResearchEnabled;
    requestAbortRef.current?.abort();
    const controller = new AbortController();
    const requestId = window.crypto.randomUUID();
    const timeoutSeconds = getDefaultRequestTimeoutSeconds(configuredRequestTimeoutSeconds);
    const startedAt = new Date().getTime();
    requestAbortRef.current = controller;
    setActiveRequestId(requestId);
    setRequestTimeoutSeconds(timeoutSeconds);
    setRequestStartedAt(startedAt);
    setRequestElapsedSeconds(0);
    window.localStorage.setItem(
      ACTIVE_REQUEST_STORAGE_KEY,
      JSON.stringify({ requestId, startedAt, timeoutSeconds }),
    );
    return { controller, requestId, timeoutSeconds };
  }

  function finishRequestRun(nextAutoResearchEnabled = activeSession?.autoResearchEnabled) {
    requestAbortRef.current = null;
    setActiveRequestId("");
    void nextAutoResearchEnabled;
    setRequestTimeoutSeconds(getDefaultRequestTimeoutSeconds(configuredRequestTimeoutSeconds));
    setRequestStartedAt(null);
    setRequestElapsedSeconds(0);
    window.localStorage.removeItem(ACTIVE_REQUEST_STORAGE_KEY);
  }

  async function handleStopRequest() {
    if (activeSession && originalWorkspaceProjectsEnabled()) {
      if (v4InterruptLock.current) return;
      v4InterruptLock.current = true;
      try {
        // Preserve the original Stop-request meaning, never the v4 terminal Stop command.
        const next = await v4WorkspaceAction(activeSession.id, isLightweightSession(activeSession) ? "cancel" : "pause");
        applyActiveSession(next); setSessions(await refreshSessions());
        setError(isLightweightSession(next) ? lightweightStopNotice(next) : "Request stopped.");
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not confirm that the request stopped.");
      } finally { v4InterruptLock.current = false; }
      return;
    }
    if (activeRequestId) {
      try {
        await stopActiveRequest(activeRequestId);
      } catch {
        // The browser abort below still stops same-tab requests; stale persisted
        // request ids are cleared so the UI can recover after refreshes.
      }
      requestAbortRef.current?.abort();
      finishRequestRun();
      setBusy(false);
      setError("Request stopped.");
      return;
    }

    if (!activeSession || (!activeGenerationRun && !activeProgramRun && !activePaperRun)) {
      if (activeSession) {
        try {
          const refreshed = await fetchSession(activeSession.id);
          applyActiveSession(refreshed);
          setSessions(await refreshSessions());
          setError("No active background run was found; refreshed the workflow state.");
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "No active run is available to stop.");
        }
      }
      return;
    }

    setError("");
    try {
      const nextSession = activeGenerationRun
        ? await stopWorkflowGenerationRun(activeSession.id)
        : activeProgramRun
          ? await stopWorkflowProgramRun(activeSession.id)
          : await stopWorkflowPaperRun(activeSession.id);
      applyActiveSession(nextSession);
      setSessions(await refreshSessions());
      setError(
        activeGenerationRun
          ? `${activeGenerationRun.kind[0].toUpperCase()}${activeGenerationRun.kind.slice(1)} generation stopped.`
          : activeProgramRun
            ? "Program run stopped."
            : "Paper run stopped.",
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : activeGenerationRun
            ? "Failed to stop the workflow generation run."
          : activeProgramRun
            ? "Failed to stop the program run."
            : "Failed to stop the paper run.",
      );
    }
  }

  function isAbortError(error: unknown): boolean {
    return (
      error instanceof DOMException && error.name === "AbortError"
    ) || (
      error instanceof Error &&
      (error.name === "AbortError" || /aborted|stopped by the client|request was stopped/i.test(error.message))
    );
  }

  async function handleExtendRequest(additionalSeconds: number) {
    if (activeSession && originalWorkspaceProjectsEnabled()) {
      if (!v4RequestTiming || v4RequestTiming.expired || v4ExtensionLock.current) return;
      v4ExtensionLock.current = true; setV4ExtensionBusy(true); setError("");
      try {
        const next = await (v4RequestTiming.kind === "program_execution" ? extendV4WorkspaceExecution : extendV4WorkspaceRequest)(activeSession.id, v4RequestTiming.attemptId, additionalSeconds);
        applyActiveSession(next);
      } catch (caught) {
        setError(`${caught instanceof Error ? caught.message : String(caught)} The displayed deadline was not increased locally.`);
        try { applyActiveSession(await fetchV4OriginalSession(activeSession.id)); } catch { /* Keep the last verified snapshot. */ }
      } finally { v4ExtensionLock.current = false; setV4ExtensionBusy(false); }
      return;
    }
    if (activeRequestId) {
      setRequestTimeoutSeconds((current) => current + additionalSeconds);

      try {
        const nextBudget = await extendActiveRequest(activeRequestId, additionalSeconds);
        setRequestTimeoutSeconds(nextBudget.timeoutSeconds);
      } catch (caught) {
        const fallbackTimeoutSeconds = getDefaultRequestTimeoutSeconds(configuredRequestTimeoutSeconds);
        setRequestTimeoutSeconds((current) => Math.max(fallbackTimeoutSeconds, current - additionalSeconds));
        setError(caught instanceof Error ? caught.message : "Failed to extend the request timer.");
      }
      return;
    }

    if (!activeSession || (!activeProgramRun && !activeGenerationRun && !activePaperRun)) {
      return;
    }

    const sessionId = activeSession.id;
    // Optimistically bump the active background run's budget so the countdown reflects it immediately.
    setActiveSession((current) => {
      if (!current || current.id !== sessionId) {
        return current;
      }
      const workflow = current.workflow;
      if (activeProgramRun && workflow.programRun?.id === activeProgramRun.id) {
        return {
          ...current,
          workflow: {
            ...workflow,
            programRun: {
              ...workflow.programRun,
              timeoutSeconds: (workflow.programRun.timeoutSeconds ?? DEFAULT_REQUEST_TIMEOUT_SECONDS) + additionalSeconds,
            },
          },
        };
      }
      if (activeGenerationRun && workflow.generationRun?.id === activeGenerationRun.id) {
        return {
          ...current,
          workflow: {
            ...workflow,
            generationRun: {
              ...workflow.generationRun,
              timeoutSeconds: (workflow.generationRun.timeoutSeconds ?? configuredWorkflowStepTimeoutSeconds) + additionalSeconds,
            },
          },
        };
      }
      if (activePaperRun && workflow.paperRun?.id === activePaperRun.id) {
        return {
          ...current,
          workflow: {
            ...workflow,
            paperRun: {
              ...workflow.paperRun,
              timeoutSeconds: (workflow.paperRun.timeoutSeconds ?? configuredWorkflowStepTimeoutSeconds) + additionalSeconds,
            },
          },
        };
      }
      return current;
    });

    try {
      const nextSession = activeGenerationRun
        ? await extendWorkflowGenerationRun(sessionId, additionalSeconds)
        : activeProgramRun
          ? await extendWorkflowProgramRun(sessionId, additionalSeconds)
          : await extendWorkflowPaperRun(sessionId, additionalSeconds);
      applyActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to extend the run.");
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || !event.shiftKey) {
      return;
    }

    event.preventDefault();
    if (busy || !activeSession || !draft.trim() || (!v4Session && !lightweightSession && !selectedModelId && !candidateNoveltyMechanicalControl(activeSession.workflow, draft))) {
      return;
    }

    composerFormRef.current?.requestSubmit();
  }

  async function submitSessionTurn(content: string, options?: { clearDraft?: boolean }) {
    if (!activeSession || !content.trim() || busy) {
      return;
    }

    if (originalWorkspaceProjectsEnabled()) {
      const command = isLightweightSession(activeSession) ? lightweightChatCommand(content) : workspaceChatCommand(content);
      const startsStage = command === "continue" || command === "resume" || command === "recover";
      const refusal = startsStage && isLightweightSession(activeSession) && lightweightStartSourceRefusal(activeSession);
      if (refusal) { setError(refusal); return; }
      const shownDeliveries = command === "redo" && isLightweightSession(activeSession) ? activeSession.lwProjection.deliveries : [];
      const shownDelivery = shownDeliveries[shownDeliveries.length - 1];
      const interrupt = command === "pause" || command === "stop";
      if (v4RuntimeBusy && !interrupt) { setError("This project is already running. Pause or stop it before sending another turn."); return; }
      setBusy(true); setError("");
      const id = activeSession.id;
      try {
        const saved = interrupt ? activeSession : await getSessionForMutation(activeSession);
        if (!saved) return;
        const action = command === "pause" || command === "stop" ? command : command ? "resume" : "turn";
        const next = await v4WorkspaceAction(id, action, { content, ...(selectedModelId ? { modelId: selectedModelId } : {}),
          ...(shownDelivery ? { expectedDelivery: { stageId: shownDelivery.stageId, deliveredAt: shownDelivery.deliveredAt } } : {}) });
        applyActiveSession(next); setSessions(await refreshSessions());
        if (options?.clearDraft) setDraft("");
      } catch (caught) {
        if (caught instanceof LightweightInlineHint) { noteLightweightHint(id, caught.hint, caught.waitingCallId); applyActiveSession(caught.session); return; }
        setError(`${caught instanceof Error ? caught.message : String(caught)} No automatic resubmission. Your text remains in the editor.`);
        try { applyActiveSession(await fetchV4OriginalSession(id)); } catch { /* Preserve the last verified view. */ }
      } finally { setBusy(false); }
      return;
    }

    if (v4Session) {
      if (!workspaceChatCommand(content)
        && (v4DraftBinding.current?.sessionId !== v4Session.id || v4DraftBinding.current?.attemptId !== v4Session.activeAttemptId)) {
        setError("This draft belongs to a different request. It has not been submitted. Open the current API request and explicitly enter its response.");
        return;
      }
      setBusy(true); setError("");
      const id = v4Session.id;
      try {
        const next = await submitV4OriginalText(id, content);
        applyActiveSession(next);
        setSessions(await refreshSessions());
        if (options?.clearDraft) setDraft("");
      } catch (failure) {
        setError(`${failure instanceof Error ? failure.message : String(failure)} No automatic resubmission. Your response remains in the editor.`);
        try { applyActiveSession(await fetchV4OriginalSession(id)); } catch { /* Retain the last verified snapshot. */ }
      } finally { setBusy(false); }
      return;
    }

    const { controller, requestId, timeoutSeconds } = beginRequestRun(activeSession.autoResearchEnabled);
    setBusy(true);
    setError("");
    let nextTimeoutAutoResearchEnabled = activeSession.autoResearchEnabled;
    try {
      const trimmedContent = content.trim();
      const mustPersistAuthors = authorsDirtyRef.current || authorsDirty;
      const sessionForRun = mustPersistAuthors ? await persistAuthorDrafts(activeSession) : activeSession;
      if (mustPersistAuthors && !sessionForRun) {
        return;
      }
      const runSession = sessionForRun ?? activeSession;
      if (options?.clearDraft) {
        setDraft("");
      }
      const optimisticUserMessage = {
        id: `local-user-${window.crypto.randomUUID()}`,
        role: "user" as const,
        content: trimmedContent,
        createdAt: new Date().toISOString(),
      };
      setActiveSession((current) =>
        current && current.id === runSession.id
          ? {
              ...current,
              updatedAt: optimisticUserMessage.createdAt,
              messageCount: current.messageCount + 1,
              messages: [...current.messages, optimisticUserMessage],
            }
          : current,
      );
      const workflowStage = runSession.workflow.stage;
      const isChairAiControlCommand = looksLikeChairAiControlCommand(trimmedContent);
      const shouldUseWorkflowChat =
        workflowStage === "topic_input" ||
        workflowStage === "topic_confirmation" ||
        workflowStage === "paper_style_confirmation" ||
        workflowStage === "literature_confirmation" ||
        workflowStage === "idea_generation_confirmation" ||
        workflowStage === "idea_check_confirmation" ||
        workflowStage === "idea_confirm_selection" ||
        workflowStage === "idea_scoring_choice" ||
        workflowStage === "user_scoring" ||
        workflowStage === "idea_selection" ||
        workflowStage === "idea_custom_confirmation" ||
        workflowStage === "idea_selected" ||
        workflowStage === "claim_evidence_contract" ||
        workflowStage === "data_need_check" ||
        workflowStage === "data_contract" ||
        workflowStage === "data_auto_acquisition" ||
        workflowStage === "data_intake_validation" ||
        workflowStage === "plan_feedback_choice" ||
        workflowStage === "plan_user_feedback" ||
        workflowStage === "plan_selection" ||
        workflowStage === "plan_custom_confirmation" ||
        workflowStage === "plan_selected" ||
        workflowStage === "derivation_review" ||
        workflowStage === "calculation_need_check" ||
        workflowStage === "derivation_feedback_choice" ||
        workflowStage === "derivation_user_feedback" ||
        workflowStage === "data_feedback_choice" ||
        workflowStage === "data_revision" ||
        workflowStage === "data_user_feedback" ||
        workflowStage === "program_plan_feedback_choice" ||
        workflowStage === "program_plan_user_feedback" ||
        workflowStage === "program_data_preparation" ||
        workflowStage === "program_feedback_choice" ||
        workflowStage === "program_user_feedback" ||
        workflowStage === "program_scoring_choice" ||
        workflowStage === "program_user_scoring" ||
        workflowStage === "computation_review" ||
        workflowStage === "evidence_ledger" ||
        workflowStage === "claim_reconciliation" ||
        workflowStage === "manuscript_draft" ||
        workflowStage === "manuscript_review" ||
        workflowStage === "journal_fit_review" ||
        workflowStage === "paper_feedback_choice" ||
        workflowStage === "paper_user_feedback" ||
        workflowStage === "paper_scoring_choice" ||
        workflowStage === "paper_user_scoring" ||
        workflowStage === "export_complete" ||
        workflowStage === "final_report" ||
        isChairAiControlCommand;
      const nextSession =
        shouldUseWorkflowChat
          ? await advanceResearchWorkflow((sessionForRun ?? activeSession).id, {
              content: trimmedContent,
              modelIds: selectedChairAiModelIds,
              chairAiModelId: selectedModelId,
              requestId,
              timeoutSeconds,
            }, controller.signal)
          : await sendMessage(
              (sessionForRun ?? activeSession).id,
              { content: trimmedContent, modelId: selectedModelId, requestId, timeoutSeconds },
              controller.signal,
            );
      nextTimeoutAutoResearchEnabled = nextSession.autoResearchEnabled;
      applyActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(
        isAbortError(caught)
          ? "Request stopped."
          : caught instanceof Error
            ? caught.message
            : "Failed to send message.",
      );
    } finally {
      finishRequestRun(nextTimeoutAutoResearchEnabled);
      setBusy(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    await submitSessionTurn(draft, { clearDraft: true });
  }

  useEffect(() => {
    if (!activeSessionId || (busy && !lightweightRunInProgress)) {
      return;
    }

    const sessionId = activeSessionId;
    const controller = new AbortController();
    const epoch = navigationEpoch.current;
    let polling = false;
    let refreshingProjects = false;
    let lastProjectsRefresh = 0;
    const pollIntervalMs =
      lightweightRunInProgress || activeSessionAutoResearchEnabled || activeGenerationRunId || activeProgramRunId || activePaperRunId ? 2000 : 5000;
    const refreshProjects = () => {
      if (busy || refreshingProjects || (lightweightRunInProgress && Date.now() - lastProjectsRefresh < 5000)) return;
      refreshingProjects = true;
      lastProjectsRefresh = Date.now();
      void refreshSessions(controller.signal).then(listing => {
        if (controller.signal.aborted || navigationEpoch.current !== epoch || activeProjectRef.current !== sessionId) return;
        projectListRefreshPending.current = false;
        setSessions(listing);
      }).catch(() => { /* The next eligible poll refreshes Projects. */ }).finally(() => { refreshingProjects = false; });
    };
    const poll = () => {
      if (polling) return;
      polling = true;
      void (async () => {
        try {
          const latest = await fetchSession(sessionId, controller.signal);
          if (controller.signal.aborted || navigationEpoch.current !== epoch || activeProjectRef.current !== sessionId) return;
          applyActiveSession(latest);
          // A stage can be accepted before its first timer exists. Keep reading the
          // running task even when the independent Projects refresh is still pending.
          refreshProjects();
        } catch {
          // Ignore polling hiccups; the next tick or manual refresh will retry.
        } finally { polling = false; }
      })();
    };
    if (lightweightRunInProgress) poll();
    else if (projectListRefreshPending.current) refreshProjects();
    const interval = window.setInterval(poll, pollIntervalMs);

    return () => { controller.abort(); window.clearInterval(interval); };
  }, [
    activeSessionId,
    activeSessionAutoResearchEnabled,
    activeGenerationRunId,
    activePaperRunId,
    activeProgramRunId,
    busy,
    lightweightRunInProgress,
  ]);

  async function handleUploadDocument(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    if (activeSession && originalWorkspaceLegacyReadOnly(activeSession.id)) { setError(LEGACY_READ_ONLY_HINT); return; }
    if (activeSession && !isV4DraftSession(activeSession) && !isLightweightSession(activeSession)) {
      setV4UploadFile(file); setV4Tools("evidence"); setError(""); return;
    }
    // eslint-disable-next-line react-hooks/purity -- This is the explicit file-input event handler, not render-time initialization.
    const uploadStartedAt = Date.now();
    setBusy(true); setError(""); setSourceUploadStartedAt(uploadStartedAt); setSourceUploadStatus("Uploading source files...");
    try {
      const project = activeSession ? await getSessionForMutation(activeSession) : await createSession(undefined, selectedModelId);
      if (!project) return;
      if (!activeSession) applyActiveSession(project, true);
      const uploaded = await uploadSourceDocument(project.id, file);
      applyActiveSession(uploaded); setSessions(await refreshSessions());
    } catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); }
    finally { setBusy(false); setSourceUploadStartedAt(null); setSourceUploadStatus(""); }
  }

  async function handleDeleteDocument(documentId: string, documentName: string) {
    if (!activeSession) {
      return;
    }

    if (!window.confirm(isLightweightSession(activeSession) ? lightweightFileUnuseConfirmation(documentName) : `Delete source file "${documentName}"?`)) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await deleteSourceDocument(sessionForMutation.id, documentId);
      applyActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to delete source file.");
    } finally {
      setBusy(false);
    }
  }

  function beginCreateModel() {
    if (models.length >= MAX_MODEL_REGISTRY_ENTRIES) {
      setError(`Model Registry supports up to ${MAX_MODEL_REGISTRY_ENTRIES} models.`);
      return;
    }

    setEditingModelId("");
    setModelDraft(createEmptyDraft());
    resetModelCatalog();
  }

  function beginEditModel(model: ModelConfig) {
    setEditingModelId(model.id);
    setModelDraft({
      ...model,
      apiKey: "",
      apiKeyEnv: model.apiKeyEnv ?? "",
      hasStoredApiKey: model.hasStoredApiKey ?? false,
      clearStoredApiKey: false,
    });
    resetModelCatalog(
      model.model,
      model.model ? "Saved model loaded. Fetch models again if you want to refresh the list." : "",
    );
  }

  async function handleFetchModelCatalog() {
    const baseUrl = modelDraft.baseUrl.trim();
    if (!baseUrl) {
      setModelCatalogStatus("Check failed: Base URL is required.");
      setModelCatalogStatusTone("error");
      return;
    }

    if (
      providerUsesGatewayToken(modelDraft.provider) &&
      !modelDraft.apiKey?.trim() &&
      !modelDraft.apiKeyEnv?.trim() &&
      !(Boolean(editingModelId) && modelDraft.hasStoredApiKey && !modelDraft.clearStoredApiKey)
    ) {
      setModelCatalogStatus("Check failed: provide an API key, an API key env name, or keep a saved key.");
      setModelCatalogStatusTone("error");
      return;
    }

    setModelCatalogBusy(true);
    setError("");
    setModelCatalogStatus("");
    setModelCatalogStatusTone("info");

    try {
      const fetched =
        providerUsesGatewayToken(modelDraft.provider)
          ? await fetchApiModels({
              provider: modelDraft.provider,
              baseUrl,
              apiKey: modelDraft.apiKey?.trim(),
              apiKeyEnv: modelDraft.apiKeyEnv?.trim(),
              existingModelId: editingModelId || undefined,
              allowStoredApiKey: Boolean(editingModelId) && !modelDraft.clearStoredApiKey,
            })
          : await scanLocalModels({ baseUrl });

      setModelCatalog(fetched);
      const currentModelId = modelDraft.model.trim();
      const resolvedModelId = fetched.some((entry) => entry.id === currentModelId) ? currentModelId : fetched[0]?.id ?? "";
      const resolvedEntry = fetched.find((entry) => entry.id === resolvedModelId);
      setModelDraft((current) => ({
        ...current,
        model: resolvedModelId,
        label: current.label.trim() || resolvedEntry?.label || resolvedModelId,
      }));
      setModelCatalogStatus(
        providerUsesGatewayToken(modelDraft.provider)
          ? `Check passed. Fetched ${fetched.length} API model${fetched.length === 1 ? "" : "s"}${resolvedModelId ? `; selected ${resolvedModelId}.` : "."}`
          : `Check passed. Found ${fetched.length} local model${fetched.length === 1 ? "" : "s"}${resolvedModelId ? `; selected ${resolvedModelId}.` : "."}`,
      );
      setModelCatalogStatusTone("success");
    } catch (caught) {
      setModelCatalog([]);
      setModelCatalogStatus(
        `Check failed: ${caught instanceof Error ? caught.message : "Failed to load model list."}`,
      );
      setModelCatalogStatusTone("error");
    } finally {
      setModelCatalogBusy(false);
    }
  }

  async function handleSaveModel(event: FormEvent) {
    event.preventDefault();
    const modelName = modelDraft.model.trim();
    const label = modelDraft.label.trim() || modelName;
    const baseUrl = modelDraft.baseUrl.trim();

    if (!modelName || !baseUrl) {
      setError("Model ID and base URL are required.");
      return;
    }

    const hasInlineApiKey = Boolean(modelDraft.apiKey?.trim());
    const hasApiKeyEnv = Boolean(modelDraft.apiKeyEnv?.trim());
    const hasStoredApiKey = Boolean(modelDraft.hasStoredApiKey && !modelDraft.clearStoredApiKey);

    if (providerUsesGatewayToken(modelDraft.provider) && !hasInlineApiKey && !hasApiKeyEnv && !hasStoredApiKey) {
      setError("API models need either an API key in the form or an apiKeyEnv value.");
      return;
    }

    const resolvedId =
      editingModelId ||
      modelDraft.id.trim() ||
      slugify(label) ||
      `${modelDraft.provider}-${slugify(modelName) || "model"}`;

    const nextModel: ModelConfig = {
      id: resolvedId,
      label,
      provider: modelDraft.provider,
      model: modelName,
      baseUrl,
      apiKey: hasInlineApiKey ? modelDraft.apiKey?.trim() : undefined,
      apiKeyEnv: hasApiKeyEnv ? modelDraft.apiKeyEnv?.trim() : undefined,
      hasStoredApiKey,
      clearStoredApiKey: modelDraft.clearStoredApiKey,
      temperatureOverride: modelDraft.temperatureOverride,
    };

    setBusy(true);
    setError("");
    try {
      if (!editingModelId && models.length >= MAX_MODEL_REGISTRY_ENTRIES) {
        throw new Error(`Model Registry supports up to ${MAX_MODEL_REGISTRY_ENTRIES} models.`);
      }

      const nextModels = editingModelId
        ? models.map((model) => (model.id === editingModelId ? nextModel : model))
        : [...models, nextModel];
      const saved = await saveModels(nextModels.map((model) => createModelSavePayload(model)));
      setModels(saved);
      const { nextSelectedId } = reconcileSelectedModel(
        saved,
        editingModelId === selectedModelId ? nextModel.id : selectedModelId,
      );
      setSelectedModelId(nextSelectedId);
      setEditingModelId("");
      setModelDraft(createEmptyDraft());
      resetModelCatalog();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to save model config.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteModel(modelId: string) {
    if (!window.confirm("Delete this model config from the GUI registry?")) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const nextModels = models.filter((model) => model.id !== modelId);
      const saved = await saveModels(nextModels.map((model) => createModelSavePayload(model)));
      setModels(saved);
      const { nextSelectedId } = reconcileSelectedModel(saved, selectedModelId);
      setSelectedModelId(nextSelectedId);
      if (editingModelId === modelId) {
        setEditingModelId("");
        setModelDraft(createEmptyDraft());
        resetModelCatalog();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to delete model config.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReorderModels(fromId: string, toId: string) {
    const nextModels = reorderModelConfigs(models, fromId, toId);
    if (nextModels === models || nextModels.every((model, index) => model.id === models[index]?.id)) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const saved = await saveModels(nextModels.map((model) => createModelSavePayload(model)));
      setModels(saved);
      const { nextSelectedId } = reconcileSelectedModel(saved, selectedModelId);
      setSelectedModelId(nextSelectedId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to reorder models.");
    } finally {
      setBusy(false);
      setDraggedModelId("");
      setDragOverModelId("");
    }
  }

  function handleModelDragStart(modelId: string) {
    setDraggedModelId(modelId);
    setDragOverModelId(modelId);
  }

  function handleModelDragEnd() {
    setDraggedModelId("");
    setDragOverModelId("");
  }

  const workspacePageHidden = (page: WorkspacePage) => workspacePage !== page;
  const workspacePageLabel = WORKSPACE_PAGES.find(page => page.id === workspacePage)!.label;
  const headerStats = (
    <div className="header-stats">
      <div className="stat-card">
        <strong>{activeSession?.messages.filter(shouldDisplayMessage).length ?? 0}</strong>
        <span>messages</span>
      </div>
      <div className="stat-card">
        <strong>{activeSession?.activity.length ?? 0}</strong>
        <span>events</span>
      </div>
      <div className="stat-card">
        <strong>{activeSession?.documents.length ?? 0}</strong>
        <span>files</span>
      </div>
      <div className="stat-card warning">
        <strong>{pendingActionCount}</strong>
        <span>pending actions</span>
      </div>
    </div>
  );

  const sourceUploadControls = (
    <div className="composer-tools">
      <label className={`upload-control ${busy ? "disabled" : ""}`}>
        <input
          type="file"
          accept=".pdf,.csv,.tex,.ltx,.txt,.tar,.tar.gz,.tgz,.src,application/pdf,text/csv,text/plain,text/x-tex,application/gzip,application/x-gzip,application/x-tar"
          onChange={(event) => void handleUploadDocument(event)}
          disabled={busy}
        />
        <span>{sourceUploadStatus ? "Running AutoPhysicist..." : busy ? "Working..." : "Upload Source"}</span>
      </label>
      <p className="muted">
        {sourceUploadStatus ||
          "For best results, upload the source paper as TeX or enter its arXiv identifier in the chat."}
      </p>
    </div>
  );

  const workspaceGlobalMessages = (
    <>
      {connectionProgress ? (
        <div className="panel" role="status" aria-live="polite">
          {connectionProgress.phase === "waiting"
            ? `The local server is still starting or reconnecting. Retrying in ${Math.ceil((connectionProgress.retryDelayMs ?? 0) / 1000)}s…`
            : connectionProgress.resource === "session"
              ? "Connected. Loading your latest project…"
              : "Connecting to the local server…"}
          <span className="muted"> {`Attempt ${connectionProgress.attempt} of ${connectionProgress.maxAttempts}.`}</span>
        </div>
      ) : null}
      {connectionError ? (
        <div className="error-banner" role="alert">
          <p>Could not load AutoPhysicist. {connectionError}</p>
          <button type="button" onClick={() => {
            setConnectionError("");
            setConnectionProgress({ resource: "workspace", phase: "connecting", attempt: 1, maxAttempts: 5 });
            setConnectionRetryKey((current) => current + 1);
          }}>Retry connection</button>
        </div>
      ) : null}
      {error ? <div className="error-banner">{error}</div> : null}
      {v4Runtime?.error ? <div className="error-banner" role="alert">{v4Runtime.error}</div> : null}
      {legacyReadOnly && activeSession ? <LegacyFrozenBanner sessionId={activeSession.id} sourceRevision={activeSession.workflowRevision} draft={!v4Session} /> : null}
      {lightweightSession ? <LightweightPausePanel key={`${lightweightSession.id}:${lightweightSession.lwProjection.pause?.cause ?? ""}`} session={lightweightSession} models={models}
        onSession={applyActiveSession} onError={setError} /> : null}
    </>
  );

  const researchTools = (
    <>
      <V4ReadingProgress value={v4Runtime?.dataReading} />
      {v4Session && v4Tools === "evidence" && <V4OriginalTools key={`${v4Tools}:${activeSessionId}:${v4UploadFile?.name ?? ""}`} mode="evidence" initialFile={v4UploadFile} session={v4Session} disabled={busy || v4RuntimeBusy} detectedPython={runtime?.python.executable} suggestedWorkspace={activeSession?.workspacePath}
        onSession={(next: V4Session, created?: boolean) => {
          const epoch = navigationEpoch.current;
          rememberV4OriginalSnapshot(next);
          void fetchV4OriginalSession(next.id).then(projected => {
            if (navigationEpoch.current !== epoch) return;
            applyActiveSession(projected, Boolean(created)); if (created) setV4Tools(null);
          }).catch(failure => { if (navigationEpoch.current === epoch) setError(String(failure)); });
          void refreshSessions().then(setSessions).catch(failure => setError(String(failure)));
        }} onError={setError} onBusy={setBusy} onClose={() => setV4Tools(null)} />}
    </>
  );

  const authorInformation = (
    activeSession ? (
      <form
        ref={authorFormRef}
        className="author-metadata panel"
        onSubmit={(event) => {
          event.preventDefault();
          void persistAuthorDrafts();
        }}
      >
        <div className="author-metadata-head">
          <div>
            <strong>Author Information</strong>
            <p className="muted">{lightweightSession ? lightweightSession.lwProjection.authors.description : "Saved as project metadata. This does not modify accepted research artifacts or imply inclusion in a generated manuscript."}</p>
          </div>
          <div className="author-meta-actions">
            <button className="ghost compact-button" type="button" onClick={handleAddAuthor}>
              Add Author
            </button>
            <button
              className="ghost compact-button"
              type="submit"
              disabled={authorsSaving || !activeSession}
            >
              {authorsSaving ? "Saving..." : "Save Authors"}
            </button>
          </div>
        </div>

        {authorSaveStatus ? <p className="note-text author-save-status">{authorSaveStatus}</p> : null}

        <div className="author-list">
          {authorDrafts.map((author, index) => (
            <article key={author.id} className="author-card">
              <div className="author-card-head">
                <strong>{index === 0 ? "First Author" : `Author ${index + 1}`}</strong>
                <div className="author-card-actions">
                  <button
                    className="ghost compact-button"
                    type="button"
                    onClick={() => moveAuthor(author.id, "up")}
                    disabled={index === 0}
                  >
                    Up
                  </button>
                  <button
                    className="ghost compact-button"
                    type="button"
                    onClick={() => moveAuthor(author.id, "down")}
                    disabled={index === authorDrafts.length - 1}
                  >
                    Down
                  </button>
                  <button
                    className="ghost compact-button"
                    type="button"
                    onClick={() => handleRemoveAuthor(author.id)}
                    disabled={authorDrafts.length === 1}
                  >
                    Remove
                  </button>
                </div>
              </div>

              <div className="author-grid">
                <label className="author-field">
                  <span className="field-label">Name</span>
                  <input
                    name={`authors.${index}.name`}
                    value={author.name}
                    onChange={(event) => updateAuthorDraft(author.id, "name", event.target.value)}
                    placeholder="Full name"
                  />
                </label>
                <label className="author-field">
                  <span className="field-label">Affiliation</span>
                  <input
                    name={`authors.${index}.affiliation`}
                    value={author.affiliation}
                    onChange={(event) => updateAuthorDraft(author.id, "affiliation", event.target.value)}
                    placeholder="Institution"
                  />
                </label>
                <label className="author-field author-field-wide">
                  <span className="field-label">Address</span>
                  <input
                    name={`authors.${index}.address`}
                    value={author.address}
                    onChange={(event) => updateAuthorDraft(author.id, "address", event.target.value)}
                    placeholder="Institution address"
                  />
                </label>
                <label className="author-field">
                  <span className="field-label">Email</span>
                  <input
                    name={`authors.${index}.email`}
                    value={author.email}
                    onChange={(event) => updateAuthorDraft(author.id, "email", event.target.value)}
                    placeholder="name@example.com"
                  />
                </label>
                <label className="author-field">
                  <span className="field-label">ORCID</span>
                  <input
                    name={`authors.${index}.orcid`}
                    value={author.orcid}
                    onChange={(event) => updateAuthorDraft(author.id, "orcid", event.target.value)}
                    placeholder="0000-0000-0000-0000"
                  />
                </label>
                <label className="author-field author-field-wide">
                  <span className="field-label">Acknowledgments</span>
                  <input
                    name={`authors.${index}.fund`}
                    value={author.fund}
                    onChange={(event) => updateAuthorDraft(author.id, "fund", event.target.value)}
                    placeholder="Acknowledgments / funding support"
                  />
                </label>
              </div>
            </article>
          ))}
        </div>
      </form>
    ) : originalWorkspaceLightweightEnabled() ? <LightweightDefaultAuthors /> : null
  );

  return (
    <div className="codex-shell dashboard-shell" data-theme={resolvedAppearance} data-appearance-preference={appearancePreference} data-workspace-page={workspacePage}>
      <aside className="left-rail">
        <div className="brand-card panel">
          <div className="brand-lockup">
            <img className="brand-logo-mark" src={autoPhysicistLogoMark} alt="" aria-hidden="true" />
            <p className="brand-wordmark autophysicist-wordmark" aria-label="AutoPhysicist-T">
              <span className="autophysicist-wordmark-auto">Auto</span>
              <span className="autophysicist-wordmark-physicist">Physicist</span>
              <span className="autophysicist-wordmark-suffix">-T</span>
            </p>
          </div>
          <p className="muted">
            Research, Derivation, Program and Writing Paper
          </p>
          <button onClick={() => { setWorkspacePage("research"); void handleCreateSession(); }} disabled={busy || !chairAiPreferenceReady}>
            New Project
          </button>
        </div>

        <nav className="workspace-navigation" aria-label="Workspace pages">
          {WORKSPACE_PAGES.map(page => (
            <button key={page.id} type="button" aria-current={workspacePage === page.id ? "page" : undefined}
              data-workspace-page-target={page.id} onClick={() => setWorkspacePage(page.id)}>
              {page.label}
            </button>
          ))}
        </nav>

        <div className="panel models-panel" hidden={workspacePageHidden("models")}>
          <div className="section-head">
            <h2>Models</h2>
            <span className="subtle-badge">ChairAI</span>
          </div>
          <div className="current-model-card">
            <div>
              <span className="current-model-label">ChairAI</span>
              <strong className="chairperson-name">{selectedModel?.label ?? "No ChairAI selected"}</strong>
              <p className="muted">
                {selectedModel
                  ? `${formatProviderLabel(selectedModel)} · ${selectedModel.model}`
                  : models.length === 0
                    ? "Add an API model in Model Registry."
                    : "Choose a ChairAI before sending a prompt."}
              </p>
            </div>
            {selectedModel ? <span className="status-badge approved chairperson-badge">ChairAI</span> : null}
          </div>
          <label className="field-label chairperson-label" htmlFor="single-model">
            ChairAI
          </label>
          <select
            id="single-model"
            value={selectedModelId}
            disabled={busy || v4RuntimeBusy}
            onChange={(event) => handlePrimaryModelChange(event.target.value)}
          >
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
          <div className="model-stack">
            {models.map((model) => {
              const primary = selectedModelId === model.id;
              const draggable = !busy;
              const dragClassName =
                dragOverModelId && dragOverModelId === model.id && draggedModelId !== model.id ? " drag-target" : "";
              return (
                <button
                  key={model.id}
                  className={`model-chip${primary ? " active current" : ""}${dragClassName}`}
                  type="button"
                  draggable={draggable}
                  onDragStart={() => handleModelDragStart(model.id)}
                  onDragOver={(event) => {
                    if (!draggedModelId || draggedModelId === model.id) {
                      return;
                    }
                    event.preventDefault();
                    if (dragOverModelId !== model.id) {
                      setDragOverModelId(model.id);
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (!draggedModelId || draggedModelId === model.id) {
                      return;
                    }
                    void handleReorderModels(draggedModelId, model.id);
                  }}
                  onDragEnd={handleModelDragEnd}
                  onClick={() => handlePrimaryModelChange(model.id)}
                >
                  <span className="model-chip-copy">
                    <strong>{model.label}</strong>
                    <small className={primary ? "chairperson-copy" : undefined}>
                      {primary ? "ChairAI" : formatProviderLabel(model)}
                    </small>
                  </span>
                  <span className="model-chip-tags">
                    {primary ? <span className="subtle-badge chairperson-badge">ChairAI</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="panel workspace-settings-panel" hidden={workspacePageHidden("settings")}>
          <div className="section-head">
            <h2>Workspace</h2>
          </div>
          <label className="field-label" htmlFor="workspace-path">
            Active root
          </label>
          <input
            id="workspace-path"
            value={workspacePath}
            onChange={(event) => setWorkspacePath(event.target.value)}
            placeholder={"D:\\research\\project"}
          />
          <div className="form-actions">
            <button onClick={handleSaveWorkspace} disabled={busy} type="button">
              Save Workspace
            </button>
            <button className="ghost" onClick={() => void handleRefreshRuntime()} disabled={busy} type="button">
              Rescan Python
            </button>
          </div>
          <div className="runtime-card">
            <strong>Detected Python</strong>
            <p className="muted">
              {runtime?.python.detected
                ? `${runtime.python.executable} - ${runtime.python.version ?? "version unknown"}`
                : runtime?.python.error ?? "No Python interpreter detected yet."}
            </p>
            <small>
              {runtime?.python.detected ? `Source: ${runtime.python.source}` : "The backend will retry when rescanned."}
            </small>
          </div>
        </div>

        <div className="panel model-registry-panel" hidden={workspacePageHidden("models")}>
          <div className="section-head">
            <h2>Model Registry</h2>
            <button
              className="ghost compact-button"
              type="button"
              onClick={beginCreateModel}
              disabled={models.length >= MAX_MODEL_REGISTRY_ENTRIES && !editingModelId}
            >
              New
            </button>
          </div>
          <p className="muted">{models.length === 0
            ? "Add an API model with your provider's Base URL, Model ID and API key."
            : `Up to ${MAX_MODEL_REGISTRY_ENTRIES} models can be saved in the registry.`}</p>

          <div className="registry-list">
            {models.map((model) => (
              <div
                key={model.id}
                className={`registry-card${dragOverModelId && dragOverModelId === model.id && draggedModelId !== model.id ? " drag-target" : ""}`}
                draggable={!busy}
                onDragStart={() => handleModelDragStart(model.id)}
                onDragOver={(event) => {
                  if (!draggedModelId || draggedModelId === model.id) {
                    return;
                  }
                  event.preventDefault();
                  if (dragOverModelId !== model.id) {
                    setDragOverModelId(model.id);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (!draggedModelId || draggedModelId === model.id) {
                    return;
                  }
                  void handleReorderModels(draggedModelId, model.id);
                }}
                onDragEnd={handleModelDragEnd}
              >
                <div>
                  <strong>{model.label}</strong>
                  <small>{formatProviderLabel(model)}</small>
                </div>
                <div className="registry-actions">
                  <button className="ghost compact-button" type="button" onClick={() => beginEditModel(model)}>
                    Edit
                  </button>
                  <button className="ghost compact-button" type="button" onClick={() => void handleDeleteModel(model.id)}>
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>

          <form className="model-form" onSubmit={(event) => void handleSaveModel(event)}>
            <label className="field-label" htmlFor="model-label">
              Display name
            </label>
            <input
              id="model-label"
              value={modelDraft.label}
              onChange={(event) => setModelDraft((current) => ({ ...current, label: event.target.value }))}
              placeholder="Name shown in AutoPhysicist"
            />

            <div className="model-form-grid">
              <div>
                <label className="field-label" htmlFor="model-provider">
                  Provider
                </label>
                <select
                  id="model-provider"
                  value={modelDraft.provider}
                  onChange={(event) => {
                    const provider = event.target.value as ModelConfig["provider"];
                    setModelDraft((current) => ({
                      ...current,
                      provider,
                      model: "",
                      baseUrl:
                        current.baseUrl === getProviderDefaultBaseUrl("openai-compatible") ||
                        current.baseUrl === getProviderDefaultBaseUrl("ollama")
                          ? ""
                          : current.baseUrl,
                      apiKey: providerUsesGatewayToken(provider) ? current.apiKey : "",
                      apiKeyEnv: providerUsesGatewayToken(provider) ? current.apiKeyEnv : "",
                      clearStoredApiKey: providerUsesGatewayToken(provider) ? current.clearStoredApiKey : false,
                      hasStoredApiKey: providerUsesGatewayToken(provider) ? current.hasStoredApiKey : false,
                    }));
                    resetModelCatalog();
                  }}
                >
                  <option value="openai-compatible">API</option>
                  <option value="ollama">Local Model</option>
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="model-name">
                  Model ID
                </label>
                <input
                  id="model-name"
                  list="model-catalog-options"
                  value={modelDraft.model}
                  onChange={(event) => setModelDraft((current) => ({ ...current, model: event.target.value }))}
                  placeholder={getProviderModelPlaceholder(modelDraft.provider)}
                />
                <datalist id="model-catalog-options">
                  {modelCatalogOptions.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </datalist>
              </div>
            </div>

            <label className="field-label" htmlFor="model-base-url">
              Base URL
            </label>
            <input
              id="model-base-url"
              value={modelDraft.baseUrl}
              onChange={(event) => {
                const nextBaseUrl = event.target.value;
                setModelDraft((current) => ({
                  ...current,
                  baseUrl: nextBaseUrl,
                  model: "",
                }));
                resetModelCatalog();
              }}
              placeholder={getProviderBaseUrlPlaceholder(modelDraft.provider)}
            />

            {providerUsesGatewayToken(modelDraft.provider) ? (
              <>
                <label className="field-label" htmlFor="model-api-key">
                  {getProviderApiKeyLabel()}
                </label>
                <input
                  id="model-api-key"
                  type="password"
                  value={modelDraft.apiKey ?? ""}
                  onChange={(event) =>
                    setModelDraft((current) => ({
                      ...current,
                      apiKey: event.target.value,
                      clearStoredApiKey: false,
                    }))
                  }
                  placeholder={
                    getProviderApiKeyPlaceholder(
                      Boolean(modelDraft.hasStoredApiKey),
                      Boolean(modelDraft.clearStoredApiKey),
                    )
                  }
                  autoComplete="off"
                />

                {modelDraft.hasStoredApiKey && !modelDraft.clearStoredApiKey ? (
                  <div className="inline-note-row">
                    <span className="muted note-text">
                      An encrypted API key is already stored for this model.
                    </span>
                    <button
                      className="ghost compact-button"
                      type="button"
                      onClick={() =>
                        setModelDraft((current) => ({
                          ...current,
                          apiKey: "",
                          hasStoredApiKey: false,
                          clearStoredApiKey: true,
                        }))
                      }
                    >
                      Clear Saved Key
                    </button>
                  </div>
                ) : null}

                {modelDraft.clearStoredApiKey ? (
                  <p className="muted note-text">
                    Saved encrypted key will be removed when you save this model.
                  </p>
                ) : null}

                <label className="field-label" htmlFor="model-api-key-env">
                  Environment Variable Name (optional)
                </label>
                <input
                  id="model-api-key-env"
                  value={modelDraft.apiKeyEnv ?? ""}
                  onChange={(event) => setModelDraft((current) => ({ ...current, apiKeyEnv: event.target.value }))}
                  placeholder={getProviderApiKeyEnvPlaceholder()}
                />
              </>
            ) : null}

            <div className="model-catalog-row">
              <button
                className="ghost"
                disabled={busy || modelCatalogBusy}
                type="button"
                onClick={() => void handleFetchModelCatalog()}
              >
                {modelCatalogBusy ? "Checking..." : "Check"}
              </button>
              {modelCatalogStatus ? (
                <p className={`note-text model-catalog-status ${modelCatalogStatusTone}`}>{modelCatalogStatus}</p>
              ) : null}
            </div>

            <div className="form-actions">
              <button disabled={busy || modelCatalogBusy} type="submit">
                {editingModelId ? "Save Model" : "Add Model"}
              </button>
              <button className="ghost" disabled={busy || modelCatalogBusy} type="button" onClick={beginCreateModel}>
                Reset
              </button>
            </div>
          </form>
        </div>

      </aside>

      <main className="conversation-column">
        <header className="conversation-header panel">
          <div>
            <p className="eyebrow">{"Workspace / " + workspacePageLabel}</p>
            {activeSession && editingSessionId === activeSession.id ? (
              <input
                className="conversation-title-input"
                value={sessionTitleDraft}
                onChange={(event) => setSessionTitleDraft(event.target.value)}
                onBlur={() => void commitSessionTitle(activeSession.id)}
                onKeyDown={(event) => handleSessionTitleKeyDown(event, activeSession.id)}
                autoFocus
              />
            ) : (
              <h2
                className={activeSession ? "editable-conversation-title" : undefined}
                onClick={() => {
                  if (activeSession) {
                    beginRenameSession(activeSession);
                  }
                }}
              >
                {activeSession?.title ?? "No session selected"}
              </h2>
            )}
          </div>
          <div className="workspace-header-tools">
            {headerStats}
            <label className="appearance-control" htmlFor="workspace-appearance">
              <span>Appearance</span>
              <select id="workspace-appearance" className="appearance-select" aria-label="Appearance" value={appearancePreference} onChange={handleAppearanceChange}>
                <option value="night">Night</option>
                <option value="day">Day</option>
                <option value="system">System</option>
              </select>
            </label>
          </div>
        </header>

        <div className="workspace-global-message">{workspaceGlobalMessages}</div>
        {chairAiPreferenceReady && models.length === 0 && !workspacePageHidden("research") ? (
          <p className="muted">Open Models to add your API model before starting research.</p>
        ) : null}
        <div className="workspace-research-tools" hidden={workspacePageHidden("research")}>{researchTools}</div>

        <section className="conversation-body panel" hidden={workspacePageHidden("research")}>
          <div className="message-list" ref={messageListRef}>
            {[...(activeSession?.messages ?? [])]
              .filter(shouldDisplayMessage)
              .sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime())
              .map((message) => (
              <MessageCard key={message.id} message={message} models={models} />
            ))}
            {activeSession && shouldShowSourceUploadPrompt(activeSession) ? (
              <SourceUploadPromptCard session={activeSession} />
            ) : null}
            {!activeSession || isV4DraftSession(activeSession) && activeSession.messages.length === 0 ? (
              <div className="empty-state">
                <h3>Start from a source paper</h3>
                <p>
                  Recommended: upload a TeX source file or a paper PDF, or paste an arXiv ID.
                  AutoPhysicist can then move toward idea generation, novelty context checking, and a unified Research Contract.
                </p>
              </div>
            ) : null}
          </div>
        </section>

        <section className="panel workflow-panel" hidden={workspacePageHidden("research")}>
            <div className="section-head">
              <h2>Research Workflow</h2>
              <span className="subtle-badge">{getSkeletonFlowBadge(activeSession)}</span>
            </div>

            <div className="workflow-subsection">
              <div className="workflow-subsection-head">
                <h3>Stage Navigator</h3>
                <p className="muted">Full AutoPhysicist route; the current web run is being expanded stage by stage.</p>
              </div>
              {workflowIdeaSelection ? (
                <div className="workflow-selection-banner" role="status">
                  <div className="workflow-selection-banner-copy">
                    <div className="workflow-selection-banner-head">
                      <strong>Final Idea Selection</strong>
                      <span>
                        {workflowIdeaSelection.selectionMode === "composite"
                          ? "Composite"
                          : workflowIdeaSelection.selectionMode === "single"
                            ? "Single"
                            : "No target"}
                        {" · "}
                        {workflowIdeaSelection.constituentIdeaIds.length} constituent
                        {workflowIdeaSelection.constituentIdeaIds.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    {selectedWorkflowIdea ? (
                      <span className="workflow-selection-target" title={selectedWorkflowIdea.title}>
                        Selection provenance: {selectedWorkflowIdea.title}
                      </span>
                    ) : null}
                    <span
                      className="workflow-selection-target"
                      title={workflowIdeaSelection.selectionRationale}
                    >
                      Selection rationale: {workflowIdeaSelection.selectionRationale}
                    </span>
                    {activeSession.workflow.activeResearchTargetTitle ? (
                      <span
                        className="workflow-selection-target"
                        title={activeSession.workflow.activeResearchTargetTitle}
                      >
                        Active Research Target: {activeSession.workflow.activeResearchTargetTitle}
                      </span>
                    ) : null}
                  </div>
                  <span className="workflow-selection-review-state">
                    {workflowIdeaSelection.journalLevelPotential === "regenerate_required"
                      ? "Regeneration required"
                      : workflowIdeaSelection.selectionMode === "composite" &&
                          activeSession.workflow.researchTargetNoveltyCheckRequired
                        ? "Bounded target novelty recheck required"
                        : "Selection authority recorded"}
                  </span>
                </div>
              ) : null}
              {sourceJsonResponseReceiptCount > 0 ||
              sourceDigestJsonRepairRounds > 0 ||
              sourceFormulaLedgerJsonRepairRounds > 0 ? (
                <div className="workflow-selection-banner" role="status">
                  <div className="workflow-selection-banner-copy">
                    <div className="workflow-selection-banner-head">
                      <strong>Source JSON contract audit</strong>
                      <span>
                        Digest repairs {sourceDigestJsonRepairRounds}
                        {" · "}
                        Ledger repairs {sourceFormulaLedgerJsonRepairRounds}
                        {" · "}
                        {sourceJsonResponseReceiptCount} call receipt
                        {sourceJsonResponseReceiptCount === 1 ? "" : "s"}
                      </span>
                    </div>
                  </div>
                  <span className="workflow-selection-review-state">
                    Source contract retry · validation-gate repair budget unchanged
                  </span>
                </div>
              ) : null}
              {activeSession?.workflow.activeRepairPacket?.status === "active" ? (
                <div className="workflow-repair-banner" role="status">
                  <div>
                    <strong>Active Repair</strong>
                    <span>
                      {activeSession.workflow.activeRepairPacket.sourceGateLabel}
                      {" to "}
                      {activeSession.workflow.activeRepairPacket.targetRoute.replace(/_/g, " ")}
                    </span>
                  </div>
                  <div className="workflow-repair-banner-meta">
                    <span>
                      {activeSession.workflow.activeRepairPacket.sourceGateId === "data_need_check" ? (
                        <>
                          Automatic repairs {activeSession.workflow.validationGateRepairRounds?.data_need_check ?? 0}/1
                          {activeSession.workflow.activeRepairPacket.mode === "manual" ? " · user-requested extra repair" : " · return to Data-Need Check for recheck"}
                        </>
                      ) : (
                        <>
                          Attempt {activeSession.workflow.activeRepairPacket.attempt}/
                          {activeSession.workflow.activeRepairPacket.maxAttempts}
                        </>
                      )}
                    </span>
                    <span>
                      {activeSession.workflow.activeRepairReceipt ||
                      activeSession.workflow.activeRepairReceiptPath
                        ? "API receipt recorded"
                        : "API receipt pending"}
                    </span>
                  </div>
                </div>
              ) : null}
              <div className="workflow-phase-stack">
                {SKELETON_FLOW_PHASES.map((phase) => {
                  const phaseStages = SKELETON_FLOW_STAGES.filter((stage) => stage.phase === phase.id);
                  const phaseStatuses = phaseStages.map((stage) => {
                    const index = getSkeletonStageIndex(stage.id);
                    return getSkeletonFlowStageDisplayStatus(activeSession, stage.id, index);
                  });
                  const completedCount = phaseStatuses.filter((status) => status === "done").length;
                  const notExecutedCount = phaseStages.filter((stage, index) => phaseStatuses[index] === "skipped"
                    && getSkeletonFlowStageStatusLabel(activeSession, stage.id, phaseStatuses[index]) === "Not executed").length;
                  const skippedCount = phaseStatuses.filter((status) => status === "skipped").length - notExecutedCount;
                  const activeCount = phaseStatuses.filter((status) => status === "current").length;
                  const blockedCount = phaseStatuses.filter((status) => status === "failed").length;
                  const waitingCount = phaseStatuses.filter((status) => status === "upcoming").length;
                  const phaseStatusSummary = lightweightSession ? lightweightPhaseSummary(lightweightSession, phase.id) : [
                    completedCount ? `${completedCount} completed` : "",
                    skippedCount ? `${skippedCount} skipped` : "",
                    notExecutedCount ? `${notExecutedCount} not executed` : "",
                    activeCount ? `${activeCount} active` : "",
                    blockedCount ? `${blockedCount} blocked` : "",
                    waitingCount ? `${waitingCount} waiting` : "",
                  ].filter(Boolean).join(" / ");
                  const phaseState = phaseStatuses.includes("current")
                    ? "current"
                    : phaseStatuses.includes("failed")
                      ? "failed"
                      : completedCount + skippedCount + notExecutedCount === phaseStages.length
                        ? "done"
                        : "upcoming";

                  return (
                    <section key={phase.id} className={`workflow-phase-card ${lightweightSession ? lightweightPhaseClass(lightweightSession, phase.id) : phaseState}`}>
                      <div className="workflow-phase-head">
                        <div>
                          <strong>{phase.label}</strong>
                          <small>{phase.caption}</small>
                        </div>
                        <span className="workflow-phase-count">
                          {phaseStatusSummary}
                        </span>
                      </div>
                      <div className="workflow-stage-track">
                        {phaseStages.map((milestone) => {
                          const index = getSkeletonStageIndex(milestone.id);
                          const status = getSkeletonFlowStageDisplayStatus(activeSession, milestone.id, index);

                          return (
                            <div key={milestone.id} className={`workflow-stage-chip ${lightweightSession ? lightweightChipClass(lightweightSession, milestone.id) : status}`}
                              title={lightweightSession ? lightweightChipTitle(lightweightSession, milestone.id) : undefined}>
                              <span className="workflow-stage-index">{index + 1}</span>
                              <div className="workflow-stage-copy">
                                <strong>{milestone.label}</strong>
                                <small>{getSkeletonFlowStageStatusLabel(activeSession, milestone.id, status)}</small>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>

          </section>

        <form ref={composerFormRef} className="composer panel" hidden={workspacePageHidden("research")} onSubmit={(event) => void handleSubmit(event)}>
          {lightweightSession ? <LightweightManualHandoff session={lightweightSession} /> : null}
          <textarea
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (originalWorkspaceLightweightEnabled()) noteLightweightDraftEdit(lightweightSession?.id ?? null, lightweightSession?.lwProjection.manualWait?.callId ?? null);
              v4DraftBinding.current = v4Session ? { sessionId: v4Session.id, attemptId: v4Session.activeAttemptId } : null;
            }}
            onKeyDown={handleComposerKeyDown}
            placeholder={getSkeletonComposerPlaceholder(activeSession)}
            rows={10}
          />
          {lightweightSession ? <LightweightComposerHint sessionId={lightweightSession.id} /> : null}
          <div className="composer-footer">
            <div className="auto-research-panel">
              <div className="auto-research-head">
                <strong>Auto Research</strong>
                <div className="auto-research-toggle" role="group" aria-label="Auto Research mode">
                  <button
                    type="button"
                    className={`compact-button ${activeSession?.autoResearchEnabled ? "ghost" : "toggle-active"}`}
                    onClick={() => void handleSetAutoResearch(false)}
                    disabled={busy || !activeSession || legacyReadOnly}
                  >
                    Off
                  </button>
                  <button
                    type="button"
                    className={`compact-button ${activeSession?.autoResearchEnabled ? "toggle-active" : "ghost"}`}
                    onClick={() => void handleSetAutoResearch(true)}
                    disabled={busy || !activeSession || Boolean(v4Session?.terminal) || legacyReadOnly}
                    title={legacyReadOnly ? LEGACY_READ_ONLY_HINT : "Enable bounded forward Auto Research using the selected registry model."}
                  >
                    {activeSession?.autoResearchEnabled ? "Running" : "On"}
                  </button>
                </div>
              </div>
              <p className="muted" data-workflow-adoption="v4-original-controls">
                <strong>Auto Research:</strong> Runs successive workflow stages automatically when enabled.
              </p>
            </div>
            <div className="composer-actions">
              {showExecutionControls ? (
                <div className="request-status">
                  {v4RequestTiming ? (
                    <span className="request-timer" title={executionSummary}
                      style={v4RequestTiming.remainingSeconds <= 120 ? { color: "#d9534f", fontWeight: 600 } : undefined}>
                      {`${v4RequestTiming.kind === "program_execution" ? "Program run active" : "Request active"} · ${formatElapsedTime(v4RequestTiming.elapsedSeconds)} elapsed · ${formatElapsedTime(v4RequestTiming.remainingSeconds)} left`}
                    </span>
                  ) : requestStartedAt != null ? (
                    <span
                      className="request-timer"
                      title={executionSummary}
                      style={
                        requestTimeoutSeconds - requestElapsedSeconds <= 120
                          ? { color: "#d9534f", fontWeight: 600 }
                          : undefined
                      }
                    >
                      {`Request active · ${formatElapsedTime(requestElapsedSeconds)} elapsed · ${formatElapsedTime(
                        Math.max(0, requestTimeoutSeconds - requestElapsedSeconds),
                      )} left`}
                    </span>
                  ) : activeGenerationRun ? (
                    <span
                      className="request-timer"
                      title={executionSummary}
                      style={
                        (activeGenerationRun.timeoutSeconds ?? configuredWorkflowStepTimeoutSeconds) - backgroundRunElapsedSeconds <= 120
                          ? { color: "#d9534f", fontWeight: 600 }
                          : undefined
                      }
                    >
                      {`${formatGenerationRunLabel(activeGenerationRun.kind)}${
                        formatGenerationRunProgress(activeGenerationRun)
                          ? ` · ${formatGenerationRunProgress(activeGenerationRun)}`
                          : ""
                      } · ${formatGenerationRunActivity(activeGenerationRun)} · ${formatElapsedTime(backgroundRunElapsedSeconds)} elapsed · ${formatElapsedTime(
                        Math.max(0, (activeGenerationRun.timeoutSeconds ?? configuredWorkflowStepTimeoutSeconds) - backgroundRunElapsedSeconds),
                      )} left`}
                    </span>
                  ) : activeProgramRun ? (
                    <span
                      className="request-timer"
                      title={executionSummary}
                      style={
                        activeProgramRun.timeoutSeconds - backgroundRunElapsedSeconds <= 120
                          ? { color: "#d9534f", fontWeight: 600 }
                          : undefined
                      }
                    >
                      {`${
                        activeProgramRun.generatedFiles.length
                          ? `${activeProgramRun.generatedFiles.length} file(s) generated`
                          : "Program run active"
                      } · ${formatElapsedTime(backgroundRunElapsedSeconds)} elapsed · ${formatElapsedTime(
                        Math.max(0, activeProgramRun.timeoutSeconds - backgroundRunElapsedSeconds),
                      )} left`}
                    </span>
                  ) : activePaperRun ? (
                    <span
                      className="request-timer"
                      title={executionSummary}
                      style={
                        (activePaperRun.timeoutSeconds ?? configuredWorkflowStepTimeoutSeconds) - backgroundRunElapsedSeconds <= 120
                          ? { color: "#d9534f", fontWeight: 600 }
                          : undefined
                      }
                    >
                      {`${activePaperRun.mode === "revision" ? "Paper revision active" : "Paper drafting active"} · ${formatElapsedTime(backgroundRunElapsedSeconds)} elapsed · ${formatElapsedTime(
                        Math.max(0, (activePaperRun.timeoutSeconds ?? configuredWorkflowStepTimeoutSeconds) - backgroundRunElapsedSeconds),
                      )} left`}
                    </span>
                  ) : busy || v4RuntimeBusy ? (
                    <span className="request-timer" title="The app is busy. Stop clears the active request when available.">
                      Working...
                    </span>
                  ) : null}
                  {v4RequestTiming || requestStartedAt != null ||
                  activeProgramRun != null ||
                  activeGenerationRun != null ||
                  activePaperRun != null ? (
                    <>
                      <button
                        className="ghost"
                        type="button"
                        title="Extend this request's time budget by 30 minutes"
                        disabled={Boolean(v4RequestTiming && (v4RequestTiming.expired || v4ExtensionBusy))}
                        onClick={() => void handleExtendRequest(30 * 60)}
                      >
                        +30m
                      </button>
                      <button
                        className="ghost"
                        type="button"
                        title="Extend this request's time budget by 1 hour"
                        disabled={Boolean(v4RequestTiming && (v4RequestTiming.expired || v4ExtensionBusy))}
                        onClick={() => void handleExtendRequest(60 * 60)}
                      >
                        +1h
                      </button>
                    </>
                  ) : null}
                  <button className="ghost" type="button" onClick={() => void handleStopRequest()}>
                    Stop
                  </button>
                </div>
              ) : null}
              <button disabled={busy || (v4RuntimeBusy && !lightweightInterruptDraft(lightweightSession, draft)) || !activeSession || !draft.trim() || (!v4Session && !lightweightSession && !selectedModelId && !candidateNoveltyMechanicalControl(activeSession.workflow, draft))} type="submit">
                {busy ? "Running..." : "Send"}
              </button>
              {showInlineElapsedTimer ? (
                <span className="send-adjacent-timer" title={sourceUploadStartedAt == null && stageElapsed ? stageElapsed.title : executionSummary || sourceUploadStatus || "Elapsed time"}>
                  {inlineElapsedLabel} {formatElapsedTime(inlineElapsedSeconds)}
                  {sourceUploadStartedAt == null && stageElapsed?.incomplete ? " (known; total unknown)" : ""}
                </span>
              ) : null}
            </div>
          </div>
        </form>
        <section className="panel source-upload-panel" hidden={workspacePageHidden("research") && workspacePageHidden("files")}>{sourceUploadControls}</section>
      </main>

      <aside className="inspector-column">
        <section className="panel inspector-panel inspector-scroll-panel projects-panel" hidden={workspacePageHidden("projects")}>
          <div className="section-head">
            <div className="header-stats">
              <h2>Projects</h2>
              <span className="subtle-badge">{sessions.length}</span>
            </div>
            <button
              type="button"
              className={`ghost compact-button ${deleteAllConfirmArmed ? "danger-button" : ""}`}
              onClick={() => void handleDeleteAllSessions()}
              disabled={busy || (!sessions.length && !originalWorkspaceLightweightEnabled())}
              title={
                deleteAllConfirmArmed
                  ? lightweightDeleteAllConfirmTitle(originalWorkspaceLightweightEnabled()) ?? "Click again to permanently delete all projects."
                  : "Delete all projects after an in-page confirmation step."
              }
            >
              {deleteAllConfirmArmed ? "Confirm Delete All" : "Delete All"}
            </button>
          </div>
          <div className="session-list scrollable-panel-content projects-scrollable-content">
            {originalWorkspaceLightweightEnabled() ? <LightweightListNotices /> : null}
            {sessions.map((session) => {
              const active = activeSession?.id === session.id;
              const editing = editingSessionId === session.id;

              if (editing && !active) {
                return (
                  <div key={session.id} className="session-card-row">
                    <div className="session-card active session-card-editing">
                      <input
                        value={sessionTitleDraft}
                        onChange={(event) => setSessionTitleDraft(event.target.value)}
                        onBlur={() => void commitSessionTitle(session.id)}
                        onKeyDown={(event) => handleSessionTitleKeyDown(event, session.id)}
                        autoFocus
                      />
                      <span>{new Date(session.updatedAt).toLocaleString()}{lightweightFlowLabel(session, originalWorkspaceLightweightEnabled()) ? <>{" "}<small style={{ whiteSpace: "nowrap" }}>{`· ${lightweightFlowLabel(session, originalWorkspaceLightweightEnabled())}`}</small></> : null}</span>
                      <div className="session-stats">
                        <small>{isLightweightSummary(session) ? `${session.lwSummary.requestCount} requests` : `${(session as V4OriginalSummary).v4Summary?.totalRequests ?? session.messageCount} ${(session as V4OriginalSummary).v4Summary ? "requests" : "messages"}`}</small>
                        <small>{isLightweightSummary(session) ? `${session.lwSummary.fileCount} files` : `${(session as V4OriginalSummary).v4Summary?.artifactCount ?? session.documentCount} ${(session as V4OriginalSummary).v4Summary ? "records" : "files"}`}</small>
                        <small>{session.pendingCommandCount} pending cmds</small>
                      </div>
                    </div>
                    <button
                      className="ghost compact-button delete-session-button"
                      type="button"
                      onClick={() => void handleDeleteSession(session)}
                      disabled={busy}
                      aria-label={`Delete ${session.title}`}
                      title="Delete project"
                    >
                      ×
                    </button>
                  </div>
                );
              }

              return (
                <div key={session.id} className="session-card-row">
                  <button
                    className={active ? "session-card active" : "session-card"}
                    type="button"
                    onClick={() => { setWorkspacePage("research"); void handleSelectSession(session.id); }}
                  >
                    <strong
                      className="editable-session-title"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        beginRenameSession(session);
                      }}
                    >
                      {session.title}
                    </strong>
                    <span>{new Date(session.updatedAt).toLocaleString()}{lightweightFlowLabel(session, originalWorkspaceLightweightEnabled()) ? <>{" "}<small style={{ whiteSpace: "nowrap" }}>{`· ${lightweightFlowLabel(session, originalWorkspaceLightweightEnabled())}`}</small></> : null}</span>
                    <div className="session-stats">
                      <small>{isLightweightSummary(session) ? `${session.lwSummary.requestCount} requests` : `${(session as V4OriginalSummary).v4Summary?.totalRequests ?? session.messageCount} ${(session as V4OriginalSummary).v4Summary ? "requests" : "messages"}`}</small>
                      <small>{isLightweightSummary(session) ? `${session.lwSummary.fileCount} files` : `${(session as V4OriginalSummary).v4Summary?.artifactCount ?? session.documentCount} ${(session as V4OriginalSummary).v4Summary ? "records" : "files"}`}</small>
                      <small>{session.pendingCommandCount} pending cmds</small>
                    </div>
                  </button>
                  <button
                    className="ghost compact-button delete-session-button"
                    type="button"
                    onClick={() => void handleDeleteSession(session)}
                    disabled={busy}
                    aria-label={`Delete ${session.title}`}
                    title="Delete project"
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <section className="panel inspector-panel inspector-scroll-panel pdf-documents-panel" hidden={workspacePageHidden("files")}>
          <div className="section-head">
            <h2>Uploaded Files</h2>
            <span className="subtle-badge">{activeSession?.documents.length ?? 0}</span>
          </div>

          {activeSession?.documents.length ? (
            <div className="document-list scrollable-panel-content pdf-documents-scrollable-content">
              {activeSession.documents.map((document) => (
                <div key={document.id} className="document-row" style={lightweightDocument(document)?.status === "unused" ? { opacity: 0.55 } : undefined}>
                  <div className="document-name" title={`${document.name} - ${lightweightDocumentStats(document) ?? formatDocumentStats(document)}`}>
                    <strong>{isV4OriginalDocument(document) ? <a style={{ color: "inherit" }} href={document.v4Document.originalHref ?? document.v4Document.registrationHref} target="_blank" rel="noreferrer">{document.name}</a> : isV4DraftDocument(document) ? <a style={{ color: "inherit" }} href={document.v4DraftFile.href} target="_blank" rel="noreferrer">{document.name}</a> : lightweightDocument(document) ? <a style={{ color: "inherit" }} href={lightweightDocument(document)!.href} target="_blank" rel="noreferrer">{document.name}</a> : document.name}</strong>
                    <small>{lightweightDocumentStats(document) ?? formatDocumentStats(document)}</small>
                    {document.sourceResolutionNote ? <small>{document.sourceResolutionNote}</small> : null}
                    {lightweightDocument(document) ? <small className="subtle-badge" data-lw-origin={lightweightDocument(document)!.origin}>{lightweightDocument(document)!.originLabel}</small> : null}
                  </div>
                  <button
                    className="ghost compact-button delete-session-button"
                    type="button"
                    onClick={() => void handleDeleteDocument(document.id, document.name)}
                    disabled={busy || isV4OriginalDocument(document) || lightweightDocument(document)?.status === "unused"}
                    aria-label={lightweightFileButtonLabel(document, originalWorkspaceLightweightEnabled()) ?? `Delete ${document.name}`}
                    title={isV4OriginalDocument(document) ? "Registered v4 source and evidence records are immutable." : lightweightDocument(document) ? "No longer use this file in later requests; the original is kept" : "Delete source file"}
                  >
                    x
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-inline">No source files uploaded in this session yet.</div>
          )}
        </section>

        <section className="panel inspector-panel inspector-scroll-panel artifact-actions-panel" hidden={workspacePageHidden("files")}>
          <div className="section-head">
            <h2>Artifact Actions</h2>
            <span className="subtle-badge">{lightweightSession ? `${lightweightSession.lwProjection.deliveries.length} delivered` : v4Session ? `${v4Session.artifacts.filter(item => item.author !== "user_seed" && item.kind !== "external_evidence").length} artifacts` : `${generatedArtifactFileCount} files`}</span>
          </div>
          <div className="scrollable-panel-content artifact-actions-scrollable-content artifact-actions-content">
            {lightweightSession ? <LightweightArtifacts key={lightweightSession.id} session={lightweightSession} onSession={applyActiveSession}
              onOpenTask={next => { setWorkspacePage("research"); applyActiveSession(next, true); void refreshSessions().then(setSessions).catch(() => undefined); }} />
              : v4Session ? <V4OriginalArtifacts key={v4Session.id} session={v4Session} authors={activeSession?.authors} legacyReadOnly={legacyReadOnly}
                onOpenTask={next => { setWorkspacePage("research"); applyActiveSession(next, true); void refreshSessions().then(setSessions).catch(() => undefined); }} /> : <>
            {visiblePrimaryArtifactItems.length ? (
              <div className="workflow-action-grid">
                {visiblePrimaryArtifactItems.flatMap((item) =>
                  item.label === "Program" && displayedWorkflowFigurePaths.length
                    ? [renderArtifactActionCard(item), renderFigureActionsCard()]
                    : [renderArtifactActionCard(item)],
                )}
              </div>
            ) : (
              <div className="empty-inline">No workflow artifacts generated yet.</div>
            )}

            {visibleActiveRepairArtifactItems.length ? (
              <section className="artifact-action-subsection">
                <h3>Active Repair</h3>
                <div className="workflow-action-grid">
                  {visibleActiveRepairArtifactItems.map(renderArtifactActionCard)}
                </div>
              </section>
            ) : null}

            {visibleSupportingArtifactItems.length ? (
              <details className="artifact-supporting-files">
                <summary>
                  <span>Supporting Files</span>
                  <span className="subtle-badge">
                    {countArtifactFiles(visibleSupportingArtifactItems)} files
                  </span>
                </summary>
                <div className="workflow-action-grid artifact-supporting-files-grid">
                  {visibleSupportingArtifactItems.map(renderArtifactActionCard)}
                </div>
              </details>
            ) : null}
            </>}
          </div>
        </section>

        <div className="workspace-authors-panel" hidden={workspacePageHidden("settings")}>{authorInformation}</div>

      </aside>
    </div>
  );
}
