/** Synthetic scientific declarations only. No network, provider, execution or durable research store. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { projectResearchScope, researchArtifact, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import type { V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-conditional-derivation-forward";
  private saved: V4Session | null = null;
  async create(session: V4Session) { assert.equal(this.saved, null); this.saved = structuredClone(session); }
  async read(id: string) { return this.saved?.id === id ? structuredClone(this.saved) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    assert.equal(next.revision, revision + 1); this.saved = structuredClone(next);
  }
  setup(edit: (state: V4Session) => void) {
    assert(this.saved); const next = structuredClone(this.saved); edit(next); next.revision++; this.saved = next;
  }
}
function requestFor(state: V4Session): V4ProviderRequest {
  const attempt = state.attempts.find(row => row.id === state.activeAttemptId); assert(attempt?.preparedInput);
  return { ...researchFixtureRequest(state.stageId, state.artifacts), sessionId: state.id, attemptId: attempt.id,
    kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject,
    preparedInput: attempt.preparedInput, manualProvider: state.manualProvider,
    dataDerivationAssessmentPolicy: state.dataDerivationAssessmentPolicy, forwardRuntimePolicy: state.forwardRuntimePolicy,
    dataSourceDiscoveryPolicy: state.dataSourceDiscoveryPolicy,
    flowHardeningPolicy: state.flowHardeningPolicy, evidenceIntegrityPolicy: state.evidenceIntegrityPolicy,
    responseRecoveryPolicy: state.responseRecoveryPolicy, sourceAssessmentPolicy: state.sourceAssessmentPolicy,
    repairIssues: state.repairIssues, remainingReadingBudget: { requests: 7, artifactAccess: 2, scientificRepairs: 2 } };
}
function direct(request: V4ProviderRequest): Record<string, unknown> {
  const result = providedResearchTestResult(request, { calculationRequired: true });
  return { action: result.disposition, read: "all", reason: result.decision.summary,
    ...structuredClone(result.artifacts[0].content) };
}
function validate(body: Record<string, unknown>, request: V4ProviderRequest) {
  const result = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}
async function setup(t: TestContext) {
  const store = new MemoryStore(); let providerCalls = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], now: () => 1_000_000,
    provider: { mode: "simulation", complete: async () => { providerCalls++; assert.fail("A provider is forbidden in this synthetic regression"); } } });
  t.after(() => { controller.dispose(); assert.equal(providerCalls, 0); });
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING,
    manualProvider: fixedManualProvider("test-only-author"),
    stopAfterStageId: "calculation_need_check", limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  const artifacts = researchFixtureInitialArtifacts();
  const ledger = researchArtifact(artifacts, "source_formula_ledger")!;
  Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded",
    equations: [{ id: "E1", sourceExactTex: "q=2r", assessmentStatus: "unassessed" }] });
  ledger.sha256 = researchFixtureArtifact(ledger.kind, ledger.content, ledger.stageId, ledger.id).sha256;
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "derivation_execution") break;
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts), { calculationRequired: true });
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  store.setup(state => {
    state.stageId = "derivation_execution";
    state.artifacts.push(...artifacts.filter(artifact => artifact.author !== "user_seed"));
    for (const stageId of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(state.stageId))) {
      state.stages[stageId].status = "accepted";
      state.stages[stageId].acceptedArtifactIds = state.artifacts.filter(artifact => artifact.stageId === stageId
        && stageContract(stageId).requiredArtifactKinds.includes(artifact.kind)).map(artifact => artifact.id);
    }
  });
  let sequence = 0;
  const advance = (state: V4Session) => controller.command(state.id, { action: "continue", requestId: `synthetic-conditional-continue-${++sequence}` });
  const submit = (state: V4Session, body: Record<string, unknown>) => {
    const request = requestFor(state);
    return controller.submitManual(state.id, { requestId: `synthetic-conditional-answer-${++sequence}`, attemptId: request.attemptId,
      inputFingerprint: request.inputFingerprint, promptSha256: request.preparedInput!.promptSha256, response: JSON.stringify(body) });
  };
  return { advance, submit, state: await advance(created) };
}
function conditionalDerivation(request: V4ProviderRequest) {
  const body = direct(request), analysis = rec(body.analysis);
  body.summary = "Synthetic exact arithmetic is conditional; the downstream numerical prerequisite is not validated.";
  body.limitations = ["Synthetic fixture only. Conditional algebra is not validated computation or unconditional target support."];
  body.scopeChanges = [];
  rows(body.stepResults)[0].status = "conditional";
  rows(body.stepResults)[0].conditionalSources = [{ sourceEntryId: "E1", assumption: "Assume the exact unassessed source relation q=2r only for this bounded implication, not as verified physical input." }];
  rows(body.stepResults)[0].fullArgument = "Under the unchanged stipulated q=2r, substitution gives q(3)=6; the frozen numerical validation is not performed, so this is conditional only.";
  rows(analysis.coverageManifest)[0].status = "unresolved";
  rows(analysis.coverageManifest)[0].unresolvedReason = "The conditional substitution does not discharge the complete target validation.";
  analysis.sourceUseAssessments = [{ planStepId: "D-1", sourceEntryIds: ["E1"], use: "logical_dependency",
    reason: "The test relation is an actual assumption in the conditional substitution, not a citation-only source." }];
  Object.assign(rows(analysis.sourceDependencyClosure)[0], { dependencyRole: "unresolved", sourceLocator: "/equations/0",
    reason: "The source remains unassessed; only the explicitly conditional implication is supplied." });
  return body;
}
function inconclusiveReview(request: V4ProviderRequest) {
  const body = direct(request), proof = researchArtifact(request.artifacts, "derivation_execution")!.id;
  Object.assign(body, { action: "close_evidence_insufficient", boundaryComplete: true, reviewComplete: true, status: "inconclusive",
    reviewedArtifactIds: "all_required", reviewMode: "fresh_context_same_model", reviewerIdentity: request.modelId,
    reason: "The complete synthetic conditional submission was reviewed; unchanged target support remains unproved.",
    summary: "Complete synthetic adverse review, not a passed derivation.", scopeChanges: [],
    evidence: [proof], issues: ["The target remains conditional; a new numerical result is not created by this review."],
    blockingIssues: ["Conditional target support remains unresolved."],
    checks: [{ id: "CHECK-CONDITIONAL", subjectId: "D-1", status: "unresolved", method: "Read and assess the complete synthetic argument.",
      finding: "The algebraic implication is correct under its stipulated premise, but the required validation has not occurred.", evidenceIds: [proof] }],
    planStepAssessments: [{ planStepId: "D-1", algebra: "correct", targetConsequence: "conditional",
      reason: "A conditional implication is not complete support of the unchanged target.", evidenceIds: [proof] }] });
  return body;
}
function blockedCalculationAssessment(request: V4ProviderRequest) {
  const body = direct(request), review = researchArtifact(request.artifacts, "derivation_review")!.id;
  Object.assign(body, { action: "close_evidence_insufficient", boundaryComplete: true, status: "blocked", scopeChanges: [],
    reason: "The complete synthetic computation-need assessment is blocked by unresolved reviewed prerequisites, not unnecessary work.",
    summary: "The computational obligation remains required but not currently authorized as executable evidence.",
    rationale: "Preserve the frozen numerical obligation and its criterion. A nonpass derivation does not prove that calculation is unnecessary.",
    evidence: [review], issues: ["R2 conditional derivation and R3 unexecuted computation remain unresolved."], unresolvedObligations: ["R2", "R3"] });
  return body;
}

test("complete conditional DE -> complete inconclusive DR -> complete blocked CNC are recorded without skipped work or invented passes", async t => {
  const f = await setup(t); let state = f.state;
  const frozen = structuredClone(state.artifacts), frozenLimits = structuredClone(state.limits), deadline = state.deadlineAt;
  const de = conditionalDerivation(requestFor(state)); validate(de, requestFor(state)); state = await f.submit(state, de);
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "derivation_review");
  const proof = researchArtifact(state.artifacts, "derivation_execution")!;
  assert.equal(rows(proof.content.stepResults)[0].status, "conditional");
  assert.deepEqual(rows(proof.content.stepResults)[0].conditionalSources, rows(de.stepResults)[0].conditionalSources);
  assert.equal(rows(rec(proof.content.analysis).sourceUseAssessments)[0].use, "logical_dependency");
  assert.equal(rows(rec(proof.content.analysis).coverageManifest)[0].status, "unresolved");
  state = await f.advance(state); const drRequest = requestFor(state), dr = inconclusiveReview(drRequest);
  validate(dr, drRequest); state = await f.submit(state, dr);
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "calculation_need_check"); assert.equal(state.stages.derivation_review.status, "failed");
  const review = researchArtifact(state.artifacts, "derivation_review")!;
  assert.equal(review.content.status, "inconclusive"); assert(state.stages.derivation_review.acceptedArtifactIds.includes(review.id));
  assert.equal(rows(review.content.planStepAssessments)[0].targetConsequence, "conditional");
  assert.deepEqual(review.content.scopeChanges, []); assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.A1, "unresolved");
  assert.equal(state.artifacts.some(artifact => ["reviewed_derivation", "derivation_accepted_version"].includes(artifact.kind)), false);
  state = await f.advance(state); const cncRequest = requestFor(state);
  assert.equal(cncRequest.stageId, "calculation_need_check"); assert(cncRequest.preparedInput!.readArtifactIds.includes(review.id));
  const cnc = blockedCalculationAssessment(cncRequest); validate(cnc, cncRequest); state = await f.submit(state, cnc);
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.repairIssues.join("; "));
  const assessment = researchArtifact(state.artifacts, "calculation_need_check")!;
  assert.equal(assessment.content.status, "blocked"); assert(state.stages.calculation_need_check.acceptedArtifactIds.includes(assessment.id));
  assert.deepEqual(assessment.content.unresolvedObligations, ["R2", "R3"]);
  assert.equal(rows(assessment.content.calculations).length, 1, "blocked is not an invented no-calculation result");
  for (const stageId of ["derivation_execution", "derivation_review", "calculation_need_check"]) {
    assert.notEqual(state.stages[stageId].status, "skipped"); assert.notEqual(state.stages[stageId].status, "not_executed");
    assert.equal(state.stages[stageId].calls.author, 1); assert.equal(state.stages[stageId].requests, 1);
  }
  assert.equal(state.totalRequests, 3); assert.equal(state.stageId, "programming_plan"); assert.equal(state.status, "paused");
  assert.equal(state.stages.programming_plan.requests, 0); assert.equal(state.terminal, null);
  assert.deepEqual(state.artifacts.slice(0, frozen.length), frozen); assert.deepEqual(state.limits, frozenLimits); assert.equal(state.deadlineAt, deadline);
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.A1, "unresolved");
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.X1, "unresolved");
});

test("conditional target cannot become a passed review or evidence-free no-calculation skip", async t => {
  const f = await setup(t); let state = await f.submit(f.state, conditionalDerivation(requestFor(f.state)));
  state = await f.advance(state); const request = requestFor(state), dr = inconclusiveReview(request);
  const fakePass = { ...dr, action: "advance", status: "passed", blockingIssues: [] };
  const result = decodeManualResearchResponse(JSON.stringify(fakePass), request);
  assert.match(manualResearchProtocol.validate(result, request).join("\n"), /unchanged target|failed or unresolved checks/);
  state = await f.submit(state, dr); state = await f.advance(state); const cncRequest = requestFor(state);
  const fakeSkip = { ...blockedCalculationAssessment(cncRequest), action: "no_calculation_required", status: "no_calculation_required",
    calculations: [], nonNumericalEvidenceIds: [], unresolvedObligations: [] };
  const skipped = decodeManualResearchResponse(JSON.stringify(fakeSkip), cncRequest);
  assert.match(manualResearchProtocol.validate(skipped, cncRequest).join("\n"), /passed derivation review|retained frozen computational obligation/);
  assert.equal(state.stages.calculation_need_check.calls.author, 1); assert.equal(state.attempts.at(-1)!.status, "waiting_manual");
});
