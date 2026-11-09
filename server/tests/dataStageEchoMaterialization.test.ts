import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DATA_NEED_CHECK_MESSAGES,
  materializeDataNeedCheckArtifactJson,
  resolveDataNeedCheckEngineEchoFields,
  validateDataNeedCheckArtifactJson,
} from "../src/services/dataNeedCheck.js";
import {
  materializeDataContractArtifactJson,
  validateDataContractArtifactJson,
} from "../src/services/dataContract.js";
import {
  materializeDataAutoAcquisitionArtifactJson,
  validateDataAutoAcquisitionArtifactJson,
} from "../src/services/dataAutoAcquisition.js";
import type {
  ResearchClaimEvidenceContract,
  ResearchDataNeedCheckArtifact,
} from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const orchestratorSource = fs.readFileSync(
  path.join(repoRoot, "server", "src", "services", "orchestrator.ts"),
  "utf8",
);

const IDEA_ID = "idea-current";

function makeContract(): ResearchClaimEvidenceContract {
  return {
    id: "contract-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: IDEA_ID,
    selectedIdeaTitle: "Generic journal-level project",
    claimBoundarySummary: "Generic claim boundary.",
    noveltyEvidenceStatus: "ready",
    activeNoveltyObligations: [],
    archivalNoveltyObligations: [],
    allowedClaims: [{
      id: "C1",
      statement: "A generic quantitative claim.",
      evidenceIds: ["E-SOURCE", "E-DATA", "E-LIT", "E-DER", "E-PROG", "E-REV"],
      validationGate: "Manuscript Review",
      manuscriptUse: "allowed_after_validation",
    }],
    forbiddenClaims: [],
    evidenceRequirements: [
      { id: "E-SOURCE", claimIds: ["C1"], kind: "source", role: "load_bearing", description: "Exact source authority.", status: "available", provenance: "Source package.", nextStage: "Data-Need Check" },
      { id: "E-DATA", claimIds: ["C1"], kind: "data", role: "load_bearing", description: "External numerical input.", status: "required", provenance: "Public repository.", nextStage: "Data-Need Check" },
      { id: "E-LIT", claimIds: ["C1"], kind: "literature", role: "supporting", description: "Published comparison values.", status: "available", provenance: "Literature survey.", nextStage: "Data-Need Check" },
      { id: "E-DER", claimIds: ["C1"], kind: "derivation", role: "load_bearing", description: "New derivation.", status: "required", provenance: "Derivation Execution.", nextStage: "Derivation Plan" },
      { id: "E-PROG", claimIds: ["C1"], kind: "program", role: "load_bearing", description: "New computation.", status: "required", provenance: "Program Execution.", nextStage: "Calculation-Need Check" },
      { id: "E-REV", claimIds: ["C1"], kind: "review", role: "supporting", description: "Review verdict.", status: "required", provenance: "Manuscript Review.", nextStage: "Manuscript Review" },
    ],
    dataNeedPreview: [],
    derivationNeedPreview: [],
    programNeedPreview: [],
    journalEvidencePackage: [],
    manuscriptRules: [],
    stopConditions: [],
    repairRoutes: [],
    nextStageHandoff: "Data-Need Check",
  } as unknown as ResearchClaimEvidenceContract;
}

