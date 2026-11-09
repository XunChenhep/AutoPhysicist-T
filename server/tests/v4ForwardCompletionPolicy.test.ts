import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { fingerprintForSession, subjectForSession, V4_DEFINITION_SHA256, V4_STAGE_IDS } from "../src/v4/contract.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { finalArtifact } from "../src/v4/forwardCompletion.js";
import { MANUAL_RESEARCH_LIMITS, MANUAL_RESEARCH_PROTOCOL_ID } from "../src/v4/manualResearchPolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { workspaceToolResponseGuide } from "../src/v4/workspaceToolRequests.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { executionCanonical } from "../src/v4/programPackage.js";
import { V4SessionStore, V4StoreConflictError, V4StoreIntegrityError } from "../src/v4/sessionStore.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4CallKind, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";

const sha = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");
const manualProvider = { modelId: "isolated-forward-completion", contextTokens: 1_000_000, maxOutputTokens: 4_000, safetyTokens: 100 };

/** Offline envelope fixture only; the real protocol is separately tested at creation. No science is certified. */
const protocol: V4StageProtocol = {
  id: MANUAL_RESEARCH_PROTOCOL_ID, definitionSha256: sha("isolated-full-forward-completion-policy"), stageIds: V4_STAGE_IDS,
  prepare(request) {
    const prompt = JSON.stringify({ inputFingerprint: request.inputFingerprint, artifacts: request.artifacts });
    const responseTemplate = mockStageSuccess(request);
    if (request.stageId === "final_report") responseTemplate.artifacts[0].content.report = "Synthetic final report body for atomic delivery checks only.";
    return { protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: sha(prompt),
      inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt), ...request.manualProvider!,
      estimateKind: "utf8_byte_upper_bound", readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [],
      responseTemplate: responseTemplate as unknown as Record<string, unknown> };
  },
  validate: () => [],
  localIntake(request) {
    const result = mockStageSuccess(request);
    result.decision.reviewStatus = "not_required";
    result.decision.remainingClaims = "unassessed";
    result.decision.remainingContribution = "unassessed";
    return result;
  },
};

/** Transparent isolated CAS store, including deliberate checkpoint construction and injected persistence failure. */
class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-forward-completion-policy-tests";
  readonly versions: V4Session[] = [];
  failNextTerminalCommit = false;
  private saved: V4Session | null = null;
  async create(session: V4Session): Promise<void> {
    if (this.saved) throw new V4StoreConflictError();
    this.saved = structuredClone(session); this.versions.push(structuredClone(session));
  }
  async read(id: string): Promise<V4Session | null> {
    return this.saved?.id === id ? structuredClone(this.saved) : null;
  }
  async commit(id: string, revision: number, next: V4Session): Promise<void> {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    assert.equal(next.id, id); assert.equal(next.revision, revision + 1);
    if (next.terminal && this.failNextTerminalCommit) {
      this.failNextTerminalCommit = false;
      throw new Error("Injected atomic terminal publication failure");
    }
    this.saved = structuredClone(next); this.versions.push(structuredClone(next));
  }
  constructCheckpoint(edit: (session: V4Session) => void): V4Session {
    assert.ok(this.saved);
    const next = structuredClone(this.saved); edit(next); next.revision += 1;
    this.saved = structuredClone(next); this.versions.push(structuredClone(next));
    return next;
  }
}

