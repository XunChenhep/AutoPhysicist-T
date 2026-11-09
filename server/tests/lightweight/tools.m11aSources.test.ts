// Source tool defects of the M10b run fixed in M11a part C (definition 0.6.0; output/lightweight-impl/M10b/m10b-defects.md):
//   F2  read_file could not look inside a file: find shows only the lines of the range that contain a text (letter case
//       ignored), each after its line number, at most 50 lines and 16 KB, and counts every match; the reading record names
//       the lines supplied;
//   F3  a paper just acquired could be read only in the next round: acquire and extract_source list the extracted files with
//       their line counts and show the first 40 lines of the main text (from \begin{document}), recorded as supplied; with
//       startLine, endLine or find they show that part of the main text as read_file shows it (M11a review fix batch 1);
//   F4  one member with a few bytes that are not UTF-8 was left out whole: it is extracted with each such sequence shown as
//       U+FFFD, and its location says so; the original is unchanged;
//   F5  three misleading extraction texts: "The files below are available" with no file below; directory records of an
//       archive reported as a safety limit and a partial extraction; text members with an extension the decoder has no
//       reader for left unreadable (tools.m9OtherFlow.test.ts has the last);
//   F6  search could not go past its first records: page N gives the records after the first N-1 pages;
//   F7  refersto:arxiv:<id> at INSPIRE is sent by record number after a lookup, or not sent (registry inspire-citation-by-record);
//   F9  (tools.m9OtherFlow.test.ts) an acquire without a version records the version the lookup names.
// Offline: the deny-network shim is loaded and every response is injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { gzipSync } from "node:zlib";
import { LIGHTWEIGHT_CHECK_REGISTRY } from "../../src/generated/lightweightFlow.generated.js";
import { appendRegistryLines, readReadingRecords } from "../../src/lightweight/provenance.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { SourceCache } from "../../src/lightweight/tools/cache.js";
import { LINE_RESULT_LIMITS, SOURCE_TEXT_EXTRACTOR } from "../../src/lightweight/tools/sources.js";
import { checkToolEntries, toolCapabilityLists } from "../../src/lightweight/toolRequests.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { atomFeed, FIXTURE, inspireJson, tar, toolsFixture } from "./helpers/sourceFixtures.js";
import { newTask } from "./helpers/taskFixture.js";

const task = async (t: TestContext) => (await newTask(t)).root;
const registry = (root: string) => readFileRegistry(new FileRunStore(root));
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const gz = { headers: { "content-type": "application/gzip" } };

test("F2: read_file with find shows only the lines that contain the text, letter case ignored, each after its line number, within the range when one is given; every match is counted; the reading record names the lines supplied", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const lines = Array.from({ length: 120 }, (_, index) => (index % 40 === 9 ? `\\Section{Part ${index + 1}}` : `line ${index + 1} of ${FIXTURE}`));
  await store.writeText("working/paper.tex", `${lines.join("\n")}\n`);
  const f = await toolsFixture(t, () => ({ status: 404, body: "" }), { cacheRoot: null });
  const found = await f.run(root, "read_file", { path: "working/paper.tex", find: "\\section" });
  assert.equal(found.outcome, "completed", found.summary);
  assert.match(found.summary, /^3 lines of working\/paper\.tex \(all 120 lines\) contain "\\\\section" \(letter case ignored\); all are shown, each after its line number and "\|", which are not part of the file\. Only these lines were supplied; read a range around them to see their context\.$/);
  assert.ok(found.output!.includes(" 10| \\Section{Part 10}\n 50| \\Section{Part 50}\n 90| \\Section{Part 90}\n"), found.output);
  assert.match(found.output!, /^----- lines of working\/paper\.tex containing "\\\\section", letter case ignored \(all 120 lines; sha256 [0-9a-f]{16}; line numbers added\) -----\n/);
  const inRange = await f.run(root, "read_file", { path: "working/paper.tex", find: "SECTION", startLine: 40, endLine: 89 });
  assert.match(inRange.summary, /^1 line of working\/paper\.tex \(lines 40-89 of 120\) contains "SECTION" \(letter case ignored\); it is shown/);
  assert.ok(inRange.output!.includes("50| \\Section{Part 50}\n"), inRange.output);
  const none = await f.run(root, "read_file", { path: "working/paper.tex", find: "not in the file" });
  assert.equal(none.outcome, "completed");
  assert.match(none.summary, /^No line of working\/paper\.tex contains "not in the file" \(letter case ignored\) in all 120 lines; nothing of the file is shown\. This says only that this text does not occur there\.$/);
  const records = await readReadingRecords(store);
  assert.deepEqual(records.map(record => [record.find, record.searchedLines, record.suppliedLines, record.startLine, record.representation]), [
    ["\\section", { start: 1, end: 120 }, [10, 50, 90], undefined, "text"],
    ["SECTION", { start: 40, end: 89 }, [50], undefined, "text"],
    ["not in the file", { start: 1, end: 120 }, [], undefined, "text"],
  ]);
  // A text with a line break is refused with the reason; a binary file is shown as hex and says find was not used.
  const broken = await f.run(root, "read_file", { path: "working/paper.tex", find: "a\nb" });
  assert.equal(broken.outcome, "failed");
  assert.match(broken.summary, /find looks for text within one line/);
  await store.writeText("working/data.bin", Buffer.from([0, 1, 2, 3, 0, 5, 6, 7, 8, 0]));
  const binary = await f.run(root, "read_file", { path: "working/data.bin", find: "x" });
  assert.match(binary.summary, /is a binary file .* find was not used: it looks for text in the lines of a text file\./);
  assert.equal((await readReadingRecords(store)).length, 4, "the refused find records nothing; the hex reading is recorded");
});

