import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { finalArtifact } from "../src/v4/forwardCompletion.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { MANUAL_RESEARCH_LIMITS, MANUAL_RESEARCH_PROTOCOL_ID } from "../src/v4/manualResearchPolicy.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4Artifact, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";

const sha = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");
const CONTRADICTORY_SUMMARY = "Synthetic original API explanation: C3 supported. This deliberate contradiction must remain archived, not become the formal recorded status.";
const STATUS_LABEL = "ENGINE_RECORDED_SCIENTIFIC_STATUS_NOT_A_NEW_ASSESSMENT";
const APPENDIX_TITLE = "ENGINE RECORDED SCIENTIFIC STATUS — NOT A NEW SCIENTIFIC ASSESSMENT";
const providerConfig = { modelId: "recorded-status-offline-fixture", contextTokens: 1_000_000, maxOutputTokens: 4_000, safetyTokens: 100 };

/** Control integration fixture only. Scientific schema correctness is tested separately with the real protocol.
 * Limited Final preparation/validation is still selected by the actual controller, not this stub. */
const protocol: V4StageProtocol = {
  id: MANUAL_RESEARCH_PROTOCOL_ID, definitionSha256: sha("recorded-status-controller-integration-fixture"), stageIds: V4_STAGE_IDS,
  prepare(request) {
    const prompt = JSON.stringify({ inputFingerprint: request.inputFingerprint, artifacts: request.artifacts });
    return { protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: sha(prompt),
      inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt), ...request.manualProvider!,
      estimateKind: "utf8_byte_upper_bound", readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [],
      responseTemplate: mockStageSuccess(request) as unknown as Record<string, unknown> };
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

class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-recorded-status-integration";
  readonly history: V4Session[] = [];
  private saved: V4Session | null = null;
  async create(session: V4Session): Promise<void> {
    if (this.saved) throw new V4StoreConflictError();
    this.saved = structuredClone(session); this.history.push(structuredClone(session));
  }
  async read(id: string): Promise<V4Session | null> { return this.saved?.id === id ? structuredClone(this.saved) : null; }
  async commit(id: string, revision: number, next: V4Session): Promise<void> {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    assert.equal(next.revision, revision + 1); assert.equal(next.id, id);
    this.saved = structuredClone(next); this.history.push(structuredClone(next));
  }
  checkpoint(edit: (session: V4Session) => void): V4Session {
    assert(this.saved);
    const next = structuredClone(this.saved); edit(next); next.revision++;
    this.saved = structuredClone(next); this.history.push(structuredClone(next));
    return next;
  }
}

