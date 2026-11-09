// Source tool defects found in the first real run (M9, output/lightweight-impl/M9/m9-defects.md F2, F4, F5, F6):
//   F4  an arXiv search whose query names identifiers only (id:<id>, arXiv:<id>, bare identifiers or arxiv.org
//       addresses) is sent as arXiv's identifier lookup (id_list), the form the application itself uses for
//       identifiers (server/src/v4/arxivVersionResolution.ts arxivMetadataUrl); in search_query an id: term was
//       answered HTTP 406. A query that mixes identifiers with other terms is sent as written and the result says why;
//   F5  an INSPIRE citation search (refersto:) that names the cited work other than by its INSPIRE record number is
//       sent unchanged (the tool's encoding is not the cause: the query parameter is encoded as any other, and the
//       same encoding of refersto:recid:<n> was read as a citation search), and the result says INSPIRE may not have
//       read it as one; no translation is made, because no INSPIRE query documentation in the repository confirms one;
//   F2  read_file (and the request materials, which use the same rule) reads text with a few control characters, NUL
//       among them, or a few sequences of bytes that are not UTF-8 as text: binary means a binary name or signature
//       (PDF, zip, tar), or control characters and sequences that are not UTF-8 above one in ten; a NUL is shown as
//       U+2400 and such a sequence as U+FFFD, and the result says so; a binary file's result says why it is binary;
//   F6  a download refused by its size limit names the size the server announced, the limit and the other ways to
//       the paper, and no longer opens with the HTTP status of the refused response;
//   F14 (the wordings of these tools only) the listing of the task root reads as a sentence; the failed result of
//       extract_source names its archive inventory, not HTTP receipts (injectionMatrixM7.test.ts).
// Offline: the deny-network shim is loaded and every response is injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { binaryExcerpt, fileTypeOf, renderItem, type MaterialItem } from "../../src/lightweight/materials.js";
import { readReadingRecords } from "../../src/lightweight/provenance.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { SourceCache } from "../../src/lightweight/tools/cache.js";
import { checkToolEntries, toolCapabilityLists } from "../../src/lightweight/toolRequests.js";
import { arxivMetadataUrl } from "../../src/v4/arxivVersionResolution.js";
import { atomFeed, FIXTURE, fakePdfExtractor, inspireJson, sourceArchive, tar, toolsFixture, type Answer } from "./helpers/sourceFixtures.js";
import { newTask } from "./helpers/taskFixture.js";

const task = async (t: TestContext) => (await newTask(t)).root;
const MiB = 1024 * 1024;

/** An arXiv API stand-in: id_list answers with a record per identifier (the version arXiv names added when none was asked), except identifiers ending in 99999; a search_query with an id: term is answered 406. */
function arxivApi(url: string): Answer {
  const params = new URL(url).searchParams;
  const query = params.get("search_query");
  if (query !== null) return /(?:^|\s)id:/.test(query) ? { status: 406, body: "" } : { body: atomFeed([{ id: "2401.00001v1", title: "Synthetic search record", summary: FIXTURE }]) };
  const ids = params.get("id_list")!.split(",");
  return { body: atomFeed(ids.filter(id => !/99999/.test(id)).map(id => ({ id: /v\d+$/.test(id) ? id : `${id}v2`, title: `Synthetic record ${id}`, summary: FIXTURE }))) };
}

test("M9 F4: an arXiv search whose query names identifiers only is sent as an identifier lookup (id_list) in every written form, one record per identifier with the version arXiv names; identifiers not returned are named", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, arxivApi, { cacheRoot: null });
  const forms: [string, string[]][] = [
    ["id:2512.01836", ["2512.01836"]],
    ["arXiv:2512.01836v1, 2501.17763", ["2512.01836v1", "2501.17763"]],
    ["id:2512.01836 OR id:hep-th/9711200", ["2512.01836", "hep-th/9711200"]],
    ["2512.01836", ["2512.01836"]],
    ["https://arxiv.org/abs/2501.17763v3", ["2501.17763v3"]],
    ["(id:2512.01836 OR arXiv: 2501.17763)", ["2512.01836", "2501.17763"]],
    ["id:2512.01836 id:2512.01836", ["2512.01836"]],
  ];
  for (const [query, ids] of forms) {
    const result = await f.run(root, "search", { provider: "arxiv", query, maxResults: 1 });
    assert.equal(result.outcome, "completed", `${query}: ${result.summary}`);
    const url = new URL(f.transport.calls.at(-1)!.url);
    assert.equal(`${url.origin}${url.pathname}`, "https://export.arxiv.org/api/query", query);
    assert.deepEqual([...url.searchParams.keys()].sort(), ["id_list", "max_results"], `${query}: no search_query`);
    assert.deepEqual(url.searchParams.get("id_list")!.split(","), ids, query);
    assert.equal(url.searchParams.get("max_results"), String(ids.length), `${query}: one record per identifier, whatever maxResults says`);
    assert.match(result.summary, /The query names arXiv identifiers only, so it was sent as arXiv's identifier lookup \(id_list\), not as a search\./, query);
    assert.match(result.summary, new RegExp(`^arXiv returned ${ids.length} records?`), query);
    assert.doesNotMatch(result.summary, /not among the records/, query);
  }
  const versioned = await f.run(root, "search", { provider: "arxiv", query: "id:2512.01836" });
  assert.match(versioned.output!, /arXiv 2512\.01836v2 · https:\/\/arxiv\.org\/abs\/2512\.01836v2/, "the record carries the version arXiv names");
  assert.match(versioned.output!, /^Identifier lookup \(id_list\): 2512\.01836\.$/m);
  // An identifier arXiv does not return is named, in the result and in the saved listing.
  const missing = await f.run(root, "search", { provider: "arxiv", query: "id:2512.01836 id:2512.99999" });
  assert.equal(missing.outcome, "completed", missing.summary);
  assert.match(missing.summary, /Not among the records returned: 2512\.99999\./);
  assert.match(missing.output!, /Not among the records returned: 2512\.99999\./);
  // INSPIRE is not changed: its own arxiv: syntax goes as written.
  const inspire = await toolsFixture(t, () => ({ body: inspireJson([{ id: "3000001", title: "Synthetic INSPIRE record", eprint: "2512.01836" }]) }), { cacheRoot: null });
  const record = await inspire.run(root, "search", { provider: "inspire", query: "arxiv:2512.01836" });
  assert.equal(new URL(inspire.transport.calls[0].url).searchParams.get("q"), "arxiv:2512.01836");
  assert.doesNotMatch(record.summary, /identifier lookup/);
});

