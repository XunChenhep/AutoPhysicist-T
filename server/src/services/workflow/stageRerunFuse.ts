// Pure helpers for the persisted cross-rerun fuse (stageRerunFailures), its per-kind stage
// labels, the carried-caveat provenance records, and the degraded-artifact-run provenance
// that rides on attachment labels. Nothing here reads scientific content: every value is an
// engine-known identity (generation kind, stage label, run id, count, timestamp, path) or a
// byte-identical copy of a string the engine already persisted.

import type {
  ResearchWorkflowCarriedCaveatRecord,
  ResearchWorkflowDegradedArtifactRunRecord,
  ResearchWorkflowGenerationKind,
  ResearchWorkflowState,
} from "../../types.js";

/**
 * Generation kinds (plus the Program Data Preparation pseudo-kind, which owns no
 * generation run) whose spent cross-rerun budget is an OPERATOR decision: they neither
 * arm the degraded-artifact directive nor take a caveated-forward degrade route. A bare
 * `continue` with the same model is refused at their checkpoint; `rerun` (which arms the
 * repair-from-previous markers) or a model change is accepted.
 */
export const STAGE_RERUN_OPERATOR_DECISION_KINDS: ReadonlySet<string> = new Set([
  "manuscript_draft",
  "manuscript_review",
  "journal_fit_review",
  "final_report",
  "evidence_ledger",
  "claim_reconciliation",
  "program_data_preparation",
]);

/** Pseudo-kind key under which Program Data Preparation contract failures are counted. */
export const PROGRAM_DATA_PREPARATION_STAGE_RERUN_KIND = "program_data_preparation";

export function stageRerunOperatorDecisionKind(kind: string): boolean {
  return STAGE_RERUN_OPERATOR_DECISION_KINDS.has(kind);
}

/**
 * Stage labels are compared without their bracketed call-phase suffixes
 * (`Program Planning Handoff [JSON phase]` is the Program Planning Handoff call).
 */
export function normalizeStageRerunFailureStageLabel(label: string | undefined): string {
  return String(label ?? "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeStageRerunFailureStageLabelList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const entry of value) {
    const label = normalizeStageRerunFailureStageLabel(typeof entry === "string" ? entry : "");
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

export function normalizeStageRerunFailureStageLabels(
  value: unknown,
): Record<string, string[]> {
  const normalized: Record<string, string[]> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return normalized;
  }
  for (const [kind, labels] of Object.entries(value as Record<string, unknown>)) {
    const key = kind.trim();
    if (!key) continue;
    const list = normalizeStageRerunFailureStageLabelList(labels);
    if (list.length) normalized[key] = list;
  }
  return normalized;
}

/** Union of two label lists, first-seen order, normalized. */
export function unionStageRerunFailureStageLabels(
  left: unknown,
  right: unknown,
): string[] {
  return normalizeStageRerunFailureStageLabelList([
    ...normalizeStageRerunFailureStageLabelList(left),
    ...normalizeStageRerunFailureStageLabelList(right),
  ]);
}

/**
 * Whether a call labelled `stageLabel` belongs to the failures recorded for its kind. An
 * empty (or absent) list keeps the kind-level behaviour: every call of the kind is admitted.
 */
export function stageRerunFailureLabelsAdmitStage(
  labels: readonly string[] | undefined,
  stageLabel: string | undefined,
): boolean {
  const recorded = normalizeStageRerunFailureStageLabelList(labels ?? []);
  if (!recorded.length) {
    return true;
  }
  const candidate = normalizeStageRerunFailureStageLabel(stageLabel);
  if (!candidate) {
    return true;
  }
  return recorded.includes(candidate);
}

/** Records one failed call label under its kind (idempotent, order-preserving). */
export function recordStageRerunFailureStageLabel(
  workflow: ResearchWorkflowState,
  kind: string,
  stageLabel: string | undefined,
): void {
  const label = normalizeStageRerunFailureStageLabel(stageLabel);
  if (!label) {
    return;
  }
  const labels = { ...(workflow.stageRerunFailureStageLabels ?? {}) };
  labels[kind] = unionStageRerunFailureStageLabels(labels[kind], [label]);
  workflow.stageRerunFailureStageLabels = labels;
}

// ---------------------------------------------------------------------------------------
// Carried-caveat provenance records
// ---------------------------------------------------------------------------------------

/** Prompt legend for the provenance field; states the code path, never a weight. */
export const CARRIED_CAVEAT_RECORD_ORIGIN_SITE_NOTE =
  "Each caveat record's originSite names the engine code path that recorded it (stage_rerun_fuse, validation_gate, review_advisory, or operator_diagnostic_continuation); gateId and validationId are the engine-known identities of that path. A record without originSite was carried by an earlier engine version. The text is the caveat itself, byte-identical to the workflow's carried caveat.";

export function normalizeCarriedCaveatRecords(
  value: unknown,
  carriedCaveats: readonly string[] | undefined,
): ResearchWorkflowCarriedCaveatRecord[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const present = new Set((carriedCaveats ?? []).filter((entry) => typeof entry === "string"));
  const seenText = new Set<string>();
  const records: ResearchWorkflowCarriedCaveatRecord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text : "";
    const originSite = typeof record.originSite === "string" ? record.originSite : "";
    if (
      !text ||
      !present.has(text) ||
      seenText.has(text) ||
      !["stage_rerun_fuse", "validation_gate", "review_advisory", "operator_diagnostic_continuation"].includes(originSite)
    ) {
      continue;
    }
    seenText.add(text);
    records.push({
      ...(typeof record.gateId === "string" && record.gateId
        ? { gateId: record.gateId as ResearchWorkflowCarriedCaveatRecord["gateId"] }
        : {}),
      originSite: originSite as ResearchWorkflowCarriedCaveatRecord["originSite"],
      ...(typeof record.validationId === "string" && record.validationId
        ? { validationId: record.validationId }
        : {}),
      text,
      createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    });
  }
  return records.length ? records : undefined;
}

