// The source tools (implementation plan M7 items 1-5; ported from the v5 reference
// server/tests/v5ToolSources.test.ts and rewritten for the charter): arXiv and INSPIRE search, arXiv
// acquisition TeX-first with the PDF after 404/410, extraction with representation and location, the
// shared cache keyed by the normalized request (a second identical request sends nothing; a reuse in
// another task is labelled and never registered as a retrieval), the arXiv queue and the bounded backoff
// (rate limits and missing sources come back as "not obtained", never a pause), list/read/write with the
// service records and engine files excluded, and the provenance of every file. Offline: the deny-network
// shim is loaded, every response is injected bytes, and time is virtual. M13a part C (decision D21): the round trip of the saved
// search results through the reference matching's reader locks their listing format (the last test). M13a (the coordinator's rulings
// on part D's N21 and decision D26): final/ and the manuscript PDF attempts are excluded as the service records are.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import PDFDocument from "pdfkit";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { discardTaskRuntime } from "../../src/lightweight/control.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { appendRegistryLines, readReadingRecords, READING_RECORD_PATH } from "../../src/lightweight/provenance.js";
import { parseSearchListing } from "../../src/lightweight/referenceMatch.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { SourceCache } from "../../src/lightweight/tools/cache.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { SOURCE_TOOL_DEFAULTS } from "../../src/lightweight/tools/spacing.js";
import { FINAL_DIRECTORY, LOCAL_CONCLUSIONS_INDEX, localConclusionPath } from "../../src/lightweight/localConclusionIndex.js";
import { inheritedPresentationDirectory } from "../../src/lightweight/linkedRunRecords.js";
import { readNamedTaskFile } from "../../src/lightweight/render/manuscript/figures.js";
import { manuscriptPdfDirectory } from "../../src/lightweight/render/queue.js";
import { checkToolPath, isLocalOnlyPath, LOCAL_ONLY_EXCLUDED, toolCapabilityLists } from "../../src/lightweight/toolRequests.js";
import type { ToolResult } from "../../src/lightweight/toolRounds.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { armedInjector } from "./helpers/armedInjector.js";
import { shortNameOf } from "./helpers/shortNames.js";
import { atomFeed, FIXTURE, fakePdfExtractor, inspireJson, sourceArchive, tar, toolsFixture, type Answer } from "./helpers/sourceFixtures.js";
import { newTask, readJson, tempDirectory } from "./helpers/taskFixture.js";

const task = async (t: TestContext) => (await newTask(t)).root;
const registry = (root: string) => readFileRegistry(new FileRunStore(root));
const atom = atomFeed([{ id: "2512.01836v2", title: "Synthetic source record", summary: `${FIXTURE}\nComplete first line.\nComplete second line.` }], 120);

test("an arXiv search returns titles, identifiers and abstracts (flow 1.5.0, F3: its output leaves out the request address, and a long abstract is cut where marked), saves the complete listing as a retrieved file and keeps the HTTP receipt; it is not a full-text reading", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => {
    assert.match(url, /^https:\/\/export\.arxiv\.org\/api\/query\?/);
    assert.equal(new URL(url).searchParams.get("search_query"), "all:synthetic");
    assert.equal(new URL(url).searchParams.get("max_results"), "7");
    return { body: atom };
  });
  const result = await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 7 });
  assert.equal(result.outcome, "completed", result.summary);
  assert.equal(f.transport.count, 1);
  assert.match(result.summary, /arXiv returned 1 record of 120 available.*not full text/);
  assert.match(result.output!, /Complete first line\.\nComplete second line\./);
  assert.match(result.output!, /arXiv 2512\.01836v2 · https:\/\/arxiv\.org\/abs\/2512\.01836v2/);
  const [file] = await registry(root);
  assert.deepEqual([file.origin, file.requestedBy, file.retrieval?.mode, file.operation?.tool], ["retrieved", "model", "injected_test", "search"]);
  assert.match(file.path, /^sources\/search-arxiv-[0-9a-f]{8}\/results\.md$/);
  // Flow 1.5.0 (F3; tools.searchOutput.test.ts): the saved results are the complete listing; the output is the same lines without the
  // request address and with one line stating the short listing's rule (this abstract is short, so it is whole in both).
  const saved = await fs.readFile(path.join(root, file.path), "utf8");
  assert.match(saved, /^Request: https:\/\/export\.arxiv\.org\/api\/query\?/m);
  assert.deepEqual(result.output!.split("\n").filter(line => !line.startsWith("Shown here: ")), saved.split("\n").filter(line => !line.startsWith("Request: ")));
  assert.match(result.output!, new RegExp(`^Shown here: .* are in ${file.path.replace(/\./g, "\\.")} \\(read_file reads it\\)\\.$`, "m"));
  const receipt = result.files!.find(item => item.endsWith("http.json"))!;
  const http = await readJson<{ transport: string; liveRetrievalPerformed: boolean; attempts: { httpStatus: number; bodyPath: string }[] }>(root, receipt);
  assert.deepEqual([http.transport, http.liveRetrievalPerformed, http.attempts[0].httpStatus], ["injected_test", false, 200]);
  assert.equal(await fs.readFile(path.join(root, http.attempts[0].bodyPath), "utf8"), atom, "the exact response bytes are kept");
  assert.deepEqual(await readReadingRecords(new FileRunStore(root)), [], "search results are not recorded as read");
});

test("cache: the same search a second time sends no HTTP request; in another task it is labelled as a reused saved result and never registered as a retrieval of its own", async t => {
  const first = await task(t), second = await task(t);
  const f = await toolsFixture(t, () => ({ body: atom }));
  const a = await f.run(first, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 5 });
  assert.equal(f.transport.count, 1);
  // Same task, same request (query written with other white space): no request, the saved file is named again.
  const again = await f.run(first, "search", { provider: "arxiv", query: "  all:synthetic ", maxResults: 5 });
  assert.equal(f.transport.count, 1, "0 HTTP requests the second time");
  assert.match(again.summary, new RegExp(`Reused saved result \\(obtained [^,]+, task ${path.basename(first)}, this task\\); no request was sent`));
  assert.deepEqual((await registry(first)).length, 1, "no second copy in the same task");
  // Another task: 0 HTTP, the reuse is labelled with the time and the task it was obtained in.
  const b = await f.run(second, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 5 });
  assert.equal(f.transport.count, 1, "0 HTTP requests from the other task");
  assert.match(b.summary, new RegExp(`Reused saved result \\(obtained [^,]+, task ${path.basename(first)}\\); no request was sent`));
  const [reused] = await registry(second);
  assert.deepEqual([reused.origin, reused.retrieval?.mode, reused.retrieval?.obtainedInTask], ["retrieved", "reused", path.basename(first)]);
  assert.match(reused.note ?? "", /not retrieved by this operation/);
  assert.ok(b.output!.includes(` in task ${path.basename(first)} (test transport, not a live retrieval)`), "the saved results name the task they were obtained in");
  assert.equal(b.files!.some(file => file.endsWith("http.json")), false, "no receipt: nothing was sent");
  // A different parameter is a different request.
  await f.run(second, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 6 });
  assert.equal(f.transport.count, 2);
  assert.equal(a.outcome, "completed");
});

