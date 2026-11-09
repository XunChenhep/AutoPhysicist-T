import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  CODE_GENERATION_ACCEPTED_PACKAGE_SCHEMA_VERSION,
  CODE_GENERATION_PERSISTENCE_MESSAGES,
  assertCodeGenerationAcceptedPackageClosure,
  buildCodeGenerationValidationContext,
  computeCodeGenerationAcceptedPackageClosureSha256,
  validateCodeGenerationAcceptedPackageRecord,
  validateCodeGenerationIntegrationReview,
  validateCodeGenerationModuleArtifact,
  validateCodeGenerationModuleBuildPlan,
  validateCodeGenerationModuleChunkArtifact,
  validateCodeGenerationPackageManifest,
  type CodeGenerationValidationContext,
} from "../src/services/codeGenerationArtifact.js";

// P0-② anchor migration: every persistence-defect assertion below is built from
// the frozen production template set with the fixture's real scope/arguments,
// so the tests can never drift from the implementation wording.
const {
  missingAssignedOutputPath,
  missingCoverageEvidencePath,
  missingCoveragePayload,
  missingRepairTarget,
  placeholderOnlyFunction,
} = CODE_GENERATION_PERSISTENCE_MESSAGES;

const EXECUTION_BINDING = Object.freeze({
  bindingId: "BIND-1",
  purpose: "Execute CALC-1 with MAT-1 to produce OUT-BIND-1.",
  calculationIds: ["CALC-1"],
  materializationIds: ["MAT-1"],
  outputIds: ["OUT-BIND-1"],
});

function acceptedContextInput() {
  return {
    programDataPreparationArtifact: {
      dataBindingManifest: {
        required_inputs: [{ artifactId: "artifact-authority" }],
      },
      planCoverageManifest: [
        {
          itemId: "CT-1",
          category: "program_step",
          sourcePointer: "/programSteps/0",
          status: "bound",
          handoffRefs: ["/codeGenerationHandoff/concise_notes/0"],
        },
        {
          itemId: "OUT-1",
          category: "expected_output",
          sourcePointer: "/programSteps/1/expectedOutputs/0",
          status: "bound",
          handoffRefs: ["/codeGenerationHandoff/concise_notes/1"],
        },
      ],
      codeGenerationHandoff: {
        must_read: [{ artifactId: "artifact-must-read" }],
        required_code_modules: [
          { module: "top-program.py" },
          { module: "science.py" },
        ],
        output_contract: [
          "results/materialization_smoke_D3.json",
          "results/main.json",
          "results/validation.json",
        ],
        runtime_records: [
          { path: "results/materialization_smoke_D3.json" },
          { path: "results/main.json" },
          { path: "results/validation.json" },
        ],
        output_obligations: [
          {
            obligation: "PP-00 and PP-01 evidence",
            evidenceOutputs: ["results/main.json", "results/validation.json"],
          },
        ],
        materialization_smoke_tests: [
          {
            data_need_id: "D3",
            artifactId: "artifact-authority",
            evidence_output: "results/materialization_smoke_D3.json",
            failure_policy: "block_expensive_execution_and_route_data_intake_validation",
          },
        ],
      },
    },
    programPlanningHandoffArtifact: {
      selectedTarget: {
        currentRunDisposition: "post_reveal_internal_only",
        promotionAllowed: false,
      },
      calculationNeed: {
        status: "bounded_calculation_required",
        requiredCalculations: ["CALC-1: Execute the accepted bounded calculation."],
        prohibitedCalculations: [],
        executionMaterializations: [
          {
            materializationId: "MAT-1",
            requirementRefs: ["/requiredInputs/0"],
          },
        ],
      },
      executionBindings: [EXECUTION_BINDING],
      programPlanningRequirements: [],
      expectedOutputs: [
        { id: "OUT-BIND-1", output: "Persist the binding-linked numerical result." },
      ],
      blockers: [],
      validationGates: [
        {
          id: "VG-1",
          gate: "Validate the main result.",
          passCondition: "The declared numerical check passes.",
          repairRouteId: "RR-1",
        },
      ],
      repairRoutes: [
        {
          routeId: "RR-1",
          condition: "The numerical check fails.",
          route: "Programming Plan",
          rationale: "The numerical protocol owns the correction.",
          preserve: "Preserve measurements and failure evidence.",
        },
      ],
      conflicts: [
        {
          id: "CONFLICT-1",
          disposition: "Use the reviewed authority.",
          rationale: "The reviewed authority is load-bearing.",
          owningRepairStage: "Programming Plan",
          repairRouteId: "RR-1",
        },
      ],
    },
    programmingPlanArtifact: {
      programSteps: [
        {
          id: "PP-00",
          requiredLocalInputs: ["input-pp00"],
          expectedOutputs: ["results/main.json"],
          acceptanceChecks: ["Check PP-00"],
          executionBindingIds: ["BIND-1"],
        },
        {
          id: "PP-01",
          requiredLocalInputs: ["input-pp01"],
          expectedOutputs: ["results/validation.json"],
          acceptanceChecks: ["Check PP-01"],
          executionBindingIds: [],
        },
      ],
    },
  };
}

function acceptedContext(): CodeGenerationValidationContext {
  return buildCodeGenerationValidationContext(acceptedContextInput());
}

test("Code Generation context retains structured Programming Plan coverage authority", () => {
  const context = acceptedContext();
  assert.deepEqual(context.programPlanCoverage[0], {
    itemId: "CT-1",
    category: "program_step",
    sourcePointer: "/programSteps/0",
    status: "bound",
    handoffRefs: ["/codeGenerationHandoff/concise_notes/0"],
  });
  assert.deepEqual(context.executionBindings, [{
    id: "BIND-1",
    purpose: EXECUTION_BINDING.purpose,
    calculationIds: ["CALC-1"],
    materializationIds: ["MAT-1"],
    outputIds: ["OUT-BIND-1"],
    ownerProgramStepId: "PP-00",
  }]);
});

