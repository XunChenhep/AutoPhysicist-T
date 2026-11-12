// SYNTHETIC / NOT RESEARCH. Original-byte presentation and in-memory request composition only.
// No provider, Native, scientific tool, interpreter, service or research-record write is used.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { executionPaths, outputCopyPath, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import {
  COMPACT_OUTPUT_RESIDENCY, fileTypeOf, levelTwoLadderOrder, renderItem, renderMaterialItems, sha256,
  shapeChangesMaterials, type DecisionInput, type MaterialItem,
} from "../../src/lightweight/materials.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";

const FIXTURE = "SYNTHETIC COMPACT PROGRAM EVIDENCE FIXTURE - NOT RESEARCH";
const NOW = "2026-10-14T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-000000000117";
const RUN = `${CALL}-op-01`;
const FULL: DecisionInput = { shape: "full", readTool: true, extra: new Set(), revisionCount: 0 };

function item(path: string, value: string | Buffer, overrides: Partial<MaterialItem> = {}): MaterialItem {
  const bytes = Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(value);
  return { key: path, level: 2, role: "program_file", label: `${FIXTURE}; original execution ${RUN}`,
    file: { path, bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf(path, bytes) },
    provide: "full", shrinkTo: null, listed: false, execution: RUN, ...overrides };
}

function render(items: readonly MaterialItem[], input: DecisionInput = FULL) {
  const before = items.map(value => ({ ...value, file: { ...value.file, bytes: value.file.bytes ? Buffer.from(value.file.bytes) : null } }));
  const result = renderMaterialItems(items, input, () => "synthetic capacity walk");
  assert.deepEqual(items, before, "presentation does not mutate original objects, labels, ownership or bytes");
  return result;
}

const payload = (size: number, token = "x") => `${token}${"z".repeat(size - token.length)}`;

test("small directly reviewed JSON/CSV/text/log originals go whole without parsing or scientific selection", () => {
  const values = [
    item("working/a.json", `NOT VALID JSON\n${"x".repeat(4_000)}MIDDLE_NEGATIVE_SENTINEL${"y".repeat(4_000)}\n`),
    item("working/b.csv", Array.from({ length: 101 }, (_, index) => `row ${index},failed\n`).join("")),
    item("working/c.txt", Array.from({ length: 101 }, (_, index) => `note ${index}\n`).join("")),
    item("working/d.log", Array.from({ length: 101 }, (_, index) => `error ${index}\n`).join("")),
  ];
  const shown = render(values);
  for (const value of values) {
    assert.equal(renderItem(value, "full", null).delivery, "partial", "the single-item legacy renderer is unchanged");
    assert.equal(shown.get(value.key)?.delivery, "provided");
    assert.ok(shown.get(value.key)?.text.includes(value.file.bytes!.toString("utf8")), "complete original, not reconstructed JSON or a summary");
    assert.equal(shown.get(value.key)?.listing, null);
  }
});

test("per-item 16 KiB and joint 64 KiB residency are bounded, while excess remains a labelled original excerpt", () => {
  const limit = COMPACT_OUTPUT_RESIDENCY.itemBytes;
  const values = Array.from({ length: 5 }, (_, index) => item(`working/result-${index}.json`, payload(limit, String(index))));
  const large = item("working/large.json", payload(limit + 1));
  const shown = render([...values, large]);
  assert.deepEqual(values.map(value => shown.get(value.key)?.delivery), ["provided", "provided", "provided", "provided", "partial"]);
  assert.equal(values.slice(0, 4).reduce((sum, value) => sum + value.file.bytes!.length, 0), COMPACT_OUTPUT_RESIDENCY.totalBytes);
  for (const value of [values[4], large]) {
    assert.match(shown.get(value.key)?.listing ?? "", /longer than 2000 bytes cut where marked/);
    assert.ok(!shown.get(value.key)?.text.includes(value.file.bytes!.toString("utf8")));
  }
});

