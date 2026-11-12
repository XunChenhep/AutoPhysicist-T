import { createHash } from "node:crypto";
import type {
  ResearchProgramPlanArtifact,
  ResearchRepairPacket,
  ResearchRepairReceipt,
} from "../types.js";
import { selectWorkflowJsonPointerContent } from "./workflowArtifactStore.js";

export type ProgramPlanCoverageCategory =
  | "plan_field"
  | "program_step"
  | "required_local_input"
  | "required_data_binding"
  | "expected_output"
  | "acceptance_check"
  | "global_constraint"
  | "implementation_strategy"
  | "implementation_constraint"
  | "publication_requirement"
  | "publication_blocker"
  | "repair_route"
  | "authority_binding"
  | "handoff_coverage";

export interface ProgramPlanCoverageItem {
  itemId: string;
  category: ProgramPlanCoverageCategory;
  sourcePointer: string;
  text: string;
}

export interface ProgramPlanCoverageIndex {
  schemaVersion: "autophysicist-program-plan-coverage-index-v1";
  programPlanId: string;
  items: ProgramPlanCoverageItem[];
}

/** Prompt copy of a coverage item: identity and pointer only; the text is at sourcePointer in the plan. */
export type ProgramPlanCoverageItemPromptCopy = Omit<ProgramPlanCoverageItem, "text">;

export interface ProgramPlanCoverageIndexPromptCopy {
  schemaVersion: ProgramPlanCoverageIndex["schemaVersion"];
  programPlanId: string;
  items: ProgramPlanCoverageItemPromptCopy[];
  itemTextTransport: string;
}

export const PROGRAM_PLAN_COVERAGE_ITEM_TEXT_TRANSPORT_NOTE =
  "Each item's text is the exact value at its RFC 6901 sourcePointer inside the Programming Plan JSON attached to this call; it is not repeated here. The disk bootstrap and the validator keep the text.";

/**
 * Prompt copy of the plan coverage index: every item keeps itemId, category, and
 * sourcePointer (the fields the validator binds byte-for-byte); the item text, which is
 * the value at sourcePointer in the attached Programming Plan JSON, is not repeated. The
 * index on disk and the validator input are unchanged.
 */
export function buildProgramPlanCoverageIndexPromptCopy(
  index: ProgramPlanCoverageIndex,
): ProgramPlanCoverageIndexPromptCopy {
  return {
    schemaVersion: index.schemaVersion,
    programPlanId: index.programPlanId,
    items: index.items.map(({ itemId, category, sourcePointer }) => ({ itemId, category, sourcePointer })),
    itemTextTransport: PROGRAM_PLAN_COVERAGE_ITEM_TEXT_TRANSPORT_NOTE,
  };
}

export interface ProgramRepairCoverageItem {
  issueId: string;
  text: string;
  receiptDisposition: "addressed" | "unresolved" | "unclassified";
}

export interface ProgramRepairCoverageIndex {
  schemaVersion: "autophysicist-program-repair-coverage-index-v1";
  repairId: string | null;
  packetSha256: string | null;
  items: ProgramRepairCoverageItem[];
}

export interface ProgramDataPreparationValidationContext {
  currentCallArtifactIds: string[];
  artifactsById: Record<string, { sha256: string; sourcePath?: string }>;
  artifactAliasToCanonicalId?: Record<string, string>;
  planCoverageItems: ProgramPlanCoverageItem[];
  repairIssueIds: string[];
  programPlanId: string;
  sourceDataArtifactId: string;
  requiredMaterializationDataNeedIds: string[];
  /**
   * Exact UTF-8 text (CRLF normalized to LF) of current-call JSON artifacts, keyed by
   * artifactId, preloaded by the caller so the synchronous validator can probe `/`-prefixed
   * binding selectors. Optional and transient: an id that is absent is not probed here (the
   * post-acceptance guard stays the authority for it); `null` records a genuine read failure.
   */
  sourceTextsById?: Record<string, string | null>;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readRequiredCodeModulePath(value: unknown): string {
  if (typeof value === "string") {
    return value.trim().replaceAll("\\", "/");
  }
  const record = asRecord(value);
  return nonEmptyString(record?.module ?? record?.path ?? record?.file).replaceAll("\\", "/");
}

export function isExplicitProgramPlanArtifactReference(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) return false;

  // Existing catalog IDs are normally whitespace-free. File references may
  // contain spaces, but they must still look like a concrete file rather than
  // a prose description of an input obligation.
  if (!/\s/.test(normalized) && /^[A-Za-z0-9._:/\\-]+$/.test(normalized)) {
    return true;
  }
  if (/^[A-Za-z]:[\\/]/.test(normalized)) {
    return true;
  }
  return /(?:^|[\\/])[^\\/]+\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized)
    || /^[^\\/]+\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized);
}

export function buildSessionArtifactPathAliases(
  value: string,
  sessionId: string,
): string[] {
  const normalized = value
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .trim()
    .toLowerCase();
  if (!normalized) return [];

  const aliases = new Set<string>([normalized]);
  const outputPrefix = `autophysicist-output/${sessionId.toLowerCase()}/`;
  const sessionPrefix = `${sessionId.toLowerCase()}/`;
  const outputMarker = `/${outputPrefix}`;

  if (normalized.startsWith(outputPrefix)) {
    aliases.add(normalized.slice(outputPrefix.length));
  } else if (normalized.startsWith(sessionPrefix)) {
    aliases.add(normalized.slice(sessionPrefix.length));
  } else {
    aliases.add(`${outputPrefix}${normalized}`);
    aliases.add(`${sessionPrefix}${normalized}`);
  }

  const markerIndex = normalized.indexOf(outputMarker);
  if (markerIndex >= 0) {
    aliases.add(normalized.slice(markerIndex + outputMarker.length));
  }

  return [...aliases].filter(Boolean);
}

function stableCoverageId(
  category: ProgramPlanCoverageCategory,
  sourcePointer: string,
  text: string,
): string {
  const digest = createHash("sha256")
    .update(JSON.stringify({ category, sourcePointer, text }), "utf8")
    .digest("hex")
    .slice(0, 16);
  return `pdp-${category.replace(/_/g, "-")}-${digest}`;
}

function pushCoverageItem(
  target: ProgramPlanCoverageItem[],
  category: ProgramPlanCoverageCategory,
  sourcePointer: string,
  value: unknown,
): void {
  const text = typeof value === "string" ? value.trim() : JSON.stringify(value);
  if (!text) return;
  target.push({
    itemId: stableCoverageId(category, sourcePointer, text),
    category,
    sourcePointer,
    text,
  });
}

function pushCoverageArray(
  target: ProgramPlanCoverageItem[],
  category: ProgramPlanCoverageCategory,
  sourcePointer: string,
  values: string[] | undefined,
): void {
  for (const [index, value] of (values ?? []).entries()) {
    pushCoverageItem(target, category, `${sourcePointer}/${index}`, value);
  }
}

