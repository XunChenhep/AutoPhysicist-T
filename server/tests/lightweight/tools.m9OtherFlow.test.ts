// Flow defects of the first real run (M9) fixed in batch other-flow (output/lightweight-impl/M9/m9-defects.md):
//   F8   search results named no authors and no year: an arXiv record now lists its authors (the first five, then how
//        many more) and the dates of its first and returned versions, from the Atom response; an INSPIRE record lists
//        its publication (journal, volume, year, article) from the publication_info the tool already requests. INSPIRE
//        author lists are not requested (the INSPIRE request is unchanged), and the results say so;
//   F7   an acquire of an address without a version says how to learn the current version (the identifier lookup of
//        search); a download whose bytes this task already holds from another address of the same paper (src/<id> and
//        src/<id>v1) names that file instead of keeping a second copy, and the result says which. M9 review: the version
//        note follows how the bytes were obtained (a reused saved result names when), and an identifier lookup that names an
//        identifier without a version is never answered from a saved result, so it names the version arXiv serves now;
//   F11  "Extraction: partial" no longer comes from archive members with a figure's file extension (png, jpg, pdf, eps, ps
//        and the like): the extracted text does not include them, and the result says so. M9 review: other members the
//        decoder does not read because of their extension (.tikz, .pgf, .pdf_tex read by \input, programs, a README without
//        one) may hold text, so they still make the extraction partial and are named apart; a member that should be text
//        and could not be decoded, a refused member or a decoder issue make it partial, as before;
//   F14  a failed search no longer carries the hint that the user can upload the original file (it concerns downloads);
//        a text shown in a declared line range says "because of the declared line range";
//   F3   the local token estimate: its test moved to tokenEstimate.test.ts after the M9 review (G6), which found the
//        estimate of this batch (one token per two ASCII characters) set on the blind device's measurements.
// Offline: the deny-network shim is loaded and every response is injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import test, { type TestContext } from "node:test";
import { fileTypeOf, renderItem, type MaterialItem } from "../../src/lightweight/materials.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { atomFeed, FIXTURE, sourceArchive, tar, toolsFixture } from "./helpers/sourceFixtures.js";
import { newTask } from "./helpers/taskFixture.js";

const task = async (t: TestContext) => (await newTask(t)).root;

test("M9 F9 (definition 0.5.0): read_file shows each line it supplies after its line number and \"| \" (whole file and a range), padded to the widest number; the reading record and the sha256 are of the file's bytes; request materials are not numbered", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
  await store.writeText("working/notes.txt", `${lines.join("\n")}\n`);
  const f = await toolsFixture(t, () => ({ status: 404, body: "" }), { cacheRoot: null });
  const whole = await f.run(root, "read_file", { path: "working/notes.txt" });
  assert.match(whole.summary, /^Supplied working\/notes\.txt, all 12 lines; each line is shown after its line number and "\|", which are not part of the file\.$/);
  assert.ok(whole.output!.includes(" 1| line 1\n 2| line 2\n"), whole.output);
  assert.ok(whole.output!.includes("12| line 12\n----- end lines 1-12"), whole.output);
  const range = await f.run(root, "read_file", { path: "working/notes.txt", startLine: 9, endLine: 10 });
  assert.ok(range.output!.includes("(sha256 ") && range.output!.includes("; line numbers added) -----\n 9| line 9\n10| line 10\n----- end lines 9-10 of working/notes.txt -----"), range.output);
  const records = (await store.readText("run/reading.jsonl")).trim().split("\n").map(line => JSON.parse(line) as { startLine: number; endLine: number; sha256: string; bytes: number });
  assert.deepEqual(records.map(record => [record.startLine, record.endLine]), [[1, 12], [9, 10]]);
  assert.equal(records[0].bytes, Buffer.byteLength(`${lines.join("\n")}\n`));
  // A text file given as a request material is not numbered.
  const bytes = Buffer.from("alpha\nbeta\n");
  const item: MaterialItem = { key: "k", level: 2, role: "stage_material", label: "Stage", file: { path: "a.md", bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf("a.md", bytes) },
    provide: "full", shrinkTo: null, listed: false };
  assert.ok(renderItem(item, "full", null).text.includes("----- begin a.md -----\nalpha\nbeta\n----- end a.md -----"));
});
const registry = async (root: string) => readFileRegistry(new FileRunStore(root));

