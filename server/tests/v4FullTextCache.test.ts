/** Synthetic cache tapes only. No real HTTP, live paper, research session or scientific judgment. */
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { FULL_TEXT_CACHE_SCHEMA, fullTextCacheFileName, fullTextCacheHash, readFullTextCache, writeFullTextCache, type FullTextCacheEntry } from "../src/v4/fullTextCache.js";
import { assertTrustedLiveFullTextResult, retrieveLiveFullText, validateFullTextCacheEntry, validateStoredLiveFullTextResult, type LiveFullTextResult } from "../src/v4/liveFullText.js";
import { createFullTextResourceRecords, validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { matchesVerifiedFullTextSourceIdentity } from "../src/v4/liveFullTextEvidence.js";
import { retrievalOperationalFacts, renderRetrievalOperationalFactsAppendix } from "../src/v4/retrievalOperationalFacts.js";
import { workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import type { SourcePackageSeed } from "../src/v4/sourcePackage.js";
import { fixture, engine, rehash, rec, append, type Fixture } from "./helpers/v4FullTextResourceFixture.js";

const scope = "a".repeat(64), exact = "2501.00001v3";
const query = (id = "paper-1", version = exact) => ({ id, provider: "arxiv" as const, query: version });
const sourceText = String.raw`\documentclass{article}\begin{document}Synthetic cache bytes only.\end{document}`;
async function entryFixture(): Promise<FullTextCacheEntry> {
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] },
    { transport: { mode: "injected_test", send: async () => new Response(sourceText) } });
  // Deliberate stored-live-shaped test tape, NOT a fresh live acquisition capability.
  const acquisitionReceipt = structuredClone(result.receipt.observations[0].acquisitionReceipt!);
  acquisitionReceipt.http.transportMode = "live"; acquisitionReceipt.http.liveRetrievalPerformed = true;
  const sourcePackage = structuredClone(result.evidenceRecords[0].sourcePackage);
  for (const file of (sourcePackage as SourcePackageSeed).files) file.provenance.origin = "program_acquisition";
  const entry: FullTextCacheEntry = { schemaVersion: FULL_TEXT_CACHE_SCHEMA, provider: "arxiv", resolvedId: exact, originalRequestedId: exact,
    cachedAt: new Date().toISOString(), originPlanSha256: result.receipt.planSha256, originSourceScopeSha256: scope,
    acquisitionReceipt, sourcePackage, textSha256: result.evidenceRecords[0].textSha256 };
  validateFullTextCacheEntry(entry); return entry;
}
async function temporary(t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ap-v4-cache-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { enabled: true as const, directory };
}
function replaceResourceResult(f: Fixture, result: LiveFullTextResult) {
  f.storedOutcome.retrievalResult = result; f.storedOutcome.pending.queries = result.receipt.queries;
  f.storedOutcome.contextNonAdmission.resultSha256 = acquisitionHash(JSON.stringify(result));
  f.storedOutcome.contextNonAdmission.resultBytes = Buffer.byteLength(JSON.stringify(result));
  f.blobRef.sha256 = acquisitionHash(JSON.stringify(f.storedOutcome)); f.blobRef.byteLength = Buffer.byteLength(JSON.stringify(f.storedOutcome));
  const raw = rec(rec(f.root.content.record).unadmittedRetrieval);
  raw.queries = result.receipt.queries; raw.resultSha256 = f.storedOutcome.contextNonAdmission.resultSha256;
  raw.resultBytes = f.storedOutcome.contextNonAdmission.resultBytes; raw.storedOutcomeBlob = structuredClone(f.blobRef);
  rehash(f.root);
}
function storedLiveTape(input: LiveFullTextResult): LiveFullTextResult {
  // Model the stored live branch without opening a socket. This clone deliberately has no fresh-result capability.
  const result = structuredClone(input); result.receipt.transportMode = "live";
  result.receipt.liveRetrievalPerformed = result.receipt.dispatchedRequests > 0;
  for (const observation of result.receipt.observations.filter(row => !row.cacheProvenance && row.acquisitionReceipt)) {
    const http = observation.acquisitionReceipt!.http; http.transportMode = "live"; http.liveRetrievalPerformed = http.dispatchedRequests > 0;
  }
  for (const record of result.evidenceRecords.filter(row => !row.cacheProvenance)) {
    record.acquisition = "program_observed"; record.liveRetrievalByApplication = true;
    for (const file of (record.sourcePackage as SourcePackageSeed).files) file.provenance.origin = "program_acquisition";
    record.receiptBinding.sourcePackageSha256 = acquisitionHash(JSON.stringify(record.sourcePackage));
    result.receipt.observations.find(row => row.queryId === record.receiptBinding.queryId)!.sourcePackageSha256 = record.receiptBinding.sourcePackageSha256;
    record.limitations = record.limitations.filter(item => item !== "Injected test acquisition and extraction are not a live full-text retrieval.");
  }
  validateStoredLiveFullTextResult(result); return result;
}
async function fallbackEntryFixture(): Promise<FullTextCacheEntry> {
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query("fallback", "2501.00001")] },
    { transport: { mode: "injected_test", send: async url => {
      if (url.includes("api/query")) throw new Error("Synthetic transient metadata failure; no real HTTP.");
      if (url.includes("/abs/")) return new Response(`<html><head><meta property="og:url" content="https://arxiv.org/abs/${exact}"><meta name="citation_arxiv_id" content="2501.00001"></head><body>Synthetic metadata only.</body></html>`);
      return new Response(sourceText);
    } } });
  const tape = storedLiveTape(result), source = tape.evidenceRecords[0];
  assert.equal(tape.receipt.observations[0].status, "acquired");
  return { schemaVersion: FULL_TEXT_CACHE_SCHEMA, provider: "arxiv", resolvedId: exact, originalRequestedId: "2501.00001",
    cachedAt: new Date().toISOString(), originPlanSha256: tape.receipt.planSha256, originSourceScopeSha256: scope,
    acquisitionReceipt: tape.receipt.observations[0].acquisitionReceipt!, sourcePackage: source.sourcePackage, textSha256: source.textSha256 };
}
function reaccount(entry: FullTextCacheEntry) {
  const http = entry.acquisitionReceipt.http;
  http.dispatchedRequests = http.observations.filter(row => row.dispatched).length;
  http.responseBytesObserved = http.observations.reduce((sum, row) => sum + row.observedBytes, 0);
}

