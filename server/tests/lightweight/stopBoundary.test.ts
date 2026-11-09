// Stop boundary (charter 9.3; implementation plan M3 item 10): persistent in control.json and held by
// the single advance path, so single steps, Auto, resume, restart and the test driver all stop after
// the boundary stage until the user changes the boundary.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { discardTaskRuntime } from "../../src/lightweight/control.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { crashingStore, injector, newTask, normalizeWrite, readJson, readJsonLines, readState, readText, restart, restartedStore } from "./helpers/taskFixture.js";

const [FIRST, SECOND, THIRD] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const AT_BOUNDARY = { kind: "waiting_user", reason: "stop_boundary" } as const;

async function atBoundary(t: Parameters<typeof newTask>[0], boundary = SECOND) {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  assert.equal((await engine.setStopBoundary(boundary)).rejection, undefined);
  assert.equal((await readJson<{ stopAfterStageId: string | null }>(root, "control.json")).stopAfterStageId, boundary, "persisted");
  for (let step = 0; step < 10 && (await readState(root)).position.delivered.at(-1) !== boundary; step++) await engine.advance();
  assert.deepEqual((await readState(root)).machine, AT_BOUNDARY, "the delivery of the boundary stage leaves the run at the boundary");
  return { root, provider, engine, calls: provider.count };
}

test("single step: after the boundary stage every Continue stays at the boundary and sends nothing", async t => {
  const { provider, engine, calls } = await atBoundary(t);
  for (let step = 0; step < 3; step++) {
    const result = await engine.advance();
    assert.deepEqual(result.view.machine, AT_BOUNDARY);
    assert.deepEqual(result.view.position?.delivered, [FIRST, SECOND]);
  }
  assert.equal(provider.count, calls);
});

test("Auto: the runner stops at the boundary and does not pass it", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(THIRD);
  await engine.setAuto(true);
  const result = await engine.runAuto();
  assert.deepEqual(result.view.machine, AT_BOUNDARY);
  assert.deepEqual(result.view.position?.delivered, [FIRST, SECOND, THIRD]);
  assert.equal(provider.count, 3);
  assert.deepEqual((await engine.advance("auto")).view.machine, AT_BOUNDARY, "an Auto advance also stops");
  assert.equal(provider.count, 3);
});

test("resume: a pause and resume at the boundary does not pass it", async t => {
  const { provider, engine, calls } = await atBoundary(t);
  await engine.pause();
  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.machine, AT_BOUNDARY);
  assert.equal(provider.count, calls);
});

test("restart: the boundary survives a restart; the reopened engine stays there", async t => {
  const { root, provider, calls } = await atBoundary(t);
  const reopened = await restart(root, { provider });
  assert.deepEqual((await reopened.getState()).machine, AT_BOUNDARY);
  assert.deepEqual((await reopened.advance()).view.machine, AT_BOUNDARY);
  assert.equal(provider.count, calls);
});

test("test driver: a driver advance does not pass the boundary; a changed boundary lets the run proceed, and a boundary behind the position holds nothing", async t => {
  const { root, provider, engine, calls } = await atBoundary(t);
  assert.deepEqual((await engine.advance("driver")).view.machine, AT_BOUNDARY);
  assert.equal(provider.count, calls);
  const moved = await engine.setStopBoundary(null);
  assert.deepEqual(moved.view.machine, { kind: "waiting_user", reason: "between_stages" }, "removing the boundary shows the run between stages at once");
  assert.deepEqual((await engine.advance("driver")).view.position?.delivered, [FIRST, SECOND, THIRD]);
  await engine.setStopBoundary(FIRST);
  assert.equal((await engine.advance()).view.position?.delivered.length, 4, "a boundary already passed holds nothing");
  const activity = await readJsonLines<{ kind: string }>(root, "run/activity.jsonl");
  assert.ok(activity.some(entry => entry.kind === "stop_boundary"));
  assert.equal((await engine.setStopBoundary("not_a_stage" as never)).rejection?.checkId, "operation-input-invalid");
});

test("a boundary set while the run waits between stages takes effect at once", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const set = await engine.setStopBoundary(FIRST);
  assert.deepEqual(set.view.machine, AT_BOUNDARY);
  assert.deepEqual((await readState(root)).machine, AT_BOUNDARY);
  assert.deepEqual((await engine.advance()).view.machine, AT_BOUNDARY);
  assert.equal(provider.count, 1);
});

