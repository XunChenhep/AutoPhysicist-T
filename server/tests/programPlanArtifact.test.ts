import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildProgramPlanValidationContext,
  describeProgramPlanAllowedPlanRefSurfaces,
  describeProgramPlanExpectedCoverage,
  isAllowedStructuredPlanRef,
  isProgramPlanArtifactIdShapedInput,
  PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS,
  PROGRAM_PLAN_REQUIRED_LOCAL_INPUT_MESSAGES,
  STRUCTURED_PLAN_REF_SURFACES,
  normalizeProgramPlanAuthorityBoundary,
  normalizeProgramPlanHandoffCoverage,
  normalizeProgramPlanStepAuthorityBindings,
  validateProgramPlanArtifactJson,
} from "../src/services/programPlanArtifact.js";
import { buildProgramPlanCoverageIndex } from "../src/services/programDataPreparation.js";
import type { ResearchProgramPlanArtifact } from "../src/types.js";

function completeHandoff(): Record<string, unknown> {
  return {
    validationGates: [
      {
        id: "VG-AUTHORITY",
        gate: "Authority identity",
        passCondition: "Every required artifact hash and accepted-use boundary matches current authority.",
        repairRouteId: "RR-AUTHORITY",
      },
    ],
    repairRoutes: [
      {
        routeId: "RR-AUTHORITY",
        condition: "A required artifact hash or accepted-use boundary does not match current authority.",
        route: "Data Intake Validation",
        rationale: "Input identity must be repaired by the stage that owns accepted data.",
        preserve: "Preserve the rejected binding and its observed hash.",
      },
      {
        routeId: "RR-CONFLICT-ADDENDUM-AUTHORITY",
        condition: "The non-superseding Addendum is used to define or override a load-bearing equation.",
        route: "Derivation Review",
        rationale: "Reviewed derivation authority must resolve scientific definitions.",
        preserve: "Preserve the Addendum as presentation history.",
      },
    ],
    conflicts: [
      {
        id: "CONFLICT-ADDENDUM-AUTHORITY",
        disposition: "Use the Addendum only for faithful notation and presentation.",
        rationale: "The Addendum does not supersede reviewed derivation authority.",
        owningRepairStage: "Derivation Review",
        repairRouteId: "RR-CONFLICT-ADDENDUM-AUTHORITY",
      },
    ],
  };
}

function completeProgramPlan(): Record<string, unknown> {
  return {
    title: "Complete computation plan",
    summary: "A complete API-authored plan.",
    objective: "Produce claim-linked numerical evidence.",
    programSteps: [
      {
        id: "P1",
        title: "Load authoritative inputs",
        goal: "Bind the accepted equations and data.",
        requiredLocalInputs: ["program-planning-handoff.json"],
        codeScope: "Required for the main claim.",
        expectedOutputs: ["outputs/input_provenance.json"],
        acceptanceChecks: ["Every load-bearing input has a hash and provenance record."],
        fallback: "Route unresolved bindings to Program Data Preparation.",
      },
    ],
    finalOutputs: ["outputs/results.json", "figures/main_result.pdf"],
    globalConstraints: ["Python only; manuscript-facing figures are PDF."],
    implementationStrategy: ["Use one dependency-closed package."],
    requiredLocalInputs: ["program-planning-handoff.json"],
    requiredDataBindings: ["Bind all accepted D-IDs exactly once."],
    implementationConstraints: ["Do not fabricate absent inputs."],
    expectedOutputs: ["Machine-readable results and manuscript-facing PDF figures."],
    smokeTestChecklist: ["Run import, input-binding, and minimal numerical checks."],
    publicationViabilityGate: {
      manuscriptDraftingRequirements: ["All main-claim outputs pass their acceptance checks."],
      blockingConditions: ["A load-bearing equation or input remains unresolved."],
      repairRoutes: ["Return binding defects to Program Data Preparation."],
    },
    revisionNote: "",
  };
}

function structuredHandoff(): Record<string, unknown> {
  return {
    ...completeHandoff(),
    selectedTarget: {
      currentRunDisposition: "post_reveal_internal_only",
    },
    calculationNeed: {
      status: "bounded_calculation_required",
      requiredCalculations: [
        "CALC-A: Execute the first authorized calculation.",
        "CALC-B: Execute the second authorized calculation.",
      ],
      prohibitedCalculations: [
        "PROHIB-A: Do not execute the first prohibited calculation.",
        "PROHIB-B: Do not execute the second prohibited calculation.",
      ],
      executionMaterializations: [
        {
          materializationId: "MAT-A",
          requirementRefs: ["/requiredInputs/0", "/numericalSpecification/equations/0"],
        },
        {
          materializationId: "MAT-B",
          requirementRefs: ["/numericalSpecification/outputContracts/0"],
        },
      ],
    },
    programPlanningRequirements: [
      { id: "PPR-A", requirement: "Preserve the first structured requirement." },
      { id: "PPR-B", requirement: "Preserve the second structured requirement." },
    ],
    expectedOutputs: [
      { id: "OUT-A", output: "First expected output." },
      { id: "OUT-B", output: "Second expected output." },
    ],
    blockers: [
      { id: "BLOCK-A", blocking: true, disposition: "Remain blocked for promotion." },
    ],
    executionBindings: [
      {
        bindingId: "EXEC-A",
        purpose: "Own the first authorized execution block.",
        calculationIds: ["CALC-A"],
        materializationIds: ["MAT-A"],
        outputIds: ["OUT-A"],
      },
      {
        bindingId: "EXEC-B",
        purpose: "Own the second block while reusing authoritative inputs and outputs.",
        calculationIds: ["CALC-A", "CALC-B"],
        materializationIds: ["MAT-A", "MAT-B"],
        outputIds: ["OUT-A", "OUT-B"],
      },
    ],
  };
}

