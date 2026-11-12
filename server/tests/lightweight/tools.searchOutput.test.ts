// Flow 1.5.0 (M287 part B, F3; owner-approved scope 2026-10-29): the output a search returns, which every later request of the
// stage carries again, is the search's own short listing: the request address is left out, an abstract of at most
// SEARCH_LISTING_LIMITS.abstractWholeUpTo characters (Unicode code points, white space read as one space) is shown whole with its
// line breaks, and a longer one is cut at a word boundary within its first abstractCharacters characters with a mark naming how
// many characters follow and the lines of the saved results that hold it whole; one line after "Records:" states the rule and
// names the saved file. The saved results (sources/search-<provider>-<tag>/results.md) stay the complete listing, byte for byte
// what the tool wrote before (decision D21: referenceMatch.ts parseSearchListing reads them). A user's search gets the same
// output. Offline: the deny-network shim is loaded and every response is injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { parseSearchListing } from "../../src/lightweight/referenceMatch.js";
import { toolCapabilityLists } from "../../src/lightweight/toolRequests.js";
import * as sources from "../../src/lightweight/tools/sources.js";
import type { ToolResult } from "../../src/lightweight/toolRounds.js";
import { atomFeed, FIXTURE, inspireJson, toolsFixture } from "./helpers/sourceFixtures.js";
import { newTask } from "./helpers/taskFixture.js";

const task = async (t: TestContext) => (await newTask(t)).root;
// The constants of the short listing (read through the module, so that this file loads on the code before F3 and fails there).
const LIMITS = (sources as unknown as { SEARCH_LISTING_LIMITS?: { abstractCharacters: number; abstractWholeUpTo: number } }).SEARCH_LISTING_LIMITS
  ?? { abstractCharacters: 250, abstractWholeUpTo: 300 };
const points = (text: string) => Array.from(text);
const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
const words = (count: number, stem: string) => Array.from({ length: count }, (_, index) => `${stem}${String(index + 1).padStart(2, "0")}`).join(" ");
/** An abstract of exactly `length` characters after white space is read as one space: words of five letters and a space. */
const exactly = (length: number) => { const text = "abcd ".repeat(Math.ceil(length / 5)).slice(0, length); return text.endsWith(" ") ? `${text.slice(0, -1)}e` : text; };

/** The saved results of a search result, and their lines (numbered from 1 as read_file numbers them). */
async function savedOf(root: string, result: ToolResult): Promise<{ saved: string; text: string; lines: string[] }> {
  assert.equal(result.outcome, "completed", result.summary);
  const saved = result.files!.find(file => file.endsWith("/results.md"))!;
  const text = await fs.readFile(path.join(root, saved), "utf8");
  return { saved, text, lines: text.split("\n") };
}

/**
 * Checks one long abstract as the output shows it: a prefix of the abstract read with single spaces, of at most abstractCharacters
 * characters, ending where the next word would pass the bound (inside a word only when the first abstractCharacters + 1 characters
 * hold no space); the mark names the saved file, the lines of the saved results that hold "Abstract: <the abstract>" whole, and how
 * many characters of the saved abstract follow the cut.
 */
function assertCut(output: string, saved: { saved: string; lines: string[] }, original: string): void {
  const whole = original.trim();
  const at = saved.lines.findIndex(line => line === `Abstract: ${whole.split("\n")[0]}`);
  assert.ok(at >= 0, "the saved results hold the abstract");
  const span = whole.split("\n").length;
  assert.equal(saved.lines.slice(at, at + span).join("\n"), `Abstract: ${whole}`, "the saved results hold it whole");
  const lines = span === 1 ? `line ${at + 1}` : `lines ${at + 1}-${at + span}`;
  const mark = new RegExp(`^Abstract: (.*) \\[the abstract is cut here: ([\\d,]+) more characters are in ${saved.saved.replace(/[.]/g, "\\.")}, ${lines}\\]$`, "m");
  const found = mark.exec(output);
  assert.ok(found, `the cut abstract and its mark (${lines}) in:\n${output}`);
  const [shown, more] = [found[1], Number(found[2].replaceAll(",", ""))];
  const single = points(collapse(whole));
  assert.ok(points(shown).length <= LIMITS.abstractCharacters, `${points(shown).length} characters shown`);
  assert.equal(single.slice(0, points(shown).length).join(""), shown, "a prefix of the abstract read with single spaces");
  const head = single.slice(0, LIMITS.abstractCharacters + 1);
  const boundary = head.lastIndexOf(" ");
  assert.equal(points(shown).length, boundary > 0 ? boundary : LIMITS.abstractCharacters, "cut at the last word boundary within the bound, inside a word only without one");
  const tail = points(whole).slice(-more).join("");
  assert.ok(more > 0 && !/^\s/.test(tail), "the count starts at the first character after the cut");
  assert.equal(collapse(`${shown}${boundary > 0 ? " " : ""}${tail}`), collapse(whole), "the shown part and the counted rest make up the saved abstract");
}

