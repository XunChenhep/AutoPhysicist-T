// Check registry v1 (implementation plan M7 item 6 and its acceptance "每条登记检查都有可满足性测试"; charter 7.2:
// every kept check is discoverable, satisfiable, reports everything at once and is actionable). Each registered
// check has a test showing that the accepted form goes through: for a check that rejects, the operation with the
// acceptable value runs; for a check that records a limitation, nothing is rejected and the run continues. The
// checks registered before M7 keep their satisfiability tests where they were written (listed below and verified
// to exist); the two limit entries of M7 are exercised here with the real source tools over injected bytes.
// Offline: the deny-network shim is loaded; every response is constructed bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { LIGHTWEIGHT_CHECK_REGISTRY } from "../../src/generated/lightweightFlow.generated.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { checksForTool, toolCapabilityLists } from "../../src/lightweight/toolRequests.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { FIXTURE, sourceArchive, tar, toolsFixture, type Answer } from "./helpers/sourceFixtures.js";
import { newTask } from "./helpers/taskFixture.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const task = async (t: TestContext) => (await newTask(t)).root;
const registry = (root: string) => readFileRegistry(new FileRunStore(root));

/** Where each check registered before M7 shows that its accepted form goes through (file, start of the test name). */
const EARLIER: Record<string, [string, string]> = {
  "duplicate-advance": ["advanceControl.test.ts", "concurrent advance: one wins, the other is rejected through the registry"],
  "answer-not-for-open-call": ["routes.handoff.test.ts", "FP-G02 a manual answer binds to its callId only"],
  "exit-not-offered": ["pauseExits.test.ts", "the budget exit keeps counted usage"],
  "operation-input-invalid": ["pauseExits.test.ts", "unusable operation parameters are rejected through the registry (operation-input-invalid)"],
  "task-id-directory-mismatch": ["identity.test.ts", "taskId different from the directory is a local defect"],
  "tool-path-outside-task": ["tools.satisfiability.test.ts", "every path listed by list_files, registered in run/files.jsonl or named by a request passes the path checks"],
  "tool-parameter-unexecutable": ["toolRounds.test.ts", "three entries, one unexecutable: the other two run"],
  "tool-block-lenient-reading": ["toolRounds.test.ts", "a none-like word in brackets or quotes"],
  "tool-parameter-clamped": ["toolRounds.test.ts", "lenient parsing: unknown keys, out-of-range numbers and aliases are never rejected"],
  "tool-parameter-alias": ["toolRounds.test.ts", "lenient parsing: unknown keys, out-of-range numbers and aliases are never rejected"],
  "tool-parameter-ignored": ["toolRounds.test.ts", "lenient parsing: unknown keys, out-of-range numbers and aliases are never rejected"],
  "file-name-normalization": ["deliveryFiles.test.ts", "file names: unsafe names are made safe inside files/"],
  "continuation-splice": ["truncation.test.ts", "a continuation completes the answer"],
  "line-ending-normalization": ["deliveryFiles.test.ts", "line endings: CRLF and CR in the body, note and issues are saved as LF"],
  "tool-rule-unsatisfiable": ["toolRounds.test.ts", "a rule that cannot be satisfied is a local defect"],
  "legacy-task-read-only": ["routes.legacyGuard.test.ts", "FP-T04 every legacy write endpoint of the route tables is guarded"],
  // M11a: the program time and output limits (a run within the limits completes; the real process tree in v2/python.real.v2.ts).
  "python-output-limit": ["pythonTools.test.ts", "python-output-limit: output over the task's output limit ends the run's process tree"],
  // M11a, definition 0.6.0 (M10b F7): an INSPIRE citation search by arXiv identifier is sent by record number (a search by record number goes as written).
  "inspire-citation-by-record": ["tools.m11aSources.test.ts", "inspire-citation-by-record: a citation search that names the cited work by its arXiv identifier is sent by its record number"],
};
/**
 * M12a (definition 0.7.0; revision procedure item 6): the entries whose texts M12a changed, and the tests where the accepted form with the
 * new values goes through. No entry is added: the hard budget is a technical pause of charter 7.1 (hard_budget), not a registered check.
 */
