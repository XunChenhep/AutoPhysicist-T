import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DATA_AUTO_ACQUISITION_STAGE_LABEL,
  DATA_CONTRACT_STAGE_LABEL,
  DATA_INTAKE_VALIDATION_STAGE_LABEL,
  DATA_NEED_CHECK_STAGE_LABEL,
  MANUSCRIPT_REVIEW_STAGE_LABEL,
  OrchestratorService,
  REJECTED_ARTIFACT_JSON_SCHEMA_VERSION,
  RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,
  RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
  WORKFLOW_DUAL_ARTIFACT_RULE,
  WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS,
  applyDataIntakeValidationIdentityDefaults,
  buildDataIntakeRevalidationContext,
  buildDataIntakeValidationArtifactJsonValidationId,
  collectDataIntakeCandidateArtifactIssues,
  deriveExpectedLoadBearingUsabilityStatus,
  materializeDataIntakeValidationArtifactJson,
  resolveWorkflowRejectedArtifactJsonPath,
} from "../src/services/orchestrator.js";
import { WorkflowArtifactContractError } from "../src/services/manualReviewContract.js";
import { parseWorkflowArtifactMarkers } from "../src/services/workflowPromptInput.js";
import type {
  ModelConfig,
  ResearchDataNeedCheckArtifact,
  ResearchSession,
  ResearchWorkflowState,
} from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const recordedAcceptedDataIntakeJson = path.join(
  repoRoot,
  "research-workspace",
  "autophysicist-output",
  "ea990a7f-3422-4c82-9e0c-f3060ce21f67",
  "call-inputs",
  "2026-08-31T02-22-42-536Z-data-intake-validation-dual-artifact-binding-d2c52bec",
  "accepted-artifact-json.json",
);

const PARTITION_DEFECT =
  "Data-Need IDs missing from accepted/unresolved partition: D1 (accepted and accepted_with_limitations decisions go in acceptedDataNeedIds; deferred_optional and unresolved decisions go in unresolvedDataNeedIds)";
const INITIAL_AUTHORITY_DEFECT =
  "initial Data Intake Validation must use authorityChangeImpact=not_applicable when the field is supplied";
const STATUS_DEFECT =
  "Data Intake Validation must contain status as ready_for_declared_scope, ready_with_documented_limitations, needs_api_data_revision, or blocked_missing_required_data.";

// ---------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------

function workflowFixture(overrides: Partial<ResearchWorkflowState> = {}): ResearchWorkflowState {
  return {
    stage: "data_intake_validation",
    ideas: [],
    plans: [],
    derivations: [],
    dataArtifacts: [],
    programPlans: [],
    programs: [],
    papers: [],
    literatureReferences: [],
    literatureCitationPlan: [],
    literatureSurveyRound: 0,
    ...overrides,
  } as ResearchWorkflowState;
}

function dataNeedCheckFixture(
  inputs: Array<{ id: string; role?: "load_bearing" | "supporting" | "optional" }>,
): ResearchDataNeedCheckArtifact {
  return {
    id: "data-need-selected-idea",
    createdAt: "2026-09-01T00:00:00.000Z",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Candidate",
    overallStatus: "ready_for_derivation_plan",
    summary: "Fixture.",
    inputs: inputs.map((input) => ({
      id: input.id,
      label: input.id,
      purpose: "Fixture input.",
      requiredForClaimIds: [],
      requiredEvidenceIds: [],
      ...(input.role ? { role: input.role } : {}),
      expectedFields: [],
      sourceCandidates: [],
      status: "available",
      extractionRoute: "",
    })),
    availableEvidenceIds: [],
    downstreamGeneratedEvidenceIds: [],
    blockers: [],
    userDataTemplate: [],
    recommendedNextStage: "Data Intake Validation",
    repairRoutes: [],
  } as unknown as ResearchDataNeedCheckArtifact;
}

function initialWorkflow(
  inputs: Array<{ id: string; role?: "load_bearing" | "supporting" | "optional" }>,
): ResearchWorkflowState {
  return workflowFixture({ dataNeedCheck: dataNeedCheckFixture(inputs) });
}

function materializedProbe(): Record<string, unknown> {
  return {
    status: "materialized",
    readerOrTool: "fixture reader",
    readerVersionOrDependency: "1.0",
    objectLocatorOrSchema: "table:values",
    representativeQuantity: "one contracted quantity",
    observedShapeOrType: "float64[12]",
    unitsOrNormalization: "dimensionless",
    evidenceArtifact: "data-intake-validation/probes/d1.json",
    evidenceSha256: "a".repeat(64),
    reason: "",
    issues: [],
  };
}