test("F3 (flow 1.5.0): an arXiv search's output leaves out the request address, keeps a short abstract whole with its line breaks and cuts a long one at a word boundary with a mark naming the saved file and its lines; the saved results stay the complete listing", async t => {
  const root = await task(t);
  const short = `${FIXTURE}\nComplete first line.\nComplete second line.`;
  const long = `${FIXTURE} opening sentence.\nA second   line with ${words(30, "alpha")}\n${words(30, "omega")} closing.`;
  const f = await toolsFixture(t, () => ({ body: atomFeed([{ id: "2101.00201v1", title: "Short abstract", summary: short }, { id: "2101.00202v2", title: "Long abstract", summary: long },
    { id: "2101.00203v1", title: "No abstract" }], 40) }));
  const result = await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 3 });
  const saved = await savedOf(root, result);
  const output = result.output!;
  // The saved results: the complete listing (the request address and every abstract whole).
  assert.match(saved.text, /^Request: https:\/\/export\.arxiv\.org\/api\/query\?/m);
  assert.ok(saved.text.includes(`Abstract: ${long.trim()}\n`), "the long abstract whole in the saved results");
  assert.notEqual(output, saved.text);
  // The output: no request address; the rule and the saved file named once, right after "Records:".
  assert.doesNotMatch(output, /^Request: /m);
  const lines = output.split("\n");
  const records = lines.findIndex(line => line.startsWith("Records: "));
  assert.equal(lines[records + 1], `Shown here: abstracts of up to ${LIMITS.abstractWholeUpTo} characters whole, longer ones cut at a word boundary within their first ${LIMITS.abstractCharacters} characters where marked; the request address and every abstract whole are in ${saved.saved} (read_file reads it).`);
  assert.equal(lines[0], "# arXiv search results");
  // Every other line of the saved results is in the output, in the same order: only the address is left out and the long abstract cut.
  const kept = saved.lines.filter(line => !line.startsWith("Request: ") && !long.trim().split("\n").some(part => line === part || line === `Abstract: ${part}`));
  assert.deepEqual(lines.filter(line => !line.startsWith("Shown here: ") && !line.startsWith(`Abstract: ${FIXTURE} opening`)), kept);
  assert.ok(output.includes(`Abstract: ${short}\n`), "a short abstract whole, with its line breaks");
  assert.ok(output.includes("Abstract: (none returned)\n"));
  assertCut(output, saved, long);
  // The summary keeps its words and says that one abstract is cut in the output.
  assert.match(result.summary, /^arXiv returned 3 records of 40 available for the query; titles, authors, dates, identifiers and abstracts only, not full text, and not an exhaustive search\. Saved as sources\/search-arxiv-[0-9a-f]{8}\/results\.md\. 1 abstract longer than 300 characters is cut in the output where marked; the saved results hold it whole\.$/);
  // read_file supplies the lines the mark names: the abstract whole.
  const at = saved.lines.findIndex(line => line.startsWith(`Abstract: ${FIXTURE} opening`)) + 1;
  const read = await f.run(root, "read_file", { path: saved.saved, startLine: at, endLine: at + 2 });
  assert.equal(read.outcome, "completed", read.summary);
  assert.ok(read.output!.includes(`| Abstract: ${FIXTURE} opening sentence.\n`) && read.output!.includes(`| ${words(30, "omega")} closing.\n`), read.output);
  // The records the reference matching reads are the same from the saved results as before (decision D21).
  assert.deepEqual(parseSearchListing(saved.text).map(record => [record.arxiv, record.abstract]), [["2101.00201v1", true], ["2101.00202v2", true], ["2101.00203v1", false]]);
});