test("M9 F4: a query that mixes an id: term with other search terms, or names no identifier, is sent as written (search_query); the mixed one says why it was not an identifier lookup", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, arxivApi, { cacheRoot: null });
  const mixed = await f.run(root, "search", { provider: "arxiv", query: "id:2512.01836 AND ti:synthetic" });
  assert.equal(new URL(f.transport.calls.at(-1)!.url).searchParams.get("search_query"), "id:2512.01836 AND ti:synthetic");
  assert.equal(mixed.outcome, "not_obtained", mixed.summary);
  assert.match(mixed.summary, /HTTP 406/);
  assert.match(mixed.summary, /The query combines an arXiv identifier \(id:…\) with other terms, so it was sent as written \(search_query\); a query that names arXiv identifiers only is sent as arXiv's identifier lookup \(id_list\)\./);
  for (const query of ["ti:synthetic", "all:\"2512 01836\"", "au:someone AND abs:identifier"]) {
    const plain = await f.run(root, "search", { provider: "arxiv", query });
    assert.equal(plain.outcome, "completed", `${query}: ${plain.summary}`);
    assert.equal(new URL(f.transport.calls.at(-1)!.url).searchParams.get("search_query"), query);
    assert.doesNotMatch(plain.summary, /identifier lookup|id_list/, query);
  }
});

test("M9 F4: the shared cache keeps an identifier lookup apart from a search of the same text, and answers a repeated lookup without a request", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, arxivApi);
  // A search of the bare identifier as an earlier build sent and saved it (search_query, keyed by the query text): the lookup of the same text is not answered from it.
  const oldRequest = { provider: "arxiv", query: "2512.01836", maxResults: 10, transport: "injected_test" };
  await new SourceCache(f.cacheRoot).write({ kind: "search", key: SourceCache.key("search", oldRequest), request: oldRequest, obtainedAt: "2026-01-01T00:00:00.000Z",
    taskId: "lw-earlier", opId: "call-earlier-op-01", transport: "injected_test", response: { url: "https://export.arxiv.org/api/query?search_query=2512.01836&start=0&max_results=10", httpStatus: 200 } },
  [{ role: "response", bytes: Buffer.from(atomFeed([{ id: "2401.00001v1", title: "Synthetic full-text match", summary: FIXTURE }])) }]);
  const bare = await f.run(root, "search", { provider: "arxiv", query: "2512.01836" });
  assert.equal(f.transport.count, 1, "the lookup is sent, not answered from the saved search of the same text");
  assert.doesNotMatch(bare.summary, /Reused saved result/);
  assert.match(bare.output!, /arXiv 2512\.01836v2/);
  // M9 review: a lookup that names an identifier without a version is sent every time, in any written form (a saved one would
  // name the version arXiv served when it was saved, which may no longer be the one it serves).
  const first = await f.run(root, "search", { provider: "arxiv", query: "id:2512.01836" });
  assert.equal(first.outcome, "completed", first.summary);
  const mixed = await f.run(root, "search", { provider: "arxiv", query: "arXiv:2512.01836 OR 2501.17763v1" });
  assert.equal(f.transport.count, 3, "a lookup naming an identifier without a version is not answered from a saved result");
  for (const result of [first, mixed]) assert.doesNotMatch(result.summary, /Reused saved result/);
  // The same identifiers, each with its version, in other written forms are the same lookup, answered from its saved result.
  const versioned = await f.run(root, "search", { provider: "arxiv", query: "id:2512.01836v1" });
  const again = await f.run(root, "search", { provider: "arxiv", query: "arXiv:2512.01836v1" });
  assert.equal(f.transport.count, 4, "the same lookup of versioned identifiers is answered from its saved result");
  assert.doesNotMatch(versioned.summary, /Reused saved result/);
  assert.match(again.summary, /Reused saved result .*; no request was sent/);
  assert.match(again.summary, /identifier lookup \(id_list\)/);
  assert.match(again.output!, /^Query: arXiv:2512\.01836v1$/m, "the saved listing names the query as written");
});

