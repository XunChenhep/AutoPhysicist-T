import { createHash } from "node:crypto";
import type {
  ResearchProgramPlanAuthorityBoundary,
  ResearchProgramPlanHandoffCoverageEntry,
  ResearchProgramPlanHandoffCoverageKind,
  ResearchProgramPlanStep,
} from "../types.js";
import { deriveMechanicalTextId } from "./workflow/text.js";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function readNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export interface ProgramPlanHandoffValidationGateExpectation {
  id: string;
  gate: string;
  passCondition: string;
  repairRouteId: string;
}

export interface ProgramPlanHandoffRepairRouteExpectation {
  routeId: string;
  condition: string;
  route: string;
  rationale: string;
  preserve: string;
}

export interface ProgramPlanHandoffConflictExpectation {
  id: string;
  disposition: string;
  rationale: string;
  owningRepairStage: string;
  repairRouteId: string;
}

export interface ProgramPlanHandoffIdentifiedTextExpectation {
  id: string;
  text: string;
  sourceRef: string;
}

export interface ProgramPlanHandoffIdentifiedObjectExpectation {
  id: string;
  sourceRef: string;
}

export interface ProgramPlanHandoffExecutionMaterializationExpectation {
  id: string;
  sourceRef: string;
  requirementRefs: string[];
}

export interface ProgramPlanHandoffExecutionBindingExpectation {
  id: string;
  sourceRef: string;
  purpose: string;
  calculationIds: string[];
  materializationIds: string[];
  outputIds: string[];
}

/**
 * Mechanical coverage expectations copied from the accepted Program Planning
 * Handoff. No scientific interpretation is performed here.
 */
export interface ProgramPlanValidationContext {
  structuredAuthorityRequired: boolean;
  structuredAuthoritySha256: string;
  currentRunDisposition: string;
  promotionAllowed?: boolean;
  authorizedCalculations: ProgramPlanHandoffIdentifiedTextExpectation[];
  prohibitedCalculations: ProgramPlanHandoffIdentifiedTextExpectation[];
  programPlanningRequirements: ProgramPlanHandoffIdentifiedObjectExpectation[];
  expectedOutputs: ProgramPlanHandoffIdentifiedObjectExpectation[];
  blockers: ProgramPlanHandoffIdentifiedObjectExpectation[];
  executionMaterializations: ProgramPlanHandoffExecutionMaterializationExpectation[];
  executionBindings: ProgramPlanHandoffExecutionBindingExpectation[];
  validationGates: ProgramPlanHandoffValidationGateExpectation[];
  repairRoutes: ProgramPlanHandoffRepairRouteExpectation[];
  conflicts: ProgramPlanHandoffConflictExpectation[];
  contextIssues: string[];
  // Exact artifact ids the accepted Handoff call registered (inputFileRoles artifactIds,
  // the ids its coverageManifest classified, and the transport aliases of that call).
  // Present only when the Handoff carries a non-empty inputFileRoles; absent means the
  // top-level requiredLocalInputs id gate is skipped.
  handoffInputArtifactIds?: string[];
}

export interface ProgramPlanValidationContextOptions {
  // AP_ARTIFACT_REFERENCE alias ids of the Handoff call (byte-identical transport
  // duplicates); they name the same registered artifacts as the canonical ids.
  handoffInputArtifactAliasIds?: string[];
}

function readContextArray(
  handoffArtifact: Record<string, unknown>,
  field: "validationGates" | "repairRoutes" | "conflicts",
  contextIssues: string[],
  requireNonEmpty: boolean,
): unknown[] {
  const value = handoffArtifact[field];
  if (!Array.isArray(value)) {
    contextIssues.push(`accepted Handoff ${field} must be an array`);
    return [];
  }
  if (requireNonEmpty && !value.length) {
    contextIssues.push(`accepted Handoff ${field} must not be empty`);
  }
  return value;
}

function readExactStringArray(
  value: unknown,
  fieldPath: string,
  contextIssues: string[],
): string[] {
  if (!Array.isArray(value)) {
    contextIssues.push(`${fieldPath} must be an array`);
    return [];
  }
  const result: string[] = [];
  const seen = new Set<string>();
  value.forEach((rawEntry, index) => {
    const entry = readNonEmptyString(rawEntry);
    if (!entry) {
      contextIssues.push(`${fieldPath}[${index}] must be a non-empty string`);
      return;
    }
    if (seen.has(entry)) {
      contextIssues.push(`${fieldPath} contains duplicate value ${entry}`);
      return;
    }
    seen.add(entry);
    result.push(entry);
  });
  return result;
}

function mechanicallyIdentifyText(text: string, sourceRef: string): string {
  return deriveMechanicalTextId(text, sourceRef);
}

function readIdentifiedTextExpectations(
  container: Record<string, unknown> | undefined,
  field: string,
  sourceRoot: string,
  contextIssues: string[],
  required: boolean,
): ProgramPlanHandoffIdentifiedTextExpectation[] {
  const raw = container?.[field];
  if (!Array.isArray(raw)) {
    if (required) contextIssues.push(`${sourceRoot} must be an array`);
    return [];
  }
  const result: ProgramPlanHandoffIdentifiedTextExpectation[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, index) => {
    const text = readNonEmptyString(entry);
    const sourceRef = `${sourceRoot}/${index}`;
    if (!text) {
      contextIssues.push(`${sourceRef} must be a non-empty string`);
      return;
    }
    const id = mechanicallyIdentifyText(text, sourceRef);
    if (seen.has(id)) {
      contextIssues.push(`${sourceRoot} contains duplicate mechanical id ${id}`);
      return;
    }
    seen.add(id);
    result.push({ id, text, sourceRef });
  });
  return result;
}

function readIdentifiedObjectExpectations(
  handoffArtifact: Record<string, unknown>,
  field: "programPlanningRequirements" | "expectedOutputs" | "blockers",
  contextIssues: string[],
  required: boolean,
): ProgramPlanHandoffIdentifiedObjectExpectation[] {
  const raw = handoffArtifact[field];
  if (!Array.isArray(raw)) {
    if (required) contextIssues.push(`accepted Handoff ${field} must be an array`);
    return [];
  }
  const result: ProgramPlanHandoffIdentifiedObjectExpectation[] = [];
  const seen = new Set<string>();
  raw.forEach((rawEntry, index) => {
    const sourceRef = `/${field}/${index}`;
    // A plain-string entry is identified exactly like a text expectation: by its leading ID
    // before a colon when present, otherwise by its upstream JSON pointer. The Handoff
    // validator accepts both shapes, so the downstream contract must resolve both.
    if (typeof rawEntry === "string") {
      const text = rawEntry.trim();
      if (!text) {
        contextIssues.push(`accepted Handoff ${field}[${index}] must be non-empty`);
        return;
      }
      const id = mechanicallyIdentifyText(text, sourceRef);
      if (seen.has(id)) {
        contextIssues.push(`accepted Handoff ${field} contains duplicate id ${id}`);
        return;
      }
      seen.add(id);
      result.push({ id, sourceRef });
      return;
    }
    const entry = asRecord(rawEntry);
    if (!entry) {
      contextIssues.push(`accepted Handoff ${field}[${index}] must be an object or a non-empty string`);
      return;
    }
    const id = readNonEmptyString(entry.id);
    if (!id) {
      contextIssues.push(`accepted Handoff ${field}[${index}].id must be non-empty`);
      return;
    }
    if (seen.has(id)) {
      contextIssues.push(`accepted Handoff ${field} contains duplicate id ${id}`);
      return;
    }
    seen.add(id);
    result.push({ id, sourceRef });
  });
  return result;
}