export function buildProgramPlanCoverageIndex(
  plan: ResearchProgramPlanArtifact,
): ProgramPlanCoverageIndex {
  const items: ProgramPlanCoverageItem[] = [];
  pushCoverageItem(items, "plan_field", "/title", plan.title);
  pushCoverageItem(items, "plan_field", "/summary", plan.summary);
  pushCoverageItem(items, "plan_field", "/objective", plan.objective);

  for (const [stepIndex, step] of (plan.programSteps ?? []).entries()) {
    const stepPointer = `/programSteps/${stepIndex}`;
    pushCoverageItem(items, "program_step", stepPointer, {
      id: step.id,
      title: step.title,
      goal: step.goal,
      codeScope: step.codeScope,
      fallback: step.fallback,
    });
    pushCoverageArray(items, "required_local_input", `${stepPointer}/requiredLocalInputs`, step.requiredLocalInputs);
    pushCoverageArray(items, "expected_output", `${stepPointer}/expectedOutputs`, step.expectedOutputs);
    pushCoverageArray(items, "acceptance_check", `${stepPointer}/acceptanceChecks`, step.acceptanceChecks);
    pushCoverageArray(
      items,
      "authority_binding",
      `${stepPointer}/authorizedCalculationIds`,
      step.authorizedCalculationIds,
    );
    pushCoverageArray(
      items,
      "authority_binding",
      `${stepPointer}/materializationIds`,
      step.materializationIds,
    );
    pushCoverageArray(items, "authority_binding", `${stepPointer}/outputIds`, step.outputIds);
    pushCoverageArray(
      items,
      "authority_binding",
      `${stepPointer}/executionBindingIds`,
      step.executionBindingIds,
    );
  }

  pushCoverageArray(items, "expected_output", "/finalOutputs", plan.finalOutputs);
  pushCoverageArray(items, "global_constraint", "/globalConstraints", plan.globalConstraints);
  pushCoverageArray(items, "implementation_strategy", "/implementationStrategy", plan.implementationStrategy);
  pushCoverageArray(items, "required_local_input", "/requiredLocalInputs", plan.requiredLocalInputs);
  pushCoverageArray(items, "required_data_binding", "/requiredDataBindings", plan.requiredDataBindings);
  pushCoverageArray(items, "implementation_constraint", "/implementationConstraints", plan.implementationConstraints);
  pushCoverageArray(items, "expected_output", "/expectedOutputs", plan.expectedOutputs);
  pushCoverageArray(items, "acceptance_check", "/smokeTestChecklist", plan.smokeTestChecklist);
  if (plan.authorityBoundary) {
    pushCoverageItem(
      items,
      "authority_binding",
      "/authorityBoundary/currentRunDisposition",
      plan.authorityBoundary.currentRunDisposition,
    );
    pushCoverageItem(
      items,
      "authority_binding",
      "/authorityBoundary/promotionAllowed",
      plan.authorityBoundary.promotionAllowed,
    );
    pushCoverageArray(
      items,
      "authority_binding",
      "/authorityBoundary/authorizedCalculationIds",
      plan.authorityBoundary.authorizedCalculationIds,
    );
    pushCoverageArray(
      items,
      "authority_binding",
      "/authorityBoundary/prohibitedCalculationIds",
      plan.authorityBoundary.prohibitedCalculationIds,
    );
    pushCoverageArray(
      items,
      "authority_binding",
      "/authorityBoundary/executionBindingIds",
      plan.authorityBoundary.executionBindingIds,
    );
  }
  for (const [coverageIndex, entry] of (plan.handoffCoverage ?? []).entries()) {
    pushCoverageItem(
      items,
      "handoff_coverage",
      `/handoffCoverage/${coverageIndex}`,
      entry,
    );
  }
  pushCoverageArray(
    items,
    "publication_requirement",
    "/publicationViabilityGate/manuscriptDraftingRequirements",
    plan.publicationViabilityGate?.manuscriptDraftingRequirements,
  );
  pushCoverageArray(
    items,
    "publication_blocker",
    "/publicationViabilityGate/blockingConditions",
    plan.publicationViabilityGate?.blockingConditions,
  );
  pushCoverageArray(
    items,
    "repair_route",
    "/publicationViabilityGate/repairRoutes",
    plan.publicationViabilityGate?.repairRoutes,
  );
  if (plan.publicationViabilityGate?.currentRunDisposition !== undefined) {
    pushCoverageItem(
      items,
      "authority_binding",
      "/publicationViabilityGate/currentRunDisposition",
      plan.publicationViabilityGate.currentRunDisposition,
    );
  }
  if (plan.publicationViabilityGate?.promotionAllowed !== undefined) {
    pushCoverageItem(
      items,
      "authority_binding",
      "/publicationViabilityGate/promotionAllowed",
      plan.publicationViabilityGate.promotionAllowed,
    );
  }

  return {
    schemaVersion: "autophysicist-program-plan-coverage-index-v1",
    programPlanId: plan.id,
    items,
  };
}

export function buildProgramRepairCoverageIndex(
  packet?: ResearchRepairPacket,
  receipt?: ResearchRepairReceipt,
): ProgramRepairCoverageIndex {
  const normalizeAuthorityValue = (value: unknown): string =>
    String(value ?? "").replace(/\s+/g, " ").trim();
  const packetRepairId = normalizeAuthorityValue(packet?.repairId);
  const packetSha256 = normalizeAuthorityValue(packet?.packetSha256).toLowerCase();
  const matchingReceipt = packet && receipt &&
    Boolean(packetRepairId) &&
    Boolean(packetSha256) &&
    normalizeAuthorityValue(receipt.repairId) === packetRepairId &&
    normalizeAuthorityValue(receipt.reviewedPacketSha256).toLowerCase() === packetSha256
    ? receipt
    : undefined;
  const addressed = new Set(matchingReceipt?.addressedIssueIds ?? []);
  const unresolved = new Set(matchingReceipt?.unresolvedIssueIds ?? []);
  return {
    schemaVersion: "autophysicist-program-repair-coverage-index-v1",
    repairId: packet?.repairId ?? null,
    packetSha256: packet?.packetSha256 ?? null,
    items: (packet?.issues ?? []).map((issue) => ({
      issueId: issue.id,
      text: issue.text,
      receiptDisposition: addressed.has(issue.id)
        ? "addressed"
        : unresolved.has(issue.id)
          ? "unresolved"
          : "unclassified",
    })),
  };
}

