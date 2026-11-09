import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildApiAuthoredClaimReconciliationArtifact,
  buildApiAuthoredComputationReviewArtifact,
  buildApiAuthoredEvidenceLedgerArtifact,
  buildComputationReviewArtifactJsonValidationId,
  buildTheoryDerivationAddendumForbiddenTermTable,
  CLAIM_RECONCILIATION_ARTIFACT_JSON_VALIDATION_ID,
  collectClaimReconciliationArtifactIssues,
  collectComputationReviewArtifactIssues,
  collectEvidenceLedgerArtifactIssues,
  EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,
  findReusableAcceptedDualArtifactJson,
  isReusableAcceptedDualArtifactJsonEnvelope,
  OrchestratorService,
  THEORY_DERIVATION_ADDENDUM_ARTIFACT_JSON_VALIDATION_ID,
  THEORY_DERIVATION_ADDENDUM_BODY_METADATA_PATTERNS,
  validateTheoryDerivationAddendumArtifactJson,
  WORKFLOW_DUAL_ARTIFACT_RULE,
} from "../src/services/orchestrator.js";
import { WorkflowArtifactContractError } from "../src/services/manualReviewContract.js";
import {
  buildDerivationExecutionArtifactJsonValidationId,
  buildDerivationPlanCoverageKeyPairs,
  collectDerivationExecutionArtifactIssues,
  collectSourceFormulaLedgerEntryIds,
  validateDerivationExecutionArtifactJson,
} from "../src/services/derivationExecutionContract.js";
import { parseWorkflowArtifactMarkers } from "../src/services/workflowPromptInput.js";
import type { ModelConfig, ResearchSession } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");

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

test("replay: the accepted Derivation Execution response passes the in-transport collector", (t) => {
  const pair = readArchivedRelayPair(t, "1787774247912");
  if (!pair) return;
  const marker = "Canonical selected-plan coverage index:";
  const start = pair.prompt.indexOf(marker);
  const end = pair.prompt.indexOf("\nUser feedback notes:", start);
  assert.ok(start > 0 && end > start, "the recorded prompt carries the coverage index");
  const coverageIndex = JSON.parse(
    pair.prompt.slice(start + marker.length, end).trim(),
  ) as Array<{ planStepId: string; planStepText: string }>;
  const ledgerMarker = parseWorkflowArtifactMarkers(pair.prompt).find(
    (entry) => entry.label === "Source Formula Ledger JSON",
  );
  assert.ok(ledgerMarker, "the recorded prompt attaches the Source Formula Ledger");
  const expectedSourceLedgerEntryIds = collectSourceFormulaLedgerEntryIds(ledgerMarker.content);
  assert.ok(expectedSourceLedgerEntryIds.length > 0);
  const issues = collectDerivationExecutionArtifactIssues(pair.artifactJson, {
    expectedSourceLedgerEntryIds,
    expectedPlanStepIds: coverageIndex.map((entry) => entry.planStepId),
    minimumPlanCoverageEntries: coverageIndex.length,
  });
  assert.deepEqual(issues, []);
  // The mechanical key pairs the prompt now prints are derived from the same index.
  assert.deepEqual(
    buildDerivationPlanCoverageKeyPairs(coverageIndex).map((pair) => pair.derivationFlowIndex),
    coverageIndex.map((_entry, index) => index + 1),
  );
});

test("replay: the accepted Theory Derivation Addendum response passes the in-transport validator", (t) => {
  const pair = readArchivedRelayPair(t, "1787774247927");
  if (!pair) return;
  assert.deepEqual(validateTheoryDerivationAddendumArtifactJson(pair.artifactJson), []);
});

test("replay: the accepted Computation Review response passes the in-transport collector", (t) => {
  const pair = readArchivedRelayPair(t, "1787774248027");
  if (!pair) return;
  let expectedRepairIssues: Array<{ id: string; text: string }> = [];
  if (!pair.prompt.includes("No prior Computation Review repair packet is active")) {
    const shapeMarker = "Required JSON shape:";
    const shapeStart = pair.prompt.indexOf(shapeMarker);
    const shapeEnd = pair.prompt.indexOf("\nWorkflow identity and continuity metadata", shapeStart);
    const schema = JSON.parse(pair.prompt.slice(shapeStart + shapeMarker.length, shapeEnd).trim()) as {
      artifactJson: { repairLineageAudit: Array<{ issueId: string; priorIssue: string }> };
    };
    expectedRepairIssues = schema.artifactJson.repairLineageAudit.map((entry) => ({
      id: entry.issueId,
      text: entry.priorIssue,
    }));
  }
  assert.deepEqual(collectComputationReviewArtifactIssues(pair.artifactJson, { expectedRepairIssues }), []);
});

test("replay: the accepted Evidence Synthesis inventory response passes the in-transport collector", (t) => {
  const pair = readArchivedRelayPair(t, "1787774248040");
  if (!pair) return;
  assert.deepEqual(collectEvidenceLedgerArtifactIssues(pair.artifactJson), []);
});

test("replay: the accepted Evidence Synthesis claim-decision response passes the in-transport collector", (t) => {
  const pair = readArchivedRelayPair(t, "1787774248053");
  if (!pair) return;
  assert.deepEqual(collectClaimReconciliationArtifactIssues(pair.artifactJson), []);
});

// ---------------------------------------------------------------------------------------
// Derivation Execution collector: every defect collected, same wording as the gate.
// ---------------------------------------------------------------------------------------

function validDerivationExecution(): Record<string, unknown> {
  return {
    stage: "derivation_execution",
    serializationStatus: "complete",
    title: "Complete derivation",
    summary: "Summary",
    derivation: "Connected derivation prose.",
    equations: ["x=y"],
    symbolTable: ["x: quantity"],
    dataRequirements: [],
    computationTargets: ["Evaluate the observable."],
    checks: ["Check the stated limit."],
    revisionNote: "",
    equationConventionLock: ["Lock the source convention."],
    algebraAudit: ["Substitute and verify the limiting case."],
    coverageManifest: [
      { planStepId: "D-1", status: "covered", evidence: ["Equation chain"], unresolvedReason: "" },
      { planStepId: "D-2", status: "unresolved", evidence: [], unresolvedReason: "Needs the data stage." },
    ],
    sourceDependencyClosure: [
      {
        sourceEntryId: "eq-1",
        dependencyRole: "load_bearing",
        reason: "Required by the selected calculation.",
        sourceLocator: "source.tex:10",
        downstreamUses: ["D-1"],
      },
      {
        sourceEntryId: "row-1",
        dependencyRole: "not_applicable",
        reason: "Outside the selected calculation.",
        sourceLocator: "source.tex:12",
        downstreamUses: [],
      },
    ],
    sourceRegressionManifest: [
      {
        targetId: "R-1",
        quantityOrBehavior: "Printed source checkpoint",
        sourceLocator: "source.tex:20",
        referenceType: "numeric",
        referenceValueOrBehavior: "1.0",
        acceptanceCriterion: "Compare at source-reported precision.",
        status: "required",
      },
    ],
    continuationItems: [],
  };
}

