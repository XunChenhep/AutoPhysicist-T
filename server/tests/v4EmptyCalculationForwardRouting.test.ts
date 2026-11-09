/** Synthetic controller/protocol regressions. No live task, model, network or program execution. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { blockedEmptyCalculationRouting, EMPTY_CALCULATION_PROGRAM_STAGES } from "../src/v4/emptyCalculationRouting.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { decodeManualResearchResponse, manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { projectResearchScope, researchArtifact, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import type { V4Artifact, V4ProviderRequest, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-empty-calculation-forward";
  private saved: V4Session | null = null;
  raceOnce: ((current: V4Session) => void) | null = null;
  async create(session: V4Session) { assert.equal(this.saved, null); this.saved = structuredClone(session); }
  async read(id: string) { return this.saved?.id === id ? structuredClone(this.saved) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    if (this.raceOnce) {
      const race = this.raceOnce; this.raceOnce = null; race(this.saved); this.saved.revision++;
      throw new V4StoreConflictError();
    }
    assert.equal(next.revision, revision + 1); this.saved = structuredClone(next);
  }
  checkpoint(edit: (state: V4Session) => void) {
    assert(this.saved); const state = structuredClone(this.saved); edit(state); state.revision++;
    this.saved = state; return structuredClone(state);
  }
}
function requestFor(state: V4Session): V4ProviderRequest {
  const attempt = state.attempts.find(row => row.id === state.activeAttemptId); assert(attempt?.preparedInput);
  return { ...researchFixtureRequest(state.stageId, state.artifacts), sessionId: state.id, attemptId: attempt.id,
    kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject,
    preparedInput: attempt.preparedInput, manualProvider: state.manualProvider,
    dataDerivationAssessmentPolicy: state.dataDerivationAssessmentPolicy, forwardRuntimePolicy: state.forwardRuntimePolicy,
    dataSourceDiscoveryPolicy: state.dataSourceDiscoveryPolicy, retrievalIncrementPolicy: state.retrievalIncrementPolicy,
    flowHardeningPolicy: state.flowHardeningPolicy, evidenceIntegrityPolicy: state.evidenceIntegrityPolicy,
    responseRecoveryPolicy: state.responseRecoveryPolicy, sourceAssessmentPolicy: state.sourceAssessmentPolicy,
    repairIssues: state.repairIssues, remainingReadingBudget: { requests: 7, artifactAccess: 2, scientificRepairs: 2 } };
}
function assessment(state: V4Session) { return researchArtifact(state.artifacts, "calculation_need_check")!; }
function unpaused(state: V4Session): V4Session { const copy = structuredClone(state); copy.forwardOperatorPaused = false; return copy; }
function rehash(artifact: V4Artifact) {
  artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256;
}
function rewriteRaw(state: V4Session, edit: (body: Record<string, unknown>) => void) {
  const artifact = assessment(state), attempt = state.attempts.find(row => row.stageId === "calculation_need_check")!;
  const body = JSON.parse(attempt.response!) as Record<string, unknown>; edit(body);
  attempt.response = JSON.stringify(body); attempt.responseSha256 = sha(attempt.response);
  rec(artifact.content.dataDerivationAssessment).rawResponseSha256 = attempt.responseSha256; rehash(artifact);
  const downgrade = state.artifacts.find(row => row.kind === "workflow_downgrade" && row.stageId === "calculation_need_check")!;
  downgrade.content.authoredResponse = attempt.response; downgrade.content.responseSha256 = attempt.responseSha256; rehash(downgrade);
}
function rewriteDirectory(state: V4Session, edit: (directory: Record<string, unknown>) => void) {
  const template = state.attempts.at(-1)!.preparedInput!.responseTemplate, directory = rec(template.directory);
  edit(directory); template.directorySha256 = sha(JSON.stringify(directory));
  rec(assessment(state).content.dataDerivationAssessment).directorySha256 = template.directorySha256; rehash(assessment(state));
}
async function fixture(t: TestContext, empty = true) {
  const store = new MemoryStore(); let providerCalls = 0, sequence = 0;
  const make = () => new V4Controller({ store, stageProtocols: [manualResearchProtocol], now: () => 1_000_000,
    provider: { mode: "simulation", async complete() { providerCalls++; assert.fail("No provider or network is allowed in this regression."); } } });
  let controller = make(); t.after(() => { controller.dispose(); assert.equal(providerCalls, 0); });
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, manualProvider: fixedManualProvider("test-only-author"),
    stopAfterStageId: "calculation_need_check", limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "calculation_need_check") break;
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts), { calculationRequired: true });
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  store.checkpoint(state => {
    state.stageId = "calculation_need_check"; state.artifacts.push(...artifacts.filter(row => row.author !== "user_seed"));
    for (const stageId of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(state.stageId))) {
      state.stages[stageId].status = "accepted";
      state.stages[stageId].acceptedArtifactIds = state.artifacts.filter(row => row.stageId === stageId
        && stageContract(stageId).requiredArtifactKinds.includes(row.kind)).map(row => row.id);
    }
  });
  const pending = await controller.command(created.id, { action: "continue", requestId: "prepare-empty-calculation-assessment" });
  const request = requestFor(pending), ordinary = providedResearchTestResult(request, { calculationRequired: true });
  const body = { ...structuredClone(ordinary.artifacts[0].content), action: "close_evidence_insufficient", read: "all",
    boundaryComplete: true, status: "blocked", calculations: empty ? [] : ordinary.artifacts[0].content.calculations,
    reason: "Synthetic bounded assessment is complete; the frozen numerical obligation remains unsupported.",
    summary: "No executable calculation was selected; this is not proof that computation is unnecessary.",
    rationale: "The synthetic prerequisite gap remains recorded. No computation or claim support is invented.",
    evidence: [researchArtifact(pending.artifacts, "derivation_review")!.id],
    nonNumericalEvidenceIds: [], unresolvedObligations: ["R3"], issues: ["R3 remains unresolved; no calculation has run."] };
  assert.deepEqual(manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(body), request), request), []);
  const state = await controller.submitManual(created.id, { requestId: "accept-empty-calculation-assessment", attemptId: request.attemptId,
    inputFingerprint: request.inputFingerprint, promptSha256: request.preparedInput!.promptSha256, response: JSON.stringify(body) });
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "programming_plan"); assert.equal(state.status, "paused");
  return { store, state, get controller() { return controller; }, restart() { controller.dispose(); controller = make(); return controller; },
    advance: (action: "continue" | "auto" = "continue") => controller.command(state.id, { action, requestId: `empty-route-${++sequence}` }) };
}

test("an original accepted blocked empty assessment routes each pristine program stage without a reservation, surviving every pause and restart", async t => {
  const f = await fixture(t), frozen = structuredClone(f.state), route = blockedEmptyCalculationRouting(unpaused(f.state));
  assert(route); assert.equal(route.artifactId, assessment(f.state).id); assert.equal(route.artifactSha256, assessment(f.state).sha256);
  assert.equal(route.attemptId, f.state.attempts.at(-1)!.id); assert.equal(route.responseSha256, f.state.attempts.at(-1)!.responseSha256);
  let state = f.state;
  for (const stageId of EMPTY_CALCULATION_PROGRAM_STAGES) {
    assert.equal(state.stageId, stageId);
    state = await f.controller.setStageStopBoundary(state.id, { expectedRevision: state.revision, afterStageId: stageId });
    state = await f.advance("auto");
    assert.equal(state.stages[stageId].status, "not_executed"); assert.equal(state.stages[stageId].reason, route.reason);
    assert.equal(state.stages[stageId].requests, 0); assert.equal(state.stages[stageId].startedAt, null);
    assert(Object.values(state.stages[stageId].calls).every(value => value === 0));
    assert.deepEqual(state.stages[stageId].acceptedArtifactIds, []);
    assert.equal(state.status, "paused"); assert.equal(state.stageStopBoundary?.paused, true);
    assert.equal(state.activeAttemptId, null); assert.equal(state.terminal, null);
    assert.deepEqual(await f.restart().command(state.id, { action: "auto", requestId: `paused-${stageId}` }), state);
    assert.deepEqual(state.artifacts, frozen.artifacts); assert.deepEqual(state.attempts, frozen.attempts);
    assert.deepEqual(state.limits, frozen.limits); assert.equal(state.deadlineAt, frozen.deadlineAt);
    assert.deepEqual(state.forwardCompletion, frozen.forwardCompletion); assert.equal(state.totalRequests, frozen.totalRequests);
    assert.deepEqual(state.stages.calculation_need_check, frozen.stages.calculation_need_check);
  }
  assert.equal(state.stageId, "evidence_synthesis"); assert.equal(state.stages.evidence_synthesis.status, "not_started");
  assert.equal(blockedEmptyCalculationRouting(state), null, "The special route ends before synthesis.");
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.X1, "unresolved");
  state = await f.controller.setStageStopBoundary(state.id, { expectedRevision: state.revision, afterStageId: "evidence_synthesis" });
  state = await f.advance();
  assert.equal(state.stageId, "evidence_synthesis"); assert.equal(state.totalRequests, frozen.totalRequests + 1);
  assert.equal(state.stages.evidence_synthesis.calls.author, 1); assert(state.activeAttemptId);
  const prepared = state.attempts.at(-1)!.preparedInput!;
  assert(prepared.readArtifactIds.includes(assessment(state).id));
  const authorities = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert.deepEqual(authorities.find(row => row.id === assessment(state).id), assessment(state));
  assert(prepared.prompt.includes("R3")); assert.equal(state.stages.final_report.status, "not_started");
  const scope = projectResearchScope(state.artifacts), attempt = state.attempts.at(-1)!;
  const result: V4StageResult = { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "evidence_synthesis",
    disposition: "close_evidence_insufficient", subject: attempt.subject, inputFingerprint: attempt.inputFingerprint,
    decision: { summary: "The synthetic required numerical evidence remains absent; no program stages ran.",
      evidenceIds: [assessment(state).id], readArtifactIds: prepared.readArtifactIds, unresolvedIssues: ["R3 remains unresolved."],
      blockingIssues: ["No computational evidence was produced."], reviewStatus: "complete", remainingClaims: "insufficient", remainingContribution: "insufficient" },
    artifacts: [{ kind: "evidence_synthesis", content: {
      summary: "The original synthetic obligation remains unresolved, with no replacement numerical claim.",
      limitations: ["Synthetic fixture. No program, numerical test or journal assessment was performed."], scopeChanges: [],
      claimAssessments: scope.claims.map(claim => ({ claimId: claim.id, status: "insufficient", reason: "The required computation remains unexecuted.", evidenceIds: [assessment(state).id] })),
      dependencyAssessments: scope.dependencies.map(dep => ({ dependencyId: dep.id, status: scope.dependencyStatuses[dep.id],
        reason: "Preserve the existing support events and the unresolved computational dependency.",
        evidenceIds: dep.kind === "novelty" ? ["external:method"] : [researchArtifact(state.artifacts, "derivation_review")!.id] })),
      contributionStatus: "insufficient", contributionReason: "The retained computational obligation has not been fulfilled.",
      obligationAssessments: rows(rec(researchArtifact(state.artifacts, "research_contract_bundle")!.content.claimEvidenceContract).obligations)
        .map(item => ({ obligationId: item.id, status: "unresolved", evidenceIds: [assessment(state).id], reason: "No additional completion is certified in this adverse synthesis." })),
      provenanceDistinctions: ["Recorded symbolic reasoning is separate from numerical execution; the latter has not occurred."],
    } }] };
  assert.deepEqual(manualResearchProtocol.validate(result, requestFor(state)), []);
  state = await f.controller.submitManual(state.id, { requestId: "record-honest-synthesis-after-empty-route", attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: prepared.promptSha256, response: JSON.stringify(result) });
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stages.evidence_synthesis.status, "failed"); assert.equal(state.stageId, "manuscript_draft");
  assert.equal(state.stageStopBoundary?.paused, true); assert.equal(state.totalRequests, frozen.totalRequests + 1);
  assert.equal(researchArtifact(state.artifacts, "evidence_synthesis")!.content.contributionStatus, "insufficient");
  assert.deepEqual(assessment(state), assessment(frozen)); assert.equal(state.stages.final_report.status, "not_started");
});

test("driver-only routing rechecks a raced checkpoint and never overwrites an operator pause", async t => {
  const f = await fixture(t);
  const ready = f.store.checkpoint(state => { delete state.stageStopBoundary; state.forwardOperatorPaused = false; state.status = "ready"; });
  f.store.raceOnce = state => { state.forwardOperatorPaused = true; state.status = "paused"; };
  const paused = await f.controller.advanceDegradedCheckpoint(ready.id);
  assert.equal(paused.stageId, "programming_plan"); assert.equal(paused.stages.programming_plan.status, "not_started");
  assert.equal(paused.forwardOperatorPaused, true); assert.equal(paused.totalRequests, ready.totalRequests);
  assert.deepEqual(paused.artifacts, ready.artifacts); assert.deepEqual(paused.attempts, ready.attempts);
  const resumed = f.store.checkpoint(state => { state.forwardOperatorPaused = false; state.status = "ready"; });
  f.store.raceOnce = () => { /* A concurrent publication changes only the revision; retry must stay idempotent. */ };
  const routed = await f.controller.advanceDegradedCheckpoint(resumed.id);
  assert.equal(routed.stageId, "evidence_synthesis"); assert.equal(routed.totalRequests, ready.totalRequests);
  assert.deepEqual(routed.artifacts, ready.artifacts); assert.deepEqual(routed.attempts, ready.attempts);
  assert.deepEqual(await f.controller.advanceDegradedCheckpoint(routed.id), routed);
});

