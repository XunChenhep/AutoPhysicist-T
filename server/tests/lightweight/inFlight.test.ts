// In-flight semantics (pause lets the call finish and does not commit; stop aborts and records
// sent_after_stop) and manual answers (same callId only; stale or duplicate answers never overwrite).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, CallRecords } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import type { ProviderAnswer } from "../../src/lightweight/types.js";
import { deferred, ScriptedProvider, syntheticAnswer, waitFor } from "./helpers/scriptedProvider.js";
import { exists, injector, isPause, newTask, readBytes, readDelivery, readJson, readJsonLines, readMeta, readState, readText, restart } from "./helpers/taskFixture.js";

const [FIRST, SECOND] = LIGHTWEIGHT_STAGES.map(stage => stage.id);

test("pause during an in-flight call: the answer is saved as received, not committed, and no new call is made until resume", async t => {
  const { root } = await newTask(t);
  const answer = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => answer.promise);
  const engine = await LightweightEngine.open(root, { provider });
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  const paused = await engine.pause();
  assert.deepEqual(paused.machine, { kind: "waiting_user", reason: "user_paused" }, "pause takes effect immediately");
  assert.equal((await readJson<{ request: string }>(root, "control.json")).request, "pause", "and is persisted at once");
  const callId = provider.requests[0].callId;
  answer.resolve(syntheticAnswer(provider.requests[0]));
  const settled = await running;
  assert.equal(settled.rejection, undefined);
  assert.deepEqual(settled.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal((await readMeta(root, callId)).status, "received");
  assert.ok(await exists(root, callPaths(callId).answer));
  assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false, "not committed while paused");
  assert.equal((await readState(root)).position.delivered.length, 0);

  const whilePaused = await engine.advance();
  assert.deepEqual(whilePaused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(provider.count, 1, "no new call while paused");

  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1, "resume commits the saved answer without a new call");
  assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
});

test("stop during an in-flight call aborts it; unconfirmed cancellation is sent_after_stop and resume checks before any resend", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(request => new Promise<ProviderAnswer>((_resolve, reject) => {
    request.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
  }));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setAuto(true);
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  const stopped = await engine.stop();
  assert.deepEqual(stopped.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal(stopped.control.auto, false, "stop turns Auto off");
  const settled = await running;
  assert.deepEqual(settled.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  const callId = provider.requests[0].callId;
  assert.ok(provider.requests[0].signal.aborted, "the in-flight request was aborted");
  const meta = await readMeta(root, callId);
  assert.equal(meta.status, "sent_after_stop");
  assert.deepEqual(meta.history.map(entry => entry.status), ["prepared", "sent", "sent_after_stop"]);

  const resumed = await engine.resume();
  assert.ok(isPause(resumed.view, "call_outcome_unknown"), "resume checks the unconfirmed call first");
  assert.equal(provider.count, 1, "no automatic resend");
  const imported = await engine.executeExit("import_manual_answer", { callId, text: "Checked: the provider returned this answer.\n", declaredAuthorKind: "operator" });
  assert.deepEqual(imported.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1);
});

test("a call that still answers after stop is saved as received and committed only after resume", async t => {
  const { root } = await newTask(t);
  const late = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => late.promise); // ignores the abort signal
  const engine = await LightweightEngine.open(root, { provider, stopGraceMs: 60_000 });
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  await engine.stop();
  const callId = provider.requests[0].callId;
  await waitFor(async () => (await readMeta(root, callId)).status === "sent_after_stop");
  late.resolve(syntheticAnswer(provider.requests[0]));
  const settled = await running;
  assert.deepEqual(settled.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  const meta = await readMeta(root, callId);
  assert.equal(meta.status, "received");
  assert.equal(meta.receipt?.stoppedWhileInFlight, true);
  assert.deepEqual(meta.history.map(entry => entry.status), ["prepared", "sent", "sent_after_stop", "received"]);
  assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1);
});

