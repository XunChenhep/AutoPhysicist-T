// File provenance and task source files (implementation plan M7 item 5; M4 decision 2; charter 5, 8):
// run/files.jsonl registers every task file with one of the five origin classes (user-provided,
// retrieved, extracted from a source with representation and location, model-written, program output)
// and says whether the model or the user asked for it; the requests offer the task source files
// (user-provided, retrieved, extracted) at level two as the flow definition says (0.5.0: the user's files in
// stage 01, every source file in 02-03, the bibliography in 04) and every registered file at level three by
// path elsewhere; a saved tool output kept inside an old record still goes
// complete. Offline: deny-network shim, injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { registerFiles } from "../../src/lightweight/provenance.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { LIGHTWEIGHT_STAGES, stageLabel, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import { FILE_ORIGINS, readFileRegistry, registrationLine } from "../../src/lightweight/userFiles.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { atomFeed, FIXTURE, sourceArchive, tar, toolsFixture } from "./helpers/sourceFixtures.js";
import { newTask, readJson, readState } from "./helpers/taskFixture.js";

const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);

/** A task with an upload, an acquired and extracted source, a search, a model-written file and a program output placeholder. */
async function populated(t: Parameters<typeof newTask>[0]) {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const upload = "uploads/file-00000000-0000-4000-8000-000000000001/notes.txt";
  await store.writeText(upload, `${FIXTURE}\nuser notes\n`);
  await store.appendLine("run/files.jsonl", JSON.stringify(registrationLine({ fileId: "file-00000000-0000-4000-8000-000000000001", path: upload, originalName: "notes.txt", mediaType: "text/plain",
    bytes: Buffer.from(`${FIXTURE}\nuser notes\n`), at: "2026-09-26T00:00:00.000Z" })));
  const f = await toolsFixture(t, url => (url.includes("export.arxiv.org") ? { body: atomFeed([{ id: "2401.00001", title: "Synthetic", summary: "abstract" }]) } : { body: sourceArchive() }));
  assert.equal((await f.run(root, "acquire", { url: "2512.01836" })).outcome, "completed");
  assert.equal((await f.run(root, "search", { query: "all:synthetic" }, { requestedBy: "user" })).outcome, "completed");
  assert.equal((await f.run(root, "write_file", { path: "working/model.txt", content: "model-written\n" })).outcome, "completed");
  // Program output is registered by program execution (M11a); the registry and the requests already take it.
  await store.writeText("working/run-1/output.csv", "x,y\n1,2\n");
  await registerFiles(store, [{ path: "working/run-1/output.csv", origin: "program_output", requestedBy: "model", bytes: Buffer.from("x,y\n1,2\n"), execution: { recordPath: "working/run-1/execution.json" } }], "2026-09-26T00:00:01.000Z");
  return { root, store, upload };
}

test("the five origin classes, and who asked: uploads are user-provided; tools register retrieved, extracted (with representation and location) and model-written files; program output has its execution record", async t => {
  const { root, store, upload } = await populated(t);
  const files = await readFileRegistry(store);
  const by = (origin: string) => files.filter(file => file.origin === origin);
  assert.deepEqual(new Set(files.map(file => file.origin)), new Set(FILE_ORIGINS));
  assert.deepEqual(by("user_provided").map(file => [file.path, file.requestedBy]), [[upload, "user"]]);
  const retrieved = by("retrieved");
  assert.deepEqual(retrieved.map(file => [file.retrieval?.representation, file.requestedBy, file.retrieval?.mode]), [["TeX source", "model", "injected_test"], ["search results (metadata and abstracts)", "user", "injected_test"]]);
  assert.ok(retrieved.every(file => file.retrieval?.url?.startsWith("https://")));
  assert.equal(retrieved[1].operation?.callId, undefined, "a user request names no model call");
  const extracted = by("extracted_from_source");
  assert.ok(extracted.length >= 2);
  assert.ok(extracted.every(file => file.extraction?.representation === "tex_source" && /^archive member .+ of sources\/acquire-/.test(file.extraction.location) && file.extraction.from === retrieved[0].path));
  assert.deepEqual(by("model_written").map(file => [file.path, file.requestedBy]), [["working/model.txt", "model"]]);
  assert.deepEqual(by("program_output").map(file => file.execution?.recordPath), ["working/run-1/execution.json"]);
  for (const file of files) assert.ok(await store.exists(file.path), `${file.path} has its bytes`);
  assert.ok(root);
});

