// Pure Derivation Plan transport helpers: the pass-route decision (one Plan Finalization
// call when there is no peer model and no repair is active), the mechanical structural
// gate on the accepted plan artifactJson, the step-label observation shared with the
// Derivation Execution coverage index, and the chair-draft record projection written in
// two-pass mode. Nothing here reads scientific content: a section is judged only by its
// shape (non-empty array of non-empty strings), a step label only by the literal pattern
// the coverage index already parses, and the draft record is a field subset whose omitted
// keys are registered below with their reason.
import { DERIVATION_PLAN_STEP_LABEL_PATTERN } from "../derivationExecutionContract.js";

/** `AP_PLAN_TWO_PASS=1` forces the chair-draft / peer-revision / finalization sequence. */
export const DERIVATION_PLAN_TWO_PASS_ENV = "AP_PLAN_TWO_PASS";
/** `AP_PLAN_STEP_LABEL_GATE=1` turns a missing or duplicate step label into a hard defect. */
export const DERIVATION_PLAN_STEP_LABEL_GATE_ENV = "AP_PLAN_STEP_LABEL_GATE";

export function isDerivationPlanTwoPassForced(
  raw: string | undefined = process.env[DERIVATION_PLAN_TWO_PASS_ENV],
): boolean {
  return String(raw ?? "").trim() === "1";
}

export function isDerivationPlanStepLabelGateEnabled(
  raw: string | undefined = process.env[DERIVATION_PLAN_STEP_LABEL_GATE_ENV],
): boolean {
  return String(raw ?? "").trim() === "1";
}

export type DerivationPlanPassRoute = "single_pass" | "two_pass";
export type DerivationPlanPassRouteReason =
  | "single_model"
  | "peer_models"
  | "repair_mode"
  | "two_pass_forced";

export interface DerivationPlanPassRouteDecision {
  route: DerivationPlanPassRoute;
  reason: DerivationPlanPassRouteReason;
}

/**
 * Pass-route decision. The two-pass sequence (chair draft, peer revisions, finalization)
 * exists for collaborative revision and for a traceable repair of a baseline plan; with one
 * model and no active Derivation Plan repair there is nothing to revise or repair, so the
 * plan is authored in one Plan Finalization call. The env switch forces two passes so the
 * chair draft and the finalized plan can be compared on disk (`plan/plan-draft.json`).
 */
export function resolveDerivationPlanPassRoute(input: {
  peerCount: number;
  repairMode: boolean;
  twoPassForced?: boolean;
}): DerivationPlanPassRouteDecision {
  if (input.twoPassForced) {
    return { route: "two_pass", reason: "two_pass_forced" };
  }
  if (input.repairMode) {
    return { route: "two_pass", reason: "repair_mode" };
  }
  if (input.peerCount > 0) {
    return { route: "two_pass", reason: "peer_models" };
  }
  return { route: "single_pass", reason: "single_model" };
}

// ---------------------------------------------------------------------------------------
// Structural gate on the accepted plan artifactJson.
// ---------------------------------------------------------------------------------------

/**
 * Section keys the plan parser accepts (canonical key first; the aliases are the exact
 * alias lists the parser has always read, so the gate never rejects an artifact the parser
 * would have accepted). The defect wording names the canonical key.
 */
export const DERIVATION_PLAN_SECTION_FIELD_ALIASES: Readonly<Record<string, readonly string[]>> = {
  derivationFlow: ["derivationFlow", "derivationRoadmap", "derivationPlan", "theoryRoadmap"],
  dataRequirements: ["dataRequirements", "dataRoadmap", "dataPlan", "requiredData"],
  computationPlan: ["computationPlan", "programRoadmap", "programPlan", "calculationPlan", "computationalPlan"],
  checks: ["checks", "validationGates", "validationChecks", "acceptanceChecks"],
};

export const DERIVATION_PLAN_ARTIFACT_JSON_VALIDATION_ID = "autophysicist-derivation-plan-v1";

