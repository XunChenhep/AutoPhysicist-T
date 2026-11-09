// SYNTHETIC / NOT RESEARCH. In-memory presentation and composition only, no model or interpreter.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  actionId, decideItem, fileTypeByName, fileTypeOf, isSourceLanguageFile, levelTwoLadderOrder, renderItem, renderMaterialItems, sha256,
  type DecisionInput, type MaterialItem,
} from "../../src/lightweight/materials.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { executionPaths } from "../../src/lightweight/executionRecords.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";

const FIXTURE = "SYNTHETIC M113 CORE PRESENTATION FIXTURE - NOT RESEARCH";
const NOW = "2026-10-13T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-000000000113";
const SOURCE = `${FIXTURE}\n${"# Original source byte, no execution asserted.\n".repeat(300)}`;
const decision = (fields: Partial<DecisionInput> = {}): DecisionInput => ({ shape: "full", readTool: true, extra: new Set(), revisionCount: 0, ...fields });
const reason = () => "synthetic original capacity reason";
function item(key: string, role: MaterialItem["role"], text: string | Buffer = SOURCE, fields: Partial<MaterialItem> = {}): MaterialItem {
  const bytes = Buffer.isBuffer(text) ? text : Buffer.from(text);
  return { key, role, level: 2, label: `Original identity ${key}`, provide: "full", shrinkTo: null, listed: false,
    file: { path: key, bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf(key, bytes) }, ...fields };
}

for (const relative of ["working/module.py", "working/MODULE.PY", "working/main.cpp", "working/a.f90", "working/main.mjs", "working/run.ps1"])
  test(`M113 source type ${relative} goes complete without claiming it executed`, () => {
    assert.equal(isSourceLanguageFile(relative), true);
    const value = item(relative, "program_file");
    const rendered = renderItem(value, "full", null);
    assert.equal(rendered.delivery, "provided");
    assert.ok(rendered.text.includes(SOURCE));
    assert.equal(value.role, "program_file");
    assert.equal(value.execution, undefined);
  });

test("M113 ordinary program text/data/log retain labelled excerpts; binary source-like bytes never become text", () => {
  for (const relative of ["working/report.txt", "working/results.json", "working/run.log"]) {
    const rendered = renderItem(item(relative, "program_file"), "full", null);
    assert.equal(rendered.delivery, "partial", relative);
    assert.ok(rendered.ranges!.every(range => range.start >= 0 && range.end <= Buffer.byteLength(SOURCE)));
  }
  assert.equal(renderItem(item("working/not-text.py", "program_file", Buffer.alloc(4096)), "full", null).delivery, "partial");
});

test("M113 source language wins over a log-like basename and supplies complete source", () => {
  for (const relative of ["working/log_utils.py", "working/stdout_parser.py", "working/stderr_checks.mjs", "working/trace_log.cpp"]) {
    assert.equal(fileTypeByName(relative), "text");
    const value = item(relative, "program_file");
    assert.equal(value.file.fileType, "text");
    const rendered = renderItem(value, "full", null);
    assert.equal(rendered.delivery, "provided");
    assert.ok(rendered.text.includes(SOURCE));
    assert.equal(value.execution, undefined);
  }
});

test("M113 log-like source filenames cannot override actual binary bytes or binary extensions", () => {
  for (const relative of ["working/log_utils.py", "working/stdout_parser.py", "working/stderr_checks.mjs"]) {
    const value = item(relative, "program_file", Buffer.alloc(4096));
    assert.equal(value.file.fileType, "binary");
    const rendered = renderItem(value, "full", null);
    assert.equal(rendered.delivery, "partial");
    assert.deepEqual(rendered.ranges, [{ start: 0, end: 64 }, { start: 4032, end: 4096 }]);
  }
  assert.equal(fileTypeByName("working/log_utils.pyc"), "binary");
});

