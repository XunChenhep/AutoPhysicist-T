import assert from "node:assert/strict";
import test from "node:test";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { V4_POLICY } from "../src/v4/contract.js";
import type { V4Session, V4StageState } from "../src/v4/types.js";
import { attachV4WorkspaceRuntime, isV4OriginalSession, projectV4Session, type V4WorkspaceRuntime } from "../../src/v4OriginalProjection.js";
import { projectV4ExecutionTiming, projectV4RequestTiming, selectV4ActiveApiReceipt } from "../../src/v4RequestTiming.js";
import { createV4WorkspaceProjects, type V4WorkspaceEnvelope } from "../../src/v4WorkspaceProjects.js";

const id = "v4-request-timing-test", attemptId = "current-ledger-request", hash = "a".repeat(64);
function fixture(): { session: V4Session; runtime: V4WorkspaceRuntime } {
  const stageId = "source_formula_ledger";
  const stages = Object.fromEntries(WORKFLOW_DEFINITION.navigatorStages.map(stage => {
    const state: V4StageState = { status: stage.id === stageId ? "active" : "not_started", startedAt: null,
      requests: 0, acceptedArtifactIds: [], reason: null,
      calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 } };
    return [stage.id, state];
  }));
  const session: V4Session = {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id,
    revision: 3, definitionSha256: hash, workflowVersion: "test", artifactProtocolVersion: V4_POLICY.artifactProtocolVersion,
    budgetVersion: "test", stageProtocolId: "manual-research-v1", stageProtocolSha256: hash,
    manualProvider: { modelId: "manual", contextTokens: 1000000, maxOutputTokens: 384000, safetyTokens: 32000 },
    createdAt: 1000, lastObservedAt: 2000, deadlineAt: 99999999, status: "paused", stageId, stages,
    limits: structuredClone(V4_POLICY.limits), totalRequests: 1,
    usage: { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [], activeAttemptId: attemptId, activeCommandKey: null, commands: [], nextCallKind: "author",
    nextEligibleAt: 0, repairIssues: [], terminal: null,
    attempts: [{ id: attemptId, commandKey: "command", stageId, kind: "author", modelId: "manual", ownerId: "operator", ownerPid: 1,
      status: "waiting_manual", inputFingerprint: hash, subject: { kind: "source_scope", artifactId: "seed:source" },
      startedAt: 1200, deadlineAt: 9999999, response: null, responseSha256: null, error: null }],
  };
  const runtime: V4WorkspaceRuntime = {
    busy: true, autoResearchEnabled: false, externalDataAcquisitionEnabled: false, selectedModelId: "provider", error: null,
    automatic: { sessionId: id, revision: 3, dispatchCount: 1, notice: "Recorded transport", binding: { enabled: true },
      receipts: [{ attemptId, model: { model: "provider-model" }, status: "dispatching", error: null,
        startedAt: 10000, deadlineAt: 70000, requestTimeoutMs: 60000, completedAt: null, responseSha256: null }] },
  };
  return { session, runtime };
}

test("v4 request timing uses the exact dispatch timestamps, never the manual reservation or browser clock as a new start", () => {
  const { session, runtime } = fixture(), before = JSON.stringify({ session, runtime }), view = projectV4Session(session);
  assert.equal(view.v4Projection.activeAttemptStartedAt, 1200);
  assert.equal(view.v4Projection.activeAttemptDeadlineAt, 9999999);
  assert.deepEqual(projectV4RequestTiming(view, runtime, 21500), {
    sessionId: id, attemptId, stageId: "source_formula_ledger", startedAt: 10000, originalDeadlineAt: 70000, deadlineAt: 70000,
    requestTimeoutMs: 60000, elapsedSeconds: 11, remainingSeconds: 49, expired: false,
  });
  assert.deepEqual(projectV4RequestTiming(view, runtime, 21500), projectV4RequestTiming(projectV4Session(structuredClone(session)), structuredClone(runtime), 21500));
  assert.equal(JSON.stringify({ session, runtime }), before);
});

