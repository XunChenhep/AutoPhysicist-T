// SYNTHETIC / NOT RESEARCH. Real producer registration, official inheritance,
// SourceTools reads and engine input consumption. FakePrograms supplies no interpreter.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { executionPaths, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { READING_RECORD_PATH, type ReadingRecord } from "../../src/lightweight/provenance.js";
import { composeRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readMeta, readText, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M270 FINAL EVIDENCE / NOT RESEARCH";
// Retain the strict shared mechanism's frame assumptions explicitly;20 defaults are lighter.
const STRICT_REVIEW_MATERIALS = { computation_review: {
  level2: [{ stage: "previous", parts: ["body", "files", "programs"] },
    { stage: "program_data_preparation", parts: ["body", "files", "programs"] },
    ...["programming_plan", "calculation_need_check", "data_contract", "derivation_review", "derivation_execution", "research_target_contract"].map(stage => ({ stage, parts: ["body"] }))],
  level3: [{ stage: "data_intake_validation", parts: ["body"] }],
} };
const FRAME_STAGES = ["research_target_contract", "data_contract", "derivation_execution", "programming_plan"] as const;
const reader = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Offline neutral fixture must not fetch") });
const body = (seed: string, label: string, count = 90) => `${FIXTURE} ${seed} ${label} BEGIN\n`
  + Array.from({ length: count }, (_unused, index) => `${label} ${seed} row ${index + 1}; original adverse condition remains unresolved; ${"x".repeat(100)}\n`).join("")
  + `${FIXTURE} ${seed} ${label} END\n`;

async function bundle(t: TestContext, seed: string, stage: "computation_review" | "evidence_synthesis" = "computation_review",
  options: { tamperStreamBeforeRead?: boolean; complementaryReads?: boolean; compactThousandLines?: boolean; partialCut?: number } = {}) {
  const boundary: StageId = stage === "computation_review" ? "program_execution" : "computation_review";
  const { root: originRoot, tasksRoot } = await newTask(t, { researchNote: `${FIXTURE}\n`, roundCap: 2 });
  const originStore = new FileRunStore(originRoot), producer = new FakePrograms();
  const modules = Array.from({ length: 4 }, (_unused, index) => `working/${seed}/module_${index}.py`);
  const oldResult = `working/${seed}/range_checks.csv`, oldLedger = `working/${seed}/ledger.json`, noise = `working/${seed}/auxiliary.log`;
  const originals = new Map<string, string>([
    ...modules.map((file, index) => [file, body(seed, `MODULE_${index}`, 72)] as const),
    [oldResult, body(seed, "OLDER_LARGE_REGISTERED_OUTPUT", 220)],
    [oldLedger, JSON.stringify({ fixture: FIXTURE, seed, performed: false, unresolved: true }) + "\n"],
    [noise, body(seed, "AUXILIARY_LOG", 1000)],
  ]);
  await originStore.writeText("working/neutral_producer.py", `# ${FIXTURE}; fake local process only\n`);
  producer.script = () => ({ exit: 0, stdout: body(seed, "PRODUCER_STDOUT", 3), stderr: body(seed, "PRODUCER_ADVERSE_STDERR", 3),
    files: Object.fromEntries([...originals].map(([file, value]) => [file.slice("working/".length), value])) });
  const upstream = new ScriptedProvider(request => {
    if (request.stageId === "program_execution" && !request.requestText.includes("## Tool rounds of this stage"))
      return { text: toolBlock([{ tool: "python", entrypoint: "working/neutral_producer.py" }]), finishReason: "stop" };
    const frame = FRAME_STAGES.includes(request.stageId as typeof FRAME_STAGES[number]);
    return { ...syntheticAnswer(request), text: body(seed, request.stageId, frame ? 90 : 2) };
  });
  const originEngine = await LightweightEngine.open(originRoot, { provider: upstream, tools: new CompositeTools([reader(), producer.tools()]) });
  await originEngine.setStopBoundary(boundary); await originEngine.setAuto(true);
  const originDone = await originEngine.runAuto(100);
  assert.deepEqual(originDone.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(producer.spawnCount, 1); assert.equal(producer.running.length, 0);
  const before = await snapshotTree(originRoot), modelId = `synthetic-m270-${seed}`;
  const linked = await createLinkedRun(originRoot, { boundaryStageId: boundary, modelId, roundCap: 3, requestLimit: 20, writingReserveRequests: 0,
    stopAfterStageId: stage }, { tasksRoot });
  assert.ok("taskId" in linked);
  const root = path.join(tasksRoot, linked.taskId), store = new FileRunStore(root), current = new FakePrograms();
  const frames = FRAME_STAGES.map(id => `inherited/${stageDirectory(id)}/body.md`), sourceTargets = modules.map(file => `inherited/${file}`);
  const oldTargets = [oldResult, oldLedger].map(file => `inherited/${file}`);
  const historical = linked.record.historicalExecutionEvidence!.runs.find(run => run.stageId === "program_execution")!;
  const historicalReceipt = historical.files.find(file => file.role === "receipt")!;
  assert.equal(historicalReceipt.available, true);
  const ownResult = `working/${seed}/review_result.json`, ownRunner = `working/${seed}/review_probe.py`;
  const ownResultBody = options.compactThousandLines ? Array.from({ length: 1000 }, (_unused, index) => `neutral,${index + 1},unperformed\n`).join("")
    : body(seed, "NEW_REGISTERED_REVIEW_RESULT", 210);
  const ownStdout = body(seed, "NEW_REVIEW_STDOUT", 105), ownStderr = body(seed, "NEW_ADVERSE_REVIEW_STDERR", 20), partialCut = options.partialCut ?? 100;
  current.script = () => ({ exit: 0, stdout: ownStdout, stderr: ownStderr, files: { [`${seed}/review_result.json`]: ownResultBody } });
  await store.writeText("run/current-research.md", `${FIXTURE} bounded level-one pressure\n${"q".repeat(330_000)}\n`);
  const session: { paths?: ReturnType<typeof executionPaths>; executionCall?: string } = {};
  const splitSourceCall = stage === "evidence_synthesis";
  const targets: string[] = [];
  const provider = new ScriptedProvider(async (request, number) => {
    assert.equal(request.stageId, stage);
    if (number === 1) {
      if (!splitSourceCall) { session.paths = executionPaths(`${request.callId}-op-02`); session.executionCall = request.callId; }
      return { text: toolBlock([{ tool: "write_file", path: ownRunner, content: `# ${FIXTURE}; fake probe entrypoint\n` },
        ...(splitSourceCall ? [] : [{ tool: "python", entrypoint: ownRunner }])]), finishReason: "stop" };
    }
    if (number === 2 && splitSourceCall) { session.paths = executionPaths(`${request.callId}-op-01`); session.executionCall = request.callId; }
    const ownPaths = session.paths; assert.ok(ownPaths);
    if (number === 2) {
      if (options.tamperStreamBeforeRead) {
        assert.equal(splitSourceCall, false);
        const original = await store.readBytes(ownPaths.stdout), changed = Buffer.from(original); changed[0] = changed[0] === 83 ? 84 : 83;
        assert.equal(changed.length, original.length); assert.notEqual(sha256(changed), sha256(original));
        await fs.writeFile(path.join(root, ownPaths.stdout), changed);
      }
      targets.push(...frames, ...sourceTargets, ...oldTargets, historicalReceipt.path, ownRunner, ownResult, ownPaths.stdout, ownPaths.stderr, ownPaths.receipt);
      return { text: toolBlock([...(splitSourceCall ? [{ tool: "python", entrypoint: ownRunner }] : []), ...targets.map(path => ({ tool: "read_file", path,
        ...(options.complementaryReads && path === ownResult ? { startLine: 1, endLine: partialCut } : {}) }))]), finishReason: "stop" };
    }
    if (number === 3) return { text: toolBlock([
      { tool: "read_file", path: ownResult, ...(options.complementaryReads ? { startLine: partialCut + 1, endLine: 0 } : { startLine: 100, endLine: 120 }) },
      { tool: "read_file", path: `inherited/${noise}` },
    ]), finishReason: "stop" };
    assert.equal(number, 4, "exactly three permitted tool rounds then one final request");
    return syntheticAnswer(request);
  });
  const engine = await restart(root, { provider, tools: new CompositeTools([reader(), current.tools()]), offeredTools: ["read_file", "write_file", "python"], materials: STRICT_REVIEW_MATERIALS,
    recordsSummary: async () => `${FIXTURE} current mechanical summary; no scientific finding\n`,
    modelLimits: { limits: new Map([[modelId, { modelId, inputTokens: 250_000 }]]), problems: [] } });
  const done = await engine.advance();
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.count, 4); assert.equal(current.spawnCount, 1); assert.equal(current.running.length, 0);
  const final = provider.requests.at(-1)!, meta = await readMeta(root, final.callId), inventory = await readJson<InputInventory>(root, callPaths(final.callId).inputs);
  assert.equal(meta.wrapUp, "rounds_exhausted"); assert.deepEqual(meta.offeredTools, []);
  assert.equal(inventory.limitWalk?.stillOver, false); assert.ok(inventory.limitWalk!.steps.length > 0);
  const reads = new Map<string, { op: ToolOpRecord; path: string; text: string }>();
  for (const [index, target] of targets.entries()) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[1]).op(index + 1 + Number(splitSourceCall)));
    assert.equal(op.result?.outcome, "completed"); assert.equal(op.params.path, target);
    const saved = op.result!.outputPath!, text = await readText(root, saved);
    assert.equal(op.result!.outputBytes, Buffer.byteLength(text)); assert.equal(op.result!.outputSha256, sha256(text));
    reads.set(target, { op, path: saved, text });
  }
  const rangeOp = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[2]).op(1));
  const rangeText = await readText(root, rangeOp.result!.outputPath!);
  if (options.complementaryReads) {
    assert.equal(reads.get(ownResult)!.op.params.startLine, 1); assert.equal(reads.get(ownResult)!.op.params.endLine, partialCut);
    assert.equal(rangeOp.params.startLine, partialCut + 1); assert.equal(rangeOp.params.endLine, 0);
  } else assert.ok(rangeText.length < reads.get(ownResult)!.text.length);
  const ownPaths = session.paths; assert.ok(ownPaths);
  const ownRecord = await readJson<ProgramRunRecord>(root, ownPaths.record);
  assert.equal(ownRecord.status, "completed"); assert.equal(ownRecord.operation.stageId, stage);
  assert.equal(ownRecord.operation.callId, session.executionCall); assert.equal(ownRecord.exitCode, 0);
  assert.equal(ownRecord.produced!.find(file => file.path === ownResult)?.sha256, sha256(ownResultBody));
  await assertRequestRecords(root, provider.requests);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(originRoot)), [], "new linked review never alters the old producer task");
  const state = await store.readState();
  const context: RequestContext = { materialOverrides: STRICT_REVIEW_MATERIALS, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    roundsUsed: 3, roundCap: 3, toolRounds: provider.callIds.slice(0, 3), answerSoFar: [], continuation: null,
    records: { summaryPath: `calls/${final.callId}/records-summary.md` }, declaredLimit: { modelId, inputTokens: 250_000 } };
  const compose = (change: Partial<RequestContext> = {}) => composeRequest(store, { ...state, requestShape: "paths", position: { ...state.position, stageId: stage, delivered: [] } },
    final.callId, "synthetic-m270-consumer", { ...context, ...change });
  return { root, store, stage, final, inventory, reads, frames, sourceTargets, oldTargets, historicalReceipt, ownRunner, ownResult, ownPaths, ownRecord, rangeOp, rangeText, context, compose, provider, current, splitSourceCall };
}

