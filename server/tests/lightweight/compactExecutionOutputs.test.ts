// SYNTHETIC / NOT RESEARCH. In-memory request composition only: no provider, tools, interpreter, service or task writes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { executionPaths, outputCopyPath, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { COMPACT_OUTPUT_RESIDENCY, fileTypeOf, parseStageMaterials, renderItem, sha256, stageMaterialSpec, type MaterialItem } from "../../src/lightweight/materials.js";
import { composeRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, normalizeTaskPath, StorageIoError } from "../../src/lightweight/store.js";
import type { RequestShape } from "../../src/lightweight/types.js";

const NOW = "2026-10-11T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-0000000000aa";
const FIXTURE = "SYNTHETIC COMPACT OUTPUTS FIXTURE - NOT RESEARCH";

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  readonly reads: string[] = [];
  registryUnreadable = false;
  writes = 0;
  constructor() { super("F:/synthetic-compact-execution-output-store-never-created"); }
  put(relative: string, value: string | Buffer | object): void {
    this.contents.set(relative, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`));
  }
  override async readBytes(relative: string): Promise<Buffer> {
    this.reads.push(relative);
    if (relative === "run/files.jsonl" && this.registryUnreadable)
      throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic registry failure"), { code: "EACCES" }));
    const bytes = this.contents.get(relative);
    if (!bytes) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async readText(relative: string): Promise<string> { return (await this.readBytes(relative)).toString("utf8"); }
  override async exists(relative: string): Promise<boolean> { return this.contents.has(relative); }
  override async fileSize(relative: string): Promise<number> {
    const bytes = this.contents.get(relative);
    if (!bytes) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
    return bytes.length;
  }
  override async list(relative: string): Promise<string[]> {
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(`${relative}/`)).map(key => key.slice(relative.length + 1).split("/")[0]))].sort();
  }
  private cannotWrite(): never { this.writes++; throw new Error("Request composition must not write"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
  snapshot(): [string, string][] { return [...this.contents].map(([relative, bytes]) => [relative, sha256(bytes)]); }
}

function fixture() {
  const store = new MemoryStore();
  const stageId = "manuscript_draft" as const, origin = "program_execution" as const;
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\nNo scientific judgment is supplied by the application.\n`);
  const calls: string[] = [];
  const registry: object[] = [];
  let sequence = 0;
  const addRun = (files: Record<string, string | Buffer>, options: { status?: string; launched?: boolean; stage?: StageId; registered?: boolean } = {}) => {
    sequence++;
    const callId = `call-00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`, execId = `${callId}-op-01`;
    calls.push(callId);
    const paths = executionPaths(execId);
    const run: ProgramRunRecord = {
      schemaVersion: 1, execId, requestedBy: "model", operation: { opId: execId, callId, stageId: options.stage ?? origin },
      entrypoint: "working/test.py", args: ["synthetic argument"], status: options.status ?? "completed", registeredAt: `${NOW.slice(0, 17)}${String(sequence).padStart(2, "0")}.000Z`,
      launchedAt: options.launched === false ? null : NOW, endedAt: NOW, exitCode: options.status === "failed" ? 1 : 0, exitSignal: null,
      stdout: { path: paths.stdout, bytes: 0 }, stderr: { path: paths.stderr, bytes: 0 }, produced: [],
    };
    store.put("working/test.py", "SOURCE MUST NOT BE INLINED BY OUTPUTS\n");
    store.put(paths.stdout, "STDOUT MUST NOT BE INLINED BY OUTPUTS\n");
    store.put(paths.stderr, "STDERR MUST NOT BE INLINED BY OUTPUTS\n");
    for (const [relative, value] of Object.entries(files)) {
      const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
      const keptAt = outputCopyPath(execId, relative);
      store.put(relative, bytes);
      store.put(keptAt, bytes);
      run.produced!.push({ path: relative, bytes: bytes.length, sha256: sha256(bytes), registered: options.registered !== false, change: "created", keptAt });
      if (options.registered !== false) registry.push({ schemaVersion: 1, event: "registered", fileId: `file-${sequence}-${relative}`,
        path: relative, origin: "program_output", requestedBy: "model", originalName: relative, mediaType: "application/octet-stream",
        bytes: bytes.length, sha256: sha256(bytes), at: run.registeredAt, execution: { recordPath: paths.record } });
    }
    store.put(paths.record, run);
    return run;
  };
  const compose = async (shape: RequestShape = "full", part: "outputs" | "programs" | null = "outputs",
    options: { origins?: StageId[]; level2?: object[]; level3?: object[]; files?: Partial<Record<StageId, string[]>>; tolerateMissingInputs?: boolean } = {}) => {
    const origins = options.origins ?? [origin];
    for (const source of origins) {
      const directory = stageDirectory(source);
      store.put(`${directory}/body.md`, `${FIXTURE}\nUpstream delivery.\n`);
      store.put(`${directory}/delivery.json`, { bodyPath: `${directory}/body.md`, files: options.files?.[source] ?? [], manuscriptFiles: [], callIds: [], stageCallIds: calls });
    }
    store.put("run/files.jsonl", `${registry.map(value => JSON.stringify(value)).join("\n")}\n`);
    const state = { ...initialRunState(NOW), position: { stageId, delivered: origins }, requestShape: shape };
    const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
      answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: { [stageId]: { level2: options.level2 ?? [],
        level3: options.level3 ?? (part ? origins.map(source => ({ stage: source, parts: [part] })) : []) } } };
    const before = store.snapshot();
    try {
      return await composeRequest(store, state, CALL, "synthetic-compact-outputs", context, { tolerateMissingInputs: options.tolerateMissingInputs === true });
    } finally {
      assert.deepEqual(store.snapshot(), before, "composition changes no scientific or call bytes, including on failure");
      assert.equal(store.writes, 0);
    }
  };
  const markUnused = (relative: string) => {
    const registered = [...registry].reverse().find(value => (value as { path?: string; event?: string }).path === relative && (value as { event?: string }).event === "registered") as { fileId: string };
    registry.push({ schemaVersion: 1, event: "unused", fileId: registered.fileId, path: relative, requestedBy: "user", at: NOW });
  };
  return { store, addRun, compose, markUnused };
}