function completeManifest(): Record<string, unknown> {
  return {
    schemaVersion: "autophysicist-code-package-manifest-v3",
    title: "Closed scientific package",
    summary: "Implements every accepted computation and repair surface.",
    entryPoint: "top-program.py",
    modules: [
      {
        path: "top-program.py",
        purpose: "Run materialization preflight and the complete package.",
        programStepIds: ["PP-00"],
        dependencies: ["science.py"],
        requiredArtifactIds: ["artifact-authority"],
        expectedOutputs: ["results/materialization_smoke_D3.json"],
        acceptanceChecks: ["Check PP-00"],
        programStepContracts: [
          {
            stepId: "PP-00",
            requiredInputs: ["input-pp00"],
            acceptanceChecks: ["Check PP-00"],
          },
        ],
      },
      {
        path: "science.py",
        purpose: "Compute and validate the claim-bearing result.",
        programStepIds: ["PP-01"],
        dependencies: [],
        requiredArtifactIds: ["artifact-must-read"],
        expectedOutputs: ["results/main.json", "results/validation.json"],
        acceptanceChecks: ["Check PP-01"],
        programStepContracts: [
          {
            stepId: "PP-01",
            requiredInputs: ["input-pp01"],
            acceptanceChecks: ["Check PP-01"],
          },
        ],
      },
    ],
    outputs: [
      "results/materialization_smoke_D3.json",
      "results/main.json",
      "results/validation.json",
    ],
    outputObligationMappings: [
      {
        obligation: "PP-00 and PP-01 evidence",
        evidenceOutputs: ["results/main.json", "results/validation.json"],
      },
    ],
    integrationChecks: ["Run the complete no-argument package and inspect every declared output."],
    contractCoverage: [
      {
        kind: "program_plan",
        id: "CT-1",
        modulePaths: ["science.py"],
        evidenceOutputs: ["results/main.json"],
      },
      {
        kind: "program_plan",
        id: "OUT-1",
        modulePaths: ["science.py"],
        evidenceOutputs: ["results/validation.json"],
      },
      {
        kind: "execution_binding",
        id: "BIND-1",
        modulePaths: ["top-program.py"],
        evidenceOutputs: ["results/materialization_smoke_D3.json"],
        purpose: EXECUTION_BINDING.purpose,
        calculationIds: ["CALC-1"],
        materializationIds: ["MAT-1"],
        outputIds: ["OUT-BIND-1"],
      },
      {
        kind: "materialization_smoke_test",
        id: "D3",
        modulePaths: ["top-program.py"],
        evidenceOutputs: ["results/materialization_smoke_D3.json"],
        executionPhase: "preflight",
        failureRoute: "Data Intake Validation",
      },
      {
        kind: "validation_gate",
        id: "VG-1",
        modulePaths: ["science.py"],
        evidenceOutputs: ["results/validation.json"],
        linkedRepairRouteId: "RR-1",
      },
      {
        kind: "repair_route",
        id: "RR-1",
        modulePaths: ["science.py"],
        evidenceOutputs: ["results/validation.json"],
        targetRoute: "Programming Plan",
      },
      {
        kind: "conflict",
        id: "CONFLICT-1",
        modulePaths: ["science.py"],
        evidenceOutputs: ["results/main.json"],
        linkedRepairRouteId: "RR-1",
      },
    ],
    revisionNote: "",
  };
}

function completeFiles(): Array<Record<string, unknown>> {
  return [
    {
      path: "top-program.py",
      content: [
        "import json",
        "from pathlib import Path",
        'SMOKE_ID = "D3"',
        'BINDING_ID = "BIND-1"',
        `BINDING_PURPOSE = ${JSON.stringify(EXECUTION_BINDING.purpose)}`,
        'BINDING_MEMBERS = ("CALC-1", "MAT-1", "OUT-BIND-1")',
        'SMOKE_OUTPUT = "results/materialization_smoke_D3.json"',
        'FAILURE_POLICY = "block_expensive_execution_and_route_data_intake_validation"',
        "def main():",
        '    payload = {"coverage": (SMOKE_ID, BINDING_ID, BINDING_MEMBERS), "purpose": BINDING_PURPOSE, "failure_policy": FAILURE_POLICY}',
        '    Path(SMOKE_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
        "    return 0",
        'if __name__ == "__main__":',
        "    main()",
      ].join("\n"),
      moduleInterface: { runner: "main()" },
      scientificContract: { preflight: "D3 before expensive execution" },
      providedSymbols: ["main"],
      implementedCoverageKeys: ["execbind:BIND-1", "smoke:D3"],
      unresolvedIssues: [],
    },
    {
      path: "science.py",
      content: [
        "import json",
        "from pathlib import Path",
        'MAIN_OUTPUT = "results/main.json"',
        'VALIDATION_OUTPUT = "results/validation.json"',
        'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
        'REPAIR_TARGET = "Programming Plan"',
        "def compute():",
        '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
        '    Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
        '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
        "    return 0",
      ].join("\n"),
      moduleInterface: { compute: "compute()" },
      scientificContract: { gate: "VG-1", route: "RR-1" },
      providedSymbols: ["compute"],
      implementedCoverageKeys: [
        "plan:CT-1",
        "plan:OUT-1",
        "gate:VG-1",
        "route:RR-1",
        "conflict:CONFLICT-1",
      ],
      unresolvedIssues: [],
    },
  ];
}

function completeIntegrationReview(): Record<string, unknown> {
  const manifest = completeManifest();
  const contractCoverage = manifest.contractCoverage as Array<Record<string, unknown>>;
  return {
    schemaVersion: "autophysicist-code-integration-review-v3",
    status: "passed",
    title: "Closed package",
    summary: "Every accepted contract surface is implemented and verified.",
    entryPoint: "top-program.py",
    outputs: manifest.outputs,
    outputObligationMappings: manifest.outputObligationMappings,
    integrationChecks: contractCoverage.map((entry, index) => ({
      checkId: `IC-${index + 1}`,
      coverageKind: entry.kind,
      coverageId: entry.id,
      status: "verified",
      modulePaths: entry.modulePaths,
      evidenceOutputs: entry.evidenceOutputs,
      finding: `Verified ${String(entry.id)} against its declared evidence.`,
    })),
    moduleFindings: [
      { path: "top-program.py", status: "passed", unresolvedIssues: [] },
      { path: "science.py", status: "passed", unresolvedIssues: [] },
    ],
    moduleRevisions: [],
    manifestRevisionRequired: false,
    manifestRevisionInstructions: [],
    upstreamRepairRoute: "",
    upstreamRepairRouteId: "",
    revisionNote: "",
  };
}

test("Code Generation context derives every accepted closure surface without hard-coded counts", () => {
  const context = acceptedContext();
  assert.deepEqual(context.contextIssues, []);
  assert.deepEqual(context.requiredModulePaths, ["top-program.py", "science.py"]);
  assert.deepEqual(context.requiredInputArtifactIds, ["artifact-authority"]);
  assert.deepEqual(context.mustReadArtifactIds, ["artifact-must-read"]);
  assert.deepEqual(context.programStepIds, ["PP-00", "PP-01"]);
  assert.equal(context.executionBindings.length, 1);
  assert.equal(context.programPlanCoverage.length, 2);
  assert.equal(context.completeOutputPaths.length, 3);
  assert.equal(context.runtimeRecordPaths.length, 3);
  assert.equal(context.materializationSmokeTests.length, 1);
  assert.equal(context.validationGates.length, 1);
  assert.equal(context.repairRoutes.length, 1);
  assert.equal(context.conflicts.length, 1);
});