test("M9 review (F4): one identifier lookup takes at most 50 identifiers, the most records a search returns, and names those it did not look up; it says that maxResults is not used; an address too long to send is said to be too long", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, arxivApi, { cacheRoot: null });
  const ids = Array.from({ length: 60 }, (_, k) => `2501.${10001 + k}`);
  const capped = await f.run(root, "search", { provider: "arxiv", query: ids.join(" "), maxResults: 5 });
  assert.equal(capped.outcome, "completed", capped.summary);
  const url = new URL(f.transport.calls.at(-1)!.url);
  assert.deepEqual(url.searchParams.get("id_list")!.split(","), ids.slice(0, 50), "the first 50, in the order written");
  assert.equal(url.searchParams.get("max_results"), "50");
  assert.match(capped.summary, /^arXiv returned 50 records of 50 available for the identifiers;/);
  assert.ok(capped.summary.includes(`The query names 60 arXiv identifiers; one identifier lookup takes at most 50, so the first 50 were looked up and these 10 were not: ${ids.slice(50).join(", ")}. `), capped.summary);
  assert.match(capped.summary, /maxResults \(5\) is not used by an identifier lookup, which returns one record per identifier\./);
  assert.match(capped.output!, /^Not looked up \(one lookup takes at most 50 identifiers\): 2501\.10051, .*2501\.10060\.$/m, "the saved listing names them too");
  // Without maxResults nothing is said about it; 50 identifiers are one lookup.
  const fifty = await f.run(root, "search", { provider: "arxiv", query: ids.slice(0, 50).join(", ") });
  assert.doesNotMatch(fifty.summary, /maxResults|were not looked up|not looked up/, fifty.summary);
  // Identifiers long enough that 45 of them make an address over the 8,192 characters the download client accepts: not sent, and
  // the result says why (the client's own error names an official endpoint, which is not the reason).
  const long = Array.from({ length: 45 }, (_, k) => `${"a".repeat(170)}${String.fromCharCode(97 + (k % 26))}${String.fromCharCode(97 + Math.floor(k / 26))}/${1000001 + k}`);
  const before = f.transport.count;
  const tooLong = await f.run(root, "search", { provider: "arxiv", query: long.join(" ") });
  assert.equal(tooLong.outcome, "not_obtained", tooLong.summary);
  assert.equal(f.transport.count, before, "nothing was sent");
  assert.match(tooLong.summary, /^Not obtained: the arxiv identifier lookup: not sent \(its address is too long\)\. A registered safety limit applied \(download-and-unpack-safety\): the download client accepts request addresses of at most 8,192 characters, so this one, of [\d,]+, was not sent\. This is not evidence that the paper or result does not exist\. Fewer identifiers in one lookup may fit within that length\./);
  assert.doesNotMatch(tooLong.summary, /official addresses|official HTTPS endpoint|no request could be completed/);
  const longQuery = await f.run(root, "search", { provider: "arxiv", query: `all:${"word ".repeat(2000).trim()}` });
  assert.equal(longQuery.outcome, "not_obtained", longQuery.summary);
  assert.match(longQuery.summary, /^Not obtained: the arxiv search: not sent \(its address is too long\)\..*A shorter query may fit within that length\./);
  assert.equal(f.transport.count, before, "nothing was sent");
});