// P0 refactor: every validation defect emitted by the Program Data Preparation
// validators below is worded here, in ONE frozen template set, so tests (and
// any operator tooling that matches on these defects) anchor on the constant
// rather than restating implementation text. Sentence shapes shared by several
// validators (e.g. "<field> does not classify <id>") intentionally use a
// single template so the emitting layers can never drift apart.
export const PROGRAM_DATA_PREPARATION_MESSAGES = Object.freeze({
  // Shapes shared across validators.
  mustBeArray: (fieldName: string): string => `${fieldName} must be an array`,
  // Selector probe: a `/`-prefixed row/value selector is an exact JSON Pointer contract.
  bindingSelectorSourceUnreadable: (scope: string, selector: string, artifactId: string): string =>
    `${scope} ${selector} source ${artifactId} could not be read for probing`,
  bindingSelectorDoesNotResolve: (scope: string, selector: string, artifactId: string): string =>
    `${scope} ${selector} does not resolve inside ${artifactId}; a selector beginning with / is resolved as an exact JSON Pointer against the artifact bytes before acceptance`,
  mustBeObject: (fieldName: string): string => `${fieldName} must be an object`,
  entryMustBeObject: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must be an object`,
  entryMissingField: (fieldName: string, index: number, field: string): string =>
    `${fieldName}[${index}] is missing ${field}`,
  classifiesMoreThanOnce: (fieldName: string, id: string): string =>
    `${fieldName} classifies ${id} more than once`,
  doesNotClassify: (fieldName: string, id: string): string =>
    `${fieldName} does not classify ${id}`,
  mustBeConcretePortablePath: (scope: string): string =>
    `${scope} must be a concrete portable relative file path`,
  unexpectedDataNeedId: (scope: string, dataNeedId: string): string =>
    `${scope} contains unexpected Data-Need ID ${dataNeedId}`,
  // Exact-coverage manifest entries.
  coverageEntryInvalidStatus: (fieldName: string, id: string, status: string): string =>
    `${fieldName} entry ${id} has invalid status ${status || "[empty]"}`,
  coverageEntryRequiresReason: (fieldName: string, id: string): string =>
    `${fieldName} entry ${id} requires a non-empty reason`,
  coverageEntryMissingHandoffRefs: (fieldName: string, id: string, status: string): string =>
    `${fieldName} entry ${id} is ${status} without handoffRefs`,
  coverageTransportAlias: (fieldName: string, idField: string, id: string, canonicalId: string): string =>
    `${fieldName} contains transport alias ${idField} ${id}; use canonical artifact ID ${canonicalId}`,
  coverageUnknownId: (fieldName: string, idField: string, id: string): string =>
    `${fieldName} contains unknown ${idField} ${id}`,
  planCoverageMetadataMismatch: (itemId: string, field: "category" | "sourcePointer"): string =>
    `planCoverageManifest entry ${itemId} ${field} does not exactly match the Programming Plan coverage index`,
  readyPlanCoverageMustBeBound: (itemId: string): string =>
    `ready_for_code_generation requires planCoverageManifest entry ${itemId} to be bound`,
  planCoverageHandoffRefInvalid: (itemId: string, ref: string): string =>
    `planCoverageManifest entry ${itemId} handoffRef ${ref || "[empty]"} must be an RFC 6901 JSON pointer outside planCoverageManifest`,
  planCoverageHandoffRefMissing: (itemId: string, ref: string): string =>
    `planCoverageManifest entry ${itemId} handoffRef ${ref} does not resolve in Program Data Preparation`,
  planCoverageHandoffRefDoesNotCarryId: (itemId: string, ref: string): string =>
    `planCoverageManifest entry ${itemId} handoffRef ${ref} must resolve to a concrete binding that carries the exact itemId`,
  // Immutable-artifact read entries (required_inputs, bindings, must_read/may_read, smoke tests).
  readEntryMissingSha256: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must include a 64-character SHA-256`,
  readEntryTransportAlias: (fieldName: string, index: number, artifactId: string, canonicalId: string): string =>
    `${fieldName}[${index}] artifactId ${artifactId} is an AP_ARTIFACT_REFERENCE transport alias; use canonical artifactId ${canonicalId}`,
  readEntryUnknownArtifact: (fieldName: string, index: number, artifactId: string): string =>
    `${fieldName}[${index}] artifactId ${artifactId || "[empty]"} is not an available immutable artifact; use the exact hashed artifactId from the current Complete Artifact Catalog, not one from an earlier run`,
  readEntrySha256Mismatch: (fieldName: string, index: number, artifactId: string, expectedSha256: string): string =>
    `${fieldName}[${index}] SHA-256 does not match artifact ${artifactId} (expected ${expectedSha256})`,
  readEntryMissingArtifactStoreLocator: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must include the artifact's exact Artifact Store locator`,
  readEntryArtifactStoreLocatorMismatch: (fieldName: string, index: number, artifactId: string): string =>
    `${fieldName}[${index}] Artifact Store locator does not match artifact ${artifactId}`,
  readEntryMissingPortablePath: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must include the artifact's portable relative sourcePath/path`,
  readEntryPathMismatch: (fieldName: string, index: number, artifactId: string): string =>
    `${fieldName}[${index}] path does not match artifact ${artifactId}`,
  readEntryOptionalPathNotPortable: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] path, when supplied, must be portable and relative`,
  // Output obligations.
  obligationEntryShape: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must be an object with the exact shape {"obligation": "...", "evidenceOutputs": ["relative/path"]}`,
  obligationMissingEvidenceOutputs: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must include evidenceOutputs`,
  // Typed bindings.
  invalidBindingType: (fieldName: string, index: number, allowedTypes: Iterable<string>): string =>
    `${fieldName}[${index}].binding_type must be one of ${[...allowedTypes].join(", ")}`,
  numericScalarNotPlainNumber: (index: number): string =>
    `dataBindingManifest.numeric_bindings[${index}] is numeric_scalar but value is not a plain finite number`,
  // Output-contract consistency.
  duplicateOutputContractPaths: "codeGenerationHandoff.output_contract must not contain duplicate paths",
  runtimeRecordsRepeatPath: (recordPath: string): string =>
    `codeGenerationHandoff.runtime_records repeats path ${recordPath}`,
  runtimeRecordPathAbsentFromOutputContract: (index: number, recordPath: string): string =>
    `codeGenerationHandoff.runtime_records[${index}].path is absent from output_contract: ${recordPath}`,
  obligationEvidenceAbsentFromOutputContract: (obligationIndex: number, outputIndex: number, evidencePath: string): string =>
    `codeGenerationHandoff.output_obligations[${obligationIndex}].evidenceOutputs[${outputIndex}] is absent from output_contract: ${evidencePath}`,
  // Materialization bindings.
  materializationInvalidStatus: (dataNeedId: string, status: string): string =>
    `dataBindingManifest.materialization_bindings ${dataNeedId} has invalid status ${status || "[empty]"}`,
  blockedBindingRequiresReason: (dataNeedId: string): string =>
    `blocked materialization binding ${dataNeedId} requires a reason or issue`,
  materializedBindingMissingField: (dataNeedId: string, field: string): string =>
    `materialized binding ${dataNeedId} is missing ${field}`,
  materializedBindingMissingEvidenceSha256: (dataNeedId: string): string =>
    `materialized binding ${dataNeedId} must include evidence_sha256`,
  readyCannotContainBlockedBinding:
    "ready_for_code_generation cannot contain a blocked materialization binding",
  // Materialization smoke tests.
  smokeEvidenceOutputAbsent: (prefix: string, collection: "output_contract" | "runtime_records", evidenceOutput: string): string =>
    `${prefix}.evidence_output is absent from ${collection}: ${evidenceOutput}`,
  smokeFailurePolicy: (prefix: string): string =>
    `${prefix}.failure_policy must be block_expensive_execution_and_route_data_intake_validation`,
  // Top-level artifact contract.
  missingTopLevelField: (field: string): string => `missing required top-level field ${field}`,
  invalidArtifactStatus: "status must be ready_for_code_generation or blocked_needs_upstream_repair",
  blockedRequiresBlocker: "blocked_needs_upstream_repair requires at least one blocker",
  authorshipMustBeApi: "dataBindingManifest.authorship must be api",
  programPlanIdMismatch: "dataBindingManifest.program_plan_id must match the active Programming Plan ID",
  sourceDataArtifactIdMismatch: "dataBindingManifest.source_data_artifact_id must match the active data artifact ID",
  // The three upstream_repair_route rules below share one legal shape for a ready
  // handoff: the field PRESENT with an EMPTY string. Each message must state that
  // full shape on its own - a live run showed that "is required" answered with a
  // value and "must not retain" answered with a deletion oscillate forever, since
  // each repair satisfies one rule while re-tripping the other.
  upstreamRepairRouteRequired:
    "codeGenerationHandoff.upstream_repair_route is required (keep the field; use an empty string when status is ready_for_code_generation)",
  blockedRequiresUpstreamRepairRoute:
    "blocked_needs_upstream_repair requires a non-empty codeGenerationHandoff.upstream_repair_route",
  readyMustNotCarryUpstreamRepairRoute:
    "ready_for_code_generation must not carry a non-empty codeGenerationHandoff.upstream_repair_route; keep the field with an empty string",
  topProgramEntryPointRequired:
    "codeGenerationHandoff.required_code_modules must declare top-program.py exactly once as the sole executable entry point",
  mainPyEntryPointForbidden:
    "codeGenerationHandoff.required_code_modules must not declare main.py as a competing executable entry point",
  executionStrategyModeMustBeWholePackageFirst:
    "codeGenerationHandoff.executionStrategy.mode must be whole_package_first",
  executionStrategyReasonRequired: "codeGenerationHandoff.executionStrategy.reason is required",
});

function validateExactCoverage(options: {
  fieldName: string;
  value: unknown;
  expectedIds: string[];
  idField: string;
  allowedStatuses: Set<string>;
  requireReasonStatuses: Set<string>;
  requireRefsStatus?: string;
  artifactAliasToCanonicalId?: Record<string, string>;
}): string[] {
  const issues: string[] = [];
  if (!Array.isArray(options.value)) {
    return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray(options.fieldName)];
  }
  const expected = new Set(options.expectedIds);
  const seen = new Set<string>();
  for (const [index, raw] of options.value.entries()) {
    const entry = asRecord(raw);
    if (!entry) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMustBeObject(options.fieldName, index));
      continue;
    }
    const id = nonEmptyString(entry[options.idField]);
    const status = nonEmptyString(entry.status).toLowerCase();
    const reason = nonEmptyString(entry.reason);
    if (!id) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMissingField(options.fieldName, index, options.idField));
      continue;
    }
    if (seen.has(id)) issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.classifiesMoreThanOnce(options.fieldName, id));
    seen.add(id);
    if (!options.allowedStatuses.has(status)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.coverageEntryInvalidStatus(options.fieldName, id, status));
    }
    if (options.requireReasonStatuses.has(status) && !reason) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.coverageEntryRequiresReason(options.fieldName, id));
    }
    if (
      options.requireRefsStatus === status &&
      (!Array.isArray(entry.handoffRefs) || !entry.handoffRefs.some((ref) => nonEmptyString(ref)))
    ) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.coverageEntryMissingHandoffRefs(options.fieldName, id, status));
    }
    const canonicalId = options.artifactAliasToCanonicalId?.[id];
    // A self-mapping (canonicalId === id) is an identity, not an alias; the id is canonical.
    if (canonicalId && canonicalId !== id) {
      issues.push(
        PROGRAM_DATA_PREPARATION_MESSAGES.coverageTransportAlias(options.fieldName, options.idField, id, canonicalId),
      );
    } else if (!expected.has(id)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.coverageUnknownId(options.fieldName, options.idField, id));
    }
  }
  for (const id of expected) {
    if (!seen.has(id)) issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify(options.fieldName, id));
  }
  return issues;
}

function resolveJsonPointer(root: unknown, pointer: string): { found: boolean; value?: unknown } {
  if (!pointer.startsWith("/") || pointer === "/") return { found: false };
  let current: unknown = root;
  for (const rawSegment of pointer.slice(1).split("/")) {
    const segment = rawSegment.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(current)) {
      if (!/^\d+$/u.test(segment)) return { found: false };
      const index = Number(segment);
      if (index < 0 || index >= current.length) return { found: false };
      current = current[index];
      continue;
    }
    const record = asRecord(current);
    if (!record || !Object.prototype.hasOwnProperty.call(record, segment)) return { found: false };
    current = record[segment];
  }
  return { found: true, value: current };
}

function valueCarriesExactItemId(value: unknown, itemId: string): boolean {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  if (!serialized) return false;
  const escaped = itemId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}([^A-Za-z0-9_.-]|$)`, "u").test(serialized);
}

