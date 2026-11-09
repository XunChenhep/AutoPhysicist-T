// SYNTHETIC / NOT RESEARCH. Official producer records, linked inheritance and
// SourceTools reads; the scripted provider and FakePrograms call no model/interpreter.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { READING_RECORD_PATH, type ReadingRecord } from "../../src/lightweight/provenance.js";
import { composeRequest, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools, SOURCE_TOOL_NAMES } from "../../src/lightweight/tools/sources.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readMeta, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M277 SUMMARY PACKET / NOT RESEARCH", STAGE = "computation_review";
// Explicit strict material fixture: keep shared long-review packet coverage after20 became light.
const STRICT_REVIEW_MATERIALS = { computation_review: {
  level2: [{ stage: "previous", parts: ["body", "files", "programs"] },
    { stage: "program_data_preparation", parts: ["body", "files", "programs"] },
    ...["programming_plan", "calculation_need_check", "data_contract", "derivation_review", "derivation_execution", "research_target_contract"].map(stage => ({ stage, parts: ["body"] }))],
  level3: [{ stage: "data_intake_validation", parts: ["body"] }],
} };
const FRAMES = ["research_target_contract", "data_contract", "derivation_execution", "programming_plan"] as const;
const reader = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("No neutral fixture may fetch") });
const body = (seed: string, label: string, rows: number, width = 120) => `# ${FIXTURE} ${seed} ${label} BEGIN\n`
  + Array.from({ length: rows }, (_, n) => `# ${label} ${seed} row ${n + 1}; adverse and unknown facts remain; ${"q".repeat(width)}\n`).join("")
  + `# ${FIXTURE} ${seed} ${label} END\n`;
type SavedRead = { target: string; path: string; text: string; op: ToolOpRecord; row: ReadingRecord };