test("resume path: a pause while the boundary stage's call is in flight (Auto on); resume commits the answer and waits at the boundary at once; Auto and a driver send nothing more (review of M3)", async t => {
  const { root } = await newTask(t);
  const holder: { engine?: LightweightEngine } = {};
  const provider = new ScriptedProvider(async request => {
    if (request.stageId === SECOND) await holder.engine!.pause();
    return syntheticAnswer(request);
  });
  holder.engine = await LightweightEngine.open(root, { provider });
  await holder.engine.setStopBoundary(SECOND);
  await holder.engine.setAuto(true);
  const paused = await holder.engine.runAuto();
  assert.deepEqual(paused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.deepEqual(paused.view.position?.delivered, [FIRST], "the answer arrived during the pause: saved, not committed");
  const resumed = await holder.engine.resume();
  assert.deepEqual(resumed.view.machine, AT_BOUNDARY, "the commit of the boundary stage leaves the run at the boundary");
  assert.deepEqual((await readState(root)).machine, AT_BOUNDARY);
  await holder.engine.runAuto();
  await holder.engine.advance("driver");
  assert.equal(provider.count, 2, "no request of the next stage");
});

test("restart path: a crash before any write of the boundary stage's delivery, then restart, Auto and a driver: the run delivers the boundary stage once and waits there; no request of the next stage is sent (review of M3)", async t => {
  // The writes of one advance of the boundary stage, counted the way the crash injector counts them.
  const probe = await newTask(t);
  await (await LightweightEngine.open(probe.root, { provider: new ScriptedProvider() })).setStopBoundary(FIRST);
  discardTaskRuntime(probe.root);
  const recording = injector(null);
  await new LightweightEngine(probe.root, { provider: new ScriptedProvider(), store: { beforeWrite: recording.hook } }).advance();
  const cells = recording.writes.length;
  assert.ok(cells > 10, `the boundary stage writes ${cells} files`);
  for (let index = 0; index < cells; index++) {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider();
    await (await LightweightEngine.open(root, { provider })).setStopBoundary(FIRST);
    discardTaskRuntime(root);
    const crash = injector({ index, mode: "crash" });
    await new LightweightEngine(root, { provider, store: crashingStore(crash) }).advance().catch(() => undefined);
    const label = `crash before ${normalizeWrite(recording.writes[index])} (#${index})`;
    const engine = await restart(root, { provider, store: restartedStore() });
    await engine.setAuto(true);
    const step = await engine.advance();
    if (step.view.machine.kind === "technical_pause") await engine.executeExit(step.view.machine.exits[0]);
    const state = await readState(root);
    if (state.position.delivered.length) assert.deepEqual(state.machine, AT_BOUNDARY, `${label}: the step that delivers the boundary stage ends at the boundary`);
    await engine.setAuto(true);
    await engine.runAuto();
    await engine.advance("driver");
    await engine.advance();
    const final = await readState(root);
    assert.deepEqual([final.position.delivered, final.machine], [[FIRST], AT_BOUNDARY], label);
    assert.equal(provider.requests.filter(request => request.stageId !== FIRST).length, 0, `${label}: no request of the next stage`);
  }
});

test("exit path: delivering the boundary stage through import_manual_answer or register_incomplete_delivery waits at the boundary at once (review of M3)", async t => {
  const unknown = await newTask(t);
  const failing = new ScriptedProvider((request, number) => { if (number === 1) throw new Error("socket hang up"); return syntheticAnswer(request); });
  const engine = await LightweightEngine.open(unknown.root, { provider: failing });
  await engine.setStopBoundary(FIRST);
  const paused = await engine.advance();
  assert.equal(paused.view.machine.kind, "technical_pause");
  const imported = await engine.executeExit("import_manual_answer", { callId: (await readState(unknown.root)).openCall!.callId, text: "Imported answer.\n" });
  assert.deepEqual(imported.view.machine, AT_BOUNDARY);
  assert.deepEqual((await engine.advance()).view.machine, AT_BOUNDARY);
  assert.equal(failing.count, 1);

  const truncated = await newTask(t);
  const cut = new ScriptedProvider(() => ({ text: "Cut off", finishReason: "length" }));
  const second = await LightweightEngine.open(truncated.root, { provider: cut });
  await second.setStopBoundary(FIRST);
  assert.equal((await second.advance()).view.machine.kind, "technical_pause");
  const registered = await second.executeExit("register_incomplete_delivery");
  assert.deepEqual(registered.view.machine, AT_BOUNDARY);
  const count = cut.count;
  assert.deepEqual((await second.advance()).view.machine, AT_BOUNDARY);
  assert.equal(cut.count, count);
});

test("a technical pause at the boundary: after the retry exit, the step itself holds the boundary (the state was between_stages, not stop_boundary) (review of M3)", async t => {
  const { root, provider, engine, calls } = await atBoundary(t);
  const control = await readText(root, "control.json");
  await fs.writeFile(path.join(root, "control.json"), "{ torn");
  assert.equal((await engine.advance()).view.machine.kind, "technical_pause");
  await fs.writeFile(path.join(root, "control.json"), control);
  const retried = await engine.executeExit("retry");
  assert.deepEqual(retried.view.machine, AT_BOUNDARY);
  assert.equal(provider.count, calls);
});
