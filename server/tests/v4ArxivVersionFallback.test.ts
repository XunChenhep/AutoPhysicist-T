import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash, type AcquisitionDependencies } from "../src/v4/acquisitionHttp.js";
import { parseArxivAbstractVersion } from "../src/v4/arxivVersionResolution.js";
import { acquireArxivSource, validateStoredSourceAcquisitionReceipt } from "../src/v4/sourceAcquisition.js";
import { buildAcquiredSourcePackage, readSourcePackageSeed } from "../src/v4/sourcePackage.js";
import { retrieveLiveFullText, validateStoredLiveFullTextResult } from "../src/v4/liveFullText.js";

const paper = "2401.00001", version = paper + "v3";
const html = (id = version) => `<!DOCTYPE html><html lang="en"><head><script>const unrelated="9999";</script><meta property="og:url" content="https://arxiv.org/abs/${id}" /><meta name="citation_arxiv_id" content="${paper}" /></head><body><a href="/abs/${paper}v99">Unrelated link cannot choose version</a></body></html>`;
const tex = String.raw`\documentclass{article}\begin{document}Synthetic fixture, no scientific evidence.\end{document}`;
const injected = (send: (url: string, init: RequestInit) => Promise<Response>): AcquisitionDependencies => ({ transport: { mode: "injected_test", send } });
const input = { sourceScopeSha256: "a".repeat(64), queries: [{ id: "one", provider: "arxiv" as const, query: paper }] };

test("official abstract metadata pins only a corroborated exact identity, not arbitrary links", () => {
  assert.equal(parseArxivAbstractVersion(html(), paper), version);
  assert.equal(parseArxivAbstractVersion(html().replace('content="2401.00001"', `content="${version}"`), paper), version);
  for (const page of [html(paper), html("2401.00002v3"), html().slice(0, -7), html().replace('</head>', '<meta property="og:url" content="https://arxiv.org/abs/2401.00001v2" /></head>'),
    html().replace('content="2401.00001"', 'content="2401.00001v2"'), html().replace('name="citation_arxiv_id"', 'name="unrelated"'),
    html().replace('<meta property="og:url"', '<meta property="og:url" property="og:url"'),
    html().replace('https://arxiv.org/abs/', 'https://example.org/abs/'),
    html().replace('<meta property="og:url" content="https://arxiv.org/abs/2401.00001v3" />', '<!-- <meta property="og:url" content="https://arxiv.org/abs/2401.00001v3" /> -->'),
    html().replace('<meta property="og:url" content="https://arxiv.org/abs/2401.00001v3" />', '<script>"<meta property="og:url" content="https://arxiv.org/abs/2401.00001v3" />"</script>')])
    assert.throws(() => parseArxivAbstractVersion(page, paper));
  assert.throws(() => parseArxivAbstractVersion(html() + " ".repeat(262144), paper), /bound/);
  assert.throws(() => parseArxivAbstractVersion(html() + html(), paper));
  for (const tag of ["title", "textarea", "template", "script"])
    assert.throws(() => parseArxivAbstractVersion(html().replace('<meta property=', `<${tag}><meta property=`).replace('</head>', `</${tag}></head>`), paper));
});

test("transient metadata failure uses one same-budget fallback, persists original failure and exact source binding", async () => {
  for (const failure of ["timeout", "503"]) {
    const urls: string[] = [];
    const dependencies = injected(async url => {
      urls.push(url);
      if (url.includes("api/query")) { if (failure === "timeout") throw new Error("ETIMEDOUT"); return new Response("temporarily unavailable", { status: 503 }); }
      return new Response(url.includes("/abs/") ? html() : tex);
    });
    const result = await retrieveLiveFullText(input, dependencies);
    assert.deepEqual(urls, [`https://export.arxiv.org/api/query?id_list=${paper}&max_results=1`, `https://arxiv.org/abs/${paper}`, `https://arxiv.org/src/${version}`]);
    assert.equal(result.receipt.observations[0].status, "acquired");
    assert.equal(result.evidenceRecords[0].receiptBinding.resolvedId, version);
    assert.equal(result.receipt.dispatchedRequests, 3);
    assert.equal(result.receipt.observations[0].acquisitionReceipt!.http.observations[0].httpStatus, failure === "503" ? 503 : null);
    validateStoredLiveFullTextResult(structuredClone(result));
    const changed = structuredClone(result), raw = changed.receipt.observations[0].acquisitionReceipt!.http.observations[1].rawResponse;
    const replacement = html("2401.00002v3");
    raw.contentBase64 = Buffer.from(replacement).toString("base64"); raw.sha256 = acquisitionHash(replacement); raw.byteLength = Buffer.byteLength(replacement);
    assert.throws(() => validateStoredLiveFullTextResult(changed), /pin/);
    const acquired = await acquireArxivSource({ arxivId: paper, representation: "tex" }, dependencies);
    assert(acquired.sourcePackageInput);
    const seed = await buildAcquiredSourcePackage(acquired.sourcePackageInput, acquired.acquisitionReceipt);
    assert.deepEqual(readSourcePackageSeed(seed), seed);
  }
});