test("F3 (flow 1.5.0): the bounds count Unicode code points after white space is read as one space; exactly the whole-up-to bound stays whole, one more is cut; one word longer than the bound is cut inside it; INSPIRE and a user's search give the same output", async t => {
  const root = await task(t);
  const symbol = "\u{1D4AA}";
  const abstracts = {
    exactly: exactly(LIMITS.abstractWholeUpTo),
    oneMore: exactly(LIMITS.abstractWholeUpTo + 1),
    spaced: `${exactly(LIMITS.abstractWholeUpTo - 20)}${"\n  ".repeat(20)}end`,
    oneWord: `${"x".repeat(LIMITS.abstractWholeUpTo + 100)} tail`,
    astral: `${symbol}${symbol}${symbol} `.repeat(70).trim(),
    astralLong: `${symbol}${symbol}${symbol} `.repeat(100).trim(),
  };
  const ids = Object.keys(abstracts);
  const body = inspireJson(Object.values(abstracts).map((abstract, index) => ({ id: String(700 + index), title: `Record ${ids[index]}`, abstract, eprint: `2101.0030${index}` })));
  const f = await toolsFixture(t, () => ({ body }));
  const result = await f.run(root, "search", { provider: "inspire", query: "t synthetic" });
  const saved = await savedOf(root, result);
  const output = result.output!;
  assert.equal(output.split("\n")[0], "# INSPIRE search results");
  assert.doesNotMatch(output, /^Request: /m);
  assert.match(output, /^Authors: the first 5 named, then how many more\.$/m, "the header lines stay");
  assert.ok(output.includes(`Abstract: ${abstracts.exactly}\n`), "exactly the bound: whole");
  assert.ok(output.includes(`Abstract: ${abstracts.spaced}\n`), "longer in UTF-16 units and line breaks, within the bound read with single spaces: whole");
  assert.ok(output.includes(`Abstract: ${abstracts.astral}\n`), "280 code points (490 UTF-16 units): whole");
  for (const key of ["oneMore", "oneWord", "astralLong"] as const) assertCut(output, saved, abstracts[key]);
  assert.match(result.summary, / 3 abstracts longer than 300 characters are cut in the output where marked; the saved results hold them whole\.$/);
  // The same request asked by the user (answered from the shared cache, the same saved file): the same short listing.
  const user = await f.run(root, "search", { provider: "inspire", query: "t synthetic" }, { requestedBy: "user" });
  assert.equal(user.outcome, "completed", user.summary);
  assert.equal(user.output, output, "a user's search gets the same output");
  assert.equal(f.transport.count, 1);
});

// The saved results of two searches, byte for byte as the tool wrote them before flow 1.5.0 (captured from the code at 748253f with
// these responses; only the line "Obtained: <time> in task <id> …" is set to a fixed text, since it names the time and the task).
const lookupFeed = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom">`
  + "<opensearch:totalResults>1</opensearch:totalResults><entry><id>http://arxiv.org/abs/2101.00401v2</id><title>Synthetic\n  record with a long abstract</title>"
  + "<updated>2021-02-03T00:00:00Z</updated><published>2021-01-02T00:00:00Z</published>"
  + `<summary>  ${FIXTURE}: ${words(25, "first")}.\n  ${words(25, "second")} &amp; more.  </summary>`
  + ["A. One", "B. Two", "C. Three", "D. Four", "E. Five", "F. Six"].map(name => `<author><name>${name}</name></author>`).join("") + "</entry></feed>";
const pageBody = JSON.stringify({ hits: { total: 9, hits: [
  { id: "800", metadata: { control_number: 800, titles: [{ title: "Synthetic   published record" }], abstracts: [{ value: `${FIXTURE}. ${words(40, "word")}.` }], arxiv_eprints: [{ value: "2101.00403" }],
    dois: [{ value: "10.1000/Golden.1" }], authors: Array.from({ length: 7 }, (_, index) => ({ full_name: `Member, Synthetic ${index + 1}` })), preprint_date: "2021-01-05",
    publication_info: [{ journal_title: "Synthetic J.", journal_volume: "12", year: 2021, artid: "000101" }] } },
  { id: "801", metadata: { control_number: 801, titles: [{ title: "Synthetic record without an abstract" }] } }] } });
const OBTAINED = /^Obtained: .*$/m;