/**
 * Appends a caveat line (idempotent on the exact string, as every caller already did) and
 * its provenance record. The string list stays byte-identical to what the legacy path wrote.
 */
export function appendCarriedCaveatWithRecord(
  workflow: ResearchWorkflowState,
  text: string,
  record: Omit<ResearchWorkflowCarriedCaveatRecord, "text" | "createdAt"> & { createdAt?: string },
): void {
  workflow.carriedCaveats ??= [];
  if (!workflow.carriedCaveats.includes(text)) {
    workflow.carriedCaveats.push(text);
  }
  const records = workflow.carriedCaveatRecords ?? [];
  if (records.some((entry) => entry.text === text)) {
    return;
  }
  workflow.carriedCaveatRecords = [
    ...records,
    {
      ...(record.gateId ? { gateId: record.gateId } : {}),
      originSite: record.originSite,
      ...(record.validationId ? { validationId: record.validationId } : {}),
      text,
      createdAt: record.createdAt ?? new Date().toISOString(),
    },
  ];
}

/** Drops every record whose caveat string is no longer carried (after a filter or reset). */
export function syncCarriedCaveatRecords(workflow: ResearchWorkflowState): void {
  if (!workflow.carriedCaveatRecords) {
    return;
  }
  const present = new Set(workflow.carriedCaveats ?? []);
  const kept = workflow.carriedCaveatRecords.filter((record) => present.has(record.text));
  workflow.carriedCaveatRecords = kept.length ? kept : undefined;
}

export interface CarriedCaveatPromptRecord {
  text: string;
  originSite?: ResearchWorkflowCarriedCaveatRecord["originSite"];
  gateId?: ResearchWorkflowCarriedCaveatRecord["gateId"];
  validationId?: string;
  createdAt?: string;
}

/**
 * The prompt form of the carried caveats: one record per carried string, in carried order,
 * with the provenance fields when a record exists. A caveat carried by an earlier engine
 * version (no record) travels as `{ text }` so nothing is dropped and nothing is duplicated.
 */
export function buildCarriedCaveatPromptRecords(
  workflow: Pick<ResearchWorkflowState, "carriedCaveats" | "carriedCaveatRecords">,
): CarriedCaveatPromptRecord[] {
  const byText = new Map(
    (workflow.carriedCaveatRecords ?? []).map((record) => [record.text, record] as const),
  );
  return (workflow.carriedCaveats ?? []).map((text) => {
    const record = byText.get(text);
    if (!record) {
      return { text };
    }
    return {
      text,
      originSite: record.originSite,
      ...(record.gateId ? { gateId: record.gateId } : {}),
      ...(record.validationId ? { validationId: record.validationId } : {}),
      ...(record.createdAt ? { createdAt: record.createdAt } : {}),
    };
  });
}

// ---------------------------------------------------------------------------------------
// Degraded-artifact-run provenance on attachment labels
// ---------------------------------------------------------------------------------------

/** Workflow path fields owned by each generation kind's accepted artifact. */
const DEGRADED_ARTIFACT_RUN_PATH_FIELDS_BY_KIND: Partial<
  Record<ResearchWorkflowGenerationKind, ReadonlyArray<keyof ResearchWorkflowState>>
