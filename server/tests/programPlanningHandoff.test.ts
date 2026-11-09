import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { ResearchRepairPacket, ResearchRepairReceipt } from "../src/types.js";
import {
  buildProgramPlanningHandoffValidationContext,
  buildProgramPlanningRepairLineage,
  isCurrentProgramPlanningRepairContext,
  materializeProgramPlanningHandoffArtifactJson,
  PROGRAM_PLANNING_HANDOFF_MESSAGES,
  validateProgramPlanningHandoffArtifactJson,
} from "../src/services/programPlanningHandoff.js";
import { buildWorkflowArtifactPack } from "../src/services/workflowPromptInput.js";
import { buildProgramPlanValidationContext } from "../src/services/programPlanArtifact.js";

function repairPacket(status: ResearchRepairPacket["status"] = "active"): ResearchRepairPacket {
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "repair-current",
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Programming Plan",
    targetStage: "program_plan_feedback_choice",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "API repair summary",
    issues: [{ id: "issue-1", text: "API issue" }],
    verdictArtifacts: [],
    packetSha256: "packet-sha",
    status,
    createdAt: "2026-07-22T00:00:00.000Z",
    updatedAt: "2026-07-22T00:00:00.000Z",
  };
}

function repairReceipt(): ResearchRepairReceipt {
  return {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: "repair-current",
    reviewedPacketSha256: "packet-sha",
    reviewedVerdictHashes: [],
    addressedIssueIds: ["issue-1"],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["program-plan-current"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId: "program-plan-current",
      changeKind: "content_changed",
      beforeSha256: "a".repeat(64),
      afterSha256: "b".repeat(64),
      summary: "The revised plan addresses the active repair issue.",
    }],
    stageLabel: "Programming Plan",
    createdAt: "2026-07-22T00:01:00.000Z",
  };
}

function repairContext(packet: ResearchRepairPacket): Record<string, unknown> {
  return {
    schemaVersion: "autophysicist-program-planning-repair-context-v2",
    sessionId: "session-current",
    authorityFingerprint: "authority-current",
    repairLineage: buildProgramPlanningRepairLineage(packet),
  };
}

test("Program Planning repair context requires current packet lineage and authority fingerprint", () => {
  const packet = repairPacket();
  const context = repairContext(packet);
  assert.equal(isCurrentProgramPlanningRepairContext({
    context,
    sessionId: "session-current",
    authorityFingerprint: "authority-current",
    packet,
    receipt: undefined,
    packetTargetsProgramPlanning: true,
  }), true);

  assert.equal(isCurrentProgramPlanningRepairContext({
    context,
    sessionId: "session-current",
    authorityFingerprint: "authority-revised",
    packet,
    receipt: undefined,
    packetTargetsProgramPlanning: true,
  }), false);
  assert.equal(isCurrentProgramPlanningRepairContext({
    context: { ...context, schemaVersion: "autophysicist-program-planning-repair-context-v1" },
    sessionId: "session-current",
    authorityFingerprint: "authority-current",
    packet,
    receipt: undefined,
    packetTargetsProgramPlanning: true,
  }), false);
  assert.equal(isCurrentProgramPlanningRepairContext({
    context,
    sessionId: "session-current",
    authorityFingerprint: "authority-current",
    packet: undefined,
    receipt: undefined,
    packetTargetsProgramPlanning: false,
  }), false);
});

test("receipt-recorded Program Planning context requires the matching API receipt", () => {
  const packet = repairPacket("receipt_recorded");
  const context = repairContext(packet);
  assert.equal(isCurrentProgramPlanningRepairContext({
    context,
    sessionId: "session-current",
    authorityFingerprint: "authority-current",
    packet,
    receipt: undefined,
    packetTargetsProgramPlanning: true,
  }), false);
  assert.equal(isCurrentProgramPlanningRepairContext({
    context,
    sessionId: "session-current",
    authorityFingerprint: "authority-current",
    packet,
    receipt: repairReceipt(),
    packetTargetsProgramPlanning: true,
  }), true);
});

function baseHandoffArtifact(artifactIds: string[]): Record<string, unknown> {
  return {
    selectedTarget: { currentRunDisposition: "accepted_current_run" },
    claimEvidenceBoundary: {},
    executableEquations: [],
    derivationHandoff: {},
    calculationNeed: { status: "no_calculation_required" },
    executionBindings: [],
    dataReadiness: {},
    inputFileRoles: [],
    correctionLedger: {},
    conflicts: [],
    blockers: [],
    programPlanningRequirements: [],
    expectedOutputs: [],
    validationGates: [{
      id: "VG-CONTINUE",
      gate: "Accepted route remains valid",
      passCondition: "The exact upstream authority still requires no calculation.",
      repairRouteId: "RR-CONTINUE",
      failureRoute: "Evidence Synthesis",
    }],
    repairRoutes: [{
      routeId: "RR-CONTINUE",
      condition: "The accepted no-calculation route remains valid.",
      route: "Evidence Synthesis",
      rationale: "No executable calculation is required by the upstream authority.",
      preserve: "The exact upstream authority and coverage receipt.",
    }],
    coverageManifest: artifactIds.map((artifactId) => ({
      artifactId,
      status: "considered",
      reason: "",
    })),
  };
}

test("Program Planning Handoff validates required fields and complete current-call coverage", () => {
  const artifactJson = baseHandoffArtifact(["artifact-a", "artifact-b"]);
  artifactJson.coverageManifest = [
    { artifactId: "artifact-a", status: "considered", reason: "" },
    { artifactId: "artifact-b", status: "deferred", reason: "Not load-bearing for this plan." },
  ];
  assert.deepEqual(
    validateProgramPlanningHandoffArtifactJson(artifactJson, ["artifact-a", "artifact-b"]),
    [],
  );

  delete artifactJson.expectedOutputs;
  artifactJson.coverageManifest = [
    { artifactId: "artifact-a", status: "deferred", reason: "" },
  ];
  const issues = validateProgramPlanningHandoffArtifactJson(artifactJson, ["artifact-a", "artifact-b"]);
  assert.ok(issues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.missingTopLevelField("expectedOutputs")));
  assert.ok(issues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageEntryDeferredWithoutReason("artifact-a")));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageDoesNotClassifyCurrentCallArtifact("artifact-b"),
  ));
});