test("outputs-part originals reserve residency even when they occur after programs; no second 64 KiB pool", () => {
  const limit = COMPACT_OUTPUT_RESIDENCY.itemBytes;
  const program = Array.from({ length: 3 }, (_, index) => item(`working/program-${index}.json`, payload(limit, `p${index}`)));
  const outputs = Array.from({ length: 2 }, (_, index) => item(`working/output-${index}.json`, payload(limit, `o${index}`), { level: 3, compactOutput: true }));
  const shown = render([...program, ...outputs]);
  assert.deepEqual(program.map(value => shown.get(value.key)?.delivery), ["provided", "provided", "partial"]);
  assert.ok(outputs.every(value => shown.get(value.key)?.delivery === "provided"));
  const wholeBytes = [...program, ...outputs].filter(value => shown.get(value.key)?.delivery === "provided")
    .reduce((sum, value) => sum + value.file.bytes!.length, 0);
  assert.equal(wholeBytes, COMPACT_OUTPUT_RESIDENCY.totalBytes);
});

test("residency uses UTF-8 bytes rather than characters and preserves binary head/tail semantics", () => {
  const multibyte = item("working/unicode.json", "界".repeat(6_000));
  assert.ok(multibyte.file.bytes!.toString("utf8").length < COMPACT_OUTPUT_RESIDENCY.itemBytes);
  assert.ok(multibyte.file.bytes!.length > COMPACT_OUTPUT_RESIDENCY.itemBytes);
  const namedBinary = item("working/plot.png", Buffer.alloc(300, 7));
  const disguisedBinary = item("working/array.json", Buffer.alloc(300, 7));
  const shown = render([multibyte, namedBinary, disguisedBinary]);
  for (const value of [multibyte, namedBinary, disguisedBinary]) assert.equal(shown.get(value.key)?.delivery, "partial");
  for (const value of [namedBinary, disguisedBinary]) assert.match(shown.get(value.key)?.listing ?? "", /hex of bytes/);
});

test("source language code remains complete outside result residency; stdout/stderr logs do not acquire new residency", () => {
  const code = item("working/module.py", `# ${FIXTURE}\n${"print('fixture')\n".repeat(6_000)}`);
  const stdout = item("run/executions/test/stdout.txt", "output\n".repeat(100), { role: "program_log" });
  const stderr = item("run/executions/test/stderr.txt", "error\n".repeat(100), { role: "program_log", programStderr: true });
  const values = Array.from({ length: 4 }, (_, index) => item(`working/value-${index}.json`, payload(COMPACT_OUTPUT_RESIDENCY.itemBytes, String(index))));
  const shown = render([code, stdout, stderr, ...values]);
  assert.equal(shown.get(code.key)?.delivery, "provided");
  assert.ok(shown.get(code.key)?.text.includes(code.file.bytes!.toString("utf8")));
  assert.equal(shown.get(stdout.key)?.delivery, "partial");
  assert.equal(shown.get(stderr.key)?.delivery, "partial");
  assert.ok(values.every(value => shown.get(value.key)?.delivery === "provided"), "existing full code does not consume a new output pool");
});

test("historical/inherited unowned files, L3 programs and non-program roles do not become compact own results", () => {
  const raw = payload(5_000);
  const values = [
    item("inherited/origin/result.json", raw, { execution: undefined }),
    item("working/third-level.json", raw, { level: 3 }),
    item("working/blank-execution.json", raw, { execution: "" }),
    item("working/other-role.json", raw, { role: "stage_material" }),
  ];
  const shown = render(values);
  for (const value of values) assert.equal(shown.get(value.key)?.delivery, "partial");
});

test("explicit path, absent bytes, unavailable files and inconsistent byte size retain their ordinary honest delivery", () => {
  const base = item("working/path.json", payload(5_000));
  const listed = { ...base, listed: true, file: { ...base.file, bytes: null, byPathOnly: true } };
  assert.equal(render([listed]).get(base.key)?.delivery, "path_only");
  const missing = { ...base, file: { ...base.file, bytes: null, unavailable: "synthetic missing original" } };
  assert.equal(render([missing]).get(base.key)?.delivery, "missing");
  const sizeMismatch = { ...base, file: { ...base.file, size: base.file.bytes!.length + 1 } };
  assert.equal(render([sizeMismatch]).get(base.key)?.delivery, "partial");
});

