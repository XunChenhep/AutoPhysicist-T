/** Synthetic HTTP/time only. No network, model, research session or production writes. */
import assert from "node:assert/strict";
import test from "node:test";
import { BoundedAcquisitionClient, createArxivRateLimitRecoveryScope, validateArxivRateLimitRecoveries,
  type AcquisitionDependencies, type AcquisitionHttpReceipt } from "../src/v4/acquisitionHttp.js";
import { arxivAcquisitionDeferred, arxivMetadataUrl, canFallbackArxivMetadata } from "../src/v4/arxivVersionResolution.js";
import { acquireArxivSource, acquireDoiSource, validateStoredSourceAcquisitionReceipt } from "../src/v4/sourceAcquisition.js";
import { retrieveLiveFullText, validateStoredLiveFullTextResult } from "../src/v4/liveFullText.js";

const paper = "2501.00001", version = `${paper}v1`, sourceUrl = `https://arxiv.org/src/${version}`;
const tex = "\\documentclass{article}\n\\begin{document}Synthetic rate-limit fixture only.\\end{document}";
const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/${version}</id><title>Synthetic fixture</title><summary>Not real science.</summary></entry></feed>`;
function fixture(send: (url: string, call: number, signal: AbortSignal) => Response | Promise<Response>) {
  let elapsed = 0;
  const epoch = Date.parse("2030-01-01T00:00:00.000Z"), waits: number[] = [], urls: string[] = [];
  const clock: NonNullable<AcquisitionDependencies["clock"]> = {
    now: () => epoch + elapsed, monotonicNow: () => elapsed,
    sleep: async (ms, signal) => { signal.throwIfAborted(); waits.push(ms); elapsed += Math.ceil(ms); signal.throwIfAborted(); },
  };
  const dependencies: AcquisitionDependencies = { clock, transport: { mode: "injected_test", send: async (url, init) => {
    urls.push(url); return send(url, urls.length, init.signal as AbortSignal);
  } } };
  return { dependencies, clock, waits, urls, advance: (ms: number) => { elapsed += ms; } };
}
const limited = (header?: string) => new Response("exact original 429 response", { status: 429,
  headers: header === undefined ? {} : { "retry-after": header } });

test("arXiv metadata 429 waits once on the same endpoint, preserves both receipts and then acquires exact source", async () => {
  const f = fixture((url, call) => call === 1 ? limited("7") : new Response(url.includes("api/query") ? atom : tex));
  const result = await acquireArxivSource({ arxivId: paper }, f.dependencies);
  assert(result.sourcePackageInput); assert.equal(result.acquisitionReceipt.status, "acquired");
  assert.deepEqual(f.waits, [7000]); assert.deepEqual(f.urls, [arxivMetadataUrl(paper), arxivMetadataUrl(paper), sourceUrl]);
  const receipt = result.acquisitionReceipt, rows = receipt.http.observations;
  assert.equal(receipt.http.dispatchedRequests, 3); assert.equal(receipt.http.transportMode, "injected_test");
  assert.equal(receipt.http.liveRetrievalPerformed, false); assert.equal(rows[0].httpStatus, 429);
  assert.equal(Buffer.from(rows[0].rawResponse.contentBase64, "base64").toString(), "exact original 429 response");
  assert.equal(rows[1].rateLimitRecovery?.minimumWaitMs, 7000);
  assert.equal(receipt.http.responseBytesObserved, rows.reduce((sum, row) => sum + row.observedBytes, 0));
  assert.deepEqual([...validateArxivRateLimitRecoveries(rows)], [0]); assert.equal(arxivAcquisitionDeferred(rows), false);
  validateStoredSourceAcquisitionReceipt(structuredClone(receipt), receipt.sourceFiles);
});

test("missing/invalid/zero Retry-After use a three-second floor; HTTP dates and larger valid delays are honored", async () => {
  for (const [header, delay, waitSource] of [[undefined, 3000, "default_backoff"], ["invalid", 3000, "default_backoff"],
    ["-1", 3000, "default_backoff"], ["0", 3000, "retry_after_seconds"], ["2", 3000, "retry_after_seconds"],
    ["Tue, 01 Jan 2030 00:00:05 GMT", 5000, "retry_after_date"], ["Mon, 31 Dec 2029 23:59:59 GMT", 3000, "retry_after_date"]] as const) {
    const f = fixture((_url, call) => call === 1 ? limited(header) : new Response(tex));
    const result = await acquireArxivSource({ arxivId: version, representation: "tex" }, f.dependencies);
    assert(result.sourcePackageInput, String(header)); assert.deepEqual(f.waits, [delay]);
    assert.equal(result.acquisitionReceipt.http.observations[1].rateLimitRecovery?.waitSource, waitSource);
    validateStoredSourceAcquisitionReceipt(result.acquisitionReceipt, result.acquisitionReceipt.sourceFiles);
  }
});

test("overlong Retry-After, shared request/byte exhaustion and too little original time defer without sleeping or resending", async () => {
  for (const [header, limits] of [["120", {}], ["9".repeat(400), {}], ["Tue, 01 Jan 2030 01:00:00 GMT", {}],
    [undefined, { totalMs: 2999 }], [undefined, { maxRequests: 1 }],
    [undefined, { maxTotalBytes: Buffer.byteLength("exact original 429 response") }]] as const) {
    const f = fixture(() => limited(header));
    const result = await acquireArxivSource({ arxivId: version, limits }, f.dependencies);
    assert.equal(result.sourcePackageInput, null); assert.equal(f.urls.length, 1); assert.deepEqual(f.waits, []);
    assert.match(result.acquisitionReceipt.http.observations[0].error!, /deferred/);
    assert.equal(arxivAcquisitionDeferred(result.acquisitionReceipt.http.observations), true);
  }
});

test("one recovery allowance is shared across metadata, TeX and PDF rather than renewed for each endpoint", async () => {
  const f = fixture((url, call) => call === 1 || url === sourceUrl ? limited("0") : new Response(atom));
  const result = await acquireArxivSource({ arxivId: paper }, f.dependencies);
  assert.equal(result.sourcePackageInput, null); assert.deepEqual(f.waits, [3000]);
  assert.deepEqual(f.urls, [arxivMetadataUrl(paper), arxivMetadataUrl(paper), sourceUrl]);
  assert.match(result.acquisitionReceipt.http.observations.at(-1)!.error!, /recovery_exhausted/);
  assert.equal(arxivAcquisitionDeferred(result.acquisitionReceipt.http.observations), true);
});

test("one recovery is shared across a full-text batch; a later rate-limited paper cannot mint another wait/retry", async () => {
  const second = "2501.00002v1", third = "2501.00003v1";
  const f = fixture((url, call) => call === 1 || url.includes(second) ? limited("0") : new Response(tex));
  const result = await retrieveLiveFullText({ sourceScopeSha256: "a".repeat(64), queries: [version, second, third]
    .map((query, index) => ({ id: `synthetic-${index}`, provider: "arxiv", query })) }, f.dependencies);
  assert.deepEqual(f.waits, [3000]); assert.deepEqual(f.urls, [sourceUrl, sourceUrl, `https://arxiv.org/src/${second}`]);
  assert.deepEqual(result.receipt.observations.map(row => row.status), ["acquired", "unavailable", "not_dispatched"]);
  assert.equal(result.receipt.dispatchedRequests, 3); assert.equal(result.evidenceRecords.length, 1);
  validateStoredLiveFullTextResult(structuredClone(result));
});