const derivationOptions = {
  expectedSourceLedgerEntryIds: ["eq-1", "row-1"],
  expectedPlanStepIds: ["D-1", "D-2"],
  minimumPlanCoverageEntries: 2,
};

test("Derivation Execution collector accepts a complete artifact and reports every defect at once", () => {
  assert.deepEqual(collectDerivationExecutionArtifactIssues(validDerivationExecution(), derivationOptions), []);

  const defective = validDerivationExecution();
  delete defective.algebraAudit;
  defective.serializationStatus = "partial";
  (defective.coverageManifest as Array<Record<string, unknown>>).push({
    planStepId: "D-1",
    status: "covered",
    evidence: ["Duplicate"],
    unresolvedReason: "",
  });
  (defective.sourceDependencyClosure as Array<Record<string, unknown>>)[0].dependencyRole = "central";
  (defective.sourceDependencyClosure as Array<Record<string, unknown>>).splice(1, 1);
  (defective.sourceRegressionManifest as Array<Record<string, unknown>>)[0].status = "maybe";
  const issues = collectDerivationExecutionArtifactIssues(defective, derivationOptions);
  assert.deepEqual(issues, [
    "Derivation Execution artifactJson is incomplete: missing algebraAudit.",
    "Derivation Execution artifactJson has invalid serializationStatus partial.",
    "Derivation Execution coverageManifest contains duplicate planStepId D-1.",
    "Derivation Execution sourceDependencyClosure entry eq-1 has invalid dependencyRole central.",
    "Derivation Execution sourceDependencyClosure omitted Source Formula Ledger entries: row-1.",
    "Derivation Execution sourceRegressionManifest entry R-1 has invalid status maybe.",
  ]);
  // The post-call gate throws the same list joined, so the two can never disagree.
  assert.throws(
    () => validateDerivationExecutionArtifactJson(defective, derivationOptions),
    (error: unknown) => error instanceof Error && error.message === issues.join(" "),
  );
});

test("Derivation Execution collector names entry paths and skips field checks for missing keys", () => {
  const artifact = validDerivationExecution();
  (artifact.coverageManifest as unknown[])[1] = { status: "covered", evidence: [] };
  (artifact.sourceDependencyClosure as unknown[]).push("not an object");
  const issues = collectDerivationExecutionArtifactIssues(artifact, derivationOptions);
  assert.deepEqual(issues, [
    "Derivation Execution coverageManifest[1] must contain a non-empty string field planStepId.",
    "Derivation Execution coverageManifest[1] must contain a non-empty array field evidence.",
    "Derivation Execution coverageManifest[1] must contain a string field unresolvedReason.",
    "Derivation Execution coverageManifest omitted selected-plan step IDs: D-2.",
    "Derivation Execution sourceDependencyClosure entries must be objects.",
  ]);
  const missingOnly = validDerivationExecution();
  delete missingOnly.equations;
  assert.deepEqual(collectDerivationExecutionArtifactIssues(missingOnly, derivationOptions), [
    "Derivation Execution artifactJson is incomplete: missing equations.",
  ]);
  assert.deepEqual(collectDerivationExecutionArtifactIssues("not a record"), [
    "Derivation Execution must return a complete API-authored artifactJson object.",
  ]);
});

test("Derivation Execution contract identity binds the plan, coverage ids, and ledger ids", () => {
  const base = { planId: "plan-1", planStepIds: ["D-1", "D-2"], ledgerEntryIds: ["eq-1", "row-1"] };
  const identity = buildDerivationExecutionArtifactJsonValidationId(base);
  assert.match(identity, /^derivation-execution-v1-[0-9a-f]{16}$/);
  assert.equal(buildDerivationExecutionArtifactJsonValidationId({ ...base }), identity);
  assert.notEqual(buildDerivationExecutionArtifactJsonValidationId({ ...base, planId: "plan-2" }), identity);
  assert.notEqual(
    buildDerivationExecutionArtifactJsonValidationId({ ...base, ledgerEntryIds: ["eq-1"] }),
    identity,
  );
  assert.notEqual(
    buildDerivationExecutionArtifactJsonValidationId({ ...base, planStepIds: ["D-2", "D-1"] }),
    identity,
  );
});

// ---------------------------------------------------------------------------------------
// Theory Derivation Addendum: prompt table generated from the validator's constant.
// ---------------------------------------------------------------------------------------

test("Theory Derivation Addendum forbidden-term table is generated from the validator patterns", () => {
  const table = buildTheoryDerivationAddendumForbiddenTermTable();
  assert.equal(table.length, THEORY_DERIVATION_ADDENDUM_BODY_METADATA_PATTERNS.length);
  for (const { label, pattern, terms } of THEORY_DERIVATION_ADDENDUM_BODY_METADATA_PATTERNS) {
    assert.ok(terms.length > 0, `${label} lists at least one term`);
    for (const term of terms) {
      assert.match(term, pattern, `${label}: the listed term "${term}" is matched by its own pattern`);
    }
    assert.ok(table.includes(`${label}: ${terms.join(", ")}`));
  }
  assert.equal(THEORY_DERIVATION_ADDENDUM_ARTIFACT_JSON_VALIDATION_ID, "theory-derivation-addendum-v1");
});

// ---------------------------------------------------------------------------------------
// Computation Review collector: exact wording equals the post-call builder's throw.
// ---------------------------------------------------------------------------------------

function validComputationReview(): Record<string, unknown> {
  return {
    status: "passed",
    summary: "The executed package supports the contracted claims within the stated scope.",
    checkedOutputs: ["results/summary.json"],
    missingOutputs: [],
    passedChecks: ["consistency check"],
    failedChecks: [],
    supplementalComputations: [],
    allowedEvidence: ["results/summary.json"],
    forbiddenClaims: [],
    manuscriptUse: ["Report the computed quantity with its uncertainty."],
    contractCriteriaAudit: [
      {
        criterionId: "C1",
        criterion: "Contracted criterion text",
        status: "met",
        evidence: ["results/summary.json"],
        consequence: "The central claim is supported.",
      },
    ],
    repairLineageAudit: [],
    centralClaimStatus: "preserved",
    minimumPublishableProjectStatus: "met",
    implementationValidityStatus: "validated",
    negativeResultStatus: "not_applicable",
    scopeChangeRequired: false,
    blockingFailure: false,
    repairRoute: "evidence_synthesis",
    journalLevelStatus: "journal_ready",
    journalLevelIssues: [],
    requiredJournalActions: [],
    journalLevelChecks: ["contribution visibility"],
    artifactReadiness: "ready_for_evidence_ledger",
    projectPublicationReadiness: "pending_evidence",
    nextStageRecommendation: "Proceed to Evidence Synthesis.",
  };
}

const repairIssue = { id: "R1", text: "Prior issue text" };

function computationReviewSession(withPacket: boolean): ResearchSession {
  return {
    id: "computation-review-collector-session",
    workflow: withPacket
      ? { activeRepairPacket: { sourceGateId: "computation_review", issues: [repairIssue] } }
      : {},
  } as unknown as ResearchSession;
}