test("full-decision-only compact residency respects the existing read-tool shrink ladder and no-reader wrap-up", () => {
  const value = item("working/result.json", payload(7_000));
  assert.equal(render([value]).get(value.key)?.delivery, "provided");
  assert.equal(render([value], { ...FULL, shape: "reduced" }).get(value.key)?.delivery, "provided", "L2 is unaffected by the L3 shrink");
  assert.equal(render([value], { ...FULL, shape: "paths" }).get(value.key)?.delivery, "path_only");
  assert.equal(render([value], { ...FULL, extra: new Set([`level2:${value.key}`]) }).get(value.key)?.delivery, "path_only");
  assert.equal(render([value], { ...FULL, shape: "paths", readTool: false }).get(value.key)?.delivery, "provided");
  assert.equal(shapeChangesMaterials([value], 0, FULL, "reduced"), false);
  assert.equal(shapeChangesMaterials([value], 0, FULL, "paths"), true);
  assert.equal(shapeChangesMaterials([value], 0, { ...FULL, readTool: false }, "paths"), false);
});

test("ladder release estimates use the same compact full rendering and return original item identities", () => {
  const small = item("working/small.json", payload(8_000));
  const large = item("working/large.json", payload(22_000));
  const original = [large, small];
  const order = levelTwoLadderOrder(original);
  assert.deepEqual(order, [small, large], "whole compact 8 KB releases more than the large minified file's 2 KB excerpt");
  assert.equal(order[0], small);
  assert.equal(order[1], large);
  assert.ok(original.every(value => value.compactOutput === undefined), "ephemeral presentation flags never change original items");
});

test("only currently full outputs consume shared residency; shrink ordering measures the current compact view", () => {
  const outputs = Array.from({ length: 4 }, (_, index) => item(`working/old-output-${index}.json`, payload(COMPACT_OUTPUT_RESIDENCY.itemBytes, String(index)),
    { level: 3, compactOutput: true }));
  const small = item("working/small.json", payload(8_000));
  const large = item("working/large.json", payload(22_000));
  const values = [large, small, ...outputs];
  assert.equal(render(values).get(small.key)?.delivery, "partial", "full outputs consume all of the original residency");
  const reduced = { ...FULL, shape: "reduced" as const };
  const shown = render(values, reduced);
  assert.equal(shown.get(small.key)?.delivery, "provided", "by-path L3 outputs no longer consume full-byte residency");
  assert.ok(outputs.every(value => shown.get(value.key)?.delivery === "path_only"));
  assert.deepEqual(levelTwoLadderOrder(values, null, reduced), [small, large], "release accounting follows this exact request view");
});

test("compatible identical results share one full payload only with a reader; each original execution identity remains separate", () => {
  const raw = payload(8_000);
  const a = item("working/first.json", raw);
  const b = item("run/executions/older/outputs/result.json", raw, { execution: "historical-own-run" });
  const shown = render([a, b]);
  assert.deepEqual([...shown.values()].map(value => value.delivery).sort(), ["path_only", "provided"]);
  const alias = [...shown.values()].find(value => value.delivery === "path_only")!;
  assert.match(alias.note ?? "", /not a claim this path was supplied or read, or that execution provenance transfers/);
  assert.equal(a.execution, RUN);
  assert.equal(b.execution, "historical-own-run");
  const noReader = render([a, b], { ...FULL, readTool: false });
  assert.ok([...noReader.values()].every(value => value.delivery === "provided"), "without a reader every full L2 identity remains supplied");
});