test("manifest validator requires exact modules, steps, outputs, mappings, smoke, gates, routes, and conflicts", () => {
  const context = acceptedContext();
  assert.deepEqual(validateCodeGenerationPackageManifest(completeManifest(), context), []);

  const sharedStepManifest = structuredClone(completeManifest());
  (sharedStepManifest.modules as Array<Record<string, unknown>>)[1].programStepIds = ["PP-00", "PP-01"];
  (sharedStepManifest.modules as Array<Record<string, unknown>>)[1].programStepContracts = [
    {
      stepId: "PP-00",
      requiredInputs: ["input-pp00"],
      acceptanceChecks: ["Check PP-00"],
    },
    {
      stepId: "PP-01",
      requiredInputs: ["input-pp01"],
      acceptanceChecks: ["Check PP-01"],
    },
  ];
  (sharedStepManifest.modules as Array<Record<string, unknown>>)[1].acceptanceChecks = ["Check PP-00", "Check PP-01"];
  assert.deepEqual(
    validateCodeGenerationPackageManifest(sharedStepManifest, context),
    [],
    "one accepted plan step may span multiple required implementation modules",
  );

  const incomplete = structuredClone(completeManifest());
  const modules = incomplete.modules as Array<Record<string, unknown>>;
  modules[0].programStepIds = [];
  (incomplete.contractCoverage as unknown[]).pop();
  const issues = validateCodeGenerationPackageManifest(incomplete, context);
  assert.ok(issues.some((issue) => issue.includes("programStepIds must not be empty")));
  assert.ok(issues.some((issue) => issue.includes("manifest.contractCoverage is missing: conflict:CONFLICT-1")));
});

test("execution-binding manifest coverage preserves API-authored semantics and its Program Step owner", () => {
  const context = acceptedContext();

  const missing = structuredClone(completeManifest());
  const missingCoverage = missing.contractCoverage as Array<Record<string, unknown>>;
  missing.contractCoverage = missingCoverage.filter((entry) => entry.kind !== "execution_binding");
  assert.ok(
    validateCodeGenerationPackageManifest(missing, context)
      .some((issue) => issue.includes("manifest.contractCoverage is missing: execbind:BIND-1")),
  );

  const purposeDrift = structuredClone(completeManifest());
  const purposeCoverage = (purposeDrift.contractCoverage as Array<Record<string, unknown>>)
    .find((entry) => entry.kind === "execution_binding");
  assert.ok(purposeCoverage);
  purposeCoverage.purpose = "A locally rewritten purpose.";
  assert.ok(
    validateCodeGenerationPackageManifest(purposeDrift, context)
      .some((issue) => issue.includes("must preserve the exact API-authored execution-binding purpose")),
  );

  const memberDrift = structuredClone(completeManifest());
  const memberCoverage = (memberDrift.contractCoverage as Array<Record<string, unknown>>)
    .find((entry) => entry.kind === "execution_binding");
  assert.ok(memberCoverage);
  memberCoverage.materializationIds = ["MAT-LOCAL"];
  const memberIssues = validateCodeGenerationPackageManifest(memberDrift, context);
  assert.ok(memberIssues.some((issue) => issue.includes(".materializationIds is missing: MAT-1")));
  assert.ok(memberIssues.some((issue) => issue.includes(".materializationIds contains unexpected values: MAT-LOCAL")));

  const ownerDrift = structuredClone(completeManifest());
  const ownerCoverage = (ownerDrift.contractCoverage as Array<Record<string, unknown>>)
    .find((entry) => entry.kind === "execution_binding");
  assert.ok(ownerCoverage);
  ownerCoverage.modulePaths = ["science.py"];
  ownerCoverage.evidenceOutputs = ["results/main.json"];
  assert.ok(
    validateCodeGenerationPackageManifest(ownerDrift, context)
      .some((issue) => issue.includes("modulePaths must belong to owner Program Step PP-00")),
  );
});

test("execution binding must have exactly one accepted Programming Plan owner", () => {
  const input = structuredClone(acceptedContextInput());
  input.programmingPlanArtifact.programSteps[1].executionBindingIds = ["BIND-1"];
  const context = buildCodeGenerationValidationContext(input);
  assert.ok(
    context.contextIssues.some((issue) =>
      issue.includes("execution binding BIND-1 must have exactly one program step owner; found 2")
    ),
  );
  assert.deepEqual(context.executionBindings, []);
});

test("execution-binding evidence persists its purpose and complete CALC-MAT-OUT tuple", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const topModule = (manifest.modules as Array<Record<string, unknown>>)[0];
  const complete = structuredClone(completeFiles()[0]);
  assert.deepEqual(validateCodeGenerationModuleArtifact({
    artifact: complete,
    module: topModule,
    manifest,
    context,
  }), []);

  const memberLost = structuredClone(complete);
  memberLost.content = String(memberLost.content).replace(', "MAT-1"', "");
  const issues = validateCodeGenerationModuleArtifact({
    artifact: memberLost,
    module: topModule,
    manifest,
    context,
  });
  assert.ok(issues.includes(missingCoveragePayload("top-program.py", "BIND-1")));
  assert.ok(!issues.includes(missingCoveragePayload("top-program.py", "D3")));
});

test("whole-module shared gate rejects missing metadata, output literals, and assigned coverage", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  assert.deepEqual(validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context }), []);

  artifact.moduleInterface = {};
  artifact.implementedCoverageKeys = ["gate:VG-1"];
  artifact.content = "def compute():\n    return 1\n";
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(issues.some((issue) => issue.includes("moduleInterface must not be empty")));
  assert.ok(issues.includes(missingAssignedOutputPath("science.py", "results/main.json")));
  assert.ok(issues.some((issue) => issue.includes("implementedCoverageKeys is missing")));
});

test("module build-plan validator closes artifacts, acceptance checks, symbols, and coverage across chunks", () => {
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const buildPlan: Record<string, unknown> = {
    schemaVersion: "autophysicist-code-module-build-plan-v2",
    path: "science.py",
    moduleInterface: { compute: "compute()" },
    scientificContract: { gate: "VG-1" },
    chunks: [
      {
        id: "science",
        requiredArtifactIds: ["artifact-must-read"],
        acceptanceChecks: ["Check PP-01"],
        providedSymbols: ["compute"],
        coverageKeys: ["plan:CT-1", "plan:OUT-1", "gate:VG-1", "route:RR-1", "conflict:CONFLICT-1"],
      },
    ],
  };
  assert.deepEqual(validateCodeGenerationModuleBuildPlan({ buildPlan, module: scienceModule, manifest }), []);
  (buildPlan.chunks as Array<Record<string, unknown>>)[0].coverageKeys = [];
  assert.ok(
    validateCodeGenerationModuleBuildPlan({ buildPlan, module: scienceModule, manifest })
      .some((issue) => issue.includes("chunk coverageKeys is missing")),
  );
});

