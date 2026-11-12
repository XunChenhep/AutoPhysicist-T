import assert from "node:assert/strict";
import test from "node:test";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent, validateResearchStageDisposition, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { computationEvidenceUseIssues, synthesisEvidenceUseIssues } from "../src/v4/scientificEvidenceIntegrity.js";
import { researchAuthoringGuidance } from "../src/v4/researchAuthoringGuidance.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureReceipt, researchFixtureRequest,
  researchFixtureVerifiedIds } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4StageResult } from "../src/v4/types.js";

interface StageCase { result: V4StageResult; context: ResearchValidationContext }
const rehash = (artifact: V4Artifact) => { artifact.sha256 = executionHash(executionCanonical(artifact.content)); };
function fixture(diagnostic = false): Map<string, StageCase> {
  const artifacts = researchFixtureInitialArtifacts(), cases = new Map<string, StageCase>();
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "program_execution") {
      const receipt = researchFixtureReceipt(artifacts), body = rec(receipt.content.record);
      if (diagnostic) {
        const text = '{"diagnostic":1}\n';
        body.outputs = [...rows(body.outputs), { outputId: "OD", relativePath: "outputs/diagnostic.json", text,
          contentBase64: Buffer.from(text).toString("base64"), bytes: Buffer.byteLength(text), sha256: executionHash(text) }];
        delete body.receiptSha256; body.receiptSha256 = executionHash(executionCanonical(body)); rehash(receipt);
      }
      artifacts.push(receipt);
    }
    const request = researchFixtureRequest(stageId, structuredClone(artifacts)), result = providedResearchTestResult(request), c = result.artifacts[0].content;
    if (stageId === "research_target_contract" && diagnostic) {
      const contract = rec(c.claimEvidenceContract);
      contract.claims = [...rows(contract.claims), { id: "C3", role: "optional", statement: "Optional comparison.", dependencyIds: ["X3"],
        successCriterion: "Declared optional comparison", evidenceRequirementIds: ["R6"] }];
      contract.dependencies = [...rows(contract.dependencies), { id: "X3", kind: "computation", description: "Optional computation.", dependsOn: ["A1"], status: "unresolved", evidenceIds: [] }];
      contract.obligations = [...rows(contract.obligations), { id: "R6", type: "computation", claimIds: ["C3"], description: "Optional comparison.", acceptanceCriterion: "Declared independent comparison." }];
    }
    if (stageId === "data_auto_acquisition" && diagnostic)
      c.scopeChanges = [{ kind: "claim", id: "C3", status: "withdrawn", reason: "No admitted comparison evidence; not retained.", evidenceIds: [] }];
    if (stageId === "calculation_need_check" && diagnostic)
      c.calculations = [...rows(c.calculations), { id: "KD", claimIds: ["C3"], objective: "Non-claim synthetic diagnostic with actual available formula.",
        requiredDataNeedIds: [], acceptanceCriterion: "Disclose result only, never evidence for C3.", executionRole: "diagnostic_only" }];
    if (stageId === "programming_plan") {
      if (diagnostic) {
        c.calculationIds = ["K1", "KD"];
        c.algorithms = [...rows(c.algorithms), { ...structuredClone(rows(c.algorithms)[0]), calculationId: "KD", outputs: ["OD"] }];
      }
      const source = request.artifacts.find(a => a.kind === "source_formula_ledger")!;
      for (const algorithm of rows(c.algorithms)) algorithm.sourceBindings = [{ artifactId: source.id, sha256: source.sha256, locator: "/equations/0" }];
    }
    if (stageId === "program_data_preparation" && diagnostic)
      rec(c.programPackage).outputContracts = [...rows(rec(c.programPackage).outputContracts), { id: "OD", relativePath: "diagnostic.json", kind: "json", claimIds: ["C3"] }];
    if (stageId === "program_execution" && diagnostic)
      c.outputAssessments = [...rows(c.outputAssessments), { outputId: "OD", status: "present", reason: "Actual synthetic test receipt.", evidenceIds: ["external:receipt"] }];
    if (stageId === "computation_review") {
      c.reviewedArtifactIds = [...c.reviewedArtifactIds as string[], "programming_plan:programming_plan", "calculation_need_check:calculation_need_check"];
      for (const assessment of rows(c.outputAssessments)) Object.assign(assessment, { evidenceUse: "eligible_for_claims", evidenceUseReason: "Exact toy result with valid source and controls." });
      if (diagnostic) c.outputAssessments = [...rows(c.outputAssessments), { ...structuredClone(rows(c.outputAssessments)[0]), outputId: "OD",
        status: "unresolved", evidenceUse: "excluded_from_claims", evidenceUseReason: "C3 was withdrawn; quarantined numerical observation, not comparative evidence." }];
    }
    if (stageId === "evidence_synthesis" && diagnostic) {
      c.claimAssessments = [...rows(c.claimAssessments), { claimId: "C3", status: "withdrawn", reason: "Quarantined comparison.", evidenceIds: [] }];
      const obligation = rows(c.obligationAssessments).find(row => row.obligationId === "R6")!;
      obligation.status = "withdrawn"; obligation.evidenceIds = [];
    }
    cases.set(stageId, { result, context: { artifacts: request.artifacts, readArtifactIds: request.artifacts.map(a => a.id),
      verifiedExternalEvidenceIds: researchFixtureVerifiedIds(request.artifacts), allowSupplementaryOutputs: true, allowEvidenceIntegrity: true } });
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, c, stageId));
    if (stageId === "evidence_synthesis") break;
  }
  return cases;
}
const normal = fixture(), diagnostic = fixture(true);
const copy = (stage: string, branch = normal) => structuredClone(branch.get(stage)!);
const content = (item: StageCase) => item.result.artifacts[0].content;
const upstream = (item: StageCase, kind: string) => item.context.artifacts.find(a => a.kind === kind)!;
const validate = (stage: string, item: StageCase) => validateResearchStageContent(stage, content(item), item.context);