function readExecutionMaterializationExpectations(
  calculationNeed: Record<string, unknown> | undefined,
  contextIssues: string[],
  required: boolean,
): ProgramPlanHandoffExecutionMaterializationExpectation[] {
  const raw = calculationNeed?.executionMaterializations;
  if (!Array.isArray(raw)) {
    if (required) {
      contextIssues.push(
        "accepted Handoff calculationNeed.executionMaterializations must be an array",
      );
    }
    return [];
  }
  const result: ProgramPlanHandoffExecutionMaterializationExpectation[] = [];
  const seen = new Set<string>();
  raw.forEach((rawEntry, index) => {
    const entry = asRecord(rawEntry);
    const sourceRef = `/calculationNeed/executionMaterializations/${index}`;
    if (!entry) {
      contextIssues.push(`${sourceRef} must be an object`);
      return;
    }
    const id = readNonEmptyString(entry.materializationId);
    if (!id) {
      contextIssues.push(`${sourceRef}.materializationId must be non-empty`);
      return;
    }
    if (seen.has(id)) {
      contextIssues.push(
        "accepted Handoff calculationNeed.executionMaterializations contains duplicate materializationId " + id,
      );
      return;
    }
    seen.add(id);
    const requirementRefs = readExactStringArray(
      entry.requirementRefs,
      `${sourceRef}.requirementRefs`,
      contextIssues,
    );
    if (!requirementRefs.length) {
      contextIssues.push(`${sourceRef}.requirementRefs must not be empty`);
    }
    result.push({ id, sourceRef, requirementRefs });
  });
  return result;
}

function readExecutionBindingExpectations(
  handoffArtifact: Record<string, unknown>,
  contextIssues: string[],
  required: boolean,
  knownIds: {
    calculationIds: Set<string>;
    materializationIds: Set<string>;
    outputIds: Set<string>;
  },
): ProgramPlanHandoffExecutionBindingExpectation[] {
  const raw = handoffArtifact.executionBindings;
  if (!Array.isArray(raw)) {
    if (required) contextIssues.push("accepted Handoff executionBindings must be an array");
    return [];
  }
  if (required && !raw.length) {
    contextIssues.push("accepted Handoff executionBindings must not be empty");
  }
  const result: ProgramPlanHandoffExecutionBindingExpectation[] = [];
  const seen = new Set<string>();
  const covered = {
    calculationIds: new Set<string>(),
    materializationIds: new Set<string>(),
    outputIds: new Set<string>(),
  };
  raw.forEach((rawEntry, index) => {
    const entry = asRecord(rawEntry);
    const sourceRef = `/executionBindings/${index}`;
    if (!entry) {
      contextIssues.push(`${sourceRef} must be an object`);
      return;
    }
    const id = readNonEmptyString(entry.bindingId);
    const purpose = readNonEmptyString(entry.purpose);
    if (!id) contextIssues.push(`${sourceRef}.bindingId must be non-empty`);
    if (!purpose) contextIssues.push(`${sourceRef}.purpose must be non-empty`);
    if (id && seen.has(id)) contextIssues.push(`accepted Handoff executionBindings contains duplicate bindingId ${id}`);
    if (id) seen.add(id);
    const calculationIds = readExactStringArray(entry.calculationIds, `${sourceRef}.calculationIds`, contextIssues);
    const materializationIds = readExactStringArray(
      entry.materializationIds,
      `${sourceRef}.materializationIds`,
      contextIssues,
    );
    const outputIds = readExactStringArray(entry.outputIds, `${sourceRef}.outputIds`, contextIssues);
    for (const [field, ids] of Object.entries({ calculationIds, materializationIds, outputIds }) as Array<[
      keyof typeof knownIds,
      string[],
    ]>) {
      if (!ids.length) contextIssues.push(`${sourceRef}.${field} must not be empty`);
      for (const memberId of ids) {
        if (!knownIds[field].has(memberId)) {
          contextIssues.push(`${sourceRef}.${field} contains unknown id ${memberId}`);
        } else {
          covered[field].add(memberId);
        }
      }
    }
    if (id && purpose && calculationIds.length && materializationIds.length && outputIds.length) {
      result.push({ id, sourceRef, purpose, calculationIds, materializationIds, outputIds });
    }
  });
  if (required) {
    for (const field of ["calculationIds", "materializationIds", "outputIds"] as const) {
      for (const memberId of knownIds[field]) {
        if (!covered[field].has(memberId)) {
          contextIssues.push(`accepted Handoff executionBindings does not cover ${field} member ${memberId}`);
        }
      }
    }
  }
  return result;
}

/**
 * Build exact, project-agnostic coverage expectations from the already
 * accepted Handoff artifact. Invalid entries are reported rather than silently
 * shrinking the set that the Programming Plan must cover.
 */