function builderThrows(run: () => unknown, expected: string): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, expected);
    return true;
  });
}

test("Computation Review collector mirrors the builder's mechanical rejections word for word", () => {
  const idea = { id: "idea-1", title: "Idea" } as never;
  const program = { id: "program-1", title: "Program" } as never;
  assert.deepEqual(collectComputationReviewArtifactIssues(validComputationReview()), []);
  assert.doesNotThrow(() =>
    buildApiAuthoredComputationReviewArtifact(computationReviewSession(false), idea, program, validComputationReview()),
  );

  const cases: Array<{
    name: string;
    mutate: (artifact: Record<string, unknown>) => void;
    expected: string;
    withPacket?: boolean;
    exact?: boolean;
  }> = [
    {
      name: "status enum",
      mutate: (artifact) => { artifact.status = "maybe"; },
      expected: "Computation Review status must be explicitly authored by the API as one of: passed, needs_repair.",
      exact: true,
    },
    {
      name: "contractCriteriaAudit missing",
      mutate: (artifact) => { delete artifact.contractCriteriaAudit; },
      expected: "Computation Review JSON must contain an API-authored contractCriteriaAudit array.",
      exact: true,
    },
    {
      name: "contractCriteriaAudit entry object",
      mutate: (artifact) => { (artifact.contractCriteriaAudit as unknown[])[0] = "text"; },
      expected: "Computation Review contractCriteriaAudit[0] must be an object.",
      exact: true,
    },
    {
      name: "contractCriteriaAudit criterion",
      mutate: (artifact) => { (artifact.contractCriteriaAudit as Array<Record<string, unknown>>)[0].criterion = ""; },
      expected:
        'Computation Review contractCriteriaAudit[0] must contain criterion and consequence; expected shape {"criterionId": "C1", "criterion": "contracted criterion text", "status": "met | partially_met | not_met", "evidence": ["output file"], "consequence": "what this verdict means for the manuscript"}.',
      exact: true,
    },
    {
      name: "contractCriteriaAudit status enum",
      mutate: (artifact) => { (artifact.contractCriteriaAudit as Array<Record<string, unknown>>)[0].status = "maybe"; },
      expected:
        "Computation Review contractCriteriaAudit[0].status must be explicitly authored by the API as one of: met, partially_met, not_met, not_applicable.",
      exact: true,
    },
    {
      name: "repairLineageAudit missing with an active packet",
      mutate: (artifact) => { delete artifact.repairLineageAudit; },
      expected:
        "Computation Review JSON must contain repairLineageAudit for every issue in the active Computation Review repair packet.",
      withPacket: true,
    },
    {
      name: "repairLineageAudit unknown issue",
      mutate: (artifact) => {
        artifact.repairLineageAudit = [
          { issueId: "R2", priorIssue: "x", disposition: "resolved", currentEvidence: ["e"], consequence: "y" },
        ];
      },
      expected: "Computation Review repairLineageAudit contains unknown repair issue R2.",
      withPacket: true,
    },
    {
      name: "repairLineageAudit prior text",
      mutate: (artifact) => {
        artifact.repairLineageAudit = [
          { issueId: "R1", priorIssue: "changed", disposition: "resolved", currentEvidence: ["e"], consequence: "y" },
        ];
      },
      expected: "Computation Review repairLineageAudit must preserve the exact prior issue text for R1.",
      withPacket: true,
      exact: true,
    },
    {
      name: "repairLineageAudit disposition enum",
      mutate: (artifact) => {
        artifact.repairLineageAudit = [
          { issueId: "R1", priorIssue: repairIssue.text, disposition: "maybe", currentEvidence: ["e"], consequence: "y" },
        ];
      },
      expected:
        "Computation Review repairLineageAudit[0].disposition must be explicitly authored by the API as one of: resolved, still_open, not_applicable.",
      withPacket: true,
      exact: true,
    },
    {
      name: "repairLineageAudit evidence",
      mutate: (artifact) => {
        artifact.repairLineageAudit = [
          { issueId: "R1", priorIssue: repairIssue.text, disposition: "resolved", currentEvidence: [], consequence: "y" },
        ];
      },
      expected: "Computation Review repairLineageAudit[0] requires current execution evidence for resolved.",
      withPacket: true,
      exact: true,
    },
    {
      name: "repairLineageAudit coverage",
      mutate: (artifact) => {
        const entry = { issueId: "R1", priorIssue: repairIssue.text, disposition: "resolved", currentEvidence: ["e"], consequence: "y" };
        artifact.repairLineageAudit = [entry, { ...entry }];
      },
      expected: "Computation Review repairLineageAudit must classify every active repair issue exactly once. Missing: none.",
      withPacket: true,
      exact: true,
    },
    {
      name: "repairRoute enum",
      mutate: (artifact) => { artifact.repairRoute = "somewhere"; },
      expected:
        "Computation Review repairRoute must be explicitly authored by the API as one of: evidence_synthesis, evidence_ledger, idea_generation, research_target_contract, data_need_check, data_intake_validation, derivation_plan, calculation_need_check, programming_plan, code_generation, program_execution.",
      exact: true,
    },
    {
      name: "booleans",
      mutate: (artifact) => { artifact.scopeChangeRequired = "no"; },
      expected: "Computation Review JSON must contain explicit API-authored scopeChangeRequired and blockingFailure booleans.",
      exact: true,
    },
    {
      name: "passed route",
      mutate: (artifact) => { artifact.repairRoute = "derivation_plan"; },
      expected: "A passing Computation Review must route to Evidence Synthesis.",
      exact: true,
    },
    {
      name: "needs_repair route",
      mutate: (artifact) => { artifact.status = "needs_repair"; },
      expected: "A needs_repair Computation Review must name an upstream repairRoute.",
      exact: true,
    },
    {
      name: "retargeting consistency",
      mutate: (artifact) => { artifact.minimumPublishableProjectStatus = "not_met_requires_retargeting"; },
      expected:
        "A Computation Review that requires retargeting must set scopeChangeRequired=true and route to Idea Generation or Research Contract.",
      exact: true,
    },
    {
      name: "negative-result consistency",
      mutate: (artifact) => {
        artifact.implementationValidityStatus = "unresolved";
        artifact.negativeResultStatus = "scientifically_interpretable";
      },
      expected:
        "A Computation Review cannot call a negative result scientifically interpretable while implementation validity is unresolved or failed.",
      exact: true,
    },
    {
      name: "blocking failure with passed",
      mutate: (artifact) => { artifact.blockingFailure = true; },
      expected: "A Computation Review with blockingFailure=true cannot use status=passed.",
      exact: true,
    },
    {
      name: "journalLevelStatus",
      mutate: (artifact) => { artifact.journalLevelStatus = ""; },
      expected: "Computation Review JSON must contain an explicit API-authored journalLevelStatus.",
      exact: true,
    },
    {
      name: "summary",
      mutate: (artifact) => { artifact.summary = ""; },
      expected: "Computation Review JSON must contain API-authored summary and nextStageRecommendation fields.",
      exact: true,
    },
  ];
  for (const testCase of cases) {
    const artifact = validComputationReview();
    testCase.mutate(artifact);
    const issues = collectComputationReviewArtifactIssues(artifact, {
      expectedRepairIssues: testCase.withPacket ? [repairIssue] : [],
    });
    assert.ok(issues.includes(testCase.expected), `${testCase.name}: ${JSON.stringify(issues)}`);
    if (testCase.exact) {
      assert.deepEqual(issues, [testCase.expected], testCase.name);
    }
    builderThrows(
      () =>
        buildApiAuthoredComputationReviewArtifact(
          computationReviewSession(Boolean(testCase.withPacket)),
          idea,
          program,
          artifact,
        ),
      testCase.expected,
    );
  }
  assert.match(buildComputationReviewArtifactJsonValidationId([]), /^computation-review-v1-[0-9a-f]{16}$/);
  assert.notEqual(
    buildComputationReviewArtifactJsonValidationId([repairIssue]),
    buildComputationReviewArtifactJsonValidationId([]),
  );
  assert.equal(
    buildComputationReviewArtifactJsonValidationId([repairIssue]),
    buildComputationReviewArtifactJsonValidationId([{ ...repairIssue }]),
  );
});

