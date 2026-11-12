import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildSourcePublicationContextPrompt,
  parseSourcePublicationArxivId,
  parseSourcePublicationAtom,
  parseSourcePublicationCrossref,
  parseSourcePublicationHtml,
  resolveSourcePublicationContext,
} from "../src/services/sourcePublicationContext.js";

const atom = `<feed><entry>
  <id>http://arxiv.org/abs/2601.12345v3</id><title>Example &amp; comparison</title>
  <published>2026-01-05T00:00:00Z</published><updated>2026-04-06T00:00:00Z</updated>
  <arxiv:doi>10.1234/example</arxiv:doi><arxiv:journal_ref>Example Journal 4 (2026) 123</arxiv:journal_ref>
</entry></feed>`;
const html = `<html><head>
  <meta content="Example &amp; comparison" name="citation_title">
  <meta name='citation_arxiv_id' content='2601.12345'>
  <meta name="citation_doi" content="10.1234/example">
</head><body><table><tr><td class="tablecell jref">Example Journal 4 (2026) 123</td></tr></table>
  <a href="/abs/2601.12345v1">[v1]</a><a href="/abs/2601.12345v3">[v3]</a>
  <a href="https://arxiv.org/abs/2602.54321v9">unrelated</a></body></html>`;

async function temporaryCache(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "autophysicist-source-publication-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return directory;
}

test("source publication identifiers preserve explicit versions and reject DOI suffixes or foreign hosts", () => {
  assert.deepEqual(parseSourcePublicationArxivId("arXiv:2601.12345v1"), { id: "2601.12345v1", baseId: "2601.12345", version: 1 });
  assert.deepEqual(parseSourcePublicationArxivId("https://arxiv.org/pdf/hep-th/9901001v2.pdf"), { id: "hep-th/9901001v2", baseId: "hep-th/9901001", version: 2 });
  assert.equal(parseSourcePublicationArxivId("https://doi.org/10.1234/2601.12345"), undefined);
  assert.equal(parseSourcePublicationArxivId("https://example.org/abs/2601.12345"), undefined);
  assert.equal(parseSourcePublicationArxivId("https://arxiv.org/search/2601.12345"), undefined);
  assert.equal(parseSourcePublicationArxivId("2613.12345"), undefined);
});

test("Atom metadata carries the returned version, DOI, journal, and distinct dates without full-text claims", () => {
  const result = parseSourcePublicationAtom(atom, "2601.12345");
  assert.deepEqual(result, {
    arxivId: "2601.12345", currentArxivId: "2601.12345v3", title: "Example & comparison",
    doi: "10.1234/example", doiUrl: "https://doi.org/10.1234/example", journalReference: "Example Journal 4 (2026) 123",
    submittedAt: "2026-01-05T00:00:00Z", updatedAt: "2026-04-06T00:00:00Z", abstractUrl: "https://arxiv.org/abs/2601.12345v3",
  });
  assert.equal(parseSourcePublicationAtom(atom, "2602.54321"), undefined);
});

test("official HTML fallback reads variable-order metadata and exact-record version links only", () => {
  const result = parseSourcePublicationHtml(html, "2601.12345");
  assert.equal(result?.currentArxivId, "2601.12345v3");
  assert.equal(result?.title, "Example & comparison");
  assert.equal(result?.journalReference, "Example Journal 4 (2026) 123");
  assert.equal(result?.doi, "10.1234/example");
  assert.equal(parseSourcePublicationHtml(html, "2602.54321"), undefined);
  assert.equal(parseSourcePublicationHtml("<h1>Paper title but no identity</h1>", "2601.12345"), undefined);
});

test("unknown latest version is left unknown and never inferred from publication dates", () => {
  const result = parseSourcePublicationHtml(`<meta name="citation_arxiv_id" content="2601.12345"><meta name="citation_title" content="Example"><meta name="citation_date" content="2026/03/01">`, "2601.12345");
  assert.equal(result?.currentArxivId, undefined);
  assert.equal(result?.submittedAt, "2026/03/01");
});

test("one successful lookup deduplicates source identities while preserving each fixed version", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  let calls = 0;
  const documents = [{ id: "first", sourceArxivId: "2601.12345v1" }, { id: "second", sourceArxivId: "2601.12345v2" }];
  const originalDocuments = JSON.stringify(documents);
  const records = await resolveSourcePublicationContext({ documents, cacheDirectory, fetcher: async () => { calls++; return new Response(atom); } });
  assert.equal(calls, 1);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].sourceDocuments.map((item) => item.suppliedVersion), [1, 2]);
  assert.equal(JSON.stringify(documents), originalDocuments);
  assert.equal(records[0].sourceAuthorityChanged, false);
  assert.equal(records[0].fullTextInspected, false);
  assert.match(records[0].warnings.join("\n"), /differs from an explicitly supplied/);
  const receipt = records[0].retrievals[0];
  assert.equal(await readFile(receipt.responsePath!, "utf8"), atom);
  assert.equal(receipt.responseSha256, createHash("sha256").update(atom).digest("hex"));
});

