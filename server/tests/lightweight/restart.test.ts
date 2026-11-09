// M5 restart of the service (dispose, forget the in-process runtime, start a new service on the same
// app-data root): Auto is off, a manual wait is kept, the startup scan applies a delivery record that was
// written while the stage position was not yet updated (no model call), and pending PDFs are compiled. M12a part B:
// a call found sent after the restart records no end (its active time is not known).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { readUsage } from "../../src/lightweight/budget.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { deferred } from "./helpers/scriptedProvider.js";
import { FakeCompiler, LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { CRASHED_PID, readJson, readState, restartedStore, tempDirectory } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);

async function restartHarness(t: Parameters<typeof startHarness>[0], previous: Harness, options: Parameters<typeof startHarness>[1] = {}): Promise<Harness> {
  await previous.close();
  await previous.service.forgetRuntime();
  return startHarness(t, { appData: previous.appData, ...options });
}

test("FP-R02 restart turns Auto off; FP-P05 a manual wait is kept across the restart", async t => {
  const first = await startHarness(t);
  const auto = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await first.call("PUT", `${LW}/tasks/${auto}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  await first.call("POST", `${LW}/tasks/${auto}/auto`, { enabled: true });
  await first.service.idle();
  assert.equal((await readJson<{ auto: boolean }>(taskRoot(first, auto), "control.json")).auto, true);
  const manual = (await first.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  await first.call("POST", `${LW}/tasks/${manual}/advance`, {});
  await first.service.idle();
  const waiting = (await first.call("GET", `${LW}/tasks/${manual}`)).body;
  assert.deepEqual(waiting.engine.machine, { kind: "executing", activity: "awaiting_manual" });
  const calls = first.fetch.count;

  const second = await restartHarness(t, first);
  const autoView = (await second.call("GET", `${LW}/tasks/${auto}`)).body;
  assert.equal(autoView.engine.control.auto, false, "Auto is off after the restart");
  assert.deepEqual(autoView.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
  const manualView = (await second.call("GET", `${LW}/tasks/${manual}`)).body;
  assert.deepEqual(manualView.engine.machine, { kind: "executing", activity: "awaiting_manual" }, "waiting for a manual answer survives the restart");
  assert.equal(manualView.manualWait.callId, waiting.manualWait.callId);
  await second.service.idle();
  assert.equal(second.fetch.count, 0, "the restart sent nothing");
  assert.equal(calls, 2);
  // The kept wait accepts its answer after the restart.
  const answer = await second.call("POST", `${LW}/tasks/${manual}/manual-response`, { callId: waiting.manualWait.callId, text: "# Manual answer\n\nImported after a restart.\n" });
  assert.equal(answer.status, 202);
  await second.service.idle();
  assert.deepEqual((await readState(taskRoot(second, manual))).position.delivered, ["reference_intake"]);
});

test("startup re-applies a delivery written while the stage position was not updated, without calling the model", async t => {
  // The first service's engine dies (every later write fails) right when it would move the position.
  let deliveryWritten = false, dead = false;
  const crashing = {
    lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID,
    beforeWrite: (relative: string, mutation: string) => {
      if (dead) throw new Error(`simulated crash: the process is gone (${mutation} ${relative})`);
      if (relative === "stages/01-reference_intake/delivery.json") deliveryWritten = true;
      if (deliveryWritten && relative === "run/state.json" && mutation === "write") {
        dead = true;
        throw Object.assign(new Error("injected crash before the position update"), { code: "EIO" });
      }
    },
  };
  const first = await startHarness(t, { engine: { store: crashing, runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 } });
  const taskId = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await first.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await first.service.idle();
  assert.ok(dead, "the crash happened");
  const root = taskRoot(first, taskId);
  assert.deepEqual((await readState(root)).position.delivered, [], "the position was not updated");
  assert.equal(first.fetch.count, 1);

  const second = await restartHarness(t, first, { engine: { store: restartedStore(), runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 } });
  await second.service.idle();
  const state = await readState(root);
  assert.deepEqual(state.position.delivered, ["reference_intake"], "the startup scan applied the saved delivery record");
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.equal(second.fetch.count, 0, "no model call");
  const pdf = (await second.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body;
  assert.equal(pdf.status.status, "available", "its reading version was compiled after the restart");
});

test("FP-R06 a call in flight shows a running deadline; after the process stopped, the next start closes its deadline record as process_stopped, the view shows it not running, and it cannot be extended", async t => {
  const first = await startHarness(t);
  const held = deferred<void>();
  first.fetch.script = () => ({ content: "# Reference Intake\n\nLate.\n", wait: held.promise });
  // Whatever fails, the held call is released at the end so that the first service can close.
  try {
    const taskId = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    assert.equal((await first.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    for (let wait = 0; first.fetch.count === 0 && wait < 1000; wait++) await new Promise(resolve => setTimeout(resolve, 5));
    const running = (await first.call("GET", `${LW}/tasks/${taskId}`)).body.openCall;
    assert.deepEqual([running.timer.running, running.timer.ended, running.timer.endedAt], [true, null, null], "the deadline of the call in flight runs");
    // The process stops while the call is in flight: its files as they are, without the task lock.
    const stopped = await tempDirectory(t);
    await fs.cp(first.appData, stopped, { recursive: true, filter: source => !path.basename(source).startsWith(".engine-lock") });
    const second = await startHarness(t, { appData: stopped });
    const view = (await second.call("GET", `${LW}/tasks/${taskId}`)).body;
    assert.deepEqual([view.engine.machine.kind, view.engine.machine.cause], ["technical_pause", "call_outcome_unknown"]);
    assert.equal(view.openCall.callId, running.callId);
    // M12a part B (decision D10): the end of a call found after a restart is not known; no end is recorded for it, so its active time is unknown.
    const meta = await readJson<{ status: string; endedAt?: string }>(path.join(stopped, "lightweight", "tasks", taskId), `calls/${running.callId}/meta.json`);
    assert.deepEqual([meta.status, meta.endedAt], ["unknown", undefined]);
    assert.match((await readUsage(new FileRunStore(path.join(stopped, "lightweight", "tasks", taskId)))).time.reasons.join(" "), new RegExp(`was not seen by the engine .*${running.callId}`));
    const timer = view.openCall.timer;
    assert.deepEqual([timer.running, timer.ended, timer.deadlineAt], [false, "process_stopped", running.timer.deadlineAt], "no running deadline is shown for a call no process runs");
    assert.equal(typeof timer.endedAt, "string");
    const saved = await readJson<{ ended: string }>(path.join(stopped, "lightweight", "tasks", taskId), `service/timers/${running.callId}.json`);
    assert.equal(saved.ended, "process_stopped", "the record itself is closed");
    const extend = await second.call("POST", `${LW}/tasks/${taskId}/extend`, { additionalSeconds: 1800 });
    assert.equal(extend.status, 409);
    assert.equal(extend.body.rejection.checkId, "operation-input-invalid");
    await second.service.idle();
    assert.equal(second.fetch.count, 0, "nothing is sent again");
  } finally {
    // The released call ends in the first service before the test's directories are removed.
    held.resolve();
    await first.service.idle();
  }
});

test("FP-P05 a PDF left pending by a stopped process is compiled at the next start; the interrupted attempt is kept and marked", async t => {
  const compiler = new FakeCompiler();
  const held = deferred<void>();
  compiler.hold = held.promise;
  const first = await startHarness(t, { compiler });
  const taskId = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await first.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await first.service.runner.idle(taskId);
  for (let wait = 0; compiler.inputs.length === 0 && wait < 400; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const pending = (await first.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(pending.status, "pending");
  // Shutdown aborts the running compile; the stage stays pending.
  first.service.dispose();
  held.resolve();
  await first.service.pdf.idle();
  assert.equal((await first.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status.status, "pending");
  const second = await restartHarness(t, first, { compiler: new FakeCompiler() });
  await second.service.idle();
  const status = (await second.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(status.status, "available");
  assert.deepEqual(status.attempts.map((attempt: { status: string; reason: string }) => [attempt.status, attempt.reason]), [["interrupted", "delivery"], ["available", "resume"]]);
  assert.equal(second.fetch.count, 0);
});
