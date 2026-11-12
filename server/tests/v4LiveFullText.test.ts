import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { acquisitionHash, type AcquisitionDependencies } from "../src/v4/acquisitionHttp.js";
import { LIVE_FULL_TEXT_LIMITS, LEGACY_FULL_TEXT_LIMITS, assertTrustedLiveFullTextResult, retrieveLiveFullText, validateStoredLiveFullTextResult,
  type LiveFullTextInput, type LiveFullTextQuery } from "../src/v4/liveFullText.js";

const scope = "b".repeat(64);
test("large binary PDF is independent of its small extracted text; real-sized payload passes without a model call", async () => {
  const pdf = Buffer.alloc(6_560_159, 32); pdf.write("%PDF-1.7\nSYNTHETIC TEST ONLY\n");
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] }, {
    ...injected(async url => url.includes("/src/") ? new Response("no tex", { status: 404 }) : new Response(pdf, { headers: { "content-length": String(pdf.length) } })),
    pdfExtractor: { version: "synthetic-large-small-text-v1", extract: async () => [{ pageNumber: 1, text: "Entire synthetic extracted text; no science claimed." }] },
  });
  assert.equal(result.receipt.observations[0].status, "acquired"); assert.equal(result.evidenceRecords.length, 1);
  assert.equal(result.evidenceRecords[0].sourcePackage.files[0].rawBytes, pdf.length);
  assert(Buffer.byteLength(JSON.stringify(result)) < LIVE_FULL_TEXT_LIMITS.maxResultBytes);
  validateStoredLiveFullTextResult(result);
});
test("size rejection reports HTTP success AND local byte cause; old receipts remain valid", async () => {
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()], limits: { maxResponseBytes: 1024, maxTotalBytes: 2048 } },
    injected(async () => new Response("", { headers: { "content-length": "5334134" } })));
  assert.equal(result.receipt.observations[0].status, "unavailable");
  assert.match(result.receipt.observations[0].issues.join(" "), /HTTP 200.*payload_too_large_or_invalid_length.*5334134.*1024/);
  const historical = structuredClone(result); historical.receipt.limits = { ...LEGACY_FULL_TEXT_LIMITS };
  validateStoredLiveFullTextResult(historical);
});
const tex = String.raw`\documentclass{article}\begin{document}Synthetic full text: \(x^2=y\).\end{document}` + "\r\n";
const query = (id = "paper-1", arxivId = "2501.00001v1"): LiveFullTextQuery => ({ id, provider: "arxiv", query: arxivId });
const injected = (send: (url: string, init: RequestInit) => Promise<Response>): AcquisitionDependencies => ({ transport: { mode: "injected_test", send } });
const feed = (id: string) => `<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/${id}</id><title>Synthetic paper</title><summary>Abstract only, not the full text.</summary></entry></feed>`;
function tar(entries: { name: string; content: string }[]) {
  return Buffer.concat([...entries.flatMap(entry => {
    const bytes = Buffer.from(entry.content), header = Buffer.alloc(512);
    header.write(entry.name, 0, 100); header.write(bytes.length.toString(8).padStart(11, "0") + "\0", 124, 12);
    header.fill(32, 148, 156); header.write("0", 156); header.write("ustar\0", 257);
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return [header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)];
  }), Buffer.alloc(1024)]);
}