/** The request of a stage composed on the populated task (the stage open, nothing delivered before it matters for these checks). */
async function requestAt(root: string, stageId: StageId, delivered: StageId[] = []): Promise<{ text: string; inventory: InputInventory }> {
  const store = new FileRunStore(root);
  const state = { ...await readState(root), position: { stageId, delivered } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file", "list_files"], withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [] };
  const composed = await composeRequest(store, state, "call-00000000-0000-4000-8000-00000000abcd", "test", context);
  return { text: composed.text, inventory: composed.inventory };
}

test("task source files (definition 0.5.0): Reference Intake gives the user's files at level two and lists the retrieved and extracted ones by path (M9 P5); Source Resolution and the Formula Ledger give every task source file at level two; Literature Survey gives the bibliography (.bib, .bbl) at level two and the others by path (M9 P2); model-written files and program output by path everywhere", async t => {
  const { root, store } = await populated(t);
  // An extracted bibliography of the source acquired in Reference Intake (as a TeX archive with a .bib member registers it).
  const bib = "sources/acquire-bib-fixture/text/0002-refs.bib";
  await store.writeText(bib, "@article{fixture, title={Synthetic}}\n");
  await registerFiles(store, [{ path: bib, origin: "extracted_from_source", requestedBy: "model", bytes: Buffer.from("@article{fixture, title={Synthetic}}\n"),
    operation: { opId: "call-00000000-0000-4000-8000-0000000000b1-op-01", tool: "acquire", callId: "call-00000000-0000-4000-8000-0000000000b1", stageId: "reference_intake" },
    extraction: { from: "sources/acquire-bib-fixture/source.tar.gz", fromSha256: "0".repeat(64), representation: "tex_source", location: "archive member refs.bib of sources/acquire-bib-fixture/source.tar.gz",
      extractor: "fixture", status: "complete", fileCount: 1 } }], "2026-09-26T00:00:02.000Z");
  const files = (await readFileRegistry(store)).filter(file => file.status === "in_use");
  const sources = files.filter(file => ["user_provided", "retrieved", "extracted_from_source"].includes(file.origin));
  const others = files.filter(file => !sources.includes(file));
  const where = (inventory: InputInventory, path: string) => (({ level, delivery }) => [level, delivery])(inventory.entries.find(item => item.path === path)!);
  for (const [index, stageId] of STAGES.slice(0, 4).entries()) {
    const { text, inventory } = await requestAt(root, stageId, []);
    for (const file of sources) {
      const entry = inventory.entries.find(item => item.path === file.path)!;
      assert.ok(entry, `${stageId}: ${file.path} is in the inventory`);
      const atLevelTwo = index === 0 ? file.origin === "user_provided" : index < 3 ? true : /\.(?:bib|bbl)$/.test(file.path);
      if (atLevelTwo) {
        assert.equal(entry.level, 2, `${stageId} (${stageLabel(stageId)}): ${file.path} at level two`);
        assert.notEqual(entry.delivery, "path_only", `${stageId}: ${file.path} is provided (complete, or as labelled excerpts by type)`);
      } else assert.deepEqual([entry.level, entry.delivery], [3, "path_only"], `${stageId}: ${file.path} by path`);
    }
    for (const file of others) assert.deepEqual(where(inventory, file.path), [3, "path_only"], `${stageId}: ${file.path}`);
    if (index === 1 || index === 2) assert.match(text, /Extracted text \(TeX source, archive member main\.tex of sources\/acquire-/);
    // M12a part A: the label says who asked for it (and, for a record under run/executions/, which run wrote it; not this fixture's path).
    assert.match(text, /Program output \(requested by the model; registered 2026-09-26T00:00:01\.000Z\)/);
  }
  const { inventory } = await requestAt(root, "reference_intake");
  const roles = new Map(inventory.entries.map(entry => [entry.path, entry.role]));
  assert.deepEqual([...new Set(files.map(file => roles.get(file.path)))].sort(), ["model_file", "program_file", "source_file", "user_file"]);
});

// M10a review, batch 3 (finding: the bibliography selection took every .bib and .bbl of the task, so each comparison
// work a Literature Survey tool round acquired went complete, at level two, with every later request of the stage).
test("M10a review: Literature Survey's bibliography at level two is what the stage starts from (the source's, acquired in Reference Intake; one the user asked a tool for); a .bbl its own tool round acquires (a comparison work) is listed by path (before: complete in every later request of the stage)", async t => {
  const { root } = await newTask(t);
  // Each archive's bytes name its address (the same bytes twice would be one extraction, reused).
  const archive = (member: string, url: string) => gzipSync(tar([{ name: "main.tex", content: `\\documentclass{article}\n% ${FIXTURE}\n\\begin{document}x\\end{document}\n` },
    { name: member, content: `% ${FIXTURE} (${url})\n@article{fixture, title={Synthetic}}\n` }]));
  const f = await toolsFixture(t, url => (url.includes("export.arxiv.org") ? { body: atomFeed([{ id: "2401.20001", title: "Synthetic", summary: "abstract" }]) }
    : { body: archive(url.includes("2512.01836") ? "ref.bib" : "paper.bbl", url) }));
  assert.equal((await f.run(root, "acquire", { url: "2512.01836" })).outcome, "completed", "the source, acquired by a Reference Intake tool round");
  const callId = "call-00000000-0000-4000-8000-0000000000c4";
  assert.equal((await f.tools.execute({ opId: `${callId}-op-01`, callId, stageId: "literature_survey", position: 1, tool: "acquire", params: { url: "2401.20001" }, taskRoot: root,
    signal: new AbortController().signal, requestedBy: "model" })).outcome, "completed", "a comparison work, acquired by a tool round of Literature Survey itself");
  assert.equal((await f.run(root, "acquire", { url: "2401.20002" }, { requestedBy: "user" })).outcome, "completed", "a work the user asked a tool for");
  const bibliography = (await readFileRegistry(new FileRunStore(root))).filter(file => file.status === "in_use" && /\.(?:bib|bbl)$/.test(file.path));
  const source = bibliography.find(file => file.operation?.stageId === "reference_intake")!;
  const comparison = bibliography.find(file => file.operation?.stageId === "literature_survey")!;
  const asked = bibliography.find(file => file.requestedBy === "user")!;
  assert.ok(source && comparison && asked, JSON.stringify(bibliography.map(file => [file.path, file.requestedBy, file.operation?.stageId])));
  assert.match(source.path, /ref\.bib$/);
  assert.match(comparison.path, /paper\.bbl$/);
  const { inventory } = await requestAt(root, "literature_survey");
  const where = (path: string) => (({ level, delivery }) => [level, delivery])(inventory.entries.find(item => item.path === path)!);
  assert.deepEqual(where(source.path), [2, "provided"], "the source's bibliography goes complete");
  assert.deepEqual(where(asked.path), [2, "provided"], "a bibliography the user asked for goes complete");
  assert.deepEqual(where(comparison.path), [3, "path_only"], "the comparison work's bibliography is listed by path");
  // In the stages before, the task sources go complete as the definition says (every source file, 02-03).
  assert.deepEqual((await requestAt(root, "source_formula_ledger")).inventory.entries.find(item => item.path === comparison.path)?.level, 2);
});

test("a tool output kept inside an operation record written before M7 still goes complete (records are read by the version that wrote them)", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const callId = "call-00000000-0000-4000-8000-0000000000ee";
  const paths = toolRoundPaths(callId);
  await store.writeText(paths.outside, "");
  await store.writeJson(paths.round, { schemaVersion: 1, callId, stageId: "reference_intake", segments: [callId], at: "2026-09-25T00:00:00.000Z", blockForms: ["json"],
    entries: [{ position: 1, tool: "list_files", executable: true, params: {}, problems: [], adjustments: [], defects: [] }], outsidePath: paths.outside, offeredTools: ["list_files"], notes: [] });
  await store.writeJson(paths.op(1), { schemaVersion: 1, opId: `${callId}-op-01`, callId, stageId: "reference_intake", position: 1, tool: "list_files", params: {}, status: "result_saved",
    history: [], result: { outcome: "completed", summary: "Listed.", output: "an output kept inline by an M3-M6 record\n" } });
  const state = await readState(root);
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 1, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [callId] };
  const composed = await composeRequest(store, { ...state, position: { stageId: "reference_intake", delivered: [] }, requestShape: "paths" }, "call-00000000-0000-4000-8000-0000000000ef", "test", context);
  assert.match(composed.text, /Output \(output of entry 1 \(list_files\) of tool round 1\):\n\nan output kept inline by an M3-M6 record\n/);
  assert.equal(composed.inventory.entries.filter(entry => entry.role === "tool_output").length, 0);
  // Without a tool that reads task files, a saved output is complete even at the paths shape.
  await store.writeText(`calls/${callId}/ops/01.output.txt`, "an output saved as a file\n");
  await store.writeJson(paths.op(1), { ...(await readJson<Record<string, unknown>>(root, paths.op(1))), result: { outcome: "completed", summary: "Listed.", outputPath: `calls/${callId}/ops/01.output.txt` } });
  const noReader = await composeRequest(store, { ...state, position: { stageId: "reference_intake", delivered: [] }, requestShape: "paths" }, "call-00000000-0000-4000-8000-0000000000f0", "test", { ...context, offeredTools: ["list_files"] });
  assert.deepEqual(noReader.inventory.entries.filter(entry => entry.role === "tool_output").map(entry => entry.delivery), ["provided"]);
  const withReader = await composeRequest(store, { ...state, position: { stageId: "reference_intake", delivered: [] }, requestShape: "paths" }, "call-00000000-0000-4000-8000-0000000000f1", "test", context);
  assert.deepEqual(withReader.inventory.entries.filter(entry => entry.role === "tool_output").map(entry => entry.delivery), ["path_only"]);
  assert.ok(callPaths(callId));
});