test("M7 review: the cache key keeps apart what makes two requests different (the provider of a search; the arXiv version and the representation of an acquisition; the transport): each is sent once and then reused on its own, never answered from the other's saved result", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => (/inspirehep/.test(url) ? { body: inspireJson([{ id: "42", title: "Synthetic INSPIRE record", eprint: "2512.01836" }]) }
    : url.includes("export.arxiv.org") ? { body: atom }
    : url.includes("/pdf/") ? { body: `%PDF-1.4 synthetic ${url}` } : { body: sourceArchive(`${FIXTURE} ${url}`) }),
  { pdfExtractor: fakePdfExtractor([`${FIXTURE} page`]) });
  // Sent: completed from a response of this operation; a saved result of another request is neither used nor set aside.
  const sent = (result: ToolResult) => {
    assert.equal(result.outcome, "completed", result.summary);
    assert.doesNotMatch(result.summary, /Reused saved result|set aside/, result.summary);
  };
  const reused = (result: ToolResult) => {
    assert.equal(result.outcome, "completed", result.summary);
    assert.match(result.summary, /Reused saved result \([^)]*, this task\); no request was sent/);
    assert.doesNotMatch(result.summary, /set aside/);
  };
  // Provider: the same query and number of results at arXiv and at INSPIRE are two requests.
  sent(await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 5 }));
  const inspire = await f.run(root, "search", { provider: "inspire", query: "all:synthetic", maxResults: 5 });
  sent(inspire);
  assert.match(inspire.summary, /^INSPIRE returned 1 record/);
  assert.equal(f.transport.count, 2, "the INSPIRE search is sent, not answered from the saved arXiv response");
  reused(await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 5 }));
  reused(await f.run(root, "search", { provider: "inspire", query: "all:synthetic", maxResults: 5 }));
  assert.equal(f.transport.count, 2);
  // Version: v1 and v2 are two requests (a later version is not answered with an earlier one's source). M11a (definition 0.6.0;
  // M10b F9): an identifier without a version is first looked up (the lookup names v2 here, and is sent every time) and then answered
  // as that version, here from the saved v2.
  const ids = ["2512.01836v1", "2512.01836v2"];
  for (const id of ids) {
    const result = await f.run(root, "acquire", { url: id });
    sent(result);
    assert.ok(result.summary.startsWith(`Obtained arXiv ${id} as its TeX source from https://arxiv.org/src/${id}.`), result.summary);
  }
  for (const id of ids) reused(await f.run(root, "acquire", { url: id }));
  const unversioned = await f.run(root, "acquire", { url: "2512.01836" });
  assert.equal(unversioned.outcome, "completed", unversioned.summary);
  assert.match(unversioned.summary, /^Obtained arXiv 2512\.01836v2 as its TeX source from https:\/\/arxiv\.org\/src\/2512\.01836v2\. Reused saved result \([^)]*, this task\); no download request was sent\. arXiv's identifier lookup, sent just before the download, named v2 as the version it serves now/);
  // Representation: the PDF of a version whose TeX source is saved is requested; the TeX request is still answered with the TeX source.
  const pdf = await f.run(root, "acquire", { url: "2512.01836v2", representation: "pdf" });
  sent(pdf);
  assert.ok(pdf.summary.startsWith("Obtained arXiv 2512.01836v2 as its PDF from https://arxiv.org/pdf/2512.01836v2."), pdf.summary);
  reused(await f.run(root, "acquire", { url: "2512.01836v2", representation: "pdf" }));
  const tex = await f.run(root, "acquire", { url: "2512.01836v2" });
  reused(tex);
  assert.match(tex.summary, /^Obtained arXiv 2512\.01836v2 as its TeX source/);
  assert.deepEqual(f.transport.calls.slice(2).map(call => call.url),
    ["https://arxiv.org/src/2512.01836v1", "https://arxiv.org/src/2512.01836v2", "https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1", "https://arxiv.org/pdf/2512.01836v2"]);
  // The key itself: the order of the fields does not matter; each field, the kind and the transport (a test transport's
  // result never answers a live request) do.
  const search = { provider: "arxiv", query: "q", maxResults: 5, transport: "injected_test" };
  assert.equal(SourceCache.key("search", search), SourceCache.key("search", { transport: "injected_test", maxResults: 5, query: "q", provider: "arxiv" }));
  for (const changed of [{ provider: "inspire" }, { query: "Q" }, { maxResults: 6 }, { transport: "live" }])
    assert.notEqual(SourceCache.key("search", { ...search, ...changed }), SourceCache.key("search", search), JSON.stringify(changed));
  const acquire = { id: "2512.01836v2", representation: "prefer_tex", transport: "injected_test" };
  for (const changed of [{ id: "2512.01836v1" }, { id: "2512.01836" }, { representation: "pdf" }, { transport: "live" }])
    assert.notEqual(SourceCache.key("acquire", { ...acquire, ...changed }), SourceCache.key("acquire", acquire), JSON.stringify(changed));
  assert.notEqual(SourceCache.key("search", search), SourceCache.key("acquire", search), "the kind");
});

test("INSPIRE: the saved results keep a long abstract complete and the output cuts it where marked, naming the saved file and the line (flow 1.5.0, F3); both give the identities the index gives", async t => {
  const root = await task(t);
  const abstract = `${FIXTURE} complete abstract. `.repeat(2000);
  const f = await toolsFixture(t, url => {
    assert.equal(new URL(url).hostname, "inspirehep.net");
    return { body: inspireJson([{ id: "42", title: "Synthetic record", abstract, eprint: "2512.01836", doi: "10.0000/Example" }]) };
  });
  const result = await f.run(root, "search", { provider: "inspire", query: "t synthetic" });
  assert.equal(result.outcome, "completed");
  const saved = result.files!.find(file => file.endsWith("/results.md"))!;
  const text = await fs.readFile(path.join(root, saved), "utf8");
  assert.ok(text.includes(`Abstract: ${abstract.trim()}\n`), "the whole abstract in the saved results");
  assert.ok(!result.output!.includes(abstract.trim()), "not in the output");
  const line = text.split("\n").indexOf(`Abstract: ${abstract.trim()}`) + 1;
  assert.match(result.output!, new RegExp(`^Abstract: ${FIXTURE} complete abstract\\. .{1,250} \\[the abstract is cut here: [\\d,]+ more characters are in ${saved.replace(/\./g, "\\.")}, line ${line}\\]$`, "m"));
  assert.ok(Buffer.byteLength(result.output!) < 2048, `${Buffer.byteLength(result.output!)} bytes of output for ${Buffer.byteLength(text)} saved`);
  for (const listing of [text, result.output!]) assert.match(listing, /arXiv 2512\.01836 · DOI 10\.0000\/example · https:\/\/inspirehep\.net\/literature\/42/);
});

test("zero hits, an unreadable response and a missing endpoint are three different results", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => {
    const q = new URL(url).searchParams.get("q");
    return q === "empty" ? { body: inspireJson([]) } : q === "broken" ? { body: "not metadata" } : { status: 404, body: "Not found" };
  }, { cacheRoot: null });
  const zero = await f.run(root, "search", { provider: "inspire", query: "empty" });
  assert.deepEqual([zero.outcome, /returned 0 records/.test(zero.summary)], ["completed", true]);
  const broken = await f.run(root, "search", { provider: "inspire", query: "broken" });
  assert.equal(broken.outcome, "failed");
  assert.match(broken.summary, /not recorded as zero hits/);
  const missing = await f.run(root, "search", { provider: "inspire", query: "gone" });
  assert.equal(missing.outcome, "not_obtained");
  assert.match(missing.summary, /HTTP 404 after 1 attempt\. This is not evidence that the paper or result does not exist/);
  assert.equal(f.transport.count, 3, "404 is not retried");
});

test("arXiv queue: requests to arXiv are spaced three seconds apart by waiting, never refused; INSPIRE is not held by the arXiv queue", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => ({ body: /inspirehep/.test(url) ? inspireJson([]) : atomFeed([]) }), { cacheRoot: null });
  for (const query of ["a", "b", "c"]) assert.equal((await f.run(root, "search", { provider: "arxiv", query })).outcome, "completed");
  await f.run(root, "search", { provider: "inspire", query: "d" });
  assert.deepEqual(f.transport.calls.map(call => call.at), [0, 3000, 6000, 6000]);
  assert.deepEqual(f.clock.sleeps, [3000, 3000], "the only waits are the queue's");
});

test("rate limits: HTTP 429 is retried after the bounded backoff (a longer Retry-After is waited for), and a limit that persists is returned as not obtained with every response kept", async t => {
  const root = await task(t);
  let limited = 1;
  const f = await toolsFixture(t, () => (limited-- > 0 ? { status: 429, body: "slow down", headers: { "retry-after": "12" } } : { body: atom }), { cacheRoot: null });
  const recovered = await f.run(root, "search", { provider: "arxiv", query: "x" });
  assert.equal(recovered.outcome, "completed", recovered.summary);
  assert.deepEqual(f.clock.sleeps, [12_000], "Retry-After 12 s is longer than the first backoff delay (5 s)");
  const http = await readJson<{ attempts: { httpStatus: number; attempt: number }[] }>(root, recovered.files!.find(file => file.endsWith("http.json"))!);
  assert.deepEqual(http.attempts.map(item => [item.attempt, item.httpStatus]), [[1, 429], [2, 200]]);

  const always = await toolsFixture(t, () => ({ status: 429, body: "rate limited" }), { cacheRoot: null });
  const result = await always.run(root, "search", { provider: "arxiv", query: "y" });
  assert.equal(result.outcome, "not_obtained");
  assert.match(result.summary, /^Not obtained: .*HTTP 429 \(rate limited\) after 3 attempts/);
  // M9 F14 (batch other-flow): the upload hint concerns a download of a paper, not search results.
  assert.doesNotMatch(result.summary, /upload the original file/);
  assert.equal(always.transport.count, 3, "1 + 2 bounded retries");
  assert.deepEqual(always.clock.sleeps.filter(ms => ms !== 3000), [5_000, 20_000], "the backoff delays of the runtime defaults");
  const kept = await readJson<{ attempts: { bodyPath: string }[] }>(root, result.files!.find(file => file.endsWith("http.json"))!);
  assert.equal(kept.attempts.length, 3);
  for (const attempt of kept.attempts) assert.equal(await fs.readFile(path.join(root, attempt.bodyPath), "utf8"), "rate limited");
  assert.deepEqual(await registry(root).then(files => files.filter(file => file.path.includes("search-arxiv") && file.retrieval?.url?.includes("=y"))), [], "nothing registered as retrieved");

  const tooLong = await toolsFixture(t, () => ({ status: 503, body: "busy", headers: { "retry-after": "3600" } }), { cacheRoot: null });
  const waited = await tooLong.run(root, "search", { provider: "inspire", query: "z" });
  assert.equal(waited.outcome, "not_obtained");
  assert.match(waited.summary, /asked to wait 3600 s \(Retry-After\), longer than the 60 s the tools wait/);
  assert.equal(tooLong.transport.count, 1);
});

