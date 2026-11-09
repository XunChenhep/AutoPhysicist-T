import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import test from "node:test";
import {
  createDisabledRetrievalReceipt, validateRetrievalReceipt, runBoundedRetrieval,
  V4_OFFLINE_METADATA_PARSER, V4_OFFLINE_RETRIEVAL_CEILINGS,
  type V4RetrievalCandidate, type V4RetrievalLimits, type V4RetrievalQuery,
  type V4OfflineRetrievalTransport, type V4RetrievalParser,
} from "../src/v4/retrieval.js";

const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const scope = sha("the exact uploaded Source bytes, not a model summary");
const candidate = (version = "v2"): V4RetrievalCandidate => ({
  providerRecordId: `2501.01234${version}`,
  title: String.raw`  χ₆ at μ_B: \mathcal{O}(x^6), 中文 eq:mu  `,
  abstract: "First line.\nSecond line — exact author metadata, not normalized.",
  version, url: `https://arxiv.invalid/abs/2501.01234${version}`,
});
const fixture = (hits: unknown[] = [], totalAvailable: number | null = hits.length) => JSON.stringify({
  schemaVersion: "v4-offline-metadata-fixture-v1", hits, totalAvailable,
});
const query = (index = 1): V4RetrievalQuery => ({
  queryId: `q-${index}`, requestId: `request-${index}`, provider: "fixture_arxiv",
  query: '  "χ₆ baryon"  finite-density  ',
  requestUrl: `https://arxiv.invalid/query?search_query=%22chi6%22&start=0&request=${index}`,
});
const limits: V4RetrievalLimits = {
  maxQueries: 4, maxRequests: 4, maxResponseBytes: 4096, maxTotalBytes: 16384,
  requestMs: 1000, totalMs: 4000,
};
type RunOptions = Parameters<typeof runBoundedRetrieval>[0];
function options(send: V4OfflineRetrievalTransport["send"], extra: Partial<RunOptions> = {}): RunOptions {
  return { mode: "offline_adapter_test", sourceScopeSha256: scope, queries: [query()], limits,
    transport: { mode: "offline_adapter_test", send }, parser: V4_OFFLINE_METADATA_PARSER, ...extra };
}
function bodyStream(chunks: string[], onCancel?: () => void): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(Buffer.from(chunks[index++]));
      else controller.close();
    },
    cancel: onCancel,
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}

test("disabled retrieval receipt is deterministic, exact-source-bound and records no execution, not zero hits", () => {
  const first = createDisabledRetrievalReceipt(scope);
  const second = createDisabledRetrievalReceipt(scope);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.queries, second.queries);
  assert.deepEqual(validateRetrievalReceipt(JSON.parse(JSON.stringify(first)), scope), []);
  assert.equal(first.liveRetrievalPerformed, false);
  assert.equal(first.mode, "no_live_retrieval");
  assert.deepEqual(first.candidates, []);
  assert.match(first.limitations[0], /not a verified zero-hit search/);
  assert(!("resultCount" in first));
  assert(!("retrievalComplete" in first));
});

test("disabled receipt rejects every missing/extra/mutated field, live claims and cross-source replay", () => {
  const receipt = createDisabledRetrievalReceipt(scope);
  for (const key of Object.keys(receipt)) {
    const missing = { ...receipt } as Record<string, unknown>;
    delete missing[key];
    assert(validateRetrievalReceipt(missing, scope).length, `missing ${key}`);
    assert(validateRetrievalReceipt({ ...receipt, [key]: null }, scope).length, `altered ${key}`);
  }
  for (const extra of [
    { resultCount: 0 }, { retrievalComplete: true }, { status: "zero_hits" }, { newestVersionVerified: true },
    { liveRetrievalPerformed: true }, { mode: "offline_adapter_test" }, { candidates: [candidate()] },
    { queries: [{ query: "not actually executed" }] }, { fullTextAccesses: ["not inspected"] },
  ]) assert(validateRetrievalReceipt({ ...receipt, ...extra }, scope).length);
  for (const value of [null, undefined, [], false, "", { ...receipt, sourceScopeSha256: sha("another Source") }])
    assert(validateRetrievalReceipt(value, scope).length);
  assert(validateRetrievalReceipt(receipt, sha("another Source")).length);
  assert(validateRetrievalReceipt(receipt, "not a hash").length);
  for (const value of ["", "A".repeat(64), "a".repeat(63), " a".repeat(32)]) assert.throws(() => createDisabledRetrievalReceipt(value));
});

