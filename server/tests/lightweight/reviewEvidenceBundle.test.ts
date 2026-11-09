// SYNTHETIC / NOT RESEARCH. Actual producer registration, official linked inheritance,
// SourceTools line reads and one prepared consumer request; FakePrograms runs no interpreter.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { INHERITANCE_RECORD_PATH, type InheritanceRecord } from "../../src/lightweight/linkedRunRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { READING_RECORD_PATH, type ReadingRecord } from "../../src/lightweight/provenance.js";
import { composeRequest, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools, SOURCE_TOOL_NAMES } from "../../src/lightweight/tools/sources.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readMeta, readText, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M272 EVIDENCE BUNDLE / NOT RESEARCH", STAGE = "computation_review";
// Explicit strict material fixture preserves the shared evidence-group mechanism tests.
const STRICT_REVIEW_MATERIALS = { computation_review: {
  level2: [{ stage: "previous", parts: ["body", "files", "programs"] },
    { stage: "program_data_preparation", parts: ["body", "files", "programs"] },
    ...["programming_plan", "calculation_need_check", "data_contract", "derivation_review", "derivation_execution", "research_target_contract"].map(stage => ({ stage, parts: ["body"] }))],
  level3: [{ stage: "data_intake_validation", parts: ["body"] }],
} };
const FRAME_STAGES = ["research_target_contract", "data_contract", "derivation_execution", "programming_plan"] as const;
const reader = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Neutral local evidence must never fetch") });
const body = (seed: string, label: string, count: number) => `# ${FIXTURE} ${seed} ${label} BEGIN\n`
  + Array.from({ length: count }, (_unused, index) => `# ${label} ${seed} row ${index + 1}; synthetic only; adverse condition remains unresolved; ${"z".repeat(100)}\n`).join("")
  + `# ${FIXTURE} ${seed} ${label} END\n`;

type SavedRead = { target: string; path: string; text: string; op: ToolOpRecord; row: ReadingRecord };

