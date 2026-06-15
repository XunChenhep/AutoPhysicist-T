import { ChangeEvent, FormEvent, KeyboardEvent, useEffect, useMemo, useState } from "react";
import { useRef } from "react";
import { Children } from "react";
import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import autoPhysicistLogoMark from "./assets/autophysicist-logo-mark.svg";
import {
  advanceResearchWorkflow,
  createSession,
  deleteAllSessions,
  deleteSourceDocument,
  deleteSession,
  extendWorkflowProgramRun,
  fetchApiModels,
  fetchBootstrap,
  extendActiveRequest,
  fetchRuntime,
  fetchSession,
  refreshSessions,
  saveModels,
  scanLocalModels,
  setWorkflowDerivationFeedbackPreference,
  selectWorkflowIdea,
  selectWorkflowPlan,
  sendMessage,
  setWorkflowPlanFeedbackPreference,
  setWorkflowUserScoringPreference,
  submitWorkflowUserScores,
  updateSessionAutoResearch,
  updateSessionAuthors,
  uploadSourceDocument,
  updateSessionTitle,
  updateWorkspace,
  stopActiveRequest,
  stopWorkflowPaperRun,
  stopWorkflowGenerationRun,
  stopWorkflowProgramRun,
} from "./api";
import type {
  AuthorProfile,
  ModelCatalogEntry,
  ModelConfig,
  ResearchCitationPlanEntry,
  ResearchDataArtifact,
  ResearchDerivationNote,
  ResearchPaperDraft,
  ResearchPaperRunState,
  ResearchIdea,
  ResearchPlan,
  ResearchProgramDraft,
  ResearchWorkflowGenerationRunState,
  ResearchProgramRunState,
  ResearchWorkflowStage,
  ResearchSession,
  RuntimeInfo,
  SessionDocument,
  SessionMessage,
  SessionSummary,
} from "./types";

const SELECTED_MODEL_STORAGE_KEY = "autophysicist:selected-model-id";
const LEGACY_SELECTED_MODEL_STORAGE_KEY = "research-workbench:selected-model-id";
const ACTIVE_REQUEST_STORAGE_KEY = "autophysicist:active-request";
const CHAIR_AI_KICKOFF_PROMPT = "Which source paper should AutoPhysicist start from?";
const DEFAULT_REQUEST_TIMEOUT_SECONDS = 1_800;
const AUTO_RESEARCH_REQUEST_TIMEOUT_SECONDS = 1_800;
const REQUEST_EXTENSION_THIRTY_MINUTES_SECONDS = 1_800;
const REQUEST_EXTENSION_ONE_HOUR_SECONDS = 3_600;
const MAX_MODEL_REGISTRY_ENTRIES = 5;
const WORKFLOW_MILESTONES: Array<{ id: string; label: string; stages: ResearchWorkflowStage[] }> = [
  { id: "topic", label: "Topic", stages: ["topic_input", "topic_confirmation"] },
  { id: "literature", label: "Literature", stages: ["literature_confirmation"] },
  { id: "ideas", label: "Ideas", stages: ["idea_scoring_choice", "user_scoring", "idea_selection", "idea_custom_confirmation", "idea_selected", "claim_evidence_contract"] },
  { id: "plans", label: "Plans", stages: ["plan_feedback_choice", "plan_user_feedback", "plan_selection", "plan_custom_confirmation", "plan_selected"] },
  { id: "derivation", label: "Derivation", stages: ["derivation_review", "derivation_feedback_choice", "derivation_user_feedback"] },
  { id: "data", label: "Data", stages: ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation", "data_feedback_choice", "data_revision", "data_user_feedback"] },
  {
    id: "program",
    label: "Program",
    stages: ["calculation_need_check", "program_plan_feedback_choice", "program_plan_user_feedback", "program_data_preparation", "program_feedback_choice", "program_user_feedback", "program_scoring_choice", "program_user_scoring", "computation_review", "evidence_ledger"],
  },
  {
    id: "paper",
    label: "Paper",
    stages: ["claim_reconciliation", "manuscript_draft", "manuscript_review", "repair_router", "journal_fit_review", "paper_feedback_choice", "paper_user_feedback", "paper_scoring_choice", "paper_user_scoring"],
  },
  { id: "check", label: "Check", stages: [] },
  { id: "export", label: "Export", stages: ["export_complete", "final_report"] },
];
const SKELETON_FLOW_STAGES = [
  { id: "reference_intake", label: "Reference Intake", phase: "source" },
  { id: "source_resolution_digest", label: "Source Resolution / Source Digest", phase: "source" },
  { id: "source_formula_ledger", label: "Source Formula Ledger", phase: "source" },
  { id: "literature_survey", label: "Literature Survey", phase: "source" },
  { id: "idea_generation", label: "Idea Generation", phase: "idea" },
  { id: "novelty_context_check", label: "Novelty Context Check", phase: "idea" },
  { id: "idea_confirmation", label: "Idea Selection", phase: "idea" },
  { id: "research_target_contract", label: "Research Target Contract", phase: "idea" },
  { id: "claim_evidence_contract", label: "Claim-Evidence Contract", phase: "idea" },
  { id: "data_need_check", label: "Data-Need Check", phase: "data_derivation" },
  { id: "data_contract", label: "Data Contract", phase: "data_derivation" },
  { id: "data_auto_acquisition", label: "Data Auto Acquisition", phase: "data_derivation" },
  { id: "data_intake_validation", label: "Data Intake Validation", phase: "data_derivation" },
  { id: "derivation_plan", label: "Derivation Plan", phase: "data_derivation" },
  { id: "equation_lock", label: "Equation Lock", phase: "data_derivation" },
  { id: "algebra_draft", label: "Algebra Draft", phase: "data_derivation" },
  { id: "algebra_review", label: "Algebra Review", phase: "data_derivation" },
  { id: "derivation_execution", label: "Derivation Execution", phase: "data_derivation" },
  { id: "derivation_review", label: "Derivation Review", phase: "data_derivation" },
  { id: "calculation_need_check", label: "Calculation-Need Check", phase: "data_derivation" },
  { id: "programming_plan", label: "Programming Plan", phase: "program" },
  { id: "program_data_preparation", label: "Program Data Preparation", phase: "program" },
  { id: "code_generation", label: "Code Generation", phase: "program" },
  { id: "program_execution", label: "Program Execution", phase: "program" },
  { id: "figures", label: "Figure Outputs", phase: "program" },
  { id: "computation_review", label: "Computation Review", phase: "program" },
  { id: "evidence_ledger", label: "Evidence Ledger", phase: "program" },
  { id: "claim_reconciliation", label: "Claim Reconciliation", phase: "manuscript" },
  { id: "manuscript_draft", label: "Manuscript Draft", phase: "manuscript" },
  { id: "manuscript_review", label: "Manuscript Review", phase: "manuscript" },
  { id: "repair_router", label: "Repair Router", phase: "manuscript" },
  { id: "journal_fit_review", label: "Journal-Fit Review", phase: "manuscript" },
  { id: "export_paper", label: "Export Paper", phase: "manuscript" },
  { id: "final_report", label: "Final Report", phase: "manuscript" },
] as const;
const SKELETON_FLOW_PHASES = [
  { id: "source", label: "Source", caption: "reference and literature context" },
  { id: "idea", label: "Idea", caption: "selection, publication viability, and claim boundary" },
  { id: "data_derivation", label: "Data & Derivation", caption: "inputs, equations, and checks" },
  { id: "program", label: "Program & Evidence", caption: "Python run, figures, evidence ledger" },
  { id: "manuscript", label: "Manuscript", caption: "review, routing, and export" },
] as const;
const WORKFLOW_IDEA_CANDIDATE_TARGET = 5;
const SKELETON_STAGE_IDS = SKELETON_FLOW_STAGES.map((stage) => stage.id);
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
  "research target contract": "research_target_contract",
  "publication viability gate": "research_target_contract",
  "publication-viability gate": "research_target_contract",
  "claim evidence contract": "claim_evidence_contract",
  "claim-evidence contract": "claim_evidence_contract",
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
  "equation lock": "equation_lock",
  "source equation lock": "equation_lock",
  "source-equation lock": "equation_lock",
  "notation lock": "equation_lock",
  "algebra draft": "algebra_draft",
  "algebra self-audit": "algebra_draft",
  "algebra review": "algebra_review",
  "algebra verification": "algebra_review",
  "derivation peer review": "derivation_execution",
  derivation: "derivation_review",
  "derivation execution": "derivation_execution",
  "derivation execution draft": "derivation_execution",
  "derivation review": "derivation_review",
  "calculation need check": "calculation_need_check",
  "calculation-need check": "calculation_need_check",
  "programming plan": "programming_plan",
  "program data preparation": "program_data_preparation",
  "data binding manifest": "program_data_preparation",
  "data binding": "program_data_preparation",
  "code generation": "code_generation",
  "program execution": "program_execution",
  figures: "figures",
  "program figures": "figures",
  "figure generation": "figures",
  "generated figures": "figures",
  "computation review": "computation_review",
  "evidence ledger": "evidence_ledger",
  "claim reconciliation": "claim_reconciliation",
  "manuscript draft": "manuscript_draft",
  "export paper": "export_paper",
  "manuscript review": "manuscript_review",
  "repair router": "repair_router",
  "journal-fit improvement route": "repair_router",
  "journal fit improvement route": "repair_router",
  "improvement route": "repair_router",
  "journal-fit review": "journal_fit_review",
  "journal fit review": "journal_fit_review",
  "final report": "final_report",
};
type CompareDomain = "ideas" | "plans" | "derivations" | "programs" | "papers";
type CompareEntry = {
  id: string;
  title: string;
  proposerLabel: string;
  scoreLabel: string;
  summary: string;
  details: string[];
  emphasis: "Top option" | "Strong alternative" | "Alternative";
};

type WorkflowQualityLedgerEntry = {
  id: string;
  label: string;
  status: string;
  summary: string;
};

function isProgramGeneratedFigurePath(value: string | undefined | null): boolean {
  const normalized = String(value ?? "").replace(/\\/g, "/");
  const fileName = normalized.split("/").filter(Boolean).pop()?.toLowerCase() ?? "";
  if (!/\.pdf$/i.test(fileName)) {
    return false;
  }
  if (/(?:report|review|ledger|contract|summary|diagnostic_report|calculation_diagnostic_report)/i.test(fileName)) {
    return false;
  }
  return (
    /(?:^|\/)figures?\//i.test(normalized) ||
    /(?:^fig(?:ure)?|[_-]fig(?:ure)?|plot|chart|residual|curve)/i.test(fileName)
  );
}

function getWorkflowProgramFigurePath(session?: ResearchSession | null): string {
  return getWorkflowProgramFigurePaths(session)[0] ?? "";
}