test("exact cache hit keeps original hashes but current zero HTTP, a fresh task scope and no prior scientific reading", async t => {
  const options = await temporary(t), entry = await entryFixture();
  assert.match(await writeFullTextCache(options, entry, validateFullTextCacheEntry), /retained/);
  let calls = 0;
  const result = await retrieveLiveFullText({ sourceScopeSha256: "d".repeat(64), queries: [query("new-query")] },
    { fullTextCache: options, transport: { mode: "injected_test", send: async () => { calls++; throw new Error("No HTTP expected"); } } });
  assert.equal(calls, 0); assert.equal(result.receipt.dispatchedRequests, 0); assert.equal(result.receipt.responseBytesObserved, 0);
  assert.equal(result.receipt.liveRetrievalPerformed, false); assert.equal(result.evidenceRecords[0].acquisition, "program_cached");
  assert.equal(result.evidenceRecords[0].liveRetrievalByApplication, false);
  assert.equal(result.evidenceRecords[0].receiptBinding.sourceScopeSha256, "d".repeat(64));
  assert.equal(result.evidenceRecords[0].cacheProvenance!.originSourceScopeSha256, scope);
  assert.equal(result.evidenceRecords[0].cacheProvenance!.scientificReadingReused, false);
  assert.equal(result.evidenceRecords[0].textSha256, entry.textSha256);
  assert.deepEqual(result.receipt.observations[0].acquisitionReceipt, entry.acquisitionReceipt);
  assert.match(result.evidenceRecords[0].limitations.join(" "), /Current-task admission, complete reading/);
  validateStoredLiveFullTextResult(result); assertTrustedLiveFullTextResult(result);
  assert.throws(() => assertTrustedLiveFullTextResult(structuredClone(result)), /fresh unmodified/);
  for (const mutation of [
    (copy: LiveFullTextResult) => { copy.receipt.dispatchedRequests = 1; },
    (copy: LiveFullTextResult) => { copy.evidenceRecords[0].liveRetrievalByApplication = true; },
    (copy: LiveFullTextResult) => { copy.receipt.observations[0].cacheProvenance!.cacheEntrySha256 = "0".repeat(64); },
    (copy: LiveFullTextResult) => { copy.receipt.observations[0].cacheProvenance!.resolvedId = "2501.00001v2"; },
    (copy: LiveFullTextResult) => { copy.evidenceRecords[0].text += "changed"; },
  ]) { const changed = structuredClone(result); mutation(changed); assert.throws(() => validateStoredLiveFullTextResult(changed)); }
});