test("a second 429 or failed post-wait response remains unavailable, with no fallback endpoint or third attempt", async () => {
  for (const after of [429, 503, 404]) {
    const f = fixture((_url, call) => call === 1 ? limited("0") : new Response("exact second failure", { status: after }));
    const result = await acquireArxivSource({ arxivId: paper }, f.dependencies);
    assert.equal(result.sourcePackageInput, null); assert.deepEqual(f.waits, [3000]);
    assert.deepEqual(f.urls, [arxivMetadataUrl(paper), arxivMetadataUrl(paper)]);
    assert.equal(arxivAcquisitionDeferred(result.acquisitionReceipt.http.observations), true);
    assert.equal(canFallbackArxivMetadata(result.acquisitionReceipt.http.observations[1]), false);
    assert(!result.acquisitionReceipt.issues.some(issue => issue.includes("Invalid arXiv rate-limit recovery proof")));
  }
});

test("cancellation during backoff or before dispatch retains the 429 and sends no recovery request", async () => {
  const stop = new AbortController(), f = fixture(() => limited("0")); f.dependencies.signal = stop.signal;
  f.clock.sleep = async (_ms, signal) => { stop.abort(); signal.throwIfAborted(); };
  const result = await acquireArxivSource({ arxivId: version }, f.dependencies);
  assert.equal(result.sourcePackageInput, null); assert.equal(f.urls.length, 1);
  assert.equal(result.acquisitionReceipt.http.observations[0].httpStatus, 429);
  assert.match(result.acquisitionReceipt.http.observations[0].error!, /cancelled/);
  const cancelled = fixture(() => new Response(tex)); cancelled.dependencies.signal = AbortSignal.abort();
  assert.equal((await acquireArxivSource({ arxivId: version }, cancelled.dependencies)).sourcePackageInput, null);
  assert.equal(cancelled.urls.length, 0);
});