test("full-text TeX keeps original archive/member bytes, exact identity, supporting inventory and complete primary projection", async () => {
  const bibliography = "@article{synthetic,title={Not a scientific reference}}\r\n", readme = '{"compiler":"pdflatex","note":"INVENTORY_ONLY"}\r\n';
  const archive = gzipSync(tar([{ name: "00README.json", content: readme }, { name: "main.tex", content: tex },
    { name: "ref.bib", content: bibliography }, { name: "plot.eps", content: "%!PS synthetic figure, never executed" }]));
  const urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] }, injected(async (url, init) => {
    urls.push(url); assert.equal(init.method, "GET"); assert.equal(init.redirect, "manual"); return new Response(archive);
  }));
  assert.deepEqual(urls, ["https://arxiv.org/src/2501.00001v1"]);
  assert.equal(result.evidenceRecords.length, 1); assert.equal(result.receipt.observations[0].status, "acquired");
  const record = result.evidenceRecords[0], acquisition = result.receipt.observations[0].acquisitionReceipt!;
  assert.equal(acquisition.http.observations[0].rawResponse.contentBase64, archive.toString("base64"));
  assert.equal(acquisition.http.observations[0].rawResponse.sha256, acquisitionHash(archive));
  assert.equal(acquisition.archive!.members.length, 4);
  const files = record.sourcePackage.files;
  assert.deepEqual(files.map(file => [file.fileName, file.role]), [["00README.json", "supporting"], ["main.tex", "source"], ["ref.bib", "supporting"]]);
  assert.equal(files[0].text, readme); assert.equal(files[1].text, tex); assert.equal(files[2].rawSha256, acquisitionHash(bibliography));
  assert.deepEqual(record.sourcePackage.claimedIdentity, { arxivId: "2501.00001", version: "v1" });
  assert.deepEqual(JSON.parse(record.text).files, [{ fileName: "main.tex", text: tex }]); // bibliography data stays in the archived package (inventory-only), not in the reading projection
  assert.doesNotMatch(record.text, /INVENTORY_ONLY/);
  assert.equal(record.contentBase64, Buffer.from(record.text).toString("base64"));
  assert.equal(record.rawSha256, acquisitionHash(record.text)); assert.notEqual(record.rawSha256, acquisitionHash(archive));
  assert.equal(record.liveRetrievalByApplication, false); assert.equal(result.receipt.liveRetrievalPerformed, false);
  assert.equal(record.acquisition, "injected_test_not_live"); assert.equal(record.representation, "tex");
  assert.match(record.limitations.join(" "), /not scientific reading|not scientifically|not a live/);
  assertTrustedLiveFullTextResult(result); validateStoredLiveFullTextResult(structuredClone(result));
  assert.throws(() => assertTrustedLiveFullTextResult(structuredClone(result)), /fresh unmodified/);
  for (const mutate of [
    (copy: typeof result) => { copy.evidenceRecords[0].text += "invented result"; },
    (copy: typeof result) => { copy.evidenceRecords[0].sourcePackage.files[1].text = "changed"; },
    (copy: typeof result) => { copy.evidenceRecords[0].sourcePackage.claimedIdentity.version = "v2"; },
    (copy: typeof result) => { copy.evidenceRecords[0].liveRetrievalByApplication = true; },
    (copy: typeof result) => { copy.receipt.observations[0].acquisitionReceipt!.http.observations[0].rawResponse.contentBase64 = "YQ=="; },
  ]) { const changed = structuredClone(result); mutate(changed); assert.throws(() => validateStoredLiveFullTextResult(changed)); }
});

test("unversioned exact requests resolve a recorded version before source; wrong metadata never supplies a paper", async () => {
  const urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query("unpinned", "2501.00001")] }, injected(async url => {
    urls.push(url); return new Response(url.includes("api/query") ? feed("2501.00001v3") : tex);
  }));
  assert.deepEqual(urls, ["https://export.arxiv.org/api/query?id_list=2501.00001&max_results=1", "https://arxiv.org/src/2501.00001v3"]);
  assert.equal(result.evidenceRecords[0].receiptBinding.resolvedId, "2501.00001v3"); validateStoredLiveFullTextResult(result);
  assert.equal(result.evidenceRecords[0].sourceIdentity, "https://arxiv.org/abs/2501.00001", "Retain the exact contracted unversioned identity without changing the pinned acquired source URL.");
  assert.equal(result.evidenceRecords[0].sourceUrl, "https://arxiv.org/abs/2501.00001v3");
  let calls = 0;
  const mismatch = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query("bad", "2501.00001")] }, injected(async () => {
    calls++; return new Response(feed("2501.00002v3"));
  }));
  assert.equal(calls, 1); assert.equal(mismatch.evidenceRecords.length, 0); assert.equal(mismatch.receipt.observations[0].status, "unavailable");
  assert.ok(mismatch.receipt.observations[0].acquisitionReceipt!.http.observations[0].rawResponse.complete);
  validateStoredLiveFullTextResult(mismatch);
});

test("six distinct authored papers work without hardcoded identities and input is snapshotted", async () => {
  const queries = Array.from({ length: 6 }, (_, index) => query(`doc-${index}`, `2403.1234${index}v2`));
  const original = structuredClone(queries);
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries }, injected(async () => {
    queries[0].query = "2501.00009v1"; return new Response(tex);
  }));
  assert.deepEqual(result.receipt.queries, original); assert.equal(result.evidenceRecords.length, 6);
  assert.equal(result.receipt.dispatchedRequests, 6); validateStoredLiveFullTextResult(result);
});