async function fixture(t: TestContext, historical = false) {
  const store = new MemoryStore(), controllers: V4Controller[] = [];
  let calls = 0;
  const restart = () => {
    const controller = new V4Controller({ store, stageProtocols: [protocol], now: () => 1_000_000,
      provider: { mode: "simulation", async complete() { calls++; throw new Error("No live provider, task, model or program is permitted in this fixture."); } } });
    controllers.push(controller); return controller;
  };
  const controller = restart();
  const created = await controller.create({ stageProtocolId: protocol.id, manualProvider: providerConfig,
    seed: { description: "Synthetic recorded-status controller fixture; no real research or evidence." },
    limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  assert.deepEqual(created.evidenceIntegrityPolicy, EVIDENCE_INTEGRITY_BINDING);
  const start = store.checkpoint(session => {
    session.stageId = "evidence_synthesis";
    if (historical) delete session.evidenceIntegrityPolicy;
  });
  t.after(() => { controllers.forEach(controller => controller.dispose()); assert.equal(calls, 0); });
  return { store, controller, start, restart };
}

function pendingAttempt(session: V4Session) {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
  assert(attempt?.preparedInput, `Missing saved request: ${session.stageId}; ${JSON.stringify(session.forwardCompletion)}`);
  return attempt;
}
function submission(session: V4Session, result: V4StageResult) {
  const attempt = pendingAttempt(session);
  return { requestId: `recorded-status-answer:${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(result) };
}
async function acceptedSynthesis(f: Awaited<ReturnType<typeof fixture>>) {
  const pending = await f.controller.command(f.start.id, { action: "continue", requestId: "prepare-synthetic-es" });
  assert.equal(pending.stageId, "evidence_synthesis"); assert.equal(pending.totalRequests, 1);
  const result = structuredClone(pendingAttempt(pending).preparedInput!.responseTemplate) as unknown as V4StageResult;
  result.disposition = "close_evidence_insufficient";
  result.artifacts = [{ kind: "evidence_synthesis", content: { summary: CONTRADICTORY_SUMMARY,
    claimAssessments: [{ claimId: "C1", status: "supported" }, { claimId: "C2", status: "insufficient" }, { claimId: "C3", status: "withdrawn" }],
    dependencyAssessments: [{ dependencyId: "D-COMP", status: "supported" }, { dependencyId: "D-NOV", status: "unresolved" }, { dependencyId: "D-DATA", status: "invalid" }],
    contributionStatus: "insufficient", contributionReason: "Synthetic unresolved contribution; no claim about real science." } }];
  result.decision.summary = CONTRADICTORY_SUMMARY;
  result.decision.remainingClaims = "insufficient"; result.decision.remainingContribution = "insufficient";
  result.decision.unresolvedIssues = ["Synthetic unsupported contribution; C3 withdrawn in the accepted structured assessment."];
  const answer = submission(pending, result);
  const accepted = await f.controller.submitManual(pending.id, answer);
  assert.equal(accepted.terminal, null);
  const artifact = accepted.artifacts.find(item => item.id === "evidence_synthesis:evidence_synthesis"); assert(artifact);
  assert.equal(artifact.author, "externally_supplied");
  assert.deepEqual(artifact.content, result.artifacts[0].content);
  assert(accepted.stages.evidence_synthesis.acceptedArtifactIds.includes(artifact.id));
  // A complete adverse assessment is recorded, without calling its scientific status passed.
  assert.equal(accepted.stages.evidence_synthesis.status, "failed");
  assert.equal(accepted.attempts.find(item => item.id === answer.attemptId)?.response, answer.response);
  assert.equal(accepted.attempts.find(item => item.id === answer.attemptId)?.responseSha256, sha(answer.response));
  return { accepted, artifact: structuredClone(artifact), answer };
}
async function finalRequest(f: Awaited<ReturnType<typeof fixture>>, start: V4Session): Promise<V4Session> {
  let current = start;
  for (let step = 0; step < 5 && !current.activeAttemptId && !current.terminal; step++) {
    current = await f.controller.command(current.id, { action: "continue", requestId: `to-final-${step}` });
  }
  assert.equal(current.stageId, "final_report"); assert.equal(current.terminal, null);
  assert.equal(pendingAttempt(current).stageId, "final_report");
  for (const stage of ["manuscript_draft", "manuscript_review", "journal_fit_review"]) {
    assert.equal(current.stages[stage].status, "not_executed"); assert.equal(current.stages[stage].requests, 0);
  }
  assert.equal(current.totalRequests, 2, "Only the submitted ES and first Final Report requests should be counted.");
  return current;
}
function limitedAnswer(session: V4Session) {
  const result = structuredClone(pendingAttempt(session).preparedInput!.responseTemplate) as unknown as V4StageResult;
  assert.equal(result.disposition, "finish_limited_report");
  const sections = { originalRequest: "Synthetic original request retained without any real research claim.",
    actualTarget: "No actual scientific target was certified in this isolated controller fixture.",
    completedWork: "One synthetic Evidence Synthesis assessment was recorded, including adverse findings.",
    unexecutedWork: "The three candidate-only manuscript stages were not executed.",
    evidenceAssessment: "API-authored body sentinel: C3 is withdrawn according to the recorded structured assessment; the conflicting original summary remains in its own immutable response.",
    failuresAndUncertainty: "D-NOV remains unresolved; D-DATA remains invalid; contribution is insufficient.",
    nextSteps: "Inspect the preserved records; no new scientific work or model call is authorized." };
  result.artifacts[0].content.sections = sections;
  result.decision.summary = "Synthetic limited Final Report preserves the original evidence and its known limitations.";
  return { answer: submission(session, result), sections };
}
function assertOriginals(session: V4Session, original: Awaited<ReturnType<typeof acceptedSynthesis>>) {
  assert.deepEqual(session.artifacts.find(item => item.id === original.artifact.id), original.artifact);
  const attempt = session.attempts.find(item => item.id === original.answer.attemptId); assert(attempt);
  assert.equal(attempt.response, original.answer.response); assert.equal(attempt.responseSha256, sha(original.answer.response));
  assert.equal(JSON.parse(attempt.response!).decision.summary, CONTRADICTORY_SUMMARY);
}
function assertAppendix(session: V4Session, original: V4Artifact) {
  const appendix = session.artifacts.filter(item => item.kind === "recorded_scientific_status");
  assert.equal(appendix.length, 1); assert.equal(appendix[0].author, "local_mechanical");
  assert.equal(appendix[0].content.scientificAcceptance, false);
  assert.equal(appendix[0].content.sourceArtifactId, original.id); assert.equal(appendix[0].content.sourceArtifactSha256, original.sha256);
  assert.deepEqual(appendix[0].content.claims, [{ id: "C1", status: "supported" }, { id: "C2", status: "insufficient" }, { id: "C3", status: "withdrawn" }]);
  assert.match(session.terminal!.reportText, /Claim C3: withdrawn/);
  assert.match(session.terminal!.reportText, /Dependency D-DATA: invalid/);
  assert.match(session.terminal!.reportText, /Recorded contribution: insufficient/);
  assert.equal(session.terminal!.reportText.split(APPENDIX_TITLE).length - 1, 1);
  assert.equal(session.terminal!.publicationReady, false);
}

test("controller records structured ES closure, sends exact facts to limited Final and appends them without rewriting API bytes", async t => {
  const f = await fixture(t), original = await acceptedSynthesis(f);
  const issue = original.accepted.forwardCompletion!.issues.find(item => item.stageId === "evidence_synthesis"); assert(issue);
  assert.match(issue.reason, /C3=withdrawn/); assert.match(issue.reason, /D-DATA=invalid/); assert.match(issue.reason, /Contribution=insufficient/);
  assert(issue.reason.includes(original.artifact.sha256)); assert.equal(issue.decisionAttemptId, original.answer.attemptId);
  assert(!issue.reason.includes("C3 supported"));
  const pending = await finalRequest(f, original.accepted), prompt = pendingAttempt(pending).preparedInput!.prompt;
  const record = readResearchPromptSection(prompt, STATUS_LABEL) as { facts: { sourceArtifactSha256: string; claims: unknown[] }; rule: string };
  assert.equal(record.facts.sourceArtifactSha256, original.artifact.sha256);
  assert.deepEqual(record.facts.claims, [{ id: "C1", status: "supported" }, { id: "C2", status: "insufficient" }, { id: "C3", status: "withdrawn" }]);
  assert.match(record.rule, /do not promote a withdrawn/);
  const authority = readResearchPromptSection(prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert.deepEqual(authority.find(item => item.id === original.artifact.id), original.artifact);
  const authored = limitedAnswer(pending), ended = await f.controller.submitManual(pending.id, authored.answer);
  assert.equal(ended.status, "terminal"); assert.equal(ended.terminal?.kind, "evidence_insufficient");
  const report = finalArtifact(ended); assert(report); assert.equal(report.author, "externally_supplied");
  assert.deepEqual(report.content.sections, authored.sections);
  assert(!String(report.content.report).includes(APPENDIX_TITLE), "The mechanical appendix must not be inserted into the API's report artifact.");
  assert(ended.terminal!.reportText.startsWith(String(report.content.report) + "\n\n"));
  assert.equal(ended.attempts.find(item => item.id === authored.answer.attemptId)?.response, authored.answer.response);
  assert.equal(ended.attempts.find(item => item.id === authored.answer.attemptId)?.responseSha256, sha(authored.answer.response));
  assertOriginals(ended, original); assertAppendix(ended, original.artifact);
  const restarted = f.restart(), before = JSON.stringify(ended);
  assert.equal(JSON.stringify(await restarted.command(ended.id, { action: "continue", requestId: "terminal-replay-read" })), before);
  assert.deepEqual(await restarted.submitManual(ended.id, authored.answer), ended);
});

test("controller local Final fallback preserves accepted structured statuses and original ES after a failed final dispatch", async t => {
  const f = await fixture(t), original = await acceptedSynthesis(f), pending = await finalRequest(f, original.accepted);
  const attempt = pendingAttempt(pending);
  const ended = await f.controller.failManualDispatch(pending.id, { attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    error: "Synthetic final provider unavailable; no real HTTP request occurred.", retryable: false, receiptSha256: sha("synthetic-final-unavailable") });
  assert.equal(ended.status, "terminal"); assert.equal(ended.stageId, "final_report");
  assert.equal(finalArtifact(ended)?.author, "local_mechanical");
  assert.equal(finalArtifact(ended)?.content.scientificAcceptance, false);
  assert.equal(finalArtifact(ended)?.content.deliveryMode, "local_factual_fallback");
  assert.equal(ended.totalRequests, 2); assert.equal(ended.stages.final_report.calls.transport_retry, 0);
  assert.match(ended.terminal!.reportText, /Synthetic final provider unavailable/);
  assertOriginals(ended, original); assertAppendix(ended, original.artifact);
  assert.deepEqual(await f.restart().read(ended.id), ended);
});

test("historical session without the new binding retains original closure prose and has no injected Final status section or appendix", async t => {
  const f = await fixture(t, true), original = await acceptedSynthesis(f);
  assert.equal(Object.hasOwn(original.accepted, "evidenceIntegrityPolicy"), false);
  assert.equal(original.accepted.forwardCompletion!.issues.find(item => item.stageId === "evidence_synthesis")!.reason, CONTRADICTORY_SUMMARY);
  const pending = await finalRequest(f, original.accepted), prompt = pendingAttempt(pending).preparedInput!.prompt;
  assert.throws(() => readResearchPromptSection(prompt, STATUS_LABEL), /Missing complete decoded/);
  const authored = limitedAnswer(pending), ended = await f.controller.submitManual(pending.id, authored.answer);
  assert.equal(ended.status, "terminal"); assert.equal(Object.hasOwn(ended, "evidenceIntegrityPolicy"), false);
  assert.equal(ended.terminal!.reportText, finalArtifact(ended)!.content.report);
  assert(!ended.artifacts.some(item => item.kind === "recorded_scientific_status"));
  assert(!ended.terminal!.reportText.includes(APPENDIX_TITLE));
  assertOriginals(ended, original);
  const saved = JSON.stringify(ended); assert.equal(JSON.stringify(await f.restart().read(ended.id)), saved);
});
