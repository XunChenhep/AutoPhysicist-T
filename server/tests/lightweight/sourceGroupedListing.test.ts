// Flow 1.5.0 (M287 part B, F4): the source files the tools saved under sources/, listed by path at level three, go grouped by
// directory in the list of materials not provided complete: a directory of several files has one line with the label of the file
// retrieved into it and which of its files are text extracted from it, then one line per file with its full path, type and size; a
// file alone in its directory (a search result) keeps one line, its search address given as its decoded query. The line each file
// had goes verbatim into the note of its inventory entry, and the listing says where those lines are and, in a request without a
// reading tool (wrap-up), that it cannot read them. A file named by a tool request of the stage, a user's file and a model-written
// file keep their lines; every path stays in the request literally (taskFixture assertRequestRecords). Constructed with the real
// engine, the real source tools over an injected transport (no network) and scripted answers; no research.
// Set LW_F4_EVIDENCE to a file to keep the measured listing sizes there (JSON).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { fileTypeByName } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { readFileRegistry, registrationLine, type RegisteredFile } from "../../src/lightweight/userFiles.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { atomFeed, FIXTURE, inspireJson, tar, toolsFixture } from "./helpers/sourceFixtures.js";
import { assertRequestRecords, copyTask, newTask, readJson } from "./helpers/taskFixture.js";

const { compareCodexFirstRequests } = await import(pathToFileURL(path.join(import.meta.dirname, "../../../tools/lightweight/blind/codexStageBinding.mjs")).href);

const NOTE = "grouped by directory in the request; its listing line without the grouping: ";
const LISTING = "## Materials not provided complete in this request";
const ACQUIRED = ["2401.20011v1", "2401.20012v1", "2401.20013v1"];
const UPLOAD = "uploads/file-00000000-0000-4000-8000-0000000000f4/notes.txt";
/** The searches: an arXiv query, an arXiv identifier lookup, two INSPIRE pages (one query with quotes); each saves one results.md. */
const SEARCHES: readonly { params: Record<string, unknown>; decoded: string }[] = [
  { params: { query: "abs:synthetic AND abs:grouping", maxResults: 5 }, decoded: 'export.arxiv.org query "abs:synthetic AND abs:grouping", page 1, 5 per page' },
  { params: { query: "2401.20021 2401.20022" }, decoded: 'export.arxiv.org identifier lookup "2401.20021,2401.20022"' },
  { params: { provider: "inspire", query: "refersto:recid:42", maxResults: 5, page: 2 }, decoded: 'inspirehep.net query "refersto:recid:42", page 2, 5 per page' },
  { params: { provider: "inspire", query: 'fulltext:"synthetic grouping" and a:Someone', maxResults: 3 }, decoded: 'inspirehep.net query "fulltext:\\"synthetic grouping\\" and a:Someone", page 1, 3 per page' },
];

/** A TeX source archive of four text members (each extracted to a file of text/). */
const archive = (id: string) => gzipSync(tar([
  { name: "main.tex", content: `\\documentclass{article}\n% ${FIXTURE} ${id}\n\\begin{document}\n\\input{appendix}\nText.\n\\end{document}\n` },
  { name: "appendix.tex", content: `% ${FIXTURE} appendix of ${id}\nMore text.\n` },
  { name: "refs.bib", content: `@article{key${id.replace(/\W/g, "")}, title={${FIXTURE}}}\n` },
  { name: "macros.sty", content: `% ${FIXTURE} macros\n\\newcommand{\\x}{x}\n` },
]));

/** A task whose tools retrieved three archives (with their extracted text) and four search results, with an upload and a written file. */
async function sourcesTask(t: Parameters<typeof newTask>[0]) {
  const { root } = await newTask(t, { roundCap: 1 });
  const store = new FileRunStore(root);
  const uploaded = `${FIXTURE}\nuser notes\n`;
  await store.writeText(UPLOAD, uploaded);
  await store.appendLine("run/files.jsonl", JSON.stringify(registrationLine({ fileId: "file-00000000-0000-4000-8000-0000000000f4", path: UPLOAD, originalName: "notes.txt",
    mediaType: "text/plain", bytes: Buffer.from(uploaded), at: "2026-10-30T00:00:00.000Z" })));
  const f = await toolsFixture(t, url => {
    if (url.startsWith("https://arxiv.org/src/")) return { body: archive(url.slice("https://arxiv.org/src/".length)) };
    if (url.includes("inspirehep.net")) return { body: inspireJson([{ id: "7001", title: "Synthetic citing work", abstract: "Synthetic abstract." }, { id: "7002", title: "Another" }]) };
    if (url.includes("id_list=")) return { body: atomFeed([{ id: "2401.20021v1", title: "Synthetic A" }, { id: "2401.20022v2", title: "Synthetic B" }]) };
    return { body: atomFeed([{ id: "2401.20031v1", title: "Synthetic C", summary: "Synthetic abstract." }]) };
  });
  for (const id of ACQUIRED) assert.equal((await f.run(root, "acquire", { url: id })).outcome, "completed", id);
  for (const search of SEARCHES) assert.equal((await f.run(root, "search", search.params)).outcome, "completed", JSON.stringify(search.params));
  assert.equal((await f.run(root, "write_file", { path: "working/notes.md", content: "Constructed note.\n" })).outcome, "completed");
  return { root, store, f };
}