test("M113 mechanical ladder releases summaries/stdout before outputs, stderr/receipts, source and stage bodies", () => {
  const items = [item("manuscript.tex", "manuscript_file", "small"), item("previous.md", "previous_stage_body", "small"),
    item("contract.md", "stage_material", SOURCE, { stageBody: true }), item("working/main.py", "program_source"),
    item("receipt.md", "program_receipt"), item("stderr.txt", "program_log", SOURCE, { programStderr: true }),
    item("result.json", "program_file"), item("ordinary.txt", "stage_material"), item("stdout.txt", "program_log"), item("summary.md", "records_summary")];
  const ordered = levelTwoLadderOrder(items, reason());
  const at = (key: string) => ordered.findIndex(value => value.key === key);
  assert.equal(ordered[0].key, "summary.md");
  assert.ok(at("stdout.txt") < at("ordinary.txt"));
  assert.ok(at("ordinary.txt") < at("result.json"));
  assert.ok(at("stdout.txt") < at("stderr.txt"));
  assert.ok(at("receipt.md") < at("working/main.py"));
  assert.ok(at("working/main.py") < at("contract.md"));
  assert.ok(at("contract.md") < at("previous.md"));
  assert.equal(ordered.at(-1)!.key, "manuscript.tex");
  for (const value of items) {
    assert.equal(decideItem(value, decision({ shape: "paths" })), "path");
    assert.equal(decideItem(value, decision({ shape: "paths", readTool: false })), "full");
  }
});

test("M113 exact source-content aliases preserve distinct delivered/execution labels and never propagate execution", () => {
  const delivered = item("stages/19/files/main.py", "previous_stage_file", SOURCE);
  const executed = item("working/main.py", "program_source", SOURCE, { execution: "synthetic-run" });
  const rendered = renderMaterialItems([executed, delivered], decision(), reason);
  assert.equal(rendered.get(executed.key)!.delivery, "provided", "canonical is the mechanically last released source");
  const alias = rendered.get(delivered.key)!;
  assert.equal(alias.delivery, "path_only");
  assert.equal(alias.ranges, undefined);
  assert.ok(alias.text.includes(delivered.label));
  assert.ok(alias.listing!.includes(delivered.file.path));
  assert.ok(alias.note!.includes(executed.file.path));
  assert.ok(alias.note!.includes(sha256(SOURCE)));
  assert.equal(delivered.execution, undefined);
  assert.equal(executed.execution, "synthetic-run");
  assert.equal([...rendered.values()].filter(value => value.text.includes(SOURCE)).length, 1);
});

test("M113 aliases are recomputed after release and cannot turn a path/partial/missing original into provided", () => {
  const a = item("a.py", "program_source"), b = item("b.py", "program_source");
  const full = renderMaterialItems([a, b], decision(), reason);
  const canonical = [a, b].find(value => full.get(value.key)!.delivery === "provided")!;
  const other = canonical === a ? b : a;
  const released = renderMaterialItems([a, b], decision({ extra: new Set([actionId({ kind: "level2", key: canonical.key })]) }), reason);
  assert.equal(released.get(canonical.key)!.delivery, "path_only");
  assert.equal(released.get(other.key)!.delivery, "provided", "a remaining independently full original can be canonical");
  const paths = renderMaterialItems([a, b], decision({ shape: "paths" }), reason);
  for (const value of paths.values()) { assert.equal(value.delivery, "path_only"); assert.equal(value.note, undefined); }
  const missing = item("missing.py", "program_source", SOURCE, { file: { path: "missing.py", bytes: null, size: null, unavailable: "synthetic absent", fileType: "text" } });
  const partial = item("partial.py", "program_source", SOURCE, { level: 3, provide: { lines: [1, 2] } });
  const shown = renderMaterialItems([a, missing, partial], decision(), reason);
  assert.equal(shown.get(a.key)!.delivery, "provided");
  assert.equal(shown.get(missing.key)!.delivery, "missing");
  assert.equal(shown.get(partial.key)!.delivery, "partial");
});

test("M113 no-reader protection keeps every independent full identity, rather than substituting aliases", () => {
  const a = item("a.py", "program_source"), b = item("b.py", "program_source");
  const withReader = renderMaterialItems([a, b], decision(), reason);
  assert.equal([...withReader.values()].filter(value => value.delivery === "provided").length, 1);
  for (const shape of ["full", "reduced", "paths"] as const) {
    const noReader = renderMaterialItems([a, b], decision({ readTool: false, shape }), reason);
    for (const value of noReader.values()) { assert.equal(value.delivery, "provided"); assert.equal(value.note, undefined); assert.ok(value.text.includes(SOURCE)); }
  }
});

