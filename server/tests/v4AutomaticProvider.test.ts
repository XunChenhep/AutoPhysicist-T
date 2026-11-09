import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4AutomaticStore } from "../src/v4/automaticStore.js";
import { automaticModelBinding, dispatchAutomaticOnce, decodeAutomaticResponse } from "../src/v4/automaticTransport.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { fixedManualProvider, MODEL_CAPACITY_POLICY } from "../../shared/model-capacity.mjs";
import type { ModelConfig } from "../src/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const registered: ModelConfig = { id: "test-api", model: "synthetic-test-model", label: "Synthetic test API", provider: "openai-compatible", baseUrl: "https://provider.invalid/v1" };
const protocol: V4StageProtocol = {
  id: "manual-research-v1", definitionSha256: "a".repeat(64), stageIds: V4_STAGE_IDS.slice(0, 4),
  prepare(request) {
    const prompt = JSON.stringify({ syntheticTestOnly: true, fingerprint: request.inputFingerprint, artifacts: request.artifacts });
    return { protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: hash(prompt), inputBytes: Buffer.byteLength(prompt),
      inputTokenUpperBound: Buffer.byteLength(prompt), ...fixedManualProvider(request.modelId), estimateKind: "utf8_byte_upper_bound",
      readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [], responseTemplate: mockStageSuccess(request) as unknown as Record<string, unknown> };
  },
  validate: () => [],
  localIntake(request) {
    const result = mockStageSuccess(request);
    result.decision.reviewStatus = "not_required"; result.decision.remainingClaims = "unassessed"; result.decision.remainingContribution = "unassessed";
    return result;
  },
};
const wire = (answer: string, usage = true): Response => new Response(JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: "stop" }],
  ...(usage ? { usage: { prompt_tokens: 111, completion_tokens: 222 } } : {}) }), { status: 200, headers: { "x-request-id": "synthetic-request-1" } });
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-automatic-test-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation", complete: async () => { throw new Error("No legacy provider is allowed."); } } });
  let model = structuredClone(registered), modelReads = 0, credentialReads = 0, calls = 0;
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  let send: typeof fetch = async () => {
    const state = (await controller.read(initial.id))!;
    const attempt = state.attempts.find(item => item.id === state.activeAttemptId)!;
    return wire(JSON.stringify(attempt.preparedInput!.responseTemplate));
  };
  const initial = await controller.create({ seed: { syntheticTestOnly: true }, stageProtocolId: protocol.id,
    manualProvider: fixedManualProvider(registered.id), limits: { retryBackoffMs: 0 } });
  const driverOptions = () => ({ rootPath: path.join(root, "transport"), controller,
    readModels: async () => { modelReads++; return [structuredClone(model)]; },
    resolveModel: async () => { credentialReads++; return { ...structuredClone(model), apiKey: "test-not-a-secret" }; },
    fetch: (async (url, init) => { calls++; requests.push({ url: String(url), init }); return send(url, init); }) as typeof fetch });
  const driver = new V4AutomaticDriver(driverOptions());
  const bind = async (enabled = true) => {
    const session = (await controller.read(initial.id))!;
    return driver.configure(initial.id, { expectedRevision: session.revision, modelId: model.id, enabled });
  };
  const prepare = async () => controller.command(initial.id, { requestId: `prepare-${(await controller.read(initial.id))!.revision}`, action: "auto" });
  t.after(async () => { controller.dispose(); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-automatic-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  return { root, controller, initial, driver, driverOptions, bind, prepare, requests, calls: () => calls,
    reads: () => ({ modelReads, credentialReads }), setModel: (value: ModelConfig) => { model = value; }, setFetch: (value: typeof fetch) => { send = value; } };
}

test("automatic reads and disabled dispatch are passive, with no registry/credential/network access or directory creation", async t => {
  const f = await fixture(t), before = await f.controller.read(f.initial.id);
  assert.equal((await f.driver.read(f.initial.id)).revision, 0);
  assert.equal((await f.driver.dispatch(f.initial.id)).kind, "idle");
  assert.deepEqual(f.reads(), { modelReads: 0, credentialReads: 0 }); assert.equal(f.calls(), 0);
  await assert.rejects(fs.stat(path.join(f.root, "transport")), { code: "ENOENT" });
  assert.deepEqual(await f.controller.read(f.initial.id), before);
});

test("one saved reservation produces one actual dispatch, fixed capacity, raw-first gate, truthful usage and zero science mutation on retry", async t => {
  const f = await fixture(t);
  await f.bind(); assert.deepEqual(f.reads(), { modelReads: 1, credentialReads: 0 });
  const waiting = await f.prepare(), beforeRequests = waiting.totalRequests, attempt = waiting.attempts.at(-1)!;
  const result = await f.driver.dispatch(waiting.id);
  assert.equal(result.kind, "admitted"); assert.equal(result.session.stages[attempt.stageId].status, "accepted");
  assert.equal(result.session.totalRequests, beforeRequests); assert.equal(f.calls(), 1);
  assert.equal(result.snapshot.receipts[0].usage.status, "provider_reported");
  assert.equal(result.snapshot.usage.inputTokens, 111); assert.equal(result.snapshot.usage.outputTokens, 222);
  assert.equal(result.snapshot.receipts[0].model.id, registered.id);
  const request = f.requests[0], body = JSON.parse(String(request.init!.body));
  assert.equal(request.url, "https://provider.invalid/v1/chat/completions"); assert.equal(request.init!.redirect, "error");
  assert.equal(body.max_tokens, 384_000); assert.equal(body.messages[0].content, attempt.preparedInput!.prompt);
  assert.equal((request.init!.headers as Record<string, string>).Authorization, "Bearer test-not-a-secret");
  const files = await fs.readdir(path.join(f.root, "transport", waiting.id));
  const rawEvent = JSON.parse(await fs.readFile(path.join(f.root, "transport", waiting.id, "event-3.json"), "utf8"));
  assert.equal(rawEvent.event.kind, "response"); assert.equal(typeof rawEvent.event.wire.responseText, "string");
  assert(!JSON.stringify(result.snapshot).includes("test-not-a-secret")); assert(!JSON.stringify(result.snapshot).includes("choices"));
  await f.driver.dispatch(waiting.id); await f.driver.recover(waiting.id); assert.equal(f.calls(), 1);
  assert.deepEqual(await fs.readdir(path.join(f.root, "transport", waiting.id)), files);
});

test("same-process simultaneous actions and independent drivers cannot dispatch the same reserved attempt twice", async t => {
  const f = await fixture(t); await f.bind(); await f.prepare();
  const second = new V4AutomaticDriver(f.driverOptions());
  const results = await Promise.allSettled([f.driver.dispatch(f.initial.id), f.driver.dispatch(f.initial.id), second.dispatch(f.initial.id)]);
  assert(results.some(item => item.status === "fulfilled" && item.value.kind === "admitted"));
  assert.equal(f.calls(), 1); assert.equal((await f.driver.read(f.initial.id)).receipts.length, 1);
});

test("changed model binding or capacity is rejected before network without reinterpreting the frozen source request", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  f.setModel({ ...registered, baseUrl: "https://other.invalid/v1" });
  await assert.rejects(f.driver.dispatch(waiting.id), /changed/); assert.equal(f.calls(), 0);
  await assert.rejects(f.driver.configure(waiting.id, { expectedRevision: waiting.revision, modelId: registered.id, enabled: true }), /idle/);
  assert.equal((await f.driver.read(waiting.id)).receipts.length, 0);
  assert.deepEqual(await f.controller.read(waiting.id), waiting);
});