test("v4 timing uses the recorded effective deadline when the fixed manual boundary is shorter than HTTP timeout", () => {
  const { session, runtime } = fixture();
  session.attempts[0].deadlineAt = 45000;
  runtime.automatic!.receipts[0].deadlineAt = 45000;
  const timing = projectV4RequestTiming(projectV4Session(session), runtime, 20000)!;
  assert.equal(timing.requestTimeoutMs, 60000);
  assert.equal(timing.deadlineAt, 45000);
  assert.equal(timing.remainingSeconds, 25);
});

test("v4 countdown retains nearer task and stage deadlines without inventing an extra time allowance", () => {
  for (const boundary of ["task", "stage"] as const) {
    const { session, runtime } = fixture();
    if (boundary === "task") session.deadlineAt = 45000;
    else { session.stages[session.stageId].startedAt = 10000; session.limits.stageMs = 35000; }
    runtime.automatic!.receipts[0].deadlineAt = 45000;
    assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 20000)!.remainingSeconds, 25);
    runtime.automatic!.receipts[0].deadlineAt = 45001;
    assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 20000), null);
  }
});

function executionFixture() {
  const { session, runtime } = fixture();
  session.stageId = "program_execution"; session.activeAttemptId = null;
  runtime.automatic = null;
  runtime.execution = { sessionId: id, revision: 3, runId: "run-1", status: "running", initiatedAt: 10000, startedAt: 10100,
    originalDeadlineAt: 1810000, deadlineAt: 1810000, effectiveDeadlineAt: 1810000, timeoutMs: 1800000,
    hardDeadlineAt: session.deadlineAt, scopeSha256: hash, deadlineExtensions: [], deadlineDeliveries: [], receiptSha256: null, issues: [] };
  return { session, runtime };
}

test("program countdown uses its real run and durable extension, without synthesizing API attempts", () => {
  const { session, runtime } = executionFixture(), before = JSON.stringify({ session, runtime });
  const initial = projectV4ExecutionTiming(projectV4Session(session), runtime, 20000)!;
  assert.equal(initial.kind, "program_execution"); assert.equal(initial.remainingSeconds, 1790);
  assert.equal(initial.attemptId, "run-1"); assert.equal(session.activeAttemptId, null);
  assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 20000), null);
  assert.equal(JSON.stringify({ session, runtime }), before);
  runtime.execution!.deadlineExtensions.push({ requestIdSha256: hash, recordedAt: 30000, additionalMs: 1800000,
    previousDeadlineAt: 1810000, effectiveDeadlineAt: 3610000, provenance: "explicit_user_extension" });
  runtime.execution!.deadlineDeliveries.push({ requestIdSha256: hash, recordedAt: 31000, status: "applied", reason: null });
  runtime.execution!.deadlineAt = runtime.execution!.effectiveDeadlineAt = 3610000;
  const extended = projectV4ExecutionTiming(projectV4Session(session), runtime, 60000)!;
  assert.equal(extended.startedAt, 10000); assert.equal(extended.originalDeadlineAt, 1810000); assert.equal(extended.remainingSeconds, 3550);
  assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 3610000)!.expired, true);
});

test("program countdown rejects stale, ambiguous, finished, unbound and invented extension state", () => {
  const cases: Array<(session: V4Session, runtime: V4WorkspaceRuntime) => void> = [
    (_s,r) => { r.busy = false; }, (_s,r) => { r.execution = null; }, (_s,r) => { r.execution!.sessionId = "other"; },
    (_s,r) => { r.execution!.status = "completed"; }, (_s,r) => { r.execution!.receiptSha256 = hash; },
    (_s,r) => { r.execution!.effectiveDeadlineAt++; }, (_s,r) => { r.execution!.deadlineAt++; },
    (_s,r) => { r.execution!.initiatedAt = undefined; }, (_s,r) => { r.execution!.timeoutMs = 0; },
    (s) => { s.deadlineAt = 1800000; }, (s) => { s.activeAttemptId = attemptId; },
    (s) => { s.stageId = "computation_review"; }, (_s,r) => { r.execution!.revision = -1; },
    (_s,r) => { r.execution!.deadlineExtensions.push({ requestIdSha256: hash, recordedAt: 30000, additionalMs: 1800000,
      previousDeadlineAt: 1810000, effectiveDeadlineAt: 3610000, provenance: "automatic_renewal" }); },
  ];
  for (const [i,change] of cases.entries()) {
    const { session, runtime } = executionFixture(); change(session,runtime);
    assert.equal(projectV4ExecutionTiming(projectV4Session(session),runtime,20000),null,`execution timing case ${i}`);
  }
});

