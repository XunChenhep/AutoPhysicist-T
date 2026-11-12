import { createHash } from "node:crypto";
import { buildProgramPlanValidationContext } from "./programPlanArtifact.js";
import { asRecord, normalizedSet, stringArray } from "./workflow/text.js";
import {
  inspectPythonAst,
  rootGuaranteesEvidencePayload,
  rootGuaranteesWritePath,
} from "./workflow/pythonAst.js";

export type CodeGenerationCoverageKind =
  | "program_plan"
  | "execution_binding"
  | "materialization_smoke_test"
  | "validation_gate"
  | "repair_route"
  | "conflict";

export interface CodeGenerationOutputObligationExpectation {
  obligation: string;
  evidenceOutputs: string[];
}

export interface CodeGenerationSmokeExpectation {
  dataNeedId: string;
  artifactId: string;
  evidenceOutput: string;
  failureRoute: string;
}

export interface CodeGenerationGateExpectation {
  id: string;
  repairRouteId: string;
}

export interface CodeGenerationRouteExpectation {
  routeId: string;
  route: string;
}

export interface CodeGenerationConflictExpectation {
  id: string;
  repairRouteId: string;
}

export interface CodeGenerationProgramStepExpectation {
  id: string;
  requiredInputs: string[];
  acceptanceChecks: string[];
  executionBindingIds: string[];
}

export interface CodeGenerationExecutionBindingExpectation {
  id: string;
  purpose: string;
  calculationIds: string[];
  materializationIds: string[];
  outputIds: string[];
  ownerProgramStepId: string;
}

export interface CodeGenerationPlanCoverageExpectation {
  itemId: string;
  category: string;
  sourcePointer: string;
  status: "bound";
  handoffRefs: string[];
}

/**
 * Exact transport expectations copied from already accepted workflow artifacts.
 * No algorithm, formula, threshold, or scientific disposition is authored here.
 */
export interface CodeGenerationValidationContext {
  requiredModulePaths: string[];
  requiredInputArtifactIds: string[];
  mustReadArtifactIds: string[];
  programStepIds: string[];
  programSteps: CodeGenerationProgramStepExpectation[];
  executionBindings: CodeGenerationExecutionBindingExpectation[];
  programPlanCoverage: CodeGenerationPlanCoverageExpectation[];
  programOutputPaths: string[];
  completeOutputPaths: string[];
  runtimeRecordPaths: string[];
  outputObligationMappings: CodeGenerationOutputObligationExpectation[];
  materializationSmokeTests: CodeGenerationSmokeExpectation[];
  validationGates: CodeGenerationGateExpectation[];
  repairRoutes: CodeGenerationRouteExpectation[];
  conflicts: CodeGenerationConflictExpectation[];
  availableArtifactIds: string[];
  contextIssues: string[];
}

export interface CodeGenerationContractCoverageEntry {
  kind: CodeGenerationCoverageKind;
  id: string;
  modulePaths: string[];
  evidenceOutputs: string[];
  linkedRepairRouteId?: string;
  targetRoute?: string;
  executionPhase?: string;
  failureRoute?: string;
  calculationIds: string[];
  materializationIds: string[];
  outputIds: string[];
  purpose?: string;
}

function nonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizedPath(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isPortableRelativeFilePath(value: string): boolean {
  if (
    !value ||
    value !== value.trim() ||
    value.includes("\\") ||
    value.startsWith("/") ||
    value.startsWith("./") ||
    /^[A-Za-z]:\//.test(value)
  ) return false;
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return false;
  return /\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(parts.at(-1) ?? "");
}

function exactSetIssues(actual: string[], expected: string[], label: string): string[] {
  const actualNormalized = normalizedSet(actual);
  const expectedNormalized = normalizedSet(expected);
  const issues: string[] = [];
  const missing = expectedNormalized.filter((value) => !actualNormalized.includes(value));
  const extra = actualNormalized.filter((value) => !expectedNormalized.includes(value));
  if (missing.length) issues.push(`${label} is missing: ${missing.join(", ")}`);
  if (extra.length) issues.push(`${label} contains unexpected values: ${extra.join(", ")}`);
  if (actual.length !== actualNormalized.length) issues.push(`${label} contains duplicate or empty values`);
  return issues;
}

function readRequiredModulePath(value: unknown): string {
  if (typeof value === "string") return normalizedPath(value);
  const record = asRecord(value);
  return normalizedPath(record?.module ?? record?.path ?? record?.file);
}

function readOutputMappings(value: unknown, label: string, issues: string[]): CodeGenerationOutputObligationExpectation[] {
  if (!Array.isArray(value)) {
    issues.push(`${label} must be an array`);
    return [];
  }
  const mappings: CodeGenerationOutputObligationExpectation[] = [];
  const seen = new Set<string>();
  value.forEach((raw, index) => {
    const record = asRecord(raw);
    const obligation = nonEmptyString(record?.obligation);
    const evidenceOutputs = stringArray(record?.evidenceOutputs ?? record?.evidence_outputs).map(normalizedPath);
    if (!record || !obligation || !evidenceOutputs.length) {
      issues.push(`${label}[${index}] requires obligation and evidenceOutputs`);
      return;
    }
    const key = obligation;
    if (seen.has(key)) issues.push(`${label} repeats obligation ${obligation}`);
    seen.add(key);
    if (evidenceOutputs.length !== normalizedSet(evidenceOutputs).length) {
      issues.push(`${label}[${index}].evidenceOutputs contains duplicates`);
    }
    mappings.push({ obligation, evidenceOutputs });
  });
  return mappings;
}

function mappingSignature(mappings: CodeGenerationOutputObligationExpectation[]): string {
  return JSON.stringify(
    mappings
      .map((mapping) => ({
        obligation: mapping.obligation,
        evidenceOutputs: normalizedSet(mapping.evidenceOutputs),
      }))
      .sort((left, right) => left.obligation.localeCompare(right.obligation)),
  );
}

function collectArtifactIds(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    value.forEach((entry) => collectArtifactIds(entry, into));
    return;
  }
  const record = asRecord(value);
  if (!record) return;
  const artifactId = nonEmptyString(record.artifactId ?? record.artifact_id);
  if (artifactId) into.add(artifactId);
  Object.values(record).forEach((entry) => collectArtifactIds(entry, into));
}

export function codeGenerationCoverageKey(kind: CodeGenerationCoverageKind, id: string): string {
  const prefix = kind === "program_plan"
    ? "plan"
    : kind === "execution_binding"
      ? "execbind"
    : kind === "materialization_smoke_test"
      ? "smoke"
      : kind === "validation_gate"
        ? "gate"
        : kind === "repair_route"
          ? "route"
          : "conflict";
  return `${prefix}:${id}`;
}

export function expectedCodeGenerationCoverageKeys(context: CodeGenerationValidationContext): string[] {
  return [
    ...context.programPlanCoverage.map((entry) => codeGenerationCoverageKey("program_plan", entry.itemId)),
    ...context.executionBindings.map((entry) => codeGenerationCoverageKey("execution_binding", entry.id)),
    ...context.materializationSmokeTests.map((entry) =>
      codeGenerationCoverageKey("materialization_smoke_test", entry.dataNeedId)
    ),
    ...context.validationGates.map((entry) => codeGenerationCoverageKey("validation_gate", entry.id)),
    ...context.repairRoutes.map((entry) => codeGenerationCoverageKey("repair_route", entry.routeId)),
    ...context.conflicts.map((entry) => codeGenerationCoverageKey("conflict", entry.id)),
  ];
}

