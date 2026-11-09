// SYNTHETIC / NOT RESEARCH. PRIVATE desired regression DRAFT, not executed.
// Destination after root preservation/apply: server/tests/lightweight/m127SavedReadProvision.test.ts.
// Relative imports intentionally target that destination. Memory tests never write;
// the final engine test uses only its standard fresh temporary fixture task and
// scripted tools/provider errors, never Python/Native/network/real research.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, readRetentionReleaseWouldShrink, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type ComposedRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { ProviderFailure, type ProviderRequest, type RequestShape } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readMeta, readText } from "./helpers/taskFixture.js";

const NOW = "2026-10-15T00:00:00.000Z", STAGE = "computation_review";
const CALL = "call-00000000-0000-4000-8000-0000000000aa", SOURCE_CALL = "call-00000000-0000-4000-8000-0000000000bb";
const DIR = stageDirectory("program_execution"), TARGET = `${DIR}/files/neutral-quota-source.py`;
const CORE = "bounded core review read result: ", SHORT = "bounded verbatim read result: ", ALIAS = "identical saved read body provided at ";
const SUMMARY = `calls/${CALL}/records-summary.md`;
function blob(bytes: number, marker: string): Buffer {
  const head = `SYNTHETIC M127 original saved rendering ${marker}; NOT RESEARCH\n`;
  assert.ok(Buffer.byteLength(head) + 1 < bytes);
  return Buffer.from(`${head}${"x".repeat(bytes - Buffer.byteLength(head) - 1)}\n`);
}
class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>(); readonly reads: string[] = []; writes = 0;
  constructor() { super("F:/synthetic-m127-desired-memory-never-created"); }
  put(path: string, value: string | Buffer | object): void { this.contents.set(path, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`)); }
  override async readBytes(path: string): Promise<Buffer> { this.reads.push(path); const value = this.contents.get(path); if (!value) throw new StorageIoError("read", path, Object.assign(new Error("Synthetic missing"), { code: "ENOENT" })); return Buffer.from(value); }
  override async readText(path: string): Promise<string> { return (await this.readBytes(path)).toString("utf8"); }
  override async readJson<T>(path: string): Promise<T> { return JSON.parse(await this.readText(path)) as T; }
  override async readOptionalJson<T>(path: string): Promise<T | null> { return this.contents.has(path) ? this.readJson<T>(path) : null; }
  override async exists(path: string): Promise<boolean> { return this.contents.has(path); }
  override async fileSize(path: string): Promise<number> { return (await this.readBytes(path)).length; }
  override async fileStat(path: string): Promise<{ size: number; mtimeNs: string } | null> { const value = this.contents.get(path); return value ? { size: value.length, mtimeNs: "0" } : null; }
  override async pathKind(path: string): Promise<"file" | "directory" | "missing"> { return this.contents.has(path) ? "file" : [...this.contents.keys()].some(key => key.startsWith(`${path}/`)) ? "directory" : "missing"; }
  override async list(path = ""): Promise<string[]> { const prefix = path ? `${path}/` : ""; return [...new Set([...this.contents.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length).split("/")[0]))].sort(); }
  private immutable(): never { this.writes++; throw new Error("Read-only neutral composition must not write."); }
  override async writeText(): Promise<void> { this.immutable(); }
  override async writeJson(): Promise<void> { this.immutable(); }
  async writeBytes(): Promise<void> { this.immutable(); }
  override async appendText(): Promise<void> { this.immutable(); }
  snapshot() { return [...this.contents].map(([path, bytes]) => [path, Buffer.from(bytes)]); }
}
interface Spec { original: Buffer; current?: Buffer; pins?: Record<string, unknown>; target?: string }
function fixture(roundSpecs: readonly (readonly Spec[])[], summary?: Buffer) {
  const store = new MemoryStore(); store.put(RESEARCH_NOTE_PATH, "SYNTHETIC M127 / NOT RESEARCH\n");
  const targets = [...new Set([TARGET, ...roundSpecs.flatMap(specs => specs.map(spec => spec.target ?? TARGET))])];
  store.put(`${DIR}/body.md`, "SYNTHETIC delivered neutral body; no scientific finding.\n");
  for (const target of targets) store.put(target, blob(65_000, "current source version is independent of saved-output identity"));
  store.put(`${DIR}/delivery.json`, { bodyPath: `${DIR}/body.md`, files: targets, manuscriptFiles: [], callIds: [SOURCE_CALL], stageCallIds: [SOURCE_CALL] });
  if (summary) store.put(SUMMARY, summary);
  const rounds: string[] = [], outputs: { path: string; opPath: string; original: Buffer; current: Buffer; originalOp: Buffer; round: number; position: number }[] = [];
  for (const [round, specs] of roundSpecs.entries()) {
    const call = `call-00000000-0000-4000-8000-${String(round + 1).padStart(12, "0")}`, paths = toolRoundPaths(call);
    const entries = specs.map((spec, index) => ({ position: index + 1, tool: "read_file", executable: true, params: { path: spec.target ?? TARGET, startLine: 7, endLine: 9 }, problems: [], adjustments: [], defects: [] }));
    rounds.push(call); store.put(paths.outside, `SYNTHETIC unchanged round ${round + 1}.\n`);
    store.put(paths.round, { schemaVersion: 1, callId: call, stageId: STAGE, segments: [call], at: NOW, blockForms: ["json"], outsidePath: paths.outside, entries, offeredTools: ["read_file"], notes: [] });
    for (const [index, spec] of specs.entries()) {
      const path = toolOutputPath(call, index + 1), opPath = paths.op(index + 1), current = spec.current ?? spec.original;
      const pins = Object.hasOwn(spec, "pins") ? spec.pins : { outputBytes: spec.original.length, outputSha256: sha256(spec.original) };
      store.put(opPath, { schemaVersion: 1, opId: `${call}-op-${index + 1}`, callId: call, stageId: STAGE, position: index + 1, tool: "read_file", params: entries[index].params, status: "result_saved", history: [],
        result: { outcome: "completed", summary: "SYNTHETIC recorded rendering, not scientific reading.", outputPath: path, ...pins } });
      store.put(path, current); outputs.push({ path, opPath, original: spec.original, current, originalOp: Buffer.from(store.contents.get(opPath)!), round, position: index + 1 });
    }
  }
  const state = { ...initialRunState(NOW), position: { stageId: STAGE as typeof STAGE, delivered: ["program_execution" as const] } };
  const context: RequestContext = { plan: { purpose: "stage", afterToolRound: rounds.at(-1) }, offeredTools: ["read_file"], withheld: null, roundsUsed: rounds.length, roundCap: rounds.length + 1,
    toolRounds: rounds, answerSoFar: [], continuation: null, ...(summary ? { records: { summaryPath: SUMMARY } } : {}),
    materialOverrides: { [STAGE]: { level2: [{ stage: "program_execution", parts: ["body", "files"] }], level3: [] } } };
  async function compose(shape: RequestShape = "paths", override: Partial<RequestContext> = {}): Promise<ComposedRequest> {
    const before = store.snapshot(); try { return await composeRequest(store, { ...state, requestShape: shape }, CALL, "synthetic-m127", { ...context, ...override }, { tolerateMissingInputs: false }); }
    finally { assert.deepEqual(store.snapshot(), before); assert.equal(store.writes, 0); }
  }
  return { store, outputs, rounds, compose };
}
type Fixture = ReturnType<typeof fixture>;
const pair = (body: Buffer) => fixture([[{ original: body }], [{ original: body }]]);
function one(result: ComposedRequest, path: string, role: InputEntry["role"] = "tool_output"): InputEntry { const found = result.inventory.entries.filter(entry => entry.path === path && entry.role === role); assert.equal(found.length, 1); return found[0]; }
function identities(result: ComposedRequest, f: Fixture) {
  assert.equal(result.inventory.entries.filter(entry => entry.role === "tool_round").length, f.rounds.length);
  for (const output of f.outputs) {
    const entry = one(result, output.path), op = one(result, output.opPath, "tool_result");
    assert.equal(entry.bytes, output.current.length); assert.equal(entry.sha256, sha256(output.current)); assert.equal(entry.ranges, undefined);
    assert.equal(op.delivery, "provided"); assert.equal(op.bytes, output.originalOp.length); assert.equal(op.sha256, sha256(output.originalOp));
    assert.ok(f.store.contents.get(output.opPath)!.equals(output.originalOp)); assert.ok(result.text.includes(`SYNTHETIC unchanged round ${output.round + 1}.`));
  }
}
function resident(result: ComposedRequest, f: Fixture) { return f.outputs.filter(output => one(result, output.path).delivery === "provided" && one(result, output.path).note?.startsWith(CORE)); }
async function proof(f: Fixture, entries: readonly InputEntry[]) {
  const before = f.store.snapshot(); f.store.reads.length = 0;
  try { return await readRetentionReleaseWouldShrink(f.store, entries, "SYNTHETIC actual rejected inventory", { kind: "rejected_for_length", callId: CALL, httpStatus: 413 }); }
  finally { assert.deepEqual(f.store.snapshot(), before); assert.equal(f.store.writes, 0); assert.ok(!f.store.reads.includes(TARGET)); }
}

for (const size of [65 * 1024, 78 * 1024, 128 * 1024]) {
  test(`M127 ${size} matched original bytes use one two-unit canonical with both operation identities`, async () => {
    const body = blob(size, `new bound ${size}`), f = pair(body), result = await f.compose(); identities(result, f);
    assert.equal(one(result, f.outputs[0].path).delivery, "path_only"); assert.equal(one(result, f.outputs[1].path).delivery, "provided");
    assert.ok(one(result, f.outputs[1].path).note?.startsWith(CORE)); assert.equal(result.text.split(body.toString("utf8")).length - 1, 1);
    assert.ok(result.text.includes(`same saved-body SHA provided at ${f.outputs[1].path}`)); assert.ok(result.text.includes("not the version read earlier"));
    assert.equal(await proof(f, result.inventory.entries), true);
  });
}
test("M127128KiB+1 is not resident or an available alias despite matched original pins", async () => {
  const body = blob(128 * 1024 + 1, "hard bound"), f = pair(body), result = await f.compose(); identities(result, f);
  for (const output of f.outputs) assert.equal(one(result, output.path).delivery, "path_only");
  assert.ok(!result.text.includes(body.toString("utf8"))); assert.ok(!result.text.includes("saved-body SHA provided at"));
  const forged = result.inventory.entries.map(entry => entry.path === f.outputs[1].path ? { ...entry, delivery: "provided" as const, note: `${CORE}output of entry 1 (read_file) of tool round 2` } : entry);
  assert.equal(await proof(f, forged), false);
});
test("M127 exact64KiB saved body retains its old boundary and quotas remain unchanged", async () => {
  const f = pair(blob(64 * 1024, "old boundary")), result = await f.compose(); identities(result, f);
  assert.equal(resident(result, f).length, 1); assert.equal(one(result, f.outputs[1].path).delivery, "provided"); assert.equal(await proof(f, result.inventory.entries), true);
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 }); assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
});
test("M127 existing16medium+16small original fact remains unchanged", async () => {
  const medium = Array.from({ length: 16 }, (_, index) => ({ original: blob(9_000, `old medium ${index}`) }));
  const small = Array.from({ length: 16 }, (_, index) => ({ original: blob(600, `old small ${index}`) }));
  const f = fixture([medium, small]), result = await f.compose(); identities(result, f);
  for (const output of f.outputs) assert.equal(one(result, output.path).delivery, "provided");
  assert.equal(resident(result, f).length, 16); assert.equal(f.outputs.filter(output => one(result, output.path).note?.startsWith(SHORT)).length, 16);
});
test("M127 weighted16units bind independently below192KiB when one65KiB canonical displaces one medium", async () => {
  const medium = Array.from({ length: 15 }, (_, index) => ({ original: blob(8_200, `weighted medium ${index}`) }));
  const f = fixture([medium, [{ original: blob(65 * 1024, "two units") }]]), result = await f.compose(); identities(result, f);
  assert.ok(65 * 1024 + 15 * 8_200 + 16 * 300 < REVIEW_READ_RESIDENCY.totalBytes, "actual wrappers must not make bytes the intended binding constraint");
  assert.equal(resident(result, f).length, 15); assert.equal(one(result, f.outputs[0].path).delivery, "path_only");
  assert.equal(one(result, f.outputs.at(-1)!.path).delivery, "provided");
  assert.equal(await proof(f, result.inventory.entries), true);
  const forged = result.inventory.entries.map(entry => entry.path === f.outputs[0].path
    ? { ...entry, delivery: "provided" as const, note: `${CORE}output of entry 1 (read_file) of tool round 1` } : entry);
  assert.equal(await proof(f, forged), false, "seventeen weighted units cannot be released as a legal resident pool despite fewer than17physical candidates");
});
test("M127192KiB actual-render total still binds while only six weighted units would be needed", async () => {
  const f = fixture([Array.from({ length: 3 }, (_, index) => ({ original: blob(78 * 1024, `different ${index}`) }))]), result = await f.compose(); identities(result, f);
  assert.equal(resident(result, f).length, 2); assert.equal(one(result, f.outputs[0].path).delivery, "path_only");
  for (const output of f.outputs.slice(1)) assert.equal(one(result, output.path).delivery, "provided"); assert.equal(await proof(f, result.inventory.entries), true);
});
test("M127 summary keeps its old64KiB single-item boundary and shares actual192KiB bytes with large reads", async () => {
  const f = fixture([[{ original: blob(128 * 1024, "large with summary") }]], blob(64 * 1024, "old summary boundary"));
  const exact = await f.compose(); assert.equal(one(exact, SUMMARY, "records_summary").delivery, "provided");
  assert.equal(one(exact, f.outputs[0].path).delivery, "path_only", "64KiB summary plus128KiB read wrappers cannot fit192KiB actual-render bytes");
  f.store.put(SUMMARY, blob(64 * 1024 + 1, "oversized summary does not acquire two-unit eligibility"));
  const over = await f.compose(); assert.equal(one(over, SUMMARY, "records_summary").delivery, "path_only");
  assert.equal(one(over, f.outputs[0].path).delivery, "provided"); assert.equal(await proof(f, over.inventory.entries), true);
});
for (const variant of ["different-target", "different-bytes"] as const) {
  test(`M127 oversized ${variant} results do not alias despite matching original identities`, async () => {
    const body = blob(78 * 1024, "first original"), second = variant === "different-target" ? body : blob(78 * 1024, "second original");
    const f = fixture([[{ original: body }], [{ original: second, ...(variant === "different-target" ? { target: `${DIR}/files/neutral-other.py` } : {}) }]]);
    const result = await f.compose(); identities(result, f);
    for (const output of f.outputs) { assert.equal(one(result, output.path).delivery, "provided"); assert.ok(!one(result, output.path).note?.startsWith(ALIAS)); }
    assert.ok(!result.text.includes("saved-body SHA provided at"));
  });
}
for (const identity of ["unknown", "changed"] as const) {
  test(`M127 ${identity} oversized current bytes cannot borrow a separately matched canonical identity`, async () => {
    const original = blob(78 * 1024, "independent original"), current = Buffer.from(original); if (identity === "changed") current[current.length - 2] ^= 1;
    const first: Spec = { original, current, ...(identity === "unknown" ? { pins: {} } : {}) };
    const f = fixture([[first], [{ original: current }]]), result = await f.compose(); identities(result, f);
    const bad = one(result, f.outputs[0].path), good = one(result, f.outputs[1].path);
    assert.equal(bad.delivery, "path_only"); assert.ok(!bad.note?.startsWith(CORE)); assert.ok(!bad.note?.startsWith(SHORT)); assert.ok(!bad.note?.startsWith(ALIAS));
    assert.ok(bad.note?.includes(`saved output original identity: ${identity}`)); assert.equal(good.delivery, "provided"); assert.ok(good.note?.startsWith(CORE));
    const full = await f.compose("full"), forged = full.inventory.entries.map(entry => entry.path === f.outputs[0].path ? { ...entry, note: `${CORE}output of entry 1 (read_file) of tool round 1` } : entry);
    assert.equal(await proof(f, forged), false);
  });
}
test("M127 aliases stay truthful when the old alias is walked and when budget1 releases its canonical", async () => {
  const body = blob(78 * 1024, "alias release"), f = pair(body), full = await f.compose("full"); identities(full, f);
  assert.equal(one(full, f.outputs[0].path).note, `${ALIAS}${f.outputs[1].path}`);
  const walked = await f.compose("full", { declaredLimit: { modelId: "synthetic-walk", inputTokens: estimateTokens(full.text) - 1 } }); identities(walked, f);
  assert.ok(walked.limitWalk!.steps.includes(`tool:${f.outputs[0].path}`));
  assert.equal(one(walked, f.outputs[1].path).delivery, "provided"); assert.ok(walked.text.includes(`same saved-body SHA provided at ${f.outputs[1].path}`));
  const released = await f.compose("paths", { declaredLimit: { modelId: "synthetic-one-token", inputTokens: 1 } }); identities(released, f);
  for (const output of f.outputs) assert.equal(one(released, output.path).delivery, "path_only");
  assert.ok(!released.text.includes(body.toString("utf8"))); assert.ok(!released.text.includes("saved body provided at")); assert.ok(!released.text.includes("saved-body SHA provided at"));
  assert.equal(released.limitWalk!.estimatedTokens, estimateTokens(released.text)); assert.equal(released.limitWalk!.stillOver, true);
});
test("M127 oversized release proof rejects forged output pins and a changed original operation record", async () => {
  const f = pair(blob(78 * 1024, "proof original")), original = await f.compose(); assert.equal(await proof(f, original.inventory.entries), true);
  const path = f.outputs[1].path;
  for (const patch of [{ bytes: 1 }, { sha256: "0".repeat(64) }]) {
    assert.equal(await proof(f, original.inventory.entries.map(entry => entry.path === path ? { ...entry, ...patch } : entry)), false);
  }
  const op = JSON.parse(f.store.contents.get(f.outputs[1].opPath)!.toString("utf8")); op.result.outputSha256 = "0".repeat(64); f.store.put(f.outputs[1].opPath, op);
  assert.equal(await proof(f, original.inventory.entries), false, "a changed current op cannot replace the exact rejected operation bytes");
});

async function atReview(t: TestContext, provider: ScriptedProvider, tools: ScriptedTools) {
  const { root } = await newTask(t), store = new FileRunStore(root), prefix = LIGHTWEIGHT_STAGES.slice(0, 19).map(stage => stage.id);
  for (const [index, stageId] of prefix.entries()) {
    const dir = stageDirectory(stageId), bodyPath = `${dir}/body.md`; await store.writeText(bodyPath, "SYNTHETIC M127 neutral upstream; no scientific content.\n");
    await store.writeJson(`${dir}/delivery.json`, { schemaVersion: 1, stageId, stageNumber: index + 1, bodyPath, deliveredAt: NOW,
      researchNote: { givenSeparately: false, path: RESEARCH_NOTE_PATH }, issuesAndRevisions: { givenSeparately: false, path: null }, rawAnswerPaths: [], incomplete: false,
      author: null, model: { id: "synthetic-upstream-not-a-call" }, localNotes: [], pdf: { status: "pending" }, ...buildStamp(currentBuildIdentity()),
      files: stageId === "program_execution" ? [TARGET] : [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  }
  await store.writeText(TARGET, "# SYNTHETIC source placeholder, never executed.\n");
  await store.writeState({ ...(await store.readState()), position: { stageId: STAGE, delivered: prefix }, requestShape: "paths" });
  const engine = await LightweightEngine.open(root, { provider, tools, runtime: { technicalRetryDelaysMs: [0] }, recordsSummary: async input => `SYNTHETIC local mechanical summary ${input.callId}\n`,
    materials: { [STAGE]: { level2: [{ stage: "previous", parts: ["body", "files"] }], level3: [] } } });
  return { root, store, engine };
}
async function inventory(root: string, request: ProviderRequest) { return readJson<InputInventory>(root, callPaths(request.callId).inputs); }
test("M127 production engine scripted413 releases oversized original once;503 retry does not restore aliases or rerun tools", async t => {
  const value = blob(78 * 1024, "engine original").toString("utf8");
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "SYNTHETIC original output.", output: value }));
  const provider = new ScriptedProvider((request, number) => {
    if (number <= 2) return { text: toolBlock([{ tool: "read_file", path: TARGET, startLine: 7, endLine: 9 }]), finishReason: "stop" };
    if (number === 3) throw new ProviderFailure("context_rejected", "HTTP413 SYNTHETIC", 413);
    if (number === 4) throw new ProviderFailure("not_sent", "HTTP503 SYNTHETIC confirmed not processed", 503);
    assert.equal(number, 5); return syntheticAnswer(request);
  });
  const { root, engine } = await atReview(t, provider, tools), result = await engine.advance();
  assert.ok(result.view.position?.delivered.includes(STAGE)); assert.equal(provider.count, 5); assert.equal(tools.count, 2);
  const rejected = provider.requests[2], rejectedEntries = (await inventory(root, rejected)).entries;
  const rejectedOutputs = rejectedEntries.filter(entry => entry.role === "tool_output"); assert.deepEqual(rejectedOutputs.map(entry => entry.delivery), ["path_only", "provided"]);
  assert.equal(rejected.requestText.split(value).length - 1, 1);
  for (const request of provider.requests.slice(3)) {
    assert.equal((await readMeta(root, request.callId)).plan?.releaseReadRetention, true);
    const entries = (await inventory(root, request)).entries.filter(entry => entry.role === "tool_output"); assert.equal(entries.length, 2);
    assert.deepEqual(entries.map(entry => entry.delivery), ["path_only", "path_only"]);
    for (const [index, entry] of entries.entries()) { assert.equal(entry.sha256, rejectedOutputs[index].sha256); assert.equal(entry.bytes, rejectedOutputs[index].bytes); }
    assert.ok(!request.requestText.includes(value)); assert.ok(!request.requestText.includes("saved-body SHA provided at")); assert.ok(!request.requestText.includes("saved body provided at"));
    assert.ok(Buffer.byteLength(request.requestText) < Buffer.byteLength(rejected.requestText)); assert.ok(estimateTokens(request.requestText) < estimateTokens(rejected.requestText));
  }
  for (const request of provider.requests.slice(0, 2)) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(request.callId).op(1)); assert.equal(op.result?.outcome, "completed");
    assert.equal(op.result?.outputBytes, Buffer.byteLength(value)); assert.equal(op.result?.outputSha256, sha256(value)); assert.equal(await readText(root, op.result!.outputPath!), value);
  }
  await assertRequestRecords(root, provider.requests);
});