test("generated and reused chunks must preserve their exact assigned IDs and evidence paths", () => {
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const chunk = {
    id: "validation",
    providedSymbols: ["validate"],
    coverageKeys: ["gate:VG-1", "route:RR-1"],
  };
  const artifact = {
    path: "science.py",
    chunkId: "validation",
    content: [
      "import json",
      "from pathlib import Path",
      'VALIDATION_OUTPUT = "results/validation.json"',
      'COVERAGE_IDS = ("VG-1", "RR-1")',
      'REPAIR_TARGET = "Programming Plan"',
      "def validate():",
      '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
      '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
      "    return 0",
    ].join("\n"),
  };
  assert.deepEqual(validateCodeGenerationModuleChunkArtifact({ artifact, chunk, module: scienceModule, manifest }), []);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'COVERAGE_IDS = ("VG-1", "RR-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def validate():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    '    Path("results/not-the-contract.json").write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  assert.ok(
    validateCodeGenerationModuleChunkArtifact({ artifact, chunk, module: scienceModule, manifest })
      .includes(missingCoverageEvidencePath("science.py:validation", "results/validation.json")),
  );
});

test("integration review and final acceptance require exact structured coverage closure", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const review = completeIntegrationReview();
  const moduleRecords = completeFiles().map((file) => ({
    path: file.path,
    unresolvedIssues: [],
  }));
  assert.deepEqual(validateCodeGenerationIntegrationReview({ review, manifest, context, moduleRecords }), []);
  assert.doesNotThrow(() => assertCodeGenerationAcceptedPackageClosure({
    manifest,
    files: completeFiles(),
    integrationReview: review,
    context,
    moduleRecords,
  }));

  const incompleteReview = structuredClone(review);
  (incompleteReview.integrationChecks as unknown[]).pop();
  incompleteReview.upstreamRepairRouteId = "UNKNOWN";
  assert.ok(
    validateCodeGenerationIntegrationReview({ review: incompleteReview, manifest, context, moduleRecords })
      .some((issue) => issue.includes("integration review contract coverage is missing")),
  );
});

test("all Code Generation identities and portable paths are exact-byte and case-sensitive", () => {
  const context = acceptedContext();

  const entryPointDrift = structuredClone(completeManifest());
  entryPointDrift.entryPoint = "Top-program.py";
  assert.ok(validateCodeGenerationPackageManifest(entryPointDrift, context).some((issue) => issue.includes("entryPoint")));

  const modulePathDrift = structuredClone(completeManifest());
  (modulePathDrift.modules as Array<Record<string, unknown>>)[1].path = "Science.py";
  assert.ok(validateCodeGenerationPackageManifest(modulePathDrift, context).some((issue) => issue.includes("science.py")));

  const outputPathDrift = structuredClone(completeManifest());
  (outputPathDrift.outputs as string[])[1] = "results/Main.json";
  assert.ok(validateCodeGenerationPackageManifest(outputPathDrift, context).some((issue) => issue.includes("results/main.json")));

  const coverageIdDrift = structuredClone(completeManifest());
  const smokeCoverage = (coverageIdDrift.contractCoverage as Array<Record<string, unknown>>)
    .find((entry) => entry.kind === "materialization_smoke_test");
  assert.ok(smokeCoverage);
  smokeCoverage.id = "d3";
  const coverageIssues = validateCodeGenerationPackageManifest(coverageIdDrift, context);
  assert.ok(coverageIssues.some((issue) => issue.includes("smoke:D3")));
  assert.ok(coverageIssues.some((issue) => issue.includes("smoke:d3")));

  const artifactPathDrift = structuredClone(completeFiles()[1]);
  artifactPathDrift.path = "Science.py";
  const scienceModule = (completeManifest().modules as Array<Record<string, unknown>>)[1];
  assert.ok(validateCodeGenerationModuleArtifact({
    artifact: artifactPathDrift,
    module: scienceModule,
    manifest: completeManifest(),
    context,
  }).some((issue) => issue.includes("does not match science.py")));
});

test("comments, docstrings, unused metadata, and fake symbol claims cannot satisfy executable source closure", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const fake = structuredClone(completeFiles()[1]);
  fake.providedSymbols = ["ghost_compute"];
  fake.content = [
    '"""results/main.json results/validation.json CT-1 OUT-1 VG-1 RR-1 CONFLICT-1 Programming Plan"""',
    "# results/main.json results/validation.json CT-1 OUT-1 VG-1 RR-1 CONFLICT-1 Programming Plan",
    'FAKE_METADATA = ("results/main.json", "results/validation.json", "CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1", "Programming Plan")',
    "def compute():",
    "    return 1",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact: fake, module: scienceModule, manifest, context });
  assert.ok(issues.some((issue) => issue.includes("without an exact AST definition")));
  assert.ok(issues.includes(missingAssignedOutputPath("science.py", "results/main.json")));
  assert.ok(issues.includes(missingCoveragePayload("science.py", "CT-1")));

  const topModule = (manifest.modules as Array<Record<string, unknown>>)[0];
  const fakeGuard = structuredClone(completeFiles()[0]);
  fakeGuard.content = [
    'SMOKE_ID = "D3"',
    'SMOKE_OUTPUT = "results/materialization_smoke_D3.json"',
    'FAILURE_POLICY = "block_expensive_execution_and_route_data_intake_validation"',
    "def main():",
    "    return SMOKE_ID, SMOKE_OUTPUT, FAILURE_POLICY",
    '# if __name__ == "__main__": main()',
    'FAKE_GUARD = \'if __name__ == "__main__": main()\'',
  ].join("\n");
  assert.ok(validateCodeGenerationModuleArtifact({
    artifact: fakeGuard,
    module: topModule,
    manifest,
    context,
  }).some((issue) => issue.includes("executable __main__ guard")));

  const placeholder = structuredClone(completeFiles()[1]);
  placeholder.content = "def compute():\n    \"\"\"not implemented\"\"\"\n    pass\n";
  assert.ok(validateCodeGenerationModuleArtifact({
    artifact: placeholder,
    module: scienceModule,
    manifest,
    context,
  }).includes(placeholderOnlyFunction("science.py", "compute")));
});