function entryOf(composed: Awaited<ReturnType<typeof composeRequest>>, relative: string): InputEntry {
  const entries = composed.inventory.entries.filter(entry => entry.path === relative);
  assert.equal(entries.length, 1, `${relative}: exactly one inventory entry`);
  return entries[0];
}

test("outputs is an optional internal material part; old definitions and the existing programs rendering remain unchanged", () => {
  const problems: string[] = [];
  const parsed = parseStageMaterials("manuscript_draft", { level3: [{ stage: "program_execution", parts: ["outputs"] }] }, problems);
  assert.deepEqual(problems, []);
  assert.deepEqual(parsed.level3[0].parts, ["outputs"]);
  const old = stageMaterialSpec("manuscript_draft", undefined, { manuscript_draft: { level2: [], level3: [{ stage: "program_execution", parts: ["body"] }] } });
  assert.deepEqual(old.level3[0].parts, ["body"], "no implicit output material is added to an old definition");
  const bytes = Buffer.from(`{"raw":"${"x".repeat(10_000)}"}\n`), relative = "working/a.json";
  const item: MaterialItem = { key: relative, level: 3, role: "program_file", label: FIXTURE, file: { path: relative, bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf(relative, bytes) },
    provide: "full", shrinkTo: null, listed: false };
  assert.equal(renderItem(item, "full", null).delivery, "partial", "programs data still uses the original marked line excerpts");
  assert.equal(renderItem({ ...item, compactOutput: true }, "full", null).delivery, "provided", "only the new outputs presentation uses whole compact original bytes");
});