/** The listing section of a request: from its heading to the next top-level heading. */
function listingSection(text: string): string {
  const start = text.indexOf(`\n${LISTING}\n`);
  assert.ok(start >= 0, "the request has a listing of materials not provided complete");
  const end = text.indexOf("\n## ", start + LISTING.length + 2);
  return text.slice(start + 1, end < 0 ? undefined : end);
}
const bytes = (text: string) => Buffer.byteLength(text);
const count = (value: number) => value.toLocaleString("en-US");
/** The label the request gives a registered source file of this fixture (request.ts ownLabelOfRegistered), its address as given. */
function label(file: RegisteredFile, address = file.retrieval?.url): string {
  if (file.origin === "retrieved") return `Retrieved file (${file.retrieval!.representation} from ${address}, obtained ${file.retrieval!.obtainedAt}, test transport; requested by the model)`;
  assert.equal(file.origin, "extracted_from_source");
  return `Extracted text (TeX source, ${file.extraction!.location}; requested by the model)`;
}
const facts = (file: RegisteredFile) => `${fileTypeByName(file.path)} file, ${count(file.bytes)} bytes`;
/** The line the listing gives the file without the grouping (materials.ts renderItem, listed by path). */
const ungrouped = (file: RegisteredFile) => `- ${file.path} (${label(file)}; level three, listed by path; ${facts(file)})`;