export function buildCodeGenerationValidationContext(options: {
  programDataPreparationArtifact: Record<string, unknown>;
  programPlanningHandoffArtifact: Record<string, unknown>;
  programmingPlanArtifact: Record<string, unknown>;
  availableArtifactIds?: string[];
}): CodeGenerationValidationContext {
  const contextIssues: string[] = [];
  const preparation = options.programDataPreparationArtifact;
  const handoff = asRecord(preparation.codeGenerationHandoff);
  const binding = asRecord(preparation.dataBindingManifest);
  if (!handoff) contextIssues.push("accepted Program Data Preparation codeGenerationHandoff must be an object");
  if (!binding) contextIssues.push("accepted Program Data Preparation dataBindingManifest must be an object");

  const readArtifactIdArray = (value: unknown, label: string): string[] => {
    if (!Array.isArray(value) || !value.length) {
      contextIssues.push(`${label} must be a non-empty array`);
      return [];
    }
    const artifactIds = value.map((entry, index) => {
      const artifactId = nonEmptyString(asRecord(entry)?.artifactId);
      if (!artifactId) contextIssues.push(`${label}[${index}].artifactId must be non-empty`);
      return artifactId;
    }).filter(Boolean);
    if (artifactIds.length !== normalizedSet(artifactIds).length) {
      contextIssues.push(`${label} contains duplicate artifact IDs`);
    }
    return artifactIds;
  };
  const requiredInputArtifactIds = readArtifactIdArray(
    binding?.required_inputs,
    "accepted Program Data Preparation dataBindingManifest.required_inputs",
  );
  const mustReadArtifactIds = readArtifactIdArray(
    handoff?.must_read,
    "accepted Code Generation Handoff must_read",
  );

  const requiredModuleValues = Array.isArray(handoff?.required_code_modules)
    ? handoff.required_code_modules
    : [];
  const requiredModulePaths = requiredModuleValues.map(readRequiredModulePath).filter(Boolean);
  if (!requiredModulePaths.length) contextIssues.push("accepted Code Generation Handoff required_code_modules must not be empty");
  if (requiredModulePaths.length !== normalizedSet(requiredModulePaths).length) {
    contextIssues.push("accepted Code Generation Handoff required_code_modules contains duplicates or empty entries");
  }

  const completeOutputPaths = stringArray(handoff?.output_contract).map(normalizedPath);
  if (!completeOutputPaths.length) contextIssues.push("accepted Code Generation Handoff output_contract must not be empty");
  if (completeOutputPaths.length !== normalizedSet(completeOutputPaths).length) {
    contextIssues.push("accepted Code Generation Handoff output_contract contains duplicates or empty entries");
  }
  completeOutputPaths.forEach((output, index) => {
    if (!isPortableRelativeFilePath(output)) {
      contextIssues.push(`accepted Code Generation Handoff output_contract[${index}] is not a portable file path`);
    }
  });

  const runtimeRecordValues = Array.isArray(handoff?.runtime_records) ? handoff.runtime_records : [];
  const runtimeRecordPaths = runtimeRecordValues.map((entry) => normalizedPath(asRecord(entry)?.path)).filter(Boolean);
  if (runtimeRecordPaths.length !== normalizedSet(runtimeRecordPaths).length) {
    contextIssues.push("accepted Code Generation Handoff runtime_records contains duplicate or empty paths");
  }
  contextIssues.push(...exactSetIssues(
    runtimeRecordPaths.filter((path) => !completeOutputPaths.includes(path)),
    [],
    "accepted runtime records outside output_contract",
  ));

  const outputObligationMappings = readOutputMappings(
    handoff?.output_obligations,
    "accepted Code Generation Handoff output_obligations",
    contextIssues,
  );
  for (const mapping of outputObligationMappings) {
    for (const output of mapping.evidenceOutputs) {
      if (!completeOutputPaths.includes(output)) {
        contextIssues.push(`accepted output obligation ${mapping.obligation} references undeclared output ${output}`);
      }
    }
  }

  const programSteps = Array.isArray(options.programmingPlanArtifact.programSteps)
    ? options.programmingPlanArtifact.programSteps
    : [];
  if (!programSteps.length) contextIssues.push("accepted Programming Plan programSteps must not be empty");
  const programStepIds: string[] = [];
  const programStepExpectations: CodeGenerationProgramStepExpectation[] = [];
  const executionBindingOwners = new Map<string, string[]>();
  const programOutputPaths: string[] = [];
  for (const [index, rawStep] of programSteps.entries()) {
    const step = asRecord(rawStep);
    const stepId = nonEmptyString(step?.id);
    if (!stepId) contextIssues.push(`accepted Programming Plan programSteps[${index}].id is required`);
    else programStepIds.push(stepId);
    const outputs = stringArray(step?.expectedOutputs).map(normalizedPath);
    const requiredInputs = stringArray(step?.requiredLocalInputs);
    const acceptanceChecks = stringArray(step?.acceptanceChecks);
    const executionBindingIds = stringArray(step?.executionBindingIds);
    if (!outputs.length) contextIssues.push(`accepted Programming Plan programSteps[${index}].expectedOutputs must not be empty`);
    if (!requiredInputs.length) contextIssues.push(`accepted Programming Plan programSteps[${index}].requiredLocalInputs must not be empty`);
    if (!acceptanceChecks.length) contextIssues.push(`accepted Programming Plan programSteps[${index}].acceptanceChecks must not be empty`);
    if (requiredInputs.length !== normalizedSet(requiredInputs).length) {
      contextIssues.push(`accepted Programming Plan programSteps[${index}].requiredLocalInputs contains duplicates`);
    }
    if (acceptanceChecks.length !== normalizedSet(acceptanceChecks).length) {
      contextIssues.push(`accepted Programming Plan programSteps[${index}].acceptanceChecks contains duplicates`);
    }
    if (executionBindingIds.length !== normalizedSet(executionBindingIds).length) {
      contextIssues.push(`accepted Programming Plan programSteps[${index}].executionBindingIds contains duplicates`);
    }
    if (stepId) {
      for (const bindingId of executionBindingIds) {
        executionBindingOwners.set(bindingId, [
          ...(executionBindingOwners.get(bindingId) ?? []),
          stepId,
        ]);
      }
    }
    if (stepId && requiredInputs.length && acceptanceChecks.length) {
      programStepExpectations.push({ id: stepId, requiredInputs, acceptanceChecks, executionBindingIds });
    }
    programOutputPaths.push(...outputs);
  }
  if (programStepIds.length !== normalizedSet(programStepIds).length) {
    contextIssues.push("accepted Programming Plan programSteps contains duplicate or empty IDs");
  }
  if (programOutputPaths.length !== normalizedSet(programOutputPaths).length) {
    contextIssues.push("accepted Programming Plan programSteps expectedOutputs contains duplicates or empty paths");
  }
  for (const output of programOutputPaths) {
    // Coverage here must match the Program Data Preparation contract's own gate:
    // output_contract carries concrete portable relative FILE paths only, and PDP
    // must preserve every FILE-LIKE plan output exactly once. A semantic
    // expectedOutputs entry ("in-memory dataset with provenance", "gate report:
    // mass errors vs ...") is carried by output_obligations/planCoverageManifest
    // and is FORBIDDEN inside output_contract - demanding it verbatim here made
    // the two mechanical gates contradictory and unwinnable (observed live: a
    // ready handoff blocked upstream on every non-file plan output).
    // A descriptive sentence that merely ENDS in a file name ("OUT-3: a.csv (...) and
    // b.csv") is prose carrying paths, not a path: a portable relative file path never
    // contains whitespace. Only a bare path token is demanded verbatim.
    if (!isPortableRelativeFilePath(output) || /\s/.test(output)) continue;
    if (!completeOutputPaths.includes(output)) {
      contextIssues.push(`accepted Programming Plan output is missing from Code Generation Handoff output_contract: ${output}`);
    }
  }

  const smokeValues = Array.isArray(handoff?.materialization_smoke_tests)
    ? handoff.materialization_smoke_tests
    : [];
  const materializationSmokeTests: CodeGenerationSmokeExpectation[] = [];
  const smokeIds = new Set<string>();
  for (const [index, rawSmoke] of smokeValues.entries()) {
    const smoke = asRecord(rawSmoke);
    const dataNeedId = nonEmptyString(smoke?.data_need_id ?? smoke?.dataNeedId);
    const artifactId = nonEmptyString(smoke?.artifactId);
    const evidenceOutput = normalizedPath(smoke?.evidence_output ?? smoke?.evidenceOutput);
    const failurePolicy = nonEmptyString(smoke?.failure_policy ?? smoke?.failurePolicy);
    if (!dataNeedId || !artifactId || !evidenceOutput) {
      contextIssues.push(`accepted materialization_smoke_tests[${index}] requires data_need_id, artifactId, and evidence_output`);
      continue;
    }
    if (smokeIds.has(dataNeedId)) contextIssues.push(`accepted materialization smoke test repeats ${dataNeedId}`);
    smokeIds.add(dataNeedId);
    if (failurePolicy !== "block_expensive_execution_and_route_data_intake_validation") {
      contextIssues.push(`accepted materialization smoke test ${dataNeedId} has an invalid failure policy`);
    }
    if (!completeOutputPaths.includes(evidenceOutput)) {
      contextIssues.push(`accepted smoke test ${dataNeedId} evidence output is absent from output_contract`);
    }
    if (!runtimeRecordPaths.includes(evidenceOutput)) {
      contextIssues.push(`accepted smoke test ${dataNeedId} evidence output is absent from runtime_records`);
    }
    materializationSmokeTests.push({
      dataNeedId,
      artifactId,
      evidenceOutput,
      failureRoute: "Data Intake Validation",
    });
  }

  const planContext = buildProgramPlanValidationContext(options.programPlanningHandoffArtifact);
  contextIssues.push(...planContext.contextIssues.map((issue) => `accepted Program Planning Handoff: ${issue}`));
  const executionBindings: CodeGenerationExecutionBindingExpectation[] = [];
  for (const bindingExpectation of planContext.executionBindings) {
    const owners = executionBindingOwners.get(bindingExpectation.id) ?? [];
    if (owners.length !== 1) {
      contextIssues.push(
        `accepted Programming Plan execution binding ${bindingExpectation.id} must have exactly one program step owner; found ${owners.length}`,
      );
      continue;
    }
    executionBindings.push({
      id: bindingExpectation.id,
      purpose: bindingExpectation.purpose,
      calculationIds: bindingExpectation.calculationIds,
      materializationIds: bindingExpectation.materializationIds,
      outputIds: bindingExpectation.outputIds,
      ownerProgramStepId: owners[0],
    });
  }
  for (const bindingId of executionBindingOwners.keys()) {
    if (!planContext.executionBindings.some((entry) => entry.id === bindingId)) {
      contextIssues.push(`accepted Programming Plan references unknown execution binding ${bindingId}`);
    }
  }
  const validationGates = planContext.validationGates.map((entry) => ({
    id: entry.id,
    repairRouteId: entry.repairRouteId,
  }));
  const repairRoutes = planContext.repairRoutes.map((entry) => ({
    routeId: entry.routeId,
    route: entry.route,
  }));
  const conflicts = planContext.conflicts.map((entry) => ({
    id: entry.id,
    repairRouteId: entry.repairRouteId,
  }));

  const rawPlanCoverage = Array.isArray(preparation.planCoverageManifest)
    ? preparation.planCoverageManifest
    : [];
  if (!rawPlanCoverage.length) {
    contextIssues.push("accepted Program Data Preparation planCoverageManifest must be a non-empty array");
  }
  const programPlanCoverage: CodeGenerationPlanCoverageExpectation[] = [];
  for (const [index, rawCoverage] of rawPlanCoverage.entries()) {
    const coverage = asRecord(rawCoverage);
    const itemId = nonEmptyString(coverage?.itemId);
    if (!itemId) {
      contextIssues.push(`accepted Program Data Preparation planCoverageManifest[${index}].itemId must be non-empty`);
      continue;
    }
    const category = nonEmptyString(coverage?.category);
    const sourcePointer = nonEmptyString(coverage?.sourcePointer);
    const status = nonEmptyString(coverage?.status);
    const handoffRefs = stringArray(coverage?.handoffRefs);
    if (!category) {
      contextIssues.push(`accepted Program Data Preparation planCoverageManifest[${index}].category must be non-empty`);
    }
    if (!sourcePointer.startsWith("/")) {
      contextIssues.push(`accepted Program Data Preparation planCoverageManifest[${index}].sourcePointer must be an RFC 6901 JSON pointer`);
    }
    if (status !== "bound") {
      contextIssues.push(`accepted Program Data Preparation planCoverageManifest[${index}].status must be bound`);
    }
    if (!handoffRefs.length || handoffRefs.some((ref) => !ref.startsWith("/"))) {
      contextIssues.push(`accepted Program Data Preparation planCoverageManifest[${index}].handoffRefs must contain RFC 6901 JSON pointers`);
    }
    if (category && sourcePointer.startsWith("/") && status === "bound" && handoffRefs.length) {
      programPlanCoverage.push({
        itemId,
        category,
        sourcePointer,
        status: "bound",
        handoffRefs,
      });
    }
  }
  if (programPlanCoverage.length !== normalizedSet(programPlanCoverage.map((entry) => entry.itemId)).length) {
    contextIssues.push("accepted Program Data Preparation planCoverageManifest contains duplicate itemId values");
  }

  const availableArtifactIdSet = new Set(options.availableArtifactIds?.map((entry) => entry.trim()).filter(Boolean) ?? []);
  collectArtifactIds(binding, availableArtifactIdSet);
  collectArtifactIds(handoff, availableArtifactIdSet);

  return {
    requiredModulePaths,
    requiredInputArtifactIds,
    mustReadArtifactIds,
    programStepIds,
    programSteps: programStepExpectations,
    executionBindings,
    programPlanCoverage,
    programOutputPaths,
    completeOutputPaths,
    runtimeRecordPaths,
    outputObligationMappings,
    materializationSmokeTests,
    validationGates,
    repairRoutes,
    conflicts,
    availableArtifactIds: [...availableArtifactIdSet].sort(),
    contextIssues,
  };
}

