import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { DEFAULT_OPERATION_TIMEOUT_MS, DEFAULT_REQUEST_TIMEOUT_MS, NODE_TIMER_MAX_MS, OPERATION_TIMEOUT_POLICY_ID } from "../../shared/workflow-timeouts.mjs";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { ModelConfig } from "../src/types.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const model: ModelConfig = { id: "synthetic-timeout-model", model: "synthetic-model", label: "Synthetic timeout fixture", provider: "openai-compatible", baseUrl: "https://timeout.invalid/v1" };
const protocol: V4StageProtocol = {
  id: "manual-research-v1", definitionSha256: "a".repeat(64), stageIds: V4_STAGE_IDS.slice(0, 4),
  prepare(request) {
    const prompt = JSON.stringify({ syntheticTestOnly: true, fingerprint: request.inputFingerprint });
    return { protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: hash(prompt), inputBytes: Buffer.byteLength(prompt),
      inputTokenUpperBound: Buffer.byteLength(prompt), ...fixedManualProvider(request.modelId), estimateKind: "utf8_byte_upper_bound",
      readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [], responseTemplate: mockStageSuccess(request) as unknown as Record<string, unknown> };
  },
  validate: () => [],
  localIntake(request) { const result = mockStageSuccess(request); result.decision.reviewStatus = "not_required"; result.decision.remainingClaims = "unassessed"; result.decision.remainingContribution = "unassessed"; return result; },
};
async function fixture(t: TestContext, timeout?: number, transportRetries = 1) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-automatic-timeout-"));
  let at = 1_000_000, calls = 0;
  const controller = new V4Controller({ store: new V4SessionStore(path.join(root, "sessions")), now: () => at, stageProtocols: [protocol],
    provider: { mode: "simulation", complete: async () => { throw new Error("No legacy provider."); } } });
  const initial = await controller.create({ seed: { syntheticTestOnly: true }, stageProtocolId: protocol.id, manualProvider: fixedManualProvider(model.id), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0, transportRetries } });
  let send: typeof fetch = async () => reply();
  const options = () => ({ rootPath: path.join(root, "transport"), controller, now: () => at,
    ...(timeout === undefined ? {} : { requestTimeoutMs: timeout }), readModels: async () => [model], resolveModel: async () => model,
    fetch: (async (url, init) => { calls++; return send(url, init); }) as typeof fetch });
  const driver = new V4AutomaticDriver(options());
  await driver.configure(initial.id, { expectedRevision: initial.revision, modelId: model.id, enabled: true });
  const waiting = await controller.command(initial.id, { action: "auto", requestId: "synthetic-prepare" });
  const attempt = waiting.attempts.find(item => item.id === waiting.activeAttemptId)!;
  const answer = JSON.stringify(attempt.preparedInput!.responseTemplate);
  const raw = JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: "stop" }] });
  function reply() { return new Response(raw, { status: 200 }); }
  t.after(async () => {
    controller.dispose(); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-automatic-timeout-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, driver, options, controller, waiting, attempt, raw, reply, calls: () => calls, now: () => at,
    setTime: (value: number) => { at = value; }, setFetch: (fetch: typeof fetch) => { send = fetch; } };
}

test("automatic HTTP timeout uses the shared default and does not shorten the scientific manual handoff window", async t => {
  const f = await fixture(t);
  const result = await f.driver.dispatch(f.waiting.id), receipt = result.snapshot.receipts[0];
  assert.equal(receipt.requestTimeoutMs, DEFAULT_OPERATION_TIMEOUT_MS);
  assert.equal(receipt.operationTimeoutPolicyId, OPERATION_TIMEOUT_POLICY_ID);
  assert.equal(receipt.deadlineAt, Math.min(f.attempt.deadlineAt, receipt.startedAt + DEFAULT_OPERATION_TIMEOUT_MS));
  assert.ok(receipt.deadlineAt < f.attempt.deadlineAt, "manual waiting allowance is longer than HTTP timeout");
  assert.equal(result.session.attempts.find(item => item.id === f.attempt.id)!.deadlineAt, f.attempt.deadlineAt);
  assert.equal(result.session.totalRequests, f.waiting.totalRequests); assert.equal(f.calls(), 1);
});