async function fixture(t: TestContext, seed: string, natural: boolean) {
  const { root: originRoot, tasksRoot } = await newTask(t, { researchNote: `${FIXTURE} original question\n`, roundCap: 2 });
  const programs = new FakePrograms();
  const oldMain = `working/${seed}/older_driver.py`, main = `working/${seed}/current_driver.py`, twin = `working/${seed}/unexecuted_twin.py`;
  const oldResult = `working/${seed}/older_observations.csv`, result = `working/${seed}/observations.csv`;
  const oldSource = body(seed, "OLDER_SOURCE", 300), source = body(seed, "CURRENT_SOURCE", 300);
  const oldOutput = body(seed, "OLDER_OUTPUT", 300), output = body(seed, "CURRENT_OUTPUT", 300);
  const noise = Array.from({ length: 12 }, (_, n) => `working/${seed}/auxiliary_${n}.txt`);
  const noiseBodies = noise.map((_name, n) => body(seed, `AUXILIARY_${n}`, 80));
  const boundaryNote = body(seed, "HISTORICAL_BOUNDARY_NAVIGATION", 24, 110);
  const summary = `${FIXTURE}: current mechanical records navigation; no current computation; prior runs remain historical.\n`
    + body(seed, "CURRENT_RECORD_FACTS", 12, 90);
  programs.script = entrypoint => entrypoint === "older_driver.py"
    ? { exit: 0, stdout: `${FIXTURE} older stdout\n`, files: { [`${seed}/older_observations.csv`]: oldOutput } }
    : { exit: 0, stdout: `${FIXTURE} current stdout\n`, stderr: `${FIXTURE} recorded adverse diagnostic\n`,
      files: Object.fromEntries([[`${seed}/observations.csv`, output], ...noise.map((name, n) => [name.slice("working/".length), noiseBodies[n]])]) };
  const upstream = new ScriptedProvider(request => {
    if (!request.requestText.includes("## Tool rounds of this stage")) {
      if (request.stageId === "derivation_execution") return { text: toolBlock([
        { tool: "write_file", path: oldMain, content: oldSource }, { tool: "python", entrypoint: oldMain },
      ]), finishReason: "stop" };
      if (request.stageId === "program_execution") return { text: toolBlock([
        { tool: "write_file", path: twin, content: source }, { tool: "write_file", path: main, content: source }, { tool: "python", entrypoint: main },
      ]), finishReason: "stop" };
    }
    const text = body(seed, request.stageId, FRAMES.includes(request.stageId as typeof FRAMES[number]) ? 100 : 2);
    return { ...syntheticAnswer(request), text: request.stageId === "program_execution"
      ? structuredAnswer({ body: text, note: boundaryNote }) : text };
  });
  const origin = await LightweightEngine.open(originRoot, { provider: upstream, tools: new CompositeTools([reader(), programs.tools()]) });
  await origin.setStopBoundary("program_execution"); await origin.setAuto(true);
  assert.deepEqual((await origin.runAuto(100)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(programs.spawnCount, 2); assert.equal(programs.running.length, 0);
  const originBefore = await snapshotTree(originRoot), modelId = `synthetic-m277-${seed}`, roundCap = natural ? 10 : 8;
  const offeredTools = natural ? [...SOURCE_TOOL_NAMES, "python" as const] : ["read_file" as const];
  const linked = await createLinkedRun(originRoot, { boundaryStageId: "program_execution", modelId, roundCap,
    requestLimit: 20, writingReserveRequests: 0, stopAfterStageId: STAGE }, { tasksRoot });
  assert.ok("taskId" in linked);
  const root = path.join(tasksRoot, linked.taskId), store = new FileRunStore(root);
  const currentRun = linked.record.historicalExecutionEvidence!.runs.find(run => run.stageId === "program_execution")!;
  const olderRun = linked.record.historicalExecutionEvidence!.runs.find(run => run.stageId === "derivation_execution")!;
  const currentRecord = currentRun.files.find(file => file.role === "record")!, receipt = currentRun.files.find(file => file.role === "receipt")!;
  const currentSource = currentRun.files.find(file => file.role === "source")!, olderSource = olderRun.files.find(file => file.role === "source")!;
  const olderRecord = olderRun.files.find(file => file.role === "record")!, foreignReceipt = olderRun.files.find(file => file.role === "receipt")!;
  for (const file of [currentRecord, receipt, currentSource, olderSource, olderRecord, foreignReceipt]) assert.equal(file.available, true);
  const record = await readJson<ProgramRunRecord>(root, currentRecord.path);
  assert.equal(record.entrypoint, main); assert.equal(record.entrypointCopy?.path, currentSource.originPath);
  assert.equal(record.entrypointCopy?.sha256, currentSource.sha256);
  assert.equal(record.entrypointSha256, currentSource.sha256); assert.equal(currentSource.sha256, sha256(source));
  assert.equal(record.produced!.find(file => file.path === result)?.sha256, sha256(output));
  assert.notEqual(currentRun.execId, olderRun.execId);
  const frames = FRAMES.map(stage => `inherited/${stageDirectory(stage)}/body.md`), target = `inherited/${result}`, olderTarget = `inherited/${oldResult}`, twinTarget = `inherited/${twin}`;
  const noiseTargets = noise.map(file => `inherited/${file}`), boundary = linked.record.researchNoteAtBoundary!;
  assert.equal(await store.readText(RESEARCH_NOTE_PATH), "", "linked run's own research note remains empty before its first delivery");
  assert.equal(await store.readText(boundary), boundaryNote);
  const first = [...frames, currentSource.path, target, currentRecord.path, receipt.path,
    olderSource.path, olderTarget, olderRecord.path, foreignReceipt.path, twinTarget];
  const ranges = (startLine: number) => [{ tool: "read_file", path: currentSource.path, startLine, endLine: startLine + 39 },
    { tool: "read_file", path: target, startLine, endLine: startLine + 39 }];
  const provider = new ScriptedProvider((request, number) => {
    const entries: unknown[] = number === 1 ? first.map(path => ({ tool: "read_file", path }))
      : number === 2 ? [...ranges(21), { tool: "read_file", path: receipt.path }, ...noiseTargets.slice(0, 2).map(path => ({ tool: "read_file", path }))]
        : number === 3 ? [...noiseTargets.map(path => ({ tool: "read_file", path })), { tool: "read_file", path: olderSource.path }, { tool: "read_file", path: foreignReceipt.path }]
          : number === 4 ? [...ranges(71), { tool: "read_file", path: receipt.path }, { tool: "read_file", path: noiseTargets[3] }]
            : number === 5 ? [...noiseTargets.map(path => ({ tool: "read_file", path })), { tool: "read_file", path: olderSource.path }, { tool: "read_file", path: olderTarget }, { tool: "read_file", path: foreignReceipt.path }]
              : number === 6 ? [...ranges(21), { tool: "read_file", path: foreignReceipt.path }, ...noiseTargets.slice(6, 8).map(path => ({ tool: "read_file", path }))]
                : number === 7 ? [...ranges(71), { tool: "read_file", path: receipt.path }, { tool: "read_file", path: olderTarget }]
                  : number === 8 ? [...ranges(121), { tool: "read_file", path: receipt.path }, { tool: "read_file", path: `calls/${request.callId}/records-summary.md` }] : [];
    if (number <= 8) return { text: toolBlock(entries, `${FIXTURE} round ${number}; retained older assessment only, not evidence. ${"h".repeat(12_000)}\n`), finishReason: "stop" };
    assert.equal(number, 9, "eight official read rounds followed by one normal final request");
    return syntheticAnswer(request);
  });
  const engine = await restart(root, { provider, tools: natural ? new CompositeTools([reader(), programs.tools()]) : reader(), offeredTools, materials: STRICT_REVIEW_MATERIALS,
    recordsSummary: async () => summary, modelLimits: { limits: new Map([[modelId, { modelId, inputTokens: 250_000 }]]), problems: [] } });
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.count, 9); assert.equal(programs.spawnCount, 2); assert.equal(programs.running.length, 0);
  const final = provider.requests.at(-1)!, meta = await readMeta(root, final.callId), inventory = await readJson<InputInventory>(root, callPaths(final.callId).inputs);
  assert.equal(meta.wrapUp, natural ? null : "rounds_exhausted"); assert.deepEqual(meta.offeredTools, natural ? offeredTools : []);
  assert.equal(inventory.limitWalk?.stillOver, false); assert.ok(inventory.limitWalk!.steps.length > 0, "the fixture exercises real declared-capacity pressure");
  const reading = (await store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord), reads: SavedRead[] = [];
  for (const callId of provider.callIds.slice(0, 8)) for (const row of reading.filter(item => item.opId.startsWith(`${callId}-op-`))) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(Number(row.opId.slice(row.opId.lastIndexOf("-") + 1))));
    assert.equal(op.tool, "read_file"); assert.equal(op.result?.outcome, "completed"); assert.equal(op.params.path, row.path);
    assert.equal(reading.filter(other => other.opId === op.opId).length, 1);
    const saved = op.result!.outputPath!, text = await store.readText(saved); assert.equal(op.result!.outputSha256, sha256(text));
    assert.equal(op.result!.outputBytes, Buffer.byteLength(text)); assert.equal(row.sha256, sha256(await store.readBytes(row.path)));
    reads.push({ target: row.path, path: saved, text, op, row });
  }
  assert.ok(reads.length >= 60); assert.ok(new Set(reads.map(read => read.target)).size >= 25);
  await assertRequestRecords(root, provider.requests);
  assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(originRoot)), [], "no source task/results are edited by its consumer");
  const state = await store.readState(), context: RequestContext = { materialOverrides: STRICT_REVIEW_MATERIALS,
    plan: natural ? { purpose: "stage" } : { purpose: "wrapup", wrapUpReason: "rounds_exhausted" },
    offeredTools: natural ? offeredTools : [], withheld: natural ? null : { reason: "rounds_exhausted" }, roundsUsed: 8, roundCap,
    toolRounds: provider.callIds.slice(0, 8), answerSoFar: [], continuation: null,
    records: { summaryPath: `calls/${final.callId}/records-summary.md` }, declaredLimit: { modelId, inputTokens: 250_000 },
  };
  const compose = (changes: Partial<RequestContext>) => composeRequest(store, { ...state, position: { ...state.position, stageId: STAGE, delivered: [] } },
    final.callId, "synthetic-m277-independent-compose", { ...context, ...changes });
  return { root, store, provider, programs, final, inventory, meta, frames, boundary, boundaryNote, summary, record, currentRecord, receipt,
    currentSource, source, target, output, olderSource, oldSource, olderTarget, oldOutput, twinTarget, twin,
    olderRecord, foreignReceipt, olderRun, currentRun, reads, context, compose };
}