test("one failed source preserves TeX and PDF failure bodies without losing an independent successful paper", async () => {
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query(), query("missing", "2501.00002v1")] }, injected(async url =>
    url.includes("2501.00001") ? new Response(tex) : new Response("synthetic unavailable response", { status: 404 })));
  assert.deepEqual(result.receipt.observations.map(item => item.status), ["acquired", "unavailable"]);
  assert.equal(result.receipt.dispatchedRequests, 3); assert.equal(result.evidenceRecords.length, 1);
  assert.equal(result.receipt.observations[1].acquisitionReceipt!.http.observations.length, 2);
  validateStoredLiveFullTextResult(result);
  const changed = structuredClone(result);
  changed.receipt.observations[1].acquisitionReceipt!.http.observations[0].rawResponse.sha256 = "0".repeat(64);
  assert.throws(() => validateStoredLiveFullTextResult(changed), /bytes changed/);
});

test("PDF fallback requires all-page extraction and preserves original bytes, empty pages and fidelity limitations", async () => {
  const pdf = Buffer.from("%PDF-1.7\nsynthetic bytes; test extractor only\n");
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] }, {
    ...injected(async url => url.includes("/src/") ? new Response("no tex", { status: 404 }) : new Response(pdf)),
    pdfExtractor: { version: "synthetic-all-pages-v1", extract: async (_bytes, limits, signal) => {
      assert.equal(limits.maxTextBytes, LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes); assert.ok(signal);
      return [{ pageNumber: 1, text: "Complete page 1: x squared." }, { pageNumber: 2, text: "" }, { pageNumber: 3, text: "Complete page 3." }];
    } },
  });
  const record = result.evidenceRecords[0], file = record.sourcePackage.files[0];
  assert.equal(record.representation, "pdf"); assert.equal(file.contentBase64, pdf.toString("base64"));
  assert.equal(file.extraction.pageCount, 3); assert.equal(file.extraction.pages[1].textBytes, 0);
  assert.equal(file.extraction.visualInspectionPerformed, false); assert.equal(file.extraction.equationFidelity, "not_verified");
  assert.equal(result.receipt.observations[0].acquisitionReceipt!.http.observations.length, 2);
  validateStoredLiveFullTextResult(result);
});

test("unreadable PDF does not turn raw-byte availability into a full-text claim", async () => {
  for (const pages of [null, [{ pageNumber: 1, text: "" }], [{ pageNumber: 2, text: "missing first page" }]]) {
    const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] }, {
      ...injected(async url => url.includes("/src/") ? new Response("no tex", { status: 404 }) : new Response("%PDF-1.7\nsynthetic")),
      pdfExtractor: { version: "synthetic-failed-v1", extract: async () => { if (!pages) throw new Error("Synthetic extraction failure"); return pages; } },
    });
    assert.equal(result.receipt.observations[0].status, "preparation_failed"); assert.equal(result.evidenceRecords.length, 0);
    assert.equal(result.receipt.observations[0].acquisitionReceipt!.status, "acquired"); validateStoredLiveFullTextResult(result);
  }
});

test("invalid plans and increased limits fail before any network action", async () => {
  let calls = 0;
  const invalid: unknown[] = [[], Array.from({ length: 7 }, (_, index) => query(`q${index}`, `2501.0000${index}v1`)),
    [query(), query("another", "2501.00001v2")], [query(), query()], [{ ...query(), query: "https://arxiv.org/abs/2501.00001v1" }],
    [{ ...query(), provider: "inspire" }], [{ ...query(), maxResults: 1 }], [{ ...query(), query: "arXiv:2501.00001v1" }],
    [{ ...query(), query: "https://127.0.0.1/private" }], [{ ...query(), query: 'ti:"a title"' }]];
  const deps = injected(async () => { calls++; return new Response(tex); });
  for (const queries of invalid) await assert.rejects(retrieveLiveFullText({ sourceScopeSha256: scope, queries } as LiveFullTextInput, deps));
  await assert.rejects(retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()], limits: { maxTotalBytes: LIVE_FULL_TEXT_LIMITS.maxTotalBytes + 1 } }, deps));
  await assert.rejects(retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()], limits: { maxResponseBytes: LIVE_FULL_TEXT_LIMITS.maxResponseBytes + 1 } }, deps));
  await assert.rejects(retrieveLiveFullText({ sourceScopeSha256: "wrong", queries: [query()] }, deps));
  assert.equal(calls, 0);
});