function inputEntry(entries: readonly InputEntry[], target: string): InputEntry { const found = entries.filter(entry => entry.path === target); assert.equal(found.length, 1, target); return found[0]; }
function assertComplete(f: Awaited<ReturnType<typeof bundle>>, target: string) {
  const read = f.reads.get(target)!;
  const saved = inputEntry(f.inventory.entries, read.path), direct = f.inventory.entries.find(entry => entry.path === target);
  const savedFull = saved.delivery === "provided" && saved.sha256 === sha256(read.text) && f.final.requestText.includes(read.text);
  assert.ok(savedFull || direct?.delivery === "provided", `one final context must actually contain ${target}, rather than a union of prior contexts`);
  assert.equal(saved.bytes, Buffer.byteLength(read.text)); assert.equal(saved.sha256, sha256(read.text));
}

for (const [seed, stage] of [["amber_delta", "computation_review"], ["cobalt_sigma", "evidence_synthesis"]] as const)
  test(`M270 ${seed}: actual final ${stage} jointly consumes separate contract, sources, old/new output and authentic receipts`, async t => {
    const f = await bundle(t, seed, stage);
    // Evidence Synthesis has a different unchanged material specification: the other
    // contracts remain path-addressable rather than being promoted to its level two.
    const requiredFrames = stage === "computation_review" ? f.frames : f.frames.slice(0, 1);
    for (const target of [...requiredFrames, ...f.sourceTargets, ...f.oldTargets, f.historicalReceipt.path, f.ownRunner, f.ownResult, f.ownPaths.stdout, f.ownPaths.stderr, f.ownPaths.receipt]) assertComplete(f, target);
    assert.notEqual(f.frames[0], f.frames[1], "data and research contracts are distinct supplied documents");
    const own = [f.ownResult, f.ownPaths.stdout, f.ownPaths.stderr, f.ownPaths.receipt].map(target => f.reads.get(target)!);
    for (const read of own) assert.equal(inputEntry(f.inventory.entries, read.path).delivery, "provided");
    for (const target of [f.ownResult, f.ownPaths.stdout, f.ownPaths.stderr, f.ownPaths.receipt]) {
      const entry = inputEntry(f.inventory.entries, target); assert.equal(entry.level, 3); assert.equal(entry.execution, f.ownRecord.execId);
    }
    const ownRecord = await f.store.readText(f.ownPaths.record);
    assert.equal(JSON.parse(ownRecord).operation.callId, f.provider.callIds[Number(f.splitSourceCall)]);
    const writer = await readJson<ToolOpRecord>(f.root, toolRoundPaths(f.provider.callIds[0]).op(1));
    assert.equal(writer.tool, "write_file"); assert.equal(writer.params.path, f.ownRunner);
    assert.equal(sha256(String(writer.params.content)), f.ownRecord.entrypointSha256);
    if (f.splitSourceCall) assert.notEqual(writer.callId, f.ownRecord.operation.callId, "a legitimate separately written source need not be written in the execution call");
    assert.ok(f.final.requestText.includes("NEW_ADVERSE_REVIEW_STDERR"), "adverse output survives with the neutral success receipt");
    assert.equal(f.current.spawnCount, 1, "joint availability adds no verification execution");
    t.diagnostic(JSON.stringify({ seed, stage, finalEstimatedTokens: f.inventory.limitWalk!.estimatedTokens, declaredInputTokens: 250_000, requestCount: f.provider.count }));
  });