async function fixture(t: TestContext, seed: string, dependencies = 3, firstLine = 31, naturalFinal = false, nestedOnly = false, unmatchedReceipt = false) {
  const { root: originRoot, tasksRoot } = await newTask(t, { researchNote: `${FIXTURE}\n`, roundCap: 2 });
  const originStore = new FileRunStore(originRoot), programs = new FakePrograms();
  const main = `working/${seed}/driver.py`, modules = Array.from({ length: dependencies }, (_unused, index) => `working/${seed}/piece_${index}.py`);
  const result = `working/${seed}/observations.json`, ledger = `working/${seed}/ledger.json`, oldMain = "working/unrelated_probe.py";
  const sources = new Map([[main, modules.map((_file, index) => `import piece_${index}\n`).join("") + body(seed, "DRIVER", 220)],
    ...modules.map((file, index) => [file, body(seed, `DEPENDENCY_${index}`, 220)] as [string, string])]);
  const products = new Map([[result, body(seed, "OBSERVATIONS", 300)],
    [ledger, JSON.stringify({ fixture: FIXTURE, seed, performed: false, scientificResult: null }) + "\n"]]);
  await originStore.writeText(oldMain, `# ${FIXTURE}; unrelated old failed probe\n`);
  programs.script = entrypoint => entrypoint === "unrelated_probe.py"
    ? { exit: 7, stdout: `${FIXTURE} unrelated failed output\n`, stderr: "synthetic old failure remains a failure\n" }
    : { exit: 0, stdout: body(seed, "PRODUCER_STDOUT", 8), stderr: body(seed, "PRODUCER_ADVERSE_STDERR", 4),
      files: Object.fromEntries([...products].map(([file, text]) => [file.slice("working/".length), text])) };
  const upstream = new ScriptedProvider(request => {
    if (!request.requestText.includes("## Tool rounds of this stage")) {
      if (request.stageId === "program_execution") return { text: toolBlock([{ tool: "python", entrypoint: oldMain }]), finishReason: "stop" };
      if (request.stageId === "derivation_execution") return { text: toolBlock([
        ...[...sources].map(([path, content]) => ({ tool: "write_file", path, content })), { tool: "python", entrypoint: main },
      ]), finishReason: "stop" };
    }
    return { ...syntheticAnswer(request), text: body(seed, request.stageId, FRAME_STAGES.includes(request.stageId as typeof FRAME_STAGES[number]) ? 95 : 2) };
  });
  const originEngine = await LightweightEngine.open(originRoot, { provider: upstream, tools: new CompositeTools([reader(), programs.tools()]) });
  await originEngine.setStopBoundary("program_execution"); await originEngine.setAuto(true);
  assert.deepEqual((await originEngine.runAuto(100)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(programs.spawnCount, 2); assert.equal(programs.running.length, 0);
  const before = await snapshotTree(originRoot), modelId = `synthetic-m272-${seed}`;
  const roundCap = naturalFinal ? 4 : 2, offeredTools = naturalFinal ? [...SOURCE_TOOL_NAMES, "python" as const] : ["read_file" as const];
  const linked = await createLinkedRun(originRoot, { boundaryStageId: "program_execution", modelId, roundCap, requestLimit: 20,
    writingReserveRequests: 0, stopAfterStageId: STAGE }, { tasksRoot });
  assert.ok("taskId" in linked);
  const root = path.join(tasksRoot, linked.taskId), store = new FileRunStore(root);
  const run = linked.record.historicalExecutionEvidence!.runs.find(run => run.stageId === "derivation_execution")!;
  const oldRun = linked.record.historicalExecutionEvidence!.runs.find(run => run.stageId === "program_execution")!;
  const record = run.files.find(file => file.role === "record")!, receipt = run.files.find(file => file.role === "receipt")!;
  const oldRecord = oldRun.files.find(file => file.role === "record")!;
  assert.equal(run.status, "completed"); assert.equal(oldRun.status, "failed");
  for (const file of [record, receipt, oldRecord]) assert.equal(file.available, true);
  const original = await readJson<ProgramRunRecord>(root, record.path);
  assert.equal(original.entrypoint, main); assert.equal(original.entrypointSha256, sha256(sources.get(main)!));
  assert.equal(original.operation.callId, run.callId); assert.equal(original.execId, run.execId);
  assert.equal(original.produced!.find(file => file.path === result)?.sha256, sha256(products.get(result)!));
  const frames = FRAME_STAGES.map(stage => `inherited/${stageDirectory(stage)}/body.md`), sourceTargets = [...sources.keys()].map(file => `inherited/${file}`);
  const output = `inherited/${result}`, productLedger = `inherited/${ledger}`;
  const requestedSources = nestedOnly ? sourceTargets.slice(1) : sourceTargets;
  const targets = nestedOnly ? [...frames, ...requestedSources] : unmatchedReceipt
    ? [...frames, ...sourceTargets, output, productLedger, oldRecord.path]
    : [...frames, ...sourceTargets, output, productLedger, record.path, receipt.path];
  // The whole objects exceed the unchanged read pool, while the actually requested
  // proper ranges plus contracts and original execution evidence fit together.
  assert.ok([...sources.values(), ...products.values()].reduce((total, value) => total + Buffer.byteLength(value), 0) > REVIEW_READ_RESIDENCY.totalBytes);
  await store.writeText("run/current-research.md", `${FIXTURE} bounded context pressure\n${"q".repeat(330_000)}\n`);
  const ranges = [...requestedSources, ...(nestedOnly ? [] : [output])].map((path, index) => ({ path, startLine: firstLine + index, endLine: firstLine + index + 47 }));
  // A second distinct true range is still a separate read, not a manufactured whole source.
  const secondRange = nestedOnly ? { path: requestedSources[0], startLine: 2, endLine: 4 } : { path: output, startLine: 190, endLine: 237 };
  const provider = new ScriptedProvider((_request, number) => {
    if (number === 1) return { text: toolBlock(targets.map(path => ({ tool: "read_file", path }))), finishReason: "stop" };
    if (number === 2) return { text: toolBlock([
      ...[...ranges, secondRange].map(range => ({ tool: "read_file", ...range })), ...(nestedOnly ? [] : [{ tool: "read_file", path: oldRecord.path }]),
    ]), finishReason: "stop" };
    assert.equal(number, 3, "two requested rounds and one fresh final request");
    return syntheticAnswer(_request);
  });
  const engine = await restart(root, { provider, tools: naturalFinal ? new CompositeTools([reader(), programs.tools()]) : reader(), offeredTools, materials: STRICT_REVIEW_MATERIALS,
    recordsSummary: async () => `${FIXTURE} locally generated mechanical summary\n`,
    modelLimits: { limits: new Map([[modelId, { modelId, inputTokens: 250_000 }]]), problems: [] } });
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.count, 3); assert.equal(programs.spawnCount, 2);
  const final = provider.requests.at(-1)!, meta = await readMeta(root, final.callId);
  const inventory = await readJson<InputInventory>(root, callPaths(final.callId).inputs);
  if (naturalFinal) {
    assert.equal(meta.wrapUp, null, "a provider may finish naturally before the stock round cap");
    assert.equal(meta.plan?.purpose, "stage"); assert.deepEqual(meta.offeredTools, offeredTools);
    assert.equal(meta.requestShape, "full");
    assert.ok(final.requestText.includes("Use the existing file-reading tools for the few output fields"), "lightweight20 still describes its available reading tools without the retired full-review directive");
  } else {
    assert.equal(meta.wrapUp, "rounds_exhausted"); assert.deepEqual(meta.offeredTools, []);
    assert.ok(!final.requestText.includes("use read_file with explicit startLine/endLine"), "the final request cannot invite tools that were withdrawn");
  }
  assert.equal(inventory.limitWalk?.stillOver, false); assert.ok(inventory.limitWalk!.steps.length > 0);
  const reading = (await store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
  const read = async (callId: string, position: number): Promise<SavedRead> => {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(position));
    assert.equal(op.tool, "read_file"); assert.equal(op.result?.outcome, "completed");
    const saved = op.result!.outputPath!, text = await readText(root, saved), rows = reading.filter(row => row.opId === op.opId);
    assert.equal(rows.length, 1); assert.equal(op.result!.outputBytes, Buffer.byteLength(text)); assert.equal(op.result!.outputSha256, sha256(text));
    assert.equal(rows[0].path, op.params.path); assert.equal(rows[0].requestedBy, "model");
    return { target: String(op.params.path), path: saved, text, op, row: rows[0] };
  };
  const full = new Map<string, SavedRead>();
  for (const [index, target] of targets.entries()) full.set(target, await read(provider.callIds[0], index + 1));
  const selected: SavedRead[] = [];
  for (let index = 0; index < ranges.length + 1; index++) selected.push(await read(provider.callIds[1], index + 1));
  const lateOld = nestedOnly ? null : await read(provider.callIds[1], ranges.length + 2);
  await assertRequestRecords(root, provider.requests);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(originRoot)), [], "linked consumer never modifies the original producer task");
  const state = await store.readState();
  const context: RequestContext = { materialOverrides: STRICT_REVIEW_MATERIALS, plan: naturalFinal ? { purpose: "stage" } : { purpose: "wrapup", wrapUpReason: "rounds_exhausted" },
    offeredTools: naturalFinal ? offeredTools : [], withheld: naturalFinal ? null : { reason: "rounds_exhausted" },
    roundsUsed: 2, roundCap, toolRounds: provider.callIds.slice(0, 2), answerSoFar: [], continuation: null,
    records: { summaryPath: `calls/${final.callId}/records-summary.md` }, declaredLimit: { modelId, inputTokens: 250_000 } };
  const compose = (change: Partial<RequestContext> = {}) => composeRequest(store,
    { ...state, requestShape: "paths", position: { ...state.position, stageId: STAGE, delivered: [] } }, final.callId, "synthetic-m272-consumer", { ...context, ...change });
  return { root, store, provider, programs, final, inventory, frames, sourceTargets, output, productLedger, original, run, oldRun, record, receipt, oldRecord,
    full, selected, lateOld, reading, context, compose };
}