test("F2: find is bounded (at most 50 lines and 16 KB, a line longer than 500 bytes cut where marked) and the result names the matching lines not shown; the parameter is checked like any text parameter (alias pattern; an empty text is not used)", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  await store.writeText("working/many.txt", `${Array.from({ length: 80 }, (_, index) => `match ${index + 1}`).join("\n")}\n`);
  const long = "x".repeat(LINE_RESULT_LIMITS.lineBytes + 100);
  await store.writeText("working/long.txt", `${Array.from({ length: 60 }, (_, index) => `match ${index + 1} ${long}`).join("\n")}\n`);
  const f = await toolsFixture(t, () => ({ status: 404, body: "" }), { cacheRoot: null });
  const many = await f.run(root, "read_file", { path: "working/many.txt", find: "match" });
  assert.match(many.summary, /^80 lines of working\/many\.txt \(all 80 lines\) contain "match" \(letter case ignored\); the first 50 are shown, .* \(at most 50 lines and 16 KB are shown; the other matching lines are 51, 52, .*, 70, …, and a narrower range or a longer text shows fewer\)\./);
  assert.equal([...many.output!.matchAll(/^ ?\d+\| match/gm)].length, 50);
  const wide = await f.run(root, "read_file", { path: "working/long.txt", find: "match" });
  const shownLines = [...wide.output!.matchAll(/^ ?\d+\| match (\d+) x+ \[line \1 is cut here: \d+ more bytes of it are not shown\]$/gm)].length;
  assert.ok(shownLines > 20 && shownLines < 50, `${shownLines} lines within 16 KB`);
  assert.ok(Buffer.byteLength(wide.output!) < LINE_RESULT_LIMITS.findBytes + 1024, "the bytes bound holds");
  assert.match(wide.summary, new RegExp(`${shownLines} lines longer than 500 bytes are cut where marked\\.`));
  const [record] = (await readReadingRecords(store)).slice(-1);
  assert.equal(record.cutLines?.length, shownLines);
  // The parameter: an alias is read as find; an empty text is not a find (the file is read as usual).
  const [aliased] = checkToolEntries([{ tool: "read_file", path: "working/many.txt", pattern: "match" }], ["read_file"]);
  assert.deepEqual([aliased.executable, aliased.params.find], [true, "match"]);
  const [empty] = checkToolEntries([{ tool: "read_file", path: "working/many.txt", find: "" }], ["read_file"]);
  assert.deepEqual([empty.executable, empty.params.find, empty.adjustments[0]?.checkId], [true, undefined, "tool-parameter-ignored"]);
  assert.match(toolCapabilityLists(["read_file"]).toolList, /With find, only the lines of the range that contain the given text \(letter case ignored\) are shown, with their line numbers: at most 50 lines and 16 KB, each cut at 500 bytes where marked, and the result counts every matching line\./);
});

