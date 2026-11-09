import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash, type AcquisitionDependencies } from "../src/v4/acquisitionHttp.js";
import { doiMetadataUrl, parseAcquisitionDoi, parseDoiMetadataDocument, validateDoiAcquisitionProof } from "../src/v4/doiSourceIdentity.js";
import { acquireDoiSource, assertTrustedSourceAcquisitionReceipt, validateStoredSourceAcquisitionReceipt, type SourceAcquisitionReceipt } from "../src/v4/sourceAcquisition.js";
import { buildAcquiredSourcePackage, readSourcePackageSeed } from "../src/v4/sourcePackage.js";

const doi = "10.1000/test.paper-01";
const pdfUrl = "https://inspirehep.net/files/abcdef123456";
const pdf = "%PDF-1.7\nSynthetic public document bytes; injected extraction only.\n%%EOF";
const document = () => ({ key: "paper.pdf", filename: "paper.pdf", fulltext: true, hidden: false, material: "publication", url: pdfUrl });
type MetadataFixture = { hits: { total: number | { value: number; relation: string }; hits: Array<{ id: string; metadata: {
  control_number: number; titles: Array<{ title: string }>; dois: Array<{ value: string; material?: string }>;
  documents: Array<Record<string, unknown>>; _collections?: string[]; restricted?: boolean;
} }> } };
const metadata = (): MetadataFixture => ({ hits: { total: 1, hits: [{ id: "12345", metadata: { control_number: 12345,
  titles: [{ title: "Synthetic DOI acquisition fixture" }], dois: [{ value: doi }], documents: [document()] } }] } });
const injected = (send: (url: string, init: RequestInit) => Promise<Response>): AcquisitionDependencies => ({ transport: { mode: "injected_test", send } });
const successful = () => acquireDoiSource({ doi }, injected(async url => new Response(url === doiMetadataUrl(doi) ? JSON.stringify(metadata()) : pdf)));

test("DOI identifiers are bounded canonical identities, not user URLs or executable search expressions", async () => {
  assert.equal(parseAcquisitionDoi("10.1000/Test.Paper-01"), doi);
  for (const value of ["https://doi.org/10.1000/test", "doi:10.1000/test", "10.1000/test other", '10.1000/test" OR *', "10.1000/test\\other", "10.1000/test?x=1", "10.1000/test#x", "10.1000/test%20other"])
    assert.throws(() => parseAcquisitionDoi(value), /DOI identifier/);
  const url = new URL(doiMetadataUrl(doi));
  assert.equal(url.origin + url.pathname, "https://inspirehep.net/api/literature");
  assert.equal(url.searchParams.get("q"), `doi:"${doi}"`);
  assert.equal(url.searchParams.get("size"), "2");
  let calls = 0;
  await assert.rejects(acquireDoiSource({ doi: "10.1000/Test" }, injected(async () => { calls++; return new Response(); })), /canonical/);
  await assert.rejects(acquireDoiSource({ doi, limits: { maxRedirects: 99 } }, injected(async () => { calls++; return new Response(); })), /Invalid acquisition limit/);
  assert.equal(calls, 0);
});

test("an exact public DOI PDF retains raw metadata, download and trustworthy complete package bindings", async () => {
  const calls: string[] = [];
  const result = await acquireDoiSource({ doi }, injected(async (url, init) => {
    calls.push(url); assert.equal(init.redirect, "manual");
    return new Response(url === doiMetadataUrl(doi) ? JSON.stringify(metadata()) : pdf);
  }));
  assert.deepEqual(calls, [doiMetadataUrl(doi), pdfUrl]);
  assert.ok(result.sourcePackageInput);
  assert.equal(result.acquisitionReceipt.provider, "inspire");
  assert.equal(result.acquisitionReceipt.resolvedId, doi);
  assert.equal(result.acquisitionReceipt.http.dispatchedRequests, 2);
  assert.equal(result.acquisitionReceipt.http.liveRetrievalPerformed, false);
  assert.equal(result.acquisitionReceipt.http.limits.maxRedirects, 0);
  assert.equal(result.acquisitionReceipt.http.responseBytesObserved, Buffer.byteLength(JSON.stringify(metadata())) + Buffer.byteLength(pdf));
  assert.deepEqual(result.sourcePackageInput.claimedIdentity, { doi });
  validateDoiAcquisitionProof(result.acquisitionReceipt);
  validateStoredSourceAcquisitionReceipt(result.acquisitionReceipt, result.acquisitionReceipt.sourceFiles);
  assertTrustedSourceAcquisitionReceipt(result.sourcePackageInput, result.acquisitionReceipt);
  assert.throws(() => assertTrustedSourceAcquisitionReceipt(result.sourcePackageInput, structuredClone(result.acquisitionReceipt)), /fresh unmodified/);
  const seed = await buildAcquiredSourcePackage(result.sourcePackageInput, result.acquisitionReceipt, {
    pdfExtractor: { version: "injected-doi-pages-v1", extract: async () => [{ pageNumber: 1, text: "Complete first page." }, { pageNumber: 2, text: "" }] },
  });
  assert.deepEqual(readSourcePackageSeed(seed), seed);
  assert.deepEqual(seed.files[0].claimedIdentity, { doi });
  assert.equal(seed.files[0].extraction.pageCount, 2);
  assert.equal(seed.files[0].provenance.origin, "injected_test_acquisition");
});