test("HTTP failure and official HTML fallback retain separate receipts and exact provider bytes", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const requests: string[] = [];
  const records = await resolveSourcePublicationContext({
    documents: [{ id: "doc", sourceArxivId: "2601.12345" }], cacheDirectory,
    fetcher: async (url) => { requests.push(String(url)); return requests.length === 1 ? new Response("provider unavailable", { status: 503 }) : new Response(html); },
  });
  assert.equal(requests.length, 2);
  assert.match(requests[0], /^https:\/\/export\.arxiv\.org\/api\/query\?/);
  assert.equal(requests[1], "https://arxiv.org/abs/2601.12345");
  assert.deepEqual(records[0].retrievals.map((item) => item.status), ["http_error", "retrieved"]);
  assert.equal(records[0].metadata?.doi, "10.1234/example");
  assert.equal(await readFile(records[0].retrievals[0].responsePath!, "utf8"), "provider unavailable");
  assert.match(records[0].warnings.join("\n"), /exact arXiv version cannot be inferred/);
});

test("verified cache costs zero new requests and binds fresh source-document identities", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  await resolveSourcePublicationContext({ documents: [{ id: "old", sourceArxivId: "2601.12345v1" }], cacheDirectory, fetcher: async () => new Response(atom) });
  let calls = 0;
  const records = await resolveSourcePublicationContext({ documents: [{ id: "new", sourceArxivId: "2601.12345v3" }], cacheDirectory, fetcher: async () => { calls++; throw new Error("must not fetch"); } });
  assert.equal(calls, 0);
  assert.equal(records[0].cacheHit, true);
  assert.equal(records[0].sourceDocuments[0].documentId, "new");
  assert.equal(records[0].sourceDocuments[0].suppliedVersion, 3);
  assert.doesNotMatch(records[0].warnings.join("\n"), /differs from an explicitly supplied/);
});

test("expired or tampered provider-byte caches are refetched", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const options = { documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory };
  const initial = await resolveSourcePublicationContext({ ...options, now: () => 1_000_000, fetcher: async () => new Response(atom) });
  await writeFile(initial[0].retrievals[0].responsePath!, "corrupted");
  let calls = 0;
  const repaired = await resolveSourcePublicationContext({ ...options, now: () => 1_000_000, fetcher: async () => { calls++; return new Response(atom); } });
  assert.equal(calls, 1);
  assert.equal(repaired[0].cacheHit, false);
  await resolveSourcePublicationContext({ ...options, now: () => 1_000_000 + 7 * 60 * 60_000, fetcher: async () => { calls++; return new Response(atom); } });
  assert.equal(calls, 2);
});

test("provider failures are bounded, non-blocking, and negative-cache failure instead of asserting unpublished", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  let calls = 0;
  const options = { documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory, fetcher: async () => { calls++; throw new Error("offline"); } };
  const records = await resolveSourcePublicationContext(options);
  assert.equal(calls, 2);
  assert.equal(records[0].metadata, undefined);
  assert.deepEqual(records[0].retrievals.map((item) => item.status), ["transport_error", "transport_error"]);
  assert.match(records[0].warnings.join("\n"), /not evidence that no published version exists/);
  const cached = await resolveSourcePublicationContext(options);
  assert.equal(calls, 2);
  assert.equal(cached[0].cacheHit, true);
});

test("an identity mismatch is a parse/identity failure, not an empty scientific result", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const records = await resolveSourcePublicationContext({ documents: [{ id: "doc", sourceArxivId: "2602.54321" }], cacheDirectory, fetcher: async () => new Response(atom) });
  assert.equal(records[0].metadata, undefined);
  assert.deepEqual(records[0].retrievals.map((item) => item.status), ["unrecognized_metadata", "unrecognized_metadata"]);
});

test("metadata payload bounds reject rather than silently truncate provider content", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const records = await resolveSourcePublicationContext({ documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory, fetcher: async () => new Response("oversize", { headers: { "content-length": String(1024 * 1024) } }) });
  assert.deepEqual(records[0].retrievals.map((item) => item.status), ["payload_too_large", "payload_too_large"]);
  assert.equal(records[0].retrievals[0].responseSha256, undefined);
});

test("request timeout is non-blocking while user cancellation propagates without further lookup", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const fetcher: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });
  const records = await resolveSourcePublicationContext({ documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory, timeoutMs: 5, fetcher });
  assert.equal(records[0].retrievals.length, 2);
  assert.ok(records[0].retrievals.every((item) => item.status === "timeout"));
  const controller = new AbortController();
  controller.abort(new Error("user stopped"));
  await assert.rejects(resolveSourcePublicationContext({ documents: [{ id: "doc", sourceArxivId: "2602.54321v1" }], cacheDirectory, signal: controller.signal, fetcher }), /user stopped/);
});

test("prompt contains exact evidence locators and honest scope but no copied full provider body", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const records = await resolveSourcePublicationContext({ documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory, fetcher: async () => new Response(atom) });
  const prompt = buildSourcePublicationContextPrompt(records);
  assert.match(prompt, /not full-text scientific authority/);
  assert.match(prompt, /"fullTextInspected":false/);
  assert.match(prompt, /2601\.12345v1/);
  assert.match(prompt, /2601\.12345v3/);
  assert.ok(prompt.includes(records[0].retrievals[0].responseSha256!));
  assert.ok(!prompt.includes("<feed>"));
});