test("a compact registered output goes verbatim with actual bytes/SHA/run provenance, including failed runs; no scientific JSON parsing, code or log replay", async () => {
  const f = fixture();
  const raw = `THIS IS NOT VALID JSON\n${"x".repeat(4_000)}CENTRAL_RAW_SENTINEL${"y".repeat(4_000)}\n`;
  const run = f.addRun({ "working/arbitrary_name.json": raw }, { status: "failed" });
  const result = await f.compose();
  assert.ok(result.text.includes(raw), "no scientific field, minified-line or JSON-validity gate");
  assert.deepEqual(entryOf(result, "working/arbitrary_name.json"), { role: "program_file", path: "working/arbitrary_name.json", bytes: Buffer.byteLength(raw),
    sha256: sha256(raw), level: 3, fileType: "data", execution: run.execId, delivery: "provided" });
  assert.match(result.text, /execution provenance alone does not establish scientific support/);
  for (const sentinel of ["SOURCE MUST", "STDOUT MUST", "STDERR MUST"]) assert.ok(!result.text.includes(sentinel));
  const reduced = await f.compose("reduced");
  assert.equal(entryOf(reduced, "working/arbitrary_name.json").delivery, "path_only", "the ordinary L3 shrink remains available");
  assert.ok(!reduced.text.includes("CENTRAL_RAW_SENTINEL"));
});

test("large, binary and aggregate-excess outputs remain by explicit path without blocking request composition or reading giant arrays", async () => {
  const f = fixture(), one = COMPACT_OUTPUT_RESIDENCY.itemBytes;
  const files: Record<string, string | Buffer> = {};
  // Distinct equal-length payloads exercise aggregate residency, not same-byte aliasing.
  for (let n = 0; n < 5; n++) files[`working/small-${n}.json`] = `${n}${"x".repeat(one - 1)}`;
  files["working/large.json"] = "z".repeat(one + 1);
  files["working/array.npz"] = Buffer.alloc(20, 7);
  f.addRun(files);
  const result = await f.compose();
  const provided = result.inventory.entries.filter(entry => entry.role === "program_file" && entry.delivery === "provided");
  assert.equal(provided.length, 4);
  assert.equal(provided.reduce((n, entry) => n + (entry.bytes ?? 0), 0), COMPACT_OUTPUT_RESIDENCY.totalBytes);
  for (const relative of ["working/small-4.json", "working/large.json", "working/array.npz"]) {
    const entry = entryOf(result, relative);
    assert.equal(entry.delivery, "path_only");
    assert.equal(entry.sha256, null, "unread original bytes are not claimed to have been verified");
    assert.ok(result.text.includes(relative));
    assert.ok(!f.store.reads.includes(relative), `${relative}: presentation policy does not read unused or large bytes`);
  }
  assert.match(result.text, /aggregate presentation allowance/);
  assert.match(result.text, /per-file presentation allowance/);
  assert.match(result.text, /binary file: original bytes not inlined/);
});

test("only delivered-stage registered outputs of processes that started are offered, not unregistered files or other-stage/not-started records", async () => {
  const f = fixture();
  f.addRun({ "working/good.json": "GOOD\n" });
  f.addRun({ "working/not-started.json": "NOT_STARTED_SENTINEL\n" }, { launched: false });
  f.addRun({ "working/unregistered.json": "UNREGISTERED_SENTINEL\n" }, { registered: false });
  f.addRun({ "working/other-stage.json": "OTHER_STAGE_SENTINEL\n" }, { stage: "derivation_execution" });
  const result = await f.compose();
  assert.equal(entryOf(result, "working/good.json").delivery, "provided");
  for (const relative of ["working/not-started.json", "working/other-stage.json"]) assert.equal(entryOf(result, relative).delivery, "path_only");
  for (const sentinel of ["NOT_STARTED_SENTINEL", "UNREGISTERED_SENTINEL", "OTHER_STAGE_SENTINEL"]) assert.ok(!result.text.includes(sentinel));
});

