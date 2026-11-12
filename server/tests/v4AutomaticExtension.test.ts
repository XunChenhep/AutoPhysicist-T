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
import { V4ActiveRequestDeadline, automaticEffectiveDeadline, automaticHardDeadline, type V4AutomaticExtendInput } from "../src/v4/automaticRequestDeadline.js";
import { automaticModelBinding, isBundledHumanRelay } from "../src/v4/automaticTransport.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { RELAY_ORIGIN } from "../../shared/local-runtime.mjs";
import { NODE_TIMER_MAX_MS } from "../../shared/workflow-timeouts.mjs";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { ModelConfig } from "../src/types.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const model: ModelConfig = { id: "synthetic-extension-model", model: "synthetic-model", label: "Offline extension fixture", provider: "openai-compatible", baseUrl: "https://not-dispatched.invalid/v1" };
const protocol: V4StageProtocol = {
  id: "manual-research-v1", definitionSha256: "a".repeat(64), stageIds: V4_STAGE_IDS.slice(0, 4),
  prepare(request) { const prompt = JSON.stringify({ syntheticOnly: true, fingerprint: request.inputFingerprint }); return {
    protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: hash(prompt), inputBytes: Buffer.byteLength(prompt),
    inputTokenUpperBound: Buffer.byteLength(prompt), ...fixedManualProvider(request.modelId), estimateKind: "utf8_byte_upper_bound",
    readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [], responseTemplate: mockStageSuccess(request) as unknown as Record<string, unknown>,
  }; }, validate: () => [],
  localIntake(request) { const value = mockStageSuccess(request); value.decision.reviewStatus = "not_required"; value.decision.remainingClaims = "unassessed"; value.decision.remainingContribution = "unassessed"; return value; },
};
async function fixture(t: TestContext, chosen = model) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-extension-test-"));
  let at = Date.now(), calls = 0, wireHeaders: Record<string, string> = {};
  let release!: () => void, entered!: () => void;
  const arrived = new Promise<void>(resolve => { entered = resolve; });
  const controller = new V4Controller({ store: new V4SessionStore(path.join(root, "sessions")), now: () => at, stageProtocols: [protocol],
    provider: { mode: "simulation", complete: async () => { throw new Error("No legacy call."); } } });
  const initial = await controller.create({ seed: { syntheticOnly: true }, stageProtocolId: protocol.id, manualProvider: fixedManualProvider(chosen.id), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  const options = { rootPath: path.join(root, "transport"), controller, now: () => at, requestTimeoutMs: 10_000,
    readModels: async () => [chosen], resolveModel: async () => chosen,
    fetch: (async (_url, input) => { calls++; wireHeaders = input!.headers as Record<string, string>; entered(); await new Promise<void>((resolve, reject) => {
      release = resolve; input!.signal!.addEventListener("abort", () => reject(new Error("Synthetic cancelled fetch")), { once: true });
    }); return reply(); }) as typeof fetch };
  const driver = new V4AutomaticDriver(options);
  await driver.configure(initial.id, { expectedRevision: initial.revision, modelId: chosen.id, enabled: true });
  const waiting = await controller.command(initial.id, { action: "auto", requestId: "offline-reserve" });
  const attempt = waiting.attempts.find(item => item.id === waiting.activeAttemptId)!;
  const reply = () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(attempt.preparedInput!.responseTemplate) }, finish_reason: "stop" }] }), { status: 200 });
  let running: Promise<unknown> | undefined;
  const start = async (owner = driver) => { running = owner.dispatch(waiting.id); await arrived; return { running }; };
  const input = async (requestId = "extension-one", additionalSeconds = 1800): Promise<V4AutomaticExtendInput> => {
    const snapshot = await driver.read(waiting.id), current = (await controller.read(waiting.id))!, receipt = snapshot.receipts[0];
    return { requestId, attemptId: attempt.id, expectedRevision: current.revision, expectedTransportRevision: snapshot.revision,
      expectedDeadlineAt: receipt.effectiveDeadlineAt, additionalSeconds };
  };
  t.after(async () => {
    await driver.cancel(waiting.id).catch(() => undefined); release?.(); await running?.catch(() => undefined); controller.dispose();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-extension-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, controller, driver, waiting, attempt, options, start, input, calls: () => calls, headers: () => wireHeaders,
    release: () => release(), setTime: (next: number) => { at = next; }, now: () => at };
}