async function fixture(t: TestContext, selectedProtocol = protocol) {
  const store = new MemoryStore(), controllers: V4Controller[] = [];
  let calls = 0, at = 1_000_000;
  const restart = () => {
    const controller = new V4Controller({ store, now: () => at, stageProtocols: [selectedProtocol],
      provider: { mode: "simulation", async complete() { calls++; throw new Error("No provider, network or scientific program is allowed in this fixture."); } } });
    controllers.push(controller); return controller;
  };
  const controller = restart();
  const initial = await controller.create({ seed: { description: "Isolated control fixture; not a research task or scientific evidence." },
    stageProtocolId: selectedProtocol.id, manualProvider, limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  t.after(() => { controllers.forEach(item => item.dispose()); assert.equal(calls, 0); });
  return { store, controller, initial, restart, setTime: (value: number) => { at = value; }, calls: () => calls };
}

function atStage(store: MemoryStore, stageId: string): V4Session {
  return store.constructCheckpoint(session => { session.stageId = stageId; });
}

test("new Synthesis tool preflight uses the four-access budget after two readings, then stops at four without refund", async t => {
  const toolProtocol: V4StageProtocol = { ...protocol, prepare(request) {
    const prepared = protocol.prepare(request);
    const guide = workspaceToolResponseGuide(request, prepared.readArtifactIds);
    return { ...prepared, responseTemplate: { ...prepared.responseTemplate,
      ...(guide ? { workspaceToolCapability: guide.capability, workspaceToolCapabilities: guide.capabilities } : {}) } };
  } };
  const f = await fixture(t, toolProtocol);
  const start = f.store.constructCheckpoint(s => {
    s.stageId = "evidence_synthesis"; s.nextCallKind = "artifact_access"; s.totalRequests = 3;
    const stage = s.stages.evidence_synthesis;
    stage.status = "active"; stage.startedAt = s.createdAt; stage.requests = 3;
    stage.calls.author = 1; stage.calls.artifact_access = 2;
    const content = { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", record: contributionEvidencePolicyRecord(true) };
    s.artifacts.push({ id: "test:contribution-policy", kind: "external_evidence", stageId: s.stageId,
      author: "local_mechanical", content, sha256: sha(JSON.stringify(content)) });
  });
  let s = await f.controller.command(start.id, { action: "continue", requestId: "third-material-access" });
  const attempt = s.attempts.find(a => a.id === s.activeAttemptId)!;
  assert.equal(attempt.kind, "artifact_access"); assert.equal(s.stages.evidence_synthesis.calls.artifact_access, 3);
  const capability = attempt.preparedInput!.responseTemplate.workspaceToolCapability as Record<string, unknown>;
  assert(capability);
  s = await f.controller.submitManual(s.id, { requestId: "targeted-search", attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256,
    response: JSON.stringify({ schemaVersion: "v4-workspace-tool-request-v1", stageId: s.stageId,
      inputFingerprint: attempt.inputFingerprint, policyArtifactId: capability.policyArtifactId,
      policySha256: capability.policySha256, tool: "literature_search",
      queries: [{ id: "test-search", provider: "arxiv", query: "ti:synthetic", maxResults: 1 }] }) });
  assert(s.pendingWorkspaceTool, s.repairIssues.join("; "));
  assert.equal((await f.controller.preflightWorkspaceTool(s.id)).pending.attemptId, attempt.id);
  const frozen = structuredClone(s.artifacts);
  f.store.constructCheckpoint(current => {
    current.totalRequests++; current.stages.evidence_synthesis.requests++;
    current.stages.evidence_synthesis.calls.artifact_access++;
  });
  await assert.rejects(f.controller.preflightWorkspaceTool(s.id), /artifact_access budget exhausted/);
  const after = (await f.controller.read(s.id))!;
  assert.equal(after.stages.evidence_synthesis.calls.artifact_access, 4);
  assert.deepEqual(after.artifacts, frozen);
});

function noncandidateCheckpoint(store: MemoryStore, stageId: string) {
  return store.constructCheckpoint(session => {
      session.stageId = stageId;
      session.forwardCompletion = { outcome: "evidence_insufficient", issues: [{ stageId: "evidence_synthesis", kind: "evidence_insufficient", reason: "Synthetic accepted insufficient contribution; no real scientific judgment.", decisionAttemptId: null }] };
      for (const kind of researchStageSchema(stageId).requiredInputKinds) {
        const origin = kind === "research_contract_bundle" ? "research_target_contract" : kind;
        const content = kind === "evidence_synthesis" ? { contributionStatus: "insufficient",
          claimAssessments: [{ claimId: "C-SYNTHETIC", status: "insufficient" }],
          dependencyAssessments: [{ dependencyId: "D-SYNTHETIC", status: "unresolved" }] } : {};
        const id = `${origin}:${kind}`;
        session.artifacts.push({ id, stageId: origin, kind, content, sha256: sha(executionCanonical(content)), author: "externally_supplied" });
        session.stages[origin].status = kind === "evidence_synthesis" ? "failed" : "accepted";
        session.stages[origin].acceptedArtifactIds.push(id);
      }
  });
}

for (const stageId of ["manuscript_draft", "manuscript_review", "journal_fit_review"]) {
  test(`an accepted insufficient synthesis bypasses ${stageId} without a candidate-model reservation`, async t => {
    const f = await fixture(t), start = noncandidateCheckpoint(f.store, stageId);
    const frozen = JSON.stringify(start.artifacts);
    let state = await f.controller.command(start.id, { action: "continue", requestId: `skip-noncandidate-${stageId}` });
    assert.equal(state.stages[stageId].status, "not_executed");
    assert.match(state.stages[stageId].reason!, /Recorded insufficient contribution.*evidence_synthesis:evidence_synthesis/);
    assert.equal(state.stages[stageId].requests, 0);
    for (let step = 0; step < 4 && !state.activeAttemptId && !state.terminal; step++)
      state = await f.controller.command(start.id, { action: "continue", requestId: `skip-rest-${stageId}-${step}` });
    assert.equal(state.stageId, "final_report");
    assert.equal(state.totalRequests, 1, `Only the mandatory Final Report request is reserved: ${state.stages.final_report.reason}; ${JSON.stringify(state.forwardCompletion)}`);
    assert.equal(JSON.stringify(state.artifacts.slice(0, start.artifacts.length)), frozen);
    const ended = await f.controller.submitManual(start.id, manualAnswer(state));
    assertFinalPublished(ended, "externally_supplied");
    assert.equal(ended.terminal?.kind, "evidence_insufficient");
  });
}

test("noncandidate dispatch routing never treats unaccepted, corrupt or local science as an authored contribution decision", async t => {
  for (const variant of ["not_recorded", "wrong_hash", "local_author", "supported", "historical_policy"]) await t.test(variant, async sub => {
    const f = await fixture(sub); noncandidateCheckpoint(f.store, "manuscript_draft");
    const start = f.store.constructCheckpoint(session => {
      const synthesis = session.artifacts.find(a => a.kind === "evidence_synthesis")!;
      if (variant === "not_recorded") session.stages.evidence_synthesis.acceptedArtifactIds = [];
      if (variant === "wrong_hash") synthesis.sha256 = "0".repeat(64);
      if (variant === "local_author") synthesis.author = "local_mechanical";
      if (variant === "supported") { synthesis.content.contributionStatus = "supported"; synthesis.sha256 = sha(executionCanonical(synthesis.content)); }
      if (variant === "historical_policy") delete session.forwardRuntimePolicy;
    });
    const state = await f.controller.command(start.id, { action: "continue", requestId: `noncandidate-guard-${variant}` });
    assert.doesNotMatch(state.stages.manuscript_draft.reason ?? "", /Recorded insufficient contribution/);
    if (["local_author", "supported", "historical_policy"].includes(variant)) {
      assert.equal(state.stageId, "manuscript_draft");
      assert.equal(state.stages.manuscript_draft.requests, 1);
    } else assert.match(state.stages.manuscript_draft.reason!, /Unavailable accepted prerequisites/);
  });
});

test("noncandidate bypass respects a frozen partial-run stop and preserves the original evidence and budget", async t => {
  const f = await fixture(t), start = noncandidateCheckpoint(f.store, "manuscript_draft");
  await f.controller.setStageStopBoundary(start.id, { expectedRevision: start.revision, afterStageId: "manuscript_draft" });
  const state = await f.controller.command(start.id, { action: "continue", requestId: "noncandidate-partial-stop" });
  assert.equal(state.stageId, "manuscript_review");assert.equal(state.status, "paused");
  assert.equal(state.stageStopBoundary?.paused, true);assert.equal(state.totalRequests, 0);
  assert.equal(state.terminal, null);assert.deepEqual(state.artifacts, start.artifacts);
  assert.deepEqual(await f.restart().command(start.id, { action: "auto", requestId: "no-cross-boundary" }), state);
});

function manualAnswer(state: V4Session, edit?: (result: V4StageResult) => void) {
  const attempt = state.attempts.find(item => item.id === state.activeAttemptId);
  assert.ok(attempt?.preparedInput, `Expected one saved manual request at ${state.stageId}; ${state.terminal?.reason ?? state.stages[state.stageId].reason}`);
  const result = structuredClone(attempt.preparedInput.responseTemplate) as unknown as V4StageResult;
  if (result.disposition === "finish_limited_report") {
    result.artifacts[0].content.sections = {
      originalRequest: "The original request is the supplied isolated control fixture; no real research or experiment was authorized by these test records.",
      actualTarget: "No accepted Research Contract or scientific target was formed. The original source identity remains the task boundary.",
      completedWork: "The supplied stage and attempt ledger records the actual source handling and request failures completed in this fixture.",
      unexecutedWork: "Dependent stages listed as not executed in the supplied ledger were not performed; no computation, manuscript or review is fabricated.",
      evidenceAssessment: "Existing artifacts and transport records retain their original identities and acceptance status. No effective scientific conclusion was obtained.",
      failuresAndUncertainty: "Every supplied degradation issue is preserved in unresolvedIssues. Missing evidence and unknown request outcomes do not establish a scientific negative result.",
      nextSteps: "Inspect the preserved original records before deciding whether to authorize a new research task. This report authorizes no new API call or program run.",
    };
    delete result.artifacts[0].content.report;
    result.decision.summary = "Limited factual report preserves the original task, recorded failures and unexecuted work without scientific acceptance.";
  }
  edit?.(result);
  return { requestId: `answer-${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput.promptSha256, response: JSON.stringify(result) };
}

function assertFinalPublished(state: V4Session, author: "local_mechanical" | "externally_supplied"): void {
  assert.equal(state.status, "terminal"); assert.equal(state.stageId, "final_report");
  assert.equal(state.terminal?.stageId, "final_report"); assert.equal(state.stages.final_report.status, "accepted");
  const report = finalArtifact(state);
  assert.ok(report); assert.equal(report.author, author);
  assert.equal(typeof report.content.report, "string"); assert.ok(String(report.content.report).trim());
  const boundIssues = state.forwardCompletion?.issues ?? [];
  if (boundIssues.length) assert.ok(Array.isArray(report.content.unresolvedIssues), "A downgraded final report must carry an unresolvedIssues array.");
  for (const issue of boundIssues)
    assert.ok((report.content.unresolvedIssues as string[]).includes(`${issue.stageId}: ${issue.reason}`),
      "A stored final report dropped a bound downgrade issue.");
  const statusAppendix = state.artifacts.find(item => item.kind === "recorded_scientific_status");
  if (statusAppendix) {
    assert.equal(statusAppendix.author, "local_mechanical"); assert(state.evidenceIntegrityPolicy);
    assert.equal(statusAppendix.content.sourceArtifactSha256, state.artifacts.find(item => item.kind === "evidence_synthesis")!.sha256);
    assert.equal(state.terminal?.reportText, `${report.content.report}\n\n${statusAppendix.content.report}`);
  } else assert.equal(state.terminal?.reportText, report.content.report);
  assert.equal(state.terminal?.publicationReady, false);
  assert.ok(state.stages.final_report.acceptedArtifactIds.includes(report.id));
  assert.equal(state.artifacts.filter(item => item.kind === "final_report").length, 1);
}

/** Populate real counters and attempt identities without running 99 synthetic provider handoffs. */
function exhaustedUpstream(store: MemoryStore): V4Session {
  return store.constructCheckpoint(session => {
    session.stageId = "manuscript_review";
    const kinds: V4CallKind[] = ["author", "scientific_repair", "format_repair", "transport_retry", "transport_retry", "artifact_access", "artifact_access", "continuation"];
    for (const stageId of V4_STAGE_IDS.slice(1, V4_STAGE_IDS.indexOf(session.stageId))) {
      for (const kind of kinds) {
        if (session.totalRequests >= 99) break;
        const stage = session.stages[stageId]; stage.startedAt = session.createdAt; stage.status = "failed";
        stage.reason = "Synthetic preserved prior attempt ledger; no accepted science is fabricated.";
        stage.requests++; stage.calls[kind]++; session.totalRequests++;
        session.attempts.push({ id: `historical-budget-${session.totalRequests}`, commandKey: sha(`historical-command-${session.totalRequests}`),
          stageId, kind, modelId: manualProvider.modelId, ownerId: "retired-test-owner", ownerPid: 0, status: "outcome_unknown",
          inputFingerprint: fingerprintForSession(session), subject: subjectForSession(session), startedAt: session.createdAt,
          deadlineAt: session.createdAt + session.limits.requestMs, response: null, responseSha256: null,
          error: "Synthetic historical uncertain request; charged and never refunded." });
      }
      if (session.totalRequests >= 99) break;
    }
    assert.equal(session.totalRequests, 99);
  });
}

test("new complete manual research creation binds 4.0.3 with the real registered research protocol", async t => {
  const f = await fixture(t, manualResearchProtocol);
  assert.deepEqual(f.initial.forwardRuntimePolicy, FORWARD_RUNTIME_POLICY_BINDING);
  assert.equal(f.initial.stageProtocolId, manualResearchProtocol.id);
  assert.equal(f.initial.stageProtocolSha256, manualResearchProtocol.definitionSha256);
  assert.deepEqual(manualResearchProtocol.stageIds, V4_STAGE_IDS);
  assert.equal(f.initial.definitionSha256, V4_DEFINITION_SHA256);
  assert.equal(f.initial.totalRequests, 0);
  assert.equal(f.initial.forwardCompletion, undefined);
  assert.deepEqual(await f.restart().read(f.initial.id), f.initial);
});

test("operator stage boundary stops missing-prerequisite degradation before any post-Literature stage and survives recovery", async t => {
  const f=await fixture(t);
  await f.controller.setStageStopBoundary(f.initial.id,{expectedRevision:f.initial.revision,afterStageId:"literature_survey"});
  let state=f.store.constructCheckpoint(s=>{s.stageId="literature_survey";s.forwardCompletion={outcome:"technical_stop",issues:[]};s.stages.source_formula_ledger.status="failed";});
  const requests=state.totalRequests, before=structuredClone(state.stages.idea_generation);
  state=await f.controller.advanceDegradedCheckpoint(state.id);
  assert.equal(state.stageId,"idea_generation");assert.equal(state.status,"paused");assert.equal(state.stageStopBoundary?.paused,true);
  assert.equal(state.stages.literature_survey.status,"not_executed");assert.deepEqual(state.stages.idea_generation,before);
  assert.equal(state.totalRequests,requests);assert.equal(state.terminal,null);assert.equal(finalArtifact(state),undefined);
  const restarted=f.restart();assert.deepEqual(await restarted.read(state.id),state);
  for(const action of ["continue","auto","recover"] as const) assert.deepEqual(await restarted.command(state.id,{requestId:`bounded-${action}`,action}),state);
  assert.deepEqual(await restarted.advanceDegradedCheckpoint(state.id),state);
  await assert.rejects(restarted.setStageStopBoundary(state.id,{expectedRevision:state.revision-1,afterStageId:null}),/exact idle/);
  const cleared=await restarted.setStageStopBoundary(state.id,{expectedRevision:state.revision,afterStageId:null});
  assert.equal(cleared.totalRequests,requests);assert.equal(cleared.deadlineAt,state.deadlineAt);
  const continued=await restarted.command(state.id,{requestId:"explicit-new-scope",action:"auto"});
  assert.equal(continued.stageId,"final_report");assert(continued.activeAttemptId);
});

test("accepted or adverse boundary stage pauses without replacing scientific evidence", async t => {
  for(const adverse of [false,true]) await t.test(String(adverse),async sub=>{
    const f=await fixture(sub);let state=atStage(f.store,"literature_survey");
    state=await f.controller.setStageStopBoundary(state.id,{expectedRevision:state.revision,afterStageId:"literature_survey"});
    state=await f.controller.command(state.id,{requestId:"scoped-author",action:"continue"});
    const answer=manualAnswer(state,result=>{if(adverse){result.disposition="close_evidence_insufficient";result.decision.summary="Synthetic adverse evidence, not a fabricated pass.";}});
    state=await f.controller.submitManual(state.id,answer);
    assert.equal(state.status,"paused");assert.equal(state.stageId,"idea_generation");assert.equal(state.terminal,null);
    assert.equal(state.stages.idea_generation.status,"not_started");assert.equal(state.totalRequests,1);
    assert(state.artifacts.some(a=>a.kind==="literature_survey"));
    assert.equal(state.stages.literature_survey.status,adverse?"failed":"accepted");
  });
});

test("expired task defers mandatory local Final Report at a partial-run boundary without resetting any budget", async t=>{
  const f=await fixture(t);let state=await f.controller.setStageStopBoundary(f.initial.id,{expectedRevision:f.initial.revision,afterStageId:"literature_survey"});
  f.setTime(state.deadlineAt);
  state=await f.controller.command(state.id,{requestId:"expired-partial-run",action:"continue"});
  assert.equal(state.status,"paused");assert.equal(state.stageStopBoundary?.paused,true);assert.equal(state.terminal,null);
  assert.equal(state.stages.final_report.status,"not_started");assert.equal(state.totalRequests,0);
  const before=structuredClone(state);
  assert.deepEqual(await f.restart().command(state.id,{requestId:"cannot-auto-release",action:"recover"}),before);
  await f.controller.setStageStopBoundary(state.id,{expectedRevision:state.revision,afterStageId:null});
  const ended=await f.controller.command(state.id,{requestId:"explicit-finish-expired",action:"continue"});
  assertFinalPublished(ended,"local_mechanical");assert.equal(ended.deadlineAt,before.deadlineAt);assert.equal(ended.totalRequests,0);
});

test("boundary scope validation cannot rewind or change an active or sealed checkpoint",async t=>{
  const f=await fixture(t);let state=atStage(f.store,"literature_survey");
  await assert.rejects(f.controller.setStageStopBoundary(state.id,{expectedRevision:state.revision,afterStageId:"source_formula_ledger"}),/cannot rewind/);
  await assert.rejects(f.controller.setStageStopBoundary(state.id,{expectedRevision:state.revision,afterStageId:"unknown"}),/known stage/);
  state=await f.controller.command(state.id,{requestId:"pending-scope",action:"continue"});
  await assert.rejects(f.controller.setStageStopBoundary(state.id,{expectedRevision:state.revision,afterStageId:"literature_survey"}),/exact idle/);
});

test("99 upstream requests degrade forward, reserve report request 100 and fall back after its failure without request 101", async t => {
  const f = await fixture(t), state = exhaustedUpstream(f.store);
  const degraded = await f.controller.command(state.id, { action: "continue", requestId: "upstream-budget-exhausted" });
  assert.equal(degraded.terminal, null); assert.equal(degraded.totalRequests, 99);
  assert.equal(degraded.stages.manuscript_review.status, "failed");
  assert.equal(degraded.stageId, "journal_fit_review"); assert.equal(degraded.forwardCompletion?.outcome, "technical_stop");
  const reportRequest = await f.controller.command(state.id, { action: "auto", requestId: "required-final-report" });
  assert.equal(reportRequest.terminal, null); assert.equal(reportRequest.stageId, "final_report");
  assert.equal(reportRequest.stages.journal_fit_review.status, "not_executed");
  assert.equal(reportRequest.totalRequests, 100); assert.equal(reportRequest.stages.final_report.calls.author, 1);
  const attempt = reportRequest.attempts.find(item => item.id === reportRequest.activeAttemptId)!;
  assert.equal(attempt.kind, "author"); assert.equal(attempt.stageId, "final_report");
  const ended = await f.controller.failManualDispatch(state.id, { attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    error: "Synthetic final response outcome is unknown.", retryable: true, receiptSha256: sha("final-outcome-unknown") });
  assertFinalPublished(ended, "local_mechanical");
  assert.equal(ended.totalRequests, 100); assert.equal(ended.attempts.length, 100);
  assert.equal(ended.stages.final_report.calls.transport_retry, 0);
  assert.equal(finalArtifact(ended)!.content.scientificAcceptance, false);
  assert.equal(finalArtifact(ended)!.content.contractArtifactId, null);
  assert.match(ended.terminal!.reportText, /No accepted scientific conclusion|No new scientific conclusion|not.*API scientific acceptance/i);
  assert.deepEqual(await f.restart().command(state.id, { action: "auto", requestId: "no-request-101" }), ended);
});

for (const [stageId, expectedRepairs] of [["derivation_review", 1], ["derivation_execution", 2]] as const) {
  test(`${stageId}: controller allows exactly ${expectedRepairs} scientific repairs before forward degradation`, async t => {
    const f = await fixture(t), start = atStage(f.store, stageId), frozen = structuredClone(start.artifacts);
    let state = start;
    for (let index = 0; index <= expectedRepairs; index++) {
      state = await f.controller.command(start.id, { action: "continue", requestId: `bounded-scientific-${index}` });
      assert.equal(state.stageId, stageId); assert.equal(state.terminal, null);
      const attempt = state.attempts.find(item => item.id === state.activeAttemptId)!;
      assert.equal(attempt.kind, index === 0 ? "author" : "scientific_repair");
      state = await f.controller.submitManual(start.id, manualAnswer(state, result => {
        result.disposition = "retry_current"; result.artifacts = []; result.onExhaustion = "evidence_insufficient";
        result.decision.summary = "An explicit defect in this unaccepted output requires a bounded local scientific correction.";
        result.decision.blockingIssues = ["Synthetic current-output reasoning defect; frozen upstream content is unchanged."];
        result.decision.unresolvedIssues = [...result.decision.blockingIssues];
      }));
      assert.equal(state.terminal, null);
    }
    assert.equal(state.stages[stageId].calls.scientific_repair, expectedRepairs);
    assert.equal(state.stages[stageId].requests, expectedRepairs + 1);
    assert.equal(state.stageId, V4_STAGE_IDS[V4_STAGE_IDS.indexOf(stageId) + 1]);
    assert.equal(state.forwardCompletion?.outcome, "evidence_insufficient");
    assert.deepEqual(state.artifacts.filter(item => frozen.some(original => original.id === item.id)), frozen);
    assert.equal(state.artifacts.some(item => item.stageId === stageId && item.kind !== "workflow_downgrade"), false);
  });
}

test("failed prerequisites mark dependent stages unexecuted and still allow a bounded API-authored limited Final Report", async t => {
  const f = await fixture(t);
  let state = await f.controller.command(f.initial.id, { action: "auto", requestId: "prepare-source" });
  assert.equal(state.stageId, "source_resolution_digest"); assert.equal(state.totalRequests, 1);
  const request = state.attempts.find(item => item.id === state.activeAttemptId)!;
  state = await f.controller.failManualDispatch(state.id, { attemptId: request.id, inputFingerprint: request.inputFingerprint,
    error: "Synthetic permanent source capability failure.", retryable: false, receiptSha256: sha("permanent-source-failure") });
  assert.equal(state.terminal, null); assert.equal(state.stages.source_resolution_digest.status, "failed");
  state = await f.controller.command(state.id, { action: "auto", requestId: "advance-missing-prerequisites" });
  assert.equal(state.stageId, "final_report"); assert.equal(state.terminal, null); assert.equal(state.totalRequests, 2);
  for (const id of ["source_formula_ledger", "literature_survey", "research_target_contract", "program_execution", "computation_review", "manuscript_draft", "journal_fit_review"]) {
    assert.equal(state.stages[id].status, "not_executed", id);
    assert.match(state.stages[id].reason!, /prerequisite|unavailable/i);
    assert.equal(state.stages[id].requests, 0);
  }
  const before = structuredClone(state.artifacts);
  state = await f.controller.submitManual(state.id, manualAnswer(state, result => {
    result.decision.summary = "Report delivered with the source failure and unexecuted dependent stages explicitly preserved.";
  }));
  assertFinalPublished(state, "externally_supplied"); assert.equal(state.totalRequests, 2);
  assert.equal(state.terminal?.kind, "technical_stop");
  assert.deepEqual(state.artifacts.filter(item => before.some(original => original.id === item.id)), before);
  assert.equal(state.artifacts.some(item => item.kind === "research_contract_bundle"), false);
  for (const snapshot of f.store.versions.filter(item => item.terminal)) assertFinalPublished(snapshot, "externally_supplied");
});

test("complex-stage scientific allowance cannot exceed the shared eight-request stage limit", async t => {
  const f = await fixture(t);
  const start = f.store.constructCheckpoint(session => {
    session.stageId = "derivation_execution"; session.nextCallKind = "scientific_repair"; session.totalRequests = 8;
    const stage = session.stages.derivation_execution;
    stage.status = "active"; stage.startedAt = session.createdAt; stage.requests = 8;
    stage.calls = { author: 1, scientific_repair: 1, format_repair: 1, transport_retry: 2, artifact_access: 2, continuation: 1 };
  });
  const exhausted = await f.controller.command(start.id, { action: "continue", requestId: "shared-stage-cap" });
  assert.equal(exhausted.terminal, null); assert.equal(exhausted.stageId, "derivation_review");
  assert.equal(exhausted.stages.derivation_execution.status, "failed");
  assert.equal(exhausted.stages.derivation_execution.requests, 8);
  assert.equal(exhausted.stages.derivation_execution.calls.scientific_repair, 1);
  assert.equal(exhausted.totalRequests, 8); assert.equal(exhausted.activeAttemptId, null);
  assert.match(exhausted.stages.derivation_execution.reason!, /stage.*budget|shared.*budget/i);
});

test("incomplete, misleading or still-blocked limited reports are rejected and cannot consume request 101", async t => {
  const cases: Array<[string, (result: V4StageResult) => void]> = [
    ["missing required section", result => { delete (result.artifacts[0].content.sections as Record<string, unknown>).actualTarget; }],
    ["empty required section", result => { (result.artifacts[0].content.sections as Record<string, unknown>).evidenceAssessment = " "; }],
    ["blank unresolved issue", result => { result.artifacts[0].content.unresolvedIssues = [" "]; }],
    ["unearned completed review", result => { result.decision.reviewStatus = "complete"; }],
    ["blocking report defect", result => { result.decision.blockingIssues = ["The required report itself is still incomplete."]; }],
  ];
  for (const [label, edit] of cases) await t.test(label, async subtest => {
    const f = await fixture(subtest), start = exhaustedUpstream(f.store);
    const pending = await f.controller.command(start.id, { action: "auto", requestId: "prepare-invalid-final" });
    assert.equal(pending.totalRequests, 100); assert.equal(pending.stageId, "final_report");
    const answer = manualAnswer(pending, edit);
    const ended = await f.controller.submitManual(start.id, answer);
    assertFinalPublished(ended, "local_mechanical");
    assert.equal(ended.totalRequests, 100); assert.equal(ended.stages.final_report.requests, 1);
    assert.equal(ended.stages.final_report.calls.format_repair, 0);
    const rejected = ended.attempts.find(item => item.id === answer.attemptId)!;
    assert.equal(rejected.status, "rejected"); assert.equal(rejected.response, answer.response);
    assert.equal(finalArtifact(ended)!.content.scientificAcceptance, false);
  });
});

test("pause and passive reconstruction do not advance, while stop publishes only a local cancellation report", async t => {
  const f = await fixture(t);
  const paused = await f.controller.command(f.initial.id, { action: "pause", requestId: "explicit-pause" });
  assert.equal(paused.status, "paused"); assert.equal(paused.terminal, null); assert.equal(paused.totalRequests, 0);
  const snapshots = f.store.versions.length;
  assert.deepEqual(await f.restart().read(paused.id), paused);
  assert.equal(f.store.versions.length, snapshots);
  assert.equal(finalArtifact(paused), undefined);
  const stopped = await f.controller.command(paused.id, { action: "stop", requestId: "explicit-stop" });
  assertFinalPublished(stopped, "local_mechanical");
  assert.equal(stopped.terminal?.kind, "cancelled"); assert.equal(stopped.totalRequests, 0);
  assert.equal(stopped.attempts.length, 0);
  for (const action of ["continue", "auto", "recover", "pause", "stop"] as const)
    assert.deepEqual(await f.restart().command(stopped.id, { action, requestId: `stopped-${action}` }), stopped);
  assert.equal(f.calls(), 0);
});

test("pause after a waiting manual request expires preserves the current checkpoint without advancing or writing a final report", async t => {
  const f = await fixture(t);
  const waiting = await f.controller.command(f.initial.id, { action: "auto", requestId: "prepare-expiring-manual" });
  const attempt = waiting.attempts.find(item => item.id === waiting.activeAttemptId)!;
  assert.equal(attempt.status, "waiting_manual");
  f.setTime(attempt.deadlineAt + 1);
  const paused = await f.controller.command(waiting.id, { action: "pause", requestId: "pause-expired-manual" });
  assert.equal(paused.status, "paused"); assert.equal(paused.forwardOperatorPaused, true);
  assert.equal(paused.stageId, waiting.stageId); assert.equal(paused.activeAttemptId, waiting.activeAttemptId);
  assert.equal(paused.terminal, null); assert.equal(paused.forwardCompletion, undefined);
  assert.equal(finalArtifact(paused), undefined); assert.equal(paused.totalRequests, waiting.totalRequests);
  assert.deepEqual(paused.artifacts, waiting.artifacts); assert.deepEqual(paused.stages, waiting.stages);
  assert.equal(paused.attempts.find(item => item.id === attempt.id)?.status, "waiting_manual");
  assert.deepEqual(await f.restart().read(paused.id), paused);
  const repeated = await f.controller.command(paused.id, { action: "pause", requestId: "repeat-expired-pause" });
  assert.equal(repeated.stageId, waiting.stageId); assert.equal(repeated.terminal, null);
  assert.equal(finalArtifact(repeated), undefined); assert.equal(repeated.totalRequests, waiting.totalRequests);
});

for (const action of ["continue", "recover"] as const) {
  test(`timely raw response arriving after pause is stored only, then explicit ${action} accepts it once without another request`, async t => {
    const f = await fixture(t);
    const waiting = await f.controller.command(f.initial.id, { action: "auto", requestId: "prepare-pause-response" });
    const answer = manualAnswer(waiting), attempt = waiting.attempts.find(item => item.id === answer.attemptId)!;
    const frozen = structuredClone(waiting.artifacts);
    const paused = await f.controller.command(waiting.id, { action: "pause", requestId: "pause-before-response" });
    assert.equal(paused.forwardOperatorPaused, true);
    f.setTime(attempt.deadlineAt - 1);
    const recorded = await f.controller.submitManual(waiting.id, answer);
    assert.equal(recorded.status, "paused"); assert.equal(recorded.forwardOperatorPaused, true);
    assert.equal(recorded.terminal, null); assert.equal(recorded.stageId, waiting.stageId);
    assert.equal(recorded.activeAttemptId, answer.attemptId); assert.equal(recorded.totalRequests, 1);
    const raw = recorded.attempts.find(item => item.id === answer.attemptId)!;
    assert.equal(raw.status, "response_recorded"); assert.equal(raw.response, answer.response);
    assert.equal(raw.responseSha256, sha(answer.response));
    assert.deepEqual(recorded.artifacts, frozen);
    assert.equal(recorded.stages[waiting.stageId].status, "active");
    assert.deepEqual(await f.controller.submitManual(waiting.id, answer), recorded);
    assert.deepEqual(await f.restart().read(waiting.id), recorded);
    f.controller.dispose();
    f.setTime(attempt.deadlineAt + 1);
    const restarted = f.restart(), resume = { action, requestId: `explicit-resume-${action}` };
    const accepted = await restarted.command(waiting.id, resume);
    assert.equal(accepted.totalRequests, 1); assert.equal(accepted.attempts.length, 1);
    assert.equal(accepted.attempts[0].status, "accepted"); assert.equal(accepted.activeAttemptId, null);
    assert.equal(accepted.stages[waiting.stageId].status, "accepted");
    assert.equal(accepted.stageId, "source_formula_ledger"); assert.equal(accepted.terminal, null);
    assert.equal(accepted.stages.source_formula_ledger.requests, 0);
    assert.equal(accepted.artifacts.filter(item => item.stageId === waiting.stageId).length, 1);
    assert.deepEqual(accepted.artifacts.filter(item => frozen.some(original => original.id === item.id)), frozen);
    assert.deepEqual(await restarted.command(waiting.id, resume), accepted);
    assert.deepEqual(await restarted.submitManual(waiting.id, answer), accepted);
  });
}

test("limited-report retry_current consumes its scientific repair allowance and falls back when one repair is exhausted", async t => {
  const f = await fixture(t);
  const source = await f.controller.command(f.initial.id, { action: "auto", requestId: "prepare-limited-repair-source" });
  const sourceAttempt = source.attempts.find(item => item.id === source.activeAttemptId)!;
  await f.controller.failManualDispatch(source.id, { attemptId: sourceAttempt.id, inputFingerprint: sourceAttempt.inputFingerprint,
    error: "Synthetic permanent source failure preceding a report correction.", retryable: false, receiptSha256: sha("source-before-report-repair") });
  let state = await f.controller.command(source.id, { action: "auto", requestId: "prepare-limited-report-repair" });
  assert.equal(state.stageId, "final_report"); assert.equal(state.totalRequests, 2);
  const requestCorrection = (result: V4StageResult) => {
    result.disposition = "retry_current"; result.artifacts = []; delete result.onExhaustion;
    result.decision.summary = "The unaccepted report incorrectly conflates an unknown request outcome with a scientific result; correct this report before acceptance.";
    result.decision.blockingIssues = ["Correct the current report's evidence interpretation without changing any frozen upstream artifact."];
  };
  state = await f.controller.submitManual(state.id, manualAnswer(state, requestCorrection));
  assert.equal(state.terminal, null); assert.equal(finalArtifact(state), undefined);
  assert.equal(state.stageId, "final_report"); assert.equal(state.nextCallKind, "scientific_repair");
  assert.equal(state.stages.final_report.calls.format_repair, 0); assert.equal(state.stages.final_report.calls.scientific_repair, 0);
  state = await f.controller.command(state.id, { action: "continue", requestId: "one-limited-scientific-repair" });
  assert.equal(state.attempts.find(item => item.id === state.activeAttemptId)?.kind, "scientific_repair");
  assert.equal(state.totalRequests, 3); assert.equal(state.stages.final_report.calls.scientific_repair, 1);
  const ended = await f.controller.submitManual(state.id, manualAnswer(state, requestCorrection));
  assertFinalPublished(ended, "local_mechanical"); assert.equal(ended.totalRequests, 3);
  assert.equal(ended.stages.final_report.requests, 2); assert.equal(ended.stages.final_report.calls.scientific_repair, 1);
  assert.equal(ended.stages.final_report.calls.format_repair, 0);
  assert.deepEqual(ended.attempts.filter(item => item.stageId === "final_report").map(item => item.kind), ["author", "scientific_repair"]);
  assert.equal(ended.terminal?.kind, "technical_stop");
  assert.equal(finalArtifact(ended)!.content.scientificAcceptance, false);
});

for (const disposition of ["close_evidence_insufficient", "close_invalid_premise"] as const) {
  test(`Final Report ${disposition} without a report artifact cannot close the task as a scientific result`, async t => {
    const f = await fixture(t), start = atStage(f.store, "final_report");
    const emptyClosure = (result: V4StageResult) => {
      result.disposition = disposition; result.artifacts = [];
      result.decision.summary = "Synthetic closing diagnostic without the required final report body.";
      result.decision.reviewStatus = "complete"; result.decision.remainingClaims = "insufficient";
      result.decision.remainingContribution = "unassessed";
    };
    let state = await f.controller.command(start.id, { action: "continue", requestId: `prepare-empty-${disposition}` });
    state = await f.controller.submitManual(start.id, manualAnswer(state, emptyClosure));
    assert.equal(state.terminal, null); assert.equal(finalArtifact(state), undefined);
    assert.equal(state.stageId, "final_report"); assert.equal(state.nextCallKind, "format_repair");
    assert.equal(state.attempts[0].status, "rejected");
    assert.match(state.attempts[0].error!, /Final Report.*body|report.*required/i);
    state = await f.controller.command(start.id, { action: "continue", requestId: `repair-empty-${disposition}` });
    const ended = await f.controller.submitManual(start.id, manualAnswer(state, emptyClosure));
    assertFinalPublished(ended, "local_mechanical");
    assert.equal(ended.terminal?.kind, "technical_stop"); assert.equal(ended.terminal?.decisionAttemptId, null);
    assert.equal(ended.totalRequests, 2); assert.equal(ended.stages.final_report.calls.format_repair, 1);
    assert.equal(finalArtifact(ended)!.content.scientificAcceptance, false);
  });
}

test("normal API final report and terminal status publish together, then remain immutable across restart and repeated submission", async t => {
  const f = await fixture(t);
  const start = f.store.constructCheckpoint(session => {
    session.stageId = "final_report";
    const content = { target: { question: "Synthetic fixture only" }, targetNovelty: { note: "No real novelty certified" }, claimEvidenceContract: { note: "No science certified" } };
    session.artifacts.push({ id: "research_target_contract:research_contract_bundle", stageId: "research_target_contract",
      kind: "research_contract_bundle", content, sha256: sha(JSON.stringify(content)), author: "externally_supplied" });
    session.stages.research_target_contract.status = "accepted";
    session.stages.research_target_contract.acceptedArtifactIds.push("research_target_contract:research_contract_bundle");
  });
  const pending = await f.controller.command(start.id, { action: "continue", requestId: "normal-final-author" });
  const answer = manualAnswer(pending);
  const ended = await f.controller.submitManual(start.id, answer);
  assertFinalPublished(ended, "externally_supplied"); assert.equal(ended.terminal?.kind, "manuscript_candidate");
  assert.equal(ended.totalRequests, 1);
  for (const snapshot of f.store.versions) {
    if (snapshot.terminal) assertFinalPublished(snapshot, "externally_supplied");
    else assert.equal(finalArtifact(snapshot), undefined);
  }
  const saved = JSON.stringify(ended), revisions = f.store.versions.length;
  const restarted = f.restart();
  assert.equal(JSON.stringify(await restarted.read(start.id)), saved);
  assert.deepEqual(await restarted.submitManual(start.id, answer), ended);
  assert.deepEqual(await restarted.command(start.id, { action: "auto", requestId: "repeat-completed-final" }), ended);
  assert.equal(f.store.versions.length, revisions);
});

test("failed atomic final publication leaves a recoverable nonterminal response and recovery does not reserve a second report", async t => {
  const f = await fixture(t), start = exhaustedUpstream(f.store);
  const pending = await f.controller.command(start.id, { action: "auto", requestId: "prepare-final-to-recover" });
  assert.equal(pending.stageId, "final_report"); assert.equal(pending.totalRequests, 100);
  const answer = manualAnswer(pending, result => {
    result.decision.summary = "The limited report preserves the original failed workflow and uncertainty.";
  });
  f.store.failNextTerminalCommit = true;
  await assert.rejects(f.controller.submitManual(start.id, answer), /Injected atomic terminal publication failure/);
  const checkpoint = (await f.store.read(start.id))!;
  assert.equal(checkpoint.terminal, null); assert.equal(finalArtifact(checkpoint), undefined);
  assert.equal(checkpoint.totalRequests, 100);
  assert.equal(checkpoint.attempts.find(item => item.id === answer.attemptId)?.status, "response_recorded");
  f.controller.dispose();
  const restarted = f.restart();
  assert.deepEqual(await restarted.read(start.id), checkpoint);
  const recovered = await restarted.command(start.id, { action: "recover", requestId: "recover-recorded-final" });
  assertFinalPublished(recovered, "externally_supplied");
  assert.equal(recovered.totalRequests, 100); assert.equal(recovered.stages.final_report.calls.author, 1);
  assert.deepEqual(await restarted.submitManual(start.id, answer), recovered);
});

test("historical absent policy remains absent on real journal reads and writes, and cannot be silently attached", async t => {
  const f = await fixture(t);
  const legacy = structuredClone(f.initial); delete legacy.forwardRuntimePolicy;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-policy-history-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  const controller = new V4Controller({ store, stageProtocols: [protocol], now: () => 1_000_000,
    provider: { mode: "simulation", async complete() { throw new Error("No provider permitted in legacy read/write check"); } } });
  t.after(async () => {
    controller.dispose();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^autophysicist-v4-policy-history-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 30 });
  });
  await store.create(legacy);
  const revision = path.join(store.rootPath, legacy.id, "revision-0.json"), original = await fs.readFile(revision);
  assert.deepEqual(await controller.read(legacy.id), legacy);
  const paused = await controller.command(legacy.id, { action: "pause", requestId: "historical-pause" });
  assert.equal(Object.hasOwn(paused, "forwardRuntimePolicy"), false);
  assert.equal(paused.definitionSha256, legacy.definitionSha256); assert.equal(paused.budgetVersion, legacy.budgetVersion);
  assert.deepEqual(await fs.readFile(revision), original);
  const attemptedMigration = structuredClone(paused);
  attemptedMigration.revision++; attemptedMigration.forwardRuntimePolicy = { ...FORWARD_RUNTIME_POLICY_BINDING };
  await assert.rejects(store.commit(paused.id, paused.revision, attemptedMigration), V4StoreIntegrityError);
  assert.deepEqual(await controller.read(legacy.id), paused);
});

test("limited-report envelope rejection spends the single format repair and a second rejection delivers the local report", async t => {
  const f = await fixture(t);
  const source = await f.controller.command(f.initial.id, { action: "auto", requestId: "prepare-envelope-rejection-source" });
  const sourceAttempt = source.attempts.find(item => item.id === source.activeAttemptId)!;
  await f.controller.failManualDispatch(source.id, { attemptId: sourceAttempt.id, inputFingerprint: sourceAttempt.inputFingerprint,
    error: "Synthetic permanent source failure preceding a limited-report envelope rejection.", retryable: false, receiptSha256: sha("source-before-envelope-rejection") });
  let state = await f.controller.command(source.id, { action: "auto", requestId: "prepare-limited-report-envelope" });
  assert.equal(state.stageId, "final_report"); assert.equal(state.totalRequests, 2);
  assert.equal(state.forwardCompletion?.outcome, "technical_stop"); assert.equal(state.terminal, null);
  const authorAttempt = state.attempts.find(item => item.id === state.activeAttemptId)!;
  assert.equal(authorAttempt.kind, "author"); assert.equal(authorAttempt.stageId, "final_report");
  assert.ok(authorAttempt.preparedInput!.prompt.includes("FINAL REPORT — LIMITED DELIVERY"));
  const policy = structuredClone(state.forwardRuntimePolicy);
  assert.deepEqual(policy, FORWARD_RUNTIME_POLICY_BINDING);
  // The bad answer echoes the REQUEST_BINDING runtime policy as a top-level response field; the report body itself is complete.
  const echoBinding = (result: V4StageResult) => { (result as unknown as Record<string, unknown>).forwardRuntimePolicy = policy; };
  const envelopeRejection = /Invalid limited final-report envelope or input binding: unexpected top-level keys \[forwardRuntimePolicy\]/;
  const firstAnswer = manualAnswer(state, echoBinding);
  assert.equal(JSON.parse(firstAnswer.response).disposition, "finish_limited_report");
  const rejectedOnce = await f.controller.submitManual(state.id, firstAnswer);
  const first = rejectedOnce.attempts.find(item => item.id === firstAnswer.attemptId)!;
  assert.equal(first.status, "rejected"); assert.equal(first.response, firstAnswer.response);
  assert.match(first.error!, envelopeRejection);
  assert.equal(rejectedOnce.nextCallKind, "format_repair"); assert.equal(rejectedOnce.terminal, null);
  assert.equal(rejectedOnce.status, "ready"); assert.equal(rejectedOnce.activeAttemptId, null);
  assert.equal(rejectedOnce.stageId, "final_report"); assert.equal(finalArtifact(rejectedOnce), undefined);
  assert.equal(rejectedOnce.repairIssues[0], first.error);
  assert.equal(rejectedOnce.totalRequests, 2); assert.equal(rejectedOnce.stages.final_report.requests, 1);
  assert.equal(rejectedOnce.stages.final_report.calls.format_repair, 0);
  assert.equal(rejectedOnce.stages.final_report.calls.scientific_repair, 0);
  assert.equal(rejectedOnce.forwardCompletion?.issues.some(issue => issue.stageId === "final_report"), false);
  state = await f.controller.command(state.id, { action: "continue", requestId: "single-limited-format-repair" });
  assert.equal(state.terminal, null); assert.equal(state.stageId, "final_report");
  const repair = state.attempts.find(item => item.id === state.activeAttemptId)!;
  assert.equal(repair.kind, "format_repair"); assert.equal(repair.stageId, "final_report");
  assert.equal(state.totalRequests, 3); assert.equal(state.stages.final_report.requests, 2);
  assert.equal(state.stages.final_report.calls.format_repair, 1);
  assert.ok(repair.preparedInput!.prompt.includes("FINAL REPORT — LIMITED DELIVERY"));
  assert.ok(repair.preparedInput!.prompt.includes("CORRECTION_ISSUES"));
  assert.ok(repair.preparedInput!.prompt.includes("unexpected top-level keys [forwardRuntimePolicy]; REQUEST_BINDING values are not response fields"));
  const secondAnswer = manualAnswer(state, echoBinding);
  assert.equal(JSON.parse(secondAnswer.response).disposition, "finish_limited_report");
  const ended = await f.controller.submitManual(state.id, secondAnswer);
  assertFinalPublished(ended, "local_mechanical");
  assert.equal(ended.terminal?.kind, "technical_stop");
  assert.equal(ended.terminal?.kind, ended.forwardCompletion?.outcome);
  assert.equal(ended.terminal?.reason, "Final report delivered locally as factual records; no API scientific acceptance was inferred.");
  assert.equal(ended.terminal?.decisionAttemptId, null);
  const lastIssue = ended.forwardCompletion!.issues.at(-1)!;
  assert.equal(lastIssue.reason, "format_repair budget exhausted.");
  assert.equal(lastIssue.stageId, "final_report"); assert.equal(lastIssue.kind, "technical_stop");
  assert.equal(lastIssue.decisionAttemptId, null);
  assert.equal(ended.totalRequests, 3); assert.equal(ended.stages.final_report.requests, 2);
  assert.equal(ended.stages.final_report.calls.author, 1); assert.equal(ended.stages.final_report.calls.format_repair, 1);
  assert.equal(ended.stages.final_report.calls.scientific_repair, 0);
  const finalAttempts = ended.attempts.filter(item => item.stageId === "final_report");
  assert.deepEqual(finalAttempts.map(item => item.kind), ["author", "format_repair"]);
  for (const [attempt, answer] of [[finalAttempts[0], firstAnswer], [finalAttempts[1], secondAnswer]] as const) {
    assert.equal(attempt.id, answer.attemptId); assert.equal(attempt.status, "rejected");
    assert.equal(attempt.response, answer.response); assert.equal(attempt.responseSha256, sha(answer.response));
    assert.match(attempt.error!, envelopeRejection);
  }
  assert.equal(finalArtifact(ended)!.content.scientificAcceptance, false);
  assert.equal(ended.artifacts.some(item => item.author === "externally_supplied" && item.kind === "final_report"), false);
  for (const snapshot of f.store.versions) {
    if (snapshot.terminal) assertFinalPublished(snapshot, "local_mechanical");
    else assert.equal(finalArtifact(snapshot), undefined);
  }
  assert.deepEqual(await f.restart().command(state.id, { action: "auto", requestId: "no-request-after-local-report" }), ended);
});