test("configured transport timeout is positive, integral and bounded by Node's timer maximum before any filesystem/network work", () => {
  const forbidden = async () => { throw new Error("No operation is authorized in constructor validation."); };
  const options = { rootPath: path.join(os.tmpdir(), "unused-timeout-validation"), controller: { read: forbidden, submitManual: forbidden }, readModels: forbidden, resolveModel: forbidden };
  for (const requestTimeoutMs of [0, -1, Number.NaN, Infinity, 0.5, NODE_TIMER_MAX_MS + 1])
    assert.throws(() => new V4AutomaticDriver({ ...options, requestTimeoutMs }), /positive safe integer/);
  assert.doesNotThrow(() => new V4AutomaticDriver({ ...options, requestTimeoutMs: NODE_TIMER_MAX_MS }));
});

test("longer configured/socket waits never enlarge the thirty-minute operation default", async t => {
  const f = await fixture(t, NODE_TIMER_MAX_MS);
  const result = await f.driver.dispatch(f.waiting.id);
  assert.equal(result.snapshot.receipts[0].deadlineAt, result.snapshot.receipts[0].startedAt + DEFAULT_OPERATION_TIMEOUT_MS);
  assert.equal(result.snapshot.receipts[0].requestTimeoutMs, DEFAULT_OPERATION_TIMEOUT_MS); assert.equal(f.calls(), 1);
  const legacyEnvelope = await fixture(t, DEFAULT_REQUEST_TIMEOUT_MS);
  const ordinary = await legacyEnvelope.driver.dispatch(legacyEnvelope.waiting.id);
  assert.equal(ordinary.snapshot.receipts[0].requestTimeoutMs, 1_800_000);
  assert.equal(ordinary.session.attempts.find(item => item.id === legacyEnvelope.attempt.id)!.deadlineAt, legacyEnvelope.attempt.deadlineAt);
});

test("a stalled response body is aborted by the short HTTP timer with partial raw bytes retained and no restart resend", async t => {
  const f = await fixture(t, 35);
  const prefix = '{"partial":"preserve these received bytes';
  let sawAbort = false;
  f.setFetch(async (_url, init) => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(Buffer.from(prefix));
      init!.signal!.addEventListener("abort", () => { sawAbort = true; controller.error(new Error("Synthetic transport abort")); }, { once: true });
    } });
    return new Response(stream, { status: 200 });
  });
  // A referenced test watchdog keeps the isolated test alive while the production timer is correctly unref'ed.
  const watchdog = setTimeout(() => assert.fail("Short transport timeout failed to settle."), 3000);
  t.after(() => clearTimeout(watchdog));
  const result = await f.driver.dispatch(f.waiting.id); clearTimeout(watchdog);
  assert.equal(sawAbort, true); assert.equal(result.kind, "outcome_unknown"); assert.equal(result.failure!.retryable, true);
  const receipt = await f.driver.readReceipt(f.waiting.id, f.attempt.id);
  assert.equal(receipt!.wire!.responseText, prefix); assert.equal(receipt!.wire!.complete, false); assert.equal(receipt!.wire!.failure, "aborted");
  assert.equal(receipt!.deadlineAt - receipt!.startedAt, 35); assert.deepEqual(result.session, f.waiting);
  const restarted = new V4AutomaticDriver({ ...f.options(), requestTimeoutMs: NODE_TIMER_MAX_MS });
  await restarted.dispatch(f.waiting.id); await restarted.recover(f.waiting.id);
  assert.equal(f.calls(), 1); assert.equal((await restarted.readReceipt(f.waiting.id, f.attempt.id))!.deadlineAt, receipt!.deadlineAt);
});