test("same named output with different run/version bytes cannot share a payload or transfer provenance", () => {
  const a = item("working/result.json", payload(5_000, "original"), { key: "old-version", execution: "old-run" });
  const b = item("working/result.json", payload(5_000, "changed"), { key: "new-version", execution: "new-run" });
  const shown = render([a, b]);
  assert.notEqual(sha256(a.file.bytes!), sha256(b.file.bytes!));
  for (const value of [a, b]) {
    assert.equal(shown.get(value.key)?.delivery, "provided");
    assert.ok(shown.get(value.key)?.text.includes(value.file.bytes!.toString("utf8")));
    assert.equal(shown.get(value.key)?.note, undefined);
  }
});

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  writes = 0;
  constructor() { super("F:/synthetic-compact-program-evidence-never-created"); }
  put(relative: string, value: string | object) { this.contents.set(relative, Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`)); }
  override async readBytes(relative: string) {
    const bytes = this.contents.get(relative);
    if (!bytes) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async readText(relative: string) { return (await this.readBytes(relative)).toString("utf8"); }
  override async exists(relative: string) { return this.contents.has(relative); }
  override async fileSize(relative: string) { return (await this.readBytes(relative)).length; }
  override async list(relative: string) {
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(`${relative}/`))
      .map(key => key.slice(relative.length + 1).split("/")[0]))].sort();
  }
  private cannotWrite(): never { this.writes++; throw new Error("Composition may not write original records"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
  snapshot() { return [...this.contents].map(([relative, bytes]) => [relative, sha256(bytes)]); }
}

test("Computation Review composition carries a compact original with unchanged bytes/SHA/execution and no store mutation", async () => {
  const store = new MemoryStore();
  const raw = `UNPARSED ORIGINAL RESULT\n${"n".repeat(3_000)}MID_RESULT_NEGATIVE${"m".repeat(3_000)}\n`;
  const relative = "working/result.json", paths = executionPaths(RUN), directory = stageDirectory("program_execution");
  const run: ProgramRunRecord = { schemaVersion: 1, execId: RUN, requestedBy: "model", operation: { opId: RUN, callId: CALL, stageId: "program_execution" },
    entrypoint: "working/main.py", args: [], status: "completed", registeredAt: NOW, launchedAt: NOW, endedAt: NOW, exitCode: 0, exitSignal: null,
    stdout: { path: paths.stdout, bytes: 0 }, stderr: { path: paths.stderr, bytes: 0 }, produced: [{ path: relative, bytes: Buffer.byteLength(raw),
      sha256: sha256(raw), registered: true, change: "created", keptAt: outputCopyPath(RUN, relative) }] };
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\nNo scientific validation is asserted.\n`);
  store.put("working/main.py", `# ${FIXTURE}\nprint('fixture')\n`);
  store.put(paths.stdout, "");
  store.put(paths.record, run);
  store.put(relative, raw);
  store.put(outputCopyPath(RUN, relative), raw);
  store.put(`${directory}/body.md`, `${FIXTURE}\nActual recorded outputs are not scientific certification.\n`);
  store.put(`${directory}/delivery.json`, { bodyPath: `${directory}/body.md`, files: [], manuscriptFiles: [], callIds: [], stageCallIds: [CALL] });
  store.put("run/files.jsonl", `${JSON.stringify({ schemaVersion: 1, event: "registered", fileId: "synthetic-result", path: relative, origin: "program_output",
    requestedBy: "model", originalName: relative, mediaType: "application/octet-stream", bytes: Buffer.byteLength(raw), sha256: sha256(raw), at: NOW,
    execution: { recordPath: paths.record } })}\n`);
  const state = { ...initialRunState(NOW), position: { stageId: "computation_review" as const, delivered: ["program_execution" as const] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
    answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: { computation_review: { level2: [{ stage: "program_execution", parts: ["programs"] }], level3: [] } } };
  const before = store.snapshot();
  const result = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000118", "synthetic-compact-program-evidence", context);
  assert.equal(result.inventory.entries.filter(entry => entry.path === relative).length, 1);
  assert.deepEqual(result.inventory.entries.find(entry => entry.path === relative), { role: "program_file", path: relative, bytes: Buffer.byteLength(raw),
    sha256: sha256(raw), level: 2, fileType: "data", execution: RUN, delivery: "provided" });
  assert.ok(result.text.includes(raw));
  assert.match(result.text, new RegExp(`file written by program run ${RUN}`));
  assert.deepEqual(store.snapshot(), before);
  assert.equal(store.writes, 0);
});