test("dead branches, terminal tails, and uncalled private functions cannot carry executable closure", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const deadArtifact = structuredClone(completeFiles()[1]);
  const allLiterals = [
    "results/main.json",
    "results/validation.json",
    "CT-1",
    "OUT-1",
    "VG-1",
    "RR-1",
    "CONFLICT-1",
    "Programming Plan",
  ];
  deadArtifact.content = [
    "def _metadata_only():",
    `    return ${JSON.stringify(allLiterals)}`,
    "def compute():",
    "    if False:",
    `        print(${allLiterals.map((value) => JSON.stringify(value)).join(", ")})`,
    "    while False:",
    `        print(${JSON.stringify(allLiterals[0])})`,
    "    return None",
    `    print(${allLiterals.map((value) => JSON.stringify(value)).join(", ")})`,
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({
    artifact: deadArtifact,
    module: scienceModule,
    manifest,
    context,
  });
  assert.ok(issues.includes(placeholderOnlyFunction("science.py", "compute")));
  assert.ok(issues.includes(missingAssignedOutputPath("science.py", "results/main.json")));
  assert.ok(issues.includes(missingCoveragePayload("science.py", "CT-1")));

  const topModule = (manifest.modules as Array<Record<string, unknown>>)[0];
  const deadTopArtifact = structuredClone(completeFiles()[0]);
  deadTopArtifact.content = [
    "def _metadata_only():",
    '    return "D3", "results/materialization_smoke_D3.json", "block_expensive_execution_and_route_data_intake_validation"',
    "def main():",
    "    if False:",
    '        print("D3", "results/materialization_smoke_D3.json", "block_expensive_execution_and_route_data_intake_validation")',
    "    return None",
    '    print("D3", "results/materialization_smoke_D3.json", "block_expensive_execution_and_route_data_intake_validation")',
    'if __name__ == "__main__":',
    "    main()",
  ].join("\n");
  const topIssues = validateCodeGenerationModuleArtifact({
    artifact: deadTopArtifact,
    module: topModule,
    manifest,
    context,
  });
  assert.ok(topIssues.includes(placeholderOnlyFunction("top-program.py", "main")));
  assert.ok(topIssues.includes(missingAssignedOutputPath("top-program.py", "results/materialization_smoke_D3.json")));
  assert.ok(topIssues.includes(missingCoveragePayload("top-program.py", "D3")));

  const files = completeFiles();
  files[0] = deadTopArtifact;
  files[1] = deadArtifact;
  assert.throws(
    () => assertCodeGenerationAcceptedPackageClosure({
      manifest,
      files,
      integrationReview: completeIntegrationReview(),
      context,
      moduleRecords: files.map((file) => ({ path: file.path, unresolvedIssues: [] })),
    }),
    (error: unknown) =>
      error instanceof Error && (
        error.message.includes(placeholderOnlyFunction("science.py", "compute")) ||
        error.message.includes(missingAssignedOutputPath("science.py", "results/main.json"))
      ),
  );
});

test("provided-symbol call graph and real conditional branches retain executable literals", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const reachableArtifact = structuredClone(completeFiles()[1]);
  reachableArtifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def _reachable_helper(flag):",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    if flag:",
    '        Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    else:",
    '        Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
    "def compute():",
    "    return _reachable_helper(True)",
  ].join("\n");
  assert.deepEqual(validateCodeGenerationModuleArtifact({
    artifact: reachableArtifact,
    module: scienceModule,
    manifest,
    context,
  }), []);
});

test("non-persisting reachable metadata and statically impossible control flow never close outputs", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const literals = [
    "results/main.json",
    "results/validation.json",
    "CT-1",
    "OUT-1",
    "VG-1",
    "RR-1",
    "CONFLICT-1",
    "Programming Plan",
  ];
  const literalArgs = literals.map((value) => JSON.stringify(value)).join(", ");
  const sources = [
    [
      "def compute():",
      "    if 1 == 0:",
      `        print(${literalArgs})`,
      "    return None",
    ],
    [
      "def compute():",
      "    for _ in ():",
      `        print(${literalArgs})`,
      "    return None",
    ],
    [
      "def compute():",
      "    try:",
      "        return None",
      "    except Exception:",
      `        print(${literalArgs})`,
    ],
    [
      "def compute():",
      "    match 0:",
      "        case 1:",
      `            print(${literalArgs})`,
      "    return None",
    ],
    [
      "def compute():",
      `    return (${literalArgs})`,
    ],
    [
      "def _metadata_only():",
      `    return (${literalArgs})`,
      "def compute():",
      "    _metadata_only()",
      "    return None",
    ],
  ];
  for (const [index, sourceLines] of sources.entries()) {
    const artifact = structuredClone(completeFiles()[1]);
    artifact.content = sourceLines.join("\n");
    const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
    assert.ok(
      issues.includes(missingAssignedOutputPath("science.py", "results/main.json")),
      `bypass ${index + 1} must not satisfy an output sink`,
    );
    assert.ok(
      issues.includes(missingCoveragePayload("science.py", "CT-1")),
      `bypass ${index + 1} must not satisfy provenance coverage`,
    );
  }
});

test("atomic writer and persisted conditional provenance are accepted", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "import os",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def atomic_write_json(output_path, payload):",
    '    temporary_path = output_path + ".tmp"',
    '    Path(temporary_path).write_text(json.dumps(payload), encoding="utf-8")',
    "    os.replace(temporary_path, output_path)",
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    '    if REPAIR_TARGET == "Programming Plan":',
    "        atomic_write_json(MAIN_OUTPUT, payload)",
    "    else:",
    "        atomic_write_json(MAIN_OUTPUT, payload)",
    "    atomic_write_json(VALIDATION_OUTPUT, payload)",
    "    return 0",
  ].join("\n");
  artifact.providedSymbols = ["atomic_write_json", "compute"];
  assert.deepEqual(validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context }), []);

  const delegated = structuredClone(artifact);
  delegated.content = [
    "import json",
    "import os",
    "import tempfile",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def atomic_write_text(output_path, text):",
    "    descriptor, temporary = tempfile.mkstemp()",
    "    os.close(descriptor)",
    "    try:",
    '        with open(temporary, "w", encoding="utf-8") as handle:',
    "            handle.write(text)",
    "        os.replace(temporary, output_path)",
    "    finally:",
    "        if os.path.exists(temporary):",
    "            os.unlink(temporary)",
    "def atomic_write_json(output_path, payload):",
    '    atomic_write_text(output_path, json.dumps(payload) + "\\n")',
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    atomic_write_json(Path(MAIN_OUTPUT), payload)",
    "    atomic_write_json(Path(VALIDATION_OUTPUT), payload)",
    "    return 0",
  ].join("\n");
  delegated.providedSymbols = ["atomic_write_text", "atomic_write_json", "compute"];
  assert.deepEqual(
    validateCodeGenerationModuleArtifact({ artifact: delegated, module: scienceModule, manifest, context }),
    [],
  );
});