test("M7 review: the search default the request's tool list states is the one the executor sends, and the source tools' backoff defaults are the flow definition's (runtimeDefaults.sourceTools), not a second copy in code", async t => {
  const stated = /maxResults \(optional: [^)]*?(\d+) when omitted\)/.exec(toolCapabilityLists(["search"]).toolList);
  assert.ok(stated, "the tool list states the default number of search results");
  const root = await task(t);
  let sent: string | null = null;
  const f = await toolsFixture(t, url => { sent = new URL(url).searchParams.get("max_results"); return { body: atom }; }, { cacheRoot: null });
  assert.equal((await f.run(root, "search", { provider: "arxiv", query: "all:synthetic" })).outcome, "completed");
  assert.equal(sent, stated[1], "a search without maxResults sends the number the tool list states");
  const defined = LIGHTWEIGHT_FLOW.runtimeDefaults.sourceTools;
  assert.deepEqual([SOURCE_TOOL_DEFAULTS.searchResults, SOURCE_TOOL_DEFAULTS.retryDelaysMs, SOURCE_TOOL_DEFAULTS.maxRetryAfterMs], [defined.searchResults, [...defined.retryDelaysMs], defined.maxRetryAfterMs]);
  // arXiv's own spacing, which the search description states in words.
  assert.equal(SOURCE_TOOL_DEFAULTS.arxivSpacingMs, 3000);
  assert.match(toolCapabilityLists(["search"]).toolList, /Requests to arXiv are spaced three seconds apart/);
});