test("offline request preserves exact plan, raw byte identity, full Unicode metadata and all version observations", async () => {
  const hits = [candidate("v1"), candidate("v2"), candidate("v2")];
  const raw = fixture(hits, 300);
  const suppliedQuery = query();
  let calls = 0;
  const report = await runBoundedRetrieval(options(async (actual, init) => {
    calls++;
    assert.deepEqual(actual, suppliedQuery);
    assert(Object.isFrozen(actual));
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    return new Response(raw, { headers: { "content-type": "application/json", etag: '"fixture-v2"' } });
  }));
  assert.equal(calls, 1);
  assert.equal(report.dispatchedRequests, 1);
  assert.equal(report.mode, "offline_adapter_test");
  assert.equal(report.liveRetrievalPerformed, false);
  assert(validateRetrievalReceipt(report, scope).length, "offline test evidence cannot be admitted as a disabled scientific receipt");
  assert.equal(report.planSha256, sha(JSON.stringify([suppliedQuery])));
  const observation = report.observations[0];
  assert.equal(observation.query, suppliedQuery.query);
  assert.equal(observation.requestUrl, suppliedQuery.requestUrl);
  assert.equal(observation.status, "hits");
  assert.equal(observation.rawHitCount, 3);
  assert.equal(observation.totalAvailable, 300);
  assert.deepEqual(observation.candidates, hits, "no trimming, Greek conversion, title dedup or version stripping");
  assert.equal(observation.rawResponse.complete, true);
  assert.equal(observation.rawResponse.sha256, sha(raw));
  assert.equal(observation.rawResponse.byteLength, Buffer.byteLength(raw));
  assert.equal(Buffer.from(observation.rawResponse.data, "base64").toString(), raw);
  assert.equal(report.responseBytesObserved, Buffer.byteLength(raw));
  assert.equal(report.retainedBytes, Buffer.byteLength(raw));
  assert(!("retrievalComplete" in observation));
  assert.match(report.limitations.join(" "), /No durable task budget/);
});

test("valid explicit fixture zero hits is distinct from no-live receipt, HTML, missing schema and contradictory totals", async t => {
  for (const [label, raw, expected] of [
    ["empty recognized offline fixture", fixture(), "zero_hits"],
    ["missing total stays unknown", fixture([], null), "zero_hits"],
    ["200 block page", "<html>Checking your browser</html>", "invalid_schema"],
    ["unrecognized JSON", "{}", "invalid_schema"],
    ["missing total field", JSON.stringify({ schemaVersion: "v4-offline-metadata-fixture-v1", hits: [] }), "invalid_schema"],
    ["contradictory zero", fixture([], 12), "invalid_schema"],
    ["missing fixture discriminator", JSON.stringify({ hits: [], totalAvailable: 0 }), "invalid_schema"],
  ]) await t.test(label, async () => {
    const report = await runBoundedRetrieval(options(async () => new Response(raw)));
    assert.equal(report.observations[0].status, expected);
    assert.equal(report.dispatchedRequests, 1);
    if (label === "missing total stays unknown") assert.equal(report.observations[0].totalAvailable, null);
  });
});

test("all malformed hits cannot become zero hits; mixed hits preserve invalid indexes and complete raw bytes", async () => {
  for (const hits of [[{ title: "No identity" }], [candidate(), { title: "No identity" }]]) {
    const raw = fixture(hits);
    const report = await runBoundedRetrieval(options(async () => new Response(raw)));
    const observation = report.observations[0];
    assert.equal(observation.status, hits.length === 1 ? "invalid_schema" : "partial_invalid_records");
    assert.equal(observation.rawHitCount, hits.length);
    assert.deepEqual(observation.invalidHitIndexes, [hits.length - 1]);
    assert.equal(observation.rawResponse.sha256, sha(raw));
    assert.equal(observation.rawResponse.complete, true);
  }
});

test("provider errors and Retry-After are retained without retry, fallback or parser invocation", async () => {
  let calls = 0;
  let parses = 0;
  const raw = "rate limited";
  const report = await runBoundedRetrieval(options(async () => {
    calls++;
    return new Response(raw, { status: 429, headers: { "retry-after": "3600" } });
  }, { parser: { version: "must-not-run", parse() { parses++; throw new Error("must not parse HTTP errors"); } } }));
  assert.equal(calls, 1);
  assert.equal(parses, 0);
  assert.equal(report.observations[0].status, "http_error");
  assert.equal(report.observations[0].httpStatus, 429);
  assert.equal(report.observations[0].responseHeaders?.["retry-after"], "3600");
  assert.equal(report.observations[0].rawResponse.sha256, sha(raw));
  const failed = await runBoundedRetrieval(options(async () => { throw new Error("offline socket failure"); }));
  assert.equal(failed.observations[0].status, "transport_error");
  assert.equal(failed.observations[0].rawHitCount, null);
  assert.equal(failed.dispatchedRequests, 1);
});

