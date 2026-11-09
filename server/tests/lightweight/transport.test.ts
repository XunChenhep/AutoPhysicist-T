// Transport (implementation plan M3 item 11): the v5 provider port with the charter's failure
// classes, the transport guard, credentials through the runtime model registry, and the engine's
// technical retries and shrink ladder driven through an injected fetch (no network, no model call).
// Review of M3: every failure path also goes through the real transport and the engine end to end;
// technical retries are checked for their waits, pause, stop, restart, count and budget.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { classifyHttpFailure, LightweightTransport, normalizeFinishReason, partialContent, saysNotProcessed, type TransportOptions } from "../../src/lightweight/transport.js";
import { OutcomeUnknownError, ProviderFailure, type ProviderRequest } from "../../src/lightweight/types.js";
import type { ModelConfig } from "../../src/types.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { deferred, waitFor } from "./helpers/scriptedProvider.js";
import { callIdsOnDisk, CRASHED_PID, isPause, newTask, readDelivery, readJson, readJsonLines, readMeta, readState, readText, restart, restartedStore, tempDirectory } from "./helpers/taskFixture.js";

const [FIRST, SECOND] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const MODEL: ModelConfig = { id: "test-model", label: "Test", provider: "openai-compatible", model: "gpt-test", baseUrl: "https://api.example.test/v1", apiKey: "sk-test",
  contextWindowTokens: 1_000_000, maxOutputTokens: 384_000 };

interface Captured { url: string; body: Record<string, unknown>; headers: Record<string, string> }
type Reply = (captured: Captured, number: number, signal: AbortSignal) => Response | Promise<Response>;

function mockFetch(reply: Reply) {
  const calls: Captured[] = [];
  const times: number[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const captured = { url: String(url), body: JSON.parse(String(init?.body)), headers: init?.headers as Record<string, string> };
    calls.push(captured);
    times.push(Date.now());
    return reply(captured, calls.length, init!.signal!);
  }) as typeof fetch;
  return { fetchImpl, calls, times };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const completion = (text: string, finish = "stop") => json({ choices: [{ message: { content: text }, finish_reason: finish }], usage: { prompt_tokens: 3, completion_tokens: 4 } });