for (const difference of ["bytes", "level", "role", "language", "stderr", "body"] as const)
  test(`M113 incompatible ${difference} does not share payload`, () => {
    const a = item("a.py", "program_source"), b = item("b.py", "program_source");
    if (difference === "bytes") b.file.bytes = Buffer.from(`${SOURCE}changed`);
    if (difference === "level") b.level = 3;
    if (difference === "role") b.role = "user_file";
    if (difference === "language") { b.file.path = "b.js"; b.key = "b.js"; }
    if (difference === "stderr") b.programStderr = true;
    if (difference === "body") b.stageBody = true;
    const rendered = renderMaterialItems([a, b], decision(), reason);
    assert.equal(rendered.get(a.key)!.delivery, "provided");
    assert.equal(rendered.get(b.key)!.delivery, "provided");
  });

test("M113 zero/negative net savings and invalid UTF-8 remain ordinary full renderings", () => {
  for (const bytes of [Buffer.from("tiny"), Buffer.from([0xff, 0xfe, 0xfd])]) {
    const a = item("a.py", "program_source", bytes), b = item("b.py", "program_source", bytes);
    const rendered = renderMaterialItems([a, b], decision(), reason);
    assert.equal(rendered.get(a.key)!.delivery, "provided");
    assert.equal(rendered.get(b.key)!.delivery, "provided");
    assert.equal(rendered.get(a.key)!.note, undefined);
  }
});

test("M113 ordinary material aliases require the same role and cannot substitute a declared range", () => {
  const a = item("a.md", "stage_material"), same = item("b.md", "stage_material"), other = item("c.md", "previous_stage_file");
  const rendered = renderMaterialItems([a, same, other], decision(), reason);
  assert.equal([a, same].filter(value => rendered.get(value.key)!.delivery === "provided").length, 1);
  assert.equal(rendered.get(other.key)!.delivery, "provided");
  const ranged = item("ranged.md", "stage_material", SOURCE, { level: 3, provide: { lines: [1, 10000] } });
  const complete = item("complete.md", "stage_material", SOURCE, { level: 3 });
  for (const value of renderMaterialItems([ranged, complete], decision(), reason).values()) {
    assert.equal(value.delivery, "provided", "a declared range covering the entire file retains its explicit semantics");
    assert.equal(value.note, undefined);
  }
});

test("M113 canonical is the last compatible release; removing an alias leaves the shared payload exactly once", () => {
  const items = [item("first.py", "program_source"), item("second.py", "program_source"), item("third.py", "program_source")];
  const ordered = levelTwoLadderOrder(items, reason());
  const full = renderMaterialItems(items, decision(), reason, reason());
  assert.equal(full.get(ordered.at(-1)!.key)!.delivery, "provided");
  const released = renderMaterialItems(items, decision({ extra: new Set([actionId({ kind: "level2", key: ordered[0].key })]) }), reason, reason());
  assert.equal([...released.values()].filter(value => value.text.includes(SOURCE)).length, 1);
  const size = (values: ReadonlyMap<string, ReturnType<typeof renderItem>>) => [...values.values()].reduce((sum, value) => sum + Buffer.byteLength(value.text) + Buffer.byteLength(value.listing ?? ""), 0);
  assert.ok(size(released) < size(full), "the first release frees reference metadata, not a falsely duplicated payload");
});

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  writes = 0;
  constructor() { super("F:/synthetic-m113-materials-memory-store-never-created"); }
  put(relative: string, value: string | object): void { this.contents.set(relative, Buffer.from(typeof value === "string" ? value : JSON.stringify(value))); }
  override async readBytes(relative: string): Promise<Buffer> {
    const bytes = this.contents.get(relative);
    if (!bytes) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async exists(relative: string): Promise<boolean> { return this.contents.has(relative); }
  override async readText(relative: string): Promise<string> { return (await this.readBytes(relative)).toString("utf8"); }
  override async list(relative = ""): Promise<string[]> {
    const prefix = relative ? `${relative}/` : "";
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length).split("/")[0]))];
  }
  override async fileSize(relative: string): Promise<number> { return (await this.readBytes(relative)).length; }
  override async writeText(): Promise<void> { this.writes++; throw new Error("Read-only fixture"); }
  override async writeJson(): Promise<void> { this.writes++; throw new Error("Read-only fixture"); }
  override async appendText(): Promise<void> { this.writes++; throw new Error("Read-only fixture"); }
}