function makeDataNeedCheck(): ResearchDataNeedCheckArtifact {
  return {
    id: "data-need-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: IDEA_ID,
    selectedIdeaTitle: "Generic journal-level project",
    overallStatus: "ready_for_data_contract",
    summary: "Three inputs.",
    inputs: [
      {
        id: "D1",
        label: "External numerical input",
        purpose: "Comparison values for claim C1",
        requiredForClaimIds: ["C1"],
        requiredEvidenceIds: ["E-DATA"],
        role: "load_bearing",
        inputKind: "numerical_data",
        provenanceClass: "external",
        expectedFields: ["value", "uncertainty"],
        sourceCandidates: ["public repository record"],
        status: "requires_api_acquisition",
        extractionRoute: "download the published table and parse it",
        validationCheck: "Data Intake Validation compares the parsed values with the published table",
        fallbackIfMissing: "drop the comparison claim",
      },
      {
        id: "D2",
        label: "Source-explicit parameters",
        purpose: "Model inputs",
        requiredForClaimIds: ["C1"],
        requiredEvidenceIds: ["E-SOURCE"],
        role: "load_bearing",
        inputKind: "source_material",
        provenanceClass: "source_explicit",
        expectedFields: ["parameter values"],
        sourceCandidates: ["source table"],
        status: "available",
        extractionRoute: "transcribe the printed table",
        validationCheck: "Data Intake Validation compares the transcription with the source",
        fallbackIfMissing: "stop",
      },
      {
        id: "D3",
        label: "Optional comparison curves",
        purpose: "Optional context",
        requiredForClaimIds: [],
        requiredEvidenceIds: ["E-LIT"],
        role: "optional",
        inputKind: "optional_context",
        provenanceClass: "external",
        expectedFields: ["curve values"],
        sourceCandidates: ["published figure"],
        status: "deferred",
        extractionRoute: "none",
        validationCheck: "none",
        fallbackIfMissing: "omit",
      },
    ],
    availableEvidenceIds: ["E-SOURCE", "E-LIT"],
    downstreamGeneratedEvidenceIds: ["E-DER", "E-PROG", "E-REV"],
    blockers: [],
    userDataTemplate: [],
    recommendedNextStage: "Data Contract",
    repairRoutes: [],
  } as unknown as ResearchDataNeedCheckArtifact;
}

test("Data-Need Check hook echoes the idea id and completes the two evidence-id sets as a union", () => {
  const contract = makeContract();
  const echo = resolveDataNeedCheckEngineEchoFields(contract, IDEA_ID);
  assert.deepEqual(echo, {
    selectedIdeaId: IDEA_ID,
    contractAvailableEvidenceIds: ["E-SOURCE", "E-LIT"],
    downstreamGeneratedEvidenceIds: ["E-DER", "E-PROG", "E-REV"],
  });
  const raw = {
    id: "data-need-selected-idea",
    selectedIdeaId: "stale-idea",
    overallStatus: "ready_for_data_contract",
    inputs: [{ id: "D1", requiredEvidenceIds: ["E-DATA"], role: "load_bearing" }],
    availableEvidenceIds: ["E-BOGUS", "E-SOURCE"],
    downstreamGeneratedEvidenceIds: "not-a-list",
    blockers: ["kept"],
    recommendedNextStage: "Data Contract",
  };
  const before = structuredClone(raw);
  const { artifactJson, issues } = materializeDataNeedCheckArtifactJson(raw, contract, IDEA_ID);
  assert.deepEqual(issues, []);
  assert.deepEqual(raw, before, "the hook never mutates its input");
  assert.equal(artifactJson.selectedIdeaId, IDEA_ID);
  assert.deepEqual(artifactJson.availableEvidenceIds, ["E-BOGUS", "E-SOURCE", "E-LIT"], "API entries kept in place, engine ids appended");
  assert.deepEqual(artifactJson.downstreamGeneratedEvidenceIds, ["E-DER", "E-PROG", "E-REV"]);
  assert.deepEqual(artifactJson.inputs, raw.inputs);
  assert.deepEqual(artifactJson.blockers, ["kept"]);
  assert.equal(artifactJson.recommendedNextStage, "Data Contract");
  const again = materializeDataNeedCheckArtifactJson(artifactJson, contract, IDEA_ID).artifactJson;
  assert.deepEqual(again, artifactJson, "idempotent");
});