function entriesAt(entries: readonly InputEntry[], target: string) { return entries.filter(entry => entry.path === target); }
function hasOriginalBody(f: Awaited<ReturnType<typeof fixture>>, target: string, text: string, whole: boolean,
  candidate = { text: f.final.requestText, inventory: f.inventory }): boolean {
  if (entriesAt(candidate.inventory.entries, target).some(entry => entry.delivery === "provided" && entry.bytes === Buffer.byteLength(text) && entry.sha256 === sha256(text))
    && candidate.text.includes(text)) return true;
  return f.reads.filter(read => read.target === target && (!whole || read.row.startLine === 1 && read.row.endLine === read.row.totalLines))
    .some(read => candidate.inventory.entries.some(entry => entry.role === "tool_output" && entry.path === read.path && entry.delivery === "provided"
      && entry.sha256 === sha256(read.text) && entry.bytes === Buffer.byteLength(read.text)) && candidate.text.includes(read.text));
}

for (const [seed, natural] of [["cedar_kite", false], ["silver_fern", true]] as const) {
  test(`M277 ${seed}: eight-round ${natural ? "natural" : "forced"} review keeps summary navigation and a coherent original evidence packet`, async t => {
    const f = await fixture(t, seed, natural);
    await t.test("final serialized request jointly contains source, matching output, original receipt and separate frames", async () => {
      assert.ok(hasOriginalBody(f, f.currentSource.path, f.source, false), "a real original source snapshot/range must survive in this exact final request");
      assert.ok(hasOriginalBody(f, f.target, f.output, false), "its corresponding output/range must survive in this exact final request");
      assert.ok(hasOriginalBody(f, f.receipt.path, await f.store.readText(f.receipt.path), true), "the matching original receipt must survive complete, not a portable ledger or other run");
      for (const target of f.frames) assert.ok(hasOriginalBody(f, target, await f.store.readText(target), true), `the actual independent contract/plan frame stays available: ${target}`);
      assert.equal(f.record.entrypointSha256, f.currentSource.sha256); assert.equal(f.record.operation.callId, f.currentRun.callId);
      assert.equal(f.record.produced!.find(file => `inherited/${file.path}` === f.target)?.sha256, sha256(f.output));
      assert.equal(entriesAt(f.inventory.entries, f.currentSource.path)[0]?.execution, undefined, "historical source supply never becomes this task's execution");
    });
    await t.test("existing historical boundary note and current mechanical records are navigation, not a rewritten current result", async () => {
      assert.ok(entriesAt(f.inventory.entries, f.boundary).some(entry => entry.delivery === "provided" && entry.sha256 === sha256(f.boundaryNote))
        && f.final.requestText.includes(f.boundaryNote), "existing boundary research-note bytes must actually be supplied with historical ownership");
      assert.ok(f.final.requestText.includes("inherited from"));
      const current = entriesAt(f.inventory.entries, `calls/${f.final.callId}/records-summary.md`);
      assert.ok(current.some(entry => entry.delivery === "provided") && f.final.requestText.includes(f.summary));
      assert.equal(await f.store.readText(RESEARCH_NOTE_PATH), "", "summary navigation cannot rewrite the linked run's own initial research note");
      assert.ok(f.inventory.entries.some(entry => entry.role === "research_note" && entry.bytes === 0));
    });
    await t.test("foreign producer receipt keeps its own identity and cannot replace the packet's original receipt", async () => {
      const foreign = await f.store.readText(f.foreignReceipt.path), correct = await f.store.readText(f.receipt.path);
      assert.notEqual(f.foreignReceipt.sha256, f.receipt.sha256); assert.notEqual(f.olderRun.execId, f.currentRun.execId);
      const prior = await readJson<ProgramRunRecord>(f.root, f.olderRecord.path); assert.notEqual(prior.operation.callId, f.record.operation.callId);
      assert.equal(sha256(foreign), f.foreignReceipt.sha256); assert.equal(sha256(correct), f.receipt.sha256);
      for (const entry of entriesAt(f.inventory.entries, f.foreignReceipt.path)) {
        if (entry.sha256 === null) assert.ok(entry.delivery === "path_only" || entry.delivery === "missing", "unloaded native references remain explicitly unknown");
        else assert.equal(entry.sha256, f.foreignReceipt.sha256);
        assert.equal(entry.execution, undefined);
      }
      assert.ok(hasOriginalBody(f, f.receipt.path, correct, true), "a different genuine run's proof is not substituted for this producer");
      assert.equal((await f.store.readText(f.receipt.path)), correct);
    });
    await t.test("a genuinely read same-SHA write-only twin keeps its own identity without an execution claim", async () => {
      assert.equal(sha256(await f.store.readBytes(f.twinTarget)), f.currentSource.sha256);
      const twinRead = f.reads.find(read => read.target === f.twinTarget)!;
      assert.ok(twinRead, "the different registered source is read by the official file tool");
      assert.equal(twinRead.row.sha256, f.currentSource.sha256);
      assert.equal(twinRead.row.startLine, 1); assert.equal(twinRead.row.endLine, twinRead.row.totalLines);
      const prior = await readJson<ProgramRunRecord>(f.root, f.olderRecord.path);
      assert.notEqual(f.record.entrypoint, f.twin); assert.notEqual(prior.entrypoint, f.twin);
      assert.notEqual(f.record.entrypointCopy?.path, f.twinTarget);
      assert.ok(!f.currentRun.files.some(file => file.role === "source" && file.path === f.twinTarget), "same SHA does not make a write-only alias the archived executed entrypoint");
      const entries = entriesAt(f.inventory.entries, f.twinTarget);
      assert.ok(entries.length); assert.ok(entries.every(entry => entry.role === "model_file" && entry.execution === undefined));
      assert.ok(hasOriginalBody(f, f.currentSource.path, f.source, false), "the actual original producer snapshot remains independently required");
      assert.equal(f.programs.spawnCount, 2);
    });
    if (!natural) await t.test("realistic intermediate capacity retains one complete producer packet rather than splitting or dropping both", async () => {
      const correct = await f.store.readText(f.receipt.path), older = await f.store.readText(f.foreignReceipt.path);
      const bodies = new Map(await Promise.all(f.frames.map(async target => [target, await f.store.readText(target)] as const)));
      const visible = (value: Awaited<ReturnType<typeof f.compose>>) => {
        const current = hasOriginalBody(f, f.currentSource.path, f.source, false, value) && hasOriginalBody(f, f.target, f.output, false, value)
          && hasOriginalBody(f, f.receipt.path, correct, true, value);
        const prior = hasOriginalBody(f, f.olderSource.path, f.oldSource, false, value) && hasOriginalBody(f, f.olderTarget, f.oldOutput, false, value)
          && hasOriginalBody(f, f.foreignReceipt.path, older, true, value);
        const frame = [...bodies].every(([target, body]) => hasOriginalBody(f, target, body, true, value));
        const navigation = value.inventory.entries.some(entry => entry.path === f.boundary && entry.delivery === "provided"
          && entry.sha256 === sha256(f.boundaryNote)) && value.text.includes(f.boundaryNote);
        return { current, prior, frame, navigation, any: (current || prior) && frame && navigation };
      };
      let low = 1, high = 250_000;
      const roomy = await f.compose({ declaredLimit: { modelId: f.context.declaredLimit!.modelId, inputTokens: high } });
      const initial = visible(roomy); assert.equal(initial.current && initial.prior && initial.frame && initial.navigation, true,
        "both minimal source/output/original-receipt combinations fit under the original capacity; not every auxiliary output is required in one packet");
      // Find the observed capacity boundary from real complete request renderings,
      // not private ranking names, inferred per-file sums or an invented quota.
      while (high - low > 1) {
        const middle = Math.floor((high + low) / 2);
        const trial = await f.compose({ declaredLimit: { modelId: f.context.declaredLimit!.modelId, inputTokens: middle } });
        if (visible(trial).any) high = middle; else low = middle;
      }
      const narrow = await f.compose({ declaredLimit: { modelId: f.context.declaredLimit!.modelId, inputTokens: high } });
      const found = visible(narrow);
      assert.ok(high > 1 && high < 250_000, "exercise a realistic interior capacity, not the one-token release case");
      assert.equal(narrow.limitWalk?.stillOver, false); assert.ok(narrow.limitWalk!.estimatedTokens <= high);
      assert.equal(found.frame && found.navigation, true); assert.equal(found.current || found.prior, true);
      assert.equal(found.current && found.prior, false, "one existing packet must survive intact when the two cannot stay together");
      assert.equal(await f.store.readText(RESEARCH_NOTE_PATH), "");
    });
    await t.test("tiny input capacity remains truthful and every retained member can be released", async () => {
      const tiny = await f.compose({ declaredLimit: { modelId: f.context.declaredLimit!.modelId, inputTokens: 1 } });
      assert.equal(tiny.limitWalk?.stillOver, true); assert.equal(tiny.limitWalk?.declaredInputTokens, 1);
      assert.ok(!hasOriginalBody(f, f.currentSource.path, f.source, false, tiny));
      assert.ok(!hasOriginalBody(f, f.receipt.path, await f.store.readText(f.receipt.path), true, tiny));
      assert.ok(tiny.inventory.entries.filter(entry => entry.role === "tool_output").every(entry => entry.delivery !== "provided"));
      assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
      assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
      assert.equal(f.provider.count, 9); assert.equal(f.programs.spawnCount, 2); assert.equal(f.programs.running.length, 0);
    });
  });
}