> = {
  topic: [
    "sourceDigestMarkdownPath",
    "sourceDigestJsonPath",
    "sourceDigestPdfPath",
    "sourceFormulaLedgerMarkdownPath",
    "sourceFormulaLedgerJsonPath",
    "sourceFormulaLedgerPath",
  ],
  literature: [
    "literatureBibPath",
    "literatureSurveyMarkdownPath",
    "literatureSurveyJsonPath",
    "literatureSurveyPdfPath",
  ],
  idea_generation: ["ideaReportPath", "ideaReportJsonPath"],
  idea: ["ideaReportPath", "ideaReportJsonPath"],
  idea_check: ["noveltyContextCheckPath", "noveltyContextCheckMarkdownPath", "noveltyContextCheckJsonPath"],
  idea_confirm: ["ideaReportPath", "ideaReportJsonPath"],
  research_target_contract: [
    "researchTargetContractPath",
    "researchTargetContractMarkdownPath",
    "researchTargetContractJsonPath",
  ],
  claim_evidence_contract: [
    "claimEvidenceContractPath",
    "claimEvidenceContractMarkdownPath",
    "claimEvidenceContractJsonPath",
  ],
  data_need_check: ["dataNeedCheckPath", "dataNeedCheckMarkdownPath", "dataNeedCheckJsonPath"],
  data_contract: ["dataContractPath", "dataContractMarkdownPath", "dataContractJsonPath", "dataContractCsvPath"],
  data_auto_acquisition: [
    "dataAutoAcquisitionPath",
    "dataAutoAcquisitionMarkdownPath",
    "dataAutoAcquisitionJsonPath",
    "dataAutoAcquisitionFetchManifestPath",
  ],
  data_intake_validation: [
    "dataIntakeValidationPath",
    "dataIntakeValidationMarkdownPath",
    "dataIntakeValidationJsonPath",
  ],
  calculation_need_check: [
    "calculationNeedCheckPath",
    "calculationNeedCheckMarkdownPath",
    "calculationNeedCheckJsonPath",
  ],
  derivation_review: ["derivationReviewPath", "derivationReviewMarkdownPath", "derivationReviewJsonPath"],
  program_plan: [
    "programPlanningHandoffPath",
    "programPlanningHandoffMarkdownPath",
    "programPlanningHandoffJsonPath",
    "programPlanPath",
    "programPlanMarkdownPath",
    "programPlanJsonPath",
  ],
  computation_review: ["computationReviewPath", "computationReviewMarkdownPath", "computationReviewJsonPath"],
  evidence_ledger: ["evidenceLedgerPath", "evidenceLedgerMarkdownPath", "evidenceLedgerJsonPath"],
  claim_reconciliation: [
    "claimReconciliationPath",
    "claimReconciliationMarkdownPath",
    "claimReconciliationJsonPath",
  ],
  manuscript_draft: [
    "manuscriptDraftPath",
    "manuscriptDraftMarkdownPath",
    "manuscriptDraftTexPath",
    "manuscriptDraftJsonPath",
  ],
  manuscript_review: ["manuscriptReviewPath", "manuscriptReviewMarkdownPath", "manuscriptReviewJsonPath"],
  journal_fit_review: ["journalFitReviewPath", "journalFitReviewMarkdownPath", "journalFitReviewJsonPath"],
  final_report: ["finalReportPath", "finalReportMarkdownPath", "finalReportJsonPath"],
};

/** Workflow list fields whose entries carry the artifact paths of a generation kind. */
const DEGRADED_ARTIFACT_RUN_LIST_FIELDS_BY_KIND: Partial<
  Record<ResearchWorkflowGenerationKind, ReadonlyArray<"plans" | "derivations" | "programPlans" | "programs">>
> = {
  plan: ["plans"],
  derivation: ["derivations"],
  program_plan: ["programPlans"],
  program: ["programs"],
};

/**
 * Comparison key for a workflow artifact path: forward slashes, workspace-relative from the
 * session output marker when present (the same locator form the attachment source path
 * uses), lower-cased.
 */
export function normalizeWorkflowArtifactPathKey(filePath: string | undefined): string {
  const normalized = String(filePath ?? "").replace(/\\/g, "/").trim();
  if (!normalized) {
    return "";
  }
  const lowered = normalized.toLowerCase();
  const marker = "/autophysicist-output/";
  if (lowered.startsWith(marker.slice(1))) {
    return lowered;
  }
  const markerIndex = lowered.indexOf(marker);
  if (markerIndex >= 0) {
    return lowered.slice(markerIndex + 1);
  }
  return lowered.split("/").filter(Boolean).slice(-4).join("/");
}

function collectEntryPaths(entry: unknown): string[] {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return [];
  }
  const paths: string[] = [];
  for (const [key, value] of Object.entries(entry as Record<string, unknown>)) {
    if (/Path$/.test(key) && typeof value === "string" && value.trim()) {
      paths.push(value);
    }
  }
  return paths;
}

