// SYNTHETIC / NOT RESEARCH. In-memory request composition plus canonical read_file
// records from fresh neutral fixture files; no model, interpreter, service or research run.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { InputEntry } from "../../src/lightweight/calls.js";
import { executionPaths, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { registerFiles } from "../../src/lightweight/provenance.js";
import { composeRequest, readRetentionReleaseWouldShrink, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import type { RequestShape, RunState } from "../../src/lightweight/types.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { newTask, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC CORE REVIEW READ RESIDENCY - NOT RESEARCH";
const NOW = "2026-10-14T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-0000000000aa";
const EXEC_CALL = "call-00000000-0000-4000-8000-0000000000bb";
const EXEC_ID = `${EXEC_CALL}-op-01`;
const RUN = executionPaths(EXEC_ID);
const CONTRACT = `${stageDirectory("research_target_contract")}/body.md`;
const BODY = `${stageDirectory("program_execution")}/body.md`;
const CODE = `${stageDirectory("program_execution")}/files/core.py`;
const OTHER_CODE = `${stageDirectory("program_execution")}/files/other.py`;
const AUX = `${stageDirectory("program_execution")}/files/auxiliary.json`;
const BINARY = `${stageDirectory("program_execution")}/files/binary.py`;
const PROGRAM = "working/entrypoint.py";
const RESULT = "working/recorded-result.json";
const CORE_NOTE = "bounded core review read result: ";
const SHORT_NOTE = "bounded verbatim read result: ";

function sized(bytes: number, label: string): string {
  const prefix = `${FIXTURE}\n${label} Ω🔬\n`;
  assert.ok(Buffer.byteLength(prefix) < bytes);
  const text = `${prefix}${"x".repeat(bytes - Buffer.byteLength(prefix) - 1)}\n`;
  assert.equal(Buffer.byteLength(text), bytes);
  return text;
}
function savedRange(label: string, bytes = 23_000): string {
  const prefix = `----- begin lines 120-140 of 900 of ${label} (sha256 ${"7".repeat(16)}; line numbers added) -----\n`;
  const suffix = `\n----- end lines 120-140 of ${label} -----\n`;
  return `${prefix}${sized(bytes - Buffer.byteLength(prefix) - Buffer.byteLength(suffix), `120| ${label}`)}${suffix}`;
}

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  writes = 0;
  constructor() { super("F:/synthetic-core-review-memory-store-never-created"); }
  put(relative: string, value: string | Buffer | object): void {
    this.contents.set(relative, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`));
  }
  override async readBytes(relative: string): Promise<Buffer> {
    const bytes = this.contents.get(relative);
    if (bytes === undefined) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async readText(relative: string): Promise<string> { return (await this.readBytes(relative)).toString("utf8"); }
  override async exists(relative: string): Promise<boolean> { return this.contents.has(relative); }
  override async fileSize(relative: string): Promise<number> { return (await this.readBytes(relative)).length; }
  override async fileStat(relative: string): Promise<{ size: number; mtimeNs: string } | null> {
    const bytes = this.contents.get(relative);
    return bytes === undefined ? null : { size: bytes.length, mtimeNs: "0" };
  }
  override async list(relative = ""): Promise<string[]> {
    const prefix = relative ? `${relative}/` : "";
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length).split("/")[0]))].sort();
  }
  private cannotWrite(): never { this.writes++; throw new Error("Request composition must not write"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
  snapshot(): [string, string][] { return [...this.contents].map(([relative, bytes]) => [relative, sha256(bytes)]); }
}

interface Spec { target: string; text: string; tool?: ToolName; outcome?: "completed" | "failed"; params?: Record<string, unknown> }
interface Output extends Spec { path: string; round: number; position: number; tool: ToolName }
function fixture(roundSpecs: readonly (readonly Spec[])[], stageId: StageId = "computation_review", extraDelivered: readonly StageId[] = []) {
  const store = new MemoryStore();
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\nNo scientific judgment is made by this fixture.\n`);
  store.put(CONTRACT, sized(12_000, "ORIGINAL CONTRACT BODY"));
  store.put(BODY, `${FIXTURE}\nOriginal failure remains an adverse finding, not a pass.\n`);
  store.put(CODE, sized(25_000, "ORIGINAL DELIVERED SOURCE - NOT THE SAVED READ RENDERING"));
  store.put(OTHER_CODE, sized(25_000, "ORIGINAL OTHER SOURCE"));
  store.put(AUX, sized(62_000, "ORIGINAL AUXILIARY - NO EXECUTION IDENTITY"));
  store.put(BINARY, Buffer.alloc(12_000));
  store.put(`${stageDirectory("research_target_contract")}/delivery.json`, { bodyPath: CONTRACT, files: [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  store.put(`${stageDirectory("program_execution")}/delivery.json`, { bodyPath: BODY, files: [CODE, OTHER_CODE, AUX, BINARY], manuscriptFiles: [], callIds: [EXEC_CALL], stageCallIds: [EXEC_CALL] });
  store.put(PROGRAM, sized(22_000, "ORIGINAL EXECUTED PROGRAM"));
  store.put(RESULT, sized(20_000, "ORIGINAL RECORDED RESULT"));
  store.put(RUN.stdout, ""); store.put(RUN.stderr, "");
  store.put(RUN.receipt, sized(16_000, "ORIGINAL FAILED EXECUTION RECEIPT"));
  const run: ProgramRunRecord = { schemaVersion: 1, execId: EXEC_ID, requestedBy: "model", operation: { callId: EXEC_CALL, opId: EXEC_ID, stageId: "program_execution" },
    entrypoint: PROGRAM, entrypointSha256: sha256(store.contents.get(PROGRAM)!), args: [], registeredAt: NOW, launchedAt: NOW, endedAt: NOW,
    status: "failed", exitCode: 1, exitSignal: null, stdout: { path: RUN.stdout, bytes: 0 }, stderr: { path: RUN.stderr, bytes: 0 }, receipt: RUN.receipt,
    produced: [{ path: RESULT, bytes: store.contents.get(RESULT)!.length, sha256: sha256(store.contents.get(RESULT)!), registered: true, change: "created" }] };
  store.put(RUN.record, run);
  store.put("run/files.jsonl", `${JSON.stringify({ schemaVersion: 1, event: "registered", fileId: "synthetic-recorded-result", path: RESULT,
    origin: "program_output", requestedBy: "model", originalName: RESULT, mediaType: "application/json", bytes: store.contents.get(RESULT)!.length,
    sha256: sha256(store.contents.get(RESULT)!), at: NOW, execution: { recordPath: RUN.record } })}\n`);
  const rounds: string[] = [], outputs: Output[] = [];
  for (const [round, specs] of roundSpecs.entries()) {
    const callId = `call-00000000-0000-4000-8000-${String(round + 1).padStart(12, "0")}`;
    const paths = toolRoundPaths(callId);
    rounds.push(callId);
    store.put(paths.outside, `${FIXTURE}\nOriginal author round ${round + 1}.\n`);
    const entries = specs.map((spec, index) => ({ position: index + 1, tool: spec.tool ?? "read_file", executable: true,
      params: spec.params ?? { path: spec.target, startLine: 120, endLine: 140 }, problems: [], adjustments: [], defects: [] }));
    store.put(paths.round, { schemaVersion: 1, callId, stageId, segments: [callId], at: NOW, blockForms: ["json"], entries,
      outsidePath: paths.outside, offeredTools: ["read_file"], notes: [] });
    for (const [index, spec] of specs.entries()) {
      const entry = entries[index], path = toolOutputPath(callId, entry.position);
      store.put(path, spec.text);
      store.put(paths.op(entry.position), { schemaVersion: 1, opId: `${callId}-op-${entry.position}`, callId, stageId, position: entry.position,
        tool: entry.tool, params: entry.params, status: "result_saved", history: [], result: { outcome: spec.outcome ?? "completed", summary: `${FIXTURE}: ${spec.outcome ?? "completed"}`,
          outputPath: path, outputBytes: Buffer.byteLength(spec.text), outputSha256: sha256(spec.text) } });
      outputs.push({ ...spec, path, round, position: entry.position, tool: entry.tool });
    }
  }
  const state = { ...initialRunState(NOW), position: { stageId, delivered: ["research_target_contract" as const, "program_execution" as const, ...extraDelivered] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null,
    roundsUsed: rounds.length, roundCap: rounds.length + 1, answerSoFar: [], continuation: null, toolRounds: rounds,
    materialOverrides: { [stageId]: { level2: [{ stage: "research_target_contract", parts: ["body"] }, { stage: "program_execution", parts: ["body", "files", "programs"] }], level3: [] } } };
  const compose = async (shape: RequestShape = "paths", overrides: Partial<RequestContext> = {}, tolerateMissingInputs = false) => {
    const before = store.snapshot();
    try { return await composeRequest(store, { ...state, requestShape: shape }, CALL, "synthetic-core-residency", { ...context, ...overrides }, { tolerateMissingInputs }); }
    finally { assert.deepEqual(store.snapshot(), before, "composition leaves every original byte and execution identity unchanged"); assert.equal(store.writes, 0); }
  };
  return { store, outputs, rounds, compose };
}
type Composed = Awaited<ReturnType<typeof composeRequest>>;
function entryOf(composed: Composed, path: string): InputEntry {
  const entries = composed.inventory.entries.filter(entry => entry.path === path);
  assert.equal(entries.length, 1, `${path}: one independent inventory identity`);
  return entries[0];
}
function rendered(output: Output): string {
  return `  Output (output of entry ${output.position} (${output.tool}) of tool round ${output.round + 1}, saved as ${output.path}):\n\n${output.text}${output.text.endsWith("\n") ? "" : "\n"}`;
}
function assertOutput(composed: Composed, output: Output, delivery: InputEntry["delivery"]): InputEntry {
  const entry = entryOf(composed, output.path);
  assert.equal(entry.delivery, delivery);
  assert.equal(entry.bytes, Buffer.byteLength(output.text));
  assert.equal(entry.sha256, sha256(output.text), "identity is of the entire saved read rendering, not the named source");
  assert.equal(entry.ranges, undefined, "the saved range is not reinterpreted as a range of the saved output or source-full evidence");
  if (delivery === "provided") assert.ok(composed.text.includes(rendered(output)), "full saved rendering genuinely reaches this fresh request");
  else assert.ok(composed.text.includes(output.path));
  return entry;
}

test("core review medium reads keep 23KB contract and code across follow-ups; a later 62KB auxiliary read cannot crowd them out", async () => {
  const f = fixture([[{ target: CONTRACT, text: savedRange(CONTRACT) }, { target: CODE, text: savedRange(CODE) }],
    [{ target: AUX, text: savedRange(AUX, 62_000) }]]);
  for (const count of [1, 2]) {
    const composed = await f.compose("paths", { toolRounds: f.rounds.slice(0, count), roundsUsed: count });
    for (const output of f.outputs.slice(0, 2)) assert.match(assertOutput(composed, output, "provided").note ?? "", /^bounded core review read result:/);
    for (const original of [CONTRACT, CODE]) assert.equal(entryOf(composed, original).delivery, "path_only", "the original source is honestly released, not alleged fully read");
  }
  const composed = await f.compose();
  assertOutput(composed, f.outputs[2], "path_only");
  assert.ok(!composed.text.includes(f.outputs[2].text));
  assert.ok(composed.text.includes("begin lines 120-140"));
  assert.ok(composed.text.includes("Original author round 2"), "the saved author outside-text is preserved alongside actual read coverage");
});

test("review medium eligibility uses exact L2 mechanical body/source/receipt/execution-output identities, not scientific content", async () => {
  const targets = [CONTRACT, CODE, PROGRAM, RUN.receipt, RESULT];
  const f = fixture([targets.map(target => ({ target, text: savedRange(target) })), [{ target: AUX, text: savedRange(AUX, 9_000) }]]);
  const composed = await f.compose();
  for (const output of f.outputs.slice(0, targets.length)) assert.match(assertOutput(composed, output, "provided").note ?? "", /^bounded core review read result:/);
  assert.equal(entryOf(composed, PROGRAM).role, "program_source");
  assert.equal(entryOf(composed, RUN.receipt).role, "program_receipt");
  assert.equal(entryOf(composed, RESULT).role, "program_file");
  for (const path of [PROGRAM, RUN.receipt, RESULT]) assert.equal(entryOf(composed, path).execution, EXEC_ID);
  assertOutput(composed, f.outputs.at(-1)!, "path_only");
});

test("failed, unmatched, binary-target, non-read and oversized results receive no medium residency", async () => {
  const f = fixture([[{ target: CODE, text: savedRange("FAILED"), outcome: "failed" },
    { target: "working/not-a-direct-review-object.py", text: savedRange("UNMATCHED") },
    { target: BINARY, text: savedRange("BINARY TARGET") },
    { target: CODE, text: savedRange("NON-READ"), tool: "python" },
    { target: CODE, text: savedRange("OVERSIZED", REVIEW_READ_RESIDENCY.itemBytes * 2 + 1) }]]);
  const composed = await f.compose();
  for (const output of f.outputs) {
    const entry = assertOutput(composed, output, "path_only");
    assert.ok(!entry.note?.startsWith(CORE_NOTE));
    assert.ok(!composed.text.includes(output.text));
  }
});

test("medium aggregate charges rendered labels, retains latest eligible reads and discloses all over-quota identities", async () => {
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65_536, totalBytes: 196_608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  const f = fixture([[0, 1, 2, 3].map(index => ({ target: CODE, text: sized(65_536, `ELIGIBLE MEDIUM ${index}`) }))]);
  const composed = await f.compose();
  assert.deepEqual(f.outputs.map(output => entryOf(composed, output.path).delivery), ["path_only", "path_only", "provided", "provided"],
    "three raw 64KiB payloads alone fit but their labels do not");
  const residents = f.outputs.filter(output => entryOf(composed, output.path).delivery === "provided");
  assert.ok(residents.reduce((sum, output) => sum + Buffer.byteLength(rendered(output)), 0) <= REVIEW_READ_RESIDENCY.totalBytes);
  for (const output of f.outputs) assertOutput(composed, output, residents.includes(output) ? "provided" : "path_only");
});

test("medium count cap is sixteen independently saved renderings, latest first, without changing quota or originals", async () => {
  const f = fixture(Array.from({ length: 20 }, (_unused, index) => [{ target: CODE, text: sized(8193, `MEDIUM COUNT ${index}`) }]));
  const composed = await f.compose();
  assert.deepEqual(f.outputs.map(output => entryOf(composed, output.path).delivery), [...Array<string>(4).fill("path_only"), ...Array<string>(16).fill("provided")]);
  for (const output of f.outputs) assertOutput(composed, output, output.round < 4 ? "path_only" : "provided");
});

test("an exact repeated read consumes one medium slot, keeping separate old output identities; equal bytes at another target are distinct", async () => {
  const same = savedRange("SAME SAVED RENDERING", 23_000);
  const f = fixture([[{ target: CODE, text: same }], [{ target: CODE, text: same }, { target: OTHER_CODE, text: same }]]);
  const composed = await f.compose();
  assert.deepEqual(f.outputs.map(output => entryOf(composed, output.path).delivery), ["path_only", "provided", "provided"]);
  assert.equal(composed.inventory.entries.filter(entry => f.outputs.some(output => output.path === entry.path)).length, 3);
  for (const output of f.outputs) assertOutput(composed, output, output === f.outputs[0] ? "path_only" : "provided");
});

test("one-token declared capacity releases every resident while returning an honest over-estimate request", async () => {
  const f = fixture([[{ target: CONTRACT, text: savedRange(CONTRACT) }, { target: CODE, text: savedRange(CODE) }]]);
  const composed = await f.compose("paths", { declaredLimit: { modelId: "synthetic-one-token", inputTokens: 1 } });
  for (const output of f.outputs) assertOutput(composed, output, "path_only");
  assert.equal(composed.limitWalk?.stillOver, true);
  assert.equal(composed.limitWalk?.estimatedTokens, estimateTokens(composed.text));
  assert.deepEqual(new Set(composed.limitWalk?.steps), new Set(f.outputs.map(output => `tool:${output.path}`)));
  assert.equal(composed.toolsWithdrawn, false);
  assert.deepEqual(composed.missing, []);
  assert.ok(composed.text.includes("Materials not provided complete in this request"));
});

test("explicit real-rejection release gives path-only originals and a smaller request, with no new scientific minimum context", async () => {
  const f = fixture([[{ target: CODE, text: savedRange(CODE) }]]);
  const resident = await f.compose();
  assertOutput(resident, f.outputs[0], "provided");
  const released = await f.compose("paths", { plan: { purpose: "stage", releaseReadRetention: true } });
  assertOutput(released, f.outputs[0], "path_only");
  assert.ok(Buffer.byteLength(released.text) < Buffer.byteLength(resident.text));
  assert.ok(!released.text.includes(f.outputs[0].text));
});

test("no-reader wrap-up keeps complete L2 originals without pressure and truthfully releases them under a one-token limit", async () => {
  const f = fixture([[{ target: CODE, text: savedRange(CODE) }], [{ target: AUX, text: savedRange(AUX, 62_000) }]]);
  for (const shape of ["full", "reduced", "paths"] as const) {
    const composed = await f.compose(shape, { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
      declaredLimit: undefined });
    for (const path of [CONTRACT, CODE, OTHER_CODE, PROGRAM, RUN.receipt]) {
      const entry = entryOf(composed, path);
      assert.equal(entry.delivery, "provided");
      assert.ok(composed.text.includes(f.store.contents.get(path)!.toString("utf8")));
      assert.equal(entry.bytes, f.store.contents.get(path)!.length);
      assert.equal(entry.sha256, sha256(f.store.contents.get(path)!));
    }
    const pressured = await f.compose(shape, { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
      declaredLimit: { modelId: "synthetic-no-reader", inputTokens: 1 } });
    for (const path of [CONTRACT, CODE, OTHER_CODE, PROGRAM, RUN.receipt]) {
      const entry = entryOf(pressured, path);
      assert.equal(entry.delivery, "path_only");
      assert.equal(entry.bytes, f.store.contents.get(path)!.length);
      assert.equal(entry.sha256, sha256(f.store.contents.get(path)!));
      assert.ok(!pressured.text.includes(f.store.contents.get(path)!.toString("utf8")));
    }
    assert.equal(pressured.limitWalk?.stillOver, true, "an impossible estimate is recorded and never rejects composition");
    assert.ok(pressured.limitWalk?.steps.some(step => step.startsWith("level2:")));
    assert.ok(Buffer.byteLength(pressured.text) < Buffer.byteLength(composed.text));
  }
});

test("real-rejection proof checks both resident markers, original bytes/hash and each pool's quotas without writing", async () => {
  const f = fixture([[{ target: CODE, text: savedRange(CODE) }, { target: AUX, text: sized(2_000, "SHORT UNRELATED READ") }]]);
  const composed = await f.compose();
  const entries = f.outputs.map(output => entryOf(composed, output.path));
  assert.ok(entries[0].note?.startsWith(CORE_NOTE));
  assert.ok(entries[1].note?.startsWith(SHORT_NOTE));
  const reason = "the request was rejected for length", incompletion = { kind: "rejected_for_length" as const, callId: CALL, httpStatus: 413 };
  const before = f.store.snapshot();
  assert.equal(await readRetentionReleaseWouldShrink(f.store, composed.inventory.entries, reason, incompletion), true);
  assert.deepEqual(f.store.snapshot(), before);
  for (const changed of [Buffer.from(f.outputs[0].text.replace("120|", "121|")), Buffer.from(`${f.outputs[0].text}extra`)]) {
    f.store.put(f.outputs[0].path, changed);
    const current = f.store.snapshot();
    assert.equal(await readRetentionReleaseWouldShrink(f.store, composed.inventory.entries, reason, incompletion), false, "changed bytes or length cannot authorize a release resend");
    assert.deepEqual(f.store.snapshot(), current);
  }
  f.store.put(f.outputs[0].path, f.outputs[0].text);
  assert.equal(await readRetentionReleaseWouldShrink(f.store,
    [...composed.inventory.entries.filter(entry => entry.role !== "tool_output"), ...Array<InputEntry>(17).fill(entries[0])],
    reason, incompletion), false, "a forged excessive medium pool is rejected");
  assert.equal(f.store.writes, 0);
});

test("non-review stages do not receive the medium pool even for an identical L2 source identity", async () => {
  const f = fixture([[{ target: CODE, text: savedRange(CODE) }]], "manuscript_draft");
  const composed = await f.compose();
  assertOutput(composed, f.outputs[0], "path_only");
  assert.ok(!composed.inventory.entries.some(entry => entry.note?.startsWith(CORE_NOTE)));
});

test("declared capacity walks ordinary tool history before any core L2 body/code while retaining all release paths", async () => {
  const f = fixture([[{ target: CONTRACT, text: savedRange(CONTRACT) }, { target: CODE, text: savedRange(CODE) }],
    [{ target: AUX, text: savedRange(AUX, 62_000) }]]);
  const composed = await f.compose("full", { declaredLimit: { modelId: "synthetic-review-walk", inputTokens: 1 } });
  const steps = composed.limitWalk!.steps, ordinary = steps.indexOf(`tool:${f.outputs[2].path}`);
  assert.ok(ordinary >= 0);
  for (const path of [CONTRACT, CODE, PROGRAM, RUN.receipt]) {
    const core = steps.indexOf(`level2:${path}`);
    assert.ok(core > ordinary, `${path}: ordinary tool output releases before core L2`);
    assert.equal(entryOf(composed, path).delivery, "path_only");
  }
  for (const output of f.outputs) assertOutput(composed, output, "path_only");
  assert.equal(composed.limitWalk?.stillOver, true, "priority is not a permanent minimum or admission gate");
});

test("ordinary Final Report keeps the current manuscript, immediately prior review and current records together when they fit", async () => {
  const directory = stageDirectory("journal_fit_review"), review = `${directory}/body.md`;
  const manuscript = `${directory}/files/report.md`, summary = `calls/${CALL}/records-summary.md`;
  const reviewText = sized(12_000, "LATEST NEUTRAL REVIEW BODY");
  const manuscriptText = sized(28_000, "CURRENT NEUTRAL MANUSCRIPT");
  const summaryText = sized(16_000, "CURRENT LOCAL RECORDS WITH SYNTHETIC PDF STATUS");
  const f = fixture([[{ target: AUX, text: savedRange(AUX, 30_000) }]], "final_report", ["journal_fit_review"]);
  f.store.put(review, reviewText);
  f.store.put(manuscript, manuscriptText);
  f.store.put(summary, summaryText);
  const delivery = { bodyPath: review, deliveredAt: NOW, files: [manuscript], manuscriptFiles: [manuscript], callIds: [], stageCallIds: [],
    fileSha256: { [manuscript]: sha256(manuscriptText) } };
  f.store.put(`${directory}/delivery.json`, delivery);
  const compose = (inputTokens?: number) => f.compose("full", { materialOverrides: undefined, records: { summaryPath: summary },
    declaredLimit: inputTokens === undefined ? undefined : { modelId: "synthetic-final-handoff", inputTokens } });
  const original = await compose();
  assertOutput(original, f.outputs[0], "provided");
  const cap = estimateTokens(original.text) - 2_000;
  const handoff = [[manuscript, manuscriptText], [review, reviewText], [summary, summaryText]] as const;
  const fitting = await compose(cap);
  assert.equal(fitting.limitWalk?.stillOver, false);
  assert.deepEqual(fitting.limitWalk?.steps, [`tool:${f.outputs[0].path}`], "older tool material yields first");
  assertOutput(fitting, f.outputs[0], "path_only");
  for (const [path, body] of handoff) {
    assert.equal(entryOf(fitting, path).delivery, "provided", path);
    assert.equal(entryOf(fitting, path).sha256, sha256(body), path);
    assert.ok(fitting.text.includes(body), `${path}: full original body is actually present`);
  }
  assert.equal(fitting.toolsWithdrawn, original.toolsWithdrawn);
  assert.match(fitting.text, /"tool":\s*"read_file"/);

  const smaller = await compose(1);
  assert.equal(smaller.limitWalk?.stillOver, true, "handoff preference is not a permanent input floor");
  assert.ok(smaller.limitWalk!.steps.indexOf(`level2:${summary}`) < smaller.limitWalk!.steps.indexOf(`tool:${f.outputs[0].path}`),
    "the insufficient-capacity request uses the original ladder");
  for (const [path, body] of handoff) {
    assert.equal(entryOf(smaller, path).delivery, "path_only", path);
    assert.equal(entryOf(smaller, path).sha256, sha256(body), path);
    assert.ok(smaller.text.includes(path) && !smaller.text.includes(body), `${path}: absence is disclosed without inventing a body`);
  }

  f.store.put(`${directory}/delivery.json`, { ...delivery, manuscriptFiles: [] });
  const noManuscript = await compose(estimateTokens((await compose()).text) - 2_000);
  assert.equal(noManuscript.limitWalk?.stillOver, false);
  assert.ok(!noManuscript.inventory.entries.some(entry => entry.role === "manuscript_file"), "an ordinary review file is not the current manuscript");
  assert.equal(noManuscript.limitWalk?.steps[0], `level2:${summary}`, "no incomplete handoff overrides the original order");
});

test("96K ordinary review keeps a repeated report, 37-line CSV, state and contract range together before current find locators", async () => {
  const csvTarget = "working/arbitrary_rows.csv", stateTarget = "working/arbitrary_state.json";
  const report = sized(14_637, "ARBITRARY REPORT HEADER"), state = sized(1466, "ARBITRARY STATE HEADER");
  const csvHead = "item,group,status\n" + Array.from({ length: 35 }, (_unused, n) => `${n},arbitrary,unknown\n`).join("") + "last,arbitrary,";
  const csv = csvHead + "x".repeat(9297 - Buffer.byteLength(csvHead) - 1) + "\n";
  assert.equal(csv.trimEnd().split("\n").length, 37);
  const contract = savedRange(CONTRACT, 3000);
  const bodies = [{ target: RESULT, text: report }, { target: csvTarget, text: csv }, { target: stateTarget, text: state }];
  const locators = [{ target: CONTRACT, text: sized(1280, "ARBITRARY FIND LOCATOR A"), params: { path: CONTRACT, find: "unselected-marker-a" } },
    { target: BODY, text: sized(1056, "ARBITRARY FIND LOCATOR B"), params: { path: BODY, find: "unselected-marker-b" } },
    { target: OTHER_CODE, text: sized(5505, "ARBITRARY FIND LOCATOR C"), params: { path: OTHER_CODE, find: "unselected-marker-c" } }];
  const f = fixture([bodies, bodies, [{ target: RESULT, text: report }, { target: CONTRACT, text: contract }, ...locators]]);
  const run = JSON.parse((await f.store.readText(RUN.record))) as ProgramRunRecord;
  assert.ok(run.produced, "the synthetic execution has its original produced-file list");
  for (const [target, text] of [[csvTarget, csv], [stateTarget, state]]) {
    f.store.put(target, text);
    run.produced.push({ path: target, bytes: Buffer.byteLength(text), sha256: sha256(text), registered: true, change: "created" });
    f.store.put("run/files.jsonl", await f.store.readText("run/files.jsonl") + JSON.stringify({ schemaVersion: 1, event: "registered",
      fileId: target, path: target, origin: "program_output", requestedBy: "model", originalName: target, mediaType: "text/plain",
      bytes: Buffer.byteLength(text), sha256: sha256(text), at: NOW, execution: { recordPath: RUN.record } }) + "\n");
  }
  f.store.put(RUN.record, run);
  const fitting = await f.compose();
  const selected = [f.outputs[4], f.outputs[5], f.outputs[6], f.outputs[7]];
  for (const output of [...selected, ...f.outputs.slice(-3)]) assertOutput(fitting, output, "provided");
  assert.equal(fitting.text.split(report).length - 1, 1, "same original report body is not repeated across reads");
  // Fill the existing immutable note, without a model, to put this request just over 96K.
  const extraTokens = 96_000 - estimateTokens(fitting.text) + 1000;
  assert.ok(extraTokens > 0);
  const note = sized(extraTokens * 3, "IMMUTABLE NEUTRAL CONTEXT");
  f.store.put(RESEARCH_NOTE_PATH, note);
  for (const shape of ["paths", "full"] as const) {
    const composed = await f.compose(shape, { declaredLimit: { modelId: "synthetic-core-active-evidence", inputTokens: 96_000 } });
    assert.ok(composed.limitWalk!.steps.length > 0);
    assert.equal(composed.limitWalk?.stillOver, false);
    assert.equal(composed.limitWalk?.estimatedTokens, estimateTokens(composed.text));
    for (const output of selected) assert.match(assertOutput(composed, output, "provided").note ?? "", /^bounded core review read result:/);
    assert.ok(f.outputs.slice(-3).some(output => entryOf(composed, output.path).delivery === "path_only"), "find bodies can yield at real pressure");
    assert.ok(composed.text.includes(note), "unique immutable context is unchanged");
    assert.equal(composed.text.split(report).length - 1, 1);
    assert.match(composed.text, /not included in this request/);
  }
  for (const override of [{ declaredLimit: { modelId: "synthetic-impossible", inputTokens: 1 } },
    { plan: { purpose: "stage" as const, releaseReadRetention: true as const } }]) {
    const released = await f.compose("paths", override);
    for (const output of f.outputs) assertOutput(released, output, "path_only");
    if ("declaredLimit" in override) assert.equal(released.limitWalk?.stillOver, true);
  }
});

async function mixedMetadataFixture(t: TestContext, withForeignReceipt = false) {
  const { root } = await newTask(t, { researchNote: FIXTURE }), store = new FileRunStore(root);
  const stageId = "computation_review", report = "working/arbitrary_report.json", csv = "working/arbitrary_rows.csv", stateFile = "working/arbitrary_state.json";
  const source = (count: number, bytes: number, dense = false) => {
    const lines = Array.from({ length: count }, (_unused, n) => `${n},${dense ? "0,1,2,3,4,5,6,7,8,9,".repeat(11) : "neutral unknown row"}\n`);
    let text = lines.join("");
    assert.ok(Buffer.byteLength(text) <= bytes);
    text = text.slice(0, -1) + "x".repeat(bytes - Buffer.byteLength(text)) + "\n";
    return text;
  };
  const originals = new Map([[report, source(282, 13_000)], [csv, source(37, 8909, true)], [stateFile, source(38, 1200)]]);
  await store.writeText(PROGRAM, `# ${FIXTURE}; fixture metadata, never executed\n`);
  await store.writeText(CONTRACT, `${FIXTURE}\nneutral-marker contract header\nOriginal criteria remain unknown until assessed.\n`);
  await store.writeText(BODY, `${FIXTURE}\nneutral-marker handoff header\n`);
  await store.writeJson(`${stageDirectory("research_target_contract")}/delivery.json`, { bodyPath: CONTRACT, files: [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  await store.writeJson(`${stageDirectory("program_execution")}/delivery.json`, { bodyPath: BODY, files: [], manuscriptFiles: [], callIds: [EXEC_CALL], stageCallIds: [EXEC_CALL] });
  const navigation = new Map(Array.from({ length: 333 }, (_unused, n) => [`working/catalogue/item_${String(n).padStart(4, "0")}.json`, `{"neutral":${n}}\n`]));
  for (const [file, text] of originals) await store.writeText(file, text);
  await store.writeText(RUN.stdout, ""); await store.writeText(RUN.stderr, "");
  await store.writeText(RUN.receipt, `${FIXTURE}\nNo real interpreter was invoked.\n`);
  const operation = { callId: EXEC_CALL, opId: EXEC_ID, stageId: "program_execution" as const, tool: "python" as const };
  const run: ProgramRunRecord = { schemaVersion: 1, execId: EXEC_ID, requestedBy: "model", operation,
    entrypoint: PROGRAM, entrypointSha256: sha256(await store.readBytes(PROGRAM)), args: [], registeredAt: NOW, launchedAt: NOW, endedAt: NOW,
    status: "completed", exitCode: 0, exitSignal: null, stdout: { path: RUN.stdout, bytes: 0 }, stderr: { path: RUN.stderr, bytes: 0 }, receipt: RUN.receipt,
    produced: [...originals, ...navigation].map(([file, text]) => ({ path: file, bytes: Buffer.byteLength(text), sha256: sha256(text), registered: true, change: "created" })) };
  await store.writeJson(RUN.record, run);
  const foreignCall = "call-00000000-0000-4000-8000-0000000000cc", foreignExec = `${foreignCall}-op-01`, foreign = executionPaths(foreignExec);
  if (withForeignReceipt) {
    await store.writeText(foreign.receipt, `${FIXTURE}\nUntrusted auxiliary producer receipt, not this task's execution proof.\n`);
    await store.writeText(foreign.stdout, ""); await store.writeText(foreign.stderr, "");
    await store.writeJson(foreign.record, { ...run, execId: foreignExec, produced: [], receipt: foreign.receipt,
      operation: { ...operation, callId: "call-00000000-0000-4000-8000-0000000000dd", opId: foreignExec },
      stdout: { path: foreign.stdout, bytes: 0 }, stderr: { path: foreign.stderr, bytes: 0 } });
  }
  await registerFiles(store, [...originals, ...navigation].map(([file, text]) => ({ path: file, origin: "program_output" as const, requestedBy: "model" as const,
    bytes: Buffer.from(text), operation, execution: { recordPath: RUN.record } })), NOW);
  const reader = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("offline fixture") }), rounds: string[] = [];
  const reads: { path: string; target: string; text: string; opPath: string }[] = [];
  const specs = [[{ path: report }, { path: csv }, { path: stateFile }], [{ path: report },
    { path: CONTRACT, find: "neutral-marker" }, { path: BODY, find: "neutral-marker" }], ...withForeignReceipt ? [[{ path: foreign.receipt }]] : []];
  for (const [index, params] of specs.entries()) {
    const callId = `call-00000000-0000-4000-8000-${String(index + 40).padStart(12, "0")}`, paths = toolRoundPaths(callId);
    rounds.push(callId); await store.writeText(paths.outside, `${FIXTURE} unique author round ${index}\n`);
    const entries = params.map((params, n) => ({ position: n + 1, tool: "read_file" as const, executable: true, params, problems: [], adjustments: [], defects: [] }));
    await store.writeJson(paths.round, { schemaVersion: 1, callId, stageId, segments: [callId], at: NOW, blockForms: ["json"], entries,
      outsidePath: paths.outside, offeredTools: ["read_file"], notes: [] });
    for (const entry of entries) {
      const opId = `${callId}-op-${String(entry.position).padStart(2, "0")}`, result = await reader.execute({ opId, callId, stageId,
        position: entry.position, tool: "read_file", params: entry.params, taskRoot: root, signal: new AbortController().signal });
      assert.equal(result.outcome, "completed"); assert.equal(typeof result.output, "string");
      const path = toolOutputPath(callId, entry.position), text = result.output!;
      await store.writeText(path, text);
      await store.writeJson(paths.op(entry.position), { schemaVersion: 1, opId, callId, stageId, position: entry.position, tool: "read_file", params: entry.params,
        status: "result_saved", history: [], result: { ...result, outputPath: path, outputBytes: Buffer.byteLength(text), outputSha256: sha256(text) } });
      reads.push({ path, target: entry.params.path, text, opPath: paths.op(entry.position) });
    }
  }
  const state: RunState = { ...initialRunState(NOW), requestShape: "paths", position: { stageId, delivered: ["research_target_contract", "program_execution"] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: rounds.length, roundCap: 5,
    answerSoFar: [], continuation: null, toolRounds: rounds, materialOverrides: { [stageId]: { level2: [{ stage: "research_target_contract", parts: ["body"] },
      { stage: "program_execution", parts: ["body"] }], level3: [] } } };
  // SourceTools above creates canonical on-disk reading/operation records for the actual
  // read targets. Unrequested neutral catalogue files need no physical disk round trips:
  // install their exact synthetic bytes and registrations in the existing memory store.
  // Every compose and the copy of original reading records remain fenced.
  await store.writeText(RESEARCH_NOTE_PATH, "");
  const diskBefore = await snapshotTree(root), memory = new MemoryStore();
  const copy = async (relative = ""): Promise<void> => {
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink(), "the fresh synthetic fixture has no links");
      const file = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await copy(file);
      else memory.put(file, await readFile(path.join(root, file)));
    }
  };
  await copy();
  for (const [file, text] of navigation) memory.put(file, text);
  assert.deepEqual(snapshotChanges(diskBefore, await snapshotTree(root)), [], "copying the canonical SourceTools fixture changes no original bytes");
  const compose = async (overrides: Partial<RequestContext> = {}, shape: RequestShape = "paths") => {
    const before = memory.snapshot(), result = await composeRequest(memory, { ...state, requestShape: shape }, CALL, "synthetic-mixed-review", { ...context, ...overrides });
    assert.deepEqual(memory.snapshot(), before, "composition cannot alter fixtures, registrations, reading rows or source bytes");
    assert.equal(memory.writes, 0);
    return result;
  };
  // Keep a real pressure case in which directory savings can cover all three bodies.
  // A larger immutable note is allowed to force any body out; focus is not a minimum.
  const empty = await compose(), desired = 98_000;
  const fill = desired - estimateTokens(empty.text);
  assert.ok(fill > 0, "neutral context leaves room for existing metadata and bounded bodies");
  memory.put(RESEARCH_NOTE_PATH, "x".repeat(fill * 3));
  const unbounded = await compose();
  assert.ok(Math.abs(estimateTokens(unbounded.text) - desired) <= 1, "neutral declared-pressure reproducer is approximately98000 tokens");
  return { root, store: memory, report, csv, stateFile, reads, rounds, context, compose, unbounded, navigation, foreign, foreignExec };
}

test("ordinary local mixed review reuses existing inventory focus to keep dense CSV/report/state at96000 tokens", async t => {
  const f = await mixedMetadataFixture(t), composed = await f.compose({ declaredLimit: { modelId: "synthetic-mixed-review", inputTokens: 96_000 } });
  assert.equal(composed.limitWalk?.stillOver, false);
  for (const read of [f.reads[1], f.reads[2], f.reads[3]]) {
    const entry = entryOf(composed, read.path);
    assert.equal(entry.delivery, "provided", "dense CSV and complementary originals stay together before unrequested metadata descriptions");
    assert.equal(entry.bytes, Buffer.byteLength(read.text)); assert.equal(entry.sha256, sha256(read.text)); assert.ok(composed.text.includes(read.text));
  }
  assert.equal(composed.text.split(f.reads[3].text).length - 1, 1, "identical report body is supplied once with all operation identities preserved");
  const focused = composed.inventory.entries.filter(entry => entry.note?.startsWith("Mechanical directory descriptor, not individually described in this request;"));
  assert.ok(focused.length > 0);
  for (const entry of focused) {
    assert.equal(entry.delivery, "path_only"); assert.equal(entry.level, 3);
    assert.ok(composed.text.includes(entry.path), "each full task-relative path remains usable");
    const original = entryOf(f.unbounded, entry.path);
    assert.equal(entry.sha256, original.sha256, "directory focus preserves the existing pin, including an honestly unknown hash");
    assert.equal(entry.bytes, original.bytes);
  }
  assert.ok(composed.text.includes(`calls/${CALL}/inputs.json`));
  assert.ok(composed.text.includes("No self-entry or inventory SHA is claimed."));
  assert.ok(!f.unbounded.inventory.entries.some(entry => entry.note?.startsWith("Mechanical directory descriptor, not individually described in this request;")), "fitting requests keep their existing view");
  for (const override of [{ declaredLimit: { modelId: "synthetic-impossible-focus", inputTokens: 1 } },
    { plan: { purpose: "stage" as const, releaseReadRetention: true as const } }]) {
    const released = await f.compose(override);
    for (const read of f.reads) assert.equal(entryOf(released, read.path).delivery, "path_only");
    if ("declaredLimit" in override) assert.equal(released.limitWalk?.stillOver, true, "focus is not a protected minimum");
  }
});

test("ordinary local mixed focus does not promote a foreign or changed auxiliary SHORT receipt into execution/source evidence", async t => {
  const f = await mixedMetadataFixture(t, true), auxiliary = f.reads.at(-1)!;
  const rowText = await f.store.readText("run/reading.jsonl"), rows = rowText.trim().split("\n").map(text => JSON.parse(text));
  for (const variant of ["foreign-producer", "changed-reading-row"] as const) {
    if (variant === "changed-reading-row") {
      const changed = rows.map(row => row.path === f.foreign.receipt ? { ...row, sha256: "0".repeat(64) } : row);
      f.store.put("run/reading.jsonl", changed.map(row => JSON.stringify(row)).join("\n") + "\n");
    }
    const composed = await f.compose({ declaredLimit: { modelId: "synthetic-mixed-review-negative", inputTokens: 96_000 } });
    assert.ok(composed.inventory.entries.some(entry => entry.note?.startsWith("Mechanical directory descriptor,")), "a separate valid local anchor really activates focus");
    const entry = entryOf(composed, auxiliary.path);
    assert.equal(entry.bytes, Buffer.byteLength(auxiliary.text)); assert.equal(entry.sha256, sha256(auxiliary.text));
    assert.ok(!entry.note?.startsWith(CORE_NOTE), "saved untrusted history is never promoted to core execution evidence");
    assert.ok(!entry.note?.startsWith("identical saved read body provided at "));
    assert.ok(!composed.inventory.entries.some(entry => entry.execution === f.foreignExec), "foreign producer does not acquire local execution ownership");
    const identity = (entry: InputEntry | undefined) => entry && { role: entry.role, path: entry.path, level: entry.level,
      execution: entry.execution, bytes: entry.bytes, sha256: entry.sha256 };
    assert.deepEqual(identity(composed.inventory.entries.find(entry => entry.path === f.foreign.receipt)),
      identity(f.unbounded.inventory.entries.find(entry => entry.path === f.foreign.receipt)),
      "focus cannot invent or upgrade the pre-existing source identity; a raw navigation entry alone is not execution or reading proof");
  }
});