function getWorkflowProgramFigurePaths(session?: ResearchSession | null): string[] {
  if (!session) {
    return [];
  }
  const topProgram =
    session.workflow.programs.find((entry) => entry.id === session.workflow.topProgramId) ??
    [...session.workflow.programs].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  const candidates = [
    ...(session.workflow.programRun?.generatedFiles ?? []),
    ...(topProgram?.outputs ?? []),
  ];
  const prioritized = [
    ...candidates.filter((candidate) => /(?:^|[\\/])figures?[\\/]/i.test(candidate) && isProgramGeneratedFigurePath(candidate)),
    ...candidates.filter(isProgramGeneratedFigurePath),
  ];
  return Array.from(new Set(prioritized));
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
      .replace(/\\sqrt\s*\{([^{}]+)\}/g, "√($1)")
      .replace(/\\(?:mathrm|operatorname|text|mathbf|mathcal|rm)\s*\{([^{}]+)\}/g, "$1")
      .replace(/\\bar\s*\{([^{}]+)\}/g, "$1\u0305");
  }

  const replacements: Array<[RegExp, string]> = [
    [/\\pm\b/g, "±"],
    [/\\mp\b/g, "∓"],
    [/\\times\b/g, "×"],
    [/\\cdot\b/g, "·"],
    [/\\leq?\b/g, "≤"],
    [/\\geq?\b/g, "≥"],
    [/\\neq\b/g, "≠"],
    [/\\approx\b/g, "≈"],
    [/\\sim\b/g, "∼"],
    [/\\to\b|\\rightarrow\b/g, "→"],
    [/\\left\b|\\right\b/g, ""],
    [/\\,/g, " "],
    [/\\;/g, " "],
    [/\\:/g, " "],
    [/\\alpha\b/g, "α"],
    [/\\beta\b/g, "β"],
    [/\\gamma\b/g, "γ"],
    [/\\delta\b/g, "δ"],
    [/\\epsilon\b|\\varepsilon\b/g, "ε"],
    [/\\theta\b/g, "θ"],
    [/\\lambda\b/g, "λ"],
    [/\\mu\b/g, "μ"],
    [/\\nu\b/g, "ν"],
    [/\\rho\b/g, "ρ"],
    [/\\sigma\b/g, "σ"],
    [/\\tau\b/g, "τ"],
    [/\\phi\b|\\varphi\b/g, "φ"],
    [/\\chi\b/g, "χ"],
    [/\\ell\b/g, "ℓ"],
    [/\\pi\b/g, "π"],
    [/\\Delta\b/g, "Δ"],
    [/\\Gamma\b/g, "Γ"],
    [/\\Lambda\b/g, "Λ"],
    [/\\infty\b/g, "∞"],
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

function renderLatexDisplayChildrenWithMath(children: ReactNode, keyPrefix = "tex"): ReactNode {
  return Children.map(children, (child, index) => {
    if (typeof child === "string") {
      return renderTextWithMath(child, `${keyPrefix}-${index}`);
    }
    return child;
  });
}

function replaceSimpleLatexCommand(
  value: string,
  command: string,
  replacer: (body: string) => string,
): string {
  const pattern = new RegExp(`\\\\${command}\\s*\\{([^{}]*(?:\\{[^{}]*\\}[^{}]*)*)\\}`, "g");
  return value.replace(pattern, (_match, body: string) => replacer(body));
}

function normalizeLatexWorkflowTextForDisplay(content: string): string {
  let text = (content || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const documentMatch = text.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/i);
  if (documentMatch?.[1]) {
    text = documentMatch[1].trim();
  }

  if (!/\\(?:section|subsection|subsubsection|paragraph|begin\{itemize\}|begin\{enumerate\}|item\b|textbf|emph|textit|texttt|noindent|par\b|href|url|path)\b/.test(text)) {
    return text;
  }

  text = text
    .replace(/\\maketitle\b/g, "")
    .replace(/\\title\{([^{}]*)\}/g, "# $1")
    .replace(/\\author\{([^{}]*)\}/g, "$1")
    .replace(/\\date\{[^{}]*\}/g, "")
    .replace(/\\section\*?\{([^{}]*)\}/g, "\n# $1\n")
    .replace(/\\subsection\*?\{([^{}]*)\}/g, "\n## $1\n")
    .replace(/\\subsubsection\*?\{([^{}]*)\}/g, "\n### $1\n")
    .replace(/\\paragraph\*?\{([^{}]*)\}/g, "\n**$1.** ")
    .replace(/\\begin\{itemize\}/g, "\n")
    .replace(/\\end\{itemize\}/g, "\n")
    .replace(/\\begin\{enumerate\}/g, "\n")
    .replace(/\\end\{enumerate\}/g, "\n")
    .replace(/^[ \t]*\\item\s+/gm, "- ")
    .replace(/\\noindent\b/g, "")
    .replace(/\\par\b/g, "\n")
    .replace(/\\href\{([^{}]+)\}\{([^{}]+)\}/g, "[$2]($1)")
    .replace(/\\url\{([^{}]+)\}/g, "$1")
    .replace(/\\path\{([^{}]+)\}/g, "`$1`");

  for (let pass = 0; pass < 3; pass += 1) {
    text = replaceSimpleLatexCommand(text, "textbf", (body) => `**${body}**`);
    text = replaceSimpleLatexCommand(text, "emph", (body) => `*${body}*`);
    text = replaceSimpleLatexCommand(text, "textit", (body) => `*${body}*`);
    text = replaceSimpleLatexCommand(text, "texttt", (body) => `\`${body}\``);
  }

  return text
    .replace(/\\&/g, "&")
    .replace(/\\%/g, "%")
    .replace(/\\_/g, "_")
    .replace(/\\#/g, "#")
    .replace(/\\\$/g, "$")
    .replace(/\\textasciitilde\{\}/g, "~")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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

function getProviderApiKeyLabel(provider: ModelConfig["provider"]): string {
  return "API key";
}

function getProviderApiKeyPlaceholder(
  provider: ModelConfig["provider"],
  hasStoredApiKey: boolean,
  clearStoredApiKey: boolean,
): string {
  if (hasStoredApiKey && !clearStoredApiKey) {
    return "A saved key already exists. Paste a new key here to replace it.";
  }

  return "Paste the API key for this provider";
}

function getProviderApiKeyEnvPlaceholder(provider: ModelConfig["provider"]): string {
  return "Optional: environment variable name, e.g. OPENAI_API_KEY";
}

function getPaperRevisionTaskDisplayList(paper?: ResearchPaperDraft): string[] {
  const detailLines =
    paper?.sectionRevisionTaskDetails
      ?.map((detail) => ({
        section: detail.section?.trim() ?? "",
        issue: detail.issue?.trim() ?? "",
        action: detail.action?.trim() ?? "",
      }))
      .filter((detail) => detail.section || detail.issue || detail.action)
      .map((detail) =>
        detail.issue ? `${detail.section}: ${detail.action} (Issue: ${detail.issue})` : `${detail.section}: ${detail.action}`,
      ) ?? [];

  if (detailLines.length) {
    return detailLines;
  }

  return (paper?.sectionRevisionTasks ?? []).map((task) => task.trim()).filter(Boolean);
}

function getPaperRevisionTaskSummary(paper?: ResearchPaperDraft, limit = 3): string {
  const tasks = getPaperRevisionTaskDisplayList(paper);
  return tasks.slice(0, limit).join(" | ");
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

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function formatProviderLabel(provider: ModelConfig["provider"]): string {
  if (provider === "ollama") {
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

function withFallbackText(value: string | null | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length ? trimmed : fallback;
}

function reconcileSelectedModel(nextModels: ModelConfig[], currentSelectedId: string) {
  const validIds = new Set(nextModels.map((model) => model.id));
  const nextSelectedId = validIds.has(currentSelectedId) ? currentSelectedId : nextModels[0]?.id ?? "";
  return { nextSelectedId };
}

function normalizeWorkflowMessageForDisplay(message: SessionMessage): string {
  let content = message.content;
  if (message.role === "user") {
    const workflowEchoMatch = content.trim().match(/^\?+\s*(Research Target Contract|Publication Viability Gate|Claim-Evidence Contract|Data-Need Check|Data Contract|Data Auto Acquisition|Data Intake Validation|Derivation Plan|Derivation Execution|Derivation Review|Calculation-Need Check|Programming Plan|Program Data Preparation|Code Generation|Program Execution|Computation Review|Evidence Ledger|Claim Reconciliation|Manuscript Draft|Manuscript Review|Repair Router|Journal-Fit Improvement Route|Journal-Fit Review|Export Paper|Final Report)\s*$/i);
    if (workflowEchoMatch?.[1]) {
      return `Workflow command: ${workflowEchoMatch[1]}`;
    }
  }

  if (message.role !== "assistant") {
    return content;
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

function LatexMessageBlock({ content }: { content: string }) {
  const displayContent = normalizeLatexWorkflowTextForDisplay(content);
  return (
    <ReactMarkdown
      className="latex-body"
      remarkPlugins={[remarkGfm]}
      components={{
        p(props) {
          const { children, ...rest } = props;
          return <p {...rest}>{renderLatexDisplayChildrenWithMath(children, "p")}</p>;
        },
        li(props) {
          const { children, ...rest } = props;
          return <li {...rest}>{renderLatexDisplayChildrenWithMath(children, "li")}</li>;
        },
        h1(props) {
          const { children, ...rest } = props;
          return <h1 {...rest}>{renderLatexDisplayChildrenWithMath(children, "h1")}</h1>;
        },
        h2(props) {
          const { children, ...rest } = props;
          return <h2 {...rest}>{renderLatexDisplayChildrenWithMath(children, "h2")}</h2>;
        },
        h3(props) {
          const { children, ...rest } = props;
          return <h3 {...rest}>{renderLatexDisplayChildrenWithMath(children, "h3")}</h3>;
        },
        h4(props) {
          const { children, ...rest } = props;
          return <h4 {...rest}>{renderLatexDisplayChildrenWithMath(children, "h4")}</h4>;
        },
        strong(props) {
          const { children, ...rest } = props;
          return <strong {...rest}>{renderLatexDisplayChildrenWithMath(children, "strong")}</strong>;
        },
        em(props) {
          const { children, ...rest } = props;
          return <em {...rest}>{renderLatexDisplayChildrenWithMath(children, "em")}</em>;
        },
        a(props) {
          const { children, ...rest } = props;
          return <a {...rest}>{renderLatexDisplayChildrenWithMath(children, "a")}</a>;
        },
        code(props) {
          const { className, children, ...rest } = props;
          const isBlock = Boolean(className);
          if (isBlock) {
            return (
              <code className={className} {...rest}>
                {children}
              </code>
            );
          }
          return (
            <code className="inline-code" {...rest}>
              {children}
            </code>
          );
        },
      }}
    >
      {displayContent}
    </ReactMarkdown>
  );
}

function ExpandableText({
  content,
  fallback,
  textClassName,
  clampClassName,
}: {
  content?: string | null;
  fallback: string;
  textClassName?: string;
  clampClassName: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const resolved = withFallbackText(content, fallback);
  const shouldShowToggle = resolved.length > 120 || resolved.includes("\n");

  return (
    <div className={`expandable-copy ${expanded ? "is-expanded" : ""}`}>
      <span className={[textClassName, clampClassName].filter(Boolean).join(" ")} title={resolved}>
        {resolved}
      </span>
      {shouldShowToggle ? (
        <button
          type="button"
          className="expand-toggle"
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? "Less" : "Expand"}
        </button>
      ) : null}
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
  const label = formatMessageLabel(message, models);
  const timestamp = new Date(message.createdAt).toLocaleTimeString();
  const isKickoffPrompt =
    message.role === "assistant" && message.content.trim().startsWith(CHAIR_AI_KICKOFF_PROMPT);
  const uploadDocumentMeta = message.role === "tool" && (message.toolName === "upload_pdf" || message.toolName === "upload_document")
    ? parseUploadDocumentMessage(message.content)
    : null;

  return (
    <article className={`message-card role-${message.role}${isKickoffPrompt ? " kickoff-message" : ""}`}>
      <div className="message-topline">
        <div>
          <strong>{label}</strong>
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
      ) : message.role === "tool" ? (
        <pre className="tool-payload">{message.content}</pre>
      ) : (
        <LatexMessageBlock content={normalizeWorkflowMessageForDisplay(message)} />
      )}
    </article>
  );
}

function shouldDisplayMessage(message: SessionMessage): boolean {
  return !(message.role === "tool" && message.toolName === "upload_document");
}

function hasVisibleUploadReadyMessage(session: ResearchSession): boolean {
  return session.messages.some(
    (message) =>
      message.role === "assistant" &&
      /(?:###\s+(?:Reference Intake Completed|Research Target Contract Completed|Source Uploaded)\b|\\subsubsection\*\{(?:Reference Intake Completed|Research Target Contract Completed|Source Uploaded)\})/i.test(message.content),
  );
}

function shouldShowSourceUploadPrompt(session: ResearchSession): boolean {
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
      ? "Auto Research is On. If the automatic early flow is still running, wait for the next completion message."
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

function formatWorkflowStage(stage: ResearchWorkflowStage): string {
  switch (stage) {
    case "topic_input":
      return "Topic Input";
    case "topic_confirmation":
      return "Topic Confirmation";
    case "paper_style_confirmation":
      return "Literature Survey";
    case "literature_confirmation":
      return "Literature Survey";
    case "idea_scoring_choice":
      return "Idea Selection";
    case "user_scoring":
      return "Idea Selection";
    case "idea_selection":
      return "Idea Selection";
    case "idea_custom_confirmation":
      return "Idea Confirmation";
    case "idea_selected":
      return "Idea Selected";
    case "plan_feedback_choice":
      return "Plan Selection";
    case "plan_user_feedback":
      return "Plan Selection";
    case "plan_selection":
      return "Plan Selection";
    case "plan_custom_confirmation":
      return "Plan Confirmation";
    case "plan_selected":
      return "Plan Selected";
    case "derivation_review":
      return "Derivation Review";
    case "calculation_need_check":
      return "Calculation-Need Check";
    case "program_plan_feedback_choice":
    case "program_plan_user_feedback":
      return "Programming Plan";
    case "program_data_preparation":
      return "Program Data Preparation";
    case "derivation_feedback_choice":
      return "Derivation Review";
    case "derivation_user_feedback":
      return "Derivation Review";
    case "data_feedback_choice":
      return "Data Review";
    case "data_revision":
      return "Data Revision";
    case "data_user_feedback":
      return "Data Review";
    case "program_feedback_choice":
      return "Program Review";
    case "program_user_feedback":
      return "Program Review";
    case "program_scoring_choice":
      return "Program Review";
    case "program_user_scoring":
      return "Program Review";
    case "computation_review":
      return "Computation Review";
    case "evidence_ledger":
      return "Evidence Ledger";
    case "claim_reconciliation":
      return "Claim Reconciliation";
    case "manuscript_draft":
      return "Manuscript Draft";
    case "manuscript_review":
      return "Manuscript Review";
    case "repair_router":
      return "Repair Router";
    case "journal_fit_review":
      return "Journal-Fit Review";
    case "paper_feedback_choice":
      return "Paper Review";
    case "paper_user_feedback":
      return "Paper Review";
    case "paper_scoring_choice":
      return "Paper Review";
    case "paper_user_scoring":
      return "Paper Review";
    case "export_complete":
      return "Export Complete";
    case "final_report":
      return "Final Report";
    default:
      return stage;
  }
}

function isPaperCheckPhase(session: ResearchSession): boolean {
  if (session.workflow.paperCheck?.status === "running") {
    return true;
  }

  const latestAssistantContent = getLatestAssistantMessage(session)?.content ?? "";
  if (session.workflow.stage === "export_complete") {
    return false;
  }

  return (
    /^(?:#+\s*)?Paper Check\b/i.test(latestAssistantContent) ||
    /^(?:#+\s*)?Paper Revision\b/i.test(latestAssistantContent) ||
    /^(?:#+\s*)?Paper Check Needs Revision\b/i.test(latestAssistantContent)
  );
}

function getWorkflowStageLabel(session: ResearchSession): string {
  const sourceDocumentFlow = session.documents.some((document) => !["csv", "tsv", "data"].includes(document.fileType ?? ""));

  if (isPaperCheckPhase(session)) {
    return "Paper Check";
  }

  if (session.workflow.paperRun?.status === "running") {
    return session.workflow.paperRun.mode === "revision" ? "Paper Revision" : "Paper Drafting";
  }

  if (session.workflow.programRun?.status === "running") {
    return "Program Validation";
  }

  if (session.workflow.generationRun?.status === "running") {
    switch (session.workflow.generationRun.kind) {
      case "topic":
        return sourceDocumentFlow ? "Source Resolution/Source Digest" : "Research Intake";
      case "idea":
        return "Idea Generation";
      case "plan":
        return "Plan Generation";
      case "derivation":
        return "Derivation Generation";
      case "data":
        return "Data Preparation";
      case "research_target_contract":
        return "Research Target Contract";
      case "calculation_need_check":
        return "Calculation-Need Check";
      case "program":
        return "Program Generation";
      default:
        break;
    }
  }

  if (sourceDocumentFlow && session.workflow.stage === "topic_confirmation") {
    return "Source Resolution/Source Digest";
  }

  return formatWorkflowStage(session.workflow.stage);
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
      return "Claim-Evidence Contract";
    case "research_target_contract":
      return "Research Target Contract";
    case "idea_generation":
      return "Idea Generation";
    case "idea_check":
      return "Novelty Context Check";
    case "idea_confirm":
      return "Idea Confirmation";
    case "program_plan":
      return "Programming Plan";
    default:
      return kind
        .split("_")
        .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : part))
        .join(" ");
  }
}

function getPaperCheckArtifactSummary(session: ResearchSession): { status: string; content: string } {
  if (session.workflow.exportArtifact) {
    return {
      status: "passed",
      content:
        session.workflow.exportArtifact.status === "pdf_generated"
          ? "Paper check passed. Export completed with PDF generation."
          : "Paper check passed. LaTeX export completed.",
    };
  }

  const paperCheck = session.workflow.paperCheck;
  if (paperCheck) {
    const lines = [paperCheck.summary];

    if (paperCheck.targetCitationCount > 0) {
      lines.push(`Citation coverage: ${paperCheck.citationCount}/${paperCheck.targetCitationCount}`);
    }

    if (paperCheck.technicalIssues.length) {
      lines.push(`Technical issues: ${paperCheck.technicalIssues.slice(0, 3).join(" | ")}`);
    }

    if (paperCheck.scholarlyIssues.length) {
      lines.push(`Scholarly issues: ${paperCheck.scholarlyIssues.slice(0, 3).join(" | ")}`);
    }

    if (paperCheck.technicalActions.length) {
      lines.push(`Technical fixes: ${paperCheck.technicalActions.slice(0, 2).join(" | ")}`);
    }

    if (paperCheck.scholarlyActions.length) {
      lines.push(`Scholarly fixes: ${paperCheck.scholarlyActions.slice(0, 2).join(" | ")}`);
    }

    if (paperCheck.overlapSummary) {
      lines.push(`Overlap: ${paperCheck.overlapSummary}`);
    }

    return {
      status: paperCheck.status,
      content: lines.filter(Boolean).join("\n"),
    };
  }

  const latestAssistantContent = getLatestAssistantMessage(session)?.content ?? "";
  const normalized = latestAssistantContent.trim();
  if (/^(?:#+\s*)?Paper Check Needs Revision\b/i.test(normalized)) {
    const issueLine = normalized
      .split("\n")
      .map((line) => line.trim())
      .find((line) => /^summary:/i.test(line) || /^format issues:/i.test(line) || /^citation issues:/i.test(line));
    return {
      status: "failed",
      content: issueLine ? issueLine.replace(/^summary:\s*/i, "").trim() : "Paper check found revision issues before export.",
    };
  }

  if (/^(?:#+\s*)?Paper Revision\b/i.test(normalized)) {
    return {
      status: "running",
      content: "Paper revision is in progress after the latest check.",
    };
  }

  if (/^(?:#+\s*)?Paper Check\b/i.test(normalized)) {
    return {
      status: "running",
      content: "Paper check is reviewing formatting, citations, and overlap risk.",
    };
  }

  return {
    status: "pending",
    content: "Waiting for the paper-check stage.",
  };
}

function formatProgramCheckStatus(status: string): string {
  switch (status) {
    case "research_pass":
      return "research pass";
    case "blocked_missing_data":
      return "blocked: missing data";
    case "passed":
      return "passed (legacy)";
    default:
      return status;
  }
}

function getProgramCheckArtifactSummary(session: ResearchSession): { status: string; content: string } {
  const activeProgramRun = session.workflow.programRun;
  if (activeProgramRun?.status === "running") {
    const lines = [activeProgramRun.summary || "Program validation is running in the background."];
    if (activeProgramRun.generatedFiles.length) {
      lines.push(`Generated files: ${activeProgramRun.generatedFiles.length}`);
    }
    if (activeProgramRun.expectedOutputs.length) {
      lines.push(`Expected outputs: ${activeProgramRun.expectedOutputs.length}`);
    }
    return {
      status: "running",
      content: lines.join("\n"),
    };
  }

  const programCheck = session.workflow.programCheck;
  if (programCheck) {
    const lines = [programCheck.summary];
    if (programCheck.status === "blocked_missing_data") {
      lines.push("Paper drafting is blocked until missing canonical data are provided or reconstructed.");
    }
    if (programCheck.datasetContractCount) {
      lines.push(`Dataset contracts: ${programCheck.datasetContractCount}`);
    }
    if (programCheck.generatedFileCount || programCheck.expectedOutputCount) {
      lines.push(`Outputs: ${programCheck.generatedFileCount}/${programCheck.expectedOutputCount}`);
    }
    if (programCheck.technicalIssues.length) {
      lines.push(`Technical issues: ${programCheck.technicalIssues.slice(0, 3).join(" | ")}`);
    }
    if (programCheck.technicalActions.length) {
      lines.push(`Next fixes: ${programCheck.technicalActions.slice(0, 2).join(" | ")}`);
    }
    return {
      status: formatProgramCheckStatus(programCheck.status),
      content: lines.filter(Boolean).join("\n"),
    };
  }

  const topProgram =
    session.workflow.programs.find((program) => program.id === session.workflow.topProgramId) ??
    [...session.workflow.programs].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  if (topProgram) {
    return {
      status: "ready",
      content: topProgram.title,
    };
  }

  return {
    status: "pending",
    content: "Waiting for numerical program ranking.",
  };
}

function getExportGateArtifactSummary(session: ResearchSession): { status: string; content: string } {
  const exportGate = session.workflow.exportGate;
  if (exportGate) {
    const lines = [exportGate.summary];
    if (exportGate.generatedFigureCount || exportGate.bibliographyEntryCount) {
      lines.push(
        `Figures: ${exportGate.generatedFigureCount} | Bibliography entries: ${exportGate.bibliographyEntryCount}`,
      );
    }
    if (exportGate.usedCompileSafeFallback) {
      lines.push("Compile-safe fallback was used during export.");
    }
    if (exportGate.technicalIssues.length) {
      lines.push(`Technical issues: ${exportGate.technicalIssues.slice(0, 2).join(" | ")}`);
    }
    if (exportGate.scholarlyIssues.length) {
      lines.push(`Scholarly issues: ${exportGate.scholarlyIssues.slice(0, 2).join(" | ")}`);
    }
    return {
      status: exportGate.status,
      content: lines.filter(Boolean).join("\n"),
    };
  }

  if (session.workflow.exportArtifact) {
    return {
      status: session.workflow.exportArtifact.status === "pdf_generated" ? "passed" : "failed",
      content:
        session.workflow.exportArtifact.status === "pdf_generated"
          ? "LaTeX and PDF generated."
          : "LaTeX generated. PDF still unavailable.",
    };
  }

  return {
    status: "pending",
    content: "Waiting for the final paper export.",
  };
}

function getLiteratureLedgerSummary(session: ResearchSession): WorkflowQualityLedgerEntry {
  const references = session.workflow.literatureReferences.length;
  const citationPlan = session.workflow.literatureCitationPlan;
  if (!references) {
    return {
      id: "literature",
      label: "Literature",
      status: "pending",
      summary: "Waiting for the literature survey stage.",
    };
  }

  return {
    id: "literature",
    label: "Literature",
    status: "ready",
    summary: `${references} references saved.${citationPlan.length ? ` ${summarizeCitationPlan(citationPlan)}` : ""}`.trim(),
  };
}

function getDataLedgerSummary(session: ResearchSession): WorkflowQualityLedgerEntry {
  const topData =
    session.workflow.dataArtifacts.find((artifact) => artifact.id === session.workflow.topDataId) ??
    session.workflow.dataArtifacts[0];
  if (!topData) {
    return {
      id: "data",
      label: "Data",
      status: "pending",
      summary: "Waiting for the data stage.",
    };
  }

  const contractCount = getDatasetContractDisplayList(topData).length;
  const warnings = topData.generatedDataWarnings?.length ?? 0;
  const status = warnings ? "warning" : "ready";
  const summaryParts = [summarizeDataArtifact(topData)];
  if (contractCount) {
    summaryParts.push(`Contracts: ${contractCount}`);
  }
  if (warnings) {
    summaryParts.push(`Warnings: ${warnings}`);
  }
  return {
    id: "data",
    label: "Data",
    status,
    summary: summaryParts.filter(Boolean).join("\n"),
  };
}

function getPaperLedgerSummary(session: ResearchSession): WorkflowQualityLedgerEntry {
  const topPaper =
    session.workflow.papers.find((paper) => paper.id === session.workflow.topPaperId) ??
    [...session.workflow.papers].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99))[0];
  if (!topPaper) {
    return {
      id: "paper",
      label: "Paper",
      status: "pending",
      summary: "Waiting for paper drafting and review.",
    };
  }

  const sectionCount = topPaper.sectionHeadings?.length ?? 0;
  const revisionTasks = getPaperRevisionTaskDisplayList(topPaper);
  const status =
    session.workflow.paperRun?.status === "running"
      ? "running"
      : revisionTasks.length
        ? "warning"
        : "ready";
  return {
    id: "paper",
    label: "Paper",
    status,
    summary: [
      topPaper.title,
      sectionCount ? `Sections: ${sectionCount}` : "",
      revisionTasks.length ? `Revision tasks: ${revisionTasks.slice(0, 3).join(" | ")}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

function buildWorkflowQualityLedger(session: ResearchSession): WorkflowQualityLedgerEntry[] {
  return [
    getLiteratureLedgerSummary(session),
    getDataLedgerSummary(session),
    {
      id: "program",
      label: "Program",
      status: getProgramCheckArtifactSummary(session).status,
      summary: getProgramCheckArtifactSummary(session).content,
    },
    getPaperLedgerSummary(session),
    {
      id: "check",
      label: "Check",
      status: getPaperCheckArtifactSummary(session).status,
      summary: getPaperCheckArtifactSummary(session).content,
    },
    {
      id: "export",
      label: "Export",
      status: getExportGateArtifactSummary(session).status,
      summary: getExportGateArtifactSummary(session).content,
    },
  ];
}

function isUnavailableScoreComment(comment: string): boolean {
  const normalized = comment.trim().toLowerCase();
  return normalized.startsWith("scoring unavailable because") || /fallback .*score used because/.test(normalized);
}

function formatIdeaScore(idea: ResearchIdea): string {
  if (idea.proposerType === "user" && !idea.aiScores.length && !idea.userScore) {
    return "User-defined";
  }

  const availableScores = idea.aiScores.filter((score) => !isUnavailableScoreComment(score.comment));
  if (!availableScores.length) {
    return "Scoring unavailable";
  }

  return `Avg ${idea.aggregateScore.total.toFixed(2)} | Innovation ${idea.aggregateScore.novelty.toFixed(2)}/100 | Feasibility ${idea.aggregateScore.feasibility.toFixed(2)}/100 | Research Value ${idea.aggregateScore.researchValue.toFixed(2)}/100`;
}

function IdeaReferenceBlock({ idea }: { idea: ResearchIdea }) {
  if (!idea.references.length) {
    return <p className="muted"><strong>References:</strong> [no references]</p>;
  }

  return (
    <div className="muted">
      <strong>References:</strong>
      <ul className="reference-list">
        {idea.references.map((reference) => (
          <li key={`${idea.id}-${reference.url}`}>
            <a href={reference.url} target="_blank" rel="noreferrer">
              {reference.title}
            </a>
            {reference.source ? ` (${reference.source})` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

function formatPlanScore(plan: ResearchPlan): string {
  if (plan.proposerType === "user" && !plan.aiScores.length) {
    return "User-defined";
  }

  const availableScores = plan.aiScores.filter((score) => !isUnavailableScoreComment(score.comment));
  if (!availableScores.length) {
    return "Scoring unavailable";
  }

  return `Avg ${plan.aggregateScore.total.toFixed(2)} | Feasibility ${plan.aggregateScore.feasibility.toFixed(2)}/100 | Rigor ${plan.aggregateScore.rigor.toFixed(2)}/100 | Research Value ${plan.aggregateScore.researchValue.toFixed(2)}/100`;
}

function formatDerivationScore(derivation: ResearchDerivationNote): string {
  const availableScores = derivation.aiScores.filter((score) => !isUnavailableScoreComment(score.comment));
  if (!availableScores.length) {
    return "Scoring unavailable";
  }

  return `Avg ${derivation.aggregateScore.total.toFixed(2)} | Rigor ${derivation.aggregateScore.rigor.toFixed(2)}/100 | Consistency ${derivation.aggregateScore.consistency.toFixed(2)}/100 | Research Value ${derivation.aggregateScore.researchValue.toFixed(2)}/100`;
}

function formatProgramScore(program: ResearchProgramDraft): string {
  const availableScores = program.aiScores.filter((score) => !isUnavailableScoreComment(score.comment));
  if (!availableScores.length) {
    return "Scoring unavailable";
  }

  return `Avg ${program.aggregateScore.total.toFixed(2)} | Correctness ${program.aggregateScore.correctness.toFixed(2)}/100 | Reproducibility ${program.aggregateScore.reproducibility.toFixed(2)}/100 | Research Value ${program.aggregateScore.researchValue.toFixed(2)}/100`;
}

function formatPaperScore(paper: ResearchPaperDraft): string {
  const availableScores = paper.aiScores.filter((score) => !isUnavailableScoreComment(score.comment));
  if (!availableScores.length) {
    return "Scoring unavailable";
  }

  return `Avg ${paper.aggregateScore.total.toFixed(2)} | Clarity ${paper.aggregateScore.clarity.toFixed(2)}/100 | Completeness ${paper.aggregateScore.completeness.toFixed(2)}/100 | Publishability ${paper.aggregateScore.publishability.toFixed(2)}/100`;
}

function getPathLeaf(value?: string): string {
  const normalized = value?.trim();
  if (!normalized) {
    return "";
  }

  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? normalized;
}

function summarizeDataArtifact(artifact?: ResearchDataArtifact | null): string {
  if (!artifact) {
    return "";
  }

  if (!artifact.dataRequired) {
    return `${artifact.title}: ${artifact.skipReason || "No dedicated data collection required."}`;
  }

  if (artifact.generatedDataEntries?.length) {
    const kinds = [...new Set(artifact.generatedDataEntries.map((entry) => entry.kind).filter(Boolean))];
    return `${artifact.generatedDataEntries.length} structured data asset${artifact.generatedDataEntries.length === 1 ? "" : "s"} prepared. ${kinds.length ? `Kinds: ${kinds.join(", ")}.` : artifact.generatedDataSummary || artifact.title}`;
  }

  if (artifact.generatedDataFiles.length) {
    return `${artifact.generatedDataFiles.length} data file${artifact.generatedDataFiles.length === 1 ? "" : "s"} prepared. ${artifact.generatedDataSummary || artifact.title}`;
  }

  if (artifact.generatedDataSummary?.trim()) {
    return artifact.generatedDataSummary.trim();
  }

  const contractCount = artifact.datasetContracts?.length ?? 0;
  return `${artifact.title}: ${artifact.sources.length} sources, ${artifact.figureExtractionTargets.length} figure targets, ${contractCount} dataset contract${contractCount === 1 ? "" : "s"}.`;
}

function getDatasetContractDisplayList(artifact?: ResearchDataArtifact | null): string[] {
  const storedContracts = artifact?.datasetContracts ?? [];
  const contracts =
    storedContracts.length
      ? storedContracts
      : artifact?.generatedDataEntries?.length
        ? artifact.generatedDataEntries.map((entry, index) => ({
          label: getPathLeaf(entry.path) || `Prepared dataset ${index + 1}`,
          purpose: "Load this prepared dataset during program execution.",
          sourceType: entry.kind || "prepared_file",
          requiredVariables: entry.variables ?? [],
          preferredFiles: entry.path ? [getPathLeaf(entry.path)] : [],
          provenance: [entry.sourceDocumentName, entry.sourcePageLabel, entry.sourceFigureLabel].filter(Boolean).join(" | "),
        }))
        : artifact?.generatedDataFiles?.length
          ? artifact.generatedDataFiles.map((filePath, index) => ({
            label: getPathLeaf(filePath) || `Prepared dataset ${index + 1}`,
            purpose: "Load this prepared local file directly.",
            sourceType: "prepared_file",
            requiredVariables: [],
            preferredFiles: [getPathLeaf(filePath)],
            provenance: "",
          }))
          : [];

  return contracts
    .map((contract) => {
      const detailParts = [
        contract.purpose?.trim() ?? "",
        contract.sourceType ? `type: ${contract.sourceType}` : "",
        contract.requiredVariables?.length ? `variables: ${contract.requiredVariables.join("/")}` : "",
        contract.preferredFiles?.length ? `files: ${contract.preferredFiles.join("/")}` : "",
        contract.provenance ? `source: ${contract.provenance}` : "",
      ].filter(Boolean);
      return `${contract.label}${detailParts.length ? ` | ${detailParts.join(" | ")}` : ""}`;
    })
    .filter(Boolean);
}

function summarizeCitationPlan(citationPlan: ResearchCitationPlanEntry[]): string {
  if (!citationPlan.length) {
    return "";
  }

  return citationPlan
    .map((entry) => {
      const targetSummary = [
        entry.targetSections?.length ? entry.targetSections.join("/") : "",
        entry.minimumCitationCount ? `min ${entry.minimumCitationCount}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return `${entry.label} (${entry.references.length}${targetSummary ? `; ${targetSummary}` : ""})`;
    })
    .join(" | ");
}

function getDefaultRequestTimeoutSeconds(autoResearchEnabled?: boolean): number {
  return autoResearchEnabled ? AUTO_RESEARCH_REQUEST_TIMEOUT_SECONDS : DEFAULT_REQUEST_TIMEOUT_SECONDS;
}

function formatElapsedTime(totalSeconds: number): string {
  const boundedSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(boundedSeconds / 60);
  const seconds = boundedSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function getLatestAssistantMessage(session?: ResearchSession | null): SessionMessage | null {
  if (!session) {
    return null;
  }

  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index];
    if (message.role === "assistant") {
      return message;
    }
  }

  return null;
}

function getPrimaryEarlyFlowDocument(session?: ResearchSession | null): SessionDocument | null {
  return session?.documents.find((document) => document.earlyFlow) ?? null;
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

function getEarlyFlowSkeletonStatus(
  earlyFlow: NonNullable<SessionDocument["earlyFlow"]>,
  stageId: string,
): string | undefined {
  if (stageId === "source_resolution_digest") {
    return earlyFlow.stageStatuses.source_digest === "passed"
      ? "passed"
      : earlyFlow.stageStatuses.source_resolution;
  }
  return earlyFlow.stageStatuses[stageId];
}

function hasCompletedNoveltyContextCheck(session: ResearchSession): boolean {
  const checkedLedgerStatuses = new Set(["prior_art_passed", "prior_art_rejected"]);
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
      "repair_router",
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
  const review = session?.workflow.computationReview as { allowedToProceed?: boolean; status?: string } | undefined;
  return review?.allowedToProceed === true || review?.status === "passed";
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
    return "claim_evidence_contract";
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
    return "code_generation";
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
      return "code_generation";
    }
    return "program_execution";
  }

  return null;
}

function getManualSkeletonCompletedIndex(session?: ResearchSession | null): number {
  if (!session) {
    return -1;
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
  if (session.workflow.researchTargetContractPath) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("research_target_contract"));
  }
  if (session.workflow.claimEvidenceContractPath || session.workflow.claimEvidenceContract) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("claim_evidence_contract"));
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
  if (session.workflow.programs.length || session.workflow.topProgramId) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("code_generation"));
  }
  if (session.workflow.programRun?.status === "completed" || session.workflow.programCheck?.status === "research_pass" || session.workflow.programCheck?.status === "passed") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("program_execution"));
  }
  if (getWorkflowProgramFigurePath(session)) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("figures"));
  }
  if (
    computationReviewAllowsWorkflowProgress(session) &&
      (session.workflow.computationReviewPath || session.workflow.computationReview || session.workflow.stage === "computation_review")
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("computation_review"));
  }
  if (session.workflow.evidenceLedgerPath || session.workflow.evidenceLedger || session.workflow.stage === "evidence_ledger") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("evidence_ledger"));
  }
  if (session.workflow.claimReconciliationPath || session.workflow.claimReconciliation || session.workflow.stage === "claim_reconciliation") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("claim_reconciliation"));
  }
  if (session.workflow.manuscriptDraftPath || session.workflow.manuscriptDraftTexPath || session.workflow.stage === "manuscript_draft") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("manuscript_draft"));
  }
  if (session.workflow.manuscriptReviewPath || session.workflow.manuscriptReview || session.workflow.stage === "manuscript_review") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("manuscript_review"));
  }
  if (session.workflow.repairRouterPath || session.workflow.repairRouter || session.workflow.stage === "repair_router") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("repair_router"));
  }
  if (session.workflow.journalFitReviewPath || session.workflow.journalFitReview || session.workflow.stage === "journal_fit_review") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("journal_fit_review"));
  }
  if (
    session.workflow.stage === "export_complete" ||
    Boolean(session.workflow.exportArtifact?.texPath || session.workflow.exportArtifact?.pdfPath)
  ) {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("export_paper"));
  }
  if (session.workflow.finalReportPath || session.workflow.finalReport || session.workflow.stage === "final_report") {
    completedIndex = Math.max(completedIndex, getSkeletonStageIndex("final_report"));
  }

  const capStageId = getWorkflowProgressCapStageId(session);
  if (capStageId) {
    completedIndex = Math.min(completedIndex, getSkeletonStageIndex(capStageId));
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
        return "claim_evidence_contract";
      case "data_need_check":
      case "data":
        return "data_need_check";
      case "data_contract":
        return "data_contract";
      case "data_auto_acquisition":
        return "data_auto_acquisition";
      case "data_intake_validation":
        return "data_intake_validation";
      case "plan":
        return "derivation_plan";
      case "derivation": {
        const summary = session.workflow.generationRun.summary ?? "";
        if (/equation\s+lock|source[-\s]+equation\s+lock|locking\s+source\s+equations|notation\s+lock/i.test(summary)) {
          return "equation_lock";
        }
        if (/algebra\s+draft|drafting\s+the\s+intermediate\s+algebra|self[-\s]+audit/i.test(summary)) {
          return "algebra_draft";
        }
        if (/algebra\s+review|reviewing\s+the\s+equation\s+lock|reviewing\s+.*algebra/i.test(summary)) {
          return "algebra_review";
        }
        return "derivation_execution";
      }
      case "derivation_review":
        return "derivation_review";
      case "calculation_need_check":
        return "calculation_need_check";
      case "program_plan":
        return "programming_plan";
      case "program":
        return "code_generation";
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

function getSkeletonFlowBadge(session?: ResearchSession | null): string {
  const runningStageId = getRunningSkeletonStageId(session);
  if (runningStageId) {
    return SKELETON_FLOW_STAGES.find((stage) => stage.id === runningStageId)?.label ?? "Running";
  }

  const earlyFlow = getPrimaryEarlyFlowDocument(session)?.earlyFlow;
  const manualCompletedIndex = getManualSkeletonCompletedIndex(session);
  if (!earlyFlow) {
    if (!hasUploadedResearchSource(session)) {
      return "Waiting for source";
    }
    const nextStage = SKELETON_FLOW_STAGES[manualCompletedIndex + 1];
    return nextStage ? nextStage.label : "Flow complete";
  }
  if (earlyFlow.status === "failed") {
    return "Flow failed";
  }
  if (
    earlyFlow.currentStage === "stopped_after_research_target_contract" &&
    earlyFlow.stageStatuses.research_target_contract === "passed" &&
    manualCompletedIndex <= getSkeletonStageIndex("research_target_contract")
  ) {
    return "Contract ready";
  }
  const firstOpenStage = SKELETON_FLOW_STAGES.find((stage) => getEarlyFlowSkeletonStatus(earlyFlow, stage.id) !== "passed");
  if (!firstOpenStage) {
    return "Contract ready";
  }
  const latestPassedIndex = SKELETON_FLOW_STAGES.reduce((latest, stage, index) => {
    return getEarlyFlowSkeletonStatus(earlyFlow, stage.id) === "passed" ? Math.max(latest, index) : latest;
  }, -1);
  const downstreamNextStage = SKELETON_FLOW_STAGES[latestPassedIndex + 1];
  if (downstreamNextStage && getSkeletonStageIndex(firstOpenStage.id) < latestPassedIndex) {
    return downstreamNextStage.label;
  }
  const firstOpenIndex = getSkeletonStageIndex(firstOpenStage.id);
  if (manualCompletedIndex >= firstOpenIndex) {
    const nextStage = SKELETON_FLOW_STAGES[manualCompletedIndex + 1];
    return nextStage ? nextStage.label : "Flow complete";
  }
  return firstOpenStage.label;
}

function getSkeletonFlowStageDisplayStatus(
  session: ResearchSession | null | undefined,
  stageId: string,
  stageIndex: number,
): "done" | "current" | "failed" | "upcoming" {
  const runningStageId = getRunningSkeletonStageId(session);
  if (runningStageId) {
    const runningStageIndex = getSkeletonStageIndex(runningStageId);
    if (stageId === runningStageId) {
      return "current";
    }
    return stageIndex < runningStageIndex ? "done" : "upcoming";
  }

  const earlyFlow = getPrimaryEarlyFlowDocument(session)?.earlyFlow;
  const manualCompletedIndex = getManualSkeletonCompletedIndex(session);
  if (!earlyFlow) {
    if (!hasUploadedResearchSource(session)) {
      return stageIndex === 0 ? "current" : "upcoming";
    }
    const completedIndex = Math.max(manualCompletedIndex, 0);
    if (stageIndex <= completedIndex) {
      return "done";
    }
    return stageIndex === completedIndex + 1 ? "current" : "upcoming";
  }

  const rawStatus = getEarlyFlowSkeletonStatus(earlyFlow, stageId);
  const latestPassedIndex = SKELETON_FLOW_STAGES.reduce((latest, stage, index) => {
    return getEarlyFlowSkeletonStatus(earlyFlow, stage.id) === "passed" ? Math.max(latest, index) : latest;
  }, -1);
  const completedIndex = Math.max(manualCompletedIndex, latestPassedIndex);
  if (stageIndex <= completedIndex) {
    return "done";
  }
  if (rawStatus === "failed") {
    return "failed";
  }
  const nextManualStageIndex = completedIndex + 1;
  if (stageIndex === nextManualStageIndex) {
    return "current";
  }
  const firstOpenIndex = SKELETON_FLOW_STAGES.findIndex((stage) => getEarlyFlowSkeletonStatus(earlyFlow, stage.id) !== "passed");
  if (earlyFlow.status === "failed") {
    return stageIndex === firstOpenIndex ? "failed" : stageIndex < firstOpenIndex ? "done" : "upcoming";
  }
  if (firstOpenIndex === -1) {
    return "done";
  }
  return stageIndex === firstOpenIndex ? "current" : stageIndex < firstOpenIndex ? "done" : "upcoming";
}

function getSkeletonComposerPlaceholder(session?: ResearchSession | null): string {
  if (!session) {
    return "Upload a source paper or paste an arXiv ID...";
  }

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

  const completedIndex = Math.max(getManualSkeletonCompletedIndex(session), 0);
  const nextStage = SKELETON_FLOW_STAGES[completedIndex + 1];
  if (nextStage) {
    return `Reply continue or 1 to run ${nextStage.label}; reply rerun or 2 to rerun the current stage.`;
  }

  return "The research workflow is complete. You can ask for a summary, export, or request revisions...";
}

function buildEarlyFlowPdfPath(document: SessionDocument | null, kind: "literature" | "idea" | "contract"): string {
  const runDirectory = document?.earlyFlow?.runDirectory;
  if (!runDirectory) {
    return "";
  }

  const trimmedRunDirectory = runDirectory.replace(/[\\/]+$/, "");
  if (kind === "literature") {
    return `${trimmedRunDirectory}\\stages\\literature_survey\\literature_survey.pdf`;
  }
  if (kind === "idea") {
    return `${trimmedRunDirectory}\\stages\\novelty_context_check\\idea_confirmation.pdf`;
  }
  return `${trimmedRunDirectory}\\stages\\research_target_contract\\research_target_contract.pdf`;
}

function getWorkflowMilestoneIndex(session: ResearchSession): number {
  if (session.workflow.stage === "export_complete") {
    return WORKFLOW_MILESTONES.findIndex((milestone) => milestone.id === "export");
  }

  if (isPaperCheckPhase(session)) {
    return WORKFLOW_MILESTONES.findIndex((milestone) => milestone.id === "check");
  }

  if (session.workflow.paperRun?.status === "running") {
    return WORKFLOW_MILESTONES.findIndex((milestone) => milestone.id === "paper");
  }

  if (session.workflow.programRun?.status === "running") {
    return WORKFLOW_MILESTONES.findIndex((milestone) => milestone.id === "program");
  }

  if (session.workflow.generationRun?.status === "running") {
    const milestoneId =
      session.workflow.generationRun.kind === "topic"
        ? "topic"
        : session.workflow.generationRun.kind === "idea"
          ? "ideas"
        : session.workflow.generationRun.kind === "research_target_contract"
          ? "ideas"
        : session.workflow.generationRun.kind === "plan"
            ? "plans"
          : session.workflow.generationRun.kind === "program"
            ? "program"
          : session.workflow.generationRun.kind === "data"
              ? "data"
              : "derivation";
    return WORKFLOW_MILESTONES.findIndex((milestone) => milestone.id === milestoneId);
  }

  return WORKFLOW_MILESTONES.findIndex((milestone) => milestone.stages.includes(session.workflow.stage));
}

function getSuggestedCompareDomain(stage: ResearchWorkflowStage): CompareDomain {
  if (stage === "paper_feedback_choice" || stage === "paper_user_feedback" || stage === "paper_scoring_choice" || stage === "paper_user_scoring" || stage === "export_complete") {
    return "papers";
  }
  if (stage === "program_plan_feedback_choice" || stage === "program_plan_user_feedback" || stage === "program_data_preparation" || stage === "program_feedback_choice" || stage === "program_user_feedback" || stage === "program_scoring_choice" || stage === "program_user_scoring" || stage === "computation_review" || stage === "evidence_ledger" || stage === "claim_reconciliation" || stage === "manuscript_draft" || stage === "manuscript_review" || stage === "repair_router" || stage === "journal_fit_review") {
    return "programs";
  }
  if (stage === "data_feedback_choice" || stage === "data_revision" || stage === "data_user_feedback") {
    return "derivations";
  }
  if (stage === "derivation_review" || stage === "calculation_need_check" || stage === "derivation_feedback_choice" || stage === "derivation_user_feedback") {
    return "derivations";
  }
  if (stage === "plan_feedback_choice" || stage === "plan_user_feedback" || stage === "plan_selection" || stage === "plan_selected") {
    return "plans";
  }
  return "ideas";
}

function uniqueNonEmpty(values: Array<string | undefined>, limit = 3): string[] {
  return Array.from(
    new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    ),
  ).slice(0, limit);
}