test("explicit +30m/+1h grants persist separately, rearm the same HTTP wait and preserve all scientific budgets/evidence", async t => {
  const f = await fixture(t), { running } = await f.start(), science = await f.controller.read(f.waiting.id);
  const initial = (await f.driver.read(f.waiting.id)).receipts[0], first = await f.input();
  const a = await f.driver.extendRequest(f.waiting.id, first);
  assert.equal(a.extension.addedMs, 1_800_000); assert.equal(a.snapshot.receipts[0].deadlineAt, initial.deadlineAt);
  assert.equal(a.snapshot.receipts[0].requestTimeoutMs, 10_000);
  const same = await f.driver.extendRequest(f.waiting.id, first);
  assert.deepEqual(same, a); assert.equal((await f.driver.read(f.waiting.id)).dispatchCount, 1);
  const b = await f.driver.extendRequest(f.waiting.id, await f.input("extension-two", 3600));
  assert.equal(b.extension.addedMs, 3_600_000); assert.equal(b.snapshot.receipts[0].effectiveDeadlineAt, initial.deadlineAt + 5_400_000);
  assert.equal(b.snapshot.receipts[0].requestExtensions!.length, 2);
  assert.deepEqual(await f.controller.read(f.waiting.id), science, "no call/repair/token/clock/input/accepted-artifact mutation");
  const fresh = new V4AutomaticDriver(f.options); assert.deepEqual(await fresh.read(f.waiting.id), b.snapshot, "refresh/restart is read-only and keeps actual grants");
  f.setTime(initial.deadlineAt + 1); f.release(); const result = await running as Awaited<ReturnType<V4AutomaticDriver["dispatch"]>>;
  assert.equal(result.kind, "admitted"); assert.equal(f.calls(), 1);
});
test("real controller paused/manual reservation -> driver dispatch -> workspace extension works without a scientific command", async t => {
  const f = await fixture(t); await f.start(); assert.equal(f.waiting.status, "paused"); assert.equal(f.attempt.status, "waiting_manual");
  const projects = new V4WorkspaceProjects(path.join(f.root, "projects"));
  await projects.create(path.join(f.root, "workspace"), f.waiting.id);
  const runtime = new V4OriginalWorkspaceRuntime({ projects, controller: f.controller, driver: f.driver,
    metadata: new V4WorkspaceMetadataStore({ rootPath: path.join(f.root, "metadata") }), readModels: async () => [model], workspacePath: async () => path.join(f.root, "workspace") });
  const { attemptId, ...body } = await f.input();
  const result = await runtime.extendRequest(f.waiting.id, attemptId, body);
  assert.equal(result.requestExtension.addedMs, 1_800_000);
  assert.equal(result.runtime.automatic!.receipts[0].effectiveDeadlineAt, body.expectedDeadlineAt + 1_800_000);
  assert.deepEqual(result.session, f.waiting); assert.equal(f.calls(), 1);
  await runtime.cancelScheduling(f.waiting.id);
  await assert.rejects(runtime.extendRequest(f.waiting.id, attemptId, { ...body, requestId: "after-real-cancel" }), /changed|live/);
});
test("idempotent concurrent retries add once; stale/mismatched identities and non-button increments add nothing", async t => {
  const f = await fixture(t); await f.start(); const input = await f.input();
  const [a, b] = await Promise.all([f.driver.extendRequest(f.waiting.id, input), f.driver.extendRequest(f.waiting.id, input)]); assert.deepEqual(a, b);
  const revision = (await f.driver.read(f.waiting.id)).revision;
  await assert.rejects(f.driver.extendRequest(f.waiting.id, { ...input, additionalSeconds: 3600 }), /different extension/);
  for (const change of [{ requestId: "stale-transport" }, { requestId: "wrong-attempt", attemptId: "not-current" },
    { requestId: "wrong-session-revision", expectedRevision: -1 }, { requestId: "wrong-deadline", expectedDeadlineAt: 1 }, { requestId: "invalid-step", additionalSeconds: 1 }])
    await assert.rejects(f.driver.extendRequest(f.waiting.id, { ...input, ...change }));
  assert.equal((await f.driver.read(f.waiting.id)).revision, revision); assert.equal(f.calls(), 1);
});
test("two distinct concurrent extension clicks cannot both consume the same displayed CAS", async t => {
  const f = await fixture(t); await f.start(); const input = await f.input(), append = f.driver.store.append.bind(f.driver.store);
  let announce!: () => void, proceed!: () => void;
  const entered = new Promise<void>(resolve => { announce = resolve; }), gate = new Promise<void>(resolve => { proceed = resolve; });
  f.driver.store.append = async (id, revision, event) => { if (event.kind === "request_extension_requested") { announce(); await gate; } return append(id, revision, event); };
  const first = f.driver.extendRequest(f.waiting.id, input); await entered;
  await assert.rejects(f.driver.extendRequest(f.waiting.id, { ...input, requestId: "second-parallel-click" }), /Another explicit extension/);
  proceed(); await first; assert.equal((await f.driver.read(f.waiting.id)).receipts[0].requestExtensions!.length, 1);
});
test("fixed request/stage/task/Node ceilings cap actual addition, and exhausted ceiling cannot add again", async t => {
  const f = await fixture(t); await f.start(); const originalRead = f.options.controller.read.bind(f.options.controller);
  const cap = (await f.driver.read(f.waiting.id)).receipts[0].deadlineAt + 600_000;
  // Synthetic reader-only boundary injection; no real accepted session is changed.
  f.options.controller.read = async id => { const s = await originalRead(id); if (s) s.deadlineAt = cap; return s; };
  const a = await f.driver.extendRequest(f.waiting.id, await f.input());
  assert.equal(a.extension.addedMs, 600_000); assert.equal(a.extension.effectiveDeadlineAt, cap);
  await assert.rejects(f.driver.extendRequest(f.waiting.id, await f.input("at-ceiling")), /fixed manual\/stage\/task ceiling/);
  const sample = structuredClone(f.waiting); sample.deadlineAt = Number.MAX_SAFE_INTEGER; sample.limits.stageMs = Number.MAX_SAFE_INTEGER;
  const attempt = structuredClone(f.attempt); attempt.deadlineAt = Number.MAX_SAFE_INTEGER;
  assert.equal(automaticHardDeadline(sample, attempt, 1000), 1000 + NODE_TIMER_MAX_MS);
});
test("initial HTTP and relay waits are clipped to nearer fixed stage/task boundaries before dispatch", async t => {
  for (const clock of ["stage", "task"] as const) {
    const chosen = clock === "task" ? { ...model, id: "codex-live", model: "codex-live", baseUrl: `${RELAY_ORIGIN}/v1` } : model;
    const f = await fixture(t, chosen), read = f.controller.read.bind(f.controller), cap = f.now() + 5000;
    f.controller.read = async id => { const session = await read(id); if (session) {
      if (clock === "stage") session.limits.stageMs = cap - session.stages[session.stageId].startedAt!;
      else session.deadlineAt = cap;
    } return session; };
    await f.start(); const receipt = (await f.driver.read(f.waiting.id)).receipts[0];
    assert.equal(receipt.deadlineAt, cap); assert.equal(receipt.requestTimeoutMs, 10_000);
    if (clock === "task") assert.equal(receipt.relayWaitCeilingAt, cap);
    await assert.rejects(f.driver.extendRequest(f.waiting.id, await f.input()), /fixed manual\/stage\/task ceiling/);
    assert.equal(f.calls(), 1);
  }
});
test("already-expired fixed stage/task boundaries reject before claim, credentials or HTTP", async t => {
  for (const clock of ["stage", "task"] as const) {
    const f = await fixture(t), read = f.controller.read.bind(f.controller);
    f.controller.read = async id => { const session = await read(id); if (session) {
      if (clock === "stage") session.limits.stageMs = f.now() - session.stages[session.stageId].startedAt!;
      else session.deadlineAt = f.now();
    } return session; };
    f.options.resolveModel = async () => { throw new Error("Credentials must not be resolved after the fixed deadline."); };
    await assert.rejects(f.driver.dispatch(f.waiting.id), /fixed manual\/stage\/task deadline expired before HTTP/);
    assert.equal(f.calls(), 0); assert.equal((await f.driver.read(f.waiting.id)).dispatchCount, 0);
  }
});
test("expired, cancelled and orphan requests cannot be revived or issue another provider call", async t => {
  const f = await fixture(t), { running } = await f.start(), input = await f.input(), restarted = new V4AutomaticDriver(f.options);
  await assert.rejects(restarted.extendRequest(f.waiting.id, input), /current live/);
  f.setTime(input.expectedDeadlineAt); await assert.rejects(f.driver.extendRequest(f.waiting.id, input), /expired/);
  f.setTime(input.expectedDeadlineAt - 1); await f.driver.cancel(f.waiting.id);
  // cancel() aborts without waiting for the dispatch's own abort-path writes (response, outcome_unknown). Wait for
  // them before reading the revisions, or a write landing between that read and extendOne's CAS reports a revision
  // conflict instead of the liveness refusal asserted here (M2 flake, reproduced by gating the response append).
  await running.catch(() => undefined);
  await assert.rejects(f.driver.extendRequest(f.waiting.id, await f.input("cancelled")), /current live/);
  assert.equal(f.calls(), 1); assert.equal((await f.driver.read(f.waiting.id)).receipts[0].requestExtensions, undefined);
});
test("pause wins an extension-persistence race without resurrecting the aborted signal", async t => {
  const f = await fixture(t), { running } = await f.start(), append = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => { if (event.kind === "request_extension_requested") await f.driver.cancel(id); return append(id, revision, event); };
  await assert.rejects(f.driver.extendRequest(f.waiting.id, await f.input()), /changed|interruption|expired/);
  const result = await running as Awaited<ReturnType<V4AutomaticDriver["dispatch"]>>;
  assert.equal(result.kind, "outcome_unknown"); assert.equal(f.calls(), 1); assert.deepEqual(await f.controller.read(f.waiting.id), f.waiting);
});
test("an extension racing timeout may be audited but cannot revive transport or admit its late answer", async t => {
  const f = await fixture(t), { running } = await f.start(), append = f.driver.store.append.bind(f.driver.store), input = await f.input();
  f.driver.store.append = async (id, revision, event) => { const saved = await append(id, revision, event); if (event.kind === "request_extension_requested") f.setTime(input.expectedDeadlineAt); return saved; };
  await assert.rejects(f.driver.extendRequest(f.waiting.id, input), /not revived/);
  const snapshot = await f.driver.read(f.waiting.id);
  assert.equal(snapshot.receipts[0].effectiveDeadlineAt, input.expectedDeadlineAt);
  assert.equal(snapshot.receipts[0].requestExtensions, undefined);
  assert.equal(snapshot.receipts[0].requestExtensionAttempts![0].status, "interrupted");
  f.release(); const result = await running as Awaited<ReturnType<V4AutomaticDriver["dispatch"]>>;
  assert.equal(result.kind, "outcome_unknown"); assert.deepEqual(await f.controller.read(f.waiting.id), f.waiting); assert.equal(f.calls(), 1);
});
test("failure to persist application of a moved timer aborts transport and exposes no effective grant", async t => {
  const f = await fixture(t), { running } = await f.start(), append = f.driver.store.append.bind(f.driver.store), input = await f.input();
  f.driver.store.append = async (id, revision, event) => { if (event.kind === "request_extension_applied") throw new Error("Synthetic application publication failure"); return append(id, revision, event); };
  await assert.rejects(f.driver.extendRequest(f.waiting.id, input), /application publication failure/);
  const result = await running as Awaited<ReturnType<V4AutomaticDriver["dispatch"]>>;
  assert.equal(result.kind, "outcome_unknown"); assert.equal(result.snapshot.receipts[0].effectiveDeadlineAt, input.expectedDeadlineAt);
  assert.equal(result.snapshot.receipts[0].requestExtensions, undefined);
  assert.equal(result.snapshot.receipts[0].requestExtensionAttempts![0].status, "interrupted");
  assert.deepEqual(await f.controller.read(f.waiting.id), f.waiting); assert.equal(f.calls(), 1);
});
test("recovery uses persisted effective deadline, never a new default or a fresh automatic grant", async t => {
  const f = await fixture(t), append = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => { if (event.kind === "decoded") throw new Error("Synthetic pre-admission crash"); return append(id, revision, event); };
  const { running } = await f.start(); const grant = await f.driver.extendRequest(f.waiting.id, await f.input());
  f.setTime(grant.extension.previousDeadlineAt + 1); f.release(); await assert.rejects(running, /pre-admission crash/);
  const restarted = new V4AutomaticDriver({ ...f.options, requestTimeoutMs: 1 });
  const result = await restarted.recover(f.waiting.id); assert.equal(result.kind, "admitted"); assert.equal(f.calls(), 1);
  assert.equal(result.snapshot.receipts[0].effectiveDeadlineAt, grant.extension.effectiveDeadlineAt);
});
test("effective deadline expiration still rejects on-time raw bytes whose admission was never completed", async t => {
  const f = await fixture(t), append = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => { if (event.kind === "decoded") throw new Error("Synthetic pre-admission crash"); return append(id, revision, event); };
  const { running } = await f.start(); const grant = await f.driver.extendRequest(f.waiting.id, await f.input()); f.release(); await assert.rejects(running, /pre-admission crash/);
  f.setTime(grant.extension.effectiveDeadlineAt);
  const result = await new V4AutomaticDriver({ ...f.options, requestTimeoutMs: NODE_TIMER_MAX_MS }).recover(f.waiting.id);
  assert.equal(result.kind, "outcome_unknown"); assert.equal(f.calls(), 1); assert.deepEqual(await f.controller.read(f.waiting.id), f.waiting);
});
test("timer rearming cancels the old abort callback; cancellation and disposal forbid revival", async () => {
  const abort = new AbortController(), start = Date.now(), timer = new V4ActiveRequestDeadline(start + 35, abort, Date.now);
  assert.equal(timer.extend(start + 180), true);
  await new Promise(resolve => setTimeout(resolve, 65)); assert.equal(abort.signal.aborted, false);
  abort.abort(); assert.equal(timer.extend(start + 500), false); timer.dispose();
  const other = new V4ActiveRequestDeadline(Date.now() + 25, new AbortController(), Date.now); other.dispose();
  assert.equal(other.extend(Date.now() + 100), false);
});
test("only the exact bundled relay gets the bounded initial ceiling; external/custom-loopback providers get no relay headers", async t => {
  const relay = { ...model, id: "codex-live", model: "codex-live", baseUrl: `${RELAY_ORIGIN}/v1` };
  assert.equal(isBundledHumanRelay(automaticModelBinding(relay)), true);
  for (const alternative of [{ ...relay, baseUrl: "https://external.invalid/v1" }, { ...relay, baseUrl: "http://127.0.0.1:5555/v1" }, { ...relay, id: "other" }, { ...relay, model: "other" }])
    assert.equal(isBundledHumanRelay(automaticModelBinding(alternative)), false);
  const f = await fixture(t, relay); await f.start(); const receipt = (await f.driver.read(f.waiting.id)).receipts[0];
  assert.equal(f.headers()["x-autophysicist-relay-wait-policy"], "bounded-user-extension-v1");
  assert.equal(Number(f.headers()["x-autophysicist-relay-wait-ceiling-ms"]), receipt.relayWaitCeilingAt);
  assert.ok(receipt.relayWaitCeilingAt! <= f.attempt.deadlineAt); assert.ok(receipt.relayWaitCeilingAt! <= receipt.startedAt + 86_400_000);
  assert.equal(receipt.effectiveDeadlineAt, receipt.deadlineAt, "negotiating a relay ceiling does not extend the application timer");
  const ordinary = await fixture(t); await ordinary.start(); assert.equal(ordinary.headers()["x-autophysicist-relay-wait-policy"], undefined);
});
test("old bundled-relay claims without negotiated ceiling cannot pretend to extend the existing connection", async t => {
  const f = await fixture(t, { ...model, id: "codex-live", model: "codex-live", baseUrl: `${RELAY_ORIGIN}/v1` });
  const append = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => {
    if (event.kind === "claim") { const legacy = structuredClone(event); delete legacy.receipt.relayWaitCeilingAt; return append(id, revision, legacy); }
    return append(id, revision, event);
  };
  await f.start(); await assert.rejects(f.driver.extendRequest(f.waiting.id, await f.input()), /older human-relay request/);
  assert.equal((await f.driver.read(f.waiting.id)).receipts[0].requestExtensions, undefined); assert.equal(f.calls(), 1);
});
test("journal rejects fabricated grants beyond the recorded request and requires an actual pending operation", async t => {
  const f = await fixture(t); await f.start(); const snapshot = await f.driver.read(f.waiting.id), receipt = snapshot.receipts[0];
  const extension = { requestId: "tampered", payloadSha256: "a".repeat(64), recordedAt: f.now(), previousDeadlineAt: receipt.deadlineAt,
    effectiveDeadlineAt: receipt.deadlineAt + 1_800_000, requestedAdditionalMs: 1_800_000, addedMs: 1_800_000, hardDeadlineAt: f.attempt.deadlineAt };
  for (const mutate of [
    { addedMs: 1 }, { previousDeadlineAt: receipt.deadlineAt + 1 }, { recordedAt: receipt.deadlineAt },
    { requestedAdditionalMs: Number.MAX_SAFE_INTEGER }, { hardDeadlineAt: receipt.startedAt + NODE_TIMER_MAX_MS + 1 },
  ]) await assert.rejects(f.driver.store.append(f.waiting.id, snapshot.revision, { kind: "request_extension_requested", attemptId: f.attempt.id, extension: { ...extension, ...mutate } }), /Invalid/);
  await assert.rejects(f.driver.store.append(f.waiting.id, snapshot.revision, { kind: "request_extension_applied", attemptId: f.attempt.id, requestId: "invented", appliedAt: f.now() }), /exact unapplied/);
  assert.equal((await f.driver.read(f.waiting.id)).revision, snapshot.revision);
});
test("the dedicated v4 route forwards exact attempt identity and never touches legacy scientific routes", async () => {
  let observed: unknown;
  const runtime = { extendRequest: async (...args: unknown[]) => { observed = args; return { session: null, runtime: { busy: true }, requestExtension: { addedMs: 1_800_000 } }; } };
  const router = createOriginalWorkspaceRouter(runtime as never) as unknown as { stack: { route?: { path: string; stack: { handle: (req: unknown, res: unknown, next: (error?: unknown) => void) => void }[] } }[] };
  const route = router.stack.find(layer => layer.route?.path === "/:id/requests/:attemptId/extend")!.route!;
  const body = { requestId: "offline-route", expectedRevision: 3, expectedTransportRevision: 2, expectedDeadlineAt: 100, additionalSeconds: 1800 };
  await new Promise<void>((resolve, reject) => route.stack[0].handle({ params: { id: "v4-offline-test", attemptId: "attempt-1" }, body }, { json: () => resolve() }, reject));
  assert.deepEqual(observed, ["v4-offline-test", "attempt-1", body]);
  assert.equal(automaticEffectiveDeadline({ deadlineAt: 123 }), 123, "legacy receipts keep their original deadline");
});