test("M9 review (check registry, decision D7 kept): the identifier lookup rewrites no parameter, so it writes no local note: the checked search entry keeps the query and maxResults as written, and the result says how it was sent; acquire keeps arXiv:<id> as written (no note) and notes an address read with its scheme", async t => {
  const offered = ["search", "acquire"] as const;
  for (const query of ["id:2512.01836", "2512.01836", "https://arxiv.org/abs/2512.01836", "arXiv:2512.01836 OR 2501.17763v1"]) {
    const [entry] = checkToolEntries([{ tool: "search", provider: "arxiv", query, maxResults: 5 }], [...offered]);
    assert.deepEqual([entry.executable, entry.params.query, entry.params.maxResults, entry.adjustments], [true, query, 5, []], query);
  }
  const [prefixed, schemeless] = checkToolEntries([{ tool: "acquire", url: "arXiv:2512.01836" }, { tool: "acquire", url: "arxiv.org/abs/2512.01836" }], [...offered]);
  assert.deepEqual([prefixed.params.url, prefixed.adjustments], ["arXiv:2512.01836", []], "the parser reads arXiv:<id> as written: nothing is rewritten, nothing noted");
  assert.deepEqual([schemeless.params.url, schemeless.adjustments.map(item => [item.checkId, item.detail])], ["https://arxiv.org/abs/2512.01836", [["tool-parameter-alias", "the address was read as https://arxiv.org/abs/2512.01836"]]]);
  // What the lookup did is in the result of every lookup instead (the endpoint, and that maxResults is not used).
  const root = await task(t);
  const f = await toolsFixture(t, arxivApi, { cacheRoot: null });
  const result = await f.run(root, "search", { provider: "arxiv", query: "id:2512.01836", maxResults: 5 });
  assert.match(result.summary, /sent as arXiv's identifier lookup \(id_list\), not as a search\. maxResults \(5\) is not used by an identifier lookup, which returns one record per identifier\./);
  // Flow 1.5.0 (F3; tools.searchOutput.test.ts): the output names the lookup and the identifiers it took; the request address (the
  // endpoint) is in the saved results, which the output names, and no longer in the output.
  assert.match(result.output!, /^Identifier lookup \(id_list\): 2512\.01836\.$/m);
  assert.doesNotMatch(result.output!, /^Request: /m);
  const saved = await new FileRunStore(root).readText(result.files!.find(file => file.endsWith("/results.md"))!);
  assert.match(saved, /^Request: https:\/\/export\.arxiv\.org\/api\/query\?id_list=2512\.01836&max_results=1$/m);
});

test("M9 F4: the lookup of one identifier is the application's own (arxivMetadataUrl); an identifier arXiv answers with an unreadable entry is named beside that entry; a lookup over the size limit points to fewer identifiers", async t => {
  const root = await task(t);
  // Imported here, so that a build without these helpers still runs the other tests of this file (the pre-change runs).
  const { arxivIdentifiersOnly, arxivIdListUrl } = await import("../../src/lightweight/tools/sources.js");
  assert.equal(arxivIdListUrl(["2512.01836"]), arxivMetadataUrl("2512.01836"));
  assert.equal(arxivIdListUrl(["hep-th/9711200"]), arxivMetadataUrl("hep-th/9711200"));
  assert.equal(arxivIdentifiersOnly("OR"), null);
  assert.equal(arxivIdentifiersOnly("id:2512.01836 AND id:2501.17763"), null, "AND is not a separator of identifiers");
  assert.equal(arxivIdentifiersOnly("grid:2512.01836"), null);
  assert.equal(arxivIdentifiersOnly("\"2512.01836\""), null, "a quoted phrase stays a search");
  // arXiv's answer for an identifier it cannot give is an error entry, not a record of the paper.
  const errorEntry = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>1</opensearch:totalResults><entry><id>https://arxiv.org/api/errors#incorrect_id</id><title>Error</title><summary>incorrect id</summary></entry></feed>`;
  const f = await toolsFixture(t, () => ({ body: errorEntry }), { cacheRoot: null });
  const result = await f.run(root, "search", { provider: "arxiv", query: "2512.01836v9" });
  assert.equal(result.outcome, "completed", result.summary);
  assert.match(result.summary, /^arXiv returned 0 records of 1 available for the identifiers; titles, authors, dates, identifiers and abstracts only, not full text\. The query names arXiv identifiers only/);
  assert.match(result.summary, /Not among the records returned: 2512\.01836v9\. 1 record of the response could not be read and is not listed\./);
  const over = await toolsFixture(t, () => ({ body: "x", headers: { "content-length": String(17 * MiB) } }), { cacheRoot: null });
  const large = await over.run(root, "search", { provider: "arxiv", query: "id:2512.01836 id:2501.17763" });
  assert.equal(large.outcome, "not_obtained", large.summary);
  assert.match(large.summary, /^Not obtained: the arxiv identifier lookup: refused by the download size limit \(the server answered HTTP 200\) after 1 attempt\./);
  assert.match(large.summary, /Fewer identifiers in one lookup may be within the limit\. The query names arXiv identifiers only/);
});

test("M9 F5: an INSPIRE citation search that names the cited work other than by its record number or its arXiv identifier is sent unchanged, and the result says INSPIRE may not have read it as a citation search; refersto:recid is sent without the note (refersto:arxiv: is sent by record number from definition 0.6.0: tools.m11aSources.test.ts)", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, () => ({ body: inspireJson([{ id: "3000001", title: "Synthetic unrelated record" }], 25_074) }), { cacheRoot: null });
  for (const query of ["refersto:eprint:2512.01836", "refersto:doi:10.1000/x and t synthetic", "refersto:2512.01836"]) {
    const result = await f.run(root, "search", { provider: "inspire", query });
    assert.equal(result.outcome, "completed", `${query}: ${result.summary}`);
    const url = f.transport.calls.at(-1)!.url;
    assert.equal(new URL(url).searchParams.get("q"), query, `${query}: sent unchanged`);
    assert.match(result.summary, /INSPIRE may not have read "refersto:[^"]+" as a citation search: it names the cited work other than by its INSPIRE record number \(refersto:recid:<number>; the number ends each INSPIRE link in the results\)\. The query was sent as written; the tool does not check how INSPIRE read it\./, query);
  }
  // The encoding of the query parameter is that of every query: a colon is %3A, as in the citation search by record number.
  assert.match(f.transport.calls[0].url, /[?&]q=refersto%3Aeprint%3A2512\.01836&/);
  for (const query of ["refersto:recid:3088146", "refersto:recid:12 and t synthetic", "t synthetic", "a someone"]) {
    const result = await f.run(root, "search", { provider: "inspire", query });
    assert.equal(new URL(f.transport.calls.at(-1)!.url).searchParams.get("q"), query);
    assert.doesNotMatch(result.summary, /may not have read/, query);
  }
  // Two such terms are named together; a term by record number beside them is not named.
  const two = await f.run(root, "search", { provider: "inspire", query: "refersto:eprint:2512.01836 or refersto:recid:7 or refersto:doi:10.1000/x" });
  assert.match(two.summary, /INSPIRE may not have read "refersto:eprint:2512\.01836" and "refersto:doi:10\.1000\/x" as citation searches: they name the cited work other than by its INSPIRE record number/);
  // A citation search that is not obtained keeps the note beside the failure; arXiv is never given it.
  const failing = await toolsFixture(t, () => ({ status: 503, body: "" }), { cacheRoot: null, retryDelaysMs: [] });
  const down = await failing.run(root, "search", { provider: "inspire", query: "refersto:eprint:2512.01836" });
  assert.equal(down.outcome, "not_obtained", down.summary);
  assert.match(down.summary, /HTTP 503 \(service unavailable\) after 1 attempt\..*INSPIRE may not have read "refersto:eprint:2512\.01836" as a citation search/);
  const arxiv = await toolsFixture(t, arxivApi, { cacheRoot: null });
  assert.doesNotMatch((await arxiv.run(root, "search", { provider: "arxiv", query: "refersto:arxiv:2512.01836" })).summary, /may not have read/);
});