export function buildProgramPlanValidationContext(
  handoffArtifact: Record<string, unknown>,
  options?: ProgramPlanValidationContextOptions,
): ProgramPlanValidationContext {
  const contextIssues: string[] = [];
  const repairRoutes: ProgramPlanHandoffRepairRouteExpectation[] = [];
  const validationGates: ProgramPlanHandoffValidationGateExpectation[] = [];
  const conflicts: ProgramPlanHandoffConflictExpectation[] = [];
  const repairRouteIds = new Set<string>();
  const validationGateIds = new Set<string>();
  const conflictIds = new Set<string>();
  const selectedTarget = asRecord(handoffArtifact.selectedTarget);
  const claimEvidenceBoundary = asRecord(handoffArtifact.claimEvidenceBoundary);
  const calculationNeed = asRecord(handoffArtifact.calculationNeed);
  const currentRunDisposition =
    readNonEmptyString(selectedTarget?.currentRunDisposition) ||
    readNonEmptyString(claimEvidenceBoundary?.currentRunDisposition) ||
    readNonEmptyString(handoffArtifact.currentRunDisposition);
  const structuredAuthorityRequired = Boolean(
    currentRunDisposition ||
    calculationNeed ||
    Object.prototype.hasOwnProperty.call(handoffArtifact, "programPlanningRequirements") ||
    Object.prototype.hasOwnProperty.call(handoffArtifact, "expectedOutputs") ||
    Object.prototype.hasOwnProperty.call(handoffArtifact, "blockers"),
  );
  const structuredAuthoritySha256 = structuredAuthorityRequired
    ? createHash("sha256")
      .update(JSON.stringify({
        currentRunDisposition,
        promotionAllowed: selectedTarget?.promotionAllowed ?? claimEvidenceBoundary?.promotionAllowed,
        requiredCalculations: calculationNeed?.requiredCalculations,
        prohibitedCalculations: calculationNeed?.prohibitedCalculations,
        executionMaterializations: calculationNeed?.executionMaterializations,
        executionBindings: handoffArtifact.executionBindings,
        programPlanningRequirements: handoffArtifact.programPlanningRequirements,
        expectedOutputs: handoffArtifact.expectedOutputs,
        blockers: handoffArtifact.blockers,
        validationGates: handoffArtifact.validationGates,
        repairRoutes: handoffArtifact.repairRoutes,
        conflicts: handoffArtifact.conflicts,
      }), "utf8")
      .digest("hex")
    : "";
  if (structuredAuthorityRequired && !currentRunDisposition) {
    contextIssues.push(
      "accepted Handoff must expose currentRunDisposition in selectedTarget, claimEvidenceBoundary, or the top level",
    );
  }
  const explicitPromotionAllowed =
    typeof selectedTarget?.promotionAllowed === "boolean"
      ? selectedTarget.promotionAllowed
      : typeof claimEvidenceBoundary?.promotionAllowed === "boolean"
        ? claimEvidenceBoundary.promotionAllowed
        : undefined;
  const promotionAllowed = currentRunDisposition === "post_reveal_internal_only"
    ? false
    : explicitPromotionAllowed;
  const authorizedCalculations = readIdentifiedTextExpectations(
    calculationNeed,
    "requiredCalculations",
    "/calculationNeed/requiredCalculations",
    contextIssues,
    structuredAuthorityRequired,
  );
  const prohibitedCalculations = readIdentifiedTextExpectations(
    calculationNeed,
    "prohibitedCalculations",
    "/calculationNeed/prohibitedCalculations",
    contextIssues,
    structuredAuthorityRequired,
  );
  const programPlanningRequirements = readIdentifiedObjectExpectations(
    handoffArtifact,
    "programPlanningRequirements",
    contextIssues,
    structuredAuthorityRequired,
  );
  const expectedOutputs = readIdentifiedObjectExpectations(
    handoffArtifact,
    "expectedOutputs",
    contextIssues,
    structuredAuthorityRequired,
  );
  const blockers = readIdentifiedObjectExpectations(
    handoffArtifact,
    "blockers",
    contextIssues,
    structuredAuthorityRequired,
  );
  const executionMaterializations = readExecutionMaterializationExpectations(
    calculationNeed,
    contextIssues,
    readNonEmptyString(calculationNeed?.status) === "bounded_calculation_required",
  );
  const executionBindings = readExecutionBindingExpectations(
    handoffArtifact,
    contextIssues,
    readNonEmptyString(calculationNeed?.status) === "bounded_calculation_required",
    {
      calculationIds: new Set(authorizedCalculations.map((entry) => entry.id)),
      materializationIds: new Set(executionMaterializations.map((entry) => entry.id)),
      outputIds: new Set(expectedOutputs.map((entry) => entry.id)),
    },
  );
  const prohibitedIdSet = new Set(prohibitedCalculations.map((entry) => entry.id));
  for (const authorized of authorizedCalculations) {
    if (prohibitedIdSet.has(authorized.id)) {
      contextIssues.push(
        `accepted Handoff reuses ${authorized.id} as both an authorized and prohibited calculation id`,
      );
    }
  }

  for (const [index, rawEntry] of readContextArray(
    handoffArtifact,
    "repairRoutes",
    contextIssues,
    true,
  ).entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      contextIssues.push(`accepted Handoff repairRoutes[${index}] must be an object`);
      continue;
    }
    const routeId = readNonEmptyString(entry.routeId);
    const condition = readNonEmptyString(entry.condition);
    const route = readNonEmptyString(entry.route);
    const rationale = readNonEmptyString(entry.rationale);
    const preserve = readNonEmptyString(entry.preserve);
    for (const [field, value] of Object.entries({
      routeId,
      condition,
      route,
      rationale,
      preserve,
    })) {
      if (!value) {
        contextIssues.push(`accepted Handoff repairRoutes[${index}].${field} must be non-empty`);
      }
    }
    if (routeId && repairRouteIds.has(routeId)) {
      contextIssues.push(`accepted Handoff repairRoutes contains duplicate routeId ${routeId}`);
    }
    if (!routeId || !condition || !route || !rationale || !preserve || repairRouteIds.has(routeId)) {
      continue;
    }
    repairRouteIds.add(routeId);
    repairRoutes.push({ routeId, condition, route, rationale, preserve });
  }

  for (const [index, rawEntry] of readContextArray(
    handoffArtifact,
    "validationGates",
    contextIssues,
    true,
  ).entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      contextIssues.push(`accepted Handoff validationGates[${index}] must be an object`);
      continue;
    }
    const id = readNonEmptyString(entry.id);
    const gate = readNonEmptyString(entry.gate);
    const passCondition = readNonEmptyString(entry.passCondition);
    const repairRouteId = readNonEmptyString(entry.repairRouteId);
    for (const [field, value] of Object.entries({ id, gate, passCondition, repairRouteId })) {
      if (!value) {
        contextIssues.push(`accepted Handoff validationGates[${index}].${field} must be non-empty`);
      }
    }
    if (id && validationGateIds.has(id)) {
      contextIssues.push(`accepted Handoff validationGates contains duplicate id ${id}`);
    }
    if (!id || !gate || !passCondition || !repairRouteId || validationGateIds.has(id)) {
      continue;
    }
    validationGateIds.add(id);
    validationGates.push({ id, gate, passCondition, repairRouteId });
  }

  for (const [index, rawEntry] of readContextArray(
    handoffArtifact,
    "conflicts",
    contextIssues,
    false,
  ).entries()) {
    const entry = asRecord(rawEntry);
    if (!entry) {
      contextIssues.push(`accepted Handoff conflicts[${index}] must be an object`);
      continue;
    }
    const id = readNonEmptyString(entry.id);
    const disposition = readNonEmptyString(entry.disposition);
    const rationale = readNonEmptyString(entry.rationale);
    const owningRepairStage = readNonEmptyString(entry.owningRepairStage);
    const repairRouteId = readNonEmptyString(entry.repairRouteId);
    for (const [field, value] of Object.entries({
      id,
      disposition,
      rationale,
      owningRepairStage,
      repairRouteId,
    })) {
      if (!value) {
        contextIssues.push(`accepted Handoff conflicts[${index}].${field} must be non-empty`);
      }
    }
    if (id && conflictIds.has(id)) {
      contextIssues.push(`accepted Handoff conflicts contains duplicate id ${id}`);
    }
    if (
      !id ||
      !disposition ||
      !rationale ||
      !owningRepairStage ||
      !repairRouteId ||
      conflictIds.has(id)
    ) {
      continue;
    }
    conflictIds.add(id);
    conflicts.push({ id, disposition, rationale, owningRepairStage, repairRouteId });
  }

  for (const gate of validationGates) {
    if (!repairRouteIds.has(gate.repairRouteId)) {
      contextIssues.push(
        `accepted Handoff validationGate ${gate.id} references missing repairRouteId ${gate.repairRouteId}`,
      );
    }
  }
  for (const conflict of conflicts) {
    if (!repairRouteIds.has(conflict.repairRouteId)) {
      contextIssues.push(
        `accepted Handoff conflict ${conflict.id} references missing repairRouteId ${conflict.repairRouteId}`,
      );
    }
  }

  // Every dedicated id the Handoff itself defines is a Handoff id too: a plan may carry a
  // gate, route, conflict, calculation, requirement, output, blocker, materialization, or
  // binding id literally on any surface, and such an id is never a stale artifact id.
  const handoffInputArtifactIds = readHandoffInputArtifactIds(
    handoffArtifact,
    [
      ...(options?.handoffInputArtifactAliasIds ?? []),
      ...validationGates.map((entry) => entry.id),
      ...repairRoutes.map((entry) => entry.routeId),
      ...conflicts.map((entry) => entry.id),
      ...authorizedCalculations.map((entry) => entry.id),
      ...prohibitedCalculations.map((entry) => entry.id),
      ...programPlanningRequirements.map((entry) => entry.id),
      ...expectedOutputs.map((entry) => entry.id),
      ...blockers.map((entry) => entry.id),
      ...executionMaterializations.map((entry) => entry.id),
      ...executionBindings.map((entry) => entry.id),
    ],
  );

  return {
    structuredAuthorityRequired,
    structuredAuthoritySha256,
    currentRunDisposition,
    promotionAllowed,
    authorizedCalculations,
    prohibitedCalculations,
    programPlanningRequirements,
    expectedOutputs,
    blockers,
    executionMaterializations,
    executionBindings,
    validationGates,
    repairRoutes,
    conflicts,
    contextIssues,
    ...(handoffInputArtifactIds ? { handoffInputArtifactIds } : {}),
  };
}