function entry(entries: readonly InputEntry[], path: string): InputEntry {
  const found = entries.filter(entry => entry.path === path); assert.equal(found.length, 1, path); return found[0];
}
function assertSaved(read: SavedRead, entries: readonly InputEntry[], text: string) {
  const supplied = entry(entries, read.path);
  assert.equal(supplied.bytes, Buffer.byteLength(read.text)); assert.equal(supplied.sha256, sha256(read.text));
  assert.equal(supplied.delivery, "provided", `same final request must include exact requested body ${read.target} lines ${read.row.startLine}-${read.row.endLine}`);
  assert.ok(text.includes(read.text), `inventory cannot replace actual original saved body ${read.path}`);
}
async function assertBundle(f: Awaited<ReturnType<typeof fixture>>) {
  for (const target of f.frames) {
    const source = await f.store.readText(target), material = entry(f.inventory.entries, target);
    const native = material.delivery === "provided" && material.sha256 === sha256(source) && f.final.requestText.includes(source);
    if (!native) assertSaved(f.full.get(target)!, f.inventory.entries, f.final.requestText);
  }
  for (const read of f.selected) {
    assertSaved(read, f.inventory.entries, f.final.requestText);
    assert.ok(read.row.startLine! > 1 && read.row.endLine! < read.row.totalLines!);
    assert.ok(read.text.includes(`begin lines ${read.row.startLine}-${read.row.endLine} of ${read.row.totalLines} of ${read.target}`));
    const source = await f.store.readBytes(read.target);
    assert.equal(read.row.bytes, source.length); assert.equal(read.row.sha256, sha256(source));
    assert.notEqual(sha256(read.text), sha256(f.full.get(read.target)!.text));
    const material = entry(f.inventory.entries, read.target);
    assert.equal(material.delivery, "path_only", "a supplied proper range never becomes native full-source evidence");
    assert.equal(material.execution, undefined, "historical source/range supply is not a local execution");
    assert.ok(!entry(f.inventory.entries, read.path).note?.includes("identical saved read body"), "distinct ranges remain distinct original returns");
  }
  for (const target of [f.record.path, f.receipt.path]) assertSaved(f.full.get(target)!, f.inventory.entries, f.final.requestText);
  const record = JSON.parse(await f.store.readText(f.record.path)) as ProgramRunRecord;
  assert.equal(record.operation.callId, f.run.callId); assert.notEqual(record.operation.callId, f.oldRun.callId);
  assert.equal(record.produced!.find(file => `inherited/${file.path}` === f.output)?.sha256, f.full.get(f.output)!.row.sha256);
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
}

