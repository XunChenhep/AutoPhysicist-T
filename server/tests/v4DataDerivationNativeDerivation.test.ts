/** Synthetic native protocol/controller regression tests. No network, model, real research store or computation. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND, dataDerivationCanonicalResult, nativeDataDerivationRequest } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { DERIVATION_ASSESSMENT_STAGES } from "../src/v4/derivationAssessmentBindings.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { projectResearchScope, researchArtifact, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REPAIR_REQUEST, DERIVATION_REVISION,
  DERIVATION_REVISION_KIND, derivationWindowPhase, parseDerivationWindowResponse, validateDerivationFinalReview } from "../src/v4/derivationAcceptanceWindow.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { responseCorrectionSource } from "../src/v4/responseCorrectionSource.js";
import type { V4Artifact, V4ProviderRequest, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts,
  researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

type Options = { numerical?: boolean; sparse?: boolean };
function rehash(artifact: V4Artifact) { artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256; }
function upstream(target: string, options: Options = {}): V4Artifact[] {
  const artifacts = researchFixtureInitialArtifacts();
  const ledger = researchArtifact(artifacts, "source_formula_ledger")!;
  if (options.sparse) {
    Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded", equations: [
      { id: "E1", sourceExactTex: "q=2r", assessmentStatus: "unassessed" },
      { id: "E-unused", sourceExactTex: "u=3v", assessmentStatus: "unassessed" },
    ] }); rehash(ledger);
  }
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === target) return artifacts;
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts), { calculationRequired: options.numerical ?? true });
    const content = result.artifacts[0].content;
    if (options.sparse && stageId === "derivation_plan") rows(content.steps)[0].sourceEntryIds = ["E1"];
    if (options.sparse && stageId === "derivation_execution")
      rec(content.analysis).sourceDependencyClosure = rows(rec(content.analysis).sourceDependencyClosure).filter(row => row.sourceEntryId === "E1");
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, content, stageId));
  }
  throw new Error(`Unknown synthetic target ${target}`);
}
function requestFor(stageId: string, artifacts: V4Artifact[], sparse = false): V4ProviderRequest {
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts),
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING, flowHardeningPolicy: FLOW_HARDENING_BINDING,
    evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING,
    ...(sparse ? { sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING } : {}),
    remainingReadingBudget: { requests: 8, artifactAccess: 2, scientificRepairs: 2 },
    manualProvider: fixedManualProvider("test-only-author") };
  request.preparedInput = manualResearchProtocol.prepare(request);
  return request;
}
function fixture(stageId: string, options: Options = {}) {
  const artifacts = upstream(stageId, options), request = requestFor(stageId, artifacts, options.sparse);
  const result = providedResearchTestResult(request, { calculationRequired: options.numerical ?? true });
  if (options.sparse && stageId === "derivation_plan") rows(result.artifacts[0].content.steps)[0].sourceEntryIds = ["E1"];
  if (options.sparse && stageId === "derivation_execution") rec(result.artifacts[0].content.analysis).sourceDependencyClosure =
    rows(rec(result.artifacts[0].content.analysis).sourceDependencyClosure).filter(row => row.sourceEntryId === "E1");
  return { artifacts, request, result, body: direct(request, result) };
}
function direct(request: V4ProviderRequest, result: V4StageResult): Record<string, unknown> {
  return { action: result.disposition, read: "all", reason: result.decision.summary,
    ...(request.stageId === "derivation_review" ? { reviewComplete: true } : {}),
    ...structuredClone(result.artifacts[0].content),
    ...(request.stageId === "derivation_review" ? { reviewedArtifactIds: "all_required" } : {}) };
}
function validate(body: Record<string, unknown>, request: V4ProviderRequest): V4StageResult {
  const result = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}
function issues(body: Record<string, unknown>, request: V4ProviderRequest): string[] {
  try { return manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(body), request), request); }
  catch (error) { return [error instanceof Error ? error.message : String(error)]; }
}
function failedReview(request: V4ProviderRequest): Record<string, unknown> {
  const body = direct(request, providedResearchTestResult(request));
  Object.assign(body, { action: "close_evidence_insufficient", boundaryComplete: true, status: "failed", scopeChanges: [],
    evidence: [researchArtifact(request.artifacts, "derivation_execution")!.id], issues: ["Synthetic local algebra issue."],
    checks: [{ id: "local-defect", subjectId: "D-1", status: "failed", method: "Synthetic bounded check",
      finding: "One locally repairable synthetic defect.", evidenceIds: [researchArtifact(request.artifacts, "derivation_execution")!.id] }] });
  rows(body.planStepAssessments)[0].algebra = "incorrect";
  rows(body.planStepAssessments)[0].targetConsequence = "unresolved";
  return body;
}
function repairWrapper(request: V4ProviderRequest) {
  return { schemaVersion: DERIVATION_REPAIR_REQUEST, inputFingerprint: request.inputFingerprint, failedCheckIds: ["local-defect"],
    repairReason: "One bounded correction with unchanged assumptions, target and standards.", review: failedReview(request) };
}
function revisionWrapper(request: V4ProviderRequest) {
  const original = researchArtifact(request.artifacts, "derivation_execution")!, initial = researchArtifact(request.artifacts, DERIVATION_INITIAL_REVIEW_KIND)!;
  return { schemaVersion: DERIVATION_REVISION, inputFingerprint: request.inputFingerprint,
    originalArtifactId: original.id, originalSha256: original.sha256, reviewArtifactId: initial.id, reviewSha256: initial.sha256,
    unchangedTargetAndStandards: true, changes: [{ checkId: "local-defect", stepIds: ["D-1"], description: "Complete corrected synthetic proof." }],
    content: { ...structuredClone(original.content), summary: "Synthetic full revised proof; no physical finding.", scopeChanges: [] } };
}

for (const stageId of DERIVATION_ASSESSMENT_STAGES) {
  test(`${stageId}: complete direct native answer reaches the original scientific validator with fixed capacity`, () => {
    const f = fixture(stageId), before = structuredClone(f.artifacts), template = f.request.preparedInput!.responseTemplate;
    assert.equal(template.templateKind, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
    assert.equal(f.request.manualProvider!.contextTokens, 1_000_000);
    assert.equal(f.request.manualProvider!.maxOutputTokens, 384_000);
    const result = validate(f.body, f.request), content = result.artifacts[0].content;
    assert(content.dataDerivationAssessment);
    assert.equal(rec(content.dataDerivationAssessment).rawResponse, undefined, "Accepted proof must not duplicate a raw answer");
    assert.deepEqual(f.artifacts, before);
    assert.equal(result.decision.remainingClaims, "unassessed");
    assert.equal(result.decision.remainingContribution, "unassessed");
  });

  test(`${stageId}: complete legacy envelope remains compatible under the bound native request`, () => {
    const f = fixture(stageId), raw = JSON.stringify(f.result);
    const decoded = decodeManualResearchResponse(raw, f.request);
    assert.deepEqual(manualResearchProtocol.validate(decoded, f.request), []);
    assert.equal(decoded.artifacts[0].content.dataDerivationAssessment, undefined);
    assert.deepEqual(decoded.artifacts[0].content, f.result.artifacts[0].content);
  });
}

test("native derivation cannot promote unexecuted numerical work to supported evidence", () => {
  const f = fixture("derivation_execution"), proof = researchArtifact(f.artifacts, "source_formula_ledger")!.id;
  f.body.scopeChanges = [{ kind: "dependency", id: "X1", status: "supported", reason: "Synthetic claimed numerical result without execution", evidenceIds: [proof] }];
  assert.match(issues(f.body, f.request).join("\n"), /actual validation\/review stage|actual admitted engine receipt/);
  assert.equal(projectResearchScope(f.artifacts).dependencyStatuses.X1, "unresolved");
});

test("native sparse derivation needs only planned/actual source entries, not every unassessed occurrence", () => {
  const f = fixture("derivation_execution", { sparse: true }), analysis = rec(f.body.analysis);
  delete analysis.stage;
  const directory = rec(rec(f.request.preparedInput!.responseTemplate.directory).scientific);
  const stepAlias = String(rows(directory.planSteps)[0].ref), sourceAlias = String(rows(directory.sourceEntries).find(row => row.sourceEntryId === "E1")!.ref);
  rows(f.body.stepResults)[0].planStepId = stepAlias;
  rows(analysis.coverageManifest)[0].planStepId = stepAlias;
  Object.assign(rows(analysis.sourceDependencyClosure)[0], { sourceEntryId: sourceAlias, downstreamUses: [stepAlias] });
  delete rows(analysis.sourceDependencyClosure)[0].sourceLocator;
  const result = validate(f.body, f.request), mapped = rec(dataDerivationCanonicalResult(result).artifacts[0].content.analysis);
  assert.equal(mapped.stage, "derivation_execution");
  assert.deepEqual(rows(mapped.sourceDependencyClosure).map(row => row.sourceEntryId), ["E1"]);
  assert.equal(rows(mapped.sourceDependencyClosure)[0].sourceLocator, "/equations/0");
  assert.equal(rows(researchArtifact(f.artifacts, "source_formula_ledger")!.content.equations)[1].assessmentStatus, "unassessed");
});

test("sparse native closure cannot omit a used premise, default its role, or mark an unresolved use derived", () => {
  const f = fixture("derivation_execution", { sparse: true });
  const missing = structuredClone(f.body); rec(missing.analysis).sourceDependencyClosure = [];
  assert.match(issues(missing, f.request).join("\n"), /sourceDependencyClosure|Selected source dependency closure/);
  const noRole = structuredClone(f.body); delete rows(rec(noRole.analysis).sourceDependencyClosure)[0].dependencyRole;
  assert.match(issues(noRole, f.request).join("\n"), /dependencyRole/);
  const unresolved = structuredClone(f.body); rows(rec(unresolved.analysis).sourceDependencyClosure)[0].dependencyRole = "unresolved";
  assert.match(issues(unresolved, f.request).join("\n"), /remains unresolved|cannot be covered/);
  delete rec(unresolved.analysis).serializationStatus;
  assert.match(issues(unresolved, f.request).join("\n"), /serializationStatus/);
});

test("reading and valid algebra cannot impersonate complete or independently provenanced review", () => {
  const f = fixture("derivation_review");
  delete f.body.reviewComplete;
  assert.match(issues(f.body, f.request).join("\n"), /reviewComplete/);
  f.body.reviewComplete = true;
  f.body.reviewMode = "independent_reviewer"; f.body.reviewerIdentity = "unverified-other-reviewer";
  assert.match(issues(f.body, f.request).join("\n"), /operator-verified provenance/);
  f.body.reviewMode = "fresh_context_same_model";
  f.body.reviewedArtifactIds = [researchArtifact(f.artifacts, "derivation_execution")!.id];
  assert.match(issues(f.body, f.request).join("\n"), /complete decisive/);
});

test("failed native review retains the adverse result but cannot issue derivation support", () => {
  const f = fixture("derivation_review"), body = failedReview(f.request);
  const result = validate(body, f.request);
  assert.equal(result.artifacts[0].content.status, "failed");
  assert.equal(result.disposition, "close_evidence_insufficient");
  assert.equal(result.decision.reviewStatus, "complete");
  assert.equal(projectResearchScope(f.artifacts).dependencyStatuses.A1, "unresolved");
  body.scopeChanges = f.result.artifacts[0].content.scopeChanges;
  assert.match(issues(body, f.request).join("\n"), /nonpass review cannot discharge/);
});

test("native current analytic review may pass without declaring a later numerical prerequisite supported", () => {
  const f = fixture("derivation_review");
  const result = validate(f.body, f.request), before = projectResearchScope(f.artifacts);
  assert.equal(before.dependencyStatuses.X1, "unresolved");
  assert.deepEqual(rows(result.artifacts[0].content.scopeChanges).map(row => row.id), ["A1"]);
  assert(!rows(result.artifacts[0].content.scopeChanges).some(row => row.id === "X1"));
});

test("CNC explicit no-calculation is valid only with genuine complete nonnumerical work and its passed review", () => {
  const f = fixture("calculation_need_check", { numerical: false });
  assert.equal(f.body.action, "no_calculation_required");
  const result = validate(f.body, f.request);
  assert.equal(result.disposition, "no_calculation_required");
  const mismatched = structuredClone(f.body); mismatched.action = "advance";
  assert.match(issues(mismatched, f.request).join("\n"), /must match exactly/);
  const review = researchArtifact(f.artifacts, "derivation_review")!;
  review.content.status = "failed"; review.content.scopeChanges = []; rehash(review);
  const request = requestFor("calculation_need_check", f.artifacts);
  assert.match(issues(f.body, request).join("\n"), /passed derivation review/);
});

test("CNC cannot relabel missing numerical work or blocked science as no calculation", () => {
  const f = fixture("calculation_need_check");
  Object.assign(f.body, { action: "no_calculation_required", status: "no_calculation_required", calculations: [], unresolvedObligations: [] });
  assert.match(issues(f.body, f.request).join("\n"), /retained frozen computational obligation\/dependency/);
  Object.assign(f.body, { action: "advance", status: "blocked" });
  assert.match(issues(f.body, f.request).join("\n"), /Nonpass scientific status/);
  Object.assign(f.body, { action: "close_evidence_insufficient", boundaryComplete: true,
    evidence: [researchArtifact(f.artifacts, "derivation_review")!.id], unresolvedObligations: ["R3"], issues: ["R3 remains unexecuted."] });
  assert.equal(validate(f.body, f.request).artifacts[0].content.status, "blocked");
});

function windowFixture(sparse = false) {
  const initialRequest = fixture("derivation_review", { sparse }).request;
  const initial = parseDerivationWindowResponse(JSON.stringify(repairWrapper(initialRequest)), initialRequest,
    raw => validate(JSON.parse(raw), initialRequest))!;
  const initialArtifact = researchFixtureArtifact(initial.kind, initial.content, "derivation_review", `${initial.kind}:test-initial`);
  const authorRequest = requestFor("derivation_review", [...initialRequest.artifacts, initialArtifact], sparse);
  return { initialRequest, initialArtifact, authorRequest };
}

test("window detection defers ordinary fenced native responses to the stage decoder", () => {
  for (const stageId of ["data_need_check", "derivation_review"]) {
    const f = fixture(stageId), raw = "```json\n" + JSON.stringify(f.body) + "\n```";
    assert.equal(parseDerivationWindowResponse(raw, f.request, () => assert.fail("Not a window review")), null);
    const decoded = decodeManualResearchResponse(raw, f.request);
    assert.deepEqual(manualResearchProtocol.validate(decoded, f.request), []);
  }
});

test("window detection never repairs malformed JSON or relaxes an actual wrapper binding", () => {
  const f = fixture("derivation_review"), raw = "{broken json";
  assert.equal(parseDerivationWindowResponse(raw, f.request, () => assert.fail("Not a window review")), null);
  assert.throws(() => decodeManualResearchResponse(raw, f.request));
  const wrapper = repairWrapper(f.request); wrapper.inputFingerprint = "wrong-request";
  assert.throws(() => parseDerivationWindowResponse(JSON.stringify(wrapper), f.request,
    () => assert.fail("Unbound window must be rejected before reviewing")), /unbound response/);
});

test("initial native review and author-revision phase expose different exact response forms", () => {
  const f = windowFixture();
  assert.equal(derivationWindowPhase(f.initialRequest), "initial_review");
  assert.equal(f.initialRequest.preparedInput!.responseTemplate.templateKind, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
  assert.equal(rec(f.initialRequest.preparedInput!.responseTemplate.derivationAcceptanceWindow).phase, "initial_review");
  assert.equal(derivationWindowPhase(f.authorRequest), "author_revision");
  assert.equal(nativeDataDerivationRequest(f.authorRequest), false);
  const window = rec(f.authorRequest.preparedInput!.responseTemplate.derivationAcceptanceWindow);
  assert.equal(rec(window.envelope).schemaVersion, DERIVATION_REVISION);
  assert.equal(rec(rec(window.contentSchema).properties).stepResults !== undefined, true);
  assert.match(f.authorRequest.preparedInput!.prompt, /CURRENT ROLE: AUTHOR/);
  assert.match(f.authorRequest.preparedInput!.prompt, /FULL corrected derivation/);
});

test("sparse author revision preserves selected-source closure through the existing full-proof schema", () => {
  const f = windowFixture(true);
  const revision = parseDerivationWindowResponse(JSON.stringify(revisionWrapper(f.authorRequest)), f.authorRequest,
    raw => validate(JSON.parse(raw), f.authorRequest));
  assert.equal(revision?.kind, DERIVATION_REVISION_KIND);
  assert.deepEqual(rows(rec(rec(revision!.content.content).analysis).sourceDependencyClosure).map(row => row.sourceEntryId), ["E1"]);
});

test("final native review requires original, initial adverse review and complete revision and permits no second repair", () => {
  const f = windowFixture(), revision = parseDerivationWindowResponse(JSON.stringify(revisionWrapper(f.authorRequest)), f.authorRequest,
    raw => validate(JSON.parse(raw), f.authorRequest))!;
  const candidate = researchFixtureArtifact(revision.kind, revision.content, "derivation_review", `${revision.kind}:test-candidate`);
  const request = requestFor("derivation_review", [...f.authorRequest.artifacts, candidate]);
  assert.equal(derivationWindowPhase(request), "final_review");
  assert.equal(request.preparedInput!.responseTemplate.templateKind, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
  const required = request.preparedInput!.responseTemplate.requiredReviewArtifactIds as string[];
  assert(required.includes(f.initialArtifact.id)); assert(required.includes(candidate.id));
  assert(required.includes(researchArtifact(request.artifacts, "derivation_execution")!.id));
  const result = validate(direct(request, providedResearchTestResult(request)), request);
  assert.doesNotThrow(() => validateDerivationFinalReview(result, request));
  result.disposition = "retry_current";
  assert.throws(() => validateDerivationFinalReview(result, request), /cannot request another scientific review/);
  assert.throws(() => parseDerivationWindowResponse(JSON.stringify(repairWrapper(request)), request, raw => validate(JSON.parse(raw), request)), /only one initial repair/);
});

class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-native-derivation";
  private saved: V4Session | null = null;
  async create(session: V4Session) { assert.equal(this.saved, null); this.saved = structuredClone(session); }
  async read(id: string) { return this.saved?.id === id ? structuredClone(this.saved) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    assert.equal(next.revision, revision + 1); this.saved = structuredClone(next);
  }
  checkpoint(edit: (session: V4Session) => void) {
    assert(this.saved); const copy = structuredClone(this.saved); edit(copy); copy.revision++; this.saved = copy;
  }
}
function stateRequest(state: V4Session): V4ProviderRequest {
  const attempt = state.attempts.find(row => row.id === state.activeAttemptId)!;
  assert(attempt?.preparedInput);
  return { ...researchFixtureRequest(state.stageId, state.artifacts), sessionId: state.id, attemptId: attempt.id,
    kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject,
    preparedInput: attempt.preparedInput, manualProvider: state.manualProvider,
    dataDerivationAssessmentPolicy: state.dataDerivationAssessmentPolicy, forwardRuntimePolicy: state.forwardRuntimePolicy,
    dataSourceDiscoveryPolicy: state.dataSourceDiscoveryPolicy,
    flowHardeningPolicy: state.flowHardeningPolicy, evidenceIntegrityPolicy: state.evidenceIntegrityPolicy,
    responseRecoveryPolicy: state.responseRecoveryPolicy, responseCorrection: responseCorrectionSource(state, attempt), repairIssues: state.repairIssues,
    sourceAssessmentPolicy: state.sourceAssessmentPolicy, remainingReadingBudget: { requests: 7, artifactAccess: 2, scientificRepairs: 2 } };
}

async function nativeReviewController(t: TestContext, taskRequests = MANUAL_RESEARCH_LIMITS.taskRequests) {
  const store = new MemoryStore(), controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], now: () => 1_000_000,
    provider: { mode: "simulation", complete: async () => { assert.fail("No model dispatch is allowed"); } } });
  t.after(() => controller.dispose());
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, manualProvider: fixedManualProvider("test-only-author"),
    limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0, taskRequests } });
  store.checkpoint(state => {
    state.stageId = "derivation_review";
    state.artifacts.push(...upstream("derivation_review").filter(artifact => artifact.author !== "user_seed"));
    for (const stageId of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf("derivation_review"))) {
      state.stages[stageId].status = "accepted";
      state.stages[stageId].acceptedArtifactIds = state.artifacts.filter(artifact => artifact.stageId === stageId && stageContract(stageId).requiredArtifactKinds.includes(artifact.kind)).map(artifact => artifact.id);
    }
  });
  let sequence = 0;
  const step = (state: V4Session, action: "continue" | "auto" = "continue") => controller.command(state.id, { action, requestId: `native-control-${++sequence}` });
  const submit = (state: V4Session, raw: string) => {
    const request = stateRequest(state);
    return controller.submitManual(state.id, { requestId: `native-response-${++sequence}`, attemptId: request.attemptId,
      inputFingerprint: request.inputFingerprint, promptSha256: request.preparedInput!.promptSha256, response: raw });
  };
  return { step, submit, state: await step(created) };
}

test("controller binds a real native format correction, preserves failed science and charges the original allowance", async t => {
  const f = await nativeReviewController(t); let state = f.state;
  const request = stateRequest(state), adverse = failedReview(request), before = structuredClone(state.artifacts);
  adverse.reason = "Synthetic algebra fails; no dependency support can be inferred.";
  validate(adverse, request);
  delete adverse.reviewComplete;
  const raw = JSON.stringify(adverse), sourceAttemptId = request.attemptId;
  state = await f.submit(state, raw);
  assert.equal(state.stageId, "derivation_review"); assert.equal(state.nextCallKind, "format_repair");
  assert.equal(state.attempts.at(-1)!.status, "rejected"); assert.match(state.repairIssues.join("\n"), /reviewComplete/);
  assert.deepEqual(state.artifacts, before); assert.equal(state.totalRequests, 1);
  state = await f.step(state);
  const correction = stateRequest(state), source = correction.responseCorrection!;
  assert.equal(correction.kind, "format_repair"); assert(source);
  assert.equal(source.sourceAttemptId, sourceAttemptId); assert.equal(source.sourceResponse, raw);
  assert.equal(source.sourceResponseSha256, state.attempts[0].responseSha256);
  assert.equal(source.inputFingerprint, request.inputFingerprint); assert.equal(correction.inputFingerprint, request.inputFingerprint);
  assert.match(String(rec(correction.preparedInput!.responseTemplate.fields).repair), /bound.*patch/);
  const patch = JSON.stringify({ patch: { reviewComplete: true } });
  const decoded = decodeManualResearchResponse(patch, correction);
  assert.deepEqual(manualResearchProtocol.validate(decoded, correction), []);
  assert.equal(decoded.artifacts[0].content.status, "failed");
  state = await f.submit(state, patch);
  const output = researchArtifact(state.artifacts, "derivation_review")!;
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.repairIssues.join("; "));
  assert(state.stages.derivation_review.acceptedArtifactIds.includes(output.id));
  assert.equal(state.stages.derivation_review.status, "failed", "Recording an honest adverse artifact is not a passed review");
  assert.equal(output.content.status, "failed"); assert.deepEqual(output.content.checks, adverse.checks);
  assert.deepEqual(output.content.planStepAssessments, adverse.planStepAssessments); assert.deepEqual(output.content.scopeChanges, []);
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.A1, "unresolved");
  assert.equal(state.forwardCompletion!.outcome, "evidence_insufficient"); assert.equal(state.terminal, null);
  assert.equal(state.stageId, "calculation_need_check");
  assert.equal(state.stages.derivation_review.calls.author, 1); assert.equal(state.stages.derivation_review.calls.format_repair, 1);
  assert.equal(state.stages.derivation_review.calls.scientific_repair, 0); assert.equal(state.stages.derivation_review.requests, 2);
  assert.equal(state.totalRequests, 2); assert.deepEqual(state.artifacts.slice(0, before.length), before);
  assert.equal(state.attempts[0].response, raw); assert.equal(state.attempts[1].response, patch);
});

test("unusable native corrections exhaust once and retain a mandatory factual Final Report without inventing failed science", async t => {
  const f = await nativeReviewController(t, 3); let state = f.state;
  const adverse = failedReview(stateRequest(state)); delete adverse.reviewComplete;
  const raw = JSON.stringify(adverse); state = await f.submit(state, raw);
  state = await f.step(state); assert.equal(stateRequest(state).kind, "format_repair");
  state = await f.submit(state, JSON.stringify({ patch: {} }));
  assert.equal(state.stages.derivation_review.status, "failed"); assert.equal(state.totalRequests, 2);
  assert.equal(state.stages.derivation_review.requests, 2); assert.equal(state.stages.derivation_review.calls.format_repair, 1);
  assert.equal(state.stages.derivation_review.calls.author, 1); assert.equal(state.terminal, null);
  assert.equal(state.forwardCompletion!.outcome, "technical_stop");
  assert.equal(researchArtifact(state.artifacts, "derivation_review"), undefined);
  assert.equal(state.attempts[0].response, raw); assert.equal(state.attempts[1].response, '{"patch":{}}');
  assert(state.artifacts.some(artifact => artifact.kind === "workflow_downgrade" && rows(artifact.content.rejectedResponseDiagnostics).length === 2));
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.A1, "unresolved");
  state = await f.step(state, "auto");
  assert.equal(state.stageId, "final_report"); assert.equal(state.totalRequests, 3);
  assert.equal(stateRequest(state).kind, "author");
  state = await f.submit(state, "{}");
  const final = researchArtifact(state.artifacts, "final_report")!;
  assert(final); assert.equal(final.author, "local_mechanical"); assert.equal(final.content.scientificAcceptance, false);
  assert.equal(state.terminal!.kind, "technical_stop"); assert.equal(state.terminal!.publicationReady, false);
  assert.equal(state.totalRequests, 3); assert.equal(state.stages.final_report.calls.format_repair, 0);
  assert.equal(state.stages.derivation_review.calls.format_repair, 1); assert.equal(state.stages.derivation_review.requests, 2);
  assert.match(String(final.content.report), /derivation_review/); assert.equal(researchArtifact(state.artifacts, "derivation_review"), undefined);
});

test("controller retains the author-revision checkpoint and cannot accept a native reviewer impersonation there", async t => {
  const store = new MemoryStore(), controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], now: () => 1_000_000,
    provider: { mode: "simulation", complete: async () => { assert.fail("No real or simulated model dispatch is allowed"); } } });
  t.after(() => controller.dispose());
  const initial = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    manualProvider: fixedManualProvider("test-only-author"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  store.checkpoint(state => {
    state.stageId = "derivation_review";
    state.artifacts.push(...upstream("derivation_review").filter(artifact => artifact.author !== "user_seed"));
    for (const stageId of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf("derivation_review"))) {
      state.stages[stageId].status = "accepted";
      state.stages[stageId].acceptedArtifactIds = state.artifacts.filter(artifact => artifact.stageId === stageId && stageContract(stageId).requiredArtifactKinds.includes(artifact.kind)).map(artifact => artifact.id);
    }
  });
  let state = await controller.command(initial.id, { action: "continue", requestId: "initial-native-review" });
  const initialRequest = stateRequest(state);
  state = await controller.submitManual(state.id, { requestId: "bounded-repair", attemptId: initialRequest.attemptId,
    inputFingerprint: initialRequest.inputFingerprint, promptSha256: initialRequest.preparedInput!.promptSha256,
    response: JSON.stringify(repairWrapper(initialRequest)) });
  assert.equal(state.attempts.at(-1)!.status, "revision_requested", JSON.stringify({ repairIssues: state.repairIssues,
    error: state.attempts.at(-1)!.error, phase: derivationWindowPhase(initialRequest) }));
  state = await controller.command(state.id, { action: "continue", requestId: "author-phase" });
  const authorRequest = stateRequest(state);
  assert.equal(nativeDataDerivationRequest(authorRequest), false);
  const impostor = direct(authorRequest, providedResearchTestResult(authorRequest));
  state = await controller.submitManual(state.id, { requestId: "reject-impostor-review", attemptId: authorRequest.attemptId,
    inputFingerprint: authorRequest.inputFingerprint, promptSha256: authorRequest.preparedInput!.promptSha256, response: JSON.stringify(impostor) });
  assert.equal(state.stageId, "derivation_review");
  assert.notEqual(state.stages.derivation_review.status, "accepted");
  assert(state.artifacts.some(artifact => artifact.kind === DERIVATION_INITIAL_REVIEW_KIND));
  assert(!state.artifacts.some(artifact => ["derivation_review", "derivation_accepted_version", "reviewed_derivation"].includes(artifact.kind)));
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.A1, "unresolved");
  assert.equal(state.totalRequests, 2);
});