// The exact id set the accepted Handoff call registered: every inputFileRoles artifactId,
// every id its coverageManifest classified (the complete current-call id set of that
// call), and the transport aliases of that call. Undefined when the Handoff carries no
// non-empty inputFileRoles, which disables the requiredLocalInputs id gate.
function readHandoffInputArtifactIds(
  handoffArtifact: Record<string, unknown>,
  aliasIds: string[],
): string[] | undefined {
  const inputFileRoles = Array.isArray(handoffArtifact.inputFileRoles)
    ? handoffArtifact.inputFileRoles
    : [];
  const roleIds = inputFileRoles
    .map((entry) => readNonEmptyString(asRecord(entry)?.artifactId))
    .filter(Boolean);
  if (!roleIds.length) return undefined;
  const coverageIds = (Array.isArray(handoffArtifact.coverageManifest)
    ? handoffArtifact.coverageManifest
    : [])
    .map((entry) => readNonEmptyString(asRecord(entry)?.artifactId))
    .filter(Boolean);
  return [...new Set([
    ...roleIds,
    ...coverageIds,
    ...aliasIds.map((id) => readNonEmptyString(id)).filter(Boolean),
  ])];
}

function normalizeCoverageText(value: string): string {
  return value.normalize("NFC").trim().replace(/\s+/gu, " ");
}

function containsNormalizedExactText(text: string, expected: string): boolean {
  const normalizedExpected = normalizeCoverageText(expected);
  return Boolean(normalizedExpected) && normalizeCoverageText(text).includes(normalizedExpected);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsExactIdentifier(text: string, identifier: string): boolean {
  if (!identifier) return false;
  const identifierCharacter = String.raw`\p{L}\p{N}_\-\u2010-\u2015`;
  return new RegExp(
    `(?:^|[^${identifierCharacter}])${escapeRegExp(identifier)}(?=$|[^${identifierCharacter}])`,
    "u",
  ).test(text);
}

export const PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS = [
  "authorized_calculation",
  "prohibited_calculation",
  "program_requirement",
  "expected_output",
  "blocker",
  "execution_materialization",
  "execution_binding",
  "validation_gate",
  "repair_route",
  "conflict",
] as const satisfies readonly ResearchProgramPlanHandoffCoverageKind[];

const PROGRAM_PLAN_HANDOFF_COVERAGE_KIND_SET = new Set<string>(
  PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS,
);

function normalizedIdentifierArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(readNonEmptyString).filter(Boolean);
}

export function normalizeProgramPlanAuthorityBoundary(
  value: unknown,
): ResearchProgramPlanAuthorityBoundary | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  return {
    currentRunDisposition: readNonEmptyString(record.currentRunDisposition),
    promotionAllowed: record.promotionAllowed === true,
    authorizedCalculationIds: normalizedIdentifierArray(record.authorizedCalculationIds),
    prohibitedCalculationIds: normalizedIdentifierArray(record.prohibitedCalculationIds),
    executionBindingIds: normalizedIdentifierArray(record.executionBindingIds),
  };
}

export function normalizeProgramPlanHandoffCoverage(
  value: unknown,
): ResearchProgramPlanHandoffCoverageEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((rawEntry) => {
    const entry = asRecord(rawEntry);
    if (!entry) return [];
    const kind = readNonEmptyString(entry.kind);
    if (!PROGRAM_PLAN_HANDOFF_COVERAGE_KIND_SET.has(kind)) return [];
    return [{
      kind: kind as ResearchProgramPlanHandoffCoverageKind,
      id: readNonEmptyString(entry.id),
      sourceRefs: normalizedIdentifierArray(entry.sourceRefs),
      planRefs: normalizedIdentifierArray(entry.planRefs),
    }];
  });
}

export function normalizeProgramPlanStepAuthorityBindings(
  value: Record<string, unknown>,
): Pick<
  ResearchProgramPlanStep,
  "authorizedCalculationIds" | "materializationIds" | "outputIds" | "executionBindingIds"
> {
  return {
    authorizedCalculationIds: normalizedIdentifierArray(value.authorizedCalculationIds),
    materializationIds: normalizedIdentifierArray(value.materializationIds),
    outputIds: normalizedIdentifierArray(value.outputIds),
    executionBindingIds: normalizedIdentifierArray(value.executionBindingIds),
  };
}

interface ProgramPlanCoverageSurfaces {
  gateTexts: string[];
  routeTexts: string[];
  conflictTexts: string[];
}

function pushString(target: string[], value: unknown): void {
  const text = readNonEmptyString(value);
  if (text) target.push(text);
}

function pushStringArray(target: string[], value: unknown): void {
  if (!Array.isArray(value)) return;
  for (const entry of value) pushString(target, entry);
}

function collectProgramPlanCoverageSurfaces(
  artifactJson: Record<string, unknown>,
): ProgramPlanCoverageSurfaces {
  const gateTexts: string[] = [];
  const routeTexts: string[] = [];
  const conflictTexts: string[] = [];
  const programSteps = Array.isArray(artifactJson.programSteps) ? artifactJson.programSteps : [];

  for (const rawStep of programSteps) {
    const step = asRecord(rawStep);
    if (!step) continue;
    for (const field of ["goal", "codeScope"] as const) {
      pushString(gateTexts, step[field]);
      pushString(conflictTexts, step[field]);
    }
    for (const field of ["expectedOutputs", "acceptanceChecks"] as const) {
      pushStringArray(gateTexts, step[field]);
      pushStringArray(conflictTexts, step[field]);
    }
    pushString(routeTexts, step.fallback);
    pushString(conflictTexts, step.fallback);
  }

  for (const field of [
    "finalOutputs",
    "globalConstraints",
    "implementationStrategy",
    "requiredDataBindings",
    "implementationConstraints",
    "expectedOutputs",
    "smokeTestChecklist",
  ] as const) {
    pushStringArray(gateTexts, artifactJson[field]);
    pushStringArray(conflictTexts, artifactJson[field]);
  }

  const publicationGate = asRecord(artifactJson.publicationViabilityGate);
  for (const field of ["manuscriptDraftingRequirements", "blockingConditions"] as const) {
    pushStringArray(gateTexts, publicationGate?.[field]);
    pushStringArray(conflictTexts, publicationGate?.[field]);
  }
  pushStringArray(routeTexts, publicationGate?.repairRoutes);
  pushStringArray(conflictTexts, publicationGate?.repairRoutes);

  return { gateTexts, routeTexts, conflictTexts };
}