for (const [seed, dependencies, firstLine] of [["ochre_network", 3, 31], ["indigo_cluster", 4, 72]] as const)
  test(`M272 ${seed}: one actual final request contains contracts, several original dependency ranges, output and matching producer proof`, async t => {
    const f = await fixture(t, seed, dependencies, firstLine);
    await assertBundle(f);
    assert.ok(f.provider.requests[0].requestText.includes("Use the existing file-reading tools for the few output fields"), "an ordinary review can request bounded passages through its existing read tool");
    assert.ok(!f.provider.requests[0].requestText.includes("Keep complementary requested ranges and their execution evidence available together"), "lightweight20 does not inject the retired strict joint-review directive");
    t.diagnostic(JSON.stringify({ seed, fullObjectBytes: [...f.full.values()].reduce((sum, read) => sum + Buffer.byteLength(read.text), 0),
      requestedRangeBytes: f.selected.reduce((sum, read) => sum + Buffer.byteLength(read.text), 0), selectedRanges: f.selected.length,
      finalCallId: f.final.callId, finalEstimatedTokens: f.inventory.limitWalk!.estimatedTokens, requests: f.provider.count }));
  });

test("M272 proper range proof cannot be borrowed from changed, missing, foreign, duplicate or false reading metadata", async t => {
  const f = await fixture(t, "range_identity"), read = f.selected[0], originalReading = await f.store.readBytes(READING_RECORD_PATH);
  const opPath = read.path.replace(/\.output\.txt$/, ".json"), originalOp = await f.store.readBytes(opPath), originalSource = await f.store.readBytes(read.target);
  const originalSaved = await f.store.readBytes(read.path);
  await assertBundle(f);
  const whole = f.full.get(read.target)!;
  assert.equal(entry(f.inventory.entries, whole.path).delivery, "path_only", "under this pressure valid bounded demand replaces its older whole-body duplicate");
  for (const variant of ["missing-reading", "duplicate-reading", "foreign-reading-path", "foreign-reading-op", "false-full-range", "wrong-reading-bytes", "wrong-reading-sha",
    "foreign-read-call", "foreign-read-path", "changed-source",
    "missing-original-output-pin", "changed-original-output-pin", "truncated-return"] as const) await t.test(variant, async () => {
    const rows = originalReading.toString("utf8").trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
    const row = rows.find(row => row.opId === read.op.opId)!, op = JSON.parse(originalOp.toString("utf8")) as ToolOpRecord;
    if (variant === "missing-reading") rows.splice(rows.indexOf(row), 1);
    if (variant === "duplicate-reading") rows.push({ ...row });
    if (variant === "foreign-reading-path") row.path = f.output;
    if (variant === "foreign-reading-op") row.opId = "call-00000000-0000-4000-8000-000000000099-op-01";
    if (variant === "false-full-range") { row.startLine = 1; row.endLine = row.totalLines!; }
    if (variant === "wrong-reading-bytes") row.bytes++;
    if (variant === "wrong-reading-sha") row.sha256 = "0".repeat(64);
    if (variant === "foreign-read-call") op.callId = "call-00000000-0000-4000-8000-000000000099";
    if (variant === "foreign-read-path") op.params.path = f.output;
    if (variant === "missing-original-output-pin") { delete op.result!.outputBytes; delete op.result!.outputSha256; }
    if (variant === "changed-original-output-pin") op.result!.outputSha256 = "0".repeat(64);
    try {
      await fs.writeFile(path.join(f.root, READING_RECORD_PATH), rows.map(row => JSON.stringify(row)).join("\n") + "\n");
      await fs.writeFile(path.join(f.root, opPath), JSON.stringify(op));
      if (variant === "changed-source") {
        const changed = Buffer.from(originalSource); changed[0] = changed[0] === 35 ? 33 : 35;
        assert.equal(changed.length, originalSource.length); assert.notEqual(sha256(changed), sha256(originalSource));
        await fs.writeFile(path.join(f.root, read.target), changed);
      }
      if (variant === "truncated-return") await fs.writeFile(path.join(f.root, read.path), originalSaved.subarray(0, originalSaved.length - 20));
      const changed = await f.compose(), item = entry(changed.inventory.entries, read.path);
      if (variant === "missing-original-output-pin" || variant === "changed-original-output-pin" || variant === "truncated-return") {
        assert.equal(item.delivery, "path_only");
        assert.ok(!item.note?.startsWith("bounded core review read result:"), "changed/unknown original returned bytes cannot claim trusted saved-read residency");
        assert.match(item.note ?? "", /original identity: (unknown|changed)/);
      } else if (variant === "changed-source") {
        // A genuine old return may remain ordinary historical evidence. It cannot be
        // relabelled as a read of the changed source, or promoted to a whole-source body.
        const current = await f.store.readBytes(read.target);
        assert.ok(read.text.includes(sha256(originalSource).slice(0, 16)));
        assert.ok(!changed.text.includes(`of ${read.target} (sha256 ${sha256(current).slice(0, 16)}; line numbers added)`));
        assert.equal(entry(changed.inventory.entries, read.target).delivery, "path_only");
        if (item.delivery === "provided") assertSaved(read, changed.inventory.entries, changed.text);
      } else {
        // Missing, ambiguous or foreign source-reading facts cannot cause the later
        // range to displace the independently verified original complete return.
        assertSaved(whole, changed.inventory.entries, changed.text);
      }
      assert.equal(item.execution, undefined);
      if (variant !== "truncated-return") { assert.equal(item.bytes, originalSaved.length); assert.equal(item.sha256, sha256(originalSaved)); }
      else { assert.equal(item.bytes, originalSaved.length - 20); assert.notEqual(item.sha256, sha256(originalSaved)); }
      assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
    } finally {
      await fs.writeFile(path.join(f.root, READING_RECORD_PATH), originalReading); await fs.writeFile(path.join(f.root, opPath), originalOp);
      await fs.writeFile(path.join(f.root, read.target), originalSource); await fs.writeFile(path.join(f.root, read.path), originalSaved);
    }
  });
});

