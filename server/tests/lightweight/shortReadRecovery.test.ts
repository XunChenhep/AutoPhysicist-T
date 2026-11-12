// Engineering-only fixtures: no provider network, real API, source retrieval or scientific data.
// M76: an actual length rejection may release bounded read results, but only when the saved
// originals and the complete disclosure/listing prove a smaller request. Resends are not rounds.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths, type InputEntry, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import type { ActivityEntry, RunEvent } from "../../src/lightweight/events.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { readRetentionReleaseWouldShrink, type StageIncompletion } from "../../src/lightweight/request.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { ProviderFailure, type ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, isPause, newTask, readDelivery, readJson, readJsonLines, readMeta, readState, readText } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const RESIDENT_NOTE = "bounded verbatim read result: ";
const inventoryOf = (root: string, request: ProviderRequest) => readJson<InputInventory>(root, callPaths(request.callId).inputs);
const outputsOf = async (root: string, request: ProviderRequest) => (await inventoryOf(root, request)).entries.filter(entry => entry.role === "tool_output");
const lengthRejection = () => new ProviderFailure("context_rejected", "HTTP 413: synthetic request too large", 413);
const guardRefusal = () => new ProviderFailure("context_rejected", "Transport guard: synthetic request was not sent.", undefined,
  { transportGuard: true, localRefusal: true });
const readAnswer = (path: string) => ({ text: toolBlock([{ tool: "read_file", path }]), finishReason: "stop" });

function fixture(bytes: number, label: string): string {
  const prefix = `SYNTHETIC READ ${label} - NOT RESEARCH\n`;
  assert.ok(Buffer.byteLength(prefix) < bytes);
  const output = `${prefix}${"x".repeat(bytes - Buffer.byteLength(prefix) - 1)}\n`;
  assert.equal(Buffer.byteLength(output), bytes);
  return output;
}

/** A synthetic empty task already at the smallest shape; all operations below use the real engine. */
async function atPaths(t: TestContext, provider: ScriptedProvider, tools: ScriptedTools, options: EngineOptions = {}) {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  await store.writeState({ ...(await readState(root)), requestShape: "paths" });
  const engine = await LightweightEngine.open(root, { ...options, provider, tools });
  return { root, store, engine };
}

async function roundsUsed(root: string): Promise<number> {
  const rounds = await readJson<RoundsFile>(root, "run/rounds.json");
  return (rounds.byStage[FIRST]?.answers ?? []).filter(round => !round.refunded).length;
}

function assertResident(entries: readonly InputEntry[], values: readonly string[], request: ProviderRequest): void {
  assert.equal(entries.length, values.length);
  for (const [index, entry] of entries.entries()) {
    assert.equal(entry.delivery, "provided");
    assert.ok(entry.note?.startsWith(RESIDENT_NOTE), `${entry.path} is explicitly a bounded verbatim read result`);
    assert.ok(request.requestText.includes(values[index]), `${entry.path} remains verbatim, including earlier rounds`);
  }
}

async function assertOriginals(root: string, toolCallIds: readonly string[], values: readonly string[]): Promise<void> {
  for (const [index, callId] of toolCallIds.entries()) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(1));
    assert.equal(op.status, "result_saved");
    assert.deepEqual(op.history.map(item => item.status), ["prepared", "running", "result_saved"]);
    assert.equal(op.result?.outcome, "completed");
    assert.ok(op.result?.outputPath);
    assert.equal(await readText(root, op.result.outputPath), values[index], "releasing the request never rewrites the saved original");
  }
}