function validDataIntake(): Record<string, unknown> {
  return {
    id: "data-intake-selected-idea",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Candidate",
    status: "ready_for_declared_scope",
    summary: "Every contracted input is accepted for the declared scope.",
    inputFiles: [],
    rowCount: 0,
    verifiedRowCount: 0,
    correctedRowCount: 0,
    unresolvedRowCount: 0,
    missingRequiredFieldCount: 0,
    optionalMissingCount: 0,
    externalSourceCount: 0,
    acceptedEvidence: ["E1"],
    acceptedDataNeedIds: ["D1"],
    unresolvedDataNeedIds: ["D2"],
    validationRecords: [
      {
        dataNeedId: "D1",
        role: "load_bearing",
        decision: "accepted",
        inspectedArtifacts: ["payload.csv"],
        acceptedEvidenceIds: ["E1"],
        provenanceChecks: ["checked"],
        schemaUnitsNormalizationChecks: ["checked"],
        uncertaintyChecks: ["checked"],
        acceptedUse: "Feed the contracted quantity into the derivation.",
        materializationRequired: true,
        usabilityProbe: materializedProbe(),
        issues: [],
      },
      {
        dataNeedId: "D2",
        role: "optional",
        decision: "deferred_optional",
        inspectedArtifacts: [],
        acceptedEvidenceIds: [],
        provenanceChecks: [],
        schemaUnitsNormalizationChecks: [],
        uncertaintyChecks: [],
        acceptedUse: "",
        materializationRequired: false,
        usabilityProbe: {
          status: "not_required",
          readerOrTool: "",
          readerVersionOrDependency: "",
          objectLocatorOrSchema: "",
          representativeQuantity: "",
          observedShapeOrType: "",
          unitsOrNormalization: "",
          evidenceArtifact: "",
          evidenceSha256: "",
          reason: "No decoding is needed for a deferred optional input.",
          issues: [],
        },
        issues: [],
      },
    ],
    declaredScopeReady: true,
    loadBearingInputsReady: true,
    loadBearingUsabilityStatus: "demonstrated",
    authorityChangeImpact: "not_applicable",
    recommendedResumeStage: "derivation_plan",
    reacquisitionRequests: [],
    supportingOrOptionalGaps: ["D2 is deferred."],
    issues: [],
    repairRoute: "",
    nextStageRecommendation: "Derivation Plan",
  };
}

const fixtureInputs = [
  { id: "D1", role: "load_bearing" as const },
  { id: "D2", role: "optional" as const },
];

// ---------------------------------------------------------------------------------------
// Archived relay replay (skipped when the recorded live pairs are not in this checkout).
// ---------------------------------------------------------------------------------------

function readArchivedRelayPair(
  t: TestContext,
  id: string,
): { prompt: string; artifactJson: Record<string, unknown> } | undefined {
  const requestPath = path.join(relayArchive, `req-${id}.json`);
  const responsePath = path.join(relayArchive, `resp-${id}.txt`);
  if (!fs.existsSync(requestPath) || !fs.existsSync(responsePath)) {
    t.skip("recorded live relay pair is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    prompt?: string;
    request?: { messages?: Array<{ content: string }> };
  };
  const prompt =
    typeof request.prompt === "string" && request.prompt
      ? request.prompt
      : request.request?.messages?.map((message) => message.content).join("\n") ?? "";
  const response = JSON.parse(fs.readFileSync(responsePath, "utf8")) as { artifactJson?: unknown };
  const artifactJson = response.artifactJson;
  assert.ok(
    artifactJson && typeof artifactJson === "object" && !Array.isArray(artifactJson),
    "the recorded response carries an artifactJson object",
  );
  return { prompt, artifactJson: artifactJson as Record<string, unknown> };
}

/**
 * Rebuilds the workflow position of a recorded Data Intake Validation call from the prompt
 * itself: the Data-Need ids/roles come from the attached continuity projection and the
 * revalidation flags from the printed mechanical context, which the rebuilt workflow must
 * reproduce exactly.
 */
function workflowFromRecordedPrompt(prompt: string): ResearchWorkflowState {
  const projectionMarker = parseWorkflowArtifactMarkers(prompt).find((entry) =>
    entry.label.startsWith("Data-Need Check continuity projection"),
  );
  assert.ok(projectionMarker, "the recorded prompt attaches the Data-Need Check continuity projection");
  const projection = JSON.parse(projectionMarker.content) as {
    inputs: Array<{ id: string; role?: "load_bearing" | "supporting" | "optional" }>;
  };
  const contextHeading =
    "Mechanical revalidation context (identity and workflow position only; the API decides scientific impact):";
  const headingIndex = prompt.indexOf(contextHeading);
  assert.ok(headingIndex > 0, "the recorded prompt prints the mechanical revalidation context");
  const jsonStart = prompt.indexOf("{", headingIndex);
  const jsonEnd = prompt.indexOf("\n}", jsonStart) + 2;
  const recordedContext = JSON.parse(prompt.slice(jsonStart, jsonEnd)) as ReturnType<
    typeof buildDataIntakeRevalidationContext
  >;
  const workflow = initialWorkflow(projection.inputs.map((input) => ({ id: input.id, role: input.role })));
  assert.deepEqual(
    buildDataIntakeRevalidationContext(workflow),
    recordedContext,
    "the rebuilt workflow reproduces the recorded revalidation position",
  );
  return workflow;
}

test("replay: the accepted Data Intake Validation response passes the shared collector and the hook binds the same status", (t) => {
  const pair = readArchivedRelayPair(t, "1787774247873");
  if (!pair) return;
  const workflow = workflowFromRecordedPrompt(pair.prompt);
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(pair.artifactJson, workflow), []);
  const materialized = materializeDataIntakeValidationArtifactJson(pair.artifactJson);
  assert.deepEqual(materialized.issues, []);
  assert.equal(materialized.artifactJson?.loadBearingUsabilityStatus, pair.artifactJson.loadBearingUsabilityStatus);
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(materialized.artifactJson!, workflow), []);
});