function executionGrantFixture(delivery: "applied" | "pending" | "not_applied") {
  const result = executionFixture(), run = result.runtime.execution!;
  run.deadlineExtensions.push({ requestIdSha256: hash, recordedAt: 30000, additionalMs: 1800000,
    previousDeadlineAt: run.originalDeadlineAt, effectiveDeadlineAt: run.originalDeadlineAt + 1800000, provenance: "explicit_user_extension" });
  run.deadlineAt += 1800000;
  if (delivery !== "pending") run.deadlineDeliveries.push({ requestIdSha256: hash, recordedAt: 31000, status: delivery, reason: delivery === "applied" ? null : "Runtime delivery failed; old timer retained." });
  if (delivery === "applied") run.effectiveDeadlineAt = run.deadlineAt;
  return result;
}

test("pending and undelivered program grants retain the old visible countdown without adding time or disappearing", () => {
  for (const status of ["pending", "not_applied"] as const) {
    const { session, runtime } = executionGrantFixture(status), before = JSON.stringify({ session, runtime });
    const timing = projectV4ExecutionTiming(projectV4Session(session), runtime, 60000)!;
    assert.ok(timing, status); assert.equal(timing.deadlineAt, 1810000); assert.equal(timing.remainingSeconds, 1750);
    assert.equal(runtime.execution!.deadlineAt, 3610000, "raw recorded grant remains distinct from live effective time");
    assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 1810000)!.expired, true);
    assert.equal(JSON.stringify({ session, runtime }), before, "read/refresh neither authorizes nor edits a grant");
    runtime.execution!.effectiveDeadlineAt = runtime.execution!.deadlineAt;
    assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 60000), null, "an unapplied grant cannot manufacture extra time");
  }
});

test("late not-applied delivery keeps an expired timer at zero, while a falsely late applied delivery is rejected", () => {
  const { session, runtime } = executionGrantFixture("not_applied"), run = runtime.execution!;
  run.deadlineDeliveries[0].recordedAt = run.originalDeadlineAt + 1;
  const timing = projectV4ExecutionTiming(projectV4Session(session), runtime, run.originalDeadlineAt + 1000)!;
  assert.equal(timing.expired, true); assert.equal(timing.remainingSeconds, 0);
  run.deadlineDeliveries[0].status = "applied"; run.effectiveDeadlineAt = run.deadlineAt;
  assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, run.originalDeadlineAt + 1000), null);
});

test("program effective deadline advances only along the contiguous applied prefix, independently of the granted ceiling", () => {
  const { session, runtime } = executionGrantFixture("applied"), run = runtime.execution!;
  run.deadlineExtensions.push({ requestIdSha256: "b".repeat(64), recordedAt: 50000, additionalMs: 3600000,
    previousDeadlineAt: run.deadlineAt, effectiveDeadlineAt: run.deadlineAt + 3600000, provenance: "explicit_user_extension" });
  run.deadlineAt += 3600000;
  assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 60000)!.deadlineAt, 3610000);
  run.deadlineDeliveries.push({ requestIdSha256: "b".repeat(64), recordedAt: 51000, status: "applied", reason: null });
  run.effectiveDeadlineAt = run.deadlineAt;
  assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 60000)!.deadlineAt, 7210000);
  run.deadlineDeliveries.shift(); run.effectiveDeadlineAt = run.originalDeadlineAt;
  assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 60000)!.deadlineAt, 1810000,
    "a later delivery alone never skips an earlier undelivered grant");
});