test("M272 matching original producer record cannot be replaced by a foreign owner/call, missing record or altered original", async t => {
  const f = await fixture(t, "producer_identity"), inheritance = await f.store.readBytes(INHERITANCE_RECORD_PATH), original = await f.store.readBytes(f.record.path);
  await assertBundle(f);
  for (const variant of ["foreign-owner", "foreign-call", "record-missing", "record-changed"] as const) await t.test(variant, async () => {
    const inherited = JSON.parse(inheritance.toString("utf8")) as InheritanceRecord;
    const run = inherited.historicalExecutionEvidence!.runs.find(run => run.execId === f.run.execId)!;
    if (variant === "foreign-owner") run.originTaskId = "lw-00000000-0000-4000-8000-000000000099";
    if (variant === "foreign-call") run.callId = "call-00000000-0000-4000-8000-000000000099";
    try {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), JSON.stringify(inherited));
      if (variant === "record-missing") await fs.unlink(path.join(f.root, f.record.path));
      if (variant === "record-changed") await fs.writeFile(path.join(f.root, f.record.path), Buffer.concat([original, Buffer.from("\nCHANGED\n")]));
      const changed = await f.compose();
      for (const target of [f.record.path, f.receipt.path]) {
        const read = f.full.get(target)!, item = entry(changed.inventory.entries, read.path);
        assert.ok(!item.note?.startsWith("bounded core review read result:"), "authentic sibling receipt cannot borrow a corrupted/foreign original run's identity");
        assert.equal(item.sha256, sha256(read.text)); assert.equal(item.bytes, Buffer.byteLength(read.text)); assert.equal(item.execution, undefined);
      }
      assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
    } finally { await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), inheritance); await fs.writeFile(path.join(f.root, f.record.path), original); }
  });
});