test("replay: the recorded partition defect is reported identically by the transport closure and the manual apply path", async (t) => {
  const pair = readArchivedRelayPair(t, "1787774247457");
  if (!pair) return;
  const workflow = workflowFromRecordedPrompt(pair.prompt);
  const closureIssues = collectDataIntakeCandidateArtifactIssues(pair.artifactJson, workflow, {
    id: "data-intake-recorded",
    createdAt: "2026-08-27T00:00:00.000Z",
  });
  assert.deepEqual(closureIssues, [PARTITION_DEFECT]);
  // The manual channel rejects with the identical list (same collector, same inputs).
  await assertManualApplyRejectsWith(workflow, pair.artifactJson, closureIssues);
  // The hook does not mask the defect: the recorded status already equals the formula.
  const materialized = materializeDataIntakeValidationArtifactJson(pair.artifactJson);
  assert.equal(materialized.artifactJson?.loadBearingUsabilityStatus, "not_required");
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(materialized.artifactJson!, workflow), [PARTITION_DEFECT]);
});

test("replay: the recorded accepted JSON with a revalidation-shaped authorityChangeImpact at the initial position yields exactly that defect", async (t) => {
  if (!fs.existsSync(recordedAcceptedDataIntakeJson)) {
    t.skip("the recorded accepted Data Intake Validation JSON is not present in this checkout");
    return;
  }
  const envelope = JSON.parse(fs.readFileSync(recordedAcceptedDataIntakeJson, "utf8")) as {
    artifactJson: Record<string, unknown>;
  };
  const artifactJson = envelope.artifactJson;
  const records = artifactJson.validationRecords as Array<{ dataNeedId: string; role: "load_bearing" }>;
  const workflow = initialWorkflow(records.map((record) => ({ id: record.dataNeedId, role: record.role })));
  const closureIssues = collectDataIntakeCandidateArtifactIssues(artifactJson, workflow);
  assert.deepEqual(closureIssues, [INITIAL_AUTHORITY_DEFECT]);
  await assertManualApplyRejectsWith(workflow, artifactJson, closureIssues);
  // The hook keeps the authored status because it already equals the formula over the records.
  const materialized = materializeDataIntakeValidationArtifactJson(artifactJson);
  assert.equal(materialized.artifactJson?.loadBearingUsabilityStatus, "demonstrated");
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(materialized.artifactJson!, workflow), [INITIAL_AUTHORITY_DEFECT]);
  // The same artifact at a revalidation position (a downstream consumer exists) is defect-free.
  const revalidation = workflowFixture({
    dataNeedCheck: workflow.dataNeedCheck,
    plans: [{ id: "plan-1" }] as unknown as ResearchWorkflowState["plans"],
  });
  assert.equal(buildDataIntakeRevalidationContext(revalidation).downstreamDataConsumersExist, true);
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(artifactJson, revalidation), []);
});

// ---------------------------------------------------------------------------------------
// Manual apply path: the same collector, surfaced verbatim.
// ---------------------------------------------------------------------------------------

function manualService(root: string): OrchestratorService {
  const storage = {
    loadSettings: async () => ({ workspacePath: root }),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  return new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
}

async function assertManualApplyRejectsWith(
  workflow: ResearchWorkflowState,
  artifactJson: Record<string, unknown>,
  expectedIssues: string[],
): Promise<void> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-data-intake-manual-"));
  try {
    const session = {
      id: "data-intake-manual-session",
      workspacePath: root,
      workflow: structuredClone(workflow),
      messages: [],
      documents: [],
    } as unknown as ResearchSession;
    await assert.rejects(
      manualService(root).applyManualDataIntakeValidation(session, {
        artifact: structuredClone(artifactJson),
        pdfLatex: "\\documentclass{article}\\begin{document}Data Intake Validation.\\end{document}",
      }),
      (error: unknown) =>
        error instanceof Error &&
        error.message === `Manual Data Intake Validation cannot be routed safely: ${expectedIssues.join("; ")}.`,
    );
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------
// Collector, formula, hook, identity.
// ---------------------------------------------------------------------------------------

test("the shared collector accepts a complete artifact and turns the normalizer's rejection into one issue", () => {
  const workflow = initialWorkflow(fixtureInputs);
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(validDataIntake(), workflow), []);

  const missingCount = validDataIntake();
  delete missingCount.rowCount;
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(missingCount, workflow), [
    "Data Intake Validation must contain API-authored numeric field rowCount.",
  ]);

  const missingRecords = validDataIntake();
  delete missingRecords.validationRecords;
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(missingRecords, workflow), [
    "Data Intake Validation must contain API-authored validationRecords with one record per Data-Need ID.",
  ]);

  const badStatus = validDataIntake();
  badStatus.status = "ready";
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(badStatus, workflow), [STATUS_DEFECT]);

  // Structure defects are collected together, deduplicated, after normalization.
  const partitionAndUsability = validDataIntake();
  partitionAndUsability.unresolvedDataNeedIds = [];
  partitionAndUsability.loadBearingUsabilityStatus = "not_required";
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(partitionAndUsability, workflow), [
    "Data-Need IDs missing from accepted/unresolved partition: D2 (accepted and accepted_with_limitations decisions go in acceptedDataNeedIds; deferred_optional and unresolved decisions go in unresolvedDataNeedIds)",
    "loadBearingUsabilityStatus must be demonstrated for the supplied validationRecords",
  ]);

  // Revalidation structure rides the same list.
  const revalidationArtifact = validDataIntake();
  revalidationArtifact.authorityChangeImpact = "transport_only";
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(revalidationArtifact, workflow), [
    INITIAL_AUTHORITY_DEFECT,
  ]);
});

