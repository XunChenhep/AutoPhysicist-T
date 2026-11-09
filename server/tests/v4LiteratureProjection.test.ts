import assert from "node:assert/strict";
import test from "node:test";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";

test("INSPIRE bounds transfer with explicit metadata projection, retaining exact queries and complete abstracts", async () => {
  const abstract = "A complete abstract with $x^2$, not shortened by the connector.";
  const body = JSON.stringify({ hits: { total: 1, hits: [{ id: "123", metadata: {
    control_number: 123, titles: [{title: "Test record"}], abstracts: [{value: abstract}, {value: "Second abstract retained in raw response."}],
    arxiv_eprints: [{value: "2512.01836"}], dois: [{value: "10.0000/example"}], publication_info: [{year: 2025}]
  }}] }});
  const query = {id: "exact-plan", provider: "inspire" as const, query: "arxiv:2512.01836", maxResults: 3};
  const urls: string[] = [];
  const result = await retrieveLiveLiterature({sourceScopeSha256: "a".repeat(64), queries: [query], limits: {maxResponseBytes: 65536}}, {
    transport: {mode: "injected_test", send: async url => { urls.push(url); return new Response(body); }}
  });
  assert.equal(urls.length, 1);
  const url = new URL(urls[0]);
  assert.equal(url.searchParams.get("q"), query.query);
  assert.equal(url.searchParams.get("size"), "3");
  assert.equal(url.searchParams.get("page"), "1");
  assert.equal(url.searchParams.get("fields"), "control_number,titles,abstracts,arxiv_eprints,dois,publication_info");
  assert.deepEqual(result.receipt.queries, [query]);
  assert.equal(result.receipt.observations[0].requestUrl, urls[0]);
  assert.equal(result.receipt.observations[0].status, "hits");
  assert.equal(result.receipt.observations[0].hits[0].abstract, abstract);
  assert.equal(result.evidenceRecords[0].text, body);
  assert.equal(result.evidenceRecords[1].text, abstract);
  assert.equal(result.receipt.http.observations[0].rawResponse.complete, true);
  assert.equal(result.receipt.http.liveRetrievalPerformed, false);
  assert.ok(result.receipt.limitations.some(value => value.includes("authors and references") && value.includes("not requested")));
});

test("projection does not bypass byte caps when INSPIRE ignores requested fields", async () => {
  const result = await retrieveLiveLiterature({sourceScopeSha256: "b".repeat(64), queries: [{id: "oversize", provider: "inspire", query: "exact query", maxResults: 1}], limits: {maxResponseBytes: 1024}}, {
    transport: {mode: "injected_test", send: async () => new Response("x".repeat(2048), {headers: {"content-length": "2048"}})}
  });
  assert.equal(result.receipt.http.dispatchedRequests, 1);
  assert.equal(result.receipt.observations[0].status, "request_failed");
  assert.equal(result.receipt.observations[0].totalAvailable, null);
  assert.deepEqual(result.evidenceRecords, []);
  assert.equal(result.receipt.http.observations[0].rawResponse.complete, false);
});