test("output paths are final destinations, not payload metadata, and every success path must write", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];

  const payloadOnly = structuredClone(completeFiles()[1]);
  payloadOnly.content = [
    "import json",
    "from pathlib import Path",
    "def compute():",
    '    metadata = ("results/main.json", "results/validation.json", "CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1", "Programming Plan")',
    '    Path("results/unrelated.json").write_text(json.dumps(metadata), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const payloadIssues = validateCodeGenerationModuleArtifact({ artifact: payloadOnly, module: scienceModule, manifest, context });
  assert.ok(payloadIssues.includes(missingAssignedOutputPath("science.py", "results/main.json")));

  const knownFalse = structuredClone(completeFiles()[1]);
  knownFalse.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute():",
    "    failed = False",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    if failed:",
    '        Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    '        Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const falseIssues = validateCodeGenerationModuleArtifact({ artifact: knownFalse, module: scienceModule, manifest, context });
  assert.ok(falseIssues.includes(missingAssignedOutputPath("science.py", "results/main.json")));

  const partialBranch = structuredClone(completeFiles()[1]);
  partialBranch.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute(flag=None):",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    if flag:",
    '        Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    '        Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const partialIssues = validateCodeGenerationModuleArtifact({ artifact: partialBranch, module: scienceModule, manifest, context });
  assert.ok(partialIssues.includes(missingAssignedOutputPath("science.py", "results/main.json")));
  assert.ok(partialIssues.includes(missingAssignedOutputPath("science.py", "results/validation.json")));
});

test("coverage provenance must be payload of its exact evidence output", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute():",
    '    Path(MAIN_OUTPUT).write_text(json.dumps({"result": 1}), encoding="utf-8")',
    '    Path(VALIDATION_OUTPUT).write_text(json.dumps({"valid": True}), encoding="utf-8")',
    '    Path("results/unrelated.json").write_text(json.dumps({"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  // Negated intent: no output-path defect for ANY declared output. The validator
  // can only emit this defect through the frozen template with this module's
  // scope and one of its declared expectedOutputs, so enumerating the fixture's
  // declared outputs and excluding each exact message is equivalent to the old
  // substring exclusion without restating implementation text.
  for (const output of ["results/main.json", "results/validation.json"]) {
    assert.ok(
      !issues.includes(missingAssignedOutputPath("science.py", output)),
      `unexpected output-path defect for ${output}`,
    );
  }
  assert.ok(issues.includes(missingCoveragePayload("science.py", "CT-1")));
  assert.ok(issues.includes(missingRepairTarget("science.py", "Programming Plan")));
});

test("arbitrary save methods and shadowed trusted writers cannot close persistence", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "class FakeFigure:",
    "    def savefig(self, path, payload=None):",
    "        return 0",
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    fake = FakeFigure()",
    "    fake.savefig(MAIN_OUTPUT, payload)",
    "    fake.savefig(VALIDATION_OUTPUT, payload)",
    "    return 0",
  ].join("\n");
  const fakeIssues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(fakeIssues.includes(missingAssignedOutputPath("science.py", "results/main.json")));

  const shadowed = structuredClone(completeFiles()[1]);
  shadowed.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "class FakePath:",
    "    def write_text(self, payload, encoding=None):",
    "        return 0",
    "def compute():",
    "    Path = lambda value: FakePath()",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding=\"utf-8\")",
    "    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding=\"utf-8\")",
    "    return 0",
  ].join("\n");
  const shadowIssues = validateCodeGenerationModuleArtifact({ artifact: shadowed, module: scienceModule, manifest, context });
  assert.ok(shadowIssues.includes(missingAssignedOutputPath("science.py", "results/main.json")));
});

test("only a real pyplot Figure can delegate savefig persistence", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "import matplotlib.pyplot as plt",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def _save(path, figure, payload):",
    '    figure.savefig(path, metadata={"coverage": payload})',
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    figure, axes = plt.subplots()",
    "    _save(MAIN_OUTPUT, figure, payload)",
    '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  assert.deepEqual(
    validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context }),
    [],
  );

  const axesBypass = structuredClone(artifact);
  axesBypass.content = String(axesBypass.content).replace("_save(MAIN_OUTPUT, figure, payload)", "_save(MAIN_OUTPUT, axes, payload)");
  assert.ok(validateCodeGenerationModuleArtifact({
    artifact: axesBypass,
    module: scienceModule,
    manifest,
    context,
  }).includes(missingAssignedOutputPath("science.py", "results/main.json")));
});

test("unproved path and payload transformer calls cannot forge persistence flow", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const transformedPath = structuredClone(completeFiles()[1]);
  transformedPath.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def fake_path(path):",
    '    return "results/unrelated.json"',
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    Path(fake_path(MAIN_OUTPUT)).write_text(json.dumps(payload), encoding=\"utf-8\")",
    '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  assert.ok(validateCodeGenerationModuleArtifact({
    artifact: transformedPath,
    module: scienceModule,
    manifest,
    context,
  }).includes(missingAssignedOutputPath("science.py", "results/main.json")));

  const transformedPayload = structuredClone(completeFiles()[1]);
  transformedPayload.content = [
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    "def discard(value):",
    "    return {}",
    "def compute():",
    "    payload = discard(COVERAGE_IDS)",
    '    Path(MAIN_OUTPUT).write_text(str(payload), encoding="utf-8")',
    '    Path(VALIDATION_OUTPUT).write_text(str(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const payloadIssues = validateCodeGenerationModuleArtifact({
    artifact: transformedPayload,
    module: scienceModule,
    manifest,
    context,
  });
  assert.ok(payloadIssues.includes(missingCoveragePayload("science.py", "CT-1")));
});

test("a dynamic conditional destination cannot prove both output paths", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute(flag=None):",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    destination = MAIN_OUTPUT if flag else VALIDATION_OUTPUT",
    '    Path(destination).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(issues.includes(missingAssignedOutputPath("science.py", "results/main.json")));
  assert.ok(issues.includes(missingAssignedOutputPath("science.py", "results/validation.json")));
});

test("a dynamic conditional payload carries only branch-invariant provenance", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute(flag=None):",
    '    complete = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    '    payload = complete if flag else {"status": "empty"}',
    '    Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(issues.includes(missingCoveragePayload("science.py", "CT-1")));
});

test("a container subscript cannot inherit provenance from unselected elements", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute():",
    '    choices = ({"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}, {"status": "selected"})',
    "    payload = choices[1]",
    '    Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(issues.includes(missingCoveragePayload("science.py", "CT-1")));
});

test("json.dumps provenance comes only from its serialized object", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute():",
    "    payload = {}",
    "    rendered = json.dumps(payload, indent=COVERAGE_IDS, default=REPAIR_TARGET)",
    '    Path(MAIN_OUTPUT).write_text(rendered, encoding="utf-8")',
    '    Path(VALIDATION_OUTPUT).write_text(rendered, encoding="utf-8")',
    "    return 0",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(issues.includes(missingCoveragePayload("science.py", "CT-1")));
});