const BINDING_SELECTOR_PROBE_GROUPS = ["formula_bindings", "numeric_bindings", "semantic_bindings"] as const;
const BINDING_SELECTOR_PROBE_FIELDS = ["row_selector", "value_selector", "selector"] as const;

/**
 * Selector probe. Every `/`-prefixed row/value selector in the binding groups is an
 * executable JSON Pointer contract against the exact bytes of its bound artifact (the same
 * resolver Program Execution staging applies, including its `field[key=value]` filter
 * segments). When the caller preloaded those bytes (`context.sourceTextsById`) the probe
 * runs inside the synchronous validator, so an unresolved pointer costs one
 * completeness-repair round instead of a stage retry. An artifactId the read-entry
 * validator already reports as unknown is not probed again.
 */
export function validateBindingSelectorProbes(
  binding: Record<string, unknown>,
  context: ProgramDataPreparationValidationContext,
): string[] {
  const issues: string[] = [];
  const texts = context.sourceTextsById;
  if (!texts) return issues;
  for (const group of BINDING_SELECTOR_PROBE_GROUPS) {
    const entries = binding[group];
    if (!Array.isArray(entries)) continue;
    for (const [index, raw] of entries.entries()) {
      const entry = asRecord(raw);
      if (!entry) continue;
      const artifactId = nonEmptyString(entry.artifactId);
      if (!artifactId || !context.artifactsById[artifactId]) continue;
      for (const field of BINDING_SELECTOR_PROBE_FIELDS) {
        const selector = nonEmptyString(entry[field]);
        if (!selector.startsWith("/")) continue;
        const scope = `dataBindingManifest.${group}[${index}].${field}`;
        const text = texts[artifactId];
        // Not preloaded (not a JSON-backed current-call artifact): not probed here.
        if (text === undefined) continue;
        if (text === null) {
          issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.bindingSelectorSourceUnreadable(scope, selector, artifactId));
          continue;
        }
        if (!selectWorkflowJsonPointerContent(text, selector)) {
          issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.bindingSelectorDoesNotResolve(scope, selector, artifactId));
        }
      }
    }
  }
  return issues;
}

