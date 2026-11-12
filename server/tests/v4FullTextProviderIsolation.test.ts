/** Synthetic provider/cache tapes only. No real HTTP, model call, research task or scientific judgment. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { arxivAcquisitionDeferred } from "../src/v4/arxivVersionResolution.js";
import { doiMetadataUrl } from "../src/v4/doiSourceIdentity.js";
import { FULL_TEXT_CACHE_SCHEMA, fullTextCacheFileName, fullTextCacheHash, writeFullTextCache,
  type FullTextCacheEntry } from "../src/v4/fullTextCache.js";
import { assertTrustedLiveFullTextResult, retrieveLiveFullText, validateFullTextCacheEntry, validateStoredLiveFullTextResult,
  type LiveFullTextResult } from "../src/v4/liveFullText.js";
import type { SourcePackageSeed } from "../src/v4/sourcePackage.js";

const scope = "b".repeat(64), originScope = "a".repeat(64);
const limitedId = "2501.00001v1", cachedId = "2501.00002v3", uncachedId = "2501.00003v1", latestId = "2501.00004";
const doi = "10.1000/provider-isolation", otherDoi = "10.1000/provider-isolation-second";
const pdfUrl = "https://inspirehep.net/files/provider-isolation-fixture";
const tex = String.raw`\documentclass{article}\begin{document}Synthetic provider isolation text only.\end{document}`;
const limitedBody = "Synthetic unresolved provider 429; no real HTTP.";
const pdf = "%PDF-1.7\nSynthetic provider-isolation bytes only.\n%%EOF";
const pdfText = "Complete injected PDF text for provider isolation; no scientific conclusion.";
const arxiv = (id: string, query: string) => ({ id, provider: "arxiv" as const, query });
const inspire = (id: string, query = doi) => ({ id, provider: "inspire" as const, query });
const sourceUrl = (id: string) => `https://arxiv.org/src/${id}`;
const limited = () => new Response(limitedBody, { status: 429, headers: { "retry-after": "600" } });
const metadata = JSON.stringify({ hits: { total: 1, hits: [{ id: "12345", metadata: { control_number: 12345,
  titles: [{ title: "Synthetic provider-isolation fixture" }], dois: [{ value: doi }],
  documents: [{ key: "paper.pdf", filename: "paper.pdf", fulltext: true, hidden: false, material: "publication", url: pdfUrl }] } }] } });

async function cacheFixture(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ap-v4-provider-isolation-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { enabled: true as const, directory };
  const result = await retrieveLiveFullText({ sourceScopeSha256: originScope, queries: [arxiv("cache-origin", cachedId)] },
    { transport: { mode: "injected_test", send: async url => { assert.equal(url, sourceUrl(cachedId)); return new Response(tex); } } });
  validateStoredLiveFullTextResult(result);
  // Deliberately construct a stored-live-shaped cache fixture from synthetic bytes, as in v4FullTextCache.test.ts.
  // This is not a fresh live acquisition capability and does not establish that any real paper was downloaded.
  const acquisitionReceipt = structuredClone(result.receipt.observations[0].acquisitionReceipt!);
  acquisitionReceipt.http.transportMode = "live"; acquisitionReceipt.http.liveRetrievalPerformed = true;
  const sourcePackage = structuredClone(result.evidenceRecords[0].sourcePackage);
  for (const file of (sourcePackage as SourcePackageSeed).files) file.provenance.origin = "program_acquisition";
  const entry: FullTextCacheEntry = { schemaVersion: FULL_TEXT_CACHE_SCHEMA, provider: "arxiv", resolvedId: cachedId,
    originalRequestedId: cachedId, cachedAt: new Date().toISOString(), originPlanSha256: result.receipt.planSha256,
    originSourceScopeSha256: originScope, acquisitionReceipt, sourcePackage, textSha256: result.evidenceRecords[0].textSha256 };
  validateFullTextCacheEntry(entry);
  assert.match(await writeFullTextCache(options, entry, validateFullTextCacheEntry), /\[cache_written\]/);
  return { options, entry, file: path.join(directory, fullTextCacheFileName(cachedId)) };
}

function validateResult(result: LiveFullTextResult, urls: string[], expectedUrls: string[], expectedBytes: number) {
  assert.deepEqual(urls, expectedUrls, "only the explicitly expected synthetic endpoints may be dispatched");
  assert.equal(result.receipt.dispatchedRequests, expectedUrls.length);
  assert.equal(result.receipt.responseBytesObserved, expectedBytes, "historical cache HTTP bytes do not consume current HTTP accounting");
  assert.equal(result.receipt.transportMode, "injected_test");
  assert.equal(result.receipt.liveRetrievalPerformed, false);
  validateStoredLiveFullTextResult(structuredClone(result));
  assertTrustedLiveFullTextResult(result);
}

function assertUnresolved429(result: LiveFullTextResult) {
  const first = result.receipt.observations[0];
  assert.equal(first.status, "unavailable");
  assert.equal(first.cacheProvenance, undefined);
  assert(first.acquisitionReceipt);
  assert.deepEqual(first.acquisitionReceipt.http.observations.map(row => row.httpStatus), [429]);
  assert.equal(Buffer.from(first.acquisitionReceipt.http.observations[0].rawResponse.contentBase64, "base64").toString(), limitedBody);
  assert.equal(arxivAcquisitionDeferred(first.acquisitionReceipt.http.observations), true);
}

test("unresolved arXiv 429 still permits an exact verified cache hit with zero additional HTTP and current-task provenance", async t => {
  const { options, entry } = await cacheFixture(t), urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope,
    queries: [arxiv("limited", limitedId), arxiv("cached", cachedId)] },
  { fullTextCache: options, transport: { mode: "injected_test", send: async url => { urls.push(url); return limited(); } } });
  validateResult(result, urls, [sourceUrl(limitedId)], Buffer.byteLength(limitedBody));
  assertUnresolved429(result);
  const cached = result.receipt.observations[1];
  assert.equal(cached.status, "acquired"); assert.equal(cached.resolvedId, cachedId);
  assert.deepEqual(cached.acquisitionReceipt, entry.acquisitionReceipt);
  assert.equal(cached.cacheProvenance!.currentHttpRequests, 0);
  assert.equal(cached.cacheProvenance!.scientificReadingReused, false);
  assert.equal(result.evidenceRecords.length, 1);
  const evidence = result.evidenceRecords[0];
  assert.equal(evidence.acquisition, "program_cached"); assert.equal(evidence.liveRetrievalByApplication, false);
  assert.equal(evidence.receiptBinding.sourceScopeSha256, scope);
  assert.equal(evidence.cacheProvenance!.originSourceScopeSha256, originScope);
  assert.equal(evidence.textSha256, entry.textSha256);
  assert.match(cached.limitations.join(" "), /\[cache_hit\]/);
});

test("arXiv 429 permits independent exact INSPIRE DOI full text while later uncached and unversioned arXiv remain deferred", async () => {
  const urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [arxiv("limited", limitedId), inspire("doi"),
    arxiv("uncached", uncachedId), arxiv("latest", latestId)] }, {
    transport: { mode: "injected_test", send: async (url, init) => {
      urls.push(url); assert.equal(init.redirect, "manual");
      if (url === sourceUrl(limitedId)) return limited();
      if (url === doiMetadataUrl(doi)) return new Response(metadata);
      if (url === pdfUrl) return new Response(pdf);
      throw new Error(`Unexpected synthetic endpoint: ${url}`);
    } },
    pdfExtractor: { version: "injected-provider-isolation-pages-v1", extract: async () => [{ pageNumber: 1, text: pdfText }, { pageNumber: 2, text: "" }] },
  });
  validateResult(result, urls, [sourceUrl(limitedId), doiMetadataUrl(doi), pdfUrl],
    Buffer.byteLength(limitedBody) + Buffer.byteLength(metadata) + Buffer.byteLength(pdf));
  assertUnresolved429(result);
  assert.equal(result.receipt.schemaVersion, "v4-live-full-text-receipt-v2");
  assert.deepEqual(result.receipt.observations.map(row => row.status), ["unavailable", "acquired", "not_dispatched", "not_dispatched"]);
  assert.equal(result.evidenceRecords.length, 1);
  const evidence = result.evidenceRecords[0];
  assert.equal(evidence.provider, "inspire"); assert.equal(evidence.sourceIdentity, `https://doi.org/${doi}`);
  assert.equal(evidence.acquisition, "injected_test_not_live"); assert.equal(evidence.cacheProvenance, undefined);
  assert.deepEqual(evidence.sourcePackage.claimedIdentity, { doi });
  assert.equal(evidence.sourcePackage.files[0].extraction.pageCount, 2);
  assert.match(evidence.text, /Complete injected PDF text/);
  for (const row of result.receipt.observations.slice(2)) {
    assert.equal(row.acquisitionReceipt, null); assert.equal(row.cacheProvenance, undefined);
    assert.match(row.issues.join(" "), /arXiv acquisition deferred/);
  }
});

test("a verified hit does not clear arXiv deferral for later missing or unversioned cache identities", async t => {
  const { options } = await cacheFixture(t), urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [arxiv("limited", limitedId), arxiv("cached", cachedId),
    arxiv("uncached", uncachedId), arxiv("latest", latestId)] },
  { fullTextCache: options, transport: { mode: "injected_test", send: async url => { urls.push(url); return limited(); } } });
  validateResult(result, urls, [sourceUrl(limitedId)], Buffer.byteLength(limitedBody));
  assertUnresolved429(result);
  assert.deepEqual(result.receipt.observations.map(row => row.status), ["unavailable", "acquired", "not_dispatched", "not_dispatched"]);
  assert.equal(result.evidenceRecords.length, 1);
  assert.match(result.receipt.observations[2].limitations.join(" "), /\[cache_miss\]/);
  assert.match(result.receipt.observations[3].limitations.join(" "), /Unversioned arXiv/);
  for (const row of result.receipt.observations.slice(2)) {
    assert.equal(row.acquisitionReceipt, null); assert.match(row.issues.join(" "), /arXiv acquisition deferred/);
  }
});

for (const corruption of ["envelope-hash", "forged-text", "ineligible-original"] as const) {
  test(`arXiv 429 plus ${corruption} cache admits no evidence and sends no alternate HTTP`, async t => {
    const { options, entry, file } = await cacheFixture(t), changed = structuredClone(entry), urls: string[] = [];
    if (corruption === "forged-text") changed.sourcePackage.files[0].text += "forged bytes";
    if (corruption === "ineligible-original") {
      changed.acquisitionReceipt.http.transportMode = "injected_test";
      changed.acquisitionReceipt.http.liveRetrievalPerformed = false;
    }
    await writeFile(file, JSON.stringify({ entry: changed, sha256: corruption === "envelope-hash" ? "0".repeat(64) : fullTextCacheHash(changed) }));
    const result = await retrieveLiveFullText({ sourceScopeSha256: scope,
      queries: [arxiv("limited", limitedId), arxiv("invalid-cache", cachedId)] },
    { fullTextCache: options, transport: { mode: "injected_test", send: async url => { urls.push(url); return limited(); } } });
    validateResult(result, urls, [sourceUrl(limitedId)], Buffer.byteLength(limitedBody));
    assertUnresolved429(result);
    assert.equal(result.evidenceRecords.length, 0);
    const row = result.receipt.observations[1];
    assert.equal(row.status, "not_dispatched"); assert.equal(row.acquisitionReceipt, null); assert.equal(row.cacheProvenance, undefined);
    assert.match(row.limitations.join(" "), /\[cache_(?:integrity_failed|ineligible)\]/);
    assert.match(row.issues.join(" "), /arXiv acquisition deferred/);
  });
}

test("INSPIRE 429 remains isolated from arXiv acquisition while another INSPIRE DOI remains deferred", async () => {
  const urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope,
    queries: [inspire("limited-doi"), arxiv("arxiv", uncachedId), inspire("other-doi", otherDoi)] },
  { transport: { mode: "injected_test", send: async url => {
    urls.push(url);
    if (url === doiMetadataUrl(doi)) return limited();
    if (url === sourceUrl(uncachedId)) return new Response(tex);
    throw new Error(`Unexpected synthetic endpoint: ${url}`);
  } } });
  validateResult(result, urls, [doiMetadataUrl(doi), sourceUrl(uncachedId)], Buffer.byteLength(limitedBody) + Buffer.byteLength(tex));
  assertUnresolved429(result);
  assert.deepEqual(result.receipt.observations.map(row => row.status), ["unavailable", "acquired", "not_dispatched"]);
  assert.equal(result.evidenceRecords.length, 1); assert.equal(result.evidenceRecords[0].provider, "arxiv");
  assert.equal(result.receipt.observations[2].acquisitionReceipt, null);
  assert.match(result.receipt.observations[2].issues.join(" "), /INSPIRE.*deferred/);
});

test("shared request exhaustion after arXiv 429 still prevents an otherwise valid cached admission", async t => {
  const { options } = await cacheFixture(t), urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope,
    queries: [arxiv("limited", limitedId), arxiv("cached", cachedId)], limits: { maxRequests: 1 } },
  { fullTextCache: options, transport: { mode: "injected_test", send: async url => { urls.push(url); return limited(); } } });
  validateResult(result, urls, [sourceUrl(limitedId)], Buffer.byteLength(limitedBody));
  assert.equal(result.evidenceRecords.length, 0);
  assert.equal(result.receipt.observations[1].status, "not_dispatched");
  assert.match(result.receipt.observations[1].issues.join(" "), /budget exhausted/);
  assert.deepEqual(result.receipt.observations[1].limitations, [], "shared budget rejection occurs before cache lookup");
});

test("pre-cancelled operation rejects even a valid exact cache entry before lookup", async t => {
  const { options } = await cacheFixture(t), urls: string[] = [];
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [arxiv("cached", cachedId)] },
  { fullTextCache: options, signal: AbortSignal.abort(), transport: { mode: "injected_test", send: async url => { urls.push(url); return new Response(tex); } } });
  validateResult(result, urls, [], 0);
  assert.equal(result.evidenceRecords.length, 0); assert.equal(result.receipt.observations[0].status, "not_dispatched");
  assert.match(result.receipt.observations[0].issues.join(" "), /cancellation/);
  assert.deepEqual(result.receipt.observations[0].limitations, []);
});

test("expired original operation deadline rejects a valid exact cache entry before lookup", async t => {
  const { options } = await cacheFixture(t), urls: string[] = [];
  let ticks = 0;
  t.mock.method(performance, "now", () => ticks++ === 0 ? 0 : 1000);
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [arxiv("cached", cachedId)], limits: { totalMs: 100 } },
  { fullTextCache: options, clock: { now: () => Date.now(), monotonicNow: () => 0, sleep: async () => { throw new Error("No synthetic backoff expected"); } },
    transport: { mode: "injected_test", send: async url => { urls.push(url); return new Response(tex); } } });
  validateResult(result, urls, [], 0);
  assert.equal(result.evidenceRecords.length, 0); assert.equal(result.receipt.observations[0].status, "not_dispatched");
  assert.match(result.receipt.observations[0].issues.join(" "), /time.*budget exhausted/);
  assert.deepEqual(result.receipt.observations[0].limitations, []);
});
