import { createHash } from "node:crypto";
import type { ResearchRepairPacket, ResearchRepairReceipt } from "../types.js";
import { parseWorkflowArtifactMarkers } from "./workflowPromptInput.js";
import { deriveMechanicalTextId } from "./workflow/text.js";

export const PROGRAM_PLANNING_HANDOFF_REQUIRED_FIELDS = [
  "selectedTarget",
  "claimEvidenceBoundary",
  "executableEquations",
  "derivationHandoff",
  "calculationNeed",
  "executionBindings",
  "dataReadiness",
  "inputFileRoles",
  "correctionLedger",
  "conflicts",
  "blockers",
  "programPlanningRequirements",
  "expectedOutputs",
  "validationGates",
  "repairRoutes",
  "coverageManifest",
] as const;

export interface ProgramPlanningRepairLineage {
  repairId: string;
  packetSha256: string;
  sourceGateId: string;
  targetRoute: string;
  targetStage: string;
  attempt: number;
  packetStatusAtCreation: ResearchRepairPacket["status"];
  receiptRepairId: string | null;
  receiptReviewedPacketSha256: string | null;
}

export interface ProgramPlanningRepairContextIdentity {
  schemaVersion: "autophysicist-program-planning-repair-context-v2";
  sessionId: string;
  authorityFingerprint: string;
  repairLineage: ProgramPlanningRepairLineage;
}

export interface ProgramPlanningHandoffInputArtifactRequirement {
  artifactId: string;
  sha256?: string;
  sourcePath?: string;
  required: boolean;
  missing: boolean;
  artifactJson?: Record<string, unknown>;
  sourceLineRanges: ProgramPlanningHandoffSourceLineRange[];
}

export interface ProgramPlanningHandoffSourceLineRange {
  path: string;
  startLine: number;
  endLine: number;
}

export interface ProgramPlanningHandoffCalculationNeedAuthority {
  artifactId: string;
  sha256: string;
  artifactJson: Record<string, unknown>;
}

/**
 * Mechanical expectations derived from the exact artifacts registered for the
 * current Program Planning Handoff call.  The context contains no scientific
 * inference: it only records byte identities and the structure already present
 * in the authoritative Calculation-Need artifact.
 */
export interface ProgramPlanningHandoffValidationContext {
  calculationNeedAuthority?: ProgramPlanningHandoffCalculationNeedAuthority;
  derivationExecutionAuthority?: ProgramPlanningHandoffCalculationNeedAuthority;
  expectedCurrentRunDisposition?: string;
  inputArtifacts: ProgramPlanningHandoffInputArtifactRequirement[];
  requiredMissingArtifactIds: string[];
  expectedMaterializationRefs: string[];
  requiredCalculationIds: string[];
  contextIssues: string[];
}

const NUMERICAL_SPECIFICATION_BASE_FIELDS = [
  "equations",
  "dimensionlessVariables",
  "boundaryInitialConditions",
  "branchParameterizations",
  "eventConditions",
  "convergenceRequirements",
  "outputContracts",
] as const;

const CALCULATION_NEED_EXACT_SCIENTIFIC_FIELDS = [
  "status",
  "summary",
  "requiredCalculations",
  "prohibitedCalculations",
  "requiredInputs",
  "expectedOutputs",
  "readinessChecks",
  "scopeReconciliation",
  "repairRoute",
  "nextStageRecommendation",
] as const;

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function readNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function preservesAuthoritativeValue(actual: unknown, expected: unknown): boolean {
  if (typeof expected === "string") {
    return typeof actual === "string" && actual === expected;
  }
  if (Array.isArray(expected)) {
    return Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((entry, index) => preservesAuthoritativeValue(actual[index], entry));
  }
  const expectedRecord = asRecord(expected);
  if (expectedRecord) {
    const actualRecord = asRecord(actual);
    return Boolean(
      actualRecord &&
      Object.keys(actualRecord).length === Object.keys(expectedRecord).length &&
      Object.keys(expectedRecord).every((key) =>
        Object.prototype.hasOwnProperty.call(actualRecord, key) &&
        preservesAuthoritativeValue(actualRecord[key], expectedRecord[key])
      ),
    );
  }
  return Object.is(actual, expected);
}

function unwrapArtifactRecord(value: unknown): Record<string, unknown> | undefined {
  const record = asRecord(value);
  if (!record) {
    return undefined;
  }
  for (const key of ["artifactJson", "artifact", "contract"]) {
    const nested = asRecord(record[key]);
    if (nested) {
      return nested;
    }
  }
  return record;
}

function parseArtifactRecord(content: string): Record<string, unknown> | undefined {
  try {
    return unwrapArtifactRecord(JSON.parse(content));
  } catch {
    return undefined;
  }
}

function isDerivationExecutionAuthority(record: Record<string, unknown>): boolean {
  return Array.isArray(record.equations) &&
    Array.isArray(record.symbolTable) &&
    Array.isArray(record.sourceDependencyClosure) &&
    Array.isArray(record.sourceRegressionManifest) &&
    Array.isArray(record.coverageManifest);
}

function resolveJsonPointer(root: unknown, pointer: string): { found: boolean; value?: unknown } {
  if (pointer === "") return { found: true, value: root };
  if (!pointer.startsWith("/")) {
    return { found: false };
  }
  let value = root;
  for (const rawSegment of pointer.slice(1).split("/")) {
    if (/~(?![01])/u.test(rawSegment)) return { found: false };
    const segment = rawSegment.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(value)) {
      if (!/^(?:0|[1-9]\d*)$/.test(segment) || Number(segment) >= value.length) return { found: false };
      value = value[Number(segment)];
      continue;
    }
    const record = asRecord(value);
    if (!record || !Object.prototype.hasOwnProperty.call(record, segment)) return { found: false };
    value = record[segment];
  }
  return { found: true, value };
}

type ParsedProgramPlanningSourceLocator =
  | { kind: "json_pointer"; pointer: string }
  | { kind: "source_lines"; path: string; startLine: number; endLine: number };

function normalizeSourceLocatorPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function parseProgramPlanningSourceLocator(
  locator: string,
): ParsedProgramPlanningSourceLocator | undefined {
  if (locator.startsWith("/")) {
    if (locator.split("/").some((segment) => /~(?![01])/u.test(segment))) return undefined;
    return { kind: "json_pointer", pointer: locator };
  }
  const sourceBundleRange = /^(document_[0-9]+) path=("(?:[^"\\]|\\.)*"|\S+\.(?:tex|ltx)) lines=([1-9]\d*)-([1-9]\d*)$/i.exec(
    locator,
  );
  if (sourceBundleRange) {
    let sourcePath = sourceBundleRange[2];
    if (sourcePath.startsWith('"')) {
      try {
        sourcePath = JSON.parse(sourcePath) as string;
      } catch {
        return undefined;
      }
    }
    const startLine = Number(sourceBundleRange[3]);
    const endLine = Number(sourceBundleRange[4]);
    if (!/\.(?:tex|ltx)$/i.test(sourcePath) || startLine > endLine) return undefined;
    return {
      kind: "source_lines",
      path: `${sourceBundleRange[1].toLowerCase()}/${normalizeSourceLocatorPath(sourcePath)}`,
      startLine,
      endLine,
    };
  }
  const lineRange = /^(?:"([^"\r\n]+\.(?:tex|ltx))"|([^\r\n]+\.(?:tex|ltx))) lines ([1-9]\d*)-([1-9]\d*)$/i.exec(
    locator,
  );
  if (!lineRange) return undefined;
  const startLine = Number(lineRange[3]);
  const endLine = Number(lineRange[4]);
  if (startLine > endLine) return undefined;
  return {
    kind: "source_lines",
    path: normalizeSourceLocatorPath(lineRange[1] || lineRange[2]),
    startLine,
    endLine,
  };
}