test("Program Planning Handoff requires an explicit current-run disposition", () => {
  for (const selectedTarget of [{}, { currentRunDisposition: "   " }]) {
    const artifactJson = baseHandoffArtifact([]);
    artifactJson.selectedTarget = selectedTarget;
    assert.ok(
      validateProgramPlanningHandoffArtifactJson(artifactJson, []).includes(
        PROGRAM_PLANNING_HANDOFF_MESSAGES.selectedTargetCurrentRunDispositionMustBeNonEmpty,
      ),
    );
  }
  const artifactJson = baseHandoffArtifact([]);
  artifactJson.selectedTarget = [];
  assert.ok(
    validateProgramPlanningHandoffArtifactJson(artifactJson, []).includes(
      PROGRAM_PLANNING_HANDOFF_MESSAGES.mustBeObject("selectedTarget"),
    ),
  );
});

test("Program Planning Handoff binds current-run disposition to the workflow control plane", () => {
  const artifactJson = baseHandoffArtifact([]);
  const context = {
    calculationNeedAuthority: undefined,
    derivationExecutionAuthority: undefined,
    expectedCurrentRunDisposition: "post_reveal_internal_only",
    inputArtifacts: [],
    requiredMissingArtifactIds: [],
    expectedMaterializationRefs: [],
    requiredCalculationIds: [],
    contextIssues: [],
  };
  const issues = validateProgramPlanningHandoffArtifactJson(artifactJson, [], context);
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.selectedTargetCurrentRunDispositionMismatch(
      "post_reveal_internal_only",
    ),
  ));
});

