import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSessionArtifactPathAliases,
  buildProgramPlanCoverageIndex,
  buildProgramRepairCoverageIndex,
  isExplicitProgramPlanArtifactReference,
  materializeProgramDataPreparationArtifactJson,
  PROGRAM_DATA_PREPARATION_MESSAGES,
  validateBindingSelectorProbes,
  validateProgramDataPreparationArtifactJson,
} from "../src/services/programDataPreparation.js";
import type { ResearchProgramPlanArtifact, ResearchRepairPacket, ResearchRepairReceipt } from "../src/types.js";

test("buildSessionArtifactPathAliases resolves session-relative workflow paths", () => {
  const sessionId = "session-123";
  const catalogAliases = buildSessionArtifactPathAliases(
    `autophysicist-output/${sessionId}/program-planning-handoff/program-planning-handoff.json`,
    sessionId,
  );
  const declaredAliases = buildSessionArtifactPathAliases(
    "program-planning-handoff/program-planning-handoff.json",
    sessionId,
  );

  assert.ok(catalogAliases.includes("program-planning-handoff/program-planning-handoff.json"));
  assert.ok(
    declaredAliases.includes(
      `autophysicist-output/${sessionId}/program-planning-handoff/program-planning-handoff.json`,
    ),
  );
});

const SHA = "a".repeat(64);

function makePlan(): ResearchProgramPlanArtifact {
  return {
    id: "plan-1",
    proposerModelId: "api",
    proposerLabel: "API",
    title: "Complete numerical study",
    summary: "Implement and validate the accepted calculation.",
    objective: "Produce traceable journal-facing results.",
    programSteps: [{
      id: "step-1",
      title: "Primary calculation",
      goal: "Evaluate the accepted equations.",
      requiredLocalInputs: ["authority-1"],
      codeScope: "Numerical implementation and validation.",
      expectedOutputs: ["results/primary.json"],
      acceptanceChecks: ["The primary result is finite and traceable."],
      fallback: "Record an explicit blocked result.",
    }],
    finalOutputs: ["figures/primary.pdf"],
    globalConstraints: ["Use Python and preserve provenance."],
    implementationStrategy: ["Prefer one complete package when it fits."],
    requiredLocalInputs: ["authority-1"],
    requiredDataBindings: ["Bind the accepted input exactly."],
    implementationConstraints: ["Do not fabricate unavailable values."],
    expectedOutputs: ["results/primary.json", "figures/primary.pdf"],
    smokeTestChecklist: ["Run the no-argument entry point."],
    publicationViabilityGate: {
      manuscriptDraftingRequirements: ["Produce a traceable quantitative result."],
      blockingConditions: ["The central calculation is not executable."],
      repairRoutes: ["Return to Programming Plan."],
    },
  };
}

function makeValidArtifact(plan: ResearchProgramPlanArtifact): Record<string, unknown> {
  const planIndex = buildProgramPlanCoverageIndex(plan);
  return {
    title: "Program Data Preparation",
    summary: "All accepted plan items are bound.",
    status: "ready_for_code_generation",
    dataBindingManifest: {
      authorship: "api",
      program_plan_id: plan.id,
      source_data_artifact_id: "data-1",
      required_inputs: [{ artifactId: "authority-1", sha256: SHA, sourcePath: "inputs/authority.json" }],
      formula_bindings: [],
      numeric_bindings: [],
      semantic_bindings: [],
      materialization_bindings: [],
      context_only_inputs: [],
      blocking_or_optional_items: [],
    },
    codeGenerationHandoff: {
      executionStrategy: {
        mode: "whole_package_first",
        reason: "The complete package fits the provider budget.",
      },
      must_read: [{ artifactId: "authority-1", sha256: SHA, sourcePath: "inputs/authority.json" }],
      may_read: [],
      do_not_treat_as_science: [],
      required_code_modules: ["top-program.py"],
      output_contract: ["results/primary.json", "figures/primary.pdf", "results/run_record.json"],
      output_obligations: [{
        obligation: "Produce the primary numerical result and its publication figure.",
        evidenceOutputs: ["results/primary.json", "figures/primary.pdf"],
      }],
      runtime_records: [{ path: "results/run_record.json", purpose: "Record execution provenance." }],
      materialization_smoke_tests: [],
      concise_notes: planIndex.items.map((item) => ({
        itemId: item.itemId,
        binding: `Carry Programming Plan item ${item.sourcePointer} into Code Generation.`,
      })),
      upstream_repair_route: "",
    },
    coverageManifest: [{ artifactId: "authority-1", status: "read", reason: "Load-bearing authority." }],
    planCoverageManifest: planIndex.items.map((item, index) => ({
      itemId: item.itemId,
      category: item.category,
      sourcePointer: item.sourcePointer,
      status: "bound",
      reason: "",
      handoffRefs: [`/codeGenerationHandoff/concise_notes/${index}`],
    })),
    repairCoverageManifest: [],
    conflicts: [],
    blockers: [],
    revisionNote: "",
    warnings: [],
  };
}