export function hashCodeGenerationValidationContext(context: CodeGenerationValidationContext): string {
  return createHash("sha256").update(JSON.stringify(context), "utf8").digest("hex");
}

function readCoverageEntries(value: unknown, issues: string[]): CodeGenerationContractCoverageEntry[] {
  if (!Array.isArray(value)) {
    issues.push("contractCoverage must be an array");
    return [];
  }
  const entries: CodeGenerationContractCoverageEntry[] = [];
  value.forEach((raw, index) => {
    const record = asRecord(raw);
    const kind = nonEmptyString(record?.kind) as CodeGenerationCoverageKind;
    const id = nonEmptyString(record?.id);
    if (!record || !new Set<CodeGenerationCoverageKind>([
      "program_plan",
      "execution_binding",
      "materialization_smoke_test",
      "validation_gate",
      "repair_route",
      "conflict",
    ]).has(kind) || !id) {
      issues.push(`contractCoverage[${index}] requires a supported kind and non-empty id`);
      return;
    }
    if (record.kind !== kind || record.id !== id) {
      issues.push(`contractCoverage[${index}] kind and id must not contain surrounding whitespace`);
    }
    entries.push({
      kind,
      id,
      modulePaths: stringArray(record.modulePaths).map(normalizedPath),
      evidenceOutputs: stringArray(record.evidenceOutputs).map(normalizedPath),
      linkedRepairRouteId: nonEmptyString(record.linkedRepairRouteId) || undefined,
      targetRoute: nonEmptyString(record.targetRoute) || undefined,
      executionPhase: nonEmptyString(record.executionPhase) || undefined,
      failureRoute: nonEmptyString(record.failureRoute) || undefined,
      calculationIds: stringArray(record.calculationIds),
      materializationIds: stringArray(record.materializationIds),
      outputIds: stringArray(record.outputIds),
      purpose: nonEmptyString(record.purpose) || undefined,
    });
  });
  return entries;
}