function buildStrictHandoffFixture(firstCalculationId = "CALC-1"): {
  artifactJson: Record<string, unknown>;
  artifactIds: string[];
  validationContext: ReturnType<typeof buildProgramPlanningHandoffValidationContext>;
  calculationNeed: Record<string, unknown>;
} {
  const calculationNeed: Record<string, unknown> = {
    status: "bounded_calculation_required",
    summary: "A bounded independent calculation is required before claim promotion.",
    requiredCalculations: [
      `${firstCalculationId}: independently evaluate the load-bearing observable.`,
      "CALC-2: compare the independent evaluation routes.",
    ],
    prohibitedCalculations: ["Do not substitute an unverified expression."],
    requiredInputs: ["The exact printed parameter table and its representation bounds."],
    expectedOutputs: ["A route-comparison table with factual residuals."],
    readinessChecks: ["Verify exact authority identities before execution."],
    assumptionClasses: [{
      id: "ASSUMPTION-A",
      label: "Authoritative baseline",
      provenance: "Accepted upstream record",
      assumptions: ["Use the printed representation exactly."],
      comparisonRequired: true,
    }],
    numericalSpecification: {
      equations: ["OBSERVABLE-1 is evaluated from the accepted defining relation."],
      dimensionlessVariables: ["u=x/x_ref."],
      boundaryInitialConditions: ["Evaluate only on the declared regular domain."],
      branchParameterizations: ["Preserve the accepted branch label."],
      eventConditions: ["Stop at a singular boundary."],
      convergenceRequirements: ["Compare two independent routes under refinement."],
      outputContracts: ["Record value, units, route, residual, and status."],
      crossConsistencyChecks: ["Route A and route B must agree factually."],
      prohibitedSubstitutions: ["Do not replace the accepted relation with a fit."],
    },
    scopeReconciliation: {
      contractedScope: "Accepted contract scope",
      effectiveScope: "Executable bounded scope",
      differences: ["One claim remains conditional until independent execution."],
      noveltyRefreshRequired: true,
    },
    repairRoute: "none",
    nextStageRecommendation: "Proceed to Programming Plan with the exact bounded contract.",
  };
  const pack = buildWorkflowArtifactPack([
    {
      id: "calculation-need-authority",
      label: "Calculation-Need authority",
      content: JSON.stringify(calculationNeed),
      sourcePath: "authority/calculation-need.json",
      required: true,
      preserveId: true,
    },
    {
      id: "formula-and-parameter-authority",
      label: "Formula and parameter authority",
      content: JSON.stringify({ equations: ["OBSERVABLE-1"], parameters: { x_ref: 1 } }),
      sourcePath: "authority/formula-ledger.json",
      required: true,
      preserveId: true,
    },
    {
      id: "derivation-execution-authority",
      label: "Derivation Execution authority",
      content: JSON.stringify({
        equations: Array.from({ length: 40 }, (_, index) => `EQ-${index}`),
        symbolTable: Array.from({ length: 18 }, (_, index) => `SYM-${index}`),
        sourceDependencyClosure: Array.from({ length: 62 }, (_, index) => `SRC-${index}`),
        sourceRegressionManifest: Array.from({ length: 7 }, (_, index) => `REG-${index}`),
        coverageManifest: Array.from({ length: 9 }, (_, index) => `COV-${index}`),
      }),
      sourcePath: "authority/derivation-execution.json",
      required: true,
      preserveId: true,
    },
    {
      id: "original-source-authority",
      label: "Original multi-document TeX source authority",
      content: [
        "GLOBAL SOURCE CHUNK ID: document_001_source_chunk_000001 (1/3)",
        'BEGIN SOURCE FILE PART path="main.tex" lines=1-3 file_sha256=test part_sha256=test',
        "first document",
        'END SOURCE FILE PART path="main.tex"',
        "GLOBAL SOURCE CHUNK ID: document_001_source_chunk_000002 (2/3)",
        'BEGIN SOURCE FILE PART path="sections/model.ltx" lines=4-8 file_sha256=test part_sha256=test',
        "nested source",
        'END SOURCE FILE PART path="sections/model.ltx"',
        "GLOBAL SOURCE CHUNK ID: document_002_source_chunk_000001 (3/3)",
        'BEGIN SOURCE FILE PART path="main.tex" lines=1-5 file_sha256=test part_sha256=test',
        "second document",
        'END SOURCE FILE PART path="main.tex"',
      ].join("\n"),
      sourcePath: "authority/original-source-bundle.txt",
      required: false,
      preserveId: true,
    },
  ]);
  const validationContext = buildProgramPlanningHandoffValidationContext(pack.text);
  const artifactIds = pack.artifacts.map((entry) => entry.id);
  const calculationMarker = pack.artifacts.find((entry) => entry.id === "calculation-need-authority");
  const formulaMarker = pack.artifacts.find((entry) => entry.id === "formula-and-parameter-authority");
  const executionMarker = pack.artifacts.find((entry) => entry.id === "derivation-execution-authority");
  const sourceMarker = pack.artifacts.find((entry) => entry.id === "original-source-authority");
  assert.ok(calculationMarker?.sha256);
  assert.ok(formulaMarker?.sha256);
  assert.ok(executionMarker?.sha256);
  assert.ok(sourceMarker?.sha256);

  const artifactJson = baseHandoffArtifact(artifactIds);
  artifactJson.inputFileRoles = [
    {
      artifactId: calculationMarker.id,
      sha256: calculationMarker.sha256,
      sourcePath: calculationMarker.sourcePath,
      role: "calculation obligation authority",
      required: true,
    },
    {
      artifactId: executionMarker.id,
      sha256: executionMarker.sha256,
      sourcePath: executionMarker.sourcePath,
      role: "complete Derivation Execution structural authority",
      required: true,
    },
    {
      artifactId: formulaMarker.id,
      sha256: formulaMarker.sha256,
      sourcePath: formulaMarker.sourcePath,
      role: "executable formula and parameter source",
      required: true,
    },
    {
      artifactId: sourceMarker.id,
      sha256: sourceMarker.sha256,
      sourcePath: sourceMarker.sourcePath,
      role: "original multi-document source provenance",
      required: false,
    },
  ];
  artifactJson.calculationNeed = {
    ...calculationNeed,
    executionMaterializations: validationContext.expectedMaterializationRefs.map(
      (requirementRef, index) => ({
        materializationId: `MAT-${index + 1}`,
        requirementRefs: [requirementRef],
        sourceArtifacts: [{
          artifactId: formulaMarker.id,
          sha256: formulaMarker.sha256,
          sourceLocator: "/equations/0",
        }],
        implementationTarget: `runtime binding ${index + 1}`,
        materializationMethod: "Transcribe the accepted typed value or relation into the runtime contract.",
        verification: "Round-trip the typed value against the exact source artifact before execution.",
      }),
    ),
  };
  artifactJson.programPlanningRequirements = [
    { id: "REQ-1", blockId: "BLOCK-1", obligations: [firstCalculationId, "CALC-2"] },
  ];
  artifactJson.expectedOutputs = [
    { id: "OUT-1", description: "Independent observable evaluation." },
    { id: "OUT-2", description: "Route-comparison table and residuals." },
  ];
  const materializationIds = validationContext.expectedMaterializationRefs.map(
    (_requirementRef, index) => `MAT-${index + 1}`,
  );
  const splitIndex = Math.ceil(materializationIds.length / 2);
  artifactJson.executionBindings = [
    {
      bindingId: "EXEC-BIND-1",
      purpose: "Evaluate the load-bearing observable from the first bounded calculation.",
      calculationIds: [firstCalculationId],
      materializationIds: materializationIds.slice(0, splitIndex),
      outputIds: ["OUT-1"],
    },
    {
      bindingId: "EXEC-BIND-2",
      purpose: "Compare the two independent evaluation routes and persist residuals.",
      calculationIds: ["CALC-2"],
      materializationIds: materializationIds.slice(splitIndex),
      outputIds: ["OUT-2"],
    },
  ];
  artifactJson.executableEquations = [{
    conditional_executable_allowlist: Array.from({ length: 24 }, (_, index) => index),
    registry_only_non_executable: Array.from({ length: 11 }, (_, index) => index + 24),
    suppressed_guard_only: Array.from({ length: 5 }, (_, index) => index + 35),
  }];
  artifactJson.derivationHandoff = {
    immutableExecutionBindings: {
      artifactId: executionMarker.id,
      sha256: executionMarker.sha256,
      bindings: [
        { locator: "/symbolTable", count: 18 },
        { locator: "/sourceDependencyClosure", count: 62 },
        { locator: "/sourceRegressionManifest", count: 7 },
        { locator: "/coverageManifest", count: 9 },
      ],
    },
  };
  return { artifactJson, artifactIds, validationContext, calculationNeed };
}

test("Program Planning Handoff preserves the full Calculation-Need contract and executable bindings", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  assert.deepEqual(
    validateProgramPlanningHandoffArtifactJson(
      artifactJson,
      artifactIds,
      validationContext,
    ),
    [],
  );
});

test("Program Planning Handoff rejects any transformed or omitted Calculation-Need scientific field", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  const calculationNeed = artifactJson.calculationNeed as Record<string, unknown>;
  calculationNeed.summary = "Compressed summary.";
  calculationNeed.requiredCalculations = [
    "CALC-2: compare the independent evaluation routes.",
    "CALC-1: independently evaluate the load-bearing observable.",
  ];
  delete calculationNeed.prohibitedCalculations;
  calculationNeed.scopeReconciliation = {
    contractedScope: "Accepted contract scope",
    effectiveScope: "Locally broadened scope",
    differences: [],
    noveltyRefreshRequired: false,
  };
  (calculationNeed.numericalSpecification as Record<string, unknown>).inventedField = [
    "A locally invented numerical obligation.",
  ];
  delete calculationNeed.nextStageRecommendation;

  const issues = validateProgramPlanningHandoffArtifactJson(
    artifactJson,
    artifactIds,
    validationContext,
  );
  for (const field of [
    "summary",
    "requiredCalculations",
    "prohibitedCalculations",
    "scopeReconciliation",
    "nextStageRecommendation",
  ]) {
    assert.ok(
      issues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.calculationNeedFieldNotPreserved(field)),
      `expected exact-preservation issue for ${field}`,
    );
  }
  assert.ok(
    issues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.numericalSpecificationNotPreserved),
    "expected exact-preservation issue for numericalSpecification",
  );
});