test("a complete answer arriving at the exact saved HTTP deadline is recorded but never admitted or resent", async t => {
  const f = await fixture(t, 1000);
  f.setFetch(async () => { f.setTime(f.now() + 1000); return f.reply(); });
  const result = await f.driver.dispatch(f.waiting.id);
  assert.equal(result.kind, "outcome_unknown"); assert.equal(result.failure!.retryable, true); assert.deepEqual(result.session, f.waiting);
  assert.equal((await f.driver.readReceipt(f.waiting.id, f.attempt.id))!.wire!.responseText, f.raw);
  await new V4AutomaticDriver({ ...f.options(), requestTimeoutMs: NODE_TIMER_MAX_MS }).recover(f.waiting.id);
  await f.driver.dispatch(f.waiting.id); assert.equal(f.calls(), 1);
});

test("the thirty-minute work deadline rejects an answer inside the old five-minute socket grace", async t => {
  const f = await fixture(t, DEFAULT_REQUEST_TIMEOUT_MS);
  f.setFetch(async () => { f.setTime(f.now() + DEFAULT_OPERATION_TIMEOUT_MS); return f.reply(); });
  const result = await f.driver.dispatch(f.waiting.id);
  assert.equal(result.kind, "outcome_unknown");
  assert.equal(result.snapshot.receipts[0].requestTimeoutMs, 1_800_000);
  assert.equal(result.snapshot.receipts[0].wire!.complete, true, "complete late bytes remain audited");
  assert.deepEqual(result.session, f.waiting);
  const restarted = new V4AutomaticDriver({ ...f.options(), requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS });
  await restarted.recover(f.waiting.id); await restarted.dispatch(f.waiting.id);
  assert.equal(f.calls(), 1, "socket grace is neither scientific admission nor a fresh request");
});

test("expiry of a nearer fixed stage or task ceiling never becomes a retryable operation timeout", async t => {
  for (const clock of ["stage", "task"] as const) {
    const f = await fixture(t), read = f.controller.read.bind(f.controller), cap = f.now() + 5000;
    f.controller.read = async id => {
      const session = await read(id);
      if (session) {
        if (clock === "stage") session.limits.stageMs = cap - session.stages[session.stageId].startedAt!;
        else session.deadlineAt = cap;
      }
      return session;
    };
    f.setFetch(async () => { f.setTime(cap); return f.reply(); });
    const result = await f.driver.dispatch(f.waiting.id);
    assert.equal(result.snapshot.receipts[0].deadlineAt, cap);
    assert.equal(result.kind, "outcome_unknown"); assert.equal(result.failure!.retryable, false);
    assert.equal(f.calls(), 1);
  }
});

test("restart after raw publication but before marking a late reply cannot bypass the persisted transport deadline", async t => {
  const f = await fixture(t, 1000), original = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => {
    if (event.kind === "outcome_unknown") throw new Error("Synthetic interruption before late-result classification");
    return original(id, revision, event);
  };
  f.setFetch(async () => { f.setTime(f.now() + 1000); return f.reply(); });
  await assert.rejects(f.driver.dispatch(f.waiting.id), /Synthetic interruption/);
  const before = await f.driver.readReceipt(f.waiting.id, f.attempt.id);
  assert.equal(before!.status, "response_recorded"); assert.equal(before!.wire!.responseText, f.raw);
  const restarted = new V4AutomaticDriver({ ...f.options(), requestTimeoutMs: NODE_TIMER_MAX_MS });
  const result = await restarted.recover(f.waiting.id);
  assert.equal(result.kind, "outcome_unknown"); assert.equal(result.failure!.retryable, true); assert.match(result.failure!.error, /persisted automatic transport deadline/);
  assert.deepEqual(result.session, f.waiting); assert.equal(f.calls(), 1);
});

test("on-time raw bytes not yet scientifically persisted cannot acquire a renewed admission window after restart", async t => {
  const f = await fixture(t, 1000), options = f.options();
  const failing = new V4AutomaticDriver({ ...options, controller: { read: options.controller.read.bind(options.controller), submitManual: async () => { throw new Error("Synthetic pre-ingress crash"); } } });
  await assert.rejects(failing.dispatch(f.waiting.id), /pre-ingress crash/);
  const raw = await failing.readReceipt(f.waiting.id, f.attempt.id);
  assert.equal(raw!.status, "response_recorded"); assert.ok(raw!.completedAt! < raw!.deadlineAt);
  f.setTime(raw!.deadlineAt);
  const recovered = await new V4AutomaticDriver({ ...f.options(), requestTimeoutMs: NODE_TIMER_MAX_MS }).recover(f.waiting.id);
  assert.equal(recovered.kind, "outcome_unknown"); assert.deepEqual(recovered.session, f.waiting); assert.equal(f.calls(), 1);
});