test("new creation-bound schemas are additive; default historical schemas and hashes are unchanged", () => {
  const before = JSON.stringify(RESEARCH_STAGE_SCHEMAS);
  for (const stage of ["calculation_need_check", "programming_plan", "computation_review"]) {
    assert.equal(researchStageSchema(stage), RESEARCH_STAGE_SCHEMAS[stage]);
    assert.notEqual(researchStageSchema(stage, true, true), researchStageSchema(stage, true));
    assert.ok(Object.isFrozen(researchStageSchema(stage, true, true).content));
  }
  assert.equal(JSON.stringify(RESEARCH_STAGE_SCHEMAS), before);
  assert.equal(researchStageSchema("programming_plan").content.properties!.algorithms.items!.properties!.sourceBindings, undefined);
  const item = copy("programming_plan"); item.context.allowEvidenceIntegrity = false;
  assert.match(validate("programming_plan", item).join(" "), /sourceBindings is not a declared/);
  for (const algorithm of rows(content(item).algorithms)) delete algorithm.sourceBindings;
  assert.deepEqual(validate("programming_plan", item), []);
});

for (const stage of ["calculation_need_check", "programming_plan", "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis"])
  test(`normal ${stage} passes with source and output-use bindings in the same existing response`, () => {
    const item = copy(stage); assert.deepEqual(validate(stage, item), []);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
  });

for (const stage of ["calculation_need_check", "programming_plan", "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis"])
  test(`isolated withdrawn-only diagnostic ${stage} can continue without certifying quarantined evidence`, () => {
    const item = copy(stage, diagnostic); assert.deepEqual(validate(stage, item), []);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
  });

test("Run 4 stale withdrawn-only calculation is rejected before freezing; removal or honest diagnostic preserves the valid branch", () => {
  const item = copy("calculation_need_check", diagnostic), calculation = rows(content(item).calculations)[1];
  delete calculation.executionRole;
  assert.match(validate("calculation_need_check", item).join(" "), /only withdrawn\/blocked claims/);
  content(item).calculations = rows(content(item).calculations).slice(0, 1);
  content(item).unresolvedObligations = ["R3", "R6"];
  assert.deepEqual(validate("calculation_need_check", item), []);
});

