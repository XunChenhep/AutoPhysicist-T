import { createHash } from "node:crypto";

export interface DerivationExecutionValidationOptions {
  expectedSourceLedgerEntryIds?: string[];
  expectedPlanStepIds?: string[];
  minimumPlanCoverageEntries?: number;
}

export interface DerivationPlanCoverageIndexEntry {
  planStepId: string;
  planStepText: string;
}

const REQUIRED_FIELDS = [
  "stage",
  "serializationStatus",
  "title",
  "summary",
  "derivation",
  "equations",
  "symbolTable",
  "dataRequirements",
  "computationTargets",
  "checks",
  "revisionNote",
  "equationConventionLock",
  "algebraAudit",
  "coverageManifest",
  "sourceDependencyClosure",
  "sourceRegressionManifest",
  "continuationItems",
] as const;

const DEPENDENCY_ROLES = new Set([
  "load_bearing",
  "supporting",
  "not_applicable",
  "unresolved",
]);
const REGRESSION_REFERENCE_TYPES = new Set([
  "numeric",
  "table",
  "curve",
  "qualitative",
  "not_available",
]);
const REGRESSION_STATUSES = new Set([
  "required",
  "supporting",
  "not_applicable",
  "unresolved",
]);

/** Mechanical contract identity prefix of the Derivation Execution in-transport validator. */
export const DERIVATION_EXECUTION_ARTIFACT_JSON_VALIDATION_ID_PREFIX = "derivation-execution-v1-";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * Issue collector shared by the in-transport validator and the post-call gate. Every
 * defect is a mechanical schema/coverage fact worded for the API to repair; nothing here
 * reads the scientific content. The wording of the top-level defects is unchanged from
 * the earlier throw-on-first-defect validator; entry-level defects name their path.
 */
class DerivationExecutionIssueCollector {
  readonly issues: string[] = [];

  push(issue: string): void {
    if (!this.issues.includes(issue)) {
      this.issues.push(issue);
    }
  }

  /** Top-level string field; returns the trimmed value or undefined after recording a defect. */
  string(record: Record<string, unknown>, key: string, allowEmpty = false): string | undefined {
    const value = record[key];
    if (typeof value !== "string" || (!allowEmpty && !value.trim())) {
      this.push(
        `Derivation Execution artifactJson must contain ${allowEmpty ? "a string" : "a non-empty string"} field ${key}.`,
      );
      return undefined;
    }
    return value.trim();
  }

  /** Top-level array field; returns the array or undefined after recording a defect. */
  array(record: Record<string, unknown>, key: string, allowEmpty = false): unknown[] | undefined {
    const value = record[key];
    if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
      this.push(
        `Derivation Execution artifactJson must contain ${allowEmpty ? "an array" : "a non-empty array"} field ${key}.`,
      );
      return undefined;
    }
    return value;
  }

  stringArray(record: Record<string, unknown>, key: string, allowEmpty = false): string[] | undefined {
    const value = this.array(record, key, allowEmpty);
    if (!value) {
      return undefined;
    }
    if (!value.every((entry) => typeof entry === "string" && (allowEmpty || entry.trim()))) {
      this.push(`Derivation Execution artifactJson field ${key} must contain only strings.`);
      return undefined;
    }
    return value as string[];
  }

  /** Entry-level string field of a manifest/closure item, named by its path. */
  entryString(
    item: Record<string, unknown>,
    entryPath: string,
    key: string,
    allowEmpty = false,
  ): string | undefined {
    const value = item[key];
    if (typeof value !== "string" || (!allowEmpty && !value.trim())) {
      this.push(
        `Derivation Execution ${entryPath} must contain ${allowEmpty ? "a string" : "a non-empty string"} field ${key}.`,
      );
      return undefined;
    }
    return value.trim();
  }

  entryStringArray(
    item: Record<string, unknown>,
    entryPath: string,
    key: string,
    allowEmpty = false,
  ): string[] | undefined {
    const value = item[key];
    if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
      this.push(
        `Derivation Execution ${entryPath} must contain ${allowEmpty ? "an array" : "a non-empty array"} field ${key}.`,
      );
      return undefined;
    }
    if (!value.every((entry) => typeof entry === "string" && (allowEmpty || entry.trim()))) {
      this.push(`Derivation Execution ${entryPath} field ${key} must contain only strings.`);
      return undefined;
    }
    return value as string[];
  }
}