test("M272 real insufficient capacity and explicit refusal release the entire evidence group without truncation or extra execution", async t => {
  const f = await fixture(t, "release_bundle");
  await assertBundle(f);
  const tiny = await f.compose({ declaredLimit: { modelId: "synthetic-m272-tiny", inputTokens: 1 } });
  assert.equal(tiny.limitWalk?.stillOver, true);
  const released = await f.compose({ plan: { ...f.context.plan, releaseReadRetention: true },
    lastIncompletion: { kind: "rejected_for_length", callId: f.final.callId, httpStatus: 413 }, shrinkReason: "synthetic actual context refusal" });
  for (const result of [tiny, released]) {
    assert.match(result.text, /offers no tool that can read/);
    for (const read of [...f.selected, f.full.get(f.record.path)!, f.full.get(f.receipt.path)!]) {
      const item = entry(result.inventory.entries, read.path);
      assert.equal(item.delivery, "path_only"); assert.equal(item.bytes, Buffer.byteLength(read.text)); assert.equal(item.sha256, sha256(read.text));
      assert.ok(!result.text.includes(read.text)); assert.ok(!item.note?.startsWith("bounded core review read result:"));
    }
  }
  assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
});

for (const [seed, dependencies, firstLine] of [["copper_route", 3, 43], ["violet_graph", 4, 86]] as const)
  test(`M274 ordinary ${seed}: natural final with seven tools retains the actual joint evidence bundle under pressure`, async t => {
    const f = await fixture(t, seed, dependencies, firstLine, true);
    await assertBundle(f);
    assert.ok(f.inventory.limitWalk!.steps.some(step => step.startsWith("tool:")), "exercise actual tool-return releases, not only the initial rendering");
    t.diagnostic(JSON.stringify({ seed, naturalFinal: true, offeredTools: SOURCE_TOOL_NAMES.length + 1,
      selectedRanges: f.selected.length, requests: f.provider.count, finalCallId: f.final.callId,
      estimatedTokens: f.inventory.limitWalk!.estimatedTokens, releaseSteps: f.inventory.limitWalk!.steps.length }));
  });

test("M274 ordinary review can release a joint bundle at a genuine capacity boundary or explicit length refusal", async t => {
  const f = await fixture(t, "natural_release", 3, 57, true);
  await assertBundle(f);
  const tiny = await f.compose({ declaredLimit: { modelId: "synthetic-m274-tiny", inputTokens: 1 } });
  assert.equal(tiny.limitWalk?.stillOver, true);
  const refused = await f.compose({ plan: { ...f.context.plan, releaseReadRetention: true },
    lastIncompletion: { kind: "rejected_for_length", callId: f.final.callId, httpStatus: 413 }, shrinkReason: "synthetic ordinary request length refusal" });
  for (const result of [tiny, refused]) {
    for (const read of [...f.selected, f.full.get(f.record.path)!, f.full.get(f.receipt.path)!]) {
      const item = entry(result.inventory.entries, read.path);
      assert.equal(item.delivery, "path_only"); assert.equal(item.bytes, Buffer.byteLength(read.text)); assert.equal(item.sha256, sha256(read.text));
      assert.ok(!result.text.includes(read.text)); assert.ok(!item.note?.startsWith("bounded core review read result:"));
    }
  }
  assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
});