test("unversioned latest, different vN and an empty cache do not alias the stored version", async t => {
  const options = await temporary(t), entry = await entryFixture(); await writeFullTextCache(options, entry, validateFullTextCacheEntry);
  const urls: string[] = [];
  const deps = { fullTextCache: options, transport: { mode: "injected_test" as const, send: async (url: string) => {
    urls.push(url); return new Response(url.includes("api/query") ? `<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/2501.00001v4</id><title>Synthetic</title><summary>Not full text</summary></entry></feed>` : sourceText);
  } } };
  const latest = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query("latest", "2501.00001")] }, deps);
  assert.equal(urls.length, 2); assert.equal(latest.evidenceRecords[0].receiptBinding.resolvedId, "2501.00001v4");
  assert.equal(latest.evidenceRecords[0].cacheProvenance, undefined);
  const pinned = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query("other", "2501.00001v2")] }, deps);
  assert.equal(pinned.receipt.dispatchedRequests, 1); assert.equal(pinned.evidenceRecords[0].cacheProvenance, undefined);
  assert.match(pinned.receipt.observations[0].limitations.join(" "), /No exact-version/);
  assert.equal((await readdir(options.directory)).length, 1, "Injected results are never persisted as live cache originals.");
  validateStoredLiveFullTextResult(latest); validateStoredLiveFullTextResult(pinned);
});

test("corrupt, forged content hash and unsafe directory entries are misses with diagnostics, not successful cached evidence", async t => {
  const options = await temporary(t), entry = await entryFixture(), file = path.join(options.directory, fullTextCacheFileName(exact));
  await writeFile(file, JSON.stringify({ entry, sha256: "0".repeat(64) }));
  const corrupted = await readFullTextCache(options, exact, validateFullTextCacheEntry);
  assert.equal(corrupted.entry, null); assert.match(corrupted.diagnostic, /integrity/);
  const changed = structuredClone(entry); (changed.sourcePackage as SourcePackageSeed).files[0].text += "forged";
  await writeFile(file, JSON.stringify({ entry: changed, sha256: fullTextCacheHash(changed) }));
  assert.equal((await readFullTextCache(options, exact, validateFullTextCacheEntry)).entry, null);
  let calls = 0;
  const acquired = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] },
    { fullTextCache: options, transport: { mode: "injected_test", send: async () => { calls++; return new Response(sourceText); } } });
  assert.equal(calls, 1); assert.equal(acquired.evidenceRecords[0].cacheProvenance, undefined);
  assert.match(acquired.receipt.observations[0].limitations.join(" "), /integrity validation/);
  const linked = path.join(options.directory, "directory-link");
  await symlink(options.directory, linked, "junction");
  assert.equal((await readFullTextCache({ ...options, directory: linked }, exact, validateFullTextCacheEntry)).entry, null);
  assert.throws(() => fullTextCacheFileName("../secrets"));
});

test("cache writer refuses injected, incomplete, rate-limited and overwritten originals", async t => {
  const options = await temporary(t), entry = await entryFixture();
  for (const mutation of [
    (copy: FullTextCacheEntry) => { copy.acquisitionReceipt.http.transportMode = "injected_test"; copy.acquisitionReceipt.http.liveRetrievalPerformed = false; },
    (copy: FullTextCacheEntry) => { copy.acquisitionReceipt.http.observations[0].rawResponse.complete = false; },
    (copy: FullTextCacheEntry) => { copy.acquisitionReceipt.http.observations[0].httpStatus = 429; },
  ]) { const changed = structuredClone(entry); mutation(changed); assert.match(await writeFullTextCache(options, changed, validateFullTextCacheEntry), /^\[cache_(?:ineligible|integrity_failed)\]/); }
  assert.deepEqual(await readdir(options.directory), []);
  await writeFullTextCache(options, entry, validateFullTextCacheEntry);
  const file = path.join(options.directory, fullTextCacheFileName(exact)), before = await readFile(file);
  assert.match(await writeFullTextCache(options, entry, validateFullTextCacheEntry), /not overwritten/);
  assert.deepEqual(await readFile(file), before);
});