test("a retained historical output cannot masquerade as the current working result; replaced bytes and changed same-size files use the exact verified copy", async () => {
  const f = fixture();
  const old = f.addRun({ "working/shared.json": "OLD_RAW_RESULT\n" });
  const latest = f.addRun({ "working/shared.json": "NEW_RAW_RESULT\n" });
  const current = await f.compose();
  assert.equal(entryOf(current, "working/shared.json").execution, latest.execId);
  const oldPath = outputCopyPath(old.execId, "working/shared.json");
  assert.equal(entryOf(current, oldPath).delivery, "provided");
  assert.match(current.text, /retained historical copy, not the current working file/);
  assert.ok(current.text.includes("OLD_RAW_RESULT") && current.text.includes("NEW_RAW_RESULT"));
  f.store.put("working/shared.json", "BAD_RAW_RESULT\n"); // same byte length, not this execution's bytes
  const changed = await f.compose();
  assert.equal(entryOf(changed, outputCopyPath(latest.execId, "working/shared.json")).delivery, "provided");
  assert.equal(entryOf(changed, "working/shared.json").delivery, "path_only");
  assert.ok(!changed.text.includes("BAD_RAW_RESULT"));
  assert.match(changed.text, /no longer matches the bytes this run registered/);
});

test("a corrupt or missing retained copy is honestly path-only and never supplied as an executed result; unchanged repeated outputs are not duplicated", async () => {
  const f = fixture(), raw = "SHARED_RAW_RESULT\n";
  const old = f.addRun({ "working/shared.json": raw });
  const latest = f.addRun({ "working/shared.json": raw });
  const combined = await f.compose();
  assert.equal(combined.inventory.entries.filter(entry => entry.role === "program_file" && entry.delivery === "provided").length, 1);
  assert.ok(combined.text.includes(old.execId) && combined.text.includes(latest.execId), "both execution provenances remain named");
  f.store.put("working/shared.json", "CORRUPT_RAW_RESULT");
  f.store.put(outputCopyPath(latest.execId, "working/shared.json"), "CORRUPT_RAW_RESULT");
  f.store.contents.delete(outputCopyPath(old.execId, "working/shared.json"));
  const broken = await f.compose();
  assert.equal(broken.inventory.entries.filter(entry => entry.role === "program_file" && entry.delivery === "provided").length, 0);
  assert.ok(!broken.text.includes("CORRUPT_RAW_RESULT"));
  assert.match(broken.text, /retained copy (?:is absent|no longer matches)/);
  assert.match(broken.text, /file bytes are not provided or verified in this request/);
});

test("an old material definition with no outputs keeps every registered result by path", async () => {
  const f = fixture();
  f.addRun({ "working/result.json": "ORIGINAL_RESULT_SENTINEL\n" });
  const result = await f.compose("full", null);
  assert.equal(entryOf(result, "working/result.json").delivery, "path_only");
  assert.ok(!result.text.includes("ORIGINAL_RESULT_SENTINEL"));
});

test("unused registrations with unchanged working bytes are never offered as current: only an explicitly historical copy may be inlined", async () => {
  for (const retained of [true, false]) {
    const f = fixture(), raw = "UNUSED_WORKING_RESULT_SENTINEL\n", relative = "working/unused.json";
    const run = f.addRun({ [relative]: raw });
    f.markUnused(relative);
    const copy = outputCopyPath(run.execId, relative);
    if (!retained) {
      delete run.produced![0].keptAt;
      f.store.put(executionPaths(run.execId).record, run);
    }
    const result = await f.compose();
    assert.ok(!result.text.includes("current registration is owned by this run"));
    if (retained) {
      assert.equal(entryOf(result, copy).delivery, "provided");
      assert.match(result.text, /retained historical copy, not the current working file/);
      assert.ok(result.text.includes(raw));
    } else {
      assert.equal(entryOf(result, relative).delivery, "path_only");
      assert.ok(!result.text.includes(raw));
      assert.match(result.text, /registration is no longer in use and no retained historical copy is recorded/);
    }
  }
});