test("Program Plan coverage index enumerates every plan collection without first-N truncation", () => {
  const plan = makePlan();
  const first = buildProgramPlanCoverageIndex(plan);
  const second = buildProgramPlanCoverageIndex(plan);
  assert.deepEqual(first, second);
  assert.ok(first.items.some((item) => item.sourcePointer === "/programSteps/0/requiredLocalInputs/0"));
  assert.ok(first.items.some((item) => item.sourcePointer === "/publicationViabilityGate/blockingConditions/0"));
  assert.ok(first.items.some((item) => item.sourcePointer === "/smokeTestChecklist/0"));
  assert.equal(new Set(first.items.map((item) => item.itemId)).size, first.items.length);
});

test("artifact-reference detection does not turn semantic input obligations into missing files", () => {
  assert.equal(
    isExplicitProgramPlanArtifactReference(
      "Exact Source Formula Ledger and complete source-package authority",
    ),
    false,
  );
  assert.equal(
    isExplicitProgramPlanArtifactReference(
      "Program Planning Handoff JSON and LaTeX/PDF presentation",
    ),
    false,
  );
  assert.equal(
    isExplicitProgramPlanArtifactReference("program-planning-source-formula-ledger-48960a35d5cc"),
    true,
  );
  assert.equal(
    isExplicitProgramPlanArtifactReference("inputs/source formula ledger.json"),
    true,
  );
  assert.equal(
    isExplicitProgramPlanArtifactReference("E:\\research project\\inputs\\source.json"),
    true,
  );
});

test("repair coverage index preserves packet issue identity and receipt disposition", () => {
  const packet: ResearchRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "repair-1",
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "programming_plan",
    targetStage: "program_plan_feedback_choice",
    mode: "manual",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair one issue.",
    issues: [{ id: "issue-1", text: "Preserve the missing validation output." }],
    verdictArtifacts: [],
    packetSha256: "b".repeat(64),
    status: "receipt_recorded",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const receipt: ResearchRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: "repair-1",
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: [],
    unresolvedIssueIds: ["issue-1"],
    revisedArtifactIds: [],
    effectiveChangeStatus: "new_evidence",
    revisionEvidence: [{
      artifactId: "program-plan-review",
      changeKind: "new_evidence",
      beforeSha256: "",
      afterSha256: SHA,
      summary: "The API recorded new review evidence while leaving the issue unresolved.",
    }],
    stageLabel: "Programming Plan",
    createdAt: "2026-01-01T00:01:00.000Z",
  };
  assert.equal(buildProgramRepairCoverageIndex(packet, receipt).items[0]?.receiptDisposition, "unresolved");

  const wrongPacketReceipt: ResearchRepairReceipt = {
    ...receipt,
    reviewedPacketSha256: "c".repeat(64),
    addressedIssueIds: ["issue-1"],
    unresolvedIssueIds: ["issue-1"],
  };
  const wrongPacketCoverage = buildProgramRepairCoverageIndex(packet, wrongPacketReceipt);
  assert.equal(wrongPacketCoverage.items[0]?.receiptDisposition, "unclassified");
  assert.equal(
    wrongPacketCoverage.items.some((item) =>
      item.receiptDisposition === "addressed" || item.receiptDisposition === "unresolved"),
    false,
  );
});

test("valid Program Data Preparation artifact passes the complete mechanical contract", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const issues = validateProgramDataPreparationArtifactJson(artifact, {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  });
  assert.deepEqual(issues, []);
});