function atom(entries: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom">`
    + `<opensearch:totalResults>${entries.length}</opensearch:totalResults>${entries.join("")}</feed>`;
}
const entry = (id: string, title: string, authors: string[], published: string, updated: string) =>
  `<entry><id>http://arxiv.org/abs/${id}</id><title>${title}</title><updated>${updated}</updated><published>${published}</published><summary>${FIXTURE}</summary>`
  + authors.map(name => `<author><name>${name}</name></author>`).join("") + `<arxiv:primary_category term="hep-ph"/></entry>`;

test("M9 F8: arXiv records list their authors and the dates of the first and the returned version; INSPIRE records (definition 0.5.0) their first five authors, the preprint date and the publication, requested with authors.full_name and preprint_date (offline fixture; the online probe is M10b step 0)", async t => {
  const root = await task(t);
  const many = ["A. First", "B. O&apos;Second", "C. Third", "D. Fourth", "E. Fifth", "F. Sixth", "G. Seventh", "H. Eighth"];
  const arxiv = await toolsFixture(t, () => ({ body: atom([entry("2207.12564v2", "Synthetic record one", many, "2022-07-25T22:42:31Z", "2023-01-02T10:00:00Z"),
    entry("2401.00002v1", "Synthetic record two", ["Solo Author"], "2024-01-01T00:00:00Z", "2024-01-01T00:00:00Z")]) }), { cacheRoot: null });
  const result = await arxiv.run(root, "search", { provider: "arxiv", query: "all:synthetic" });
  assert.equal(result.outcome, "completed", result.summary);
  assert.match(result.summary, /^arXiv returned 2 records of 2 available for the query; titles, authors, dates, identifiers and abstracts only, not full text, and not an exhaustive search\./);
  assert.ok(result.output!.includes("Authors: A. First, B. O'Second, C. Third, D. Fourth, E. Fifth and 3 more (8 authors) · First version 2022-07-25 · This version 2023-01-02\n"), result.output);
  assert.ok(result.output!.includes("Authors: Solo Author · First version 2024-01-01\n"), result.output);
  const collaboration = Array.from({ length: 7 }, (_, index) => ({ full_name: `Member, Synthetic ${index + 1}` }));
  const inspireBody = JSON.stringify({ hits: { total: 2, hits: [
    { id: "3000001", metadata: { control_number: 3000001, titles: [{ title: "Synthetic INSPIRE record" }], arxiv_eprints: [{ value: "2512.01836" }], authors: collaboration, preprint_date: "2025-12-01",
      publication_info: [{ journal_title: "Phys.Rev.D", journal_volume: "111", year: 2025, artid: "054010" }] } },
    { id: "3000002", metadata: { control_number: 3000002, titles: [{ title: "Synthetic preprint" }], arxiv_eprints: [{ value: "2609.11800" }], authors: [{ full_name: "Solo, Author" }] } }] } });
  const inspire = await toolsFixture(t, () => ({ body: inspireBody }), { cacheRoot: null });
  const records = await inspire.run(root, "search", { provider: "inspire", query: "t synthetic" });
  assert.equal(records.outcome, "completed", records.summary);
  assert.match(records.summary, /^INSPIRE returned 2 records of 2 available for the query; titles, authors, dates, identifiers, publication information and abstracts only, not full text, and not an exhaustive search\./);
  assert.ok(records.output!.includes("Authors: Member, Synthetic 1; Member, Synthetic 2; Member, Synthetic 3; Member, Synthetic 4; Member, Synthetic 5 and 2 more (7 authors) · Preprint date 2025-12-01 · Published in Phys.Rev.D 111 (2025) 054010\n"), records.output);
  assert.ok(records.output!.includes("Authors: Solo, Author\n"), records.output);
  assert.match(records.output!, /^Authors: the first 5 named, then how many more\.$/m);
  assert.equal(new URL(inspire.transport.calls[0].url).searchParams.get("fields"), "control_number,titles,abstracts,arxiv_eprints,dois,publication_info,authors.full_name,preprint_date",
    "the application's fields and the author names and preprint date");
  assert.equal(new URL(inspire.transport.calls[0].url).origin + new URL(inspire.transport.calls[0].url).pathname, "https://inspirehep.net/api/literature");
});