/** Contract identity of the plan gate; the step-label gate changes what the gate rejects. */
export function buildDerivationPlanArtifactJsonValidationId(input: { requireStepLabels: boolean }): string {
  return input.requireStepLabels
    ? `${DERIVATION_PLAN_ARTIFACT_JSON_VALIDATION_ID}-step-labels`
    : DERIVATION_PLAN_ARTIFACT_JSON_VALIDATION_ID;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readAliasedField(record: Record<string, unknown>, aliases: readonly string[]): unknown {
  for (const alias of aliases) {
    if (record[alias] !== undefined) {
      return record[alias];
    }
  }
  return undefined;
}

/**
 * Step-label observations over the derivation roadmap: an item that does not start with
 * the literal `Derivation step <id>` label the coverage index parses, and a label whose
 * id repeats an earlier item's id. Pure shape reading; the wording is the defect wording
 * used when the hard gate is on and the warning wording otherwise.
 */
export function collectDerivationPlanStepLabelIssues(derivationFlow: readonly string[]): string[] {
  const issues: string[] = [];
  const seen = new Map<string, number>();
  derivationFlow.forEach((item, index) => {
    const id = String(item ?? "").match(DERIVATION_PLAN_STEP_LABEL_PATTERN)?.[1];
    if (!id) {
      issues.push(
        `Derivation Plan derivationFlow[${index}] does not start with the literal label "Derivation step <id>:" (its stable step ID); Derivation Execution indexes it by position only.`,
      );
      return;
    }
    const earlier = seen.get(id);
    if (earlier !== undefined) {
      issues.push(
        `Derivation Plan derivationFlow[${index}] repeats step ID ${id} already used by derivationFlow[${earlier}]; every step ID must be unique.`,
      );
      return;
    }
    seen.set(id, index);
  });
  return issues;
}

/**
 * Mechanical schema gate shared by the single-pass and the two-pass Plan Finalization
 * call: title and summary are non-empty strings, and each of the four plan sections is a
 * non-empty array of non-empty strings. With `requireStepLabels` the step-label
 * observations are defects too; otherwise they are reported by the caller as a warning and
 * the coverage index keeps its positional fallback ids.
 */
export function collectDerivationPlanArtifactIssues(
  value: unknown,
  options: { requireStepLabels?: boolean } = {},
): string[] {
  const record = asRecord(value);
  if (!record) {
    return ["Derivation Plan artifactJson must be a JSON object."];
  }
  const issues: string[] = [];
  for (const key of ["title", "summary"] as const) {
    const field = record[key];
    if (typeof field !== "string" || !field.trim()) {
      issues.push(`Derivation Plan artifactJson must contain a non-empty string field ${key}.`);
    }
  }
  const sections: Record<string, string[]> = {};
  for (const [key, aliases] of Object.entries(DERIVATION_PLAN_SECTION_FIELD_ALIASES)) {
    const field = readAliasedField(record, aliases);
    if (!Array.isArray(field) || field.length === 0) {
      issues.push(`Derivation Plan artifactJson must contain a non-empty array field ${key}.`);
      continue;
    }
    if (!field.every((entry) => typeof entry === "string" && entry.trim())) {
      issues.push(`Derivation Plan artifactJson field ${key} must contain only non-empty strings.`);
      continue;
    }
    sections[key] = field as string[];
  }
  if (options.requireStepLabels && sections.derivationFlow) {
    issues.push(...collectDerivationPlanStepLabelIssues(sections.derivationFlow));
  }
  return issues;
}

// ---------------------------------------------------------------------------------------
// Two-pass chair-draft record (`plan/plan-draft.json`).
// ---------------------------------------------------------------------------------------

export const DERIVATION_PLAN_DRAFT_SCHEMA_VERSION = "autophysicist-derivation-plan-draft-v1";
export const DERIVATION_PLAN_DRAFT_FILE_NAME = "plan-draft.json";

/** ResearchPlan keys copied verbatim into the draft record. */
export const DERIVATION_PLAN_DRAFT_INCLUDED_KEYS: readonly string[] = [
  "id",
  "proposerModelId",
  "proposerLabel",
  "title",
  "summary",
  "derivationFlow",
  "dataRequirements",
  "computationPlan",
  "checks",
];

/** ResearchPlan keys the draft record omits, each with the reason it carries no draft content. */
export const DERIVATION_PLAN_DRAFT_OMITTED_KEYS: Readonly<Record<string, string>> = {
  proposerType: "engine constant (\"ai\") for every generated plan; not draft content",
  steps: "legacy projection derived locally from the three roadmap sections",
  checkpoints: "legacy projection derived locally from checks",
  risks: "empty by construction: the plan schema forbids a separate risk section",
  revisionNote: "empty by construction: the plan schema forbids revision notes",
  aiScores: "engine-owned scoring container, empty at draft time",
  aggregateScore: "engine-owned scoring container, zero at draft time",
  artifactJson: "not authored by the draft call (single-artifact JSON response)",
  artifactLatex: "not authored by the draft call (single-artifact JSON response)",
  jsonPath: "assigned only when the finalized plan is exported",
  texPath: "assigned only when the finalized plan is exported",
  pdfPath: "assigned only when the finalized plan is exported",
  rank: "assigned only by explicit ranking of the finalized plan",
};

export interface DerivationPlanDraftSource {
  id: string;
  proposerModelId: string;
  proposerLabel: string;
  title: string;
  summary: string;
  derivationFlow: string[];
  dataRequirements: string[];
  computationPlan: string[];
  checks: string[];
}

/**
 * Field-subset projection of the chair draft for `plan/plan-draft.json`, so a two-pass run
 * (`AP_PLAN_TWO_PASS=1`, peer models, or repair mode) leaves the draft on disk next to the
 * finalized `execution-plan.json` for a draft-vs-final comparison. No workflow state field
 * points at it; the path is the record.
 */
export function buildDerivationPlanDraftRecord(input: {
  draft: DerivationPlanDraftSource;
  route: DerivationPlanPassRouteDecision;
  draftedAt: string;
}): Record<string, unknown> {
  return {
    schemaVersion: DERIVATION_PLAN_DRAFT_SCHEMA_VERSION,
    stage: "Plan Generation",
    passRoute: input.route.route,
    passRouteReason: input.route.reason,
    draftedAt: input.draftedAt,
    id: input.draft.id,
    proposerModelId: input.draft.proposerModelId,
    proposerLabel: input.draft.proposerLabel,
    title: input.draft.title,
    summary: input.draft.summary,
    derivationFlow: [...input.draft.derivationFlow],
    dataRequirements: [...input.draft.dataRequirements],
    computationPlan: [...input.draft.computationPlan],
    checks: [...input.draft.checks],
  };
}