test("closed automatic tasks explain New Project without changing binding, history or provider activity", async t => {
  for (const changed of [false, true]) await t.test(`changed model ${changed}`, async sub => {
    const f = await fixture(sub); await f.bind();
    const closed = await f.controller.command(f.initial.id, { requestId: "close-before-configure", action: "stop" });
    assert(closed.terminal);
    const transport = await f.driver.read(closed.id);
    if (changed) f.setModel({ ...registered, baseUrl: "https://other.invalid/v1" });
    for (const enabled of [true, false]) {
      await assert.rejects(f.driver.configure(closed.id, { expectedRevision: closed.revision, modelId: registered.id, enabled }),
        /already closed.*New Project.*Continue cannot reopen.*No model binding was changed and no provider request was started/);
      assert.deepEqual(await f.controller.read(closed.id), closed);
      assert.deepEqual(await f.driver.read(closed.id), transport);
    }
    assert.equal(f.calls(), 0); assert.equal(f.reads().credentialReads, 0);
  });
});

test("same-model configuration at a prepared nonterminal request remains an idempotent local action", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  assert.equal(waiting.terminal, null); assert(waiting.activeAttemptId);
  const before = await f.driver.read(waiting.id);
  assert.deepEqual(await f.driver.configure(waiting.id,
    { expectedRevision: waiting.revision, modelId: registered.id, enabled: true }), before);
  assert.deepEqual(await f.controller.read(waiting.id), waiting);
  assert.deepEqual(await f.driver.read(waiting.id), before);
  assert.equal(f.calls(), 0); assert.equal(f.reads().credentialReads, 0);
});