function validatePlanCoverageBindings(
  artifactJson: Record<string, unknown>,
  context: ProgramDataPreparationValidationContext,
  artifactStatus: string,
): string[] {
  const issues: string[] = [];
  if (!Array.isArray(artifactJson.planCoverageManifest)) return issues;
  const expectedById = new Map(context.planCoverageItems.map((item) => [item.itemId, item]));
  for (const rawEntry of artifactJson.planCoverageManifest) {
    const entry = asRecord(rawEntry);
    const itemId = nonEmptyString(entry?.itemId);
    const expected = expectedById.get(itemId);
    if (!entry || !expected) continue;
    if (nonEmptyString(entry.category) !== expected.category) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageMetadataMismatch(itemId, "category"));
    }
    if (nonEmptyString(entry.sourcePointer) !== expected.sourcePointer) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageMetadataMismatch(itemId, "sourcePointer"));
    }
    const status = nonEmptyString(entry.status).toLowerCase();
    if (artifactStatus === "ready_for_code_generation" && status !== "bound") {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readyPlanCoverageMustBeBound(itemId));
    }
    if (status !== "bound") continue;
    const refs = Array.isArray(entry.handoffRefs)
      ? entry.handoffRefs.map((ref) => nonEmptyString(ref))
      : [];
    for (const ref of refs) {
      if (!ref.startsWith("/") || ref === "/" || ref.startsWith("/planCoverageManifest")) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageHandoffRefInvalid(itemId, ref));
        continue;
      }
      const resolved = resolveJsonPointer(artifactJson, ref);
      if (!resolved.found) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageHandoffRefMissing(itemId, ref));
      } else if (!valueCarriesExactItemId(resolved.value, itemId)) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageHandoffRefDoesNotCarryId(itemId, ref));
      }
    }
  }
  return issues;
}

function isPortableRelativeFilePath(value: string): boolean {
  const normalized = value.replace(/\\/g, "/").trim();
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) return false;
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return false;
  const fileName = segments.at(-1) ?? "";
  return /\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(fileName);
}

function normalizePortablePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function isArtifactStoreLocator(value: string): boolean {
  return /^artifact-store:\/[A-Za-z0-9._-]+$/i.test(value.trim());
}

function validateArtifactReadEntries(
  fieldName: string,
  value: unknown,
  artifactsById: ProgramDataPreparationValidationContext["artifactsById"],
  artifactAliasToCanonicalId: Record<string, string> = {},
): string[] {
  const issues: string[] = [];
  if (!Array.isArray(value)) return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray(fieldName)];
  for (const [index, raw] of value.entries()) {
    const entry = asRecord(raw);
    if (!entry) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMustBeObject(fieldName, index));
      continue;
    }
    const artifactId = nonEmptyString(entry.artifactId);
    const sha256 = nonEmptyString(entry.sha256);
    const portablePath = nonEmptyString(entry.sourcePath) || nonEmptyString(entry.path) || nonEmptyString(entry.source_file);
    if (!artifactId) issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMissingField(fieldName, index, "artifactId"));
    if (!/^[a-f0-9]{64}$/i.test(sha256)) issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntryMissingSha256(fieldName, index));
    const canonicalId = artifactId ? artifactAliasToCanonicalId[artifactId] : undefined;
    const knownArtifact = artifactId ? artifactsById[artifactId] : undefined;
    // A self-mapping (canonicalId === artifactId) is an identity, not an alias; the id is canonical.
    if (canonicalId && canonicalId !== artifactId) {
      issues.push(
        PROGRAM_DATA_PREPARATION_MESSAGES.readEntryTransportAlias(fieldName, index, artifactId, canonicalId),
      );
    } else if (!knownArtifact) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntryUnknownArtifact(fieldName, index, artifactId));
    } else {
      if (sha256 && sha256.toLowerCase() !== knownArtifact.sha256.toLowerCase()) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntrySha256Mismatch(fieldName, index, artifactId, knownArtifact.sha256));
      }
      if (knownArtifact.sourcePath) {
        const knownPath = knownArtifact.sourcePath.trim();
        if (isArtifactStoreLocator(knownPath)) {
          if (!isArtifactStoreLocator(portablePath)) {
            issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntryMissingArtifactStoreLocator(fieldName, index));
          } else if (portablePath.toLowerCase() !== knownPath.toLowerCase()) {
            issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntryArtifactStoreLocatorMismatch(fieldName, index, artifactId));
          }
        } else if (!isPortableRelativeFilePath(portablePath)) {
          issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntryMissingPortablePath(fieldName, index));
        } else if (normalizePortablePath(portablePath).toLowerCase() !== normalizePortablePath(knownPath).toLowerCase()) {
          issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntryPathMismatch(fieldName, index, artifactId));
        }
      } else if (portablePath && !isPortableRelativeFilePath(portablePath)) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readEntryOptionalPathNotPortable(fieldName, index));
      }
    }
  }
  return issues;
}

function validateRuntimeRecords(fieldName: string, value: unknown): string[] {
  const issues: string[] = [];
  if (!Array.isArray(value)) return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray(fieldName)];
  for (const [index, raw] of value.entries()) {
    const entry = asRecord(raw);
    if (!entry) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMustBeObject(fieldName, index));
      continue;
    }
    if (!isPortableRelativeFilePath(nonEmptyString(entry.path))) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.mustBeConcretePortablePath(`${fieldName}[${index}].path`));
    }
    if (!nonEmptyString(entry.purpose)) issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMissingField(fieldName, index, "purpose"));
  }
  return issues;
}

function validateOutputPaths(fieldName: string, value: unknown): string[] {
  if (!Array.isArray(value)) return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray(fieldName)];
  return value.flatMap((entry, index) => {
    const outputPath = nonEmptyString(entry);
    return isPortableRelativeFilePath(outputPath)
      ? []
      : [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeConcretePortablePath(`${fieldName}[${index}]`)];
  });
}

function validateOutputObligations(fieldName: string, value: unknown): string[] {
  const issues: string[] = [];
  if (!Array.isArray(value)) return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray(fieldName)];
  for (const [index, raw] of value.entries()) {
    const entry = asRecord(raw);
    if (!entry) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.obligationEntryShape(fieldName, index));
      continue;
    }
    if (!nonEmptyString(entry.obligation)) issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMissingField(fieldName, index, "obligation"));
    const evidenceOutputs = entry.evidenceOutputs;
    if (!Array.isArray(evidenceOutputs) || !evidenceOutputs.length) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.obligationMissingEvidenceOutputs(fieldName, index));
      continue;
    }
    issues.push(...validateOutputPaths(`${fieldName}[${index}].evidenceOutputs`, evidenceOutputs));
  }
  return issues;
}

const NUMERIC_BINDING_TYPES = new Set(["numeric_scalar", "numeric_table"]);
const SEMANTIC_BINDING_TYPES = new Set([
  "convention",
  "composite_anchor",
  "symbolic_reference",
  "categorical",
]);
const PLAIN_NUMERIC_VALUE = /^[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?$/;

function validateTypedBindingEntries(
  fieldName: string,
  value: unknown,
  allowedTypes: Set<string>,
): string[] {
  const issues: string[] = [];
  if (!Array.isArray(value)) return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray(fieldName)];
  for (const [index, raw] of value.entries()) {
    const entry = asRecord(raw);
    if (!entry) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMustBeObject(fieldName, index));
      continue;
    }
    const bindingType = nonEmptyString(entry.binding_type ?? entry.bindingType).toLowerCase();
    if (!allowedTypes.has(bindingType)) {
      issues.push(
        PROGRAM_DATA_PREPARATION_MESSAGES.invalidBindingType(fieldName, index, allowedTypes),
      );
    }
  }
  return issues;
}