test("ready Program Data Preparation requires exact bound plan metadata and concrete pointer bindings", () => {
  const plan = makePlan();
  const planCoverageItems = buildProgramPlanCoverageIndex(plan).items;
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };

  const deferred = makeValidArtifact(plan);
  const deferredEntry = (deferred.planCoverageManifest as Array<Record<string, unknown>>)[0];
  deferredEntry.status = "deferred";
  deferredEntry.reason = "Deferred despite claiming ready.";
  assert.ok(
    validateProgramDataPreparationArtifactJson(deferred, context).includes(
      PROGRAM_DATA_PREPARATION_MESSAGES.readyPlanCoverageMustBeBound(String(deferredEntry.itemId)),
    ),
  );

  const fakePointer = makeValidArtifact(plan);
  const fakeEntry = (fakePointer.planCoverageManifest as Array<Record<string, unknown>>)[0];
  fakeEntry.handoffRefs = ["codeGenerationHandoff"];
  assert.ok(
    validateProgramDataPreparationArtifactJson(fakePointer, context).includes(
      PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageHandoffRefInvalid(
        String(fakeEntry.itemId),
        "codeGenerationHandoff",
      ),
    ),
  );

  const opaquePointer = makeValidArtifact(plan);
  const opaqueEntry = (opaquePointer.planCoverageManifest as Array<Record<string, unknown>>)[0];
  opaqueEntry.handoffRefs = ["/codeGenerationHandoff/executionStrategy"];
  assert.ok(
    validateProgramDataPreparationArtifactJson(opaquePointer, context).includes(
      PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageHandoffRefDoesNotCarryId(
        String(opaqueEntry.itemId),
        "/codeGenerationHandoff/executionStrategy",
      ),
    ),
  );

  const metadataDrift = makeValidArtifact(plan);
  const driftEntry = (metadataDrift.planCoverageManifest as Array<Record<string, unknown>>)[0];
  driftEntry.category = "expected_output";
  assert.ok(
    validateProgramDataPreparationArtifactJson(metadataDrift, context).includes(
      PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageMetadataMismatch(
        String(driftEntry.itemId),
        "category",
      ),
    ),
  );
});

test("transport aliases fail closed and identify the canonical artifact required by the validator", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const aliasId = "legacy-authority-alias";
  const binding = artifact.dataBindingManifest as Record<string, unknown>;
  binding.required_inputs = [{ artifactId: aliasId, sha256: SHA, sourcePath: "inputs/authority.json" }];

  const issues = validateProgramDataPreparationArtifactJson(artifact, {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: {
      "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" },
      [aliasId]: { sha256: SHA, sourcePath: "inputs/authority.json" },
    },
    artifactAliasToCanonicalId: { [aliasId]: "authority-1" },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  });

  assert.ok(issues.includes(
    PROGRAM_DATA_PREPARATION_MESSAGES.readEntryTransportAlias("dataBindingManifest.required_inputs", 0, aliasId, "authority-1"),
  ));
  assert.ok(!issues.some((issue) => issue.includes("coverageManifest")));

  binding.required_inputs = [{ artifactId: "authority-1", sha256: SHA, sourcePath: "inputs/authority.json" }];
  (artifact.coverageManifest as Array<Record<string, unknown>>)[0]!.artifactId = aliasId;
  const coverageIssues = validateProgramDataPreparationArtifactJson(artifact, {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: {
      "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" },
      [aliasId]: { sha256: SHA, sourcePath: "inputs/authority.json" },
    },
    artifactAliasToCanonicalId: { [aliasId]: "authority-1" },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  });
  assert.ok(coverageIssues.includes(
    PROGRAM_DATA_PREPARATION_MESSAGES.coverageTransportAlias("coverageManifest", "artifactId", aliasId, "authority-1"),
  ));
  assert.ok(coverageIssues.includes(
    PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify("coverageManifest", "authority-1"),
  ));
});

test("content-only authorities use their exact Artifact Store locator", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const locator = "artifact-store:/authority-1";
  const binding = artifact.dataBindingManifest as Record<string, unknown>;
  binding.required_inputs = [{ artifactId: "authority-1", sha256: SHA, sourcePath: locator }];
  const handoff = artifact.codeGenerationHandoff as Record<string, unknown>;
  handoff.must_read = [{ artifactId: "authority-1", sha256: SHA, sourcePath: locator }];

  const issues = validateProgramDataPreparationArtifactJson(artifact, {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: locator } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  });

  assert.deepEqual(issues, []);
});

test("load-bearing materialization must carry an exact decoder and representative-read proof", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const binding = artifact.dataBindingManifest as Record<string, unknown>;
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: ["D1"],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };

  assert.ok(
    validateProgramDataPreparationArtifactJson(artifact, context)
      .includes(PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify("dataBindingManifest.materialization_bindings", "D1")),
  );

  binding.materialization_bindings = [{
    data_need_id: "D1",
    status: "materialized",
    reader_or_tool: "documented-reader",
    reader_version_or_dependency: "reader-package 1.0",
    object_locator_or_schema: "/accepted/quantity",
    representative_quantity: "one load-bearing quantity",
    observed_shape_or_type: "float64 scalar",
    units_or_normalization: "source-defined normalized units",
    evidence_artifact: "data-intake-validation/D1-materialization.json",
    evidence_sha256: SHA,
    reason: "",
  }];
  const handoff = artifact.codeGenerationHandoff as Record<string, unknown>;
  handoff.output_contract = [
    ...(handoff.output_contract as string[]),
    "results/D1-materialization-smoke-test.json",
  ];
  handoff.runtime_records = [
    ...(handoff.runtime_records as unknown[]),
    {
      path: "results/D1-materialization-smoke-test.json",
      purpose: "Record the pre-execution representative-read probe.",
    },
  ];
  handoff.materialization_smoke_tests = [{
    data_need_id: "D1",
    artifactId: "authority-1",
    sha256: SHA,
    sourcePath: "inputs/authority.json",
    reader_or_tool: "documented-reader",
    reader_version_or_dependency: "reader-package 1.0",
    object_locator_or_schema: "/accepted/quantity",
    expected_shape_or_type: "float64 scalar",
    units_or_normalization: "source-defined normalized units",
    evidence_output: "results/D1-materialization-smoke-test.json",
    failure_policy: "block_expensive_execution_and_route_data_intake_validation",
  }];
  assert.deepEqual(validateProgramDataPreparationArtifactJson(artifact, context), []);
});