test("F3 (flow 1.5.0): the saved results are byte for byte the listing the tool wrote before (an arXiv identifier lookup with a record not returned, an INSPIRE page 2 with long abstracts, authors, a DOI and a publication), and the reference matching reads them as before; the output is the short listing of the same records", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => ({ body: /inspirehep/.test(url) ? pageBody : lookupFeed }));
  const lookupResult = await f.run(root, "search", { provider: "arxiv", query: "2101.00401v2 2101.00402v1" });
  const pageResult = await f.run(root, "search", { provider: "inspire", query: "t synthetic", maxResults: 2, page: 2 });
  const [lookup, page] = [await savedOf(root, lookupResult), await savedOf(root, pageResult)];
  assert.equal(lookup.text.replace(OBTAINED, "Obtained: <fixed>"), GOLDEN_LOOKUP);
  assert.equal(page.text.replace(OBTAINED, "Obtained: <fixed>"), GOLDEN_PAGE);
  assert.match(lookup.text, /^Obtained: \S+ in task lw-[0-9a-f-]+ \(test transport, not a live retrieval\)$/m);
  assert.deepEqual(parseSearchListing(lookup.text).map(record => [record.arxiv, record.record, record.doi, record.abstract]), [["2101.00401v2", null, null, true]]);
  assert.deepEqual(parseSearchListing(page.text).map(record => [record.arxiv, record.record, record.doi, record.abstract]), [["2101.00403", null, "10.1000/golden.1", true], [null, "801", null, false]]);
  // The output of the same searches (the saved file's path, which names the operation, written as <saved>).
  const short = (result: ToolResult, saved: string) => result.output!.replace(OBTAINED, "Obtained: <fixed>").replaceAll(saved, "<saved>");
  assert.equal(short(lookupResult, lookup.saved), SHORT_LOOKUP);
  assert.equal(short(pageResult, page.saved), SHORT_PAGE);
  // The lines the marks name hold the abstracts whole.
  assert.match(lookup.lines.slice(12, 14).join("\n"), /^Abstract: .*first25\.\n {2}second01 .* & more\.$/);
  assert.match(page.lines[12], /^Abstract: .* word40\.$/);
});
const SHORT_LOOKUP = "# arXiv search results\n"
  + "\n"
  + "Query: 2101.00401v2 2101.00402v1\n"
  + "Identifier lookup (id_list): 2101.00401v2, 2101.00402v1.\n"
  + "Obtained: <fixed>\n"
  + "Records: 1 of 1 available; metadata and abstracts as the index returned them, not full text.\n"
  + "Shown here: abstracts of up to 300 characters whole, longer ones cut at a word boundary within their first 250 characters where marked; the request address and every abstract whole are in <saved> (read_file reads it).\n"
  + "Not among the records returned: 2101.00402v1.\n"
  + "\n"
  + "## 1. Synthetic record with a long abstract\n"
  + "arXiv 2101.00401v2 · https://arxiv.org/abs/2101.00401v2\n"
  + "Authors: A. One, B. Two, C. Three, D. Four, E. Five and 1 more (6 authors) · First version 2021-01-02 · This version 2021-02-03\n"
  + "Abstract: SYNTHETIC SOURCE-TOOL FIXTURE - NOT RESEARCH: first01 first02 first03 first04 first05 first06 first07 first08 first09 first10 first11 first12 first13 first14 first15 first16 first17 first18 first19 first20 first21 first22 first23 first24 first25. [the abstract is cut here: 232 more characters are in <saved>, lines 13-14]\n";
const SHORT_PAGE = "# INSPIRE search results\n"
  + "\n"
  + "Query: t synthetic\n"
  + "Obtained: <fixed>\n"
  + "Records: 2 of 9 available; metadata and abstracts as the index returned them, not full text.\n"
  + "Shown here: abstracts of up to 300 characters whole, longer ones cut at a word boundary within their first 250 characters where marked; the request address and every abstract whole are in <saved> (read_file reads it).\n"
  + "Authors: the first 5 named, then how many more.\n"
  + "Page 2 of the results in pages of 2: records 3-4.\n"
  + "\n"
  + "## 1. Synthetic published record\n"
  + "arXiv 2101.00403 · DOI 10.1000/golden.1 · https://inspirehep.net/literature/800\n"
  + "Authors: Member, Synthetic 1; Member, Synthetic 2; Member, Synthetic 3; Member, Synthetic 4; Member, Synthetic 5 and 2 more (7 authors) · Preprint date 2021-01-05 · Published in Synthetic J. 12 (2021) 000101\n"
  + "Abstract: SYNTHETIC SOURCE-TOOL FIXTURE - NOT RESEARCH. word01 word02 word03 word04 word05 word06 word07 word08 word09 word10 word11 word12 word13 word14 word15 word16 word17 word18 word19 word20 word21 word22 word23 word24 word25 word26 word27 word28 word29 [the abstract is cut here: 77 more characters are in <saved>, line 13]\n"
  + "\n"
  + "## 2. Synthetic record without an abstract\n"
  + "record 801 · https://inspirehep.net/literature/801\n"
  + "Abstract: (none returned)\n";
