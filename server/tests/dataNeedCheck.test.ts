import assert from "node:assert/strict";
import test from "node:test";
import {
  DATA_NEED_CHECK_MESSAGES,
  dataNeedCheckRequiresAutoAcquisition,
  validateDataNeedCheckArtifactJson,
} from "../src/services/dataNeedCheck.js";
import type {
  ResearchClaimEvidenceContract,
  ResearchDataNeedCheckArtifact,
} from "../src/types.js";

function makeContract(): ResearchClaimEvidenceContract {
  return {
    id: "contract-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    claimBoundarySummary: "The accepted claims require source, data, derivation, program, and review evidence.",
    noveltyEvidenceStatus: "ready",
    activeNoveltyObligations: [],
    archivalNoveltyObligations: [],
    allowedClaims: [{
      id: "C1",
      statement: "A generic quantitative claim.",
      evidenceIds: ["E-SOURCE", "E-DATA", "E-DERIVATION", "E-PROGRAM", "E-REVIEW"],
      validationGate: "Manuscript Review",
      manuscriptUse: "allowed_after_validation",
    }],
    forbiddenClaims: [],
    evidenceRequirements: [
      {
        id: "E-SOURCE",
        claimIds: ["C1"],
        kind: "source",
        role: "load_bearing",
        description: "Exact source authority.",
        status: "available",
        provenance: "Source package.",
        nextStage: "Data-Need Check",
      },
      {
        id: "E-DATA",
        claimIds: ["C1"],
        kind: "data",
        role: "load_bearing",
        description: "A public numerical input.",
        status: "required",
        provenance: "Public repository.",
        nextStage: "Data Intake Validation",
      },
      {
        id: "E-DERIVATION",
        claimIds: ["C1"],
        kind: "derivation",
        role: "load_bearing",
        description: "A derivation produced later.",
        status: "required",
        provenance: "Derivation Execution.",
        nextStage: "Derivation Review",
      },
      {
        id: "E-PROGRAM",
        claimIds: ["C1"],
        kind: "program",
        role: "load_bearing",
        description: "A computation produced later.",
        status: "required",
        provenance: "Program Execution.",
        nextStage: "Computation Review",
      },
      {
        id: "E-REVIEW",
        claimIds: ["C1"],
        kind: "review",
        role: "load_bearing",
        description: "A review verdict produced later.",
        status: "required",
        provenance: "Manuscript Review.",
        nextStage: "Manuscript Review",
      },
    ],
    dataNeedPreview: [],
    derivationNeedPreview: [],
    programNeedPreview: [],
    journalEvidencePackage: [],
    manuscriptRules: [],
    stopConditions: [],
    repairRoutes: [],
    nextStageHandoff: [],
  };
}

function makeValidArtifact(): Record<string, unknown> {
  return {
    id: "data-need-1",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    overallStatus: "needs_extraction_before_derivation",
    summary: "One public input must be acquired and validated before derivation.",
    inputs: [{
      id: "D1",
      label: "Public numerical input",
      purpose: "Supports the accepted quantitative claim.",
      requiredForClaimIds: ["C1"],
      requiredEvidenceIds: ["E-DATA"],
      role: "load_bearing",
      inputKind: "numerical_data",
      provenanceClass: "external",
      expectedFields: ["value", "unit", "uncertainty", "provenance"],
      sourceCandidates: ["A stable public repository record."],
      status: "requires_api_acquisition",
      extractionRoute: "Acquire the exact public record through Data Auto Acquisition.",
      validationCheck: "Verify schema, units, uncertainty, and provenance.",
      fallbackIfMissing: "Return to Research Contract without asking the operator for data.",
    }],
    availableEvidenceIds: ["E-SOURCE"],
    downstreamGeneratedEvidenceIds: ["E-DERIVATION", "E-PROGRAM", "E-REVIEW"],
    blockers: [],
    userDataTemplate: [],
    recommendedNextStage: "Data Contract",
    repairRoutes: [{
      target: "Research Contract",
      trigger: "The public input cannot be acquired reproducibly.",
      action: "Revise the accepted target or choose another idea.",
    }],
  };
}