test("materialization smoke tests cover every required Data-Need and fail fast to Data Intake Validation", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const binding = artifact.dataBindingManifest as Record<string, unknown>;
  binding.materialization_bindings = [{
    data_need_id: "D1",
    status: "materialized",
    reader_or_tool: "documented-reader",
    reader_version_or_dependency: "reader-package 1.0",
    object_locator_or_schema: "/accepted/quantity",
    representative_quantity: "one load-bearing quantity",
    observed_shape_or_type: "float64 scalar",
    units_or_normalization: "source-defined normalized units",
    evidence_artifact: "data-intake-validation/D1-materialization.json",
    evidence_sha256: SHA,
    reason: "",
  }];
  const handoff = artifact.codeGenerationHandoff as Record<string, unknown>;
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: ["D1"],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };

  assert.ok(
    validateProgramDataPreparationArtifactJson(artifact, context)
      .includes(PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify("codeGenerationHandoff.materialization_smoke_tests", "D1")),
  );

  handoff.materialization_smoke_tests = [{
    data_need_id: "D1",
    artifactId: "authority-1",
    sha256: SHA,
    sourcePath: "inputs/authority.json",
    reader_or_tool: "documented-reader",
    reader_version_or_dependency: "reader-package 1.0",
    object_locator_or_schema: "/accepted/quantity",
    expected_shape_or_type: "float64 scalar",
    units_or_normalization: "source-defined normalized units",
    evidence_output: "results/D1-materialization-smoke-test.json",
    failure_policy: "continue_anyway",
  }];
  handoff.output_contract = [
    ...(handoff.output_contract as string[]),
    "results/D1-materialization-smoke-test.json",
  ];
  handoff.runtime_records = [
    ...(handoff.runtime_records as unknown[]),
    {
      path: "results/D1-materialization-smoke-test.json",
      purpose: "Record the pre-execution representative-read probe.",
    },
  ];
  assert.ok(
    validateProgramDataPreparationArtifactJson(artifact, context)
      .includes(PROGRAM_DATA_PREPARATION_MESSAGES.smokeFailurePolicy("codeGenerationHandoff.materialization_smoke_tests[0]")),
  );
});

test("a blocked decoder binding cannot be presented as ready for code generation", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const binding = artifact.dataBindingManifest as Record<string, unknown>;
  binding.materialization_bindings = [{
    data_need_id: "D1",
    status: "blocked",
    reason: "No verified reader is available for the load-bearing object.",
  }];
  const issues = validateProgramDataPreparationArtifactJson(artifact, {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: ["D1"],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  });

  assert.ok(issues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.readyCannotContainBlockedBinding));
});

test("Program Data Preparation status and upstream route are fail-closed cross constraints", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  const handoff = artifact.codeGenerationHandoff as Record<string, unknown>;

  artifact.status = "blocked_needs_upstream_repair";
  artifact.blockers = [{ id: "PDP-B1", issue: "The load-bearing payload needs revalidation." }];
  handoff.upstream_repair_route = "Data Intake Validation";
  assert.deepEqual(validateProgramDataPreparationArtifactJson(artifact, context), []);

  artifact.blockers = [];
  handoff.upstream_repair_route = "";
  const incompleteBlockedIssues = validateProgramDataPreparationArtifactJson(artifact, context);
  assert.ok(incompleteBlockedIssues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.blockedRequiresBlocker));
  assert.ok(incompleteBlockedIssues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.blockedRequiresUpstreamRepairRoute));

  artifact.status = "ready_for_code_generation";
  artifact.blockers = [];
  handoff.upstream_repair_route = "Data Intake Validation";
  const readyIssues = validateProgramDataPreparationArtifactJson(artifact, context);
  assert.ok(
    readyIssues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.readyMustNotCarryUpstreamRepairRoute),
  );
  // Every message about this field must state the one legal ready shape (field present,
  // empty string) so a repair guided by any single message cannot oscillate against the
  // presence rule - the live failure mode this wording exists to prevent.
  assert.ok(
    readyIssues
      .filter((issue) => issue.includes("upstream_repair_route"))
      .every((issue) => issue.includes("empty string")),
  );
  handoff.upstream_repair_route = "";
  assert.ok(
    !validateProgramDataPreparationArtifactJson(artifact, context)
      .some((issue) => issue.includes("upstream_repair_route")),
    "the field present with an empty string is the legal ready shape",
  );
});

