// Synthetic API receipt recovery only. No Native launcher, network, Python, manual author or service.
// A completed provider receipt settles its existing unknown call; it never licenses another send.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { callPaths, CallRecords } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { ownConsumption } from "../../src/lightweight/linkedRun.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { CallMeta, ProviderAnswer } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { exists, isPause, newTask, readBytes, readDelivery, readMeta, readState, readText, restart } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const ANSWER: ProviderAnswer = {
  text: "Synthetic already completed API answer.\nExact original Unicode: 原始答复.\n\n",
  finishReason: "stop",
  usage: { inputTokens: 1_234, outputTokens: 57 },
};
const now = () => new Date().toISOString();

async function unknownApiCall(t: TestContext) {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(() => { throw new Error("Synthetic transport lost a completed provider response; outcome unknown."); });
  const engine = await LightweightEngine.open(root, { provider });
  assert.equal((await engine.setRequestLimit(5)).rejection, undefined);
  const initial = await engine.advance();
  assert.ok(isPause(initial.view, "call_outcome_unknown"));
  const callId = (await readState(root)).openCall!.callId;
  const meta = await readMeta(root, callId);
  assert.equal(meta.status, "unknown");
  assert.equal(meta.channel, "api");
  assert.deepEqual(meta.author, { kind: "api", declared: false });
  assert.equal(meta.receipt, undefined);
  assert.equal(provider.count, 1);
  assert.equal((await ownConsumption(engine.store)).requestsSent, 1);
  return { root, provider, engine, callId, meta };
}

async function assertNoReplacement(root: string, records: CallRecords, meta: CallMeta): Promise<void> {
  const answerBefore = await readBytes(root, callPaths(meta.callId).answer);
  const metaBefore = await readBytes(root, callPaths(meta.callId).meta);
  await assert.rejects(records.saveAnswer(meta, { text: "Synthetic forbidden replacement.\n", finishReason: "stop",
    usage: { inputTokens: 999, outputTokens: 999 } }), /never replaced/);
  assert.deepEqual(await readBytes(root, callPaths(meta.callId).answer), answerBefore);
  assert.deepEqual(await readBytes(root, callPaths(meta.callId).meta), metaBefore);
}

async function assertDeliveredOnce(f: Awaited<ReturnType<typeof unknownApiCall>>, engine: LightweightEngine): Promise<void> {
  const result = await engine.resume("user");
  assert.equal(result.rejection, undefined);
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(f.provider.count, 1, "public Resume submits the saved answer without sending the request again");
  const meta = await readMeta(f.root, f.callId);
  assert.equal(meta.status, "received");
  assert.equal(meta.channel, "api");
  assert.deepEqual(meta.author, f.meta.author, "receipt recovery must not turn the API author into a manual operator");
  assert.deepEqual(meta.history.slice(0, f.meta.history.length), f.meta.history, "the original unknown history remains unchanged");
  assert.equal(meta.history.filter(item => item.status === "sent").length, 1);
  assert.equal(meta.history.filter(item => item.status === "unknown").length, 1);
  assert.equal(meta.history.filter(item => item.status === "received").length, 1);
  assert.equal(meta.receipt?.finishReason, ANSWER.finishReason);
  assert.deepEqual(meta.receipt?.usage, ANSWER.usage);
  assert.equal(await readText(f.root, callPaths(f.callId).answer), ANSWER.text);
  assert.deepEqual((await readDelivery(f.root, FIRST)).callIds, [f.callId], "the same API call is delivered, not a successor call");
  const usage = await ownConsumption(engine.store);
  assert.equal(usage.requestsSent, 1);
  assert.equal(usage.callRecords, 1);
  assert.equal(usage.inputTokens, ANSWER.usage!.inputTokens);
  assert.equal(usage.outputTokens, ANSWER.usage!.outputTokens);
  assert.equal(usage.callsWithoutUsage, 0);
  assert.equal(await new CallRecords(engine.store, now).countSent(), 1, "an unknown call was already charged; saving its receipt does not add another charge");
}