// ---------------------------------------------------------------------------------------
// Evidence Synthesis collectors: exact wording equals the post-call builders' throws.
// ---------------------------------------------------------------------------------------

function validEvidenceLedger(): Record<string, unknown> {
  return {
    status: "ready_for_claim_reconciliation",
    summary: "Inventory summary.",
    entries: [
      {
        id: "E1",
        kind: "program",
        title: "Computed result table",
        status: "accepted",
        evidencePath: "results/summary.json",
        supportsClaims: ["C1"],
        limitations: [],
        manuscriptUse: "Report the value.",
      },
    ],
    allowedClaims: ["C1"],
    prohibitedClaims: [],
    unresolvedGaps: [],
    nextStageRecommendation: "Complete claim decisions.",
  };
}

test("Evidence Synthesis inventory collector mirrors the builder and accepts the kind aliases", () => {
  const session = { id: "evidence-collector-session", workflow: {} } as unknown as ResearchSession;
  const idea = { id: "idea-1", title: "Idea" } as never;
  assert.deepEqual(collectEvidenceLedgerArtifactIssues(validEvidenceLedger()), []);

  const aliased = validEvidenceLedger();
  (aliased.entries as Array<Record<string, unknown>>)[0].kind = "literature";
  assert.deepEqual(collectEvidenceLedgerArtifactIssues(aliased), []);
  assert.equal(buildApiAuthoredEvidenceLedgerArtifact(session, idea, aliased).entries[0]?.kind, "source");

  const routed = validEvidenceLedger();
  routed.status = "needs_repair";
  routed.repairRoute = "research_contract";
  assert.deepEqual(collectEvidenceLedgerArtifactIssues(routed), []);
  assert.equal(buildApiAuthoredEvidenceLedgerArtifact(session, idea, routed).repairRoute, "research_target_contract");

  const empty = validEvidenceLedger();
  empty.entries = [];
  assert.deepEqual(collectEvidenceLedgerArtifactIssues(empty), [
    "Evidence Synthesis inventory JSON must contain a non-empty API-authored entries array.",
  ]);

  const cases: Array<{ name: string; mutate: (artifact: Record<string, unknown>) => void; expected: string }> = [
    {
      name: "kind enum",
      mutate: (artifact) => { (artifact.entries as Array<Record<string, unknown>>)[0].kind = "guess"; },
      expected:
        "Evidence Synthesis inventory entries[0].kind must be explicitly authored by the API as one of: source, data, derivation, program, review.",
    },
    {
      name: "entry status enum",
      mutate: (artifact) => { (artifact.entries as Array<Record<string, unknown>>)[0].status = "maybe"; },
      expected:
        "Evidence Synthesis inventory entries[0].status must be explicitly authored by the API as one of: accepted, limited, blocked.",
    },
    {
      name: "title",
      mutate: (artifact) => { (artifact.entries as Array<Record<string, unknown>>)[0].title = ""; },
      expected: "Evidence Synthesis inventory entries[0].title must be authored by the API.",
    },
    {
      name: "status enum",
      mutate: (artifact) => { artifact.status = "done"; },
      expected:
        "Evidence Synthesis inventory status must be explicitly authored by the API as one of: ready_for_claim_reconciliation, needs_repair.",
    },
    {
      name: "repairRoute enum",
      mutate: (artifact) => { artifact.status = "needs_repair"; artifact.repairRoute = "somewhere"; },
      expected:
        "Evidence Synthesis inventory repairRoute must be explicitly authored by the API as one of: claim_evidence_contract, research_target_contract, data_need_check, derivation_plan, computation_review.",
    },
    {
      name: "summary",
      mutate: (artifact) => { artifact.summary = ""; },
      expected: "Evidence Synthesis inventory JSON must contain API-authored summary and nextStageRecommendation fields.",
    },
    {
      name: "needs_repair route",
      mutate: (artifact) => { artifact.status = "needs_repair"; },
      expected: "Evidence Synthesis inventory status=needs_repair requires an explicit API-authored repairRoute.",
    },
  ];
  for (const testCase of cases) {
    const artifact = validEvidenceLedger();
    testCase.mutate(artifact);
    assert.deepEqual(collectEvidenceLedgerArtifactIssues(artifact), [testCase.expected], testCase.name);
    builderThrows(() => buildApiAuthoredEvidenceLedgerArtifact(session, idea, artifact), testCase.expected);
  }
  assert.equal(EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID, "evidence-synthesis-inventory-v1");
});

function validClaimDecisions(): Record<string, unknown> {
  return {
    status: "ready_for_manuscript_draft",
    summary: "Claim decisions.",
    decisions: [
      {
        id: "RC1",
        sourceClaim: "C1",
        decision: "keep",
        reconciledClaim: "C1 as stated",
        evidenceIds: ["E1"],
        objectCoverage: ["quantity -> results/summary.json"],
        rationale: "Accepted evidence backs it.",
        manuscriptUse: "State as the central claim.",
      },
    ],
    manuscriptClaimSet: ["C1 as stated"],
    centralClaim: "C1 as stated",
    centralClaimOutcome: "supported",
    contractAlignmentStatus: "aligned",
    centralClaimStatus: "preserved",
    minimumPublishableProjectStatus: "met",
    citationCoverageStatus: "covered",
    implementationValidityStatus: "validated",
    scopeChangeRequired: false,
    repairRoute: "manuscript_draft",
    keyNumbersToReport: ["quantity = 1.0 +/- 0.1"],
    figureClaimMap: ["figure.pdf -> C1"],
    finalScopeNoveltyAssessment: [],
    limitationsToState: [],
    removedOrForbiddenClaims: [],
    unresolvedGaps: [],
    nextStageRecommendation: "Proceed to Manuscript Draft.",
  };
}