test("a module-level rebind invalidates an earlier local persistence helper", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const scienceModule = (manifest.modules as Array<Record<string, unknown>>)[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "import json",
    "from pathlib import Path",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def write_artifact(path, payload):",
    '    Path(path).write_text(json.dumps(payload), encoding="utf-8")',
    "write_artifact = lambda path, payload: None",
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    write_artifact(MAIN_OUTPUT, payload)",
    "    write_artifact(VALIDATION_OUTPUT, payload)",
    "    return 0",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(issues.includes(missingAssignedOutputPath("science.py", "results/main.json")));
});

test("a module-level rebind invalidates an imported project writer", () => {
  const context = acceptedContext();
  context.requiredModulePaths = [...context.requiredModulePaths, "helpers/authority.py"];
  const manifest = completeManifest();
  const modules = manifest.modules as Array<Record<string, unknown>>;
  (modules[1].dependencies as string[]).push("helpers/authority.py");
  modules.push({
    path: "helpers/authority.py",
    purpose: "Provide the package-owned atomic JSON persistence sink.",
    programStepIds: ["PP-00"],
    programStepContracts: [{
      stepId: "PP-00",
      requiredInputs: ["input-pp00"],
      acceptanceChecks: ["Check PP-00"],
    }],
    dependencies: [],
    requiredArtifactIds: ["artifact-authority"],
    expectedOutputs: [],
    acceptanceChecks: ["Check PP-00"],
  });
  const scienceModule = modules[1];
  const artifact = structuredClone(completeFiles()[1]);
  artifact.content = [
    "from helpers.authority import atomic_write_json",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "atomic_write_json = lambda path, payload: None",
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    atomic_write_json(MAIN_OUTPUT, payload)",
    "    atomic_write_json(VALIDATION_OUTPUT, payload)",
    "    return 0",
  ].join("\n");
  const issues = validateCodeGenerationModuleArtifact({ artifact, module: scienceModule, manifest, context });
  assert.ok(issues.includes(missingAssignedOutputPath("science.py", "results/main.json")));

  const authorityArtifact: Record<string, unknown> = {
    path: "helpers/authority.py",
    content: [
      "import json",
      "def atomic_write_json(output_path, payload):",
      '    with open(output_path, "w", encoding="utf-8") as handle:',
      "        json.dump(payload, handle)",
    ].join("\n"),
    moduleInterface: { writer: "atomic_write_json(path, payload)" },
    scientificContract: { persistence: "real JSON write sink" },
    providedSymbols: ["atomic_write_json"],
    implementedCoverageKeys: [],
    unresolvedIssues: [],
  };
  const files = [completeFiles()[0], artifact, authorityArtifact];
  const review = completeIntegrationReview();
  (review.moduleFindings as Array<Record<string, unknown>>).push({
    path: "helpers/authority.py",
    status: "passed",
    unresolvedIssues: [],
  });
  assert.throws(() => assertCodeGenerationAcceptedPackageClosure({
    manifest,
    files,
    integrationReview: review,
    context,
    moduleRecords: files.map((file) => ({ path: file.path, unresolvedIssues: [] })),
  }), (error: unknown) =>
    error instanceof Error &&
    error.message.includes(missingAssignedOutputPath("science.py", "results/main.json")));
});

test("declared project writer imports are provisional per module and exact-sink verified at final closure", () => {
  const context = acceptedContext();
  context.requiredModulePaths = [...context.requiredModulePaths, "helpers/authority.py"];
  const manifest = completeManifest();
  const modules = manifest.modules as Array<Record<string, unknown>>;
  (modules[1].dependencies as string[]).push("helpers/authority.py");
  modules.push({
    path: "helpers/authority.py",
    purpose: "Provide the package-owned atomic JSON persistence sink.",
    programStepIds: ["PP-00"],
    programStepContracts: [{
      stepId: "PP-00",
      requiredInputs: ["input-pp00"],
      acceptanceChecks: ["Check PP-00"],
    }],
    dependencies: [],
    requiredArtifactIds: ["artifact-authority"],
    expectedOutputs: [],
    acceptanceChecks: ["Check PP-00"],
  });
  assert.deepEqual(validateCodeGenerationPackageManifest(manifest, context), []);

  const scienceArtifact = structuredClone(completeFiles()[1]);
  scienceArtifact.content = [
    "from helpers.authority import atomic_write_json",
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET}',
    "    atomic_write_json(MAIN_OUTPUT, payload)",
    "    atomic_write_json(VALIDATION_OUTPUT, payload)",
    "    return 0",
  ].join("\n");
  assert.deepEqual(validateCodeGenerationModuleArtifact({
    artifact: scienceArtifact,
    module: modules[1],
    manifest,
    context,
  }), []);

  const authorityArtifact: Record<string, unknown> = {
    path: "helpers/authority.py",
    content: [
      "import json",
      "def atomic_write_json(output_path, payload):",
      '    with open(output_path, "w", encoding="utf-8") as handle:',
      "        json.dump(payload, handle)",
    ].join("\n"),
    moduleInterface: { writer: "atomic_write_json(path, payload)" },
    scientificContract: { persistence: "real JSON write sink" },
    providedSymbols: ["atomic_write_json"],
    implementedCoverageKeys: [],
    unresolvedIssues: [],
  };
  const files = [completeFiles()[0], scienceArtifact, authorityArtifact];
  const review = completeIntegrationReview();
  (review.moduleFindings as Array<Record<string, unknown>>).push({
    path: "helpers/authority.py",
    status: "passed",
    unresolvedIssues: [],
  });
  const moduleRecords = files.map((file) => ({ path: file.path, unresolvedIssues: [] }));
  assert.doesNotThrow(() => assertCodeGenerationAcceptedPackageClosure({
    manifest,
    files,
    integrationReview: review,
    context,
    moduleRecords,
  }));

  const falseAuthority = structuredClone(authorityArtifact);
  falseAuthority.content = [
    "import json",
    "def different_writer(output_path, payload):",
    '    with open(output_path, "w", encoding="utf-8") as handle:',
    "        json.dump(payload, handle)",
  ].join("\n");
  falseAuthority.providedSymbols = ["different_writer"];
  assert.throws(() => assertCodeGenerationAcceptedPackageClosure({
    manifest,
    files: [files[0], files[1], falseAuthority],
    integrationReview: review,
    context,
    moduleRecords,
  }), /is not an exact provided symbol/);

  const tempOnlyAuthority = structuredClone(authorityArtifact);
  tempOnlyAuthority.content = [
    "import json",
    "from pathlib import Path",
    "def atomic_write_json(output_path, payload):",
    '    temporary_path = output_path + ".tmp"',
    '    Path(temporary_path).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
  assert.throws(() => assertCodeGenerationAcceptedPackageClosure({
    manifest,
    files: [files[0], files[1], tempOnlyAuthority],
    integrationReview: review,
    context,
    moduleRecords,
  }), /does not prove path\/payload parameter flow/);
});