test("M274 ordinary review does not borrow missing, duplicate, foreign or changed read identities", async t => {
  const f = await fixture(t, "natural_identity", 3, 63, true), read = f.selected[0];
  const originalReading = await f.store.readBytes(READING_RECORD_PATH), opPath = read.path.replace(/\.output\.txt$/, ".json");
  const originalOp = await f.store.readBytes(opPath), originalSaved = await f.store.readBytes(read.path), whole = f.full.get(read.target)!;
  await assertBundle(f);
  for (const variant of ["missing-reading", "duplicate-reading", "foreign-reading-path", "foreign-read-call", "changed-original-output-pin"] as const)
    await t.test(variant, async () => {
      const rows = originalReading.toString("utf8").trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
      const row = rows.find(row => row.opId === read.op.opId)!, op = JSON.parse(originalOp.toString("utf8")) as ToolOpRecord;
      if (variant === "missing-reading") rows.splice(rows.indexOf(row), 1);
      if (variant === "duplicate-reading") rows.push({ ...row });
      if (variant === "foreign-reading-path") row.path = f.output;
      if (variant === "foreign-read-call") op.callId = "call-00000000-0000-4000-8000-000000000099";
      if (variant === "changed-original-output-pin") op.result!.outputSha256 = "0".repeat(64);
      try {
        await fs.writeFile(path.join(f.root, READING_RECORD_PATH), rows.map(row => JSON.stringify(row)).join("\n") + "\n");
        await fs.writeFile(path.join(f.root, opPath), JSON.stringify(op));
        const changed = await f.compose(), item = entry(changed.inventory.entries, read.path);
        if (variant === "changed-original-output-pin") {
          assert.equal(item.delivery, "path_only"); assert.match(item.note ?? "", /original identity: changed/);
          assert.ok(!item.note?.startsWith("bounded core review read result:"));
        } else assertSaved(whole, changed.inventory.entries, changed.text);
        assert.equal(item.execution, undefined); assert.equal(item.bytes, originalSaved.length); assert.equal(item.sha256, sha256(originalSaved));
        assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
      } finally {
        await fs.writeFile(path.join(f.root, READING_RECORD_PATH), originalReading); await fs.writeFile(path.join(f.root, opPath), originalOp);
      }
    });
});

test("M274 ordinary review keeps original producer ownership checks for execution companions", async t => {
  const f = await fixture(t, "natural_producer", 3, 68, true), inheritance = await f.store.readBytes(INHERITANCE_RECORD_PATH);
  const original = await f.store.readBytes(f.record.path);
  await assertBundle(f);
  for (const variant of ["foreign-owner", "foreign-call", "record-missing", "record-changed"] as const) await t.test(variant, async () => {
    const inherited = JSON.parse(inheritance.toString("utf8")) as InheritanceRecord;
    const run = inherited.historicalExecutionEvidence!.runs.find(run => run.execId === f.run.execId)!;
    if (variant === "foreign-owner") run.originTaskId = "lw-00000000-0000-4000-8000-000000000099";
    if (variant === "foreign-call") run.callId = "call-00000000-0000-4000-8000-000000000099";
    try {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), JSON.stringify(inherited));
      if (variant === "record-missing") await fs.unlink(path.join(f.root, f.record.path));
      if (variant === "record-changed") await fs.writeFile(path.join(f.root, f.record.path), Buffer.concat([original, Buffer.from("\nCHANGED\n")]));
      const changed = await f.compose();
      for (const target of [f.record.path, f.receipt.path]) {
        const read = f.full.get(target)!, item = entry(changed.inventory.entries, read.path);
        assert.ok(!item.note?.startsWith("bounded core review read result:"));
        assert.equal(item.sha256, sha256(read.text)); assert.equal(item.bytes, Buffer.byteLength(read.text)); assert.equal(item.execution, undefined);
      }
      assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
    } finally {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), inheritance); await fs.writeFile(path.join(f.root, f.record.path), original);
    }
  });
});