test("Program Planning Handoff does not treat collapsed string whitespace as exact preservation", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  const calculationNeed = artifactJson.calculationNeed as Record<string, unknown>;
  calculationNeed.summary = String(calculationNeed.summary).replace("bounded independent", "bounded  independent");
  assert.ok(
    validateProgramPlanningHandoffArtifactJson(
      artifactJson,
      artifactIds,
      validationContext,
    ).includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.calculationNeedFieldNotPreserved("summary")),
  );
});

test("Program Planning Handoff validation gates use unique IDs and one dedicated repair route", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  artifactJson.validationGates = [
    {
      id: "VG-DUPLICATE",
      gate: "Independent check",
      passCondition: "The independent route passes.",
      repairRouteId: "RR-CONTINUE",
      failureRoute: "Programming Plan or Derivation Plan according to root cause",
    },
    {
      id: "VG-DUPLICATE",
      gate: "",
      passCondition: "A second condition passes.",
      repairRouteId: "RR-NOT-DECLARED",
    },
  ];

  const issues = validateProgramPlanningHandoffArtifactJson(
    artifactJson,
    artifactIds,
    validationContext,
  );
  assert.ok(issues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.failureRouteAmbiguous(0)));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.failureRouteMustMatchRepairRoute(0, "RR-CONTINUE"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate("validationGates", "id", "VG-DUPLICATE"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("validationGates", 1, "gate"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.repairRouteIdNotDedicated("validationGates", 1, "RR-NOT-DECLARED"),
  ));
});

test("Program Planning Handoff rejects compressed Calculation-Need state and incomplete authority roles", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  const calculationNeed = artifactJson.calculationNeed as Record<string, unknown>;
  delete calculationNeed.assumptionClasses;
  calculationNeed.numericalSpecification = {
    equations: ["OBSERVABLE-1 is evaluated from the accepted defining relation."],
    dimensionlessVariables: ["u=x/x_ref."],
    boundaryInitialConditions: ["Evaluate only on the declared regular domain."],
    branchParameterizations: ["Preserve the accepted branch label."],
    eventConditions: ["Stop at a singular boundary."],
    convergenceRequirements: ["Compare two independent routes under refinement."],
    outputContracts: ["Record value, units, route, residual, and status."],
  };
  const materializations = calculationNeed.executionMaterializations as unknown[];
  materializations.pop();
  const unboundRequirementRef = validationContext.expectedMaterializationRefs[
    validationContext.expectedMaterializationRefs.length - 1
  ];
  assert.ok(unboundRequirementRef);
  (artifactJson.inputFileRoles as unknown[]).splice(2, 1);
  artifactJson.repairRoutes = [{
    condition: "A conflict remains.",
    route: "Upstream",
    preserve: "Prior evidence.",
  }];
  artifactJson.conflicts = [{
    id: "CONFLICT-1",
    baselineArtifactId: "calculation-need-authority",
    baselineLocator: "/requiredInputs/0",
    laterArtifactId: "formula-and-parameter-authority",
    laterLocator: "/parameters",
    disposition: "Return upstream.",
    owningRepairStage: "Upstream",
  }];

  const issues = validateProgramPlanningHandoffArtifactJson(
    artifactJson,
    artifactIds,
    validationContext,
  );
  assert.ok(issues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.assumptionClassesMustPreserveArray));
  assert.ok(issues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.assumptionClassesNotPreserved));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.missingDespiteUpstream(
      "calculationNeed.numericalSpecification.crossConsistencyChecks",
    ),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.missingDespiteUpstream(
      "calculationNeed.numericalSpecification.prohibitedSubstitutions",
    ),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesMissingRequiredArtifact("formula-and-parameter-authority"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationsDoNotBindRequirement(unboundRequirementRef),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("repairRoutes", 0, "routeId"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("repairRoutes", 0, "rationale"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("conflicts", 0, "rationale"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("conflicts", 0, "repairRouteId"),
  ));
});

test("Program Planning Handoff rejects hash drift and optional-to-required authority promotion", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  const roles = artifactJson.inputFileRoles as Array<Record<string, unknown>>;
  roles[0].sha256 = "f".repeat(64);
  const optional = validationContext.inputArtifacts[0];
  assert.ok(optional);
  optional.required = false;

  const issues = validateProgramPlanningHandoffArtifactJson(
    artifactJson,
    artifactIds,
    validationContext,
  );
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesHashMismatch("calculation-need-authority"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesRequiredFlagMustRemain("calculation-need-authority", false),
  ));
});