test("M7 review: the download budget of an operation (24 MiB of responses, 16 requests, 120 s of request time) is shared by all its attempts and by the PDF after a missing TeX source; what is used up is named, and the byte budget is the registered size limit", { timeout: 60_000 }, async t => {
  const MiB = 1024 * 1024;
  const big = Buffer.alloc(16 * MiB, 0x41);
  const keptBytes = async (root: string, result: { files?: string[] }) => {
    const http = await readJson<{ attempts: { bodyPath: string; dispatched: boolean }[] }>(root, result.files!.find(file => file.endsWith("http.json"))!);
    let total = 0;
    for (const attempt of http.attempts) total += (await fs.stat(path.join(root, attempt.bodyPath))).size;
    return { total, attempts: http.attempts.length };
  };
  // A versioned identifier (M11a, 0.6.0: one without a version sends the version lookup first, tools.m9OtherFlow.test.ts).
  // Bytes: the TeX source answers twice with a 16 MiB 503 and then 404, the PDF with 503, 503 and a 16 MiB PDF (a new client per
  // attempt kept 96 MiB of one operation and completed it).
  {
    const root = await task(t);
    const answers: Record<string, Answer[]> = { src: [{ status: 503, body: big }, { status: 503, body: big }, { status: 404, body: "missing" }],
      pdf: [{ status: 503, body: big }, { status: 503, body: big }, { body: Buffer.concat([Buffer.from("%PDF-1.4\n"), big]) }] };
    const f = await toolsFixture(t, url => answers[url.includes("/pdf/") ? "pdf" : "src"].shift()!, { cacheRoot: null, pdfExtractor: fakePdfExtractor(["page"]) });
    const result = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.equal(result.outcome, "not_obtained", result.summary);
    assert.equal(f.transport.count, 2, "the second attempt already meets the rest of the budget, and nothing more is sent");
    const kept = await keptBytes(root, result);
    assert.ok(kept.total <= 24 * MiB, `${kept.total} bytes of responses kept for one operation`);
    assert.deepEqual(result.limits, ["file-size-and-disk-protection"]);
    assert.match(result.summary, /A registered safety limit applied \(file-size-and-disk-protection\): the response exceeds the download size limit \(payload_too_large/);
  }
  // Requests (a smaller budget through the test seam): three attempts of the TeX source and one of the PDF use the four requests;
  // the PDF is not tried again, and the result says why.
  {
    const root = await task(t);
    const answers: Record<string, Answer[]> = { src: [{ status: 503, body: "busy" }, { status: 503, body: "busy" }, { status: 404, body: "missing" }], pdf: [{ status: 503, body: "busy" }, { status: 503, body: "busy" }, { status: 503, body: "busy" }] };
    const f = await toolsFixture(t, url => answers[url.includes("/pdf/") ? "pdf" : "src"].shift()!, { cacheRoot: null, acquisitionLimits: { maxRequests: 4 } });
    const result = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.equal(result.outcome, "not_obtained", result.summary);
    assert.equal(f.transport.count, 4);
    assert.match(result.summary, /arXiv 2512\.01836v1 \(PDF\): HTTP 503 \(service unavailable\) after 1 attempt; the operation's budget of 4 requests is used up\./);
    assert.match(result.summary, /the PDF was requested instead/);
    assert.equal(result.limits, undefined, "a request count is a transport bound, not a registered limit");
    // The TeX source uses all four: the PDF is not requested at all, and the result does not say it was.
    const allSrc = await toolsFixture(t, () => ({ status: 404, body: "missing" }), { cacheRoot: null, acquisitionLimits: { maxRequests: 1 } });
    const none = await allSrc.run(root, "acquire", { url: "2512.01836v1" });
    assert.equal(allSrc.transport.count, 1);
    assert.match(none.summary, /arXiv 2512\.01836v1 \(PDF\): not requested, because the operation's budget of 1 request is used up\./);
    assert.match(none.summary, /the PDF was to be requested instead/);
  }
  // Time: requests that hang until their 0.4 s timeout, with 0.6 s of request time for the operation; the waits of the backoff are not counted.
  {
    const root = await task(t);
    const f = await toolsFixture(t, () => ({ hang: true }), { cacheRoot: null, acquisitionLimits: { requestMs: 400, totalMs: 600 } });
    const result = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
    assert.equal(result.outcome, "not_obtained", result.summary);
    assert.ok(f.transport.count <= 2, `${f.transport.count} requests within 0.6 s of request time`);
    assert.match(result.summary, /the operation's budget of 1 s of request time is used up\./);
  }
});

test("a connection that fails is retried within the bound, then not obtained; a stop during the wait interrupts the operation (the engine records interrupted)", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, () => ({ throws: "Connection lost" }), { cacheRoot: null });
  const result = await f.run(root, "search", { provider: "inspire", query: "x" });
  assert.equal(result.outcome, "not_obtained");
  assert.match(result.summary, /Connection lost/);
  assert.equal(f.transport.count, 3);
  const stop = new AbortController();
  const stopping = await toolsFixture(t, () => { stop.abort(new Error("stopped by the user")); return { status: 503, body: "busy" }; }, { cacheRoot: null });
  await assert.rejects(stopping.run(root, "search", { provider: "inspire", query: "w" }, { signal: stop.signal }));
  assert.equal(stopping.transport.count, 1, "no attempt after the stop");
  const aborted = new AbortController();
  aborted.abort(new Error("stopped before"));
  const idle = await toolsFixture(t, () => ({ body: atom }), { cacheRoot: null });
  await assert.rejects(idle.run(root, "search", { provider: "arxiv", query: "v" }, { signal: aborted.signal }));
  assert.equal(idle.transport.count, 0, "an operation stopped before it starts sends nothing");
});

test("acquire: the TeX source first; the original bytes are kept, text members extracted with representation and location, an unsafe member refused; nothing counts as read", async t => {
  const root = await task(t);
  const archive = sourceArchive();
  const f = await toolsFixture(t, url => { assert.equal(url, "https://arxiv.org/src/2512.01836v2"); return { body: archive, headers: { "content-type": "application/gzip" } }; });
  const result = await f.run(root, "acquire", { url: "https://arxiv.org/abs/2512.01836v2" });
  assert.equal(result.outcome, "completed", result.summary);
  assert.match(result.summary, /Obtained arXiv 2512\.01836v2 as its TeX source from https:\/\/arxiv\.org\/src\/2512\.01836v2\. The download address names version 2\./);
  const files = await registry(root);
  const original = files.find(file => file.origin === "retrieved")!;
  assert.match(original.path, /^sources\/acquire-2512\.01836v2-[0-9a-f]{8}\/source\.tar\.gz$/);
  assert.deepEqual(await fs.readFile(path.join(root, original.path)), archive, "exact original bytes");
  assert.deepEqual([original.retrieval?.representation, original.retrieval?.url], ["TeX source", "https://arxiv.org/src/2512.01836v2"]);
  const extracted = files.filter(file => file.origin === "extracted_from_source");
  assert.deepEqual(extracted.map(file => [file.path.split("/").at(-1), file.extraction?.representation, file.extraction?.location]), [
    ["0001-main.tex", "tex_source", `archive member main.tex of ${original.path}`],
    ["0002-sections_intro.tex", "tex_source", `archive member sections/intro.tex of ${original.path}`],
  ]);
  assert.ok(extracted.every(file => file.extraction?.status === "partial" && file.extraction.fromSha256 === original.sha256));
  // M9 review: a figure is named in its own sentence, without the decoder's reason code (which says only that no reader is given for its extension).
  assert.match(result.output!, /1 archive member has the file extension of a figure \(figure\.png\), so it was not read as text; the extracted text does not include it\./);
  assert.match(result.output!, /\.\.\/\.\.\/outside\.txt: unsafe_archive_member_path/);
  assert.equal(await fs.readFile(path.join(root, extracted[0].path), "utf8"), `\\documentclass{article}\n% ${FIXTURE}\n\\begin{document}\n\\input{sections/intro}\n$E = mc^2$\n\\end{document}\n`);
  // Extraction makes text available; it is not a reading. M11a (definition 0.6.0; M10b F3): the lines of the main text the result
  // shows (from its \begin{document} line) are supplied, and recorded as such, supplied by acquire; nothing else counts as read.
  const [shown] = await readReadingRecords(new FileRunStore(root));
  assert.deepEqual([shown.path, shown.startLine, shown.endLine, shown.totalLines, shown.sha256, shown.suppliedBy], [extracted[0].path, 3, 6, 6, extracted[0].sha256, "acquire"]);
  assert.equal((await readReadingRecords(new FileRunStore(root))).length, 1);
  assert.ok(result.output!.includes(`none has been read yet, except the lines of ${extracted[0].path} shown after them.`), result.output);
  assert.ok(result.output!.includes(`Main text: ${extracted[0].path} (6 lines); lines 3-6, from its \\begin{document} line, each after its line number and "|", which are not part of the file:\n`
    + `----- begin lines 3-6 of 6 of ${extracted[0].path} (sha256 ${extracted[0].sha256.slice(0, 16)}; line numbers added) -----\n3| \\begin{document}\n4| \\input{sections/intro}\n5| $E = mc^2$\n6| \\end{document}\n----- end lines 3-6 of ${extracted[0].path} -----\n`), result.output);
  assert.match(result.summary, /Lines 3-6 of its main text sources\/acquire-2512\.01836v2-[0-9a-f]{8}\/text\/0001-main\.tex \(6 lines, from its \\begin\{document\} line\) are shown in the output; the rest is not read yet\./);
  assert.match(result.output!, /- sources\/acquire-2512\.01836v2-[0-9a-f]{8}\/text\/0002-sections_intro\.tex \(TeX source, archive member sections\/intro\.tex of [^,]+, 2 lines\)/, "each file with its line count");
  await assert.rejects(fs.access(path.join(root, "outside.txt")));
  // Reading a member afterwards records the exact lines supplied.
  const read = await f.run(root, "read_file", { path: extracted[0].path, startLine: 4, endLine: 5 });
  assert.match(read.output!, /4\| \\input\{sections\/intro\}\n5\| \$E = mc\^2\$\n/);
  const [, record] = await readReadingRecords(new FileRunStore(root));
  assert.deepEqual([record.path, record.startLine, record.endLine, record.totalLines, record.sha256], [extracted[0].path, 4, 5, 6, extracted[0].sha256]);
});

test("acquire prefers TeX and falls back to the PDF only after an explicit 404 or 410; the PDF text keeps its page markers and says it is PDF text", async t => {
  const root = await task(t);
  // The version lookup (M11a, 0.6.0) is not answered here (404), so the identifier is downloaded without a version.
  const lookup = "https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1";
  const f = await toolsFixture(t, url => (url === lookup || url.includes("/src/") ? { status: 404, body: "no source" } : { body: "%PDF-1.4 synthetic" }),
    { pdfExtractor: fakePdfExtractor([`${FIXTURE} page one`, "", "page three"]) });
  const result = await f.run(root, "acquire", { url: "2512.01836" });
  assert.equal(result.outcome, "completed", result.summary);
  assert.deepEqual(f.transport.calls.map(call => call.url), [lookup, "https://arxiv.org/src/2512.01836", "https://arxiv.org/pdf/2512.01836"]);
  assert.match(result.summary, /The TeX source is not available \(HTTP 404 from https:\/\/arxiv\.org\/src\/2512\.01836\); the PDF was requested instead/);
  assert.match(result.summary, /names no version, so the version obtained is not recorded/);
  // M11a (M10b F3): the PDF text is the main text; its first lines are shown.
  assert.match(result.summary, /Lines 1-6 of its main text sources\/acquire-2512\.01836-[0-9a-f]{8}\/text\/pdf-text\.txt \(6 lines\) are shown in the output/);
  const text = (await registry(root)).find(file => file.origin === "extracted_from_source")!;
  assert.deepEqual([text.extraction?.representation, text.extraction?.location, text.extraction?.status], ["pdf_text", `PDF pages 1-3 of ${text.extraction!.from}`, "partial"]);
  assert.match(await fs.readFile(path.join(root, text.path), "utf8"), /^----- PDF page 1 of 3 -----\nSYNTHETIC SOURCE-TOOL FIXTURE - NOT RESEARCH page one\n----- PDF page 2 of 3 -----\n\n----- PDF page 3 of 3 -----\npage three\n$/);
  assert.match(result.output!, /PDF page 2 gave no text/);
  // An explicit TeX request never falls back; an explicit 404 for both is not obtained.
  const none = await toolsFixture(t, () => ({ status: 404, body: "missing" }), { cacheRoot: null });
  const tex = await none.run(root, "acquire", { url: "2512.01836", representation: "tex" });
  assert.deepEqual([tex.outcome, none.transport.count], ["not_obtained", 2], "the version lookup and the TeX source");
  const both = await none.run(root, "acquire", { url: "2512.01836" });
  assert.equal(both.outcome, "not_obtained");
  assert.match(both.summary, /arXiv 2512\.01836 \(PDF\): HTTP 404 after 1 attempt.*The user can upload the original file to this task \(Upload Source\)/);
});

test("M7 review: only an explicit 404 or 410 of the TeX source sends the PDF request; a refusal (403), a server error (500) and a rate limit or unavailable service that persists after the backoff (429, 503) are not obtained, with only the TeX source requested", async t => {
  const root = await task(t);
  // A versioned identifier: no version lookup (M11a, 0.6.0) is sent first.
  const src = "https://arxiv.org/src/2512.01836v1";
  // 410 is the other explicit "not there": the PDF is requested instead, as after 404.
  const gone = await toolsFixture(t, url => (url.includes("/src/") ? { status: 410, body: "gone" } : { body: "%PDF-1.4 synthetic" }), { cacheRoot: null, pdfExtractor: fakePdfExtractor(["page"]) });
  const fallback = await gone.run(root, "acquire", { url: "2512.01836v1" });
  assert.equal(fallback.outcome, "completed", fallback.summary);
  assert.deepEqual(gone.transport.calls.map(call => call.url), [src, "https://arxiv.org/pdf/2512.01836v1"]);
  assert.match(fallback.summary, /The TeX source is not available \(HTTP 410 from https:\/\/arxiv\.org\/src\/2512\.01836v1\); the PDF was requested instead/);
  // Anything else: the representation does not change behind the model's back, and arXiv gets no further request.
  for (const [status, attempts] of [[403, 1], [500, 1], [429, 3], [503, 3]] as const) {
    const f = await toolsFixture(t, url => (url.includes("/src/") ? { status, body: `status ${status}` } : { body: "%PDF-1.4 must not be requested" }),
      { cacheRoot: null, pdfExtractor: fakePdfExtractor(["page"]) });
    const result = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.equal(result.outcome, "not_obtained", `${status}: ${result.summary}`);
    assert.deepEqual(f.transport.calls.map(call => call.url), Array.from({ length: attempts }, () => src), `${status}: only the TeX source is requested`);
    assert.match(result.summary, new RegExp(`^Not obtained: arXiv 2512\\.01836v1 \\(TeX source\\): HTTP ${status}\\b[^.]* after ${attempts} attempts?\\.`), `${status}: ${result.summary}`);
    assert.doesNotMatch(result.summary, /The TeX source is not available|the PDF was (?:to be )?requested instead/, `${status}`);
    assert.match(result.summary, /upload the original file to this task/);
  }
});

test("acquire: an HTML page or a redirect to another paper is kept as a receipt, not treated as the paper; a non-arXiv address sends nothing", async t => {
  const root = await task(t);
  const html = await toolsFixture(t, () => ({ body: "<html><body>Gateway access denied</body></html>" }), { cacheRoot: null });
  const page = await html.run(root, "acquire", { url: "2512.01836v1" });
  assert.equal(page.outcome, "not_obtained");
  assert.match(page.summary, /not a TeX source, a source archive or a PDF.*not treated as paper text/);
  assert.equal((await registry(root)).length, 0, "nothing registered");
  const moved = await toolsFixture(t, url => (url.endsWith("2512.01836") ? { status: 302, headers: { location: "https://arxiv.org/src/2401.00001" } } : { body: sourceArchive() }), { cacheRoot: null });
  const other = await moved.run(root, "acquire", { url: "2512.01836", representation: "tex" });
  assert.equal(other.outcome, "not_obtained");
  assert.match(other.summary, /names another paper or version/);
  const none = await toolsFixture(t, () => ({ body: "x" }), { cacheRoot: null });
  for (const url of ["http://localhost/secret", "file:///C:/secret", "https://example.org/paper.pdf"]) assert.equal((await none.run(root, "acquire", { url })).outcome, "failed");
  assert.equal(none.transport.count, 0);
});

test("acquire cache: another task gets the saved original with no HTTP request, labelled as reused, and extracts it itself", async t => {
  const first = await task(t), second = await task(t);
  const f = await toolsFixture(t, () => ({ body: sourceArchive() }));
  assert.equal((await f.run(first, "acquire", { url: "arXiv:2512.01836v2" })).outcome, "completed");
  const again = await f.run(second, "acquire", { url: "https://arxiv.org/abs/2512.01836v2" });
  assert.equal(f.transport.count, 1, "0 HTTP requests the second time");
  assert.match(again.summary, new RegExp(`Reused saved result \\(obtained [^,]+, task ${path.basename(first)}\\); no request was sent`));
  const files = await registry(second);
  assert.deepEqual(files.filter(file => file.origin === "retrieved").map(file => file.retrieval?.mode), ["reused"]);
  assert.equal(files.filter(file => file.origin === "extracted_from_source").length, 2);
  // The same task again: the saved copy and its extraction are named again, nothing is written twice.
  const third = await f.run(second, "acquire", { url: "2512.01836v2" });
  assert.match(third.summary, /extracted earlier in this task/);
  assert.equal((await registry(second)).length, files.length);
});

test("M7 review: a saved result that passes its integrity check but cannot be used (a file role missing or renamed, a response that no longer reads as results, bytes that are not the paper) is set aside and the request is sent again, instead of failing the same way in every task", async t => {
  const f = await toolsFixture(t, url => (url.includes("export.arxiv.org") ? { body: atom } : { body: sourceArchive() }));
  const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  type Entry = { files: { role: string; name: string; bytes: number; sha256: string }[] };
  /** Rewrites the only entry of a kind with a change; returns its key. */
  const damage = async (kind: "search" | "acquire", change: (entry: Entry, directory: string) => Promise<Entry>) => {
    const directory = path.join(f.cacheRoot, kind);
    const [key] = (await fs.readdir(directory)).filter(name => /^[0-9a-f]{64}$/.test(name));
    const entryPath = path.join(directory, key, "entry.json");
    await fs.writeFile(entryPath, JSON.stringify(await change(JSON.parse(await fs.readFile(entryPath, "utf8")) as Entry, path.join(directory, key))));
    return key;
  };
  const setAside = async (kind: string, key: string) => (await fs.readdir(path.join(f.cacheRoot, kind))).filter(name => name.startsWith(`${key}.unusable-`)).length;
  let sent = 0;
  const expectSentAgain = async (kind: "search" | "acquire", key: string, run: () => Promise<{ outcome: string; summary: string }>, asides: number) => {
    const outcome = await run();
    assert.equal(outcome.outcome, "completed", outcome.summary);
    assert.equal(f.transport.count, ++sent, `${kind}: the request was sent again`);
    assert.equal(await setAside(kind, key), asides, `${kind}: the unusable entry is set aside`);
    const reuse = await run();
    assert.equal(f.transport.count, sent, `${kind}: the new entry is reused`);
    assert.match(reuse.summary, /Reused saved result/);
    return outcome;
  };
  const acquire = async () => f.run(await task(t), "acquire", { url: "2512.01836v2" });
  const search = async () => f.run(await task(t), "search", { provider: "arxiv", query: "all:synthetic" });
  assert.equal((await acquire()).outcome, "completed"); sent++;
  assert.equal((await search()).outcome, "completed"); sent++;
  // An entry that lists no file at all, and one whose role was changed by one byte.
  let key = await damage("acquire", async entry => ({ ...entry, files: [] }));
  await expectSentAgain("acquire", key, acquire, 1);
  key = await damage("acquire", async entry => ({ ...entry, files: entry.files.map(file => ({ ...file, role: "orig1nal" })) }));
  await expectSentAgain("acquire", key, acquire, 2);
  // An entry whose bytes match their record but are not the paper (an HTML page): not used, set aside, sent again.
  key = await damage("acquire", async (entry, directory) => {
    const html = Buffer.from("<!DOCTYPE html><html><body>not the paper</body></html>");
    await fs.writeFile(path.join(directory, entry.files[0].name), html);
    return { ...entry, files: [{ ...entry.files[0], bytes: html.length, sha256: sha(html) }] };
  });
  const unusable = await expectSentAgain("acquire", key, acquire, 3);
  assert.match(unusable.summary, /A saved result of this request could not be used as the paper .*; it was set aside in the shared cache and the request was sent again\./);
  // Search: a role renamed, and a response that matches its record but no longer reads as search results.
  key = await damage("search", async entry => ({ ...entry, files: entry.files.map(file => ({ ...file, role: "respons3" })) }));
  await expectSentAgain("search", key, search, 1);
  key = await damage("search", async (entry, directory) => {
    const broken = Buffer.from("<?xml version=\"1.0\"?><feed");
    await fs.writeFile(path.join(directory, entry.files[0].name), broken);
    return { ...entry, files: [{ ...entry.files[0], bytes: broken.length, sha256: sha(broken) }] };
  });
  const reread = await expectSentAgain("search", key, search, 2);
  assert.match(reread.summary, /A saved result of this request could not be read as search results \([^)]*\); it was set aside in the shared cache and the request was sent again\./);
});

test("M7 review: an archive whose path record would be read as a member path longer than 64 KiB is not given to the decoder (a 120 MiB long name once ended the backend process); extract_source and acquire name the limit and keep the original, and a reuse from the cache does the same", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const withPathRecord = (size: number, type: "L" | "x") => gzipSync(tar([
    { name: "././@LongLink", content: type === "L" ? Buffer.alloc(size, 0x61) : Buffer.from(`${size + 20} path=${"a".repeat(size)}\n`), type },
    { name: "main.tex", content: "\\documentclass{article}\nBody\n" }]), { level: 1 });
  const f = await toolsFixture(t, () => ({ body: withPathRecord(1024 * 1024, "x") }));
  // A GNU long name of 120 MiB (about 0.5 MB of gzip): the size that made the decoder end the process.
  const bomb = withPathRecord(120 * 1024 * 1024, "L");
  const upload = "uploads/file-00000000-0000-4000-8000-000000000001/source.tar.gz";
  await store.writeText(upload, bomb);
  const refused = await f.run(root, "extract_source", { path: upload });
  assert.equal(refused.outcome, "failed");
  assert.deepEqual(refused.limits, ["file-size-and-disk-protection"]);
  assert.match(refused.summary, /^No text could be extracted from uploads\/.*\/source\.tar\.gz; the original stays as it is\. A registered safety limit applied \(file-size-and-disk-protection\): the archive has a long-name record of 120\.0 MiB at byte 0 of its decompressed content, which would be read as a member path; paths longer than 64 KiB are not read, so nothing was extracted from it\.$/);
  assert.deepEqual(await store.readBytes(upload), bomb, "the original stays as it is");
  // acquire (a versioned identifier: no version lookup, M11a) of an archive with a POSIX per-member header of 1 MiB: named from its shape, the limit applies,
  // the download is saved for reuse, and a reuse in another task gives the same result without a request.
  const got = await f.run(root, "acquire", { url: "2401.00001v1" });
  assert.equal(got.outcome, "completed");
  assert.deepEqual(got.limits, ["file-size-and-disk-protection"]);
  assert.match(got.summary, /The original is kept at sources\/acquire-2401\.00001v1-[0-9a-f]{8}\/source\.tar\.gz \([\d,]+ bytes\)\. No text could be extracted .* per-member header record of 1\.0 MiB/);
  const reused = await f.run(await task(t), "acquire", { url: "2401.00001v1" });
  assert.equal(f.transport.count, 1, "the reuse sends nothing");
  assert.match(reused.summary, /Reused saved result .* per-member header record of 1\.0 MiB/);
  assert.deepEqual(reused.limits, ["file-size-and-disk-protection"]);
  // At the bound: a long name of exactly 64 KiB is read, and its member is extracted.
  const edge = gzipSync(tar([{ name: "././@LongLink", content: `${"a".repeat(65536 - "/main.tex".length)}/main.tex`, type: "L" },
    { name: "x", content: "\\documentclass{article}\nAt the bound\n" }]));
  const edgeUpload = "uploads/file-00000000-0000-4000-8000-000000000002/edge.tar.gz";
  await store.writeText(edgeUpload, edge);
  const read = await f.run(root, "extract_source", { path: edgeUpload });
  assert.equal(read.outcome, "completed", read.summary);
  assert.equal(read.limits, undefined);
  assert.match(read.output!, /TeX source, archive member a{20,}/);
});