test("an upload through the engine's creation registers user-provided and is offered complete in Reference Intake; a user's registration and a tool's registration of the same task never interleave", async t => {
  const { root } = await newTask(t, { extraFiles: [{ path: "uploads/file-00000000-0000-4000-8000-000000000002/source-reference.txt", content: "arXiv:2512.01836\n" },
    { path: "run/files.jsonl", content: `${JSON.stringify(registrationLine({ fileId: "file-00000000-0000-4000-8000-000000000002", path: "uploads/file-00000000-0000-4000-8000-000000000002/source-reference.txt",
      originalName: "source-reference.txt", mediaType: "text/plain", bytes: Buffer.from("arXiv:2512.01836\n"), at: "2026-09-26T00:00:00.000Z" }))}\n` }] });
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  assert.match(provider.requests[0].requestText, /User-provided file "source-reference\.txt"[^\n]*\n\n----- begin uploads\/[^\n]+ -----\narXiv:2512\.01836\n/);
  // Concurrent registrations (a user upload and tool registrations) are appended one after another, never torn.
  const store = new FileRunStore(root);
  await Promise.all(Array.from({ length: 20 }, (_unused, index) => store.writeText(`working/c${index}.txt`, `${index}\n`)
    .then(() => registerFiles(store, [{ path: `working/c${index}.txt`, origin: "model_written", requestedBy: "model", bytes: Buffer.from(`${index}\n`) }], "2026-09-26T00:00:02.000Z"))));
  const lines = (await store.readText("run/files.jsonl")).trim().split("\n");
  assert.equal(lines.length, 21);
  for (const line of lines) JSON.parse(line);
});