test("mixed cache and fresh retrieval count only current HTTP and keep prior rate limits from renewing budgets", async t => {
  const options = await temporary(t); await writeFullTextCache(options, await entryFixture(), validateFullTextCacheEntry);
  let calls = 0;
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query(), query("second", "2501.00002v1"), query("third", "2501.00003v1")], limits: { maxRequests: 1 } },
    { fullTextCache: options, transport: { mode: "injected_test", send: async () => { calls++; return new Response(sourceText); } } });
  assert.equal(calls, 1); assert.equal(result.receipt.dispatchedRequests, 1);
  assert.deepEqual(result.receipt.observations.map(row => row.status), ["acquired", "acquired", "not_dispatched"]);
  assert.deepEqual(result.evidenceRecords.map(row => row.acquisition), ["program_cached", "injected_test_not_live"]);
  validateStoredLiveFullTextResult(result);
  const stopped = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] },
    { fullTextCache: options, signal: AbortSignal.abort(), transport: { mode: "injected_test", send: async () => { throw new Error("No dispatch allowed"); } } });
  assert.equal(stopped.evidenceRecords.length, 0); validateStoredLiveFullTextResult(stopped);
});

test("cache hit must be admitted again; descriptors remain unread and facts distinguish historical from current HTTP", async t => {
  const options = await temporary(t); await writeFullTextCache(options, await entryFixture(), validateFullTextCacheEntry);
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] },
    { fullTextCache: options, transport: { mode: "injected_test", send: async () => { throw new Error("No dispatch expected"); } } });
  const f = await fixture({ count: 1, contributionStage: "evidence_synthesis" }); replaceResourceResult(f, result);
  assert.equal(validatedFullTextResources(f.session.artifacts).length, 0);
  const records = createFullTextResourceRecords(f); append(f, records.index); append(f, records.resources[0]);
  const resources = validatedFullTextResources(f.session.artifacts);
  assert.equal(resources.length, 1); assert.equal(resources[0].record.readingStatus, "available_not_read");
  assert.equal(resources[0].record.acquisition, "program_cached");
  const facts = retrievalOperationalFacts(f.session.artifacts);
  assert.equal(facts.operations[0].queries[0].cacheReuse!.currentHttpRequests, 0);
  assert.deepEqual(facts.operations[0].queries[0].httpStatuses, []);
  assert.equal(facts.operations[0].queries[0].readingStatus, "available_not_read");
  assert.match(renderRetrievalOperationalFactsAppendix(facts), /zero current HTTP requests/);
  const pending = f.storedOutcome.pending, binding = workspaceToolReceiptBinding(pending, "completed");
  const directRoot = engine("direct-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: result }, pending.stageId);
  const direct = engine("direct-source", { ...result.evidenceRecords[0], workspaceToolBinding: binding }, pending.stageId);
  const artifacts = [f.source, f.policy, directRoot, direct];
  assert.equal(matchesVerifiedFullTextSourceIdentity(exact, direct, { artifacts, readArtifactIds: [] }), false);
  assert.equal(matchesVerifiedFullTextSourceIdentity(exact, direct, { artifacts, readArtifactIds: [directRoot.id, direct.id] }), true);
  const directFacts = retrievalOperationalFacts(artifacts).operations[0].queries[0];
  assert.deepEqual(directFacts.httpStatuses, []); assert.deepEqual(directFacts.cacheReuse!.originalHttpStatuses, [200]);
});