test("an unreadable registry leaves ownership unknown, not unused; a retained exact copy may still be given as historical", async () => {
  for (const retained of [false, true]) {
    const f = fixture(), relative = "working/unknown.json", raw = "REGISTRY_UNKNOWN_RAW_SENTINEL\n";
    const run = f.addRun({ [relative]: raw });
    if (!retained) { delete run.produced![0].keptAt; f.store.put(executionPaths(run.execId).record, run); }
    f.store.registryUnreadable = true;
    const result = await f.compose("full", "outputs", { tolerateMissingInputs: true });
    assert.ok(!result.text.includes("registration is no longer in use") && !result.text.includes("current registration is owned by this run"));
    if (retained) {
      assert.equal(entryOf(result, outputCopyPath(run.execId, relative)).delivery, "provided");
      assert.match(result.text, /retained historical copy, not the current working file/);
    } else {
      assert.equal(entryOf(result, relative).delivery, "path_only");
      assert.match(result.text, /current registration use and ownership are unknown/);
      assert.ok(!result.text.includes(raw));
    }
  }
});

const malformedExecutionCases: [string, (record: Record<string, unknown>) => void][] = [
  ["produced object", record => { record.produced = {}; }],
  ["produced string", record => { record.produced = "bad"; }],
  ["produced null item", record => { record.produced = [null]; }],
  ...[true, false].flatMap(retained => [
    [`missing output path ${retained ? "with" : "without"} retained copy`, (record: Record<string, unknown>) => {
      const output = (record.produced as Record<string, unknown>[])[0];
      delete output.path;
      if (!retained) delete output.keptAt;
    }],
    [`numeric output path ${retained ? "with" : "without"} retained copy`, (record: Record<string, unknown>) => {
      const output = (record.produced as Record<string, unknown>[])[0];
      output.path = 42;
      if (!retained) delete output.keptAt;
    }],
  ] as [string, (record: Record<string, unknown>) => void][]),
  ["missing newest registration time", record => { delete record.registeredAt; }],
  ["numeric newest registration time", record => { record.registeredAt = 42; }],
];

for (const [description, corrupt] of malformedExecutionCases) {
  test(`a malformed execution record (${description}) fails as storage I/O, or is individually missing with the valid neighbor retained`, async () => {
    const f = fixture(), goodPath = "working/valid-neighbor.json", badPath = "working/malformed-record.json";
    const goodRaw = "VALID_NEIGHBOR_ORIGINAL_BYTES\n", badRaw = "MALFORMED_RECORD_BYTES_MUST_NOT_BE_SUPPLIED\n";
    const good = f.addRun({ [goodPath]: goodRaw });
    // The malformed candidate is the newest run, so its registration time is actually consumed by sorting.
    const candidate = f.addRun({ [badPath]: badRaw });
    const recordPath = executionPaths(candidate.execId).record;
    const malformed = JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>;
    corrupt(malformed);
    f.store.put(recordPath, malformed);

    await assert.rejects(f.compose(), error => {
      assert.ok(error instanceof StorageIoError, "record damage is a storage failure, not an unexpected TypeError");
      assert.equal(error.operation, "read");
      assert.equal(error.relativePath, recordPath, "the exact unusable record is named");
      return true;
    });

    const tolerant = await f.compose("full", "outputs", { tolerateMissingInputs: true });
    assert.equal(f.store.registryUnreadable, false, "record recovery is independent of registry-read failure");
    assert.deepEqual(tolerant.missing.map(item => item.path), [recordPath]);
    assert.match(tolerant.missing[0].detail, /execution record cannot be used/);
    const neighbor = entryOf(tolerant, goodPath);
    assert.equal(neighbor.delivery, "provided");
    assert.equal(neighbor.execution, good.execId);
    assert.equal(neighbor.sha256, sha256(goodRaw));
    assert.ok(tolerant.text.includes(goodRaw));
    assert.equal(entryOf(tolerant, badPath).delivery, "path_only", "the independent current registry still names the file by path");
    assert.ok(!tolerant.inventory.entries.some(entry => entry.execution === candidate.execId && (entry.delivery === "provided" || entry.delivery === "partial")));
    assert.ok(!tolerant.text.includes(badRaw), "no result bytes are inferred from the unusable record");
    assert.ok(!tolerant.text.includes("current registration use and ownership are unknown"), "a readable registry is not mislabeled unknown");
  });
}