test("HTTP failures preserve a complete raw envelope and consume no hidden retries or model fallback", async t => {
  for (const status of [400, 401, 429, 500]) await t.test(`HTTP ${status}`, async sub => {
    const f = await fixture(sub); await f.bind(); const waiting = await f.prepare();
    f.setFetch(async () => new Response(JSON.stringify({ error: "Synthetic provider refusal" }), { status }));
    const failed = await f.driver.dispatch(waiting.id);
    assert.equal(failed.kind, "failed"); assert.equal(failed.failure!.retryable, status === 429 || status >= 500);
    assert.equal(failed.snapshot.receipts[0].wire!.httpStatus, status); assert.equal(f.calls(), 1);
    assert.equal((await f.driver.dispatch(waiting.id)).kind, "failed"); assert.equal(f.calls(), 1);
    assert.deepEqual(await f.controller.read(waiting.id), waiting);
  });
});

test("network uncertainty is persisted and never redispatched after a driver restart", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  f.setFetch(async () => { throw new Error("Synthetic network error must not expose credential material"); });
  const failed = await f.driver.dispatch(waiting.id);
  assert.equal(failed.kind, "outcome_unknown"); assert.equal(failed.failure!.retryable, true);
  assert(!JSON.stringify(failed).includes("credential material"));
  const restarted = new V4AutomaticDriver(f.driverOptions());
  assert.equal((await restarted.dispatch(waiting.id)).kind, "outcome_unknown"); assert.equal(f.calls(), 1);
});

test("pause aborts an in-flight call and a provider ignoring cancellation cannot admit a late scientific answer", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  let ready!: () => void, release!: (value: Response) => void;
  const began = new Promise<void>(resolve => { ready = resolve; });
  f.setFetch(async (_url, init) => { ready(); return new Promise<Response>(resolve => { release = resolve; assert(init?.signal); }); });
  const running = f.driver.dispatch(waiting.id); await began; await f.driver.cancel(waiting.id);
  release(wire(JSON.stringify(waiting.attempts.at(-1)!.preparedInput!.responseTemplate)));
  const result = await running;
  assert.equal(result.kind, "outcome_unknown"); assert.equal(result.snapshot.binding!.enabled, false);
  assert(result.snapshot.receipts[0].wire?.complete); assert.equal(f.calls(), 1);
  assert.deepEqual(await f.controller.read(waiting.id), waiting, "late bytes cannot resume a paused scientific session");
});

test("raw response survives validation publication failure and explicit recovery adopts it without another HTTP request", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  const options = f.driverOptions();
  const failing = new V4AutomaticDriver({ ...options, controller: { read: options.controller.read.bind(options.controller),
    submitManual: async () => { throw new Error("Synthetic crash before scientific publication"); } } });
  await assert.rejects(failing.dispatch(waiting.id), /Synthetic crash/);
  const saved = await failing.readReceipt(waiting.id, waiting.activeAttemptId!);
  assert.equal(saved!.status, "response_recorded"); assert(saved!.wire?.responseText); assert.equal(f.calls(), 1);
  const recovered = await new V4AutomaticDriver(f.driverOptions()).recover(waiting.id);
  assert.equal(recovered.kind, "admitted"); assert.equal(f.calls(), 1);
});

test("raw response survives scientific acceptance followed by transport publication failure", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  const original = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => {
    if (event.kind === "admitted") throw new Error("Synthetic crash after scientific publication");
    return original(id, revision, event);
  };
  await assert.rejects(f.driver.dispatch(waiting.id), /Synthetic crash/);
  const accepted = await f.controller.read(waiting.id); assert.equal(accepted!.activeAttemptId, null);
  const recovered = await new V4AutomaticDriver(f.driverOptions()).recover(waiting.id);
  assert.equal(recovered.kind, "admitted"); assert.equal(f.calls(), 1); assert.deepEqual(recovered.session, accepted);
});

test("an orphan claim is explicitly recoverable, retains request cost and is never implicitly resent", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  const original = f.driver.store.append.bind(f.driver.store);
  f.driver.store.append = async (id, revision, event) => {
    const saved = await original(id, revision, event);
    if (event.kind === "claim") throw new Error("Synthetic crash after durable claim before network");
    return saved;
  };
  await assert.rejects(f.driver.dispatch(waiting.id), /Synthetic crash/); assert.equal(f.calls(), 0);
  const restarted = new V4AutomaticDriver(f.driverOptions());
  assert.equal((await restarted.dispatch(waiting.id)).kind, "outcome_unknown"); assert.equal(f.calls(), 0);
  const recovered = await restarted.recover(waiting.id);
  assert.equal(recovered.kind, "outcome_unknown"); assert(recovered.failure!.receiptSha256);
  assert.equal(recovered.session.totalRequests, waiting.totalRequests); assert.equal(f.calls(), 0);
});

test("transport journal corruption is fail-closed and passive", async t => {
  const f = await fixture(t); await f.bind(); await f.prepare(); await f.driver.dispatch(f.initial.id);
  const filename = path.join(f.root, "transport", f.initial.id, "event-3.json");
  const event = JSON.parse(await fs.readFile(filename, "utf8")); event.event.wire.responseText = "tampered";
  await fs.writeFile(filename, JSON.stringify(event));
  await assert.rejects(new V4AutomaticStore(path.join(f.root, "transport")).read(f.initial.id), /hash-chain/);
  assert.equal(f.calls(), 1);
});