test("an answer already scientifically persisted may reconcile its audit after expiry without submitting twice", async t => {
  const f = await fixture(t, 1000), original = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => {
    if (event.kind === "admitted") throw new Error("Synthetic post-ingress crash");
    return original(id, revision, event);
  };
  await assert.rejects(f.driver.dispatch(f.waiting.id), /post-ingress crash/);
  const savedScience = await f.controller.read(f.waiting.id);
  f.setTime(f.now() + 1000);
  const options = f.options();
  const recovered = await new V4AutomaticDriver({ ...options, controller: { read: options.controller.read.bind(options.controller), submitManual: async () => { throw new Error("Already persisted answer must not be submitted twice."); } } }).recover(f.waiting.id);
  assert.equal(recovered.kind, "admitted"); assert.deepEqual(recovered.session, savedScience); assert.equal(f.calls(), 1);
});

test("legacy claims without timeout provenance retain their original saved deadline and remain readable without migration", async t => {
  const f = await fixture(t, 1000), original = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => {
    if (event.kind === "claim") {
      const receipt = { ...event.receipt, deadlineAt: f.attempt.deadlineAt }; delete receipt.requestTimeoutMs; delete receipt.operationTimeoutPolicyId;
      return original(id, revision, { ...event, receipt });
    }
    if (event.kind === "admitted") throw new Error("Synthetic legacy publication crash");
    return original(id, revision, event);
  };
  await assert.rejects(f.driver.dispatch(f.waiting.id), /legacy publication crash/);
  const before = await f.driver.readReceipt(f.waiting.id, f.attempt.id);
  assert.equal(before!.requestTimeoutMs, undefined); assert.equal(before!.deadlineAt, f.attempt.deadlineAt);
  const result = await new V4AutomaticDriver({ ...f.options(), requestTimeoutMs: 1 }).recover(f.waiting.id);
  assert.equal(result.kind, "admitted"); assert.equal(result.snapshot.receipts[0].deadlineAt, f.attempt.deadlineAt);
  assert.equal(result.snapshot.receipts[0].requestTimeoutMs, undefined); assert.equal(f.calls(), 1);
});

test("journal validation rejects a new claim whose saved deadline exceeds its recorded HTTP allowance before sending", async t => {
  const f = await fixture(t, 1000), original = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => original(id, revision,
    event.kind === "claim" ? { ...event, receipt: { ...event.receipt, requestTimeoutMs: 1 } } : event);
  await assert.rejects(f.driver.dispatch(f.waiting.id), /Invalid or duplicate automatic dispatch claim/);
  assert.equal(f.calls(), 0); assert.deepEqual((await f.driver.read(f.waiting.id)).receipts, []);
});

test("tagged operation policy rejects fabricated longer defaults before dispatch while legacy claims remain readable", async t => {
  for (const patch of [
    { operationTimeoutPolicyId: "invented-time-grant" },
    { requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS },
  ]) {
    const f = await fixture(t), append = f.driver.store.append.bind(f.driver.store);
    f.driver.store.append = async (id, revision, event) => append(id, revision,
      event.kind === "claim" ? { ...event, receipt: { ...event.receipt, ...patch } } as typeof event : event);
    await assert.rejects(f.driver.dispatch(f.waiting.id), /Invalid or duplicate automatic dispatch claim/);
    assert.equal(f.calls(), 0); assert.equal((await f.driver.read(f.waiting.id)).dispatchCount, 0);
  }
  const legacy = await fixture(t), append = legacy.driver.store.append.bind(legacy.driver.store);
  legacy.driver.store.append = async (id, revision, event) => {
    if (event.kind !== "claim") return append(id, revision, event);
    const receipt = { ...event.receipt, requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
      deadlineAt: event.receipt.startedAt + DEFAULT_REQUEST_TIMEOUT_MS };
    delete receipt.operationTimeoutPolicyId;
    return append(id, revision, { ...event, receipt });
  };
  await legacy.driver.dispatch(legacy.waiting.id);
  const reopened = await new V4AutomaticDriver(legacy.options()).read(legacy.waiting.id);
  assert.equal(reopened.receipts[0].requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS);
  assert.equal(reopened.receipts[0].operationTimeoutPolicyId, undefined);
  assert.equal(legacy.calls(), 1);
});