test("legacy absent or null produced fields and unstarted launch fields remain readable without inventing output evidence", async () => {
  for (const absent of [true, false]) for (const field of ["produced", "launchedAt"] as const) {
    const f = fixture(), goodPath = "working/legacy-neighbor.json", legacyPath = "working/legacy-unknown.json";
    const goodRaw = "LEGACY_VALID_NEIGHBOR\n", legacyRaw = "LEGACY_UNKNOWN_OUTPUT_MUST_NOT_BE_SUPPLIED\n";
    f.addRun({ [goodPath]: goodRaw });
    const legacy = f.addRun({ [legacyPath]: legacyRaw });
    const record = JSON.parse(JSON.stringify(legacy)) as Record<string, unknown>;
    if (absent) delete record[field];
    else record[field] = null;
    f.store.put(executionPaths(legacy.execId).record, record);

    const result = await f.compose();
    assert.deepEqual(result.missing, []);
    assert.equal(entryOf(result, goodPath).delivery, "provided");
    assert.equal(entryOf(result, legacyPath).delivery, "path_only");
    assert.ok(result.text.includes(goodRaw) && !result.text.includes(legacyRaw));
  }
});

test("legacy omitted copies and reproduction fields, unknown metadata and non-ISO time strings do not add a scientific or exact-shape gate", async () => {
  const f = fixture(), relative = "working/legacy-original.json", raw = "ORIGINAL LEGACY OUTPUT IS NOT VALID JSON\n";
  const run = f.addRun({ [relative]: raw });
  const record = JSON.parse(JSON.stringify(run)) as Record<string, unknown>;
  const output = (record.produced as Record<string, unknown>[])[0];
  delete output.keptAt;
  for (const field of ["entrypointCopy", "entrypointSha256", "receipt", "workingDirectory", "command", "environment", "limits", "extensions"])
    delete record[field];
  record.registeredAt = "legacy registration sequence";
  record.launchedAt = "legacy launch notation";
  record.futureMetadata = { arbitrary: true };
  output.futureMetadata = "not a scientific field";
  f.store.put(executionPaths(run.execId).record, record);
  f.store.contents.delete(outputCopyPath(run.execId, relative));

  const result = await f.compose();
  assert.deepEqual(result.missing, []);
  const entry = entryOf(result, relative);
  assert.equal(entry.delivery, "provided");
  assert.equal(entry.execution, run.execId);
  assert.equal(entry.sha256, sha256(raw));
  assert.ok(result.text.includes(raw));
});

test("an actual run's unregistered unusual filename remains diagnostic metadata while its registered sibling is provided", async () => {
  const f = fixture(), relative = "working/registered-sibling.json", raw = "REGISTERED_SIBLING_ORIGINAL_BYTES\n";
  const diagnosticPath = "working/result?.txt", diagnosticRaw = "UNREGISTERED_UNSAFE_PATH_BYTES_MUST_NOT_BE_SUPPLIED\n";
  assert.throws(() => normalizeTaskPath(diagnosticPath), "the diagnostic name is outside the task store's access boundary");
  const run = f.addRun({ [relative]: raw });
  run.produced!.push({ path: diagnosticPath, bytes: Buffer.byteLength(diagnosticRaw), sha256: sha256(diagnosticRaw), registered: false,
    change: "created", note: "Original discovered filename could not be registered" });
  const recordPath = executionPaths(run.execId).record;
  f.store.put(recordPath, run);
  f.store.put(diagnosticPath, diagnosticRaw); // A mock-only sentinel: no filesystem entry is created.
  const originalRecord = Buffer.from(f.store.contents.get(recordPath)!);

  const result = await f.compose();
  assert.deepEqual(result.missing, []);
  const sibling = entryOf(result, relative);
  assert.equal(sibling.delivery, "provided");
  assert.equal(sibling.execution, run.execId);
  assert.equal(sibling.sha256, sha256(raw));
  assert.ok(result.text.includes(raw) && !result.text.includes(diagnosticRaw));
  assert.ok(!f.store.reads.includes(diagnosticPath), "an unregistered diagnostic path is never opened by outputs material composition");
  assert.ok(!result.inventory.entries.some(entry => entry.path === diagnosticPath));
  assert.deepEqual(f.store.contents.get(recordPath), originalRecord, "the original path and diagnostic metadata remain byte-for-byte intact");
});