test("nonempty blocked calculations retain the ordinary Programming Plan request", async t => {
  const f = await fixture(t, false); assert.equal(blockedEmptyCalculationRouting(f.state), null);
  await f.controller.setStageStopBoundary(f.state.id, { expectedRevision: f.state.revision, afterStageId: "programming_plan" });
  const next = await f.advance(); assert.equal(next.stageId, "programming_plan");
  assert.equal(next.stages.programming_plan.status, "active"); assert.equal(next.stages.programming_plan.calls.author, 1);
  assert.equal(next.totalRequests, f.state.totalRequests + 1); assert(next.activeAttemptId);
});

test("routing requires the exact original native scientific decision and bound adverse receipt, never an empty projection alone", async t => {
  const f = await fixture(t); assert(blockedEmptyCalculationRouting(unpaused(f.state)));
  const variants: Array<[string, (state: V4Session) => void]> = [
    ["legacy forward policy", s => { delete s.forwardRuntimePolicy; }],
    ["legacy native policy", s => { delete s.dataDerivationAssessmentPolicy; }],
    ["unbound protocol", s => { s.stageProtocolId = "synthetic-other"; }],
    ["missing assessment", s => { s.artifacts = s.artifacts.filter(row => row.kind !== "calculation_need_check"); }],
    ["unrecorded assessment", s => { s.stages.calculation_need_check.acceptedArtifactIds = []; }],
    ["passed origin", s => { s.stages.calculation_need_check.status = "accepted"; }],
    ["local assessment", s => { assessment(s).author = "local_mechanical"; }],
    ["wrong artifact hash", s => { assessment(s).sha256 = "0".repeat(64); }],
    ["changed mapped content", s => { assessment(s).content.rationale = "Changed after acceptance."; rehash(assessment(s)); }],
    ["absent mapped calculations", s => { delete assessment(s).content.calculations; rehash(assessment(s)); }],
    ["nonempty mapped calculations", s => { assessment(s).content.calculations = [{ id: "invented" }]; rehash(assessment(s)); }],
    ["missing native audit", s => { delete assessment(s).content.dataDerivationAssessment; rehash(assessment(s)); }],
    ["quarantined row", s => { rec(assessment(s).content.dataDerivationAssessment).quarantinedRows = [{ field: "calculations", row: {} }]; rehash(assessment(s)); }],
    ["mapped digest mismatch", s => { rec(assessment(s).content.dataDerivationAssessment).mappedContentSha256 = "0".repeat(64); rehash(assessment(s)); }],
    ["native format reconstruction", s => { rec(assessment(s).content.dataDerivationAssessment).correctionSource = { sourceAttemptId: "older" }; rehash(assessment(s)); }],
    ["native scientific reconstruction", s => { rec(assessment(s).content.dataDerivationAssessment).scientificCorrection = { sourceAttemptId: "older" }; rehash(assessment(s)); }],
    ["no accepted attempt", s => { s.attempts = []; }],
    ["rejected attempt", s => { s.attempts.at(-1)!.status = "rejected"; }],
    ["different attempt stage", s => { s.attempts.at(-1)!.stageId = "derivation_review"; }],
    ["unrecorded raw response", s => { s.attempts.at(-1)!.response = null; }],
    ["changed raw bytes", s => { s.attempts.at(-1)!.response += " "; }],
    ["missing prepared input", s => { delete s.attempts.at(-1)!.preparedInput; }],
    ["changed directory", s => { s.attempts.at(-1)!.preparedInput!.responseTemplate.directorySha256 = "0".repeat(64); }],
    ["missing declared read", s => { s.attempts.at(-1)!.preparedInput!.readArtifactIds.pop(); }],
    ["duplicate declared read", s => { const reads = s.attempts.at(-1)!.preparedInput!.readArtifactIds; reads.push(reads[0]); }],
    ["corrupt supplied material", s => { const id = s.attempts.at(-1)!.preparedInput!.readArtifactIds[0]; s.artifacts.find(row => row.id === id)!.content.summary = "Changed supplied material."; }],
    ["duplicate supplied identity", s => { const id = s.attempts.at(-1)!.preparedInput!.readArtifactIds[0]; s.artifacts.push(structuredClone(s.artifacts.find(row => row.id === id)!)); }],
    ["missing directory row", s => rewriteDirectory(s, directory => { directory.artifacts = rows(directory.artifacts).slice(0, -1); })],
    ["duplicate directory row", s => rewriteDirectory(s, directory => { const artifacts = rows(directory.artifacts); directory.artifacts = [...artifacts, structuredClone(artifacts[0])]; })],
    ["mismatched directory material", s => rewriteDirectory(s, directory => { rows(directory.artifacts)[0].sha256 = "0".repeat(64); })],
    ["raw calculations omitted", s => rewriteRaw(s, body => { delete body.calculations; })],
    ["raw calculations null", s => rewriteRaw(s, body => { body.calculations = null; })],
    ["raw calculation retained", s => rewriteRaw(s, body => { body.calculations = [{ id: "K1", executionRole: "diagnostic_only" }]; })],
    ["incomplete boundary", s => rewriteRaw(s, body => { body.boundaryComplete = false; })],
    ["scientific patch", s => rewriteRaw(s, body => { body.scientificPatch = { calculations: [] }; })],
    ["format patch", s => rewriteRaw(s, body => { body.patch = { calculations: [] }; })],
    ["legacy envelope", s => rewriteRaw(s, body => { body.artifacts = [{ kind: "calculation_need_check", content: { calculations: [] } }]; })],
    ["different native action", s => rewriteRaw(s, body => { body.action = "no_calculation_required"; })],
    ["no scientific status", s => rewriteRaw(s, body => { delete body.status; })],
    ["no forward issue", s => { s.forwardCompletion!.issues = []; }],
    ["technical issue only", s => { s.forwardCompletion!.outcome = "technical_stop"; s.forwardCompletion!.issues[0].kind = "technical_stop"; }],
    ["different issue attempt", s => { s.forwardCompletion!.issues[0].decisionAttemptId = "different-attempt"; }],
    ["missing downgrade receipt", s => { s.artifacts = s.artifacts.filter(row => row.kind !== "workflow_downgrade"); }],
    ["corrupt downgrade receipt", s => { s.artifacts.find(row => row.kind === "workflow_downgrade")!.sha256 = "0".repeat(64); }],
    ["different downgrade response", s => { const row = s.artifacts.find(row => row.kind === "workflow_downgrade")!; row.content.responseSha256 = "0".repeat(64); rehash(row); }],
    ["inherited session identity", s => { s.id = "another-synthetic-session"; }],
  ];
  for (const [name, edit] of variants) await t.test(name, () => {
    const current = unpaused(f.state); edit(current); const before = structuredClone(current);
    assert.equal(blockedEmptyCalculationRouting(current), null, name); assert.deepEqual(current, before, "Routing inspection is pure.");
  });
});