test("extract_source keeps uploads as they are and extracts tar.gz, tgz, src, a single gzipped TeX file and a TeX file; the same bytes again are not extracted twice", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, () => ({ body: "" }));
  const store = new FileRunStore(root);
  const cases: [string, Buffer][] = [["source.tar.gz", gzipSync(tar([{ name: "body.tex", content: "\\input{other}\nSynthetic text" }]))], ["source.tgz", gzipSync(tar([{ name: "a.tex", content: "\\section{A}" }]))],
    ["source.src", gzipSync(tar([{ name: "b.tex", content: "\\section{B}" }]))], ["paper.tex.gz", gzipSync(Buffer.from("\\documentclass{article}\nSingle file"))], ["paper.ltx", Buffer.from("\\documentclass{article}\nSynthetic TeX")]];
  for (const [name, bytes] of cases) {
    const relative = `uploads/file-00000000-0000-4000-8000-00000000000${cases.findIndex(item => item[0] === name)}/${name}`;
    await store.writeText(relative, bytes);
    const result = await f.run(root, "extract_source", { path: relative });
    assert.equal(result.outcome, "completed", `${name}: ${result.summary}`);
    assert.deepEqual(await store.readBytes(relative), bytes, "the original stays as it is");
  }
  const before = (await registry(root)).length;
  const repeat = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000000/source.tar.gz" });
  assert.match(repeat.summary, /The same bytes were extracted earlier in this task/);
  assert.equal((await registry(root)).length, before);
  assert.equal((await f.run(root, "extract_source", { path: "uploads/none/missing.pdf" })).outcome, "failed");
});