test("M270 current-review identity guards reject unknown, changed, foreign and unbound terminal proof without new requests", async t => {
  const f = await bundle(t, "identity_tau"), target = f.ownPaths.stdout, read = f.reads.get(target)!;
  const recordBytes = await f.store.readBytes(f.ownPaths.record), savedOpPath = read.path.replace(/\.output\.txt$/, ".json"), opBytes = await f.store.readBytes(savedOpPath);
  const pythonOpPath = toolRoundPaths(f.ownRecord.operation.callId!).op(2), pythonBytes = await f.store.readBytes(pythonOpPath);
  const originalPython = JSON.parse(pythonBytes.toString("utf8")) as ToolOpRecord;
  assert.ok(originalPython.result?.outputPath);
  const originalCombined = await f.store.readText(originalPython.result.outputPath), otherReturn = "working/unrelated-neutral-return.txt";
  assert.equal(await f.store.exists(otherReturn), false);
  const savedSource = await f.store.readBytes(target);
  const control = await f.compose();
  assert.equal(inputEntry(control.inventory.entries, read.path).delivery, "provided");
  for (const variant of ["foreign-record-call", "foreign-record-stage", "record-not-terminal", "record-wrong-stdout-length", "received-less-than-kept", "changed-current-stdout", "unknown-python-combo-pin", "changed-python-combo-pin", "noncanonical-python-return", "unknown-saved-output-pin", "changed-saved-output-pin"] as const)
    await t.test(variant, async () => {
      const record = JSON.parse(recordBytes.toString("utf8")) as ProgramRunRecord, op = JSON.parse(opBytes.toString("utf8")) as ToolOpRecord;
      const python = JSON.parse(pythonBytes.toString("utf8")) as ToolOpRecord;
      if (variant === "foreign-record-call") record.operation.callId = "call-00000000-0000-4000-8000-000000000099";
      if (variant === "foreign-record-stage") record.operation.stageId = "program_execution";
      if (variant === "record-not-terminal") { record.status = "running"; record.endedAt = null; record.exitCode = null; }
      if (variant === "record-wrong-stdout-length") { assert.ok(record.stdout?.bytes); record.stdout.bytes++; }
      if (variant === "received-less-than-kept") { assert.ok(record.stdout?.bytes); record.stdout.receivedBytes = record.stdout.bytes - 1; }
      if (variant === "unknown-saved-output-pin") { delete op.result!.outputBytes; delete op.result!.outputSha256; }
      if (variant === "changed-saved-output-pin") op.result!.outputSha256 = "0".repeat(64);
      if (variant === "unknown-python-combo-pin") { delete python.result!.outputBytes; delete python.result!.outputSha256; }
      if (variant === "changed-python-combo-pin") python.result!.outputSha256 = "0".repeat(64);
      if (variant === "noncanonical-python-return") { python.result!.outputPath = otherReturn; python.result!.output = originalCombined; }
      try {
        await fs.writeFile(path.join(f.root, f.ownPaths.record), JSON.stringify(record)); await fs.writeFile(path.join(f.root, savedOpPath), JSON.stringify(op));
        await fs.writeFile(path.join(f.root, pythonOpPath), JSON.stringify(python));
        if (variant === "noncanonical-python-return") await fs.writeFile(path.join(f.root, otherReturn), originalCombined);
        if (variant === "changed-current-stdout") await fs.writeFile(path.join(f.root, target), Buffer.concat([savedSource, Buffer.from("CHANGED AFTER ACTUAL READ\n")]));
        const changed = await f.compose(), item = inputEntry(changed.inventory.entries, read.path);
        assert.equal(item.bytes, Buffer.byteLength(read.text)); assert.equal(item.sha256, sha256(read.text));
        if (["foreign-record-call", "foreign-record-stage", "record-not-terminal", "record-wrong-stdout-length", "received-less-than-kept", "changed-current-stdout", "unknown-python-combo-pin", "changed-python-combo-pin", "noncanonical-python-return"].includes(variant)) {
          assert.ok(!changed.inventory.entries.some(entry => entry.path === target && entry.execution === f.ownRecord.execId),
            `${variant} cannot acquire a current-review execution identity from an unmatched or nonterminal record`);
        }
        if (variant === "unknown-saved-output-pin") assert.ok(changed.text.includes("saved output original identity unknown"));
        if (variant === "changed-saved-output-pin") assert.ok(changed.text.includes("saved output original identity changed"));
        assert.equal(f.provider.count, 4); assert.equal(f.current.spawnCount, 1);
      } finally {
        await fs.writeFile(path.join(f.root, f.ownPaths.record), recordBytes); await fs.writeFile(path.join(f.root, savedOpPath), opBytes);
        await fs.writeFile(path.join(f.root, pythonOpPath), pythonBytes);
        if (variant === "noncanonical-python-return") await fs.unlink(path.join(f.root, otherReturn));
        await fs.writeFile(path.join(f.root, target), savedSource);
      }
    });
});