test("metadata cannot substitute a different DOI, record, supplement or ambiguous publication", async () => {
  const fixtures: unknown[] = [];
  const wrong = metadata(); wrong.hits.hits[0].metadata.dois[0].value = "10.1000/different"; fixtures.push(wrong);
  const duplicate = metadata(); duplicate.hits.total = 2; duplicate.hits.hits.push(structuredClone(duplicate.hits.hits[0])); fixtures.push(duplicate);
  const conflicting = metadata(); conflicting.hits.hits[0].id = "67890"; fixtures.push(conflicting);
  const supplementary = metadata(); supplementary.hits.hits[0].metadata.dois[0].material = "erratum"; fixtures.push(supplementary);
  const hidden = metadata(); hidden.hits.hits[0].metadata._collections = ["HEP Hidden"]; fixtures.push(hidden);
  const restricted = metadata(); restricted.hits.hits[0].metadata.restricted = true; fixtures.push(restricted);
  const partial = metadata(); partial.hits.total = { value: 1, relation: "gte" }; fixtures.push(partial);
  for (const fixture of fixtures) {
    let calls = 0;
    const result = await acquireDoiSource({ doi }, injected(async () => { calls++; return new Response(JSON.stringify(fixture)); }));
    assert.equal(calls, 1); assert.equal(result.sourcePackageInput, null);
    assert.equal(result.acquisitionReceipt.status, "unavailable");
    assert.equal(result.acquisitionReceipt.http.observations[0].rawResponse.complete, true);
  }
});

test("only one explicitly public complete main-publication PDF is selected; unsafe or ambiguous documents fail closed", async () => {
  const changes: Record<string, unknown>[] = [
    { hidden: true }, { hidden: "false" }, { restricted: true }, { fulltext: false }, { fulltext: undefined },
    { material: "additional material" }, { material: "erratum" }, { material: "preprint" }, { material: undefined },
    { filename: "contents.txt" }, { key: undefined }, { mimetype: "text/html" },
    { url: "https://publisher.example/paper.pdf" }, { url: "https://inspirehep.net/api/files/bucket/paper.pdf" },
    { url: "https://inspirehep.net/files/abc?download=1" }, { url: "https://inspirehep.net/files/a/../abc" },
    { url: "https://user:secret@inspirehep.net/files/abc" }, { url: "https://inspirehep.net/files/%2e%2e/abc" },
  ];
  for (const change of changes) {
    const raw = metadata(); raw.hits.hits[0].metadata.documents = [{ ...document(), ...change }];
    let calls = 0;
    const result = await acquireDoiSource({ doi }, injected(async () => { calls++; return new Response(JSON.stringify(raw)); }));
    assert.equal(calls, 1, JSON.stringify(change)); assert.equal(result.sourcePackageInput, null, JSON.stringify(change));
  }
  const raw = metadata(); raw.hits.hits[0].metadata.documents.push({ ...document(), url: "https://inspirehep.net/files/second" });
  assert.throws(() => parseDoiMetadataDocument(JSON.stringify(raw), doi), /Exactly one/);
});

test("neither metadata nor PDF redirects dispatch an alternate endpoint", async () => {
  for (const redirectMetadata of [true, false]) {
    const calls: string[] = [];
    const result = await acquireDoiSource({ doi }, injected(async url => {
      calls.push(url);
      if (!redirectMetadata && url === doiMetadataUrl(doi)) return new Response(JSON.stringify(metadata()));
      return new Response("redirect retained", { status: 302, headers: { location: "https://arxiv.org/pdf/2512.01836v1" } });
    }));
    assert.deepEqual(calls, redirectMetadata ? [doiMetadataUrl(doi)] : [doiMetadataUrl(doi), pdfUrl]);
    assert.equal(result.sourcePackageInput, null);
    assert.equal(result.acquisitionReceipt.http.observations.at(-1)?.error, "redirect_budget_exhausted");
    assert.equal(Buffer.from(result.acquisitionReceipt.http.observations.at(-1)!.rawResponse.contentBase64, "base64").toString(), "redirect retained");
  }
});