test("Evidence Synthesis claim-decision collector mirrors the builder and its readiness conjunction", () => {
  const session = { id: "claim-collector-session", workflow: {} } as unknown as ResearchSession;
  const idea = { id: "idea-1", title: "Idea" } as never;
  assert.deepEqual(collectClaimReconciliationArtifactIssues(validClaimDecisions()), []);
  assert.doesNotThrow(() => buildApiAuthoredClaimReconciliationArtifact(session, idea, validClaimDecisions()));

  // An honestly reported not-met / inconclusive outcome is a legal artifact, not a defect.
  const honest = validClaimDecisions();
  honest.status = "needs_repair";
  honest.minimumPublishableProjectStatus = "not_met_repairable";
  honest.centralClaimOutcome = "inconclusive";
  honest.repairRoute = "research_contract";
  assert.deepEqual(collectClaimReconciliationArtifactIssues(honest), []);
  assert.equal(buildApiAuthoredClaimReconciliationArtifact(session, idea, honest).repairRoute, "research_target_contract");

  const empty = validClaimDecisions();
  empty.decisions = [];
  assert.deepEqual(collectClaimReconciliationArtifactIssues(empty), [
    "Evidence Synthesis claim-decision JSON must contain a non-empty API-authored decisions array.",
  ]);
  const claimless = validClaimDecisions();
  claimless.manuscriptClaimSet = [];
  assert.deepEqual(collectClaimReconciliationArtifactIssues(claimless), [
    "Evidence Synthesis claim-decision JSON must contain a non-empty API-authored manuscriptClaimSet (or articleClaims) array.",
  ]);

  const readinessMessage =
    "Manuscript-ready Evidence Synthesis claim decisions must remain contract-aligned, meet the Minimum Publishable Project, preserve a viable central claim, have validated implementation evidence, and use repairRoute=manuscript_draft.";
  const cases: Array<{ name: string; mutate: (artifact: Record<string, unknown>) => void; expected: string }> = [
    {
      name: "decision enum",
      mutate: (artifact) => { (artifact.decisions as Array<Record<string, unknown>>)[0].decision = "maybe"; },
      expected:
        "Evidence Synthesis claim decisions[0].decision must be explicitly authored by the API as one of: keep, downgrade, delete, defer.",
    },
    {
      name: "sourceClaim",
      mutate: (artifact) => { (artifact.decisions as Array<Record<string, unknown>>)[0].sourceClaim = ""; },
      expected: "Evidence Synthesis claim decisions[0] must contain API-authored sourceClaim and rationale fields.",
    },
    {
      name: "status enum",
      mutate: (artifact) => { artifact.status = "ready"; },
      expected:
        "Evidence Synthesis claim-decision status must be explicitly authored by the API as one of: ready_for_manuscript_draft, needs_repair.",
    },
    {
      name: "readiness: retargeting",
      mutate: (artifact) => { artifact.contractAlignmentStatus = "requires_retargeting"; },
      expected: readinessMessage,
    },
    {
      name: "readiness: minimum project",
      mutate: (artifact) => { artifact.minimumPublishableProjectStatus = "not_met_repairable"; },
      expected: readinessMessage,
    },
    {
      name: "readiness: route",
      mutate: (artifact) => { artifact.repairRoute = "computation_review"; },
      expected: readinessMessage,
    },
    {
      name: "scopeChangeRequired boolean",
      mutate: (artifact) => { artifact.scopeChangeRequired = "no"; },
      expected: "Evidence Synthesis claim-decision JSON must contain an explicit API-authored scopeChangeRequired boolean.",
    },
    {
      name: "scopeChangeRequired true",
      mutate: (artifact) => { artifact.scopeChangeRequired = true; },
      expected: "Evidence Synthesis cannot be manuscript-ready while scopeChangeRequired=true.",
    },
    {
      name: "inconclusive while ready",
      mutate: (artifact) => { artifact.centralClaimOutcome = "inconclusive"; },
      expected:
        "Evidence Synthesis cannot be manuscript-ready with centralClaimOutcome=inconclusive: an inconclusive central claim routes to the internal Final Report closing path (charter 10). Use supported or validated_negative only when the evidence actually establishes the claim in that direction.",
    },
    {
      name: "centralClaimOutcome value",
      mutate: (artifact) => { artifact.centralClaimOutcome = "maybe"; },
      expected:
        "Evidence Synthesis centralClaimOutcome has unsupported value maybe; use one of supported | validated_negative | inconclusive (validated_negative proceeds to the manuscript route exactly like supported).",
    },
    {
      name: "summary",
      mutate: (artifact) => { artifact.summary = ""; },
      expected: "Evidence Synthesis claim-decision JSON must contain API-authored summary and nextStageRecommendation fields.",
    },
  ];
  for (const testCase of cases) {
    const artifact = validClaimDecisions();
    testCase.mutate(artifact);
    assert.deepEqual(collectClaimReconciliationArtifactIssues(artifact), [testCase.expected], testCase.name);
    builderThrows(() => buildApiAuthoredClaimReconciliationArtifact(session, idea, artifact), testCase.expected);
  }
  assert.equal(CLAIM_RECONCILIATION_ARTIFACT_JSON_VALIDATION_ID, "evidence-synthesis-claim-decisions-v1");
});

// ---------------------------------------------------------------------------------------
// Split transport against a mocked provider: defect -> exactly one repair; a failed repair
// spends no LaTeX phase; a contract rejection bypasses chair failover; a failed LaTeX
// phase is resumed at Phase 2 when the evidence hash and contract identity match.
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
  models: string[];
}

interface ProviderScript {
  phase1(): Record<string, unknown>;
  repair(): Record<string, unknown>;
  latex?(): string | never;
}

