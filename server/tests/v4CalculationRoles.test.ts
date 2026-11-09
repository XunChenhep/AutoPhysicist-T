/** Run 9 role/claim and review-status diagnostics (fixes 9, 10, 20): synthetic rule checks only; no provider dispatch, filesystem research or network. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent, validateResearchStageDisposition, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { validDetailedValidation } from "../src/v4/scientificValidationDiagnostics.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { researchArtifact, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureReceipt, researchFixtureRequest,
  researchFixtureVerifiedIds } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

const provider = () => fixedManualProvider("test-only-author");
function rehash(artifact: V4Artifact) { artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256; }
/** Accepted synthetic upstream through the stage before `target`, with the selected-source ledger marker the typed source-use capability requires. */
function upstream(target: string): V4Artifact[] {
  const artifacts = researchFixtureInitialArtifacts(), ledger = researchArtifact(artifacts, "source_formula_ledger")!;
  Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded" }); rehash(ledger);
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === target) return artifacts;
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  throw new Error(`Unknown synthetic target ${target}`);
}
function nativeRequest(stageId: string, artifacts: V4Artifact[]): V4ProviderRequest {
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts), dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING, responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING, evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING,
    manualProvider: provider() };
  request.preparedInput = manualResearchProtocol.prepare(request);
  return request;
}
function direct(request: V4ProviderRequest, result: V4StageResult): Record<string, unknown> {
  return { action: result.disposition, read: "all", reason: result.decision.summary,
    ...(request.stageId === "derivation_review" ? { reviewComplete: true } : {}),
    ...structuredClone(result.artifacts[0].content),
    ...(request.stageId === "derivation_review" ? { reviewedArtifactIds: "all_required" } : {}) };
}
function nativeFixture(stageId: string) {
  const artifacts = upstream(stageId), request = nativeRequest(stageId, artifacts);
  return { artifacts, request, body: direct(request, providedResearchTestResult(request)) };
}
function detail(body: Record<string, unknown>, request: V4ProviderRequest) {
  const got = manualResearchProtocol.validateDetailed!(decodeManualResearchResponse(JSON.stringify(body), request), request);
  assert.equal(validDetailedValidation(got), true);
  assert.deepEqual(got.issues, manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(body), request), request));
  return got;
}
const codes = (got: ReturnType<typeof detail>) => got.findings.map(finding => finding.code);
const calculations = (body: Record<string, unknown>) => rows(body.calculations);
const diagnostic = (claimIds: string[]) => ({ id: "KD", claimIds, objective: "Synthetic non-claim diagnostic of the available toy formula.",
  requiredDataNeedIds: [], acceptanceCriterion: "Disclose the result only; never claim evidence.", executionRole: "diagnostic_only" });

test("a diagnostic_only calculation with claimIds [] is accepted at Calculation Need Check without any finding", () => {
  const f = nativeFixture("calculation_need_check");
  assert.equal(f.body.status, "calculation_required");
  f.body.calculations = [...calculations(f.body), diagnostic([])];
  const got = detail(f.body, f.request);
  assert.deepEqual(got.issues, []); assert.deepEqual(got.findings, []);
});

test("a diagnostic_only calculation naming a retained claim emits diagnostic_calculation_claims bound to that claim", () => {
  const f = nativeFixture("calculation_need_check");
  f.body.calculations = [...calculations(f.body), diagnostic(["C1"])];
  const got = detail(f.body, f.request);
  assert.deepEqual(codes(got), ["diagnostic_calculation_claims"]);
  assert.equal(got.findings[0].path, "/calculations/1/executionRole");
  assert.deepEqual(got.findings[0].relatedIds, ["C1"]);
  assert.match(got.findings[0].message, /Diagnostic calculation KD cannot serve retained claims \[C1\]/);
  assert.match(got.findings[0].message, /set its claimIds to \[\]/);
  assert.equal(got.findings[0].category, "scientific_consistency");
});

test("a required calculation with claimIds [] emits required_calculation_unclaimed saying it names no claim", () => {
  const f = nativeFixture("calculation_need_check");
  calculations(f.body)[0].claimIds = [];
  const got = detail(f.body, f.request);
  assert.deepEqual(codes(got), ["required_calculation_unclaimed"]);
  assert.equal(got.findings[0].path, "/calculations/0/claimIds");
  assert.deepEqual(got.findings[0].relatedIds, []);
  assert.match(got.findings[0].message, /Required calculation K1 names no claim \(claimIds is empty; only diagnostic_only calculations use \[\]\)/);
  calculations(f.body)[0].claimIds = ["C1"]; calculations(f.body)[0].executionRole = "required";
  assert.deepEqual(detail(f.body, f.request).findings, []);
});