test("headers do not end the timeout: an indefinitely waiting response body is cancelled and never parsed", async () => {
  let cancelled = false;
  let parses = 0;
  const began = performance.now();
  const report = await runBoundedRetrieval(options(async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from("partial")); },
    cancel() { cancelled = true; },
  })), { limits: { ...limits, requestMs: 45 }, parser: { version: "must-not-run", parse() { parses++; throw new Error("not complete"); } } }));
  assert(performance.now() - began < 1500);
  assert.equal(report.observations[0].status, "timeout");
  assert.equal(report.observations[0].rawResponse.complete, false);
  assert.equal(report.observations[0].rawResponse.sha256, sha("partial"));
  assert.equal(report.observations[0].responseBytesObserved, 7);
  assert.equal(parses, 0);
  assert.equal(cancelled, true);
});

test("a transport ignoring cancellation times out; its late response cannot mutate the returned report", async () => {
  const response = deferred<Response>();
  let signal!: AbortSignal;
  const report = await runBoundedRetrieval(options(async (_query, init) => {
    signal = init.signal;
    return response.promise;
  }, { limits: { ...limits, requestMs: 35 } }));
  assert.equal(report.observations[0].status, "timeout");
  assert.equal(signal.aborted, true);
  const snapshot = JSON.stringify(report);
  let lateBodyCancelled = false;
  response.resolve(new Response(new ReadableStream({ cancel() { lateBodyCancelled = true; } })));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(JSON.stringify(report), snapshot);
  assert.equal(lateBodyCancelled, true);
});

test("body limit counts received overshoot honestly, retains only bounded prefix and does not call it complete", async () => {
  let calls = 0;
  let cancelled = false;
  const report = await runBoundedRetrieval(options(async () => {
    calls++;
    return new Response(bodyStream(["1234", "5678901234", "must-not-retain"], () => { cancelled = true; }));
  }, { queries: [query(1), query(2)], limits: { ...limits, maxResponseBytes: 6, maxTotalBytes: 8 } }));
  assert.equal(calls, 1);
  assert.equal(report.observations[0].status, "payload_too_large");
  assert.equal(report.observations[0].rawResponse.complete, false);
  assert.equal(report.observations[0].rawResponse.byteLength, 6);
  assert.equal(report.observations[0].rawResponse.sha256, sha("123456"));
  assert.equal(report.responseBytesObserved, 14);
  assert.equal(report.retainedBytes, 6);
  assert.equal(report.observations[1].status, "byte_budget_exhausted");
  assert.equal(cancelled, true);
});

test("Content-Length preflight rejects oversize without reading; missing or false length cannot evade streaming limit", async () => {
  let cancelled = false;
  const declared = await runBoundedRetrieval(options(async () => new Response(new ReadableStream({
    cancel() { cancelled = true; },
  }), { headers: { "content-length": "5000" } })));
  assert.equal(declared.observations[0].status, "payload_too_large");
  assert.equal(declared.responseBytesObserved, 0);
  assert.equal(cancelled, true);
  for (const length of [null, "1", "not-a-length"]) {
    const report = await runBoundedRetrieval(options(async () => new Response("12345678", {
      headers: length === null ? {} : { "content-length": length },
    }), { limits: { ...limits, maxResponseBytes: 5 } }));
    assert.equal(report.observations[0].status, "payload_too_large");
    assert.equal(report.retainedBytes, 5);
  }
});

test("request cap retains every planned query as executed or explicitly unexecuted, without truncation or query dedup", async () => {
  let calls = 0;
  const report = await runBoundedRetrieval(options(async () => { calls++; return new Response(fixture()); }, {
    queries: [query(1), query(2), query(3)], limits: { ...limits, maxRequests: 1 },
  }));
  assert.equal(calls, 1);
  assert.equal(report.observations.length, 3);
  assert.deepEqual(report.observations.map(item => item.status), ["zero_hits", "request_budget_exhausted", "request_budget_exhausted"]);
  assert.deepEqual(report.observations.map(item => item.dispatched), [true, false, false]);
  assert(report.observations.every(item => item.query === query().query));
});

test("shared wall-clock deadline bounds the whole plan even when an injected clock is frozen", async () => {
  let calls = 0;
  const report = await runBoundedRetrieval(options(async () => {
    calls++;
    if (calls === 1) return new Response(fixture());
    return new Promise<Response>(() => undefined);
  }, { queries: [query(1), query(2), query(3)], now: () => 1000, limits: { ...limits, requestMs: 1000, totalMs: 65 } }));
  assert(calls >= 1 && calls <= 2, "even a late first response under test-runner load cannot authorize a third dispatch");
  assert(report.observations.some(item => item.status === "timeout"));
  assert.equal(report.observations[2].status, "deadline_exhausted");
});