test("waiting consumes the same operation deadline and cannot grant a fresh 120 seconds", async () => {
  const f = fixture((_url, call) => call === 1 ? limited("0") : new Response(tex));
  f.clock.sleep = async (ms, signal) => { signal.throwIfAborted(); f.advance(ms + 1000); };
  const result = await acquireArxivSource({ arxivId: version, limits: { totalMs: 3500 } }, f.dependencies);
  assert.equal(result.sourcePackageInput, null); assert.equal(f.urls.length, 1);
  assert.match(result.acquisitionReceipt.http.observations[0].error!, /deadline_exhausted/);
});

test("the real backoff timer is cancellation-responsive without waiting for the three-second floor", async () => {
  const stop = new AbortController(); let calls = 0;
  const started = performance.now();
  const timer = setTimeout(() => stop.abort(), 20);
  try {
    const result = await acquireArxivSource({ arxivId: version }, { signal: stop.signal,
      transport: { mode: "injected_test", send: async () => { calls++; return limited("0"); } } });
    assert.equal(result.sourcePackageInput, null); assert.equal(calls, 1);
    assert(performance.now() - started < 1000);
    assert.match(result.acquisitionReceipt.http.observations[0].error!, /cancelled/);
  } finally { clearTimeout(timer); }
});

test("a retry still has its original per-request deadline and remaining byte allowance", async () => {
  const stalled = fixture((_url, call) => call === 1 ? limited("0") : new Promise<Response>(() => {}));
  const start = performance.now();
  const timed = await acquireArxivSource({ arxivId: version, limits: { requestMs: 20 } }, stalled.dependencies);
  assert.equal(timed.sourcePackageInput, null); assert.equal(stalled.urls.length, 2);
  assert(performance.now() - start < 1000); assert.match(timed.acquisitionReceipt.http.observations[1].error!, /deadline_exhausted/);
  const bounded = fixture((_url, call) => call === 1 ? limited("0") : new Response(tex));
  const bytes = Buffer.byteLength("exact original 429 response") + Buffer.byteLength(tex) - 1;
  const result = await acquireArxivSource({ arxivId: version, limits: { maxTotalBytes: bytes } }, bounded.dependencies);
  assert.equal(result.sourcePackageInput, null); assert.equal(bounded.urls.length, 2);
  assert.match(result.acquisitionReceipt.http.observations[1].error!, /payload_too_large/);
  assert.equal(result.acquisitionReceipt.http.observations.reduce((sum, row) => sum + row.rawResponse.byteLength, 0), bytes);
});