test("M9 F7: an address without a version says how to learn the version; bytes this task already holds from another address of the same paper are named, not kept twice", async t => {
  const root = await task(t);
  const archive = sourceArchive();
  const f = await toolsFixture(t, url => (url.startsWith("https://arxiv.org/src/2512.01836") ? { body: archive, headers: { "content-type": "application/gzip" } } : { status: 404, body: "" }), { cacheRoot: null });
  const unversioned = await f.run(root, "acquire", { url: "2512.01836" });
  assert.equal(unversioned.outcome, "completed", unversioned.summary);
  // M11a (definition 0.6.0; M10b F9): the identifier lookup is sent first; here it names no version (HTTP 404), so the address without one is downloaded.
  assert.match(unversioned.summary, /The identifier lookup sent before the download to learn the version arXiv serves now \(https:\/\/export\.arxiv\.org\/api\/query\?id_list=2512\.01836&max_results=1\) named none \(HTTP 404\), so the identifier was requested without a version\. The download address names no version, so the version obtained is not recorded; arXiv serves its current version at such an address\. A search of arXiv with the identifier alone \(the identifier lookup, never answered from a saved result\) names the version current when it is sent, which is the version obtained unless arXiv made a newer one current in between\./);
  const [kept] = (await registry(root)).filter(file => file.origin === "retrieved").map(file => file.path);
  const versioned = await f.run(root, "acquire", { url: "2512.01836v1" });
  assert.equal(versioned.outcome, "completed", versioned.summary);
  assert.deepEqual(f.transport.calls.map(call => call.url), ["https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1", "https://arxiv.org/src/2512.01836", "https://arxiv.org/src/2512.01836v1"],
    "the version lookup, then both addresses were requested (a versioned address sends no lookup)");
  assert.deepEqual((await registry(root)).filter(file => file.origin === "retrieved").map(file => file.path), [kept], "no second copy of the same bytes");
  assert.match(versioned.summary, /The download address names version 1\./);
  assert.ok(versioned.summary.includes(`These are the same bytes as ${kept}, obtained earlier in this task from https://arxiv.org/src/2512.01836; that file is named instead of a second copy.`), versioned.summary);
  assert.match(versioned.summary, /The original is kept at sources\/acquire-2512\.01836-[0-9a-f]{8}\/source\.tar\.gz/);
  assert.match(versioned.output!, /reused an earlier extraction of the same bytes/, "its text is named again, not extracted twice");
  // Another paper with the same bytes is not this paper: it is kept as its own file.
  const other = await toolsFixture(t, () => ({ body: archive, headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  await other.run(root, "acquire", { url: "2512.01837" });
  assert.equal((await registry(root)).filter(file => file.origin === "retrieved").length, 2);
  // M11a: when the lookup names no version, a download saved without a version answers from the shared cache, and the note says
  // when it was obtained (the version current then) and that the lookup, sent afresh, names the version current now.
  const cached = await toolsFixture(t, url => (url === "https://arxiv.org/src/2512.01836" ? { body: archive, headers: { "content-type": "application/gzip" } } : { status: 503, body: "" }));
  await cached.run(await task(t), "acquire", { url: "2512.01836" });
  const reused = await cached.run(await task(t), "acquire", { url: "2512.01836" });
  assert.match(reused.summary, /Reused saved result \(obtained (\S+), task lw-[^)]*\); no download request was sent\./);
  const obtainedAt = /Reused saved result \(obtained (\S+),/.exec(reused.summary)![1];
  assert.ok(reused.summary.includes(`named none (HTTP 503), so the identifier was requested without a version. The download address names no version, so the version obtained is not recorded; arXiv serves its current version at such an address, and these bytes are a saved result obtained ${obtainedAt}, so they are the version that was current then.`), reused.summary);
  assert.deepEqual(cached.transport.calls.map(call => call.url), ["https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1", "https://arxiv.org/src/2512.01836",
    "https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1"], "each lookup once (503 is not tried again); the second download is the saved one");
});

test("M9 review (F7) and M11a (definition 0.6.0; M10b F9): an acquire without a version sends arXiv's identifier lookup first, never answered from a saved result, and downloads and records the version it names; a saved download is reused only for that version, so a newer version arXiv made current is downloaded afresh", async t => {
  const first = await task(t), second = await task(t), third = await task(t), fourth = await task(t);
  // arXiv as it changes: the version it names in the identifier lookup, and the versioned source addresses it serves.
  let current = 1;
  const f = await toolsFixture(t, url => {
    if (url.startsWith("https://export.arxiv.org/api/query")) return { body: atomFeed([{ id: `2512.01836v${current}`, title: "Synthetic record", summary: FIXTURE }]) };
    const version = /^https:\/\/arxiv\.org\/src\/2512\.01836v(\d+)$/.exec(url);
    return version && Number(version[1]) <= current ? { body: sourceArchive(`${FIXTURE} version ${version[1]}`), headers: { "content-type": "application/gzip" } } : { status: 404, body: "" };
  });
  // A lookup while v1 is current, then arXiv makes v2 current: a download and a lookup in another task both give v2.
  const lookupBefore = await f.run(first, "search", { provider: "arxiv", query: "2512.01836" });
  assert.match(lookupBefore.output!, /arXiv 2512\.01836v1 ·/);
  current = 2;
  const download = await f.run(second, "acquire", { url: "2512.01836" });
  assert.equal(download.outcome, "completed", download.summary);
  assert.doesNotMatch(download.summary, /Reused saved result/);
  assert.deepEqual(f.transport.calls.slice(1).map(call => call.url), ["https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1", "https://arxiv.org/src/2512.01836v2"],
    "the lookup, then the version it names");
  assert.ok(download.summary.includes("arXiv's identifier lookup, sent just before the download, named v2 as the version it serves now, so 2512.01836v2 was requested"), download.summary);
  assert.match(download.summary, /The download address names version 2\./);
  assert.match(download.summary, /The original is kept at sources\/acquire-2512\.01836v2-[0-9a-f]{8}\/source\.tar\.gz/);
  assert.equal((await registry(second)).find(file => file.origin === "retrieved")?.retrieval?.url, "https://arxiv.org/src/2512.01836v2", "the registration records the version obtained");
  const lookupAfter = await f.run(second, "search", { provider: "arxiv", query: "2512.01836" });
  assert.doesNotMatch(lookupAfter.summary, /Reused saved result/, "the lookup saved while v1 was current does not answer it");
  assert.match(lookupAfter.output!, /arXiv 2512\.01836v2 ·/);
  assert.equal(f.transport.count, 4);
  // The same version in another task: the lookup is sent (v2), the saved v2 download answers, and only the download request is saved.
  const reused = await f.run(third, "acquire", { url: "2512.01836" });
  assert.match(reused.summary, /Reused saved result \(obtained \S+, task lw-[^)]*\); no download request was sent\./);
  assert.match(reused.summary, /The download address names version 2\./);
  assert.equal(f.transport.count, 5, "the lookup only");
  // arXiv makes v3 current: the lookup names v3 and v3 is downloaded; the saved v2 does not answer it.
  current = 3;
  const newer = await f.run(fourth, "acquire", { url: "2512.01836" });
  assert.doesNotMatch(newer.summary, /Reused saved result/);
  assert.match(newer.summary, /named v3 as the version it serves now, so 2512\.01836v3 was requested/);
  assert.deepEqual(f.transport.calls.slice(5).map(call => call.url), ["https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1", "https://arxiv.org/src/2512.01836v3"]);
  const lookupNow = await f.run(fourth, "search", { provider: "arxiv", query: "id:2512.01836" });
  assert.match(lookupNow.output!, /arXiv 2512\.01836v3 ·/);
  assert.equal(f.transport.count, 8);
});

test("M9 F11: members with a figure's file extension do not make the extraction partial; other members the extraction does not read because of their extension, and a text member that cannot be decoded, still do", async t => {
  const root = await task(t);
  const figures = gzipSync(tar([
    { name: "main.tex", content: `\\documentclass{article}\n% ${FIXTURE}\n\\begin{document}\n\\includegraphics{fig1}\n\\end{document}\n` },
    { name: "fig1.eps", content: "%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 10 10\n" },
    { name: "fig2.png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]) },
  ]));
  const f = await toolsFixture(t, () => ({ body: figures, headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  const result = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
  assert.equal(result.outcome, "completed", result.summary);
  assert.match(result.summary, /1 text file extracted from sources\/acquire-2512\.01836v1-[0-9a-f]{8}\/source\.tar\.gz \(complete\)/);
  assert.match(result.output!, /^Extraction: complete\./m);
  assert.match(result.output!, /2 archive members have the file extension of a figure \(fig1\.eps, fig2\.png\), so they were not read as text; the extracted text does not include them\./);
  assert.doesNotMatch(result.output!, /not text by their file extension|stay in the original/);
  assert.deepEqual((await registry(root)).filter(file => file.origin === "extracted_from_source").map(file => file.extraction?.status), ["complete"]);
  // M9 review: members the extraction does not read because of their extension but that may hold text (TeX a main file reads with
  // \input, a program, a README without an extension) were named apart from the figures and made it partial. M11a (definition 0.6.0;
  // M10b F5): those whose bytes are text are extracted all the same, the location saying why; one whose bytes are not text still makes it partial.
  const inputs = gzipSync(tar([
    { name: "main.tex", content: `\\documentclass{article}\n% ${FIXTURE}\n\\begin{document}\n\\input{fig1.tikz}\n\\input{fig3.pdf_tex}\n\\end{document}\n` },
    { name: "fig1.tikz", content: "\\draw (0.10,0.66) -- (0.15,0.11) node {synthetic label};\n" },
    { name: "fig3.pdf_tex", content: "\\put(0,0){\\makebox(0,0)[lb]{synthetic label}}\n" },
    { name: "fit.py", content: "print('synthetic')\n" },
    { name: "README", content: "synthetic readme\n" },
    { name: "fig4.EPS", content: "%!PS-Adobe-3.0 EPSF-3.0\n" },
    { name: "figs/fig5.jpeg", content: Buffer.from([0xff, 0xd8, 0xff, 0]) },
  ]));
  const i = await toolsFixture(t, () => ({ body: inputs, headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  const withInputs = await i.run(root, "acquire", { url: "2512.01840v1", representation: "tex" });
  assert.equal(withInputs.outcome, "completed", withInputs.summary);
  assert.match(withInputs.summary, /5 text files extracted from sources\/acquire-2512\.01840v1-[0-9a-f]{8}\/source\.tar\.gz \(complete\)/);
  assert.match(withInputs.output!, /^Extraction: complete\./m);
  for (const name of ["fig1.tikz", "fig3.pdf_tex", "fit.py", "README"])
    assert.ok(withInputs.output!.includes(`archive member ${name} of `) && withInputs.output!.includes(`${name} (its extension is not one the extraction reads, and its bytes are text)`), `${name}: ${withInputs.output}`);
  assert.match(withInputs.output!, /Extracted by the lightweight reading of what the decoder leaves out \(4 members\): /);
  assert.doesNotMatch(withInputs.output!, /not read as text because of their file extension/);
  assert.match(withInputs.output!, /2 archive members have the file extension of a figure \(fig4\.EPS, figs\/fig5\.jpeg\), so they were not read as text; the extracted text does not include them\./);
  assert.deepEqual([...new Set((await registry(root)).filter(file => file.extraction?.from.includes("2512.01840v1")).map(file => file.extraction?.status))], ["complete"]);
  const unread = gzipSync(tar([{ name: "main.tex", content: "\\documentclass{article}\n" }, { name: "table.dat_", content: Buffer.from([0, 1, 2, 3, 0, 0, 7]) }]));
  const u = await toolsFixture(t, () => ({ body: unread, headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  const withUnread = await u.run(root, "acquire", { url: "2512.01841v1", representation: "tex" });
  assert.match(withUnread.output!, /^Extraction: partial\./m);
  assert.match(withUnread.output!, /1 archive member was not read as text because of its file extension, which the extraction has no reader for, and its bytes are not plain text \(table\.dat_\); the extracted text does not include it\./);
  // A member with a text extension whose bytes are not text, and a refused member, keep it partial.
  const broken = gzipSync(tar([{ name: "main.tex", content: "\\documentclass{article}\n" }, { name: "table.tex", content: Buffer.from([0, 1, 2, 3, 0, 0, 7]) }]));
  const g = await toolsFixture(t, () => ({ body: broken, headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  const partial = await g.run(root, "acquire", { url: "2512.01838v1", representation: "tex" });
  assert.match(partial.output!, /^Extraction: partial\./m);
  assert.match(partial.output!, /1 archive member was not decoded as text \(table\.tex: binary_or_unsupported_control_bytes\); it stays in the original\./);
  const h = await toolsFixture(t, () => ({ body: sourceArchive(), headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  const unsafe = await h.run(root, "acquire", { url: "2512.01839v1", representation: "tex" });
  assert.match(unsafe.output!, /^Extraction: partial\./m, "a refused member keeps the extraction partial");
});

test("M9 F14: a failed search carries no upload hint (a failed download still does); a text shown in a declared line range says \"because of\" it", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => (url.includes("export.arxiv.org") ? { status: 503, body: "busy" } : { status: 404, body: "" }), { cacheRoot: null, retryDelaysMs: [1, 1] });
  const search = await f.run(root, "search", { provider: "arxiv", query: "all:synthetic" });
  assert.equal(search.outcome, "not_obtained", search.summary);
  assert.doesNotMatch(search.summary, /upload/i, search.summary);
  assert.match(search.summary, /The responses are kept in tool-receipts\//);
  const acquire = await f.run(root, "acquire", { url: "2512.01836" });
  assert.match(acquire.summary, /The user can upload the original file to this task \(Upload Source\)/);
  const bytes = Buffer.from("first line\nsecond line\nthird line\n");
  const file = { path: "stages/03-source_formula_ledger/body.md", bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf("stages/03-source_formula_ledger/body.md", bytes) };
  const item: MaterialItem = { key: file.path, level: 3, role: "stage_material", label: "Stage 03 body", file, provide: { lines: [1, 1] }, shrinkTo: null, listed: false };
  const rendered = renderItem(item, { lines: [1, 1] }, null);
  assert.match(rendered.listing!, /shown above: lines 1-1 of 3, because of the declared line range of the flow definition;/, rendered.listing!);
});