test("HTTP timeout ingress pauses for an explicit counted fresh attempt, then exhaustion records a forward technical downgrade", async t => {
  const f = await fixture(t, 1000, 1);
  f.setFetch(async () => { f.setTime(f.now() + 1000); return f.reply(); });
  const timeout = await f.driver.dispatch(f.waiting.id);
  assert.equal(timeout.failure!.retryable, true);
  const paused = await f.controller.failManualDispatch(f.waiting.id, timeout.failure!);
  assert.equal(paused.status, "paused"); assert.equal(paused.terminal, null); assert.equal(paused.nextCallKind, "transport_retry");
  assert.equal(paused.totalRequests, f.waiting.totalRequests); assert.equal(f.calls(), 1);
  await f.driver.dispatch(paused.id); assert.equal(f.calls(), 1, "paused state does not retry automatically");
  const retry = await f.controller.command(paused.id, { action: "continue", requestId: "explicit-timeout-retry" });
  assert.notEqual(retry.activeAttemptId, f.attempt.id); assert.equal(retry.totalRequests, paused.totalRequests + 1);
  assert.equal(retry.attempts.at(-1)!.kind, "transport_retry"); assert.equal(retry.stages[retry.stageId].calls.transport_retry, 1);
  assert.equal(retry.attempts.find(item => item.id === f.attempt.id)!.deadlineAt, f.attempt.deadlineAt);
  const secondTimeout = await f.driver.dispatch(retry.id); assert.equal(secondTimeout.failure!.retryable, true);
  const exhausted = await f.controller.failManualDispatch(retry.id, secondTimeout.failure!);
  assert.equal(exhausted.terminal, null); assert.equal(exhausted.status, "ready"); assert.equal(exhausted.stageId, "source_formula_ledger");
  assert.equal(exhausted.activeAttemptId, null); assert.equal(exhausted.forwardCompletion!.outcome, "technical_stop");
  assert.equal(exhausted.forwardCompletion!.issues.length, 1); assert.equal(exhausted.forwardCompletion!.issues[0].decisionAttemptId, null);
  assert.equal(exhausted.stages[retry.stageId].status, "failed"); assert.equal(exhausted.stages[retry.stageId].calls.transport_retry, 1);
  assert.equal(exhausted.totalRequests, retry.totalRequests); assert.equal(exhausted.attempts.length, retry.attempts.length);
  assert.deepEqual(exhausted.attempts[0], retry.attempts[0]);
  assert.equal(exhausted.attempts.at(-1)!.status, "outcome_unknown"); assert.equal(exhausted.attempts.at(-1)!.response, null);
  assert.deepEqual(exhausted.artifacts.slice(0, retry.artifacts.length), retry.artifacts);
  assert.equal(exhausted.artifacts.length, retry.artifacts.length + 1);
  assert.equal(exhausted.artifacts.at(-1)!.kind, "workflow_downgrade"); assert.equal(exhausted.artifacts.at(-1)!.author, "local_mechanical");
  assert.equal(exhausted.artifacts.at(-1)!.content.scientificAcceptance, false);
  assert.deepEqual(exhausted.limits, retry.limits); assert.equal(exhausted.deadlineAt, retry.deadlineAt);
  const receipts = (await f.driver.read(retry.id)).receipts;
  assert.equal(f.calls(), 2); assert.equal(receipts.length, 2);
  for (const receipt of receipts) {
    assert.equal(receipt.status, "outcome_unknown");
    const complete = await f.driver.readReceipt(retry.id, receipt.attemptId);
    assert.equal(complete!.wire!.responseText, f.raw); assert.equal(complete!.wire!.complete, true);
  }
  await f.driver.dispatch(retry.id); await new V4AutomaticDriver(f.options()).recover(retry.id);
  assert.equal(f.calls(), 2, "a forward-ready checkpoint is not a fresh retry reservation");
  assert.deepEqual(await f.controller.read(exhausted.id), exhausted); assert.deepEqual((await f.driver.read(retry.id)).receipts, receipts);
});