/**
 * Map from normalized artifact path to the degraded-artifact-run records of the kind that
 * owns that path. Only kinds with at least one record appear; a path owned by no recorded
 * kind is absent.
 */
export function collectDegradedArtifactRunRecordsByArtifactPath(
  workflow: ResearchWorkflowState,
): Map<string, ResearchWorkflowDegradedArtifactRunRecord[]> {
  const byPath = new Map<string, ResearchWorkflowDegradedArtifactRunRecord[]>();
  const records = (workflow.degradedArtifactRuns ?? []).filter(
    (record) => record && typeof record === "object" && typeof record.generationKind === "string",
  );
  if (!records.length) {
    return byPath;
  }
  const recordsByKind = new Map<string, ResearchWorkflowDegradedArtifactRunRecord[]>();
  for (const record of records) {
    const list = recordsByKind.get(record.generationKind) ?? [];
    list.push(record);
    recordsByKind.set(record.generationKind, list);
  }
  const workflowRecord = workflow as unknown as Record<string, unknown>;
  for (const [kind, kindRecords] of recordsByKind) {
    const paths: string[] = [];
    for (const field of DEGRADED_ARTIFACT_RUN_PATH_FIELDS_BY_KIND[kind as ResearchWorkflowGenerationKind] ?? []) {
      const value = workflowRecord[field as string];
      if (typeof value === "string" && value.trim()) {
        paths.push(value);
      }
    }
    for (const listField of DEGRADED_ARTIFACT_RUN_LIST_FIELDS_BY_KIND[kind as ResearchWorkflowGenerationKind] ?? []) {
      const list = workflowRecord[listField];
      if (Array.isArray(list)) {
        for (const entry of list) {
          paths.push(...collectEntryPaths(entry));
        }
      }
    }
    for (const filePath of paths) {
      const key = normalizeWorkflowArtifactPathKey(filePath);
      if (!key) continue;
      const existing = byPath.get(key) ?? [];
      for (const record of kindRecords) {
        if (!existing.some((entry) => entry.runId === record.runId && entry.generationKind === record.generationKind)) {
          existing.push(record);
        }
      }
      byPath.set(key, existing);
    }
  }
  return byPath;
}

/**
 * Label suffix carrying the record's own fields verbatim. Nothing is interpreted: the
 * reader sees which committed run of which kind ran with the directive armed, how many
 * cross-rerun failures it had accumulated, and when it committed.
 */
export function formatDegradedArtifactRunProvenance(
  records: ReadonlyArray<ResearchWorkflowDegradedArtifactRunRecord>,
): string {
  if (!records.length) {
    return "";
  }
  const parts = records.map(
    (record) =>
      `generationKind=${record.generationKind}; runId=${record.runId}; failedRounds=${record.failedRounds}; committedAt=${record.committedAt}`,
  );
  return `[degradedArtifactRuns: ${parts.join(" | ")}]`;
}

/** Appends the provenance suffix to a label when the path belongs to a recorded kind. */
export function appendDegradedArtifactRunProvenanceToLabel(
  label: string,
  sourcePath: string | undefined,
  byPath: ReadonlyMap<string, ResearchWorkflowDegradedArtifactRunRecord[]>,
): string {
  if (!byPath.size || !sourcePath) {
    return label;
  }
  const records = byPath.get(normalizeWorkflowArtifactPathKey(sourcePath));
  if (!records?.length) {
    return label;
  }
  const suffix = formatDegradedArtifactRunProvenance(records);
  return label.includes(suffix) ? label : `${label} ${suffix}`;
}

// ---------------------------------------------------------------------------------------
// Cumulative defect extraction from the engine's own failure checkpoint messages
// ---------------------------------------------------------------------------------------

/**
 * The `Issue:` line(s) of an engine-authored failure checkpoint message. Only the engine's
 * own message layouts are read (`\textbf{Issue:} ...\par`, `Issue: ...`, `Issues: ...`,
 * `Missing mechanical fields: ...`); nothing is inferred from free text.
 */
export function extractStageFailureIssueLines(content: string): string[] {
  const text = String(content ?? "").replace(/\r\n/g, "\n");
  const issues: string[] = [];
  const push = (value: string | undefined): void => {
    const trimmed = (value ?? "").replace(/\\par\s*$/, "").replace(/\s+/g, " ").trim();
    if (trimmed && !issues.includes(trimmed)) {
      issues.push(trimmed);
    }
  };
  for (const match of text.matchAll(/\\textbf\{(?:Last issue|Issue):\}\s*([^\n]*)/g)) {
    push(match[1]);
  }
  for (const match of text.matchAll(/^(?:Issue|Issues|Missing mechanical fields):\s*([^\n]*)$/gm)) {
    push(match[1]);
  }
  return issues;
}