test("Program Planning Handoff mechanically verifies materialization locators and Execution closure", () => {
  const fixture = buildStrictHandoffFixture();
  const validate = (artifactJson: Record<string, unknown>) =>
    validateProgramPlanningHandoffArtifactJson(
      artifactJson,
      fixture.artifactIds,
      fixture.validationContext,
    );

  const duplicate = structuredClone(fixture.artifactJson);
  const duplicateMats = (duplicate.calculationNeed as Record<string, unknown>)
    .executionMaterializations as Array<Record<string, unknown>>;
  duplicateMats[1].materializationId = duplicateMats[0].materializationId;
  assert.ok(validate(duplicate).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate(
      "calculationNeed.executionMaterializations",
      "materializationId",
      String(duplicateMats[0].materializationId),
    ),
  ));

  for (const locator of ["/equations/~2", "main.tex lines 3-1"]) {
    const invalid = structuredClone(fixture.artifactJson);
    const mats = (invalid.calculationNeed as Record<string, unknown>)
      .executionMaterializations as Array<Record<string, unknown>>;
    ((mats[0].sourceArtifacts as Array<Record<string, unknown>>)[0]).sourceLocator = locator;
    assert.ok(validate(invalid).includes(
      PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationLocatorInvalid(0, 0),
    ));
  }

  for (const locator of [
    "/equations/999",
    "/equations/0 and /parameters",
    "/equations/0..2",
  ]) {
    const missingPointer = structuredClone(fixture.artifactJson);
    const missingMats = (missingPointer.calculationNeed as Record<string, unknown>)
      .executionMaterializations as Array<Record<string, unknown>>;
    ((missingMats[0].sourceArtifacts as Array<Record<string, unknown>>)[0]).sourceLocator =
      locator;
    assert.ok(validate(missingPointer).includes(
      PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationPointerMissing(
        0,
        0,
        "formula-and-parameter-authority",
      ),
    ));
  }

  const unexpectedRequirement = structuredClone(fixture.artifactJson);
  const unexpectedMats = (unexpectedRequirement.calculationNeed as Record<string, unknown>)
    .executionMaterializations as Array<Record<string, unknown>>;
  (unexpectedMats[0].requirementRefs as string[]).push("/summary", "/missing-requirement");
  const unexpectedIssues = validate(unexpectedRequirement);
  assert.ok(unexpectedIssues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationsBindUnexpectedRequirement("/summary"),
  ));
  assert.ok(unexpectedIssues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationRequirementPointerMissing(
      "/missing-requirement",
    ),
  ));

  for (const mutate of [
    (partition: Record<string, unknown>) =>
      (partition.conditional_executable_allowlist as number[]).pop(),
    (partition: Record<string, unknown>) => {
      (partition.registry_only_non_executable as number[])[0] = 0;
    },
    (partition: Record<string, unknown>) => {
      (partition.suppressed_guard_only as number[])[0] = 40;
    },
  ]) {
    const invalid = structuredClone(fixture.artifactJson);
    mutate((invalid.executableEquations as Array<Record<string, unknown>>)[0]);
    assert.ok(validate(invalid).some((issue) =>
      issue === PROGRAM_PLANNING_HANDOFF_MESSAGES.executionPartitionInvalid(
        "must exhaust indices 0..39 exactly once",
      )
    ));
  }

  const extraPartitionEntry = structuredClone(fixture.artifactJson);
  (extraPartitionEntry.executableEquations as unknown[]).push({ note: "uncontrolled extra entry" });
  assert.ok(validate(extraPartitionEntry).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.executionPartitionRequired,
  ));

  for (const mutate of [
    (bindings: Array<Record<string, unknown>>) => {
      [bindings[0].count, bindings[1].count] = [bindings[1].count, bindings[0].count];
    },
    (bindings: Array<Record<string, unknown>>) => bindings.pop(),
  ]) {
    const invalid = structuredClone(fixture.artifactJson);
    const handoff = invalid.derivationHandoff as Record<string, unknown>;
    const immutable = handoff.immutableExecutionBindings as Record<string, unknown>;
    mutate(immutable.bindings as Array<Record<string, unknown>>);
    assert.ok(validate(invalid).some((issue) =>
      issue.startsWith("derivationHandoff immutable Execution binding ")
    ));
  }
});

test("Program Planning Handoff resolves JSON and source locators against the cited representation", () => {
  const fixture = buildStrictHandoffFixture();
  const validate = (artifactJson: Record<string, unknown>) =>
    validateProgramPlanningHandoffArtifactJson(
      artifactJson,
      fixture.artifactIds,
      fixture.validationContext,
    );
  const sourceAuthority = fixture.validationContext.inputArtifacts.find(
    (entry) => entry.artifactId === "original-source-authority",
  );
  assert.ok(sourceAuthority?.sha256);

  const useSourceLocator = (
    artifactJson: Record<string, unknown>,
    locator: string,
  ): void => {
    const mats = (artifactJson.calculationNeed as Record<string, unknown>)
      .executionMaterializations as Array<Record<string, unknown>>;
    const source = (mats[0].sourceArtifacts as Array<Record<string, unknown>>)[0];
    source.artifactId = sourceAuthority.artifactId;
    source.sha256 = sourceAuthority.sha256;
    source.sourceLocator = locator;
  };

  for (const locator of [
    'document_001 path="main.tex" lines=1-3',
    'document_001 path="sections/model.ltx" lines=4-8',
  ]) {
    const valid = structuredClone(fixture.artifactJson);
    useSourceLocator(valid, locator);
    assert.deepEqual(validate(valid), []);
  }

  for (const locator of [
    '"main.tex" lines 1-2',
    'document_001 path="main.tex" lines=1-4',
    'document_003 path="main.tex" lines=1-2',
    "/equations/0",
  ]) {
    const invalid = structuredClone(fixture.artifactJson);
    useSourceLocator(invalid, locator);
    assert.ok(validate(invalid).includes(
      PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationPointerMissing(
        0,
        0,
        sourceAuthority.artifactId,
      ),
    ));
  }

  const jsonWithSourceRange = structuredClone(fixture.artifactJson);
  const jsonMats = (jsonWithSourceRange.calculationNeed as Record<string, unknown>)
    .executionMaterializations as Array<Record<string, unknown>>;
  ((jsonMats[0].sourceArtifacts as Array<Record<string, unknown>>)[0]).sourceLocator =
    '"main.tex" lines 1-2';
  assert.ok(validate(jsonWithSourceRange).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.materializationPointerMissing(
      0,
      0,
      "formula-and-parameter-authority",
    ),
  ));
});