test("a mixed stored-live batch never marks its cached paper as a new HTTP acquisition", async t => {
  const options = await temporary(t); await writeFullTextCache(options, await entryFixture(), validateFullTextCacheEntry);
  const mixed = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query(), query("paper-2", "2501.00002v1")] },
    { fullTextCache: options, transport: { mode: "injected_test", send: async () => new Response(sourceText) } });
  const tape = storedLiveTape(mixed);
  assert.equal(tape.receipt.liveRetrievalPerformed, true); assert.equal(tape.receipt.dispatchedRequests, 1);
  assert.equal(tape.evidenceRecords[0].liveRetrievalByApplication, false); assert.equal(tape.evidenceRecords[1].liveRetrievalByApplication, true);
  const f = await fixture({ count: 2, contributionStage: "evidence_synthesis" }); replaceResourceResult(f, tape);
  const records = createFullTextResourceRecords(f); append(f, records.index); records.resources.forEach(item => append(f, item));
  assert.deepEqual(validatedFullTextResources(f.session.artifacts).map(item => [item.record.acquisition, item.record.liveRetrievalByApplication]),
    [["program_cached", false], ["program_observed", true]]);
  assert.throws(() => assertTrustedLiveFullTextResult(tape), /fresh unmodified/);
});

test("an original metadata-resolved source can be reused only by its subsequently explicit exact version", async t => {
  const options = await temporary(t), f = await fixture({ count: 1 });
  const tape = storedLiveTape(f.storedOutcome.retrievalResult), original = tape.evidenceRecords[0];
  const entry: FullTextCacheEntry = { schemaVersion: FULL_TEXT_CACHE_SCHEMA, provider: "arxiv", resolvedId: exact,
    originalRequestedId: "2501.00001", cachedAt: new Date().toISOString(), originPlanSha256: tape.receipt.planSha256,
    originSourceScopeSha256: scope, acquisitionReceipt: tape.receipt.observations[0].acquisitionReceipt!,
    sourcePackage: original.sourcePackage, textSha256: original.textSha256 };
  assert.equal(entry.acquisitionReceipt.http.dispatchedRequests, 2);
  assert.match(await writeFullTextCache(options, entry, validateFullTextCacheEntry), /retained/);
  const current = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: [query()] },
    { fullTextCache: options, transport: { mode: "injected_test", send: async () => { throw new Error("No dispatch expected"); } } });
  assert.equal(current.receipt.dispatchedRequests, 0); assert.equal(current.evidenceRecords[0].receiptBinding.requestedId, exact);
  assert.equal(current.evidenceRecords[0].cacheProvenance!.originalRequestedId, "2501.00001");
  assert.equal(current.receipt.observations[0].acquisitionReceipt!.http.dispatchedRequests, 2);
  validateStoredLiveFullTextResult(current);
});

test("verified metadata fallback warms cache and an explicit vN reuses the complete original with zero current HTTP", async t => {
  const options = await temporary(t), entry = await fallbackEntryFixture();
  const original = structuredClone(entry);
  assert.deepEqual(entry.acquisitionReceipt.http.observations.map(row => [row.status, row.rawResponse.complete]),
    [["failed", false], ["ok", true], ["ok", true]]);
  validateFullTextCacheEntry(entry);
  assert.match(await writeFullTextCache(options, entry, validateFullTextCacheEntry), /^\[cache_written\]/);
  assert.deepEqual(entry, original, "Do not erase or rewrite the failed metadata request.");
  let calls = 0;
  const current = await retrieveLiveFullText({ sourceScopeSha256: "e".repeat(64), queries: [query("new-task")] },
    { fullTextCache: options, transport: { mode: "injected_test", send: async () => { calls++; throw new Error("No HTTP expected"); } } });
  assert.equal(calls, 0); assert.equal(current.receipt.dispatchedRequests, 0); assert.equal(current.receipt.responseBytesObserved, 0);
  assert.equal(current.receipt.liveRetrievalPerformed, false); assert.equal(current.evidenceRecords[0].acquisition, "program_cached");
  assert.equal(current.evidenceRecords[0].textSha256, entry.textSha256);
  assert.equal(current.evidenceRecords[0].cacheProvenance!.originalRequestedId, "2501.00001");
  assert.equal(current.evidenceRecords[0].cacheProvenance!.scientificReadingReused, false);
  assert.equal(current.evidenceRecords[0].receiptBinding.sourceScopeSha256, "e".repeat(64));
  assert.deepEqual(current.receipt.observations[0].acquisitionReceipt, entry.acquisitionReceipt);
  assert.match(current.receipt.observations[0].limitations.join(" "), /\[cache_hit\]/);
  validateStoredLiveFullTextResult(current);
});