function validateNumericBindingValues(value: unknown): string[] {
  const issues: string[] = [];
  if (!Array.isArray(value)) return issues;
  for (const [index, raw] of value.entries()) {
    const entry = asRecord(raw);
    if (!entry) continue;
    const bindingType = nonEmptyString(entry.binding_type ?? entry.bindingType).toLowerCase();
    if (bindingType !== "numeric_scalar") continue;
    const scalar = entry.value;
    const validNumber = typeof scalar === "number" && Number.isFinite(scalar);
    const validNumericString = typeof scalar === "string" && PLAIN_NUMERIC_VALUE.test(scalar.trim());
    if (!validNumber && !validNumericString) {
      issues.push(
        PROGRAM_DATA_PREPARATION_MESSAGES.numericScalarNotPlainNumber(index),
      );
    }
  }
  return issues;
}

function validateOutputContractConsistency(handoff: Record<string, unknown>): string[] {
  const issues: string[] = [];
  const rawOutputContract = Array.isArray(handoff.output_contract) ? handoff.output_contract : [];
  const outputPaths = rawOutputContract.map((entry) => normalizePortablePath(nonEmptyString(entry)));
  const outputKeys = outputPaths.map((entry) => entry.toLowerCase()).filter(Boolean);
  const outputSet = new Set(outputKeys);
  if (outputSet.size !== outputKeys.length) {
    issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.duplicateOutputContractPaths);
  }

  const rawRuntimeRecords = Array.isArray(handoff.runtime_records) ? handoff.runtime_records : [];
  const runtimeKeys = new Set<string>();
  for (const [index, raw] of rawRuntimeRecords.entries()) {
    const record = asRecord(raw);
    if (!record) continue;
    const recordPath = normalizePortablePath(nonEmptyString(record.path));
    const key = recordPath.toLowerCase();
    if (key && runtimeKeys.has(key)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.runtimeRecordsRepeatPath(recordPath));
    }
    if (key) runtimeKeys.add(key);
    if (key && !outputSet.has(key)) {
      issues.push(
        PROGRAM_DATA_PREPARATION_MESSAGES.runtimeRecordPathAbsentFromOutputContract(index, recordPath),
      );
    }
  }

  const rawObligations = Array.isArray(handoff.output_obligations) ? handoff.output_obligations : [];
  for (const [obligationIndex, raw] of rawObligations.entries()) {
    const obligation = asRecord(raw);
    if (!obligation || !Array.isArray(obligation.evidenceOutputs)) continue;
    for (const [outputIndex, rawPath] of obligation.evidenceOutputs.entries()) {
      const evidencePath = normalizePortablePath(nonEmptyString(rawPath));
      if (evidencePath && !outputSet.has(evidencePath.toLowerCase())) {
        issues.push(
          PROGRAM_DATA_PREPARATION_MESSAGES.obligationEvidenceAbsentFromOutputContract(obligationIndex, outputIndex, evidencePath),
        );
      }
    }
  }
  return issues;
}

function requireArrayFields(record: Record<string, unknown>, prefix: string, fields: string[]): string[] {
  return fields.flatMap((field) => Array.isArray(record[field]) ? [] : [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray(`${prefix}.${field}`)]);
}

function validateMaterializationBindings(
  value: unknown,
  expectedDataNeedIds: string[],
  artifactStatus: string,
): string[] {
  const issues: string[] = [];
  if (!Array.isArray(value)) {
    return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray("dataBindingManifest.materialization_bindings")];
  }
  const expected = new Set(expectedDataNeedIds);
  const seen = new Set<string>();
  let blockedCount = 0;
  for (const [index, raw] of value.entries()) {
    const entry = asRecord(raw);
    if (!entry) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMustBeObject("dataBindingManifest.materialization_bindings", index));
      continue;
    }
    const dataNeedId = nonEmptyString(entry.data_need_id ?? entry.dataNeedId);
    const status = nonEmptyString(entry.status).toLowerCase();
    if (!dataNeedId) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMissingField("dataBindingManifest.materialization_bindings", index, "data_need_id"));
      continue;
    }
    if (seen.has(dataNeedId)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.classifiesMoreThanOnce("dataBindingManifest.materialization_bindings", dataNeedId));
    }
    seen.add(dataNeedId);
    if (!expected.has(dataNeedId)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.unexpectedDataNeedId("dataBindingManifest.materialization_bindings", dataNeedId));
    }
    if (!new Set(["materialized", "blocked"]).has(status)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.materializationInvalidStatus(dataNeedId, status));
      continue;
    }
    if (status === "blocked") {
      blockedCount += 1;
      if (!nonEmptyString(entry.reason) && !nonEmptyString(entry.issue)) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.blockedBindingRequiresReason(dataNeedId));
      }
      continue;
    }
    for (const field of [
      "reader_or_tool",
      "reader_version_or_dependency",
      "object_locator_or_schema",
      "representative_quantity",
      "observed_shape_or_type",
      "units_or_normalization",
      "evidence_artifact",
    ]) {
      if (!nonEmptyString(entry[field])) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.materializedBindingMissingField(dataNeedId, field));
      }
    }
    if (!/^[a-f0-9]{64}$/i.test(nonEmptyString(entry.evidence_sha256))) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.materializedBindingMissingEvidenceSha256(dataNeedId));
    }
  }
  for (const dataNeedId of expected) {
    if (!seen.has(dataNeedId)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify("dataBindingManifest.materialization_bindings", dataNeedId));
    }
  }
  if (artifactStatus === "ready_for_code_generation" && blockedCount > 0) {
    issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.readyCannotContainBlockedBinding);
  }
  return issues;
}