test("M9 F2: read_file reads valid UTF-8 text with a few control characters, NUL among them, as text; a NUL is shown as U+2400 and the result says so; the reading record is a text reading", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  // Like the text of a PDF whose mathematical glyphs came out as control characters (M9: 2 NUL and 58 other C0 characters in 69,922).
  const text = `----- PDF page 1 of 1 -----\n${FIXTURE}: a line with \u0012x\u0013 delimiters\nNUL here:\u0000 end\nlast line\u0000\n`;
  await store.writeText("sources/extract-synthetic/text/pdf-text.txt", Buffer.from(text, "utf8"));
  const f = await toolsFixture(t, () => ({ body: "" }), { cacheRoot: null });
  const read = await f.run(root, "read_file", { path: "sources/extract-synthetic/text/pdf-text.txt" });
  assert.equal(read.outcome, "completed", read.summary);
  assert.match(read.summary, /^Supplied sources\/extract-synthetic\/text\/pdf-text\.txt, all 4 lines; each line is shown after its line number and "\|", which are not part of the file\. It is read as text: valid UTF-8 with 4 control characters in \d+ characters; its 2 NUL characters are shown as ␀ \(U\+2400\)\.$/);
  assert.ok(/NUL here:␀ end\n\d\| last line␀\n/.test(read.output!), read.output);
  assert.ok(read.output!.includes("\u0012x\u0013"), "other control characters are shown as they are");
  assert.ok(!read.output!.includes("\u0000"), "no NUL reaches the request");
  const [record] = await readReadingRecords(store);
  assert.deepEqual([record.representation, record.totalLines, record.startLine, record.endLine], ["text", 4, 1, 4]);
  // A text without NUL gives no such sentence.
  await store.writeText("working/plain.txt", `${FIXTURE}\n\u0001one control character\n`);
  const plain = await f.run(root, "read_file", { path: "working/plain.txt" });
  assert.equal(plain.summary, 'Supplied working/plain.txt, all 2 lines; each line is shown after its line number and "|", which are not part of the file.');
  // M9 wording (defect list F14): the listing of the task root reads as a sentence (M13a, the ruling on N21: final/ is named as well).
  const listed = await f.run(root, "list_files", {});
  assert.match(listed.output!, /^The task directory \(service records, final\/ with the local part of the Final Report, and engine lock and temporary files are not listed\):\n/);
  assert.match((await f.run(root, "list_files", { path: "working" })).output!, /^Directory working:\n- working\/plain\.txt /);
});