test("identity defaults fill only the fields the API left empty", () => {
  const authored = { ...validDataIntake(), createdAt: "" };
  const candidate = applyDataIntakeValidationIdentityDefaults(authored, {
    id: "data-intake-engine",
    createdAt: "2026-09-03T00:00:00.000Z",
    selectedIdeaId: "engine-idea",
    selectedIdeaTitle: "Engine title",
  });
  assert.equal(candidate.id, "data-intake-selected-idea");
  assert.equal(candidate.createdAt, "2026-09-03T00:00:00.000Z");
  assert.equal(candidate.selectedIdeaId, "idea-1");
  assert.equal(candidate.selectedIdeaTitle, "Candidate");
  assert.equal(authored.createdAt, "", "the input is not mutated");
  const untouched = applyDataIntakeValidationIdentityDefaults({ status: "x" });
  assert.deepEqual(untouched, { status: "x" });
});

test("deriveExpectedLoadBearingUsabilityStatus follows the routing formula", () => {
  const record = (
    role: "load_bearing" | "supporting",
    materializationRequired: boolean,
    status: "materialized" | "not_required" | "blocked",
  ) => ({ role, materializationRequired, usabilityProbe: { status } }) as never;
  assert.equal(deriveExpectedLoadBearingUsabilityStatus([]), "not_required");
  assert.equal(deriveExpectedLoadBearingUsabilityStatus([record("supporting", true, "blocked")]), "not_required");
  assert.equal(deriveExpectedLoadBearingUsabilityStatus([record("load_bearing", false, "not_required")]), "not_required");
  assert.equal(deriveExpectedLoadBearingUsabilityStatus([record("load_bearing", true, "materialized")]), "demonstrated");
  assert.equal(
    deriveExpectedLoadBearingUsabilityStatus([
      record("load_bearing", true, "materialized"),
      record("load_bearing", false, "not_required"),
    ]),
    "demonstrated",
  );
  assert.equal(deriveExpectedLoadBearingUsabilityStatus([record("load_bearing", true, "not_required")]), "blocked");
  assert.equal(deriveExpectedLoadBearingUsabilityStatus([record("load_bearing", false, "blocked")]), "blocked");
});

test("the materialization hook binds loadBearingUsabilityStatus from the records and touches nothing else", () => {
  const workflow = initialWorkflow(fixtureInputs);

  const missing = validDataIntake();
  delete missing.loadBearingUsabilityStatus;
  const bound = materializeDataIntakeValidationArtifactJson(missing);
  assert.deepEqual(bound.issues, []);
  assert.equal(bound.artifactJson?.loadBearingUsabilityStatus, "demonstrated");
  assert.deepEqual({ ...bound.artifactJson, loadBearingUsabilityStatus: undefined }, { ...missing, loadBearingUsabilityStatus: undefined });
  assert.equal(missing.loadBearingUsabilityStatus, undefined, "the input is not mutated");
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(bound.artifactJson!, workflow), []);

  const contradictory = validDataIntake();
  contradictory.loadBearingUsabilityStatus = "blocked";
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(contradictory, workflow), [
    "loadBearingUsabilityStatus must be demonstrated for the supplied validationRecords",
    "ready status cannot carry blocked load-bearing usability",
  ]);
  const rebound = materializeDataIntakeValidationArtifactJson(contradictory);
  assert.equal(rebound.artifactJson?.loadBearingUsabilityStatus, "demonstrated");
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(rebound.artifactJson!, workflow), []);

  // A genuinely blocked load-bearing probe stays a routing defect for a ready status.
  const blocked = validDataIntake();
  (blocked.validationRecords as Array<Record<string, unknown>>)[0]!.usabilityProbe = {
    ...materializedProbe(),
    status: "blocked",
    reason: "reader missing",
  };
  const blockedBound = materializeDataIntakeValidationArtifactJson(blocked);
  assert.equal(blockedBound.artifactJson?.loadBearingUsabilityStatus, "blocked");
  assert.deepEqual(collectDataIntakeCandidateArtifactIssues(blockedBound.artifactJson!, workflow), [
    "D1 cannot be accepted while its usabilityProbe is blocked",
    "ready status cannot carry blocked load-bearing usability",
  ]);

  // Records that cannot be normalized: the hook stands aside and the collector reports.
  const unnormalizable = validDataIntake();
  delete unnormalizable.validationRecords;
  assert.deepEqual(materializeDataIntakeValidationArtifactJson(unnormalizable), { issues: [] });
  const invalidStatus = validDataIntake();
  invalidStatus.status = "ready";
  assert.deepEqual(materializeDataIntakeValidationArtifactJson(invalidStatus), { issues: [] });
});