test("a passed Derivation Review with an unresolved check emits review_pass_adverse_checks; a conditional step assessment emits review_pass_step_support", () => {
  const f = nativeFixture("derivation_review");
  assert.deepEqual(detail(f.body, f.request).findings, []);
  const adverse = structuredClone(f.body); rows(adverse.checks)[0].status = "unresolved";
  const got = detail(adverse, f.request);
  assert.deepEqual(codes(got), ["review_pass_adverse_checks"]);
  assert.equal(got.findings[0].path, "/status");
  assert.match(got.findings[0].message, /A passed review cannot retain failed or unresolved checks or blocking issues/);
  assert.doesNotMatch(got.findings[0].message, /excluded diagnostic checks/, "the computation-review quarantine clause does not apply to derivation review");
  const conditional = structuredClone(f.body); rows(conditional.planStepAssessments)[0].targetConsequence = "conditional";
  const step = detail(conditional, f.request);
  assert.ok(codes(step).includes("review_pass_step_support"), codes(step).join(","));
  const finding = step.findings.find(item => item.code === "review_pass_step_support")!;
  assert.equal(finding.path, "/status");
  assert.match(finding.message, /every planStepAssessment with algebra correct and targetConsequence supports/);
  const both = structuredClone(conditional); rows(both.checks)[0].status = "unresolved";
  assert.deepEqual([...new Set(codes(detail(both, f.request)))].sort(), ["review_pass_adverse_checks", "review_pass_step_support"]);
  const honest = structuredClone(both); honest.status = "inconclusive"; honest.scopeChanges = [];
  assert.deepEqual(detail(honest, f.request).findings, [], "an honest nonpass status carries no pass-status finding");
});

for (const role of ["load_bearing", "supporting"]) test(`a ${role} source that is reference_only in every planned step passes Derivation Execution with downstreamUses []`, () => {
  const f = nativeFixture("derivation_execution"), closure = rows(rec(f.body.analysis).sourceDependencyClosure)[0], step = rows(f.body.stepResults)[0];
  closure.dependencyRole = role; closure.downstreamUses = [];
  rec(f.body.analysis).sourceUseAssessments = [{ planStepId: step.planStepId, sourceEntryIds: [closure.sourceEntryId], use: "reference_only",
    reason: "The relation is transcribed for notation only; the step's algebra does not depend on it logically." }];
  const got = detail(f.body, f.request);
  assert.deepEqual(got.issues, []); assert.deepEqual(got.findings, []);
  const accepted = decodeManualResearchResponse(JSON.stringify(f.body), f.request).artifacts[0].content;
  assert.deepEqual(rows(rec(accepted.analysis).sourceDependencyClosure)[0].downstreamUses, []);
  assert.equal(rows(rec(accepted.analysis).sourceDependencyClosure)[0].dependencyRole, role);
});

test("a load_bearing source with downstreamUses [] and no reference-only pair is still rejected", () => {
  const f = nativeFixture("derivation_execution"), closure = rows(rec(f.body.analysis).sourceDependencyClosure)[0];
  closure.dependencyRole = "load_bearing"; closure.downstreamUses = [];
  const issues = manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(f.body), f.request), f.request);
  assert.match(issues.join("\n"), /must contain a non-empty array field downstreamUses|downstream step uses/);
  const partial = structuredClone(f.body), plan = researchArtifact(f.artifacts, "derivation_plan")!;
  plan.content.steps = [...rows(plan.content.steps), { ...structuredClone(rows(plan.content.steps)[0]), id: "D-2", objective: "Second synthetic use of the same source." }];
  rehash(plan);
  const request = nativeRequest("derivation_execution", f.artifacts), step = rows(partial.stepResults)[0];
  partial.stepResults = [step, { ...structuredClone(step), planStepId: "D-2" }];
  rec(partial.analysis).coverageManifest = [...rows(rec(partial.analysis).coverageManifest), { ...structuredClone(rows(rec(partial.analysis).coverageManifest)[0]), planStepId: "D-2" }];
  rec(partial.analysis).sourceUseAssessments = [{ planStepId: "D-1", sourceEntryIds: [closure.sourceEntryId], use: "reference_only", reason: "Notation only in the first step." }];
  const closurePartial = rows(rec(partial.analysis).sourceDependencyClosure)[0]; closurePartial.dependencyRole = "load_bearing"; closurePartial.downstreamUses = [];
  assert.match(manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(partial), request), request).join("\n"),
    /must contain a non-empty array field downstreamUses|downstream step uses/, "one reference-only pair does not exempt a source still planned for logical use elsewhere");
});