test("duplicate, mismatched, future, backdated, out-of-order and unbounded delivery metadata is rejected", () => {
  const mutations: Array<(runtime: V4WorkspaceRuntime) => void> = [
    r => { r.execution!.deadlineDeliveries.push({ ...r.execution!.deadlineDeliveries[0] }); },
    r => { r.execution!.deadlineDeliveries[0].requestIdSha256 = "b".repeat(64); },
    r => { r.execution!.deadlineDeliveries[0].recordedAt = 29999; },
    r => { r.execution!.deadlineDeliveries[0].recordedAt = 60001; },
    r => { r.execution!.deadlineDeliveries[0].recordedAt = NaN; },
    r => { r.execution!.deadlineExtensions[0].effectiveDeadlineAt--; r.execution!.deadlineAt--; r.execution!.effectiveDeadlineAt--; },
    r => { r.execution!.deadlineExtensions[0].additionalMs = 1; },
    r => { r.execution!.runId = "arbitrary-run"; },
    r => { r.execution!.startedAt = 9999; },
    r => { r.execution!.startedAt = 60001; },
    r => { r.execution!.hardDeadlineAt = 3609999; },
    r => { r.execution!.hardDeadlineAt = Number.MAX_SAFE_INTEGER; },
    r => { r.execution!.timeoutMs = Number.MAX_SAFE_INTEGER; },
  ];
  for (const [index, mutate] of mutations.entries()) {
    const { session, runtime } = executionGrantFixture("applied"); mutate(runtime);
    assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 60000), null, `delivery mutation ${index}`);
  }
  const { session, runtime } = executionGrantFixture("applied"), run = runtime.execution!;
  run.deadlineExtensions.push({ requestIdSha256: "b".repeat(64), recordedAt: 40000, additionalMs: 1800000,
    previousDeadlineAt: run.deadlineAt, effectiveDeadlineAt: run.deadlineAt + 1800000, provenance: "explicit_user_extension" });
  run.deadlineDeliveries.push({ requestIdSha256: "b".repeat(64), recordedAt: 41000, status: "applied", reason: null });
  run.deadlineAt += 1800000; run.effectiveDeadlineAt = run.deadlineAt;
  const view = projectV4Session(session);
  assert.ok(projectV4ExecutionTiming(view, runtime, 60000));
  run.deadlineDeliveries.reverse(); assert.equal(projectV4ExecutionTiming(view, runtime, 60000), null, "delivery chronology cannot be reordered");
  run.deadlineDeliveries.reverse(); run.deadlineExtensions.reverse(); assert.equal(projectV4ExecutionTiming(view, runtime, 60000), null, "grant chain cannot be reordered");
});

test("program initial timeout is clipped to its exact fixed hard boundary, never a browser-selected shorter or longer start", () => {
  for (const boundary of ["scope", "stage", "task"] as const) {
    const { session, runtime } = executionFixture(), run = runtime.execution!;
    if (boundary === "stage") { session.stages[session.stageId].startedAt = 10000; session.limits.stageMs = 35000; }
    if (boundary === "task") session.deadlineAt = 45000;
    run.hardDeadlineAt = 45000; run.originalDeadlineAt = run.deadlineAt = run.effectiveDeadlineAt = 45000;
    assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 20000)!.remainingSeconds, 25);
    run.originalDeadlineAt = run.deadlineAt = run.effectiveDeadlineAt = 44000;
    assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 20000), null);
    run.originalDeadlineAt = run.deadlineAt = run.effectiveDeadlineAt = 45001;
    assert.equal(projectV4ExecutionTiming(projectV4Session(session), runtime, 20000), null);
  }
});

test("legacy receipt timing remains exact without inferring today's timeout, while missing timestamps stay unknown", () => {
  const { session, runtime } = fixture(), receipt = runtime.automatic!.receipts[0], view = projectV4Session(session);
  delete receipt.requestTimeoutMs;
  assert.equal(projectV4RequestTiming(view, runtime, 20000)!.requestTimeoutMs, null);
  assert.equal(projectV4RequestTiming(view, runtime, 20000)!.remainingSeconds, 50);
  delete receipt.startedAt;
  assert.equal(projectV4RequestTiming(view, runtime, 20000), null);
  assert.ok(selectV4ActiveApiReceipt(view, runtime), "known in-flight transport may lack a trustworthy timer");
  assert.match(attachV4WorkspaceRuntime(view, runtime).workflowProjection!.badge, /Awaiting API response/);
});

