// SYNTHETIC / NOT RESEARCH. Exercise real recovery interfaces with offline scripted providers.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { callPaths, type InputEntry, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import type { ActivityEntry } from "../../src/lightweight/events.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { readRetentionReleaseWouldShrink } from "../../src/lightweight/request.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { ProviderFailure, type ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, isPause, newTask, readJson, readJsonLines, readMeta, readText } from "./helpers/taskFixture.js";

const STAGE = "computation_review";
const MEDIUM_NOTE = "bounded core review read result: ";
const SHORT_NOTE = "bounded verbatim read result: ";
const REJECT = () => new ProviderFailure("context_rejected", "HTTP 413: synthetic review request too large", 413);
const readAnswer = (paths: readonly string[]) => ({ text: toolBlock(paths.map(path => ({ tool: "read_file", path }))), finishReason: "stop" });
const value = (bytes: number, label: string) => {
  const head = `SYNTHETIC / NOT RESEARCH - ${label}\n`;
  return `${head}${"x".repeat(bytes - Buffer.byteLength(head) - 1)}\n`;
};
const entryOutputs = async (root: string, request: ProviderRequest) =>
  (await readJson<InputInventory>(root, callPaths(request.callId).inputs)).entries.filter(entry => entry.role === "tool_output");