function validateHandoffCoverage(
  artifactJson: Record<string, unknown>,
  context: ProgramPlanValidationContext,
  issues: string[],
): void {
  issues.push(...context.contextIssues.map((issue) => `Program Plan validation context: ${issue}.`));
  const { gateTexts, routeTexts, conflictTexts } = collectProgramPlanCoverageSurfaces(artifactJson);
  const coveredRepairRouteIds = new Set<string>();

  for (const repairRoute of context.repairRoutes) {
    const idCovered = routeTexts.some((text) => containsExactIdentifier(text, repairRoute.routeId));
    const exactConditionAndRouteCovered = routeTexts.some((text) =>
      containsNormalizedExactText(text, repairRoute.condition) &&
      containsNormalizedExactText(text, repairRoute.route)
    );
    if (idCovered || exactConditionAndRouteCovered) {
      coveredRepairRouteIds.add(repairRoute.routeId);
      continue;
    }
    issues.push(
      `Handoff repairRoutes routeId ${repairRoute.routeId} is uncovered; include the exact routeId in programSteps[].fallback or publicationViabilityGate.repairRoutes, or preserve its exact condition and route ${JSON.stringify(repairRoute.route)} in one route-bearing entry.`,
    );
  }

  for (const gate of context.validationGates) {
    const idCovered = gateTexts.some((text) => containsExactIdentifier(text, gate.id));
    const exactConditionAndRouteCovered =
      gateTexts.some((text) => containsNormalizedExactText(text, gate.passCondition)) &&
      coveredRepairRouteIds.has(gate.repairRouteId);
    if (!idCovered && !exactConditionAndRouteCovered) {
      issues.push(
        `Handoff validationGates id ${gate.id} is uncovered; include the exact id in a step/output/check/blocker field, or preserve its exact passCondition and linked repair route ${gate.repairRouteId}.`,
      );
    }
  }

  for (const conflict of context.conflicts) {
    const idCovered = conflictTexts.some((text) => containsExactIdentifier(text, conflict.id));
    const exactDispositionAndRouteCovered =
      conflictTexts.some((text) =>
        containsNormalizedExactText(text, conflict.disposition) &&
        containsNormalizedExactText(text, conflict.owningRepairStage)
      ) && coveredRepairRouteIds.has(conflict.repairRouteId);
    if (!idCovered && !exactDispositionAndRouteCovered) {
      issues.push(
        `Handoff conflicts id ${conflict.id} is uncovered; include the exact id in a step/constraint/blocker/route field, or preserve its exact disposition, owningRepairStage, and linked repair route ${conflict.repairRouteId}.`,
      );
    }
  }
}

function validateIdentifierArray(
  value: unknown,
  fieldPath: string,
  issues: string[],
): string[] {
  if (!Array.isArray(value)) {
    issues.push(`${fieldPath} must be an array.`);
    return [];
  }
  const result: string[] = [];
  const seen = new Set<string>();
  value.forEach((rawEntry, index) => {
    const entry = readNonEmptyString(rawEntry);
    if (!entry) {
      issues.push(`${fieldPath}[${index}] must be a non-empty string.`);
      return;
    }
    if (seen.has(entry)) {
      issues.push(`${fieldPath} contains duplicate id ${entry}.`);
      return;
    }
    seen.add(entry);
    result.push(entry);
  });
  return result;
}

function validateExactIdentifierSet(
  actual: string[],
  expected: string[],
  fieldPath: string,
  issues: string[],
): void {
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  for (const id of expected) {
    if (!actualSet.has(id)) issues.push(`${fieldPath} is missing required id ${id}.`);
  }
  for (const id of actual) {
    if (!expectedSet.has(id)) issues.push(`${fieldPath} contains unknown id ${id}.`);
  }
}

function validateProgramStepAuthorityBindings(
  artifactJson: Record<string, unknown>,
  context: ProgramPlanValidationContext,
  issues: string[],
): void {
  const programSteps = Array.isArray(artifactJson.programSteps) ? artifactJson.programSteps : [];
  const prohibitedIds = new Set(context.prohibitedCalculations.map((entry) => entry.id));
  const bindingsById = new Map(context.executionBindings.map((entry) => [entry.id, entry] as const));
  const bindingOwners = new Map<string, number>();
  const stepBindings: Array<{
    executionBindingIds: string[];
    authorizedCalculationIds: string[];
    materializationIds: string[];
    outputIds: string[];
  }> = [];

  for (const [stepIndex, rawStep] of programSteps.entries()) {
    const step = asRecord(rawStep);
    if (!step) continue;
    const values = {
      executionBindingIds: validateIdentifierArray(
        step.executionBindingIds,
        `programSteps[${stepIndex}].executionBindingIds`,
        issues,
      ),
      authorizedCalculationIds: validateIdentifierArray(
        step.authorizedCalculationIds,
        `programSteps[${stepIndex}].authorizedCalculationIds`,
        issues,
      ),
      materializationIds: validateIdentifierArray(
        step.materializationIds,
        `programSteps[${stepIndex}].materializationIds`,
        issues,
      ),
      outputIds: validateIdentifierArray(
        step.outputIds,
        `programSteps[${stepIndex}].outputIds`,
        issues,
      ),
    };
    stepBindings[stepIndex] = values;
    for (const id of values.authorizedCalculationIds) {
      if (prohibitedIds.has(id)) {
        issues.push(
          `programSteps[${stepIndex}].authorizedCalculationIds must not authorize prohibited calculation id ${id}.`,
        );
      }
    }
    for (const bindingId of values.executionBindingIds) {
      if (bindingOwners.has(bindingId)) {
        issues.push(
          `programSteps[${stepIndex}].executionBindingIds duplicates id ${bindingId} already owned by programSteps[${bindingOwners.get(bindingId)}].executionBindingIds.`,
        );
      } else {
        bindingOwners.set(bindingId, stepIndex);
      }
    }
  }

  validateExactIdentifierSet(
    [...bindingOwners.keys()],
    context.executionBindings.map((entry) => entry.id),
    "programSteps[].executionBindingIds",
    issues,
  );
  for (const [stepIndex, values] of stepBindings.entries()) {
    if (!values) continue;
    const expectedProjection = {
      authorizedCalculationIds: new Set<string>(),
      materializationIds: new Set<string>(),
      outputIds: new Set<string>(),
    };
    for (const bindingId of values.executionBindingIds) {
      const binding = bindingsById.get(bindingId);
      if (!binding) continue;
      binding.calculationIds.forEach((id) => expectedProjection.authorizedCalculationIds.add(id));
      binding.materializationIds.forEach((id) => expectedProjection.materializationIds.add(id));
      binding.outputIds.forEach((id) => expectedProjection.outputIds.add(id));
    }
    for (const field of ["authorizedCalculationIds", "materializationIds", "outputIds"] as const) {
      validateExactIdentifierSet(
        values[field],
        [...expectedProjection[field]],
        `programSteps[${stepIndex}].${field} projection from executionBindingIds`,
        issues,
      );
    }
  }

  // Setup, aggregation, and validation-only steps remain valid by carrying four
  // explicit empty arrays. CALC/MAT/OUT membership is an exact projection of
  // API-authored execution bindings, so local code never invents the grouping.
}