test("provider rate limits, access failures and Retry-After never trigger a PDF or hidden retry", async () => {
  for (const status of [401, 403, 429, 500]) {
    let calls = 0;
    const result = await acquireDoiSource({ doi }, injected(async () => { calls++; return new Response("unavailable", { status }); }));
    assert.equal(calls, 1); assert.equal(result.sourcePackageInput, null);
    assert.equal(result.acquisitionReceipt.http.observations[0].httpStatus, status);
  }
  let calls = 0;
  const deferred = await acquireDoiSource({ doi }, injected(async () => { calls++; return new Response(JSON.stringify(metadata()), { headers: { "retry-after": "60" } }); }));
  assert.equal(calls, 1); assert.equal(deferred.sourcePackageInput, null);
  assert.match(deferred.acquisitionReceipt.issues.join(" "), /deferred/);
});

test("DOI metadata and PDF share request/byte/deadline budgets and do not admit partial bytes", async () => {
  const raw = JSON.stringify(metadata());
  for (const limits of [{ maxRequests: 1 }, { maxTotalBytes: Buffer.byteLength(raw) + 4 }, { maxResponseBytes: 10 }]) {
    let calls = 0;
    const result = await acquireDoiSource({ doi, limits }, injected(async url => { calls++; return new Response(url === doiMetadataUrl(doi) ? raw : pdf); }));
    assert.equal(result.sourcePackageInput, null);
    assert.ok(calls <= 2);
    assert.ok(result.acquisitionReceipt.http.observations.some(response => response.status === "failed"));
  }
  const timed = await acquireDoiSource({ doi, limits: { requestMs: 10, totalMs: 20 } }, injected(async () => new Promise(() => {})));
  assert.equal(timed.sourcePackageInput, null);
  assert.equal(timed.acquisitionReceipt.http.dispatchedRequests, 1);
  const abort = new AbortController(); abort.abort();
  const cancelled = await acquireDoiSource({ doi }, { ...injected(async () => { throw new Error("must not dispatch"); }), signal: abort.signal });
  assert.equal(cancelled.acquisitionReceipt.http.dispatchedRequests, 0);
  assert.equal(cancelled.sourcePackageInput, null);
});

test("the DOI route retains pinned DNS and actual PDF-header guards", async () => {
  let calls = 0;
  const dns = await acquireDoiSource({ doi }, { ...injected(async () => { calls++; return new Response(); }), resolveHost: async () => [{ address: "127.0.0.1", family: 4 }] });
  assert.equal(calls, 0); assert.equal(dns.sourcePackageInput, null);
  assert.equal(dns.acquisitionReceipt.http.observations[0].error, "non_public_dns_address");
  const html = await acquireDoiSource({ doi }, injected(async url => new Response(url === doiMetadataUrl(doi) ? JSON.stringify(metadata()) : "<html>login required</html>")));
  assert.equal(html.sourcePackageInput, null);
  assert.equal(html.acquisitionReceipt.status, "unavailable");
});

test("stored DOI proof rejects tampered raw bytes, identities, URLs, schema, policy and accounting", async () => {
  const result = await successful();
  const changes: Array<(receipt: SourceAcquisitionReceipt) => void> = [
    receipt => { receipt.requestedId = "10.1000/other"; },
    receipt => { receipt.resolvedId = "10.1000/other"; },
    receipt => { Object.assign(receipt, { provider: "arxiv" }); },
    receipt => { Object.assign(receipt, { schemaVersion: "other" }); },
    receipt => { receipt.http.observations[0].rawResponse.contentBase64 = Buffer.from("{}").toString("base64"); },
    receipt => { receipt.http.observations[1].requestUrl = "https://inspirehep.net/files/other"; },
    receipt => { receipt.http.limits.maxRedirects = 1; },
    receipt => { receipt.http.responseBytesObserved++; },
    receipt => { receipt.sourceFiles[0].rawBytes++; },
    receipt => { receipt.sourceFiles[0].originalMemberName = "other.pdf"; },
    receipt => {
      const changed = metadata(); changed.hits.hits[0].metadata.dois[0].value = "10.1000/other";
      const bytes = Buffer.from(JSON.stringify(changed)), response = receipt.http.observations[0];
      const delta = bytes.length - response.observedBytes;
      response.rawResponse = { contentBase64: bytes.toString("base64"), sha256: acquisitionHash(bytes), byteLength: bytes.length, complete: true };
      response.observedBytes = bytes.length; receipt.http.responseBytesObserved += delta;
    },
  ];
  for (const change of changes) {
    const receipt = structuredClone(result.acquisitionReceipt); change(receipt);
    assert.throws(() => validateStoredSourceAcquisitionReceipt(receipt, receipt.sourceFiles));
  }
});