for (const [name, reject] of [["API 413", lengthRejection], ["local transport guard", guardRefusal]] as const) {
  for (const rejectAgain of [false, true]) {
    test(`paths retention after ${name}: two read rounds stay visible, one verified release ${rejectAgain ? "then pauses on another refusal" : "delivers with fewer bytes and estimated tokens"}`, async t => {
      const values = [fixture(6_200, "FIRST ROUND"), fixture(1_000, "SECOND ROUND")];
      const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic read completed.", output: values[number - 1] }));
      const provider = new ScriptedProvider((request, number) => {
        if (number <= 2) return readAnswer(`sources/synthetic-${number}.txt`);
        if (number === 3 || (rejectAgain && number === 4)) throw reject();
        assert.equal(number, 4, "the smallest shape gets at most one release resend");
        return syntheticAnswer(request);
      });
      const { root, store, engine } = await atPaths(t, provider, tools);
      const result = await engine.advance();
      assert.equal(provider.count, 4);
      assert.equal(tools.count, 2, "neither a rejection nor its resend repeats a read operation");
      assert.equal(await roundsUsed(root), 2, "a shrink resend is not a supplementary round");
      assertResident(await outputsOf(root, provider.requests[1]), [values[0]], provider.requests[1]);
      const rejected = provider.requests[2], released = provider.requests[3];
      const originals = await outputsOf(root, rejected);
      assertResident(originals, values, rejected);
      const incompletion: StageIncompletion = { kind: "rejected_for_length", callId: rejected.callId,
        ...(name === "API 413" ? { httpStatus: 413 } : { transportGuard: true }) };
      assert.equal(await readRetentionReleaseWouldShrink(store, (await inventoryOf(root, rejected)).entries,
        `the request of call ${rejected.callId} was rejected for its length`, incompletion), true);
      assert.equal((await inventoryOf(root, rejected)).requestShape, "paths");
      assert.equal((await inventoryOf(root, released)).requestShape, "paths", "this is a real same-shape recovery, not another ladder level");
      const releasedEntries = await outputsOf(root, released);
      assert.equal(releasedEntries.length, 2);
      for (const [index, entry] of releasedEntries.entries()) {
        assert.equal(entry.delivery, "path_only");
        assert.equal(entry.note?.startsWith(RESIDENT_NOTE), false);
        assert.equal(entry.bytes, originals[index].bytes);
        assert.equal(entry.sha256, originals[index].sha256);
        assert.ok(released.requestText.includes(entry.path), "the omitted output is listed by its saved path");
        assert.ok(!released.requestText.includes(values[index]), "no falsely complete payload remains");
      }
      assert.match(released.requestText, /Materials not provided complete in this request/);
      assert.ok(released.requestText.includes(rejected.callId), "the rejection disclosure accompanies the listing");
      assert.ok(Buffer.byteLength(released.requestText) < Buffer.byteLength(rejected.requestText), "the actual saved/sent resend is smaller including all overhead");
      assert.ok(estimateTokens(released.requestText) < estimateTokens(rejected.requestText), "the actual resend's local estimate also falls");
      const releasedMeta = await readMeta(root, released.callId);
      assert.equal(releasedMeta.plan?.releaseReadRetention, true);
      assert.deepEqual(releasedMeta.plan?.resendOf, { callId: rejected.callId, reason: "shrink", attempt: 2 });
      for (const request of provider.requests.slice(2, rejectAgain ? 4 : 3)) {
        const meta = await readMeta(root, request.callId);
        assert.equal(meta.status, "no_response_confirmed");
        assert.equal(meta.confirmedFailure?.kind, "context_rejected");
        assert.equal(meta.notSent === true, name === "local transport guard");
      }
      const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
      const activity = await readJsonLines<ActivityEntry>(root, "run/activity.jsonl");
      assert.equal(activity.filter(event => event.kind === "shrink_resend").length, 1);
      assert.equal(events.filter(event => event.kind === "technical_pause").length, rejectAgain ? 1 : 0);
      if (rejectAgain) {
        assert.ok(isPause(result.view, "context_rejected"), "another refusal pauses instead of looping at paths");
        assert.deepEqual(result.view.position?.delivered, []);
      } else {
        assert.deepEqual(result.view.position?.delivered, [FIRST]);
        assert.deepEqual((await readDelivery(root, FIRST)).toolRoundCallIds, provider.callIds.slice(0, 2));
      }
      await assertOriginals(root, provider.callIds.slice(0, 2), values);
      await assertRequestRecords(root, provider.requests);
    });
  }
}