test("M9 F2: binary is a binary name or signature, or control characters and sequences of bytes that are not UTF-8 above one in ten; the result of read_file says which", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const cases: [string, Buffer, RegExp][] = [
    ["working/blob.bin", Buffer.from([0x61, 0x62]), /\(its name ends in \.bin\)/],
    ["working/latin1.txt", Buffer.from([0x61, 0xe9, 0x62, 0x0a]), /\(sequences of bytes that are not UTF-8 make up 1 of its 4 characters, more than one in ten\)/],
    ["working/utf16.txt", Buffer.from(`${FIXTURE}\n`, "utf16le"), /\(control characters make up \d+ of its \d+ characters, more than one in ten\)/],
    ["working/mixed.txt", Buffer.from([0x61, 0x00, 0xff, 0x0a]), /\(control characters and sequences of bytes that are not UTF-8 make up 2 of its 4 characters, more than one in ten\)/],
    ["working/packed", tar([{ name: "notes.txt", content: `${FIXTURE}\n` }]), /\(it is a tar archive\)/],
    ["working/bundle", Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.from(`${FIXTURE} stored as plain text\n`.repeat(20))]), /\(it is a zip archive\)/],
    ["working/document", Buffer.from(`%PDF-1.4\n% ${FIXTURE}\n`), /\(it starts as a PDF\)/],
  ];
  const f = await toolsFixture(t, () => ({ body: "" }), { cacheRoot: null });
  for (const [relative, bytes, reason] of cases) {
    await store.writeText(relative, bytes);
    assert.equal(fileTypeOf(relative, bytes), "binary", relative);
    const result = await f.run(root, "read_file", { path: relative });
    assert.equal(result.outcome, "completed", relative);
    assert.match(result.summary, new RegExp(`^${relative.replace(/[./]/g, "\\$&")} is a binary file of [\\d,]+ bytes `), relative);
    assert.match(result.summary, reason, `${relative}: ${result.summary}`);
  }
  // The rule itself: valid UTF-8 at or below one control character in ten is text by its name's type; above, binary.
  const tenth = Buffer.from(`${"a".repeat(9)}\u0000`);
  assert.equal(fileTypeOf("notes/tenth.txt", tenth), "text", "one control character in ten");
  assert.equal(fileTypeOf("notes/more.txt", Buffer.from(`${"a".repeat(8)}\u0000\u0000`)), "binary", "two in ten");
  assert.equal(fileTypeOf("table.csv", Buffer.from("x,y\n1,\u00002\n3,4\n5,6\n")), "data", "a data file stays a data file");
  assert.equal(fileTypeOf("notes/escape.txt", Buffer.from(`${"\u001b[1m".repeat(50)}text\t\r\n\f\v`)), "text", "tab, line feed, carriage return, form feed, vertical tab and escape are not counted");
  assert.equal(fileTypeOf("notes/c1.txt", Buffer.from(`${"a".repeat(8)}\u0085\u009f`)), "binary", "C1 control characters count");
  assert.equal(fileTypeOf("notes/odd.txt", Buffer.from([...Buffer.from("a".repeat(8)), 0x00, 0xfe])), "binary", "a NUL and a byte that is not UTF-8 together: two in ten");
  assert.equal(fileTypeOf("notes/replacement.txt", Buffer.from("�".repeat(20))), "text", "U+FFFD written in the file is a character, not a byte that is not UTF-8");
});

test("M9 F2: text with a few sequences of bytes that are not UTF-8 (a Latin-1 accent in UTF-8 text) is read as text, each shown as U+FFFD, and the result and the materials say so", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const bytes = Buffer.concat([Buffer.from(`${FIXTURE}: caf`), Buffer.from([0xe9]), Buffer.from(" au lait\nsecond line with a NUL\u0000 and an accent "), Buffer.from([0xe8]), Buffer.from("\n")]);
  assert.equal(fileTypeOf("uploads/notes.tex", bytes), "text");
  await store.writeText("uploads/notes.tex", bytes);
  const f = await toolsFixture(t, () => ({ body: "" }), { cacheRoot: null });
  const read = await f.run(root, "read_file", { path: "uploads/notes.tex" });
  assert.equal(read.outcome, "completed", read.summary);
  assert.match(read.summary, /^Supplied uploads\/notes\.tex, all 2 lines; each line is shown after its line number and "\|", which are not part of the file\. It is read as text: UTF-8 with 1 control character and 2 sequences of bytes that are not UTF-8 in \d+ characters; its 1 NUL character is shown as ␀ \(U\+2400\) and each sequence that is not UTF-8 is shown as � \(U\+FFFD\)\.$/);
  assert.ok(read.output!.includes("caf� au lait\n2| second line with a NUL␀ and an accent �\n"), read.output);
  const [record] = await readReadingRecords(store);
  assert.deepEqual([record.representation, record.totalLines], ["text", 2]);
  const file = { path: "uploads/notes.tex", bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf("uploads/notes.tex", bytes) };
  const item: MaterialItem = { key: file.path, level: 2, role: "user_file", label: "User file", file, provide: "full", shrinkTo: null, listed: false };
  const full = renderItem(item, "full", null);
  assert.match(full.text, /\(text file, [\d,]+ bytes, 2 lines, 1 NUL character shown as ␀ \(U\+2400\), 2 sequences of bytes that are not UTF-8 shown as � \(U\+FFFD\); complete\)/);
  assert.ok(full.text.includes("caf� au lait\n"), full.text);
});

