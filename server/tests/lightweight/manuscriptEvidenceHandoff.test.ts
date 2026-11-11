import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { executionPaths, outputCopyPath, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readMeta, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const CAP = 96_000, STAGE = "manuscript_review", MODEL = "offline-manuscript-handoff";
const DRAFT = `${stageDirectory("manuscript_draft")}/files/route-study.md`;
const CRITERION = `${stageDirectory("research_target_contract")}/body.md`;
const EXECUTION = `${stageDirectory("program_execution")}/body.md`;
const COMPACT = "working/route-checks.json", OVERSIZED = "working/whole-route-log.csv";
const VERIFIED = "working/verified-route-measurements.txt";
const EARLIER = "working/older-notebook.txt", LATER = "working/route-inspection.py";
const rows = (label: string, count: number) => Array.from({ length: count }, (_unused, index) =>
  `synthetic-${label},row=${index + 1},status=unknown,pin=adc35af033,${"a5e76d9c0f3b12".repeat(4)}
`).join("");

test("an offline manuscript handoff keeps direct execution material and a bounded original last-round stdout return under 96k", async t => {
  const { root } = await newTask(t, { researchNote: "SYNTHETIC / NOT RESEARCH; inventory fixture.\n", roundCap: 2, modelId: MODEL });
  const store = new FileRunStore(root), programs = new FakePrograms();
  const draft = "# Neutral route study\n\n" + rows("draft-object", 120);
  const criterion = "# Frozen neutral acceptance criterion\n\n" + rows("acceptance-criterion", 90);
  const execution = "# Neutral execution handoff\n\n" + rows("original-execution", 90);
  const compact = rows("registered-compact-check", 125);
  const oversized = rows("oversized-side-output", 750);
  const latest = rows("fresh-return-without-artifact", 285);
  const verified = Array.from({ length: 228 }, (_, index) => `synthetic saved measurement ${index + 1}; neutral comparison recorded as unknown with an independent check.\n`).join("");
  assert.ok(Buffer.byteLength(compact) < 16 * 1024);
  assert.ok(Buffer.byteLength(latest) > 16 * 1024);
  assert.ok(Buffer.byteLength(verified) > 16 * 1024);
  assert.ok(Buffer.byteLength(oversized) > 16 * 1024);
  const unrelated = Object.fromEntries(Array.from({ length: 36 }, (_, index) =>
    [`archives/neutral-route-segment-${index}/unrequested-whole-observations.txt`, "n".repeat(16_500)]));
  programs.script = entrypoint => entrypoint === "route-inspection.py" ? { stdout: latest }
    : { stdout: "offline producer\n", files: { "route-checks.json": compact, "whole-route-log.csv": oversized, "verified-route-measurements.txt": verified, ...unrelated } };
  await store.writeText(EARLIER, rows("stale-notebook", 800));
  await store.writeText("working/route-producer.py", "# FakePrograms; there is no external interpreter.\n");
  const roundIds: string[] = [];
  let originalExec: string | undefined;
  const provider = new ScriptedProvider(request => {
    if (request.stageId === "research_target_contract") return { text: criterion, finishReason: "stop" };
    if (request.stageId === "program_execution") {
      if (originalExec) return { text: execution, finishReason: "stop" };
      originalExec = `${request.callId}-op-01`;
      return { text: toolBlock([{ tool: "python", entrypoint: "working/route-producer.py" }]), finishReason: "stop" };
    }
    if (request.stageId === "manuscript_draft") return { text: structuredAnswer({ body: "Synthetic draft cover.\n",
      files: [{ name: "route-study.md", content: draft, manuscript: true }] }), finishReason: "stop" };
    if (request.stageId === STAGE) {
      const round = roundIds.length;
      roundIds.push(request.callId);
      if (round === 0) return { text: toolBlock([
        { tool: "read_file", path: EARLIER, startLine: 1, endLine: 400 },
        { tool: "read_file", path: EARLIER, startLine: 401, endLine: 800 },
        { tool: "read_file", path: OVERSIZED, startLine: 1, endLine: 375 },
        { tool: "read_file", path: OVERSIZED, startLine: 376, endLine: 750 },
        { tool: "read_file", path: outputCopyPath(originalExec!, COMPACT) },
        { tool: "read_file", path: outputCopyPath(originalExec!, VERIFIED), startLine: 1, endLine: 228 },
      ]), finishReason: "stop" };
      if (round === 1) return { text: toolBlock([
        { tool: "write_file", path: LATER, content: "# FakePrograms, output-only readback fixture.\n" },
        { tool: "python", entrypoint: LATER },
      ]), finishReason: "stop" };
    }
    return syntheticAnswer(request);
  });
  const reader = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Neutral fixture must not fetch") });
  const engine = await restart(root, { provider, tools: new CompositeTools([reader, programs.tools()]),
    offeredTools: ["read_file", "write_file", "python"], recordsSummary: async () => "Offline records summary.\n",
    modelLimits: { limits: new Map([[MODEL, { modelId: MODEL, inputTokens: CAP }]]), problems: [] } });
  await engine.setStopBoundary(STAGE);
  await engine.setAuto(true);
  const done = await engine.runAuto(100);
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(roundIds.length, 3);
  assert.equal(programs.spawnCount, 2);
  const [firstRound, lastRound, finishing] = roundIds;
  const finalMeta = await readMeta(root, finishing);
  assert.equal(finalMeta.wrapUp, "rounds_exhausted");
  assert.deepEqual(finalMeta.offeredTools, []);
  const followUp = provider.requests.find(request => request.callId === lastRound)!;
  const sentInventory = await store.readJson<InputInventory>(callPaths(lastRound).inputs);
  assert.equal(sentInventory.limitWalk?.declaredInputTokens, CAP);
  assert.equal(sentInventory.limitWalk?.stillOver, false);
  assert.ok(sentInventory.limitWalk?.steps.includes("directory:unrequested-level-three"));
  const deferred = sentInventory.entries.find(entry => entry.note?.startsWith("Unrequested Manuscript Review follow-up catalog entry:")
    && !followUp.requestText.includes(entry.path));
  assert.ok(deferred, "the actual follow-up defers an unrelated directory entry to the existing inventory");
  await assertRequestRecords(root, provider.requests);
  const lastOpPath = toolRoundPaths(lastRound).op(2);
  const lastOp = await store.readJson<ToolOpRecord>(lastOpPath);
  const returnPath = lastOp.result!.outputPath!;
  const returned = await store.readBytes(returnPath);
  const ended = await store.readJson<ProgramRunRecord>(executionPaths(lastOp.opId).record);
  assert.deepEqual(ended.produced, []);
  assert.equal(lastOp.result?.outputSha256, sha256(returned));
  assert.ok(returned.toString("utf8").includes(latest));

  const state = await store.readState();
  const reviewState = { ...state, position: { ...state.position, stageId: STAGE as typeof STAGE } };
  const baseContext: RequestContext = { plan: finalMeta.plan!, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    roundsUsed: 2, roundCap: 2, toolRounds: [firstRound, lastRound], answerSoFar: [], continuation: null,
    declaredLimit: { modelId: MODEL, inputTokens: CAP }, records: { summaryPath: `${callPaths(finishing).dir}/records-summary.md` } };
  const before = await snapshotTree(root);
  const ordinary = await composeRequest(store, reviewState, lastRound, "offline-handoff", { ...baseContext,
    plan: { purpose: "stage", afterToolRound: firstRound }, offeredTools: ["read_file"], withheld: null, roundsUsed: 1, toolRounds: [firstRound],
    records: { summaryPath: `${callPaths(lastRound).dir}/records-summary.md` } });
  const final = await composeRequest(store, reviewState, finishing, "offline-handoff", baseContext);
  const input = (result: typeof final, relative: string) => {
    const matching = result.inventory.entries.filter(entry => entry.path === relative);
    assert.equal(matching.length, 1, relative); return matching[0];
  };
  for (const result of [ordinary, final]) {
    assert.equal(result.limitWalk?.declaredInputTokens, CAP);
    assert.equal(result.limitWalk?.stillOver, false);
    assert.ok(result.limitWalk!.steps.length, "fixture causes real request pressure");
    for (const relative of [DRAFT, CRITERION]) {
      const bytes = await store.readBytes(relative);
      assert.equal(input(result, relative).delivery, "provided", relative);
      assert.equal(input(result, relative).sha256, sha256(bytes));
      assert.ok(result.text.includes(bytes.toString("utf8")));
    }
    assert.equal(input(result, OVERSIZED).delivery, "path_only");
    assert.ok(!result.text.includes(oversized));
  }
  for (const relative of [EXECUTION, COMPACT]) {
    const bytes = await store.readBytes(relative);
    assert.equal(input(ordinary, relative).delivery, "provided", relative);
    assert.equal(input(ordinary, relative).sha256, sha256(bytes));
    assert.ok(ordinary.text.includes(bytes.toString("utf8")));
  }
  assert.equal(input(final, returnPath).delivery, "provided");
  assert.ok(final.text.includes(returned.toString("utf8")));
  assert.equal(input(final, returnPath).sha256, sha256(returned));
  assert.equal(input(final, lastOpPath).sha256, sha256(await store.readBytes(lastOpPath)));
  assert.equal(final.inventory.entries.filter(entry => entry.role === "tool_result").length, 8);
  assert.ok(final.inventory.entries.some(entry => entry.role === "tool_output" && entry.delivery === "path_only"));

  // Increase unrelated, mandatory context without changing the 96k limit or
  // any saved tool result. The oversized aggregate can yield to an exact
  // requested read of a separate producer-owned snapshot.
  class PressuredStore extends FileRunStore {
    override async readBytes(relative: string): Promise<Buffer> {
      if (relative === "run/current-research.md") return Buffer.from(rows("level-one-pressure", 400));
      return super.readBytes(relative);
    }
  }
  const priorOp = await store.readJson<ToolOpRecord>(toolRoundPaths(firstRound).op(6));
  assert.equal(priorOp.params.path, outputCopyPath(originalExec!, VERIFIED));
  assert.equal(priorOp.result?.outcome, "completed");
  const priorPath = priorOp.result!.outputPath!, priorBody = await store.readBytes(priorPath);
  const pressure = await composeRequest(new PressuredStore(root), reviewState, finishing, "offline-handoff", baseContext);
  assert.equal(pressure.limitWalk?.declaredInputTokens, CAP);
  assert.equal(pressure.limitWalk?.stillOver, false, JSON.stringify(pressure.limitWalk));
  assert.equal(input(pressure, DRAFT).delivery, "provided");
  assert.equal(input(pressure, CRITERION).delivery, "provided");
  assert.equal(input(pressure, returnPath).delivery, "path_only");
  assert.equal(input(pressure, priorPath).delivery, "provided");
  assert.equal(input(pressure, priorPath).sha256, sha256(priorBody));
  assert.ok(pressure.text.includes(priorBody.toString("utf8")));
  assert.match(priorBody.toString("utf8"), /begin lines 1-228 of 228/);
  assert.equal(input(pressure, outputCopyPath(originalExec!, VERIFIED)).delivery, "path_only");

  // A real smaller capacity can release every optional object. A changed saved
  // return never earns verified excerpt status; its recorded bytes are untouched.
  class ChangedReturnStore extends FileRunStore {
    override async readBytes(relative: string): Promise<Buffer> {
      const bytes = await super.readBytes(relative);
      if (relative === returnPath) { const changed = Buffer.from(bytes); changed[0] ^= 1; return changed; }
      return bytes;
    }
  }
  const constrained = { ...baseContext, declaredLimit: { modelId: MODEL, inputTokens: 1 } };
  const tooSmall = await composeRequest(store, reviewState, finishing, "offline-handoff", constrained);
  assert.equal(tooSmall.limitWalk?.stillOver, true);
  assert.equal(input(tooSmall, returnPath).delivery, "path_only");
  const changed = await composeRequest(new ChangedReturnStore(root), reviewState, finishing, "offline-handoff", baseContext);
  assert.match(input(changed, returnPath).note ?? "", /saved output original identity: changed/);
  assert.equal(input(changed, returnPath).delivery, "path_only");
  class ChangedWorkingStore extends FileRunStore {
    override async readBytes(relative: string): Promise<Buffer> {
      const bytes = await super.readBytes(relative);
      if (relative === COMPACT) { const changed = Buffer.from(bytes); changed[0] ^= 1; return changed; }
      return bytes;
    }
  }
  const changedWorking = await composeRequest(new ChangedWorkingStore(root), reviewState, lastRound, "offline-handoff", { ...baseContext,
    plan: { purpose: "stage", afterToolRound: firstRound }, offeredTools: ["read_file"], withheld: null, roundsUsed: 1, toolRounds: [firstRound],
    records: { summaryPath: `${callPaths(lastRound).dir}/records-summary.md` } });
  const keptCompact = outputCopyPath(originalExec!, COMPACT);
  assert.equal(input(changedWorking, keptCompact).delivery, "provided", "a requested locator must not shadow the normal full-copy fallback");
  assert.equal(input(changedWorking, keptCompact).sha256, sha256(compact));
  assert.ok(changedWorking.text.includes(compact));
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
});

test("a read-only manuscript review close keeps exact prior producer ranges with the manuscript and criterion", async t => {
  const { root } = await newTask(t, { roundCap: 2, modelId: MODEL });
  const store = new FileRunStore(root), programs = new FakePrograms();
  const producer = "working/interval-producer.py", output = "working/interval-measurements.txt";
  const ancillary = "working/interval-notes.txt";
  const draft = "# Neutral interval study\n\n" + rows("interval-manuscript", 120);
  const criterion = "# Neutral interval criterion\n\n" + rows("interval-contract", 125);
  const execution = "# Neutral interval execution\n\n" + rows("interval-run", 125);
  const readings = [[51, 100], [121, 170], [191, 240], [261, 310]] as const;
  programs.script = () => ({ stdout: "Offline producer.\n",
    files: { "interval-measurements.txt": rows("recorded-output", 350), "interval-notes.txt": rows("competing-notebook", 550) } });
  await store.writeText(producer, "# FakePrograms; no external interpreter.\n");
  let originalExec: string | undefined;
  const calls: string[] = [];
  const provider = new ScriptedProvider(request => {
    if (request.stageId === "research_target_contract") return { text: criterion, finishReason: "stop" };
    if (request.stageId === "program_execution") {
      if (originalExec) return { text: execution, finishReason: "stop" };
      originalExec = `${request.callId}-op-01`;
      return { text: toolBlock([{ tool: "python", entrypoint: producer }]), finishReason: "stop" };
    }
    if (request.stageId === "manuscript_draft") return { text: structuredAnswer({ body: "Synthetic draft cover.\n",
      files: [{ name: "route-study.md", content: draft, manuscript: true }] }), finishReason: "stop" };
    if (request.stageId === STAGE) {
      calls.push(request.callId);
      const read = ([startLine, endLine]: readonly [number, number]) => ({ tool: "read_file" as const,
        path: outputCopyPath(originalExec!, output), startLine, endLine });
      if (calls.length === 1) return { text: toolBlock(readings.map(read)), finishReason: "stop" };
      if (calls.length === 2) return { text: toolBlock([
        { tool: "read_file", path: outputCopyPath(originalExec!, ancillary), startLine: 1, endLine: 150 },
        read(readings[0]),
      ]), finishReason: "stop" };
    }
    return syntheticAnswer(request);
  });
  const reader = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Neutral fixture must not fetch") });
  const engine = await restart(root, { provider, tools: new CompositeTools([reader, programs.tools()]),
    offeredTools: ["read_file", "python"], recordsSummary: async () => "Offline records summary.\n",
    modelLimits: { limits: new Map([[MODEL, { modelId: MODEL, inputTokens: CAP }]]), problems: [] } });
  await engine.setStopBoundary(STAGE);
  await engine.setAuto(true);
  const done = await engine.runAuto(100);
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(calls.length, 3);
  assert.equal(programs.spawnCount, 1);
  const [first, last, close] = calls;
  const closeMeta = await readMeta(root, close);
  assert.equal(closeMeta.wrapUp, "rounds_exhausted");
  assert.deepEqual(closeMeta.offeredTools, []);
  const expected = await Promise.all([toolRoundPaths(last).op(2), ...[2, 3, 4].map(index => toolRoundPaths(first).op(index))].map(async path => {
    const op = await store.readJson<ToolOpRecord>(path);
    assert.equal(op.result?.outcome, "completed");
    const relative = op.result!.outputPath!, bytes = await store.readBytes(relative);
    assert.equal(sha256(bytes), op.result!.outputSha256);
    return { relative, bytes };
  }));
  const oldRead = await store.readJson<ToolOpRecord>(toolRoundPaths(first).op(1));
  assert.equal(oldRead.result?.outputSha256, sha256(expected[0].bytes));
  const context: RequestContext = { plan: closeMeta.plan!, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    roundsUsed: 2, roundCap: 2, toolRounds: [first, last], answerSoFar: [], continuation: null,
    declaredLimit: { modelId: MODEL, inputTokens: CAP }, records: { summaryPath: `${callPaths(close).dir}/records-summary.md` } };
  const state = await store.readState();
  const reviewState = { ...state, position: { ...state.position, stageId: STAGE as typeof STAGE } };
  const compose = (reader: FileRunStore, overrides: Partial<RequestContext> = {}) =>
    composeRequest(reader, reviewState, close, "offline-handoff", { ...context, ...overrides });
  const before = await snapshotTree(root);
  class PressuredStore extends FileRunStore {
    override async readBytes(relative: string): Promise<Buffer> {
      if (relative === "run/current-research.md") return Buffer.from(rows("interval-mandatory", 120));
      return super.readBytes(relative);
    }
  }
  const result = await compose(new PressuredStore(root));
  const delivery = (inventory: InputInventory, path: string) => inventory.entries.find(entry => entry.path === path);
  assert.equal(result.limitWalk?.stillOver, false, JSON.stringify(result.limitWalk));
  assert.ok(result.limitWalk?.steps.length, "fixture causes request pressure");
  for (const path of [DRAFT, CRITERION, EXECUTION]) {
    const bytes = await store.readBytes(path);
    assert.equal(delivery(result.inventory, path)?.delivery, "provided", path);
    assert.ok(result.text.includes(bytes.toString("utf8")));
  }
  for (const [index, { relative, bytes }] of expected.entries()) {
    assert.match(bytes.toString("utf8"), new RegExp(`begin lines ${readings[index][0]}-${readings[index][1]} of 350`));
    assert.equal(delivery(result.inventory, relative)?.delivery, "provided", relative);
    assert.equal(delivery(result.inventory, relative)?.sha256, sha256(bytes));
    assert.ok(result.text.includes(bytes.toString("utf8")));
  }
  assert.equal(delivery(result.inventory, oldRead.result!.outputPath!)?.delivery, "path_only");
  assert.equal(delivery(result.inventory, outputCopyPath(originalExec!, output))?.delivery, "path_only");
  class ChangedReadStore extends PressuredStore {
    override async readBytes(relative: string): Promise<Buffer> {
      const bytes = await super.readBytes(relative);
      if (relative !== expected[1].relative) return bytes;
      const changed = Buffer.from(bytes);
      changed[0] ^= 1;
      return changed;
    }
  }
  const changed = await compose(new ChangedReadStore(root));
  assert.equal(delivery(changed.inventory, expected[1].relative)?.delivery, "path_only");
  assert.match(delivery(changed.inventory, expected[1].relative)?.note ?? "", /saved output original identity: changed/);
  const squeezed = await compose(store, { declaredLimit: { modelId: MODEL, inputTokens: 1 } });
  assert.equal(squeezed.limitWalk?.stillOver, true);
  for (const { relative } of expected) assert.equal(delivery(squeezed.inventory, relative)?.delivery, "path_only");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
});