function structuredProgramPlan(): Record<string, unknown> {
  return {
    ...completeProgramPlan(),
    objective: "Execute only the structured authorized contract.",
    authorityBoundary: {
      currentRunDisposition: "post_reveal_internal_only",
      promotionAllowed: false,
      authorizedCalculationIds: ["CALC-A", "CALC-B"],
      prohibitedCalculationIds: ["PROHIB-A", "PROHIB-B"],
      executionBindingIds: ["EXEC-A", "EXEC-B"],
    },
    programSteps: [
      {
        id: "P1",
        title: "First authorized block",
        goal: "Execute CALC-A under the accepted authority.",
        requiredLocalInputs: ["program-planning-handoff.json"],
        codeScope: "Required by PPR-A.",
        expectedOutputs: ["OUT-A: first output record."],
        acceptanceChecks: ["VG-AUTHORITY must pass for CALC-A."],
        fallback: "Apply RR-AUTHORITY.",
        authorizedCalculationIds: ["CALC-A"],
        materializationIds: ["MAT-A"],
        outputIds: ["OUT-A"],
        executionBindingIds: ["EXEC-A"],
      },
      {
        id: "P2",
        title: "Second authorized block",
        goal: "Execute CALC-B under the accepted authority.",
        requiredLocalInputs: ["program-planning-handoff.json"],
        codeScope: "Required by PPR-B.",
        expectedOutputs: ["OUT-B: second output record."],
        acceptanceChecks: ["Record the bounded result."],
        fallback: "Apply RR-CONFLICT-ADDENDUM-AUTHORITY.",
        authorizedCalculationIds: ["CALC-A", "CALC-B"],
        materializationIds: ["MAT-A", "MAT-B"],
        outputIds: ["OUT-A", "OUT-B"],
        executionBindingIds: ["EXEC-B"],
      },
    ],
    finalOutputs: ["OUT-A: first output record.", "OUT-B: second output record."],
    globalConstraints: [
      "PROHIB-A: Do not execute the first prohibited calculation.",
      "PROHIB-B: Do not execute the second prohibited calculation.",
    ],
    implementationStrategy: ["Implement only the structured authorized calculation owners."],
    requiredLocalInputs: ["program-planning-handoff.json"],
    requiredDataBindings: ["Bind the structured Handoff exactly."],
    implementationConstraints: [
      "PPR-A is bound to P1.",
      "PPR-B is bound to P2.",
      "CONFLICT-ADDENDUM-AUTHORITY remains explicit.",
    ],
    expectedOutputs: ["OUT-A: first output record.", "OUT-B: second output record."],
    smokeTestChecklist: ["Verify structured authority closure before execution."],
    handoffCoverage: [
      { kind: "authorized_calculation", id: "CALC-A", sourceRefs: ["/calculationNeed/requiredCalculations/0"], planRefs: ["/programSteps/0/authorizedCalculationIds/0"] },
      { kind: "authorized_calculation", id: "CALC-B", sourceRefs: ["/calculationNeed/requiredCalculations/1"], planRefs: ["/programSteps/1/authorizedCalculationIds/1"] },
      { kind: "prohibited_calculation", id: "PROHIB-A", sourceRefs: ["/calculationNeed/prohibitedCalculations/0"], planRefs: ["/globalConstraints/0"] },
      { kind: "prohibited_calculation", id: "PROHIB-B", sourceRefs: ["/calculationNeed/prohibitedCalculations/1"], planRefs: ["/globalConstraints/1"] },
      { kind: "program_requirement", id: "PPR-A", sourceRefs: ["/programPlanningRequirements/0"], planRefs: ["/implementationConstraints/0"] },
      { kind: "program_requirement", id: "PPR-B", sourceRefs: ["/programPlanningRequirements/1"], planRefs: ["/implementationConstraints/1"] },
      { kind: "expected_output", id: "OUT-A", sourceRefs: ["/expectedOutputs/0"], planRefs: ["/programSteps/0/outputIds/0"] },
      { kind: "expected_output", id: "OUT-B", sourceRefs: ["/expectedOutputs/1"], planRefs: ["/programSteps/1/outputIds/1"] },
      { kind: "blocker", id: "BLOCK-A", sourceRefs: ["/blockers/0"], planRefs: ["/publicationViabilityGate/blockingConditions/0"] },
      { kind: "execution_materialization", id: "MAT-A", sourceRefs: ["/requiredInputs/0", "/numericalSpecification/equations/0"], planRefs: ["/programSteps/0/materializationIds/0"] },
      { kind: "execution_materialization", id: "MAT-B", sourceRefs: ["/numericalSpecification/outputContracts/0"], planRefs: ["/programSteps/1/materializationIds/1"] },
      { kind: "execution_binding", id: "EXEC-A", sourceRefs: ["/executionBindings/0"], planRefs: ["/programSteps/0/executionBindingIds/0"] },
      { kind: "execution_binding", id: "EXEC-B", sourceRefs: ["/executionBindings/1"], planRefs: ["/programSteps/1/executionBindingIds/0"] },
      { kind: "validation_gate", id: "VG-AUTHORITY", sourceRefs: ["/validationGates/0"], planRefs: ["/programSteps/0/acceptanceChecks/0"] },
      { kind: "repair_route", id: "RR-AUTHORITY", sourceRefs: ["/repairRoutes/0"], planRefs: ["/programSteps/0/fallback"] },
      { kind: "repair_route", id: "RR-CONFLICT-ADDENDUM-AUTHORITY", sourceRefs: ["/repairRoutes/1"], planRefs: ["/programSteps/1/fallback"] },
      { kind: "conflict", id: "CONFLICT-ADDENDUM-AUTHORITY", sourceRefs: ["/conflicts/0"], planRefs: ["/implementationConstraints/2"] },
    ],
    publicationViabilityGate: {
      manuscriptDraftingRequirements: ["VG-AUTHORITY must pass before drafting."],
      blockingConditions: ["BLOCK-A prevents promotion."],
      repairRoutes: ["RR-AUTHORITY", "RR-CONFLICT-ADDENDUM-AUTHORITY"],
      currentRunDisposition: "post_reveal_internal_only",
      promotionAllowed: false,
    },
  };
}

