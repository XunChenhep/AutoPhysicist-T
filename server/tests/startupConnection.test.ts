import assert from "node:assert/strict";
import test from "node:test";
import { ApiRequestError, fetchBootstrap, sendMessage } from "../../src/api.js";
import {
  describeStartupConnectionError,
  loadStartupConnection,
  type StartupConnectionProgress,
} from "../../src/startupConnection.js";

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
}

test("startup gateway errors show a readable message while business errors retain their detail", () => {
  const internalResponse = JSON.stringify({ projectRoot: "private-local-path", pid: 12345, status: "starting" });
  for (const status of [502, 503, 504]) {
    const message = describeStartupConnectionError(new ApiRequestError(status, internalResponse));
    assert.match(message, /local server is not ready or is temporarily unavailable/);
    assert.ok(message.includes(`HTTP ${status}`));
    assert.doesNotMatch(message, /projectRoot|private-local-path|12345/);
  }
  assert.equal(describeStartupConnectionError(new ApiRequestError(500, "A specific configuration needs repair")),
    "A specific configuration needs repair");
});

test("startup recovers transient bootstrap and session reads without replaying the successful bootstrap", async (t) => {
  const requests: string[] = [];
  const progress: StartupConnectionProgress[] = [];
  const responses = [
    new TypeError("Failed to fetch"),
    new Response("", { status: 502 }),
    json({ sessions: [{ id: "saved-session" }], models: [] }),
    new Response("Unavailable", { status: 503 }),
    new Response("Gateway timeout", { status: 504 }),
    json({ id: "saved-session", title: "Kept project" }),
  ];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    requests.push(url);
    assert.equal(init?.method ?? "GET", "GET");
    assert.ok(init?.signal instanceof AbortSignal);
    const response = responses.shift();
    if (response instanceof Error) throw response;
    assert.ok(response);
    return response;
  });
  const result = await loadStartupConnection({
    signal: new AbortController().signal,
    retryDelaysMs: [0, 0],
    onProgress: (value) => progress.push(value),
  });
  assert.equal(result.session?.id, "saved-session");
  assert.deepEqual(requests, [
    "/api/bootstrap", "/api/bootstrap", "/api/bootstrap",
    "/api/sessions/saved-session", "/api/sessions/saved-session", "/api/sessions/saved-session",
  ]);
  assert.deepEqual(progress.filter((entry) => entry.phase === "waiting").map((entry) => [entry.resource, entry.attempt]), [
    ["workspace", 1], ["workspace", 2], ["session", 1], ["session", 2],
  ]);
});

test("empty workspace needs only one initial read and cleans up its request deadline", async (t) => {
  let requestSignal: AbortSignal | undefined;
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    requestSignal = init?.signal ?? undefined;
    return json({ sessions: [], models: [] });
  });
  const result = await loadStartupConnection({ signal: new AbortController().signal, requestTimeoutMs: 5 });
  assert.equal(result.session, null);
  assert.equal(fetchMock.mock.callCount(), 1);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(requestSignal?.aborted, false, "a completed read must not retain its deadline timer");
});

test("default startup grants ninety seconds only to passive initial hydration", async t => {
  const nativeTimeout = globalThis.setTimeout, delays: Array<number | undefined> = [];
  t.mock.method(globalThis, "setTimeout", (...args: Parameters<typeof setTimeout>) => { delays.push(args[1]); return nativeTimeout(...args); });
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    assert.equal(init?.method ?? "GET", "GET"); return json({ sessions: [], models: [] });
  });
  await loadStartupConnection({ signal: new AbortController().signal });
  assert.deepEqual(delays, [90_000]);
});

for (const status of [400, 401, 403, 404, 500, 501]) {
  test(`startup surfaces HTTP ${status} immediately without retrying`, async (t) => {
    const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("Specific server error", { status }));
    await assert.rejects(loadStartupConnection({
      signal: new AbortController().signal, retryDelaysMs: [0, 0],
    }), (error) => error instanceof ApiRequestError && error.status === status && error.message === "Specific server error");
    assert.equal(fetchMock.mock.callCount(), 1);
  });
}