test("a complete Data-Need Check separates current inputs from future generated evidence", () => {
  const issues = validateDataNeedCheckArtifactJson(makeValidArtifact(), makeContract(), "idea-1");
  assert.deepEqual(issues, []);
});

test("future derivation and program outputs cannot masquerade as data inputs", () => {
  const artifact = makeValidArtifact();
  const inputs = artifact.inputs as Array<Record<string, unknown>>;
  inputs[0].requiredEvidenceIds = ["E-DATA", "E-DERIVATION"];
  artifact.downstreamGeneratedEvidenceIds = ["E-PROGRAM", "E-REVIEW"];

  const issues = validateDataNeedCheckArtifactJson(artifact, makeContract(), "idea-1");
  assert.ok(issues.some((issue) => issue.includes("future derivation evidence E-DERIVATION")));
  assert.ok(issues.some((issue) => issue.includes("omits future derivation evidence E-DERIVATION")));
});

test("the explicit no-data-handoff status is required for an empty input list", () => {
  const contract = makeContract();
  contract.evidenceRequirements = contract.evidenceRequirements.filter(
    (evidence) => evidence.id !== "E-DATA",
  );
  contract.allowedClaims[0].evidenceIds = contract.allowedClaims[0].evidenceIds.filter(
    (evidenceId) => evidenceId !== "E-DATA",
  );
  const artifact = makeValidArtifact();
  artifact.inputs = [];
  artifact.overallStatus = "ready_for_derivation_plan_no_data_handoff";
  artifact.recommendedNextStage = "Derivation Plan";

  assert.deepEqual(
    validateDataNeedCheckArtifactJson(artifact, contract, "idea-1"),
    [],
  );

  artifact.overallStatus = "ready_for_derivation_plan";
  assert.ok(
    validateDataNeedCheckArtifactJson(artifact, contract, "idea-1")
      .some((issue) => issue.includes("empty inputs array")),
  );
});

test("the validator checks identities and references without judging scientific sufficiency", () => {
  const artifact = makeValidArtifact();
  artifact.selectedIdeaId = "idea-other";
  const inputs = artifact.inputs as Array<Record<string, unknown>>;
  inputs.push({ ...inputs[0], id: "D1", requiredForClaimIds: ["C-UNKNOWN"] });

  const issues = validateDataNeedCheckArtifactJson(artifact, makeContract(), "idea-1");
  assert.ok(issues.some((issue) => issue.includes("active idea ID idea-1")));
  assert.ok(issues.some((issue) => issue.includes("duplicate data-need ID D1")));
  assert.ok(issues.some((issue) => issue.includes("unknown accepted claim ID C-UNKNOWN")));
});

test("a Data-Need claim link must be authorized by at least one bound evidence requirement", () => {
  const contract = makeContract();
  contract.allowedClaims.push({
    id: "C2",
    statement: "A second accepted claim that uses different evidence.",
    evidenceIds: ["E-SOURCE"],
    validationGate: "Manuscript Review",
    manuscriptUse: "allowed_after_validation",
  });
  contract.evidenceRequirements[0].claimIds.push("C2");
  const artifact = makeValidArtifact();
  const inputs = artifact.inputs as Array<Record<string, unknown>>;
  inputs[0].requiredForClaimIds = ["C1", "C2"];

  const issues = validateDataNeedCheckArtifactJson(artifact, contract, "idea-1");
  assert.ok(
    issues.includes(DATA_NEED_CHECK_MESSAGES.claimLinkNotContracted("inputs[0]", "C2")),
  );
});