test("M270 fresh complete read after equal-length stream replacement cannot establish the original execution stream", async t => {
  const f = await bundle(t, "stream_version_pi", "computation_review", { tamperStreamBeforeRead: true });
  const python = await readJson<ToolOpRecord>(f.root, toolRoundPaths(f.ownRecord.operation.callId!).op(2));
  assert.equal(python.tool, "python"); assert.ok(python.result?.outputPath);
  const originalCombined = await f.store.readText(python.result.outputPath);
  assert.equal(python.result.outputBytes, Buffer.byteLength(originalCombined)); assert.equal(python.result.outputSha256, sha256(originalCombined));
  const current = await f.store.readBytes(f.ownPaths.stdout), read = f.reads.get(f.ownPaths.stdout)!;
  assert.equal(current.length, f.ownRecord.stdout.bytes);
  assert.ok(read.text.includes(sha256(current).slice(0, 16)), "the real SourceTools read records the changed current version");
  assert.ok(!originalCombined.includes(current.toString("utf8")), "the pinned original Python return remains a different original stream");
  assert.ok(!f.inventory.entries.some(entry => entry.path === f.ownPaths.stdout && entry.execution === f.ownRecord.execId),
    "a new same-length current-file hash cannot lend an original execution-stream identity");
  const supplied = inputEntry(f.inventory.entries, read.path);
  assert.equal(supplied.sha256, sha256(read.text)); assert.equal(supplied.bytes, Buffer.byteLength(read.text));
  assert.ok(!supplied.note?.startsWith("bounded core review read result: "), "current mutated stream has only ordinary saved-read status");
  if (supplied.delivery === "provided") assert.ok(f.final.requestText.includes(read.text), "permitted ordinary presentation remains exact current saved text");
  assert.equal(f.provider.count, 4); assert.equal(f.current.spawnCount, 1);
});