test("Program Planning Handoff validates conflict provenance with the same locator authority", () => {
  const fixture = buildStrictHandoffFixture();
  const validate = (artifactJson: Record<string, unknown>) =>
    validateProgramPlanningHandoffArtifactJson(
      artifactJson,
      fixture.artifactIds,
      fixture.validationContext,
    );
  const conflict = {
    id: "CONFLICT-LOCATOR-1",
    baselineArtifactId: "formula-and-parameter-authority",
    baselineLocator: "/equations/0",
    laterArtifactId: "original-source-authority",
    laterLocator: 'document_001 path="main.tex" lines=1-2',
    disposition: "Repair the discrepancy before execution.",
    rationale: "The two current-call authorities disagree on a load-bearing relation.",
    owningRepairStage: "Derivation Plan",
    repairRouteId: "RR-CONTINUE",
  };
  const valid = structuredClone(fixture.artifactJson);
  valid.conflicts = [conflict];
  assert.deepEqual(validate(valid), []);

  const unknown = structuredClone(valid);
  (unknown.conflicts as Array<Record<string, unknown>>)[0].laterArtifactId = "invented-authority";
  assert.ok(validate(unknown).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictAuthorityUnknown(
      0,
      "later",
      "invented-authority",
    ),
  ));

  const missing = structuredClone(valid);
  (missing.conflicts as Array<Record<string, unknown>>)[0].baselineLocator = "/equations/999";
  assert.ok(validate(missing).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictAuthorityLocatorMissing(
      0,
      "baseline",
      "formula-and-parameter-authority",
    ),
  ));

  const arity = structuredClone(valid);
  arity.conflicts = [{
    ...conflict,
    laterArtifactId: undefined,
    laterLocator: undefined,
    laterArtifactIds: ["formula-and-parameter-authority", "original-source-authority"],
    laterLocators: ["/parameters"],
  }];
  assert.ok(validate(arity).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.conflictLaterAuthorityArityMismatch(0),
  ));
});

test("Program Planning Handoff preserves API-authored execution relation closure", () => {
  const fixture = buildStrictHandoffFixture();
  const validate = (artifactJson: Record<string, unknown>) =>
    validateProgramPlanningHandoffArtifactJson(
      artifactJson,
      fixture.artifactIds,
      fixture.validationContext,
    );

  const sharedInput = structuredClone(fixture.artifactJson);
  const sharedBindings = sharedInput.executionBindings as Array<Record<string, unknown>>;
  (sharedBindings[1].materializationIds as string[]).push("MAT-1");
  assert.deepEqual(validate(sharedInput), []);

  const unknown = structuredClone(fixture.artifactJson);
  const unknownBindings = unknown.executionBindings as Array<Record<string, unknown>>;
  (unknownBindings[0].calculationIds as string[])[0] = "CALC-UNKNOWN";
  const unknownIssues = validate(unknown);
  assert.ok(unknownIssues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.executionBindingUnknownId(
      0,
      "calculationIds",
      "CALC-UNKNOWN",
    ),
  ));
  assert.ok(unknownIssues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.executionBindingMissingId("calculationIds", "CALC-1"),
  ));

  const duplicateId = structuredClone(fixture.artifactJson);
  const duplicateBindings = duplicateId.executionBindings as Array<Record<string, unknown>>;
  duplicateBindings[1].bindingId = duplicateBindings[0].bindingId;
  assert.ok(validate(duplicateId).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate(
      "executionBindings",
      "bindingId",
      String(duplicateBindings[0].bindingId),
    ),
  ));

  const duplicateMember = structuredClone(fixture.artifactJson);
  const memberBindings = duplicateMember.executionBindings as Array<Record<string, unknown>>;
  (memberBindings[0].materializationIds as string[]).push("MAT-1");
  assert.ok(validate(duplicateMember).includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.containsDuplicate(
      "executionBindings[0].materializationIds",
      "id",
      "MAT-1",
    ),
  ));
});

test("Program Planning Handoff and Programming Plan share one mechanical calculation ID grammar", () => {
  const fixture = buildStrictHandoffFixture("CALC");
  assert.deepEqual(fixture.validationContext.requiredCalculationIds, ["CALC", "CALC-2"]);
  assert.deepEqual(
    validateProgramPlanningHandoffArtifactJson(
      fixture.artifactJson,
      fixture.artifactIds,
      fixture.validationContext,
    ),
    [],
  );
  const planContext = buildProgramPlanValidationContext(fixture.artifactJson);
  assert.deepEqual(
    planContext.authorizedCalculations.map((entry) => entry.id),
    ["CALC", "CALC-2"],
  );
  assert.deepEqual(
    planContext.executionBindings.map((entry) => entry.calculationIds),
    [["CALC"], ["CALC-2"]],
  );
});

test("Program Planning Handoff context prefers exact stage authority IDs and fails closed without Execution", () => {
  const preferredCalculationNeed = {
    status: "no_calculation_required",
    summary: "The exact current stage authority.",
    requiredCalculations: [],
    prohibitedCalculations: [],
    requiredInputs: [],
    expectedOutputs: [],
    readinessChecks: [],
    scopeReconciliation: {},
    repairRoute: "none",
    nextStageRecommendation: "Proceed.",
  };
  const pack = buildWorkflowArtifactPack([
    {
      id: "program-planning-calculation-need-current",
      label: "Exact Calculation-Need",
      content: JSON.stringify(preferredCalculationNeed),
      required: true,
      preserveId: true,
    },
    {
      id: "calculation-need-decoy",
      label: "Decoy Calculation-Need",
      content: JSON.stringify({ ...preferredCalculationNeed, summary: "Decoy." }),
      required: false,
      preserveId: true,
    },
    {
      id: "program-planning-derivation-execution-current",
      label: "Exact Derivation Execution",
      content: JSON.stringify({
        equations: [],
        symbolTable: [],
        sourceDependencyClosure: [],
        sourceRegressionManifest: [],
        coverageManifest: [],
      }),
      required: true,
      preserveId: true,
    },
  ]);
  const context = buildProgramPlanningHandoffValidationContext(pack.text);
  assert.equal(
    context.calculationNeedAuthority?.artifactId,
    "program-planning-calculation-need-current",
  );
  assert.equal(
    context.derivationExecutionAuthority?.artifactId,
    "program-planning-derivation-execution-current",
  );
  assert.deepEqual(context.contextIssues, []);

  const withoutExecution = buildWorkflowArtifactPack([
    {
      id: "program-planning-calculation-need-current",
      label: "Exact Calculation-Need",
      content: JSON.stringify(preferredCalculationNeed),
      required: true,
      preserveId: true,
    },
  ]);
  assert.ok(
    buildProgramPlanningHandoffValidationContext(withoutExecution.text).contextIssues
      .some((issue) => issue.includes("does not contain an identifiable Derivation Execution authority")),
  );

  const invalidExactWithDecoy = buildWorkflowArtifactPack([
    {
      id: "program-planning-calculation-need-current",
      label: "Exact Calculation-Need",
      content: JSON.stringify(preferredCalculationNeed),
      required: true,
      preserveId: true,
    },
    {
      id: "program-planning-derivation-execution-current",
      label: "Malformed exact Derivation Execution",
      content: JSON.stringify({ equations: [], symbolTable: [] }),
      required: true,
      preserveId: true,
    },
    {
      id: "derivation-execution-decoy",
      label: "Structurally complete decoy",
      content: JSON.stringify({
        equations: [],
        symbolTable: [],
        sourceDependencyClosure: [],
        sourceRegressionManifest: [],
        coverageManifest: [],
      }),
      required: false,
      preserveId: true,
    },
  ]);
  assert.ok(
    buildProgramPlanningHandoffValidationContext(invalidExactWithDecoy.text).contextIssues
      .some((issue) => issue.includes("exact Derivation Execution authority") && issue.includes("not a valid complete Execution object")),
  );
});