test("Programming Plan validator accepts a mechanically complete artifact", () => {
  assert.deepEqual(validateProgramPlanArtifactJson(completeProgramPlan()), []);
});

test("Programming Plan validator rejects omitted step fields and publication gate fields", () => {
  const artifact = completeProgramPlan();
  artifact.programSteps = [
    {
      id: "P1",
      title: "Incomplete step",
      goal: "",
      requiredLocalInputs: [],
      codeScope: "",
      expectedOutputs: [],
      acceptanceChecks: [],
      fallback: "",
    },
    {
      id: "P1",
      title: "Duplicate identifier",
      goal: "A goal",
      requiredLocalInputs: ["input.json"],
      codeScope: "Required.",
      expectedOutputs: ["output.json"],
      acceptanceChecks: ["Check output."],
      fallback: "Route repair.",
    },
  ];
  artifact.requiredDataBindings = [];
  artifact.publicationViabilityGate = {
    manuscriptDraftingRequirements: [],
    blockingConditions: [],
    repairRoutes: [],
  };

  const issues = validateProgramPlanArtifactJson(artifact);
  assert.ok(issues.some((issue) => issue.includes("programSteps[0].goal")));
  assert.ok(issues.some((issue) => issue.includes("programSteps[0].requiredLocalInputs")));
  assert.ok(issues.some((issue) => issue.includes("duplicates P1")));
  assert.ok(issues.some((issue) => issue.includes("requiredDataBindings must not be empty")));
  assert.ok(issues.some((issue) => issue.includes("publicationViabilityGate.repairRoutes")));
});

test("Programming Plan context builder preserves exact Handoff coverage identities", () => {
  const context = buildProgramPlanValidationContext(completeHandoff());

  assert.deepEqual(context.contextIssues, []);
  assert.deepEqual(context.validationGates.map((gate) => gate.id), ["VG-AUTHORITY"]);
  assert.deepEqual(context.repairRoutes.map((route) => route.routeId), [
    "RR-AUTHORITY",
    "RR-CONFLICT-ADDENDUM-AUTHORITY",
  ]);
  assert.deepEqual(context.conflicts.map((conflict) => conflict.id), [
    "CONFLICT-ADDENDUM-AUTHORITY",
  ]);
  assert.equal(context.repairRoutes[1]?.route, "Derivation Review");
});

test("Programming Plan validator accepts literal dedicated Handoff IDs on semantic surfaces", () => {
  const artifact = completeProgramPlan();
  const step = (artifact.programSteps as Record<string, unknown>[])[0];
  step.goal = `${String(step.goal)} Implement VG-AUTHORITY.`;
  step.fallback = "Apply RR-AUTHORITY for authority defects and RR-CONFLICT-ADDENDUM-AUTHORITY for Addendum authority defects.";
  (artifact.implementationConstraints as string[]).push(
    "Preserve CONFLICT-ADDENDUM-AUTHORITY as an explicit authority boundary.",
  );

  assert.deepEqual(
    validateProgramPlanArtifactJson(
      artifact,
      buildProgramPlanValidationContext(completeHandoff()),
    ),
    [],
  );
});

test("Programming Plan validator accepts normalized-exact condition and route equivalents", () => {
  const handoff = completeHandoff();
  const context = buildProgramPlanValidationContext(handoff);
  const artifact = completeProgramPlan();
  const step = (artifact.programSteps as Record<string, unknown>[])[0];
  const authorityGate = context.validationGates[0];
  const authorityRoute = context.repairRoutes[0];
  const addendumRoute = context.repairRoutes[1];
  const addendumConflict = context.conflicts[0];
  (step.acceptanceChecks as string[]).push(`Gate condition: ${authorityGate.passCondition}`);
  step.fallback = `${authorityRoute.condition} Route: ${authorityRoute.route}.`;
  (artifact.publicationViabilityGate as Record<string, unknown>).repairRoutes = [
    `${addendumRoute.condition} Route: ${addendumRoute.route}.`,
  ];
  (artifact.implementationConstraints as string[]).push(
    `${addendumConflict.disposition} Owning repair stage: ${addendumConflict.owningRepairStage}.`,
  );

  assert.deepEqual(validateProgramPlanArtifactJson(artifact, context), []);
});

