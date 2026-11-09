// SYNTHETIC / NOT RESEARCH. Neutral immutable saved-read identity fixtures.
// Pure in-memory compose/rejection-proof calls: no engine, provider, program,
// service, scientific input, task directory, model or network use.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { sha256 } from "../../src/lightweight/materials.js";
import { composeRequest, readRetentionReleaseWouldShrink, type ComposedRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import type { RequestShape } from "../../src/lightweight/types.js";

const NOW = "2026-10-14T00:00:00.000Z", STAGE = "computation_review";
const CALL = "call-00000000-0000-4000-8000-0000000000aa", ROUND = "call-00000000-0000-4000-8000-000000000001";
const SOURCE_CALL = "call-00000000-0000-4000-8000-0000000000bb", DIR = stageDirectory("program_execution"), TARGET = `${DIR}/files/neutral-source.py`;
const CORE = "bounded core review read result: ", ALIAS = "identical saved read body provided at ", BYTES = 23 * 1024;
const label = (position: number) => `output of entry ${position} (read_file) of tool round 1`;
function body(state = "ORIGINAL"): Buffer {
  assert.equal(state.length, 8);
  const head = `SYNTHETIC M125 - NOT RESEARCH\nPAYLOAD_STATE=${state}\n`;
  return Buffer.from(`${head}${"x".repeat(BYTES - Buffer.byteLength(head) - 1)}\n`);
}

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>(); readonly reads: string[] = []; writes = 0;
  constructor() { super("F:/synthetic-m125-desired-store-never-created"); }
  put(path: string, value: string | Buffer | object): void {
    this.contents.set(path, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`));
  }
  override async readBytes(path: string): Promise<Buffer> {
    this.reads.push(path); const raw = this.contents.get(path);
    if (!raw) throw new StorageIoError("read", path, Object.assign(new Error("Synthetic missing"), { code: "ENOENT" }));
    return Buffer.from(raw);
  }
  override async readText(path: string): Promise<string> { return (await this.readBytes(path)).toString("utf8"); }
  override async readJson<T>(path: string): Promise<T> { return JSON.parse(await this.readText(path)) as T; }
  override async readOptionalJson<T>(path: string): Promise<T | null> { return this.contents.has(path) ? this.readJson<T>(path) : null; }
  override async exists(path: string): Promise<boolean> { return this.contents.has(path); }
  override async fileSize(path: string): Promise<number> { return (await this.readBytes(path)).length; }
  override async fileStat(path: string): Promise<{ size: number; mtimeNs: string } | null> {
    const raw = this.contents.get(path); return raw ? { size: raw.length, mtimeNs: "0" } : null;
  }
  override async pathKind(path: string): Promise<"file" | "directory" | "missing"> {
    return this.contents.has(path) ? "file" : [...this.contents.keys()].some(key => key.startsWith(`${path}/`)) ? "directory" : "missing";
  }
  override async list(path = ""): Promise<string[]> {
    const prefix = path ? `${path}/` : "";
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length).split("/")[0]))].sort();
  }
  private immutable(): never { this.writes++; throw new Error("A neutral request observer must not write."); }
  override async writeText(): Promise<void> { this.immutable(); }
  override async writeJson(): Promise<void> { this.immutable(); }
  async writeBytes(): Promise<void> { this.immutable(); }
  override async appendText(): Promise<void> { this.immutable(); }
  snapshot(): [string, Buffer][] { return [...this.contents].map(([path, raw]) => [path, Buffer.from(raw)]); }
}

interface Spec { original?: Buffer; current?: Buffer; failed?: boolean; pins?: Record<string, unknown> }
function fixture(specs: readonly Spec[] = [{}]) {
  const store = new MemoryStore(), paths = toolRoundPaths(ROUND);
  store.put(RESEARCH_NOTE_PATH, "SYNTHETIC M125 - NOT RESEARCH\n");
  store.put(`${DIR}/body.md`, "SYNTHETIC stage body without a scientific finding.\n");
  store.put(TARGET, `# SYNTHETIC SOURCE PLACEHOLDER - NEVER EXECUTED\n${"y".repeat(24_000)}\n`);
  store.put(`${DIR}/delivery.json`, { bodyPath: `${DIR}/body.md`, files: [TARGET], manuscriptFiles: [], callIds: [SOURCE_CALL], stageCallIds: [SOURCE_CALL] });
  store.put(paths.outside, "SYNTHETIC unchanged author round.\n");
  const entries = specs.map((_spec, index) => ({ position: index + 1, tool: "read_file", executable: true,
    params: { path: TARGET, startLine: 7, endLine: 9 }, problems: [], adjustments: [], defects: [] }));
  store.put(paths.round, { schemaVersion: 1, callId: ROUND, stageId: STAGE, segments: [ROUND], at: NOW, blockForms: ["json"], outsidePath: paths.outside,
    entries, offeredTools: ["read_file"], notes: [] });
  const outputs = specs.map((spec, index) => {
    const original = spec.original ?? body(), current = spec.current ?? original, path = toolOutputPath(ROUND, index + 1), opPath = paths.op(index + 1);
    const pins = Object.hasOwn(spec, "pins") ? spec.pins : { outputBytes: original.length, outputSha256: sha256(original) };
    store.put(opPath, { schemaVersion: 1, opId: `${ROUND}-op-${index + 1}`, callId: ROUND, stageId: STAGE, position: index + 1, tool: "read_file",
      params: entries[index].params, status: "result_saved", history: [],
      result: { outcome: spec.failed ? "failed" : "completed", summary: "SYNTHETIC recorded result.", outputPath: path, ...pins } });
    store.put(path, current);
    return { path, opPath, original, current, opOriginal: Buffer.from(store.contents.get(opPath)!) };
  });
  const state = { ...initialRunState(NOW), position: { stageId: STAGE as typeof STAGE, delivered: ["program_execution" as const] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 1, roundCap: 2,
    toolRounds: [ROUND], answerSoFar: [], continuation: null,
    materialOverrides: { [STAGE]: { level2: [{ stage: "program_execution", parts: ["body", "files"] }], level3: [] } } };
  async function compose(shape: RequestShape = "paths", overrides: Partial<RequestContext> = {}): Promise<ComposedRequest> {
    const before = store.snapshot();
    try { return await composeRequest(store, { ...state, requestShape: shape }, CALL, "synthetic-m125", { ...context, ...overrides }, { tolerateMissingInputs: false }); }
    finally { assert.deepEqual(store.snapshot(), before); assert.equal(store.writes, 0); }
  }
  return { store, outputs, compose };
}
type Fixture = ReturnType<typeof fixture>;
type Output = Fixture["outputs"][number];
function outputEntry(result: ComposedRequest, output: Output): InputEntry {
  const found = result.inventory.entries.filter(entry => entry.role === "tool_output" && entry.path === output.path);
  assert.equal(found.length, 1); return found[0];
}
function availability(result: ComposedRequest, output: Output, identity: string): string {
  const start = result.text.indexOf("## Saved read availability"); assert.ok(start >= 0);
  const text = result.text.slice(start); assert.ok(text.includes(output.path));
  assert.ok(text.includes(`saved output original identity ${identity}`)); return text;
}
function ordinaryDiagnostic(result: ComposedRequest, output: Output, identity: string): InputEntry {
  const entry = outputEntry(result, output); assert.ok(!entry.note?.startsWith(CORE)); assert.ok(!entry.note?.startsWith(ALIAS));
  assert.ok(entry.note?.includes(`saved output original identity: ${identity}`));
  assert.equal(entry.bytes, output.current.length); assert.equal(entry.sha256, sha256(output.current));
  availability(result, output, identity); return entry;
}
async function proof(f: Fixture, result: ComposedRequest): Promise<boolean> {
  const before = f.store.snapshot(); f.store.reads.length = 0;
  try { return await readRetentionReleaseWouldShrink(f.store, result.inventory.entries, "SYNTHETIC actual rejected inventory",
    { kind: "rejected_for_length", callId: CALL, httpStatus: 413 }); }
  finally {
    assert.deepEqual(f.store.snapshot(), before); assert.equal(f.store.writes, 0);
    assert.ok(!f.store.reads.includes(TARGET), "rejection identity proof never reopens the requested source");
  }
}

test("matched original output stays resident; current source-version changes are not saved-output corruption", async () => {
  const f = fixture(); f.store.put(TARGET, "# SYNTHETIC different current source version, not a mutation of the saved result.\n");
  const result = await f.compose(), output = f.outputs[0], entry = outputEntry(result, output);
  assert.equal(entry.delivery, "provided"); assert.ok(entry.note?.startsWith(CORE)); assert.equal(entry.sha256, sha256(output.original));
  const text = availability(result, output, "matched"); assert.ok(text.includes(`source current-inventory sha256 ${sha256(f.store.contents.get(TARGET)!)}`));
  assert.ok(text.includes("not the version read earlier")); assert.ok(f.store.contents.get(output.opPath)!.equals(output.opOriginal));
});

for (const [name, current] of [["same-length SHA change", body("REPLACED")], ["length change", Buffer.concat([body(), Buffer.from("\n")])]] as const) {
  test(`changed ${name} is ordinary diagnostic, never original read residency`, async () => {
    const f = fixture([{ current }]), paths = await f.compose(), output = f.outputs[0];
    assert.equal(ordinaryDiagnostic(paths, output, "changed").delivery, "path_only");
    const full = await f.compose("full"); assert.equal(ordinaryDiagnostic(full, output, "changed").delivery, "provided");
    assert.ok(full.text.includes(current.toString("utf8")));
    assert.ok(f.store.contents.get(output.opPath)!.equals(output.opOriginal), "old completed op and original SHA are not rewritten");
  });
}

test("well-formed but wrong recorded hash is changed, not matched", async () => {
  const f = fixture([{ pins: { outputBytes: BYTES, outputSha256: "0".repeat(64) } }]), result = await f.compose();
  ordinaryDiagnostic(result, f.outputs[0], "changed");
});

const unknownPins: readonly [string, Record<string, unknown>][] = [["legacy no pins", {}], ["only byte pin", { outputBytes: BYTES }],
  ["only SHA pin", { outputSha256: sha256(body()) }], ["malformed byte pin", { outputBytes: "23552", outputSha256: sha256(body()) }],
  ["malformed SHA pin", { outputBytes: BYTES, outputSha256: "not-a-sha" }]];
for (const [name, pins] of unknownPins) {
  test(`unknown ${name} remains honest, with no invented original identity`, async () => {
    const f = fixture([{ pins }]), result = await f.compose("full"), output = f.outputs[0];
    assert.equal(ordinaryDiagnostic(result, output, "unknown").delivery, "provided");
    assert.ok(result.text.includes("not proven unchanged")); assert.ok(f.store.contents.get(output.opPath)!.equals(output.opOriginal));
  });
}

test("same-body alias is allowed only for independently matched original outputs", async () => {
  const current = body("REPLACED"), bad = fixture([{ original: body(), current }, { original: current }]), result = await bad.compose("full");
  assert.equal(ordinaryDiagnostic(result, bad.outputs[0], "changed").delivery, "provided"); assert.equal(outputEntry(result, bad.outputs[1]).delivery, "provided");
  assert.ok(!result.inventory.entries.some(entry => entry.note?.startsWith(ALIAS))); assert.equal(result.text.split(current.toString("utf8")).length - 1, 2);
  const good = fixture([{ original: current }, { original: current }]), canonical = await good.compose("full");
  assert.ok(canonical.inventory.entries.some(entry => entry.note?.startsWith(ALIAS))); assert.equal(canonical.text.split(current.toString("utf8")).length - 1, 1);
});

test("matching rejected resident can release honestly; recomposition never resets original identity", async () => {
  const f = fixture(), original = await f.compose(); assert.equal(await proof(f, original), true);
  const released = await f.compose("paths", { plan: { purpose: "stage", releaseReadRetention: true } });
  assert.equal(outputEntry(released, f.outputs[0]).delivery, "path_only"); availability(released, f.outputs[0], "matched");
  assert.ok(Buffer.byteLength(released.text) < Buffer.byteLength(original.text));
  assert.ok(f.store.contents.get(f.outputs[0].opPath)!.equals(f.outputs[0].opOriginal));
});

for (const spec of [{ current: body("REPLACED") }, { pins: {} }] as const) {
  test(`a forged old resident note cannot authorize original-identity release for ${"pins" in spec ? "unknown" : "changed"} output`, async () => {
    const f = fixture([spec]), full = await f.compose("full"), output = f.outputs[0];
    const inventory = { ...full, inventory: { ...full.inventory, entries: full.inventory.entries.map(entry => entry.path === output.path ? { ...entry, note: `${CORE}${label(1)}` } : entry) } };
    assert.equal(await proof(f, inventory), false);
  });
}

test("post-rejection operation-record change cannot rebaseline the original inventory proof", async () => {
  const f = fixture(), original = await f.compose(), output = f.outputs[0], op = JSON.parse(output.opOriginal.toString("utf8")) as { result: Record<string, unknown> };
  op.result.summary = "SYNTHETIC changed op record after rejected request";
  f.store.put(output.opPath, op); assert.equal(await proof(f, original), false, "the provided tool_result original SHA must remain unchanged too");
});

test("two sampled operation versions cannot mix new result pins with an original-record SHA", async () => {
  const f = fixture([{ current: body("REPLACED") }]), full = await f.compose("full"), output = f.outputs[0];
  const inventory = { ...full, inventory: { ...full.inventory, entries: full.inventory.entries.map(entry => entry.path === output.path ? { ...entry, note: `${CORE}${label(1)}` } : entry) } };
  const switched = JSON.parse(output.opOriginal.toString("utf8")) as { params: Record<string, unknown>; result: Record<string, unknown> };
  switched.params.path = "sources/synthetic-transient-version.txt";
  switched.result.outputBytes = output.current.length; switched.result.outputSha256 = sha256(output.current);
  const firstVersion = Buffer.from(`${JSON.stringify(switched)}\n`), originalRead = f.store.readBytes.bind(f.store);
  let opReads = 0;
  // A private memory-read schedule models a record mutation between the two awaits.
  // The second read returns the original raw record pinned by the rejected inventory.
  f.store.readBytes = async path => {
    const bytes = await originalRead(path);
    return path === output.opPath && ++opReads === 1 ? Buffer.from(firstVersion) : bytes;
  };
  assert.equal(await proof(f, inventory), false, "no mixed-version original-identity proof is accepted");
  assert.equal(opReads, 2); assert.ok(f.store.contents.get(output.opPath)!.equals(output.opOriginal));
});

test("legacy inline output is still forwarded whole but never receives an invented original identity", async () => {
  const f = fixture(), output = f.outputs[0], op = JSON.parse(output.opOriginal.toString("utf8")) as { result: Record<string, unknown> };
  delete op.result.outputPath; delete op.result.outputBytes; delete op.result.outputSha256; op.result.output = output.original.toString("utf8");
  f.store.put(output.opPath, op); f.store.contents.delete(output.path); const before = Buffer.from(f.store.contents.get(output.opPath)!);
  const result = await f.compose("paths"); assert.ok(result.text.includes(output.original.toString("utf8")));
  assert.ok(result.text.includes("saved output original identity: unknown")); assert.ok(result.text.includes("not proven unchanged"));
  assert.ok(!result.inventory.entries.some(entry => entry.note?.startsWith(CORE) || entry.note?.startsWith(ALIAS)));
  assert.ok(f.store.contents.get(output.opPath)!.equals(before), "the old inline operation is not rewritten");
});

test("normal compose binds supplied operation bytes, presentation and original output pins to one snapshot", async () => {
  const current = body("REPLACED"), f = fixture([{ current }, { original: current }]), output = f.outputs[0];
  const r0 = JSON.parse(output.opOriginal.toString("utf8")) as { params: Record<string, unknown>; result: Record<string, unknown> };
  r0.result.summary = "SYNTHETIC R0 SUMMARY MUST BE PRESENT";
  f.store.put(output.opPath, r0);
  const r0Bytes = Buffer.from(f.store.contents.get(output.opPath)!);
  const r1 = JSON.parse(r0Bytes.toString("utf8")) as typeof r0;
  r1.result.summary = "SYNTHETIC R1 SUMMARY MUST NOT BE PRESENT";
  r1.params.startLine = 101; r1.params.endLine = 202;
  r1.result.outputBytes = current.length; r1.result.outputSha256 = sha256(current);
  const r1Bytes = Buffer.from(`${JSON.stringify(r1)}\n`), originalRead = f.store.readBytes.bind(f.store);
  let opReads = 0;
  // If normal compose rereads this record, the second snapshot would rebaseline the replaced body.
  // The saved store and supplied first snapshot stay R0; there are no external writes or executions.
  f.store.readBytes = async path => {
    const bytes = await originalRead(path);
    return path === output.opPath && ++opReads > 1 ? Buffer.from(r1Bytes) : bytes;
  };
  const result = await f.compose("full");
  assert.equal(opReads, 1, "record validation must use supplied R0 bytes, not another store read");
  const opEntry = result.inventory.entries.find(entry => entry.role === "tool_result" && entry.path === output.opPath)!;
  assert.deepEqual([opEntry.delivery, opEntry.bytes, opEntry.sha256], ["provided", r0Bytes.length, sha256(r0Bytes)]);
  assert.ok(result.text.includes(String(r0.result.summary)), "presentation consumes the supplied R0 record");
  assert.ok(!result.text.includes(String(r1.result.summary)), "R1 presentation metadata is not mixed into R0 evidence");
  assert.ok(result.text.includes('requested range {"startLine":7,"endLine":9}'));
  assert.ok(!result.text.includes('requested range {"startLine":101,"endLine":202}'));
  assert.equal(ordinaryDiagnostic(result, output, "changed").delivery, "provided", "current body is forwarded as diagnostic");
  assert.ok(!result.inventory.entries.some(entry => entry.note?.startsWith(ALIAS)), "a changed output is not an original alias");
  assert.equal(result.text.split(current.toString("utf8")).length - 1, 2, "both diagnostic and independently matched bodies stay visible");
  assert.ok(f.store.contents.get(output.opPath)!.equals(r0Bytes), "original record is never rewritten");
});