test("Data Contract hook echoes the inherited requirement fields and leaves decisions and unknown ids alone", () => {
  const dataNeedCheck = makeDataNeedCheck();
  const raw = {
    selectedIdeaId: "stale-idea",
    sourceDataNeedCheckId: "stale",
    downstreamGeneratedEvidenceIds: [],
    status: "blocked",
    nextStage: "Data-Need Check",
    issues: ["D1 should be supporting"],
    csvPolicy: { generateCsv: false, columns: [] },
    simpleNumericCsvRows: [],
    requirements: [
      {
        dataNeedId: "D1",
        purpose: "rewritten",
        role: "supporting",
        inputKind: "literature_evidence",
        provenanceClass: "source_explicit",
        status: "available",
        requiredForClaimIds: [],
        requiredEvidenceIds: ["E-LIT"],
        materializationRoute: "rewritten route",
        missingAction: "rewritten fallback",
        acquisitionPlan: "API-authored plan kept",
        requiredFields: ["value", "api-added column"],
        acceptedSources: "not-a-list",
        validationChecks: ["api-added check"],
      },
      { dataNeedId: "D9", purpose: "unknown id stays", role: "supporting" },
    ],
  };
  const before = structuredClone(raw);
  const { artifactJson, issues } = materializeDataContractArtifactJson(raw, dataNeedCheck, IDEA_ID);
  assert.deepEqual(issues, []);
  assert.deepEqual(raw, before);
  assert.equal(artifactJson.selectedIdeaId, IDEA_ID);
  assert.equal(artifactJson.sourceDataNeedCheckId, "data-need-1");
  assert.deepEqual(artifactJson.downstreamGeneratedEvidenceIds, ["E-DER", "E-PROG", "E-REV"]);
  const requirements = artifactJson.requirements as Array<Record<string, unknown>>;
  assert.deepEqual(requirements[0], {
    dataNeedId: "D1",
    purpose: "Comparison values for claim C1",
    role: "load_bearing",
    inputKind: "numerical_data",
    provenanceClass: "external",
    status: "requires_api_acquisition",
    requiredForClaimIds: ["C1"],
    requiredEvidenceIds: ["E-DATA"],
    materializationRoute: "download the published table and parse it",
    missingAction: "drop the comparison claim",
    acquisitionPlan: "API-authored plan kept",
    requiredFields: ["value", "api-added column", "uncertainty"],
    acceptedSources: ["public repository record"],
    validationChecks: [
      "api-added check",
      "Data Intake Validation compares the parsed values with the published table",
    ],
  });
  assert.deepEqual(requirements[1], { dataNeedId: "D9", purpose: "unknown id stays", role: "supporting" });
  assert.equal(artifactJson.status, "blocked");
  assert.equal(artifactJson.nextStage, "Data-Need Check");
  assert.deepEqual(artifactJson.issues, ["D1 should be supporting"]);
  assert.deepEqual(artifactJson.csvPolicy, { generateCsv: false, columns: [] });
  const again = materializeDataContractArtifactJson(artifactJson, dataNeedCheck, IDEA_ID).artifactJson;
  assert.deepEqual(again, artifactJson, "idempotent");
});

test("Data Auto Acquisition hook echoes kind and upstream status and presets only a missing or illegal forced disposition", () => {
  const dataNeedCheck = makeDataNeedCheck();
  const raw = {
    status: "acquisition_complete",
    nextStageRecommendation: "Data Intake Validation",
    unresolvedDataNeeds: ["D1"],
    dataNeedResults: [
      { dataNeedId: "D1", inputKind: "wrong", upstreamStatus: "wrong", disposition: "bogus", candidateSourceIds: ["S1"], notes: "kept" },
      { dataNeedId: "D2", notes: "no disposition written" },
      { dataNeedId: "D3", disposition: "candidates_only", notes: "legal but wrong disposition" },
      { dataNeedId: "D9", inputKind: "unknown-stays", disposition: "deferred", notes: "unknown id" },
    ],
    candidateSources: [
      { id: "S1", dataNeedId: "D1", inputKind: "wrong", status: "selected_for_download", url: "https://example.org/x", notes: "kept" },
      { id: "S9", dataNeedId: "D9", inputKind: "unknown-stays", status: "rejected", notes: "unknown id" },
    ],
  };
  const before = structuredClone(raw);
  const { artifactJson, issues } = materializeDataAutoAcquisitionArtifactJson(raw, dataNeedCheck);
  assert.deepEqual(issues, []);
  assert.deepEqual(raw, before);
  const results = artifactJson.dataNeedResults as Array<Record<string, unknown>>;
  assert.equal(results[0].inputKind, "numerical_data");
  assert.equal(results[0].upstreamStatus, "requires_api_acquisition");
  assert.equal(results[0].disposition, "bogus", "an illegal disposition with no forced value stays for the validator");
  assert.deepEqual(results[0].candidateSourceIds, ["S1"]);
  assert.equal(results[1].disposition, "already_available", "available upstream presets a missing disposition");
  assert.equal(results[1].upstreamStatus, "available");
  assert.equal(results[2].disposition, "candidates_only", "a legal but wrong disposition is left for the validator");
  assert.equal(results[2].upstreamStatus, "deferred");
  assert.deepEqual(results[3], before.dataNeedResults[3]);
  const sources = artifactJson.candidateSources as Array<Record<string, unknown>>;
  assert.equal(sources[0].inputKind, "numerical_data");
  assert.equal(sources[1].inputKind, "unknown-stays");
  assert.deepEqual(artifactJson.unresolvedDataNeeds, ["D1"]);
  assert.equal(artifactJson.status, "acquisition_complete");
  assert.equal(artifactJson.nextStageRecommendation, "Data Intake Validation");
  const again = materializeDataAutoAcquisitionArtifactJson(artifactJson, dataNeedCheck).artifactJson;
  assert.deepEqual(again, artifactJson, "idempotent");
});