function deriveSourceLineRanges(
  content: string,
  sourcePath?: string,
): ProgramPlanningHandoffSourceLineRange[] {
  const ranges: ProgramPlanningHandoffSourceLineRange[] = [];
  let currentDocumentId = "";
  for (const line of content.split(/\r?\n/u)) {
    const documentMatch = /^GLOBAL SOURCE CHUNK ID: (document_[0-9]+)_source_chunk_/u.exec(line);
    if (documentMatch) {
      currentDocumentId = documentMatch[1];
      continue;
    }
    const match = /^BEGIN SOURCE FILE PART path=("(?:[^"\\]|\\.)*"|\S+) lines=([1-9]\d*)-([1-9]\d*)\b/u.exec(
      line,
    );
    if (!match) continue;
    let sourceFilePath = match[1];
    if (sourceFilePath.startsWith('"')) {
      try {
        sourceFilePath = JSON.parse(sourceFilePath) as string;
      } catch {
        continue;
      }
    }
    const startLine = Number(match[2]);
    const endLine = Number(match[3]);
    if (!sourceFilePath || startLine > endLine) continue;
    const normalizedPath = normalizeSourceLocatorPath(sourceFilePath);
    ranges.push({
      path: currentDocumentId ? `${currentDocumentId}/${normalizedPath}` : normalizedPath,
      startLine,
      endLine,
    });
  }
  if (!ranges.length && sourcePath && /\.(?:tex|ltx)$/i.test(sourcePath)) {
    const lineCount = content.length ? content.split(/\r?\n/u).length : 0;
    if (lineCount) {
      ranges.push({
        path: normalizeSourceLocatorPath(sourcePath),
        startLine: 1,
        endLine: lineCount,
      });
    }
  }
  return ranges;
}

function sourceLineRangeExists(
  ranges: ProgramPlanningHandoffSourceLineRange[],
  locator: Extract<ParsedProgramPlanningSourceLocator, { kind: "source_lines" }>,
): boolean {
  const exactPaths = new Set(ranges.map((entry) => normalizeSourceLocatorPath(entry.path)));
  let selectedPath = locator.path;
  if (!exactPaths.has(selectedPath) && !selectedPath.includes("/")) {
    const basenameMatches = [...exactPaths].filter((candidate) =>
      candidate.slice(candidate.lastIndexOf("/") + 1) === selectedPath
    );
    if (basenameMatches.length !== 1) return false;
    selectedPath = basenameMatches[0];
  }
  const matching = ranges
    .filter((entry) => normalizeSourceLocatorPath(entry.path) === selectedPath)
    .sort((left, right) => left.startLine - right.startLine || left.endLine - right.endLine);
  let coveredThrough = locator.startLine - 1;
  for (const range of matching) {
    if (range.endLine < locator.startLine || range.startLine > coveredThrough + 1) continue;
    coveredThrough = Math.max(coveredThrough, range.endLine);
    if (coveredThrough >= locator.endLine) return true;
  }
  return false;
}

function resolvesProgramPlanningSourceLocator(
  artifact: ProgramPlanningHandoffInputArtifactRequirement,
  locator: ParsedProgramPlanningSourceLocator,
): boolean {
  if (locator.kind === "json_pointer") {
    return Boolean(artifact.artifactJson && resolveJsonPointer(artifact.artifactJson, locator.pointer).found);
  }
  return sourceLineRangeExists(artifact.sourceLineRanges, locator);
}

function calculationNeedAuthorityScore(record: Record<string, unknown>): number {
  let score = 0;
  if (readNonEmptyString(record.status)) score += 1;
  if (Array.isArray(record.requiredCalculations)) score += 3;
  if (Array.isArray(record.prohibitedCalculations)) score += 1;
  if (Array.isArray(record.requiredInputs)) score += 3;
  if (Array.isArray(record.assumptionClasses)) score += 2;
  if (asRecord(record.numericalSpecification)) score += 4;
  if (readNonEmptyString(record.repairRoute)) score += 1;
  return score;
}

function escapeJsonPointerSegment(value: string): string {
  return value.replace(/~/g, "~0").replace(/\//g, "~1");
}

function deriveExpectedMaterializationRefs(
  calculationNeed: Record<string, unknown>,
): string[] {
  const refs: string[] = [];
  const requiredInputs = calculationNeed.requiredInputs;
  if (Array.isArray(requiredInputs)) {
    requiredInputs.forEach((_entry, index) => refs.push(`/requiredInputs/${index}`));
  }
  const numericalSpecification = asRecord(calculationNeed.numericalSpecification);
  if (numericalSpecification) {
    const collectArrayItems = (value: unknown, pointer: string): void => {
      if (Array.isArray(value)) {
        value.forEach((entry, index) => {
          const itemPointer = `${pointer}/${index}`;
          refs.push(itemPointer);
          collectArrayItems(entry, itemPointer);
        });
        return;
      }
      const record = asRecord(value);
      if (!record) return;
      for (const [key, nested] of Object.entries(record)) {
        collectArrayItems(nested, `${pointer}/${escapeJsonPointerSegment(key)}`);
      }
    };
    for (const [key, value] of Object.entries(numericalSpecification)) {
      collectArrayItems(value, `/numericalSpecification/${escapeJsonPointerSegment(key)}`);
    }
  }
  return refs;
}

function deriveRequiredCalculationIds(
  calculationNeed: Record<string, unknown>,
  sourceRoot = "/calculationNeed/requiredCalculations",
): string[] {
  if (!Array.isArray(calculationNeed.requiredCalculations)) {
    return [];
  }
  const ids = new Set<string>();
  for (const [index, entry] of calculationNeed.requiredCalculations.entries()) {
    if (typeof entry === "string") {
      ids.add(deriveMechanicalTextId(entry, `${sourceRoot}/${index}`));
      continue;
    }
    const record = asRecord(entry);
    const id = readNonEmptyString(record?.id);
    if (id) ids.add(id);
    else ids.add(`${sourceRoot}/${index}`);
  }
  return [...ids];
}

/**
 * Derive validator expectations directly from the immutable current-call
 * artifact pack.  This avoids project-specific equation or parameter names and
 * makes future Calculation-Need schema extensions automatically load-bearing.
 */
export function buildProgramPlanningHandoffValidationContext(
  currentCallPrompt: string,
  options?: { expectedCurrentRunDisposition?: string },
): ProgramPlanningHandoffValidationContext {
  const markers = parseWorkflowArtifactMarkers(currentCallPrompt)
    .filter((marker) => marker.artifactClass === "canonical");
  const inputArtifacts: ProgramPlanningHandoffInputArtifactRequirement[] = markers.map((marker) => ({
    artifactId: marker.id,
    sha256: marker.sha256,
    sourcePath: marker.sourcePath,
    required: marker.required,
    missing: false,
    artifactJson: parseArtifactRecord(marker.content),
    sourceLineRanges: deriveSourceLineRanges(marker.content, marker.sourcePath),
  }));
  const requiredMissingArtifactIds: string[] = [];
  const missingPattern = /\[\[AP_ARTIFACT_MISSING\s+id=([^\s\]]+)\s+required=true\s+artifact_class=canonical\b[^\]]*\]\]/g;
  for (const match of currentCallPrompt.matchAll(missingPattern)) {
    const artifactId = readNonEmptyString(match[1]);
    if (!artifactId) continue;
    requiredMissingArtifactIds.push(artifactId);
    inputArtifacts.push({ artifactId, required: true, missing: true, sourceLineRanges: [] });
  }

  const candidates = markers
    .map((marker) => ({ marker, artifactJson: parseArtifactRecord(marker.content) }))
    .filter((entry): entry is {
      marker: (typeof markers)[number];
      artifactJson: Record<string, unknown>;
    } => Boolean(entry.artifactJson))
    .map((entry) => ({ ...entry, score: calculationNeedAuthorityScore(entry.artifactJson) }))
    .filter((entry) =>
      entry.score >= 10 ||
      entry.marker.id.startsWith("program-planning-calculation-need-")
    )
    .sort((left, right) => {
      const leftPreferred = left.marker.id.startsWith("program-planning-calculation-need-") ? 1 : 0;
      const rightPreferred = right.marker.id.startsWith("program-planning-calculation-need-") ? 1 : 0;
      return rightPreferred - leftPreferred || right.score - left.score;
    });

  const contextIssues: string[] = [];
  const declaredCalculationAuthorities = markers.filter((marker) =>
    marker.id.startsWith("program-planning-calculation-need-")
  );
  if (declaredCalculationAuthorities.length > 1) {
    contextIssues.push("current-call artifact pack contains multiple exact Calculation-Need authority IDs");
  } else if (
    declaredCalculationAuthorities.length === 1 &&
    !candidates.some((entry) => entry.marker.id === declaredCalculationAuthorities[0].id)
  ) {
    contextIssues.push(
      `exact Calculation-Need authority ${declaredCalculationAuthorities[0].id} is not a valid readable authority object`,
    );
  }
  const best = candidates[0];
  if (!best) {
    contextIssues.push(
      "current-call artifact pack does not contain an identifiable Calculation-Need authority",
    );
  } else if (
    candidates[1]?.score === best.score &&
    candidates[1].marker.id.startsWith("program-planning-calculation-need-") ===
      best.marker.id.startsWith("program-planning-calculation-need-")
  ) {
    contextIssues.push(
      `current-call artifact pack contains ambiguous Calculation-Need authorities ${best.marker.id} and ${candidates[1].marker.id}`,
    );
  }
  const calculationNeedAuthority = best
    ? {
        artifactId: best.marker.id,
        sha256: best.marker.sha256,
        artifactJson: best.artifactJson,
      }
    : undefined;
  const derivationCandidates = markers
    .map((marker) => ({ marker, artifactJson: parseArtifactRecord(marker.content) }))
    .filter((entry): entry is { marker: (typeof markers)[number]; artifactJson: Record<string, unknown> } =>
      Boolean(entry.artifactJson && isDerivationExecutionAuthority(entry.artifactJson))
    )
    .sort((left, right) => {
      const leftPreferred = left.marker.id.startsWith("program-planning-derivation-execution-") ? 1 : 0;
      const rightPreferred = right.marker.id.startsWith("program-planning-derivation-execution-") ? 1 : 0;
      return rightPreferred - leftPreferred;
    });
  const declaredDerivationAuthorities = markers.filter((marker) =>
    marker.id.startsWith("program-planning-derivation-execution-")
  );
  if (declaredDerivationAuthorities.length > 1) {
    contextIssues.push("current-call artifact pack contains multiple exact Derivation Execution authority IDs");
  } else if (
    declaredDerivationAuthorities.length === 1 &&
    !derivationCandidates.some((entry) => entry.marker.id === declaredDerivationAuthorities[0].id)
  ) {
    contextIssues.push(
      `exact Derivation Execution authority ${declaredDerivationAuthorities[0].id} is not a valid complete Execution object`,
    );
  }
  const derivationBest = derivationCandidates[0];
  if (
    derivationCandidates.length > 1 &&
    derivationCandidates[1].marker.id.startsWith("program-planning-derivation-execution-") ===
      derivationBest?.marker.id.startsWith("program-planning-derivation-execution-")
  ) {
    contextIssues.push("current-call artifact pack contains ambiguous Derivation Execution authorities");
  }
  const derivationExecutionAuthority = derivationBest ? {
    artifactId: derivationBest.marker.id,
    sha256: derivationBest.marker.sha256,
    artifactJson: derivationBest.artifactJson,
  } : undefined;
  if (best && !best.marker.required) {
    contextIssues.push(`Calculation-Need authority ${best.marker.id} is not registered as required`);
  }
  if (!derivationExecutionAuthority) {
    contextIssues.push(
      "current-call artifact pack does not contain an identifiable Derivation Execution authority",
    );
  } else if (!derivationBest?.marker.required) {
    contextIssues.push(
      `Derivation Execution authority ${derivationBest?.marker.id} is not registered as required`,
    );
  }

  return {
    calculationNeedAuthority,
    derivationExecutionAuthority,
    expectedCurrentRunDisposition: readNonEmptyString(options?.expectedCurrentRunDisposition),
    inputArtifacts,
    requiredMissingArtifactIds: [...new Set(requiredMissingArtifactIds)],
    expectedMaterializationRefs: calculationNeedAuthority
      ? deriveExpectedMaterializationRefs(calculationNeedAuthority.artifactJson)
      : [],
    requiredCalculationIds: calculationNeedAuthority
      ? deriveRequiredCalculationIds(calculationNeedAuthority.artifactJson)
      : [],
    contextIssues,
  };
}

export function computeProgramPlanningAuthorityFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

export function buildProgramPlanningRepairLineage(
  packet: ResearchRepairPacket,
  receipt?: ResearchRepairReceipt,
): ProgramPlanningRepairLineage {
  const matchingReceipt = receipt?.repairId === packet.repairId ? receipt : undefined;
  return {
    repairId: packet.repairId,
    packetSha256: packet.packetSha256,
    sourceGateId: packet.sourceGateId,
    targetRoute: packet.targetRoute,
    targetStage: packet.targetStage,
    attempt: packet.attempt,
    packetStatusAtCreation: packet.status,
    receiptRepairId: matchingReceipt?.repairId ?? null,
    receiptReviewedPacketSha256: matchingReceipt?.reviewedPacketSha256 ?? null,
  };
}

export function isCurrentProgramPlanningRepairContext(input: {
  context: Record<string, unknown> | undefined;
  sessionId: string;
  authorityFingerprint: string;
  packet: ResearchRepairPacket | undefined;
  receipt: ResearchRepairReceipt | undefined;
  packetTargetsProgramPlanning: boolean;
}): boolean {
  const { context, packet, receipt } = input;
  if (
    !context ||
    !packet ||
    !input.packetTargetsProgramPlanning ||
    packet.status === "closed" ||
    packet.status === "superseded"
  ) {
    return false;
  }
  if (context.schemaVersion !== "autophysicist-program-planning-repair-context-v2") {
    return false;
  }
  if (
    readNonEmptyString(context.sessionId) !== input.sessionId ||
    readNonEmptyString(context.authorityFingerprint) !== input.authorityFingerprint
  ) {
    return false;
  }

  const lineage = asRecord(context.repairLineage);
  if (
    !lineage ||
    readNonEmptyString(lineage.repairId) !== packet.repairId ||
    readNonEmptyString(lineage.packetSha256) !== packet.packetSha256 ||
    readNonEmptyString(lineage.sourceGateId) !== packet.sourceGateId ||
    readNonEmptyString(lineage.targetRoute) !== packet.targetRoute ||
    readNonEmptyString(lineage.targetStage) !== packet.targetStage ||
    Number(lineage.attempt) !== packet.attempt
  ) {
    return false;
  }

  const contextReceiptId = readNonEmptyString(lineage.receiptRepairId);
  const contextReceiptPacketSha = readNonEmptyString(lineage.receiptReviewedPacketSha256);
  if (
    contextReceiptId &&
    (contextReceiptId !== packet.repairId || contextReceiptPacketSha !== packet.packetSha256)
  ) {
    return false;
  }

  if (packet.status === "receipt_recorded") {
    return Boolean(
      receipt &&
      receipt.repairId === packet.repairId &&
      receipt.reviewedPacketSha256 === packet.packetSha256,
    );
  }
  return !receipt || (
    receipt.repairId === packet.repairId &&
    receipt.reviewedPacketSha256 === packet.packetSha256
  );
}