// ---------------------------------------------------------------------------------------
// Engine-injected echo fields (materializeArtifactJson hook) share the validator's registry.
// ---------------------------------------------------------------------------------------

test("Program Planning Handoff materialization echoes registered identities and leaves judgments and coverage alone", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  const authoredRoles = artifactJson.inputFileRoles as Array<Record<string, unknown>>;
  const executionAuthority = validationContext.derivationExecutionAuthority;
  assert.ok(executionAuthority);

  const apiAuthored = structuredClone(artifactJson);
  const apiRoles = apiAuthored.inputFileRoles as Array<Record<string, unknown>>;
  // Stale hash, flipped required flag, and a path leaked from another artifact on a
  // registered id; one id from another session with a well-formed hash.
  apiRoles[0]!.sha256 = "f".repeat(64);
  apiRoles[0]!.required = false;
  apiRoles[0]!.sourcePath = "autophysicist-output/other-session/leaked/path.json";
  apiRoles.push({
    artifactId: "program-planning-foreign-session-0123456789ab",
    sha256: "e".repeat(64),
    sourcePath: "autophysicist-output/other-session/foreign.json",
    role: "stale template role",
    required: true,
  });
  (apiAuthored.selectedTarget as Record<string, unknown>).currentRunDisposition = "journal_level_aspiration";
  const apiMaterializations = (apiAuthored.calculationNeed as Record<string, unknown>)
    .executionMaterializations as Array<Record<string, unknown>>;
  (apiMaterializations[0]!.sourceArtifacts as Array<Record<string, unknown>>)[0]!.sha256 = "d".repeat(64);
  (apiAuthored.derivationHandoff as Record<string, unknown>).immutableExecutionBindings = {
    artifactId: "wrong-execution-id",
    sha256: "0".repeat(64),
    bindings: [{ locator: "/symbolTable", count: 1 }],
    apiNote: "kept as authored",
  };
  // One coverage entry omitted: the hook must not prefill it.
  apiAuthored.coverageManifest = (apiAuthored.coverageManifest as unknown[]).slice(1);
  const frozen = structuredClone(apiAuthored);
  const context = { ...validationContext, expectedCurrentRunDisposition: "post_reveal_internal_only" };

  const materialized = materializeProgramPlanningHandoffArtifactJson(apiAuthored, context);
  assert.deepEqual(materialized.issues, [], "the hook emits no defect of its own");
  assert.deepEqual(apiAuthored, frozen, "the API-authored artifact is never mutated");
  const accepted = materialized.artifactJson;
  const acceptedRoles = accepted.inputFileRoles as Array<Record<string, unknown>>;
  assert.equal(acceptedRoles[0]!.sha256, authoredRoles[0]!.sha256);
  assert.equal(acceptedRoles[0]!.required, true);
  assert.equal(acceptedRoles[0]!.sourcePath, authoredRoles[0]!.sourcePath);
  assert.equal(acceptedRoles[0]!.role, authoredRoles[0]!.role, "the API-authored role is untouched");
  assert.deepEqual(acceptedRoles[4], apiRoles[4], "an unregistered id is left exactly as authored");
  assert.equal(
    (accepted.selectedTarget as Record<string, unknown>).currentRunDisposition,
    "post_reveal_internal_only",
  );
  const acceptedMaterializations = (accepted.calculationNeed as Record<string, unknown>)
    .executionMaterializations as Array<Record<string, unknown>>;
  assert.equal(
    (acceptedMaterializations[0]!.sourceArtifacts as Array<Record<string, unknown>>)[0]!.sha256,
    authoredRoles[2]!.sha256,
    "the source hash is the registered hash of the cited formula authority",
  );
  assert.equal(
    (acceptedMaterializations[0]!.sourceArtifacts as Array<Record<string, unknown>>)[0]!.sourceLocator,
    "/equations/0",
    "the API-authored locator is untouched",
  );
  assert.deepEqual(
    (accepted.derivationHandoff as Record<string, unknown>).immutableExecutionBindings,
    {
      artifactId: executionAuthority.artifactId,
      sha256: executionAuthority.sha256,
      bindings: [
        { locator: "/symbolTable", count: 18 },
        { locator: "/sourceDependencyClosure", count: 62 },
        { locator: "/sourceRegressionManifest", count: 7 },
        { locator: "/coverageManifest", count: 9 },
      ],
      apiNote: "kept as authored",
    },
  );
  assert.deepEqual(accepted.coverageManifest, frozen.coverageManifest, "coverageManifest is never prefilled");

  const issues = validateProgramPlanningHandoffArtifactJson(accepted, artifactIds, context);
  assert.deepEqual(
    [...issues].sort(),
    [
      PROGRAM_PLANNING_HANDOFF_MESSAGES.coverageDoesNotClassifyCurrentCallArtifact(artifactIds[0]!),
      PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesNonReadableArtifact(
        "program-planning-foreign-session-0123456789ab",
      ),
    ].sort(),
    "only the API-authored omission and the foreign id remain defects",
  );
  // Without the hook the same artifact carries every echo defect the hook removes.
  const rawIssues = validateProgramPlanningHandoffArtifactJson(apiAuthored, artifactIds, context);
  for (const expected of [
    PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesHashMismatch(artifactIds[0]!),
    PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesRequiredFlagMustRemain(artifactIds[0]!, true),
    PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesSourcePathMustBePreserved(artifactIds[0]!),
    PROGRAM_PLANNING_HANDOFF_MESSAGES.selectedTargetCurrentRunDispositionMismatch("post_reveal_internal_only"),
    PROGRAM_PLANNING_HANDOFF_MESSAGES.immutableExecutionBindingInvalid("/symbolTable"),
  ]) {
    assert.ok(rawIssues.includes(expected), `expected the raw artifact to carry: ${expected}`);
  }
});