test("F4 (flow 1.5.0, constructed): source files under sources/ are listed grouped by directory, a search address as its decoded query; each replaced line is the note of its inventory entry; a file read in the stage keeps its line; a wrap-up says it cannot read those lines", async t => {
  const { root, store, f } = await sourcesTask(t);
  const registry = (await readFileRegistry(store)).filter(file => file.status === "in_use");
  const sources = registry.filter(file => file.path.startsWith("sources/"));
  const acquired = ACQUIRED.map(id => {
    const original = sources.find(file => file.origin === "retrieved" && file.retrieval?.url === `https://arxiv.org/src/${id}`)!;
    const directory = original.path.slice(0, original.path.lastIndexOf("/") + 1);
    return { original, directory, text: sources.filter(file => file.origin === "extracted_from_source" && file.extraction?.from === original.path) };
  });
  assert.ok(acquired.every(group => group.text.length === 4 && group.text.every(file => file.path.startsWith(`${group.directory}text/`))), "each archive gave four files of text in its directory");
  const results = SEARCHES.map((search, index) => {
    const file = sources.filter(item => item.origin === "retrieved" && item.path.endsWith("/results.md"))[index];
    assert.ok(file && /^sources\/search-(arxiv|inspire)-[^/]+\/results\.md$/.test(file.path), JSON.stringify(search.params));
    return { file, decoded: search.decoded };
  });
  assert.equal(sources.length, 3 * 5 + SEARCHES.length, "three archives with four files of text each, and four search results");
  const read = acquired[0].text[0];

  const perStage = new Map<string, number>();
  const provider = new ScriptedProvider(request => {
    const number = (perStage.get(request.stageId) ?? 0) + 1;
    perStage.set(request.stageId, number);
    return request.stageId === "reference_intake" && number === 1 ? { text: toolBlock([{ tool: "read_file", path: read.path }]), finishReason: "stop" } : constructedAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools: f.tools });
  for (const stageId of ["reference_intake", "source_resolution_digest", "source_formula_ledger", "literature_survey"]) {
    const result = await engine.advance();
    assert.equal(result.view.position?.delivered.at(-1), stageId, `${stageId} delivered: ${JSON.stringify(result.view.machine)}`);
  }
  await assertRequestRecords(root, provider.requests);
  const [first, wrapUp] = provider.requests.filter(request => request.stageId === "reference_intake");
  const survey = provider.requests.find(request => request.stageId === "literature_survey")!;
  assert.ok(wrapUp.requestText.includes("\n## Wrap-up\n"), "the second request of Reference Intake is its wrap-up (one supplementary round)");
  const evidence: Record<string, unknown>[] = [];

  const check = async (request: ProviderRequest, where: string, options: { readable: boolean; kept: readonly RegisteredFile[]; atLevelTwo: readonly RegisteredFile[] }) => {
    const text = request.requestText, listing = listingSection(text);
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const grouped = sources.filter(file => !options.kept.includes(file) && !options.atLevelTwo.includes(file));
    // The block says how many files, where their lines are (the inventory of the call named in the last section; review fix: never the
    // literal call id) and whether this request can read them.
    const whereFull = options.readable ? [fillCommon("materials-sources-read"), fillCommon("materials-sources-list")].join(" ") : fillCommon("materials-sources-no-read");
    const block = fillCommon("materials-sources-grouped", { fileCount: `${grouped.length} files`, whereFull });
    assert.ok(listing.includes(`\n\n${block}\n\n`), `${where}: the grouping block (${listing.slice(0, 1200)})`);
    assert.ok(block.includes("calls/<callId>/inputs.json with the call named in the section This request") && !listing.includes(request.callId), `${where}: the inventory named without the call id`);
    assert.equal(listing.includes(fillCommon("materials-sources-read")), options.readable, `${where}: the inventory is said to be readable only with read_file`);
    // Each acquisition directory: one line with the archive's own label and how many files of text were extracted from it, then its files.
    for (const group of acquired) {
      const files = [group.original, ...group.text].filter(file => grouped.includes(file));
      const textCount = group.text.filter(file => grouped.includes(file)).length;
      const name = group.original.path.slice(group.directory.length);
      assert.ok(listing.includes([`- ${group.directory} (${name}: ${label(group.original)}; ${textCount} files of text extracted from ${name})`,
        ...files.map(file => `  - ${file.path} (${facts(file)})`)].join("\n")), `${where}: ${group.directory} grouped`);
    }
    // A search result alone in its directory: one line, its address as its decoded query.
    for (const { file, decoded } of results)
      assert.ok(listing.includes(`\n- ${file.path} (${label(file, decoded)}; ${facts(file)})\n`), `${where}: ${file.path} with ${decoded}`);
    assert.doesNotMatch(listing, /inspirehep\.net\/api|export\.arxiv\.org\/api|https:\/\/arxiv\.org\/src\/[^,]*, obtained [^;]*; requested by the model\); level three/, `${where}: no full address in the grouped listing`);
    // Lines that stay: a file named by a tool request of the stage, the model-written file, a user's file at level three.
    for (const file of options.kept) assert.ok(listing.includes(`\n${ungrouped(file)}\n`), `${where}: ${file.path} keeps its line`);
    assert.match(listing, /\n- working\/notes\.md \(File written by write_file \(requested by the model, [^)]+\); level three, listed by path; text file, /, `${where}: the written file keeps its line`);
    // The inventory: every grouped file's note is its ungrouped line, verbatim; no other entry has such a note.
    for (const file of sources) {
      const entries = inventory.entries.filter(entry => entry.path === file.path);
      assert.equal(entries.length, 1, `${where}: ${file.path} has one entry`);
      const [entry] = entries;
      if (options.atLevelTwo.includes(file)) { assert.equal(entry.level, 2, `${where}: ${file.path} at level two`); continue; }
      assert.deepEqual([entry.level, entry.delivery, entry.role, entry.bytes, entry.sha256], [3, "path_only", "source_file", file.bytes, null], `${where}: ${file.path}`);
      assert.equal(entry.note, grouped.includes(file) ? `${NOTE}${ungrouped(file)}` : undefined, `${where}: ${file.path} note`);
      assert.ok(text.includes(file.path), `${where}: ${file.path} named literally`);
    }
    assert.ok(inventory.entries.filter(entry => entry.note?.startsWith(NOTE)).every(entry => entry.path.startsWith("sources/")), `${where}: only source files are grouped`);
    // Size: the grouped block against the lines it replaced.
    const blockStart = listing.indexOf(block), replaced = grouped.reduce((sum, file) => sum + bytes(ungrouped(file)) + 1, 0);
    const groupedBytes = bytes(listing.slice(blockStart));
    assert.ok(groupedBytes < replaced, `${where}: the grouped block (${groupedBytes} bytes) is smaller than the lines it replaced (${replaced} bytes)`);
    evidence.push({ where, callId: request.callId, groupedFiles: grouped.length, replacedLineBytes: replaced, groupedBlockBytes: groupedBytes, listingBytes: bytes(listing), requestBytes: bytes(text) });
  };

  await check(first, "reference_intake request 1 (read_file and list_files offered)", { readable: true, kept: [], atLevelTwo: [] });
  // What the block says: read_file with find set to a file's path shows the lines of the inventory that name it, the note among them.
  const found = await f.run(root, "read_file", { path: callPaths(first.callId).inputs, find: read.path });
  assert.equal(found.outcome, "completed");
  assert.ok(found.output?.includes(`"note": ${JSON.stringify(`${NOTE}${ungrouped(read)}`)}`), found.output);
  await check(wrapUp, "reference_intake wrap-up (no tools)", { readable: false, kept: [read], atLevelTwo: [] });
  // Literature Survey: the bibliographies the stage starts from are level-two material, not in the listing; the user's file keeps its line.
  const bibliographies = sources.filter(file => file.path.endsWith(".bib"));
  assert.equal(bibliographies.length, 3);
  await check(survey, "literature_survey request 1", { readable: true, kept: [], atLevelTwo: bibliographies });
  assert.match(listingSection(survey.requestText), new RegExp(`\\n- ${UPLOAD.replaceAll(".", "\\.")} \\(User-provided file "notes\\.txt", added 2026-10-30T00:00:00\\.000Z; level three, listed by path; text file, `),
    "a user's file keeps its line");
  if (process.env.LW_F4_EVIDENCE) await fs.writeFile(process.env.LW_F4_EVIDENCE, `${JSON.stringify(evidence, null, 2)}\n`);
});