export function validateCodeGenerationPackageManifest(
  manifest: Record<string, unknown>,
  context: CodeGenerationValidationContext,
): string[] {
  const issues = context.contextIssues.map((issue) => `Code Generation validation context: ${issue}`);
  for (const field of ["title", "summary"]) {
    if (!nonEmptyString(manifest[field])) issues.push(`manifest.${field} must be non-empty`);
  }
  if (normalizedPath(manifest.entryPoint) !== "top-program.py") {
    issues.push("manifest.entryPoint must be top-program.py");
  }
  const modules = Array.isArray(manifest.modules) ? manifest.modules.map(asRecord) : [];
  if (!modules.length || modules.some((entry) => !entry)) issues.push("manifest.modules must be a non-empty object array");
  const modulePaths: string[] = [];
  const moduleByPath = new Map<string, Record<string, unknown>>();
  const allProgramStepIds: string[] = [];
  const allRequiredArtifactIds: string[] = [];
  const requiredInputsByStep = new Map<string, string[]>();
  const acceptanceChecksByStep = new Map<string, string[]>();
  const modulePathsByStep = new Map<string, string[]>();
  const outputOwners = new Map<string, string[]>();
  for (const [index, maybeModule] of modules.entries()) {
    if (!maybeModule) continue;
    const modulePath = normalizedPath(maybeModule.path);
    const prefix = `manifest.modules[${index}]`;
    if (!isPortableRelativeFilePath(modulePath) || !modulePath.endsWith(".py")) issues.push(`${prefix}.path must be a Python path`);
    if (!nonEmptyString(maybeModule.purpose)) issues.push(`${prefix}.purpose must be non-empty`);
    if (moduleByPath.has(modulePath)) issues.push(`manifest.modules repeats path ${modulePath}`);
    modulePaths.push(modulePath);
    moduleByPath.set(modulePath, maybeModule);
    for (const field of ["programStepIds", "requiredArtifactIds", "acceptanceChecks"] as const) {
      const values = stringArray(maybeModule[field]);
      if (!values.length) issues.push(`${prefix}.${field} must not be empty`);
      if (values.length !== normalizedSet(values).length) issues.push(`${prefix}.${field} contains duplicates or empty values`);
    }
    const stepIds = stringArray(maybeModule.programStepIds);
    allProgramStepIds.push(...stepIds);
    for (const stepId of stepIds) {
      if (!context.programStepIds.includes(stepId)) {
        issues.push(`${prefix}.programStepIds contains unknown ID ${stepId}`);
      }
      modulePathsByStep.set(stepId, [...(modulePathsByStep.get(stepId) ?? []), modulePath]);
    }
    const requiredArtifactIds = stringArray(maybeModule.requiredArtifactIds);
    allRequiredArtifactIds.push(...requiredArtifactIds);
    for (const artifactId of requiredArtifactIds) {
      if (!context.availableArtifactIds.includes(artifactId)) {
        issues.push(`${prefix}.requiredArtifactIds contains unavailable artifact ${artifactId}`);
      }
    }
    const rawStepContracts = Array.isArray(maybeModule.programStepContracts)
      ? maybeModule.programStepContracts
      : [];
    const stepContractIds: string[] = [];
    const moduleContractChecks: string[] = [];
    for (const [contractIndex, rawContract] of rawStepContracts.entries()) {
      const contract = asRecord(rawContract);
      const stepId = nonEmptyString(contract?.stepId);
      const requiredInputs = stringArray(contract?.requiredInputs);
      const acceptanceChecks = stringArray(contract?.acceptanceChecks);
      const contractPrefix = `${prefix}.programStepContracts[${contractIndex}]`;
      if (!contract || !stepId) issues.push(`${contractPrefix}.stepId must be non-empty`);
      if (!requiredInputs.length) issues.push(`${contractPrefix}.requiredInputs must not be empty`);
      if (!acceptanceChecks.length) issues.push(`${contractPrefix}.acceptanceChecks must not be empty`);
      if (requiredInputs.length !== normalizedSet(requiredInputs).length) {
        issues.push(`${contractPrefix}.requiredInputs contains duplicates`);
      }
      if (acceptanceChecks.length !== normalizedSet(acceptanceChecks).length) {
        issues.push(`${contractPrefix}.acceptanceChecks contains duplicates`);
      }
      if (stepId) {
        stepContractIds.push(stepId);
        requiredInputsByStep.set(stepId, [...(requiredInputsByStep.get(stepId) ?? []), ...requiredInputs]);
        acceptanceChecksByStep.set(stepId, [...(acceptanceChecksByStep.get(stepId) ?? []), ...acceptanceChecks]);
      }
      moduleContractChecks.push(...acceptanceChecks);
    }
    issues.push(...exactSetIssues(stepContractIds, stepIds, `${prefix}.programStepContracts step IDs`));
    issues.push(...exactSetIssues(
      normalizedSet(moduleContractChecks),
      stringArray(maybeModule.acceptanceChecks),
      `${prefix}.acceptanceChecks versus programStepContracts`,
    ));
    for (const output of stringArray(maybeModule.expectedOutputs).map(normalizedPath)) {
      outputOwners.set(output, [...(outputOwners.get(output) ?? []), modulePath]);
    }
  }
  for (const requiredModule of context.requiredModulePaths) {
    if (!moduleByPath.has(requiredModule)) issues.push(`manifest is missing required module ${requiredModule}`);
  }
  issues.push(...exactSetIssues(modulePaths, context.requiredModulePaths, "manifest.modules paths"));
  issues.push(...exactSetIssues(
    normalizedSet(allProgramStepIds),
    context.programStepIds,
    "manifest programStepIds coverage",
  ));
  const requiredArtifactCoverage = normalizedSet(allRequiredArtifactIds);
  for (const artifactId of normalizedSet([
    ...context.requiredInputArtifactIds,
    ...context.mustReadArtifactIds,
  ])) {
    if (!requiredArtifactCoverage.includes(artifactId)) {
      issues.push(`manifest requiredArtifactIds coverage is missing accepted required/must-read artifact ${artifactId}`);
    }
  }
  for (const step of context.programSteps) {
    issues.push(...exactSetIssues(
      normalizedSet(requiredInputsByStep.get(step.id) ?? []),
      step.requiredInputs,
      `manifest program step ${step.id} required input coverage`,
    ));
    issues.push(...exactSetIssues(
      normalizedSet(acceptanceChecksByStep.get(step.id) ?? []),
      step.acceptanceChecks,
      `manifest program step ${step.id} acceptance-check coverage`,
    ));
  }

  const outputs = stringArray(manifest.outputs).map(normalizedPath);
  issues.push(...exactSetIssues(outputs, context.completeOutputPaths, "manifest.outputs"));
  for (const output of context.completeOutputPaths) {
    const owners = outputOwners.get(output) ?? [];
    if (owners.length !== 1) issues.push(`manifest output ${output} must have exactly one owner; found ${owners.length}`);
  }
  for (const output of outputOwners.keys()) {
    if (!context.completeOutputPaths.includes(output)) {
      issues.push(`manifest module owns output absent from accepted output_contract: ${output}`);
    }
  }

  const mappingIssues: string[] = [];
  const mappings = readOutputMappings(
    manifest.outputObligationMappings ?? manifest.output_obligation_mappings,
    "manifest.outputObligationMappings",
    mappingIssues,
  );
  issues.push(...mappingIssues);
  if (mappingSignature(mappings) !== mappingSignature(context.outputObligationMappings)) {
    issues.push("manifest.outputObligationMappings must exactly match the accepted Code Generation Handoff");
  }
  const integrationChecks = stringArray(manifest.integrationChecks);
  if (!integrationChecks.length) issues.push("manifest.integrationChecks must not be empty");
  if (integrationChecks.length !== normalizedSet(integrationChecks).length) {
    issues.push("manifest.integrationChecks contains duplicates or empty values");
  }

  const coverageIssues: string[] = [];
  const coverage = readCoverageEntries(manifest.contractCoverage, coverageIssues);
  issues.push(...coverageIssues);
  const expectedKeys = expectedCodeGenerationCoverageKeys(context);
  const actualKeys = coverage.map((entry) => codeGenerationCoverageKey(entry.kind, entry.id));
  issues.push(...exactSetIssues(actualKeys, expectedKeys, "manifest.contractCoverage"));
  for (const [index, entry] of coverage.entries()) {
    const prefix = `manifest.contractCoverage[${index}]`;
    if (!entry.modulePaths.length) issues.push(`${prefix}.modulePaths must not be empty`);
    if (!entry.evidenceOutputs.length) issues.push(`${prefix}.evidenceOutputs must not be empty`);
    for (const modulePath of entry.modulePaths) {
      if (!moduleByPath.has(modulePath)) issues.push(`${prefix} references unknown module ${modulePath}`);
    }
    for (const evidenceOutput of entry.evidenceOutputs) {
      if (!context.completeOutputPaths.includes(evidenceOutput)) {
        issues.push(`${prefix} references unknown evidence output ${evidenceOutput}`);
      }
      const owners = outputOwners.get(evidenceOutput) ?? [];
      if (!owners.some((owner) => entry.modulePaths.includes(owner))) {
        issues.push(`${prefix} evidence output ${evidenceOutput} is not owned by a mapped module`);
      }
    }
    if (entry.kind === "program_plan") {
      const expected = context.programPlanCoverage.find((candidate) => candidate.itemId === entry.id);
      if (!expected) issues.push(`${prefix} references unknown Programming Plan coverage item ${entry.id}`);
    } else if (entry.kind === "execution_binding") {
      const expected = context.executionBindings.find((candidate) => candidate.id === entry.id);
      if (!expected) {
        issues.push(`${prefix} references unknown execution binding ${entry.id}`);
      } else {
        if (entry.purpose !== expected.purpose) {
          issues.push(`${prefix}.purpose must preserve the exact API-authored execution-binding purpose`);
        }
        issues.push(...exactSetIssues(entry.calculationIds, expected.calculationIds, `${prefix}.calculationIds`));
        issues.push(...exactSetIssues(
          entry.materializationIds,
          expected.materializationIds,
          `${prefix}.materializationIds`,
        ));
        issues.push(...exactSetIssues(entry.outputIds, expected.outputIds, `${prefix}.outputIds`));
        const ownerModules = new Set(modulePathsByStep.get(expected.ownerProgramStepId) ?? []);
        if (!entry.modulePaths.length || entry.modulePaths.some((modulePath) => !ownerModules.has(modulePath))) {
          issues.push(
            `${prefix}.modulePaths must belong to owner Program Step ${expected.ownerProgramStepId}`,
          );
        }
      }
    } else if (entry.kind === "materialization_smoke_test") {
      const expected = context.materializationSmokeTests.find((candidate) => candidate.dataNeedId === entry.id);
      if (expected && (entry.evidenceOutputs.length !== 1 || entry.evidenceOutputs[0] !== expected.evidenceOutput)) {
        issues.push(`${prefix} must use the exact accepted smoke evidence output ${expected.evidenceOutput}`);
      }
      if (entry.executionPhase !== "preflight") issues.push(`${prefix}.executionPhase must be preflight`);
      if (entry.failureRoute !== expected?.failureRoute) issues.push(`${prefix}.failureRoute must be ${expected?.failureRoute}`);
    } else if (entry.kind === "validation_gate") {
      const expected = context.validationGates.find((candidate) => candidate.id === entry.id);
      if (entry.linkedRepairRouteId !== expected?.repairRouteId) {
        issues.push(`${prefix}.linkedRepairRouteId must be ${expected?.repairRouteId}`);
      }
    } else if (entry.kind === "repair_route") {
      const expected = context.repairRoutes.find((candidate) => candidate.routeId === entry.id);
      if (entry.targetRoute !== expected?.route) issues.push(`${prefix}.targetRoute must be ${expected?.route}`);
    } else {
      const expected = context.conflicts.find((candidate) => candidate.id === entry.id);
      if (entry.linkedRepairRouteId !== expected?.repairRouteId) {
        issues.push(`${prefix}.linkedRepairRouteId must be ${expected?.repairRouteId}`);
      }
    }
  }
  return [...new Set(issues)];
}