test("deadline reached before dispatch is zero-send; an initially aborted signal is not zero hits", async () => {
  let calls = 0;
  let clockReads = 0;
  const send = async () => { calls++; return new Response(fixture()); };
  const late = await runBoundedRetrieval(options(send, { now: () => ++clockReads < 3 ? 0 : 11, limits: { ...limits, requestMs: 10 } }));
  assert.equal(calls, 0);
  assert.equal(late.dispatchedRequests, 0);
  assert.equal(late.observations[0].status, "timeout");
  const controller = new AbortController();
  controller.abort();
  const aborted = await runBoundedRetrieval(options(send, { signal: controller.signal }));
  assert.equal(calls, 0);
  assert.equal(aborted.observations[0].status, "cancelled");
  assert.equal(aborted.observations[0].rawHitCount, null);
});

test("parent cancellation remains connected after headers and causes no continuation dispatch", async () => {
  const controller = new AbortController();
  let calls = 0;
  const pending = runBoundedRetrieval(options(async () => {
    calls++;
    return new Response(new ReadableStream({ start(stream) { stream.enqueue(Buffer.from("{")); } }));
  }, { signal: controller.signal, queries: [query(1), query(2)] }));
  setTimeout(() => controller.abort(), 15);
  const report = await pending;
  assert.equal(calls, 1);
  assert.deepEqual(report.observations.map(item => item.status), ["cancelled", "cancelled"]);
  assert.equal(report.observations[0].rawResponse.complete, false);
});

test("bad exact plans, scope, budgets and real endpoints fail before any send; no fallback plan is invented", async () => {
  let calls = 0;
  const send = async () => { calls++; return new Response(fixture()); };
  const invalid: Array<Partial<RunOptions>> = [
    { sourceScopeSha256: "wrong" }, { queries: [] }, { queries: [{ ...query(), query: "   " }] },
    { queries: [query(), query()] }, { queries: [query(), { ...query(2), requestId: query().requestId }] },
    { queries: [query(), query(2)], limits: { ...limits, maxQueries: 1 } },
    { limits: { ...limits, maxRequests: 0 } }, { limits: { ...limits, totalMs: Infinity } },
    { limits: { ...limits, maxResponseBytes: V4_OFFLINE_RETRIEVAL_CEILINGS.maxResponseBytes + 1 } },
    ...["https://export.arxiv.org/api/query", "http://arxiv.invalid/query", "https://u:p@arxiv.invalid/query", "https://arxiv.invalid/query#fragment", "https://arxiv.invalid:8443/query"]
      .map(requestUrl => ({ queries: [{ ...query(), requestUrl }] })),
  ];
  for (const extra of invalid) await assert.rejects(runBoundedRetrieval(options(send, extra)));
  await assert.rejects(runBoundedRetrieval(options(send, { mode: "live" as RunOptions["mode"] })));
  await assert.rejects(runBoundedRetrieval(options(send, { transport: undefined as unknown as V4OfflineRetrievalTransport })));
  assert.equal(calls, 0);
});

test("strict parser rejects invalid UTF-8, contradictory parser bookkeeping and all unknown schema fields", async () => {
  const badUtf8 = await runBoundedRetrieval(options(async () => new Response(Uint8Array.from([0xc3, 0x28]))));
  assert.equal(badUtf8.observations[0].status, "invalid_schema");
  assert.equal(badUtf8.observations[0].rawResponse.sha256, sha(Uint8Array.from([0xc3, 0x28])));
  const parser: V4RetrievalParser = {
    version: "deliberately-inconsistent-test-parser",
    parse: () => ({ rawHitCount: 0, invalidHitIndexes: [], totalAvailable: 0, candidates: [candidate()] }),
  };
  const inconsistent = await runBoundedRetrieval(options(async () => new Response(fixture()), { parser }));
  assert.equal(inconsistent.observations[0].status, "invalid_schema");
  const extra = await runBoundedRetrieval(options(async () => new Response(JSON.stringify({
    schemaVersion: "v4-offline-metadata-fixture-v1", hits: [], totalAvailable: 0, scientificPass: true,
  }))));
  assert.equal(extra.observations[0].status, "invalid_schema");
});

test("test port is not a durable request journal and does not hide repeat execution behind requestId", async () => {
  let calls = 0;
  const send = async () => { calls++; return new Response(fixture()); };
  const first = await runBoundedRetrieval(options(send));
  const second = await runBoundedRetrieval(options(send));
  assert.equal(calls, 2, "no unsupported persisted idempotency is claimed");
  assert.equal(first.observations[0].requestId, second.observations[0].requestId);
  assert.match(first.limitations.join(" "), /Re-running it creates another independent test/);
});

test("retrieval port has no default live fetch, filesystem persistence, old orchestrator or model dependency", async () => {
  const source = await fs.readFile(new URL("../src/v4/retrieval.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /from\s+["'][^"']*(?:orchestrator|providerAdapter|sessionStore|node:fs)/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /\.commit\s*\(/);
  assert.match(source, /\.invalid/);
});