test("a 303-byte resident read at paths has no net benefit after listing and rejection disclosure, so no extra call is sent", async t => {
  const value = fixture(303, "TINY NO-BENEFIT");
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "Synthetic short read.", output: value }));
  const provider = new ScriptedProvider((_request, number) => {
    if (number === 1) return readAnswer("sources/tiny.txt");
    assert.equal(number, 2, "a small read is not an excuse for an unchanged or larger resend");
    throw lengthRejection();
  });
  const { root, store, engine } = await atPaths(t, provider, tools);
  const result = await engine.advance();
  const rejected = provider.requests[1];
  const entries = await outputsOf(root, rejected);
  assertResident(entries, [value], rejected);
  assert.equal(await readRetentionReleaseWouldShrink(store, (await inventoryOf(root, rejected)).entries, "the rejected request",
    { kind: "rejected_for_length", callId: rejected.callId, httpStatus: 413 }), false);
  assert.ok(isPause(result.view, "context_rejected"));
  assert.equal(provider.count, 2);
  assert.equal(tools.count, 1);
  assert.equal(await roundsUsed(root), 1);
  assert.equal((await readJsonLines<ActivityEntry>(root, "run/activity.jsonl")).filter(event => event.kind === "shrink_resend").length, 0);
  await assertOriginals(root, provider.callIds.slice(0, 1), [value]);
  await assertRequestRecords(root, provider.requests);
});

test("a release plan survives a confirmed transport retry, but a new tool-round follow-up gets fresh verbatim residency", async t => {
  const values = [fixture(6_200, "BEFORE REJECTION"), fixture(650, "NEW TOOL ROUND")];
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic read completed.", output: values[number - 1] }));
  const provider = new ScriptedProvider((request, number) => {
    if (number === 1) return readAnswer("sources/first.txt");
    if (number === 2) throw lengthRejection();
    if (number === 3) throw new ProviderFailure("not_sent", "HTTP 503: synthetic confirmed-not-processed transport failure", 503);
    if (number === 4) return readAnswer("sources/new-round.txt");
    assert.equal(number, 5);
    return syntheticAnswer(request);
  });
  const { root, engine } = await atPaths(t, provider, tools, { runtime: { technicalRetryDelaysMs: [0] } });
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 5);
  assert.equal(tools.count, 2);
  assert.equal(await roundsUsed(root), 2, "neither shrink nor transport retry creates a round");
  for (const index of [2, 3]) {
    const meta = await readMeta(root, provider.callIds[index]);
    assert.equal(meta.plan?.releaseReadRetention, true);
    assert.deepEqual((await outputsOf(root, provider.requests[index])).map(entry => entry.delivery), ["path_only"]);
    assert.ok(!provider.requests[index].requestText.includes(values[0]));
  }
  assert.deepEqual((await readMeta(root, provider.callIds[3])).plan?.resendOf,
    { callId: provider.callIds[2], reason: "technical_retry", attempt: 1 });
  const fresh = await readMeta(root, provider.callIds[4]);
  assert.equal(fresh.plan?.releaseReadRetention, undefined, "a fresh tool follow-up must not inherit the release flag");
  assert.equal(fresh.plan?.resendOf, undefined);
  assert.equal(fresh.plan?.afterToolRound, provider.callIds[3]);
  assertResident(await outputsOf(root, provider.requests[4]), values, provider.requests[4]);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  const activity = await readJsonLines<ActivityEntry>(root, "run/activity.jsonl");
  assert.equal(activity.filter(event => event.kind === "shrink_resend").length, 1);
  assert.equal(activity.filter(event => event.kind === "technical_retry").length, 1);
  assert.equal(events.filter(event => event.kind === "technical_pause").length, 0);
  await assertOriginals(root, [provider.callIds[0], provider.callIds[3]], values);
  await assertRequestRecords(root, provider.requests);
});