interface StageCase { result: V4StageResult; request: V4ProviderRequest; context: ResearchValidationContext }
const WALK = ["calculation_need_check", "programming_plan", "program_data_preparation", "computation_review"];
/** Mirrors v4EvidenceIntegrity's diagnostic branch, but the diagnostic serves no claim at all: KD claimIds [] -> OD contract claimIds [] -> OD excluded_from_claims. */
function walk(): Map<string, StageCase> {
  const artifacts = researchFixtureInitialArtifacts(), cases = new Map<string, StageCase>();
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "program_execution") {
      const receipt = researchFixtureReceipt(artifacts), body = rec(receipt.content.record), text = '{"diagnostic":1}\n';
      body.outputs = [...rows(body.outputs), { outputId: "OD", relativePath: "outputs/diagnostic.json", text, contentBase64: Buffer.from(text).toString("base64"),
        bytes: Buffer.byteLength(text), sha256: executionHash(text) }];
      delete body.receiptSha256; body.receiptSha256 = executionHash(executionCanonical(body));
      receipt.sha256 = executionHash(executionCanonical(receipt.content));
      // The protocol path admits only a mechanically recorded engine receipt; the synthetic bytes are otherwise identical.
      artifacts.push({ ...receipt, author: "local_mechanical" });
    }
    const plain = researchFixtureRequest(stageId, structuredClone(artifacts));
    const request: V4ProviderRequest = WALK.includes(stageId)
      ? { ...plain, evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING, responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING, manualProvider: provider() } : plain;
    if (WALK.includes(stageId)) request.preparedInput = manualResearchProtocol.prepare(request);
    const result = providedResearchTestResult(request), c = result.artifacts[0].content;
    if (stageId === "calculation_need_check") c.calculations = [...rows(c.calculations), diagnostic([])];
    if (stageId === "programming_plan") {
      c.calculationIds = ["K1", "KD"];
      c.algorithms = [...rows(c.algorithms), { ...structuredClone(rows(c.algorithms)[0]), calculationId: "KD", outputs: ["OD"] }];
      const source = request.artifacts.find(a => a.kind === "source_formula_ledger")!;
      for (const algorithm of rows(c.algorithms)) algorithm.sourceBindings = [{ artifactId: source.id, sha256: source.sha256, locator: "/equations/0" }];
    }
    if (stageId === "program_data_preparation")
      rec(c.programPackage).outputContracts = [...rows(rec(c.programPackage).outputContracts), { id: "OD", relativePath: "diagnostic.json", kind: "json", claimIds: [] }];
    if (stageId === "program_execution")
      c.outputAssessments = [...rows(c.outputAssessments), { outputId: "OD", status: "present", reason: "Actual synthetic diagnostic receipt output.", evidenceIds: ["external:receipt"] }];
    if (stageId === "computation_review") {
      c.reviewedArtifactIds = [...c.reviewedArtifactIds as string[], "programming_plan:programming_plan", "calculation_need_check:calculation_need_check"];
      for (const assessment of rows(c.outputAssessments)) Object.assign(assessment, { evidenceUse: "eligible_for_claims", evidenceUseReason: "Exact toy result with valid source and controls." });
      c.outputAssessments = [...rows(c.outputAssessments), { ...structuredClone(rows(c.outputAssessments)[0]), outputId: "OD", status: "validated",
        evidenceUse: "excluded_from_claims", evidenceUseReason: "Diagnostic-only observation that serves no claim; disclosed, never evidence." }];
    }
    cases.set(stageId, { result, request, context: { artifacts: request.artifacts, readArtifactIds: request.artifacts.map(a => a.id),
      verifiedExternalEvidenceIds: researchFixtureVerifiedIds(request.artifacts), allowSupplementaryOutputs: true, allowEvidenceIntegrity: true } });
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, c, stageId));
    if (stageId === "computation_review") break;
  }
  return cases;
}
const walked = walk();

for (const stageId of [...WALK.slice(0, 3), "program_execution", "computation_review"])
  test(`end-to-end unclaimed diagnostic: ${stageId} validates with the evidence-integrity extension`, () => {
    const item = structuredClone(walked.get(stageId)!), content = item.result.artifacts[0].content;
    assert.deepEqual(validateResearchStageContent(stageId, content, item.context), []);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
    if (WALK.includes(stageId)) assert.deepEqual(manualResearchProtocol.validate(item.result, item.request), []);
  });

test("the unclaimed diagnostic walk keeps the diagnostic bound to no claim at every stage", () => {
  const cnc = walked.get("calculation_need_check")!.result.artifacts[0].content;
  assert.deepEqual(rows(cnc.calculations).find(row => row.id === "KD")!.claimIds, []);
  const pdp = rec(walked.get("program_data_preparation")!.result.artifacts[0].content.programPackage);
  assert.deepEqual(rows(pdp.outputContracts).find(row => row.id === "OD")!.claimIds, []);
  const review = structuredClone(walked.get("computation_review")!), assessment = rows(review.result.artifacts[0].content.outputAssessments).find(row => row.outputId === "OD")!;
  assert.equal(assessment.evidenceUse, "excluded_from_claims");
  assessment.evidenceUse = "eligible_for_claims";
  assert.match(validateResearchStageContent("computation_review", review.result.artifacts[0].content, review.context).join(" "), /excluded_from_claims/);
});