test("Programming Plan validator rejects summaries, ID ranges, and destination-level route compression", () => {
  const artifact = completeProgramPlan();
  artifact.summary = [
    artifact.summary,
    "Claims complete coverage of VG-AUTHORITY, RR-AUTHORITY, RR-CONFLICT-ADDENDUM-AUTHORITY, and CONFLICT-ADDENDUM-AUTHORITY.",
  ].join(" ");
  artifact.revisionNote = "All Handoff entries are covered.";
  const step = (artifact.programSteps as Record<string, unknown>[])[0];
  step.fallback = "Compressed range RR-AUTHORITY--RR-CONFLICT-ADDENDUM-AUTHORITY returns to a derivation stage.";
  (artifact.publicationViabilityGate as Record<string, unknown>).repairRoutes = [
    "Return any derivation problem to Derivation Plan.",
  ];

  const issues = validateProgramPlanArtifactJson(
    artifact,
    buildProgramPlanValidationContext(completeHandoff()),
  );
  assert.ok(issues.some((issue) => issue.includes("RR-AUTHORITY is uncovered")));
  assert.ok(issues.some((issue) => issue.includes("RR-CONFLICT-ADDENDUM-AUTHORITY is uncovered")));
  assert.ok(issues.some((issue) => issue.includes("VG-AUTHORITY is uncovered")));
  assert.ok(issues.some((issue) => issue.includes("CONFLICT-ADDENDUM-AUTHORITY is uncovered")));
});

test("Programming Plan context defects cannot silently shrink required coverage", () => {
  const handoff = completeHandoff();
  (handoff.repairRoutes as Record<string, unknown>[]).push({
    ...(handoff.repairRoutes as Record<string, unknown>[])[0],
  });
  (handoff.validationGates as Record<string, unknown>[]).push({
    id: "VG-DANGLING",
    gate: "Dangling route",
    passCondition: "The missing route exists.",
    repairRouteId: "RR-MISSING",
  });

  const context = buildProgramPlanValidationContext(handoff);
  assert.ok(context.contextIssues.some((issue) => issue.includes("duplicate routeId RR-AUTHORITY")));
  assert.ok(context.contextIssues.some((issue) => issue.includes("references missing repairRouteId RR-MISSING")));
  assert.ok(
    validateProgramPlanArtifactJson(completeProgramPlan(), context)
      .some((issue) => issue.includes("Program Plan validation context")),
  );
});

test("Programming Plan validator accepts a closed contract with authoritative members shared across bindings", () => {
  const context = buildProgramPlanValidationContext(structuredHandoff());
  assert.equal(context.structuredAuthorityRequired, true);
  assert.equal(context.currentRunDisposition, "post_reveal_internal_only");
  assert.equal(context.promotionAllowed, false);
  assert.deepEqual(context.contextIssues, []);
  assert.deepEqual(validateProgramPlanArtifactJson(structuredProgramPlan(), context), []);
});

test("Programming Plan validator allows a validation-only step without CALC MAT or OUT ownership", () => {
  const artifact = structuredClone(structuredProgramPlan());
  (artifact.programSteps as Array<Record<string, unknown>>).push({
    id: "P3",
    title: "Validate aggregate evidence",
    goal: "Run the already-declared validation gate without claiming a new calculation.",
    requiredLocalInputs: ["outputs/input_provenance.json"],
    codeScope: "Validation and provenance only.",
    expectedOutputs: ["outputs/validation_summary.json"],
    acceptanceChecks: ["VG-AUTHORITY remains satisfied."],
    fallback: "Apply RR-AUTHORITY.",
    authorizedCalculationIds: [],
    materializationIds: [],
    outputIds: [],
    executionBindingIds: [],
  });
  assert.deepEqual(
    validateProgramPlanArtifactJson(
      artifact,
      buildProgramPlanValidationContext(structuredHandoff()),
    ),
    [],
  );
});

test("Programming Plan validator permits a program requirement to bind a concrete output", () => {
  const artifact = structuredClone(structuredProgramPlan());
  const firstStep = (artifact.programSteps as Array<Record<string, unknown>>)[0];
  firstStep.expectedOutputs = ["PPR-A: preserve the first requirement in this validation output."];
  const coverage = artifact.handoffCoverage as Array<Record<string, unknown>>;
  const requirement = coverage.find((entry) => entry.kind === "program_requirement" && entry.id === "PPR-A");
  assert.ok(requirement);
  requirement.planRefs = ["/programSteps/0/expectedOutputs/0"];
  assert.deepEqual(
    validateProgramPlanArtifactJson(
      artifact,
      buildProgramPlanValidationContext(structuredHandoff()),
    ),
    [],
  );
});

test("Programming Plan validator rejects the legacy ID-only adversarial bypass", () => {
  const artifact = completeProgramPlan();
  const step = (artifact.programSteps as Record<string, unknown>[])[0];
  step.goal = "Execute prohibited work while citing VG-AUTHORITY.";
  step.fallback = "RR-AUTHORITY RR-CONFLICT-ADDENDUM-AUTHORITY";
  (artifact.implementationConstraints as string[]).push(
    "CONFLICT-ADDENDUM-AUTHORITY is named without a structured disposition.",
  );
  const issues = validateProgramPlanArtifactJson(
    artifact,
    buildProgramPlanValidationContext(structuredHandoff()),
  );
  assert.ok(issues.some((issue) => issue.includes("authorityBoundary must be an object")));
  assert.ok(issues.some((issue) => issue.includes("handoffCoverage must be an array")));
  assert.ok(issues.some((issue) => issue.includes("authorizedCalculationIds must be an array")));
});