test("a length-cut answer after release keeps the same read outputs released through its continuation", async t => {
  const value = fixture(6_200, "RELEASED THROUGH CONTINUATION");
  const firstSegment = "Synthetic partial answer after the release.\n";
  const finalSegment = "Synthetic completed continuation.\n";
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "Synthetic read.", output: value }));
  const provider = new ScriptedProvider((_request, number) => {
    if (number === 1) return readAnswer("sources/continuation.txt");
    if (number === 2) throw lengthRejection();
    if (number === 3) return { text: firstSegment, finishReason: "length" };
    assert.equal(number, 4, "there is one continuation, not a repeated read or fresh round");
    return { text: finalSegment, finishReason: "stop" };
  });
  const { root, engine } = await atPaths(t, provider, tools);
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 4);
  assert.equal(tools.count, 1);
  assert.equal(await roundsUsed(root), 1);
  const original = await outputsOf(root, provider.requests[1]);
  assertResident(original, [value], provider.requests[1]);
  for (const index of [2, 3]) {
    const request = provider.requests[index];
    const entries = await outputsOf(root, request);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].delivery, "path_only", "continuing a released answer must not rehydrate the same batch");
    assert.equal(entries[0].bytes, original[0].bytes);
    assert.equal(entries[0].sha256, original[0].sha256);
    assert.ok(request.requestText.includes(entries[0].path));
    assert.ok(!request.requestText.includes(value));
    assert.equal((await readMeta(root, request.callId)).plan?.releaseReadRetention, true);
  }
  const continuation = await readMeta(root, provider.callIds[3]);
  assert.equal(continuation.plan?.purpose, "continuation");
  assert.equal(continuation.plan?.continues, provider.callIds[2]);
  assert.ok(provider.requests[3].requestText.includes(firstSegment), "the answer-so-far is preserved separately from released reads");
  assert.equal(await readText(root, callPaths(provider.callIds[2]).answer), firstSegment);
  assert.equal(await readText(root, callPaths(provider.callIds[3]).answer), finalSegment);
  const delivery = await readDelivery(root, FIRST);
  assert.equal(await readText(root, delivery.bodyPath), `${firstSegment}${finalSegment}`);
  const activity = await readJsonLines<ActivityEntry>(root, "run/activity.jsonl");
  assert.equal(activity.filter(event => event.kind === "shrink_resend").length, 1);
  assert.equal(activity.filter(event => event.kind === "continuation").length, 1);
  await assertOriginals(root, provider.callIds.slice(0, 1), [value]);
  await assertRequestRecords(root, provider.requests);
});