const sse = (events: string[], extra = "") => new Response(new ReadableStream({ start(controller) {
  for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${event}\n\n`));
  if (extra) controller.enqueue(new TextEncoder().encode(extra));
  controller.close();
} }), { headers: { "content-type": "text/event-stream" } });
const delta = (content: string, finish?: string) => JSON.stringify({ choices: [{ delta: { content }, ...(finish ? { finish_reason: finish } : {}) }] });
/**
 * An SSE body whose chunks are given as they arrive; the stream then breaks (error), stalls (hang) or
 * ends (close). Like fetch, a stalled body errors when the request's signal is aborted.
 */
function chunked(chunks: string[], end: "error" | "hang" | "close", signal?: AbortSignal): Response {
  let index = 0;
  // Pulled one chunk at a time, so every chunk is read before the stream breaks or stalls.
  return new Response(new ReadableStream({ pull(controller) {
    if (index < chunks.length) { controller.enqueue(new TextEncoder().encode(chunks[index++])); return; }
    if (end === "error") controller.error(new Error("socket closed"));
    else if (end === "close") controller.close();
    else return new Promise<void>(() => { signal?.addEventListener("abort", () => controller.error(signal.reason)); });
  } }), { headers: { "content-type": "text/event-stream" } });
}
const request = (text = "Hello"): ProviderRequest => ({ callId: "call-00000000-0000-4000-8000-000000000001", stageId: FIRST, model: { id: MODEL.id }, requestText: text, signal: new AbortController().signal });
const transport = (reply: Reply, options: Partial<TransportOptions> = {}) => {
  const mock = mockFetch(reply);
  return { transport: new LightweightTransport({ models: [MODEL], fetch: mock.fetchImpl, ...options }), calls: mock.calls };
};

const ANTHROPIC_OVERLOADED = JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } });
const OPENAI_OVERLOADED = JSON.stringify({ error: { message: "The engine is currently overloaded, please try again later.", type: "server_error" } });
const GOOGLE_OVERLOADED = JSON.stringify({ error: { code: 503, message: "The model is overloaded. Please try again later.", status: "UNAVAILABLE" } });
const GATEWAY_TIMEOUT = JSON.stringify({ message: "upstream request timeout" });

test("HTTP failure classes: 429 and a 503/529 whose provider error says overloaded or rate-limited are not delivered; 401/403/404/405/415/422 and an unrecognized 400 make the model unavailable; 413 and a length 400 are context rejections; 5xx, a gateway 503 and the rest are unknown", () => {
  const cases: [number, string, number, string?][] = [
    [429, "", 1, "not_sent"], [503, OPENAI_OVERLOADED, 1, "not_sent"], [529, ANTHROPIC_OVERLOADED, 1, "not_sent"], [503, GOOGLE_OVERLOADED, 1, "not_sent"],
    [503, JSON.stringify({ error: { type: "rate_limit_error", message: "slow down" } }), 1, "not_sent"],
    [503, "", 4], [503, "<html>busy</html>", 4], [503, JSON.stringify({ error: { message: "try later" } }), 4], [503, GATEWAY_TIMEOUT, 4],
    [503, JSON.stringify({ message: "Endpoint request timed out" }), 4], [503, JSON.stringify({ error: false }), 4], [503, JSON.stringify({ message: null }), 4],
    [503, JSON.stringify({ error: "upstream connect error or disconnect/reset before headers" }), 4], [529, JSON.stringify({ message: "anything at all" }), 4],
    [401, "", 2, "model_unavailable"], [403, "", 2, "model_unavailable"], [404, "", 2, "model_unavailable"], [405, "", 2, "model_unavailable"],
    [415, "", 2, "model_unavailable"], [422, "", 2, "model_unavailable"], [400, "{\"error\":\"bad field\"}", 2, "model_unavailable"],
    [400, "{\"error\":{\"message\":\"This model's maximum context length is 131072 tokens\"}}", 3, "context_rejected"], [400, "context_length_exceeded", 3, "context_rejected"],
    [413, "", 3, "context_rejected"], [500, "", 4], [502, "", 4], [504, GATEWAY_TIMEOUT, 4], [408, "", 4], [501, "", 4],
  ];
  for (const [status, body, expectedClass, kind] of cases) {
    const classified = classifyHttpFailure(status, body);
    assert.equal(classified.class, expectedClass, `HTTP ${status} ${body}`);
    if (classified.class !== 4) { assert.equal(classified.failure.kind, kind); assert.equal(classified.failure.httpStatus, status); }
  }
  assert.equal(saysNotProcessed(ANTHROPIC_OVERLOADED), true);
  assert.equal(saysNotProcessed(GATEWAY_TIMEOUT), false, "a gateway message does not show that the request was not processed");
  assert.equal(normalizeFinishReason("STOP"), "stop");
  assert.equal(normalizeFinishReason("end_turn"), "stop");
  assert.equal(normalizeFinishReason("max_tokens"), "length");
  assert.equal(normalizeFinishReason("content_filter"), "content_filter", "an unrecognized reason is kept as received");
  assert.equal(normalizeFinishReason(null), undefined);
  assert.equal(partialContent("{\"choices\":[{\"message\":{\"content\":\"Hello \\\"world\\\"\\nand mo"), "Hello \"world\"\nand mo");
});

test("request body: no max_tokens unless configured (the registry's rewritten capacity fields are ignored); credentials from loadModelsForRuntime; the local relay rule; failures known before any network request are local refusals", async () => {
  const { transport: plain, calls } = transport(() => completion("ok"));
  const answer = await plain.send(request("The request text."));
  assert.deepEqual(answer, { text: "ok", finishReason: "stop", usage: { inputTokens: 3, outputTokens: 4 } });
  assert.equal(calls[0].url, "https://api.example.test/v1/chat/completions");
  assert.deepEqual(calls[0].body, { model: "gpt-test", messages: [{ role: "user", content: "The request text." }], stream: false }, "no max_tokens, although the registry entry says 384000");
  assert.equal(calls[0].headers.Authorization, "Bearer sk-test");
  const configured = transport(() => completion("ok"), { maxOutputTokens: 1234 });
  await configured.transport.send(request());
  assert.equal(configured.calls[0].body.max_tokens, 1234);
  let loads = 0;
  const source = { async loadModelsForRuntime() { loads++; return [{ ...MODEL, id: "relay-live", apiKey: "●●●●", apiKeyEnv: undefined, baseUrl: "http://127.0.0.1:9803/v1" },
    { ...MODEL, id: "plain", apiKey: undefined, apiKeyEnv: "AP_TEST_KEY", baseUrl: "http://127.0.0.1:9803/v1" }, { ...MODEL, id: "nokey", apiKey: undefined, baseUrl: "http://127.0.0.1:9803/v1" },
    { ...MODEL, id: "zero-width", apiKey: "sk-te​st" }]; } };
  const relay = mockFetch(() => completion("relayed"));
  const viaRegistry = new LightweightTransport({ models: source, fetch: relay.fetchImpl, env: { AP_TEST_KEY: "from-env" } });
  assert.equal((await viaRegistry.send({ ...request(), model: { id: "relay-live" } })).text, "relayed");
  assert.equal(relay.calls[0].headers.Authorization, "Bearer local-human-relay", "a loopback id ending in -live keeps the relay rule; the placeholder key is ignored");
  await viaRegistry.send({ ...request(), model: { id: "plain" } });
  assert.equal(relay.calls[1].headers.Authorization, "Bearer from-env", "any other id needs an explicit apiKeyEnv");
  const refusedLocally = (error: unknown) => error instanceof ProviderFailure && error.kind === "model_unavailable" && error.options.localRefusal === true;
  await assert.rejects(viaRegistry.send({ ...request(), model: { id: "nokey" } }), refusedLocally);
  await assert.rejects(viaRegistry.send({ ...request(), model: { id: "missing" } }), refusedLocally);
  await assert.rejects(viaRegistry.send({ ...request(), model: { id: "zero-width" } }), refusedLocally, "a header value fetch cannot send is refused before any connection");
  assert.equal(loads, 5, "the registry is read for each call");
  assert.equal(relay.calls.length, 2, "nothing is sent for a model that cannot be used");
  const broken = new LightweightTransport({ models: { async loadModelsForRuntime() { throw new Error("EACCES: models.json unreadable"); } }, fetch: relay.fetchImpl });
  await assert.rejects(broken.send(request()), refusedLocally, "an unreadable model registry is known locally: never sent");
  const badPort = transport(() => { throw Object.assign(new TypeError("fetch failed"), { cause: new Error("bad port") }); });
  await assert.rejects(badPort.transport.send(request()), refusedLocally, "a port fetch refuses before connecting");
});

test("answer bodies: SSE with [DONE], Ollama NDJSON, usage; a broken or unfinished stream and an error payload are unknown outcomes that carry the text received; a normalized finish reason keeps the provider's value", async () => {
  const stream = transport(() => sse([delta("Hel"), delta("lo", "length"), "[DONE]"]), { stream: true });
  assert.deepEqual(await stream.transport.send(request()), { text: "Hello", finishReason: "length" });
  const ollamaModel: ModelConfig = { ...MODEL, id: "local", provider: "ollama", apiKey: undefined, baseUrl: "http://localhost:11434" };
  const ndjson = mockFetch(() => new Response(`${JSON.stringify({ message: { content: "Ol" }, done: false })}\n${JSON.stringify({ message: { content: "lama" }, done: true, done_reason: "stop", prompt_eval_count: 5, eval_count: 6 })}\n`,
    { headers: { "content-type": "application/x-ndjson" } }));
  const ollama = new LightweightTransport({ models: [ollamaModel], fetch: ndjson.fetchImpl });
  assert.deepEqual(await ollama.send({ ...request(), model: { id: "local" } }), { text: "Ollama", finishReason: "stop", usage: { inputTokens: 5, outputTokens: 6 } });
  assert.equal(ndjson.calls[0].url, "http://localhost:11434/api/chat");
  const unfinished = transport(() => sse([delta("PAID BODY cut")]), { stream: true });
  await assert.rejects(unfinished.transport.send(request()), (error: unknown) => error instanceof OutcomeUnknownError && /ended without a finish reason/.test(error.message) && error.receivedText === "PAID BODY cut");
  const broken = transport(() => chunked([`data: ${delta("x")}\n\n`], "error"), { stream: true });
  await assert.rejects(broken.transport.send(request()), (error: unknown) => error instanceof OutcomeUnknownError && /stream broke/.test(error.message) && error.receivedText === "x");
  const payload = transport(() => json({ error: { message: "internal" } }));
  await assert.rejects(payload.transport.send(request()), (error: unknown) => !(error instanceof ProviderFailure));
  const noReason = transport(() => json({ choices: [{ message: { content: "no reason given" } }] }));
  assert.equal((await noReason.transport.send(request())).finishReason, "unreported", "kept as received; the engine delivers it with a note");
  const endTurn = transport(() => completion("done", "end_turn"));
  assert.deepEqual(await endTurn.transport.send(request()), { text: "done", finishReason: "stop", usage: { inputTokens: 3, outputTokens: 4 }, providerFinishReason: "end_turn" });
});

test("connection failures: no connection is a request not delivered; a reset after connecting and a timeout are unknown outcomes", async () => {
  const refused = transport(() => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); });
  await assert.rejects(refused.transport.send(request()), (error: unknown) => error instanceof ProviderFailure && error.kind === "not_sent");
  const reset = transport(() => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); });
  await assert.rejects(reset.transport.send(request()), (error: unknown) => !(error instanceof ProviderFailure) && /outcome is unknown/.test(String(error)));
  const hanging = transport((_captured, _number, signal) => new Promise<Response>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))), { callTimeoutMs: 30 });
  await assert.rejects(hanging.transport.send(request()), /timed out after 30 ms/);
});

test("transport guard: a request body over the byte limit is not sent and is a context rejection; a response over the limit keeps what was received (every complete event of the last chunk too) and is truncated", async () => {
  const guarded = transport(() => completion("never"), { limits: { requestBytes: 200 } });
  await assert.rejects(guarded.transport.send(request("x".repeat(500))), (error: unknown) => error instanceof ProviderFailure && error.kind === "context_rejected" && error.options.transportGuard === true && error.options.localRefusal === true);
  assert.equal(guarded.calls.length, 0, "nothing is sent");
  const jsonGuarded = transport(() => completion("never"), { limits: { httpJsonBytes: 200 } });
  await assert.rejects(jsonGuarded.transport.send(request("x".repeat(500))), (error: unknown) => error instanceof ProviderFailure && error.options.transportGuard === true, "the HTTP JSON limit alone guards too");
  assert.equal(jsonGuarded.calls.length, 0);
  const long = "y".repeat(400);
  const streamed = transport(() => sse([delta(long), JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] }), "[DONE]"]), { stream: true, limits: { responseBytes: 200 } });
  const cut = await streamed.transport.send(request());
  assert.equal(cut.finishReason, "length");
  assert.match(cut.transportNote ?? "", /response guard/);
  const whole = transport(() => completion(long), { limits: { responseBytes: 200 } });
  const partial = await whole.transport.send(request());
  assert.equal(partial.finishReason, "length");
  assert.ok(partial.text.length > 0 && long.startsWith(partial.text), "the bytes received are kept as the answer so far");
  // One chunk with three complete events and a fourth cut by the guard: the three are kept.
  const events = ["A0|", "A1|", "A2|", "A3|"].map(text => `data: ${delta(text)}\n\n`);
  const oneChunk = events.join("");
  const limit = Buffer.byteLength(events.slice(0, 3).join("")) + 5;
  const single = transport(() => chunked([oneChunk], "close"), { stream: true, limits: { responseBytes: limit } });
  const kept = await single.transport.send(request());
  assert.deepEqual([kept.text, kept.finishReason], ["A0|A1|A2|", "length"], "the complete events of the last chunk are consumed before the guard stops");
  const twoChunks = transport(() => chunked([`data: ${delta("B0|")}\n\n`, events.join("")], "close"), { stream: true, limits: { responseBytes: Buffer.byteLength(`data: ${delta("B0|")}\n\n`) + limit } });
  assert.equal((await twoChunks.transport.send(request())).text, "B0|A0|A1|A2|");
});

const engineWith = async (t: Parameters<typeof newTask>[0], reply: Reply, options: Partial<TransportOptions> = {}, engine: Partial<EngineOptions> = {}, roundCap?: number) => {
  const { root } = await newTask(t, roundCap === undefined ? {} : { roundCap });
  const mock = mockFetch(reply);
  const provider = new LightweightTransport({ models: [MODEL], fetch: mock.fetchImpl, ...options });
  const opened = await LightweightEngine.open(root, { provider, modelId: MODEL.id, runtime: { technicalRetryDelaysMs: [0, 0, 0] }, ...engine });
  return { root, engine: opened, calls: mock.calls, times: mock.times, provider };
};
const pauseCauses = async (root: string) => (await readJsonLines<RunEvent>(root, "run/events.jsonl")).flatMap(event => (event.kind === "technical_pause" ? [event.cause] : []));
const hang: Reply = (_captured, _number, signal) => new Promise<Response>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

test("engine and transport: 429 is retried after the configured wait and then succeeds (not a round, no pause); 401 pauses at once", async t => {
  const busy = await engineWith(t, (_captured, number) => (number === 1 ? json({ error: "rate limited" }, 429) : completion("Delivered after a retry.\n")));
  const result = await busy.engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(busy.calls.length, 2);
  const record = await readDelivery(busy.root, FIRST);
  const meta = await readMeta(busy.root, record.callIds[0]);
  assert.equal(meta.plan?.resendOf?.reason, "technical_retry");
  assert.equal((await readMeta(busy.root, meta.plan!.resendOf!.callId)).status, "no_response_confirmed");
  assert.deepEqual((await readJson<RoundsFile>(busy.root, "run/rounds.json")).byStage, {}, "a technical retry is not a round");
  assert.deepEqual(await pauseCauses(busy.root), []);
  const denied = await engineWith(t, () => json({ error: "invalid key" }, 401));
  const paused = await denied.engine.advance();
  assert.ok(isPause(paused.view, "provider_unavailable"));
  assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["retry", "retry_after_config_change"], "no shrink exit after a 401");
  assert.equal(denied.calls.length, 1, "no retry for a model that cannot be used");
  const exhausted = await engineWith(t, () => json({ error: "rate limited" }, 429));
  assert.ok(isPause((await exhausted.engine.advance()).view, "provider_unavailable"));
  assert.equal(exhausted.calls.length, 4, "the first attempt and three technical retries, then provider_unavailable");
});

test("engine and transport: a 503/529 that says overloaded and a refused connection are retried, then delivered; a gateway 503 is an unknown outcome and is never sent again (review of M3)", async t => {
  for (const [label, failure] of [["529 overloaded", () => new Response(ANTHROPIC_OVERLOADED, { status: 529 })], ["503 overloaded", () => new Response(OPENAI_OVERLOADED, { status: 503 })],
    ["ECONNREFUSED", () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }]] as const) {
    const run = await engineWith(t, (_captured, number) => (number === 1 ? failure() : completion("Delivered.\n")));
    assert.deepEqual((await run.engine.advance()).view.position?.delivered, [FIRST], label);
    assert.equal(run.calls.length, 2, label);
  }
  const gateway = await engineWith(t, () => new Response(GATEWAY_TIMEOUT, { status: 503 }));
  assert.ok(isPause((await gateway.engine.advance()).view, "call_outcome_unknown"));
  assert.equal(gateway.calls.length, 1, "an upstream timeout may have been processed: never resent automatically");
});

test("engine and transport: 500, a timeout, and a timeout while the answer is arriving are call_outcome_unknown; the call is never sent again; the text received is kept beside the call and listed with the pause (review of M3)", async t => {
  for (const [label, reply, options] of [
    ["HTTP 500", (() => json({ error: "boom" }, 500)) as Reply, {}],
    ["timeout", hang, { callTimeoutMs: 30 }],
    ["timeout while arriving", ((_captured, _number, signal) => chunked([`data: ${delta("RECEIVED-BEFORE-TIMEOUT")}\n\n`], "hang", signal)) as Reply, { callTimeoutMs: 60, stream: true }],
    ["broken stream", (() => chunked([`data: ${delta("PAID_BODY_SENTINEL")}\n\n`], "error")) as Reply, { stream: true }],
    ["unfinished stream", (() => chunked([`data: ${delta("PAID_BODY_SENTINEL")}\n\n`], "close")) as Reply, { stream: true }],
  ] as const) {
    const run = await engineWith(t, reply, options);
    const paused = await run.engine.advance();
    assert.ok(isPause(paused.view, "call_outcome_unknown"), label);
    assert.equal(run.calls.length, 1, label);
    assert.ok(isPause((await run.engine.advance()).view, "call_outcome_unknown"), `${label}: Continue does not resend`);
    assert.equal(run.calls.length, 1, `${label}: the provider call count is unchanged`);
    if (label === "HTTP 500" || label === "timeout") continue;
    const callId = (await readState(run.root)).openCall!.callId;
    const meta = await readMeta(run.root, callId);
    assert.equal(meta.status, "unknown", label);
    assert.equal(meta.partialAnswerPath, `calls/${callId}/partial-answer.txt`, label);
    const received = label === "timeout while arriving" ? "RECEIVED-BEFORE-TIMEOUT" : "PAID_BODY_SENTINEL";
    assert.equal(await readText(run.root, meta.partialAnswerPath!), received, `${label}: the text received is kept`);
    assert.ok(paused.view.machine.kind === "technical_pause" && paused.view.machine.saved.includes(meta.partialAnswerPath!), `${label}: the pause lists it`);
    assert.equal(await readText(run.root, `calls/${callId}/partial-answer.txt`), received);
    await assert.rejects(readText(run.root, `calls/${callId}/answer.txt`), `${label}: it is not an answer and is not delivered`);
    if (label === "timeout while arriving") assert.match(meta.outcomeDetail ?? "", /while its answer was arriving/);
  }
});

test("engine and transport: a stop while the real transport waits aborts the request and records sent_after_stop (review of M3)", async t => {
  const run = await engineWith(t, hang, { callTimeoutMs: 60_000 }, { stopGraceMs: 50 });
  const running = run.engine.advance();
  await waitFor(() => run.calls.length === 1);
  await run.engine.stop();
  const stopped = await running;
  assert.deepEqual(stopped.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  const [callId] = await callIdsOnDisk(run.root);
  assert.equal((await readMeta(run.root, callId)).status, "sent_after_stop");
});

test("engine and transport: a request over the transport guard goes down the real shrink ladder (no new pause cause): with a reading tool the large previous body goes by path (reduced changes nothing at the second stage and is skipped) and the request fits; without tools level two stays complete, no shape changes the request, and it pauses at once without a materials-as-paths exit", async t => {
  // The previous body alone is over the guard; everything else of the request stays well under it.
  const big = "Large stage one body. ".repeat(3000);
  const reply: Reply = (_captured, number) => (number === 1 ? completion(big) : completion("Stage two.\n"));
  const withTools = await engineWith(t, reply, { limits: { requestBytes: 60_000 } }, { tools: new ScriptedTools() });
  await withTools.engine.advance();
  const delivered = await withTools.engine.advance();
  assert.deepEqual(delivered.view.position?.delivered, [FIRST, SECOND], JSON.stringify(delivered.view.machine));
  assert.equal(withTools.calls.length, 2, "the guarded request never reached the provider; the one with level two by path did");
  const meta = await readMeta(withTools.root, (await readDelivery(withTools.root, SECOND)).callIds[0]);
  assert.deepEqual([meta.requestShape, meta.plan?.resendOf?.reason], ["paths", "shrink"]);
  const sentText = String((withTools.calls[1].body.messages as { content: string }[])[0].content);
  assert.ok(!sentText.includes(big), "level two went by path");
  assert.ok(sentText.includes((await readDelivery(withTools.root, FIRST)).bodyPath), "the path of the previous body is listed");
  const metas = await Promise.all((await callIdsOnDisk(withTools.root)).map(callId => readMeta(withTools.root, callId)));
  const guarded = metas.filter(item => item.notSent);
  assert.equal(guarded.length, 1, "the guarded request (full) is recorded as never sent");
  assert.ok(guarded.every(item => item.status === "no_response_confirmed" && item.sentWith === undefined));
  assert.deepEqual(await pauseCauses(withTools.root), [], "no pause: the ladder had a shape that fits");
  const noTools = await engineWith(t, reply, { limits: { requestBytes: 60_000 } });
  await noTools.engine.advance();
  const paused = await noTools.engine.advance();
  assert.ok(isPause(paused.view, "context_rejected"), "level two stays in full without tools");
  assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["retry", "retry_with_larger_model"], "no materials-as-paths exit without tools");
  assert.equal(noTools.calls.length, 1);
  assert.equal((await readState(noTools.root)).requestShape, "full", "no shape of the ladder changes this request: it is not sent again");
  assert.deepEqual(await pauseCauses(noTools.root), ["context_rejected"], "only the existing cause");
  const tooBig = await engineWith(t, () => completion("never"), { limits: { requestBytes: 1_000 } });
  const pausedFirst = await tooBig.engine.advance();
  assert.ok(isPause(pausedFirst.view, "context_rejected"));
  assert.equal(tooBig.calls.length, 0);
  assert.deepEqual(await pauseCauses(tooBig.root), ["context_rejected"], "only the existing cause, after the ladder");
  assert.equal((await readState(tooBig.root)).requestShape, "full", "the first stage has nothing the ladder could shrink");
  const jsonOnly = await engineWith(t, () => completion("never"), { limits: { httpJsonBytes: 1_000 } });
  assert.ok(isPause((await jsonOnly.engine.advance()).view, "context_rejected"), "the HTTP JSON limit alone guards the engine too");
  assert.equal(jsonOnly.calls.length, 0);
});

test("engine and transport: HTTP 413 and a length 400 from the provider go down the shrink ladder and deliver; an unrecognized 400 pauses with the shrink exit (review of M3)", async t => {
  for (const [label, rejection] of [["413", () => new Response("", { status: 413 })], ["length 400", () => json({ error: { message: "This model's maximum context length is 8192 tokens" } }, 400)]] as const) {
    // The second stage: the first has nothing the ladder could shrink. With a reading tool, level two goes by path.
    const run = await engineWith(t, (_captured, number) => (number === 2 ? rejection() : completion("Delivered.\n")), {}, { tools: new ScriptedTools() });
    await run.engine.advance();
    assert.deepEqual((await run.engine.advance()).view.position?.delivered, [FIRST, SECOND], label);
    const meta = await readMeta(run.root, (await readDelivery(run.root, SECOND)).callIds[0]);
    assert.deepEqual([meta.requestShape, meta.plan?.resendOf?.reason], ["paths", "shrink"], label);
    assert.equal(run.calls.length, 3, label);
  }
  const unrecognized = await engineWith(t, () => json({ error: "bad field" }, 400));
  const paused = await unrecognized.engine.advance();
  assert.ok(isPause(paused.view, "provider_unavailable"));
  assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["retry", "retry_after_config_change", "shrink_materials_and_retry"]);
});

test("engine and transport: a request refused before any network request (model registry unreadable, a key fetch cannot send) is provider_unavailable, recorded as never sent, not an unknown outcome (review of M3)", async t => {
  for (const models of [{ async loadModelsForRuntime(): Promise<ModelConfig[]> { throw new Error("EACCES: models.json unreadable"); } }, [{ ...MODEL, apiKey: "sk-te​st" }]]) {
    const { root } = await newTask(t);
    const mock = mockFetch(() => completion("never"));
    const engine = await LightweightEngine.open(root, { provider: new LightweightTransport({ models, fetch: mock.fetchImpl }), modelId: MODEL.id });
    const paused = await engine.advance();
    assert.ok(isPause(paused.view, "provider_unavailable"), JSON.stringify(paused.view.machine));
    assert.equal(mock.calls.length, 0);
    const [callId] = await callIdsOnDisk(root);
    const meta = await readMeta(root, callId);
    assert.deepEqual([meta.status, meta.notSent, meta.sentWith], ["no_response_confirmed", true, undefined]);
    assert.match(meta.outcomeDetail ?? "", /not sent/);
  }
});

test("engine and transport: a response over the response guard follows the truncation chain, streaming or not; the kept bytes are joined with the continuation; the provider's finish reason is kept in the receipt", async t => {
  const long = "z".repeat(600);
  for (const stream of [true, false]) {
    const run = await engineWith(t, (_captured, number) => (number === 1
      ? (stream ? sse([delta(long), JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] }), "[DONE]"]) : completion(long))
      : (stream ? sse([delta(" end\n", "end_turn"), "[DONE]"]) : completion(" end\n", "end_turn"))), { stream, limits: { responseBytes: 300 } });
    const result = await run.engine.advance();
    assert.deepEqual(result.view.position?.delivered, [FIRST], `stream ${stream}`);
    const record = await readDelivery(run.root, FIRST);
    assert.equal(record.callIds.length, 2, "the cut answer and its continuation");
    assert.ok(record.localNotes.some(note => note.kind === "transport" && /response guard/.test(note.text)));
    assert.deepEqual(await pauseCauses(run.root), []);
    const receipt = (await readMeta(run.root, record.callIds[1])).receipt!;
    assert.deepEqual([receipt.finishReason, receipt.providerFinishReason], ["stop", "end_turn"], "the provider's value is kept beside the normalized one");
  }
});

test("technical retries: the waits are the configured ones in order; a pause or stop during a wait takes effect at once without a new request; the count goes on after a resume; the retries are not counted against the request budget (review of M3)", async t => {
  const delays = [40, 300, 600];
  const always429 = () => json({ error: { type: "rate_limit_error", message: "rate limited" } }, 429);
  const timing = await engineWith(t, always429, {}, { runtime: { technicalRetryDelaysMs: delays } });
  assert.ok(isPause((await timing.engine.advance()).view, "provider_unavailable"));
  assert.equal(timing.calls.length, 4);
  // The order is read from the retry records (each names the wait it starts), not from gap sizes: under a
  // loaded machine one request's handling can take longer than the difference between two waits. Each gap
  // (the wait plus one request's handling) is at least its configured wait; the upper bound only catches a
  // wait in the wrong unit, not load (review of M5: "wait 2: 1330 ms for 300 ms" on a loaded machine).
  const recorded = (await readJsonLines<{ kind: string; detail: string }>(timing.root, "run/activity.jsonl"))
    .filter(record => record.kind === "technical_retry").map(record => Number(/ after (\d+) ms /.exec(record.detail)?.[1]));
  assert.deepEqual(recorded, delays, "the waits are the configured ones, in order");
  const gaps = timing.times.slice(1).map((time, index) => time - timing.times[index]);
  for (const [index, gap] of gaps.entries()) assert.ok(gap >= delays[index] - 5 && gap < delays[index] + 10_000, `wait ${index + 1}: ${gap} ms for ${delays[index]} ms`);

  for (const control of ["pause", "stop"] as const) {
    const run = await engineWith(t, always429, {}, { runtime: { technicalRetryDelaysMs: [2_000, 2_000, 2_000] } });
    await run.engine.setAuto(true);
    const running = run.engine.advance();
    await waitFor(() => run.calls.length === 1);
    const started = Date.now();
    await (control === "pause" ? run.engine.pause() : run.engine.stop());
    const result = await running;
    assert.ok(Date.now() - started < 1_500, `${control}: effective at once`);
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
    assert.equal(run.calls.length, 1, `${control}: no new request`);
    if (control === "stop") {
      assert.equal(result.view.control.auto, false, "stop turns Auto off");
      assert.equal((await run.engine.getState()).control.auto, false, "and control.json says so");
    }
  }

  const counted = await engineWith(t, always429, {}, { runtime: { technicalRetryDelaysMs: [0, 0, 300] } });
  const running = counted.engine.advance();
  await waitFor(() => counted.calls.length === 3);
  await counted.engine.pause();
  assert.deepEqual((await running).view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(counted.calls.length, 3);
  const resumed = await counted.engine.resume();
  assert.ok(isPause(resumed.view, "provider_unavailable"));
  assert.equal(counted.calls.length, 4, "after a resume the count goes on: four requests in all, never a new series");

  const budget = await engineWith(t, (_captured, number) => (number <= 2 ? json({ error: "rate limited" }, 429) : completion("Delivered.\n")));
  await budget.engine.setRequestLimit(2);
  const delivered = await budget.engine.advance();
  assert.deepEqual(delivered.view.position?.delivered, [FIRST], "requests not delivered are not counted: no hard_budget");
  assert.equal(budget.calls.length, 3);
});

test("technical retries: a stop during the wait answers the waiting operation with Auto off and the stop request, however slowly control.json is written (review of M5: the answer was read before the stop's write finished)", async t => {
  const always429 = () => json({ error: { type: "rate_limit_error", message: "rate limited" } }, 429);
  let slow = false;
  // The stop's control.json write is held for 400 ms (a slow disk); the waiting operation sees the stop within 50 ms.
  const store = { beforeWrite: async (relative: string) => { if (slow && relative === "control.json") await new Promise(resolve => setTimeout(resolve, 400)); } };
  const run = await engineWith(t, always429, {}, { runtime: { technicalRetryDelaysMs: [5_000, 5_000, 5_000] }, store });
  await run.engine.setAuto(true);
  const running = run.engine.advance();
  await waitFor(async () => (await readJsonLines<{ kind: string }>(run.root, "run/activity.jsonl").catch(() => [])).some(record => record.kind === "technical_retry"));
  slow = true;
  const stopping = run.engine.stop();
  const result = await running;
  assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.deepEqual([result.view.control.auto, result.view.control.request], [false, "stop"], "the operation's own answer shows the stop as saved");
  const stopped = await stopping;
  assert.deepEqual([stopped.control.auto, stopped.control.request], [false, "stop"]);
  assert.equal(run.calls.length, 1);
});

test("technical retries: a restart during the wait is not an unknown outcome; the next Continue sends the next retry (review of M3)", async t => {
  // Synchronize on the actual persisted failure, not a 5 s polling race against
  // unrelated files in the whole layer. The real retry delays are unchanged.
  const retryReady = deferred<void>(), releaseCheckpoint = deferred<void>();
  let root: string | null = null, rejected = false, captured = false;
  t.after(() => releaseCheckpoint.resolve());
  const run = await engineWith(t, (_captured, number) => {
    if (number === 1) { rejected = true; return json({ error: "rate limited" }, 429); }
    return completion("Delivered after the restart.\n");
  }, {}, { runtime: { technicalRetryDelaysMs: [60_000, 60_000, 60_000] }, store: {
    lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID,
    beforeWrite: async (relative, mutation) => {
      if (!root || !rejected || captured || relative !== "run/activity.jsonl" || mutation !== "append") return;
      const state = await readState(root);
      if (!state.openCall || (await readMeta(root, state.openCall.callId)).status !== "no_response_confirmed") return;
      captured = true;
      retryReady.resolve();
      await releaseCheckpoint.promise;
    },
  } });
  root = run.root;
  const parent = await tempDirectory(t);
  const copy = path.join(parent, path.basename(run.root));
  const running = run.engine.advance();
  try {
    await Promise.race([retryReady.promise, running.then(() => { throw new Error("The engine finished without recording the retry checkpoint."); })]);
    const atRetry = await readState(run.root);
    assert.ok(atRetry.openCall);
    assert.equal((await readMeta(run.root, atRetry.openCall.callId)).status, "no_response_confirmed");
    // A process that dies during the wait: its task directory is what a restart finds.
    await fs.cp(run.root, copy, { recursive: true });
  } finally {
    releaseCheckpoint.resolve();
    await run.engine.stop();
    await running;
  }
  const mock = mockFetch(() => completion("Delivered after the restart.\n"));
  const engine = await restart(copy, { provider: new LightweightTransport({ models: [MODEL], fetch: mock.fetchImpl }), modelId: MODEL.id, runtime: { technicalRetryDelaysMs: [0, 0, 0] }, store: restartedStore() });
  assert.ok(!isPause(await engine.getState()), JSON.stringify((await engine.getState()).machine));
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(mock.calls.length, 1);
  const meta = await readMeta(copy, (await readDelivery(copy, FIRST)).callIds[0]);
  assert.deepEqual([meta.plan?.resendOf?.reason, meta.plan?.resendOf?.attempt], ["technical_retry", 1], "the retry keeps its number");
});