// P0 refactor: every validation defect emitted by the Program Planning Handoff
// validator below is worded here, in ONE frozen template set, so tests (and
// any operator tooling that matches on these defects) anchor on the constant
// rather than restating implementation text. Sentence shapes shared by several
// checks (e.g. "<fieldName>[<index>].<field> must be non-empty") intentionally
// use a single template so the emitting sites can never drift apart; indexed
// field-path prefixes (e.g. "repairRoutes[0].routeId") are composed from the
// fieldName/index/field template parameters.
export const PROGRAM_PLANNING_HANDOFF_MESSAGES = Object.freeze({
  // Shapes shared across sections.
  mustBeArray: (fieldName: string): string => `${fieldName} must be an array`,
  mustBeObject: (fieldName: string): string => `${fieldName} must be an object`,
  entryMustBeObject: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must be an object`,
  entryMustBeNonEmpty: (fieldName: string, index: number): string =>
    `${fieldName}[${index}] must be non-empty`,
  entryFieldMustBeNonEmpty: (fieldName: string, index: number, field: string): string =>
    `${fieldName}[${index}].${field} must be non-empty`,
  // Emitted in addition to entryFieldMustBeNonEmpty when a string-only field
  // carries a structured value, so the author learns the shape rule rather than
  // re-sending a "non-empty" array.
  entryFieldMustBePlainString: (fieldName: string, index: number, field: string): string =>
    `${fieldName}[${index}].${field} must be a plain string, not an array or object`,
  entryFieldMustBeBoolean: (fieldName: string, index: number, field: string): string =>
    `${fieldName}[${index}].${field} must be boolean`,
  entryFieldMustBeNonEmptyArray: (fieldName: string, index: number, field: string): string =>
    `${fieldName}[${index}].${field} must be a non-empty array`,
  containsDuplicate: (fieldName: string, idField: string, id: string): string =>
    `${fieldName} contains duplicate ${idField} ${id}`,
  repairRouteIdNotDedicated: (fieldName: string, index: number, repairRouteId: string): string =>
    `${fieldName}[${index}].repairRouteId ${repairRouteId} does not reference a dedicated repair route`,
  missingDespiteUpstream: (fieldPath: string): string =>
    `${fieldPath} is missing despite its presence upstream`,
  // Top-level artifact contract.
  missingTopLevelField: (field: string): string => `missing required top-level field ${field}`,
  emptyTopLevelField: (field: string): string => `required top-level field ${field} is empty`,
  // calculationNeed status and bounded-calculation blocks.
  calculationNeedStatusMustBeNonEmpty: "calculationNeed.status must be a non-empty string",
  calculationNeedStatusInvalid: (status: string): string =>
    `calculationNeed.status has invalid value ${status}`,
  assumptionClassesMustPreserveArray:
    "calculationNeed.assumptionClasses must preserve the Calculation-Need array when calculation is required",
  assumptionsMustBeNonEmptyStrings: (index: number): string =>
    `calculationNeed.assumptionClasses[${index}].assumptions must be an array of non-empty strings`,
  numericalSpecificationMustPreserveObject:
    "calculationNeed.numericalSpecification must preserve the Calculation-Need object when calculation is required",
  numericalSpecificationFieldMustBeStringArray: (field: string): string =>
    `calculationNeed.numericalSpecification.${field} must be an array of strings`,
  // inputFileRoles.
  inputFileRoleSha256MustBeExact: (index: number): string =>
    `inputFileRoles[${index}].sha256 must be an exact 64-character SHA-256`,
  // repairRoutes / validationGates.
  repairRoutesMustContainRoute: "repairRoutes must contain at least one dedicated route",
  validationGatesMustContainGate: "validationGates must contain at least one explicit gate",
  failureRouteAmbiguous: (index: number): string =>
    `validationGates[${index}].failureRoute is ambiguous; use one dedicated repairRouteId`,
  failureRouteMustMatchRepairRoute: (index: number, repairRouteId: string): string =>
    `validationGates[${index}].failureRoute must exactly match the route selected by repairRouteId ${repairRouteId}`,
  // conflicts.
  conflictMissingLaterAuthority: (index: number, kind: "artifact" | "locator"): string =>
    `conflicts[${index}] must identify at least one later authority ${kind}`,
  // calculationNeed.executionMaterializations.
  executionMaterializationsRequired:
    "calculationNeed.executionMaterializations must bind authoritative inputs and numerical requirements to executable targets",
  materializationSourceSha256MustBeExact: (index: number, sourceIndex: number): string =>
    `calculationNeed.executionMaterializations[${index}].sourceArtifacts[${sourceIndex}].sha256 must be exact`,
  materializationCitesUnknownArtifact: (index: number, artifactId: string): string =>
    `calculationNeed.executionMaterializations[${index}] cites ${artifactId} without an inputFileRoles entry`,
  materializationCitesMismatchedSha256: (index: number, artifactId: string): string =>
    `calculationNeed.executionMaterializations[${index}] cites a SHA-256 for ${artifactId} that differs from inputFileRoles`,
  materializationLocatorInvalid: (index: number, sourceIndex: number): string =>
    `calculationNeed.executionMaterializations[${index}].sourceArtifacts[${sourceIndex}].sourceLocator must be one JSON Pointer or an explicit TeX line range`,
  materializationPointerMissing: (index: number, sourceIndex: number, artifactId: string): string =>
    `calculationNeed.executionMaterializations[${index}].sourceArtifacts[${sourceIndex}].sourceLocator does not resolve in ${artifactId}`,
  executionBindingsRequired:
    "executionBindings must contain the API-authored CALC-MAT-OUT grouping when calculation is required",
  executionBindingsMustBeEmpty: (status: string): string =>
    `executionBindings must be empty when calculationNeed.status is ${status || "not bounded_calculation_required"}`,
  executionBindingUnknownId: (
    index: number,
    field: "calculationIds" | "materializationIds" | "outputIds",
    id: string,
  ): string => `executionBindings[${index}].${field} contains unknown id ${id}`,
  executionBindingMissingId: (
    field: "calculationIds" | "materializationIds" | "outputIds",
    id: string,
  ): string => `executionBindings does not bind required ${field} member ${id}`,
  conflictAuthorityUnknown: (index: number, side: "baseline" | "later", artifactId: string): string =>
    `conflicts[${index}] ${side} authority ${artifactId} is not a readable current-call artifact`,
  conflictAuthorityLocatorInvalid: (index: number, side: "baseline" | "later"): string =>
    `conflicts[${index}] ${side} authority locator must be one JSON Pointer or an explicit TeX line range`,
  conflictAuthorityLocatorMissing: (
    index: number,
    side: "baseline" | "later",
    artifactId: string,
  ): string => `conflicts[${index}] ${side} authority locator does not resolve in ${artifactId}`,
  conflictLaterAuthorityArityMismatch: (index: number): string =>
    `conflicts[${index}] later authority IDs and locators must be one artifact with one or more locators, or equal-length pairs`,
  executionPartitionRequired:
    "executableEquations must contain one complete Derivation Execution equation partition",
  executionPartitionInvalid: (detail: string): string =>
    `Derivation Execution equation partition ${detail}`,
  immutableExecutionBindingInvalid: (locator: string): string =>
    `derivationHandoff immutable Execution binding ${locator} must preserve the exact artifact identity and count`,
  // coverageManifest.
  coverageEntryMissingArtifactId: (index: number): string =>
    `coverageManifest[${index}] is missing artifactId`,
  coverageClassifiesMoreThanOnce: (artifactId: string): string =>
    `coverageManifest classifies artifact ${artifactId} more than once`,
  coverageEntryInvalidStatus: (artifactId: string, status: string): string =>
    `coverageManifest entry ${artifactId} has invalid status ${status || "[empty]"}`,
  coverageEntryDeferredWithoutReason: (artifactId: string): string =>
    `coverageManifest entry ${artifactId} is deferred without a reason`,
  coverageDoesNotClassifyCurrentCallArtifact: (artifactId: string): string =>
    `coverageManifest does not classify current-call artifact ${artifactId}`,
  // Validation-context checks against the exact current-call identities.
  validationContextIssue: (issue: string): string => `validation context: ${issue}`,
  inputFileRolesNonReadableArtifact: (artifactId: string): string =>
    `inputFileRoles references non-readable current-call artifact ${artifactId}`,
  inputFileRolesHashMismatch: (artifactId: string): string =>
    `inputFileRoles hash for ${artifactId} does not match the current-call artifact`,
  inputFileRolesRequiredFlagMustRemain: (artifactId: string, required: boolean): string =>
    `inputFileRoles required flag for ${artifactId} must remain ${required}`,
  inputFileRolesSourcePathMustBePreserved: (artifactId: string): string =>
    `inputFileRoles sourcePath for ${artifactId} must preserve the exact current-call path`,
  inputFileRolesMissingRequiredArtifact: (artifactId: string): string =>
    `inputFileRoles is missing required current-call artifact ${artifactId} and its exact hash`,
  missingRequiredArtifactMustBeDeferred: (artifactId: string): string =>
    `missing required artifact ${artifactId} must be deferred in coverageManifest`,
  missingRequiredArtifactMustBeRetainedInBlockers: (artifactId: string): string =>
    `missing required artifact ${artifactId} must be retained in blockers`,
  // Exact preservation of the authoritative Calculation-Need contract.
  calculationNeedFieldNotPreserved: (field: string): string =>
    `calculationNeed.${field} does not exactly preserve the authoritative Calculation-Need value`,
  assumptionClassesNotPreserved:
    "calculationNeed.assumptionClasses does not exactly preserve the authoritative Calculation-Need classes",
  numericalSpecificationNotPreserved:
    "calculationNeed.numericalSpecification does not exactly preserve the authoritative Calculation-Need object",
  numericalSpecificationFieldNotPreserved: (field: string): string =>
    `calculationNeed.numericalSpecification.${field} does not exactly preserve the authoritative value`,
  materializationsDoNotBindRequirement: (requirementRef: string): string =>
    `calculationNeed.executionMaterializations does not bind upstream requirement ${requirementRef}`,
  materializationsBindRequirementMoreThanOnce: (requirementRef: string): string =>
    `calculationNeed.executionMaterializations binds upstream requirement ${requirementRef} more than once`,
  materializationsBindUnexpectedRequirement: (requirementRef: string): string =>
    `calculationNeed.executionMaterializations binds unexpected or non-array requirement ${requirementRef}`,
  materializationRequirementPointerMissing: (requirementRef: string): string =>
    `calculationNeed.executionMaterializations requirementRef ${requirementRef} does not resolve in the authoritative Calculation-Need object`,
  selectedTargetCurrentRunDispositionMustBeNonEmpty:
    "selectedTarget.currentRunDisposition must be a non-empty string",
  selectedTargetCurrentRunDispositionMismatch: (expected: string): string =>
    `selectedTarget.currentRunDisposition must exactly match control-plane disposition ${expected}`,
  handoffDoesNotRetainCalculationId: (calculationId: string): string =>
    `handoff does not retain required Calculation-Need item ID ${calculationId}`,
});

export const PROGRAM_PLANNING_HANDOFF_IMMUTABLE_EXECUTION_BINDING_LOCATORS = [
  "/symbolTable",
  "/sourceDependencyClosure",
  "/sourceRegressionManifest",
  "/coverageManifest",
] as const;

/**
 * Engine-injected echo fields for the Program Planning Handoff (materializeArtifactJson
 * hook). The registry is the same validation context the validator judges against, so
 * every value written here is one the validator would otherwise demand back from the API:
 *
 * - selectedTarget.currentRunDisposition: the control-plane disposition.
 * - inputFileRoles[]: for every artifactId registered in this call, sha256 and required
 *   are overwritten from the marker; sourcePath is overwritten when the marker carries one
 *   and DELETED when it carries none (an API-authored path for a path-less artifact is a
 *   leak from another artifact; the deletion is recorded in the materialization diff).
 * - calculationNeed.executionMaterializations[].sourceArtifacts[].sha256: the registered
 *   hash of every current-call artifactId it cites.
 * - derivationHandoff.immutableExecutionBindings: the accepted Derivation Execution
 *   identity and its four locator/count pairs.
 *
 * Unknown artifactIds are left exactly as authored (they remain validator defects), the
 * API's role/purpose/locator judgments are never touched, coverageManifest is NEVER
 * prefilled, and the hook emits no defect of its own.
 */
export function materializeProgramPlanningHandoffArtifactJson(
  artifactJson: Record<string, unknown>,
  validationContext: ProgramPlanningHandoffValidationContext,
): { artifactJson: Record<string, unknown>; issues: string[] } {
  const accepted = structuredClone(artifactJson);
  const registry = new Map(
    validationContext.inputArtifacts
      .filter((artifact) => !artifact.missing)
      .map((artifact) => [artifact.artifactId, artifact] as const),
  );

  const selectedTarget = asRecord(accepted.selectedTarget);
  if (selectedTarget && validationContext.expectedCurrentRunDisposition) {
    selectedTarget.currentRunDisposition = validationContext.expectedCurrentRunDisposition;
  }

  if (Array.isArray(accepted.inputFileRoles)) {
    for (const rawEntry of accepted.inputFileRoles) {
      const entry = asRecord(rawEntry);
      const expected = entry ? registry.get(readNonEmptyString(entry.artifactId)) : undefined;
      if (!entry || !expected) continue;
      if (expected.sha256) entry.sha256 = expected.sha256;
      entry.required = expected.required;
      if (expected.sourcePath) {
        entry.sourcePath = expected.sourcePath;
      } else if (Object.prototype.hasOwnProperty.call(entry, "sourcePath")) {
        delete entry.sourcePath;
      }
    }
  }

  const calculationNeed = asRecord(accepted.calculationNeed);
  if (calculationNeed && Array.isArray(calculationNeed.executionMaterializations)) {
    for (const rawMaterialization of calculationNeed.executionMaterializations) {
      const materialization = asRecord(rawMaterialization);
      if (!materialization || !Array.isArray(materialization.sourceArtifacts)) continue;
      for (const rawSource of materialization.sourceArtifacts) {
        const source = asRecord(rawSource);
        const expected = source ? registry.get(readNonEmptyString(source.artifactId)) : undefined;
        if (!source || !expected?.sha256) continue;
        source.sha256 = expected.sha256;
      }
    }
  }

  const executionAuthority = validationContext.derivationExecutionAuthority;
  const derivationHandoff = asRecord(accepted.derivationHandoff);
  if (derivationHandoff && executionAuthority) {
    const immutable = asRecord(derivationHandoff.immutableExecutionBindings) ?? {};
    immutable.artifactId = executionAuthority.artifactId;
    immutable.sha256 = executionAuthority.sha256;
    immutable.bindings = PROGRAM_PLANNING_HANDOFF_IMMUTABLE_EXECUTION_BINDING_LOCATORS.map((locator) => {
      const value = resolveJsonPointer(executionAuthority.artifactJson, locator).value;
      return { locator, count: Array.isArray(value) ? value.length : 0 };
    });
    derivationHandoff.immutableExecutionBindings = immutable;
  }

  return { artifactJson: accepted, issues: [] };
}

export function validateProgramPlanningHandoffArtifactJson(
  artifactJson: Record<string, unknown>,
  currentCallArtifactIds: string[],
  validationContext?: ProgramPlanningHandoffValidationContext,
): string[] {
  const issues: string[] = [];
  for (const field of PROGRAM_PLANNING_HANDOFF_REQUIRED_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(artifactJson, field) || artifactJson[field] === null) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.missingTopLevelField(field));
      continue;
    }
    if (typeof artifactJson[field] === "string" && !readNonEmptyString(artifactJson[field])) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.emptyTopLevelField(field));
    }
  }

  for (const field of [
    "executableEquations",
    "executionBindings",
    "inputFileRoles",
    "conflicts",
    "programPlanningRequirements",
    "expectedOutputs",
    "validationGates",
    "repairRoutes",
  ]) {
    if (Object.prototype.hasOwnProperty.call(artifactJson, field) && !Array.isArray(artifactJson[field])) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.mustBeArray(field));
    }
  }

  const selectedTarget = asRecord(artifactJson.selectedTarget);
  if (!selectedTarget) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.mustBeObject("selectedTarget"));
  } else if (!readNonEmptyString(selectedTarget.currentRunDisposition)) {
    issues.push(
      PROGRAM_PLANNING_HANDOFF_MESSAGES.selectedTargetCurrentRunDispositionMustBeNonEmpty,
    );
  } else if (
    validationContext?.expectedCurrentRunDisposition &&
    readNonEmptyString(selectedTarget.currentRunDisposition) !==
      validationContext.expectedCurrentRunDisposition
  ) {
    issues.push(
      PROGRAM_PLANNING_HANDOFF_MESSAGES.selectedTargetCurrentRunDispositionMismatch(
        validationContext.expectedCurrentRunDisposition,
      ),
    );
  }

  const calculationNeed = asRecord(artifactJson.calculationNeed);
  const calculationStatus = readNonEmptyString(calculationNeed?.status);
  const calculationStatusValues = new Set([
    "bounded_calculation_required",
    "no_calculation_required",
    "blocked_return_to_derivation",
  ]);
  if (!calculationNeed) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.mustBeObject("calculationNeed"));
  } else if (!calculationStatus) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.calculationNeedStatusMustBeNonEmpty);
  } else if (!calculationStatusValues.has(calculationStatus)) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.calculationNeedStatusInvalid(calculationStatus));
  }

  if (calculationStatus === "bounded_calculation_required") {
    if (!Array.isArray(calculationNeed?.assumptionClasses)) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.assumptionClassesMustPreserveArray);
    } else {
      calculationNeed.assumptionClasses.forEach((rawEntry, index) => {
        const entry = asRecord(rawEntry);
        if (!entry) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject(
              "calculationNeed.assumptionClasses",
              index,
            ),
          );
          return;
        }
        for (const field of ["id", "label", "provenance"]) {
          if (!readNonEmptyString(entry[field])) {
            issues.push(
              PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty(
                "calculationNeed.assumptionClasses",
                index,
                field,
              ),
            );
          }
        }
        if (
          !Array.isArray(entry.assumptions) ||
          entry.assumptions.some((assumption) => !readNonEmptyString(assumption))
        ) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.assumptionsMustBeNonEmptyStrings(index));
        }
        if (typeof entry.comparisonRequired !== "boolean") {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeBoolean(
              "calculationNeed.assumptionClasses",
              index,
              "comparisonRequired",
            ),
          );
        }
      });
    }

    const numericalSpecification = asRecord(calculationNeed?.numericalSpecification);
    if (!numericalSpecification) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.numericalSpecificationMustPreserveObject);
    } else {
      for (const field of NUMERICAL_SPECIFICATION_BASE_FIELDS) {
        if (
          !Array.isArray(numericalSpecification[field]) ||
          (numericalSpecification[field] as unknown[]).some((entry) =>
            typeof entry !== "string"
          )
        ) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.numericalSpecificationFieldMustBeStringArray(field),
          );
        }
      }
    }
  }

  const inputFileRoles = Array.isArray(artifactJson.inputFileRoles)
    ? artifactJson.inputFileRoles
    : [];
  const inputRolesById = new Map<string, Record<string, unknown>>();
  for (const [index, rawEntry] of inputFileRoles.entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject("inputFileRoles", index));
      continue;
    }
    const artifactId = readNonEmptyString(entry.artifactId);
    const sha256 = readNonEmptyString(entry.sha256);
    if (!artifactId) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("inputFileRoles", index, "artifactId"),
      );
    } else if (inputRolesById.has(artifactId)) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate("inputFileRoles", "artifactId", artifactId),
      );
    } else {
      inputRolesById.set(artifactId, entry);
    }
    if (!SHA256_PATTERN.test(sha256)) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRoleSha256MustBeExact(index));
    }
    if (!readNonEmptyString(entry.role)) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("inputFileRoles", index, "role"),
      );
    }
    if (typeof entry.required !== "boolean") {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeBoolean("inputFileRoles", index, "required"),
      );
    }
  }

  const repairRoutes = Array.isArray(artifactJson.repairRoutes)
    ? artifactJson.repairRoutes
    : [];
  if (Array.isArray(artifactJson.repairRoutes) && repairRoutes.length === 0) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.repairRoutesMustContainRoute);
  }
  const repairRouteIds = new Set<string>();
  for (const [index, rawEntry] of repairRoutes.entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject("repairRoutes", index));
      continue;
    }
    for (const field of ["routeId", "condition", "route", "rationale", "preserve"]) {
      if (!readNonEmptyString(entry[field])) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("repairRoutes", index, field),
        );
      }
      if (entry[field] !== undefined && typeof entry[field] !== "string") {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBePlainString("repairRoutes", index, field),
        );
      }
    }
    const routeId = readNonEmptyString(entry.routeId);
    if (routeId) {
      if (repairRouteIds.has(routeId)) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate("repairRoutes", "routeId", routeId),
        );
      }
      repairRouteIds.add(routeId);
    }
  }

  const validationGates = Array.isArray(artifactJson.validationGates)
    ? artifactJson.validationGates
    : [];
  if (Array.isArray(artifactJson.validationGates) && validationGates.length === 0) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.validationGatesMustContainGate);
  }
  const validationGateIds = new Set<string>();
  for (const [index, rawEntry] of validationGates.entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject("validationGates", index));
      continue;
    }
    for (const field of ["id", "gate", "passCondition", "repairRouteId"]) {
      if (!readNonEmptyString(entry[field])) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("validationGates", index, field),
        );
      }
    }
    const gateId = readNonEmptyString(entry.id);
    if (gateId) {
      if (validationGateIds.has(gateId)) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate("validationGates", "id", gateId),
        );
      }
      validationGateIds.add(gateId);
    }
    const repairRouteId = readNonEmptyString(entry.repairRouteId);
    if (repairRouteId && !repairRouteIds.has(repairRouteId)) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.repairRouteIdNotDedicated("validationGates", index, repairRouteId),
      );
    }
    const failureRoute = readNonEmptyString(entry.failureRoute);
    if (failureRoute) {
      if (
        /\b(?:or|and\s*\/\s*or)\b|\/|according\s+to|depending\s+on|based\s+on\s+(?:the\s+)?root\s+cause/i.test(
          failureRoute,
        )
      ) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.failureRouteAmbiguous(index));
      }
      const dedicatedRoute = repairRoutes
        .map((route) => asRecord(route))
        .find((route) => readNonEmptyString(route?.routeId) === repairRouteId);
      if (
        dedicatedRoute &&
        readNonEmptyString(dedicatedRoute.route) !== failureRoute
      ) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.failureRouteMustMatchRepairRoute(index, repairRouteId),
        );
      }
    }
  }

  const conflicts = Array.isArray(artifactJson.conflicts) ? artifactJson.conflicts : [];
  for (const [index, rawEntry] of conflicts.entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject("conflicts", index));
      continue;
    }
    for (const field of [
      "id",
      "baselineArtifactId",
      "baselineLocator",
      "disposition",
      "rationale",
      "owningRepairStage",
      "repairRouteId",
    ]) {
      if (!readNonEmptyString(entry[field])) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("conflicts", index, field),
        );
      }
    }
    const laterArtifactIds = [
      readNonEmptyString(entry.laterArtifactId),
      ...(Array.isArray(entry.laterArtifactIds)
        ? entry.laterArtifactIds.map((value) => readNonEmptyString(value))
        : []),
    ].filter(Boolean);
    const laterLocators = [
      readNonEmptyString(entry.laterLocator),
      ...(Array.isArray(entry.laterLocators)
        ? entry.laterLocators.map((value) => readNonEmptyString(value))
        : []),
    ].filter(Boolean);
    if (!laterArtifactIds.length) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictMissingLaterAuthority(index, "artifact"));
    }
    if (!laterLocators.length) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictMissingLaterAuthority(index, "locator"));
    }
    if (validationContext) {
      const validateLocatorPair = (
        side: "baseline" | "later",
        artifactId: string,
        locatorText: string,
      ): void => {
        const artifact = validationContext.inputArtifacts.find((entry) => entry.artifactId === artifactId);
        if (!artifact || artifact.missing) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictAuthorityUnknown(index, side, artifactId));
          return;
        }
        const locator = parseProgramPlanningSourceLocator(locatorText);
        if (!locator) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictAuthorityLocatorInvalid(index, side));
        } else if (!resolvesProgramPlanningSourceLocator(artifact, locator)) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictAuthorityLocatorMissing(index, side, artifactId),
          );
        }
      };
      const baselineArtifactId = readNonEmptyString(entry.baselineArtifactId);
      const baselineLocator = readNonEmptyString(entry.baselineLocator);
      if (baselineArtifactId && baselineLocator) {
        validateLocatorPair("baseline", baselineArtifactId, baselineLocator);
      }
      if (laterArtifactIds.length && laterLocators.length) {
        if (laterArtifactIds.length === 1) {
          for (const locator of laterLocators) {
            validateLocatorPair("later", laterArtifactIds[0], locator);
          }
        } else if (laterArtifactIds.length === laterLocators.length) {
          laterArtifactIds.forEach((artifactId, pairIndex) =>
            validateLocatorPair("later", artifactId, laterLocators[pairIndex])
          );
        } else {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictLaterAuthorityArityMismatch(index));
        }
      }
    }
    const repairRouteId = readNonEmptyString(entry.repairRouteId);
    if (repairRouteId && !repairRouteIds.has(repairRouteId)) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.repairRouteIdNotDedicated("conflicts", index, repairRouteId),
      );
    }
  }

  const executionMaterializations = Array.isArray(calculationNeed?.executionMaterializations)
    ? calculationNeed.executionMaterializations
    : [];
  if (calculationStatus === "bounded_calculation_required" && !executionMaterializations.length) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionMaterializationsRequired);
  }
  const materializationRefCounts = new Map<string, number>();
  const materializationIds = new Set<string>();
  for (const [index, rawEntry] of executionMaterializations.entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject(
          "calculationNeed.executionMaterializations",
          index,
        ),
      );
      continue;
    }
    for (const field of [
      "materializationId",
      "implementationTarget",
      "materializationMethod",
      "verification",
    ]) {
      if (!readNonEmptyString(entry[field])) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty(
            "calculationNeed.executionMaterializations",
            index,
            field,
          ),
        );
      }
    }
    const materializationId = readNonEmptyString(entry.materializationId);
    if (materializationId) {
      if (materializationIds.has(materializationId)) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate(
          "calculationNeed.executionMaterializations",
          "materializationId",
          materializationId,
        ));
      }
      materializationIds.add(materializationId);
    }
    if (!Array.isArray(entry.requirementRefs) || !entry.requirementRefs.length) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmptyArray(
          "calculationNeed.executionMaterializations",
          index,
          "requirementRefs",
        ),
      );
    } else {
      for (const [refIndex, rawRef] of entry.requirementRefs.entries()) {
        const ref = readNonEmptyString(rawRef);
        if (!ref) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeNonEmpty(
              `calculationNeed.executionMaterializations[${index}].requirementRefs`,
              refIndex,
            ),
          );
          continue;
        }
        materializationRefCounts.set(ref, (materializationRefCounts.get(ref) ?? 0) + 1);
      }
    }
    if (!Array.isArray(entry.sourceArtifacts) || !entry.sourceArtifacts.length) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmptyArray(
          "calculationNeed.executionMaterializations",
          index,
          "sourceArtifacts",
        ),
      );
    } else {
      const sourceArtifactsFieldName =
        `calculationNeed.executionMaterializations[${index}].sourceArtifacts`;
      for (const [sourceIndex, rawSource] of entry.sourceArtifacts.entries()) {
        const source = asRecord(rawSource);
        if (!source) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject(sourceArtifactsFieldName, sourceIndex),
          );
          continue;
        }
        const artifactId = readNonEmptyString(source.artifactId);
        const sha256 = readNonEmptyString(source.sha256);
        if (!artifactId) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty(
              sourceArtifactsFieldName,
              sourceIndex,
              "artifactId",
            ),
          );
        }
        if (!SHA256_PATTERN.test(sha256)) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationSourceSha256MustBeExact(index, sourceIndex),
          );
        }
        const sourceLocator = readNonEmptyString(source.sourceLocator);
        if (!sourceLocator) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty(
              sourceArtifactsFieldName,
              sourceIndex,
              "sourceLocator",
            ),
          );
        } else if (!parseProgramPlanningSourceLocator(sourceLocator)) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationLocatorInvalid(index, sourceIndex));
        }
        const role = inputRolesById.get(artifactId);
        if (!role) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationCitesUnknownArtifact(index, artifactId),
          );
        } else if (readNonEmptyString(role.sha256).toLowerCase() !== sha256.toLowerCase()) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationCitesMismatchedSha256(index, artifactId),
          );
        }
        const sourceAuthority = validationContext?.inputArtifacts.find(
          (artifact) => artifact.artifactId === artifactId,
        );
        const parsedSourceLocator = parseProgramPlanningSourceLocator(sourceLocator);
        if (
          sourceAuthority &&
          parsedSourceLocator &&
          !resolvesProgramPlanningSourceLocator(sourceAuthority, parsedSourceLocator)
        ) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationPointerMissing(
              index,
              sourceIndex,
              artifactId,
            ),
          );
        }
      }
    }
  }

  const executionBindings = Array.isArray(artifactJson.executionBindings)
    ? artifactJson.executionBindings
    : [];
  if (calculationStatus === "bounded_calculation_required" && !executionBindings.length) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionBindingsRequired);
  } else if (calculationStatus && calculationStatus !== "bounded_calculation_required" && executionBindings.length) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionBindingsMustBeEmpty(calculationStatus));
  }
  if (calculationStatus === "bounded_calculation_required") {
    const calculationIds = new Set(deriveRequiredCalculationIds(calculationNeed ?? {}));
    const outputIds = new Set<string>();
    const expectedOutputs = Array.isArray(artifactJson.expectedOutputs) ? artifactJson.expectedOutputs : [];
    for (const [index, rawOutput] of expectedOutputs.entries()) {
      const output = asRecord(rawOutput);
      const outputId = readNonEmptyString(output?.id);
      if (!output) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject("expectedOutputs", index));
      } else if (!outputId) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("expectedOutputs", index, "id"));
      } else if (outputIds.has(outputId)) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate("expectedOutputs", "id", outputId));
      } else {
        outputIds.add(outputId);
      }
    }

    const knownByField = {
      calculationIds,
      materializationIds,
      outputIds,
    } as const;
    const countsByField = {
      calculationIds: new Map<string, number>(),
      materializationIds: new Map<string, number>(),
      outputIds: new Map<string, number>(),
    } as const;
    const bindingIds = new Set<string>();
    for (const [index, rawBinding] of executionBindings.entries()) {
      const binding = asRecord(rawBinding);
      if (!binding) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject("executionBindings", index));
        continue;
      }
      for (const field of ["bindingId", "purpose"] as const) {
        if (!readNonEmptyString(binding[field])) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("executionBindings", index, field));
        }
      }
      const bindingId = readNonEmptyString(binding.bindingId);
      if (bindingId) {
        if (bindingIds.has(bindingId)) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate("executionBindings", "bindingId", bindingId));
        }
        bindingIds.add(bindingId);
      }
      for (const field of ["calculationIds", "materializationIds", "outputIds"] as const) {
        const rawIds = binding[field];
        if (!Array.isArray(rawIds) || !rawIds.length) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmptyArray("executionBindings", index, field));
          continue;
        }
        const localIds = new Set<string>();
        for (const [idIndex, rawId] of rawIds.entries()) {
          const id = readNonEmptyString(rawId);
          if (!id) {
            issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeNonEmpty(
              `executionBindings[${index}].${field}`,
              idIndex,
            ));
            continue;
          }
          if (localIds.has(id)) {
            issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate(
              `executionBindings[${index}].${field}`,
              "id",
              id,
            ));
            continue;
          }
          localIds.add(id);
          if (!knownByField[field].has(id)) {
            issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionBindingUnknownId(index, field, id));
            continue;
          }
          countsByField[field].set(id, (countsByField[field].get(id) ?? 0) + 1);
        }
      }
    }
    for (const field of ["calculationIds", "materializationIds", "outputIds"] as const) {
      for (const id of knownByField[field]) {
        const count = countsByField[field].get(id) ?? 0;
        if (count === 0) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionBindingMissingId(field, id));
        }
      }
    }
  }

  const coverage = artifactJson.coverageManifest;
  if (!Array.isArray(coverage)) {
    issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.mustBeArray("coverageManifest"));
    return issues;
  }

  const coveredIds = new Set<string>();
  for (const [index, rawEntry] of coverage.entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.entryMustBeObject("coverageManifest", index));
      continue;
    }
    const artifactId = readNonEmptyString(entry.artifactId);
    const status = readNonEmptyString(entry.status).toLowerCase();
    const reason = readNonEmptyString(entry.reason);
    if (!artifactId) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageEntryMissingArtifactId(index));
      continue;
    }
    if (coveredIds.has(artifactId)) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageClassifiesMoreThanOnce(artifactId));
    }
    coveredIds.add(artifactId);
    if (!new Set(["read", "considered", "deferred"]).has(status)) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageEntryInvalidStatus(artifactId, status));
    }
    if (status === "deferred" && !reason) {
      issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageEntryDeferredWithoutReason(artifactId));
    }
  }

  for (const artifactId of [...new Set(currentCallArtifactIds)]) {
    if (!coveredIds.has(artifactId)) {
      issues.push(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageDoesNotClassifyCurrentCallArtifact(artifactId),
      );
    }
  }

  if (validationContext) {
    issues.push(
      ...validationContext.contextIssues.map((issue) =>
        PROGRAM_PLANNING_HANDOFF_MESSAGES.validationContextIssue(issue)
      ),
    );
    const artifactsById = new Map(
      validationContext.inputArtifacts.map((artifact) => [artifact.artifactId, artifact]),
    );
    const executionAuthority = validationContext.derivationExecutionAuthority;
    if (executionAuthority) {
      const equationCount = (executionAuthority.artifactJson.equations as unknown[]).length;
      const rawPartitionEntries = Array.isArray(artifactJson.executableEquations)
        ? artifactJson.executableEquations
        : [];
      const partition = rawPartitionEntries.length === 1
        ? asRecord(rawPartitionEntries[0])
        : undefined;
      if (
        !partition ||
        !Array.isArray(partition.conditional_executable_allowlist) ||
        !Array.isArray(partition.registry_only_non_executable) ||
        !Array.isArray(partition.suppressed_guard_only)
      ) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionPartitionRequired);
      } else {
        const values = [
          ...(partition.conditional_executable_allowlist as unknown[]),
          ...(partition.registry_only_non_executable as unknown[]),
          ...(partition.suppressed_guard_only as unknown[]),
        ];
        if (values.some((value) => !Number.isInteger(value))) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionPartitionInvalid(
            "must contain integer indices only",
          ));
        } else {
          const indices = values as number[];
          const unique = new Set(indices);
          if (
            indices.length !== equationCount ||
            unique.size !== equationCount ||
            indices.some((index) => index < 0 || index >= equationCount)
          ) {
            issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.executionPartitionInvalid(
              `must exhaust indices 0..${equationCount - 1} exactly once`,
            ));
          }
        }
      }

      const handoff = asRecord(artifactJson.derivationHandoff);
      const immutable = asRecord(handoff?.immutableExecutionBindings);
      const bindings = Array.isArray(immutable?.bindings) ? immutable.bindings : [];
      const bindingByLocator = new Map(bindings.map((entry) => {
        const record = asRecord(entry);
        return [readNonEmptyString(record?.locator), record] as const;
      }));
      const identityMatches =
        readNonEmptyString(immutable?.artifactId) === executionAuthority.artifactId &&
        readNonEmptyString(immutable?.sha256).toLowerCase() === executionAuthority.sha256.toLowerCase();
      const requiredBindingLocators = [
        "/symbolTable",
        "/sourceDependencyClosure",
        "/sourceRegressionManifest",
        "/coverageManifest",
      ];
      const bindingLocators = bindings.map((entry) => readNonEmptyString(asRecord(entry)?.locator));
      const bindingShapeMatches =
        bindingLocators.length === requiredBindingLocators.length &&
        new Set(bindingLocators).size === requiredBindingLocators.length &&
        bindingLocators.every((locator) => requiredBindingLocators.includes(locator));
      for (const locator of requiredBindingLocators) {
        const expected = resolveJsonPointer(executionAuthority.artifactJson, locator).value;
        const binding = bindingByLocator.get(locator);
        if (
          !identityMatches ||
          !bindingShapeMatches ||
          !Array.isArray(expected) ||
          Number(binding?.count) !== expected.length
        ) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.immutableExecutionBindingInvalid(locator));
        }
      }
    }
    for (const [artifactId, role] of inputRolesById) {
      const expected = artifactsById.get(artifactId);
      if (!expected || expected.missing) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesNonReadableArtifact(artifactId));
        continue;
      }
      if (readNonEmptyString(role.sha256).toLowerCase() !== expected.sha256?.toLowerCase()) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesHashMismatch(artifactId));
      }
      if (role.required !== expected.required) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesRequiredFlagMustRemain(
            artifactId,
            expected.required,
          ),
        );
      }
      if (
        expected.sourcePath &&
        readNonEmptyString(role.sourcePath) !== expected.sourcePath
      ) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesSourcePathMustBePreserved(artifactId),
        );
      }
    }
    for (const expected of validationContext.inputArtifacts) {
      if (!expected.required || expected.missing) continue;
      if (!inputRolesById.has(expected.artifactId)) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesMissingRequiredArtifact(expected.artifactId),
        );
      }
    }

    const coverageById = new Map<string, string>();
    for (const rawEntry of coverage) {
      const entry = asRecord(rawEntry);
      const artifactId = readNonEmptyString(entry?.artifactId);
      if (artifactId) coverageById.set(artifactId, readNonEmptyString(entry?.status).toLowerCase());
    }
    const blockersText = JSON.stringify(artifactJson.blockers ?? "");
    for (const artifactId of validationContext.requiredMissingArtifactIds) {
      if (coverageById.get(artifactId) !== "deferred") {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.missingRequiredArtifactMustBeDeferred(artifactId),
        );
      }
      if (!blockersText.includes(artifactId)) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.missingRequiredArtifactMustBeRetainedInBlockers(artifactId),
        );
      }
    }

    const upstreamCalculationNeed = validationContext.calculationNeedAuthority?.artifactJson;
    if (upstreamCalculationNeed && calculationNeed) {
      for (const field of CALCULATION_NEED_EXACT_SCIENTIFIC_FIELDS) {
        if (
          Object.prototype.hasOwnProperty.call(upstreamCalculationNeed, field) &&
          !preservesAuthoritativeValue(calculationNeed[field], upstreamCalculationNeed[field])
        ) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.calculationNeedFieldNotPreserved(field));
        }
      }
      if (Object.prototype.hasOwnProperty.call(upstreamCalculationNeed, "assumptionClasses")) {
        if (!preservesAuthoritativeValue(
          calculationNeed.assumptionClasses,
          upstreamCalculationNeed.assumptionClasses,
        )) {
          issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.assumptionClassesNotPreserved);
        }
      }
      const expectedNumericalSpecification = asRecord(
        upstreamCalculationNeed.numericalSpecification,
      );
      const actualNumericalSpecification = asRecord(calculationNeed.numericalSpecification);
      if (expectedNumericalSpecification) {
        if (!actualNumericalSpecification) {
          issues.push(
            PROGRAM_PLANNING_HANDOFF_MESSAGES.missingDespiteUpstream(
              "calculationNeed.numericalSpecification",
            ),
          );
        } else {
          if (!preservesAuthoritativeValue(
            actualNumericalSpecification,
            expectedNumericalSpecification,
          )) {
            issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.numericalSpecificationNotPreserved);
          }
          for (const [field, expectedValue] of Object.entries(expectedNumericalSpecification)) {
            if (!Object.prototype.hasOwnProperty.call(actualNumericalSpecification, field)) {
              issues.push(
                PROGRAM_PLANNING_HANDOFF_MESSAGES.missingDespiteUpstream(
                  `calculationNeed.numericalSpecification.${field}`,
                ),
              );
            } else if (!preservesAuthoritativeValue(
              actualNumericalSpecification[field],
              expectedValue,
            )) {
              issues.push(
                PROGRAM_PLANNING_HANDOFF_MESSAGES.numericalSpecificationFieldNotPreserved(field),
              );
            }
          }
        }
      }
    }

    for (const requirementRef of validationContext.expectedMaterializationRefs) {
      const count = materializationRefCounts.get(requirementRef) ?? 0;
      if (count === 0) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationsDoNotBindRequirement(requirementRef),
        );
      } else if (count > 1) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationsBindRequirementMoreThanOnce(requirementRef),
        );
      }
    }
    const expectedMaterializationRefSet = new Set(validationContext.expectedMaterializationRefs);
    for (const requirementRef of materializationRefCounts.keys()) {
      if (!expectedMaterializationRefSet.has(requirementRef)) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationsBindUnexpectedRequirement(requirementRef),
        );
      }
      if (
        upstreamCalculationNeed &&
        !resolveJsonPointer(upstreamCalculationNeed, requirementRef).found
      ) {
        issues.push(
          PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationRequirementPointerMissing(requirementRef),
        );
      }
    }
    const fullHandoffText = JSON.stringify(artifactJson);
    for (const calculationId of validationContext.requiredCalculationIds) {
      if (!fullHandoffText.includes(calculationId)) {
        issues.push(PROGRAM_PLANNING_HANDOFF_MESSAGES.handoffDoesNotRetainCalculationId(calculationId));
      }
    }
  }
  return issues;
}