test("a bad saved-output hash or byte count cannot prove a release benefit or cause a same-paths resend", async t => {
  const value = fixture(6_200, "HASH-VERIFIED ORIGINAL");
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "Synthetic read.", output: value }));
  const provider = new ScriptedProvider(async (request, number) => {
    if (number === 1) return readAnswer("sources/hash-check.txt");
    assert.equal(number, 2, "a corrupted proof must stop, not invent a smaller resend");
    const inventory = await store.readJson<InputInventory>(callPaths(request.callId).inputs);
    const entries = inventory.entries.filter(entry => entry.role === "tool_output");
    assertResident(entries, [value], request);
    const incompletion: StageIncompletion = { kind: "rejected_for_length", callId: request.callId, httpStatus: 413 };
    assert.equal(await readRetentionReleaseWouldShrink(store, inventory.entries, "the rejected request", incompletion), true, "the uncorrupted 6.2 KB original is releasable");
    assert.equal(await readRetentionReleaseWouldShrink(store, inventory.entries.map(entry => entry.role === "tool_output" ? { ...entry, bytes: (entry.bytes ?? 0) + 1 } : entry), "the rejected request", incompletion), false);
    assert.equal(await readRetentionReleaseWouldShrink(store, inventory.entries.map(entry => entry.role === "tool_output" ? { ...entry, path: "calls/missing/ops/01.output.txt" } : entry), "the rejected request", incompletion), false);
    const corrupted = inventory.entries.map(entry => entry.role === "tool_output" ? { ...entry, sha256: "0".repeat(64) } : entry);
    assert.equal(await readRetentionReleaseWouldShrink(store, corrupted, "the rejected request", incompletion), false);
    // Deliberate synthetic audit corruption: the original output bytes and sent request stay intact.
    await store.writeJson(callPaths(request.callId).inputs, { ...inventory,
      entries: inventory.entries.map(entry => entry.role === "tool_output" ? { ...entry, sha256: "0".repeat(64) } : entry) });
    throw lengthRejection();
  });
  const fixtureTask = await atPaths(t, provider, tools);
  const store = fixtureTask.store;
  const result = await fixtureTask.engine.advance();
  assert.ok(isPause(result.view, "context_rejected"));
  assert.equal(provider.count, 2);
  assert.equal(tools.count, 1);
  assert.equal(await roundsUsed(fixtureTask.root), 1);
  assert.equal((await readJsonLines<ActivityEntry>(fixtureTask.root, "run/activity.jsonl")).filter(event => event.kind === "shrink_resend").length, 0);
  await assertOriginals(fixtureTask.root, provider.callIds.slice(0, 1), [value]);
  for (const request of provider.requests) assert.equal(await readText(fixtureTask.root, callPaths(request.callId).request), request.requestText);
});

test("real local read_file transports saved criteria through two fresh paths follow-ups without duplicate reads or scientific certification", async t => {
  const values = ["SYNTHETIC / NOT RESEARCH\nUNIQUE ORIGINAL CRITERION Ω🔬\nnot tested\n",
    "SYNTHETIC / NOT RESEARCH\nUNIQUE SMALL CONTROL\nno executed scientific output\n"];
  const source = new SourceTools({ cacheRoot: null, fetch: async () => { assert.fail("No network may be called"); } });
  const tools = new ScriptedTools(operation => source.execute(operation));
  const provider = new ScriptedProvider(async (request, number) => {
    if (number === 1) return readAnswer("sources/spec-0.txt");
    assert.ok(request.requestText.includes("UNIQUE ORIGINAL CRITERION Ω🔬"));
    const outputs = await outputsOf(root, request);
    assert.equal(outputs.length, number - 1);
    for (const entry of outputs) {
      assert.equal(entry.delivery, "provided");
      assert.ok(request.requestText.includes(await readText(root, entry.path)), "original saved read rendering is actually supplied");
    }
    if (number === 2) return readAnswer("sources/spec-1.txt");
    assert.equal(number, 3);
    assert.ok(request.requestText.includes("UNIQUE SMALL CONTROL"));
    return { text: "SYNTHETIC / NOT RESEARCH. Both local specifications were read; no experiment or scientific validation occurred.", finishReason: "stop" };
  });
  const { root, engine } = await atPaths(t, provider, tools, { offeredTools: ["read_file"] });
  await fs.mkdir(path.join(root, "sources"));
  for (const [index, text] of values.entries()) await fs.writeFile(path.join(root, `sources/spec-${index}.txt`), text, { flag: "wx" });
  assert.equal((await engine.advance()).rejection, undefined);
  assert.equal(provider.count, 3);
  assert.equal(tools.count, 2);
  assert.equal(await roundsUsed(root), 2);
  assert.deepEqual(tools.operations.map(op => op.params.path), ["sources/spec-0.txt", "sources/spec-1.txt"]);
  for (const [index, text] of values.entries()) assert.equal(await fs.readFile(path.join(root, `sources/spec-${index}.txt`), "utf8"), text);
  const delivery = await readDelivery(root, FIRST);
  assert.match(await readText(root, delivery.bodyPath), /no experiment or scientific validation occurred/);
  await assertRequestRecords(root, provider.requests);
});