test("the Data Intake Validation contract identity binds Data-Need ids/roles and the revalidation position", () => {
  const workflow = initialWorkflow(fixtureInputs);
  const identity = buildDataIntakeValidationArtifactJsonValidationId(workflow);
  assert.match(identity, /^data-intake-validation-v1-[0-9a-f]{64}$/);
  assert.equal(buildDataIntakeValidationArtifactJsonValidationId(initialWorkflow(fixtureInputs)), identity);
  assert.notEqual(
    buildDataIntakeValidationArtifactJsonValidationId(
      initialWorkflow([{ id: "D1", role: "supporting" }, { id: "D2", role: "optional" }]),
    ),
    identity,
    "a role change is a different contract",
  );
  assert.notEqual(
    buildDataIntakeValidationArtifactJsonValidationId(initialWorkflow([{ id: "D1", role: "load_bearing" }])),
    identity,
    "an id change is a different contract",
  );
  assert.notEqual(
    buildDataIntakeValidationArtifactJsonValidationId(
      workflowFixture({
        dataNeedCheck: workflow.dataNeedCheck,
        plans: [{ id: "plan-1" }] as unknown as ResearchWorkflowState["plans"],
      }),
    ),
    identity,
    "a revalidation position is a different contract",
  );
  const unrelated = initialWorkflow(fixtureInputs);
  unrelated.activeResearchTargetSummary = "unrelated";
  assert.equal(buildDataIntakeValidationArtifactJsonValidationId(unrelated), identity);
});

test("the four data stages join the operator-retry repair label table after the Research Contract stages", () => {
  assert.deepEqual(
    [...WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS],
    [
      RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
      RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,
      DATA_NEED_CHECK_STAGE_LABEL,
      DATA_CONTRACT_STAGE_LABEL,
      DATA_AUTO_ACQUISITION_STAGE_LABEL,
      DATA_INTAKE_VALIDATION_STAGE_LABEL,
      // Manuscript Review joins the table after the data stages (its identity binds the
      // tex/bib/plan SHA-256s, so a changed input leaves the sidecar inert).
      MANUSCRIPT_REVIEW_STAGE_LABEL,
    ],
  );
  assert.equal(DATA_INTAKE_VALIDATION_STAGE_LABEL, "Data Intake Validation");
  assert.equal(MANUSCRIPT_REVIEW_STAGE_LABEL, "Manuscript Review");
});

// ---------------------------------------------------------------------------------------
// Split transport against a mocked provider: the closure and the post-call gate agree; a
// defect is repaired exactly once; the hook binds the status; a failed repair leaves a
// sidecar that an operator retry arms and resolves under the same contract identity.
// ---------------------------------------------------------------------------------------

function transportModel(id: string): ModelConfig {
  return {
    id,
    label: `Test ${id}`,
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
    contextWindowTokens: 64_000,
    maxOutputTokens: 8_000,
  };
}

interface ProviderTrace {
  phase1: string[];
  repairs: string[];
  latex: string[];
}

