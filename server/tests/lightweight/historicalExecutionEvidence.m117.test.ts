// SYNTHETIC / NOT RESEARCH: metadata/material projection and isolated task storage only.
// No network, model provider, Python process, Native invocation or live task is used.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { executionPaths, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { collectHistoricalEvidence, historicalEvidenceOf, HISTORICAL_EXECUTION_LIMITS, readHistoricalEvidenceFile, reconcileHistoricalEvidence, type HistoricalExecutionEvidence } from "../../src/lightweight/historicalExecutionEvidence.js";
import { createLinkedRun, planLinkedRun } from "../../src/lightweight/linkedRun.js";
import { INHERITANCE_RECORD_PATH, type InheritanceRecord, type InheritedRegisteredFile } from "../../src/lightweight/linkedRunRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, InheritedReadOnlyError, StorageIoError } from "../../src/lightweight/store.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { readJson, snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const NOW = "2026-10-14T10:00:00.000Z", LATER = "2026-10-14T11:00:00.000Z";
const ORIGIN = "lw-00000000-0000-4000-8000-000000000001";
const CALL = "call-00000000-0000-4000-8000-000000000001";
const FIXTURE = "SYNTHETIC HISTORICAL EVIDENCE - NOT RESEARCH";

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  readonly reads: string[] = [];
  readonly listings: string[] = [];
  constructor() { super("F:/synthetic-historical-evidence-store-never-created"); }
  put(relative: string, value: string | Buffer | object) { this.contents.set(relative, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`)); }
  override async readBytes(relative: string) {
    normalize(relative); this.reads.push(relative);
    const value = this.contents.get(relative);
    if (!value) throw new StorageIoError("read", relative, Object.assign(new Error("synthetic absence"), { code: "ENOENT" }));
    return Buffer.from(value);
  }
  override async readText(relative: string) { return (await this.readBytes(relative)).toString("utf8"); }
  override async fileSize(relative: string) {
    normalize(relative);
    const value = this.contents.get(relative);
    if (!value) throw new StorageIoError("read", relative, Object.assign(new Error("synthetic absence"), { code: "ENOENT" }));
    return value.length;
  }
  override async exists(relative: string) { normalize(relative); return this.contents.has(relative); }
  override async list(relative: string) { this.listings.push(relative); return [...new Set([...this.contents.keys()].filter(key => key.startsWith(`${relative}/`)).map(key => key.slice(relative.length + 1).split("/")[0]))].sort(); }
  override async writeText(): Promise<void> { throw new Error("in-memory projection must not write"); }
  override async writeJson(): Promise<void> { throw new Error("in-memory projection must not write"); }
}
function normalize(relative: string) { assert.ok(!relative.includes("..") && !relative.includes(":") && !relative.startsWith("/"), "no external path reads"); }
function fixture(options: { requestedBy?: "model" | "user"; status?: string; endedAt?: string | null } = {}) {
  const store = new MemoryStore(), execId = `${CALL}-op-01`, paths = executionPaths(execId), source = `${paths.source}/working/main.py`;
  const sourceBytes = Buffer.from(`print(${JSON.stringify(FIXTURE)})\n`);
  const record: ProgramRunRecord = { schemaVersion: 1, execId, requestedBy: options.requestedBy ?? "model", operation: { opId: execId, callId: CALL, stageId: "program_execution" },
    entrypoint: "working/main.py", args: [], status: options.status ?? "completed", registeredAt: NOW, launchedAt: NOW, endedAt: options.endedAt === undefined ? NOW : options.endedAt,
    exitCode: 0, exitSignal: null, stdout: { path: paths.stdout, bytes: 0 }, stderr: { path: paths.stderr, bytes: 0 },
    entrypointSha256: sha256(sourceBytes), entrypointCopy: { path: source, sha256: sha256(sourceBytes) }, receipt: paths.receipt, produced: [] };
  store.put(`calls/${CALL}/ops/01.json`, { schemaVersion: 1, opId: execId, callId: CALL, stageId: "program_execution", position: 1, tool: "python" });
  store.put(paths.record, record); store.put(paths.receipt, `${FIXTURE}\nOriginal receipt; no scientific validation.\n`); store.put(source, sourceBytes);
  const registered: InheritedRegisteredFile = { fileId: "synthetic-file", path: "inherited/working/result.json", originPath: "working/result.json", registeredInTask: ORIGIN,
    origin: "program_output", requestedBy: options.requestedBy ?? "model", originalName: "result.json", mediaType: "application/json", bytes: 2, sha256: sha256("{}"),
    addedAt: NOW, status: "in_use", unusedAt: null, execution: { recordPath: paths.record } };
  const collect = (extra: { registeredFiles?: InheritedRegisteredFile[]; reservedBytes?: number; cutoff?: string | null } = {}) => collectHistoricalEvidence(store,
    { originTaskId: ORIGIN, deliveryCalls: new Map(options.requestedBy === "user" ? [] : [[CALL, "program_execution" as const]]), ownStages: new Set(["program_execution"]),
      registeredFiles: extra.registeredFiles ?? [], cutoff: extra.cutoff === undefined ? LATER : extra.cutoff, reservedBytes: extra.reservedBytes });
  return { store, record, execId, paths, source, sourceBytes, registered, collect };
}

test("M117 exact original record/receipt/source are projected without walking executions, reading working code or writing", async () => {
  const f = fixture(), before = [...f.store.contents].map(([p, b]) => [p, sha256(b)]);
  f.store.put("working/main.py", "CURRENT CODE MUST NOT SUBSTITUTE\n");
  const result = await f.collect();
  assert.equal(result.copies.length, 3);
  for (const copy of result.copies) assert.equal(copy.expected.sha256, sha256(f.store.contents.get(copy.originPath)!));
  assert.equal(result.evidence.runs[0].originTaskId, ORIGIN);
  assert.equal(result.evidence.runs[0].requestedBy, "model");
  assert.ok(!f.store.listings.includes("run/executions") && !f.store.reads.includes("working/main.py"));
  assert.deepEqual([...f.store.contents].filter(([p]) => p !== "working/main.py").map(([p, b]) => [p, sha256(b)]), before);
  assert.ok(result.copies.every(file => file.target.startsWith(`inherited/auditable-history/${ORIGIN}/${f.execId}/`)));
});

test("M117 a before-cutoff registered user output carries user provenance, not a fabricated author execution", async () => {
  const f = fixture({ requestedBy: "user" }), result = await f.collect({ registeredFiles: [f.registered] });
  assert.equal(result.evidence.runs.length, 1);
  assert.equal(result.evidence.runs[0].requestedBy, "user");
  assert.equal(f.store.listings.length, 0);
});

test("M117 records after the boundary and a model record outside delivered call IDs are not imported", async () => {
  const f = fixture({ endedAt: LATER });
  const result = await f.collect({ cutoff: NOW });
  assert.equal(result.copies.length, 0); assert.equal(result.evidence.runs.length, 0);
  assert.match(result.evidence.notes.join("\n"), /before the boundary/);
  const other = fixture(); other.record.operation.callId = "call-00000000-0000-4000-8000-000000000099"; other.store.put(other.paths.record, other.record);
  assert.equal((await other.collect()).copies.length, 0);
});

test("M117 an operation-derived execution cannot be relabelled as another delivered call of the same stage", async () => {
  const f = fixture(), otherCall = "call-00000000-0000-4000-8000-000000000002";
  f.record.operation.callId = otherCall; f.store.put(f.paths.record, f.record);
  const result = await collectHistoricalEvidence(f.store, { originTaskId: ORIGIN, deliveryCalls: new Map([[CALL, "program_execution"], [otherCall, "program_execution"]]),
    ownStages: new Set(["program_execution"]), registeredFiles: [], cutoff: LATER });
  assert.equal(result.copies.length, 0); assert.equal(result.evidence.runs.length, 0);
  assert.match(result.evidence.notes.join("\n"), /does not establish an execution/);
});

test("M117 a registered model output fallback cannot authenticate a mismatched execution/call prefix", async () => {
  const f = fixture(), otherCall = "call-00000000-0000-4000-8000-000000000002";
  f.store.contents.delete(`calls/${CALL}/ops/01.json`); f.record.operation.callId = otherCall; f.store.put(f.paths.record, f.record);
  const result = await collectHistoricalEvidence(f.store, { originTaskId: ORIGIN, deliveryCalls: new Map([[otherCall, "program_execution"]]),
    ownStages: new Set(["program_execution"]), registeredFiles: [f.registered], cutoff: LATER });
  assert.equal(result.copies.length, 0); assert.equal(result.evidence.runs.length, 0);
});

test("M117 unknown/nonterminal execution status remains unknown/nonterminal; a missing receipt is not invented", async () => {
  const f = fixture({ status: "outcome_unknown", endedAt: null }); f.store.contents.delete(f.paths.receipt);
  const { evidence, copies } = await f.collect();
  assert.equal(evidence.runs[0].status, "outcome_unknown"); assert.equal(evidence.runs[0].endedAt, null);
  assert.equal(evidence.runs[0].files.find(file => file.role === "receipt")?.available, false);
  assert.ok(!copies.some(file => file.originPath === f.paths.receipt));
});

test("M117 unsafe snapshot pointers are not read, and old records do not use current code as a source substitute", async () => {
  const f = fixture(); f.record.entrypointCopy = { path: "../../private/key", sha256: "a".repeat(64) }; f.store.put(f.paths.record, f.record);
  let result = await f.collect(); assert.equal(result.copies.length, 2); assert.match(result.evidence.notes.join("\n"), /no usable retained entrypoint/);
  delete f.record.entrypointCopy; f.store.put(f.paths.record, f.record); result = await f.collect();
  assert.equal(result.copies.length, 2); assert.ok(!f.store.reads.includes("working/main.py"));
});

test("M117 a corrupt retained source or disagreeing source SHA fields is disclosed, never authenticated", async () => {
  const f = fixture(); f.store.put(f.source, "CORRUPTED HISTORICAL SOURCE\n");
  let result = await f.collect(); assert.equal(result.evidence.runs[0].files.find(file => file.role === "source")?.available, false);
  assert.match(result.evidence.runs[0].files.find(file => file.role === "source")!.reason!, /does not match/);
  f.store.put(f.source, f.sourceBytes); f.record.entrypointSha256 = "b".repeat(64); f.store.put(f.paths.record, f.record);
  result = await f.collect(); assert.match(result.evidence.runs[0].files.find(file => file.role === "source")!.reason!, /fields disagree/);
});

test("M117 whole-file and aggregate export allowances never truncate or deny a linked workflow", async () => {
  const f = fixture(); const long = Buffer.alloc(HISTORICAL_EXECUTION_LIMITS.sourceBytes + 1, 120);
  f.record.entrypointSha256 = sha256(long); f.record.entrypointCopy!.sha256 = sha256(long); f.store.put(f.paths.record, f.record); f.store.put(f.source, long);
  let result = await f.collect(); assert.equal(result.evidence.runs[0].files.find(file => file.role === "source")?.available, false);
  assert.ok(!f.store.reads.includes(f.source)); assert.match(result.evidence.runs[0].files.find(file => file.role === "source")!.reason!, /not truncated/);
  result = await f.collect({ reservedBytes: HISTORICAL_EXECUTION_LIMITS.totalBytes });
  assert.equal(result.copies.length, 0); assert.equal(result.evidence.runs.length, 1);
});

test("M117 old optional-field absence stays absent; malformed catalogues do not grant path access or infer executions", async () => {
  assert.deepEqual(historicalEvidenceOf({}), { evidence: null, problem: null });
  const f = fixture(), { evidence } = await f.collect();
  assert.equal(historicalEvidenceOf({ historicalExecutionEvidence: evidence }).problem, null);
  const bad = JSON.parse(JSON.stringify(evidence)) as HistoricalExecutionEvidence; bad.runs[0].files[0].path = "inherited/../../secret";
  assert.match(historicalEvidenceOf({ historicalExecutionEvidence: bad }).problem!, /unusable/);
  assert.equal(historicalEvidenceOf({ historicalExecutionEvidence: null }).evidence, null);
});

test("M117 an invalid source task identity does not create an unsafe evidence namespace or inspect source records", async () => {
  const f = fixture(), result = await collectHistoricalEvidence(f.store, { originTaskId: "../../outside", deliveryCalls: new Map([[CALL, "program_execution"]]),
    ownStages: new Set(["program_execution"]), registeredFiles: [], cutoff: LATER });
  assert.equal(result.copies.length, 0); assert.equal(result.evidence.runs.length, 0);
  assert.match(result.evidence.notes[0], /canonical lightweight task identity/);
  assert.deepEqual(f.store.reads, []); assert.deepEqual(f.store.listings, []);
});

test("M117 actual creation SHA is retained, changed/missing copies are explicit and the preview is not mutated", async () => {
  const f = fixture(), { evidence } = await f.collect(), before = JSON.stringify(evidence);
  const files = evidence.runs[0].files;
  const result = reconcileHistoricalEvidence(evidence, [{ path: files[0].path, bytes: files[0].bytes!, sha256: "c".repeat(64) }]);
  assert.equal(JSON.stringify(evidence), before);
  assert.equal(result.runs[0].files[0].sha256, "c".repeat(64)); assert.match(result.runs[0].files[0].reason!, /changed after preview/);
  assert.equal(result.runs[0].status, null); assert.equal(result.runs[0].launchedAt, null); assert.equal(result.runs[0].endedAt, null);
  assert.match(result.notes.join("\n"), /preview status and times are not the actual exported record/);
  assert.equal(result.runs[0].files[1].available, false);
});

test("M117 an unavailable creation record cannot carry the preview's completed status forward", async () => {
  const f = fixture(), { evidence } = await f.collect();
  const result = reconcileHistoricalEvidence(evidence, []);
  assert.equal(result.runs[0].status, null); assert.equal(result.runs[0].launchedAt, null); assert.equal(result.runs[0].endedAt, null);
  assert.ok(result.runs[0].files.every(file => file.available === false));
});

test("M117 reading a saved optional copy checks its export SHA and never changes it", async () => {
  const f = fixture(), { evidence, copies } = await f.collect();
  for (const copy of copies) f.store.put(copy.target, f.store.contents.get(copy.originPath)!);
  const file = evidence.runs[0].files.find(file => file.role === "source")!;
  assert.deepEqual((await readHistoricalEvidenceFile(f.store, file)).bytes, f.sourceBytes);
  f.store.put(file.path, "CORRUPTED COPY\n");
  const read = await readHistoricalEvidenceFile(f.store, file);
  assert.equal(read.bytes, null); assert.match(read.reason!, /export SHA/);
});

test("M117 changed-after-preview source remains actual historical bytes, not authenticated as execution source", async () => {
  const f = fixture(), { evidence } = await f.collect(), original = evidence.runs[0].files.find(file => file.role === "source")!;
  const changed = Buffer.from("CHANGED AFTER PREVIEW\n"); f.store.put(original.path, changed);
  const reconciled = reconcileHistoricalEvidence(evidence, [{ path: original.path, bytes: changed.length, sha256: sha256(changed) }]);
  const actual = reconciled.runs[0].files.find(file => file.role === "source")!;
  assert.equal(actual.available, true, "actual retained copy exists; this does not authenticate source equivalence");
  assert.equal(actual.sha256, sha256(changed)); assert.equal(actual.recordedSha256, sha256(f.sourceBytes));
  assert.match(actual.reason!, /changed after preview/);
  const read = await readHistoricalEvidenceFile(f.store, actual);
  assert.equal(read.bytes, null); assert.match(read.reason!, /original execution/);
});

async function composition(store: MemoryStore, options: { historical?: HistoricalExecutionEvidence | null; own?: ProgramRunRecord } = {}) {
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\n`); store.put("run/files.jsonl", "");
  const inherited = options.own ? [] : LIGHTWEIGHT_STAGES.slice(0, 19).map(stage => stage.id);
  const stage = "program_execution", dir = stageDirectory(stage), prefix = options.own ? "" : "inherited/";
  store.put(`${prefix}${dir}/body.md`, `${FIXTURE}\n`);
  store.put(`${prefix}${dir}/delivery.json`, { bodyPath: `${dir}/body.md`, files: [], callIds: [CALL], stageCallIds: [CALL] });
  if (!options.own) {
    for (const stageId of inherited.filter(stageId => stageId !== stage)) {
      const directory = stageDirectory(stageId);
      store.put(`inherited/${directory}/body.md`, `${FIXTURE}\nEarlier synthetic delivery.\n`);
      store.put(`inherited/${directory}/delivery.json`, { bodyPath: `${directory}/body.md`, files: [], callIds: [], stageCallIds: [] });
    }
    store.put("inherited/INHERITANCE.md", `${FIXTURE}\nImmutable synthetic inherited directory.\n`);
    store.put(INHERITANCE_RECORD_PATH, { schemaVersion: 1, kind: "autophysicist-lightweight-inheritance", origin: { taskId: ORIGIN },
      boundary: { stageId: stage, stageNumber: 19, label: "Program Execution" },
      inheritedStages: inherited.map((stageId, index) => ({ stageId, stageNumber: index + 1, deliveredInTask: ORIGIN, paths: { delivery: `inherited/${stageDirectory(stageId)}/delivery.json` } })),
      ...(options.historical === null ? {} : { historicalExecutionEvidence: options.historical }) });
  }
  const state = { ...initialRunState(NOW), position: { stageId: "computation_review" as const, delivered: options.own ? [stage as StageId] : [], inherited } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
    answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: { computation_review: { level2: [{ stage, parts: ["body", "programs"] }], level3: [] } } };
  return composeRequest(store, state, "call-00000000-0000-4000-8000-000000000077", "synthetic-history-review", context);
}

test("M117 review receives actual historical receipt/source while own execution identity/count stays absent", async () => {
  const f = fixture(), { evidence, copies } = await f.collect();
  for (const copy of copies) f.store.put(copy.target, f.store.contents.get(copy.originPath)!);
  const request = await composition(f.store, { historical: evidence });
  for (const role of ["receipt", "source"] as const) {
    const file = evidence.runs[0].files.find(file => file.role === role)!;
    const entry = request.inventory.entries.find(entry => entry.path === file.path)!;
    assert.equal(entry.delivery, "provided"); assert.equal(entry.execution, undefined);
    assert.ok(request.text.includes(f.store.contents.get(file.path)!.toString("utf8")));
  }
  assert.equal(request.inventory.entries.find(entry => entry.path === evidence.runs[0].files[0].path)?.delivery, "path_only");
  assert.match(request.text, /not executed by this linked run/);
  assert.equal(f.store.contents.has(`run/executions/${f.execId}/record.json`), true, "the source fixture already held a record; projection does not create one");
});

test("M117 old linked requests retain their prior honest historical note and do not infer new evidence", async () => {
  const f = fixture(), request = await composition(f.store, { historical: null });
  assert.match(request.text, /execution records are not inherited/);
  assert.ok(!request.inventory.entries.some(entry => entry.path.startsWith("inherited/auditable-history/")));
});

test("M117 corrupted own retained output/source copies do not masquerade as original execution bytes", async () => {
  const f = fixture();
  const output = "working/result.json", retained = `${f.paths.outputs}/${output}`, expected = Buffer.from("ORIGINAL RESULT\n");
  f.record.produced = [{ path: output, bytes: expected.length, sha256: sha256(expected), registered: true, change: "created", keptAt: retained }];
  f.store.put(f.paths.record, f.record); f.store.put("working/main.py", "CURRENT SOURCE\n"); f.store.put(f.source, "BAD SNAPSHOT\n");
  f.store.put(output, "LATER RESULT\n"); f.store.put(retained, "BAD RETAINED OUTPUT\n"); f.store.put(f.paths.stdout, ""); f.store.put(f.paths.stderr, "");
  const request = await composition(f.store, { own: f.record });
  assert.equal(request.inventory.entries.find(entry => entry.path === f.source)?.delivery, "path_only");
  assert.equal(request.inventory.entries.find(entry => entry.path === retained)?.delivery, "path_only");
  assert.ok(!request.text.includes("BAD SNAPSHOT\n") && !request.text.includes("BAD RETAINED OUTPUT\n"));
  assert.match(request.text, /not authenticated as this run's original bytes/);
});

test("M117 verified own retained output/source copies keep their original bytes and recorded identity", async () => {
  const f = fixture(), output = "working/result.json", retained = `${f.paths.outputs}/${output}`, expected = Buffer.from("ORIGINAL RESULT\n");
  f.record.produced = [{ path: output, bytes: expected.length, sha256: sha256(expected), registered: true, change: "created", keptAt: retained }];
  f.store.put(f.paths.record, f.record); f.store.put("working/main.py", "CURRENT SOURCE\n"); f.store.put(output, "LATER RESULT\n"); f.store.put(retained, expected);
  f.store.put(f.paths.stdout, ""); f.store.put(f.paths.stderr, "");
  const request = await composition(f.store, { own: f.record });
  for (const p of [f.source, retained]) {
    const entry = request.inventory.entries.find(entry => entry.path === p)!;
    assert.equal(entry.delivery, "provided"); assert.equal(entry.execution, f.execId);
  }
});

test("M117 real linked storage keeps proof bytes read-only across a chain, with zero new calls and unchanged origins", async t => {
  const tasksRoot = await tempDirectory(t), root = await LightweightEngine.createTask(tasksRoot, { userGoal: { focusOrExclusions: FIXTURE } });
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary("program_execution");
  for (let n = 0; n < 25; n++) {
    const position = (await engine.getState()).position;
    assert.ok(position, "the synthetic engine has a readable position");
    if (position.delivered.includes("program_execution")) break;
    await engine.advance();
  }
  const store = new FileRunStore(root), delivery = await readJson<{ stageCallIds: string[] }>(root, `${stageDirectory("program_execution")}/delivery.json`), callId = delivery.stageCallIds[0];
  const f = fixture(), execId = `${callId}-op-01`, paths = executionPaths(execId), source = `${paths.source}/working/main.py`;
  const record = { ...f.record, execId, operation: { opId: execId, callId, stageId: "program_execution" }, entrypointCopy: { path: source, sha256: sha256(f.sourceBytes) }, receipt: paths.receipt };
  await store.writeJson(`calls/${callId}/ops/01.json`, { schemaVersion: 1, opId: execId, callId, stageId: "program_execution", position: 1, tool: "python" });
  await store.writeJson(paths.record, record); await store.writeText(paths.receipt, `${FIXTURE}\n`); await store.writeText(source, f.sourceBytes);
  const before = await snapshotTree(root);
  const planned = await planLinkedRun(root, { boundaryStageId: "program_execution" }, { now: LATER, tasksRoot }); assert.ok("plan" in planned);
  assert.equal(planned.plan.historicalExecutionEvidence?.runs.length, 1);
  const first = await createLinkedRun(root, { boundaryStageId: "program_execution" }, { tasksRoot, clock: () => new Date(LATER) }); assert.ok(!("problems" in first));
  const firstRoot = path.join(tasksRoot, first.taskId), firstStore = new FileRunStore(firstRoot);
  assert.equal((await firstStore.readJson<{ position: { delivered: string[] } }>("run/state.json")).position.delivered.length, 0);
  assert.deepEqual(await firstStore.list("calls"), []); assert.equal(await firstStore.exists(paths.record), false);
  const proof = first.record.historicalExecutionEvidence!.runs[0].files.find(file => file.role === "source")!;
  assert.deepEqual(await firstStore.readBytes(proof.path), f.sourceBytes);
  await assert.rejects(firstStore.writeText(proof.path, "REWRITE"), InheritedReadOnlyError);
  const firstBefore = await snapshotTree(firstRoot);
  const second = await createLinkedRun(firstRoot, { boundaryStageId: "program_execution" }, { tasksRoot, clock: () => new Date(LATER) }); assert.ok(!("problems" in second));
  assert.equal(second.record.historicalExecutionEvidence!.runs[0].originTaskId, path.basename(root));
  assert.equal(second.record.historicalExecutionEvidence!.runs[0].files.find(file => file.role === "source")!.path, proof.path);
  assert.deepEqual(await new FileRunStore(path.join(tasksRoot, second.taskId)).readBytes(proof.path), f.sourceBytes);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
  assert.deepEqual(snapshotChanges(firstBefore, await snapshotTree(firstRoot)), []);
  assert.equal((await new FileRunStore(firstRoot).readJson<InheritanceRecord>(INHERITANCE_RECORD_PATH)).files, first.record.files);
});
