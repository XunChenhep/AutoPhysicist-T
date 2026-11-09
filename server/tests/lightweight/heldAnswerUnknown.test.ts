// A second engine's legitimate recovery must not strand a complete answer held by its original owner.
import assert from "node:assert/strict";
import test from "node:test";
import { callPaths, CallRecords } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { StorageIoError } from "../../src/lightweight/store.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { assertRequestRecords, callIdsOnDisk, exists, isPause, newTask, readBytes, readDelivery, readMeta, readState, readText } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
type SavePhase = "receipt" | "answer" | "received";

for (const phase of ["receipt", "answer"] as const) test(`held answer: original ${phase} failure survives another engine's sent-to-unknown recovery without a resend`, async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(); // Normal, complete offline answer; no delayed or substituted producer.
  const attempts: Record<SavePhase, number> = { receipt: 0, answer: 0, received: 0 };
  const observed: { phase: SavePhase; status: string; receipt: boolean; answer: boolean; history: string[] }[] = [];
  let failures = 0, rawWrites = 0;
  const observedEnd = "2026-10-05T20:59:59.000Z";
  const retryAt = "2026-10-05T21:02:00.000Z";
  let currentTime = observedEnd;
  const engine = await LightweightEngine.open(root, { provider, clock: () => new Date(currentTime), store: {
    beforeWrite: async (relative, mutation) => {
      const request = provider.requests[0];
      if (mutation !== "write" || !request) return;
      const paths = callPaths(request.callId);
      if (relative !== paths.meta && relative !== paths.answer) return;
      const meta = await readMeta(root, request.callId), hasAnswer = await exists(root, paths.answer);
      // Only this original store is observed: recovery's unknown write belongs to the other store.
      const saving: SavePhase = relative === paths.answer ? "answer" : hasAnswer ? "received" : "receipt";
      attempts[saving]++;
      if (relative === paths.answer) rawWrites++;
      observed.push({ phase: saving, status: meta.status, receipt: Boolean(meta.receipt), answer: hasAnswer,
        history: meta.history.map(entry => entry.status) });
      if (saving !== phase || failures !== 0) return;
      failures++;
      throw new StorageIoError("write", relative, Object.assign(new Error("DETERMINISTIC SYNTHETIC HELD ANSWER EIO"), { code: "EIO" }));
    },
  } });

  const paused = await engine.advance();
  assert.equal(paused.rejection, undefined);
  assert.ok(isPause(paused.view, "storage_io"), JSON.stringify(paused.view.machine));
  assert.equal(provider.count, 1, "the normal provider has already returned its complete answer");
  const request = provider.requests[0], callId = request.callId, paths = callPaths(callId);
  const answer = syntheticAnswer(request);
  const requestBefore = await readBytes(root, paths.request), inputsBefore = await readBytes(root, paths.inputs);
  const sent = await readMeta(root, callId), positionBefore = (await readState(root)).position;
  assert.equal(failures, 1);
  assert.equal(attempts[phase], 1);
  assert.equal(rawWrites, phase === "answer" ? 1 : 0);
  assert.equal(sent.status, "sent", "a storage failure does not claim that the provider failed or its outcome was unknown");
  assert.deepEqual(sent.history.map(entry => entry.status), ["prepared", "sent"]);
  assert.equal(Boolean(sent.receipt), phase === "answer");
  assert.equal(sent.endedAt, phase === "answer" ? observedEnd : undefined);
  if (phase === "answer") assert.deepEqual(sent.receipt?.usage, answer.usage);
  assert.equal(await exists(root, paths.answer), false);
  assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
  assert.deepEqual(positionBefore.delivered, []);
  assert.equal((await readState(root)).openCall?.callId, callId);
  assert.deepEqual(provider.callIds, [callId]);
  assert.deepEqual(await callIdsOnDisk(root), [callId]);
  assert.equal(await new CallRecords(engine.store, () => new Date().toISOString()).countSent(), 1);
  await assertRequestRecords(root, provider.requests);

  // This engine owns no unsaved answer. Its public open/recover, not a forged meta/state, marks sent unknown.
  currentTime = retryAt;
  const otherProvider = new ScriptedProvider();
  const other = await LightweightEngine.open(root, { provider: otherProvider, clock: () => new Date(currentTime) });
  const unknown = await readMeta(root, callId), recoveredState = await readBytes(root, "run/state.json");
  assert.equal(otherProvider.count, 0, "opening another engine never automatically resends the sent call");
  assert.equal(unknown.status, "unknown");
  assert.deepEqual(unknown.history.map(entry => entry.status), ["prepared", "sent", "unknown"]);
  assert.equal(Boolean(unknown.receipt), phase === "answer");
  assert.equal(unknown.endedAt, sent.endedAt, "recovery cannot invent or replace the observed end of the call");
  assert.ok(isPause(await other.getState(), "call_outcome_unknown"));
  assert.deepEqual((await readState(root)).position, positionBefore);
  assert.deepEqual(await readBytes(root, paths.request), requestBefore);
  assert.deepEqual(await readBytes(root, paths.inputs), inputsBefore);
  assert.equal(await exists(root, paths.answer), false);

  const unheld = await other.advance();
  assert.equal(unheld.rejection, undefined);
  assert.ok(isPause(unheld.view, "call_outcome_unknown"), JSON.stringify(unheld.view.machine));
  assert.deepEqual(await readBytes(root, "run/state.json"), recoveredState, "an unknown call without a held answer does not advance");
  assert.deepEqual(await readMeta(root, callId), unknown, "it cannot manufacture a receipt or a received status");
  assert.equal(await exists(root, paths.answer), false, "it cannot manufacture an answer");
  assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
  assert.equal(otherProvider.count, 0);
  assert.deepEqual(otherProvider.callIds, []);
  assert.equal(provider.count, 1);
  assert.deepEqual(provider.callIds, [callId]);
  assert.deepEqual(await callIdsOnDisk(root), [callId]);
  assert.equal(await new CallRecords(other.store, () => new Date().toISOString()).countSent(), 1);

  const resumed = await engine.advance();
  assert.equal(resumed.rejection, undefined);
  assert.equal(provider.count, 1, "the original owner must save its held answer, not request another");
  assert.equal(otherProvider.count, 0);
  assert.deepEqual(provider.callIds, [callId]);
  assert.deepEqual(await callIdsOnDisk(root), [callId]);
  if (resumed.view.position?.delivered.length !== 1) t.diagnostic(JSON.stringify({ heldAnswerAfterUnknown: true, phase, callId,
    machine: resumed.view.machine, status: (await readMeta(root, callId)).status, attempts, rawWrites, failures, observed,
    providerCalls: provider.count, otherProviderCalls: otherProvider.count, hasAnswer: await exists(root, paths.answer) }));
  assert.deepEqual(resumed.view.position?.delivered, [FIRST], "the original owner still holds the complete answer and must save/deliver it after legitimate unknown recovery");
  assert.equal(failures, 1);
  assert.equal(attempts[phase], 2, "the one failed phase is attempted once more at the actual saving producer");
  assert.equal(rawWrites, phase === "answer" ? 2 : 1, "only a failed raw write is repeated");
  assert.equal(attempts.received, 1);
  assert.deepEqual(observed.map(entry => entry.status), phase === "answer" ? ["sent", "sent", "unknown", "unknown", "unknown"] : ["sent", "unknown", "unknown", "unknown"]);
  const received = await readMeta(root, callId), delivery = await readDelivery(root, FIRST);
  assert.equal(received.callId, callId);
  assert.equal(received.status, "received");
  assert.deepEqual(received.history.map(entry => entry.status), ["prepared", "sent", "unknown", "received"]);
  assert.equal(received.receipt?.finishReason, answer.finishReason);
  assert.equal(received.endedAt, observedEnd, "the held answer keeps its originally observed end, not the later recovery time");
  assert.equal(received.receipt?.receivedAt, retryAt, "receipt persistence is observed at the later recovery time");
  assert.deepEqual(received.receipt?.usage, answer.usage);
  assert.equal(received.receipt?.stoppedWhileInFlight, undefined, "the complete normal answer was not a post-stop answer");
  assert.equal(await readText(root, paths.answer), answer.text);
  assert.deepEqual(await readBytes(root, paths.answer), Buffer.from(answer.text));
  assert.deepEqual(delivery.callIds, [callId]);
  assert.equal(await readText(root, delivery.bodyPath), answer.text);
  assert.deepEqual(await readBytes(root, paths.request), requestBefore);
  assert.deepEqual(await readBytes(root, paths.inputs), inputsBefore);
  assert.equal(await new CallRecords(engine.store, () => new Date().toISOString()).countSent(), 1);
  assert.equal(provider.count, 1);
  assert.equal(otherProvider.count, 0);
  await assertRequestRecords(root, provider.requests);
});