test("redirect counters do not reset when the one same-endpoint recovery is consumed", async () => {
  const target = `https://export.arxiv.org/src/${version}`;
  const f = fixture((_url, call) => call === 1 || call === 3 ? new Response("redirect", { status: 302, headers: { location: target } }) : limited("0"));
  const result = await acquireArxivSource({ arxivId: version, limits: { maxRedirects: 1 } }, f.dependencies);
  assert.equal(result.sourcePackageInput, null); assert.equal(f.urls.length, 3);
  assert.deepEqual(f.waits, [3000]); assert.match(result.acquisitionReceipt.http.observations.at(-1)!.error!, /redirect_budget_exhausted/);
});

test("ordinary GET, DOI and non-acquisition endpoints gain no retry capability; scope/test-clock claims cannot be serialized", async () => {
  const plain = fixture(() => limited("0"));
  assert.equal((await new BoundedAcquisitionClient({}, plain.dependencies).get(sourceUrl)).httpStatus, 429);
  assert.equal(plain.urls.length, 1); assert.deepEqual(plain.waits, []);
  const doi = fixture(() => limited("0"));
  assert.equal((await acquireDoiSource({ doi: "10.1103/physrevd.100.026012" }, doi.dependencies)).sourcePackageInput, null);
  assert.equal(doi.urls.length, 1); assert.deepEqual(doi.waits, []);
  const denied = fixture(() => new Response(tex)), client = new BoundedAcquisitionClient({}, denied.dependencies);
  assert.equal((await client.getArxivSource("https://inspirehep.net/api/literature")).dispatched, false);
  assert.equal((await client.getArxivSource("https://export.arxiv.org/api/query?search_query=all:test")).dispatched, false);
  assert.equal(denied.urls.length, 0);
  assert.throws(() => new BoundedAcquisitionClient({}, { ...denied.dependencies, arxivRateLimitRecoveryScope: {} }), /application-created/);
  assert.throws(() => new BoundedAcquisitionClient({}, { clock: denied.clock }), /test transport/);
  assert.doesNotThrow(() => new BoundedAcquisitionClient({}, { ...denied.dependencies, arxivRateLimitRecoveryScope: createArxivRateLimitRecoveryScope() }));
});

test("stored recovery rejects changed wait, endpoint, timestamp, raw failure binding, schema or stripped proof", async () => {
  const f = fixture((_url, call) => call === 1 ? limited("0") : new Response(tex));
  const result = await acquireArxivSource({ arxivId: version }, f.dependencies); assert(result.sourcePackageInput);
  const original = structuredClone(result.acquisitionReceipt);
  const mutate: Array<(rows: AcquisitionHttpReceipt[]) => void> = [
    rows => { rows[1].rateLimitRecovery!.waitedMs = 2999; },
    rows => { rows[1].rateLimitRecovery!.minimumWaitMs = 1; },
    rows => { rows[1].rateLimitRecovery!.previousReceiptSha256 = "f".repeat(64); },
    rows => { rows[1].rateLimitRecovery!.schemaVersion = "unrecognized" as never; },
    rows => { rows[1].requestUrl = `https://arxiv.org/pdf/${version}`; },
    rows => { rows[1].startedAt = rows[0].finishedAt; },
    rows => { rows[0].headers["retry-after"] = "600"; },
    rows => { delete rows[1].rateLimitRecovery; },
  ];
  for (const change of mutate) {
    const altered = structuredClone(original); change(altered.http.observations);
    assert.throws(() => validateStoredSourceAcquisitionReceipt(altered, altered.sourceFiles), /recovery|rate limit/);
  }
  const shortened = structuredClone(original); shortened.http.limits.totalMs = 2000;
  assert.throws(() => validateStoredSourceAcquisitionReceipt(shortened, shortened.sourceFiles), /original operation deadline/);
  const fewerRequests = structuredClone(original); fewerRequests.http.limits.maxRequests = 1;
  assert.throws(() => validateStoredSourceAcquisitionReceipt(fewerRequests, fewerRequests.sourceFiles), /request allowance/);
  assert.equal(arxivAcquisitionDeferred([original.http.observations[0]]), true, "Historical 429 remains deferred even with elapsed wall time.");
  assert.deepEqual(result.acquisitionReceipt, original, "Validation never rewrites the original receipt.");
});