test("a started, dirtied or unrelatedly skipped program suffix cannot be overwritten by empty-calculation routing", async t => {
  const f = await fixture(t);
  for (const stageId of EMPTY_CALCULATION_PROGRAM_STAGES) {
    const mutations: Array<[string, (s: V4Session) => void]> = [
      ["active", s => { s.stages[stageId].status = "active"; }],
      ["started clock", s => { s.stages[stageId].startedAt = 1_000_000; }],
      ["request", s => { s.stages[stageId].requests = 1; }],
      ["call", s => { s.stages[stageId].calls.author = 1; }],
      ["accepted identity", s => { s.stages[stageId].acceptedArtifactIds = ["already-present"]; }],
      ["unrelated bypass", s => { s.stages[stageId].status = "not_executed"; s.stages[stageId].reason = "A different reason."; }],
      ["artifact", s => { s.artifacts.push(researchFixtureArtifact(stageId, { synthetic: true }, stageId)); }],
      ["attempt", s => { s.attempts.push({ ...structuredClone(s.attempts[0]), id: `started-${stageId}`, stageId }); }],
    ];
    for (const [name, edit] of mutations) await t.test(`${stageId}: ${name}`, () => {
      const state = unpaused(f.state); edit(state); assert.equal(blockedEmptyCalculationRouting(state), null);
    });
  }
  const current = unpaused(f.state), route = blockedEmptyCalculationRouting(current)!;
  current.stages.programming_plan.status = "not_executed"; current.stages.programming_plan.reason = route.reason;
  current.stageId = "program_data_preparation"; assert(blockedEmptyCalculationRouting(current), "An exact previous route is resumable.");
  current.stages.programming_plan.reason += " altered"; assert.equal(blockedEmptyCalculationRouting(current), null);
});