test("manual handoff expiration stops that operation and advances with its true unknown outcome and no HTTP retry grant", async t => {
  const f = await fixture(t, NODE_TIMER_MAX_MS);
  f.setFetch(async () => { f.setTime(f.attempt.deadlineAt); return f.reply(); });
  const result = await f.driver.dispatch(f.waiting.id);
  assert.equal(result.kind, "outcome_unknown"); assert.equal(result.failure!.retryable, false);
  const expired = await f.controller.failManualDispatch(f.waiting.id, result.failure!);
  assert.equal(expired.terminal, null); assert.equal(expired.status, "ready"); assert.equal(expired.stageId, "source_formula_ledger");
  assert.equal(expired.activeAttemptId, null); assert.equal(expired.forwardCompletion!.outcome, "technical_stop");
  assert.equal(expired.forwardCompletion!.issues[0].decisionAttemptId, null);
  assert.equal(expired.totalRequests, f.waiting.totalRequests); assert.equal(expired.attempts.length, f.waiting.attempts.length);
  assert.equal(expired.attempts.at(-1)!.status, "outcome_unknown"); assert.equal(expired.attempts.at(-1)!.response, null);
  assert.equal(expired.attempts.at(-1)!.deadlineAt, f.attempt.deadlineAt);
  assert.deepEqual(expired.stages[f.waiting.stageId].calls, f.waiting.stages[f.waiting.stageId].calls);
  assert.equal(expired.stages[f.waiting.stageId].status, "failed");
  assert.deepEqual(expired.artifacts.slice(0, f.waiting.artifacts.length), f.waiting.artifacts);
  assert.equal(expired.artifacts.length, f.waiting.artifacts.length + 1);
  assert.equal(expired.artifacts.at(-1)!.kind, "workflow_downgrade"); assert.equal(expired.artifacts.at(-1)!.author, "local_mechanical");
  assert.equal(expired.artifacts.at(-1)!.content.scientificAcceptance, false);
  assert.deepEqual(expired.limits, f.waiting.limits); assert.equal(expired.deadlineAt, f.waiting.deadlineAt);
  const receipt = await f.driver.readReceipt(expired.id, f.attempt.id);
  assert.equal(receipt!.status, "outcome_unknown"); assert.equal(receipt!.wire!.responseText, f.raw); assert.equal(receipt!.wire!.complete, true);
  assert.deepEqual(await f.controller.failManualDispatch(expired.id, result.failure!), expired);
  await f.driver.dispatch(expired.id); await new V4AutomaticDriver(f.options()).recover(expired.id);
  assert.equal(f.calls(), 1); assert.deepEqual(await f.controller.read(expired.id), expired);
  assert.deepEqual(await f.driver.readReceipt(expired.id, f.attempt.id), receipt);
});

test("explicit user cancellation is not misclassified as a retryable HTTP timeout", async t => {
  const f = await fixture(t, 1000);
  let began!: () => void, release!: (value: Response) => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  f.setFetch(async () => { began(); return new Promise<Response>(resolve => { release = resolve; }); });
  const running = f.driver.dispatch(f.waiting.id); await started;
  await f.driver.cancel(f.waiting.id); release(f.reply());
  const result = await running;
  assert.equal(result.kind, "outcome_unknown"); assert.equal(result.failure!.retryable, false);
  assert.deepEqual(result.session, f.waiting); assert.equal(f.calls(), 1);
});