function collectCoverageManifestIssues(
  collector: DerivationExecutionIssueCollector,
  record: Record<string, unknown>,
  expectedPlanStepIds: string[],
  minimumEntries: number,
): void {
  const entries = collector.array(record, "coverageManifest");
  if (!entries) {
    return;
  }
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const entryPath = `coverageManifest[${index}]`;
    const item = asRecord(entry);
    if (!item) {
      collector.push("Derivation Execution coverageManifest entries must be objects.");
      return;
    }
    const planStepId = collector.entryString(item, entryPath, "planStepId");
    const status = collector.entryString(item, entryPath, "status");
    if (status !== undefined && status !== "covered" && status !== "unresolved") {
      collector.push(
        `Derivation Execution coverageManifest entry ${planStepId ?? entryPath} has invalid status ${status}.`,
      );
    }
    collector.entryStringArray(item, entryPath, "evidence", status === "unresolved");
    collector.entryString(item, entryPath, "unresolvedReason", status !== "unresolved");
    if (planStepId === undefined) {
      return;
    }
    if (seen.has(planStepId)) {
      collector.push(`Derivation Execution coverageManifest contains duplicate planStepId ${planStepId}.`);
    }
    seen.add(planStepId);
  });
  if (entries.length < minimumEntries) {
    collector.push(
      `Derivation Execution coverageManifest contains ${entries.length} entries but the selected plan has ${minimumEntries} derivation steps.`,
    );
  }
  if (expectedPlanStepIds.length) {
    const expected = new Set(expectedPlanStepIds);
    const missing = expectedPlanStepIds.filter((id) => !seen.has(id));
    const unexpected = [...seen].filter((id) => !expected.has(id));
    if (missing.length) {
      collector.push(
        `Derivation Execution coverageManifest omitted selected-plan step IDs: ${missing.join(", ")}.`,
      );
    }
    if (unexpected.length) {
      collector.push(
        `Derivation Execution coverageManifest introduced unknown selected-plan step IDs: ${unexpected.join(", ")}.`,
      );
    }
  }
}

/**
 * Literal step label the coverage index parses at the start of a derivationFlow item
 * (`Derivation step <id>:` or `Step <id>`; capture group 1 is the id). Shared with the
 * Derivation Plan structural gate so the label the plan prompt asks for, the label the gate
 * observes, and the label the index reads are one pattern.
 */
export const DERIVATION_PLAN_STEP_LABEL_PATTERN =
  /^\s*(?:derivation\s+step|step)\s+([A-Za-z0-9][A-Za-z0-9._-]*)\b/i;

export function buildDerivationPlanCoverageIndex(
  derivationFlow: string[],
): DerivationPlanCoverageIndexEntry[] {
  const seen = new Set<string>();
  return derivationFlow.map((planStepText, index) => {
    const explicitId = planStepText.match(DERIVATION_PLAN_STEP_LABEL_PATTERN)?.[1];
    const fallbackId = `derivation-step-${String(index + 1).padStart(3, "0")}`;
    const planStepId = explicitId && !seen.has(explicitId) ? explicitId : fallbackId;
    seen.add(planStepId);
    return { planStepId, planStepText };
  });
}

/**
 * Mechanical `{planStepId, derivationFlowIndex}` pairs (1-based position in the selected
 * plan's derivation flow) for the prompt, derived from the coverage index only.
 */
export function buildDerivationPlanCoverageKeyPairs(
  planCoverageIndex: ReadonlyArray<Pick<DerivationPlanCoverageIndexEntry, "planStepId">>,
): Array<{ planStepId: string; derivationFlowIndex: number }> {
  return planCoverageIndex.map((entry, index) => ({
    planStepId: entry.planStepId,
    derivationFlowIndex: index + 1,
  }));
}