test("deadline expiry stops at zero without extending a timer or declaring response/cancellation", () => {
  const { session, runtime } = fixture(), before = JSON.stringify({ session, runtime }), view = projectV4Session(session);
  const lastMillisecond = projectV4RequestTiming(view, runtime, 69999)!;
  assert.equal(lastMillisecond.remainingSeconds, 1); assert.equal(lastMillisecond.expired, false);
  for (const now of [70000, 73000, 99999999]) {
    const timing = projectV4RequestTiming(view, runtime, now)!;
    assert.equal(timing.remainingSeconds, 0); assert.equal(timing.expired, true);
    assert.equal(timing.startedAt, 10000); assert.equal(timing.deadlineAt, 70000);
    assert.equal(timing.elapsedSeconds, Math.floor((now - 10000) / 1000));
  }
  assert.equal(JSON.stringify({ session, runtime }), before);
});

test("nonfinite, missing, contradictory, future-clock and out-of-scope timing facts cannot invent elapsed or remaining time", () => {
  const cases: Array<(session: V4Session, runtime: V4WorkspaceRuntime) => void> = [
    (_session, runtime) => { delete runtime.automatic!.receipts[0].startedAt; },
    (_session, runtime) => { delete runtime.automatic!.receipts[0].deadlineAt; },
    ...[NaN, Infinity, -1, 1200.5].map(value => (_session: V4Session, runtime: V4WorkspaceRuntime) => { runtime.automatic!.receipts[0].startedAt = value; }),
    ...[NaN, Infinity, -1, 70000.5, 10000, 99999999].map(value => (_session: V4Session, runtime: V4WorkspaceRuntime) => { runtime.automatic!.receipts[0].deadlineAt = value; }),
    ...[NaN, Infinity, -1, 0, 0.5, 1000, Number.MAX_SAFE_INTEGER].map(value => (_session: V4Session, runtime: V4WorkspaceRuntime) => { runtime.automatic!.receipts[0].requestTimeoutMs = value; }),
    (session) => { session.attempts[0].startedAt = 11000; },
    (session) => { session.attempts[0].deadlineAt = 60000; },
    (session) => { session.deadlineAt = 65000; },
  ];
  for (const [index, change] of cases.entries()) {
    const { session, runtime } = fixture(); change(session, runtime);
    assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 20000), null, `timing case ${index}`);
  }
  const { session, runtime } = fixture(), view = projectV4Session(session);
  for (const now of [NaN, Infinity, -1, 9999, 10000.5]) assert.equal(projectV4RequestTiming(view, runtime, now), null);
  view.v4Projection.activeAttemptStartedAt = null;
  assert.equal(projectV4RequestTiming(view, runtime, 20000), null);
});

test("paused idle, finished, stale, cross-session and ambiguous transports never show a request countdown", () => {
  const cases: Array<(session: V4Session, runtime: V4WorkspaceRuntime) => void> = [
    (_session, runtime) => { runtime.busy = false; },
    (_session, runtime) => { runtime.error = "Paused"; },
    (_session, runtime) => { runtime.automatic = null; },
    (_session, runtime) => { runtime.automatic!.binding = null; },
    (_session, runtime) => { runtime.automatic!.binding!.enabled = false; },
    (_session, runtime) => { runtime.automatic!.sessionId = "v4-other-session"; },
    (_session, runtime) => { delete runtime.automatic!.sessionId; },
    (_session, runtime) => { runtime.automatic!.receipts = []; },
    (_session, runtime) => { runtime.automatic!.receipts[0].attemptId = "previous-attempt"; },
    (_session, runtime) => { runtime.automatic!.receipts.push({ ...runtime.automatic!.receipts[0] }); },
    ...["admitted", "response_recorded", "failed", "outcome_unknown"].map(status => (_session: V4Session, runtime: V4WorkspaceRuntime) => { runtime.automatic!.receipts[0].status = status; }),
    (_session, runtime) => { runtime.automatic!.receipts[0].error = "Interrupted"; },
    (_session, runtime) => { runtime.automatic!.receipts[0].completedAt = 20000; },
    (_session, runtime) => { runtime.automatic!.receipts[0].responseSha256 = hash; },
    (session) => { session.status = "ready"; },
    (session) => { session.activeAttemptId = null; },
    (session) => { session.attempts[0].stageId = "source_resolution_digest"; },
    (session) => { session.attempts.push({ ...session.attempts[0] }); },
    ...["dispatching", "response_recorded", "accepted", "rejected", "outcome_unknown", "tool_requested"].map(status => (session: V4Session) => { session.attempts[0].status = status as V4Session["attempts"][number]["status"]; }),
  ];
  for (const [index, change] of cases.entries()) {
    const { session, runtime } = fixture(); change(session, runtime);
    const before = JSON.stringify({ session, runtime }), view = projectV4Session(session);
    assert.equal(selectV4ActiveApiReceipt(view, runtime), null, `inactive case ${index}`);
    assert.equal(projectV4RequestTiming(view, runtime, 20000), null, `inactive case ${index}`);
    assert.equal(JSON.stringify({ session, runtime }), before);
  }
  assert.equal(projectV4RequestTiming(null, fixture().runtime, 20000), null);
  assert.equal(projectV4RequestTiming(projectV4Session(fixture().session), null, 20000), null);
});