test("Program Planning Handoff materialization deletes an API-written sourcePath when the marker carries none", () => {
  const pack = buildWorkflowArtifactPack([
    {
      id: "program-planning-calculation-need-pathless",
      label: "Calculation-Need authority without a source path",
      content: JSON.stringify({
        status: "no_calculation_required",
        requiredCalculations: [],
        prohibitedCalculations: [],
        requiredInputs: [],
        repairRoute: "none",
      }),
      required: true,
      preserveId: true,
    },
  ]);
  const marker = pack.artifacts[0];
  assert.ok(marker?.sha256);
  assert.ok(!marker.sourcePath, "the fixture marker carries no source path");
  const context = buildProgramPlanningHandoffValidationContext(pack.text);
  const apiAuthored = baseHandoffArtifact([marker.id]);
  apiAuthored.inputFileRoles = [{
    artifactId: marker.id,
    sha256: "a".repeat(64),
    sourcePath: "autophysicist-output/other-session/research_target_contract.json",
    role: "calculation obligation authority",
    required: false,
  }];
  const accepted = materializeProgramPlanningHandoffArtifactJson(apiAuthored, context).artifactJson;
  const role = (accepted.inputFileRoles as Array<Record<string, unknown>>)[0]!;
  assert.equal(role.sha256, marker.sha256);
  assert.equal(role.required, true);
  assert.equal(Object.prototype.hasOwnProperty.call(role, "sourcePath"), false, "the leaked path key is deleted");
  assert.equal(role.role, "calculation obligation authority");
  assert.equal(
    (apiAuthored.inputFileRoles as Array<Record<string, unknown>>)[0]!.sourcePath,
    "autophysicist-output/other-session/research_target_contract.json",
    "the API-authored artifact is never mutated",
  );
});

test("Program Planning Handoff materialization is a no-op on missing or malformed containers", () => {
  const { validationContext } = buildStrictHandoffFixture();
  const apiAuthored: Record<string, unknown> = {
    selectedTarget: "not-a-record",
    inputFileRoles: "not-an-array",
    calculationNeed: { executionMaterializations: [{ sourceArtifacts: "not-an-array" }, null] },
    coverageManifest: [],
  };
  const frozen = structuredClone(apiAuthored);
  const materialized = materializeProgramPlanningHandoffArtifactJson(apiAuthored, validationContext);
  assert.deepEqual(materialized.issues, []);
  assert.deepEqual(materialized.artifactJson, frozen, "no container is created or reshaped");
  assert.equal(
    Object.prototype.hasOwnProperty.call(materialized.artifactJson, "derivationHandoff"),
    false,
    "a missing derivationHandoff stays a validator defect rather than being created",
  );
});

test("Program Planning Handoff names a structured repair-route field as a plain-string defect next to the non-empty defect", () => {
  const { artifactJson, artifactIds, validationContext } = buildStrictHandoffFixture();
  const routes = artifactJson.repairRoutes as Array<Record<string, unknown>>;
  routes[0].preserve = ["a", "b"];
  const issues = validateProgramPlanningHandoffArtifactJson(artifactJson, artifactIds, validationContext);
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("repairRoutes", 0, "preserve"),
  ));
  assert.ok(issues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBePlainString("repairRoutes", 0, "preserve"),
  ));
  assert.equal(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBePlainString("repairRoutes", 0, "preserve"),
    "repairRoutes[0].preserve must be a plain string, not an array or object",
  );
  // An object is named the same way; a plain non-empty string draws neither defect.
  routes[0].preserve = { items: ["a"] };
  const objectIssues = validateProgramPlanningHandoffArtifactJson(artifactJson, artifactIds, validationContext);
  assert.ok(objectIssues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBePlainString("repairRoutes", 0, "preserve"),
  ));
  routes[0].preserve = "a; b";
  const stringIssues = validateProgramPlanningHandoffArtifactJson(artifactJson, artifactIds, validationContext);
  assert.equal(stringIssues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBePlainString("repairRoutes", 0, "preserve"),
  ), false);
  assert.equal(stringIssues.includes(
    PROGRAM_PLANNING_HANDOFF_MESSAGES.entryFieldMustBeNonEmpty("repairRoutes", 0, "preserve"),
  ), false);
});

const orchestratorText = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");

test("the Program Planning Handoff prompt states the plain-string repair-route rule and the leading-identifier grammar", () => {
  const start = orchestratorText.indexOf("You are ChairAI authoring the Program Planning Handoff");
  assert.ok(start >= 0);
  const end = orchestratorText.indexOf("Small workflow bootstrap", start);
  assert.ok(end > start);
  const prompt = orchestratorText.slice(start, end);
  assert.match(prompt, /ONE non-empty plain string/);
  assert.ok(prompt.includes("repairRoutes[N].<field> must be non-empty"));
  assert.match(prompt, /Identity of list entries/);
  assert.match(prompt, /followed by a colon and a space/);
  assert.match(prompt, /starting with a letter or digit/);
  assert.ok(prompt.includes("`PPR-3: ...`"));
  assert.ok(prompt.includes("(`/programPlanningRequirements/N`)"));
  assert.match(prompt, /expectedOutputs entries must be objects with an id/);
});