test("validator requires one canonical top-program.py entry point", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const handoff = artifact.codeGenerationHandoff as Record<string, unknown>;
  handoff.required_code_modules = [
    { module: "main.py", responsibility: "Run the complete package." },
    { module: "solver.py", responsibility: "Evaluate the accepted equations." },
  ];
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  const issues = validateProgramDataPreparationArtifactJson(artifact, context);
  assert.ok(issues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.topProgramEntryPointRequired));
  assert.ok(issues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.mainPyEntryPointForbidden));
});

test("validator rejects omitted plan coverage and a future dependency disguised as a readable file", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const removedPlanCoverage = (artifact.planCoverageManifest as Array<{ itemId: string }>).pop();
  const handoff = artifact.codeGenerationHandoff as Record<string, unknown>;
  handoff.may_read = [{
    artifactId: "future-validated-package",
    sha256: "c".repeat(64),
    sourcePath: "future/validated-package.json",
  }];
  const issues = validateProgramDataPreparationArtifactJson(artifact, {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  });
  assert.ok(issues.includes(
    PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify("planCoverageManifest", removedPlanCoverage!.itemId),
  ));
  assert.ok(issues.includes(
    PROGRAM_DATA_PREPARATION_MESSAGES.readEntryUnknownArtifact("codeGenerationHandoff.may_read", 0, "future-validated-package"),
  ));
});

test("typed bindings keep conventions and composite anchors out of numeric bindings", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const binding = artifact.dataBindingManifest as Record<string, unknown>;
  binding.numeric_bindings = [{
    artifactId: "authority-1",
    sha256: SHA,
    sourcePath: "inputs/authority.json",
    binding_type: "numeric_scalar",
    table_selector: "/parameters/0",
    value: "1.25e-3",
  }];
  binding.semantic_bindings = [{
    artifactId: "authority-1",
    sha256: SHA,
    sourcePath: "inputs/authority.json",
    binding_type: "convention",
    table_selector: "/conventions/0",
    value: "source-defined variable convention",
    api_instruction_to_code: "Preserve and enforce the source convention.",
  }];
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  assert.deepEqual(validateProgramDataPreparationArtifactJson(artifact, context), []);

  (binding.numeric_bindings as Array<Record<string, unknown>>)[0].value =
    "\\mu=\\mu_B=3\\mu_q";
  assert.ok(
    validateProgramDataPreparationArtifactJson(artifact, context)
      .includes(PROGRAM_DATA_PREPARATION_MESSAGES.numericScalarNotPlainNumber(0)),
  );
});

test("runtime records and obligation evidence must belong to the declared output contract", () => {
  const plan = makePlan();
  const artifact = makeValidArtifact(plan);
  const handoff = artifact.codeGenerationHandoff as Record<string, unknown>;
  handoff.output_contract = ["results/primary.json", "figures/primary.pdf"];
  const issues = validateProgramDataPreparationArtifactJson(artifact, {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  });
  assert.ok(
    issues.includes(
      PROGRAM_DATA_PREPARATION_MESSAGES.runtimeRecordPathAbsentFromOutputContract(0, "results/run_record.json"),
    ),
  );
});

// ---------------------------------------------------------------------------------------
// Engine-injected echo fields (materializeArtifactJson hook) share the validator's context.
// ---------------------------------------------------------------------------------------