function collectSourceDependencyClosureIssues(
  collector: DerivationExecutionIssueCollector,
  record: Record<string, unknown>,
  expectedIds: string[],
): void {
  const entries = collector.array(record, "sourceDependencyClosure");
  if (!entries) {
    return;
  }
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const entryPath = `sourceDependencyClosure[${index}]`;
    const item = asRecord(entry);
    if (!item) {
      collector.push("Derivation Execution sourceDependencyClosure entries must be objects.");
      return;
    }
    const sourceEntryId = collector.entryString(item, entryPath, "sourceEntryId");
    const dependencyRole = collector.entryString(item, entryPath, "dependencyRole");
    if (dependencyRole !== undefined && !DEPENDENCY_ROLES.has(dependencyRole)) {
      collector.push(
        `Derivation Execution sourceDependencyClosure entry ${sourceEntryId ?? entryPath} has invalid dependencyRole ${dependencyRole}.`,
      );
    }
    collector.entryString(item, entryPath, "reason");
    collector.entryString(item, entryPath, "sourceLocator", dependencyRole === "unresolved");
    collector.entryStringArray(item, entryPath, "downstreamUses", dependencyRole === "not_applicable");
    if (sourceEntryId === undefined) {
      return;
    }
    if (seen.has(sourceEntryId)) {
      collector.push(
        `Derivation Execution sourceDependencyClosure contains duplicate sourceEntryId ${sourceEntryId}.`,
      );
    }
    seen.add(sourceEntryId);
  });

  const missing = expectedIds.filter((id) => !seen.has(id));
  if (missing.length) {
    collector.push(
      `Derivation Execution sourceDependencyClosure omitted Source Formula Ledger entries: ${missing.join(", ")}.`,
    );
  }
}

function collectSourceRegressionManifestIssues(
  collector: DerivationExecutionIssueCollector,
  record: Record<string, unknown>,
): void {
  const entries = collector.array(record, "sourceRegressionManifest");
  if (!entries) {
    return;
  }
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const entryPath = `sourceRegressionManifest[${index}]`;
    const item = asRecord(entry);
    if (!item) {
      collector.push("Derivation Execution sourceRegressionManifest entries must be objects.");
      return;
    }
    const targetId = collector.entryString(item, entryPath, "targetId");
    collector.entryString(item, entryPath, "quantityOrBehavior");
    collector.entryString(item, entryPath, "sourceLocator", true);
    const referenceType = collector.entryString(item, entryPath, "referenceType");
    if (referenceType !== undefined && !REGRESSION_REFERENCE_TYPES.has(referenceType)) {
      collector.push(
        `Derivation Execution sourceRegressionManifest entry ${targetId ?? entryPath} has invalid referenceType ${referenceType}.`,
      );
    }
    collector.entryString(item, entryPath, "referenceValueOrBehavior", true);
    collector.entryString(item, entryPath, "acceptanceCriterion");
    const status = collector.entryString(item, entryPath, "status");
    if (status !== undefined && !REGRESSION_STATUSES.has(status)) {
      collector.push(
        `Derivation Execution sourceRegressionManifest entry ${targetId ?? entryPath} has invalid status ${status}.`,
      );
    }
    if (targetId === undefined) {
      return;
    }
    if (seen.has(targetId)) {
      collector.push(`Derivation Execution sourceRegressionManifest contains duplicate targetId ${targetId}.`);
    }
    seen.add(targetId);
  });
}

export function collectSourceFormulaLedgerEntryIds(content: string): string[] {
  if (!content.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const record = asRecord(parsed);
  if (!record) return [];
  const ids = new Set<string>();
  const collectEntryIds = (entries: unknown): void => {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      const item = asRecord(entry);
      const id = typeof item?.id === "string" ? item.id.trim() : "";
      if (id) ids.add(id);
    }
  };
  for (const field of [
    "equations",
    "inlineMathEntries",
    "parametersAndQuantities",
    "statementsAndConstraints",
  ]) {
    const entries = record[field];
    collectEntryIds(entries);
  }
  const reportedTables = Array.isArray(record.reportedTables)
    ? record.reportedTables
    : [];
  for (const tableValue of reportedTables) {
    const table = asRecord(tableValue);
    // Only scientific row identities enter downstream closure. A table is a
    // container; columns and cells are formatting/data coordinates, and cells
    // are forbidden from carrying their own canonical id.
    collectEntryIds(table?.rows);
  }
  return [...ids];
}

/**
 * Collects every mechanical defect of a Derivation Execution artifactJson (required
 * fields, enumerations, coverageManifest, sourceDependencyClosure, sourceRegressionManifest)
 * instead of stopping at the first one, so the split transport can hand the API one complete
 * defect list for its single completeness repair. The post-call gate
 * (validateDerivationExecutionArtifactJson) reads the same collector and stays the final
 * authority. Field-level checks are skipped for keys already reported missing, so one
 * omission yields one defect.
 */