test("429 and Retry-After suppress fallback and subsequent paper acquisition within a batch", async () => {
  // A delay consuming the whole existing operation still sends exactly once. Short/default
  // waited recovery is separately covered without weakening this no-bypass/deferred boundary.
  for (const [status, retryAfter] of [[429, "120"], [503, "120"], [503, "9".repeat(400)], [503, new Date(Date.now() + 600000).toUTCString()]] as const) {
    let calls = 0;
    const result = await retrieveLiveFullText({ ...input, queries: [...input.queries, { id: "two", provider: "arxiv", query: "2401.00002" }] }, injected(async () => {
      calls++; return new Response("wait", { status, headers: retryAfter ? { "retry-after": retryAfter } : {} });
    }));
    assert.equal(calls, 1); assert.equal(result.evidenceRecords.length, 0);
    assert.deepEqual(result.receipt.observations.map(item => item.status), ["unavailable", "not_dispatched"]);
    validateStoredLiveFullTextResult(result);
  }
  let calls = 0;
  const pinned = await acquireArxivSource({ arxivId: version }, injected(async () => { calls++; return new Response("wait", { status: 429, headers: { "retry-after": "120" } }); }));
  assert.equal(calls, 1, "No PDF fallback after TeX rate limit"); assert.equal(pinned.sourcePackageInput, null);
});

test("successful metadata carrying Retry-After cannot dispatch the source immediately", async () => {
  for (const useFallback of [false, true]) {
    let calls = 0;
    const result = await acquireArxivSource({ arxivId: paper }, injected(async () => {
      calls++;
      if (useFallback && calls === 1) return new Response("unavailable", { status: 503 });
      const body = useFallback ? html() : `<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/${version}</id><title>Synthetic</title><summary>fixture</summary></entry></feed>`;
      return new Response(body, { headers: { "retry-after": "120" } });
    }));
    assert.equal(calls, useFallback ? 2 : 1); assert.equal(result.sourcePackageInput, null);
    assert.equal(result.acquisitionReceipt.resolvedId, version);
  }
});

test("successful malformed or mismatched Atom and non-transient HTTP failures never invoke fallback", async () => {
  for (const response of [new Response('<feed>truncated'), new Response(`<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/2401.00002v1</id><title>Synthetic</title><summary>fixture</summary></entry></feed>`), new Response("missing", { status: 404 })]) {
    let calls = 0;
    const result = await acquireArxivSource({ arxivId: paper }, injected(async () => { calls++; return response; }));
    assert.equal(calls, 1); assert.equal(result.sourcePackageInput, null);
  }
});

test("historical same-URL Atom redirect followed by successful metadata still validates", async () => {
  let calls = 0;
  const result = await retrieveLiveFullText(input, injected(async url => {
    calls++;
    if (calls === 1) return new Response("redirect", { status: 302, headers: { location: url } });
    return new Response(url.includes("api/query") ? `<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/${version}</id><title>Synthetic</title><summary>fixture</summary></entry></feed>` : tex);
  }));
  assert.equal(result.receipt.observations[0].status, "acquired"); validateStoredLiveFullTextResult(result);
});

test("failed, malformed, encoding-invalid or redirected abstract fallback retains failure without full-text promotion", async () => {
  for (const fallback of [new Response("missing", { status: 404 }), new Response(html().slice(0, -7)), new Response(Uint8Array.of(255, 254)),
    new Response("redirect", { status: 302, headers: { location: "https://arxiv.org/abs/2401.00002" } })]) {
    const result = await retrieveLiveFullText(input, injected(async url => url.includes("api/query") ? new Response("unavailable", { status: 503 })
      : url.endsWith("2401.00002") ? new Response(html()) : fallback));
    assert.equal(result.evidenceRecords.length, 0); assert.equal(result.receipt.observations[0].status, "unavailable");
    validateStoredLiveFullTextResult(result);
  }
});