async function reviewAtPaths(t: TestContext, provider: ScriptedProvider, tools: ScriptedTools,
  files: readonly string[], options: EngineOptions = {}) {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const prefix = LIGHTWEIGHT_STAGES.slice(0, 19).map(stage => stage.id);
  for (const stageId of prefix) {
    const dir = stageDirectory(stageId), bodyPath = `${dir}/body.md`;
    await store.writeText(bodyPath, `SYNTHETIC / NOT RESEARCH: unvalidated original ${stageId}.\n`);
    await store.writeJson(`${dir}/delivery.json`, { schemaVersion: 1, stageId, stageNumber: prefix.indexOf(stageId) + 1,
      bodyPath, deliveredAt: "2026-10-14T00:00:00.000Z", researchNote: { givenSeparately: false, path: "run/current-research.md" },
      issuesAndRevisions: { givenSeparately: false, path: null }, rawAnswerPaths: [], incomplete: false,
      author: null, model: { id: "synthetic-upstream-not-a-model-call" }, localNotes: [], pdf: { status: "pending" },
      ...buildStamp(currentBuildIdentity()), files: stageId === "program_execution" ? [...files] : [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  }
  for (const file of files) await store.writeText(file, "# SYNTHETIC source placeholder; no execution or science certified.\n");
  await store.writeState({ ...(await store.readState()), position: { stageId: STAGE, delivered: prefix }, requestShape: "paths" });
  const engine = await LightweightEngine.open(root, { ...options, provider, tools,
    materials: { [STAGE]: { level2: [{ stage: "previous", parts: ["files"] }], level3: [] } } });
  return { root, store, engine };
}

async function assertSavedOriginal(root: string, callId: string, position: number, original: string): Promise<void> {
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(position));
  assert.equal(op.result?.outcome, "completed");
  assert.ok(op.result?.outputPath);
  assert.equal(await readText(root, op.result.outputPath), original);
}

async function countedRounds(root: string): Promise<number> {
  return (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[STAGE]?.answers.filter(round => !round.refunded).length ?? 0;
}

test("M119 medium review residency: real paths 413 releases both pools once and remains released through a truncated continuation", async t => {
  const files = ["stages/19-program_execution/files/neutral.py", "sources/short.txt"];
  const values = [value(23_000, "MEDIUM RANGE ORIGINAL"), value(1_000, "SMALL ORIGINAL")];
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic saved read range.", output: values[number - 1] }));
  const provider = new ScriptedProvider((request, number) => {
    if (number <= 2) return readAnswer([files[number - 1]]);
    if (number === 3) throw REJECT();
    if (number === 4) return { text: "SYNTHETIC incomplete review only.\n", finishReason: "length" };
    assert.equal(number, 5);
    return syntheticAnswer(request);
  });
  const { root, engine } = await reviewAtPaths(t, provider, tools, [files[0]]);
  const result = await engine.advance();
  assert.ok(result.view.position?.delivered.includes(STAGE), JSON.stringify({ machine: result.view.machine, position: result.view.position, calls: provider.count }));
  assert.equal(provider.count, 5);
  assert.equal(tools.count, 2);
  assert.equal(await countedRounds(root), 2, "shrink and truncation recovery do not create tool rounds");
  const rejected = provider.requests[2], original = await entryOutputs(root, rejected);
  assert.deepEqual(original.map(entry => entry.delivery), ["provided", "provided"]);
  assert.ok(original[0].note?.startsWith(MEDIUM_NOTE));
  assert.ok(original[1].note?.startsWith(SHORT_NOTE));
  for (const [index, entry] of original.entries()) {
    assert.ok(rejected.requestText.includes(values[index]));
    assert.equal(entry.ranges, undefined, "saved read rendering is not falsely reinterpreted as source-full bytes");
  }
  for (const request of provider.requests.slice(3)) {
    const entries = await entryOutputs(root, request);
    assert.deepEqual(entries.map(entry => entry.delivery), ["path_only", "path_only"]);
    assert.ok((await readMeta(root, request.callId)).plan?.releaseReadRetention);
    for (const [index, entry] of entries.entries()) {
      assert.equal(entry.sha256, original[index].sha256);
      assert.equal(entry.bytes, original[index].bytes);
      assert.ok(request.requestText.includes(entry.path));
      assert.ok(!request.requestText.includes(values[index]));
    }
    assert.ok(Buffer.byteLength(request.requestText) < Buffer.byteLength(rejected.requestText));
    assert.ok(estimateTokens(request.requestText) < estimateTokens(rejected.requestText));
  }
  assert.equal((await readMeta(root, provider.callIds[4])).plan?.purpose, "continuation");
  assert.equal((await readJsonLines<ActivityEntry>(root, "run/activity.jsonl")).filter(entry => entry.kind === "shrink_resend").length, 1);
  for (const [index, callId] of provider.callIds.slice(0, 2).entries()) await assertSavedOriginal(root, callId, 1, values[index]);
  await assertRequestRecords(root, provider.requests);
});

test("M119 medium review residency: another real paths rejection pauses rather than silently retaining a permanent core floor", async t => {
  const file = "stages/19-program_execution/files/neutral.py", original = value(23_000, "RELEASABLE MEDIUM");
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "Synthetic range read.", output: original }));
  const provider = new ScriptedProvider((_request, number) => {
    if (number === 1) return readAnswer([file]);
    assert.ok(number === 2 || number === 3);
    throw REJECT();
  });
  const { root, engine } = await reviewAtPaths(t, provider, tools, [file]);
  const result = await engine.advance();
  assert.ok(isPause(result.view, "context_rejected"), JSON.stringify({ machine: result.view.machine, calls: provider.count }));
  assert.equal(provider.count, 3);
  assert.equal(tools.count, 1);
  assert.equal(await countedRounds(root), 1);
  assert.equal((await entryOutputs(root, provider.requests[1]))[0].delivery, "provided");
  assert.equal((await entryOutputs(root, provider.requests[2]))[0].delivery, "path_only");
  await assertSavedOriginal(root, provider.callIds[0], 1, original);
  await assertRequestRecords(root, provider.requests);
});

test("M119 medium review residency: a fresh tool follow-up recalculates residency after the explicit release resend", async t => {
  const files = ["stages/19-program_execution/files/neutral-a.py", "stages/19-program_execution/files/neutral-b.py"];
  const values = [value(18_000, "FIRST MEDIUM"), value(19_000, "SECOND MEDIUM")];
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic range read.", output: values[number - 1] }));
  const provider = new ScriptedProvider((request, number) => {
    if (number === 1) return readAnswer([files[0]]);
    if (number === 2) throw REJECT();
    if (number === 3) return readAnswer([files[1]]);
    assert.equal(number, 4);
    return syntheticAnswer(request);
  });
  const { root, engine } = await reviewAtPaths(t, provider, tools, files);
  const result = await engine.advance();
  assert.ok(result.view.position?.delivered.includes(STAGE), JSON.stringify({ machine: result.view.machine, calls: provider.count }));
  assert.equal((await entryOutputs(root, provider.requests[2]))[0].delivery, "path_only");
  const final = provider.requests[3], entries = await entryOutputs(root, final);
  assert.equal((await readMeta(root, final.callId)).plan?.releaseReadRetention, undefined);
  assert.deepEqual(entries.map(entry => entry.delivery), ["provided", "provided"]);
  for (const [index, entry] of entries.entries()) {
    assert.ok(entry.note?.startsWith(MEDIUM_NOTE));
    assert.ok(final.requestText.includes(values[index]));
  }
  assert.equal(tools.count, 2);
  assert.equal(await countedRounds(root), 2);
  await assertRequestRecords(root, provider.requests);
});