// M287 part B review fix (blocker): the grouped block once named calls/<this call>/inputs.json, so a request with grouped sources carried
// its call id on a second line besides the call line of its last section (F2). The first-request binding (codexStageBinding.mjs, which
// normalizes only that call line in layout 2) then refused a capture and the instance's first request of the same state, and a carried
// tool-offering self-test differed from the instance's first request in two lines (blind-procedure.md section 10). Now the block names
// the inventory as calls/<callId>/inputs.json of the call named in the section This request. Fresh task, the source tools run by the
// user before the first call (as service.userTool does), the task copied as the Codex capture copies it, the first request prepared in
// each copy under its own call id.
test("F4 with F2 (flow 1.5.0, constructed): a first request with grouped sources names its call id only in its call line; two compositions of the same state differ only there and the first-request binding accepts them", async t => {
  const { root } = await newTask(t, { roundCap: 1 });
  const f = await toolsFixture(t, url => url.startsWith("https://arxiv.org/src/") ? { body: archive(url.slice("https://arxiv.org/src/".length)) }
    : { body: atomFeed([{ id: "2401.20031v1", title: "Synthetic C", summary: "Synthetic abstract." }]) });
  let op = 0;
  const byUser = () => ({ opId: `user-tool-00000000-0000-4000-8000-${String(++op).padStart(12, "0")}`, requestedBy: "user" as const });
  for (const id of ACQUIRED) assert.equal((await f.run(root, "acquire", { url: id }, byUser())).outcome, "completed", id);
  for (const query of ["abs:synthetic", "abs:grouping", "abs:other", "abs:fourth"]) assert.equal((await f.run(root, "search", { query, maxResults: 5 }, byUser())).outcome, "completed", query);
  const copy = await copyTask(t, { root });
  const first = async (taskRoot: string) => {
    const provider = new ScriptedProvider(request => constructedAnswer(request));
    await (await LightweightEngine.open(taskRoot, { provider, tools: f.tools })).advance();
    const { callId } = provider.requests[0], paths = callPaths(callId);
    return { callId, request: await fs.readFile(path.join(taskRoot, paths.request)), inputs: await readJson<InputInventory & { requestLayout?: number }>(taskRoot, paths.inputs),
      meta: await readJson<Record<string, unknown>>(taskRoot, paths.meta) };
  };
  const a = await first(root), b = await first(copy);
  assert.notEqual(a.callId, b.callId);
  const text = a.request.toString("utf8"), lines = text.split("\n"), other = b.request.toString("utf8").split("\n");
  assert.equal(a.inputs.requestLayout, 2);
  assert.ok(text.includes("\nSource files grouped by directory (19 files below): "), "the source files are grouped in this request");
  const status = lines.lastIndexOf("## This request");
  assert.deepEqual(lines.flatMap((line, index) => line.includes(a.callId) ? [index] : []), [status + 2], "the call id is named only in the call line of the last section");
  assert.equal(lines.length, other.length);
  assert.deepEqual(lines.flatMap((line, index) => line === other[index] ? [] : [[line, other[index]]]), [[`Call ${a.callId}.`, `Call ${b.callId}.`]], "the two compositions differ only in their call line");
  const bound = compareCodexFirstRequests({ capturedRequest: a.request, actualRequest: b.request, capturedCallId: a.callId, actualCallId: b.callId, capturedInputs: a.inputs, actualInputs: b.inputs,
    capturedMeta: a.meta, actualMeta: b.meta, stageId: "reference_intake", estimateTokens, taskCreatedAt: (await readJson<{ createdAt: string }>(root, "task.json")).createdAt });
  assert.deepEqual(bound.mechanicalDifferences.actual.filter((difference: { kind: string }) => difference.kind !== "budget_snapshot_at").map((difference: { kind: string; line?: number }) => [difference.kind, difference.line]),
    [["current_call_header", status + 3]], "the binding witnesses only the call line");
});