test("old prepared CNC requests preserve the historical schema/validation rather than retroactively adopting integrity rules", () => {
  const item = copy("calculation_need_check", diagnostic);
  item.context.allowEvidenceIntegrity = false;
  delete rows(content(item).calculations)[1].executionRole;
  assert.deepEqual(validate("calculation_need_check", item), []);
});

for (const status of ["missing", "invalid", "unresolved"])
  test(`Run 4 required data ${status} cannot become executable by labelling its calculation diagnostic_only`, () => {
    const item = copy("calculation_need_check", diagnostic);
    upstream(item, "data_need_check").content.inputs = [{ id: "D2" }];
    upstream(item, "data_intake_validation").content.validations = [{ dataNeedId: "D2", status }];
    rows(content(item).calculations)[1].requiredDataNeedIds = ["D2"];
    assert.match(validate("calculation_need_check", item).join(" "), /diagnostic_only cannot invent missing inputs/);
    content(item).status = "blocked";
    assert.deepEqual(validate("calculation_need_check", item), []);
    item.result.disposition = "advance";
    assert.match(validateResearchStageDisposition(item.result, item.context).join(" "), /Nonpass scientific status/);
  });

test("required available input accepts; retained diagnostic reclassification does not", () => {
  const item = copy("calculation_need_check");
  upstream(item, "data_need_check").content.inputs = [{ id: "D1" }];
  upstream(item, "data_intake_validation").content.validations = [{ dataNeedId: "D1", status: "usable" }];
  rows(content(item).calculations)[0].requiredDataNeedIds = ["D1"];
  assert.deepEqual(validate("calculation_need_check", item), []);
  rows(content(item).calculations)[0].executionRole = "diagnostic_only";
  assert.match(validate("calculation_need_check", item).join(" "), /cannot serve retained claims/);
});

test("no-calculation cannot disguise a missing retained input or a frozen computation obligation", () => {
  const item = copy("calculation_need_check");
  content(item).status = "no_calculation_required"; content(item).calculations = []; content(item).unresolvedObligations = [];
  upstream(item, "data_need_check").content.inputs = [{ id: "D2", obligationIds: ["R1"] }];
  upstream(item, "data_intake_validation").content.validations = [{ dataNeedId: "D2", status: "missing" }];
  assert.match(validate("calculation_need_check", item).join(" "), /cannot bypass retained input D2/);
  assert.match(validate("calculation_need_check", item).join(" "), /retained frozen computational obligation/);
});