test("waiting for a manual answer survives a restart; only the same callId is accepted and stale or duplicate answers never overwrite", async t => {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root);
  const waiting = await engine.advance();
  assert.deepEqual(waiting.view.machine, { kind: "executing", activity: "awaiting_manual" });
  const callId = waiting.view.openCall!.callId;
  assert.equal(waiting.view.openCall?.status, "sent");
  assert.match(await engine.readRequest(callId), /Reference Intake/);
  const meta = await readMeta(root, callId);
  assert.equal(meta.channel, "manual");
  assert.equal(meta.author, null, "a manual author kind is only known when the answer is imported");

  const restarted = await restart(root);
  const afterRestart = await restarted.getState();
  assert.deepEqual(afterRestart.machine, { kind: "executing", activity: "awaiting_manual" }, "not turned into an unknown outcome");
  assert.equal((await readMeta(root, callId)).status, "sent");
  assert.deepEqual((await restarted.advance()).view.machine, { kind: "executing", activity: "awaiting_manual" }, "Continue keeps waiting and sends nothing");

  const wrong = await restarted.importManualAnswer({ callId: "call-00000000-0000-4000-8000-000000000000", text: "Wrong call" });
  assert.equal(wrong.rejection?.checkId, "answer-not-for-open-call");
  assert.equal(wrong.rejection?.httpStatus, 409);
  assert.match(wrong.rejection!.acceptable, new RegExp(callId));
  assert.equal(await exists(root, callPaths(callId).answer), false);
  assert.deepEqual(wrong.view.machine, { kind: "executing", activity: "awaiting_manual" }, "a rejected import does not pause the run");

  const accepted = await restarted.importManualAnswer({ callId, text: "Manual answer for stage one.\n", declaredAuthorKind: "blind-agent" });
  assert.equal(accepted.rejection, undefined);
  assert.deepEqual(accepted.view.position?.delivered, [FIRST]);
  const delivered = await readDelivery(root, FIRST);
  assert.deepEqual(delivered.author, { kind: "blind-agent", declared: true });
  assert.deepEqual((await readMeta(root, callId)).author, { kind: "blind-agent", declared: true });
  const bodyBefore = await readBytes(root, delivered.bodyPath);
  const answerBefore = await readBytes(root, callPaths(callId).answer);

  const duplicate = await restarted.importManualAnswer({ callId, text: "Duplicate answer" });
  assert.equal(duplicate.rejection?.checkId, "answer-not-for-open-call");
  const next = await restarted.advance();
  assert.deepEqual(next.view.machine, { kind: "executing", activity: "awaiting_manual" });
  assert.equal(next.view.position?.stageId, SECOND);
  const stale = await restarted.importManualAnswer({ callId, text: "Stale answer for the previous stage" });
  assert.equal(stale.rejection?.checkId, "answer-not-for-open-call");
  assert.deepEqual(await readBytes(root, delivered.bodyPath), bodyBefore);
  assert.deepEqual(await readBytes(root, callPaths(callId).answer), answerBefore);
  assert.equal(await readText(root, delivered.bodyPath), "Manual answer for stage one.\n");
  const rejections = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "rejection");
  assert.equal(rejections.length, 3);
  assert.ok(rejections.every(event => event.class === "user_action" && event.checkId === "answer-not-for-open-call"));
  assert.ok(!(await readJsonLines<RunEvent>(root, "run/events.jsonl")).some(event => event.kind === "technical_pause"));
});

test("stop with a provider that ignores the abort and never settles: the operation ends within the grace period, the user can act, and a late answer lands in its own call", async t => {
  const { root } = await newTask(t);
  const first = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider((request, number) => (number === 1 ? first.promise : syntheticAnswer(request))); // ignores the abort signal
  const engine = await LightweightEngine.open(root, { provider, stopGraceMs: 30 });
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  const stuckCall = provider.requests[0].callId;
  await engine.stop();
  const settled = await running;
  assert.deepEqual(settled.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal((await engine.getState()).busy, false, "the lease is released");
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "user_stopped" }, "persisted");
  assert.equal((await readMeta(root, stuckCall)).status, "sent_after_stop");
  assert.equal(await exists(root, ".engine-lock"), false, "the task lock is released");

  const resumed = await engine.resume();
  assert.equal(resumed.rejection, undefined);
  assert.ok(isPause(resumed.view, "call_outcome_unknown"), "resume checks the unconfirmed call first");
  assert.deepEqual(resumed.view.machine.kind === "technical_pause" && resumed.view.machine.exits, ["retry_after_check", "continue_with_limitation_new_call", "import_manual_answer"]);
  const retried = await engine.executeExit("retry_after_check");
  assert.equal(retried.rejection, undefined);
  assert.deepEqual(retried.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 2);
  const delivery = await readDelivery(root, FIRST);
  assert.notDeepEqual(delivery.callIds, [stuckCall]);
  const bodyBefore = await readBytes(root, delivery.bodyPath);

  // The stuck call finally answers: saved as received in its own directory; the delivery is untouched.
  first.resolve({ text: "Late answer of the stopped call.\n", finishReason: "stop" });
  await waitFor(async () => (await readMeta(root, stuckCall)).status === "received");
  assert.equal(await readText(root, callPaths(stuckCall).answer), "Late answer of the stopped call.\n");
  assert.equal((await readMeta(root, stuckCall)).receipt?.stoppedWhileInFlight, true);
  assert.deepEqual(await readBytes(root, delivery.bodyPath), bodyBefore);
  assert.deepEqual((await readState(root)).position.delivered, [FIRST]);
  await waitFor(async () => (await readJsonLines<{ kind: string }>(root, "run/activity.jsonl")).some(entry => entry.kind === "late_answer_saved"));
});