test("fallback cannot reset request, byte, cancellation or operation deadlines", async () => {
  for (const limits of [{ maxRequests: 1 }, { maxTotalBytes: 4, maxResponseBytes: 4 }]) {
    let calls = 0;
    const result = await acquireArxivSource({ arxivId: paper, limits }, injected(async () => { calls++; return new Response("wait", { status: 503 }); }));
    assert.equal(calls, 1); assert.equal(result.sourcePackageInput, null);
  }
  const abort = new AbortController();
  let calls = 0;
  const result = await acquireArxivSource({ arxivId: paper }, { ...injected(async () => { calls++; abort.abort(); throw new Error("cancelled"); }), signal: abort.signal });
  assert.equal(calls, 1); assert.equal(result.sourcePackageInput, null);
  // Use the exact operation deadline: a fractional real timer can fire just before
  // it and legitimately leave time for a fallback. Real stalled-transport timers
  // remain covered separately in v4Acquisition.test.ts.
  let elapsed = 0, timedCalls = 0;
  const epoch = Date.parse("2030-01-01T00:00:00.000Z");
  const timed = await acquireArxivSource({ arxivId: paper, limits: { requestMs: 20, totalMs: 20 } }, {
    ...injected(async () => { timedCalls++; elapsed = 20; throw new Error("synthetic_metadata_timeout"); }),
    clock: {
      now: () => epoch + elapsed, monotonicNow: () => elapsed,
      sleep: async () => { assert.fail("An exhausted operation cannot start a recovery wait."); },
    },
  });
  assert.equal(timed.sourcePackageInput, null); assert.equal(timed.acquisitionReceipt.http.dispatchedRequests, 1);
  assert.equal(timedCalls, 1); assert.equal(timed.acquisitionReceipt.http.observations.length, 1);
  assert.equal(Date.parse(timed.acquisitionReceipt.http.finishedAt) - Date.parse(timed.acquisitionReceipt.http.startedAt), 20);
  assert.match(timed.acquisitionReceipt.issues.join(" "), /deadline\/cancellation reached/i);
});

test("direct source intake rejects redirected paper/version/representation changes, before minting trusted input", async () => {
  for (const representation of ["tex", "pdf"] as const) {
    const endpoint = representation === "tex" ? "src" : "pdf";
    const body = representation === "tex" ? tex : "%PDF-1.7\nSynthetic bytes";
    for (const destination of [`/src/2401.00002v9`, `/${endpoint}/${paper}v2`, `/${endpoint}/${paper}`, `/abs/${version}`, `/${endpoint}/${version}?changed=1`]) {
      const acquired = await acquireArxivSource({ arxivId: paper, representation }, injected(async url => {
        if (url.includes("api/query")) return new Response("unavailable", { status: 503 });
        if (url === `https://arxiv.org/abs/${paper}`) return new Response(html());
        if (url === `https://arxiv.org/${endpoint}/${version}`) return new Response("redirect", { status: 302, headers: { location: `https://arxiv.org${destination}` } });
        return new Response(body);
      }));
      assert.equal(acquired.sourcePackageInput, null, destination); assert.match(acquired.acquisitionReceipt.issues.join(" "), /redirect changed/);
    }
    const allowed = await acquireArxivSource({ arxivId: version, representation }, injected(async url => url.startsWith("https://arxiv.org/")
      ? new Response("redirect", { status: 302, headers: { location: `https://export.arxiv.org/${endpoint}/${version}` } }) : new Response(body)));
    assert(allowed.sourcePackageInput);
    validateStoredSourceAcquisitionReceipt(allowed.acquisitionReceipt, allowed.acquisitionReceipt.sourceFiles);
    const changed = structuredClone(allowed.acquisitionReceipt);
    changed.http.observations[1].requestUrl = `https://export.arxiv.org/${endpoint}/2401.00002v9`;
    assert.throws(() => validateStoredSourceAcquisitionReceipt(changed, changed.sourceFiles), /identity/);
  }
});