function installProvider(script: ProviderScript): { trace: ProviderTrace; restore: () => void } {
  const trace: ProviderTrace = { phase1: [], repairs: [], latex: [], models: [] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.ok(url.includes("/chat/completions"), `unexpected provider URL ${url}`);
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      model?: string;
      messages?: Array<{ content?: string }>;
    };
    trace.models.push(String(body.model ?? ""));
    const prompt = (body.messages ?? []).map((message) => String(message.content ?? "")).join("\n");
    let content: string;
    if (prompt.includes("OUTPUT PHASE 2 OF 2")) {
      trace.latex.push(prompt);
      content = script.latex
        ? script.latex()
        : "\\documentclass{article}\\begin{document}Report.\\end{document}";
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

async function withTransportRoot(
  t: TestContext,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const savedLocalReportLatexSwitch = process.env.AP_LOCAL_REPORT_LATEX;
  process.env.AP_LOCAL_REPORT_LATEX = "0";
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-in-transport-"));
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
  getWorkflowCompletionAuditOptions(session: ResearchSession, stageLabel: string): Promise<Record<string, unknown>>;
  completeWorkflowStageWithChairFailover(
    session: ResearchSession,
    models: ModelConfig[],
    preferredChairAiModelId: string | undefined,
    stageLabel: string,
    buildMessages: (model: ModelConfig) => Array<{ role: "system" | "user"; content: string }>,
    timeoutMs: number,
    signal?: AbortSignal,
    completionOptions?: Record<string, unknown>,
  ): Promise<{ chair: ModelConfig; completion: string }>;
}

function transportInternals(): TransportInternals {
  return new OrchestratorService({} as never, {} as never, {} as never, {} as never) as unknown as TransportInternals;
}

const TRANSPORT_STAGE = "Evidence Synthesis: Evidence Inventory";
const TRANSPORT_SESSION_ID = "in-transport-validator-session";

function transportPrompt(suffix = ""): string {
  return [
    "Assemble the evidence inventory for the transport regression.",
    WORKFLOW_DUAL_ARTIFACT_RULE,
    "Return strict JSON only.",
    suffix,
  ].join("\n");
}

function transportOptions(root: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    skipArtifactAccess: true,
    sessionId: TRANSPORT_SESSION_ID,
    workspacePath: root,
    artifactJsonValidationId: EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,
    validateArtifactJson: collectEvidenceLedgerArtifactIssues,
    ...extra,
  };
}

function callInputsRoot(root: string): string {
  return path.join(root, "autophysicist-output", TRANSPORT_SESSION_ID, "call-inputs");
}

async function dualDirectories(root: string): Promise<string[]> {
  const entries = await fs.promises.readdir(callInputsRoot(root)).catch(() => [] as string[]);
  return entries.filter((entry) => entry.includes("dual-artifact-binding")).sort();
}

test("split transport: a defective Phase 1 artifact is repaired exactly once and then bound", async (t) => {
  await withTransportRoot(t, async (root) => {
    const defective = validEvidenceLedger();
    defective.summary = "";
    const provider = installProvider({ phase1: () => defective, repair: () => validEvidenceLedger() });
    try {
      const payload = await transportInternals().generateApiBackHalfArtifactPayload(
        transportModel("chair-a"),
        TRANSPORT_STAGE,
        transportPrompt(),
        undefined,
        12_000,
        undefined,
        transportOptions(root),
      );
      assert.equal(provider.trace.phase1.length, 1);
      assert.equal(provider.trace.repairs.length, 1);
      assert.equal(provider.trace.latex.length, 1);
      assert.match(
        provider.trace.repairs[0]!,
        /Evidence Synthesis inventory JSON must contain API-authored summary and nextStageRecommendation fields\./,
      );
      assert.equal(payload.artifactJson.summary, "Inventory summary.");
      const [directory] = await dualDirectories(root);
      assert.ok(directory, "one dual-artifact audit directory was written");
      const accepted = JSON.parse(
        await fs.promises.readFile(path.join(callInputsRoot(root), directory, "accepted-artifact-json.json"), "utf8"),
      ) as Record<string, unknown>;
      assert.match(String(accepted.originalEvidenceSha256), /^[0-9a-f]{64}$/);
      assert.equal(accepted.artifactJsonValidationId, EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID);
      assert.equal(accepted.acceptedArtifactJsonReuse, undefined);
      const binding = JSON.parse(
        await fs.promises.readFile(path.join(callInputsRoot(root), directory, "dual-artifact-binding.json"), "utf8"),
      ) as Record<string, unknown>;
      assert.equal(binding.originalEvidenceSha256, accepted.originalEvidenceSha256);
      assert.equal(binding.acceptedArtifactJsonReuse, null);
      assert.equal(
        fs.existsSync(path.join(callInputsRoot(root), "rejected-artifacts")),
        false,
        "an accepted stage leaves no rejected-artifact sidecar",
      );
    } finally {
      provider.restore();
    }
  });
});

test("split transport: a repair that stays defective fails as a contract error without any LaTeX phase", async (t) => {
  await withTransportRoot(t, async (root) => {
    const defective = validEvidenceLedger();
    defective.summary = "";
    const provider = installProvider({ phase1: () => defective, repair: () => defective });
    try {
      await assert.rejects(
        transportInternals().generateApiBackHalfArtifactPayload(
          transportModel("chair-a"),
          TRANSPORT_STAGE,
          transportPrompt(),
          undefined,
          12_000,
          undefined,
          transportOptions(root),
        ),
        (error: unknown) =>
          error instanceof WorkflowArtifactContractError &&
          /remained mechanically incomplete after one API repair/.test(error.message) &&
          /summary and nextStageRecommendation/.test(error.message),
      );
      assert.equal(provider.trace.phase1.length, 1);
      assert.equal(provider.trace.repairs.length, 1);
      assert.equal(provider.trace.latex.length, 0, "no LaTeX phase is spent on a rejected artifact");
      const sidecarPath = path.join(
        callInputsRoot(root),
        "rejected-artifacts",
        "evidence-synthesis-evidence-inventory",
        "rejected-artifact-json.json",
      );
      const sidecar = JSON.parse(await fs.promises.readFile(sidecarPath, "utf8")) as Record<string, unknown>;
      assert.equal(sidecar.artifactJsonValidationId, EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID);
      assert.deepEqual(sidecar.apiAuthoredArtifactJson, defective);
      assert.equal(await dualDirectories(root).then((entries) => entries.length), 0);
    } finally {
      provider.restore();
    }
  });
});

test("chair failover: a contract rejection is rethrown before any provider failover and never pauses auto", async (t) => {
  await withTransportRoot(t, async (root) => {
    const defective = validEvidenceLedger();
    defective.summary = "";
    const provider = installProvider({ phase1: () => defective, repair: () => defective });
    const internal = transportInternals();
    internal.getWorkflowCompletionAuditOptions = async (_session, stageLabel) => ({
      stageLabel,
      sessionId: TRANSPORT_SESSION_ID,
      workspacePath: root,
      skipArtifactAccess: true,
    });
    const session = {
      id: TRANSPORT_SESSION_ID,
      autoResearchEnabled: true,
      workflow: {},
      messages: [],
      activity: [],
    } as unknown as ResearchSession;
    try {
      await assert.rejects(
        internal.completeWorkflowStageWithChairFailover(
          session,
          [transportModel("chair-a"), transportModel("chair-b")],
          "chair-a",
          TRANSPORT_STAGE,
          () => [{ role: "user", content: transportPrompt() }],
          60_000,
          undefined,
          {
            skipArtifactAccess: true,
            artifactJsonValidationId: EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,
            validateArtifactJson: collectEvidenceLedgerArtifactIssues,
          },
        ),
        (error: unknown) => error instanceof WorkflowArtifactContractError,
      );
      assert.equal(provider.trace.phase1.length + provider.trace.repairs.length, 2);
      assert.equal(provider.trace.latex.length, 0);
      assert.equal(session.autoResearchEnabled, true, "a mechanical rejection never pauses Auto Research");
      assert.equal(session.messages.length, 0, "no model-unavailable message is written");
    } finally {
      provider.restore();
    }
  });
});

test("split transport: a Phase 1 artifact whose LaTeX phase failed is resumed at Phase 2 under the same evidence hash", async (t) => {
  await withTransportRoot(t, async (root) => {
    let abortController: AbortController | undefined;
    let failLatexPhase = true;
    const provider = installProvider({
      phase1: () => validEvidenceLedger(),
      repair: () => validEvidenceLedger(),
      latex: () => {
        if (failLatexPhase) {
          failLatexPhase = false;
          const stop = new Error("The request was stopped.");
          abortController?.abort(stop);
          throw stop;
        }
        return "\\documentclass{article}\\begin{document}Report.\\end{document}";
      },
    });
    try {
      abortController = new AbortController();
      await assert.rejects(
        transportInternals().generateApiBackHalfArtifactPayload(
          transportModel("chair-a"),
          TRANSPORT_STAGE,
          transportPrompt(),
          abortController.signal,
          12_000,
          undefined,
          transportOptions(root),
        ),
      );
      assert.equal(provider.trace.phase1.length, 1);
      assert.equal(provider.trace.latex.length, 1);
      const [firstDirectory] = await dualDirectories(root);
      assert.ok(firstDirectory, "the accepted Phase 1 record was persisted before the LaTeX phase failed");
      assert.equal(
        fs.existsSync(path.join(callInputsRoot(root), firstDirectory, "dual-artifact-binding.json")),
        false,
        "the failed attempt left no binding",
      );

      // Re-entry with the identical prompt and contract identity: Phase 1 is not re-authored.
      abortController = undefined;
      const payload = await transportInternals().generateApiBackHalfArtifactPayload(
        transportModel("chair-a"),
        TRANSPORT_STAGE,
        transportPrompt(),
        undefined,
        12_000,
        undefined,
        transportOptions(root),
      );
      assert.equal(provider.trace.phase1.length, 1, "Phase 1 was resumed from the accepted record");
      assert.equal(provider.trace.repairs.length, 0);
      assert.equal(provider.trace.latex.length, 2);
      assert.equal(payload.artifactJson.summary, "Inventory summary.");
      const directories = await dualDirectories(root);
      assert.equal(directories.length, 2);
      const resumedDirectory = directories.find((entry) => entry !== firstDirectory)!;
      const accepted = JSON.parse(
        await fs.promises.readFile(path.join(callInputsRoot(root), resumedDirectory, "accepted-artifact-json.json"), "utf8"),
      ) as { acceptedArtifactJsonReuse?: { sourceDirectory: string; phase1Skipped: boolean } };
      assert.equal(accepted.acceptedArtifactJsonReuse?.sourceDirectory, firstDirectory);
      assert.equal(accepted.acceptedArtifactJsonReuse?.phase1Skipped, true);
      const binding = JSON.parse(
        await fs.promises.readFile(path.join(callInputsRoot(root), resumedDirectory, "dual-artifact-binding.json"), "utf8"),
      ) as { acceptedArtifactJsonReuse?: { sourceDirectory: string } | null };
      assert.equal(binding.acceptedArtifactJsonReuse?.sourceDirectory, firstDirectory);

      // A changed prompt (different evidence hash) authors Phase 1 afresh.
      await transportInternals().generateApiBackHalfArtifactPayload(
        transportModel("chair-a"),
        TRANSPORT_STAGE,
        transportPrompt("Additional operator note."),
        undefined,
        12_000,
        undefined,
        transportOptions(root),
      );
      assert.equal(provider.trace.phase1.length, 2, "a different evidence hash never reuses the record");

      // A bound record is never resumed: the identical prompt now re-authors Phase 1.
      await transportInternals().generateApiBackHalfArtifactPayload(
        transportModel("chair-a"),
        TRANSPORT_STAGE,
        transportPrompt(),
        undefined,
        12_000,
        undefined,
        transportOptions(root),
      );
      assert.equal(provider.trace.phase1.length, 3, "a bound record is not a Phase 2 resumption");
    } finally {
      provider.restore();
    }
  });
});

test("split transport: a Phase 2 resumption clears an intervening rejected-artifact sidecar and names the Phase 1 model", async (t) => {
  await withTransportRoot(t, async (root) => {
    let abortController: AbortController | undefined;
    let failLatexPhase = true;
    let phase1Calls = 0;
    const defective = validEvidenceLedger();
    defective.summary = "";
    const provider = installProvider({
      // Attempt 1 authors a valid artifact; attempt 2 (a different prompt) authors a
      // defective one whose single repair stays defective.
      phase1: () => (phase1Calls++ === 0 ? validEvidenceLedger() : defective),
      repair: () => defective,
      latex: () => {
        if (failLatexPhase) {
          failLatexPhase = false;
          const stop = new Error("The request was stopped.");
          abortController?.abort(stop);
          throw stop;
        }
        return "\\documentclass{article}\\begin{document}Report.\\end{document}";
      },
    });
    const sidecarPath = path.join(
      callInputsRoot(root),
      "rejected-artifacts",
      "evidence-synthesis-evidence-inventory",
      "rejected-artifact-json.json",
    );
    try {
      // Attempt 1 (chair-a, prompt P): accepted, LaTeX phase fails -> unbound record.
      abortController = new AbortController();
      await assert.rejects(
        transportInternals().generateApiBackHalfArtifactPayload(
          transportModel("chair-a"),
          TRANSPORT_STAGE,
          transportPrompt(),
          abortController.signal,
          12_000,
          undefined,
          transportOptions(root),
        ),
      );
      const [firstDirectory] = await dualDirectories(root);
      assert.ok(firstDirectory, "the accepted Phase 1 record was persisted before the LaTeX phase failed");

      // Attempt 2 (prompt P'): mechanically rejected -> the stage's sidecar is written.
      abortController = undefined;
      await assert.rejects(
        transportInternals().generateApiBackHalfArtifactPayload(
          transportModel("chair-a"),
          TRANSPORT_STAGE,
          transportPrompt("Operator note for the second attempt."),
          undefined,
          12_000,
          undefined,
          transportOptions(root),
        ),
        (error: unknown) => error instanceof WorkflowArtifactContractError,
      );
      assert.equal(fs.existsSync(sidecarPath), true, "the rejected attempt left its sidecar");
      assert.equal(provider.trace.phase1.length, 2);
      assert.equal(provider.trace.repairs.length, 1);

      // Attempt 3 (chair-b, prompt P again): resumed at Phase 2; the sidecar of attempt 2 is
      // no longer the stage's previous attempt and is cleared; provenance names chair-a.
      const payload = await transportInternals().generateApiBackHalfArtifactPayload(
        transportModel("chair-b"),
        TRANSPORT_STAGE,
        transportPrompt(),
        undefined,
        12_000,
        undefined,
        transportOptions(root),
      );
      assert.equal(provider.trace.phase1.length, 2, "Phase 1 was resumed from attempt 1's record");
      assert.equal(provider.trace.repairs.length, 1);
      assert.equal(provider.trace.latex.length, 2);
      assert.equal(payload.artifactJson.summary, "Inventory summary.");
      assert.equal(fs.existsSync(sidecarPath), false, "a resumed acceptance clears the stage's sidecar");
      const directories = await dualDirectories(root);
      assert.equal(directories.length, 2);
      const resumedDirectory = directories.find((entry) => entry !== firstDirectory)!;
      const accepted = JSON.parse(
        await fs.promises.readFile(path.join(callInputsRoot(root), resumedDirectory, "accepted-artifact-json.json"), "utf8"),
      ) as {
        modelId: string;
        acceptedArtifactJsonReuse?: {
          sourceDirectory: string;
          phase1Skipped: boolean;
          phase1ModelId: string | null;
          phase1ModelName: string | null;
        };
      };
      assert.equal(accepted.modelId, "chair-b", "the accepted record names the model of this call");
      assert.equal(accepted.acceptedArtifactJsonReuse?.sourceDirectory, firstDirectory);
      assert.equal(accepted.acceptedArtifactJsonReuse?.phase1Skipped, true);
      assert.equal(accepted.acceptedArtifactJsonReuse?.phase1ModelId, "chair-a", "the reuse record names the Phase 1 author");
      assert.equal(accepted.acceptedArtifactJsonReuse?.phase1ModelName, "test-model");
    } finally {
      provider.restore();
    }
  });
});

test("accepted-artifact reuse finder never scans the shared workspace root of a call without a session id", async () => {
  const artifactJson = validEvidenceLedger();
  const artifactJsonSha256 = (await import("node:crypto"))
    .createHash("sha256")
    .update(JSON.stringify(artifactJson, null, 2), "utf8")
    .digest("hex");
  const expected = {
    stageLabel: TRANSPORT_STAGE,
    originalEvidenceSha256: "c".repeat(64),
    artifactJsonValidationId: EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,
  };
  const envelope = {
    schemaVersion: "autophysicist-accepted-artifact-json-v1",
    stage: TRANSPORT_STAGE,
    modelId: "chair-a",
    modelName: "test-model",
    acceptedAt: "2026-09-03T00:00:00.000Z",
    artifactJsonSha256,
    originalEvidenceSha256: expected.originalEvidenceSha256,
    artifactJsonValidationId: EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,
    artifactJson,
  };
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-reuse-scope-"));
  try {
    // A matching, unbound record under the sessionless audit root (the shared workspace root).
    const directory = path.join(
      root,
      "app-data",
      "workflow-call-inputs",
      "2026-09-03T00-00-00-000Z-evidence-synthesis-evidence-inventory-dual-artifact-binding-test",
    );
    await fs.promises.mkdir(directory, { recursive: true });
    await fs.promises.writeFile(
      path.join(directory, "accepted-artifact-json.json"),
      `${JSON.stringify(envelope, null, 2)}\n`,
      "utf8",
    );
    const sessionless = await findReusableAcceptedDualArtifactJson({
      ...expected,
      auditOptions: { workspacePath: root },
      validateArtifactJson: collectEvidenceLedgerArtifactIssues,
    });
    assert.equal(sessionless, undefined, "a call without a session id never resumes");

    // The same record under a session's own root is found and carries the Phase 1 model.
    const sessionDirectory = path.join(callInputsRoot(root), path.basename(directory));
    await fs.promises.mkdir(sessionDirectory, { recursive: true });
    await fs.promises.writeFile(
      path.join(sessionDirectory, "accepted-artifact-json.json"),
      `${JSON.stringify(envelope, null, 2)}\n`,
      "utf8",
    );
    const scoped = await findReusableAcceptedDualArtifactJson({
      ...expected,
      auditOptions: { sessionId: TRANSPORT_SESSION_ID, workspacePath: root },
      validateArtifactJson: collectEvidenceLedgerArtifactIssues,
    });
    assert.equal(scoped?.sourceDirectoryName, path.basename(directory));
    assert.equal(scoped?.modelId, "chair-a");
    assert.equal(scoped?.modelName, "test-model");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("accepted-artifact reuse predicate requires the evidence hash, the contract identity, and the stored sha", async () => {
  const artifactJson = validEvidenceLedger();
  const artifactJsonSha256 = (await import("node:crypto"))
    .createHash("sha256")
    .update(JSON.stringify(artifactJson, null, 2), "utf8")
    .digest("hex");
  const evidenceSha = "a".repeat(64);
  const envelope = {
    schemaVersion: "autophysicist-accepted-artifact-json-v1",
    stage: TRANSPORT_STAGE,
    acceptedAt: "2026-09-03T00:00:00.000Z",
    artifactJsonSha256,
    originalEvidenceSha256: evidenceSha,
    artifactJsonValidationId: EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,
    artifactJson,
  };
  const expected = {
    stageLabel: TRANSPORT_STAGE,
    originalEvidenceSha256: evidenceSha,
    artifactJsonValidationId: EVIDENCE_LEDGER_ARTIFACT_JSON_VALIDATION_ID,
  };
  assert.equal(isReusableAcceptedDualArtifactJsonEnvelope(envelope, expected), true);
  assert.equal(
    isReusableAcceptedDualArtifactJsonEnvelope({ ...envelope, originalEvidenceSha256: undefined }, expected),
    false,
    "a legacy record without the evidence hash is never resumed",
  );
  assert.equal(
    isReusableAcceptedDualArtifactJsonEnvelope(envelope, { ...expected, originalEvidenceSha256: "b".repeat(64) }),
    false,
  );
  assert.equal(
    isReusableAcceptedDualArtifactJsonEnvelope(envelope, { ...expected, artifactJsonValidationId: "other-v1" }),
    false,
  );
  assert.equal(
    isReusableAcceptedDualArtifactJsonEnvelope({ ...envelope, artifactJsonSha256: "0".repeat(64) }, expected),
    false,
  );
  assert.equal(isReusableAcceptedDualArtifactJsonEnvelope({ ...envelope, stage: "Other Stage" }, expected), false);

  // The finder skips a record whose artifact fails the call's current validator.
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-reuse-predicate-"));
  try {
    const auditOptions = { sessionId: TRANSPORT_SESSION_ID, workspacePath: root };
    const directory = path.join(
      callInputsRoot(root),
      "2026-09-03T00-00-00-000Z-evidence-synthesis-evidence-inventory-dual-artifact-binding-test",
    );
    await fs.promises.mkdir(directory, { recursive: true });
    await fs.promises.writeFile(
      path.join(directory, "accepted-artifact-json.json"),
      `${JSON.stringify(envelope, null, 2)}\n`,
      "utf8",
    );
    const found = await findReusableAcceptedDualArtifactJson({ ...expected, auditOptions, validateArtifactJson: collectEvidenceLedgerArtifactIssues });
    assert.equal(found?.sourceDirectoryName, path.basename(directory));
    const rejectedByValidator = await findReusableAcceptedDualArtifactJson({
      ...expected,
      auditOptions,
      validateArtifactJson: () => ["a current-contract defect"],
    });
    assert.equal(rejectedByValidator, undefined);
    await fs.promises.writeFile(path.join(directory, "dual-artifact-binding.json"), "{}\n", "utf8");
    const bound = await findReusableAcceptedDualArtifactJson({ ...expected, auditOptions, validateArtifactJson: collectEvidenceLedgerArtifactIssues });
    assert.equal(bound, undefined, "a bound record is never resumed");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});