test("request and byte limits are shared across papers, including failed attempts and incomplete prefixes", async () => {
  let calls = 0;
  const limited = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query(), query("q2", "2501.00002v1")], limits: { maxRequests: 1 } },
    injected(async () => { calls++; return new Response("missing", { status: 404 }); }));
  assert.equal(calls, 1); assert.deepEqual(limited.receipt.observations.map(item => item.status), ["unavailable", "not_dispatched"]);
  assert.equal(limited.receipt.dispatchedRequests, 1); validateStoredLiveFullTextResult(limited);
  const oversize = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query(), query("q2", "2501.00002v1")],
    limits: { maxResponseBytes: 40, maxTotalBytes: 60 } }, injected(async () => new Response("x".repeat(100))));
  const raw = oversize.receipt.observations[0].acquisitionReceipt!.http.observations[0].rawResponse;
  assert.equal(raw.byteLength, 40); assert.equal(raw.complete, false); assert.equal(oversize.evidenceRecords.length, 0);
  assert.equal(oversize.receipt.responseBytesObserved, 100); assert.equal(oversize.receipt.dispatchedRequests, 1);
  assert.equal(oversize.receipt.observations[1].status, "not_dispatched"); validateStoredLiveFullTextResult(oversize);
});

test("decoded text and retained result limits never admit a shortened source", async () => {
  const oversizedText = tex + "a".repeat(LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes + 1 - Buffer.byteLength(tex));
  assert.equal(Buffer.byteLength(oversizedText), LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes + 1);
  const single = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] }, injected(async () => new Response(oversizedText)));
  assert.equal(single.receipt.observations[0].status, "preparation_failed"); assert.equal(single.evidenceRecords.length, 0);
  const body = single.receipt.observations[0].acquisitionReceipt!.http.observations[0].rawResponse;
  assert.equal(body.complete, true); assert.equal(body.sha256, acquisitionHash(oversizedText)); validateStoredLiveFullTextResult(single);
  const large = tex + "b".repeat(LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes - Buffer.byteLength(tex));
  const six = await retrieveLiveFullText({ sourceScopeSha256: scope,
    queries: Array.from({ length: LIVE_FULL_TEXT_LIMITS.maxQueries }, (_, index) => query(`q${index}`, `2501.0000${index}v1`)) }, injected(async () => new Response(large)));
  const admittedCount = Math.floor(LIVE_FULL_TEXT_LIMITS.maxTextBytes / LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes);
  assert.equal(six.evidenceRecords.length, admittedCount);
  assert.ok(six.evidenceRecords.every(record => JSON.parse(record.text).files[0].text === large));
  assert.equal(six.receipt.admittedTextBytes, LIVE_FULL_TEXT_LIMITS.maxTextBytes);
  assert.ok(Buffer.byteLength(JSON.stringify(six)) <= LIVE_FULL_TEXT_LIMITS.maxResultBytes);
  assert.equal(six.receipt.observations.length, LIVE_FULL_TEXT_LIMITS.maxQueries);
  assert.deepEqual(six.receipt.observations.slice(admittedCount).map(item => item.status), ["preparation_failed", "preparation_failed"]);
  for (const observation of six.receipt.observations) {
    const raw = observation.acquisitionReceipt!.http.observations[0].rawResponse;
    assert.equal(raw.complete, true); assert.equal(raw.sha256, acquisitionHash(large));
    assert.equal(raw.contentBase64, Buffer.from(large).toString("base64"));
  }
  validateStoredLiveFullTextResult(six);
});

test("high-escape full-text projections remain inside the complete-result cap without dropping failed raw receipts", async () => {
  const large = tex + "\\".repeat(LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes - Buffer.byteLength(tex));
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope,
    queries: Array.from({ length: LIVE_FULL_TEXT_LIMITS.maxQueries }, (_, index) => query(`q${index}`, `2501.0000${index}v1`)) }, injected(async () => new Response(large)));
  assert.ok(result.evidenceRecords.length > 0 && result.evidenceRecords.length < LIVE_FULL_TEXT_LIMITS.maxQueries);
  assert.ok(result.evidenceRecords.every(record => JSON.parse(record.text).files[0].text === large));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= LIVE_FULL_TEXT_LIMITS.maxResultBytes);
  assert.equal(result.receipt.observations.length, LIVE_FULL_TEXT_LIMITS.maxQueries);
  for (const observation of result.receipt.observations) {
    if (!observation.acquisitionReceipt) continue;
    const raw = observation.acquisitionReceipt.http.observations[0].rawResponse;
    assert.equal(raw.sha256, acquisitionHash(Buffer.from(raw.contentBase64, "base64")));
    assert.equal(raw.contentBase64, Buffer.from(large).subarray(0, raw.byteLength).toString("base64"));
    assert.equal(raw.complete, raw.byteLength === Buffer.byteLength(large));
  }
  validateStoredLiveFullTextResult(result);
});