for (const recoveredAfterRestart of [false, true]) {
  test(`a known completed API receipt recovers its same unknown call ${recoveredAfterRestart ? "after restart" : "in process"} with original answer, usage and author, never another send`, async t => {
    const f = await unknownApiCall(t);
    const records = new CallRecords(f.engine.store, now);
    const saved = await records.saveAnswer(f.meta, ANSWER, { endedAt: now() });
    assert.equal(saved.status, "received");
    assert.deepEqual(saved.receipt?.usage, ANSWER.usage);
    assert.deepEqual(saved.author, f.meta.author);
    assert.deepEqual(saved.history.slice(0, f.meta.history.length), f.meta.history);
    assert.ok(isPause((await f.engine.getState()), "call_outcome_unknown"), "saving an API receipt does not hand-edit the paused run state");
    assert.equal(await exists(f.root, `${stageDirectory(FIRST)}/delivery.json`), false);
    await assertNoReplacement(f.root, records, saved);
    const engine = recoveredAfterRestart ? await restart(f.root, { provider: f.provider }) : f.engine;
    if (recoveredAfterRestart) assert.deepEqual((await engine.getState()).machine, { kind: "waiting_user", reason: "between_stages" });
    await assertDeliveredOnce(f, engine);
    await assertNoReplacement(f.root, new CallRecords(engine.store, now), await readMeta(f.root, f.callId));
  });
}

test("a receipt saved before an answer-write failure cannot resolve an unknown API call or cause an implicit resend", async t => {
  const f = await unknownApiCall(t);
  const failedStore = new FileRunStore(f.root, { beforeWrite: relative => {
    if (relative === callPaths(f.callId).answer) throw Object.assign(new Error("Synthetic answer disk failure"), { code: "ENOSPC" });
  } });
  await assert.rejects(new CallRecords(failedStore, now).saveAnswer(f.meta, ANSWER), /Synthetic answer disk failure/);
  const meta = await readMeta(f.root, f.callId);
  assert.equal(meta.status, "unknown");
  assert.deepEqual(meta.history, f.meta.history);
  assert.deepEqual(meta.receipt?.usage, ANSWER.usage);
  assert.equal(await exists(f.root, callPaths(f.callId).answer), false);
  assert.equal((await new CallRecords(f.engine.store, now).completeSavedReceipt(meta)).status, "unknown");
  const recovered = await restart(f.root, { provider: f.provider });
  assert.ok(isPause((await recovered.getState()), "call_outcome_unknown"), "receipt metadata alone is not a saved provider answer");
  const result = await recovered.resume("user");
  assert.ok(isPause(result.view, "call_outcome_unknown"));
  assert.equal((await readState(f.root)).openCall?.callId, f.callId);
  assert.deepEqual(result.view.position?.delivered, []);
  assert.equal(f.provider.count, 1);
  assert.equal((await ownConsumption(recovered.store)).requestsSent, 1);
});

test("an API receipt with raw answer saved but received-status write interrupted is completed on restart and delivered without resending", async t => {
  const f = await unknownApiCall(t);
  let failed = false;
  const interruptedStore = new FileRunStore(f.root, { beforeWrite: async relative => {
    if (!failed && relative === callPaths(f.callId).meta && await exists(f.root, callPaths(f.callId).answer)) {
      failed = true;
      throw Object.assign(new Error("Synthetic interrupted received-status write"), { code: "EIO" });
    }
  } });
  await assert.rejects(new CallRecords(interruptedStore, now).saveAnswer(f.meta, ANSWER), /Synthetic interrupted received-status write/);
  assert.equal(failed, true);
  const interrupted = await readMeta(f.root, f.callId);
  assert.equal(interrupted.status, "unknown");
  assert.deepEqual(interrupted.history, f.meta.history);
  assert.deepEqual(interrupted.receipt?.usage, ANSWER.usage);
  assert.equal(await readText(f.root, callPaths(f.callId).answer), ANSWER.text);
  const recovered = await restart(f.root, { provider: f.provider });
  assert.equal((await readMeta(f.root, f.callId)).status, "received");
  assert.deepEqual((await recovered.getState()).machine, { kind: "waiting_user", reason: "between_stages" });
  await assertDeliveredOnce(f, recovered);
  await assertNoReplacement(f.root, new CallRecords(recovered.store, now), await readMeta(f.root, f.callId));
});