function getCompareHeading(domain: CompareDomain): string {
  switch (domain) {
    case "ideas":
      return "Idea Compare";
    case "plans":
      return "Plan Compare";
    case "derivations":
      return "Derivation Compare";
    case "programs":
      return "Program Compare";
    case "papers":
      return "Paper Compare";
    default:
      return "Decision Compare";
  }
}

function summarizeCompareEntries(domain: CompareDomain, entries: CompareEntry[]): string {
  if (!entries.length) {
    return "No candidates are available to compare yet.";
  }

  if (entries.length === 1) {
    return `Only one ${domain.slice(0, -1)} candidate is available right now, so there is no strong alternative to compare against yet.`;
  }

  switch (domain) {
    case "ideas": {
      const firstSteps = uniqueNonEmpty(entries.flatMap((entry) => entry.details.slice(0, 1)));
      return `The main differences are in the proposed first move and how each model frames the research payoff. ${firstSteps.length ? `Representative starting points: ${firstSteps.join(" | ")}.` : ""}`.trim();
    }
    case "plans": {
      const checkpoints = uniqueNonEmpty(entries.flatMap((entry) => entry.details.slice(1, 2)));
      return `The plans mostly differ in execution order and validation checkpoints. ${checkpoints.length ? `Representative checkpoints: ${checkpoints.join(" | ")}.` : ""}`.trim();
    }
    case "derivations": {
      const checks = uniqueNonEmpty(entries.flatMap((entry) => entry.details.slice(0, 1)));
      return `The derivations differ most in which consistency checks and figure targets are emphasized. ${checks.length ? `Representative checks: ${checks.join(" | ")}.` : ""}`.trim();
    }
    case "programs": {
      const outputs = uniqueNonEmpty(entries.flatMap((entry) => entry.details.slice(1, 2)));
      return `The numerical drafts differ in implementation focus and expected outputs. ${outputs.length ? `Representative outputs: ${outputs.join(" | ")}.` : ""}`.trim();
    }
    case "papers": {
      return "The paper drafts mainly differ in framing, emphasis, and how they package the same research story for readers.";
    }
    default:
      return "These candidates emphasize different strengths, so compare the top option against the strongest alternative before continuing.";
  }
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
    "regenerate top 3",
    "regenerate top 5",
    "redo top 3",
    "redo top 5",
    "refresh top 3",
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
    "重新生成top 3",
    "重新生成top 5",
    "重排top 3",
    "重排top 5",
    "重新生成前三",
    "重新生成前五",
  ]);

  return phrases.has(stripped) || phrases.has(stripped.replace(/^please\s+/, ""));
}

