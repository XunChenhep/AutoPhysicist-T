// Shared closed Code Generation fixture (accepted upstream context, manifest, module
// sources, and integration review) for tests that drive package authoring through a fake
// adapter. The values mirror the closure fixtures in codeGenerationArtifact.test.ts so
// every validator in the authoring path accepts them unchanged.

export const FIXTURE_EXECUTION_BINDING = Object.freeze({
  bindingId: "BIND-1",
  purpose: "Execute CALC-1 with MAT-1 to produce OUT-BIND-1.",
  calculationIds: ["CALC-1"],
  materializationIds: ["MAT-1"],
  outputIds: ["OUT-BIND-1"],
});

export function fixtureContextInput() {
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
      executionBindings: [FIXTURE_EXECUTION_BINDING],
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

export function fixtureManifest(): Record<string, unknown> {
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
        purpose: FIXTURE_EXECUTION_BINDING.purpose,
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

export const FIXTURE_TOP_PROGRAM_SOURCE = [
  "import json",
  "from pathlib import Path",
  'SMOKE_ID = "D3"',
  'BINDING_ID = "BIND-1"',
  `BINDING_PURPOSE = ${JSON.stringify(FIXTURE_EXECUTION_BINDING.purpose)}`,
  'BINDING_MEMBERS = ("CALC-1", "MAT-1", "OUT-BIND-1")',
  'SMOKE_OUTPUT = "results/materialization_smoke_D3.json"',
  'FAILURE_POLICY = "block_expensive_execution_and_route_data_intake_validation"',
  "def main():",
  '    payload = {"coverage": (SMOKE_ID, BINDING_ID, BINDING_MEMBERS), "purpose": BINDING_PURPOSE, "failure_policy": FAILURE_POLICY}',
  '    Path(SMOKE_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
  "    return 0",
  'if __name__ == "__main__":',
  "    main()",
].join("\n");

export function fixtureScienceSource(marker = "original"): string {
  return [
    "import json",
    "from pathlib import Path",
    `REVISION = ${JSON.stringify(marker)}`,
    'MAIN_OUTPUT = "results/main.json"',
    'VALIDATION_OUTPUT = "results/validation.json"',
    'COVERAGE_IDS = ("CT-1", "OUT-1", "VG-1", "RR-1", "CONFLICT-1")',
    'REPAIR_TARGET = "Programming Plan"',
    "def compute():",
    '    payload = {"coverage": COVERAGE_IDS, "route": REPAIR_TARGET, "revision": REVISION}',
    '    Path(MAIN_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    '    Path(VALIDATION_OUTPUT).write_text(json.dumps(payload), encoding="utf-8")',
    "    return 0",
  ].join("\n");
}

export function fixtureTopProgramFile(): Record<string, unknown> {
  return {
    path: "top-program.py",
    content: FIXTURE_TOP_PROGRAM_SOURCE,
    moduleInterface: { runner: "main()" },
    scientificContract: { preflight: "D3 before expensive execution" },
    providedSymbols: ["main"],
    implementedCoverageKeys: ["execbind:BIND-1", "smoke:D3"],
    implementationNotes: [],
    unresolvedIssues: [],
  };
}

export function fixtureScienceFile(options: { marker?: string; unresolvedIssues?: string[] } = {}): Record<string, unknown> {
  return {
    path: "science.py",
    content: fixtureScienceSource(options.marker ?? "original"),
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
    implementationNotes: [],
    unresolvedIssues: options.unresolvedIssues ?? [],
  };
}

/** A complete whole-package response envelope. */
export function fixtureWholePackageResponse(options: { scienceUnresolvedIssues?: string[] } = {}): string {
  return JSON.stringify({
    artifactJson: {
      schemaVersion: "autophysicist-code-whole-package-v2",
      files: [
        fixtureTopProgramFile(),
        fixtureScienceFile({ unresolvedIssues: options.scienceUnresolvedIssues }),
      ],
      implementationNotes: [],
      unresolvedIssues: [],
    },
  });
}

/** A complete whole-module response envelope for science.py. */
export function fixtureWholeModuleResponse(marker: string): string {
  return JSON.stringify({
    artifactJson: {
      schemaVersion: "autophysicist-code-whole-module-v2",
      ...fixtureScienceFile({ marker }),
    },
  });
}

export function fixtureAssemblyReviewResponse(): string {
  return JSON.stringify({
    artifactJson: {
      schemaVersion: "autophysicist-code-module-assembly-review-v2",
      status: "passed",
      path: "science.py",
      summary: "The assembled module implements every assigned contract surface.",
      chunkRevisions: [],
      unresolvedIssues: [],
      upstreamRepairRoute: "",
      upstreamRepairRouteId: "",
    },
  });
}

export function fixtureIntegrationReview(): Record<string, unknown> {
  const manifest = fixtureManifest();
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

export function fixturePassedReviewResponse(): string {
  return JSON.stringify({ artifactJson: fixtureIntegrationReview() });
}

export function fixtureNeedsRevisionReviewResponse(instruction: string): string {
  return JSON.stringify({
    artifactJson: {
      ...fixtureIntegrationReview(),
      status: "needs_revision",
      summary: "science.py needs one targeted revision before the package is coherent.",
      moduleFindings: [
        { path: "top-program.py", status: "passed", unresolvedIssues: [] },
        { path: "science.py", status: "needs_revision", unresolvedIssues: [instruction] },
      ],
      moduleRevisions: [{ path: "science.py", instructions: [instruction] }],
    },
  });
}

export function fixtureManifestResponse(): string {
  return JSON.stringify({ artifactJson: fixtureManifest() });
}