test("startup does not retry malformed successful JSON", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("not json"));
  await assert.rejects(loadStartupConnection({
    signal: new AbortController().signal, retryDelaysMs: [0, 0],
  }), SyntaxError);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("connection retries have a finite budget and a fresh invocation can recover", async (t) => {
  let available = false;
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    if (!available) throw new TypeError("Failed to fetch");
    return json({ sessions: [] });
  });
  await assert.rejects(loadStartupConnection({
    signal: new AbortController().signal, retryDelaysMs: [0, 0],
  }), /Failed to fetch/);
  assert.equal(fetchMock.mock.callCount(), 3);
  available = true;
  assert.equal((await loadStartupConnection({ signal: new AbortController().signal })).session, null);
  assert.equal(fetchMock.mock.callCount(), 4);
});

test("each stalled request times out and is aborted even when transport does not settle", async (t) => {
  const signals: AbortSignal[] = [];
  const fetchMock = t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => {
    assert.ok(init?.signal);
    signals.push(init.signal);
    return new Promise<Response>(() => {});
  });
  await assert.rejects(loadStartupConnection({
    signal: new AbortController().signal, requestTimeoutMs: 5, retryDelaysMs: [0],
  }), /did not respond in time/);
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.ok(signals.every((signal) => signal.aborted));
});

test("deadline also bounds a response whose body never completes", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream()));
  await assert.rejects(loadStartupConnection({
    signal: new AbortController().signal, requestTimeoutMs: 5, retryDelaysMs: [],
  }), /did not respond in time/);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("unmount cancellation aborts the in-flight read and emits no later progress", async (t) => {
  const controller = new AbortController();
  const progress: StartupConnectionProgress[] = [];
  let requestSignal: AbortSignal | undefined;
  const fetchMock = t.mock.method(globalThis, "fetch", (_url: string, init?: RequestInit) => {
    requestSignal = init?.signal ?? undefined;
    return new Promise<Response>(() => {});
  });
  const pending = loadStartupConnection({
    signal: controller.signal, retryDelaysMs: [0], onProgress: (value) => progress.push(value),
  });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(requestSignal?.aborted, true);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(progress.length, 1);
});

test("cancellation during backoff clears the timer and does not start another attempt", async (t) => {
  const controller = new AbortController();
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("", { status: 502 }));
  let waiting: () => void = () => {};
  const backoffStarted = new Promise<void>((resolve) => { waiting = resolve; });
  const pending = loadStartupConnection({
    signal: controller.signal, retryDelaysMs: [5_000],
    onProgress: (value) => { if (value.phase === "waiting") waiting(); },
  });
  await backoffStarted;
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("StrictMode-style cancelled hydration cannot complete over the replacement hydration", async (t) => {
  let finishOldRead: (response: Response) => void = () => {};
  const staleResponse = new Promise<Response>((resolve) => { finishOldRead = resolve; });
  let count = 0;
  t.mock.method(globalThis, "fetch", async () => {
    count += 1;
    return count === 1 ? staleResponse : json({ sessions: [], models: [{ id: "current-model" }] });
  });
  const controller = new AbortController();
  const stale = loadStartupConnection({ signal: controller.signal });
  const cancelled = assert.rejects(stale, { name: "AbortError" });
  controller.abort();
  const replacement = await loadStartupConnection({ signal: new AbortController().signal });
  finishOldRead(json({ sessions: [], models: [{ id: "obsolete-model" }] }));
  await cancelled;
  assert.equal(replacement.bootstrap.models[0]?.id, "current-model");
  assert.equal(count, 2);
});

test("ordinary reads and scientific writes retain single-call semantics", async (t) => {
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    return new Response("", { status: 502 });
  });
  await assert.rejects(fetchBootstrap(), ApiRequestError);
  await assert.rejects(sendMessage("existing", { content: "Never replay", modelId: "test" }), ApiRequestError);
  assert.deepEqual(methods, ["GET", "POST"]);
});
