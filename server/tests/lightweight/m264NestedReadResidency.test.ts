// SYNTHETIC / NOT RESEARCH. Production execution/registration, official linked checkpoint,
// real local reads and request composition. Only the interpreter process and author are fake.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { INHERITANCE_RECORD_PATH, MANIFEST_PATH, type InheritanceRecord } from "../../src/lightweight/linkedRunRecords.js";
import { historicalEvidenceOf } from "../../src/lightweight/historicalExecutionEvidence.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { readReadingRecords } from "../../src/lightweight/provenance.js";
import { composeRequest, readRetentionReleaseWouldShrink, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type ComposedRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { filesInUse } from "../../src/lightweight/userFiles.js";
import type { RunState } from "../../src/lightweight/types.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readText, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const STAGE = "computation_review", CORE = "bounded core review read result: ";
const FIXTURE = "SYNTHETIC M264 / NOT RESEARCH";
function rows(seed: string): string {
  return Array.from({ length: 120 }, (_, index) => `# ${FIXTURE} ${seed} row ${index + 1} Ω ${"x".repeat(190)}\n`).join("");
}
const one = (result: ComposedRequest, target: string, role?: InputEntry["role"]) => {
  const entries = result.inventory.entries.filter(entry => entry.path === target && (!role || entry.role === role));
  assert.equal(entries.length, 1, target); return entries[0];
};
const sources = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Neutral local fixture must not fetch.") });

async function producer(t: TestContext, seed: string, oversizedRecord: boolean) {
  const { root, tasksRoot } = await newTask(t, { researchNote: `${FIXTURE}\n`, roundCap: 3 });
  const store = new FileRunStore(root), programs = new FakePrograms();
  const relative = [`working/${seed}/module.py`, `working/${seed}/trace.log`, `working/${seed}/samples.csv`];
  const originals = new Map(relative.map((file, index) => [file, rows(`${seed} original ${index}`)]));
  await store.writeText("working/producer.py", `# ${FIXTURE}: neutral fixture entrypoint\n`);
  await store.writeText("working/unrelated/module.py", rows("unregistered lookalike input"));
  programs.script = entrypoint => entrypoint === "producer.py" ? { exit: 0, stdout: `${FIXTURE} producer output\n`, files: {
    ...Object.fromEntries([...originals].map(([file, bytes]) => [file.slice("working/".length), bytes])),
    ...(oversizedRecord ? Object.fromEntries(Array.from({ length: 140 }, (_, index) => [`neutral_padding/${String(index).padStart(3, "0")}_${"p".repeat(140)}.txt`, `${FIXTURE}\n`])) : {}),
    "runner.py": `# ${FIXTURE}: downstream entrypoint\n`,
  } } : { exit: 0, stdout: `${FIXTURE} downstream output\n` };
  const provider = new ScriptedProvider(request => {
    if (!request.requestText.includes("## Tool rounds of this stage")) {
      if (request.stageId === "derivation_execution") return { text: toolBlock([{ tool: "python", entrypoint: "working/producer.py" }]), finishReason: "stop" };
      if (request.stageId === "program_execution") return { text: toolBlock([{ tool: "python", entrypoint: "working/runner.py" }]), finishReason: "stop" };
    }
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools: new CompositeTools([sources(), programs.tools()]) });
  await engine.setStopBoundary("program_execution"); await engine.setAuto(true);
  const done = await engine.runAuto(100);
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(programs.spawnCount, 2); assert.equal(programs.running.length, 0);
  const registered = await filesInUse(store);
  for (const file of relative) {
    const record = registered.find(entry => entry.path === file)!;
    assert.equal(record.origin, "program_output"); assert.equal(record.sha256, sha256(originals.get(file)!));
    assert.equal(record.operation?.stageId, "derivation_execution"); assert.ok(record.execution?.recordPath);
  }
  await assertRequestRecords(root, provider.requests);
  return { root, tasksRoot, relative, originals };
}

interface ReadResult { path: string; target: string; body: string; opPath: string }
async function review(root: string, relative: string[], inherited: boolean) {
  const store = new FileRunStore(root), targets = relative.map(file => inherited ? `inherited/${file}` : file);
  const unrelated = inherited ? "inherited/working/unrelated/module.py" : "working/unrelated/module.py";
  // An unregistered input is intentionally not exported by the official checkpoint.
  if (inherited) await store.writeText("working/unrelated/module.py", rows("different current unrelated input"));
  const auxiliary = inherited ? "working/unrelated/module.py" : unrelated;
  const before = await store.readState();
  const state: RunState = { ...before, requestShape: "paths" };
  await store.writeState(state);
  const provider = new ScriptedProvider((request, number) => {
    assert.equal(request.stageId, STAGE);
    if (number === 1) return { text: toolBlock([...targets, auxiliary].map(path => ({ tool: "read_file", path, startLine: 2, endLine: 90 }))), finishReason: "stop" };
    if (number === 2) return { text: toolBlock([{ tool: "list_files", path: "working" }, { tool: "read_file", path: auxiliary, startLine: 2, endLine: 90 }]), finishReason: "stop" };
    return syntheticAnswer(request);
  });
  const engine = await restart(root, { provider, tools: sources(), recordsSummary: async () => `${FIXTURE} mechanical records summary\n` });
  await engine.setStopBoundary(STAGE); await engine.setAuto(true);
  const done = await engine.runAuto(20);
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.requests.length, 3);
  const reads: ReadResult[] = [];
  for (const [round, request] of provider.requests.slice(0, 2).entries()) {
    const positions = round === 0 ? [1, 2, 3, 4] : [2];
    for (const position of positions) {
      const opPath = toolRoundPaths(request.callId).op(position), op = await readJson<ToolOpRecord>(root, opPath);
      assert.equal(op.tool, "read_file"); assert.equal(op.result?.outcome, "completed");
      const output = await readText(root, op.result!.outputPath!);
      assert.ok(Buffer.byteLength(output) > SHORT_READ_RESIDENCY.itemBytes);
      assert.equal(op.result!.outputBytes, Buffer.byteLength(output)); assert.equal(op.result!.outputSha256, sha256(output));
      assert.match(output, /begin lines 2-90 of 120/);
      reads.push({ path: op.result!.outputPath!, target: String(op.params.path), body: output, opPath });
    }
  }
  const context: RequestContext = { plan: { purpose: "stage", afterToolRound: provider.requests[1].callId }, offeredTools: ["read_file"], withheld: null,
    roundsUsed: 2, roundCap: 3, toolRounds: provider.requests.slice(0, 2).map(request => request.callId), answerSoFar: [], continuation: null };
  const compose = (override: Partial<RequestContext> = {}) => composeRequest(store, state, provider.requests[2].callId, "synthetic-m264", { ...context, ...override }, { tolerateMissingInputs: false });
  const result = await compose();
  for (const [index, read] of reads.entries()) {
    const entry = one(result, read.path, "tool_output");
    assert.equal(entry.bytes, Buffer.byteLength(read.body)); assert.equal(entry.sha256, sha256(read.body)); assert.equal(entry.ranges, undefined);
    if (index < 3) { assert.equal(entry.delivery, "provided", `completed nested read ${read.target} must compete in the existing core pool`); assert.ok(entry.note?.startsWith(CORE)); assert.ok(result.text.includes(read.body)); }
    else { assert.equal(entry.delivery, "path_only"); assert.ok(!entry.note?.startsWith(CORE)); assert.ok(!result.text.includes(read.body)); }
    assert.equal(one(result, read.opPath, "tool_result").delivery, "provided");
  }
  for (const target of targets) {
    const material = one(result, target, "program_file");
    assert.equal(material.level, 3); assert.equal(material.delivery, "path_only"); assert.equal(material.sha256, null);
    assert.equal(Boolean(material.execution), !inherited, "historical outputs never become this task's executions");
  }
  assert.ok(result.text.includes("not the version read earlier")); assert.ok(result.text.includes("Requested ranges"));
  const actualFinal = await readJson<{ entries: InputEntry[] }>(root, callPaths(provider.requests[2].callId).inputs);
  for (const read of reads.slice(0, 3)) assert.ok(actualFinal.entries.find(entry => entry.path === read.path)?.note?.startsWith(CORE), "the production review consumer gets the original body");
  const reading = await readReadingRecords(store);
  for (const target of targets) {
    const record = reading.find(entry => entry.path === target)!;
    assert.equal(record.startLine, 2); assert.equal(record.endLine, 90); assert.equal(record.totalLines, 120);
    assert.notEqual(record.sha256, sha256(reads.find(read => read.target === target)!.body), "source SHA is separate from numbered rendering SHA");
  }
  await assertRequestRecords(root, provider.requests);
  return { root, store, state, context, compose, result, reads, targets, provider };
}