function projectImportToModulePath(moduleImport: string): string {
  return `${moduleImport.replace(/\./g, "/")}.py`;
}

function coveragePayloadLiterals(
  entry: CodeGenerationContractCoverageEntry,
): string[] {
  const literals = [entry.id];
  if (entry.kind === "execution_binding") {
    literals.push(
      entry.purpose ?? "",
      ...entry.calculationIds,
      ...entry.materializationIds,
      ...entry.outputIds,
    );
  } else if (entry.kind === "materialization_smoke_test") {
    literals.push("block_expensive_execution_and_route_data_intake_validation");
  } else if (entry.kind === "repair_route" && entry.targetRoute) {
    literals.push(entry.targetRoute);
  } else if (entry.linkedRepairRouteId) {
    literals.push(entry.linkedRepairRouteId);
  }
  return normalizedSet(literals);
}

// P0 refactor: the coverage-closure defect wording is generated from ONE frozen
// template set shared by the whole-module, chunk, and assembled-package
// validators, so the three layers can never drift apart and tests anchor on
// the templates instead of restating implementation text.
// Every payload-family defect below states what was not proven but not how the
// proof is obtained, so a rewrite repeats the same unprovable shape until the
// retry budget is gone.  The marker lets the rejection assembler attach the
// proof rule once per rejection instead of once per defect line.
export const CODE_GENERATION_PERSISTENCE_PAYLOAD_DEFECT_MARKER =
  "does not persist or operationally evaluate";

export const CODE_GENERATION_PERSISTENCE_PROOF_GUIDANCE = [
  "How that persistence is proven: a static analyzer follows the payload argument handed to the sink that writes the exact destination named above.",
  "A required literal counts when it reaches that argument as a string literal, as a name bound to one, or inside a container that is built or mutated in place before that container is written.",
  "It does not count when it is only produced by an ordinary helper call, only read back out of a named container by subscript, or only carried in a later argument of a shared project writer, which is contracted as (path, payload, ...).",
].join(" ");

export const CODE_GENERATION_PERSISTENCE_DESTINATION_DEFECT_MARKERS = Object.freeze([
  "does not persist assigned output path",
  "does not persist coverage evidence path",
  "does not persist smoke evidence path",
]);

export const CODE_GENERATION_DESTINATION_PROOF_GUIDANCE = [
  "How a destination is proven: the analyzer must see the write happen on every path that returns normally from a declared root.",
  "The destination must be a string literal, or a name bound to one, composed only by a trusted path constructor.",
  "The write must be reachable through module-level functions called in statement position: a method call on an instance is not followed, a call that appears only inside a condition is not entered, and a writer from another module is followed only as the exact symbol atomic_write_json or atomic_write_csv imported from a manifest-declared direct dependency.",
  "An early return that skips the write means the destination is not written on every normal success path; raise instead when the inputs make the write impossible.",
].join(" ");

export const CODE_GENERATION_PERSISTENCE_MESSAGES = Object.freeze({
  placeholderOnlyFunction: (scope: string, functionName: string): string =>
    `${scope} contains placeholder-only function ${functionName}`,
  missingAssignedOutputPath: (scope: string, output: string): string =>
    `${scope} executable Python does not persist assigned output path ${output} on every normal success path`,
  missingCoveragePayload: (scope: string, coverageId: string): string =>
    `${scope} executable Python does not persist or operationally evaluate coverage ID ${coverageId} ` +
    "inside an exact assigned evidence-output payload on every normal success path",
  missingCoverageEvidencePath: (scope: string, evidencePath: string): string =>
    `${scope} executable Python does not persist coverage evidence path ${evidencePath} on every normal success path`,
  missingSmokeEvidencePath: (scope: string, evidencePath: string): string =>
    `${scope} executable Python does not persist smoke evidence path ${evidencePath} on every normal success path`,
  missingFailFastPolicy: (scope: string, policy: string): string =>
    `${scope} executable Python does not persist or operationally evaluate fail-fast materialization policy ${policy}`,
  missingRepairTarget: (scope: string, targetRoute: string): string =>
    `${scope} executable Python does not persist or operationally evaluate repair target ${targetRoute}`,
  missingLinkedRepairRoute: (scope: string, routeId: string): string =>
    `${scope} executable Python does not persist or operationally evaluate linked repair route ${routeId}`,
});