test("M270 local model-written source preference requires the actual writer call and original UTF-8 content", async t => {
  const f = await bundle(t, "writer_version_rho"), writerPath = toolRoundPaths(f.provider.callIds[0]).op(1), original = await f.store.readBytes(writerPath);
  const read = f.reads.get(f.ownRunner)!;
  const supplied = inputEntry(f.inventory.entries, read.path);
  assert.equal(supplied.delivery, "provided"); assert.ok(supplied.note?.startsWith("bounded core review read result: "));
  for (const variant of ["missing-content", "changed-same-length-content", "foreign-writer-call"] as const) await t.test(variant, async () => {
    const writer = JSON.parse(original.toString("utf8")) as ToolOpRecord;
    if (variant === "missing-content") delete writer.params.content;
    if (variant === "changed-same-length-content") {
      const content = String(writer.params.content); writer.params.content = `${content[0] === "#" ? "!" : "#"}${content.slice(1)}`;
      assert.equal(Buffer.byteLength(String(writer.params.content)), Buffer.byteLength(content));
    }
    if (variant === "foreign-writer-call") writer.callId = "call-00000000-0000-4000-8000-000000000099";
    try {
      await fs.writeFile(path.join(f.root, writerPath), JSON.stringify(writer));
      const changed = await f.compose(), entry = inputEntry(changed.inventory.entries, read.path);
      assert.ok(!entry.note?.startsWith("bounded core review read result: "), "a registry label/current hash cannot replace original writer identity/content");
      assert.equal(entry.sha256, sha256(read.text)); assert.equal(entry.bytes, Buffer.byteLength(read.text));
      assert.equal(changed.inventory.entries.find(entry => entry.path === f.ownRunner)?.execution, undefined, "source preference is not execution proof");
      assert.equal(f.provider.count, 4); assert.equal(f.current.spawnCount, 1);
    } finally { await fs.writeFile(path.join(f.root, writerPath), original); }
  });
});