function validateMaterializationSmokeTests(
  value: unknown,
  expectedDataNeedIds: string[],
  handoff: Record<string, unknown>,
  artifactsById: ProgramDataPreparationValidationContext["artifactsById"],
  artifactAliasToCanonicalId: Record<string, string> = {},
): string[] {
  const issues: string[] = [];
  if (!Array.isArray(value)) {
    return [PROGRAM_DATA_PREPARATION_MESSAGES.mustBeArray("codeGenerationHandoff.materialization_smoke_tests")];
  }
  const expected = new Set(expectedDataNeedIds);
  const seen = new Set<string>();
  const outputContract = new Set(
    (Array.isArray(handoff.output_contract) ? handoff.output_contract : [])
      .map((entry) => normalizePortablePath(nonEmptyString(entry)).toLowerCase())
      .filter(Boolean),
  );
  const runtimeRecords = new Set(
    (Array.isArray(handoff.runtime_records) ? handoff.runtime_records : [])
      .map((entry) => asRecord(entry))
      .map((entry) => normalizePortablePath(nonEmptyString(entry?.path)).toLowerCase())
      .filter(Boolean),
  );

  for (const [index, raw] of value.entries()) {
    const entry = asRecord(raw);
    if (!entry) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMustBeObject("codeGenerationHandoff.materialization_smoke_tests", index));
      continue;
    }
    const prefix = `codeGenerationHandoff.materialization_smoke_tests[${index}]`;
    const dataNeedId = nonEmptyString(entry.data_need_id ?? entry.dataNeedId);
    if (!dataNeedId) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMissingField("codeGenerationHandoff.materialization_smoke_tests", index, "data_need_id"));
      continue;
    }
    if (seen.has(dataNeedId)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.classifiesMoreThanOnce("codeGenerationHandoff.materialization_smoke_tests", dataNeedId));
    }
    seen.add(dataNeedId);
    if (!expected.has(dataNeedId)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.unexpectedDataNeedId(prefix, dataNeedId));
    }
    issues.push(...validateArtifactReadEntries(
      prefix,
      [entry],
      artifactsById,
      artifactAliasToCanonicalId,
    ));
    for (const field of [
      "reader_or_tool",
      "reader_version_or_dependency",
      "object_locator_or_schema",
      "expected_shape_or_type",
      "units_or_normalization",
    ]) {
      if (!nonEmptyString(entry[field])) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.entryMissingField("codeGenerationHandoff.materialization_smoke_tests", index, field));
      }
    }
    const evidenceOutput = normalizePortablePath(nonEmptyString(entry.evidence_output));
    if (!isPortableRelativeFilePath(evidenceOutput)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.mustBeConcretePortablePath(`${prefix}.evidence_output`));
    } else {
      const evidenceKey = evidenceOutput.toLowerCase();
      if (!outputContract.has(evidenceKey)) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.smokeEvidenceOutputAbsent(prefix, "output_contract", evidenceOutput));
      }
      if (!runtimeRecords.has(evidenceKey)) {
        issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.smokeEvidenceOutputAbsent(prefix, "runtime_records", evidenceOutput));
      }
    }
    if (
      nonEmptyString(entry.failure_policy) !==
      "block_expensive_execution_and_route_data_intake_validation"
    ) {
      issues.push(
        PROGRAM_DATA_PREPARATION_MESSAGES.smokeFailurePolicy(prefix),
      );
    }
  }
  for (const dataNeedId of expected) {
    if (!seen.has(dataNeedId)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify("codeGenerationHandoff.materialization_smoke_tests", dataNeedId));
    }
  }
  return issues;
}

const PROGRAM_DATA_PREPARATION_ARTIFACT_READ_ENTRY_FIELDS = [
  ["dataBindingManifest", "required_inputs"],
  ["dataBindingManifest", "formula_bindings"],
  ["dataBindingManifest", "numeric_bindings"],
  ["dataBindingManifest", "semantic_bindings"],
  ["codeGenerationHandoff", "must_read"],
  ["codeGenerationHandoff", "may_read"],
  ["codeGenerationHandoff", "materialization_smoke_tests"],
] as const;

/**
 * Engine-injected echo fields for Program Data Preparation (materializeArtifactJson hook).
 * The context is the same one the validator judges against, so every value written here
 * is one the validator would otherwise demand back from the API:
 *
 * - dataBindingManifest.program_plan_id / source_data_artifact_id: the active identities.
 * - planCoverageManifest[]: category and sourcePointer are copied from the plan coverage
 *   index for every itemId the index defines (status, reason, handoffRefs stay authored).
 * - every immutable-artifact read entry (required_inputs, formula/numeric/semantic
 *   bindings, must_read, may_read, materialization_smoke_tests): an AP_ARTIFACT_REFERENCE
 *   alias artifactId is replaced by its canonical id, then sha256 and the portable path are
 *   overwritten from the current catalog for every known artifactId.
 * - codeGenerationHandoff.upstream_repair_route: the empty string a ready handoff must
 *   carry, injected only when the field is absent on a ready_for_code_generation artifact.
 *
 * Unknown artifactIds and every classification, binding, selector, and status value stay
 * exactly as authored (they remain validator defects when wrong); coverageManifest is
 * never prefilled; the hook emits no defect of its own.
 */
export function materializeProgramDataPreparationArtifactJson(
  artifactJson: Record<string, unknown>,
  context: ProgramDataPreparationValidationContext,
): { artifactJson: Record<string, unknown>; issues: string[] } {
  const accepted = structuredClone(artifactJson);
  const aliases = context.artifactAliasToCanonicalId ?? {};

  const binding = asRecord(accepted.dataBindingManifest);
  if (binding) {
    binding.program_plan_id = context.programPlanId;
    binding.source_data_artifact_id = context.sourceDataArtifactId;
  }

  if (Array.isArray(accepted.planCoverageManifest)) {
    const expectedById = new Map(context.planCoverageItems.map((item) => [item.itemId, item]));
    for (const rawEntry of accepted.planCoverageManifest) {
      const entry = asRecord(rawEntry);
      const expected = entry ? expectedById.get(nonEmptyString(entry.itemId)) : undefined;
      if (!entry || !expected) continue;
      entry.category = expected.category;
      entry.sourcePointer = expected.sourcePointer;
    }
  }

  for (const [parentField, field] of PROGRAM_DATA_PREPARATION_ARTIFACT_READ_ENTRY_FIELDS) {
    const parent = asRecord(accepted[parentField]);
    const entries = parent?.[field];
    if (!Array.isArray(entries)) continue;
    for (const rawEntry of entries) {
      const entry = asRecord(rawEntry);
      if (!entry) continue;
      const authoredId = nonEmptyString(entry.artifactId);
      if (!authoredId) continue;
      const canonicalId = aliases[authoredId];
      const artifactId = canonicalId && canonicalId !== authoredId ? canonicalId : authoredId;
      const known = context.artifactsById[artifactId];
      if (!known) continue;
      entry.artifactId = artifactId;
      entry.sha256 = known.sha256;
      if (known.sourcePath) {
        const pathField = (["sourcePath", "path", "source_file"] as const).find((candidate) =>
          Object.prototype.hasOwnProperty.call(entry, candidate)
        ) ?? "sourcePath";
        entry[pathField] = known.sourcePath;
      }
    }
  }

  const handoff = asRecord(accepted.codeGenerationHandoff);
  if (
    handoff &&
    nonEmptyString(accepted.status) === "ready_for_code_generation" &&
    !Object.prototype.hasOwnProperty.call(handoff, "upstream_repair_route")
  ) {
    handoff.upstream_repair_route = "";
  }

  return { artifactJson: accepted, issues: [] };
}