test("F3: extract_source lists the text files with their line counts and shows the first 40 lines of the main text from its \\begin{document} line, within 8 KB, recorded as supplied by the tool; with no main text nothing is shown; a reuse of the extraction does the same", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const body = Array.from({ length: 60 }, (_, index) => `Body line ${index + 1}: ${"w".repeat(300)}`);
  const archive = gzipSync(tar([
    { name: "macros.tex", content: "\\newcommand{\\synthetic}{S}\n" },
    { name: "main.tex", content: `\\documentclass{article}\n% \\begin{document} in a comment is not the start\n\\usepackage{amsmath}\n\\begin{document}\n${body.join("\n")}\n\\end{document}\n` },
  ]));
  await store.writeText("uploads/file-00000000-0000-4000-8000-000000000001/source.tar.gz", archive);
  const f = await toolsFixture(t, () => ({ status: 404, body: "" }), { cacheRoot: null });
  const result = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000001/source.tar.gz" });
  assert.equal(result.outcome, "completed", result.summary);
  const main = (await registry(root)).find(file => file.path.endsWith("0002-main.tex"))!;
  assert.match(result.output!, /- sources\/extract-source\.tar\.gz-[0-9a-f]{8}\/0001-macros\.tex \(TeX source, archive member macros\.tex of [^,]+, 1 line\)/);
  assert.match(result.output!, /- sources\/extract-source\.tar\.gz-[0-9a-f]{8}\/0002-main\.tex \(TeX source, archive member main\.tex of [^,]+, 65 lines\)/);
  const [record] = await readReadingRecords(store);
  assert.equal(record.path, main.path);
  assert.equal(record.startLine, 4, "from the \\begin{document} line, not the commented one");
  assert.equal(record.suppliedBy, "extract_source");
  const shown = record.endLine! - record.startLine! + 1;
  assert.ok(shown >= 20 && shown < LINE_RESULT_LIMITS.previewLines, `${shown} lines within 8 KB`);
  assert.ok(result.output!.includes(`Main text: ${main.path} (65 lines); lines 4-${record.endLine}, from its \\begin{document} line, each after its line number`), result.output);
  assert.ok(result.output!.includes(` 4| \\begin{document}\n 5| Body line 1: `), result.output);
  assert.match(result.summary, new RegExp(`Lines 4-${record.endLine} of its main text .*0002-main\\.tex \\(65 lines, from its \\\\begin\\{document\\} line\\) are shown in the output; the rest is not read yet\\.`));
  // The same bytes again: the extraction is named again, with line counts and the same lines shown.
  const again = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000001/source.tar.gz" });
  assert.match(again.summary, /The same bytes were extracted earlier in this task .*2 text files named again, nothing extracted twice\. Lines 4-\d+ of its main text/);
  assert.match(again.output!, /0002-main\.tex \(TeX source, archive member main\.tex of [^,]+, 65 lines\)/);
  // Two TeX files, neither holding \begin{document}: no main text is shown, and nothing counts as read.
  await store.writeText("uploads/file-00000000-0000-4000-8000-000000000002/parts.tar.gz", gzipSync(tar([{ name: "a.tex", content: "\\section{A}\n" }, { name: "b.tex", content: "\\section{B}\n" }])));
  const parts = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000002/parts.tar.gz" });
  assert.match(parts.output!, /^Extraction: complete\. The files below are available; none has been read yet\.$/m);
  assert.doesNotMatch(parts.output!, /Main text:/);
  assert.equal((await readReadingRecords(store)).length, 2);
  assert.match(toolCapabilityLists(["acquire", "extract_source"]).toolList, /the result lists them with their line counts and shows the first 40 lines of the main text \(of a TeX source, from its \\begin\{document\} line\)/);
});