test("Program Data Preparation materialization echoes identities, plan-coverage metadata, and canonical read entries", () => {
  const plan = makePlan();
  const planCoverageItems = buildProgramPlanCoverageIndex(plan).items;
  const aliasId = "program-planning-authority-alias";
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: {
      "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" },
      [aliasId]: { sha256: SHA, sourcePath: "inputs/authority.json" },
    },
    artifactAliasToCanonicalId: { [aliasId]: "authority-1" },
    planCoverageItems,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  const apiAuthored = makeValidArtifact(plan);
  const binding = apiAuthored.dataBindingManifest as Record<string, unknown>;
  binding.program_plan_id = "api-program-plan-from-another-session";
  binding.source_data_artifact_id = "api-source-contained-input-from-another-session";
  // Alias id with a stale hash and a foreign path; the API's binding text stays.
  binding.required_inputs = [{
    artifactId: aliasId,
    sha256: "f".repeat(64),
    sourcePath: "autophysicist-output/other-session/inputs/authority.json",
    binding: "Load-bearing authority for code generation as described in its role",
  }];
  const handoff = apiAuthored.codeGenerationHandoff as Record<string, unknown>;
  // A `path` key instead of sourcePath: the hook writes the portable path into the key the
  // entry already uses.
  handoff.must_read = [{ artifactId: "authority-1", sha256: "e".repeat(64), path: "wrong/path.json" }];
  // An id the current catalog does not know is left exactly as authored.
  handoff.may_read = [{ artifactId: "unknown-catalog-id", sha256: "b".repeat(64), sourcePath: "x/y.json" }];
  delete handoff.upstream_repair_route;
  const manifest = apiAuthored.planCoverageManifest as Array<Record<string, unknown>>;
  manifest[0]!.category = "expected_output";
  manifest[0]!.sourcePointer = "/wrong/pointer";
  delete manifest[1]!.category;
  delete manifest[1]!.sourcePointer;
  manifest.push({
    itemId: "pdp-plan-field-unknown-item",
    category: "plan_field",
    sourcePointer: "/unknown",
    status: "bound",
    reason: "",
    handoffRefs: ["/codeGenerationHandoff/concise_notes/0"],
  });
  const frozen = structuredClone(apiAuthored);

  const materialized = materializeProgramDataPreparationArtifactJson(apiAuthored, context);
  assert.deepEqual(materialized.issues, [], "the hook emits no defect of its own");
  assert.deepEqual(apiAuthored, frozen, "the API-authored artifact is never mutated");
  const accepted = materialized.artifactJson;
  const acceptedBinding = accepted.dataBindingManifest as Record<string, unknown>;
  assert.equal(acceptedBinding.program_plan_id, plan.id);
  assert.equal(acceptedBinding.source_data_artifact_id, "data-1");
  assert.deepEqual(acceptedBinding.required_inputs, [{
    artifactId: "authority-1",
    sha256: SHA,
    sourcePath: "inputs/authority.json",
    binding: "Load-bearing authority for code generation as described in its role",
  }]);
  const acceptedHandoff = accepted.codeGenerationHandoff as Record<string, unknown>;
  assert.deepEqual(acceptedHandoff.must_read, [{ artifactId: "authority-1", sha256: SHA, path: "inputs/authority.json" }]);
  assert.deepEqual(acceptedHandoff.may_read, frozen.codeGenerationHandoff
    ? (frozen.codeGenerationHandoff as Record<string, unknown>).may_read
    : undefined);
  assert.equal(acceptedHandoff.upstream_repair_route, "", "a ready handoff carries the empty route");
  const acceptedManifest = accepted.planCoverageManifest as Array<Record<string, unknown>>;
  assert.equal(acceptedManifest[0]!.category, planCoverageItems[0]!.category);
  assert.equal(acceptedManifest[0]!.sourcePointer, planCoverageItems[0]!.sourcePointer);
  assert.equal(acceptedManifest[1]!.category, planCoverageItems[1]!.category);
  assert.equal(acceptedManifest[1]!.sourcePointer, planCoverageItems[1]!.sourcePointer);
  assert.equal(acceptedManifest[0]!.status, "bound", "status, reason, and handoffRefs stay authored");
  assert.deepEqual(acceptedManifest.at(-1), manifest.at(-1), "an itemId the index does not define is untouched");
  assert.deepEqual(accepted.coverageManifest, frozen.coverageManifest, "coverageManifest is never prefilled");

  const issues = validateProgramDataPreparationArtifactJson(accepted, context);
  assert.deepEqual(
    [...issues].sort(),
    [
      PROGRAM_DATA_PREPARATION_MESSAGES.readEntryUnknownArtifact("codeGenerationHandoff.may_read", 0, "unknown-catalog-id"),
      PROGRAM_DATA_PREPARATION_MESSAGES.coverageUnknownId("planCoverageManifest", "itemId", "pdp-plan-field-unknown-item"),
    ].sort(),
    "only the API-authored unknown ids remain defects",
  );
  const rawIssues = validateProgramDataPreparationArtifactJson(apiAuthored, context);
  for (const expected of [
    PROGRAM_DATA_PREPARATION_MESSAGES.programPlanIdMismatch,
    PROGRAM_DATA_PREPARATION_MESSAGES.sourceDataArtifactIdMismatch,
    PROGRAM_DATA_PREPARATION_MESSAGES.readEntryTransportAlias("dataBindingManifest.required_inputs", 0, aliasId, "authority-1"),
    PROGRAM_DATA_PREPARATION_MESSAGES.readEntrySha256Mismatch("codeGenerationHandoff.must_read", 0, "authority-1", SHA),
    PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageMetadataMismatch(String(manifest[0]!.itemId), "category"),
    PROGRAM_DATA_PREPARATION_MESSAGES.upstreamRepairRouteRequired,
  ]) {
    assert.ok(rawIssues.includes(expected), `expected the raw artifact to carry: ${expected}`);
  }
});