test("manifest cannot replace accepted required inputs, must-read artifacts, step checks, or plan coverage", () => {
  const context = acceptedContext();

  const missingMustRead = structuredClone(completeManifest());
  (missingMustRead.modules as Array<Record<string, unknown>>)[1].requiredArtifactIds = ["artifact-authority"];
  assert.ok(validateCodeGenerationPackageManifest(missingMustRead, context)
    .some((issue) => issue.includes("artifact-must-read")));

  const inventedCheck = structuredClone(completeManifest());
  const scienceModule = (inventedCheck.modules as Array<Record<string, unknown>>)[1];
  scienceModule.acceptanceChecks = ["Invented convenient check"];
  (scienceModule.programStepContracts as Array<Record<string, unknown>>)[0].acceptanceChecks = ["Invented convenient check"];
  const checkIssues = validateCodeGenerationPackageManifest(inventedCheck, context);
  assert.ok(checkIssues.some((issue) => issue.includes("Check PP-01")));
  assert.ok(checkIssues.some((issue) => issue.includes("Invented convenient check")));

  const missingPlanCoverage = structuredClone(completeManifest());
  (missingPlanCoverage.contractCoverage as Array<Record<string, unknown>>).shift();
  assert.ok(validateCodeGenerationPackageManifest(missingPlanCoverage, context)
    .some((issue) => issue.includes("plan:CT-1")));
});

test("integration review rejects duplicate module revision paths", () => {
  const context = acceptedContext();
  const manifest = completeManifest();
  const review = completeIntegrationReview();
  review.status = "needs_revision";
  review.moduleRevisions = [
    { path: "science.py", instructions: ["Fix the exact gate implementation."] },
    { path: "science.py", instructions: ["Fix it again."] },
  ];
  const issues = validateCodeGenerationIntegrationReview({ review, manifest, context });
  assert.ok(issues.some((issue) => issue.includes("duplicate or empty module paths")));
});

function completeAcceptedPackageRecord(): Record<string, unknown> {
  const inputFingerprint = "a".repeat(64);
  const manifest = completeManifest();
  const packageFingerprint = createHash("sha256")
    .update(JSON.stringify({ inputFingerprint, manifest }), "utf8")
    .digest("hex");
  const files = completeFiles();
  const moduleRecords = files.map((file) => ({
    path: file.path,
    implementationNotes: ["accepted"],
    unresolvedIssues: [],
    modelId: "model-1",
    modelLabel: "Model 1",
    moduleInterface: file.moduleInterface,
    scientificContract: file.scientificContract,
    providedSymbols: file.providedSymbols,
    implementedCoverageKeys: file.implementedCoverageKeys,
  }));
  const record: Record<string, unknown> = {
    schemaVersion: CODE_GENERATION_ACCEPTED_PACKAGE_SCHEMA_VERSION,
    inputFingerprint,
    packageFingerprint,
    repairPacketSha256: null,
    manifest,
    integrationReview: completeIntegrationReview(),
    moduleArtifacts: files,
    moduleRecords,
    program: {
      files: files.map((file) => ({ path: file.path, type: "python", content: file.content })),
    },
  };
  record.closureSha256 = computeCodeGenerationAcceptedPackageClosureSha256(record);
  return record;
}

test("accepted-package persistence is hash-bound, current-schema validated, and metadata-complete", () => {
  const context = acceptedContext();
  const record = completeAcceptedPackageRecord();
  const packageDirectoryName = String(record.packageFingerprint).slice(0, 24);
  assert.deepEqual(validateCodeGenerationAcceptedPackageRecord({ record, context, packageDirectoryName }), []);

  const obsolete = structuredClone(record);
  obsolete.schemaVersion = "autophysicist-code-generation-accepted-package-v1";
  assert.ok(validateCodeGenerationAcceptedPackageRecord({ record: obsolete, context, packageDirectoryName })
    .some((issue) => issue.includes("schemaVersion")));

  const tampered = structuredClone(record);
  ((tampered.moduleArtifacts as Array<Record<string, unknown>>)[1]).content = "def compute():\n    return 0\n";
  assert.ok(validateCodeGenerationAcceptedPackageRecord({ record: tampered, context, packageDirectoryName })
    .some((issue) => issue.includes("closureSha256")));

  const metadataLost = structuredClone(record);
  ((metadataLost.moduleRecords as Array<Record<string, unknown>>)[1]).providedSymbols = [];
  metadataLost.closureSha256 = computeCodeGenerationAcceptedPackageClosureSha256(metadataLost);
  assert.ok(validateCodeGenerationAcceptedPackageRecord({ record: metadataLost, context, packageDirectoryName })
    .some((issue) => issue.includes("providedSymbols must not be empty")));

  const ambiguousEmptyRepairHash = structuredClone(record);
  ambiguousEmptyRepairHash.repairPacketSha256 = "";
  ambiguousEmptyRepairHash.closureSha256 = computeCodeGenerationAcceptedPackageClosureSha256(ambiguousEmptyRepairHash);
  assert.ok(validateCodeGenerationAcceptedPackageRecord({
    record: ambiguousEmptyRepairHash,
    context,
    packageDirectoryName,
  }).some((issue) => issue.includes("repairPacketSha256 must be null or a lowercase SHA-256")));

  const exactRepairHash = structuredClone(record);
  exactRepairHash.repairPacketSha256 = "b".repeat(64);
  exactRepairHash.closureSha256 = computeCodeGenerationAcceptedPackageClosureSha256(exactRepairHash);
  assert.deepEqual(validateCodeGenerationAcceptedPackageRecord({ record: exactRepairHash, context, packageDirectoryName }), []);
});

test("Code Generation context demands only bare plan output paths, never prose that ends in a file name", () => {
  const input = acceptedContextInput();
  const steps = (input.programmingPlanArtifact as Record<string, unknown>).programSteps as Array<Record<string, unknown>>;
  const outputs = steps[0].expectedOutputs as string[];
  outputs.push("OUT-9: outputs/tables/alpha.csv (rows) and outputs/tables/beta.csv");
  const prose = buildCodeGenerationValidationContext(input);
  assert.ok(!prose.contextIssues.some((issue) => issue.includes("outputs/tables/beta.csv")));
  outputs.push("outputs/tables/gamma.csv");
  const bare = buildCodeGenerationValidationContext(input);
  assert.ok(bare.contextIssues.some((issue) => issue.includes("output is missing from Code Generation Handoff output_contract: outputs/tables/gamma.csv")));
});