test("never-started rejected entrypoints remain ignored without missing inputs or reading their bytes, while a valid neighbor is provided", async () => {
  for (const rejected of ["", "../outside-rejected.py", "working/rejected?.py"]) {
    const f = fixture(), relative = "working/started-neighbor.json", raw = "ACTUALLY_STARTED_NEIGHBOR_BYTES\n";
    const rejectedRaw = "REJECTED_ENTRYPOINT_SOURCE_MUST_NOT_BE_SUPPLIED\n";
    assert.throws(() => normalizeTaskPath(rejected));
    const neighbor = f.addRun({ [relative]: raw });
    const neverStarted = f.addRun({}, { launched: false, status: "not_started" });
    neverStarted.entrypoint = rejected;
    neverStarted.notes = ["Entrypoint rejected before any process started"];
    const recordPath = executionPaths(neverStarted.execId).record;
    f.store.put(recordPath, neverStarted);
    f.store.put(rejected, rejectedRaw); // Mock-only bytes make an accidental read observable.
    const originalRecord = Buffer.from(f.store.contents.get(recordPath)!);

    const result = await f.compose();
    assert.deepEqual(result.missing, []);
    const entry = entryOf(result, relative);
    assert.equal(entry.delivery, "provided");
    assert.equal(entry.execution, neighbor.execId);
    assert.ok(result.text.includes(raw) && !result.text.includes(rejectedRaw));
    assert.ok(!f.store.reads.includes(rejected), "rejected source bytes are not inputs to the material helper");
    assert.ok(!result.inventory.entries.some(item => item.execution === neverStarted.execId));
    assert.deepEqual(f.store.contents.get(recordPath), originalRecord, "a rejected entrypoint retains its original execution diagnostic");
  }
});

test("an earlier-stage output path reference without a retained copy is upgraded in its first position only by current matching output bytes", async () => {
  const f = fixture(), relative = "working/shared.json", oldRaw = "OLD_STAGE_RESULT\n", newRaw = "NEW_STAGE_RESULT\n";
  const old = f.addRun({ [relative]: oldRaw, "working/after-first.json": "AFTER_FIRST\n" });
  delete old.produced![0].keptAt;
  f.store.put(executionPaths(old.execId).record, old);
  f.store.contents.delete(outputCopyPath(old.execId, relative));
  const latest = f.addRun({ [relative]: newRaw }, { stage: "computation_review" });
  const result = await f.compose("full", "outputs", { origins: ["program_execution", "computation_review"] });
  const entry = entryOf(result, relative);
  assert.equal(entry.delivery, "provided");
  assert.equal(entry.execution, latest.execId);
  assert.equal(entry.sha256, sha256(newRaw));
  assert.equal(entry.bytes, Buffer.byteLength(newRaw));
  assert.ok(result.text.includes(newRaw) && !result.text.includes(oldRaw));
  for (const provenance of [old.execId, latest.execId, sha256(oldRaw), sha256(newRaw), executionPaths(old.execId).record])
    assert.ok(result.text.includes(provenance), `both old reference and current byte provenance remain: ${provenance}`);
  assert.match(result.text, /Earlier recorded path-only references/);
  assert.match(result.text, /they do not describe the bytes now supplied/);
  assert.ok(result.inventory.entries.findIndex(item => item.path === relative)
    < result.inventory.entries.findIndex(item => item.path === "working/after-first.json"), "the first source position is retained");
  const reduced = await f.compose("reduced", "outputs", { origins: ["program_execution", "computation_review"] });
  assert.equal(entryOf(reduced, relative).delivery, "path_only");
  assert.ok(!reduced.text.includes(newRaw), "upgraded outputs still use the ordinary L3 shrink ladder");
});