export default function App() {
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
  const [workflowScoreDrafts, setWorkflowScoreDrafts] = useState<
    Record<string, { novelty: string; feasibility: string; researchValue: string }>
  >({});
  const [compareDomain, setCompareDomain] = useState<CompareDomain>("ideas");
  const [authorsDirty, setAuthorsDirty] = useState(false);
  const [chairAiPreferenceReady, setChairAiPreferenceReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sourceUploadStatus, setSourceUploadStatus] = useState("");
  const [sourceUploadStartedAt, setSourceUploadStartedAt] = useState<number | null>(null);
  const [sourceUploadElapsedSeconds, setSourceUploadElapsedSeconds] = useState(0);
  const [error, setError] = useState("");
  const [activeRequestId, setActiveRequestId] = useState("");
  const [requestTimeoutSeconds, setRequestTimeoutSeconds] = useState(DEFAULT_REQUEST_TIMEOUT_SECONDS);
  const [requestStartedAt, setRequestStartedAt] = useState<number | null>(null);
  const [requestElapsedSeconds, setRequestElapsedSeconds] = useState(0);
  const [backgroundRunElapsedSeconds, setBackgroundRunElapsedSeconds] = useState(0);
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
    setSelectedModelId(modelId);
  }

  function resetModelCatalog(modelId = "", status = "") {
    const nextCatalog = modelId.trim() ? [createCatalogEntry(modelId)] : [];
    setModelCatalog(nextCatalog);
    setModelCatalogStatus(status);
    setModelCatalogStatusTone("info");
  }

  useEffect(() => {
    void (async () => {
      try {
        const bootstrap = await fetchBootstrap();
        setModels(bootstrap.models);
        setSessions(bootstrap.sessions);
        setWorkspacePath(bootstrap.settings.workspacePath);
        setRuntime(bootstrap.runtime);
        const storedModelId =
          window.localStorage.getItem(SELECTED_MODEL_STORAGE_KEY) ??
          window.localStorage.getItem(LEGACY_SELECTED_MODEL_STORAGE_KEY) ??
          "";
        const defaultModelId = bootstrap.models.some((model) => model.id === storedModelId)
          ? storedModelId
          : bootstrap.models[0]?.id ?? "";
        setSelectedModelId(defaultModelId);
        if (bootstrap.sessions[0]) {
          const session = await fetchSession(bootstrap.sessions[0].id);
          setActiveSession(session);
          setSessions(await refreshSessions());
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Failed to load AutoPhysicist.");
      } finally {
        setChairAiPreferenceReady(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!chairAiPreferenceReady) {
      return;
    }

    if (!selectedModelId) {
      window.localStorage.removeItem(SELECTED_MODEL_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_SELECTED_MODEL_STORAGE_KEY);
      return;
    }

    window.localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, selectedModelId);
    window.localStorage.removeItem(LEGACY_SELECTED_MODEL_STORAGE_KEY);
  }, [chairAiPreferenceReady, selectedModelId]);

  useEffect(() => {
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
      setActiveRequestId(requestId);
      setRequestStartedAt(startedAt);
      setRequestTimeoutSeconds(Number.isFinite(timeoutSeconds) && timeoutSeconds > 0 ? timeoutSeconds : DEFAULT_REQUEST_TIMEOUT_SECONDS);
    } catch {
      window.localStorage.removeItem(ACTIVE_REQUEST_STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    if (!activeSession) {
      authorDraftSessionIdRef.current = "";
      setAuthorDrafts([createEmptyAuthorProfile()]);
      setAuthorsDirty(false);
      return;
    }

    const sessionChanged = authorDraftSessionIdRef.current !== activeSession.id;
    if (sessionChanged) {
      authorDraftSessionIdRef.current = activeSession.id;
      setAuthorDrafts(activeSession.authors.length ? activeSession.authors : [createEmptyAuthorProfile()]);
      setAuthorsDirty(false);
      return;
    }

    if (authorsDirty) {
      return;
    }

    setAuthorDrafts(activeSession.authors.length ? activeSession.authors : [createEmptyAuthorProfile()]);
    setAuthorsDirty(false);
  }, [activeSession?.id, activeSession?.authors, authorsDirty]);

  useEffect(() => {
    if (!activeSession) {
      setCompareDomain("ideas");
      return;
    }

    setCompareDomain(getSuggestedCompareDomain(activeSession.workflow.stage));
  }, [activeSession?.id, activeSession?.workflow.stage]);

  useEffect(() => {
    if (requestStartedAt == null) {
      setRequestElapsedSeconds(0);
      return;
    }

    setRequestElapsedSeconds(Math.max(0, Math.floor((Date.now() - requestStartedAt) / 1000)));
    const interval = window.setInterval(() => {
      setRequestElapsedSeconds(Math.max(0, Math.floor((Date.now() - requestStartedAt) / 1000)));
    }, 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, [requestStartedAt]);

  useEffect(() => {
    if (sourceUploadStartedAt == null) {
      setSourceUploadElapsedSeconds(0);
      return;
    }

    setSourceUploadElapsedSeconds(Math.max(0, Math.floor((Date.now() - sourceUploadStartedAt) / 1000)));
    const interval = window.setInterval(() => {
      setSourceUploadElapsedSeconds(Math.max(0, Math.floor((Date.now() - sourceUploadStartedAt) / 1000)));
    }, 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, [sourceUploadStartedAt]);

  const activeBackgroundRunStartedAt =
    activeProgramRun?.startedAt ?? activePaperRun?.startedAt ?? activeGenerationRun?.startedAt ?? null;

  useEffect(() => {
    if (!activeBackgroundRunStartedAt) {
      setBackgroundRunElapsedSeconds(0);
      return;
    }

    const startedAt = new Date(activeBackgroundRunStartedAt).getTime();
    if (!Number.isFinite(startedAt)) {
      setBackgroundRunElapsedSeconds(0);
      return;
    }

    setBackgroundRunElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    const interval = window.setInterval(() => {
      setBackgroundRunElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, [activeBackgroundRunStartedAt, activeGenerationRun?.id, activePaperRun?.id, activeProgramRun?.id]);

  useEffect(() => {
    if (busy) {
      return;
    }

    setRequestTimeoutSeconds(getDefaultRequestTimeoutSeconds(activeSession?.autoResearchEnabled));
  }, [activeSession?.autoResearchEnabled, busy]);

  useEffect(() => {
    if (!activeSession || activeSession.workflow.stage !== "user_scoring") {
      setWorkflowScoreDrafts({});
    } else {
      setWorkflowScoreDrafts(
        Object.fromEntries(
          activeSession.workflow.ideas.map((idea) => [
            idea.id,
            {
              novelty: idea.userScore?.scores.novelty?.toString() ?? "",
              feasibility: idea.userScore?.scores.feasibility?.toString() ?? "",
              researchValue: idea.userScore?.scores.researchValue?.toString() ?? "",
            },
          ]),
        ),
      );
    }
  }, [activeSession]);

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
    activeSession?.id,
    activeSession?.messages.length,
    activeSession?.messages[activeSession.messages.length - 1]?.id,
    activeSession?.workflow.stage,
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
  const workflowIdeas = useMemo(
    () => [...(activeSession?.workflow.ideas ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowIdeas = useMemo(
    () =>
      workflowIdeas.filter((idea) => activeSession?.workflow.topIdeaIds.includes(idea.id)).slice(0, WORKFLOW_IDEA_CANDIDATE_TARGET),
    [activeSession, workflowIdeas],
  );
  const selectedWorkflowIdea = useMemo(
    () => workflowIdeas.find((idea) => idea.id === activeSession?.workflow.selectedIdeaId) ?? null,
    [activeSession, workflowIdeas],
  );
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
  const workflowDerivations = useMemo(
    () => [...(activeSession?.workflow.derivations ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowDerivation = useMemo(
    () => workflowDerivations.find((entry) => entry.id === activeSession?.workflow.topDerivationId) ?? workflowDerivations[0] ?? null,
    [activeSession, workflowDerivations],
  );
  const workflowDataArtifacts = useMemo(
    () => [...((activeSession?.workflow.dataArtifacts as ResearchDataArtifact[] | undefined) ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowData = useMemo(
    () => workflowDataArtifacts.find((entry) => entry.id === activeSession?.workflow.topDataId) ?? workflowDataArtifacts[0] ?? null,
    [activeSession, workflowDataArtifacts],
  );
  const workflowPrograms = useMemo(
    () => [...(activeSession?.workflow.programs ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowProgram = useMemo(
    () => workflowPrograms.find((entry) => entry.id === activeSession?.workflow.topProgramId) ?? workflowPrograms[0] ?? null,
    [activeSession, workflowPrograms],
  );
  const workflowPapers = useMemo(
    () => [...(activeSession?.workflow.papers ?? [])].sort((left, right) => (left.rank ?? 99) - (right.rank ?? 99)),
    [activeSession],
  );
  const topWorkflowPaper = useMemo(
    () => workflowPapers.find((entry) => entry.id === activeSession?.workflow.topPaperId) ?? workflowPapers[0] ?? null,
    [activeSession, workflowPapers],
  );
  const workflowQualityLedger = useMemo<WorkflowQualityLedgerEntry[]>(
    () => (activeSession ? buildWorkflowQualityLedger(activeSession) : []),
    [activeSession],
  );
  const compareEntries = useMemo<CompareEntry[]>(() => {
    const withEmphasis = <T extends CompareEntry>(entries: T[]) =>
      entries.map((entry, index) => ({
        ...entry,
        emphasis: index === 0 ? "Top option" : index === 1 ? "Strong alternative" : "Alternative",
      }));

    switch (compareDomain) {
      case "ideas":
        return withEmphasis(
          topWorkflowIdeas.slice(0, WORKFLOW_IDEA_CANDIDATE_TARGET).map((idea) => ({
            id: idea.id,
            title: idea.title,
            proposerLabel: idea.proposerLabel,
            scoreLabel: formatIdeaScore(idea),
            summary: idea.summary || "[no summary]",
            details: [
              idea.firstStep || "[no first step]",
              idea.motivation || "[no motivation]",
              idea.references[0]?.title || "[no references]",
            ],
            emphasis: "Alternative",
          })),
        );
      case "plans":
        return withEmphasis(
          topWorkflowPlans.slice(0, 3).map((plan) => ({
            id: plan.id,
            title: plan.title,
            proposerLabel: plan.proposerLabel,
            scoreLabel: formatPlanScore(plan),
            summary: plan.summary || "[no summary]",
            details: [
              plan.steps[0] || "[no first step]",
              plan.checkpoints[0] || "[no checkpoint]",
              plan.risks || "[no risks]",
            ],
            emphasis: "Alternative",
          })),
        );
      case "derivations":
        return withEmphasis(
          workflowDerivations.slice(0, 3).map((derivation) => ({
            id: derivation.id,
            title: derivation.title,
            proposerLabel: derivation.proposerLabel,
            scoreLabel: formatDerivationScore(derivation),
            summary: derivation.summary || "[no summary]",
            details: [
              derivation.checks[0] || "[no check]",
              derivation.figurePlan[0] || "[no figure target]",
            ],
            emphasis: "Alternative",
          })),
        );
      case "programs":
        return withEmphasis(
          workflowPrograms.slice(0, 3).map((program) => ({
            id: program.id,
            title: program.title,
            proposerLabel: program.proposerLabel,
            scoreLabel: formatProgramScore(program),
            summary: program.summary || "[no summary]",
            details: [
              `Language: ${program.language || "python"}`,
              program.outputs[0] || "[no output]",
            ],
            emphasis: "Alternative",
          })),
        );
      case "papers":
        return withEmphasis(
          workflowPapers.slice(0, 3).map((paper) => ({
            id: paper.id,
            title: paper.title,
            proposerLabel: paper.proposerLabel,
            scoreLabel: formatPaperScore(paper),
            summary: paper.abstract || "[no abstract]",
            details: [paper.revisionNote || "[no revision note]"],
            emphasis: "Alternative",
          })),
        );
      default:
        return [];
    }
  }, [compareDomain, topWorkflowIdeas, topWorkflowPlans, workflowDerivations, workflowPrograms, workflowPapers]);
  const compareSummary = useMemo(
    () => summarizeCompareEntries(compareDomain, compareEntries),
    [compareDomain, compareEntries],
  );
  const currentWorkflowMilestoneIndex = useMemo(
    () => (activeSession ? getWorkflowMilestoneIndex(activeSession) : -1),
    [activeSession],
  );
  const primaryEarlyFlowDocument = useMemo(
    () => getPrimaryEarlyFlowDocument(activeSession),
    [activeSession],
  );
  const earlyFlowLiteratureSurveyPdfPath = useMemo(
    () => buildEarlyFlowPdfPath(primaryEarlyFlowDocument, "literature"),
    [primaryEarlyFlowDocument],
  );
  const ideaConfirmationPdfPath = useMemo(
    () => primaryEarlyFlowDocument?.earlyFlow?.artifacts.ideaConfirmationPdf ?? "",
    [primaryEarlyFlowDocument],
  );
  const workflowIdeaReportPdfPath = activeSession?.workflow.ideaReportPath ?? "";
  const ideaPdfPath = workflowIdeaReportPdfPath || ideaConfirmationPdfPath;
  const earlyFlowResearchTargetContractPdfPath = useMemo(
    () => buildEarlyFlowPdfPath(primaryEarlyFlowDocument, "contract"),
    [primaryEarlyFlowDocument],
  );
  const workflowResearchTargetContractPdfPath = activeSession?.workflow.researchTargetContractPath ?? "";
  const researchTargetContractPdfPath = workflowResearchTargetContractPdfPath || earlyFlowResearchTargetContractPdfPath;
  const workflowClaimEvidenceContractPdfPath = activeSession?.workflow.claimEvidenceContractPath ?? "";
  const workflowClaimEvidenceContractJsonPath = activeSession?.workflow.claimEvidenceContractJsonPath ?? "";
  const workflowDataNeedCheckPdfPath = activeSession?.workflow.dataNeedCheckPath ?? "";
  const workflowDataNeedCheckJsonPath = activeSession?.workflow.dataNeedCheckJsonPath ?? "";
  const workflowDataContractPdfPath = activeSession?.workflow.dataContractPath ?? "";
  const workflowDataContractCsvPath = activeSession?.workflow.dataContractCsvPath ?? "";
  const workflowDataAutoAcquisitionPdfPath = activeSession?.workflow.dataAutoAcquisitionPath ?? "";
  const workflowDataUploadManifestJsonPath = activeSession?.workflow.dataUploadManifestPath ?? "";
  const workflowDataIntakeValidationPdfPath = activeSession?.workflow.dataIntakeValidationPath ?? "";
  const workflowDataIntakeValidationJsonPath = activeSession?.workflow.dataIntakeValidationJsonPath ?? "";
  const workflowCalculationNeedCheckPdfPath = activeSession?.workflow.calculationNeedCheckPath ?? "";
  const workflowProgramPlanningHandoffPdfPath = activeSession?.workflow.programPlanningHandoffPath ?? "";
  const workflowProgramPlanPdfPath = activeSession?.workflow.programPlanPath ?? "";
  const workflowProgramDataPreparationPdfPath = activeSession?.workflow.programDataPreparationPath ?? "";
  const workflowProgramDataBindingManifestPath = activeSession?.workflow.programDataBindingManifestPath ?? "";
  const workflowComputationReviewPdfPath = activeSession?.workflow.computationReviewPath ?? "";
  const workflowComputationReviewJsonPath = activeSession?.workflow.computationReviewJsonPath ?? "";
  const workflowEvidenceLedgerPdfPath = activeSession?.workflow.evidenceLedgerPath ?? "";
  const workflowEvidenceLedgerJsonPath = activeSession?.workflow.evidenceLedgerJsonPath ?? "";
  const workflowClaimReconciliationPdfPath = activeSession?.workflow.claimReconciliationPath ?? "";
  const workflowClaimReconciliationJsonPath = activeSession?.workflow.claimReconciliationJsonPath ?? "";
  const workflowManuscriptDraftPdfPath = activeSession?.workflow.manuscriptDraftPath ?? "";
  const workflowManuscriptDraftTexPath = activeSession?.workflow.manuscriptDraftTexPath ?? "";
  const workflowManuscriptDraftJsonPath = activeSession?.workflow.manuscriptDraftJsonPath ?? "";
  const workflowManuscriptReviewPdfPath = activeSession?.workflow.manuscriptReviewPath ?? "";
  const workflowManuscriptReviewJsonPath = activeSession?.workflow.manuscriptReviewJsonPath ?? "";
  const workflowRepairRouterPdfPath = activeSession?.workflow.repairRouterPath ?? "";
  const workflowRepairRouterJsonPath = activeSession?.workflow.repairRouterJsonPath ?? "";
  const workflowJournalFitReviewPdfPath = activeSession?.workflow.journalFitReviewPath ?? "";
  const workflowJournalFitReviewJsonPath = activeSession?.workflow.journalFitReviewJsonPath ?? "";
  const workflowFinalReportPdfPath = activeSession?.workflow.finalReportPath ?? "";
  const workflowFinalReportJsonPath = activeSession?.workflow.finalReportJsonPath ?? "";
  const workflowLiteratureSurveyPdfPath = activeSession?.workflow.literatureSurveyPdfPath ?? "";
  const literatureSurveyPdfPath = workflowLiteratureSurveyPdfPath || earlyFlowLiteratureSurveyPdfPath;
  const sourceFilePath = activeSession?.documents.find((document) => document.sourceTexPath)?.sourceTexPath ?? "";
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
  const showExecutionControls =
    busy ||
    Boolean(activeRequestId) ||
    requestStartedAt != null ||
    Boolean(activeGenerationRun) ||
    Boolean(activeProgramRun) ||
    Boolean(activePaperRun);
  const executionElapsedSeconds = requestStartedAt != null ? requestElapsedSeconds : backgroundRunElapsedSeconds;
  const showInlineElapsedTimer = sourceUploadStartedAt != null || showExecutionControls;
  const inlineElapsedSeconds = sourceUploadStartedAt != null ? sourceUploadElapsedSeconds : executionElapsedSeconds;
  const inlineElapsedLabel = sourceUploadStartedAt != null ? "Upload" : "Elapsed";
  const executionSummary =
    requestStartedAt != null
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
  const liveProgramEvidence = activeProgramRun?.generatedFiles.length
    ? activeProgramRun.generatedFiles
    : topWorkflowProgram?.outputs ?? [];

  async function handleCreateSession() {
    setBusy(true);
    setError("");
    try {
      const session = await createSession(undefined, selectedModelId || undefined);
      const nextSessions = await refreshSessions();
      setSessions(nextSessions);
      setActiveSession(session);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to create session.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshSessionsOrCreateFallback(preferredSession?: ResearchSession): Promise<{
    sessions: SessionSummary[];
    activeSession: ResearchSession;
  }> {
    let nextSessions = await refreshSessions();
    if (preferredSession) {
      const preferredListed = nextSessions.some((session) => session.id === preferredSession.id);
      if (preferredListed) {
        return { sessions: nextSessions, activeSession: preferredSession };
      }
    }

    if (nextSessions[0]) {
      return { sessions: nextSessions, activeSession: await fetchSession(nextSessions[0].id) };
    }

    const fallbackSession = await createSession(undefined, selectedModelId || undefined);
    nextSessions = await refreshSessions();
    return { sessions: nextSessions, activeSession: fallbackSession };
  }

  async function handleSelectSession(id: string) {
    setBusy(true);
    setError("");
    try {
      setActiveSession(await fetchSession(id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to load session.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSession(session: SessionSummary) {
    if (!window.confirm(`Delete project "${session.title}"? This removes its chat history, PDFs, and sandbox files.`)) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      await deleteSession(session.id);
      const nextState = await refreshSessionsOrCreateFallback();
      setSessions(nextState.sessions);

      if (editingSessionId === session.id) {
        cancelRenameSession();
      }

      if (activeSession?.id === session.id) {
        setActiveSession(nextState.activeSession);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to delete project.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAllSessions() {
    if (!sessions.length) {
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
      const deletedResult = await deleteAllSessions();
      const nextState = await refreshSessionsOrCreateFallback(deletedResult.session);
      setSessions(nextState.sessions);
      cancelRenameSession();
      setDeleteAllConfirmArmed(false);
      setActiveSession(nextState.activeSession);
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
        setActiveSession(renamedSession);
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
        setActiveSession(refreshed);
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
    setAuthorDrafts((current) =>
      current.map((author) => (author.id === authorId ? { ...author, [field]: value } : author)),
    );
    setAuthorsDirty(true);
  }

  function handleAddAuthor() {
    setAuthorDrafts((current) => [...current, createEmptyAuthorProfile()]);
    setAuthorsDirty(true);
  }

  function handleRemoveAuthor(authorId: string) {
    setAuthorDrafts((current) => {
      const next = current.filter((author) => author.id !== authorId);
      return next.length ? next : [createEmptyAuthorProfile()];
    });
    setAuthorsDirty(true);
  }

  function moveAuthor(authorId: string, direction: "up" | "down") {
    setAuthorDrafts((current) => {
      const index = current.findIndex((author) => author.id === authorId);
      if (index < 0) {
        return current;
      }

      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= current.length) {
        return current;
      }

      const next = [...current];
      const [author] = next.splice(index, 1);
      next.splice(targetIndex, 0, author);
      return next;
    });
    setAuthorsDirty(true);
  }

  async function persistAuthorDrafts(sessionOverride?: ResearchSession | null): Promise<ResearchSession | null> {
    const session = sessionOverride ?? activeSession;
    if (!session) {
      return null;
    }

    const normalizedAuthors = authorDrafts.map((author) => ({
      ...author,
      name: author.name.trim(),
      affiliation: author.affiliation.trim(),
      address: author.address.trim(),
      email: author.email.trim(),
      orcid: author.orcid.trim(),
      fund: author.fund.trim(),
    }));

    const nextSession = await updateSessionAuthors(session.id, normalizedAuthors);
    setActiveSession(nextSession);
    setSessions(await refreshSessions());
    setAuthorDrafts(nextSession.authors);
    setAuthorsDirty(false);
    return nextSession;
  }

  async function getSessionForMutation(sessionOverride?: ResearchSession | null): Promise<ResearchSession | null> {
    const session = sessionOverride ?? activeSession;
    if (!session) {
      return null;
    }

    return authorsDirty ? persistAuthorDrafts(session) : session;
  }

  function updateWorkflowScoreDraft(
    ideaId: string,
    field: "novelty" | "feasibility" | "researchValue",
    value: string,
  ) {
    setWorkflowScoreDrafts((current) => ({
      ...current,
      [ideaId]: {
        novelty: current[ideaId]?.novelty ?? "",
        feasibility: current[ideaId]?.feasibility ?? "",
        researchValue: current[ideaId]?.researchValue ?? "",
        [field]: value,
      },
    }));
  }

  function buildArtifactUrl(kind: "note" | "program" | "figures" | "tex" | "bib" | "pdf" | "source_digest_pdf" | "source_manifest_json" | "source_bibliography_bib" | "source_citation_keys_json" | "source_formula_ledger_pdf" | "derivation_pdf" | "derivation_review_pdf" | "derivation_review_json" | "derivation_addendum_pdf" | "derivation_addendum_json" | "literature_pdf" | "idea_report_pdf" | "novelty_context_check_pdf" | "research_target_contract_pdf" | "claim_evidence_contract_pdf" | "claim_evidence_contract_json" | "data_need_check_pdf" | "data_need_check_json" | "data_contract_pdf" | "data_contract_json" | "data_contract_csv" | "data_auto_acquisition_pdf" | "data_auto_acquisition_json" | "data_upload_manifest_json" | "data_intake_validation_pdf" | "data_intake_validation_json" | "calculation_need_check_pdf" | "calculation_need_check_json" | "program_planning_handoff_pdf" | "program_planning_handoff_json" | "program_plan_pdf" | "program_plan_json" | "program_data_preparation_pdf" | "program_data_preparation_json" | "program_data_binding_manifest_json" | "computation_review_pdf" | "computation_review_json" | "evidence_ledger_pdf" | "evidence_ledger_json" | "claim_reconciliation_pdf" | "claim_reconciliation_json" | "manuscript_draft_pdf" | "manuscript_draft_tex" | "manuscript_draft_json" | "manuscript_review_pdf" | "manuscript_review_json" | "repair_router_pdf" | "repair_router_json" | "journal_fit_review_pdf" | "journal_fit_review_json" | "final_report_pdf" | "final_report_json", download = false): string {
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

  type ArtifactActionItem = {
    label: string;
    pathValue?: string;
    artifactKind?: Parameters<typeof buildArtifactUrl>[0];
    openHref?: string;
    fallback?: string;
  };

  const artifactActionItems: ArtifactActionItem[] = [
    {
      label: "Source File",
      pathValue: sourceFilePath,
      fallback: "No arXiv TeX source found.",
    },
    {
      label: "Source Digest",
      pathValue: activeSession?.workflow.sourceDigestPdfPath,
      artifactKind: activeSession?.workflow.sourceDigestPdfPath ? "source_digest_pdf" : undefined,
      fallback: "Not generated yet.",
    },
    {
      label: "Source Manifest",
      pathValue: activeSession?.workflow.sourceManifestPath,
      artifactKind: activeSession?.workflow.sourceManifestPath ? "source_manifest_json" : undefined,
      fallback: "Not generated yet.",
    },
    {
      label: "Source Citation Keys",
      pathValue: activeSession?.workflow.sourceCitationKeysPath,
      artifactKind: activeSession?.workflow.sourceCitationKeysPath ? "source_citation_keys_json" : undefined,
      fallback: "Not generated yet.",
    },
    {
      label: "Source Bibliography",
      pathValue: activeSession?.workflow.sourceBibliographyPath,
      artifactKind: activeSession?.workflow.sourceBibliographyPath ? "source_bibliography_bib" : undefined,
      fallback: "Not generated yet.",
    },
    {
      label: "Source Formula Ledger",
      pathValue: activeSession?.workflow.sourceFormulaLedgerPath,
      artifactKind: activeSession?.workflow.sourceFormulaLedgerPath ? "source_formula_ledger_pdf" : undefined,
      fallback: "Not generated yet.",
    },
    {
      label: "Literature Survey PDF",
      pathValue: literatureSurveyPdfPath,
      artifactKind: workflowLiteratureSurveyPdfPath ? "literature_pdf" : undefined,
      openHref: workflowLiteratureSurveyPdfPath ? undefined : primaryEarlyFlowDocument?.earlyFlow?.artifacts.literatureSurveyPdf,
    },
    {
      label: "Idea PDF",
      pathValue: ideaPdfPath,
      artifactKind: workflowIdeaReportPdfPath ? "idea_report_pdf" : undefined,
      openHref: workflowIdeaReportPdfPath ? undefined : primaryEarlyFlowDocument?.earlyFlow?.artifacts.ideaConfirmationPdf,
    },
    {
      label: "Novelty Context Check",
      pathValue: activeSession?.workflow.noveltyContextCheckPath,
      artifactKind: activeSession?.workflow.noveltyContextCheckPath ? "novelty_context_check_pdf" : undefined,
      fallback: "Not generated yet.",
    },
    {
      label: "Research Target Contract",
      pathValue: researchTargetContractPdfPath,
      artifactKind: workflowResearchTargetContractPdfPath ? "research_target_contract_pdf" : undefined,
      openHref: workflowResearchTargetContractPdfPath ? undefined : primaryEarlyFlowDocument?.earlyFlow?.artifacts.researchTargetContractPdf,
    },
    { label: "Claim-Evidence Contract", pathValue: workflowClaimEvidenceContractPdfPath, artifactKind: "claim_evidence_contract_pdf" },
    { label: "Data-Need Check", pathValue: workflowDataNeedCheckPdfPath, artifactKind: "data_need_check_pdf" },
    { label: "Data Contract", pathValue: workflowDataContractPdfPath, artifactKind: "data_contract_pdf" },
    { label: "Data Return Index CSV", pathValue: workflowDataContractCsvPath, artifactKind: "data_contract_csv" },
    { label: "Data Auto Acquisition", pathValue: workflowDataAutoAcquisitionPdfPath, artifactKind: "data_auto_acquisition_pdf" },
    { label: "Data Upload Manifest", pathValue: workflowDataUploadManifestJsonPath, artifactKind: "data_upload_manifest_json" },
    { label: "Data Intake Validation", pathValue: workflowDataIntakeValidationPdfPath, artifactKind: "data_intake_validation_pdf" },
    { label: "Derivation PDF", pathValue: topWorkflowDerivation?.pdfPath ?? selectedWorkflowPlan?.pdfPath ?? topWorkflowPlans[0]?.pdfPath, artifactKind: "derivation_pdf" },
    { label: "Theory Derivation Addendum", pathValue: activeSession?.workflow.derivationAddendumPath, artifactKind: "derivation_addendum_pdf" },
    { label: "Derivation Review", pathValue: activeSession?.workflow.derivationReviewPath, artifactKind: "derivation_review_pdf" },
    { label: "Calculation-Need Check", pathValue: workflowCalculationNeedCheckPdfPath, artifactKind: "calculation_need_check_pdf" },
    { label: "Program Planning Handoff", pathValue: workflowProgramPlanningHandoffPdfPath, artifactKind: "program_planning_handoff_pdf" },
    { label: "Programming Plan", pathValue: workflowProgramPlanPdfPath, artifactKind: "program_plan_pdf" },
    { label: "Program Data Preparation", pathValue: workflowProgramDataPreparationPdfPath, artifactKind: "program_data_preparation_pdf" },
    { label: "Data Binding Manifest", pathValue: workflowProgramDataBindingManifestPath, artifactKind: "program_data_binding_manifest_json" },
    { label: "Program", pathValue: workflowProgramPath, artifactKind: "program", fallback: "Not generated yet." },
    { label: "Computation Review", pathValue: workflowComputationReviewPdfPath, artifactKind: "computation_review_pdf" },
    { label: "Evidence Ledger", pathValue: workflowEvidenceLedgerPdfPath, artifactKind: "evidence_ledger_pdf" },
    { label: "Claim Reconciliation", pathValue: workflowClaimReconciliationPdfPath, artifactKind: "claim_reconciliation_pdf" },
    { label: "Manuscript Draft", pathValue: workflowManuscriptDraftPdfPath, artifactKind: "manuscript_draft_pdf" },
    { label: "Manuscript Review", pathValue: workflowManuscriptReviewPdfPath, artifactKind: "manuscript_review_pdf" },
    { label: "Repair Router", pathValue: workflowRepairRouterPdfPath, artifactKind: "repair_router_pdf" },
    { label: "Journal-Fit Review", pathValue: workflowJournalFitReviewPdfPath, artifactKind: "journal_fit_review_pdf" },
    { label: "LaTeX Draft", pathValue: exportArtifact?.texPath, artifactKind: "tex", fallback: "Not exported yet." },
    { label: "PDF Draft", pathValue: exportArtifact?.pdfPath, artifactKind: "pdf", fallback: "PDF not generated yet." },
    { label: "Final Report", pathValue: workflowFinalReportPdfPath, artifactKind: "final_report_pdf" },
  ];
  const generatedArtifactActionCount =
    artifactActionItems.filter((item) => Boolean(item.pathValue)).length + workflowFigurePaths.length;

  function renderArtifactActionCard(item: ArtifactActionItem) {
    const pathValue = item.pathValue ?? "";
    const figureHref = pathValue && isProgramGeneratedFigurePath(pathValue) ? buildFigureArtifactUrl(pathValue) : "";
    const openHref = pathValue ? (item.artifactKind ? buildArtifactUrl(item.artifactKind) : item.openHref ?? figureHref) : "";

    return (
      <article className="workflow-action-card" key={item.label}>
        <strong>{item.label}</strong>
        <p className="muted workflow-artifact-status">
          {pathValue ? "Generated" : item.fallback ?? "Not generated yet."}
        </p>
        <div className="workflow-action-row">
          <button type="button" className="ghost" disabled={!pathValue} onClick={() => void copyToClipboard(pathValue)}>
            Copy Path
          </button>
          {openHref ? (
            <a className="button-link ghost" href={openHref} target="_blank" rel="noreferrer">
              Open
            </a>
          ) : null}
        </div>
      </article>
    );
  }

  function renderFigureActionsCard() {
    const figureRows = workflowFigurePaths.length
      ? workflowFigurePaths
      : workflowFiguresPath
        ? [workflowFiguresPath]
        : [];

    return (
      <article className="workflow-action-card workflow-figure-action-card" key="workflow-figures">
        <strong>Figures</strong>
        <p className="muted workflow-artifact-status">
          {figureRows.length ? `${figureRows.length} generated PDF figure${figureRows.length > 1 ? "s" : ""}` : "No program-generated figure yet."}
        </p>
        {figureRows.length ? (
          <div className="workflow-figure-action-list">
            {figureRows.map((figurePath, index) => {
              const figureName = figurePath.split(/[\\/]/).filter(Boolean).pop() ?? `figure-${index + 1}.pdf`;
              const openHref = buildFigureArtifactUrl(figurePath);
              return (
                <div className="workflow-figure-action-row" key={`${figurePath}-${index}`}>
                  <span className="workflow-figure-action-name">{`Figure ${index + 1}: ${figureName}`}</span>
                  <div className="workflow-figure-action-buttons">
                    <button type="button" className="ghost" onClick={() => void copyToClipboard(figurePath)}>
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

  async function handleConfirmWorkflowTopic() {
    if (!activeSession) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await advanceResearchWorkflow(sessionForMutation.id, {
        content: "__workflow_confirm_topic__",
        modelIds: selectedChairAiModelIds,
        chairAiModelId: selectedModelId,
      });
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to confirm potential directions.");
    } finally {
      setBusy(false);
    }
  }

  async function handleWorkflowScoringChoice(participate: boolean) {
    if (!activeSession) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await setWorkflowUserScoringPreference(sessionForMutation.id, {
        participate,
        chairAiModelId: selectedModelId,
      });
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to update workflow scoring choice.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitWorkflowScores() {
    if (!activeSession) {
      return;
    }

    const scores = workflowIdeas.map((idea) => {
      const draftScore = workflowScoreDrafts[idea.id];
      return {
        ideaId: idea.id,
        novelty: Number(draftScore?.novelty ?? 0),
        feasibility: Number(draftScore?.feasibility ?? 0),
        researchValue: Number(draftScore?.researchValue ?? 0),
      };
    });

    const invalid = scores.find(
      (score) =>
        !Number.isFinite(score.novelty) ||
        !Number.isFinite(score.feasibility) ||
        !Number.isFinite(score.researchValue) ||
        score.novelty < 0 ||
        score.novelty > 100 ||
        score.feasibility < 0 ||
        score.feasibility > 100 ||
        score.researchValue < 0 ||
        score.researchValue > 100,
    );

    if (invalid) {
      setError("Please enter 0-100 for Innovation, Feasibility, and Research Value for every idea.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await submitWorkflowUserScores(sessionForMutation.id, {
        chairAiModelId: selectedModelId,
        scores,
      });
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to submit user scores.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectWorkflowIdea(ideaId: string) {
    if (!activeSession) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await selectWorkflowIdea(sessionForMutation.id, {
        ideaId,
        modelIds: selectedChairAiModelIds,
        chairAiModelId: selectedModelId,
      });
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to select workflow idea.");
    } finally {
      setBusy(false);
    }
  }

  async function handleWorkflowPlanFeedbackChoice(participate: boolean) {
    if (!activeSession) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await setWorkflowPlanFeedbackPreference(sessionForMutation.id, {
        participate,
        chairAiModelId: selectedModelId,
      });
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to update plan feedback choice.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectWorkflowPlan(planId: string) {
    if (!activeSession) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await selectWorkflowPlan(sessionForMutation.id, {
        planId,
        modelIds: selectedChairAiModelIds,
        chairAiModelId: selectedModelId,
      });
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to select workflow plan.");
    } finally {
      setBusy(false);
    }
  }

  async function handleWorkflowDerivationFeedbackChoice(participate: boolean) {
    if (!activeSession) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const sessionForMutation = await getSessionForMutation(activeSession);
      if (!sessionForMutation) {
        return;
      }
      const nextSession = await setWorkflowDerivationFeedbackPreference(sessionForMutation.id, {
        participate,
        modelIds: selectedChairAiModelIds,
        chairAiModelId: selectedModelId,
      });
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to update derivation feedback choice.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSetAutoResearch(autoResearchEnabled: boolean) {
    if (!activeSession || activeSession.autoResearchEnabled === autoResearchEnabled) {
      return;
    }

    const shouldTrackRequest = autoResearchEnabled;
    const requestRun = shouldTrackRequest ? beginRequestRun(autoResearchEnabled) : null;
    setBusy(true);
    setError("");
    let nextTimeoutAutoResearchEnabled = autoResearchEnabled;
    try {
      const nextSession = await updateSessionAutoResearch(
        activeSession.id,
        autoResearchEnabled,
        requestRun?.controller.signal,
      );
      const visibleSession = autoResearchEnabled
        ? await new Promise<ResearchSession>((resolve) => {
            window.setTimeout(() => {
              void fetchSession(nextSession.id).then(resolve).catch(() => resolve(nextSession));
            }, 1_000);
          })
        : nextSession;
      nextTimeoutAutoResearchEnabled = visibleSession.autoResearchEnabled;
      setActiveSession(visibleSession);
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
    requestAbortRef.current?.abort();
    const controller = new AbortController();
    const requestId = window.crypto.randomUUID();
    const timeoutSeconds = getDefaultRequestTimeoutSeconds(autoResearchEnabled);
    const startedAt = Date.now();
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
    setRequestTimeoutSeconds(getDefaultRequestTimeoutSeconds(nextAutoResearchEnabled));
    setRequestStartedAt(null);
    setRequestElapsedSeconds(0);
    window.localStorage.removeItem(ACTIVE_REQUEST_STORAGE_KEY);
  }

  async function handleStopRequest() {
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
          setActiveSession(refreshed);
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
      setActiveSession(nextSession);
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
    if (activeRequestId) {
      setRequestTimeoutSeconds((current) => current + additionalSeconds);

      try {
        const nextBudget = await extendActiveRequest(activeRequestId, additionalSeconds);
        setRequestTimeoutSeconds(nextBudget.timeoutSeconds);
      } catch (caught) {
        const fallbackTimeoutSeconds = getDefaultRequestTimeoutSeconds(activeSession?.autoResearchEnabled);
        setRequestTimeoutSeconds((current) => Math.max(fallbackTimeoutSeconds, current - additionalSeconds));
        setError(caught instanceof Error ? caught.message : "Failed to extend the request timer.");
      }
      return;
    }

    if (!activeSession || !activeProgramRun) {
      return;
    }

    setActiveSession((current) => {
      if (!current || current.id !== activeSession.id || current.workflow.programRun?.id !== activeProgramRun.id) {
        return current;
      }

      return {
        ...current,
        workflow: {
          ...current.workflow,
          programRun: {
            ...current.workflow.programRun,
            timeoutSeconds: current.workflow.programRun.timeoutSeconds + additionalSeconds,
          },
        },
      };
    });

    try {
      const nextSession = await extendWorkflowProgramRun(activeSession.id, additionalSeconds);
      setActiveSession(nextSession);
      setSessions(await refreshSessions());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to extend the program run.");
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || !event.shiftKey) {
      return;
    }

    event.preventDefault();
    if (busy || !activeSession || !draft.trim() || !selectedModelId) {
      return;
    }

    composerFormRef.current?.requestSubmit();
  }

  async function submitSessionTurn(content: string, options?: { clearDraft?: boolean }) {
    if (!activeSession || !content.trim() || busy) {
      return;
    }

    const { controller, requestId, timeoutSeconds } = beginRequestRun(activeSession.autoResearchEnabled);
    setBusy(true);
    setError("");
    let nextTimeoutAutoResearchEnabled = activeSession.autoResearchEnabled;
    try {
      const trimmedContent = content.trim();
      const sessionForRun = authorsDirty ? await persistAuthorDrafts(activeSession) : activeSession;
      const runSession = sessionForRun ?? activeSession;
      if (options?.clearDraft) {
        setDraft("");
      }
      const optimisticUserMessage = {
        id: `local-user-${Date.now()}-${Math.random().toString(16).slice(2)}`,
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
        workflowStage === "repair_router" ||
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
      setActiveSession(nextSession);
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
    if (!activeSession || busy) {
      return;
    }

    const sessionId = activeSession.id;
    const pollIntervalMs =
      activeSession.autoResearchEnabled || activeGenerationRun || activeProgramRun || activePaperRun ? 5000 : 10000;
    const interval = window.setInterval(() => {
      void (async () => {
        try {
          const latest = await fetchSession(sessionId);
          setActiveSession((current) => (current?.id === latest.id ? latest : current));
          setSessions(await refreshSessions());
        } catch {
          // Ignore polling hiccups; the next tick or manual refresh will retry.
        }
      })();
    }, pollIntervalMs);

    return () => window.clearInterval(interval);
  }, [activeSession?.id, activeSession?.autoResearchEnabled, activeGenerationRun?.id, activePaperRun?.id, activeProgramRun?.id, busy]);

  async function handleUploadDocument(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    setBusy(true);
    setError("");
    setSourceUploadStartedAt(Date.now());
    const shouldRunEarlyFlow = Boolean(activeSession?.autoResearchEnabled);
    setSourceUploadStatus(
      shouldRunEarlyFlow
        ? "Uploading the source and running AutoPhysicist to Research Target Contract. This can take 1-3 minutes."
        : "Uploading and parsing the source. Auto Research is off, so the workflow will wait for your next instruction.",
    );
    try {
      const sessionForMutation = activeSession
        ? await getSessionForMutation(activeSession)
        : await createSession(`Source: ${file.name}`, selectedModelId || undefined);
      if (!sessionForMutation) {
        setSourceUploadStatus("");
        return;
      }
      const uploadedSession = await uploadSourceDocument(sessionForMutation.id, file);
      const latestSession = await fetchSession(uploadedSession.id);
      setActiveSession(latestSession);
      setSessions(await refreshSessions());
      setSourceUploadStatus(
        shouldRunEarlyFlow ? "Completed through Research Target Contract." : "Source uploaded. Auto Research is paused.",
      );
      window.setTimeout(() => setSourceUploadStatus(""), 4000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to upload source file.");
      setSourceUploadStatus("");
    } finally {
      setSourceUploadStartedAt(null);
      setBusy(false);
    }
  }

  async function handleDeleteDocument(documentId: string, documentName: string) {
    if (!activeSession) {
      return;
    }

    if (!window.confirm(`Delete source file "${documentName}"?`)) {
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
      setActiveSession(nextSession);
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
      ...modelDraft,
      id: resolvedId,
      label,
      model: modelName,
      baseUrl,
      apiKey: hasInlineApiKey ? modelDraft.apiKey?.trim() : undefined,
      apiKeyEnv: hasApiKeyEnv ? modelDraft.apiKeyEnv?.trim() : undefined,
      hasStoredApiKey,
      clearStoredApiKey: modelDraft.clearStoredApiKey,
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
      const saved = await saveModels(nextModels);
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
      const saved = await saveModels(nextModels);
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
      const saved = await saveModels(nextModels);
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

  return (
    <div className="codex-shell">
      <aside className="left-rail">
        <div className="brand-card panel">
          <div className="brand-lockup">
            <img className="brand-logo-mark" src={autoPhysicistLogoMark} alt="" aria-hidden="true" />
            <p className="eyebrow brand-eyebrow autophysicist-wordmark">
              <span className="autophysicist-wordmark-auto">Auto</span>
              <span className="autophysicist-wordmark-physicist">Physicist</span>
            </p>
          </div>
          <p className="muted">
            Research, Derivation, Program and Writing Paper
          </p>
          <button onClick={handleCreateSession} disabled={busy}>
            New Project
          </button>
        </div>

        <div className="panel">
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
                  ? `${formatProviderLabel(selectedModel.provider)} 路 ${selectedModel.model}`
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
                      {primary ? "ChairAI" : formatProviderLabel(model.provider)}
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

        <div className="panel">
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

        <div className="panel">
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
          <p className="muted">Up to {MAX_MODEL_REGISTRY_ENTRIES} models can be saved in the registry.</p>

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
                  <small>{formatProviderLabel(model.provider)}</small>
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
                  {getProviderApiKeyLabel(modelDraft.provider)}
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
                      modelDraft.provider,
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
                  placeholder={getProviderApiKeyEnvPlaceholder(modelDraft.provider)}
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

        {activeSession ? (
          <section className="author-metadata panel">
            <div className="author-metadata-head">
              <div>
                <strong>Author Information</strong>
                <p className="muted">Saved in project order and passed to AI for LaTeX paper drafting.</p>
              </div>
              <div className="author-meta-actions">
                <button className="ghost compact-button" type="button" onClick={handleAddAuthor}>
                  Add Author
                </button>
                <button
                  className="ghost compact-button"
                  type="button"
                  onClick={() => void persistAuthorDrafts()}
                  disabled={busy || !activeSession || !authorsDirty}
                >
                  Save Authors
                </button>
              </div>
            </div>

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
                        value={author.name}
                        onChange={(event) => updateAuthorDraft(author.id, "name", event.target.value)}
                        placeholder="Full name"
                      />
                    </label>
                    <label className="author-field">
                      <span className="field-label">Affiliation</span>
                      <input
                        value={author.affiliation}
                        onChange={(event) => updateAuthorDraft(author.id, "affiliation", event.target.value)}
                        placeholder="Institution"
                      />
                    </label>
                    <label className="author-field author-field-wide">
                      <span className="field-label">Address</span>
                      <input
                        value={author.address}
                        onChange={(event) => updateAuthorDraft(author.id, "address", event.target.value)}
                        placeholder="Institution address"
                      />
                    </label>
                    <label className="author-field">
                      <span className="field-label">Email</span>
                      <input
                        value={author.email}
                        onChange={(event) => updateAuthorDraft(author.id, "email", event.target.value)}
                        placeholder="name@example.com"
                      />
                    </label>
                    <label className="author-field">
                      <span className="field-label">ORCID</span>
                      <input
                        value={author.orcid}
                        onChange={(event) => updateAuthorDraft(author.id, "orcid", event.target.value)}
                        placeholder="0000-0000-0000-0000"
                      />
                    </label>
                    <label className="author-field author-field-wide">
                      <span className="field-label">Acknowledgments</span>
                      <input
                        value={author.fund}
                        onChange={(event) => updateAuthorDraft(author.id, "fund", event.target.value)}
                        placeholder="Acknowledgments / funding support"
                      />
                    </label>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ) : null}

      </aside>

      <main className="conversation-column">
        <header className="conversation-header panel">
          <div>
            <p className="eyebrow">Live Run</p>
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
          <div className="header-stats">
            <div className="stat-card">
              <strong>{activeSession?.messages.length ?? 0}</strong>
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
        </header>

        {error ? <div className="error-banner">{error}</div> : null}

        <section className="conversation-body panel">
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
            {!activeSession ? (
              <div className="empty-state">
                <h3>Start from a source paper</h3>
                <p>
                  Recommended: upload a TeX source file or a paper PDF, or paste an arXiv ID.
                  AutoPhysicist can then move toward idea generation, novelty context checking, and a Research Target Contract.
                </p>
              </div>
            ) : null}
          </div>
        </section>

        <section className="panel workflow-panel">
            <div className="section-head">
              <h2>Research Workflow</h2>
              <span className="subtle-badge">{getSkeletonFlowBadge(activeSession)}</span>
            </div>

            <div className="workflow-subsection">
              <div className="workflow-subsection-head">
                <h3>Stage Navigator</h3>
                <p className="muted">Full AutoPhysicist route; the current web run is being expanded stage by stage.</p>
              </div>
              <div className="workflow-phase-stack">
                {SKELETON_FLOW_PHASES.map((phase) => {
                  const phaseStages = SKELETON_FLOW_STAGES.filter((stage) => stage.phase === phase.id);
                  const phaseStatuses = phaseStages.map((stage) => {
                    const index = getSkeletonStageIndex(stage.id);
                    return getSkeletonFlowStageDisplayStatus(activeSession, stage.id, index);
                  });
                  const doneCount = phaseStatuses.filter((status) => status === "done").length;
                  const phaseState = phaseStatuses.includes("current")
                    ? "current"
                    : phaseStatuses.includes("failed")
                      ? "failed"
                      : doneCount === phaseStages.length
                        ? "done"
                        : "upcoming";

                  return (
                    <section key={phase.id} className={`workflow-phase-card ${phaseState}`}>
                      <div className="workflow-phase-head">
                        <div>
                          <strong>{phase.label}</strong>
                          <small>{phase.caption}</small>
                        </div>
                        <span className="workflow-phase-count">
                          {doneCount}/{phaseStages.length}
                        </span>
                      </div>
                      <div className="workflow-stage-track">
                        {phaseStages.map((milestone) => {
                          const index = getSkeletonStageIndex(milestone.id);
                          const status = getSkeletonFlowStageDisplayStatus(activeSession, milestone.id, index);

                          return (
                            <div key={milestone.id} className={`workflow-stage-chip ${status}`}>
                              <span className="workflow-stage-index">{index + 1}</span>
                              <div className="workflow-stage-copy">
                                <strong>{milestone.label}</strong>
                                <small>{status === "done" ? "passed" : status === "current" ? "active" : status === "failed" ? "failed" : "waiting"}</small>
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

        <form ref={composerFormRef} className="composer panel" onSubmit={(event) => void handleSubmit(event)}>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder={getSkeletonComposerPlaceholder(activeSession)}
            rows={10}
          />
          <div className="composer-footer">
            <div className="auto-research-panel">
              <div className="auto-research-head">
                <strong>Auto Research</strong>
                <div className="auto-research-toggle" role="group" aria-label="Auto Research mode">
                  <button
                    type="button"
                    className={`compact-button ${activeSession?.autoResearchEnabled ? "ghost" : "toggle-active"}`}
                    onClick={() => void handleSetAutoResearch(false)}
                    disabled={busy || !activeSession}
                  >
                    Off
                  </button>
                  <button
                    type="button"
                    className={`compact-button ${activeSession?.autoResearchEnabled ? "toggle-active" : "ghost"}`}
                    onClick={() => void handleSetAutoResearch(true)}
                    disabled={busy || !activeSession}
                  >
                    On
                  </button>
                </div>
              </div>
              <div className="auto-research-head external-data-head">
                <strong>External Data Acquisition</strong>
                <div className="auto-research-toggle" role="group" aria-label="External Data Acquisition mode">
                  <button type="button" className="compact-button toggle-active" disabled>
                    Off
                  </button>
                  <button type="button" className="compact-button ghost" disabled title="External data acquisition is not enabled in the current source-only workflow.">
                    On
                  </button>
                </div>
              </div>
              <p className="muted">
                {activeSession?.autoResearchEnabled
                  ? "ChairAI keeps pushing the project forward toward a LaTeX manuscript draft."
                  : "ChairAI pauses after each completed stage, summarizes progress, and waits for `continue` or `1`."}
              </p>
            </div>
            <div className="composer-actions">
              {showExecutionControls ? (
                <div className="request-status">
                  {requestStartedAt != null ? (
                    <span className="request-timer" title={executionSummary}>
                      {`Request active · ${formatElapsedTime(requestElapsedSeconds)}`}
                    </span>
                  ) : activeGenerationRun ? (
                    <span className="request-timer" title={executionSummary}>
                      {`${formatGenerationRunLabel(activeGenerationRun.kind)} active · ${formatElapsedTime(backgroundRunElapsedSeconds)}`}
                    </span>
                  ) : activeProgramRun ? (
                    <span className="request-timer" title={executionSummary}>
                      {activeProgramRun.generatedFiles.length
                        ? `${activeProgramRun.generatedFiles.length} file(s) generated · ${formatElapsedTime(backgroundRunElapsedSeconds)}`
                        : `Background run active · ${formatElapsedTime(backgroundRunElapsedSeconds)}`}
                    </span>
                  ) : activePaperRun ? (
                    <span className="request-timer" title={executionSummary}>
                      {`${activePaperRun.mode === "revision" ? "Paper revision active" : "Paper drafting active"} · ${formatElapsedTime(backgroundRunElapsedSeconds)}`}
                    </span>
                  ) : busy ? (
                    <span className="request-timer" title="The app is busy. Stop clears the active request when available.">
                      Working...
                    </span>
                  ) : null}
                  <button className="ghost" type="button" onClick={() => void handleStopRequest()}>
                    Stop
                  </button>
                </div>
              ) : null}
              <button disabled={busy || !activeSession || !draft.trim() || !selectedModelId} type="submit">
                {busy ? "Running..." : "Send"}
              </button>
              {showInlineElapsedTimer ? (
                <span className="send-adjacent-timer" title={executionSummary || sourceUploadStatus || "Elapsed time"}>
                  {inlineElapsedLabel} {formatElapsedTime(inlineElapsedSeconds)}
                </span>
              ) : null}
            </div>
          </div>
          <div className="composer-tools">
            <label className={`upload-control ${busy ? "disabled" : ""}`}>
              <input
                type="file"
                accept=".pdf,.csv,.tex,.ltx,.txt,application/pdf,text/csv,text/plain,text/x-tex"
                onChange={(event) => void handleUploadDocument(event)}
                disabled={busy}
              />
              <span>{sourceUploadStatus ? "Running AutoPhysicist..." : busy ? "Working..." : "Upload Source/PDF/CSV"}</span>
            </label>
            <p className="muted">
              {sourceUploadStatus ||
                "Upload source papers as PDF/TeX/text. CSV remains reserved for reliable user datasets with headers, units or normalization notes, and provenance."}
            </p>
          </div>
        </form>
      </main>

      <aside className="inspector-column">
        <section className="panel inspector-panel inspector-scroll-panel projects-panel">
          <div className="section-head">
            <div className="header-stats">
              <h2>Projects</h2>
              <span className="subtle-badge">{sessions.length}</span>
            </div>
            <button
              type="button"
              className={`ghost compact-button ${deleteAllConfirmArmed ? "danger-button" : ""}`}
              onClick={() => void handleDeleteAllSessions()}
              disabled={busy || !sessions.length}
              title={
                deleteAllConfirmArmed
                  ? "Click again to permanently delete all projects."
                  : "Delete all projects after an in-page confirmation step."
              }
            >
              {deleteAllConfirmArmed ? "Confirm Delete All" : "Delete All"}
            </button>
          </div>
          <div className="session-list scrollable-panel-content projects-scrollable-content">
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
                      <span>{new Date(session.updatedAt).toLocaleString()}</span>
                      <div className="session-stats">
                        <small>{session.messageCount} msgs</small>
                        <small>{session.documentCount} files</small>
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
                    onClick={() => void handleSelectSession(session.id)}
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
                    <span>{new Date(session.updatedAt).toLocaleString()}</span>
                    <div className="session-stats">
                      <small>{session.messageCount} msgs</small>
                      <small>{session.documentCount} files</small>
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

        <section className="panel inspector-panel inspector-scroll-panel pdf-documents-panel">
          <div className="section-head">
            <h2>Uploaded Files</h2>
            <span className="subtle-badge">{activeSession?.documents.length ?? 0}</span>
          </div>

          {activeSession?.documents.length ? (
            <div className="document-list scrollable-panel-content pdf-documents-scrollable-content">
              {activeSession.documents.map((document) => (
                <div key={document.id} className="document-row">
                  <div className="document-name" title={`${document.name} - ${formatDocumentStats(document)}`}>
                    <strong>{document.name}</strong>
                    <small>{formatDocumentStats(document)}</small>
                    {document.sourceResolutionNote ? <small>{document.sourceResolutionNote}</small> : null}
                    {document.earlyFlow ? (
                      <div className="document-flow-result">
                        <span className={`status-badge ${document.earlyFlow.status === "failed" ? "rejected" : "approved"}`}>
                          {document.earlyFlow.status === "failed" ? "Flow failed" : "Contract ready"}
                        </span>
                        {document.earlyFlow.artifacts.literatureSurveyPdf ? (
                          <a href={document.earlyFlow.artifacts.literatureSurveyPdf} target="_blank" rel="noreferrer">
                            Literature PDF
                          </a>
                        ) : null}
                        {document.earlyFlow.artifacts.ideaConfirmationPdf ? (
                          <a href={document.earlyFlow.artifacts.ideaConfirmationPdf} target="_blank" rel="noreferrer">
                            Ideas PDF
                          </a>
                        ) : null}
                        {document.earlyFlow.artifacts.researchTargetContractPdf ? (
                          <a href={document.earlyFlow.artifacts.researchTargetContractPdf} target="_blank" rel="noreferrer">
                            Contract PDF
                          </a>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <button
                    className="ghost compact-button delete-session-button"
                    type="button"
                    onClick={() => void handleDeleteDocument(document.id, document.name)}
                    disabled={busy}
                    aria-label={`Delete ${document.name}`}
                    title="Delete source file"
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

        <section className="panel inspector-panel inspector-scroll-panel artifact-actions-panel">
          <div className="section-head">
            <h2>Artifact Actions</h2>
            <span className="subtle-badge">{generatedArtifactActionCount}</span>
          </div>
          <div className="workflow-action-grid scrollable-panel-content artifact-actions-scrollable-content">
            {artifactActionItems.flatMap((item) =>
              item.label === "Program"
                ? [renderArtifactActionCard(item), renderFigureActionsCard()]
                : [renderArtifactActionCard(item)],
            )}
          </div>
        </section>

      </aside>
    </div>
  );
}