test("M7 review: an earlier extraction is named again only when it is whole in the registry; one whose registration was cut short (a crash between its lines, or another operation still registering) is extracted again and the result says why, and files the user marked no longer used are named as such", async t => {
  const fourFiles = gzipSync(tar(["main", "a", "b", "c"].map(name => ({ name: `${name}.tex`, content: `\\section{${name.toUpperCase()}}\n${FIXTURE} ${name === "c" ? "the key section" : name}\n` }))));
  const textFiles = (output: string) => [...output.matchAll(/^- (\S+\/text\/\d{4}-\S+) \(/gm)].map(match => match[1].replace(/^.*\/text\//, ""));
  const everyFile = ["0001-main.tex", "0002-a.tex", "0003-b.tex", "0004-c.tex"];
  // A versioned identifier throughout: no version lookup (M11a, definition 0.6.0) is sent first.
  // (1) A crash at the fourth registry append: the original and two extracted files are registered, b.tex and c.tex are only on disk.
  {
    const root = await task(t);
    const inject = armedInjector((relative, mutation) => relative === "run/files.jsonl" && mutation === "append");
    const first = await toolsFixture(t, () => ({ body: fourFiles }), { store: { beforeWrite: inject.hook } });
    inject.arm(3, "crash");
    await first.run(root, "acquire", { url: "2512.01836v1" });
    assert.ok(inject.state.fired, "the fourth append was reached");
    inject.disarm();
    discardTaskRuntime(root); // a restart forgets the lines the process held
    assert.deepEqual((await registry(root)).filter(file => file.origin === "extracted_from_source").map(file => file.path.replace(/^.*\/text\//, "")), ["0001-main.tex", "0002-a.tex"]);
    const again = await toolsFixture(t, () => ({ body: fourFiles }), { cacheRoot: first.cacheRoot });
    const second = await again.run(root, "acquire", { url: "2512.01836v1" });
    assert.equal(again.transport.count, 0, "the saved original is reused, nothing is downloaded again");
    assert.equal(second.outcome, "completed", second.summary);
    assert.doesNotMatch(second.output!, /reused an earlier extraction/, "the part that was registered is not reported as the complete extraction");
    assert.match(second.summary, /An earlier extraction of the same bytes in this task \(operation call-[0-9a-f-]+-op-01\) is not whole in the file registry \(2 of its 4 text files registered, in use and unchanged\), so the text was extracted again\./);
    assert.deepEqual(textFiles(second.output!), everyFile, "every text file is available, c.tex included");
    const inUse = (await registry(root)).filter(file => file.status === "in_use" && file.origin === "extracted_from_source");
    assert.ok(inUse.some(file => file.path.endsWith("/0004-c.tex") && file.extraction?.fileCount === 4), "c.tex is registered and offered with later requests");
    // The whole extraction made now is the one named again later.
    const third = await again.run(root, "extract_source", { path: second.files!.find(file => file.endsWith("/source.tar.gz"))! });
    assert.match(third.summary, /The same bytes were extracted earlier in this task .*4 text files named again, nothing extracted twice/);
    assert.deepEqual(textFiles(third.output!), everyFile);
  }
  // (2) Another operation (the user's) reads the registry while the first is still registering its extraction.
  {
    const root = await task(t);
    const gate = { held: false, release: () => undefined as void, heldNow: () => undefined as void, secondWrites: () => undefined as void };
    const heldNow = new Promise<void>(resolve => { gate.heldNow = resolve; });
    const secondWrites = new Promise<void>(resolve => { gate.secondWrites = resolve; });
    let appends = 0;
    const hook = async (relative: string, mutation: string) => {
      if (relative === "run/files.jsonl" && mutation === "append" && ++appends === 4) { gate.held = true; gate.heldNow(); await new Promise<void>(resolve => { gate.release = resolve; }); }
      else if (gate.held && /\/text\//.test(relative) && mutation === "write") gate.secondWrites();
    };
    const f = await toolsFixture(t, () => ({ body: fourFiles }), { store: { beforeWrite: hook } });
    const a = f.run(root, "acquire", { url: "2512.01836v1" });
    await heldNow;
    const b = f.run(root, "acquire", { url: "2512.01836v1" }, { requestedBy: "user" });
    await Promise.race([secondWrites, b.then(() => undefined, () => undefined)]);
    gate.release();
    const [resultA, resultB] = await Promise.all([a, b]);
    assert.equal(resultA.outcome, "completed", resultA.summary);
    assert.equal(resultB.outcome, "completed", resultB.summary);
    assert.doesNotMatch(resultB.output!, /reused an earlier extraction/, "the part registered so far is not reported as the complete extraction");
    assert.match(resultB.summary, /is not whole in the file registry \(2 of its 4 text files registered, in use and unchanged\), so the text was extracted again\./);
    assert.deepEqual(textFiles(resultB.output!), everyFile);
  }
  // (3) A failed append (held and written before the next operation): the next request names the whole extraction again.
  {
    const root = await task(t);
    const inject = armedInjector((relative, mutation) => relative === "run/files.jsonl" && mutation === "append");
    const f = await toolsFixture(t, () => ({ body: fourFiles }), { store: { beforeWrite: inject.hook } });
    inject.arm(3, "fail");
    const first = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.match(first.summary, /could not be written/);
    const second = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.match(second.output!, /^Extraction: complete; reused an earlier extraction/m);
    assert.deepEqual(textFiles(second.output!), everyFile);
  }
  // (4) The user marked c.tex no longer used: the rest is named again and the result says c.tex is not; every file marked: extracted again.
  {
    const root = await task(t);
    const f = await toolsFixture(t, () => ({ body: fourFiles }));
    const first = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.deepEqual(textFiles(first.output!), everyFile);
    const store = new FileRunStore(root);
    const unused = (file: { fileId: string; path: string }) => ({ schemaVersion: 1 as const, event: "unused" as const, fileId: file.fileId, path: file.path, requestedBy: "user" as const, at: "2026-09-26T00:00:00.000Z" });
    const extracted = (await registry(root)).filter(file => file.origin === "extracted_from_source");
    await appendRegistryLines(store, [unused(extracted.find(file => file.path.endsWith("/0004-c.tex"))!)]);
    const second = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.deepEqual(textFiles(second.output!), everyFile.slice(0, 3));
    assert.match(second.summary, /3 text files named again, nothing extracted twice\. 1 text file of it was marked no longer used by the user and is not named again \(sources\/acquire-[^ ]+\/text\/0004-c\.tex\)\./);
    assert.match(second.output!, /^- Marked no longer used by the user, not named again: sources\/acquire-[^ ]+\/text\/0004-c\.tex\.$/m);
    await appendRegistryLines(store, extracted.filter(file => !file.path.endsWith("/0004-c.tex")).map(unused));
    const third = await f.run(root, "acquire", { url: "2512.01836v1" });
    assert.match(third.summary, /Every text file of an earlier extraction of the same bytes in this task \(operation call-[0-9a-f-]+-op-01\) was marked no longer used by the user, so the text was extracted again\./);
    assert.deepEqual(textFiles(third.output!), everyFile);
  }
});

test("a real PDF (made with pdfkit) is extracted by the application's PDF reader page by page", async t => {
  const root = await task(t);
  const doc = new PDFDocument(), chunks: Buffer[] = [];
  const made = new Promise<Buffer>((resolve, reject) => { doc.on("data", chunk => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  doc.text("Synthetic PDF page one."); doc.addPage(); doc.text("Synthetic PDF page two."); doc.end();
  await new FileRunStore(root).writeText("uploads/file-00000000-0000-4000-8000-000000000001/paper.pdf", await made);
  const f = await toolsFixture(t, () => ({ body: "" }));
  const result = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000001/paper.pdf" });
  assert.equal(result.outcome, "completed", result.summary);
  const text = await fs.readFile(path.join(root, (await registry(root)).find(file => file.origin === "extracted_from_source")!.path), "utf8");
  assert.match(text, /----- PDF page 1 of 2 -----\n[\s\S]*Synthetic PDF page one[\s\S]*----- PDF page 2 of 2 -----\n[\s\S]*Synthetic PDF page two/);
});

test("write_file writes beneath working/ only, keeps the previous content under history/, registers the file as model-written (user-provided when the user wrote it) and replaces the earlier registration", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, () => ({ body: "" }));
  const first = await f.run(root, "write_file", { path: "working/program/main.py", content: "first\r\nsecond\r\nthird" });
  assert.equal(first.outcome, "completed", first.summary);
  const second = await f.run(root, "write_file", { path: "working/program/main.py", content: "replacement\n" }, { requestedBy: "user" });
  const previous = second.files!.find(file => file.startsWith("history/working/"))!;
  assert.match(previous, /^history\/working\/\d+T?\d*Z?-[0-9a-f]{8}\/program\/main\.py$/);
  assert.equal(await fs.readFile(path.join(root, previous), "utf8"), "first\r\nsecond\r\nthird", "the old content is kept byte for byte");
  const files = await registry(root);
  assert.deepEqual(files.map(file => [file.origin, file.requestedBy, file.status]), [["model_written", "model", "unused"], ["user_provided", "user", "in_use"]]);
  assert.equal(files[1].previousVersion, previous);
  assert.equal(files[0].replacedBy, files[1].fileId);
  const read = await f.run(root, "read_file", { path: "working/program/main.py" });
  assert.equal(read.output, "----- begin lines 1-1 of 1 of working/program/main.py (sha256 " + files[1].sha256.slice(0, 16) + "; line numbers added) -----\n1| replacement\n----- end lines 1-1 of working/program/main.py -----\n");
  // Exact CRLF lines of the kept version.
  const kept = await f.run(root, "read_file", { path: previous, startLine: 2, endLine: 2 });
  assert.match(kept.output!, /-----\n2\| second\r\n-----/);
  for (const bad of [{ path: "working", content: "x" }, { path: "working/program", content: "x" }, { path: "stages/x.md", content: "x" }])
    assert.equal((await f.run(root, "write_file", bad)).outcome, "failed", bad.path);
});

test("read_file: line ranges and their reading records; a binary file as hex; a range past the end, a directory or a missing file fail and record nothing", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  await store.writeText("working/text.txt", "one\ntwo\nthree");
  await store.writeText("working/blob.bin", Buffer.from([0, 255, 1, 2]));
  const f = await toolsFixture(t, () => ({ body: "" }));
  const range = await f.run(root, "read_file", { path: "working/text.txt", startLine: 2, endLine: 99 });
  assert.match(range.summary, /lines 2-3 of 3 \(the file ends at line 3\)/);
  const hex = await f.run(root, "read_file", { path: "working/blob.bin" });
  assert.equal(hex.outcome, "completed");
  assert.match(hex.output!, /bytes 0-4 of working\/blob\.bin \(hex\): 00 ff 01 02/);
  for (const params of [{ path: "working/text.txt", startLine: 4 }, { path: "working/text.txt", startLine: 3, endLine: 2 }, { path: "working" }, { path: "working/none.txt" }])
    assert.equal((await f.run(root, "read_file", params)).outcome, "failed", JSON.stringify(params));
  const records = await readReadingRecords(store);
  assert.deepEqual(records.map(record => [record.path, record.representation, record.startLine ?? null, record.endLine ?? null]), [["working/text.txt", "text", 2, 3], ["working/blob.bin", "hex", null, null]]);
  assert.ok(await store.exists(READING_RECORD_PATH));
});

test("list_files and read_file leave out the service records and the engine's lock and temporary files, and do not follow links or junctions", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  await store.writeText("service/authors/authors-0001.json", "{\"email\":\"author@example.invalid\"}");
  await fs.writeFile(path.join(root, ".engine-lock-recover-x"), "lock");
  await fs.writeFile(path.join(root, "run", ".state.json.00000000-0000-4000-8000-000000000000.tmp"), "temporary");
  const f = await toolsFixture(t, () => ({ body: "" }));
  const listing = await f.run(root, "list_files", {});
  assert.doesNotMatch(listing.output!, /^- (?:service|\.engine-lock)|\.tmp/m);
  assert.match(listing.output!, /- task\.json \(file/);
  const run = await f.run(root, "list_files", { path: "run" });
  assert.doesNotMatch(run.output!, /\.tmp/);
  // The executor refuses them even when a request reaches it directly (the request checks reject them first).
  for (const relative of ["service/authors/authors-0001.json", "SERVICE/authors/authors-0001.json", ".engine-lock-recover-x", "run/.state.json.00000000-0000-4000-8000-000000000000.tmp"])
    assert.equal((await f.run(root, "read_file", { path: relative })).outcome, "failed", relative);
  // A junction inside the task to the service records or outside is not followed.
  const outside = await tempDirectory(t);
  await fs.writeFile(path.join(outside, "secret.txt"), "outside");
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.symlink(outside, path.join(root, "working", "outside-link"), "junction");
  await fs.symlink(path.join(root, "service"), path.join(root, "working", "service-link"), "junction");
  for (const relative of ["working/outside-link/secret.txt", "working/service-link/authors/authors-0001.json"])
    assert.equal((await f.run(root, "read_file", { path: relative })).outcome, "failed", relative);
  assert.equal((await f.run(root, "write_file", { path: "working/outside-link/secret.txt", content: "changed" })).outcome, "failed");
  assert.equal(await fs.readFile(path.join(outside, "secret.txt"), "utf8"), "outside");
});

// M13a (the coordinator's rulings on part D's N21 and decision D26): the local part of the Final Report and the manuscript PDF attempts
// (what TeX read while compiling an author's manuscript is in their PDF and compile log) are kept from the file tools as service/ is:
// at their real locations (the task root, a redo's history/<redo>/, a linked run's inherited/ and inherited/history/<redo>/), by name
// and by the real path on disk. The files stay where they are; the user's file route and the export are not the tools.
test("M13a (rulings on N21 and D26): list_files, read_file and extract_source neither list nor open final/ or a manuscript PDF attempt (presentations/<stage>/manuscript/, under a redo's history/ and a linked run's inherited/ too), in any letter case, with a trailing dot, through ./, .., an 8.3 alias or a junction; the request checks refuse them with the accepted form; a reading version and a manuscript/ elsewhere stay task files", async t => {
  const root = await task(t);
  const SECRET = "LOCAL-ONLY-CONTENT-M13A";
  const ms = manuscriptPdfDirectory("manuscript_review");
  const attempt = `${ms}/attempt-00000000-0000-4000-8000-000000000001`;
  const local = [localConclusionPath(1), LOCAL_CONCLUSIONS_INDEX, `${ms}/status.json`, `${attempt}/compile.log`, `${attempt}/manuscript.pdf`, `${attempt}/source/paper.tex`,
    "history/redo-23-manuscript_review-x/presentations/23-manuscript_review/manuscript/attempt-y/compile.log",
    "history/redo-23-manuscript_review-x/presentations/23-manuscript_review-late-2/manuscript/attempt-z/compile.log",
    `${inheritedPresentationDirectory("manuscript_draft")}/manuscript/attempt-w/compile.log`,
    "inherited/history/redo-22-manuscript_draft-x/presentations/22-manuscript_draft/manuscript/attempt-v/compile.log"];
  const kept = ["presentations/23-manuscript_review/attempt-r/reading.tex", "presentations/23-manuscript_review/manuscript.txt", "working/presentations/a/manuscript/n.txt",
    "sources/extract-x/text/presentations/a/manuscript/x.tex", "working/final/x.txt", "history/redo-23-manuscript_review-x/stages/23-manuscript_review/body.md"];
  // Written directly (the store refuses writes under inherited/): only shapes, no record of a real task.
  for (const file of [...local, ...kept]) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), `${SECRET} ${file}\n`);
  }
  // The literal names are the modules' own (localConclusionIndex.ts, render/queue.ts, linkedRunRecords.ts).
  assert.equal(FINAL_DIRECTORY, "final");
  for (const file of [...local, ms, `${inheritedPresentationDirectory("manuscript_draft")}/manuscript`]) assert.equal(isLocalOnlyPath(file.split("/")), true, file);
  for (const file of kept) assert.equal(isLocalOnlyPath(file.split("/")), false, file);
  const f = await toolsFixture(t, () => ({ body: "" }));
  const supplied = (answer: ToolResult) => `${answer.summary}${answer.output ?? ""}`.includes(SECRET);

  // list_files: final/ is not in the task directory's listing, the manuscript/ of a stage's presentations is not in its listing (each
  // location), and neither directory is listed itself.
  const top = await f.run(root, "list_files", {});
  assert.doesNotMatch(top.output!, /^- final\//im);
  assert.match(top.output!, /^The task directory \(service records, final\/ with the local part of the Final Report, and engine lock and temporary files are not listed\):/);
  assert.match(top.output!, /^- presentations\/ \(directory\)$/m);
  for (const directory of ["presentations/23-manuscript_review", "history/redo-23-manuscript_review-x/presentations/23-manuscript_review", "history/redo-23-manuscript_review-x/presentations/23-manuscript_review-late-2",
    inheritedPresentationDirectory("manuscript_draft"), "inherited/history/redo-22-manuscript_draft-x/presentations/22-manuscript_draft"]) {
    const listing = await f.run(root, "list_files", { path: directory });
    assert.equal(listing.outcome, "completed", `${directory}: ${listing.summary}`);
    assert.doesNotMatch(listing.output!, /\/manuscript\//i, directory);
  }
  assert.match((await f.run(root, "list_files", { path: "presentations/23-manuscript_review" })).output!, /^- presentations\/23-manuscript_review\/attempt-r\/ \(directory\)$/m);
  for (const directory of ["final", "FINAL", "Final", ms, ms.toUpperCase(), `${attempt}/source`, "inherited/presentations/22-manuscript_draft/Manuscript", "./final",
    "presentations/23-manuscript_review/attempt-r/../manuscript"]) {
    const listing = await f.run(root, "list_files", { path: directory });
    assert.equal(listing.outcome, "failed", `list_files ${directory}: ${listing.summary}`);
    assert.match(listing.summary, /is not a task file for the tools \(the local part of the Final Report in final\/ and the manuscript PDF attempts in presentations\/<stage>\/manuscript\/ are excluded\)\.$/);
  }

  // read_file and extract_source: each file, in other letter cases, through ./ and .., refused before anything is read; with a trailing
  // dot (which Windows would drop) the store refuses the path itself, so nothing is opened either.
  for (const file of local) {
    const [first, ...rest] = file.split("/");
    const dotted = [`${first}.`, ...rest].join("/");
    for (const alias of [file, file.toUpperCase(), `./${file}`, `working/../${file}`, dotted])
      for (const tool of ["read_file", "extract_source"] as const) {
        const answer = await f.run(root, tool, { path: alias });
        assert.equal(answer.outcome, "failed", `${tool} ${alias}: ${answer.summary}`);
        // By name (in any letter case), or, through ./ and .., by the real path on disk.
        if (alias === file || alias === file.toUpperCase())
          assert.equal(answer.summary, `${alias} is not a task file for the tools (the local part of the Final Report in final/ and the manuscript PDF attempts in presentations/<stage>/manuscript/ are excluded).`);
        else if (alias !== dotted) assert.equal(answer.summary, `${alias} resolves to a file that is not a task file for the tools (${LOCAL_ONLY_EXCLUDED} are excluded).`);
        assert.ok(!supplied(answer), `${tool} ${alias} supplies nothing of it`);
      }
  }
  for (const directory of ["final.", `${ms}.`]) {
    const listing = await f.run(root, "list_files", { path: directory });
    assert.equal(listing.outcome, "failed", `list_files ${directory}: ${listing.summary}`);
    assert.ok(!supplied(listing) && !/attempt-0/.test(listing.output ?? ""), `list_files ${directory} lists nothing of it`);
  }
  // A junction under working/ that leads into them is refused as well.
  await fs.symlink(path.join(root, "final"), path.join(root, "working", "final-link"), "junction");
  await fs.symlink(path.join(root, ms), path.join(root, "working", "manuscript-link"), "junction");
  for (const [tool, alias] of [["read_file", "working/final-link/local-conclusion-1.md"], ["list_files", "working/final-link"], ["extract_source", "working/manuscript-link/status.json"], ["list_files", "working/manuscript-link"]] as const) {
    const answer = await f.run(root, tool, { path: alias });
    assert.equal(answer.outcome, "failed", `${tool} ${alias}: ${answer.summary}`);
    assert.ok(!supplied(answer), `${tool} ${alias} supplies nothing of it`);
  }
  // An 8.3 alias of presentations/ (where the volume gives one): refused by the real path, and its listing leaves manuscript/ out.
  const short = shortNameOf(root, "presentations");
  if (short) {
    const answer = await f.run(root, "read_file", { path: `${short}/23-manuscript_review/manuscript/status.json` });
    assert.equal(answer.summary, `${short}/23-manuscript_review/manuscript/status.json resolves to a file that is not a task file for the tools (${LOCAL_ONLY_EXCLUDED} are excluded).`);
    const listing = await f.run(root, "list_files", { path: `${short}/23-manuscript_review` });
    assert.equal(listing.outcome, "completed", listing.summary);
    assert.doesNotMatch(listing.output!, /manuscript\//i);
  } else t.diagnostic("the volume of the temporary directory gives presentations/ no short 8.3 name; that part is not exercised here");

  // The request checks refuse them with the accepted form (a trailing dot as unexecutable, as before); the others are accepted and read.
  for (const refused of [...local, "final", "FINAL/x.md", ms, "PRESENTATIONS/23-X/MANUSCRIPT/a.log", "history/r/presentations/s/manuscript/a", "inherited/presentations/s/manuscript/a",
    "inherited/history/r/presentations/s/manuscript/a", "./final/x.md", "final//x.md"])
    for (const rule of ["file", "directory"] as const) {
      const checked = checkToolPath(refused, rule);
      assert.ok(!checked.ok && checked.checkId === "tool-path-outside-task", `${rule} ${refused}`);
      assert.match(!checked.ok ? checked.acceptable : "", /, outside final\/ and presentations\/<stage>\/manuscript\/ \(the local part of the Final Report and the manuscript PDF attempts are not task files\)$/);
    }
  assert.deepEqual([checkToolPath("final.", "directory").ok, checkToolPath("final/x.py", "python").ok, checkToolPath("final/x.md", "working").ok], [false, false, false]);
  for (const file of kept) {
    assert.equal(checkToolPath(file, "file").ok, true, file);
    const answer = await f.run(root, "read_file", { path: file });
    assert.equal(answer.outcome, "completed", `${file}: ${answer.summary}`);
  }
  assert.equal(checkToolPath("working/final/x.py", "python").ok, true);
  // The manuscript compile looks for the task files a manuscript names by the same rule: it copies neither of them into a compile.
  for (const file of [localConclusionPath(1), `${attempt}/manuscript.pdf`, `${attempt}/source/paper.tex`])
    assert.deepEqual(await readNamedTaskFile(new FileRunStore(root), file, 1_000_000), { problem: "it is not a relative path of a file of this task" }, file);
  assert.ok("bytes" in await readNamedTaskFile(new FileRunStore(root), kept[0], 1_000_000));
  // Nothing was moved or changed: the files stay the user's.
  for (const file of local) assert.equal(await fs.readFile(path.join(root, file), "utf8"), `${SECRET} ${file}\n`);
});

// Post-M8 sweep review (M7-14): the lock and temporary files are excluded by their real names on disk as well (realpath.native in
// outsideTaskFiles), so a short 8.3 name, which the request checks cannot tell from any other name, does not reach them. A short
// name is another name of the same file in the same directory: it never leads out of the task. Where the volume of the temporary
// directory gives these files no short names, there is no such alias and the test is skipped (it says why).
test("post-M8 sweep review (M7-14): read_file and list_files do not reach the engine's lock and temporary files through their short 8.3 names (skipped where the volume gives none)", async t => {
  const root = await task(t);
  const temporaryName = ".state.json.00000000-0000-4000-8000-000000000000.tmp";
  await fs.writeFile(path.join(root, ".engine-lock-recover-x"), "LOCK-CONTENT-M7-14");
  await fs.writeFile(path.join(root, "run", temporaryName), "TEMPORARY-CONTENT-M7-14");
  const lock = shortNameOf(root, ".engine-lock-recover-x");
  const temporary = shortNameOf(path.join(root, "run"), temporaryName);
  if (!lock || !temporary) { t.skip(`the volume of the temporary directory gives these files no short 8.3 names (lock: ${lock}, temporary: ${temporary})`); return; }
  const f = await toolsFixture(t, () => ({ body: "" }));
  for (const alias of [lock, lock.toLowerCase(), `run/${temporary}`, `RUN/${temporary.toLowerCase()}`]) {
    for (const tool of ["read_file", "list_files"] as const) {
      const answer = await f.run(root, tool, { path: alias });
      assert.equal(answer.outcome, "failed", `${tool} ${alias}: ${answer.summary}`);
      assert.equal(answer.summary, `${alias} resolves to a file that is not a task file for the tools (service records, engine lock and temporary files are excluded).`);
      assert.ok(!/CONTENT-M7-14/.test(`${answer.summary}${answer.output ?? ""}`), `${tool} ${alias} supplies nothing of it`);
    }
  }
  // The long names are refused by name, and an ordinary task file is still read.
  assert.equal((await f.run(root, "read_file", { path: ".engine-lock-recover-x" })).outcome, "failed");
  assert.equal((await f.run(root, "read_file", { path: "task.json" })).outcome, "completed");
});

test("the engine offers the tools the executor carries out (python only from M11a) and the request says what each does", async t => {
  const { root } = await newTask(t);
  const tools = new SourceTools({ cacheRoot: null, fetch: (async () => new Response("")) as typeof fetch });
  const engine = await LightweightEngine.open(root, { tools });
  assert.equal((await engine.advance()).view.machine.kind, "executing");
  const request = await fs.readFile(path.join(root, "calls", (await fs.readdir(path.join(root, "calls")))[0], "request.md"), "utf8");
  for (const name of ["search", "acquire", "extract_source", "list_files", "read_file", "write_file"]) assert.match(request, new RegExp(`^- ${name}: `, "m"));
  assert.doesNotMatch(request, /^- python: /m);
  assert.match(request, /Requests to arXiv are spaced three seconds apart/);
});

test("M13a part C (decision D21): the saved search results keep the listing format the reference matching reads (referenceMatch.ts parseSearchListing): an arXiv search and an INSPIRE search through the tool, each results.md read back into every record's identifier (an arXiv record with its version, an INSPIRE record by its base identifier or its record number), its DOI and whether it has an abstract", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => (/inspirehep/.test(url)
    ? { body: inspireJson([{ id: "41", title: "With an eprint and a DOI", abstract: "An abstract.", eprint: "2101.00151", doi: "10.1000/RoundTrip.1" },
      { id: "42", title: "Only a DOI", doi: "10.1000/roundtrip.2" }, { id: "43", title: "Neither" }]) }
    : { body: atomFeed([{ id: "2101.00152v2", title: "Versioned", summary: "Abstract text." }, { id: "2101.00153v1", title: "Without an abstract" }]) }));
  const listed = async (result: ToolResult) => {
    assert.equal(result.outcome, "completed", result.summary);
    const saved = result.files!.find(file => file.endsWith("/results.md"))!;
    return parseSearchListing(await fs.readFile(path.join(root, saved), "utf8")).map(({ number, arxiv, record, doi, abstract }) => ({ number, arxiv, record, doi, abstract }));
  };
  assert.deepEqual(await listed(await f.run(root, "search", { provider: "arxiv", query: "all:synthetic" })), [
    { number: 1, arxiv: "2101.00152v2", record: null, doi: null, abstract: true },
    { number: 2, arxiv: "2101.00153v1", record: null, doi: null, abstract: false },
  ]);
  const inspire = await listed(await f.run(root, "search", { provider: "inspire", query: "t synthetic" }));
  assert.deepEqual(inspire.map(item => [item.number, item.arxiv, item.record, item.abstract]), [[1, "2101.00151", null, true], [2, null, "42", false], [3, null, "43", false]]);
  assert.deepEqual(inspire.map(item => item.doi?.toLowerCase() ?? null), ["10.1000/roundtrip.1", "10.1000/roundtrip.2", null]);
});