test("M9 review (F2): a sequence that is not UTF-8 counts as the UTF-8 decoder shows it, one per U+FFFD it gives: adjacent bad bytes count one each, so the rule reaches one in ten sooner than one per whole bad run would", async () => {
  const { textFacts, binaryReason } = await import("../../src/lightweight/materials.js");
  const decoded = (bytes: number[]) => [...Buffer.from(bytes).toString("utf8")].filter(character => character === "�").length;
  // [bytes, U+FFFD the decoder gives]: a lone byte, adjacent Latin-1 accents, an overlong form, a surrogate, a truncated sequence.
  for (const [bytes, replacements] of [[[0xe9], 1], [[0xe9, 0xe9], 2], [[0xc0, 0xaf], 2], [[0xed, 0xa0, 0x80], 3], [[0xe2, 0x82], 1], [[0xf0, 0x9f, 0x98], 1], [[0x80, 0x80, 0x80], 3]] as [number[], number][]) {
    assert.equal(decoded(bytes), replacements, bytes.join(" "));
    const facts = textFacts(Buffer.concat([Buffer.from("a"), Buffer.from(bytes), Buffer.from("b")]));
    assert.equal(facts.notUtf8, replacements, `${bytes.join(" ")}: counted as the decoder shows it`);
  }
  // 17 ASCII characters and two adjacent bad bytes: 2 of 19 characters, so binary (one per whole bad run would be 1 of 18, text).
  assert.match(binaryReason("notes.txt", Buffer.concat([Buffer.from("a".repeat(17)), Buffer.from([0xe9, 0xe9])])) ?? "", /sequences of bytes that are not UTF-8 make up 2 of its 19 characters/);
  assert.equal(binaryReason("notes.txt", Buffer.concat([Buffer.from("a".repeat(18)), Buffer.from([0xe9, 0xe9])])), null);
});

test("M9 F2: request materials use the same rule: a text file with a NUL goes as text with the NUL shown as U+2400 and said so in its description", () => {
  const bytes = Buffer.from(`${FIXTURE}: one NUL\u0000 in a line\nsecond line\n`);
  const file = { path: "sources/extract-synthetic/text/pdf-text.txt", bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf("sources/extract-synthetic/text/pdf-text.txt", bytes) };
  assert.equal(file.fileType, "text");
  const item: MaterialItem = { key: file.path, level: 2, role: "source_file", label: "Task source file", file, provide: "full", shrinkTo: null, listed: false };
  const full = renderItem(item, "full", null);
  assert.equal(full.delivery, "provided");
  assert.ok(full.text.includes("one NUL␀ in a line\n") && !full.text.includes("\u0000"), full.text);
  assert.match(full.text, /\(text file, [\d,]+ bytes, 2 lines, 1 NUL character shown as ␀ \(U\+2400\); complete\)/);
  const range = renderItem({ ...item, level: 3, provide: { lines: [1, 1] } }, { lines: [1, 1] }, null);
  assert.ok(range.text.includes("one NUL␀ in a line\n") && !range.text.includes("\u0000"), range.text);
  const log = { ...file, path: "working/run.log", fileType: fileTypeOf("working/run.log", bytes) };
  assert.equal(log.fileType, "log");
  const logged = renderItem({ ...item, key: log.path, file: log }, "full", null);
  assert.ok(logged.text.includes("one NUL␀ in a line\n") && !logged.text.includes("\u0000"), logged.text);
  // A binary file is still shown as hex.
  assert.match(binaryExcerpt("plot.png", Buffer.from([0, 1, 2])).text, /00 01 02/);
});

