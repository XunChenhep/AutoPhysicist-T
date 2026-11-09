// SYNTHETIC / NOT RESEARCH. Constructed multi-megabyte request stress fixtures plus one real
// local SourceTools -> engine save -> forced wrap-up chain. No model, network, interpreter or old task.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { writeRegistry } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { executionPaths, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { composeRequest, readRetentionReleaseWouldShrink, shapeWouldChangeRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { ProviderFailure, type RequestShape } from "../../src/lightweight/types.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, isPause, newTask, readJson, readMeta, readState, readText } from "./helpers/taskFixture.js";

const NOW = "2026-10-27T00:00:00.000Z", STAGE = "computation_review", DIR = stageDirectory("program_execution");
const CALL = "call-00000000-0000-4000-8000-0000000000aa", EXEC_CALL = "call-00000000-0000-4000-8000-0000000000bb";
const EXEC = `${EXEC_CALL}-op-01`, RUN = executionPaths(EXEC), OLD_SUMMARY = `calls/${EXEC_CALL}/records-summary.md`;
const SUMMARY = `calls/${CALL}/records-summary.md`, CONTRACT = `${stageDirectory("research_target_contract")}/body.md`;
const NOTE = "SYNTHETIC: the original adverse observation remains unresolved; no claimed calculation has been validated.\n";
const sized = (size: number, label: string) => { const head = `SYNTHETIC / NOT RESEARCH ${label}\n`; return head + "z".repeat(size - Buffer.byteLength(head) - 1) + "\n"; };

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>(); writes = 0;
  constructor() { super("F:/synthetic-review-capacity-memory-never-created"); }
  put(path: string, value: string | object) { this.contents.set(path, Buffer.from(typeof value === "string" ? value : JSON.stringify(value) + "\n")); }
  override async readBytes(path: string): Promise<Buffer> {
    const bytes = this.contents.get(path);
    if (!bytes) throw new StorageIoError("read", path, Object.assign(new Error("Synthetic missing"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async readText(path: string) { return (await this.readBytes(path)).toString("utf8"); }
  override async exists(path: string) { return this.contents.has(path); }
  override async fileSize(path: string) { return (await this.readBytes(path)).length; }
  override async fileStat(path: string) { const bytes = this.contents.get(path); return bytes ? { size: bytes.length, mtimeNs: "0" } : null; }
  override async list(path = "") { const prefix = path ? `${path}/` : ""; return [...new Set([...this.contents.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length).split("/")[0]))].sort(); }
  private immutable(): never { this.writes++; throw new Error("Request composition must not write"); }
  override async writeText(): Promise<void> { this.immutable(); }
  override async writeJson(): Promise<void> { this.immutable(); }
  override async appendText(): Promise<void> { this.immutable(); }
  snapshot() { return [...this.contents].map(([path, bytes]) => [path, sha256(bytes)]); }
}

function fixture(variant: string, operationCount: number) {
  const store = new MemoryStore(), code = Array.from({ length: 8 }, (_unused, index) => `${DIR}/files/${variant}-${index}.py`);
  store.put(RESEARCH_NOTE_PATH, NOTE); store.put(CONTRACT, `SYNTHETIC current obligations ${variant}: retain the original comparison and unresolved condition.\n`);
  store.put(`${stageDirectory("research_target_contract")}/delivery.json`, { bodyPath: CONTRACT, files: [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  store.put(`${DIR}/body.md`, NOTE);
  for (const path of code) store.put(path, sized(96_000, `source ${path}`));
  store.put(`${DIR}/delivery.json`, { bodyPath: `${DIR}/body.md`, files: code, manuscriptFiles: [], callIds: [EXEC_CALL], stageCallIds: [EXEC_CALL] });
  store.put(RUN.stdout, `SYNTHETIC stdout ${variant}: saved operation completed; the unresolved control was not executed.\n`);
  store.put(RUN.stderr, "SYNTHETIC retained error: optional output was absent.\n"); store.put(RUN.receipt, `SYNTHETIC receipt ${variant}; exit code 0 is not a scientific judgment.\n`);
  store.put(OLD_SUMMARY, sized(3_000, `requested historical local summary ${variant}`)); store.put(SUMMARY, sized(22_000, `current local summary ${variant}`));
  const run: ProgramRunRecord = { schemaVersion: 1, execId: EXEC, requestedBy: "model", operation: { callId: EXEC_CALL, opId: EXEC, stageId: "program_execution" },
    entrypoint: code[0], entrypointSha256: sha256(store.contents.get(code[0])!), args: [], registeredAt: NOW, launchedAt: NOW, endedAt: NOW,
    status: "completed", exitCode: 0, exitSignal: null, stdout: { path: RUN.stdout, bytes: store.contents.get(RUN.stdout)!.length },
    stderr: { path: RUN.stderr, bytes: store.contents.get(RUN.stderr)!.length }, receipt: RUN.receipt, produced: [] };
  store.put(RUN.record, run);
  const rounds: string[] = [], outputs: { path: string; target: string; text: string }[] = [];
  for (let start = 0; start < operationCount; start += 15) {
    const call = `call-00000000-0000-4000-8000-${String(start + 1).padStart(12, "0")}`, paths = toolRoundPaths(call);
    const specs = Array.from({ length: Math.min(15, operationCount - start) }, (_unused, offset) => {
      const index = start + offset, repeated = index % 5;
      const target = repeated === 0 ? RUN.stdout : repeated === 1 ? OLD_SUMMARY : repeated === 2 ? code[0] : `sources/${variant}-aux-${index}.txt`;
      const text = target === RUN.stdout || target === OLD_SUMMARY ? `----- requested range of ${target} -----\n${store.contents.get(target)!.toString("utf8")}`
        : sized(repeated === 2 ? 18_000 : 56_000, `saved range from ${target}`);
      return { target, text };
    });
    rounds.push(call); store.put(paths.outside, `SYNTHETIC author request ${variant} ${start}; ${NOTE}`);
    const entries = specs.map((spec, index) => ({ position: index + 1, tool: "read_file", executable: true, params: { path: spec.target, startLine: 1, endLine: 40 }, problems: [], adjustments: [], defects: [] }));
    store.put(paths.round, { schemaVersion: 1, callId: call, stageId: STAGE, segments: [call], at: NOW, blockForms: ["json"], outsidePath: paths.outside, entries, offeredTools: ["read_file"], notes: [] });
    for (const [index, spec] of specs.entries()) {
      const path = toolOutputPath(call, index + 1); store.put(path, spec.text);
      store.put(paths.op(index + 1), { schemaVersion: 1, opId: `${call}-op-${index + 1}`, callId: call, stageId: STAGE, position: index + 1, tool: "read_file", params: entries[index].params,
        status: "result_saved", history: [], result: { outcome: "completed", summary: "SYNTHETIC saved range, not verification.", outputPath: path, outputBytes: Buffer.byteLength(spec.text), outputSha256: sha256(spec.text) } });
      outputs.push({ path, ...spec });
    }
  }
  const state = { ...initialRunState(NOW), position: { stageId: STAGE as typeof STAGE, delivered: ["research_target_contract" as const, "program_execution" as const] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: rounds.length, roundCap: rounds.length,
    answerSoFar: [], continuation: null, toolRounds: rounds, records: { summaryPath: SUMMARY },
    materialOverrides: { [STAGE]: { level2: [{ stage: "research_target_contract", parts: ["body"] }, { stage: "program_execution", parts: ["body", "files", "programs"] }], level3: [] } } };
  const compose = async (shape: RequestShape, extra: Partial<RequestContext> = {}) => {
    const before = store.snapshot();
    try { return await composeRequest(store, { ...state, requestShape: shape }, CALL, "synthetic-review-capacity", { ...context, ...extra }); }
    finally { assert.deepEqual(store.snapshot(), before); assert.equal(store.writes, 0); }
  };
  return { store, state, context, compose, outputs, code };
}
const wrapup: Partial<RequestContext> = { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" } };
function entry(result: Awaited<ReturnType<typeof composeRequest>>, path: string): InputEntry { const all = result.inventory.entries.filter(item => item.path === path); assert.equal(all.length, 1); return all[0]; }

test("117 constructed saved-operation records: normal and no-tools declared-capacity walks retain requested small logs/summaries and core ranges", async () => {
  const f = fixture("alpha", 117), baseline = await f.compose("full", wrapup);
  assert.ok(Buffer.byteLength(baseline.text) > 3_000_000, "a multi-megabyte production request reproduces the size regime");
  for (const extra of [{}, wrapup]) {
    const result = await f.compose("full", { ...extra, declaredLimit: { modelId: "synthetic-declared-model", inputTokens: 250_000 } });
    assert.equal(result.limitWalk?.stillOver, false);
    assert.ok(result.limitWalk!.estimatedTokens <= 250_000);
    assert.ok(Buffer.byteLength(result.text) < Buffer.byteLength(baseline.text) / 2);
    assert.ok(result.text.includes(NOTE)); assert.equal(entry(result, CONTRACT).delivery, "provided");
    for (const target of [RUN.stdout, OLD_SUMMARY, f.code[0]]) {
      const candidates = f.outputs.filter(output => output.target === target);
      const supplied = candidates.filter(output => entry(result, output.path).delivery === "provided");
      assert.equal(supplied.length, 1, "same-target/same-byte repeated read occupies one bounded slot");
      const actual = supplied[0], identity = entry(result, actual.path);
      assert.ok(result.text.includes(actual.text)); assert.equal(identity.bytes, Buffer.byteLength(actual.text)); assert.equal(identity.sha256, sha256(actual.text));
      assert.match(identity.note ?? "", /^bounded core review read result:/);
    }
    for (const output of f.outputs) { const identity = entry(result, output.path); assert.equal(identity.bytes, Buffer.byteLength(output.text)); assert.equal(identity.sha256, sha256(output.text)); }
    assert.ok(result.text.includes("Saved read availability in this request"));
    assert.ok(result.text.includes("this request path_only"));
    assert.equal(result.inventory.entries.filter(item => item.role === "tool_result").length, 117, "all operation identities survive");
    if (extra === wrapup) assert.match(result.text, /no.*(?:read|tool)|not.*(?:read|tool)/i);
  }
});

test("different neutral input: unset limits preserve full wrap-up; real-refusal fallback and one-token limit release all reads honestly", async () => {
  const f = fixture("beta", 23), full = await f.compose("full", wrapup);
  assert.equal(full.limitWalk, undefined);
  for (const path of f.code) { const identity = entry(full, path); assert.equal(identity.delivery, "provided"); assert.equal(identity.sha256, sha256(f.store.contents.get(path)!)); assert.ok(full.text.includes(f.store.contents.get(path)!.toString("utf8"))); }
  assert.equal(await shapeWouldChangeRequest(f.store, f.state, { from: "full", to: "paths", readTool: false,
    finishingCapacity: true, toolRounds: f.context.toolRounds, inputEntries: full.inventory.entries, materialOverrides: f.context.materialOverrides }), true);
  const lastIncompletion = { kind: "rejected_for_length" as const, callId: CALL, httpStatus: 413 };
  const smaller = await f.compose("paths", { ...wrapup, lastIncompletion, shrinkReason: "the provider rejected the preceding request" });
  assert.ok(Buffer.byteLength(smaller.text) < Buffer.byteLength(full.text)); assert.ok(smaller.text.includes(NOTE));
  for (const path of f.code) assert.equal(entry(smaller, path).delivery, "path_only");
  assert.equal(await readRetentionReleaseWouldShrink(f.store, smaller.inventory.entries, "actual context refusal", lastIncompletion, false), true);
  const released = await f.compose("paths", { ...wrapup, lastIncompletion, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted", releaseReadRetention: true } });
  const low = await f.compose("full", { ...wrapup, declaredLimit: { modelId: "synthetic-low-model", inputTokens: 1 } });
  assert.equal(low.limitWalk?.stillOver, true, "composition still returns an honest request when level one itself cannot fit");
  for (const result of [released, low]) {
    assert.ok(result.text.includes(NOTE));
    assert.ok(result.inventory.entries.filter(item => item.role === "tool_output").every(item => item.delivery === "path_only"));
    assert.ok(!result.inventory.entries.some(item => item.note?.startsWith("bounded core review read result:")));
    for (const output of f.outputs) { const identity = entry(result, output.path); assert.equal(identity.sha256, sha256(output.text)); assert.equal(identity.bytes, Buffer.byteLength(output.text)); }
  }
  const pin = f.outputs.find(output => entry(smaller, output.path).delivery === "provided")!;
  f.store.put(pin.path, `${pin.text}SYNTHETIC changed saved bytes\n`);
  assert.equal(await readRetentionReleaseWouldShrink(f.store, smaller.inventory.entries, "actual context refusal", lastIncompletion, false), false, "changed saved bytes cannot authorize recovery");
});

test("summary-read priority requires the application's exact valid call namespace and leaves other readable paths ordinary", async () => {
  const f = fixture("namespace", 4), targets = ["calls/not-a-call/records-summary.md", "working/records-summary.md", `sources/calls/${EXEC_CALL}/records-summary.md`, OLD_SUMMARY];
  for (const [index, output] of f.outputs.entries()) {
    const target = targets[index], text = sized(20_000, `namespace result ${index}`), opPath = output.path.replace(/\.output\.txt$/, ".json");
    const op = JSON.parse(f.store.contents.get(opPath)!.toString("utf8")) as ToolOpRecord;
    op.params.path = target; op.result!.outputBytes = Buffer.byteLength(text); op.result!.outputSha256 = sha256(text);
    f.store.put(output.path, text); f.store.put(opPath, op); output.target = target; output.text = text;
    const roundPath = toolRoundPaths(f.context.toolRounds[0]).round;
    const round = JSON.parse(f.store.contents.get(roundPath)!.toString("utf8")); round.entries[index].params.path = target; f.store.put(roundPath, round);
  }
  const result = await f.compose("paths");
  for (const output of f.outputs.slice(0, 3)) { assert.equal(entry(result, output.path).delivery, "path_only"); assert.ok(!entry(result, output.path).note?.startsWith("bounded core review read result:")); }
  const valid = f.outputs[3]; assert.equal(entry(result, valid.path).delivery, "provided"); assert.match(entry(result, valid.path).note ?? "", /^bounded core review read result:/);
  assert.ok(result.text.includes(valid.text));
});

test("real SourceTools read_file results are saved by the engine and reach a fresh capacity-bounded no-tools wrap-up after sources change", async t => {
  // Only the upstream boundary/execution metadata below is constructed. Every read request, line
  // rendering, provenance record, tool-round save, output pin and final request is production code.
  const { root } = await newTask(t, { researchNote: NOTE, roundCap: 1, modelId: "synthetic-real-local-reader" });
  const store = new FileRunStore(root), state = await readState(root), prefix = LIGHTWEIGHT_STAGES.slice(0, stageIndex(STAGE));
  const realCode = `${DIR}/files/real-local.py`, largeSource = `${DIR}/files/large-neutral.py`;
  const originalCode = "# SYNTHETIC / NOT RESEARCH\n# ORIGINAL CODE RANGE Ω\nplaceholder = 'no scientific computation'\n# END\n";
  const originalStdout = "SYNTHETIC / NOT RESEARCH\nORIGINAL STDOUT RANGE Ω\ncontrol remains unexecuted\nEND\n";
  const originalStderr = "SYNTHETIC / NOT RESEARCH\nORIGINAL STDERR RANGE Ω\nretained diagnostic failure\nEND\n";
  for (const stage of prefix) {
    const bodyPath = `${stageDirectory(stage.id)}/body.md`; await store.writeText(bodyPath, NOTE);
    await store.writeJson(`${stageDirectory(stage.id)}/delivery.json`, { schemaVersion: 1, stageId: stage.id, stageNumber: stageIndex(stage.id) + 1,
      bodyPath, deliveredAt: state.updatedAt, researchNote: { givenSeparately: false, path: RESEARCH_NOTE_PATH }, issuesAndRevisions: { givenSeparately: false, path: null },
      rawAnswerPaths: [], incomplete: false, author: null, model: { id: "constructed-upstream-not-a-model-call" }, localNotes: [], pdf: { status: "pending" }, ...buildStamp(currentBuildIdentity()),
      files: stage.id === "program_execution" ? [realCode, largeSource] : [], manuscriptFiles: [], callIds: stage.id === "program_execution" ? [EXEC_CALL] : [], stageCallIds: stage.id === "program_execution" ? [EXEC_CALL] : [] });
  }
  await store.writeText(realCode, originalCode); await store.writeText(largeSource, sized(256_000, "large neutral source, never executed"));
  await store.writeText(RUN.stdout, originalStdout); await store.writeText(RUN.stderr, originalStderr); await store.writeText(RUN.receipt, "SYNTHETIC constructed failed execution receipt; no interpreter was run.\n");
  const record: ProgramRunRecord = { schemaVersion: 1, execId: EXEC, requestedBy: "model", operation: { callId: EXEC_CALL, opId: EXEC, stageId: "program_execution" },
    entrypoint: realCode, entrypointSha256: sha256(originalCode), args: [], registeredAt: NOW, launchedAt: NOW, endedAt: NOW, status: "failed", exitCode: 1, exitSignal: null,
    stdout: { path: RUN.stdout, bytes: Buffer.byteLength(originalStdout) }, stderr: { path: RUN.stderr, bytes: Buffer.byteLength(originalStderr) }, receipt: RUN.receipt, produced: [] };
  await store.writeJson(RUN.record, record);
  await writeRegistry(store, prefix.map(stage => stage.id), STAGE);
  await store.writeState({ ...state, position: { stageId: STAGE, delivered: prefix.map(stage => stage.id) }, requestShape: "full", machine: { kind: "waiting_user", reason: "between_stages" } });
  const source = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Local reading must not fetch") });
  const returned = new Map<string, string>(), originals = new Map([[realCode, originalCode], [RUN.stdout, originalStdout], [RUN.stderr, originalStderr]]);
  const tools = new ScriptedTools(async (operation, number) => {
    assert.equal(operation.tool, "read_file");
    const result = await source.execute(operation), target = String(operation.params.path);
    assert.equal(result.outcome, "completed"); assert.equal(typeof result.output, "string"); returned.set(target, result.output!);
    assert.match(result.output!, /begin lines 2-3 of \d+ .*line numbers added/);
    assert.match(result.output!, /\n2\| /); assert.match(result.output!, /\n3\| /);
    if (originals.has(target)) assert.ok(!result.output!.includes("1| SYNTHETIC"), "the returned body is the requested range, not fabricated full source");
    if (number === 4) for (const [path, original] of originals) await store.writeText(path, `${original}SOURCE CHANGED AFTER READING\n`);
    return result;
  });
  let readSummary = "";
  const materials = { [STAGE]: { level2: [{ stage: "program_execution" as const, parts: ["body" as const, "files" as const, "programs" as const] }], level3: [] } };
  const provider = new ScriptedProvider(async (request, number) => {
    if (number === 1) {
      readSummary = `${callPaths(request.callId).dir}/records-summary.md`;
      assert.ok(await store.exists(readSummary), "the real records generator writes the summary before the author requests it");
      await assertRequestRecords(root, [request]); // Check this version before the intentional later source edit.
      return { text: toolBlock([realCode, RUN.stdout, RUN.stderr, readSummary].map(path => ({ tool: "read_file", path, startLine: 2, endLine: 3 }))), finishReason: "stop" };
    }
    assert.equal(number, 2, "one requested round is followed by exactly one forced wrap-up");
    const meta = await readMeta(root, request.callId), inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    assert.equal(meta.wrapUp, "rounds_exhausted"); assert.deepEqual(meta.offeredTools, []);
    assert.equal(inventory.limitWalk?.stillOver, false); assert.ok(inventory.limitWalk!.steps.some(step => step.startsWith("level2:")));
    assert.equal(inventory.entries.find(item => item.path === largeSource)!.delivery, "path_only", "actual finishing capacity pressure releases the large source individually");
    for (const [index, target] of [realCode, RUN.stdout, RUN.stderr, readSummary].entries()) {
      const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(index + 1)), body = returned.get(target)!;
      assert.equal(op.status, "result_saved"); assert.deepEqual(op.history.map(item => item.status), ["prepared", "running", "result_saved"]);
      assert.equal(op.params.path, target); assert.equal(op.result?.outputBytes, Buffer.byteLength(body)); assert.equal(op.result?.outputSha256, sha256(body));
      assert.ok(op.result?.outputPath); assert.equal(await readText(root, op.result.outputPath), body);
      const supplied = inventory.entries.find(item => item.role === "tool_output" && item.path === op.result!.outputPath)!;
      assert.equal(supplied.delivery, "provided"); assert.equal(supplied.sha256, sha256(body)); assert.equal(supplied.bytes, Buffer.byteLength(body)); assert.ok(request.requestText.includes(body));
      assert.match(supplied.note ?? "", /^bounded core review read result:/);
      if (originals.has(target)) {
        const current = await store.readText(target);
        assert.ok(current.includes("SOURCE CHANGED AFTER READING"));
        assert.ok(body.includes(sha256(originals.get(target)!).slice(0, 16)), "the saved range retains the original source-version annotation");
        const currentIdentity = inventory.entries.find(item => item.path === target && item.role !== "tool_output")!;
        assert.equal(currentIdentity.sha256, sha256(current));
        assert.notEqual(currentIdentity.sha256, sha256(originals.get(target)!));
      }
    }
    assert.ok(request.requestText.includes("saved output original identity matched"));
    assert.ok(request.requestText.includes("This request offers no tool that can read them"));
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools, offeredTools: ["read_file"], materials, recordsSummary: generateRecordsSummary,
    modelLimits: { limits: new Map([["synthetic-real-local-reader", { modelId: "synthetic-real-local-reader", inputTokens: 50_000 }]]), problems: [] } });
  const result = await engine.advance(); assert.ok(result.view.position?.delivered.includes(STAGE));
  assert.equal(provider.count, 2); assert.equal(tools.count, 4); assert.deepEqual(tools.operations.map(operation => operation.params.path), [realCode, RUN.stdout, RUN.stderr, readSummary]);
  const rounds = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[STAGE]?.answers ?? [];
  assert.equal(rounds.length, 1); assert.equal(rounds[0].refunded, null);
  assert.equal((await store.readText(RUN.record)), JSON.stringify(record, null, 2) + "\n", "the read path does not rewrite the constructed upstream execution record");
  await assertRequestRecords(root, provider.requests.slice(1));
});

for (const transportGuard of [false, true]) test(`tiny real latest read in finishing-only output fallback pauses after ${transportGuard ? "transport" : "HTTP413"} refusal when disclosure would increase the request`, async t => {
  const { root } = await newTask(t, { researchNote: NOTE, roundCap: 1 }), store = new FileRunStore(root), target = "working/tiny-local.txt";
  await store.writeText(target, "x\n");
  const source = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("No network may be called") });
  const tools = new ScriptedTools(operation => source.execute(operation));
  const provider = new ScriptedProvider(async (request, number) => {
    if (number === 1) return { text: toolBlock([{ tool: "read_file", path: target }]), finishReason: "stop" };
    assert.equal((await readMeta(root, request.callId)).wrapUp, "rounds_exhausted");
    if (number === 2) {
      const inv = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
      assert.ok(!inv.entries.some(item => item.level === 2 || item.role === "records_summary"));
      const saved = inv.entries.filter(item => item.role === "tool_output"); assert.equal(saved.length, 1); assert.equal(saved[0].delivery, "provided");
      const original = await readText(root, saved[0].path); assert.ok(original.includes("1| x\n")); assert.equal(saved[0].sha256, sha256(original)); assert.ok(request.requestText.includes(original));
    }
    throw new ProviderFailure("context_rejected", "Synthetic real-context-refusal class", 413, transportGuard ? { transportGuard: true, localRefusal: true } : undefined);
  });
  const engine = await LightweightEngine.open(root, { provider, tools, offeredTools: ["read_file"] });
  const result = await engine.advance(); assert.ok(isPause(result.view, "context_rejected"));
  assert.equal(provider.count, 2, "a larger output-only path rendering must not cause a third request"); assert.equal(tools.count, 1);
  const rounds = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[LIGHTWEIGHT_STAGES[0].id]?.answers ?? [];
  assert.equal(rounds.length, 1); assert.equal(result.view.position?.delivered.includes(LIGHTWEIGHT_STAGES[0].id), false);
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(1)); assert.ok(op.result?.outputPath);
  const original = await readText(root, op.result.outputPath); assert.equal(op.result.outputBytes, Buffer.byteLength(original)); assert.equal(op.result.outputSha256, sha256(original));
  await assertRequestRecords(root, provider.requests);
});

test("tiny L2-only finishing fallback keeps the original and pauses when new path disclosure would be larger", async t => {
  const { root } = await newTask(t, { researchNote: NOTE }), store = new FileRunStore(root), first = LIGHTWEIGHT_STAGES[0].id, second = LIGHTWEIGHT_STAGES[1].id;
  const bodyPath = `${stageDirectory(first)}/body.md`; await store.writeText(bodyPath, "x\n");
  await store.writeJson(`${stageDirectory(first)}/delivery.json`, { schemaVersion: 1, stageId: first, stageNumber: 1, bodyPath, deliveredAt: NOW,
    researchNote: { givenSeparately: false, path: RESEARCH_NOTE_PATH }, issuesAndRevisions: { givenSeparately: false, path: null }, rawAnswerPaths: [], incomplete: false,
    author: null, model: { id: "constructed-upstream-not-a-model-call" }, localNotes: [], pdf: { status: "pending" }, ...buildStamp(currentBuildIdentity()),
    files: [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  await writeRegistry(store, [first], second); await store.writeState({ ...(await readState(root)), position: { stageId: second, delivered: [first] }, machine: { kind: "waiting_user", reason: "between_stages" } });
  const tools = new ScriptedTools(() => assert.fail("A budget-reserve finishing call must not run a tool"));
  const provider = new ScriptedProvider(async request => {
    const meta = await readMeta(root, request.callId), inv = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    assert.equal(meta.wrapUp, "budget_reserve"); assert.deepEqual(meta.offeredTools, []);
    assert.equal(inv.entries.find(item => item.path === bodyPath)!.delivery, "provided"); assert.ok(request.requestText.includes("----- begin " + bodyPath + " -----\nx\n"));
    throw new ProviderFailure("context_rejected", "Synthetic HTTP413 for tiny L2-only finishing request", 413);
  });
  const engine = await LightweightEngine.open(root, { provider, tools, offeredTools: ["read_file"], materials: { [second]: { level2: [{ stage: first, parts: ["body"] }], level3: [] } } });
  assert.equal((await engine.setRunSettings({ requestLimit: 10, writingReserveRequests: 11 })).rejection, undefined);
  const result = await engine.advance(); assert.ok(isPause(result.view, "context_rejected")); assert.equal(provider.count, 1); assert.equal(tools.count, 0);
  assert.equal(await store.readText(bodyPath), "x\n"); assert.equal(result.view.position?.delivered.includes(second), false);
  await assertRequestRecords(root, provider.requests);
});

test("new finishing path proof preserves unknown legacy output identity while large L2 yields; changed operation metadata proves nothing", async () => {
  const f = fixture("legacy-proof", 4), originalOutput = f.outputs[0], opPath = originalOutput.path.replace(/\.output\.txt$/, ".json");
  const legacyOp = JSON.parse(f.store.contents.get(opPath)!.toString("utf8")) as ToolOpRecord;
  delete legacyOp.result!.outputBytes; delete legacyOp.result!.outputSha256; f.store.put(opPath, legacyOp);
  const full = await f.compose("full", wrapup), legacyEntry = entry(full, originalOutput.path);
  assert.equal(legacyEntry.delivery, "provided"); assert.match(legacyEntry.note ?? "", /identity: unknown/);
  const options = { from: "full" as const, to: "paths" as const, readTool: false, finishingCapacity: true, releaseReadRetention: true,
    toolOutputs: f.outputs.length, toolRounds: f.context.toolRounds, inputEntries: full.inventory.entries, materialOverrides: f.context.materialOverrides,
    lastIncompletion: { kind: "rejected_for_length" as const, callId: CALL, httpStatus: 413 } };
  assert.equal(await shapeWouldChangeRequest(f.store, f.state, options), true, "actual rejected-rendering pins suffice without fabricating legacy original-output pins");
  const paths = await f.compose("paths", { ...wrapup, lastIncompletion: options.lastIncompletion, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted", releaseReadRetention: true } });
  const after = entry(paths, originalOutput.path); assert.equal(after.delivery, "path_only"); assert.equal(after.sha256, legacyEntry.sha256); assert.equal(after.bytes, legacyEntry.bytes);
  assert.match(after.note ?? "", /identity: unknown/); assert.ok(paths.text.includes("saved output original identity unknown"));
  assert.ok(Buffer.byteLength(paths.text) < Buffer.byteLength(full.text));
  legacyOp.result!.summary += " SYNTHETIC metadata changed after request"; f.store.put(opPath, legacyOp);
  assert.equal(await shapeWouldChangeRequest(f.store, f.state, options), false, "a different operation record cannot supply the old rendering proof");
});