interface ExpectedStructuredCoverageEntry {
  kind: ResearchProgramPlanHandoffCoverageKind;
  id: string;
  sourceRefs: string[];
  exactPlanText?: string;
}

function expectedStructuredCoverage(
  context: ProgramPlanValidationContext,
): ExpectedStructuredCoverageEntry[] {
  return [
    ...context.authorizedCalculations.map((entry) => ({
      kind: "authorized_calculation" as const,
      id: entry.id,
      sourceRefs: [entry.sourceRef],
    })),
    ...context.prohibitedCalculations.map((entry) => ({
      kind: "prohibited_calculation" as const,
      id: entry.id,
      sourceRefs: [entry.sourceRef],
      exactPlanText: entry.text,
    })),
    ...context.programPlanningRequirements.map((entry) => ({
      kind: "program_requirement" as const,
      id: entry.id,
      sourceRefs: [entry.sourceRef],
    })),
    ...context.expectedOutputs.map((entry) => ({
      kind: "expected_output" as const,
      id: entry.id,
      sourceRefs: [entry.sourceRef],
    })),
    ...context.blockers.map((entry) => ({
      kind: "blocker" as const,
      id: entry.id,
      sourceRefs: [entry.sourceRef],
    })),
    ...context.executionMaterializations.map((entry) => ({
      kind: "execution_materialization" as const,
      id: entry.id,
      sourceRefs: entry.requirementRefs,
    })),
    ...context.executionBindings.map((entry) => ({
      kind: "execution_binding" as const,
      id: entry.id,
      sourceRefs: [entry.sourceRef],
    })),
    ...context.validationGates.map((entry, index) => ({
      kind: "validation_gate" as const,
      id: entry.id,
      sourceRefs: [`/validationGates/${index}`],
    })),
    ...context.repairRoutes.map((entry, index) => ({
      kind: "repair_route" as const,
      id: entry.routeId,
      sourceRefs: [`/repairRoutes/${index}`],
    })),
    ...context.conflicts.map((entry, index) => ({
      kind: "conflict" as const,
      id: entry.id,
      sourceRefs: [`/conflicts/${index}`],
    })),
  ];
}

// Mechanical statement of every handoffCoverage entry the validator will require, in the
// exact kind/id/sourceRefs vocabulary of the contract, so the authoring call can mirror it
// instead of guessing pointer forms. Prohibited entries also state the exact text their
// planRefs must resolve to.
export function describeProgramPlanExpectedCoverage(
  context: ProgramPlanValidationContext,
): string[] {
  return expectedStructuredCoverage(context).map((entry) => {
    const base = `${entry.kind} id=${entry.id} sourceRefs=${JSON.stringify(entry.sourceRefs)}`;
    return entry.exactPlanText !== undefined
      ? `${base} planRefs must resolve to this exact text: ${JSON.stringify(entry.exactPlanText)}`
      : base;
  });
}

function resolveJsonPointer(
  root: Record<string, unknown>,
  pointer: string,
): { found: boolean; value?: unknown } {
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
    if (!record || !Object.prototype.hasOwnProperty.call(record, segment)) {
      return { found: false };
    }
    current = record[segment];
  }
  return { found: true, value: current };
}

const stepArrayPlanRef = (field: string): RegExp =>
  new RegExp(`^/programSteps/\\d+/${field}/\\d+$`, "u");

// Every handoffCoverage kind may bind only to the Program Plan surfaces listed here.
// `surfaces` is the human-readable pointer template printed into the authoring prompt
// (N and M are array indexes); `pattern` is the mechanical rule the validator applies.
// The two must stay in step: a surface the pattern rejects would be advertised but
// unusable, and a pattern branch without a surface would be learnable only by rejection.
export const STRUCTURED_PLAN_REF_SURFACES: Record<
  ResearchProgramPlanHandoffCoverageKind,
  { surfaces: readonly string[]; pattern: RegExp }
> = {
  authorized_calculation: {
    surfaces: [
      "/programSteps/N/authorizedCalculationIds/M",
    ],
    pattern: stepArrayPlanRef("authorizedCalculationIds"),
  },
  prohibited_calculation: {
    surfaces: [
      "/globalConstraints/N",
      "/implementationConstraints/N",
      "/smokeTestChecklist/N",
      "/programSteps/N/acceptanceChecks/M",
      "/publicationViabilityGate/blockingConditions/N",
    ],
    pattern: /^(?:\/(?:globalConstraints|implementationConstraints|smokeTestChecklist)\/\d+|\/programSteps\/\d+\/acceptanceChecks\/\d+|\/publicationViabilityGate\/blockingConditions\/\d+)$/u,
  },
  program_requirement: {
    surfaces: [
      "/globalConstraints/N",
      "/implementationConstraints/N",
      "/smokeTestChecklist/N",
      "/requiredDataBindings/N",
      "/expectedOutputs/N",
      "/finalOutputs/N",
      "/programSteps/N/goal",
      "/programSteps/N/codeScope",
      "/programSteps/N/expectedOutputs/M",
      "/programSteps/N/acceptanceChecks/M",
    ],
    pattern: /^(?:\/(?:globalConstraints|implementationConstraints|smokeTestChecklist|requiredDataBindings|expectedOutputs|finalOutputs)\/\d+|\/programSteps\/\d+\/(?:goal|codeScope|expectedOutputs\/\d+|acceptanceChecks\/\d+))$/u,
  },
  expected_output: {
    surfaces: [
      "/programSteps/N/outputIds/M",
    ],
    pattern: stepArrayPlanRef("outputIds"),
  },
  blocker: {
    surfaces: [
      "/globalConstraints/N",
      "/implementationConstraints/N",
      "/programSteps/N/fallback",
      "/publicationViabilityGate/blockingConditions/N",
    ],
    pattern: /^(?:\/(?:globalConstraints|implementationConstraints)\/\d+|\/programSteps\/\d+\/fallback|\/publicationViabilityGate\/blockingConditions\/\d+)$/u,
  },
  execution_materialization: {
    surfaces: [
      "/programSteps/N/materializationIds/M",
    ],
    pattern: stepArrayPlanRef("materializationIds"),
  },
  execution_binding: {
    surfaces: [
      "/programSteps/N/executionBindingIds/M",
    ],
    pattern: stepArrayPlanRef("executionBindingIds"),
  },
  validation_gate: {
    surfaces: [
      "/smokeTestChecklist/N",
      "/programSteps/N/goal",
      "/programSteps/N/codeScope",
      "/programSteps/N/expectedOutputs/M",
      "/programSteps/N/acceptanceChecks/M",
      "/publicationViabilityGate/manuscriptDraftingRequirements/N",
      "/publicationViabilityGate/blockingConditions/N",
    ],
    pattern: /^(?:\/smokeTestChecklist\/\d+|\/programSteps\/\d+\/(?:goal|codeScope|expectedOutputs\/\d+|acceptanceChecks\/\d+)|\/publicationViabilityGate\/(?:manuscriptDraftingRequirements|blockingConditions)\/\d+)$/u,
  },
  repair_route: {
    surfaces: [
      "/programSteps/N/fallback",
      "/publicationViabilityGate/repairRoutes/N",
    ],
    pattern: /^(?:\/programSteps\/\d+\/fallback|\/publicationViabilityGate\/repairRoutes\/\d+)$/u,
  },
  conflict: {
    surfaces: [
      "/globalConstraints/N",
      "/implementationConstraints/N",
      "/requiredDataBindings/N",
      "/programSteps/N/goal",
      "/programSteps/N/codeScope",
      "/programSteps/N/fallback",
      "/programSteps/N/acceptanceChecks/M",
      "/publicationViabilityGate/blockingConditions/N",
      "/publicationViabilityGate/repairRoutes/N",
    ],
    pattern: /^(?:\/(?:globalConstraints|implementationConstraints|requiredDataBindings)\/\d+|\/programSteps\/\d+\/(?:goal|codeScope|fallback|acceptanceChecks\/\d+)|\/publicationViabilityGate\/(?:blockingConditions|repairRoutes)\/\d+)$/u,
  },
};