test("M264 real producer, own and official inherited checkpoints retain nested source/log/data reads with unchanged bytes/ranges/quotas", async t => {
  const p = await producer(t, "neutral_bundle_a", false);
  await review(p.root, p.relative, false);
  const created = await createLinkedRun(p.root, { boundaryStageId: "program_execution" }, { tasksRoot: p.tasksRoot });
  assert.ok("taskId" in created); const root = path.join(p.tasksRoot, created.taskId);
  const origin = await snapshotTree(p.root);
  const r = await review(root, p.relative, true);
  assert.deepEqual(snapshotChanges(origin, await snapshotTree(p.root)), []);
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  assert.equal(await readRetentionReleaseWouldShrink(r.store, r.result.inventory.entries, "synthetic real length rejection", { kind: "rejected_for_length", callId: r.provider.requests[2].callId, httpStatus: 413 }), true);
  const released = await r.compose({ plan: { purpose: "stage", releaseReadRetention: true } });
  for (const read of r.reads) assert.equal(one(released, read.path, "tool_output").delivery, "path_only");
  const pressured = await r.compose({ declaredLimit: { modelId: "synthetic-m264-tiny", inputTokens: 1 } });
  for (const read of r.reads) assert.equal(one(pressured, read.path, "tool_output").delivery, "path_only");
  const finishing: Partial<RequestContext> = { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" } };
  const wrap = await r.compose({ ...finishing, declaredLimit: { modelId: "synthetic-m264-ordinary", inputTokens: 500000 } });
  for (const read of r.reads.slice(0, 3)) { assert.equal(one(wrap, read.path, "tool_output").delivery, "provided"); assert.ok(one(wrap, read.path, "tool_output").note?.startsWith(CORE)); }
  const wrapPressure = await r.compose({ ...finishing, declaredLimit: { modelId: "synthetic-m264-tiny", inputTokens: 1 } });
  for (const read of r.reads) assert.equal(one(wrapPressure, read.path, "tool_output").delivery, "path_only");
  const entry = created.record.registeredFiles!.find(file => file.path === r.targets[0])!;
  const proof = created.record.historicalExecutionEvidence!.runs.find(run => run.execId === entry.operation!.opId)!.files.find(file => file.role === "record")!;
  assert.equal(proof.available, true);
  const originalRecord = await fs.readFile(path.join(root, proof.path));
  try {
    await fs.writeFile(path.join(root, proof.path), Buffer.concat([originalRecord, Buffer.from(" \n")]));
    const stale = await r.compose();
    for (const read of r.reads.slice(0, 3)) assert.equal(one(stale, read.path, "tool_output").delivery, "path_only", "a changed available historical proof cannot borrow the unavailable-record fallback");
  } finally { await fs.writeFile(path.join(root, proof.path), originalRecord); }
});

test("M264 oversized optional historical record does not disqualify exported nested reads; forged/stale/foreign pins and invalid saved outputs do", async t => {
  const p = await producer(t, "different_bundle_b", true);
  const created = await createLinkedRun(p.root, { boundaryStageId: "program_execution" }, { tasksRoot: p.tasksRoot });
  assert.ok("taskId" in created); const root = path.join(p.tasksRoot, created.taskId), store = new FileRunStore(root);
  const inherited = (await store.readOptionalJson<InheritanceRecord>(INHERITANCE_RECORD_PATH))!;
  const output = inherited.registeredFiles!.find(file => file.path.endsWith("/module.py"))!;
  const historical = historicalEvidenceOf(inherited).evidence!.runs.find(run => run.execId === output.operation!.opId)!;
  const record = historical.files.find(file => file.role === "record")!;
  assert.equal(record.available, false); assert.ok(record.bytes! > 65536); assert.match(record.reason!, /allowance/);
  assert.equal(historical.launchedAt, null); assert.equal(historical.status, null, "presentation eligibility does not reconstruct an unavailable execution record");
  const r = await review(root, p.relative, true);
  const originalInheritance = await fs.readFile(path.join(root, INHERITANCE_RECORD_PATH));
  const originalManifest = await fs.readFile(path.join(root, MANIFEST_PATH));
  const deliveryPath = inherited.inheritedStages.find(stage => stage.stageId === output.operation!.stageId)!.paths.delivery!;
  const originalDelivery = await fs.readFile(path.join(root, deliveryPath));
  const first = r.reads[0], originalOp = await fs.readFile(path.join(root, first.opPath)), originalBody = await fs.readFile(path.join(root, first.path));
  const absent = async () => {
    const result = await r.compose(); assert.equal(one(result, first.path, "tool_output").delivery, "path_only"); assert.ok(!one(result, first.path, "tool_output").note?.startsWith(CORE));
    assert.equal(one(result, first.path, "tool_output").sha256, sha256(await fs.readFile(path.join(root, first.path))));
  };
  for (const variant of ["registry-sha", "registry-size", "foreign-task", "foreign-stage", "call-op", "origin-path", "model-origin", "unused", "manifest-sha", "catalogue-exec", "catalogue-call", "null-manifest", "delivery-call"] as const) {
    await t.test(variant, async () => {
      const entry: InheritanceRecord = JSON.parse(originalInheritance.toString("utf8"));
      const file = entry.registeredFiles!.find(file => file.path === r.targets[0])!;
      const manifest = JSON.parse(originalManifest.toString("utf8")) as { files: ({ path: string; sha256: string } | null)[] };
      if (variant === "registry-sha") file.sha256 = "0".repeat(64);
      if (variant === "registry-size") file.bytes++;
      if (variant === "foreign-task") file.registeredInTask = "lw-00000000-0000-4000-8000-000000000099";
      if (variant === "foreign-stage") file.operation!.stageId = "program_data_preparation";
      if (variant === "call-op") file.operation!.opId = `${file.operation!.callId}-op-99`;
      if (variant === "origin-path") file.originPath = "working/unrelated/module.py";
      if (variant === "model-origin") file.origin = "model_written";
      if (variant === "unused") file.status = "unused";
      if (variant === "manifest-sha") manifest.files.find(item => item?.path === file.path)!.sha256 = "0".repeat(64);
      if (variant === "null-manifest") manifest.files = [null];
      const prior = entry.historicalExecutionEvidence!.runs.find(run => run.execId === output.operation!.opId)!;
      if (variant === "catalogue-exec") prior.execId = `${file.operation!.callId}-op-99`;
      if (variant === "catalogue-call") prior.callId = "call-00000000-0000-4000-8000-000000000099";
      try {
        await fs.writeFile(path.join(root, INHERITANCE_RECORD_PATH), JSON.stringify(entry));
        await fs.writeFile(path.join(root, MANIFEST_PATH), JSON.stringify(manifest));
        if (variant === "delivery-call") await fs.writeFile(path.join(root, deliveryPath), JSON.stringify({ ...JSON.parse(originalDelivery.toString("utf8")), stageCallIds: [] }));
        await absent();
      } finally { await fs.writeFile(path.join(root, INHERITANCE_RECORD_PATH), originalInheritance); await fs.writeFile(path.join(root, MANIFEST_PATH), originalManifest); await fs.writeFile(path.join(root, deliveryPath), originalDelivery); }
    });
  }
  for (const variant of ["changed-body", "stale-pin", "unknown-pin", "failed-read"] as const) await t.test(variant, async () => {
    const op = JSON.parse(originalOp.toString("utf8")) as ToolOpRecord;
    try {
      if (variant === "changed-body") await fs.writeFile(path.join(root, first.path), `${originalBody.toString("utf8")}CHANGED\n`);
      if (variant === "stale-pin") op.result!.outputSha256 = "0".repeat(64);
      if (variant === "unknown-pin") { delete op.result!.outputBytes; delete op.result!.outputSha256; }
      if (variant === "failed-read") op.result!.outcome = "failed";
      await fs.writeFile(path.join(root, first.opPath), JSON.stringify(op)); await absent();
    } finally { await fs.writeFile(path.join(root, first.opPath), originalOp); await fs.writeFile(path.join(root, first.path), originalBody); }
  });
  for (const target of r.targets) assert.equal(one(await r.compose(), target, "program_file").execution, undefined);
});
