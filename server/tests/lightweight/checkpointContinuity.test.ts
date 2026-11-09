// Offline checkpoint-continuity regressions. Providers and task files below are
// synthetic fixtures only: no live model, research task, relay or service is used.
import assert from "node:assert/strict";
import test from "node:test";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ControlFile, ProviderAnswer } from "../../src/lightweight/types.js";
import { deferred, ScriptedProvider, syntheticAnswer, syntheticText, waitFor } from "./helpers/scriptedProvider.js";
import { callIdsOnDisk, CRASHED_PID, exists, newTask, readBytes, readDelivery, readJson, readMeta,
  restart, restartedStore } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const SECOND = LIGHTWEIGHT_STAGES[1].id;
const THIRD = LIGHTWEIGHT_STAGES[2].id;
const DAY = 24 * 60 * 60_000;

function clock() {
  let current = Date.parse("2026-10-10T00:00:00.000Z");
  return { now: () => new Date(current), elapse: (ms: number) => { current += ms; } };
}

test("idle delayed Continue stays in the same task and advances once without charging the waiting days", async t => {
  const time = clock();
  const { root } = await newTask(t, { clock: time.now });
  const identity = await readBytes(root, "task.json");
  const provider = new ScriptedProvider(request => { time.elapse(100); return syntheticAnswer(request); });
  const engine = await LightweightEngine.open(root, { provider, clock: time.now });
  await engine.setRunSettings({ requestLimit: 5, timeLimitMs: 1_000 });
  const first = await engine.advance();
  assert.deepEqual(first.view.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.deepEqual(first.view.position?.delivered, [FIRST]);
  const savedDelivery = await readBytes(root, `${stageDirectory(FIRST)}/delivery.json`);
  const rounds = await readBytes(root, "run/rounds.json");
  const before = await readUsage(new FileRunStore(root));
  assert.deepEqual([before.calls.records, before.calls.sent, before.time.activeMs], [1, 1, 100]);

  time.elapse(7 * DAY);
  const idle = await engine.getState();
  assert.deepEqual(idle.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.equal(provider.count, 1, "viewing and waiting do not start the next request");
  assert.deepEqual((await readUsage(new FileRunStore(root))).time, before.time);
  const next = await engine.advance();
  assert.equal(next.rejection, undefined);
  assert.deepEqual(next.view.position?.delivered, [FIRST, SECOND]);
  assert.equal(next.view.position?.stageId, THIRD);
  assert.equal(provider.count, 2);
  assert.notEqual(provider.callIds[0], provider.callIds[1]);
  assert.deepEqual(await readBytes(root, "task.json"), identity);
  assert.deepEqual(await readBytes(root, `${stageDirectory(FIRST)}/delivery.json`), savedDelivery);
  assert.deepEqual(await readBytes(root, "run/rounds.json"), rounds, "accepted stages do not reset or consume repair rounds");
  const after = await readUsage(new FileRunStore(root));
  assert.deepEqual([after.calls.records, after.calls.sent, after.time.activeMs], [2, 2, 200]);
  assert.deepEqual([after.tokens.input, after.tokens.output], [2, 2]);
  assert.equal((await readJson<ControlFile>(root, "control.json")).requestLimit, 5);
});

test("idle backend restart retains accepted records and counters; a later Continue sends only the next stage", async t => {
  const time = clock();
  const { root } = await newTask(t, { clock: time.now });
  const firstProvider = new ScriptedProvider(request => { time.elapse(25); return syntheticAnswer(request); });
  const first = await LightweightEngine.open(root, { provider: firstProvider, clock: time.now });
  await first.setRequestLimit(4);
  await first.advance();
  await first.setAuto(true); // Startup must turn Auto off without losing the checkpoint.
  const saved = await readBytes(root, `${stageDirectory(FIRST)}/delivery.json`);
  const identity = await readBytes(root, "task.json");
  const calls = await callIdsOnDisk(root);
  const rounds = await readBytes(root, "run/rounds.json");
  const before = await readUsage(new FileRunStore(root));
  time.elapse(2 * DAY);
  const restartedProvider = new ScriptedProvider(request => { time.elapse(25); return syntheticAnswer(request); });
  const reopened = await restart(root, { provider: restartedProvider, clock: time.now });
  const view = await reopened.getState();
  assert.deepEqual(view.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.deepEqual(view.position?.delivered, [FIRST]);
  assert.equal(view.control.auto, false);
  assert.equal(view.control.requestLimit, 4);
  assert.equal(restartedProvider.count, 0, "opening after restart sends nothing");
  assert.deepEqual(await callIdsOnDisk(root), calls);
  assert.deepEqual(await readUsage(new FileRunStore(root)), before);
  const continued = await reopened.advance();
  assert.deepEqual(continued.view.position?.delivered, [FIRST, SECOND]);
  assert.equal(restartedProvider.count, 1);
  assert.equal(restartedProvider.requests[0].stageId, SECOND);
  assert.deepEqual(await readBytes(root, "task.json"), identity);
  assert.deepEqual(await readBytes(root, `${stageDirectory(FIRST)}/delivery.json`), saved);
  assert.deepEqual(await readBytes(root, "run/rounds.json"), rounds);
  const after = await readUsage(new FileRunStore(root));
  assert.deepEqual([after.calls.records, after.calls.sent, after.time.activeMs], [2, 2, 50]);
});

test("Pause during a synthetic API call saves its answer; restart and Resume commit it without a duplicate send", async t => {
  const time = clock();
  const { root } = await newTask(t, { clock: time.now });
  const answer = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => answer.promise);
  const engine = await LightweightEngine.open(root, { provider, clock: time.now });
  const operation = engine.advance();
  await waitFor(() => provider.count === 1);
  await engine.pause();
  assert.equal(provider.requests[0].signal.aborted, false, "Pause is not Stop for a model call");
  time.elapse(80);
  answer.resolve(syntheticAnswer(provider.requests[0]));
  const paused = await operation;
  assert.deepEqual(paused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  const callId = provider.callIds[0];
  assert.equal((await readMeta(root, callId)).status, "received");
  assert.ok(await exists(root, callPaths(callId).answer));
  assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
  const usage = await readUsage(new FileRunStore(root));
  const request = await readBytes(root, callPaths(callId).request);
  time.elapse(3 * DAY);
  const neverSent = new ScriptedProvider();
  const reopened = await restart(root, { provider: neverSent, clock: time.now });
  assert.deepEqual((await reopened.advance()).view.machine, { kind: "waiting_user", reason: "user_paused" }, "Continue does not silently clear explicit Pause");
  assert.equal(neverSent.count, 0);
  const resumed = await reopened.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
  assert.equal(neverSent.count, 0, "the saved response, not another provider call, is committed");
  assert.equal(provider.count, 1);
  assert.deepEqual(await callIdsOnDisk(root), [callId]);
  assert.deepEqual(await readBytes(root, callPaths(callId).request), request);
  assert.deepEqual(await readUsage(new FileRunStore(root)), usage);
});

test("Pause before send survives restart; repeated Continue sends nothing and Resume sends the same prepared call once", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  let held = false;
  const engine = await LightweightEngine.open(root, { provider, store: {
    beforeWrite: async relative => {
      if (!held && relative.startsWith("calls/") && relative.endsWith("/meta.json")) {
        held = true;
        await engine.pause();
      }
    },
  } });
  const paused = await engine.advance();
  const callId = paused.view.openCall!.callId;
  assert.deepEqual(paused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal((await readMeta(root, callId)).status, "prepared");
  const request = await readBytes(root, callPaths(callId).request);
  const rounds = await readBytes(root, "run/rounds.json");
  const reopened = await restart(root, { provider });
  for (let index = 0; index < 2; index++) {
    assert.deepEqual((await reopened.advance()).view.machine, { kind: "waiting_user", reason: "user_paused" });
    assert.equal(provider.count, 0);
  }
  assert.deepEqual(await readBytes(root, "run/rounds.json"), rounds);
  assert.equal((await readUsage(new FileRunStore(root))).calls.sent, 0);
  const resumed = await reopened.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.deepEqual(provider.callIds, [callId]);
  assert.deepEqual(await readBytes(root, callPaths(callId).request), request);
  assert.equal((await readUsage(new FileRunStore(root))).calls.sent, 1);
});

test("a backend lost after sending preserves an unknown call; Resume cannot resend it without the explicit checked exit", async t => {
  const { root } = await newTask(t);
  const identity = await readBytes(root, "task.json");
  let gone = false;
  const lost = new ScriptedProvider(() => { gone = true; throw new Error("synthetic backend loss after send"); });
  const crashing = await LightweightEngine.open(root, { provider: lost, runtime: { technicalRetryDelaysMs: [0] }, store: {
    lockOwnerPid: CRASHED_PID,
    isProcessAlive: pid => pid !== CRASHED_PID,
    beforeWrite: () => { if (gone) throw Object.assign(new Error("synthetic process no longer writes"), { code: "EIO" }); },
  } });
  await crashing.advance();
  const oldId = lost.callIds[0];
  assert.equal(lost.count, 1);
  assert.equal((await readMeta(root, oldId)).status, "sent", "the stopped backend never recorded an answer or end");
  const request = await readBytes(root, callPaths(oldId).request);
  const rounds = await readBytes(root, "run/rounds.json");
  const healthy = new ScriptedProvider();
  const reopened = await restart(root, { provider: healthy, store: restartedStore() });
  assert.equal((await readMeta(root, oldId)).status, "unknown");
  assert.equal(healthy.count, 0);
  for (const attempt of [() => reopened.advance(), () => reopened.resume()]) {
    const result = await attempt();
    assert.equal(result.view.machine.kind, "technical_pause");
    if (result.view.machine.kind === "technical_pause") assert.equal(result.view.machine.cause, "call_outcome_unknown");
    assert.equal(healthy.count, 0, "ordinary controls cannot resend an unknown request");
  }
  assert.equal((await readUsage(new FileRunStore(root))).calls.sent, 1);
  assert.deepEqual(await readBytes(root, "run/rounds.json"), rounds);
  const checked = await reopened.executeExit("retry_after_check");
  assert.equal(checked.rejection, undefined);
  assert.deepEqual(checked.view.position?.delivered, [FIRST]);
  assert.equal(healthy.count, 1);
  assert.notEqual(healthy.callIds[0], oldId);
  const old = await readMeta(root, oldId);
  assert.equal(old.status, "unknown", "history is retained, not rewritten into a success");
  assert.equal(old.resolution?.exit, "retry_after_check");
  assert.equal(await exists(root, callPaths(oldId).answer), false);
  assert.deepEqual((await readDelivery(root, FIRST)).callIds, healthy.callIds);
  assert.deepEqual(await readBytes(root, callPaths(oldId).request), request);
  assert.deepEqual(await readBytes(root, "task.json"), identity);
  const after = await readUsage(new FileRunStore(root));
  assert.deepEqual([after.calls.records, after.calls.sent], [2, 2], "the earlier sent request remains counted");
  const repeatedExit = await reopened.executeExit("retry_after_check");
  assert.equal(repeatedExit.rejection?.checkId, "exit-not-offered");
  assert.equal(healthy.count, 1, "a completed recovery is not repeated as another call");
});

test("manual-answer waiting survives an idle restart with the same call; waiting days are not active time", async t => {
  const time = clock();
  const { root } = await newTask(t, { clock: time.now });
  const engine = await LightweightEngine.open(root, { clock: time.now });
  const first = await engine.advance();
  assert.deepEqual(first.view.machine, { kind: "executing", activity: "awaiting_manual" });
  const callId = first.view.openCall!.callId;
  const request = await readBytes(root, callPaths(callId).request);
  time.elapse(4 * DAY);
  const reopened = await restart(root, { clock: time.now });
  assert.deepEqual((await reopened.getState()).machine, { kind: "executing", activity: "awaiting_manual" });
  assert.equal((await reopened.getState()).openCall?.callId, callId);
  const resumed = await reopened.importManualAnswer({ callId, text: syntheticText(FIRST, callId), declaredAuthorKind: "offline-test" });
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.deepEqual(await callIdsOnDisk(root), [callId]);
  assert.deepEqual(await readBytes(root, callPaths(callId).request), request);
  const usage = await readUsage(new FileRunStore(root));
  assert.deepEqual([usage.calls.sent, usage.calls.byChannel.manual, usage.time.activeMs, usage.time.manualWaitMs], [1, 1, 0, 4 * DAY]);
});