test("Programming Plan validator rejects missing duplicate and unknown structured bindings", () => {
  const context = buildProgramPlanValidationContext(structuredHandoff());

  const missing = structuredClone(structuredProgramPlan());
  missing.handoffCoverage = (missing.handoffCoverage as Record<string, unknown>[])
    .filter((entry) => entry.id !== "PPR-B");
  assert.ok(
    validateProgramPlanArtifactJson(missing, context)
      .some((issue) => issue.includes("missing required entry program_requirement:PPR-B")),
  );

  const duplicate = structuredClone(structuredProgramPlan());
  (duplicate.handoffCoverage as Record<string, unknown>[]).push(
    structuredClone((duplicate.handoffCoverage as Record<string, unknown>[])[9]),
  );
  assert.ok(
    validateProgramPlanArtifactJson(duplicate, context)
      .some((issue) => issue.includes("duplicate entry execution_materialization:MAT-A")),
  );

  const unknown = structuredClone(structuredProgramPlan());
  const secondStep = (unknown.programSteps as Record<string, unknown>[])[1];
  secondStep.outputIds = ["OUT-UNKNOWN"];
  assert.ok(
    validateProgramPlanArtifactJson(unknown, context)
      .some((issue) => issue.includes("outputIds projection from executionBindingIds contains unknown id OUT-UNKNOWN")),
  );

  const unknownBinding = structuredClone(structuredProgramPlan());
  const unknownBindingSecondStep = (unknownBinding.programSteps as Record<string, unknown>[])[1];
  unknownBindingSecondStep.executionBindingIds = ["EXEC-UNKNOWN"];
  assert.ok(
    validateProgramPlanArtifactJson(unknownBinding, context)
      .some((issue) => issue.includes("programSteps[].executionBindingIds contains unknown id EXEC-UNKNOWN")),
  );

  const duplicateBindingOwner = structuredClone(structuredProgramPlan());
  const duplicateBindingOwnerSecondStep = (duplicateBindingOwner.programSteps as Record<string, unknown>[])[1];
  duplicateBindingOwnerSecondStep.executionBindingIds = ["EXEC-A", "EXEC-B"];
  assert.ok(
    validateProgramPlanArtifactJson(duplicateBindingOwner, context)
      .some((issue) => issue.includes("duplicates id EXEC-A already owned")),
  );

  const projectionDrift = structuredClone(structuredProgramPlan());
  const projectionDriftSecondStep = (projectionDrift.programSteps as Record<string, unknown>[])[1];
  projectionDriftSecondStep.authorizedCalculationIds = ["CALC-B"];
  assert.ok(
    validateProgramPlanArtifactJson(projectionDrift, context)
      .some((issue) => issue.includes("authorizedCalculationIds projection from executionBindingIds is missing required id CALC-A")),
  );
});

test("Programming Plan validator enforces post-reveal non-promotion mechanically", () => {
  const artifact = structuredClone(structuredProgramPlan());
  (artifact.authorityBoundary as Record<string, unknown>).promotionAllowed = true;
  (artifact.publicationViabilityGate as Record<string, unknown>).promotionAllowed = true;
  const issues = validateProgramPlanArtifactJson(
    artifact,
    buildProgramPlanValidationContext(structuredHandoff()),
  );
  assert.ok(issues.some((issue) => issue.includes("authorityBoundary.promotionAllowed must be false")));
  assert.ok(issues.some((issue) => issue.includes("publicationViabilityGate.promotionAllowed must be false")));
});

test("Programming Plan validator rejects a prohibition whose ID is retained but meaning is inverted", () => {
  const artifact = structuredClone(structuredProgramPlan());
  (artifact.globalConstraints as string[])[0] =
    "PROHIB-A: Execute the prohibited calculation as an authorized robustness check.";
  const issues = validateProgramPlanArtifactJson(
    artifact,
    buildProgramPlanValidationContext(structuredHandoff()),
  );
  assert.ok(issues.some((issue) => issue.includes("must preserve the exact prohibited calculation text")));
});

test("Programming Plan validation identity changes with every structured authority class", () => {
  const base = structuredHandoff();
  const baseSha = buildProgramPlanValidationContext(base).structuredAuthoritySha256;

  const prohibitionChanged = structuredClone(base);
  (prohibitionChanged.calculationNeed as Record<string, unknown>).prohibitedCalculations = [
    "PROHIB-A: Revised exact prohibition text.",
    "PROHIB-B: Do not execute the second prohibited calculation.",
  ];
  assert.notEqual(
    buildProgramPlanValidationContext(prohibitionChanged).structuredAuthoritySha256,
    baseSha,
  );

  const outputChanged = structuredClone(base);
  (outputChanged.expectedOutputs as Record<string, unknown>[])[0].output = "Revised output contract.";
  assert.notEqual(
    buildProgramPlanValidationContext(outputChanged).structuredAuthoritySha256,
    baseSha,
  );

  const materializationChanged = structuredClone(base);
  const calculationNeed = materializationChanged.calculationNeed as Record<string, unknown>;
  const materializations = calculationNeed.executionMaterializations as Record<string, unknown>[];
  materializations[0].requirementRefs = ["/requiredInputs/0"];
  assert.notEqual(
    buildProgramPlanValidationContext(materializationChanged).structuredAuthoritySha256,
    baseSha,
  );

  const validationGateChanged = structuredClone(base);
  (validationGateChanged.validationGates as Record<string, unknown>[])[0].passCondition =
    "A different pass condition.";
  assert.notEqual(
    buildProgramPlanValidationContext(validationGateChanged).structuredAuthoritySha256,
    baseSha,
  );

  const executionBindingChanged = structuredClone(base);
  (executionBindingChanged.executionBindings as Record<string, unknown>[])[1].purpose =
    "A revised authoritative execution purpose.";
  assert.notEqual(
    buildProgramPlanValidationContext(executionBindingChanged).structuredAuthoritySha256,
    baseSha,
  );
});