test("metadata fallback exception rejects missing or altered proof, 429, unresolved body results and duplicate metadata failures", async t => {
  const options = await temporary(t), entry = await fallbackEntryFixture();
  for (const mutation of [
    (copy: FullTextCacheEntry) => { copy.acquisitionReceipt.http.observations.splice(1, 1); },
    (copy: FullTextCacheEntry) => {
      const row = copy.acquisitionReceipt.http.observations[1], body = Buffer.from(row.rawResponse.contentBase64, "base64").toString("utf8").replace(exact, "2501.00001v2");
      row.rawResponse = { ...row.rawResponse, contentBase64: Buffer.from(body).toString("base64"), byteLength: Buffer.byteLength(body), sha256: acquisitionHash(body) };
      row.observedBytes = Buffer.byteLength(body);
    },
    (copy: FullTextCacheEntry) => { const row = copy.acquisitionReceipt.http.observations[0]; row.status = "http_error"; row.httpStatus = 429; row.rawResponse.complete = true; },
    (copy: FullTextCacheEntry) => { const failed = structuredClone(copy.acquisitionReceipt.http.observations[0]); failed.requestUrl = `https://arxiv.org/src/${exact}`; copy.acquisitionReceipt.http.observations.splice(2, 0, failed); },
    (copy: FullTextCacheEntry) => { copy.acquisitionReceipt.http.observations.splice(1, 0, structuredClone(copy.acquisitionReceipt.http.observations[0])); },
    (copy: FullTextCacheEntry) => { const row = copy.acquisitionReceipt.http.observations[2]; row.status = "failed"; row.httpStatus = null; row.rawResponse.complete = false; },
    (copy: FullTextCacheEntry) => { (copy.sourcePackage as SourcePackageSeed).files[0].text += "damaged"; },
  ]) {
    const changed = structuredClone(entry); mutation(changed); reaccount(changed);
    assert.throws(() => validateFullTextCacheEntry(changed));
    assert.match(await writeFullTextCache(options, changed, validateFullTextCacheEntry), /^\[cache_(?:ineligible|integrity_failed)\]/);
  }
  assert.deepEqual(await readdir(options.directory), []);
});

test("cache diagnostics distinguish ineligibility, integrity failure, storage I/O failure and cancellation", async t => {
  const options = await temporary(t), entry = await entryFixture();
  const injected = structuredClone(entry); injected.acquisitionReceipt.http.transportMode = "injected_test"; injected.acquisitionReceipt.http.liveRetrievalPerformed = false;
  const ineligible = await writeFullTextCache(options, injected, validateFullTextCacheEntry);
  assert.match(ineligible, /^\[cache_ineligible\]/); assert.match(ineligible, /not a filesystem failure/);
  const damaged = structuredClone(entry); damaged.textSha256 = "0".repeat(64);
  assert.match(await writeFullTextCache(options, damaged, validateFullTextCacheEntry), /^\[cache_integrity_failed\]/);
  // An overlong single path component causes a genuine storage failure on supported filesystems,
  // without filling disks, changing permissions, or writing outside this test's private temp root.
  assert.match(await writeFullTextCache({ ...options, directory: path.join(options.directory, "x".repeat(300)) }, entry, validateFullTextCacheEntry), /^\[cache_persistence_failed\]/);
  assert.match(await writeFullTextCache(options, entry, validateFullTextCacheEntry, AbortSignal.abort()), /^\[cache_cancelled\]/);
  const cancelled = await readFullTextCache(options, exact, validateFullTextCacheEntry, AbortSignal.abort());
  assert.equal(cancelled.diagnosticCode, "cache_cancelled"); assert.equal(cancelled.entry, null);
  const missing = await readFullTextCache(options, exact, validateFullTextCacheEntry);
  assert.equal(missing.diagnosticCode, "cache_miss");
  assert.deepEqual(await readdir(options.directory), []);
});