test("Program Data Preparation materialization does not invent an upstream route for a blocked handoff", () => {
  const plan = makePlan();
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems: buildProgramPlanCoverageIndex(plan).items,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  const blocked = makeValidArtifact(plan);
  blocked.status = "blocked_needs_upstream_repair";
  blocked.blockers = [{ id: "B-1", text: "The load-bearing input is not materialized." }];
  delete (blocked.codeGenerationHandoff as Record<string, unknown>).upstream_repair_route;
  const accepted = materializeProgramDataPreparationArtifactJson(blocked, context).artifactJson;
  assert.equal(
    Object.prototype.hasOwnProperty.call(accepted.codeGenerationHandoff as Record<string, unknown>, "upstream_repair_route"),
    false,
    "the route of a blocked handoff is the API's decision",
  );
  assert.ok(
    validateProgramDataPreparationArtifactJson(accepted, context).includes(
      PROGRAM_DATA_PREPARATION_MESSAGES.upstreamRepairRouteRequired,
    ),
  );
  // Malformed containers are left alone.
  const malformed: Record<string, unknown> = {
    status: "ready_for_code_generation",
    dataBindingManifest: "not-a-record",
    planCoverageManifest: "not-an-array",
    codeGenerationHandoff: { must_read: "not-an-array" },
  };
  const frozen = structuredClone(malformed);
  const materializedMalformed = materializeProgramDataPreparationArtifactJson(malformed, context).artifactJson;
  assert.deepEqual(materializedMalformed, { ...frozen, codeGenerationHandoff: { must_read: "not-an-array", upstream_repair_route: "" } });
});

test("binding selectors beginning with / are probed against preloaded source text as mechanical defects", () => {
  const plan = makePlan();
  const planCoverageItems = buildProgramPlanCoverageIndex(plan).items;
  const sourceText = JSON.stringify({
    equations: [{ id: "EQ-1", expression_tex: "a+b" }],
    parameters: [{ symbol: "a", value: "1" }],
  });
  const baseContext = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  const context = { ...baseContext, sourceTextsById: { "authority-1": sourceText } };
  const withBinding = (rowSelector: string, artifactId = "authority-1"): Record<string, unknown> => {
    const artifact = makeValidArtifact(plan);
    (artifact.dataBindingManifest as Record<string, unknown>).formula_bindings = [{
      artifactId,
      sha256: SHA,
      sourcePath: "inputs/authority.json",
      formula_id: "EQ-1",
      row_selector: rowSelector,
      expression_tex_column: "expression_tex",
      implementation_status: "implement",
      api_instruction_to_code: "Transcribe the sum of the two parameters.",
    }];
    return artifact;
  };
  const scope = "dataBindingManifest.formula_bindings[0].row_selector";
  assert.deepEqual(validateProgramDataPreparationArtifactJson(withBinding("/equations/0"), context), []);
  // The store resolver's filter segment is accepted exactly as Program Execution staging accepts it.
  assert.deepEqual(validateProgramDataPreparationArtifactJson(withBinding("/equations[id=EQ-1]"), context), []);
  // A descriptive selector is not a pointer and is not probed.
  assert.deepEqual(validateProgramDataPreparationArtifactJson(withBinding("row for EQ-1"), context), []);
  assert.deepEqual(
    validateProgramDataPreparationArtifactJson(withBinding("/missing/equations"), context),
    [PROGRAM_DATA_PREPARATION_MESSAGES.bindingSelectorDoesNotResolve(scope, "/missing/equations", "authority-1")],
  );
  // Not preloaded: not probed by the validator (the post-acceptance guard keeps it); a null
  // sentinel records a genuine read failure.
  assert.deepEqual(validateProgramDataPreparationArtifactJson(withBinding("/equations/0"), { ...baseContext, sourceTextsById: {} }), []);
  assert.deepEqual(
    validateProgramDataPreparationArtifactJson(withBinding("/equations/0"), { ...baseContext, sourceTextsById: { "authority-1": null } }),
    [PROGRAM_DATA_PREPARATION_MESSAGES.bindingSelectorSourceUnreadable(scope, "/equations/0", "authority-1")],
  );
  // Without preloaded texts the probe is skipped (backward compatible).
  assert.deepEqual(validateProgramDataPreparationArtifactJson(withBinding("/missing/equations"), baseContext), []);
  // An unknown artifactId is reported once, by the read-entry validator; the probe stays silent for it.
  const unknownIssues = validateProgramDataPreparationArtifactJson(withBinding("/equations/0", "authority-x"), context);
  assert.ok(unknownIssues.includes(
    PROGRAM_DATA_PREPARATION_MESSAGES.readEntryUnknownArtifact("dataBindingManifest.formula_bindings", 0, "authority-x"),
  ));
  assert.equal(unknownIssues.filter((issue) => issue.includes("/equations/0")).length, 0);
  assert.deepEqual(
    validateBindingSelectorProbes({
      numeric_bindings: [{ artifactId: "authority-1", value_selector: "/parameters/0/value", binding_type: "numeric_scalar" }],
      semantic_bindings: [{ artifactId: "authority-1", selector: "/parameters/9", binding_type: "convention" }],
    }, context),
    [PROGRAM_DATA_PREPARATION_MESSAGES.bindingSelectorDoesNotResolve("dataBindingManifest.semantic_bindings[0].selector", "/parameters/9", "authority-1")],
  );
});