test("OpenAI empty, multi-choice, malformed and truncated replies are not locally repaired", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  f.setFetch(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "length" }] }), { status: 200 }));
  const result = await f.driver.dispatch(waiting.id);
  assert.equal(result.kind, "failed"); assert.equal(f.calls(), 1); assert.deepEqual(result.session, waiting);
  for (const body of ["{}", "not JSON", JSON.stringify({ choices: [] }), JSON.stringify({ choices: [{ message: { content: "" } }] })])
    assert.throws(() => decodeAutomaticResponse({ httpStatus: 200, responseText: body, complete: true, failure: null, providerRequestId: null }, "openai-compatible"));
});

test("Ollama uses the same fixed total context and output policy with one nonstreaming dispatch", async t => {
  const f = await fixture(t), state = await f.prepare(), attempt = state.attempts.at(-1)!;
  const model: ModelConfig = { ...registered, provider: "ollama", baseUrl: "http://127.0.0.1:11434" };
  let calls = 0;
  const reply = await dispatchAutomaticOnce({ model, binding: automaticModelBinding(model), preparedInput: attempt.preparedInput!, signal: new AbortController().signal,
    fetch: (async (url, init) => { calls++; assert.equal(String(url), "http://127.0.0.1:11434/api/chat"); const body = JSON.parse(String(init!.body));
      assert.equal(body.options.num_ctx, MODEL_CAPACITY_POLICY.contextTokens); assert.equal(body.options.num_predict, 384_000); assert.equal(body.stream, false);
      return new Response(JSON.stringify({ message: { content: "{}" }, done: true, prompt_eval_count: 7, eval_count: 8 }), { status: 200 }); }) as typeof fetch });
  assert.equal(calls, 1); assert.equal(decodeAutomaticResponse(reply, "ollama").usage.outputTokens, 8);
});

test("missing provider usage is unknown, not zero or an invented token estimate", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  f.setFetch(async () => wire(JSON.stringify(waiting.attempts.at(-1)!.preparedInput!.responseTemplate), false));
  const result = await f.driver.dispatch(waiting.id);
  assert.equal(result.snapshot.usage.status, "unknown"); assert.equal(result.snapshot.usage.inputTokens, null);
  assert.equal(result.snapshot.usage.unknownAttempts, 1); assert.equal(result.snapshot.usage.cost, null);
});

test("provider-reported usage survives an output-limit rejection without a continuation call", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  f.setFetch(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{incomplete" }, finish_reason: "max_output_tokens" }],
    usage: { prompt_tokens: 100, completion_tokens: 384000 } }), { status: 200 }));
  const result = await f.driver.dispatch(waiting.id);
  assert.equal(result.kind, "failed"); assert.equal(result.snapshot.usage.outputTokens, 384000);
  assert.equal(result.snapshot.usage.status, "provider_reported"); assert.equal(f.calls(), 1);
});

test("invalid UTF-8 retains exact byte evidence and is not decoded into a scientific answer", async t => {
  const f = await fixture(t); await f.bind(); const waiting = await f.prepare();
  const invalid = Buffer.from([0xff, 0xfe, 0x41]);
  f.setFetch(async () => new Response(invalid, { status: 200 }));
  const result = await f.driver.dispatch(waiting.id);
  assert.equal(result.kind, "failed"); assert.equal(result.snapshot.receipts[0].wire!.failure, "invalid_utf8");
  const receipt = await f.driver.readReceipt(waiting.id, waiting.activeAttemptId!);
  assert.deepEqual(Buffer.from(receipt!.wire!.invalidUtf8BytesBase64!, "base64"), invalid);
  assert.deepEqual(result.session, waiting);
});

test("OpenAI reasoning endpoints retain their original token parameter with the same fixed capacity and no temperature fallback", async t => {
  const f = await fixture(t), waiting = await f.prepare();
  const model: ModelConfig = { ...registered, baseUrl: "https://api.openai.com/v1", model: "gpt-5", temperatureOverride: 0.2 };
  let calls = 0;
  await dispatchAutomaticOnce({ model, binding: automaticModelBinding(model), preparedInput: waiting.attempts.at(-1)!.preparedInput!, signal: new AbortController().signal,
    fetch: (async (_url, init) => { calls++; const body = JSON.parse(String(init!.body)); assert.equal(body.max_completion_tokens, 384000);
      assert.equal(body.max_tokens, undefined); assert.equal(body.temperature, undefined); return wire("{}"); }) as typeof fetch });
  assert.equal(calls, 1);
});