test("Programming Plan structured fields survive normalization and PDP coverage indexing", () => {
  const source = structuredProgramPlan();
  const normalizedSteps = (source.programSteps as Record<string, unknown>[]).map((step) => ({
    ...step,
    ...normalizeProgramPlanStepAuthorityBindings(step),
  }));
  const plan = {
    ...source,
    id: "plan-structured",
    proposerModelId: "model-1",
    proposerLabel: "ChairAI",
    programSteps: normalizedSteps,
    authorityBoundary: normalizeProgramPlanAuthorityBoundary(source.authorityBoundary),
    handoffCoverage: normalizeProgramPlanHandoffCoverage(source.handoffCoverage),
  } as ResearchProgramPlanArtifact;

  assert.equal(plan.authorityBoundary?.promotionAllowed, false);
  assert.deepEqual(plan.authorityBoundary?.executionBindingIds, ["EXEC-A", "EXEC-B"]);
  assert.deepEqual(plan.programSteps[1]?.executionBindingIds, ["EXEC-B"]);
  assert.deepEqual(plan.programSteps[1]?.materializationIds, ["MAT-A", "MAT-B"]);
  assert.equal(plan.handoffCoverage?.length, 17);

  const index = buildProgramPlanCoverageIndex(plan);
  const pointers = new Set(index.items.map((entry) => entry.sourcePointer));
  assert.ok(pointers.has("/programSteps/0/authorizedCalculationIds/0"));
  assert.ok(pointers.has("/programSteps/1/materializationIds/0"));
  assert.ok(pointers.has("/programSteps/1/outputIds/0"));
  assert.ok(pointers.has("/programSteps/1/executionBindingIds/0"));
  assert.ok(pointers.has("/authorityBoundary/executionBindingIds/1"));
  assert.ok(pointers.has("/authorityBoundary/promotionAllowed"));
  assert.ok(pointers.has("/handoffCoverage/16"));
  assert.ok(pointers.has("/publicationViabilityGate/currentRunDisposition"));
  assert.ok(pointers.has("/publicationViabilityGate/promotionAllowed"));
});

// ---------------------------------------------------------------------------------------
// Stale-id gate: id-shaped top-level requiredLocalInputs must be Handoff-registered ids.
// ---------------------------------------------------------------------------------------

test("id-shaped requiredLocalInputs entries are told apart from paths and prose", () => {
  for (const idShaped of [
    "program-planning-source-formula-ledger-48960a35d5cc",
    "authority-1",
    "prepared-data-raw-public-data-manifest-e0f459dcfb2b-aeb741b495aa",
    "artifact_store:ledger",
  ]) {
    assert.equal(isProgramPlanArtifactIdShapedInput(idShaped), true, idShaped);
  }
  for (const notIdShaped of [
    "inputs/source formula ledger.json",
    "inputs/authority.json",
    "top-program.py",
    "E:\\research project\\inputs\\source.json",
    "Exact Source Formula Ledger and complete source-package authority",
    "program-planning-handoff.json",
    "",
    "   ",
    "-leading-dash",
  ]) {
    assert.equal(isProgramPlanArtifactIdShapedInput(notIdShaped), false, notIdShaped);
  }
});

test("Programming Plan validation context records the Handoff-registered id set and its aliases", () => {
  const handoff = {
    ...completeHandoff(),
    inputFileRoles: [
      { artifactId: "program-planning-authority-a", sha256: "a".repeat(64), role: "authority", required: true },
      { artifactId: "", role: "malformed" },
      "not-a-record",
    ],
    coverageManifest: [
      { artifactId: "program-planning-authority-a", status: "read", reason: "" },
      { artifactId: "program-planning-context-b", status: "considered", reason: "" },
    ],
  };
  const context = buildProgramPlanValidationContext(handoff, {
    handoffInputArtifactAliasIds: ["program-planning-alias-c", " ", "program-planning-authority-a"],
  });
  assert.deepEqual(context.handoffInputArtifactIds?.slice(0, 3), [
    "program-planning-authority-a",
    "program-planning-context-b",
    "program-planning-alias-c",
  ]);
  // The Handoff's own dedicated ids are Handoff ids as well (never stale artifact ids).
  for (const dedicatedId of [
    "VG-AUTHORITY",
    "RR-AUTHORITY",
    "RR-CONFLICT-ADDENDUM-AUTHORITY",
    "CONFLICT-ADDENDUM-AUTHORITY",
  ]) {
    assert.ok(context.handoffInputArtifactIds?.includes(dedicatedId), dedicatedId);
  }
  assert.equal(
    context.handoffInputArtifactIds?.length,
    new Set(context.handoffInputArtifactIds).size,
    "the registered id set carries no duplicates",
  );
  // No inputFileRoles: the gate is disabled (legacy Handoff shape).
  assert.equal(
    Object.prototype.hasOwnProperty.call(buildProgramPlanValidationContext(completeHandoff()), "handoffInputArtifactIds"),
    false,
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      buildProgramPlanValidationContext({ ...completeHandoff(), inputFileRoles: [] }),
      "handoffInputArtifactIds",
    ),
    false,
  );
});