test("M9 F6: a download over its size limit names the size announced, the limit and the other ways to the paper, and does not open with the refused response's HTTP status", async t => {
  const root = await task(t);
  // Versioned identifiers: no version lookup is sent first (M11a, definition 0.6.0; tools.m9OtherFlow.test.ts).
  const oversized: Answer = { body: "x", headers: { "content-length": "37966760" } };
  const expectRefusal = (summary: string, what: string) => {
    assert.match(summary, new RegExp(`^Not obtained: arXiv 2512\\.01836v1 \\(${what}\\): refused by the download size limit \\(the server answered HTTP 200\\) after 1 attempt\\.`), summary);
    assert.match(summary, /A registered safety limit applied \(file-size-and-disk-protection\): the response exceeds the download size limit \(payload_too_large_or_invalid_length\): the server announced 37,966,760 bytes \(36\.21 MiB\), more than the 16 MiB one download may hold, so none of it was used\./, summary);
    assert.doesNotMatch(summary, /: HTTP 200 \(/, summary);
    assert.match(summary, /The user can upload the original file to this task \(Upload Source\)/, summary);
  };
  // The TeX source, asked for or by default: the PDF is the other representation.
  for (const representation of ["tex", undefined]) {
    const f = await toolsFixture(t, () => oversized, { cacheRoot: null });
    const result = await f.run(root, "acquire", { url: "2512.01836v1", ...(representation ? { representation } : {}) });
    assert.equal(result.outcome, "not_obtained", result.summary);
    assert.deepEqual(result.limits, ["file-size-and-disk-protection"]);
    assert.equal(f.transport.count, 1, "nothing else is requested behind the model's back");
    expectRefusal(result.summary, "TeX source");
    assert.match(result.summary, /Its PDF may be within the limit: acquire it with representation pdf\./);
  }
  // The PDF asked for: the TeX source is the other representation.
  {
    const f = await toolsFixture(t, () => oversized, { cacheRoot: null });
    const result = await f.run(root, "acquire", { url: "2512.01836v1", representation: "pdf" });
    expectRefusal(result.summary, "PDF");
    assert.match(result.summary, /Its TeX source may be within the limit: acquire it with representation tex\./);
  }
  // The PDF after a missing TeX source: no other representation is offered, the upload is.
  {
    const f = await toolsFixture(t, url => (url.includes("/src/") ? { status: 404, body: "missing" } : oversized), { cacheRoot: null, pdfExtractor: fakePdfExtractor(["page"]) });
    const result = await f.run(root, "acquire", { url: "2512.01836v1" });
    expectRefusal(result.summary, "PDF");
    assert.doesNotMatch(result.summary, /may be within the limit/);
    assert.match(result.summary, /The TeX source is not available \(HTTP 404/);
  }
  // A response without a length that grows past the limit (a smaller limit through the test seam).
  {
    const f = await toolsFixture(t, () => ({ body: sourceArchive() }), { cacheRoot: null, acquisitionLimits: { maxResponseBytes: 100 } });
    const result = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
    assert.equal(result.outcome, "not_obtained", result.summary);
    assert.match(result.summary, /refused by the download size limit \(the server answered HTTP 200\)/);
    assert.match(result.summary, /the response exceeds the download size limit \(payload_too_large\): it went past the 100 bytes one download may hold, so none of it was used\./, result.summary);
  }
  // A search response over the limit: fewer results is the other way.
  {
    const f = await toolsFixture(t, () => ({ body: "{}", headers: { "content-length": String(20 * MiB) } }), { cacheRoot: null });
    const result = await f.run(root, "search", { provider: "inspire", query: "t synthetic", maxResults: 50 });
    assert.equal(result.outcome, "not_obtained", result.summary);
    assert.match(result.summary, /^Not obtained: the inspire search: refused by the download size limit \(the server answered HTTP 200\) after 1 attempt\./, result.summary);
    assert.match(result.summary, /the server announced 20,971,520 bytes \(20 MiB\), more than the 16 MiB one download may hold/);
    assert.match(result.summary, /Fewer results \(maxResults\) may be within the limit\./);
  }
});

test("M9 F6: the limit a refusal names is the one that applied: what was left of the operation's budget when that was less than one download may hold; a length that is not a number is said so", async t => {
  const root = await task(t);
  // Budget 1,500 bytes, one download 1,000 (the test seam lowers the limits): the missing TeX source used 700, so the PDF could hold 800.
  const f = await toolsFixture(t, url => (url.includes("/src/") ? { status: 404, body: "m".repeat(700) } : { body: "x", headers: { "content-length": "900" } }),
    { cacheRoot: null, acquisitionLimits: { maxResponseBytes: 1000, maxTotalBytes: 1500 } });
  const result = await f.run(root, "acquire", { url: "2512.01836v1" });
  assert.equal(result.outcome, "not_obtained", result.summary);
  assert.match(result.summary, /^Not obtained: arXiv 2512\.01836v1 \(PDF\): refused by the download size limit \(the server answered HTTP 200\) after 1 attempt\./);
  assert.match(result.summary, /\(payload_too_large_or_invalid_length\): the server announced 900 bytes, more than the 800 bytes left of the operation's download budget of 1,500 bytes \(one download may hold 1,000 bytes\), so none of it was used\./, result.summary);
  // A length that is not a number of bytes.
  const g = await toolsFixture(t, () => ({ body: "x", headers: { "content-length": "many" } }), { cacheRoot: null });
  const invalid = await g.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
  assert.equal(invalid.outcome, "not_obtained", invalid.summary);
  assert.match(invalid.summary, /the response was refused by the download size limit \(payload_too_large_or_invalid_length\): the length the server announced \("many"\) is not a number of bytes, and a download may hold 16 MiB, so none of it was used\./, invalid.summary);
  assert.match(invalid.summary, /Its PDF may be within the limit: acquire it with representation pdf\./);
  // Other failures keep their own wording and offer no other representation.
  const h = await toolsFixture(t, () => ({ status: 403, body: "forbidden" }), { cacheRoot: null });
  const refused = await h.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
  assert.match(refused.summary, /^Not obtained: arXiv 2512\.01836v1 \(TeX source\): HTTP 403 after 1 attempt\./);
  assert.doesNotMatch(refused.summary, /may be within the limit|download size limit/);
});

test("M9 F4: the search description tells the model how identifiers are looked up", () => {
  const { toolList } = toolCapabilityLists(["search"]);
  assert.match(toolList, /At arXiv, a query that names arXiv identifiers only \(each bare, as arXiv:<id> or as id:<id>, separated by spaces, commas or OR\) is sent as arXiv's identifier lookup, which returns one record per identifier with the version arXiv names\./);
  assert.doesNotMatch(toolList, /\d{4}\.\d{4,5}/, "the description names no paper");
});