test("M119 medium review residency: saved-output hash and byte mismatch cannot prove a same-paths resend", async t => {
  const file = "stages/19-program_execution/files/neutral.py", original = value(23_000, "SHA VERIFIED MEDIUM");
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "Synthetic range read.", output: original }));
  const provider = new ScriptedProvider(async (request, number) => {
    if (number === 1) return readAnswer([file]);
    assert.equal(number, 2);
    const inventory = await store.readJson<InputInventory>(callPaths(request.callId).inputs);
    const entries = inventory.entries.filter(entry => entry.role === "tool_output");
    assert.ok(entries[0].note?.startsWith(MEDIUM_NOTE));
    const reason = "synthetic actual 413", incompletion = { kind: "rejected_for_length" as const, callId: request.callId, httpStatus: 413 };
    assert.equal(await readRetentionReleaseWouldShrink(store, inventory.entries, reason, incompletion), true);
    assert.equal(await readRetentionReleaseWouldShrink(store, inventory.entries.map(entry => entry.role === "tool_output" ? { ...entry, bytes: entry.bytes! + 1 } : entry), reason, incompletion), false);
    assert.equal(await readRetentionReleaseWouldShrink(store, inventory.entries.map(entry => entry.role === "tool_output" ? { ...entry, sha256: "0".repeat(64) } : entry), reason, incompletion), false);
    await store.writeJson(callPaths(request.callId).inputs, { ...inventory,
      entries: inventory.entries.map(entry => entry.role === "tool_output" ? { ...entry, sha256: "0".repeat(64) } : entry) });
    throw REJECT();
  });
  const f = await reviewAtPaths(t, provider, tools, [file]);
  const store = f.store;
  const result = await f.engine.advance();
  assert.ok(isPause(result.view, "context_rejected"), JSON.stringify({ machine: result.view.machine, calls: provider.count }));
  assert.equal(provider.count, 2);
  assert.equal(tools.count, 1);
  await assertSavedOriginal(f.root, provider.callIds[0], 1, original);
});

test("M119 mixed review pools: sixteen medium and sixteen short saved reads have a real recoverable 32-identity inventory", async t => {
  const files = Array.from({ length: 32 }, (_unused, index) => `stages/19-program_execution/files/neutral-${index}.py`);
  const values = files.map((_unused, index) => value(index < 16 ? 9_000 : 600, `SEPARATE IDENTITY ${index}`));
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic range read.", output: values[number - 1] }));
  const provider = new ScriptedProvider((request, number) => {
    if (number === 1) return readAnswer(files);
    if (number === 2) throw REJECT();
    assert.equal(number, 3);
    return syntheticAnswer(request);
  });
  const { root, engine } = await reviewAtPaths(t, provider, tools, files);
  const result = await engine.advance();
  assert.ok(result.view.position?.delivered.includes(STAGE), JSON.stringify({ machine: result.view.machine, calls: provider.count }));
  const rejected = await entryOutputs(root, provider.requests[1]);
  assert.equal(rejected.length, 32);
  assert.equal(rejected.filter(entry => entry.note?.startsWith(MEDIUM_NOTE)).length, 16);
  assert.equal(rejected.filter(entry => entry.note?.startsWith(SHORT_NOTE)).length, 16);
  const released = await entryOutputs(root, provider.requests[2]);
  assert.deepEqual(released.map(entry => entry.delivery), Array<InputEntry["delivery"]>(32).fill("path_only"));
  assert.equal(tools.count, 32);
  assert.equal(await countedRounds(root), 1);
  await assertRequestRecords(root, provider.requests);
});