export function collectDerivationExecutionArtifactIssues(
  value: unknown,
  options: DerivationExecutionValidationOptions = {},
): string[] {
  const record = asRecord(value);
  if (!record) {
    return ["Derivation Execution must return a complete API-authored artifactJson object."];
  }
  const collector = new DerivationExecutionIssueCollector();
  const missingKeys = new Set<string>();
  for (const key of REQUIRED_FIELDS) {
    if (!(key in record)) {
      missingKeys.add(key);
      collector.push(`Derivation Execution artifactJson is incomplete: missing ${key}.`);
    }
  }
  const present = (key: string): boolean => !missingKeys.has(key);

  if (present("stage")) {
    const stage = collector.string(record, "stage");
    if (stage !== undefined && stage !== "derivation_execution") {
      collector.push("Derivation Execution artifactJson stage must be derivation_execution.");
    }
  }
  let serializationStatus: string | undefined;
  if (present("serializationStatus")) {
    serializationStatus = collector.string(record, "serializationStatus");
    if (
      serializationStatus !== undefined &&
      serializationStatus !== "complete" &&
      serializationStatus !== "needs_continuation"
    ) {
      collector.push(
        `Derivation Execution artifactJson has invalid serializationStatus ${serializationStatus}.`,
      );
    }
  }
  for (const key of ["title", "summary", "derivation"]) {
    if (present(key)) collector.string(record, key);
  }
  if (present("revisionNote")) collector.string(record, "revisionNote", true);
  for (const key of [
    "equations",
    "symbolTable",
    "computationTargets",
    "checks",
    "equationConventionLock",
    "algebraAudit",
  ]) {
    if (present(key)) collector.stringArray(record, key);
  }
  if (present("dataRequirements")) collector.stringArray(record, "dataRequirements", true);
  if (present("continuationItems")) {
    const continuationItems = collector.stringArray(
      record,
      "continuationItems",
      serializationStatus !== "needs_continuation",
    );
    if (continuationItems) {
      if (serializationStatus === "complete" && continuationItems.length) {
        collector.push(
          "Derivation Execution marked serializationStatus=complete but continuationItems is not empty.",
        );
      }
      if (serializationStatus === "needs_continuation" && !continuationItems.length) {
        collector.push(
          "Derivation Execution marked serializationStatus=needs_continuation without continuationItems.",
        );
      }
    }
  }

  if (present("coverageManifest")) {
    collectCoverageManifestIssues(
      collector,
      record,
      options.expectedPlanStepIds ?? [],
      Math.max(1, options.minimumPlanCoverageEntries ?? 1),
    );
  }
  if (present("sourceDependencyClosure")) {
    collectSourceDependencyClosureIssues(collector, record, options.expectedSourceLedgerEntryIds ?? []);
  }
  if (present("sourceRegressionManifest")) {
    collectSourceRegressionManifestIssues(collector, record);
  }
  return collector.issues;
}

/**
 * Post-call gate: the same collector, thrown as one error carrying every defect. Kept as
 * the final authority after the in-transport validator has accepted the artifact.
 */
export function validateDerivationExecutionArtifactJson(
  value: unknown,
  options: DerivationExecutionValidationOptions = {},
): void {
  const issues = collectDerivationExecutionArtifactIssues(value, options);
  if (issues.length) {
    throw new Error(issues.join(" "));
  }
}

/**
 * Contract identity of one Derivation Execution call: the selected plan id, the canonical
 * coverage ids in plan order, and the Source Formula Ledger entry ids the closure must
 * classify. A changed plan, coverage index, or ledger yields a different identity, so a
 * rejected-artifact sidecar or an accepted-artifact record from another selection is never
 * mistaken for this call's previous attempt.
 */
export function buildDerivationExecutionArtifactJsonValidationId(input: {
  planId: string;
  planStepIds: readonly string[];
  ledgerEntryIds: readonly string[];
}): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        planId: String(input.planId ?? "").trim(),
        planStepIds: [...input.planStepIds],
        ledgerEntryIds: [...input.ledgerEntryIds],
      }),
      "utf8",
    )
    .digest("hex")
    .slice(0, 16);
  return `${DERIVATION_EXECUTION_ARTIFACT_JSON_VALIDATION_ID_PREFIX}${digest}`;
}