test("M113 real in-memory composition preserves every original ledger identity; aliases are path_only with full canonical notes", async () => {
  const store = new MemoryStore(), dir = stageDirectory("program_execution");
  const a = `${dir}/files/a.py`, b = `${dir}/files/b.py`, body = `${dir}/body.md`;
  store.put(RESEARCH_NOTE_PATH, FIXTURE);
  store.put(body, `${FIXTURE}\nFailed criteria stay failed; no result is invented.\n`);
  store.put(a, SOURCE); store.put(b, SOURCE);
  store.put(`${dir}/delivery.json`, { bodyPath: body, files: [a, b], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  const state = { ...initialRunState(NOW), position: { stageId: "computation_review" as const, delivered: ["program_execution" as const] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
    answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: { computation_review: { level2: [{ stage: "previous" }], level3: [] } } };
  const before = [...store.contents].map(([relative, bytes]) => [relative, sha256(bytes)]);
  const full = await composeRequest(store, state, CALL, "synthetic-M113", context);
  const entries = full.inventory.entries.filter(entry => [a, b].includes(entry.path));
  assert.equal(entries.length, 2);
  for (const entry of entries) { assert.equal(entry.sha256, sha256(SOURCE)); assert.equal(entry.bytes, Buffer.byteLength(SOURCE)); assert.equal(entry.role, "previous_stage_file"); }
  assert.equal(entries.filter(entry => entry.delivery === "provided").length, 1);
  const alias = entries.find(entry => entry.delivery === "path_only")!;
  assert.match(alias.note!, /same-request compatible identical full bytes/);
  assert.equal(alias.ranges, undefined);
  assert.equal(full.text.split(SOURCE).length - 1, 1);
  const paths = await composeRequest(store, { ...state, requestShape: "paths" }, CALL, "synthetic-M113", context);
  for (const entry of paths.inventory.entries.filter(entry => [a, b].includes(entry.path))) { assert.equal(entry.delivery, "path_only"); assert.equal(entry.note, undefined); }
  const noReader = await composeRequest(store, { ...state, requestShape: "paths" }, CALL, "synthetic-M113", {
    ...context, offeredTools: [], declaredLimit: { modelId: "synthetic", inputTokens: 1 }, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" },
  });
  assert.equal(noReader.limitWalk!.stillOver, true);
  assert.equal(noReader.text.split(SOURCE).length - 1, 2, "without a reader, every originally full independent identity stays full");
  for (const entry of noReader.inventory.entries.filter(entry => [a, b].includes(entry.path))) { assert.equal(entry.delivery, "provided"); assert.equal(entry.note, undefined); }
  assert.ok(noReader.text.includes("Failed criteria stay failed"));
  const limited = await composeRequest(store, state, CALL, "synthetic-M113", { ...context, declaredLimit: { modelId: "synthetic", inputTokens: estimateTokens(full.text) - 1 } });
  assert.equal(limited.limitWalk!.stillOver, false);
  assert.ok(limited.text.includes(SOURCE));
  assert.deepEqual([...store.contents].map(([relative, bytes]) => [relative, sha256(bytes)]), before);
  assert.equal(store.writes, 0);
});

test("M113 real composition declines an alias whose first-directory overhead defeats local savings", async () => {
  const dir = stageDirectory("program_execution"), a = `${dir}/files/a.py`, b = `${dir}/files/b.py`, body = `${dir}/body.md`;
  let observed = false;
  for (let size = 900; size <= 2000 && !observed; size += 50) {
    const text = `# ${"x".repeat(size)}\n`, store = new MemoryStore();
    store.put(RESEARCH_NOTE_PATH, FIXTURE); store.put(body, FIXTURE); store.put(a, text); store.put(b, text);
    store.put(`${dir}/delivery.json`, { bodyPath: body, files: [a, b], manuscriptFiles: [], callIds: [], stageCallIds: [] });
    const label = "Stage 19 Program Execution (program_execution), file";
    const local = renderMaterialItems([item(a, "previous_stage_file", text, { label }), item(b, "previous_stage_file", text, { label })], decision(), reason);
    if (![...local.values()].some(value => value.note !== undefined)) continue;
    const state = { ...initialRunState(NOW), position: { stageId: "computation_review" as const, delivered: ["program_execution" as const] } };
    const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
      answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: { computation_review: { level2: [{ stage: "previous" }], level3: [] } } };
    const composed = await composeRequest(store, state, CALL, "synthetic-M113", context);
    const rows = composed.inventory.entries.filter(entry => [a, b].includes(entry.path));
    if (rows.every(entry => entry.delivery === "provided")) {
      observed = true;
      assert.ok(rows.every(entry => entry.note === undefined));
      assert.equal(composed.text.split(text).length - 1, 2);
      assert.equal(store.writes, 0);
    }
  }
  assert.ok(observed, "the whole-request guard must reject an individually beneficial but globally adverse alias");
});

test("M113 compose source-content compatibility retains every delivered role and separate execution identity/provenance", async () => {
  const store = new MemoryStore(), dir = stageDirectory("program_execution"), body = `${dir}/body.md`, delivered = `${dir}/files/delivered.py`;
  const call = "call-00000000-0000-4000-8000-000000000119", runs = [`${call}-op-01`, `${call}-op-02`];
  store.put(RESEARCH_NOTE_PATH, FIXTURE); store.put(body, `${FIXTURE}\nFailed findings stay failed.\n`); store.put(delivered, SOURCE);
  store.put(`${dir}/delivery.json`, { bodyPath: body, files: [delivered], manuscriptFiles: [], callIds: [call], stageCallIds: [call] });
  const paths = ["working/a.py", "working/b.py"];
  for (const [index, run] of runs.entries()) {
    const files = executionPaths(run);
    store.put(paths[index], SOURCE); store.put(files.stdout, ""); store.put(files.stderr, "");
    store.put(files.receipt, `${FIXTURE}\nOriginal receipt for ${run}; original failure remains recorded.\n`);
    store.put(files.record, { schemaVersion: 1, execId: run, entrypoint: paths[index], entrypointSha256: sha256(SOURCE), args: [], requestedBy: "model",
      operation: { callId: call, stageId: "program_execution" }, registeredAt: NOW, launchedAt: NOW, endedAt: NOW, status: index === 0 ? "failed" : "completed",
      exitCode: index === 0 ? 1 : 0, exitSignal: null, stdout: { path: files.stdout, bytes: 0 }, stderr: { path: files.stderr, bytes: 0 }, produced: [], receipt: files.receipt });
  }
  const state = { ...initialRunState(NOW), position: { stageId: "computation_review" as const, delivered: ["program_execution" as const] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1, answerSoFar: [], continuation: null, toolRounds: [],
    materialOverrides: { computation_review: { level2: [{ stage: "previous", parts: ["body", "files", "programs"] }], level3: [] } } };
  const composed = await composeRequest(store, state, CALL, "synthetic-M113", context);
  const rows = composed.inventory.entries.filter(entry => [delivered, ...paths].includes(entry.path));
  assert.equal(rows.length, 3);
  assert.equal(composed.text.split(SOURCE).length - 1, 1);
  const stageFile = rows.find(entry => entry.path === delivered)!;
  assert.equal(stageFile.role, "previous_stage_file"); assert.equal(stageFile.execution, undefined);
  for (const [index, relative] of paths.entries()) {
    const row = rows.find(entry => entry.path === relative)!;
    assert.equal(row.role, "program_source"); assert.equal(row.execution, runs[index]);
    assert.ok(composed.text.includes(`program script run as ${runs[index]}`));
    assert.equal(row.sha256, sha256(SOURCE)); assert.equal(row.bytes, Buffer.byteLength(SOURCE));
  }
  for (const row of rows.filter(entry => entry.delivery === "path_only")) { assert.ok(row.note?.includes("execution provenance transfers")); assert.equal(row.ranges, undefined); }
  assert.ok(composed.text.includes("exit code 1"));
  assert.equal(store.writes, 0);
});