test("M274 ordinary nested write_file source-only demand keeps the original short pool without a joint bundle", async t => {
  const f = await fixture(t, "nested_only_no_bundle", 3, 41, true, true);
  const ownReads = f.reading.filter(row => f.provider.callIds.some(call => row.opId.startsWith(`${call}-op-`)));
  for (const target of [f.sourceTargets[0], f.output, f.productLedger, f.record.path, f.receipt.path, f.oldRecord.path])
    assert.ok(!ownReads.some(row => row.path === target), `no source/output/producer bundle was requested through ${target}`);
  const normal = await f.compose(), large = f.selected.slice(0, -1), small = f.selected.at(-1)!;
  assert.equal(large.length, 3); assert.ok(Buffer.byteLength(small.text) < SHORT_READ_RESIDENCY.itemBytes);
  for (const read of large) {
    assert.ok(read.target.includes("/piece_")); assert.ok(Buffer.byteLength(read.text) > SHORT_READ_RESIDENCY.itemBytes);
    assert.ok(read.row.startLine! > 1 && read.row.endLine! < read.row.totalLines!);
    const actual = entry(f.inventory.entries, read.path), supplied = entry(normal.inventory.entries, read.path);
    assert.ok(!actual.note?.startsWith("bounded core review read result:"), "source-only demand cannot borrow the joint review core pool in the actual ordinary final");
    assert.equal(supplied.delivery, "path_only", "a large nested writer read retains its original ordinary paths behavior");
    assert.ok(!supplied.note?.startsWith("bounded core review read result:")); assert.ok(!normal.text.includes(read.text));
    assert.equal(supplied.bytes, Buffer.byteLength(read.text)); assert.equal(supplied.sha256, sha256(read.text)); assert.equal(supplied.execution, undefined);
    assert.equal(entry(normal.inventory.entries, read.target).execution, undefined, "registration and reading do not certify module execution");
  }
  assertSaved(small, normal.inventory.entries, normal.text);
  assert.ok(entry(normal.inventory.entries, small.path).note?.startsWith("bounded verbatim read result:"), "the original small-read pool remains available");
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
});

test("M274 ordinary output and an authentic different execution record cannot lend nested sources a joint pool", async t => {
  const f = await fixture(t, "unmatched_original_receipt", 3, 52, true, false, true);
  const ownReads = f.reading.filter(row => f.provider.callIds.some(call => row.opId.startsWith(`${call}-op-`)));
  assert.ok(ownReads.some(row => row.path === f.output)); assert.ok(ownReads.some(row => row.path === f.oldRecord.path));
  for (const target of [f.record.path, f.receipt.path]) assert.ok(!ownReads.some(row => row.path === target));
  const differentRecord = await readJson<ProgramRunRecord>(f.root, f.oldRecord.path);
  assert.equal(differentRecord.execId, f.oldRun.execId); assert.notEqual(differentRecord.execId, f.original.execId);
  assert.notEqual(differentRecord.operation.callId, f.original.operation.callId);
  assert.equal(f.original.produced!.find(file => `inherited/${file.path}` === f.output)?.sha256, f.full.get(f.output)!.row.sha256);
  const normal = await f.compose(), modules = f.selected.filter(read => f.sourceTargets.slice(1).includes(read.target));
  assert.equal(modules.length, 3);
  for (const read of modules) {
    const actual = entry(f.inventory.entries, read.path), supplied = entry(normal.inventory.entries, read.path);
    assert.ok(Buffer.byteLength(read.text) > SHORT_READ_RESIDENCY.itemBytes);
    assert.ok(!actual.note?.startsWith("bounded core review read result:"), "individually authentic output and record are not a matching execution bundle");
    assert.equal(supplied.delivery, "path_only"); assert.ok(!supplied.note?.startsWith("bounded core review read result:"));
    assert.ok(!normal.text.includes(read.text)); assert.equal(supplied.bytes, Buffer.byteLength(read.text)); assert.equal(supplied.sha256, sha256(read.text));
    assert.equal(supplied.execution, undefined); assert.equal(entry(normal.inventory.entries, read.target).execution, undefined);
  }
  const main = f.selected.find(read => read.target === f.sourceTargets[0])!;
  const mainRead = entry(normal.inventory.entries, main.path), mainMaterial = entry(normal.inventory.entries, main.target);
  assert.equal(mainRead.delivery, "path_only"); assert.ok(!mainRead.note?.startsWith("bounded core review read result:"));
  assert.equal(mainRead.bytes, Buffer.byteLength(main.text)); assert.equal(mainRead.sha256, sha256(main.text));
  assert.equal(mainMaterial.level, 3); assert.equal(mainMaterial.role, "model_file"); assert.equal(mainMaterial.execution, undefined);
  const output = f.selected.find(read => read.target === f.output)!;
  assertSaved(output, normal.inventory.entries, normal.text);
  assert.ok(entry(normal.inventory.entries, output.path).note?.startsWith("bounded core review read result:"), "the genuine historical output keeps its pre-existing ordinary core eligibility");
  assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2);
});