for (const [label, mutate, pattern] of [
  ["previous task reading ID", (binding: Record<string, unknown>) => { binding.artifactId = "reading:run3-only"; }, /previous task's reading ID/],
  ["wrong immutable hash", (binding: Record<string, unknown>) => { binding.sha256 = "0".repeat(64); }, /immutable artifact hash/],
  ["invented locator", (binding: Record<string, unknown>) => { binding.locator = "/equations/999"; }, /does not resolve/],
  ["paper prose locator", (binding: Record<string, unknown>) => { binding.locator = "Table 2"; }, /does not resolve/],
] as const) test(`Programming Plan rejects ${label}`, () => {
  const item = copy("programming_plan"); mutate(rows(rows(content(item).algorithms)[0].sourceBindings)[0]);
  assert.match(validate("programming_plan", item).join(" "), pattern);
});

/** DEFECT A, blind-API run of 2026-09-19 at programming_plan. Intake adjudicates data NEEDS, so
 *  validations[].evidenceArtifactIds is the citation list of what its author READ, not a dependence list:
 *  three honestly-missing needs cited the Source Ledger because reading the Ledger is how their absence was
 *  established, and every algorithm binding to that Ledger was then refused. The trigger is now the frozen
 *  Data Contract's own relation - this artifact IS that need's contracted numeric_payload dataset - which
 *  the binding author cannot write. These pin both directions; the honesty case fails before the change. */
const DATASET_IDENTITY = "https://example.org/dataset/table3.csv";
function intakeAdmission(options: { requiredAccess?: string; status?: string; cite?: boolean; accessLevel?: string;
  alsoContractedFullText?: boolean; bindLedgerAsPayload?: boolean } = {}): string[] {
  const item = copy("programming_plan"), ledger = upstream(item, "source_formula_ledger");
  const dataset = item.context.artifacts.find(a => a.id === "external:method")!;
  Object.assign(rec(dataset.content.record), { sourceIdentity: DATASET_IDENTITY, accessLevel: options.accessLevel ?? "numeric_payload" });
  rehash(dataset);
  const identity = options.bindLedgerAsPayload ? ledger.id : DATASET_IDENTITY;
  const cited = options.cite ? [options.bindLedgerAsPayload ? ledger.id : dataset.id] : [];
  upstream(item, "data_need_check").content.inputs = [{ id: "D2" }, ...(options.alsoContractedFullText ? [{ id: "D3" }] : [])];
  upstream(item, "data_contract").content.requirements = [
    { dataNeedId: "D2", sourceIdentity: identity, requiredAccess: options.requiredAccess ?? "numeric_payload" },
    ...(options.alsoContractedFullText ? [{ dataNeedId: "D3", sourceIdentity: identity, requiredAccess: "full_text" }] : []),
  ];
  upstream(item, "data_intake_validation").content.validations = [
    { dataNeedId: "D2", status: options.status ?? "missing", evidenceArtifactIds: cited },
    ...(options.alsoContractedFullText ? [{ dataNeedId: "D3", status: "missing", evidenceArtifactIds: [] }] : []),
  ];
  if (!options.bindLedgerAsPayload)
    rows(content(item).algorithms)[0].sourceBindings = [{ artifactId: dataset.id, sha256: dataset.sha256, locator: "/record/text" }];
  return validate("programming_plan", item);
}

test("an artifact an adverse Intake row merely cited is not condemned; citation is reading, not dependence", () => {
  const item = copy("programming_plan"), ledger = upstream(item, "source_formula_ledger");
  upstream(item, "data_need_check").content.inputs = [{ id: "D2" }];
  upstream(item, "data_contract").content.requirements = [{ dataNeedId: "D2", sourceIdentity: DATASET_IDENTITY, requiredAccess: "numeric_payload" }];
  upstream(item, "data_intake_validation").content.validations = [
    { dataNeedId: "D2", status: "missing", evidenceArtifactIds: [ledger.id, "external:method", "data_contract:data_contract"] }];
  assert.deepEqual(validate("programming_plan", item), []);
});

test("the contracted numeric_payload dataset of an adverse need is refused even when no Intake row cites it", () => {
  assert.match(intakeAdmission({ cite: false }).join(" "),
    /source external:method is the contracted numeric_payload dataset of data need\(s\) \["D2"\] and no Intake record admits any of them usable \(\["missing"\]\)/);
});

test("under-declaring the dataset's own accessLevel cannot switch the intake-admission refusal off", () => {
  for (const accessLevel of ["abstract", "metadata", "none", "full_text"])
    assert.match(intakeAdmission({ accessLevel, cite: true }).join(" "), /contracted numeric_payload dataset/, accessLevel);
});

test("a usable verdict on the contracted need admits the binding", () => {
  assert.deepEqual(intakeAdmission({ status: "usable", cite: true }), []);
});

test("a document the frozen contract itself also contracts at full_text is not condemned as a dataset", () => {
  assert.deepEqual(intakeAdmission({ accessLevel: "full_text", alsoContractedFullText: true, cite: true }), []);
});

test("a need contracted at full_text does not condemn its own document", () => {
  assert.deepEqual(intakeAdmission({ requiredAccess: "full_text", accessLevel: "full_text", cite: true }), []);
});

test("the Ledger is refused only where the contract names the Ledger itself as a numeric payload", () => {
  assert.match(intakeAdmission({ bindLedgerAsPayload: true }).join(" "), /contracted numeric_payload dataset/);
});

test("source binding requires actual complete current read and valid underlying bytes, not just hash label", () => {
  const item = copy("programming_plan"), source = upstream(item, "source_formula_ledger");
  item.context.readArtifactIds = item.context.readArtifactIds.filter(id => id !== source.id);
  assert.match(validate("programming_plan", item).join(" "), /admitted complete current input/);
  item.context.readArtifactIds = [...item.context.readArtifactIds, source.id]; source.content.equations = [];
  assert.match(validate("programming_plan", item).join(" "), /immutable artifact hash/);
});

test("an actually supplied admitted text source resolves under /record, while an unread resource or fake reading note does not", () => {
  const item = copy("programming_plan"), source = item.context.artifacts.find(a => a.id === "external:method")!;
  const algorithm = rows(content(item).algorithms)[0];
  algorithm.sourceBindings = [{ artifactId: source.id, sha256: source.sha256, locator: "/record/text" }];
  assert.deepEqual(validate("programming_plan", item), []);
  rec(source.content.record).schemaVersion = "v4-full-text-resource-v1"; rehash(source);
  rows(algorithm.sourceBindings)[0].sha256 = source.sha256;
  assert.match(validate("programming_plan", item).join(" "), /lacks a valid complete supplied reading/);
  const fake = researchFixtureArtifact("full_text_reading_note", { notes: [], summary: "No controller bound reading occurred." });
  item.context.artifacts = [...item.context.artifacts, fake]; item.context.readArtifactIds = [...item.context.readArtifactIds, fake.id];
  algorithm.sourceBindings = [{ artifactId: fake.id, sha256: fake.sha256, locator: "/summary" }];
  assert.match(validate("programming_plan", item).join(" "), /lacks a valid complete supplied reading/);
});

test("sourceBindings does not manufacture runtime files or execute a blocked Calculation-Need record", () => {
  const item = copy("programming_plan");
  assert.deepEqual(rows(content(item).algorithms)[0].inputDataNeedIds, []);
  assert.deepEqual(validate("programming_plan", item), []);
  upstream(item, "calculation_need_check").content.status = "blocked";
  assert.match(validate("programming_plan", item).join(" "), /cannot execute a blocked/);
});

test("Program Data Preparation cannot execute blocked work or attach a diagnostic to an unrelated retained claim", () => {
  const item = copy("program_data_preparation", diagnostic);
  rows(rec(content(item).programPackage).outputContracts)[1].claimIds = ["C1"];
  assert.match(validate("program_data_preparation", item).join(" "), /cannot introduce a claim outside/);
  upstream(item, "calculation_need_check").content.status = "blocked";
  assert.match(validate("program_data_preparation", item).join(" "), /cannot execute a blocked/);
});

test("Computation Review cannot quarantine a decisive retained output or detach it from its algorithm claim binding", () => {
  const item = copy("computation_review"); rows(content(item).outputAssessments)[0].evidenceUse = "excluded_from_claims";
  assert.match(validate("computation_review", item).join(" "), /decisive for retained/);
  rows(rec(upstream(item, "program_data_preparation").content.programPackage).outputContracts)[0].claimIds = [];
  assert.match(validate("computation_review", item).join(" "), /decisive for retained/);
});

for (const [reviewStatus, outputStatus] of [["failed", "invalid"], ["inconclusive", "unresolved"], ["inconclusive", "validated"]])
  test(`honest decisive ${outputStatus} output has a legal ${reviewStatus} scientific closure without false support or exclusion`, () => {
    const item = copy("computation_review"), c = content(item), assessment = rows(c.outputAssessments)[0];
    c.status = reviewStatus; c.scopeChanges = [];
    assessment.status = outputStatus; assessment.evidenceUse = "unresolved_for_claims";
    assessment.evidenceUseReason = "The retained decisive result is invalid, incomplete or lacks usable provenance; preserve the real gap.";
    rows(c.checks)[0].status = reviewStatus === "failed" ? "failed" : "unresolved";
    c.blockingIssues = ["The decisive retained result does not support the frozen scientific claim."];
    item.result.disposition = "close_evidence_insufficient"; item.result.decision.reviewStatus = "complete";
    assert.deepEqual(validate("computation_review", item), []);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
    c.scopeChanges = [{ kind: "dependency", id: "X1", status: "supported", reason: "Must not pass", evidenceIds: ["external:receipt"] }];
    assert.match(validate("computation_review", item).join(" "), /nonpass review cannot discharge/);
  });

test("numerically validated but unresolved claim-evidence provenance cannot acquire a passed Computation Review", () => {
  const item = copy("computation_review");
  rows(content(item).outputAssessments)[0].evidenceUse = "unresolved_for_claims";
  assert.match(validate("computation_review", item).join(" "), /still has unresolved_for_claims evidence/);
});

test("a validated but quarantined diagnostic remains excluded, and cannot acquire computational support", () => {
  const item = copy("computation_review", diagnostic), assessment = rows(content(item).outputAssessments)[1];
  assessment.status = "validated"; assert.deepEqual(validate("computation_review", item), []);
  assessment.evidenceUse = "eligible_for_claims";
  assert.match(validate("computation_review", item).join(" "), /must be explicitly excluded_from_claims/);
  assessment.evidenceUse = "excluded_from_claims";
  content(item).scopeChanges = [...rows(content(item).scopeChanges), { kind: "dependency", id: "X3", status: "supported", reason: "Wrongly counted diagnostic", evidenceIds: ["external:receipt"] }];
  assert.match(validate("computation_review", item).join(" "), /cannot become supported through excluded/);
});

function addAdverseDiagnosticCheck(item: StageCase, subjectId = "OD", status = "failed") {
  const assessment = rows(content(item).outputAssessments).find(row => row.outputId === "OD")!;
  assessment.status = status === "failed" ? "invalid" : "unresolved";
  const check = { id: "check-isolated-diagnostic", subjectId, status, method: "Inspect the actual isolated diagnostic against its declared control.",
    finding: "The diagnostic failed or remains unresolved; preserve its adverse status and exclusion from all retained claims.",
    evidenceIds: ["external:receipt", "program_data_preparation:program_data_preparation"] };
  content(item).checks = [...rows(content(item).checks), check];
  return check;
}

for (const subjectId of ["OD", "KD"]) for (const status of ["failed", "unresolved"])
  test(`passed retained CR preserves an actual ${status} check bound exactly to quarantined ${subjectId}`, () => {
    const item = copy("computation_review", diagnostic); addAdverseDiagnosticCheck(item, subjectId, status);
    assert.deepEqual(validate("computation_review", item), []);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
    assert.equal(rows(content(item).checks).at(-1)!.status, status);
    assert.equal(rows(content(item).outputAssessments)[1].status, status === "failed" ? "invalid" : "unresolved");
    assert.equal(rows(content(item).scopeChanges).some(row => row.id === "X3" && row.status === "supported"), false);
  });

for (const subjectId of ["global", "C1", "C3", "X3", "unknown-output", "O1", "K1"])
  test(`quarantine never exempts a failed global/decisive/shared/claim/unmapped check ${subjectId}`, () => {
    const item = copy("computation_review", diagnostic); addAdverseDiagnosticCheck(item, subjectId);
    assert.match(validate("computation_review", item).join(" "), /cannot retain failed or unresolved checks/);
  });

test("quarantined failure exemption requires exact current evidence and an actually adverse matching output assessment", () => {
  const item = copy("computation_review", diagnostic), check = addAdverseDiagnosticCheck(item);
  check.evidenceIds = ["external:receipt"];
  assert.match(validate("computation_review", item).join(" "), /cannot retain failed or unresolved checks/);
  check.evidenceIds.push("program_data_preparation:program_data_preparation");
  rows(content(item).outputAssessments)[1].status = "validated";
  assert.match(validate("computation_review", item).join(" "), /cannot retain failed or unresolved checks/);
  rows(content(item).outputAssessments)[1].status = "invalid";
  content(item).blockingIssues = ["An actual global safety/scientific blocker remains."];
  assert.match(validate("computation_review", item).join(" "), /cannot retain failed or unresolved checks/);
});

test("a failed mixed diagnostic/retained calculation check or shared computational prerequisite is not exempt", () => {
  const item = copy("computation_review", diagnostic); addAdverseDiagnosticCheck(item, "KD");
  rows(upstream(item, "programming_plan").content.algorithms)[1].outputs = ["OD", "O1"];
  assert.match(validate("computation_review", item).join(" "), /cannot retain failed or unresolved checks/);
  rows(upstream(item, "programming_plan").content.algorithms)[1].outputs = ["OD"];
  const contract = rec(upstream(item, "research_contract_bundle").content.claimEvidenceContract);
  rows(contract.claims)[0].dependencyIds = [...rows(contract.claims)[0].dependencyIds as string[], "X3"];
  assert.match(validate("computation_review", item).join(" "), /cannot retain failed or unresolved checks/);
});

test("an isolated failed check cannot support its quarantined dependency even while the retained computation review passes", () => {
  const item = copy("computation_review", diagnostic); addAdverseDiagnosticCheck(item);
  content(item).scopeChanges = [...rows(content(item).scopeChanges), { kind: "dependency", id: "X3", status: "supported",
    reason: "Illicit quarantine support.", evidenceIds: ["external:receipt"] }];
  assert.match(validate("computation_review", item).join(" "), /cannot become supported through excluded/);
});

test("quarantine cannot bypass shared computation or minimum-contribution prerequisites", () => {
  const item = copy("computation_review", diagnostic), cec = rec(upstream(item, "research_contract_bundle").content.claimEvidenceContract);
  rows(cec.claims)[0].dependencyIds = [...rows(cec.claims)[0].dependencyIds as string[], "X3"];
  assert.match(computationEvidenceUseIssues(content(item), item.context).join(" "), /shared computational prerequisites/);
});

test("quarantine blocks transitive interpretation support in review and synthesis", () => {
  const item = copy("computation_review", diagnostic), cec = rec(upstream(item, "research_contract_bundle").content.claimEvidenceContract);
  cec.dependencies = [...rows(cec.dependencies), { id: "INTERP", kind: "derivation", dependsOn: ["X3"], status: "unresolved", evidenceIds: [] }];
  content(item).scopeChanges = [{ kind: "dependency", id: "INTERP", status: "supported", reason: "Illicit interpretation", evidenceIds: ["external:receipt"] }];
  assert.match(computationEvidenceUseIssues(content(item), item.context).join(" "), /transitive interpretation/);
  const es = copy("evidence_synthesis", diagnostic);
  const ec = rec(upstream(es, "research_contract_bundle").content.claimEvidenceContract);
  ec.dependencies = [...rows(ec.dependencies), { id: "INTERP", kind: "derivation", dependsOn: ["X3"], status: "unresolved", evidenceIds: [] }];
  content(es).dependencyAssessments = [...rows(content(es).dependencyAssessments), { dependencyId: "INTERP", status: "supported", evidenceIds: ["external:receipt"] }];
  assert.match(synthesisEvidenceUseIssues(content(es), es.context).join(" "), /cannot certify an excluded/);
});

test("synthesis cannot mark a quarantined branch's computation obligation fulfilled", () => {
  const item = copy("evidence_synthesis", diagnostic);
  rows(content(item).obligationAssessments).find(row => row.obligationId === "R6")!.status = "fulfilled";
  assert.match(validate("evidence_synthesis", item).join(" "), /cannot be fulfilled by an excluded/);
});

test("template guidance explains bindings, failed acquisition boundaries and evidence quarantine only for the new capability", () => {
  assert.doesNotMatch(researchAuthoringGuidance("computation_review", true, true, true).join(" "), /OUTPUT VALIDATION VERSUS EVIDENCE USE/);
  assert.match(researchAuthoringGuidance("computation_review", true, true, true, true).join(" "), /excluded_from_claims/);
  assert.match(researchAuthoringGuidance("programming_plan", true, true, true, true).join(" "), /artifact.content/);
  assert.match(researchAuthoringGuidance("calculation_need_check", true, true, true, true).join(" "), /cannot invent missing data/);
});