const GOLDEN_LOOKUP = "# arXiv search results\n"
  + "\n"
  + "Query: 2101.00401v2 2101.00402v1\n"
  + "Identifier lookup (id_list): 2101.00401v2, 2101.00402v1.\n"
  + "Request: https://export.arxiv.org/api/query?id_list=2101.00401v2,2101.00402v1&max_results=2\n"
  + "Obtained: <fixed>\n"
  + "Records: 1 of 1 available; metadata and abstracts as the index returned them, not full text.\n"
  + "Not among the records returned: 2101.00402v1.\n"
  + "\n"
  + "## 1. Synthetic record with a long abstract\n"
  + "arXiv 2101.00401v2 · https://arxiv.org/abs/2101.00401v2\n"
  + "Authors: A. One, B. Two, C. Three, D. Four, E. Five and 1 more (6 authors) · First version 2021-01-02 · This version 2021-02-03\n"
  + "Abstract: SYNTHETIC SOURCE-TOOL FIXTURE - NOT RESEARCH: first01 first02 first03 first04 first05 first06 first07 first08 first09 first10 first11 first12 first13 first14 first15 first16 first17 first18 first19 first20 first21 first22 first23 first24 first25.\n"
  + "  second01 second02 second03 second04 second05 second06 second07 second08 second09 second10 second11 second12 second13 second14 second15 second16 second17 second18 second19 second20 second21 second22 second23 second24 second25 & more.\n";
const GOLDEN_PAGE = "# INSPIRE search results\n"
  + "\n"
  + "Query: t synthetic\n"
  + "Request: https://inspirehep.net/api/literature?q=t+synthetic&page=2&size=2&fields=control_number%2Ctitles%2Cabstracts%2Carxiv_eprints%2Cdois%2Cpublication_info%2Cauthors.full_name%2Cpreprint_date\n"
  + "Obtained: <fixed>\n"
  + "Records: 2 of 9 available; metadata and abstracts as the index returned them, not full text.\n"
  + "Authors: the first 5 named, then how many more.\n"
  + "Page 2 of the results in pages of 2: records 3-4.\n"
  + "\n"
  + "## 1. Synthetic published record\n"
  + "arXiv 2101.00403 · DOI 10.1000/golden.1 · https://inspirehep.net/literature/800\n"
  + "Authors: Member, Synthetic 1; Member, Synthetic 2; Member, Synthetic 3; Member, Synthetic 4; Member, Synthetic 5 and 2 more (7 authors) · Preprint date 2021-01-05 · Published in Synthetic J. 12 (2021) 000101\n"
  + "Abstract: SYNTHETIC SOURCE-TOOL FIXTURE - NOT RESEARCH. word01 word02 word03 word04 word05 word06 word07 word08 word09 word10 word11 word12 word13 word14 word15 word16 word17 word18 word19 word20 word21 word22 word23 word24 word25 word26 word27 word28 word29 word30 word31 word32 word33 word34 word35 word36 word37 word38 word39 word40.\n"
  + "\n"
  + "## 2. Synthetic record without an abstract\n"
  + "record 801 · https://inspirehep.net/literature/801\n"
  + "Abstract: (none returned)\n";

test("F3 (flow 1.5.0): the search description states the numbers of SEARCH_LISTING_LIMITS, and the constants are the documented ones", () => {
  assert.ok((sources as unknown as { SEARCH_LISTING_LIMITS?: unknown }).SEARCH_LISTING_LIMITS, "SEARCH_LISTING_LIMITS is exported");
  assert.deepEqual({ ...LIMITS }, { abstractCharacters: 250, abstractWholeUpTo: 300 });
  const description = LIGHTWEIGHT_FLOW.tools.catalogue.find(tool => tool.name === "search")!.description;
  const stated = /an abstract of up to (\d+) characters whole and cuts a longer one at a word boundary within its first (\d+) characters/.exec(description);
  assert.ok(stated, description);
  assert.deepEqual([Number(stated[1]), Number(stated[2])], [LIMITS.abstractWholeUpTo, LIMITS.abstractCharacters]);
  assert.ok(toolCapabilityLists(["search"]).toolList.includes(stated[0]), "the request's tool list carries it");
  assert.match(description, /read_file reads it/);
});