test("large failed archive inventories retain their complete raw receipts within the result budget", async () => {
  const archive = gzipSync(tar(Array.from({ length: 400 }, (_, index) => ({ name: `${index}-` + "a".repeat(85) + ".tex", content: "" }))));
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope,
    queries: Array.from({ length: 6 }, (_, index) => query(`q${index}`, `2501.0000${index}v1`)) }, injected(async url =>
    url.includes("/src/") ? new Response(archive) : new Response("not available", { status: 404 })));
  assert.equal(result.evidenceRecords.length, 0);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= LIVE_FULL_TEXT_LIMITS.maxResultBytes);
  for (const observation of result.receipt.observations) {
    const raw = observation.acquisitionReceipt!.http.observations[0].rawResponse;
    assert.equal(raw.sha256, acquisitionHash(archive)); assert.equal(raw.contentBase64, archive.toString("base64"));
    assert.equal(observation.acquisitionReceipt!.archive!.members.length, 400);
  }
  validateStoredLiveFullTextResult(result);
});

test("cross-paper redirects cannot relabel a downloaded paper, and original failed facts remain readable", async () => {
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] }, injected(async url =>
    url.endsWith("2501.00001v1") ? new Response("redirect", { status: 302, headers: { location: "https://arxiv.org/src/2501.00002v1" } }) : new Response(tex)));
  assert.equal(result.receipt.observations[0].status, "unavailable"); assert.equal(result.evidenceRecords.length, 0);
  assert.equal(result.receipt.observations[0].acquisitionReceipt!.http.observations.length, 2);
  assert.match(result.receipt.observations[0].issues.join(" "), /redirect changed/); validateStoredLiveFullTextResult(result);
});

test("cancellation and stalled HTTP or PDF extraction use the shared deadline without discarding receipts", async t => {
  const cancelled = new AbortController(); cancelled.abort(); let calls = 0;
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] }, {
    ...injected(async () => { calls++; return new Response(tex); }), signal: cancelled.signal });
  assert.equal(calls, 0); assert.equal(result.receipt.observations[0].status, "not_dispatched"); validateStoredLiveFullTextResult(result);
  const start = performance.now();
  const stalled = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()], limits: { requestMs: 20, totalMs: 30 } },
    injected(async () => new Promise<Response>(() => {})));
  assert.ok(performance.now() - start < 1000); assert.equal(stalled.evidenceRecords.length, 0); validateStoredLiveFullTextResult(stalled);
  // Drive the short synthetic PDF deadline independently of runner scheduling.
  // The HTTP fixture spends 12 ms, leaving exactly 28 ms for extraction.
  const pdfBody = "%PDF-1.7\nsynthetic";
  let elapsedMs = 0;
  t.mock.method(performance, "now", () => elapsedMs);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const advance = (ms: number) => {
    elapsedMs += ms;
    t.mock.timers.tick(ms);
  };
  const deadlineSignal = t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Synthetic deadline reached", "TimeoutError")), ms);
    return controller.signal;
  });
  const extractions: Array<{ timeoutMs: number; before: boolean | undefined; at: boolean | undefined }> = [];
  const pdf = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()], limits: { totalMs: 40 } }, {
    ...injected(async url => {
      if (url.includes("/src/")) return new Response("no source", { status: 404 });
      advance(12);
      return new Response(pdfBody);
    }),
    pdfExtractor: { version: "synthetic-stalled-v1", extract: async (_bytes, limits, signal) => {
      advance(27);
      const before = signal?.aborted;
      advance(1);
      extractions.push({ timeoutMs: limits.pdfTimeoutMs, before, at: signal?.aborted });
      return new Promise(() => {});
    } },
  });
  assert.deepEqual(deadlineSignal.mock.calls.map(call => call.arguments), [[28]]);
  assert.deepEqual(extractions, [{ timeoutMs: 28, before: false, at: true }]);
  assert.equal(pdf.evidenceRecords.length, 0);
  const observation = pdf.receipt.observations[0];
  assert.equal(observation.status, "preparation_failed");
  assert.match(observation.issues.join(" "), /shared operation deadline/);
  const http = observation.acquisitionReceipt!.http.observations;
  assert.deepEqual(http.map(item => item.httpStatus), [404, 200]);
  assert.equal(http[1].rawResponse.complete, true);
  assert.equal(http[1].rawResponse.sha256, acquisitionHash(pdfBody));
  validateStoredLiveFullTextResult(pdf);
});
