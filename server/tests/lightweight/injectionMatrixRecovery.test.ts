// Crash and write-failure injection matrix, part two: restart recovery and every exit that writes
// (standing rule: every new persistent write joins the matrix). Each write is injected twice, as a
// failed write and as a crash; the task is then reopened as after a restart and driven to delivery
// with the exits a user would choose. Each cell checks that the injected write is the one its label names.
// The exit scenarios are shared with injectionMatrixRecovery2.test.ts (helpers/recoveryMatrix.ts), which
// runs the other half in parallel in the quick layer (split in the M5 review; the file took 95 s alone).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import type { TaskIdentity } from "../../src/lightweight/identity.js";
import { crashedAfterSend, defaultChoice, driveFirstStage, exitMatrix, exitScenarioNames, FIRST, IMPORTED, taskAt } from "./helpers/recoveryMatrix.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import {
  assertInvariants, CRASHED_PID, crashingStore, injector, isPause, newTask, normalizeWrite, readDelivery, readJson, readJsonLines, readMeta, readState, readText, restart, restartedStore,
} from "./helpers/taskFixture.js";

test("injection matrix: restart recovery (sent call without answer, Auto on)", async t => {
  const template = await crashedAfterSend(t);
  const probe = await taskAt(t, template);
  const record = injector();
  await restart(probe, { provider: new ScriptedProvider(), store: { ...restartedStore(), beforeWrite: record.hook } });
  const labels = record.writes.map(normalizeWrite);
  for (const point of ["write:control.json", "write:calls/<call>/meta.json", "write:run/state.json"]) assert.ok(labels.includes(point), `recovery writes ${point}`);
  for (const [index, label] of labels.entries()) for (const mode of ["fail", "crash"] as const) {
    await t.test(`recovery: ${mode} before write #${index + 1} (${label})`, async sub => {
      const root = await taskAt(sub, template);
      const callId = (await readState(root)).openCall!.callId;
      const inject = injector({ index, mode });
      const provider = new ScriptedProvider();
      await restart(root, { provider, store: crashingStore(inject) });
      assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), label);
      const engine = await restart(root, { provider, store: restartedStore() });
      await assertInvariants(root);
      const view = await engine.getState();
      assert.equal(view.control.auto, false, "Auto is off after the restart");
      assert.ok(isPause(view, "call_outcome_unknown") || isPause(view, "storage_io"), JSON.stringify(view.machine));
      assert.ok(["unknown", "sent"].includes((await readMeta(root, callId)).status));
      await driveFirstStage(engine, root, defaultChoice);
      await assertInvariants(root);
      assert.equal(provider.count, 0, "the unknown call is never resent");
      assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
      assert.equal(await readText(root, (await readDelivery(root, FIRST)).bodyPath), IMPORTED);
    });
  }
});

for (const name of exitScenarioNames(1)) test(`injection matrix: exit ${name}`, exitMatrix(name));

test("injection: a failed or crashed local-defect event (taskId mismatch) pauses as storage_io, then records the defect and its note exactly once", async t => {
  for (const mode of ["fail", "crash"] as const) {
    const { root } = await newTask(t);
    const identity = await readJson<TaskIdentity>(root, "task.json");
    await fs.writeFile(path.join(root, "task.json"), JSON.stringify({ ...identity, taskId: "lw-00000000-0000-4000-8000-00000000beef" }));
    const provider = new ScriptedProvider();
    let injected = false, dead = false;
    const store = { lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID, beforeWrite: (relative: string, mutation: string) => {
      if (dead) throw new Error("simulated crash: the process is gone");
      // The first append of the operation is the local-defect event.
      if (!injected && mutation === "append" && relative === "run/events.jsonl") {
        injected = true;
        if (mode === "crash") dead = true;
        throw Object.assign(new Error(`injected ${mode} before the local-defect event`), { code: "EIO" });
      }
    } };
    const crashing = new LightweightEngine(root, { provider, store });
    const result = await crashing.advance().catch(() => null);
    if (mode === "fail") assert.ok(result && isPause(result.view, "storage_io"), JSON.stringify(result?.view.machine));
    const engine = await restart(root, { provider, store: restartedStore() });
    for (let step = 0; step < 4 && !(await readState(root)).position.delivered.length; step++) {
      const view = await engine.getState();
      if (isPause(view, "storage_io")) await engine.executeExit("retry"); else await engine.advance();
    }
    assert.deepEqual((await readState(root)).position.delivered, [FIRST], mode);
    const defects = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "local_defect");
    assert.equal(defects.length, 1, `${mode}: one local-defect event`);
    assert.equal((await readDelivery(root, FIRST)).localNotes.filter(note => note.checkId === "task-id-directory-mismatch").length, 1, `${mode}: one note`);
    assert.equal(provider.count, 1);
  }
});

test("a write failure while saving an answer, without a restart: the retry saves the held answer; no resend, no unknown outcome", async t => {
  // saveAnswer writes meta.json (receipt), answer.txt, then meta.json (received).
  for (const [label, failAt] of [["receipt", 2], ["answer.txt", 0], ["received status", 3]] as const) {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider();
    let metaWrites = 0, failed = false;
    const engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: relative => {
      if (relative.endsWith("/meta.json")) metaWrites++;
      const hit = failAt === 0 ? relative.endsWith("/answer.txt") : relative.endsWith("/meta.json") && metaWrites === failAt + 1;
      if (!failed && hit) { failed = true; throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); }
    } } });
    const paused = await engine.advance();
    assert.ok(isPause(paused.view, "storage_io"), `${label}: ${JSON.stringify(paused.view.machine)}`);
    const retried = await engine.executeExit("retry");
    assert.equal(retried.rejection, undefined);
    assert.deepEqual(retried.view.position?.delivered, [FIRST], label);
    assert.equal(provider.count, 1, `${label}: no resend`);
    const callId = (await readDelivery(root, FIRST)).callIds[0];
    assert.deepEqual((await readMeta(root, callId)).history.map(entry => entry.status), ["prepared", "sent", "received"], label);
    const causes = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).flatMap(event => (event.kind === "technical_pause" ? [event.cause] : []));
    assert.deepEqual(causes, ["storage_io"], `${label}: no unknown outcome`);
    assert.equal(await readText(root, (await readDelivery(root, FIRST)).bodyPath), syntheticAnswer(provider.requests[0]).text);
  }
});