// M11a review fix batch 1 (finding idx 0; M10b F3 as the coordinator's scope decision gave it, the defect list's first suggestion): the
// body of a paper just obtained is read in the operation that obtains it. Before the fix acquire and extract_source had no such
// parameters: the request check dropped them (tool-parameter-ignored) and the result showed only the first 40 lines, so the key line
// below (line 152) needed a second round.
test("F3 (review fix 1): acquire and extract_source with startLine, endLine or find show that part of the main text as read_file shows it, recorded as supplied by the tool; a part that cannot be shown is named with the reason and the first lines are shown", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const body = Array.from({ length: 230 }, (_, index) => (index === 127 ? `KEY_EQUATION ${FIXTURE}` : `Body line ${index + 1}`));
  const mainTex = `\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n${body.join("\n")}\n\\end{document}\n`;
  const lines = mainTex.split("\n").length - 1;
  const keyLine = mainTex.split("\n").findIndex(line => line.startsWith("KEY_EQUATION")) + 1;
  assert.deepEqual([lines, keyLine], [234, 131]);
  const archive = gzipSync(tar([{ name: "macros.tex", content: "\\newcommand{\\synthetic}{S}\n" }, { name: "main.tex", content: mainTex }]));
  const f = await toolsFixture(t, () => ({ body: archive, ...gz }), { cacheRoot: null });
  // find: only the matching line, with its number; no first lines; the reading record is read_file's, supplied by acquire.
  const found = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex", find: "key_equation" });
  assert.equal(found.outcome, "completed", found.summary);
  const main = (await registry(root)).find(file => file.path.endsWith("0002-main.tex"))!;
  assert.ok(found.output!.includes(`${keyLine}| KEY_EQUATION ${FIXTURE}\n`), found.output);
  assert.doesNotMatch(found.output!, /Body line 1\n/);
  assert.ok(found.summary.includes(`Its main text is ${main.path} (${lines} lines); the part asked for (find "key_equation") is in the output: 1 line of ${main.path} (all ${lines} lines) contains "key_equation" (letter case ignored); it is shown`), found.summary);
  assert.ok(found.output!.includes(`none has been read yet, except the lines of ${main.path} shown after them.`), found.output);
  // startLine and endLine: that range, numbered.
  const ranged = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex", startLine: keyLine - 1, endLine: keyLine + 1 });
  assert.equal(ranged.outcome, "completed", ranged.summary);
  assert.ok(ranged.output!.includes(`${keyLine - 1}| Body line 127\n${keyLine}| KEY_EQUATION ${FIXTURE}\n${keyLine + 1}| Body line 129\n`), ranged.output);
  assert.ok(ranged.summary.includes(`the part asked for (startLine ${keyLine - 1}, endLine ${keyLine + 1}) is in the output: Supplied ${main.path}, lines ${keyLine - 1}-${keyLine + 1} of ${lines}`), ranged.summary);
  // A find no line matches: the result says so, and the listing does not claim lines were shown.
  const none = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex", find: "not in this paper" });
  assert.match(none.summary, /the part asked for \(find "not in this paper"\) is in the output: No line of .* contains "not in this paper" \(letter case ignored\) in all 234 lines/);
  assert.match(none.output!, /The files below are available; none has been read yet\.$/m);
  // A part that cannot be shown: named with the reason, and the first lines are shown as without the parameters.
  const past = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex", startLine: 999 });
  assert.match(past.summary, /Lines 3-42 of its main text .* are shown in the output; the rest is not read yet\. The part asked for \(startLine 999\) is not shown: .*0002-main\.tex has 234 lines; startLine 999 lies past its end\./);
  const broken = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex", find: "a\nb" });
  assert.match(broken.summary, /Lines 3-42 of its main text .*The part asked for \(find "a\\nb"\) is not shown: find looks for text within one line, and the text given holds a line break\./);
  const records = (await readReadingRecords(store)).map(record => [record.suppliedBy, record.find, record.suppliedLines, record.startLine, record.endLine]);
  assert.deepEqual(records, [["acquire", "key_equation", [keyLine], undefined, undefined], ["acquire", undefined, undefined, keyLine - 1, keyLine + 1],
    ["acquire", "not in this paper", [], undefined, undefined], ["acquire", undefined, undefined, 3, 42], ["acquire", undefined, undefined, 3, 42]]);
  // extract_source, fresh and reused: the same.
  await store.writeText("uploads/file-00000000-0000-4000-8000-000000000005/source.tar.gz", archive);
  const extracted = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000005/source.tar.gz", find: "KEY_EQUATION" });
  assert.equal(extracted.outcome, "completed", extracted.summary);
  assert.ok(extracted.output!.includes(`${keyLine}| KEY_EQUATION ${FIXTURE}\n`), extracted.output);
  const reused = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000005/source.tar.gz", startLine: keyLine, endLine: keyLine });
  assert.match(reused.summary, /The same bytes were extracted earlier in this task .*the part asked for \(startLine 131, endLine 131\) is in the output: Supplied /);
  assert.ok(reused.output!.includes(`${keyLine}| KEY_EQUATION ${FIXTURE}\n`), reused.output);
  assert.deepEqual((await readReadingRecords(store)).slice(-2).map(record => [record.suppliedBy, record.find ?? null, record.startLine ?? null]),
    [["extract_source", "KEY_EQUATION", null], ["extract_source", null, keyLine]]);
  // No main text recognized, or nothing extracted: the part asked for is named as not shown.
  const parts = gzipSync(tar([{ name: "a.tex", content: "\\section{A}\n" }, { name: "b.tex", content: "\\section{B}\n" }]));
  await store.writeText("uploads/file-00000000-0000-4000-8000-000000000006/parts.tar.gz", parts);
  const noMain = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000006/parts.tar.gz", find: "section" });
  assert.match(noMain.summary, /The part asked for \(find "section"\) is not shown: no main text with lines was recognized among the extracted files/);
  const binaryOnly = gzipSync(tar([{ name: "main.tex", content: Buffer.from([0, 1, 2, 3, 4, 5, 0]) }]));
  const b = await toolsFixture(t, () => ({ body: binaryOnly, ...gz }), { cacheRoot: null });
  const nothing = await b.run(root, "acquire", { url: "2512.01838v1", representation: "tex", find: "x" });
  assert.match(nothing.summary, /The part asked for \(find "x"\) is not shown: no text file was extracted\./);
  // The request check: the parameters are acquire's and extract_source's own (aliases, the read_file ranges), described with the tools.
  const [aliased] = checkToolEntries([{ tool: "acquire", url: "2512.01836v1", pattern: "KEY", from: 0 }], ["acquire"]);
  assert.deepEqual([aliased.executable, aliased.params.find, aliased.params.startLine, aliased.adjustments.map(item => item.checkId).sort()], [true, "KEY", 1, ["tool-parameter-alias", "tool-parameter-alias", "tool-parameter-clamped"]]);
  const [extract] = checkToolEntries([{ tool: "extract_source", path: "uploads/x/paper.pdf", endLine: 0, find: "KEY" }], ["extract_source"]);
  assert.deepEqual([extract.params.endLine, extract.params.find, extract.adjustments], [0, "KEY", []]);
  assert.match(toolCapabilityLists(["acquire"]).toolList, /shows the first 40 lines of the main text \(of a TeX source, from its \\begin\{document\} line\), or, with startLine, endLine or find, that part of the main text as read_file shows it\./);
  assert.match(toolCapabilityLists(["extract_source"]).toolList, /find \(optional: text of one line to look for in the main text \(not a pattern\); only the lines that contain it are shown\)/);
});