test("every terminal outcome hides timing even with a retained dispatch claim", () => {
  for (const kind of ["technical_stop", "cancelled", "evidence_insufficient", "invalid_premise", "manuscript_candidate"] as const) {
    const { session, runtime } = fixture();
    session.status = "terminal";
    session.terminal = { kind, at: 20000, stageId: session.stageId, reason: "Recorded terminal", decisionAttemptId: null,
      subject: session.attempts[0].subject, simulation: true, publicationReady: false, reportText: "Recorded report" };
    assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 20000), null, kind);
  }
});

test("old-stage receipts never become the active timer, and selecting a new session cannot reuse the previous start", () => {
  const { session, runtime } = fixture();
  runtime.automatic!.receipts.unshift({ ...runtime.automatic!.receipts[0], attemptId: "old-stage", status: "admitted", startedAt: 3000, completedAt: 9000 });
  assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 20000)!.startedAt, 10000);
  session.activeAttemptId = "next-request";
  session.attempts.push({ ...session.attempts[0], id: "next-request", startedAt: 80000 });
  assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 85000), null);
  runtime.automatic!.receipts.push({ ...runtime.automatic!.receipts[1], attemptId: "next-request", startedAt: 81000, deadlineAt: 141000 });
  assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 85000)!.elapsedSeconds, 4);
  const otherSession = structuredClone(session); otherSession.id = "v4-newly-selected-project";
  assert.equal(projectV4RequestTiming(projectV4Session(otherSession), runtime, 85000), null);
});

test("actual read-only workspace refresh preserves dispatch start and same-revision pause immediately removes timing", async () => {
  const { session, runtime } = fixture();
  let envelope: V4WorkspaceEnvelope = { session, runtime, draft: null }, writes = 0;
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async data => projectV4Session(data),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      if (init.method && init.method !== "GET") writes++;
      return structuredClone(envelope) as T;
    } });
  const first = await client.get(id), refreshed = await client.get(id);
  assert.ok(isV4OriginalSession(first)); assert.ok(isV4OriginalSession(refreshed));
  assert.equal(projectV4RequestTiming(first, runtime, 20000)!.elapsedSeconds, 10);
  assert.equal(projectV4RequestTiming(refreshed, runtime, 35000)!.elapsedSeconds, 25);
  assert.equal(projectV4RequestTiming(refreshed, runtime, 35000)!.startedAt, 10000);
  envelope = structuredClone(envelope); envelope.runtime.busy = false;
  const paused = await client.get(id); assert.ok(isV4OriginalSession(paused));
  assert.equal(projectV4RequestTiming(paused, envelope.runtime, 36000), null);
  assert.equal(paused.workflowRevision, first.workflowRevision);
  assert.equal(writes, 0); assert.equal(session.totalRequests, 1); assert.equal(session.attempts[0].deadlineAt, 9999999);
});

function extendedFixture() {
  const result = fixture(), receipt = result.runtime.automatic!.receipts[0];
  receipt.requestExtensions = [{ requestId: "explicit-30m", payloadSha256: hash, recordedAt: 20000,
    previousDeadlineAt: 70000, effectiveDeadlineAt: 1870000, requestedAdditionalMs: 1800000, addedMs: 1800000,
    hardDeadlineAt: result.session.attempts[0].deadlineAt }];
  receipt.effectiveDeadlineAt = 1870000;
  return result;
}