function installProvider(script: {
  phase1(): Record<string, unknown>;
  repair(): Record<string, unknown>;
}): { trace: ProviderTrace; restore: () => void } {
  const trace: ProviderTrace = { phase1: [], repairs: [], latex: [] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.ok(url.includes("/chat/completions"), `unexpected provider URL ${url}`);
    const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
    const prompt = (body.messages ?? []).map((message) => String(message.content ?? "")).join("\n");
    let content: string;
    if (prompt.includes("OUTPUT PHASE 2 OF 2")) {
      trace.latex.push(prompt);
      content = "\\documentclass{article}\\begin{document}Report.\\end{document}";
    } else if (prompt.includes("OUTPUT PHASE 1 API ARTIFACT COMPLETENESS REPAIR.")) {
      trace.repairs.push(prompt);
      content = JSON.stringify({ artifactJson: script.repair() });
    } else if (prompt.includes("OUTPUT PHASE 1 OF 2")) {
      trace.phase1.push(prompt);
      content = JSON.stringify({ artifactJson: script.phase1() });
    } else {
      assert.fail(`unexpected provider prompt: ${prompt.slice(0, 200)}`);
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  return {
    trace,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

async function withTransportRoot(t: TestContext, run: (root: string) => Promise<void>): Promise<void> {
  const savedLocalReportLatexSwitch = process.env.AP_LOCAL_REPORT_LATEX;
  process.env.AP_LOCAL_REPORT_LATEX = "0";
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-data-intake-transport-"));
  try {
    await run(root);
  } finally {
    if (savedLocalReportLatexSwitch === undefined) {
      delete process.env.AP_LOCAL_REPORT_LATEX;
    } else {
      process.env.AP_LOCAL_REPORT_LATEX = savedLocalReportLatexSwitch;
    }
    await fs.promises.rm(root, { recursive: true, force: true });
    t.diagnostic("transport root removed");
  }
}

interface TransportInternals {
  generateApiBackHalfArtifactPayload(
    model: ModelConfig,
    stageLabel: string,
    prompt: string,
    signal?: AbortSignal,
    minOutputTokens?: number,
    session?: ResearchSession,
    completionOptions?: Record<string, unknown>,
  ): Promise<{ artifactJson: Record<string, unknown>; pdfLatex: string }>;
  armWorkflowStageRetryRepairContexts(session: ResearchSession): Promise<void>;
  resolveWorkflowStageRetryRepairContext(
    session: ResearchSession,
    stageLabel: string,
    expectedArtifactJsonValidationId: string,
  ): Promise<
    | { stageLabel: string; retryMode: string; issues: string[]; apiAuthoredArtifactJson: Record<string, unknown> }
    | undefined
  >;
}

function transportInternals(root: string): TransportInternals {
  return manualService(root) as unknown as TransportInternals;
}

const TRANSPORT_SESSION_ID = "data-intake-in-transport-session";

function transportPrompt(): string {
  return [
    "Validate the returned data inputs for the transport regression.",
    WORKFLOW_DUAL_ARTIFACT_RULE,
    "Return strict JSON only.",
  ].join("\n");
}

function dataIntakeTransportOptions(root: string, workflow: ResearchWorkflowState): Record<string, unknown> {
  const identityDefaults = { id: "data-intake-idea-1", createdAt: "2026-09-03T00:00:00.000Z" };
  return {
    skipArtifactAccess: true,
    sessionId: TRANSPORT_SESSION_ID,
    workspacePath: root,
    artifactJsonValidationId: buildDataIntakeValidationArtifactJsonValidationId(workflow),
    materializeArtifactJson: materializeDataIntakeValidationArtifactJson,
    validateArtifactJson: (artifactJson: Record<string, unknown>) =>
      collectDataIntakeCandidateArtifactIssues(artifactJson, workflow, identityDefaults),
  };
}

test("transport: a Phase 1 artifact without loadBearingUsabilityStatus is bound by the hook and accepted with zero repairs", async (t) => {
  await withTransportRoot(t, async (root) => {
    const workflow = initialWorkflow(fixtureInputs);
    const authored = validDataIntake();
    delete authored.loadBearingUsabilityStatus;
    const provider = installProvider({ phase1: () => authored, repair: () => validDataIntake() });
    try {
      const payload = await transportInternals(root).generateApiBackHalfArtifactPayload(
        transportModel("chair-a"),
        DATA_INTAKE_VALIDATION_STAGE_LABEL,
        transportPrompt(),
        undefined,
        16_000,
        undefined,
        dataIntakeTransportOptions(root, workflow),
      );
      assert.equal(provider.trace.phase1.length, 1);
      assert.equal(provider.trace.repairs.length, 0, "the engine-bound field needs no repair round");
      assert.equal(provider.trace.latex.length, 1);
      assert.equal(payload.artifactJson.loadBearingUsabilityStatus, "demonstrated");
      // Post-call gate: the same collector on the returned artifact.
      assert.deepEqual(collectDataIntakeCandidateArtifactIssues(payload.artifactJson, workflow), []);
      assert.match(provider.trace.latex[0]!, /"loadBearingUsabilityStatus": "demonstrated"/);
    } finally {
      provider.restore();
    }
  });
});

test("transport: a partition defect is repaired exactly once against the closure's own list, then bound", async (t) => {
  await withTransportRoot(t, async (root) => {
    const workflow = initialWorkflow([{ id: "D1", role: "supporting" }]);
    const defective = validDataIntake();
    defective.acceptedDataNeedIds = [];
    defective.unresolvedDataNeedIds = [];
    defective.acceptedEvidence = [];
    defective.loadBearingUsabilityStatus = "not_required";
    defective.validationRecords = [
      {
        ...(validDataIntake().validationRecords as Array<Record<string, unknown>>)[1]!,
        dataNeedId: "D1",
        role: "supporting",
      },
    ];
    const repaired = { ...defective, unresolvedDataNeedIds: ["D1"] };
    const closureIssues = collectDataIntakeCandidateArtifactIssues(defective, workflow);
    assert.deepEqual(closureIssues, [PARTITION_DEFECT]);
    const provider = installProvider({ phase1: () => defective, repair: () => repaired });
    try {
      const payload = await transportInternals(root).generateApiBackHalfArtifactPayload(
        transportModel("chair-a"),
        DATA_INTAKE_VALIDATION_STAGE_LABEL,
        transportPrompt(),
        undefined,
        16_000,
        undefined,
        dataIntakeTransportOptions(root, workflow),
      );
      assert.equal(provider.trace.phase1.length, 1);
      assert.equal(provider.trace.repairs.length, 1);
      assert.equal(provider.trace.latex.length, 1);
      for (const issue of closureIssues) {
        assert.ok(provider.trace.repairs[0]!.includes(`- ${issue}`), "the repair carries the closure's defect verbatim");
      }
      assert.deepEqual(payload.artifactJson.unresolvedDataNeedIds, ["D1"]);
      assert.deepEqual(collectDataIntakeCandidateArtifactIssues(payload.artifactJson, workflow), []);
      assert.equal(
        fs.existsSync(path.join(root, "autophysicist-output", TRANSPORT_SESSION_ID, "call-inputs", "rejected-artifacts")),
        false,
        "an accepted stage leaves no rejected-artifact sidecar",
      );
    } finally {
      provider.restore();
    }
  });
});

test("transport: a repair that stays defective is a contract error with no LaTeX phase, and its sidecar is armed and resolved by an operator retry under the same identity", async (t) => {
  await withTransportRoot(t, async (root) => {
    const workflow = initialWorkflow(fixtureInputs);
    const defective = validDataIntake();
    defective.unresolvedDataNeedIds = [];
    const expectedIssue =
      "Data-Need IDs missing from accepted/unresolved partition: D2 (accepted and accepted_with_limitations decisions go in acceptedDataNeedIds; deferred_optional and unresolved decisions go in unresolvedDataNeedIds)";
    const provider = installProvider({ phase1: () => defective, repair: () => defective });
    const identity = buildDataIntakeValidationArtifactJsonValidationId(workflow);
    try {
      await assert.rejects(
        transportInternals(root).generateApiBackHalfArtifactPayload(
          transportModel("chair-a"),
          DATA_INTAKE_VALIDATION_STAGE_LABEL,
          transportPrompt(),
          undefined,
          16_000,
          undefined,
          dataIntakeTransportOptions(root, workflow),
        ),
        (error: unknown) =>
          error instanceof WorkflowArtifactContractError &&
          /Data Intake Validation remained mechanically incomplete after one API repair/.test(error.message) &&
          error.message.includes(expectedIssue),
      );
      assert.equal(provider.trace.phase1.length, 1);
      assert.equal(provider.trace.repairs.length, 1);
      assert.equal(provider.trace.latex.length, 0, "no LaTeX phase is spent on a rejected artifact");
    } finally {
      provider.restore();
    }
    const sidecarPath = resolveWorkflowRejectedArtifactJsonPath(DATA_INTAKE_VALIDATION_STAGE_LABEL, {
      sessionId: TRANSPORT_SESSION_ID,
      workspacePath: root,
    });
    assert.ok(fs.existsSync(sidecarPath), "the rejected artifact sidecar was written for the stage");
    const sidecar = JSON.parse(await fs.promises.readFile(sidecarPath, "utf8")) as Record<string, unknown>;
    assert.equal(sidecar.stage, DATA_INTAKE_VALIDATION_STAGE_LABEL);
    assert.equal(sidecar.artifactJsonValidationId, identity);
    assert.deepEqual(sidecar.issues, [expectedIssue]);
    assert.deepEqual(sidecar.apiAuthoredArtifactJson, defective);
    assert.equal(
      (sidecar.acceptedCandidateArtifactJson as Record<string, unknown>).loadBearingUsabilityStatus,
      "demonstrated",
      "the validated candidate carries the engine-bound status",
    );

    // Operator retry: the data stage label is armed and the sidecar resolves under the same identity.
    const session = {
      id: TRANSPORT_SESSION_ID,
      workspacePath: root,
      workflow: structuredClone(workflow),
      messages: [],
      documents: [],
    } as unknown as ResearchSession;
    const internals = transportInternals(root);
    await internals.armWorkflowStageRetryRepairContexts(session);
    assert.deepEqual(
      (session.workflow.stageRetryRepairContexts ?? []).map((entry) => [entry.stageLabel, entry.retryMode]),
      [[DATA_INTAKE_VALIDATION_STAGE_LABEL, "repair_from_previous"]],
    );
    const resolved = await internals.resolveWorkflowStageRetryRepairContext(
      session,
      DATA_INTAKE_VALIDATION_STAGE_LABEL,
      identity,
    );
    assert.ok(resolved, "the sidecar is offered back under the identical contract identity");
    assert.deepEqual(resolved.issues, [expectedIssue]);
    assert.deepEqual(resolved.apiAuthoredArtifactJson, defective);
    const changedPosition = workflowFixture({
      dataNeedCheck: workflow.dataNeedCheck,
      plans: [{ id: "plan-1" }] as unknown as ResearchWorkflowState["plans"],
    });
    assert.equal(
      await internals.resolveWorkflowStageRetryRepairContext(
        session,
        DATA_INTAKE_VALIDATION_STAGE_LABEL,
        buildDataIntakeValidationArtifactJsonValidationId(changedPosition),
      ),
      undefined,
      "a changed contract identity leaves the sidecar inert",
    );
  });
});

// ---------------------------------------------------------------------------------------
// Operator chat path: the stage's Needs Retry message recommends `continue`; both `continue`
// (the fresh-start branch with no accepted artifact) and every rerun synonym must arm the
// kept sidecar before the generation run starts, exactly as retryWorkflowStage does.
// ---------------------------------------------------------------------------------------

test("chat path: `continue` and `rerun` at the Data Intake Validation checkpoint arm the kept sidecar before the stage starts", async (t) => {
  await withTransportRoot(t, async (root) => {
    const workflow = initialWorkflow(fixtureInputs);
    const identity = buildDataIntakeValidationArtifactJsonValidationId(workflow);
    const sessionId = "data-intake-chat-retry-session";
    const recordedAt = "2026-09-01T00:00:00.000Z";
    const session = {
      schemaVersion: "autophysicist-research-session-v1",
      id: sessionId,
      title: "Data Intake Validation chat retry",
      createdAt: recordedAt,
      updatedAt: recordedAt,
      workspacePath: root,
      autoResearchEnabled: false,
      externalDataAcquisitionEnabled: false,
      workflow: {
        ...structuredClone(workflow),
        topicPrompt: "",
        topicSummary: "",
        documentSummary: "",
        topicNotes: [],
        literatureSurveyNotes: [],
        ideaLedger: [],
        topIdeaIds: [],
        rejectedIdeaIds: [],
        topPlanIds: [],
        messages: [],
      },
      authors: [],
      documents: [],
      messages: [],
      pendingWrites: [],
      pendingCommands: [],
      isolatedRuns: [],
      activity: [],
      workflowRevision: 1,
    } as unknown as ResearchSession;
    const defective = validDataIntake();
    defective.unresolvedDataNeedIds = [];
    const keptIssue =
      "Data-Need IDs missing from accepted/unresolved partition: D2 (accepted and accepted_with_limitations decisions go in acceptedDataNeedIds; deferred_optional and unresolved decisions go in unresolvedDataNeedIds)";
    const sidecarPath = resolveWorkflowRejectedArtifactJsonPath(DATA_INTAKE_VALIDATION_STAGE_LABEL, {
      sessionId,
      workspacePath: root,
    });
    await fs.promises.mkdir(path.dirname(sidecarPath), { recursive: true });
    await fs.promises.writeFile(
      sidecarPath,
      JSON.stringify({
        schemaVersion: REJECTED_ARTIFACT_JSON_SCHEMA_VERSION,
        stage: DATA_INTAKE_VALIDATION_STAGE_LABEL,
        artifactJsonValidationId: identity,
        rejectedAt: recordedAt,
        issues: [keptIssue],
        apiAuthoredArtifactJson: defective,
      }),
      "utf8",
    );

    const storage = {
      loadSettings: async () => ({ workspacePath: root }),
      saveSession: async (candidate: ResearchSession) => candidate,
      appendMessage() {},
      appendActivity() {},
      logMessageActivity() {},
      retitleFromFirstUserMessage() {},
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
    const startedKinds: string[] = [];
    Object.assign(service as unknown as Record<string, unknown>, {
      recoverKnownWorkflowArtifactPaths: async () => false,
      startBackgroundWorkflowGenerationRun: async (candidate: ResearchSession, _models: unknown, kind: string) => {
        startedKinds.push(kind);
        return candidate;
      },
    });
    const internals = service as unknown as TransportInternals;
    const models = [transportModel("chair-a")];
    const armedMarkers = (): Array<[string, string]> =>
      (session.workflow.stageRetryRepairContexts ?? []).map((entry) => [entry.stageLabel, entry.retryMode]);

    // `continue` with no accepted artifact: the action the Needs Retry message recommends.
    await service.advanceResearchWorkflow(session, models, "continue", "chair-a");
    assert.deepEqual(startedKinds, ["data_intake_validation"], "`continue` starts the stage");
    assert.deepEqual(armedMarkers(), [[DATA_INTAKE_VALIDATION_STAGE_LABEL, "repair_from_previous"]]);
    const resolvedAfterContinue = await internals.resolveWorkflowStageRetryRepairContext(
      session,
      DATA_INTAKE_VALIDATION_STAGE_LABEL,
      identity,
    );
    assert.ok(resolvedAfterContinue, "the sidecar is offered back under the identical contract identity");
    assert.deepEqual(resolvedAfterContinue.issues, [keptIssue]);
    assert.deepEqual(resolvedAfterContinue.apiAuthoredArtifactJson, defective);

    // Every rerun synonym reaches the operator dispatcher's fallback and arms the same way.
    session.workflow.stageRetryRepairContexts = undefined;
    await service.advanceResearchWorkflow(session, models, "rerun", "chair-a");
    assert.deepEqual(startedKinds, ["data_intake_validation", "data_intake_validation"], "`rerun` starts the stage");
    assert.deepEqual(armedMarkers(), [[DATA_INTAKE_VALIDATION_STAGE_LABEL, "repair_from_previous"]]);
    assert.ok(
      await internals.resolveWorkflowStageRetryRepairContext(session, DATA_INTAKE_VALIDATION_STAGE_LABEL, identity),
      "the rerun-armed marker resolves under the identical contract identity",
    );

    // No sidecar, no marker: a fresh `continue` authors fresh.
    await fs.promises.rm(sidecarPath, { force: true });
    await service.advanceResearchWorkflow(session, models, "continue", "chair-a");
    assert.deepEqual(startedKinds, ["data_intake_validation", "data_intake_validation", "data_intake_validation"]);
    assert.equal(session.workflow.stageRetryRepairContexts, undefined, "no sidecar, no marker");
  });
});