test("non-arXiv documents introduce no network requests or guessed publication identity", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const records = await resolveSourcePublicationContext({ documents: [{ id: "doc" }, { id: "doi", sourceArxivId: "10.1234/2601.12345" }], cacheDirectory, fetcher: async () => { throw new Error("must not fetch"); } });
  assert.deepEqual(records, []);
  assert.match(buildSourcePublicationContextPrompt(records), /no explicit arXiv source identity/);
});

test("missing arXiv publication metadata triggers one bounded Crossref lookup without modifying the source record", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const partialAtom = atom.replace(/<arxiv:(doi|journal_ref)>[\s\S]*?<\/arxiv:\1>/g, "");
  const crossref = JSON.stringify({ status: "ok", "message-type": "work-list", message: { "total-results": 88, items: [
    { DOI: "10.1234/publication", title: ["Example & comparison"], "container-title": ["Example Journal"], published: { "date-parts": [[2026, 4, 6]] }, author: [{ given: "A", family: "Example" }], resource: { primary: { URL: "https://publisher.example/article" } } },
    { DOI: "10.1234/unrelated", title: ["Other work"], "container-title": ["Another Journal"] },
  ] } });
  const calls: string[] = [];
  const records = await resolveSourcePublicationContext({ documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory,
    fetcher: async (url) => { calls.push(String(url)); return new Response(calls.length === 1 ? partialAtom : crossref); } });
  assert.equal(calls.length, 2);
  assert.match(calls[1], /^https:\/\/api\.crossref\.org\/works\?query\.bibliographic=Example/);
  assert.equal(records[0].metadata?.doi, undefined);
  assert.equal(records[0].metadata?.journalReference, undefined);
  assert.equal(records[0].publicationCandidates?.length, 2);
  assert.deepEqual(records[0].publicationCandidates?.map((candidate) => candidate.identityMatch), ["exact_normalized_title", "query_result_only"]);
  assert.ok(records[0].publicationCandidates?.every((candidate) => candidate.associationConfirmed === false));
  assert.deepEqual(records[0].retrievals[1].queryScope, { query: "Example & comparison", requestedRows: 5, page: 1, returnedCount: 2, totalResults: 88, exhaustive: false });
  assert.equal(await readFile(records[0].retrievals[1].responsePath!, "utf8"), crossref);
  assert.match(buildSourcePublicationContextPrompt(records), /Exact title equality alone does not confirm paper identity/);
  assert.match(buildSourcePublicationContextPrompt(records), /10\.1234\/unrelated/);
});

test("a source DOI selects exact Crossref lookup and still does not promote metadata to full-text authority", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const partialAtom = atom.replace(/<arxiv:journal_ref>[\s\S]*?<\/arxiv:journal_ref>/, "");
  const calls: string[] = [];
  const crossref = JSON.stringify({ status: "ok", "message-type": "work", message: { DOI: "10.1234/example", title: ["Example & comparison"], "container-title": ["Example Journal"] } });
  const records = await resolveSourcePublicationContext({ documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory,
    fetcher: async (url) => { calls.push(String(url)); return new Response(calls.length === 1 ? partialAtom : crossref); } });
  assert.equal(calls[1], "https://api.crossref.org/works/10.1234%2Fexample");
  assert.equal(records[0].publicationCandidates?.[0].identityMatch, "exact_supplied_doi");
  assert.equal(records[0].fullTextInspected, false);
  assert.equal(records[0].metadata?.journalReference, undefined);
});

test("Crossref zero results, invalid envelope, and unrecognized candidate shapes remain distinct", () => {
  const metadata = parseSourcePublicationAtom(atom, "2601.12345")!;
  assert.deepEqual(parseSourcePublicationCrossref(JSON.stringify({ status: "ok", message: { "total-results": 0, items: [] } }), metadata), { candidates: [], totalResults: 0 });
  assert.equal(parseSourcePublicationCrossref(JSON.stringify({ message: { items: [] } }), metadata), undefined);
  assert.equal(parseSourcePublicationCrossref(JSON.stringify({ status: "ok", message: { items: [null] } }), metadata), undefined);
});

test("a successful source metadata record cannot cache a failed publication lookup for the long success TTL", async (t) => {
  const cacheDirectory = await temporaryCache(t);
  const partialAtom = atom.replace(/<arxiv:(doi|journal_ref)>[\s\S]*?<\/arxiv:\1>/g, "");
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return calls % 2 === 1 ? new Response(partialAtom) : new Response("unavailable", { status: 503 }); };
  const options = { documents: [{ id: "doc", sourceArxivId: "2601.12345v1" }], cacheDirectory, fetcher };
  await resolveSourcePublicationContext({ ...options, now: () => 1_000_000 });
  const retry = await resolveSourcePublicationContext({ ...options, now: () => 1_000_000 + 6 * 60_000 });
  assert.equal(calls, 4);
  assert.equal(retry[0].cacheHit, false);
});