const M12A_CHANGED: Record<string, [string, string, string]> = {
  // Part A: the promptText says where the copies of a run's script and output are kept and names the run's receipt.
  "python-output-limit": ["pythonTools.test.ts", "M12a part A: a run keeps a copy of its script as it started", "run/executions/<execId>/source/ and outputs/"],
  // Part B1: preventsFailure names the budget and writing-reserve values of requests, cost and active time and an adjust_budget exit
  // with no budget value; with usable values the budget is set and the run continues.
  "operation-input-invalid": ["pauseExits.test.ts", "acceptance A3 (M12a part B, decisions D15, D16)", "an adjust_budget exit that names no budget value"],
};
/**
 * M13a (definition 0.8.0; revision procedure item 6; design Part F): no entry is added (the local part of the Final Report, the reference
 * matching and the manuscript PDF reject, pause or reroute nothing; check-registry.md). The entry whose texts M13a changed (the coordinator's
 * ruling on part D, N21: the file tools leave out final/ and the manuscript PDF attempts as they leave out service/), and the test where the
 * accepted form with the new text goes through: a reading version and a manuscript/ directory elsewhere stay task files that list_files lists
 * and read_file reads, and the request checks refuse only the left-out paths, with the accepted form.
 */
const M13A_CHANGED: Record<string, [string, string, string]> = {
  "tool-path-outside-task": ["tools.sources.test.ts", "M13a (rulings on N21 and D26): list_files, read_file and extract_source neither list nor open final/ or a manuscript PDF attempt",
    "the local part of the Final Report (final/), the manuscript PDF attempts (presentations/<stage>/manuscript/)"],
};
/** The entries of M7, exercised in this file. */
const HERE_TESTED = ["file-size-and-disk-protection", "download-and-unpack-safety"];

test("check registry v1: every registered check has a satisfiability test (the earlier checks where they were written, the M7 limits here)", async () => {
  const ids = LIGHTWEIGHT_CHECK_REGISTRY.entries.map(entry => entry.checkId as string);
  assert.deepEqual([...Object.keys(EARLIER), ...HERE_TESTED].sort(), [...ids].sort(), "every registry entry, and only these, is covered");
  for (const [checkId, [file, title]] of Object.entries(EARLIER)) {
    const source = await fs.readFile(path.join(HERE, file), "utf8");
    assert.ok(source.includes(`test("${title}`) || source.includes(`test(\`${title}`), `${checkId}: ${file} has the test "${title} …"`);
  }
});