test("Programming Plan rejects an id-shaped top-level requiredLocalInputs entry the Handoff call did not register", () => {
  const handoff = {
    ...completeHandoff(),
    inputFileRoles: [
      { artifactId: "program-planning-authority-a", sha256: "a".repeat(64), role: "authority", required: true },
    ],
    coverageManifest: [
      { artifactId: "program-planning-authority-a", status: "read", reason: "" },
      { artifactId: "program-planning-context-b", status: "considered", reason: "" },
    ],
  };
  const context = buildProgramPlanValidationContext(handoff, {
    handoffInputArtifactAliasIds: ["program-planning-alias-c"],
  });
  assert.deepEqual(context.handoffInputArtifactIds?.slice(0, 3), [
    "program-planning-authority-a",
    "program-planning-context-b",
    "program-planning-alias-c",
  ]);
  // A plan that covers every dedicated Handoff id on its semantic surfaces (see the
  // literal-coverage test above), so only the requiredLocalInputs gate is exercised here.
  const coveredProgramPlan = (): Record<string, unknown> => {
    const artifact = completeProgramPlan();
    const step = (artifact.programSteps as Record<string, unknown>[])[0]!;
    step.goal = `${String(step.goal)} Implement VG-AUTHORITY.`;
    step.fallback = "Apply RR-AUTHORITY for authority defects and RR-CONFLICT-ADDENDUM-AUTHORITY for Addendum authority defects.";
    (artifact.implementationConstraints as string[]).push(
      "Preserve CONFLICT-ADDENDUM-AUTHORITY as an explicit authority boundary.",
    );
    return artifact;
  };
  const plan = coveredProgramPlan();
  plan.requiredLocalInputs = [
    "program-planning-authority-a",
    "program-planning-context-b",
    "program-planning-alias-c",
    "inputs/data table.csv",
    "Exact Source Formula Ledger and complete source-package authority",
    // A dedicated Handoff id carried literally is a Handoff id, never a stale artifact id.
    "VG-AUTHORITY",
    "program-planning-source-manifest-533d41c47339",
  ];
  const issues = validateProgramPlanArtifactJson(plan, context);
  assert.deepEqual(issues, [
    PROGRAM_PLAN_REQUIRED_LOCAL_INPUT_MESSAGES.staleArtifactId(6, "program-planning-source-manifest-533d41c47339"),
  ]);
  // Step-level requiredLocalInputs are semantic obligations and are never gated.
  const stepScoped = coveredProgramPlan();
  stepScoped.requiredLocalInputs = ["program-planning-authority-a"];
  (stepScoped.programSteps as Array<Record<string, unknown>>)[0]!.requiredLocalInputs = [
    "program-planning-source-manifest-533d41c47339",
  ];
  assert.deepEqual(validateProgramPlanArtifactJson(stepScoped, context), []);
  // Without a registered id set (no inputFileRoles) the same plan passes unchanged.
  assert.deepEqual(
    validateProgramPlanArtifactJson(plan, buildProgramPlanValidationContext(completeHandoff())),
    [],
  );
});

test("Programming Plan context identifies plain-string requirement, output, and blocker entries mechanically", () => {
  const handoff = structuredHandoff();
  handoff.programPlanningRequirements = [
    "PPR-A: Preserve the first structured requirement.",
    "Preserve the second structured requirement without a leading id.",
  ];
  handoff.blockers = ["Remain blocked for promotion."];

  const context = buildProgramPlanValidationContext(handoff);

  assert.deepEqual(context.contextIssues, []);
  assert.deepEqual(context.programPlanningRequirements, [
    { id: "PPR-A", sourceRef: "/programPlanningRequirements/0" },
    { id: "/programPlanningRequirements/1", sourceRef: "/programPlanningRequirements/1" },
  ]);
  assert.deepEqual(context.blockers, [{ id: "/blockers/0", sourceRef: "/blockers/0" }]);

  handoff.programPlanningRequirements = ["", 42];
  const broken = buildProgramPlanValidationContext(handoff);
  assert.ok(broken.contextIssues.some((issue) => issue.includes("programPlanningRequirements[0] must be non-empty")));
  assert.ok(broken.contextIssues.some((issue) => issue.includes("programPlanningRequirements[1] must be an object or a non-empty string")));
});

test("Programming Plan validator binds a pointer-identified prohibited calculation through its verbatim copy", () => {
  const handoff = structuredHandoff();
  const calculationNeed = handoff.calculationNeed as Record<string, unknown>;
  calculationNeed.prohibitedCalculations = [
    "PROHIB-A: Do not execute the first prohibited calculation.",
    "Do not execute the second prohibited calculation.",
  ];
  const pointerId = "/calculationNeed/prohibitedCalculations/1";
  const context = buildProgramPlanValidationContext(handoff);
  assert.deepEqual(context.contextIssues, []);
  assert.deepEqual(context.prohibitedCalculations.map((entry) => entry.id), ["PROHIB-A", pointerId]);

  const plan = structuredProgramPlan();
  (plan.authorityBoundary as Record<string, unknown>).prohibitedCalculationIds = ["PROHIB-A", pointerId];
  (plan.globalConstraints as string[])[1] = "Do not execute the second prohibited calculation.";
  const coverage = plan.handoffCoverage as Record<string, unknown>[];
  const entry = coverage.find((item) => item.kind === "prohibited_calculation" && item.id === "PROHIB-B");
  assert.ok(entry);
  entry.id = pointerId;

  assert.deepEqual(validateProgramPlanArtifactJson(plan, context), []);

  (plan.globalConstraints as string[])[1] = "Never execute the second prohibited calculation.";
  const issues = validateProgramPlanArtifactJson(plan, context);
  assert.ok(issues.some((issue) => issue.includes("must preserve the exact prohibited calculation text from /calculationNeed/prohibitedCalculations/1")));

  (plan.globalConstraints as string[])[1] = `${pointerId}: Do not execute the second prohibited calculation.`;
  const decorated = validateProgramPlanArtifactJson(plan, context);
  assert.ok(decorated.some((issue) => issue.includes("must preserve the exact prohibited calculation text")));
});

