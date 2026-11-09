// SYNTHETIC / NOT RESEARCH. Offline scripted providers exercise actual recovery
// interfaces. Only new temporary test tasks are written; no real program is run.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import type { ActivityEntry } from "../../src/lightweight/events.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { sha256 } from "../../src/lightweight/materials.js";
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

const STAGE = "computation_review", SUMMARY_NOTE = "bounded current records summary: ", CORE_NOTE = "bounded core review read result: ";
const reject = () => new ProviderFailure("context_rejected", "HTTP 413: synthetic M121 request rejected", 413);
const readAnswer = (files: readonly string[]) => ({ text: toolBlock(files.map(path => ({ tool: "read_file", path, startLine: 100, endLine: 200 }))), finishReason: "stop" });
const sized = (bytes: number, label: string) => { const start = `SYNTHETIC M121 / NOT RESEARCH ${label}\n`; return start + "x".repeat(bytes - Buffer.byteLength(start) - 1) + "\n"; };
async function atReview(t: TestContext, provider: ScriptedProvider, tools: ScriptedTools, files: readonly string[] = [], options: EngineOptions = {}) {
  const { root } = await newTask(t), store = new FileRunStore(root), prefix = LIGHTWEIGHT_STAGES.slice(0, 19).map(stage => stage.id);
  for (const stageId of prefix) {
    const dir = stageDirectory(stageId), bodyPath = `${dir}/body.md`; await store.writeText(bodyPath, `SYNTHETIC / NOT RESEARCH original ${stageId}; no result validated.\n`);
    await store.writeJson(`${dir}/delivery.json`, { schemaVersion: 1, stageId, stageNumber: prefix.indexOf(stageId) + 1, bodyPath, deliveredAt: "2026-10-14T00:00:00.000Z",
      researchNote: { givenSeparately: false, path: "run/current-research.md" }, issuesAndRevisions: { givenSeparately: false, path: null }, rawAnswerPaths: [], incomplete: false,
      author: null, model: { id: "synthetic-upstream-not-a-model-call" }, localNotes: [], pdf: { status: "pending" }, ...buildStamp(currentBuildIdentity()),
      files: stageId === "program_execution" ? [...files] : [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  }
  for (const file of files) await store.writeText(file, "# SYNTHETIC source placeholder, not executed.\n");
  await store.writeState({ ...(await store.readState()), position: { stageId: STAGE, delivered: prefix }, requestShape: "paths" });
  const engine = await LightweightEngine.open(root, { ...options, provider, tools,
    recordsSummary: async input => sized(20_000, `current local summary for ${input.callId}`),
    materials: { [STAGE]: { level2: [{ stage: "previous", parts: ["files"] }], level3: [] } } });
  return { root, store, engine };
}
async function inventory(root: string, request: ProviderRequest) { return readJson<InputInventory>(root, callPaths(request.callId).inputs); }
async function summary(root: string, request: ProviderRequest) { const entries = (await inventory(root, request)).entries.filter(entry => entry.role === "records_summary"); assert.equal(entries.length, 1); return entries[0]; }
async function outputs(root: string, request: ProviderRequest) { return (await inventory(root, request)).entries.filter(entry => entry.role === "tool_output"); }
async function rounds(root: string) { return (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[STAGE]?.answers.filter(round => !round.refunded).length ?? 0; }
async function originalRead(root: string, callId: string, value: string) {
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(1)); assert.equal(op.result?.outcome, "completed"); assert.ok(op.result?.outputPath);
  assert.equal(await readText(root, op.result.outputPath), value); assert.equal(op.result.outputSha256, sha256(value));
}

test("M121 actual paths 413 releases summary and both read pools; transport retry and truncated continuation keep the release", async t => {
  const file = "stages/19-program_execution/files/neutral-small.py", values = [sized(4_000, "core small original"), sized(700, "ordinary short original")];
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic unchanged returned range.", output: values[number - 1] }));
  const provider = new ScriptedProvider((request, number) => {
    if (number === 1) return readAnswer([file, "sources/unopened-neutral.txt"]);
    if (number === 2) throw reject();
    if (number === 3) throw new ProviderFailure("not_sent", "HTTP 503: synthetic confirmed not processed", 503);
    if (number === 4) return { text: "SYNTHETIC partial review, no science certified.\n", finishReason: "length" };
    assert.equal(number, 5); return syntheticAnswer(request);
  });
  const { root, engine } = await atReview(t, provider, tools, [file], { runtime: { technicalRetryDelaysMs: [0] } });
  const result = await engine.advance(); assert.ok(result.view.position?.delivered.includes(STAGE)); assert.equal(provider.count, 5); assert.equal(tools.count, 2); assert.equal(await rounds(root), 1);
  const rejected = provider.requests[1], oldSummary = await summary(root, rejected), oldSummaryBytes = await readText(root, oldSummary.path), oldReads = await outputs(root, rejected);
  assert.equal(oldSummary.delivery, "provided"); assert.ok(oldSummary.note?.startsWith(SUMMARY_NOTE)); assert.ok(oldReads[0].note?.startsWith(CORE_NOTE));
  assert.deepEqual(oldReads.map(entry => entry.delivery), ["provided", "provided"]);
  for (const request of provider.requests.slice(2)) {
    const meta = await readMeta(root, request.callId); assert.equal(meta.plan?.releaseReadRetention, true);
    const currentSummary = await summary(root, request); assert.equal(currentSummary.delivery, "path_only"); assert.equal(currentSummary.note, undefined);
    assert.ok(!request.requestText.includes(await readText(root, currentSummary.path))); assert.ok(request.requestText.includes("this request path_only"));
    const entries = await outputs(root, request); assert.deepEqual(entries.map(entry => entry.delivery), ["path_only", "path_only"]);
    for (const [index, entry] of entries.entries()) { assert.equal(entry.sha256, oldReads[index].sha256); assert.equal(entry.bytes, oldReads[index].bytes); assert.ok(!request.requestText.includes(values[index])); }
    assert.ok(Buffer.byteLength(request.requestText) < Buffer.byteLength(rejected.requestText)); assert.ok(estimateTokens(request.requestText) < estimateTokens(rejected.requestText));
  }
  assert.equal(await readText(root, oldSummary.path), oldSummaryBytes, "released original summary storage bytes remain intact");
  assert.equal((await readMeta(root, provider.callIds[4])).plan?.purpose, "continuation");
  const activity = await readJsonLines<ActivityEntry>(root, "run/activity.jsonl"); assert.equal(activity.filter(entry => entry.kind === "shrink_resend").length, 1); assert.equal(activity.filter(entry => entry.kind === "technical_retry").length, 1);
  const firstOp = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(1)), secondOp = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(2));
  assert.equal(await readText(root, firstOp.result!.outputPath!), values[0]); assert.equal(await readText(root, secondOp.result!.outputPath!), values[1]);
  await assertRequestRecords(root, provider.requests);
});

test("M121 a fresh tool follow-up after release recalculates current summary and core small-read protection", async t => {
  const files = ["stages/19-program_execution/files/neutral-a.py", "stages/19-program_execution/files/neutral-b.py"], values = [sized(4_000, "first core small"), sized(900, "fresh core small")];
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic saved range.", output: values[number - 1] }));
  const provider = new ScriptedProvider((request, number) => { if (number === 1) return readAnswer([files[0]]); if (number === 2) throw reject(); if (number === 3) return readAnswer([files[1]]); assert.equal(number, 4); return syntheticAnswer(request); });
  const { root, engine } = await atReview(t, provider, tools, files); const result = await engine.advance(); assert.ok(result.view.position?.delivered.includes(STAGE));
  assert.equal((await summary(root, provider.requests[2])).delivery, "path_only");
  const final = provider.requests[3]; assert.equal((await readMeta(root, final.callId)).plan?.releaseReadRetention, undefined); assert.ok((await summary(root, final)).note?.startsWith(SUMMARY_NOTE));
  const entries = await outputs(root, final); assert.deepEqual(entries.map(entry => entry.delivery), ["provided", "provided"]); assert.ok(entries.every(entry => entry.note?.startsWith(CORE_NOTE)));
  for (const value of values) assert.ok(final.requestText.includes(value)); assert.equal(await rounds(root), 2); assert.equal(tools.count, 2);
  await originalRead(root, provider.callIds[0], values[0]); await originalRead(root, provider.callIds[2], values[1]); await assertRequestRecords(root, provider.requests);
});

test("M121 summary-only paths rejection is releasable once; another rejection pauses without a permanent local-summary floor", async t => {
  const tools = new ScriptedTools(() => { throw new Error("No tool should be executed"); });
  const provider = new ScriptedProvider((_request, number) => { assert.ok(number === 1 || number === 2); throw reject(); });
  const { root, engine } = await atReview(t, provider, tools); const result = await engine.advance(); assert.ok(isPause(result.view, "context_rejected"));
  assert.equal(provider.count, 2); assert.equal(tools.count, 0); assert.equal(await rounds(root), 0);
  assert.ok((await summary(root, provider.requests[0])).note?.startsWith(SUMMARY_NOTE)); assert.equal((await summary(root, provider.requests[1])).delivery, "path_only");
  assert.ok(Buffer.byteLength(provider.requests[1].requestText) < Buffer.byteLength(provider.requests[0].requestText));
  assert.ok(estimateTokens(provider.requests[1].requestText) < estimateTokens(provider.requests[0].requestText)); await assertRequestRecords(root, provider.requests);
});

test("M121 summary-role, bytes, SHA and text-type mismatch cannot authorize a real same-paths resend", async t => {
  const tools = new ScriptedTools(() => { throw new Error("No tool should be executed"); });
  const provider = new ScriptedProvider(async (request, number) => {
    assert.equal(number, 1); const inv = await inventory(root, request), original = inv.entries.find(entry => entry.role === "records_summary")!;
    const reason = "synthetic real 413", incompletion = { kind: "rejected_for_length" as const, callId: request.callId, httpStatus: 413 };
    assert.equal(await readRetentionReleaseWouldShrink(store, inv.entries, reason, incompletion), true);
    for (const altered of [{ ...original, bytes: original.bytes! + 1 }, { ...original, sha256: "0".repeat(64) }, { ...original, role: "tool_output" as const }, { ...original, fileType: "data" as const }]) {
      assert.equal(await readRetentionReleaseWouldShrink(store, inv.entries.map(entry => entry.path === original.path ? altered : entry), reason, incompletion), false);
    }
    await store.writeJson(callPaths(request.callId).inputs, { ...inv, entries: inv.entries.map(entry => entry.path === original.path ? { ...entry, sha256: "0".repeat(64) } : entry) });
    throw reject();
  });
  const f = await atReview(t, provider, tools), { root, store } = f; const result = await f.engine.advance(); assert.ok(isPause(result.view, "context_rejected"));
  assert.equal(provider.count, 1); assert.equal(tools.count, 0); const original = await summary(root, provider.requests[0]); assert.equal(Buffer.byteLength(await readText(root, original.path)), 20_000);
});

for (const tampered of [false, true]) test(`finishing-only no-reader paths rejection ${tampered ? "does not release altered evidence" : "releases intact retained evidence once then pauses"}`, async t => {
  const file = "stages/19-program_execution/files/neutral-finish.py", value = sized(4_000, "finishing core read, not science");
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "Synthetic saved reading.", output: value }));
  const provider = new ScriptedProvider(async (request, number) => {
    if (number === 1) return readAnswer([file]);
    const meta = await readMeta(root, request.callId);
    assert.equal(meta.wrapUp, "rounds_exhausted"); assert.deepEqual(meta.offeredTools, []);
    if (number === 2 && tampered) {
      const inv = await inventory(root, request);
      await store.writeJson(callPaths(request.callId).inputs, { ...inv, entries: inv.entries.map(entry =>
        entry.note?.startsWith(SUMMARY_NOTE) || entry.note?.startsWith(CORE_NOTE) ? { ...entry, sha256: "0".repeat(64) } : entry) });
    }
    assert.ok(number <= 3, "no unbounded same-shape retry after the retained evidence is released");
    throw reject();
  });
  const f = await atReview(t, provider, tools, [file]), { root, store } = f;
  assert.equal((await f.engine.setRunSettings({ roundCap: 1, requestLimit: 10, writingReserveRequests: 0 })).rejection, undefined);
  const result = await f.engine.advance(); assert.ok(isPause(result.view, "context_rejected"));
  assert.equal(provider.count, tampered ? 2 : 3); assert.equal(tools.count, 1); assert.equal(await rounds(root), 1);
  assert.equal(result.view.position?.delivered.includes(STAGE), false);
  await originalRead(root, provider.callIds[0], value);
  const activity = await readJsonLines<ActivityEntry>(root, "run/activity.jsonl");
  assert.equal(activity.filter(entry => entry.kind === "shrink_resend").length, tampered ? 0 : 1);
  if (!tampered) {
    const rejected = provider.requests[1], released = provider.requests[2];
    assert.equal((await summary(root, rejected)).delivery, "provided");
    assert.equal((await summary(root, released)).delivery, "path_only");
    assert.equal((await readMeta(root, released.callId)).plan?.releaseReadRetention, true);
    assert.ok(!released.requestText.includes(value));
    assert.ok(Buffer.byteLength(released.requestText) < Buffer.byteLength(rejected.requestText));
    assert.ok(estimateTokens(released.requestText) < estimateTokens(rejected.requestText));
    await assertRequestRecords(root, provider.requests);
  }
});