export function validateCodeGenerationModuleArtifact(options: {
  artifact: Record<string, unknown>;
  module: Record<string, unknown>;
  manifest: Record<string, unknown>;
  context: CodeGenerationValidationContext;
}): string[] {
  const issues: string[] = [];
  const artifactPath = normalizedPath(options.artifact.path);
  const modulePath = normalizedPath(options.module.path);
  const source = typeof options.artifact.content === "string" ? options.artifact.content : "";
  if (artifactPath !== modulePath) {
    issues.push(`module artifact path ${artifactPath || "[empty]"} does not match ${modulePath}`);
  }
  if (!source.trim()) issues.push(`${modulePath} source must not be empty`);
  if (!asRecord(options.artifact.moduleInterface) || !Object.keys(asRecord(options.artifact.moduleInterface) ?? {}).length) {
    issues.push(`${modulePath}.moduleInterface must not be empty`);
  }
  if (!asRecord(options.artifact.scientificContract) || !Object.keys(asRecord(options.artifact.scientificContract) ?? {}).length) {
    issues.push(`${modulePath}.scientificContract must not be empty`);
  }
  const providedSymbols = stringArray(options.artifact.providedSymbols);
  if (!providedSymbols.length) issues.push(`${modulePath}.providedSymbols must not be empty`);
  if (providedSymbols.length !== normalizedSet(providedSymbols).length) {
    issues.push(`${modulePath}.providedSymbols contains duplicate or empty symbols`);
  }
  if (/```/.test(source)) issues.push(`${modulePath} contains a Markdown code fence`);
  if (/^\s*#\s*(?:TODO|FIXME|TBD|IMPLEMENT\s+ME)\b/im.test(source)) issues.push(`${modulePath} contains an explicit implementation placeholder`);
  if (/\b(?:omitted body|placeholder implementation)\b/i.test(source)) issues.push(`${modulePath} contains explicit omitted/placeholder source`);

  const ast = inspectPythonAst(source, providedSymbols, modulePath === "top-program.py");
  if (!ast.ok) {
    issues.push(`${modulePath} must parse as Python: ${ast.issue ?? "unknown AST parser failure"}`);
  } else {
    for (const symbol of providedSymbols) {
      if (!/^[A-Za-z_]\w*$/.test(symbol) || !ast.definitions.includes(symbol)) {
        issues.push(`${modulePath}.providedSymbols declares ${symbol} without an exact AST definition or export`);
      }
    }
    for (const functionName of ast.placeholderFunctions) {
      issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.placeholderOnlyFunction(modulePath, functionName));
    }
    const directDependencies = stringArray(options.module.dependencies).map(normalizedPath);
    for (const claim of ast.projectSinkClaims) {
      const dependencyPath = projectImportToModulePath(claim.moduleImport);
      if (!directDependencies.includes(dependencyPath)) {
        issues.push(
          `${modulePath} claims project persistence sink ${claim.moduleImport}.${claim.symbol} ` +
          `without exact direct dependency ${dependencyPath}`,
        );
      }
    }
  }

  for (const output of stringArray(options.module.expectedOutputs).map(normalizedPath)) {
    if (ast.ok && !rootGuaranteesWritePath(ast, output)) {
      issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingAssignedOutputPath(modulePath, output));
    }
  }
  const coverageIssues: string[] = [];
  const coverage = readCoverageEntries(options.manifest.contractCoverage, coverageIssues);
  issues.push(...coverageIssues);
  const assignedKeys = coverage
    .filter((entry) => entry.modulePaths.includes(modulePath))
    .map((entry) => codeGenerationCoverageKey(entry.kind, entry.id));
  const implementedKeys = stringArray(options.artifact.implementedCoverageKeys);
  issues.push(...exactSetIssues(implementedKeys, assignedKeys, `${modulePath}.implementedCoverageKeys`));
  for (const entry of coverage.filter((candidate) =>
    candidate.modulePaths.includes(modulePath)
  )) {
    const requiredPayload = coveragePayloadLiterals(entry);
    if (ast.ok && !rootGuaranteesEvidencePayload(ast, entry.evidenceOutputs, requiredPayload)) {
      issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingCoveragePayload(modulePath, entry.id));
    }
    for (const evidenceOutput of entry.evidenceOutputs) {
      if (ast.ok && !rootGuaranteesWritePath(ast, evidenceOutput)) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingCoverageEvidencePath(modulePath, evidenceOutput));
      }
    }
    if (entry.kind === "materialization_smoke_test") {
      const smoke = options.context.materializationSmokeTests.find((candidate) => candidate.dataNeedId === entry.id);
      if (smoke && ast.ok && !rootGuaranteesWritePath(ast, smoke.evidenceOutput)) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingSmokeEvidencePath(modulePath, smoke.evidenceOutput));
      }
      if (ast.ok && !rootGuaranteesEvidencePayload(ast, entry.evidenceOutputs, requiredPayload)) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingFailFastPolicy(modulePath, String(requiredPayload.at(-1))));
      }
    } else if (entry.kind === "repair_route" && entry.targetRoute) {
      if (ast.ok && !rootGuaranteesEvidencePayload(ast, entry.evidenceOutputs, requiredPayload)) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingRepairTarget(modulePath, entry.targetRoute));
      }
    } else if (entry.linkedRepairRouteId) {
      if (ast.ok && !rootGuaranteesEvidencePayload(ast, entry.evidenceOutputs, requiredPayload)) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingLinkedRepairRoute(modulePath, entry.linkedRepairRouteId));
      }
    }
  }
  if (modulePath === "top-program.py" && ast.ok) {
    const actualRunnerCalls = ast.mainGuardCalls.filter((name) =>
      new Set(["main", "run", "run_all"]).has(name) && ast.topLevelFunctions.includes(name)
    );
    if (!ast.mainGuardCalls.length) issues.push("top-program.py must contain an executable __main__ guard");
    if (!actualRunnerCalls.length) {
      issues.push("top-program.py must invoke a no-argument complete runner");
    }
  }
  return [...new Set(issues)];
}

export function validateCodeGenerationModuleBuildPlan(options: {
  buildPlan: Record<string, unknown>;
  module: Record<string, unknown>;
  manifest: Record<string, unknown>;
}): string[] {
  const issues: string[] = [];
  const modulePath = normalizedPath(options.module.path);
  if (normalizedPath(options.buildPlan.path) !== modulePath) {
    issues.push(`build plan path must match ${modulePath}`);
  }
  if (!asRecord(options.buildPlan.moduleInterface) || !Object.keys(asRecord(options.buildPlan.moduleInterface) ?? {}).length) {
    issues.push(`${modulePath} build plan moduleInterface must not be empty`);
  }
  if (!asRecord(options.buildPlan.scientificContract) || !Object.keys(asRecord(options.buildPlan.scientificContract) ?? {}).length) {
    issues.push(`${modulePath} build plan scientificContract must not be empty`);
  }
  const chunks = Array.isArray(options.buildPlan.chunks) ? options.buildPlan.chunks.map(asRecord) : [];
  if (!chunks.length || chunks.some((chunk) => !chunk)) issues.push(`${modulePath} build plan chunks must be a non-empty object array`);
  const artifactIds = chunks.flatMap((chunk) => stringArray(chunk?.requiredArtifactIds));
  const acceptanceChecks = chunks.flatMap((chunk) => stringArray(chunk?.acceptanceChecks));
  const coverageKeys = chunks.flatMap((chunk) => stringArray(chunk?.coverageKeys));
  const providedSymbols = chunks.flatMap((chunk) => stringArray(chunk?.providedSymbols));
  issues.push(...exactSetIssues(
    normalizedSet(artifactIds),
    stringArray(options.module.requiredArtifactIds),
    `${modulePath} chunk requiredArtifactIds coverage`,
  ));
  issues.push(...exactSetIssues(
    normalizedSet(acceptanceChecks),
    stringArray(options.module.acceptanceChecks),
    `${modulePath} chunk acceptanceChecks coverage`,
  ));
  const coverageParseIssues: string[] = [];
  const assignedCoverageKeys = readCoverageEntries(options.manifest.contractCoverage, coverageParseIssues)
    .filter((entry) => entry.modulePaths.includes(modulePath))
    .map((entry) => codeGenerationCoverageKey(entry.kind, entry.id));
  issues.push(...coverageParseIssues);
  issues.push(...exactSetIssues(
    normalizedSet(coverageKeys),
    assignedCoverageKeys,
    `${modulePath} chunk coverageKeys`,
  ));
  if (!providedSymbols.length) issues.push(`${modulePath} chunks must declare at least one provided symbol`);
  return [...new Set(issues)];
}

export function validateCodeGenerationModuleChunkArtifact(options: {
  artifact: Record<string, unknown>;
  chunk: Record<string, unknown>;
  module: Record<string, unknown>;
  manifest: Record<string, unknown>;
}): string[] {
  const issues: string[] = [];
  const modulePath = normalizedPath(options.module.path);
  const chunkId = nonEmptyString(options.chunk.id);
  const source = typeof options.artifact.content === "string" ? options.artifact.content : "";
  if (normalizedPath(options.artifact.path) !== modulePath) {
    issues.push(`chunk artifact path must match ${modulePath}`);
  }
  if (nonEmptyString(options.artifact.chunkId) !== chunkId) {
    issues.push(`chunk artifact ID must match ${chunkId}`);
  }
  if (!source.trim()) issues.push(`${modulePath}:${chunkId} source must not be empty`);
  if (/```/.test(source)) issues.push(`${modulePath}:${chunkId} contains a Markdown code fence`);
  if (/^\s*#\s*(?:TODO|FIXME|TBD|IMPLEMENT\s+ME)\b/im.test(source)) {
    issues.push(`${modulePath}:${chunkId} contains an explicit implementation placeholder`);
  }
  const ast = inspectPythonAst(source, stringArray(options.chunk.providedSymbols), false);
  if (!ast.ok) {
    issues.push(`${modulePath}:${chunkId} must parse as Python: ${ast.issue ?? "unknown AST parser failure"}`);
  } else {
    for (const functionName of ast.placeholderFunctions) {
      issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.placeholderOnlyFunction(`${modulePath}:${chunkId}`, functionName));
    }
    for (const symbol of stringArray(options.chunk.providedSymbols)) {
      if (!/^[A-Za-z_]\w*$/.test(symbol) || !ast.definitions.includes(symbol)) {
        issues.push(`${modulePath}:${chunkId} declares provided symbol ${symbol} without an exact AST definition or export`);
      }
    }
    const directDependencies = stringArray(options.module.dependencies).map(normalizedPath);
    for (const claim of ast.projectSinkClaims) {
      const dependencyPath = projectImportToModulePath(claim.moduleImport);
      if (!directDependencies.includes(dependencyPath)) {
        issues.push(
          `${modulePath}:${chunkId} claims project persistence sink ${claim.moduleImport}.${claim.symbol} ` +
          `without exact direct dependency ${dependencyPath}`,
        );
      }
    }
  }
  const coverageParseIssues: string[] = [];
  const coverageByKey = new Map(
    readCoverageEntries(options.manifest.contractCoverage, coverageParseIssues)
      .map((entry) => [codeGenerationCoverageKey(entry.kind, entry.id), entry] as const),
  );
  issues.push(...coverageParseIssues);
  for (const coverageKey of stringArray(options.chunk.coverageKeys)) {
    const coverage = coverageByKey.get(coverageKey);
    if (!coverage) {
      issues.push(`${modulePath}:${chunkId} references unknown coverage key ${coverageKey}`);
      continue;
    }
    if (!coverage.modulePaths.includes(modulePath)) {
      issues.push(`${modulePath}:${chunkId} claims coverage not assigned to its module: ${coverageKey}`);
    }
    const requiredPayload = coveragePayloadLiterals(coverage);
    const evidencePayloadClosed = rootGuaranteesEvidencePayload(ast, coverage.evidenceOutputs, requiredPayload);
    if (ast.ok && !evidencePayloadClosed) {
      issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingCoveragePayload(`${modulePath}:${chunkId}`, coverage.id));
    }
    for (const evidenceOutput of coverage.evidenceOutputs) {
      if (ast.ok && !rootGuaranteesWritePath(ast, evidenceOutput)) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingCoverageEvidencePath(`${modulePath}:${chunkId}`, evidenceOutput));
      }
    }
    if (coverage.kind === "materialization_smoke_test") {
      if (ast.ok && !evidencePayloadClosed) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingFailFastPolicy(`${modulePath}:${chunkId}`, String(requiredPayload.at(-1))));
      }
    } else if (coverage.kind === "repair_route" && coverage.targetRoute) {
      if (ast.ok && !evidencePayloadClosed) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingRepairTarget(`${modulePath}:${chunkId}`, coverage.targetRoute));
      }
    } else if (coverage.linkedRepairRouteId) {
      if (ast.ok && !evidencePayloadClosed) {
        issues.push(CODE_GENERATION_PERSISTENCE_MESSAGES.missingLinkedRepairRoute(`${modulePath}:${chunkId}`, coverage.linkedRepairRouteId));
      }
    }
  }
  return [...new Set(issues)];
}