test("plan coverage items may share one grouped concise_notes entry that lists their exact itemIds", () => {
  const plan = makePlan();
  const planCoverageItems = buildProgramPlanCoverageIndex(plan).items;
  assert.ok(planCoverageItems.length >= 3);
  const context = {
    currentCallArtifactIds: ["authority-1"],
    artifactsById: { "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" } },
    planCoverageItems,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  const groupedArtifact = (): Record<string, unknown> => {
    const artifact = makeValidArtifact(plan);
    (artifact.codeGenerationHandoff as Record<string, unknown>).concise_notes = [{
      itemIds: planCoverageItems.map((item) => item.itemId),
      binding: "One shared downstream interpretation for every listed plan item.",
    }];
    for (const entry of artifact.planCoverageManifest as Array<Record<string, unknown>>) {
      entry.handoffRefs = ["/codeGenerationHandoff/concise_notes/0"];
    }
    return artifact;
  };
  assert.deepEqual(validateProgramDataPreparationArtifactJson(groupedArtifact(), context), []);

  const deeper = groupedArtifact();
  (deeper.planCoverageManifest as Array<Record<string, unknown>>)[1].handoffRefs = ["/codeGenerationHandoff/concise_notes/0/itemIds/1"];
  assert.deepEqual(validateProgramDataPreparationArtifactJson(deeper, context), []);

  // Dropping one id from the grouped note breaks exactly that item; the exact-id rule is intact.
  const dropped = groupedArtifact();
  const droppedId = planCoverageItems[0].itemId;
  const note = (dropped.codeGenerationHandoff as Record<string, Array<Record<string, unknown>>>).concise_notes[0];
  note.itemIds = planCoverageItems.slice(1).map((item) => item.itemId);
  assert.deepEqual(
    validateProgramDataPreparationArtifactJson(dropped, context),
    [PROGRAM_DATA_PREPARATION_MESSAGES.planCoverageHandoffRefDoesNotCarryId(droppedId, "/codeGenerationHandoff/concise_notes/0")],
  );
});

test("coverageManifest classifies a head-window entry under the Artifact Store id of its complete body", () => {
  const plan = makePlan();
  const planCoverageItems = buildProgramPlanCoverageIndex(plan).items;
  const windowId = "prepared-acquired-text-1-aaaaaaaaaaaa";
  const storeId = "prepared-acquired-text-1-bbbbbbbbbbbb";
  const context = {
    currentCallArtifactIds: ["authority-1", windowId],
    artifactsById: {
      "authority-1": { sha256: SHA, sourcePath: "inputs/authority.json" },
      [windowId]: { sha256: "c".repeat(64) },
      [storeId]: { sha256: "d".repeat(64), sourcePath: "raw/text_representations/one.txt" },
    },
    artifactAliasToCanonicalId: { [windowId]: storeId },
    planCoverageItems,
    repairIssueIds: [],
    requiredMaterializationDataNeedIds: [],
    programPlanId: plan.id,
    sourceDataArtifactId: "data-1",
  };
  const classifiesStore = makeValidArtifact(plan);
  classifiesStore.coverageManifest = [
    { artifactId: "authority-1", status: "read", reason: "Load-bearing authority." },
    { artifactId: storeId, status: "considered", reason: "Complete body behind the head window." },
  ];
  assert.deepEqual(validateProgramDataPreparationArtifactJson(classifiesStore, context), []);

  const classifiesWindow = makeValidArtifact(plan);
  classifiesWindow.coverageManifest = [
    { artifactId: "authority-1", status: "read", reason: "Load-bearing authority." },
    { artifactId: windowId, status: "considered", reason: "The window entry itself." },
  ];
  const issues = validateProgramDataPreparationArtifactJson(classifiesWindow, context);
  assert.ok(issues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.coverageTransportAlias("coverageManifest", "artifactId", windowId, storeId)));
  assert.ok(issues.includes(PROGRAM_DATA_PREPARATION_MESSAGES.doesNotClassify("coverageManifest", storeId)));
});