export function validateProgramDataPreparationArtifactJson(
  artifactJson: Record<string, unknown>,
  context: ProgramDataPreparationValidationContext,
): string[] {
  const issues: string[] = [];
  for (const field of [
    "title",
    "summary",
    "status",
    "dataBindingManifest",
    "codeGenerationHandoff",
    "coverageManifest",
    "planCoverageManifest",
    "repairCoverageManifest",
    "conflicts",
    "blockers",
    "revisionNote",
    "warnings",
  ]) {
    if (!Object.prototype.hasOwnProperty.call(artifactJson, field) || artifactJson[field] === null) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.missingTopLevelField(field));
    }
  }
  const status = nonEmptyString(artifactJson.status);
  if (!new Set(["ready_for_code_generation", "blocked_needs_upstream_repair"]).has(status)) {
    issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.invalidArtifactStatus);
  }

  const blockers = artifactJson.blockers;
  if (
    status === "blocked_needs_upstream_repair" &&
    (!Array.isArray(blockers) || blockers.length === 0)
  ) {
    issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.blockedRequiresBlocker);
  }

  // The expected coverage set is the current-call id set with every transport alias
  // resolved to its canonical id (a head-window entry is classified under the Artifact
  // Store id of its complete body), exactly as the prompt's machine-readable index states.
  issues.push(...validateExactCoverage({
    fieldName: "coverageManifest",
    value: artifactJson.coverageManifest,
    expectedIds: [...new Set(
      context.currentCallArtifactIds.map((artifactId) => context.artifactAliasToCanonicalId?.[artifactId] ?? artifactId),
    )],
    idField: "artifactId",
    allowedStatuses: new Set(["read", "considered", "deferred"]),
    requireReasonStatuses: new Set(["deferred"]),
    artifactAliasToCanonicalId: context.artifactAliasToCanonicalId,
  }));
  issues.push(...validateExactCoverage({
    fieldName: "planCoverageManifest",
    value: artifactJson.planCoverageManifest,
    expectedIds: context.planCoverageItems.map((item) => item.itemId),
    idField: "itemId",
    allowedStatuses: new Set(["bound", "deferred", "blocked", "not_applicable"]),
    requireReasonStatuses: new Set(["deferred", "blocked", "not_applicable"]),
    requireRefsStatus: "bound",
  }));
  issues.push(...validatePlanCoverageBindings(artifactJson, context, status));
  issues.push(...validateExactCoverage({
    fieldName: "repairCoverageManifest",
    value: artifactJson.repairCoverageManifest,
    expectedIds: context.repairIssueIds,
    idField: "issueId",
    allowedStatuses: new Set(["bound_for_downstream", "carried_unresolved", "not_applicable"]),
    requireReasonStatuses: new Set(["carried_unresolved", "not_applicable"]),
    requireRefsStatus: "bound_for_downstream",
  }));

  const binding = asRecord(artifactJson.dataBindingManifest);
  if (!binding) {
    issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.mustBeObject("dataBindingManifest"));
  } else {
    if (nonEmptyString(binding.authorship).toLowerCase() !== "api") {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.authorshipMustBeApi);
    }
    if (nonEmptyString(binding.program_plan_id) !== context.programPlanId) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.programPlanIdMismatch);
    }
    if (nonEmptyString(binding.source_data_artifact_id) !== context.sourceDataArtifactId) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.sourceDataArtifactIdMismatch);
    }
    issues.push(...requireArrayFields(binding, "dataBindingManifest", [
      "required_inputs",
      "formula_bindings",
      "numeric_bindings",
      "semantic_bindings",
      "materialization_bindings",
      "context_only_inputs",
      "blocking_or_optional_items",
    ]));
    for (const field of ["required_inputs", "formula_bindings", "numeric_bindings", "semantic_bindings"]) {
      issues.push(...validateArtifactReadEntries(
        `dataBindingManifest.${field}`,
        binding[field],
        context.artifactsById,
        context.artifactAliasToCanonicalId,
      ));
    }
    issues.push(...validateBindingSelectorProbes(binding, context));
    issues.push(...validateTypedBindingEntries(
      "dataBindingManifest.numeric_bindings",
      binding.numeric_bindings,
      NUMERIC_BINDING_TYPES,
    ));
    issues.push(...validateNumericBindingValues(binding.numeric_bindings));
    issues.push(...validateTypedBindingEntries(
      "dataBindingManifest.semantic_bindings",
      binding.semantic_bindings,
      SEMANTIC_BINDING_TYPES,
    ));
    issues.push(...validateMaterializationBindings(
      binding.materialization_bindings,
      context.requiredMaterializationDataNeedIds,
      status,
    ));
  }

  const handoff = asRecord(artifactJson.codeGenerationHandoff);
  if (!handoff) {
    issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.mustBeObject("codeGenerationHandoff"));
    return issues;
  }
  const requiredArrayFields = [
    "must_read",
    "may_read",
    "do_not_treat_as_science",
    "required_code_modules",
    "output_contract",
    "output_obligations",
    "runtime_records",
    "materialization_smoke_tests",
    "concise_notes",
  ];
  issues.push(...requireArrayFields(handoff, "codeGenerationHandoff", requiredArrayFields));
  // The anti-oscillation wording contract for the three upstream_repair_route
  // messages below is documented on PROGRAM_DATA_PREPARATION_MESSAGES.
  if (!Object.prototype.hasOwnProperty.call(handoff, "upstream_repair_route")) {
    issues.push(
      PROGRAM_DATA_PREPARATION_MESSAGES.upstreamRepairRouteRequired,
    );
  }
  const upstreamRepairRoute = nonEmptyString(handoff.upstream_repair_route);
  if (status === "blocked_needs_upstream_repair" && !upstreamRepairRoute) {
    issues.push(
      PROGRAM_DATA_PREPARATION_MESSAGES.blockedRequiresUpstreamRepairRoute,
    );
  }
  if (status === "ready_for_code_generation" && upstreamRepairRoute) {
    issues.push(
      PROGRAM_DATA_PREPARATION_MESSAGES.readyMustNotCarryUpstreamRepairRoute,
    );
  }

  for (const field of ["must_read", "may_read"]) {
    issues.push(...validateArtifactReadEntries(
      `codeGenerationHandoff.${field}`,
      handoff[field],
      context.artifactsById,
      context.artifactAliasToCanonicalId,
    ));
  }
  issues.push(...validateOutputPaths(
    "codeGenerationHandoff.output_contract",
    handoff.output_contract,
  ));
  issues.push(...validateRuntimeRecords(
    "codeGenerationHandoff.runtime_records",
    handoff.runtime_records,
  ));
  issues.push(...validateOutputObligations(
    "codeGenerationHandoff.output_obligations",
    handoff.output_obligations,
  ));
  issues.push(...validateOutputContractConsistency(handoff));
  issues.push(...validateMaterializationSmokeTests(
    handoff.materialization_smoke_tests,
    context.requiredMaterializationDataNeedIds,
    handoff,
    context.artifactsById,
    context.artifactAliasToCanonicalId,
  ));
  const requiredCodeModulePaths = Array.isArray(handoff.required_code_modules)
    ? handoff.required_code_modules
        .map(readRequiredCodeModulePath)
        .filter(Boolean)
    : [];
  const requiredCodeModuleBasenames = requiredCodeModulePaths.map((modulePath) =>
    modulePath.split("/").at(-1)?.toLowerCase() ?? ""
  );
  if (requiredCodeModuleBasenames.filter((modulePath) => modulePath === "top-program.py").length !== 1) {
    issues.push(
      PROGRAM_DATA_PREPARATION_MESSAGES.topProgramEntryPointRequired,
    );
  }
  if (requiredCodeModuleBasenames.includes("main.py")) {
    issues.push(
      PROGRAM_DATA_PREPARATION_MESSAGES.mainPyEntryPointForbidden,
    );
  }

  const executionStrategy = asRecord(handoff.executionStrategy);
  if (!executionStrategy) {
    issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.mustBeObject("codeGenerationHandoff.executionStrategy"));
  } else {
    const mode = nonEmptyString(executionStrategy.mode);
    if (mode !== "whole_package_first") {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.executionStrategyModeMustBeWholePackageFirst);
    }
    if (!nonEmptyString(executionStrategy.reason)) {
      issues.push(PROGRAM_DATA_PREPARATION_MESSAGES.executionStrategyReasonRequired);
    }
  }
  return issues;
}