test("file-size-and-disk-protection: an oversized response is not obtained and names the limit; a response within the limit of the same request is obtained (satisfiable); nothing pauses and nothing is registered from the refused bytes", async t => {
  const root = await task(t);
  let oversized = true;
  const f = await toolsFixture(t, (): Answer => (oversized
    ? { body: "x", headers: { "content-length": String(64 * 1024 * 1024) } }
    : { body: sourceArchive(), headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  const refused = await f.run(root, "acquire", { url: "2512.01836v2", representation: "tex" });
  assert.equal(refused.outcome, "not_obtained", refused.summary);
  assert.deepEqual(refused.limits, ["file-size-and-disk-protection"]);
  assert.match(refused.summary, /A registered safety limit applied \(file-size-and-disk-protection\): the response exceeds the download size limit \(payload_too_large/);
  assert.match(refused.summary, /The user can upload the original file/);
  assert.equal((await registry(root)).length, 0, "the refused bytes are not a source");
  oversized = false;
  const obtained = await f.run(root, "acquire", { url: "2512.01836v2", representation: "tex" });
  assert.equal(obtained.outcome, "completed", obtained.summary);
  assert.ok((await registry(root)).some(file => file.origin === "retrieved"));
});

test("file-size-and-disk-protection: an archive over its text limit is extracted in whole files only and says so; a PDF over its page limit gives no text and names the limit; within the limits the same tools extract (satisfiable)", async t => {
  const root = await task(t);
  // A small TeX file, one of 33 MiB (over the 32 MiB text limit of extraction, runtime-defaults.md section 5) and another small one.
  const members = [{ name: "main.tex", content: `% ${FIXTURE}\n\\input{big}\n` }, { name: "big.tex", content: Buffer.alloc(33 * 1024 * 1024, 0x61) }, { name: "end.tex", content: `% ${FIXTURE} end\n` }];
  await fs.mkdir(path.join(root, "uploads/big"), { recursive: true });
  await fs.writeFile(path.join(root, "uploads/big/source.tar.gz"), gzipSync(tar(members)));
  const f = await toolsFixture(t, () => ({ status: 404 }), { cacheRoot: null,
    pdfExtractor: { version: "injected-test-pdf-limit-v1", extract: async () => { throw new Error("PDF page limit exceeded or page count unavailable."); } } });
  const archive = await f.run(root, "extract_source", { path: "uploads/big/source.tar.gz" });
  assert.equal(archive.outcome, "completed", archive.summary);
  assert.deepEqual(archive.limits, ["file-size-and-disk-protection"]);
  assert.match(archive.output!, /A registered safety limit applied \(file-size-and-disk-protection\): the source exceeds the decoding limits of extraction \(source_text_budget_exceeded \(limit=33554432\)\), so only whole files within the limits were extracted\./);
  const extracted = (await registry(root)).filter(file => file.origin === "extracted_from_source");
  assert.deepEqual(extracted.map(file => file.path.split("/").at(-1)), ["0001-main.tex", "0002-end.tex"], "whole files within the limit only; nothing is cut inside a file");
  assert.ok(extracted.every(file => file.extraction?.status === "partial"), "marked partial");
  await fs.writeFile(path.join(root, "uploads/big/paper.pdf"), "%PDF-1.4 synthetic oversized");
  const pdf = await f.run(root, "extract_source", { path: "uploads/big/paper.pdf" });
  assert.equal(pdf.outcome, "failed", "no text was extracted");
  assert.deepEqual(pdf.limits, ["file-size-and-disk-protection"]);
  assert.match(pdf.summary, /A registered safety limit applied \(file-size-and-disk-protection\): the PDF exceeds the page or text limit of extraction \(PDF page limit exceeded or page count unavailable\), so no text was extracted from it\./);
  // Within the limits the same tool extracts, and no limit is named.
  await fs.writeFile(path.join(root, "uploads/big/small.tar.gz"), gzipSync(tar([members[0], members[2]])));
  const small = await f.run(root, "extract_source", { path: "uploads/big/small.tar.gz" });
  assert.equal(small.outcome, "completed");
  assert.equal(small.limits, undefined);
});

test("download-and-unpack-safety: a redirect away from the official addresses is not followed, HTML bytes are not the paper, an unsafe archive member is not extracted; each names the limit, and the official source within the rules is obtained (satisfiable)", async t => {
  const root = await task(t);
  const away = await toolsFixture(t, () => ({ status: 302, headers: { location: "https://mirror.example.org/src/2512.01836" } }), { cacheRoot: null });
  const moved = await away.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
  assert.equal(moved.outcome, "not_obtained", moved.summary);
  assert.deepEqual(moved.limits, ["download-and-unpack-safety"]);
  assert.match(moved.summary, /A registered safety limit applied \(download-and-unpack-safety\): the download did not stay within the official addresses and their rules/);
  assert.equal(away.transport.count, 1, "the redirect target was never requested");
  const html = await toolsFixture(t, () => ({ body: "<html><body>Gateway</body></html>" }), { cacheRoot: null });
  const page = await html.run(root, "acquire", { url: "2512.01836v1", representation: "tex" });
  assert.deepEqual([page.outcome, page.limits], ["not_obtained", ["download-and-unpack-safety"]]);
  // The fixture archive holds ../../outside.txt: the other members are extracted, that one is not, and the result says why.
  const official = await toolsFixture(t, () => ({ body: sourceArchive(), headers: { "content-type": "application/gzip" } }), { cacheRoot: null });
  const obtained = await official.run(root, "acquire", { url: "2512.01836v2" });
  assert.equal(obtained.outcome, "completed", obtained.summary);
  assert.deepEqual(obtained.limits, ["download-and-unpack-safety"]);
  assert.match(obtained.output!, /A registered safety limit applied \(download-and-unpack-safety\): 1 archive member \("\.\.\/\.\.\/outside\.txt"\) was not extracted: a path that would leave its directory, or a link or another non-regular file\./);
  await assert.rejects(fs.access(path.join(root, "outside.txt")));
  assert.ok((await registry(root)).some(file => file.origin === "extracted_from_source" && file.path.endsWith("0001-main.tex")), "the safe members are extracted");
  // A link member is not followed either.
  await fs.mkdir(path.join(root, "uploads/link"), { recursive: true });
  await fs.writeFile(path.join(root, "uploads/link/source.tar.gz"), gzipSync(tar([{ name: "main.tex", content: `% ${FIXTURE}\n` }, { name: "link.tex", content: "", type: "2" }])));
  const linked = await official.run(root, "extract_source", { path: "uploads/link/source.tar.gz" });
  assert.deepEqual([linked.outcome, linked.limits], ["completed", ["download-and-unpack-safety"]]);
  assert.match(linked.output!, /"link\.tex"\) was not extracted/);
});

test("the limit entries are discoverable: a request that offers search, acquire or extract_source quotes both rules verbatim, and a result that one shaped names its checkId", () => {
  for (const tool of ["search", "acquire", "extract_source"] as const) {
    const { rulePrompts } = toolCapabilityLists([tool]);
    for (const checkId of HERE_TESTED) {
      assert.ok(checksForTool(tool).includes(checkId as never), `${tool}: ${checkId}`);
      assert.ok(rulePrompts.includes(LIGHTWEIGHT_CHECK_REGISTRY.entries.find(entry => entry.checkId === checkId)!.promptText), `${tool} quotes ${checkId}`);
    }
  }
});

test("M12a (definition 0.7.0): no registry entry was added for the budget; the entries whose texts changed keep a satisfiability test with the new values", async () => {
  const ids = LIGHTWEIGHT_CHECK_REGISTRY.entries.map(entry => entry.checkId as string);
  assert.equal(ids.length, Object.keys(EARLIER).length + HERE_TESTED.length);
  assert.ok(!ids.some(id => /budget|reserve|price/.test(id)), "the hard budget pauses (charter 7.1); it is not a check of the registry");
  for (const [checkId, [file, title, text]] of Object.entries(M12A_CHANGED)) {
    const entry = LIGHTWEIGHT_CHECK_REGISTRY.entries.find(item => item.checkId === checkId)!;
    assert.ok(`${entry.promptText} ${entry.preventsFailure}`.includes(text), `${checkId}: the text changed in M12a (${text})`);
    const source = await fs.readFile(path.join(HERE, file), "utf8");
    assert.ok(source.includes(`test("${title}`), `${checkId}: ${file} has the test "${title} …"`);
  }
});

test("M13a (definition 0.8.0): no registry entry was added (still 20); the entry whose texts changed (tool-path-outside-task: final/ and the manuscript PDF attempts) keeps its satisfiability test and one for the new text", async () => {
  const ids = LIGHTWEIGHT_CHECK_REGISTRY.entries.map(entry => entry.checkId as string);
  assert.equal(ids.length, 20);
  assert.ok(!ids.some(id => /manuscript|conclusion|reference|final/.test(id)), "the local part, the matching and the manuscript PDF are not checks of the registry");
  for (const [checkId, [file, title, text]] of Object.entries(M13A_CHANGED)) {
    const entry = LIGHTWEIGHT_CHECK_REGISTRY.entries.find(item => item.checkId === checkId)!;
    assert.ok(entry.promptText.includes(text) && entry.preventsFailure.includes("final/") && entry.preventsFailure.includes("presentations/<stage>/manuscript/"), `${checkId}: the text changed in M13a (${text})`);
    assert.ok(EARLIER[checkId], `${checkId} keeps its earlier satisfiability test`);
    const source = await fs.readFile(path.join(HERE, file), "utf8");
    assert.ok(source.includes(`test("${title}`), `${checkId}: ${file} has the test "${title} …"`);
  }
});