test("a stopped call that answers after the operation ended is saved as received and committed at resume without a new call", async t => {
  const { root } = await newTask(t);
  const late = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => late.promise);
  const engine = await LightweightEngine.open(root, { provider, stopGraceMs: 20 });
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  await engine.stop();
  await running;
  const callId = provider.requests[0].callId;
  late.resolve(syntheticAnswer(provider.requests[0]));
  await waitFor(async () => (await readMeta(root, callId)).status === "received");
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "user_stopped" }, "still stopped");
  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
  assert.equal(provider.count, 1);
});

test("a resume that arrives while a stopped call is still settling is not overwritten by user_stopped", async t => {
  const { root } = await newTask(t);
  const answer = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => answer.promise); // ignores the abort signal
  const engine = await LightweightEngine.open(root, { provider, stopGraceMs: 60_000 });
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  await engine.stop();
  const callId = provider.requests[0].callId;
  await waitFor(async () => (await readMeta(root, callId)).status === "sent_after_stop");
  const resumed = await engine.resume();
  assert.equal(resumed.rejection, undefined);
  answer.reject(new Error("aborted late by the provider"));
  const settled = await running;
  assert.ok(isPause(settled.view, "call_outcome_unknown"), `the resume stands: ${JSON.stringify(settled.view.machine)}`);
  assert.equal((await readJson<{ request: string }>(root, "control.json")).request, "none");
  assert.ok(isPause(await engine.getState(), "call_outcome_unknown"));
  assert.equal(provider.count, 1);
});

test("a resume that arrives while the running operation writes user_paused is carried out before the lease is released", async t => {
  const { root } = await newTask(t);
  const answer = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => answer.promise);
  const holder: { engine?: LightweightEngine; resumed: boolean } = { resumed: false };
  const hook = injector(null, async relative => {
    // The answer is saved; the operation now writes user_paused at the before-commit checkpoint.
    if (relative === "run/state.json" && !holder.resumed && await exists(root, callPaths(provider.requests[0]?.callId ?? "call-none").answer)) {
      holder.resumed = true;
      const result = await holder.engine!.resume();
      assert.equal(result.view.busy, true, "the resume arrives while the operation holds the task");
    }
  });
  const engine = holder.engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: hook.hook } });
  const running = engine.advance();
  await waitFor(() => provider.count === 1);
  await engine.pause();
  answer.resolve(syntheticAnswer(provider.requests[0]));
  const settled = await running;
  assert.ok(holder.resumed);
  assert.deepEqual(settled.view.position?.delivered, [FIRST], `the resume was not lost: ${JSON.stringify(settled.view.machine)}`);
  assert.equal((await readJson<{ request: string }>(root, "control.json")).request, "none");
  assert.equal(provider.count, 1);
});

for (const control of ["pause", "stop"] as const) {
  test(`${control} requested after the before-send check and before the hand-over withholds the request: never sent, not counted, a new call on resume`, async t => {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider();
    const holder: { engine?: LightweightEngine; done: boolean } = { done: false };
    const hook = injector(null, async relative => {
      // The second meta.json write marks the prepared call sent.
      if (relative.endsWith("/meta.json") && !holder.done && (await readText(root, relative).catch(() => "")).includes('"status": "prepared"')) {
        holder.done = true;
        await holder.engine![control]();
      }
    });
    const engine = holder.engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: hook.hook } });
    const result = await engine.advance();
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
    assert.equal(provider.count, 0, "the provider never received the request");
    const callId = result.view.openCall!.callId;
    const meta = await readMeta(root, callId);
    assert.equal(meta.status, "no_response_confirmed");
    assert.deepEqual(meta.history.map(entry => entry.status), ["prepared", "sent", "no_response_confirmed"]);
    assert.match(meta.outcomeDetail ?? "", /Not sent/);
    assert.equal(await new CallRecords(engine.store, () => new Date().toISOString()).countSent(), 0, "not counted toward a request budget");
    const resumed = await engine.resume();
    assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
    assert.equal(provider.count, 1);
    assert.notEqual(provider.callIds[0], callId, "a new call is prepared");
  });
}