test("method authority and numerical payload evidence require independently validatable Data-Need IDs", () => {
  const contract = makeContract();
  contract.evidenceRequirements.push({
    id: "E-METHOD",
    claimIds: ["C1"],
    kind: "literature",
    role: "load_bearing",
    description: "Exact paper-body method authority.",
    status: "required",
    provenance: "Public scholarly full text.",
    nextStage: "Data Intake Validation",
  });
  contract.allowedClaims[0].evidenceIds.push("E-METHOD");
  const artifact = makeValidArtifact();
  const inputs = artifact.inputs as Array<Record<string, unknown>>;
  inputs[0].requiredEvidenceIds = ["E-METHOD", "E-DATA"];
  inputs[0].inputKind = "literature_evidence";

  const mixedIssues = validateDataNeedCheckArtifactJson(artifact, contract, "idea-1");
  assert.ok(
    mixedIssues.includes(
      DATA_NEED_CHECK_MESSAGES.mixedEvidenceKinds("inputs[0]", ["literature", "data"]),
    ),
  );

  inputs[0].requiredEvidenceIds = ["E-DATA"];
  inputs.push({
    ...inputs[0],
    id: "D-METHOD",
    label: "Public method authority",
    requiredEvidenceIds: ["E-METHOD"],
    inputKind: "literature_evidence",
    expectedFields: ["paper identity", "exact method locator"],
  });
  assert.deepEqual(
    validateDataNeedCheckArtifactJson(artifact, contract, "idea-1"),
    [],
  );
});

test("an input linked to load-bearing evidence cannot weaken its role", () => {
  const artifact = makeValidArtifact();
  const inputs = artifact.inputs as Array<Record<string, unknown>>;
  inputs[0].role = "supporting";

  const issues = validateDataNeedCheckArtifactJson(artifact, makeContract(), "idea-1");
  assert.ok(issues.includes(DATA_NEED_CHECK_MESSAGES.roleMustBeLoadBearing("inputs[0]")));
});

test("available and input evidence classifications must exactly preserve the Research Contract status", () => {
  const contract = makeContract();
  const artifact = makeValidArtifact();
  const inputs = artifact.inputs as Array<Record<string, unknown>>;
  artifact.availableEvidenceIds = ["E-DATA"];
  inputs[0].requiredEvidenceIds = ["E-SOURCE"];

  const issues = validateDataNeedCheckArtifactJson(artifact, contract, "idea-1");
  assert.ok(
    issues.includes(
      DATA_NEED_CHECK_MESSAGES.availableEvidenceContractStatusMismatch("E-DATA", "required"),
    ),
  );
  assert.ok(issues.some((issue) => issue.includes("available evidence E-SOURCE")));
  assert.ok(issues.some((issue) => issue.includes("available evidence ID E-SOURCE must be classified")));
  assert.ok(issues.some((issue) => issue.includes("required data evidence ID E-DATA must be classified through inputs")));
});

test("one evidence ID cannot be classified as both available and an input", () => {
  const artifact = makeValidArtifact();
  const inputs = artifact.inputs as Array<Record<string, unknown>>;
  inputs[0].requiredEvidenceIds = ["E-SOURCE", "E-DATA"];

  const issues = validateDataNeedCheckArtifactJson(artifact, makeContract(), "idea-1");
  assert.ok(
    issues.some((issue) => issue.includes("E-SOURCE cannot be both available and classified through inputs")),
  );
});

test("external acquisition permission does not reopen available or deferred inputs", () => {
  const artifact = makeValidArtifact() as unknown as ResearchDataNeedCheckArtifact;
  artifact.inputs[0].status = "deferred";

  assert.equal(
    dataNeedCheckRequiresAutoAcquisition(artifact, makeContract(), true),
    false,
  );
  artifact.inputs[0].status = "available";
  assert.equal(
    dataNeedCheckRequiresAutoAcquisition(artifact, makeContract(), true),
    false,
  );
});

test("only API-marked acquisition work activates Data Auto Acquisition", () => {
  const artifact = makeValidArtifact() as unknown as ResearchDataNeedCheckArtifact;

  assert.equal(
    dataNeedCheckRequiresAutoAcquisition(artifact, makeContract(), true),
    true,
  );
  assert.equal(
    dataNeedCheckRequiresAutoAcquisition(artifact, makeContract(), false),
    false,
  );

  artifact.inputs[0].inputKind = "literature_evidence";
  assert.equal(
    dataNeedCheckRequiresAutoAcquisition(artifact, makeContract(), false),
    true,
  );
});