test("explicit recorded 30-minute and 1-hour extensions change only the effective countdown, not its start or original timeout", () => {
  const { session, runtime } = extendedFixture(), receipt = runtime.automatic!.receipts[0];
  const first = projectV4RequestTiming(projectV4Session(session), runtime, 30000)!;
  assert.equal(first.startedAt, 10000); assert.equal(first.elapsedSeconds, 20);
  assert.equal(first.originalDeadlineAt, 70000); assert.equal(first.requestTimeoutMs, 60000);
  assert.equal(first.deadlineAt, 1870000); assert.equal(first.remainingSeconds, 1840);
  receipt.requestExtensions!.push({ requestId: "explicit-1h", payloadSha256: hash, recordedAt: 40000,
    previousDeadlineAt: 1870000, effectiveDeadlineAt: 5470000, requestedAdditionalMs: 3600000, addedMs: 3600000,
    hardDeadlineAt: session.attempts[0].deadlineAt });
  receipt.effectiveDeadlineAt = 5470000;
  const before = JSON.stringify({ session, runtime });
  const next = projectV4RequestTiming(projectV4Session(session), runtime, 80000)!;
  assert.equal(next.startedAt, 10000); assert.equal(next.elapsedSeconds, 70); assert.equal(next.expired, false);
  assert.equal(next.deadlineAt, 5470000); assert.equal(next.remainingSeconds, 5390);
  assert.deepEqual(projectV4RequestTiming(projectV4Session(structuredClone(session)), structuredClone(runtime), 80000), next);
  assert.equal(JSON.stringify({ session, runtime }), before);
  assert.equal(session.totalRequests, 1); assert.equal(session.attempts[0].deadlineAt, 9999999);
});

test("a recorded extension capped by fixed attempt/task limits uses only the actual admitted added time", () => {
  const { session, runtime } = extendedFixture(), receipt = runtime.automatic!.receipts[0];
  session.attempts[0].deadlineAt = 100000; session.deadlineAt = 100000;
  Object.assign(receipt.requestExtensions![0], { addedMs: 30000, effectiveDeadlineAt: 100000, hardDeadlineAt: 100000 });
  receipt.effectiveDeadlineAt = 100000;
  const timing = projectV4RequestTiming(projectV4Session(session), runtime, 80000)!;
  assert.equal(timing.deadlineAt, 100000); assert.equal(timing.remainingSeconds, 20);
  assert.equal(timing.originalDeadlineAt, 70000); assert.equal(timing.requestTimeoutMs, 60000);
});

test("unbound, duplicate, impossible, nonmonotonic or expired extension chains never fabricate an extended countdown", () => {
  const changes: Array<(session: V4Session, runtime: V4WorkspaceRuntime) => void> = [
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions = []; },
    (_session, runtime) => { delete runtime.automatic!.receipts[0].requestExtensions; },
    (_session, runtime) => { delete runtime.automatic!.receipts[0].effectiveDeadlineAt; },
    (_session, runtime) => { runtime.automatic!.receipts[0].effectiveDeadlineAt = 123456; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].requestId = ""; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].payloadSha256 = "bad-hash"; },
    ...[9999, 70000, 70001, NaN].map(value => (_session: V4Session, runtime: V4WorkspaceRuntime) => { runtime.automatic!.receipts[0].requestExtensions![0].recordedAt = value; }),
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].previousDeadlineAt = 80000; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].addedMs = 0; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].addedMs = 3600000; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].requestedAdditionalMs = 1800001; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].effectiveDeadlineAt++; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].hardDeadlineAt = 1800000; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions![0].hardDeadlineAt = 99999999; },
    (_session, runtime) => { runtime.automatic!.receipts[0].requestExtensions!.push({ ...runtime.automatic!.receipts[0].requestExtensions![0] }); },
    (_session, runtime) => {
      const receipt = runtime.automatic!.receipts[0];
      receipt.requestExtensions!.push({ ...receipt.requestExtensions![0], requestId: "second", recordedAt: 19999,
        previousDeadlineAt: 1870000, effectiveDeadlineAt: 3670000 });
      receipt.effectiveDeadlineAt = 3670000;
    },
  ];
  for (const [index, change] of changes.entries()) {
    const { session, runtime } = extendedFixture(); change(session, runtime);
    assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 80000), null, `extension case ${index}`);
  }
  const { session, runtime } = extendedFixture();
  assert.equal(projectV4RequestTiming(projectV4Session(session), runtime, 19999), null, "future extension record is not current elapsed evidence");
});