test("later-stage missing or corrupt current output cannot upgrade an old path reference without verified bytes", async () => {
  for (const kind of ["missing", "corrupt"] as const) {
    const f = fixture(), relative = "working/shared.json", oldRaw = "OLD_STAGE_RESULT\n", newRaw = "NEW_STAGE_RESULT\n";
    const old = f.addRun({ [relative]: oldRaw });
    delete old.produced![0].keptAt;
    f.store.put(executionPaths(old.execId).record, old);
    f.store.contents.delete(outputCopyPath(old.execId, relative));
    const latest = f.addRun({ [relative]: newRaw }, { stage: "computation_review" });
    delete latest.produced![0].keptAt;
    f.store.put(executionPaths(latest.execId).record, latest);
    f.store.contents.delete(outputCopyPath(latest.execId, relative));
    if (kind === "missing") f.store.contents.delete(relative);
    else f.store.put(relative, "BAD_STAGE_RESULT\n"); // same byte count, wrong SHA
    const result = await f.compose("full", "outputs", { origins: ["program_execution", "computation_review"] });
    assert.equal(entryOf(result, relative).delivery, "path_only");
    assert.equal(entryOf(result, relative).sha256, null);
    assert.equal(entryOf(result, relative).execution, old.execId, "the earlier reference remains, not a claimed later result");
    assert.ok(result.text.includes(old.execId) && result.text.includes(latest.execId));
    assert.ok(!result.text.includes(newRaw) && !result.text.includes("BAD_STAGE_RESULT"));
    assert.ok(!result.text.includes("original file bytes matched the recorded SHA256 before inclusion"));
    assert.match(result.text, /later recorded output reference \(its bytes are not provided or verified in this request\)/);
    assert.match(result.text, kind === "missing" ? /recorded file is absent/ : /no longer matches the bytes this run registered/);
  }
});

test("outputs never upgrade explicit path, programs, other-part or higher-priority L2 first occurrences", async () => {
  const relative = "working/shared.json", newRaw = `NEW_STAGE_RESULT_${"x".repeat(4_000)}\n`;
  for (const first of ["explicit_path", "programs", "files", "level2"] as const) {
    const f = fixture();
    // Existing programs will own this first path when its recorded bytes still match, and keep
    // their ordinary labelled line excerpt instead of adopting outputs' complete presentation.
    const old = f.addRun({ [relative]: first === "programs" ? newRaw : "OLD_STAGE_RESULT\n" });
    delete old.produced![0].keptAt;
    f.store.put(executionPaths(old.execId).record, old);
    f.store.contents.delete(outputCopyPath(old.execId, relative));
    const latest = f.addRun({ [relative]: newRaw }, { stage: "computation_review" });
    const firstSource = { stage: "program_execution", parts: [first === "programs" ? "programs" : first === "files" || first === "level2" ? "files" : "outputs"],
      ...(first === "explicit_path" || first === "files" ? { provide: "path" } : {}) };
    const result = await f.compose("full", "outputs", { origins: ["program_execution", "computation_review"],
      files: first === "files" || first === "level2" ? { program_execution: [relative] } : {},
      level2: first === "level2" ? [firstSource] : [],
      level3: [...(first === "level2" ? [] : [firstSource]), { stage: "computation_review", parts: ["outputs"] }] });
    const entry = entryOf(result, relative);
    assert.ok(!result.text.includes("current supplied bytes:"), `${first}: no special outputs upgrade`);
    if (first === "level2") {
      assert.equal(entry.level, 2);
      assert.equal(entry.execution, undefined);
      assert.equal(entry.sha256, sha256(newRaw));
    } else if (first === "programs") {
      assert.equal(entry.delivery, "partial", "programs retains its original marked line excerpt");
      assert.equal(entry.execution, old.execId);
      assert.ok(!result.text.includes(newRaw));
    } else {
      assert.equal(entry.delivery, "path_only", `${first}: explicit first-occurrence provision remains`);
      assert.equal(entry.sha256, null);
      assert.ok(!result.text.includes(newRaw));
    }
    if (first === "explicit_path") assert.equal(entry.execution, old.execId);
    assert.notEqual(entry.execution, latest.execId, `${first}: no transfer of inventory ownership`);
  }
});