export function isAllowedStructuredPlanRef(
  kind: ResearchProgramPlanHandoffCoverageKind,
  pointer: string,
): boolean {
  return STRUCTURED_PLAN_REF_SURFACES[kind]?.pattern.test(pointer) ?? false;
}

// One line per handoffCoverage kind naming the plan surfaces its planRefs may address,
// so the authoring call learns the binding-surface rule from the prompt instead of from
// a rejection.
export function describeProgramPlanAllowedPlanRefSurfaces(): string[] {
  return PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS.map(
    (kind) => `${kind}: ${STRUCTURED_PLAN_REF_SURFACES[kind].surfaces.join(", ")}`,
  );
}

function validateStructuredHandoffCoverage(
  artifactJson: Record<string, unknown>,
  context: ProgramPlanValidationContext,
  issues: string[],
): void {
  const expected = expectedStructuredCoverage(context);
  const expectedByKey = new Map<string, ExpectedStructuredCoverageEntry>(
    expected.map((entry) => [`${entry.kind}:${entry.id}`, entry] as const),
  );
  const rawCoverage = artifactJson.handoffCoverage;
  if (!Array.isArray(rawCoverage)) {
    issues.push("handoffCoverage must be an array for a structured Handoff authority contract.");
    return;
  }
  const seen = new Set<string>();
  for (const [index, rawEntry] of rawCoverage.entries()) {
    const entry = asRecord(rawEntry);
    const prefix = `handoffCoverage[${index}]`;
    if (!entry) {
      issues.push(`${prefix} must be an object.`);
      continue;
    }
    const kind = readNonEmptyString(entry.kind);
    const id = readNonEmptyString(entry.id);
    if (!PROGRAM_PLAN_HANDOFF_COVERAGE_KIND_SET.has(kind)) {
      issues.push(`${prefix}.kind must be a recognized structured coverage kind.`);
      continue;
    }
    if (!id) {
      issues.push(`${prefix}.id must be a non-empty string.`);
      continue;
    }
    const typedKind = kind as ResearchProgramPlanHandoffCoverageKind;
    const key = `${typedKind}:${id}`;
    if (seen.has(key)) {
      issues.push(`handoffCoverage contains duplicate entry ${key}.`);
      continue;
    }
    seen.add(key);
    const expectedEntry = expectedByKey.get(key);
    if (!expectedEntry) {
      issues.push(`handoffCoverage contains unknown entry ${key}.`);
    }
    const sourceRefs = validateIdentifierArray(entry.sourceRefs, `${prefix}.sourceRefs`, issues);
    if (expectedEntry) {
      validateExactIdentifierSet(
        sourceRefs,
        expectedEntry.sourceRefs,
        `${prefix}.sourceRefs`,
        issues,
      );
    }
    const planRefs = validateIdentifierArray(entry.planRefs, `${prefix}.planRefs`, issues);
    if (!planRefs.length) issues.push(`${prefix}.planRefs must not be empty.`);
    for (const [planRefIndex, planRef] of planRefs.entries()) {
      if (!isAllowedStructuredPlanRef(typedKind, planRef)) {
        issues.push(`${prefix}.planRefs[${planRefIndex}] is not an allowed ${typedKind} binding surface.`);
        continue;
      }
      const resolved = resolveJsonPointer(artifactJson, planRef);
      if (!resolved.found) {
        issues.push(`${prefix}.planRefs[${planRefIndex}] does not resolve in the Program Plan.`);
        continue;
      }
      const resolvedText = readNonEmptyString(resolved.value);
      // An upstream entry without a leading ID is identified by its JSON pointer. When the
      // contract also pins the exact upstream text, that verbatim copy is the binding and the
      // pointer cannot additionally appear inside it, so the copy alone satisfies the id.
      const pointerIdentifiedExactText =
        expectedEntry?.exactPlanText !== undefined && expectedEntry.sourceRefs.includes(id);
      if (
        !resolvedText ||
        (!pointerIdentifiedExactText && !containsExactIdentifier(resolvedText, id))
      ) {
        issues.push(`${prefix}.planRefs[${planRefIndex}] must resolve to text containing exact id ${id}.`);
      } else if (
        expectedEntry?.exactPlanText !== undefined &&
        resolvedText !== expectedEntry.exactPlanText
      ) {
        issues.push(
          `${prefix}.planRefs[${planRefIndex}] must preserve the exact prohibited calculation text from ${expectedEntry.sourceRefs[0]}.`,
        );
      }
    }
  }
  for (const entry of expected) {
    const key = `${entry.kind}:${entry.id}`;
    if (!seen.has(key)) issues.push(`handoffCoverage is missing required entry ${key}.`);
  }
}