test("the data-stage transports bind the hooks, the bumped contract identities, the retry-repair section, and the discoverability bullets", () => {
  assert.match(orchestratorSource, /materializeArtifactJson: materializeDataNeedArtifact,/);
  assert.match(orchestratorSource, /materializeDataContractArtifactJson\(\s*artifactJson,\s*session\.workflow\.dataNeedCheck!,\s*selectedIdea\.id,\s*\)/);
  assert.match(orchestratorSource, /materializeDataAutoAcquisitionArtifactJson\(artifactJson, dataNeedCheck\)/);
  assert.match(orchestratorSource, /`data-need-check-v3-\$\{createHash/);
  assert.match(orchestratorSource, /`data-contract-v5-\$\{createHash/);
  assert.match(orchestratorSource, /`data-auto-acquisition-v3-\$\{createHash/);
  for (const label of ["DATA_NEED_CHECK_STAGE_LABEL", "DATA_CONTRACT_STAGE_LABEL", "DATA_AUTO_ACQUISITION_STAGE_LABEL"]) {
    assert.match(
      orchestratorSource,
      new RegExp(`resolveWorkflowStageRetryRepairContext\\(\\s*session,\\s*${label},`),
      `${label} retry-repair context resolved under the bumped identity`,
    );
  }
  const engineEchoBullets = orchestratorSource.match(/"- Engine-echoed identity fields: /g) ?? [];
  assert.ok(engineEchoBullets.length >= 3, "each of the three data-stage prompts states what the engine echoes");
  assert.match(orchestratorSource, /"- Contract-available evidence \(Research Contract status available\) belongs only in availableEvidenceIds/);
  assert.match(orchestratorSource, /"- status and nextStage are checked as a pair: ready_for_intake requires nextStage=Data Intake Validation/);
  assert.match(orchestratorSource, /"- csvPolicy\.columns is always an array \(empty when generateCsv is false\)/);
  assert.match(orchestratorSource, /"- Two dispositions are fixed by the upstream status: a D-ID whose upstreamStatus is available must have disposition=already_available/);
  assert.match(orchestratorSource, /"- nextStageRecommendation must be exactly Data Intake Validation, Data Auto Acquisition, Research Contract, or Idea Generation/);
  assert.match(
    orchestratorSource,
    /"Data Intake Validation \| Data Auto Acquisition \| Research Contract \| Idea Generation",/,
    "the Data Auto Acquisition schema line lists every accepted nextStageRecommendation",
  );
  const bulletPattern = /^\s*"- (Engine-echoed identity fields|Contract-available evidence|Every requiredForClaimIds entry|Routing is checked exactly|status and nextStage are checked|csvPolicy\.columns is always|The only channel for disagreeing|Two dispositions are fixed|Every dataNeedResults entry|nextStageRecommendation must be exactly)[^\n]*",\s*$/gm;
  const bullets = orchestratorSource.match(bulletPattern) ?? [];
  assert.ok(bullets.length >= 10, `expected the ten discoverability bullets, found ${bullets.length}`);
  for (const bullet of bullets) {
    assert.ok(bullet.trim().length <= 620, `bullet exceeds the plan's length budget: ${bullet.slice(0, 80)}`);
  }
});

const archivedDone = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const archivedSession = path.join(repoRoot, "app-data", "sessions", "4bfdf3e4-479e-47b1-92be-eb758a6ba8e3.json");
const archiveAvailable =
  fs.existsSync(archivedSession) &&
  ["1787774247870", "1787774247871", "1787774247872"].every((id) =>
    fs.existsSync(path.join(archivedDone, `resp-${id}.txt`)),
  );

function readArchivedArtifact(id: string): Record<string, unknown> {
  const text = fs.readFileSync(path.join(archivedDone, `resp-${id}.txt`), "utf8");
  const parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as Record<string, unknown>;
  return (parsed.artifactJson ?? parsed) as Record<string, unknown>;
}

test("archived data-stage hooks preserve decisions while the current validator rejects the legacy non-empty-input Derivation Plan shortcut", { skip: !archiveAvailable && "archived relay session not present" }, () => {
  const session = JSON.parse(fs.readFileSync(archivedSession, "utf8")) as {
    workflow: {
      claimEvidenceContract: ResearchClaimEvidenceContract;
      dataNeedCheck: ResearchDataNeedCheckArtifact;
    };
  };
  const contract = session.workflow.claimEvidenceContract;
  const dataNeedCheck = session.workflow.dataNeedCheck;
  const ideaId = contract.selectedIdeaId;

  const dataNeedResponsePath = path.join(archivedDone, "resp-1787774247870.txt");
  const dataNeedResponseBytes = fs.readFileSync(dataNeedResponsePath);
  const dataNeed = readArchivedArtifact("1787774247870");
  const dataNeedBefore = structuredClone(dataNeed);
  const { artifactJson: dataNeedAfter, issues: dataNeedEchoIssues } =
    materializeDataNeedCheckArtifactJson(dataNeed, contract, ideaId);
  assert.deepEqual(dataNeedEchoIssues, [], "mechanical echo completion itself has no defect");
  assert.deepEqual(dataNeed, dataNeedBefore, "the API-authored payload is never mutated");
  assert.ok(Array.isArray(dataNeed.inputs) && dataNeed.inputs.length > 0);
  assert.equal(dataNeed.recommendedNextStage, "Derivation Plan");
  // This historical acceptance predates the rule that non-empty inputs must
  // retain Data Contract and Data Intake Validation. Echoing identity/evidence
  // fields must not silently repair the API's now-invalid scientific route.
  assert.deepEqual(validateDataNeedCheckArtifactJson(dataNeedAfter, contract, ideaId), [
    DATA_NEED_CHECK_MESSAGES.derivationPlanRequiresNoDataHandoff,
  ]);
  assert.deepEqual(dataNeedAfter.inputs, dataNeed.inputs);
  assert.equal(dataNeedAfter.overallStatus, dataNeed.overallStatus);
  assert.equal(dataNeedAfter.recommendedNextStage, dataNeed.recommendedNextStage);
  assert.deepEqual(dataNeedAfter.blockers, dataNeed.blockers);
  assert.deepEqual(
    materializeDataNeedCheckArtifactJson(dataNeedAfter, contract, ideaId).artifactJson,
    dataNeedAfter,
  );

  const dataContract = readArchivedArtifact("1787774247871");
  const dataContractAfter = materializeDataContractArtifactJson(dataContract, dataNeedCheck, ideaId).artifactJson;
  // The archived contract predates the authorityDependencies schema (a structural rule the
  // hook must not satisfy on the API's behalf); every echo-class rule is satisfied.
  const remaining = validateDataContractArtifactJson(dataContractAfter, dataNeedCheck, ideaId);
  assert.deepEqual(
    remaining.filter((issue) => !/authorityDependencies/.test(issue)),
    [],
    `only the structural authorityDependencies rule may remain: ${remaining.join(" | ")}`,
  );
  assert.ok(
    validateDataContractArtifactJson(dataContract, dataNeedCheck, ideaId).some((issue) =>
      /must preserve every Data-Need Check/.test(issue),
    ),
    "the archived contract needed the verbatim-preservation completion",
  );
  assert.equal(dataContractAfter.status, dataContract.status);
  assert.equal(dataContractAfter.nextStage, dataContract.nextStage);
  assert.deepEqual(
    materializeDataContractArtifactJson(dataContractAfter, dataNeedCheck, ideaId).artifactJson,
    dataContractAfter,
  );

  const acquisition = readArchivedArtifact("1787774247872");
  const acquisitionAfter = materializeDataAutoAcquisitionArtifactJson(acquisition, dataNeedCheck).artifactJson;
  assert.deepEqual(validateDataAutoAcquisitionArtifactJson(acquisitionAfter, dataNeedCheck, ideaId), []);
  assert.equal(acquisitionAfter.status, acquisition.status);
  assert.equal(acquisitionAfter.nextStageRecommendation, acquisition.nextStageRecommendation);
  assert.deepEqual(
    materializeDataAutoAcquisitionArtifactJson(acquisitionAfter, dataNeedCheck).artifactJson,
    acquisitionAfter,
  );
  assert.deepEqual(
    fs.readFileSync(dataNeedResponsePath),
    dataNeedResponseBytes,
    "the historical API response bytes remain unchanged",
  );
});