test("a second import for a call that already has a saved, uncommitted answer is rejected and changes nothing; resume commits the first", async t => {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root);
  const callId = (await engine.advance()).view.openCall!.callId;
  await engine.pause();
  const first = await engine.importManualAnswer({ callId, text: "First imported answer.\n" });
  assert.equal(first.rejection, undefined);
  assert.deepEqual(first.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal((await readMeta(root, callId)).status, "received");
  assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false, "not committed while paused");
  const answerBefore = await readBytes(root, callPaths(callId).answer), metaBefore = await readBytes(root, callPaths(callId).meta);
  const second = await engine.importManualAnswer({ callId, text: "Second answer.\n" });
  assert.equal(second.rejection?.checkId, "answer-not-for-open-call");
  assert.match(second.rejection!.value, /already has a saved answer/);
  assert.deepEqual(await readBytes(root, callPaths(callId).answer), answerBefore);
  assert.deepEqual(await readBytes(root, callPaths(callId).meta), metaBefore);
  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(await readText(root, (await readDelivery(root, FIRST)).bodyPath), "First imported answer.\n");
});

test("an answer on disk whose received status was not written is never replaced: a second import is rejected and the first answer is delivered", async t => {
  const { root } = await newTask(t);
  let failed = false;
  const hook = injector(null, async relative => {
    // saveAnswer writes meta (receipt), answer.txt, then meta (received): fail that last write once.
    if (!failed && relative.endsWith("/meta.json") && await exists(root, relative.replace(/meta\.json$/, "answer.txt"))) {
      failed = true;
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    }
  });
  const engine = await LightweightEngine.open(root, { store: { beforeWrite: hook.hook } });
  const callId = (await engine.advance()).view.openCall!.callId;
  const first = await engine.importManualAnswer({ callId, text: "First.\n" });
  assert.ok(isPause(first.view, "storage_io"));
  assert.equal((await readMeta(root, callId)).status, "sent", "the received status was not written");
  const second = await engine.importManualAnswer({ callId, text: "Second.\n" });
  assert.equal(second.rejection?.checkId, "answer-not-for-open-call");
  assert.equal(await readText(root, callPaths(callId).answer), "First.\n");
  const retried = await engine.executeExit("retry");
  assert.deepEqual(retried.view.position?.delivered, [FIRST]);
  assert.equal(await readText(root, (await readDelivery(root, FIRST)).bodyPath), "First.\n");
});

test("CallRecords.saveAnswer never replaces a saved answer", async t => {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root);
  const callId = (await engine.advance()).view.openCall!.callId;
  const records = new CallRecords(engine.store, () => new Date().toISOString());
  const meta = (await records.readMeta(callId))!;
  await records.saveAnswer(meta, { text: "Saved once.\n", finishReason: "manual" });
  const before = await readBytes(root, callPaths(callId).answer);
  await assert.rejects(records.saveAnswer(meta, { text: "Replacement\n", finishReason: "manual" }), /never replaced/);
  assert.deepEqual(await readBytes(root, callPaths(callId).answer), before);
});

test("an answer imported for an unknown call survives a crash before the pause is lifted: after restart it is delivered, never discarded or resent", async t => {
  for (const crashAt of ["received-status", "state"] as const) {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider(() => { throw new Error("socket hang up after the request was written"); });
    const engine = await LightweightEngine.open(root, { provider });
    assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown"));
    const callId = (await readState(root)).openCall!.callId;
    let dead = false;
    const crashing = new LightweightEngine(root, { provider, store: { lockOwnerPid: 2_147_000_002, isProcessAlive: pid => pid !== 2_147_000_002, beforeWrite: async relative => {
      if (dead) throw new Error("simulated crash: the process is gone");
      const answered = await exists(root, callPaths(callId).answer);
      if (answered && ((crashAt === "received-status" && relative.endsWith("/meta.json")) || (crashAt === "state" && relative === "run/state.json"))) {
        dead = true; throw new Error("simulated crash");
      }
    } } });
    await crashing.executeExit("import_manual_answer", { callId, text: "Checked answer.\n", declaredAuthorKind: "operator" }).catch(() => undefined);
    assert.ok(dead, crashAt);
    const restarted = await restart(root, { provider, store: { isProcessAlive: pid => pid !== 2_147_000_002 } });
    const view = await restarted.getState();
    assert.deepEqual(view.machine, { kind: "waiting_user", reason: "between_stages" }, `${crashAt}: the unknown outcome is resolved by the saved answer`);
    const continued = await restarted.advance();
    assert.deepEqual(continued.view.position?.delivered, [FIRST]);
    assert.equal(await readText(root, (await readDelivery(root, FIRST)).bodyPath), "Checked answer.\n");
    assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
    assert.equal(provider.count, 1, "nothing is resent");
  }
  void fs; void path;
});