test("F4: a TeX member with a few bytes that are not UTF-8 (two typographic quotes of another encoding) is extracted with each sequence shown as U+FFFD, its location says how many, the extraction is complete and the original is unchanged; a member mostly not UTF-8 is still left out", async t => {
  const root = await task(t);
  const lines = Array.from({ length: 2010 }, (_, index) => `% ${FIXTURE} line ${index + 1}`);
  const text = Buffer.from(`\\documentclass{article}\n\\begin{document}\n${lines.join("\n")}\n\\end{document}\n`, "utf8");
  const at = text.indexOf(Buffer.from("line 250\n"));
  const withBytes = Buffer.concat([text.subarray(0, at), Buffer.from([0xa1, 0xb0]), Buffer.from("quoted"), Buffer.from([0xa1, 0xb1]), text.subarray(at)]);
  const archive = gzipSync(tar([{ name: "Synthetic-gauge.tex", content: withBytes }, { name: "img/", content: "", type: "5" }]));
  const f = await toolsFixture(t, () => ({ body: archive, ...gz }), { cacheRoot: null });
  const result = await f.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
  assert.equal(result.outcome, "completed", result.summary);
  assert.match(result.summary, /1 text file extracted from sources\/acquire-2512\.01836v1-[0-9a-f]{8}\/source\.tar\.gz \(complete\)/);
  const [file] = (await registry(root)).filter(item => item.origin === "extracted_from_source");
  assert.match(file.extraction!.location, /^archive member Synthetic-gauge\.tex of sources\/acquire-[^;]+; 4 sequences of bytes that are not UTF-8 shown as � \(U\+FFFD\), the original unchanged$/);
  assert.equal(file.extraction!.status, "complete");
  assert.equal(file.extraction!.extractor, SOURCE_TEXT_EXTRACTOR);
  const extracted = await new FileRunStore(root).readText(file.path);
  assert.ok(extracted.includes("��quoted��line 250"), "each sequence is U+FFFD");
  assert.equal(extracted.split("\n").length - 1, 2013, "every line is kept");
  assert.match(result.output!, /Extracted by the lightweight reading of what the decoder leaves out \(one member\): Synthetic-gauge\.tex \(4 sequences of bytes that are not UTF-8 shown as � \(U\+FFFD\), the original unchanged\)\./);
  // F5: the directory record img/ is neither a refused file nor a partial extraction.
  assert.equal(result.limits, undefined, "no safety limit for a directory record");
  assert.doesNotMatch(result.output!, /download-and-unpack-safety|img\//);
  const original = (await registry(root)).find(item => item.origin === "retrieved")!;
  assert.deepEqual(await new FileRunStore(root).readBytes(original.path), archive, "the original is unchanged");
  // A single TeX file (not an archive) with such bytes, through extract_source: the same.
  await new FileRunStore(root).writeText("uploads/file-00000000-0000-4000-8000-000000000003/paper.tex", Buffer.concat([Buffer.from("\\documentclass{article}\n\\begin{document}\nA "), Buffer.from([0xe9]), Buffer.from(" accent\n\\end{document}\n")]));
  const single = await f.run(root, "extract_source", { path: "uploads/file-00000000-0000-4000-8000-000000000003/paper.tex" });
  assert.equal(single.outcome, "completed", single.summary);
  assert.match(single.output!, /\(TeX source, the whole of uploads\/[^;]+; 1 sequence of bytes that is not UTF-8 shown as � \(U\+FFFD\), the original unchanged, 4 lines\)/);
  // Mostly not UTF-8 (more than one in ten): left out, and the extraction is partial.
  const noisy = gzipSync(tar([{ name: "main.tex", content: "\\documentclass{article}\n" }, { name: "legacy.tex", content: Buffer.from(Array.from({ length: 40 }, (_, index) => (index % 3 ? 0x61 : 0xe9))) }]));
  const n = await toolsFixture(t, () => ({ body: noisy, ...gz }), { cacheRoot: null });
  const partial = await n.run(root, "acquire", { url: "2512.01837v1", representation: "tex" });
  assert.match(partial.output!, /^Extraction: partial\./m);
  assert.match(partial.output!, /1 archive member was not decoded as text \(legacy\.tex: invalid_utf8_requires_explicit_reader\); it stays in the original\./);
});

test("F5: an extraction that produced no file says so instead of pointing to files below; directory records of an archive are not a safety limit and do not make it partial, while a link still is", async t => {
  const root = await task(t);
  const binaryOnly = gzipSync(tar([{ name: "main.tex", content: Buffer.from([0, 1, 2, 3, 4, 5, 0]) }]));
  const f = await toolsFixture(t, () => ({ body: binaryOnly, ...gz }), { cacheRoot: null });
  const nothing = await f.run(root, "acquire", { url: "2512.01838v1", representation: "tex" });
  assert.equal(nothing.outcome, "completed", nothing.summary);
  assert.match(nothing.output!, /^Extraction: unavailable\. No text file was extracted\.$/m);
  assert.doesNotMatch(nothing.output!, /The files below are available/);
  const dirs = gzipSync(tar([{ name: "img/", content: "", type: "5" }, { name: "Plots/", content: "", type: "5" }, { name: "main.tex", content: `\\documentclass{article}\n% ${FIXTURE}\n` },
    { name: "link.tex", content: "", type: "2" }]));
  const d = await toolsFixture(t, () => ({ body: dirs, ...gz }), { cacheRoot: null });
  const withDirs = await d.run(root, "acquire", { url: "2512.01839v1", representation: "tex" });
  assert.deepEqual(withDirs.limits, ["download-and-unpack-safety"], "the link member is still refused");
  assert.match(withDirs.output!, /1 archive member \("link\.tex"\) was not extracted: a path that would leave its directory, or a link or another non-regular file/);
  assert.doesNotMatch(withDirs.output!, /"img\/"|"Plots\/"/, "the directory records are not named as refused");
  const onlyDirs = gzipSync(tar([{ name: "img/", content: "", type: "5" }, { name: "main.tex", content: `\\documentclass{article}\n% ${FIXTURE}\n` }]));
  const o = await toolsFixture(t, () => ({ body: onlyDirs, ...gz }), { cacheRoot: null });
  const clean = await o.run(root, "acquire", { url: "2512.01840v2", representation: "tex" });
  assert.match(clean.output!, /^Extraction: complete\./m);
  assert.equal(clean.limits, undefined);
});

test("F4/F5: an earlier extraction of the same bytes by the extractor used before definition 0.6.0 is kept and not named again: the text is extracted again and the result says why", async t => {
  const root = await task(t);
  const store = new FileRunStore(root);
  const archive = gzipSync(tar([{ name: "main.tex", content: `\\documentclass{article}\n% ${FIXTURE}\n` }]));
  const upload = "uploads/file-00000000-0000-4000-8000-000000000004/source.tar.gz";
  await store.writeText(upload, archive);
  await store.writeText("sources/extract-old-00000000/0001-main.tex", `\\documentclass{article}\n% ${FIXTURE}\n`);
  const old = Buffer.from(`\\documentclass{article}\n% ${FIXTURE}\n`);
  await appendRegistryLines(store, [{ schemaVersion: 1, event: "registered", fileId: "file-00000000-0000-4000-8000-00000000000a", path: "sources/extract-old-00000000/0001-main.tex",
    origin: "extracted_from_source", requestedBy: "model", originalName: "0001-main.tex", mediaType: "text/x-tex", bytes: old.length, sha256: sha(old), at: "2026-09-20T00:00:00.000Z",
    extraction: { from: upload, fromSha256: sha(archive), representation: "tex_source", location: `archive member main.tex of ${upload}`, extractor: "arxiv-source-text-extraction-v1", status: "complete", fileCount: 1 } }]);
  const f = await toolsFixture(t, () => ({ status: 404, body: "" }), { cacheRoot: null });
  const result = await f.run(root, "extract_source", { path: upload });
  assert.doesNotMatch(result.output!, /reused an earlier extraction/);
  assert.match(result.summary, /An extraction of the same bytes made in this task before definition 0\.6\.0 \(sources\/extract-old-00000000\) is kept as it is; the text was extracted again with the current extraction, which may also read members that one left out/);
  assert.equal((await registry(root)).filter(file => file.extraction?.extractor === SOURCE_TEXT_EXTRACTOR).length, 1);
});

test("F6: search pages: page N asks for the records after the first N-1 pages (arXiv start, INSPIRE page), each page is its own saved result while the first keeps its key, a page past the last record has none, and an identifier lookup does not use a page", async t => {
  const root = await task(t);
  const f = await toolsFixture(t, url => {
    const params = new URL(url).searchParams;
    if (url.startsWith("https://inspirehep.net/")) return { body: inspireJson([{ id: `${3000000 + Number(params.get("page"))}`, title: `Synthetic page ${params.get("page")}` }], 45) };
    if (params.get("id_list")) return { body: atomFeed([{ id: "2512.01836v1", title: "Synthetic record" }]) };
    const start = Number(params.get("start"));
    return { body: start >= 30 ? atomFeed([], 30) : atomFeed([{ id: `2401.0000${start / 10 + 1}v1`, title: `Synthetic start ${start}` }], 30) };
  });
  const second = await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 10, page: 2 });
  assert.equal(second.outcome, "completed", second.summary);
  const url = new URL(f.transport.calls.at(-1)!.url);
  assert.deepEqual([url.origin + url.pathname, url.searchParams.get("search_query"), url.searchParams.get("start"), url.searchParams.get("max_results")], ["https://export.arxiv.org/api/query", "all:synthetic", "10", "10"]);
  assert.match(second.summary, /^arXiv returned 1 record on page 2 \(records 11-11\) of 30 available for the query;/);
  assert.match(second.output!, /^Page 2 of the results in pages of 10: records 11-11\.$/m);
  const first = await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 10 });
  assert.equal(new URL(f.transport.calls.at(-1)!.url).searchParams.get("start"), "0", "page 1 is the application's address");
  assert.doesNotMatch(first.summary, /on page/);
  assert.equal(f.transport.count, 2, "page 1 is not answered with page 2's saved result");
  assert.match((await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 10, page: 2 })).summary, /Reused saved result/);
  const firstKey = { provider: "arxiv", query: "all:synthetic", maxResults: 10, transport: "injected_test" };
  assert.notEqual(SourceCache.key("search", { ...firstKey, page: 2 }), SourceCache.key("search", firstKey), "a later page is keyed by its number; the first page keeps the key it had");
  const past = await f.run(root, "search", { provider: "arxiv", query: "all:synthetic", maxResults: 10, page: 4 });
  assert.equal(past.outcome, "completed", past.summary);
  assert.match(past.summary, /^arXiv returned 0 records on page 4 \(none after record 30\) of 30 available/);
  assert.match(past.output!, /^Page 4 of the results in pages of 10: no records \(the page starts after record 30\)\.$/m);
  const inspire = await f.run(root, "search", { provider: "inspire", query: "t synthetic", maxResults: 20, page: 3 });
  const inspireUrl = new URL(f.transport.calls.at(-1)!.url);
  assert.deepEqual([inspireUrl.searchParams.get("page"), inspireUrl.searchParams.get("size")], ["3", "20"]);
  assert.match(inspire.summary, /^INSPIRE returned 1 record on page 3 \(records 41-41\) of 45 available/);
  const lookup = await f.run(root, "search", { provider: "arxiv", query: "2512.01836", page: 3 });
  assert.match(lookup.summary, /page \(3\) is not used by an identifier lookup, which returns one record per identifier\./);
  assert.equal(new URL(f.transport.calls.at(-1)!.url).searchParams.get("id_list"), "2512.01836");
  // The parameter: an integer within 1..50 (clamped), described with the tool.
  const [clamped] = checkToolEntries([{ tool: "search", query: "q", page: 60 }], ["search"]);
  assert.deepEqual([clamped.params.page, clamped.adjustments[0]?.checkId], [50, "tool-parameter-clamped"]);
  assert.match(toolCapabilityLists(["search"]).toolList, /Results come in pages of maxResults records; page 2 gives the records after the first page, and so on\./);
  assert.match(toolCapabilityLists(["search"]).toolList, /page \(optional: page of results, from 1; 1 when omitted; not used by an identifier lookup\)/);
});