for (const [seed, cut, compact] of [["complementary_lambda", 100, false], ["compact_line_width", 99, true]] as const)
  test(`M270 ${seed}: complementary genuine ranges remain separate supplied bodies, not one fabricated complete read`, async t => {
  const f = await bundle(t, seed, "computation_review", { complementaryReads: true, partialCut: cut, compactThousandLines: compact });
  const first = f.reads.get(f.ownResult)!, second = { op: f.rangeOp, path: f.rangeOp.result!.outputPath!, text: f.rangeText };
  const source = await f.store.readBytes(f.ownResult);
  assert.ok(source.length < 128 * 1024, "the two reads exercise the existing strict source-size proof boundary");
  const reading = (await f.store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
  const rows = [first, second].map(read => reading.filter(row => row.opId === read.op.opId));
  assert.ok(rows.every(row => row.length === 1));
  const [a, b] = rows.map(rows => rows[0]);
  assert.equal(a.startLine, 1); assert.equal(a.endLine, cut); assert.equal(b.startLine, cut + 1); assert.equal(b.endLine, b.totalLines);
  assert.equal(a.totalLines, b.totalLines); assert.equal(a.sha256, sha256(source)); assert.equal(b.sha256, sha256(source));
  if (compact) { assert.equal(a.totalLines, 1000); assert.equal(String(a.endLine).length, 2); assert.equal(String(a.totalLines).length, 4); }
  assert.notEqual(first.path, second.path); assert.notEqual(sha256(first.text), sha256(second.text));
  for (const [read, row] of [[first, a], [second, b]] as const) {
    const item = inputEntry(f.inventory.entries, read.path);
    assert.equal(item.delivery, "provided"); assert.equal(item.bytes, Buffer.byteLength(read.text)); assert.equal(item.sha256, sha256(read.text));
    assert.ok(item.note?.startsWith("bounded core review read result: "), "a genuine original range retains its bounded preference, not just an ordinary short-body fallback");
    assert.ok(f.final.requestText.includes(read.text));
    assert.ok(read.text.includes(`begin lines ${row.startLine}-${row.endLine} of ${row.totalLines} of ${f.ownResult}`));
    assert.ok(row.startLine !== 1 || row.endLine !== row.totalLines, "each recorded source read is genuinely partial");
    const locator = f.final.requestText.split("\n").find(line => line.startsWith(`- ${read.path} (`))!;
    assert.ok(locator); assert.ok(!locator.includes("identical saved body provided at")); assert.ok(!locator.includes("same saved-body SHA provided at"));
  }
  assert.equal(inputEntry(f.inventory.entries, f.ownResult).delivery, "path_only", "the native source body was not silently upgraded to supplied full text");
  assert.ok(!f.final.requestText.includes(`begin lines 1-${a.totalLines} of ${a.totalLines} of ${f.ownResult}`), "separate requests are never relabelled as one full read");
  assert.equal(f.provider.count, 4); assert.equal(f.current.spawnCount, 1);
  });

test("M270 a full saved body with a forged partial reading row cannot borrow partial-read preference", async t => {
  const f = await bundle(t, "forged_partial_mu"), full = f.reads.get(f.ownResult)!;
  const control = await f.compose();
  assert.equal(inputEntry(control.inventory.entries, full.path).delivery, "provided"); assert.ok(control.text.includes(full.text));
  const reading = await f.store.readBytes(READING_RECORD_PATH), opPath = full.path.replace(/\.output\.txt$/, ".json"), opBytes = await f.store.readBytes(opPath);
  const rows = reading.toString("utf8").trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
  const original = rows.filter(row => row.opId === full.op.opId); assert.equal(original.length, 1);
  assert.equal(original[0].startLine, 1); assert.equal(original[0].endLine, original[0].totalLines);
  original[0].startLine = 2; // Contradicts the actual complete returned body and the original read request.
  try {
    await fs.writeFile(path.join(f.root, READING_RECORD_PATH), rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    const changed = await f.compose(), item = inputEntry(changed.inventory.entries, full.path);
    assert.ok(item.delivery === "path_only" || item.delivery === "partial", "full saved text cannot be retained through a false partial-row proof");
    assert.equal(item.sha256, sha256(full.text)); assert.equal(item.bytes, Buffer.byteLength(full.text)); assert.ok(!changed.text.includes(full.text));
    assert.ok(!item.note?.startsWith("bounded core review read result: "));
    const newer = inputEntry(changed.inventory.entries, f.rangeOp.result!.outputPath!);
    assert.equal(newer.delivery, "provided"); assert.equal(newer.sha256, sha256(f.rangeText)); assert.ok(changed.text.includes(f.rangeText));
    assert.deepEqual(await f.store.readBytes(opPath), opBytes, "no original saved operation/output identity was changed to fabricate the counterexample");
    assert.equal(f.provider.count, 4); assert.equal(f.current.spawnCount, 1);
  } finally { await fs.writeFile(path.join(f.root, READING_RECORD_PATH), reading); }
});

test("M270 real insufficient capacity and explicit retained-read release remain honest and bounded", async t => {
  const f = await bundle(t, "release_upsilon");
  const tiny = await f.compose({ declaredLimit: { modelId: "synthetic-m270-tiny", inputTokens: 1 } });
  assert.equal(tiny.limitWalk?.stillOver, true);
  for (const read of f.reads.values()) {
    const item = inputEntry(tiny.inventory.entries, read.path); assert.equal(item.delivery, "path_only");
    assert.equal(item.sha256, sha256(read.text)); assert.equal(item.bytes, Buffer.byteLength(read.text)); assert.ok(!tiny.text.includes(read.text));
  }
  const released = await f.compose({ plan: { ...f.context.plan, releaseReadRetention: true },
    lastIncompletion: { kind: "rejected_for_length", callId: f.final.callId, httpStatus: 413 }, shrinkReason: "synthetic actual length refusal" });
  assert.match(released.text, /offers no tool that can read/);
  for (const target of [f.ownPaths.stdout, f.ownResult, f.ownPaths.receipt]) {
    const read = f.reads.get(target)!, item = inputEntry(released.inventory.entries, read.path);
    assert.equal(item.delivery, "path_only"); assert.ok(!item.note?.startsWith("bounded core review read result: "));
    assert.equal(item.sha256, sha256(read.text)); assert.ok(!released.text.includes(read.text));
  }
  assert.equal(f.provider.count, 4); assert.equal(f.current.spawnCount, 1);
});