export function validateCodeGenerationIntegrationReview(options: {
  review: Record<string, unknown>;
  manifest: Record<string, unknown>;
  context: CodeGenerationValidationContext;
  moduleRecords?: Array<Record<string, unknown>>;
}): string[] {
  const issues: string[] = [];
  const status = nonEmptyString(options.review.status);
  if (!new Set(["passed", "needs_revision", "blocked_upstream"]).has(status)) {
    issues.push("integration review status is invalid");
  }
  for (const field of ["title", "summary"]) {
    if (!nonEmptyString(options.review[field])) issues.push(`integration review ${field} must be non-empty`);
  }
  const entryPoint = normalizedPath(options.review.entryPoint);
  if (entryPoint !== normalizedPath(options.manifest.entryPoint)) {
    issues.push("integration review entryPoint must match the manifest");
  }
  issues.push(...exactSetIssues(
    stringArray(options.review.outputs).map(normalizedPath),
    options.context.completeOutputPaths,
    "integration review outputs",
  ));
  const mappingIssues: string[] = [];
  const mappings = readOutputMappings(
    options.review.outputObligationMappings ?? options.review.output_obligation_mappings,
    "integration review outputObligationMappings",
    mappingIssues,
  );
  issues.push(...mappingIssues);
  if (mappingSignature(mappings) !== mappingSignature(options.context.outputObligationMappings)) {
    issues.push("integration review outputObligationMappings must match the accepted Handoff");
  }

  const manifestModules = Array.isArray(options.manifest.modules)
    ? options.manifest.modules.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  const modulePaths = manifestModules.map((module) => normalizedPath(module.path));
  const moduleFindings = Array.isArray(options.review.moduleFindings)
    ? options.review.moduleFindings.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  issues.push(...exactSetIssues(
    moduleFindings.map((finding) => normalizedPath(finding.path)),
    modulePaths,
    "integration review moduleFindings paths",
  ));

  const coverageParseIssues: string[] = [];
  const manifestCoverage = readCoverageEntries(options.manifest.contractCoverage, coverageParseIssues);
  issues.push(...coverageParseIssues);
  const expectedCoverageByKey = new Map(
    manifestCoverage.map((entry) => [codeGenerationCoverageKey(entry.kind, entry.id), entry] as const),
  );
  const rawChecks = Array.isArray(options.review.integrationChecks) ? options.review.integrationChecks : [];
  if (!rawChecks.length) issues.push("integration review integrationChecks must not be empty");
  const seenCoverageKeys: string[] = [];
  const checkIds: string[] = [];
  for (const [index, rawCheck] of rawChecks.entries()) {
    const check = asRecord(rawCheck);
    const kind = nonEmptyString(check?.coverageKind) as CodeGenerationCoverageKind;
    const id = nonEmptyString(check?.coverageId);
    const checkStatus = nonEmptyString(check?.status);
    const checkId = nonEmptyString(check?.checkId);
    if (checkId) checkIds.push(checkId);
    if (!check || !checkId || !nonEmptyString(check.finding)) {
      issues.push(`integration review integrationChecks[${index}] requires checkId and finding`);
    }
    if (!new Set(["verified", "failed", "blocked"]).has(checkStatus)) {
      issues.push(`integration review integrationChecks[${index}] has invalid status`);
    }
    if (kind === "program_plan" || kind === "execution_binding" || kind === "materialization_smoke_test" || kind === "validation_gate" || kind === "repair_route" || kind === "conflict") {
      const key = codeGenerationCoverageKey(kind, id);
      seenCoverageKeys.push(key);
      const expected = expectedCoverageByKey.get(key);
      if (!expected) {
        issues.push(`integration review integrationChecks[${index}] references unknown coverage ${key}`);
      } else {
        issues.push(...exactSetIssues(
          stringArray(check?.modulePaths).map(normalizedPath),
          expected.modulePaths,
          `integration review check ${key} modulePaths`,
        ));
        issues.push(...exactSetIssues(
          stringArray(check?.evidenceOutputs).map(normalizedPath),
          expected.evidenceOutputs,
          `integration review check ${key} evidenceOutputs`,
        ));
      }
      if (status === "passed" && checkStatus !== "verified") {
        issues.push(`integration review passed but coverage ${key} is not verified`);
      }
    } else if (kind !== ("package" as CodeGenerationCoverageKind)) {
      issues.push(`integration review integrationChecks[${index}] has invalid coverageKind`);
    }
  }
  if (checkIds.length !== normalizedSet(checkIds).length) {
    issues.push("integration review integrationChecks contains duplicate or empty checkId values");
  }
  issues.push(...exactSetIssues(seenCoverageKeys, [...expectedCoverageByKey.keys()], "integration review contract coverage"));

  const moduleRevisions = Array.isArray(options.review.moduleRevisions)
    ? options.review.moduleRevisions.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  const revisionPaths = moduleRevisions.map((revision) => normalizedPath(revision.path));
  if (revisionPaths.length !== normalizedSet(revisionPaths).length) {
    issues.push("integration review moduleRevisions contains duplicate or empty module paths");
  }
  for (const [index, revision] of moduleRevisions.entries()) {
    const path = normalizedPath(revision.path);
    if (!modulePaths.includes(path)) {
      issues.push(`integration review moduleRevisions[${index}] references undeclared module ${path}`);
    }
    if (!stringArray(revision.instructions).length) {
      issues.push(`integration review moduleRevisions[${index}].instructions must not be empty`);
    }
  }
  const manifestRevisionRequired = options.review.manifestRevisionRequired === true;
  const manifestRevisionInstructions = stringArray(options.review.manifestRevisionInstructions);
  const upstreamRepairRoute = nonEmptyString(options.review.upstreamRepairRoute);
  const upstreamRepairRouteId = nonEmptyString(options.review.upstreamRepairRouteId);
  if (status === "passed") {
    if (moduleRevisions.length || manifestRevisionRequired || manifestRevisionInstructions.length) {
      issues.push("passed integration review must not request revisions");
    }
    if (upstreamRepairRoute || upstreamRepairRouteId) issues.push("passed integration review must not retain an upstream route");
    for (const finding of moduleFindings) {
      if (nonEmptyString(finding.status) !== "passed") issues.push(`passed integration review has non-passed module finding ${normalizedPath(finding.path)}`);
      if (stringArray(finding.unresolvedIssues).length) issues.push(`passed integration review has unresolved module finding ${normalizedPath(finding.path)}`);
    }
    for (const record of options.moduleRecords ?? []) {
      if (stringArray(record.unresolvedIssues).length) issues.push(`passed integration review retains unresolved module record ${normalizedPath(record.path)}`);
    }
  } else if (status === "needs_revision") {
    if (upstreamRepairRoute || upstreamRepairRouteId) issues.push("needs_revision must not also route upstream");
    if (manifestRevisionRequired === Boolean(moduleRevisions.length)) {
      issues.push("needs_revision must request exactly one of manifest revision or module revisions");
    }
    if (manifestRevisionRequired && !manifestRevisionInstructions.length) {
      issues.push("manifest revision requires non-empty manifestRevisionInstructions");
    }
  } else if (status === "blocked_upstream") {
    const expectedRoute = options.context.repairRoutes.find((route) => route.routeId === upstreamRepairRouteId);
    if (!expectedRoute) issues.push("blocked_upstream requires a known upstreamRepairRouteId");
    else if (upstreamRepairRoute !== expectedRoute.route) {
      issues.push(`blocked_upstream route ${upstreamRepairRoute} does not match ${upstreamRepairRouteId} target ${expectedRoute.route}`);
    }
    if (moduleRevisions.length || manifestRevisionRequired || manifestRevisionInstructions.length) {
      issues.push("blocked_upstream must not also request local revisions");
    }
  }
  return [...new Set(issues)];
}