test("inspire-citation-by-record: a citation search that names the cited work by its arXiv identifier is sent by its record number; without exactly one record, or when the lookup is not obtained, it is not sent and the result says why", async t => {
  const root = await task(t);
  const records = (url: string) => {
    const q = new URL(url).searchParams.get("q")!;
    if (q === "arxiv:2512.01836") return { body: inspireJson([{ id: "3088146", title: "Synthetic cited work", eprint: "2512.01836" }]) };
    if (q === "arxiv:2501.00002") return { body: inspireJson([{ id: "1", title: "One", eprint: "2501.00002" }, { id: "2", title: "Two", eprint: "2501.00002" }]) };
    if (q.startsWith("arxiv:")) return { body: inspireJson([]) };
    return { body: inspireJson([{ id: "3100001", title: "Synthetic citing work" }], 2) };
  };
  const f = await toolsFixture(t, records, { cacheRoot: null });
  const result = await f.run(root, "search", { provider: "inspire", query: "refersto:arxiv:2512.01836 and fulltext:\"synthetic phrase\"" });
  assert.equal(result.outcome, "completed", result.summary);
  assert.deepEqual(f.transport.calls.map(call => new URL(call.url).searchParams.get("q")), ["arxiv:2512.01836", "refersto:recid:3088146 and fulltext:\"synthetic phrase\""]);
  assert.match(result.summary, /The query named the cited work of a citation search by its arXiv identifier \(refersto:arxiv:2512\.01836\); INSPIRE finds the works that cite a record by its record number, so the record was looked up first \(arxiv:2512\.01836 is record 3088146; 1 more request, kept in tool-receipts\/[^)]+\) and the query was sent as: refersto:recid:3088146 and fulltext:"synthetic phrase"\./);
  assert.deepEqual(result.limits, ["inspire-citation-by-record"]);
  assert.match(result.output!, /^Query: refersto:recid:3088146 and fulltext:"synthetic phrase"$/m);
  assert.match(result.output!, /^Query as written: refersto:arxiv:2512\.01836 and fulltext:"synthetic phrase"$/m);
  assert.doesNotMatch(result.summary, /may not have read/);
  // No record, two records, the lookup not obtained: not sent.
  for (const [query, reason] of [["refersto:arxiv:2512.09999", /it found no record with that arXiv identifier, so no single record number could take its place\./],
    ["refersto: arxiv:2501.00002", /it found 2 records with that arXiv identifier/]] as const) {
    const sent = f.transport.count;
    const refused = await f.run(root, "search", { provider: "inspire", query });
    assert.equal(refused.outcome, "failed", refused.summary);
    assert.match(refused.summary, /^Not sent: the query names the cited work of a citation search as refersto:arxiv:/);
    assert.match(refused.summary, reason);
    assert.match(refused.summary, /The query was not sent\..*To search the works that cite a paper, find its INSPIRE record with arxiv:<identifier> and search refersto:recid:<record number>/);
    assert.equal(f.transport.count, sent + 1, "the lookup only");
  }
  const down = await toolsFixture(t, () => ({ status: 503, body: "" }), { cacheRoot: null, retryDelaysMs: [] });
  const unavailable = await down.run(root, "search", { provider: "inspire", query: "refersto:arxiv:2512.01836" });
  assert.equal(unavailable.outcome, "not_obtained", unavailable.summary);
  assert.match(unavailable.summary, /^Not sent: .*HTTP 503 \(service unavailable\) after 1 attempt/);
  assert.equal(down.transport.count, 1);
  // Other forms are sent as written with the note (tools.sourcesM9.test.ts); arXiv is never given the rewrite.
  const arxiv = await toolsFixture(t, () => ({ body: atomFeed([]) }), { cacheRoot: null });
  await arxiv.run(root, "search", { provider: "arxiv", query: "refersto:arxiv:2512.01836" });
  assert.equal(new URL(arxiv.transport.calls[0].url).searchParams.get("search_query"), "refersto:arxiv:2512.01836");
  const promptText = LIGHTWEIGHT_CHECK_REGISTRY.entries.find(entry => entry.checkId === "inspire-citation-by-record")!.promptText;
  assert.ok(toolCapabilityLists(["search"]).rulePrompts.includes(promptText), "the rule is quoted with search");
  assert.match(toolCapabilityLists(["search"]).toolList, /An INSPIRE full-text term \(fulltext:"\.\.\."\) matches the phrase word for word as written; no result means only that this phrase does not occur\./, "M10b P2");
});