function validateStructuredAuthorityBoundary(
  artifactJson: Record<string, unknown>,
  context: ProgramPlanValidationContext,
  issues: string[],
): void {
  const boundary = asRecord(artifactJson.authorityBoundary);
  if (!boundary) {
    issues.push("authorityBoundary must be an object for a structured Handoff authority contract.");
  } else {
    const disposition = readNonEmptyString(boundary.currentRunDisposition);
    if (disposition !== context.currentRunDisposition) {
      issues.push(
        `authorityBoundary.currentRunDisposition must exactly match ${context.currentRunDisposition}.`,
      );
    }
    if (typeof boundary.promotionAllowed !== "boolean") {
      issues.push("authorityBoundary.promotionAllowed must be a boolean.");
    } else if (
      typeof context.promotionAllowed === "boolean" &&
      boundary.promotionAllowed !== context.promotionAllowed
    ) {
      issues.push(`authorityBoundary.promotionAllowed must be ${context.promotionAllowed}.`);
    }
    const authorizedIds = validateIdentifierArray(
      boundary.authorizedCalculationIds,
      "authorityBoundary.authorizedCalculationIds",
      issues,
    );
    validateExactIdentifierSet(
      authorizedIds,
      context.authorizedCalculations.map((entry) => entry.id),
      "authorityBoundary.authorizedCalculationIds",
      issues,
    );
    const prohibitedIds = validateIdentifierArray(
      boundary.prohibitedCalculationIds,
      "authorityBoundary.prohibitedCalculationIds",
      issues,
    );
    validateExactIdentifierSet(
      prohibitedIds,
      context.prohibitedCalculations.map((entry) => entry.id),
      "authorityBoundary.prohibitedCalculationIds",
      issues,
    );
    const executionBindingIds = validateIdentifierArray(
      boundary.executionBindingIds,
      "authorityBoundary.executionBindingIds",
      issues,
    );
    validateExactIdentifierSet(
      executionBindingIds,
      context.executionBindings.map((entry) => entry.id),
      "authorityBoundary.executionBindingIds",
      issues,
    );
  }

  const publicationGate = asRecord(artifactJson.publicationViabilityGate);
  if (publicationGate) {
    const publicationDisposition = readNonEmptyString(publicationGate.currentRunDisposition);
    if (publicationDisposition !== context.currentRunDisposition) {
      issues.push(
        `publicationViabilityGate.currentRunDisposition must exactly match ${context.currentRunDisposition}.`,
      );
    }
    if (typeof publicationGate.promotionAllowed !== "boolean") {
      issues.push("publicationViabilityGate.promotionAllowed must be a boolean.");
    } else if (
      typeof context.promotionAllowed === "boolean" &&
      publicationGate.promotionAllowed !== context.promotionAllowed
    ) {
      issues.push(`publicationViabilityGate.promotionAllowed must be ${context.promotionAllowed}.`);
    }
  }

  validateProgramStepAuthorityBindings(artifactJson, context, issues);
  validateStructuredHandoffCoverage(artifactJson, context, issues);
}

function validateNonEmptyStringArray(
  value: unknown,
  fieldPath: string,
  issues: string[],
): void {
  if (!Array.isArray(value)) {
    issues.push(`${fieldPath} must be an array.`);
    return;
  }
  if (!value.length) {
    issues.push(`${fieldPath} must not be empty.`);
    return;
  }
  value.forEach((entry, index) => {
    if (!readNonEmptyString(entry)) {
      issues.push(`${fieldPath}[${index}] must be a non-empty string.`);
    }
  });
}

export const PROGRAM_PLAN_REQUIRED_LOCAL_INPUT_MESSAGES = Object.freeze({
  staleArtifactId: (index: number, artifactId: string): string =>
    `requiredLocalInputs[${index}] cites artifact id ${artifactId}, which is not an artifact id registered by the Program Planning Handoff call; use an exact inputFileRoles artifactId from this call (or an exact portable file path), never an id from another run or session.`,
});

/**
 * An id-shaped top-level requiredLocalInputs entry: one token without whitespace, path
 * separators, or a file extension. Path-shaped entries take the existing missing-file
 * route at Program Data Preparation and prose entries stay semantic obligations; only
 * this shape can be a stale artifact id copied from another run.
 */
export function isProgramPlanArtifactIdShapedInput(value: string): boolean {
  const normalized = value.trim();
  if (!normalized || /\s/.test(normalized)) return false;
  if (/[\\/]/.test(normalized) || normalized.includes(".")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9_:-]*$/.test(normalized);
}

// Stale-id gate: a top-level requiredLocalInputs entry that is id-shaped must name an
// artifact id the Handoff call actually registered. Identity comparison only; a prose
// obligation or a portable path is never judged here.
function validateRequiredLocalInputArtifactIds(
  artifactJson: Record<string, unknown>,
  context: ProgramPlanValidationContext,
  issues: string[],
): void {
  if (!context.handoffInputArtifactIds?.length) return;
  if (!Array.isArray(artifactJson.requiredLocalInputs)) return;
  const known = new Set(context.handoffInputArtifactIds);
  artifactJson.requiredLocalInputs.forEach((rawEntry, index) => {
    const entry = readNonEmptyString(rawEntry);
    if (!entry || !isProgramPlanArtifactIdShapedInput(entry) || known.has(entry)) return;
    issues.push(PROGRAM_PLAN_REQUIRED_LOCAL_INPUT_MESSAGES.staleArtifactId(index, entry));
  });
}

/**
 * Mechanical Programming Plan contract only.
 *
 * This validator checks transport completeness and traceability fields. It
 * deliberately does not judge algorithms, physics, thresholds, claims, or
 * whether a proposed calculation is scientifically adequate.
 */
export function validateProgramPlanArtifactJson(
  artifactJson: Record<string, unknown>,
  validationContext?: ProgramPlanValidationContext,
): string[] {
  const issues: string[] = [];

  for (const field of ["title", "summary", "objective"]) {
    if (!readNonEmptyString(artifactJson[field])) {
      issues.push(`${field} must be a non-empty string.`);
    }
  }

  const programSteps = artifactJson.programSteps;
  if (!Array.isArray(programSteps) || !programSteps.length) {
    issues.push("programSteps must be a non-empty array.");
  } else {
    const seenStepIds = new Set<string>();
    programSteps.forEach((rawStep, index) => {
      const step = asRecord(rawStep);
      const prefix = `programSteps[${index}]`;
      if (!step) {
        issues.push(`${prefix} must be an object.`);
        return;
      }
      for (const field of ["id", "title", "goal", "codeScope", "fallback"]) {
        if (!readNonEmptyString(step[field])) {
          issues.push(`${prefix}.${field} must be a non-empty string.`);
        }
      }
      const stepId = readNonEmptyString(step.id);
      if (stepId) {
        if (seenStepIds.has(stepId)) {
          issues.push(`${prefix}.id duplicates ${stepId}.`);
        }
        seenStepIds.add(stepId);
      }
      validateNonEmptyStringArray(
        step.requiredLocalInputs,
        `${prefix}.requiredLocalInputs`,
        issues,
      );
      validateNonEmptyStringArray(
        step.expectedOutputs,
        `${prefix}.expectedOutputs`,
        issues,
      );
      validateNonEmptyStringArray(
        step.acceptanceChecks,
        `${prefix}.acceptanceChecks`,
        issues,
      );
    });
  }

  for (const field of [
    "finalOutputs",
    "globalConstraints",
    "implementationStrategy",
    "requiredLocalInputs",
    "requiredDataBindings",
    "implementationConstraints",
    "expectedOutputs",
    "smokeTestChecklist",
  ]) {
    validateNonEmptyStringArray(artifactJson[field], field, issues);
  }

  const publicationGate = asRecord(artifactJson.publicationViabilityGate);
  if (!publicationGate) {
    issues.push("publicationViabilityGate must be an object.");
  } else {
    for (const field of [
      "manuscriptDraftingRequirements",
      "blockingConditions",
      "repairRoutes",
    ]) {
      validateNonEmptyStringArray(
        publicationGate[field],
        `publicationViabilityGate.${field}`,
        issues,
      );
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(artifactJson, "revisionNote") &&
    typeof artifactJson.revisionNote !== "string"
  ) {
    issues.push("revisionNote must be a string when present.");
  }

  if (validationContext) {
    validateHandoffCoverage(artifactJson, validationContext, issues);
    if (validationContext.structuredAuthorityRequired) {
      validateStructuredAuthorityBoundary(artifactJson, validationContext, issues);
    }
    validateRequiredLocalInputArtifactIds(artifactJson, validationContext, issues);
  }

  return issues;
}