export function validateCodeGenerationAcceptedPackageClosure(options: {
  manifest: Record<string, unknown>;
  files: Array<Record<string, unknown>>;
  integrationReview: Record<string, unknown>;
  context: CodeGenerationValidationContext;
  moduleRecords?: Array<Record<string, unknown>>;
}): string[] {
  const issues = validateCodeGenerationPackageManifest(options.manifest, options.context);
  const modules = Array.isArray(options.manifest.modules)
    ? options.manifest.modules.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  const filePaths = options.files.map((file) => normalizedPath(file.path));
  const filesByPath = new Map(options.files.map((file) => [normalizedPath(file.path), file] as const));
  issues.push(...exactSetIssues(
    filePaths,
    modules.map((module) => normalizedPath(module.path)),
    "accepted package file paths",
  ));
  for (const module of modules) {
    const modulePath = normalizedPath(module.path);
    const artifact = filesByPath.get(modulePath);
    if (!artifact) continue;
    issues.push(...validateCodeGenerationModuleArtifact({
      artifact,
      module,
      manifest: options.manifest,
      context: options.context,
    }));
    const source = typeof artifact.content === "string" ? artifact.content : "";
    const providedSymbols = stringArray(artifact.providedSymbols);
    const facts = inspectPythonAst(source, providedSymbols, modulePath === "top-program.py");
    for (const claim of facts.projectSinkClaims) {
      const dependencyPath = projectImportToModulePath(claim.moduleImport);
      const dependencyArtifact = filesByPath.get(dependencyPath);
      if (!dependencyArtifact) {
        issues.push(`${modulePath} project sink dependency ${dependencyPath} is absent from the accepted package`);
        continue;
      }
      const dependencyProvidedSymbols = stringArray(dependencyArtifact.providedSymbols);
      if (!dependencyProvidedSymbols.includes(claim.symbol)) {
        issues.push(
          `${modulePath} project sink ${claim.moduleImport}.${claim.symbol} is not an exact provided symbol of ${dependencyPath}`,
        );
        continue;
      }
      const dependencyFacts = inspectPythonAst(
        typeof dependencyArtifact.content === "string" ? dependencyArtifact.content : "",
        [claim.symbol],
        false,
      );
      if (!dependencyFacts.analysisComplete || !dependencyFacts.verifiedPersistenceSymbols.includes(claim.symbol)) {
        issues.push(
          `${modulePath} project sink ${claim.moduleImport}.${claim.symbol} does not prove path/payload parameter flow ` +
          `to a real final persistence sink on every normal success path in ${dependencyPath}`,
        );
      }
    }
  }
  issues.push(...validateCodeGenerationIntegrationReview({
    review: options.integrationReview,
    manifest: options.manifest,
    context: options.context,
    moduleRecords: options.moduleRecords,
  }));
  return [...new Set(issues)];
}

export function assertCodeGenerationAcceptedPackageClosure(options: {
  manifest: Record<string, unknown>;
  files: Array<Record<string, unknown>>;
  integrationReview: Record<string, unknown>;
  context: CodeGenerationValidationContext;
  moduleRecords?: Array<Record<string, unknown>>;
}): void {
  const issues = validateCodeGenerationAcceptedPackageClosure(options);
  if (issues.length) {
    throw new Error(`Code Generation accepted-package closure failed:\n- ${issues.join("\n- ")}`);
  }
}

export const CODE_GENERATION_ACCEPTED_PACKAGE_SCHEMA_VERSION =
  "autophysicist-code-generation-accepted-package-v2" as const;

function acceptedPackageHashPayload(record: Record<string, unknown>): Record<string, unknown> {
  return {
    inputFingerprint: record.inputFingerprint,
    packageFingerprint: record.packageFingerprint,
    repairPacketSha256: record.repairPacketSha256,
    manifest: record.manifest,
    integrationReview: record.integrationReview,
    moduleArtifacts: record.moduleArtifacts,
    moduleRecords: record.moduleRecords,
    program: record.program,
  };
}

export function computeCodeGenerationAcceptedPackageClosureSha256(
  record: Record<string, unknown>,
): string {
  return createHash("sha256")
    .update(JSON.stringify(acceptedPackageHashPayload(record)), "utf8")
    .digest("hex");
}

export function validateCodeGenerationAcceptedPackageRecord(options: {
  record: Record<string, unknown>;
  context: CodeGenerationValidationContext;
  packageDirectoryName: string;
}): string[] {
  const { record } = options;
  const issues: string[] = [];
  if (record.schemaVersion !== CODE_GENERATION_ACCEPTED_PACKAGE_SCHEMA_VERSION) {
    issues.push(`accepted package schemaVersion must be ${CODE_GENERATION_ACCEPTED_PACKAGE_SCHEMA_VERSION}`);
  }
  const inputFingerprint = nonEmptyString(record.inputFingerprint);
  const packageFingerprint = nonEmptyString(record.packageFingerprint);
  const repairPacketSha256 = record.repairPacketSha256;
  if (!/^[a-f0-9]{64}$/.test(inputFingerprint)) issues.push("accepted package inputFingerprint must be a lowercase SHA-256");
  if (!/^[a-f0-9]{64}$/.test(packageFingerprint)) issues.push("accepted package packageFingerprint must be a lowercase SHA-256");
  if (!(repairPacketSha256 === null || (
    typeof repairPacketSha256 === "string" && /^[a-f0-9]{64}$/.test(repairPacketSha256)
  ))) {
    issues.push("accepted package repairPacketSha256 must be null or a lowercase SHA-256");
  }
  if (packageFingerprint && options.packageDirectoryName !== packageFingerprint.slice(0, 24)) {
    issues.push("accepted package directory does not match packageFingerprint");
  }
  const manifest = asRecord(record.manifest);
  const integrationReview = asRecord(record.integrationReview);
  const program = asRecord(record.program);
  const moduleArtifacts = Array.isArray(record.moduleArtifacts)
    ? record.moduleArtifacts.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  const moduleRecords = Array.isArray(record.moduleRecords)
    ? record.moduleRecords.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
    : [];
  if (!manifest) issues.push("accepted package manifest must be an object");
  if (!integrationReview) issues.push("accepted package integrationReview must be an object");
  if (!program) issues.push("accepted package program must be an object");
  if (!moduleArtifacts.length) issues.push("accepted package moduleArtifacts must be a non-empty object array");
  if (!moduleRecords.length) issues.push("accepted package moduleRecords must be a non-empty object array");

  if (manifest && inputFingerprint && packageFingerprint) {
    const expectedPackageFingerprint = createHash("sha256")
      .update(JSON.stringify({ inputFingerprint, manifest }), "utf8")
      .digest("hex");
    if (packageFingerprint !== expectedPackageFingerprint) {
      issues.push("accepted package packageFingerprint does not bind its inputFingerprint and manifest");
    }
  }
  const closureSha256 = nonEmptyString(record.closureSha256);
  if (!/^[a-f0-9]{64}$/.test(closureSha256)) {
    issues.push("accepted package closureSha256 must be a lowercase SHA-256");
  } else if (closureSha256 !== computeCodeGenerationAcceptedPackageClosureSha256(record)) {
    issues.push("accepted package closureSha256 does not match the persisted closure payload");
  }

  const moduleArtifactPaths = moduleArtifacts.map((entry) => normalizedPath(entry.path));
  const moduleRecordPaths = moduleRecords.map((entry) => normalizedPath(entry.path));
  issues.push(...exactSetIssues(moduleRecordPaths, moduleArtifactPaths, "accepted package moduleRecords paths"));
  for (const [index, moduleRecord] of moduleRecords.entries()) {
    for (const field of ["moduleInterface", "scientificContract"] as const) {
      const value = asRecord(moduleRecord[field]);
      if (!value || !Object.keys(value).length) issues.push(`accepted package moduleRecords[${index}].${field} must not be empty`);
    }
    for (const field of ["providedSymbols", "implementedCoverageKeys"] as const) {
      if (!stringArray(moduleRecord[field]).length) issues.push(`accepted package moduleRecords[${index}].${field} must not be empty`);
    }
  }

  if (manifest && integrationReview) {
    issues.push(...validateCodeGenerationAcceptedPackageClosure({
      manifest,
      files: moduleArtifacts,
      integrationReview,
      context: options.context,
      moduleRecords,
    }));
  }
  if (program) {
    const programFiles = Array.isArray(program.files)
      ? program.files.map(asRecord).filter((entry): entry is Record<string, unknown> => Boolean(entry))
      : [];
    issues.push(...exactSetIssues(
      programFiles.map((entry) => normalizedPath(entry.path)),
      moduleArtifactPaths,
      "accepted package program.files paths",
    ));
    const artifactByPath = new Map(moduleArtifacts.map((entry) => [normalizedPath(entry.path), entry] as const));
    for (const file of programFiles) {
      const filePath = normalizedPath(file.path);
      const artifact = artifactByPath.get(filePath);
      if (artifact && file.content !== artifact.content) {
        issues.push(`accepted package program.files source differs from moduleArtifacts for ${filePath}`);
      }
    }
  }
  return [...new Set(issues)];
}
