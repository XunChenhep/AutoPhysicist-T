// SYNTHETIC / NOT RESEARCH. Immutable memory-only request composition; no provider,
// tool, interpreter, service, original scientific file or old task is executed/changed.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { executionPaths, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, readRetentionReleaseWouldShrink, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import type { RequestShape } from "../../src/lightweight/types.js";

const STAGE = "computation_review", NOW = "2026-10-14T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-0000000000aa";
const EXEC_CALL = "call-00000000-0000-4000-8000-0000000000bb", EXEC = `${EXEC_CALL}-op-01`, RUN = executionPaths(EXEC);
const DIR = stageDirectory("program_execution"), CODE = `${DIR}/files/neutral-a.py`, OTHER = `${DIR}/files/neutral-b.py`;
const AUX = "sources/unopened-neutral.txt", SUMMARY = `calls/${CALL}/records-summary.md`;
const CORE = "bounded core review read result: ", SHORT = "bounded verbatim read result: ", SUMMARY_NOTE = "bounded current records summary: ";
const FIXTURE = "SYNTHETIC M121 - NOT RESEARCH";
function sized(bytes: number, label: string): string {
  const prefix = `${FIXTURE} ${label} Ω🔬\n`;
  assert.ok(Buffer.byteLength(prefix) < bytes);
  return `${prefix}${"x".repeat(bytes - Buffer.byteLength(prefix) - 1)}\n`;
}
function range(target: string, bytes: number, label = "range", start = 7, end = 9): string {
  const head = `----- begin lines ${start}-${end} of 900 of ${target} (sha256 ${"7".repeat(16)}; line numbers added) -----\n`;
  const tail = `\n----- end lines ${start}-${end} of ${target} -----\n`;
  return head + sized(bytes - Buffer.byteLength(head + tail), label) + tail;
}
class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>(); readonly reads: string[] = []; writes = 0;
  constructor() { super("F:/synthetic-m121-memory-store-never-created"); }
  put(path: string, value: string | Buffer | object): void {
    this.contents.set(path, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : JSON.stringify(value) + "\n"));
  }
  override async readBytes(path: string): Promise<Buffer> {
    this.reads.push(path); const bytes = this.contents.get(path);
    if (!bytes) throw new StorageIoError("read", path, Object.assign(new Error("Synthetic missing"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async readText(path: string): Promise<string> { return (await this.readBytes(path)).toString("utf8"); }
  override async exists(path: string): Promise<boolean> { return this.contents.has(path); }
  override async fileSize(path: string): Promise<number> { return (await this.readBytes(path)).length; }
  override async fileStat(path: string): Promise<{ size: number; mtimeNs: string } | null> { const bytes = this.contents.get(path); return bytes ? { size: bytes.length, mtimeNs: "0" } : null; }
  override async list(path = ""): Promise<string[]> { const prefix = path ? `${path}/` : ""; return [...new Set([...this.contents.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length).split("/")[0]))].sort(); }
  private immutable(): never { this.writes++; throw new Error("Composition must not write"); }
  override async writeText(): Promise<void> { this.immutable(); }
  override async writeJson(): Promise<void> { this.immutable(); }
  override async appendText(): Promise<void> { this.immutable(); }
  snapshot() { return [...this.contents].map(([path, bytes]) => [path, sha256(bytes)]); }
}
interface Spec { target: string; text: string; startLine?: number; endLine?: number; failed?: boolean }
function fixture(specs: readonly (readonly Spec[])[], summary: string | null = null) {
  const store = new MemoryStore(); store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\n`);
  store.put(`${DIR}/body.md`, `${FIXTURE}: inherited observations remain unvalidated.\n`);
  store.put(CODE, sized(24_000, "original source a")); store.put(OTHER, sized(24_000, "original source b"));
  store.put(`${DIR}/delivery.json`, { bodyPath: `${DIR}/body.md`, files: [CODE, OTHER], manuscriptFiles: [], callIds: [EXEC_CALL], stageCallIds: [EXEC_CALL] });
  store.put(RUN.receipt, sized(4_000, "original failed receipt")); store.put(RUN.stdout, ""); store.put(RUN.stderr, "");
  const run: ProgramRunRecord = { schemaVersion: 1, execId: EXEC, requestedBy: "model", operation: { callId: EXEC_CALL, opId: EXEC, stageId: "program_execution" },
    entrypoint: CODE, entrypointSha256: sha256(store.contents.get(CODE)!), args: [], registeredAt: NOW, launchedAt: NOW, endedAt: NOW,
    status: "failed", exitCode: 1, exitSignal: null, stdout: { path: RUN.stdout, bytes: 0 }, stderr: { path: RUN.stderr, bytes: 0 }, receipt: RUN.receipt, produced: [] };
  store.put(RUN.record, run);
  if (summary !== null) store.put(SUMMARY, summary);
  const rounds: string[] = [], outputs: { path: string; text: string; target: string; round: number; position: number }[] = [];
  for (const [round, values] of specs.entries()) {
    const call = `call-00000000-0000-4000-8000-${String(round + 1).padStart(12, "0")}`, paths = toolRoundPaths(call);
    rounds.push(call); store.put(paths.outside, `${FIXTURE}: unchanged author round ${round + 1}.\n`);
    const entries = values.map((value, index) => ({ position: index + 1, tool: "read_file", executable: true, params: { path: value.target, startLine: value.startLine ?? 100, endLine: value.endLine ?? 200 }, problems: [], adjustments: [], defects: [] }));
    store.put(paths.round, { schemaVersion: 1, callId: call, stageId: STAGE, segments: [call], at: NOW, blockForms: ["json"], outsidePath: paths.outside, entries, offeredTools: ["read_file"], notes: [] });
    for (const [index, value] of values.entries()) {
      const path = toolOutputPath(call, index + 1); store.put(path, value.text);
      store.put(paths.op(index + 1), { schemaVersion: 1, opId: `${call}-op-${index + 1}`, callId: call, stageId: STAGE, position: index + 1, tool: "read_file", params: entries[index].params,
        status: "result_saved", history: [], result: { outcome: value.failed ? "failed" : "completed", summary: `${FIXTURE}: saved original rendering.`, outputPath: path, outputBytes: Buffer.byteLength(value.text), outputSha256: sha256(value.text) } });
      outputs.push({ path, text: value.text, target: value.target, round, position: index + 1 });
    }
  }
  const state = { ...initialRunState(NOW), position: { stageId: STAGE as typeof STAGE, delivered: ["program_execution" as const] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: rounds.length, roundCap: rounds.length + 1,
    toolRounds: rounds, answerSoFar: [], continuation: null, records: summary === null ? undefined : { summaryPath: SUMMARY },
    materialOverrides: { [STAGE]: { level2: [{ stage: "program_execution", parts: ["body", "files", "programs"] }], level3: [] } } };
  const compose = async (shape: RequestShape = "paths", overrides: Partial<RequestContext> = {}, tolerant = false) => {
    const before = store.snapshot();
    try { return await composeRequest(store, { ...state, requestShape: shape }, CALL, "synthetic-m121", { ...context, ...overrides }, { tolerateMissingInputs: tolerant }); }
    finally { assert.deepEqual(store.snapshot(), before); assert.equal(store.writes, 0); }
  };
  return { store, outputs, rounds, compose };
}
type Composed = Awaited<ReturnType<typeof composeRequest>>;
function entry(result: Composed, path: string): InputEntry { const found = result.inventory.entries.filter(entry => entry.path === path); assert.equal(found.length, 1); return found[0]; }
function assertOriginal(result: Composed, output: { path: string; text: string }, delivery: InputEntry["delivery"]) {
  const item = entry(result, output.path); assert.equal(item.delivery, delivery); assert.equal(item.bytes, Buffer.byteLength(output.text)); assert.equal(item.sha256, sha256(output.text)); assert.equal(item.ranges, undefined);
  if (delivery === "provided") assert.ok(result.text.includes(output.text));
}

test("M121 small core receipt uses spare core budget and cannot be evicted by later ordinary short reads", async () => {
  const f = fixture([[{ target: RUN.receipt, text: range(RUN.receipt, 4_000) }], Array.from({ length: 20 }, (_, index) => ({ target: `${AUX}-${index}`, text: sized(2_000, `ordinary ${index}`) }))]);
  const result = await f.compose(); assertOriginal(result, f.outputs[0], "provided"); assert.ok(entry(result, f.outputs[0].path).note?.startsWith(CORE));
  assert.ok(result.inventory.entries.filter(entry => entry.note?.startsWith(SHORT)).length < 20);
  assert.ok(!f.store.reads.some(path => path.startsWith(AUX)), "directory/selection never reopens ordinary read targets");
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65_536, totalBytes: 196_608, items: 16 }); assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
});

test("M121 preserves sixteen medium plus sixteen small core bodies; ordinary shorts cannot take their fallback pool", async () => {
  const medium = Array.from({ length: 16 }, (_, index) => ({ target: CODE, text: sized(9_000, `medium ${index}`) }));
  const small = Array.from({ length: 16 }, (_, index) => ({ target: CODE, text: sized(600, `small ${index}`) }));
  const f = fixture([medium, small, Array.from({ length: 20 }, (_, index) => ({ target: `${AUX}-${index}`, text: sized(600, `ordinary ${index}`) }))]);
  const result = await f.compose(); for (const output of f.outputs.slice(0, 32)) assertOriginal(result, output, "provided");
  assert.equal(result.inventory.entries.filter(entry => entry.note?.startsWith(CORE)).length, 16); assert.equal(result.inventory.entries.filter(entry => entry.note?.startsWith(SHORT)).length, 16);
  for (const output of f.outputs.slice(32)) assertOriginal(result, output, "path_only");
});

test("M121 exact same-target short bodies consume one slot across pools; all operation identities and differing targets/bytes survive", async () => {
  const same = range(CODE, 3_000), different = range(CODE, 3_000, "different", 8, 10);
  const f = fixture([[{ target: CODE, text: same }], [{ target: CODE, text: same }, { target: OTHER, text: same }, { target: CODE, text: different }, { target: AUX, text: same }]]);
  const result = await f.compose(); assertOriginal(result, f.outputs[0], "path_only"); for (const output of f.outputs.slice(1)) assertOriginal(result, output, "provided");
  assert.equal(result.inventory.entries.filter(entry => entry.role === "tool_output").length, 5);
  assert.ok(result.text.includes(`same saved-body SHA provided at ${f.outputs[1].path}`));
  assert.ok(result.text.includes("unchanged author round 1")); assert.ok(result.text.includes("unchanged author round 2"));
});

test("M121 current summary shares core quota; an explicitly requested old summary retains its separate read identity", async () => {
  const old = "calls/call-00000000-0000-4000-8000-000000000099/records-summary.md";
  const f = fixture([[{ target: old, text: sized(20_000, "old local summary read") }], Array.from({ length: 4 }, (_, index) => ({ target: CODE, text: sized(65_536, `large ${index}`) }))], sized(20_000, "current local records summary"));
  const result = await f.compose(); assert.equal(entry(result, SUMMARY).delivery, "provided"); assert.ok(entry(result, SUMMARY).note?.startsWith(SUMMARY_NOTE));
  assertOriginal(result, f.outputs[0], "provided"); assert.ok(result.text.includes(f.store.contents.get(SUMMARY)!.toString("utf8")));
  assert.equal(result.inventory.entries.filter(item => item.role === "records_summary").length, 1, "a requested old summary is a tool result, not a duplicate current summary");
  const coreReads = f.outputs.filter(output => entry(result, output.path).note?.startsWith(CORE)); assert.equal(coreReads.length, 3);
  const summaryRender = result.text.slice(result.text.indexOf("### Records summary"), result.text.indexOf("## Local records"));
  const renderedReads = coreReads.reduce((sum, output) => sum + Buffer.byteLength(`  Output (output of entry ${output.position} (read_file) of tool round ${output.round + 1}, saved as ${output.path}):\n\n${output.text}`), 0);
  assert.ok(renderedReads + Buffer.byteLength(summaryRender) <= REVIEW_READ_RESIDENCY.totalBytes + 4, "summary and core reads share the original rendered-byte budget");
});

test("M121 oversized and missing current summaries are not falsely resident; no-reader originals keep prior behavior", async () => {
  const f = fixture([[{ target: CODE, text: sized(23_000, "core read") }]], sized(65_537, "oversized local summary"));
  const over = await f.compose(); assert.equal(entry(over, SUMMARY).delivery, "path_only"); assert.equal(entry(over, SUMMARY).note, undefined);
  f.store.contents.delete(SUMMARY); const missing = await f.compose("paths", {}, true); assert.equal(entry(missing, SUMMARY).delivery, "missing");
  f.store.put(SUMMARY, sized(20_000, "restored local summary"));
  const noPressure = await f.compose("paths", { offeredTools: [], withheld: { reason: "rounds_exhausted" }, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" } });
  assert.equal(entry(noPressure, SUMMARY).delivery, "provided");
  assert.equal(entry(noPressure, SUMMARY).sha256, sha256(f.store.contents.get(SUMMARY)!));
  assert.ok(noPressure.text.includes(f.store.contents.get(SUMMARY)!.toString("utf8")));
  const wrap = await f.compose("paths", { offeredTools: [], withheld: { reason: "rounds_exhausted" }, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, declaredLimit: { modelId: "synthetic", inputTokens: 1 } });
  assert.equal(entry(wrap, SUMMARY).delivery, "path_only"); assert.equal(entry(wrap, SUMMARY).note, undefined);
  assert.equal(entry(wrap, SUMMARY).sha256, entry(noPressure, SUMMARY).sha256);
  assert.ok(wrap.text.includes("## Saved read availability")); assert.equal(wrap.limitWalk?.stillOver, true);
});

test("M121 availability directory separates requested range, unchanged returned range and both hash identities", async () => {
  const value = range(CODE, 3_000, "actual saved 7-9"); const f = fixture([[{ target: CODE, text: value, startLine: 100, endLine: 200 }]]);
  const result = await f.compose(); assert.ok(result.text.includes('requested range {"startLine":100,"endLine":200}'));
  assert.ok(result.text.includes("begin lines 7-9 of 900")); assert.ok(result.text.includes(`saved-body sha256 ${sha256(value)}`));
  assert.ok(result.text.includes(`source current-inventory sha256 ${sha256(f.store.contents.get(CODE)!)}`)); assert.ok(result.text.includes("not the version read earlier"));
  assertOriginal(result, f.outputs[0], "provided"); const released = await f.compose("paths", { plan: { purpose: "stage", releaseReadRetention: true } });
  assertOriginal(released, f.outputs[0], "path_only"); assert.ok(!released.text.includes(value)); assert.ok(released.text.includes("this request path_only"));
});

test("M121 one-token pressure releases core reads and current summary while accounting final directory and honest stillOver", async () => {
  const f = fixture([[{ target: CODE, text: sized(23_000, "core read") }, { target: AUX, text: sized(2_000, "short read") }]], sized(20_000, "current summary"));
  const result = await f.compose("paths", { declaredLimit: { modelId: "synthetic-one-token", inputTokens: 1 } });
  for (const output of f.outputs) assertOriginal(result, output, "path_only"); assert.equal(entry(result, SUMMARY).delivery, "path_only");
  assert.ok(result.limitWalk?.steps.includes(`level2:${SUMMARY}`)); assert.equal(result.limitWalk?.estimatedTokens, estimateTokens(result.text)); assert.equal(result.limitWalk?.stillOver, true);
});

test("M121 declared-capacity walk releases the current mechanical summary before core stage body and code", async () => {
  const f = fixture([[{ target: CODE, text: sized(23_000, "core read") }]], sized(20_000, "current mechanical summary"));
  const normal = await f.compose("full"); assert.equal(entry(normal, SUMMARY).delivery, "provided");
  const result = await f.compose("full", { declaredLimit: { modelId: "synthetic-summary-first", inputTokens: 1 } });
  const steps = result.limitWalk!.steps, summary = steps.indexOf(`level2:${SUMMARY}`); assert.ok(summary >= 0);
  for (const path of [`${DIR}/body.md`, CODE, OTHER]) {
    assert.ok(steps.indexOf(`level2:${path}`) > summary, `${path}: the mechanical account does not replace the original core-last ordering`);
    assert.equal(entry(result, path).delivery, "path_only");
  }
  assert.equal(entry(result, SUMMARY).delivery, "path_only"); assertOriginal(result, f.outputs[0], "path_only");
  assert.equal(result.limitWalk?.estimatedTokens, estimateTokens(result.text)); assert.equal(result.limitWalk?.stillOver, true);
});

test("M121 summary release proof uses shared renderer and pool, validates original identity, and reduces complete composition", async () => {
  const f = fixture([[{ target: CODE, text: sized(9_000, "core read") }]], sized(20_000, "current summary"));
  const original = await f.compose(), reason = "synthetic actual rejection", incompletion = { kind: "rejected_for_length" as const, callId: CALL, httpStatus: 413 };
  assert.equal(await readRetentionReleaseWouldShrink(f.store, original.inventory.entries, reason, incompletion), true);
  const released = await f.compose("paths", { plan: { purpose: "stage", releaseReadRetention: true }, shrinkReason: reason, lastIncompletion: incompletion });
  assert.ok(Buffer.byteLength(released.text) < Buffer.byteLength(original.text)); assert.ok(estimateTokens(released.text) < estimateTokens(original.text));
  for (const field of ["bytes", "sha256"] as const) assert.equal(await readRetentionReleaseWouldShrink(f.store, original.inventory.entries.map(item => item.path === SUMMARY ? { ...item, [field]: field === "bytes" ? item.bytes! + 1 : "0".repeat(64) } : item), reason, incompletion), false);
  const summaryEntry = entry(original, SUMMARY); assert.equal(await readRetentionReleaseWouldShrink(f.store, Array<InputEntry>(17).fill(summaryEntry), reason, incompletion), false, "summary does not receive a seventeenth core item");
});

test("M121 tiny read aliases fall back when complete directory/disclosure costs erase the saving; no-body reads stay honest", async () => {
  const f = fixture([[{ target: AUX, text: "" }], [{ target: AUX, text: "" }]]);
  const result = await f.compose("full"); for (const output of f.outputs) assertOriginal(result, output, "provided");
  assert.equal(result.inventory.entries.filter(item => item.note?.startsWith("identical saved read body provided at ")).length, 0);
  assert.ok(!result.text.includes("same saved-body SHA provided at"), "two provided empty originals are not falsely labelled omitted");
});

test("M121 full-shape exact 23KiB read alias keeps two identities and genuinely reduces the complete request", async () => {
  const same = range(CODE, 23 * 1024, "same saved range");
  const f = fixture([[{ target: CODE, text: same }], [{ target: CODE, text: same }]]);
  const result = await f.compose("full"); assertOriginal(result, f.outputs[0], "path_only"); assertOriginal(result, f.outputs[1], "provided");
  assert.equal(entry(result, f.outputs[0].path).note, `identical saved read body provided at ${f.outputs[1].path}`);
  assert.equal(result.text.split(same).length - 1, 1, "one full saved range, not a rewritten or source-full replacement");
  assert.ok(result.text.includes("begin lines 7-9 of 900")); assert.ok(result.text.includes(`identical saved body provided at ${f.outputs[1].path}`));
  const distinct = fixture([[{ target: CODE, text: same }], [{ target: OTHER, text: same }]]);
  const original = await distinct.compose("full"); for (const output of distinct.outputs) assertOriginal(original, output, "provided");
  assert.equal(original.text.split(same).length - 1, 2, "different source targets retain both original bodies");
  assert.ok(Buffer.byteLength(result.text) < Buffer.byteLength(original.text), "complete listing and availability-directory overhead is included");
  assert.ok(estimateTokens(result.text) < estimateTokens(original.text));
});

test("M121 failed reads cannot supply a full alias; fully released saved bodies cannot supply availability", async () => {
  const same = range(CODE, 23 * 1024, "same unchanged body");
  const f = fixture([[{ target: CODE, text: same }], [{ target: CODE, text: same, failed: true }]]);
  const result = await f.compose("full"); for (const output of f.outputs) assertOriginal(result, output, "provided");
  assert.ok(entry(result, f.outputs[0].path).note?.startsWith(CORE)); assert.equal(entry(result, f.outputs[1].path).note, undefined);
  assert.ok(!result.inventory.entries.some(item => item.note?.startsWith("identical saved read body provided at ")), "failed latest result is not a canonical read");
  const successful = fixture([[{ target: CODE, text: same }], [{ target: CODE, text: same }]]);
  const released = await successful.compose("paths", { plan: { purpose: "stage", releaseReadRetention: true } });
  for (const output of successful.outputs) assertOriginal(released, output, "path_only"); assert.ok(!released.text.includes(same));
  assert.ok(!released.text.includes("saved body provided at")); assert.ok(!released.text.includes("saved-body SHA provided at"));
  assert.ok(!released.inventory.entries.some(item => item.role === "tool_output" && item.delivery === "provided"));
});

test("M121 large/long-path availability directory remains exact and participates in actual release proof", async () => {
  const prefix = `sources/${"long-neutral-parent-".repeat(18)}`;
  const f = fixture([Array.from({ length: 64 }, (_, index) => ({ target: `${prefix}/${index}-Ω.json`, text: sized(600, `neutral short ${index}`) }))], sized(20_000, "summary with directory pressure"));
  const original = await f.compose(); assert.match(original.text, /Compact mechanical directory:/);
  for (const output of f.outputs) { assert.ok(original.text.includes(JSON.stringify(output.target))); assert.ok(original.text.includes(sha256(output.text))); assertOriginal(original, output, entry(original, output.path).delivery); }
  const reason = "synthetic actual long-directory 413", incompletion = { kind: "rejected_for_length" as const, callId: CALL, httpStatus: 413 };
  assert.equal(await readRetentionReleaseWouldShrink(f.store, original.inventory.entries, reason, incompletion), true);
  const released = await f.compose("paths", { plan: { purpose: "stage", releaseReadRetention: true }, shrinkReason: reason, lastIncompletion: incompletion });
  assert.ok(Buffer.byteLength(released.text) < Buffer.byteLength(original.text)); assert.ok(estimateTokens(released.text) < estimateTokens(original.text));
  assert.ok(!f.store.reads.some(path => path.startsWith(prefix)), "only saved op/output metadata, never requested sources, enters rejection proof");
});