test("describeProgramPlanExpectedCoverage states every required entry with its exact contract vocabulary", () => {
  const context = buildProgramPlanValidationContext(structuredHandoff());
  const lines = describeProgramPlanExpectedCoverage(context);

  assert.equal(lines.length, 17);
  assert.ok(lines.includes('authorized_calculation id=CALC-A sourceRefs=["/calculationNeed/requiredCalculations/0"]'));
  assert.ok(lines.includes(
    'prohibited_calculation id=PROHIB-A sourceRefs=["/calculationNeed/prohibitedCalculations/0"] planRefs must resolve to this exact text: "PROHIB-A: Do not execute the first prohibited calculation."',
  ));
  assert.ok(lines.includes('execution_materialization id=MAT-A sourceRefs=["/requiredInputs/0","/numericalSpecification/equations/0"]'));
  assert.ok(lines.includes('execution_binding id=EXEC-B sourceRefs=["/executionBindings/1"]'));
  assert.ok(lines.includes('repair_route id=RR-AUTHORITY sourceRefs=["/repairRoutes/0"]'));
  assert.ok(lines.includes('conflict id=CONFLICT-ADDENDUM-AUTHORITY sourceRefs=["/conflicts/0"]'));
  assert.ok(lines.every((line) => !line.includes("undefined")));
});

test("every advertised planRefs surface is accepted per kind and an off-list pointer is a binding-surface defect", () => {
  const instantiate = (surface: string): string =>
    surface.replace(/\/N(?=\/|$)/g, "/0").replace(/\/M(?=\/|$)/g, "/0");
  for (const kind of PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS) {
    const { surfaces } = STRUCTURED_PLAN_REF_SURFACES[kind];
    assert.ok(surfaces.length > 0, `${kind} advertises at least one surface`);
    for (const surface of surfaces) {
      const pointer = instantiate(surface);
      assert.notEqual(pointer, surface, `${surface} carries an index placeholder`);
      assert.equal(isAllowedStructuredPlanRef(kind, pointer), true, `${kind} accepts ${pointer}`);
      assert.equal(isAllowedStructuredPlanRef(kind, surface), false, `${kind} rejects the raw template ${surface}`);
    }
    assert.equal(isAllowedStructuredPlanRef(kind, "/handoffCoverage/0/id"), false, `${kind} rejects a handoffCoverage pointer`);
    assert.equal(isAllowedStructuredPlanRef(kind, "/authorityBoundary/authorizedCalculationIds/0"), false, `${kind} rejects an authorityBoundary pointer`);
  }
  // The four ID-array kinds bind only to one element of the matching programSteps[].*Ids array.
  assert.equal(isAllowedStructuredPlanRef("authorized_calculation", "/programSteps/0/authorizedCalculationIds"), false);
  assert.equal(isAllowedStructuredPlanRef("execution_binding", "/programSteps/0/materializationIds/0"), false);

  const plan = structuredProgramPlan();
  const context = buildProgramPlanValidationContext(structuredHandoff());
  assert.deepEqual(validateProgramPlanArtifactJson(plan, context), []);
  const coverage = plan.handoffCoverage as Array<Record<string, unknown>>;
  for (const kind of PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS) {
    const entry = coverage.find((item) => item.kind === kind);
    assert.ok(entry, `fixture carries a ${kind} coverage entry`);
    entry.planRefs = ["/handoffCoverage/0/id"];
  }
  const issues = validateProgramPlanArtifactJson(plan, context);
  for (const kind of PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS) {
    assert.ok(
      issues.some((issue) => issue.includes(`is not an allowed ${kind} binding surface`)),
      `${kind} off-list pointer is rejected with the binding-surface defect`,
    );
  }
});

test("describeProgramPlanAllowedPlanRefSurfaces prints one line per handoffCoverage kind in contract vocabulary", () => {
  const lines = describeProgramPlanAllowedPlanRefSurfaces();
  assert.equal(lines.length, PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS.length);
  for (const [index, kind] of PROGRAM_PLAN_HANDOFF_COVERAGE_KINDS.entries()) {
    assert.equal(lines[index], `${kind}: ${STRUCTURED_PLAN_REF_SURFACES[kind].surfaces.join(", ")}`);
  }
  assert.ok(lines.includes("execution_binding: /programSteps/N/executionBindingIds/M"));
  assert.ok(lines.includes("repair_route: /programSteps/N/fallback, /publicationViabilityGate/repairRoutes/N"));
  assert.ok(lines.every((line) => !line.includes("undefined")));
});

const orchestratorText = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");

test("the Programming Plan prompt advertises the allowed planRefs surfaces per handoffCoverage kind", () => {
  const start = orchestratorText.indexOf("function buildProgramPlanGenerationPrompt(");
  assert.ok(start >= 0);
  const end = orchestratorText.indexOf("function buildWorkflowProgramPlanFeedbackChoiceMessage(", start);
  assert.ok(end > start);
  const prompt = orchestratorText.slice(start, end);
  assert.match(prompt, /Allowed planRefs surfaces per handoffCoverage kind/);
  assert.match(prompt, /not an allowed <kind> binding surface/);
  assert.match(prompt, /\.\.\.describeProgramPlanAllowedPlanRefSurfaces\(\)\.map\(\(line\) => "- " \+ line\)/);
  assert.match(prompt, /Each kind accepts only the plan surfaces listed below/);
  assert.match(prompt, /the pointer must address one element of the matching programSteps\[\]\.\*Ids array/);
});
