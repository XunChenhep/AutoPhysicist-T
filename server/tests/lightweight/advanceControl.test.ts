// Single advance entry, per-task lease, duplicate advance through the check registry, and the
// pause/stop checkpoints (before send, before commit), Auto and restart.
import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { callPaths } from "../../src/lightweight/calls.js";
import { registryEntry } from "../../src/lightweight/checkRegistry.js";
import { checkpoint, discardTaskRuntime, taskRuntime } from "../../src/lightweight/control.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { EVENT_CLASSES, type ProviderAnswer } from "../../src/lightweight/types.js";
import { deferred, ScriptedProvider, syntheticAnswer, waitFor } from "./helpers/scriptedProvider.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import { CRASHED_PID, exists, injector, isPause, newTask, readBytes, readDelivery, readJson, readJsonLines, readMeta, readState, restart, tempDirectory } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;

test("concurrent advance: one wins, the other is rejected through the registry, the run is not paused and rounds.json is untouched", async t => {
  const { root } = await newTask(t);
  const answer = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => answer.promise);
  const engine = await LightweightEngine.open(root, { provider });
  const roundsBefore = await readBytes(root, "run/rounds.json");
  const first = engine.advance();
  await waitFor(() => provider.count === 1);

  for (const [origin, contender] of [["user", engine], ["driver", new LightweightEngine(root, { provider })], ["auto", engine]] as const) {
    const second = await contender.advance(origin);
    assert.ok(second.rejection, `${origin} advance was rejected`);
    assert.equal(second.rejection.checkId, "duplicate-advance");
    assert.equal(second.rejection.httpStatus, 409);
    assert.equal(second.rejection.origin, origin);
    assert.equal(second.rejection.message, registryEntry("duplicate-advance").promptText);
    assert.ok(second.rejection.location && second.rejection.value && second.rejection.acceptable);
    assert.ok(!isPause(second.view), "a duplicate advance never pauses the run");
    assert.deepEqual(await readBytes(root, "run/rounds.json"), roundsBefore);
  }
  const running = await engine.getState();
  assert.equal(running.busy, true);
  assert.deepEqual(running.machine, { kind: "executing", activity: "model_call" });

  answer.resolve(syntheticAnswer(provider.requests[0]));
  const winner = await first;
  assert.equal(winner.rejection, undefined);
  assert.deepEqual(winner.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1);
  assert.deepEqual(await readBytes(root, "run/rounds.json"), roundsBefore, "rejections are never counted as rounds");
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  const rejections = events.filter(event => event.kind === "rejection");
  assert.equal(rejections.length, 3);
  assert.ok(rejections.every(event => event.checkId === "duplicate-advance" && event.class === "user_action"));
  assert.ok(events.every(event => (EVENT_CLASSES as readonly string[]).includes(event.class)));
  assert.ok(!events.some(event => event.kind === "technical_pause"));
});

async function lockHoldingChild(t: TestContext, root: string): Promise<ChildProcessWithoutNullStreams> {
  const storeModule = new URL("../../src/lightweight/store.ts", import.meta.url).href;
  const code = `import { FileRunStore } from ${JSON.stringify(storeModule)};
    const store = new FileRunStore(${JSON.stringify(root)});
    await store.withLock(async () => {
      process.stdout.write('LOCKED\\n');
      await new Promise(resolve => { process.stdin.once('data', resolve); process.stdin.resume(); });
      process.stdin.pause();
    });`;
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)), stdio: "pipe", windowsHide: true, env,
  });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += String(chunk); });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) { const closed = once(child, "close"); child.kill(); await closed; } });
  await new Promise<void>((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(new Error(`child did not take the lock: ${stderr}`)), 20_000);
    child.stdout.on("data", chunk => { output += String(chunk); if (output.includes("LOCKED\n")) { clearTimeout(timeout); resolve(); } });
    child.once("exit", () => { clearTimeout(timeout); reject(new Error(`child exited early: ${stderr}`)); });
  });
  return child;
}

test("an advance while another process holds the task lock is rejected as a duplicate; a dead owner's lock is recovered", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = new LightweightEngine(root, { provider });
  const child = await lockHoldingChild(t, root);
  const rejected = await engine.advance();
  assert.equal(rejected.rejection?.checkId, "duplicate-advance");
  assert.equal(provider.count, 0);
  const closed = once(child, "close");
  child.kill();
  await closed;
  // The killed child left its lock file behind; the engine recovers the dead owner's lock.
  assert.ok(await exists(root, ".engine-lock"));
  const advanced = await engine.advance();
  assert.equal(advanced.rejection, undefined);
  assert.deepEqual(advanced.view.position?.delivered, [FIRST]);
});

for (const control of ["pause", "stop"] as const) {
  test(`${control} at the before-send checkpoint: the prepared call is not sent, the state persists, resume sends the same call`, async t => {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider();
    const holder: { engine?: LightweightEngine; requested: boolean } = { requested: false };
    // Requested while the request files are being written, i.e. just before the send checkpoint.
    const hook = injector(null, async relative => {
      if (relative.endsWith("/meta.json") && provider.count === 0 && !holder.requested) { holder.requested = true; await holder.engine![control](); }
    });
    const engine = holder.engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: hook.hook } });
    await engine.setAuto(true);
    const result = await engine.advance();
    const reason = control === "pause" ? "user_paused" : "user_stopped";
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason });
    assert.equal(provider.count, 0);
    const callId = result.view.openCall!.callId;
    assert.equal((await readMeta(root, callId)).status, "prepared");
    assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason }, "persisted in run/state.json");
    const control_ = await readJson<{ request: string; auto: boolean }>(root, "control.json");
    assert.equal(control_.request, control);
    assert.equal(control_.auto, control === "pause", "only stop turns Auto off");

    const reopened = await restart(root, { provider });
    assert.deepEqual((await reopened.getState()).machine, { kind: "waiting_user", reason }, "still paused after restart");
    assert.deepEqual((await reopened.advance()).view.machine, { kind: "waiting_user", reason });
    assert.equal(provider.count, 0);
    const resumed = await reopened.resume();
    assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
    assert.deepEqual(provider.callIds, [callId], "the prepared call is the one sent");
  });

  test(`${control} at the before-commit checkpoint: the answer is saved, nothing is committed until resume`, async t => {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider();
    const holder: { engine?: LightweightEngine } = {};
    const hook = injector(null, async relative => { if (relative.endsWith("/answer.txt")) await holder.engine![control](); });
    const engine = holder.engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: hook.hook } });
    const result = await engine.advance();
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
    const callId = provider.callIds[0];
    assert.equal((await readMeta(root, callId)).status, "received");
    assert.ok(await exists(root, callPaths(callId).answer));
    assert.equal(await exists(root, `${stageDirectory(FIRST)}/delivery.json`), false);
    const resumed = await (await restart(root, { provider })).resume();
    assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
    assert.equal(provider.count, 1);
    assert.deepEqual((await readDelivery(root, FIRST)).callIds, [callId]);
  });
}

// checkpoint() applies one rule whatever its name, so this test proves only the reading order.
// The behaviour of before_send and before_commit is tested above; between_tools (engine core M3) is
// tested in toolRounds.test.ts ("between tools: ...", acceptance-procedure.md, 9.3).
test("checkpoint() reads the in-memory flag first, then control.json (one rule for every checkpoint name)", async t => {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider() });
  const now = new Date().toISOString();
  for (const name of ["before_send", "between_tools", "before_commit"] as const) assert.equal(await checkpoint(engine.store, now, name), null);
  taskRuntime(root).requested = "pause";
  for (const name of ["before_send", "between_tools", "before_commit"] as const) assert.equal(await checkpoint(engine.store, now, name), "pause");
  discardTaskRuntime(root);
  await engine.stop();
  discardTaskRuntime(root); // only the persisted request is left, as after a restart
  for (const name of ["before_send", "between_tools", "before_commit"] as const) assert.equal(await checkpoint(engine.store, now, name), "stop");
});

test("reading the state never writes: a crashed task is not recovered, re-marked or changed by getState", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  let dead = false;
  const crashAtAnswer = (relative: string) => {
    if (dead) throw new Error("simulated crash: the process is gone");
    if (relative.endsWith("answer.txt")) { dead = true; throw new Error("simulated crash"); }
  };
  const crashed = new LightweightEngine(root, { provider, store: { beforeWrite: crashAtAnswer, lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID } });
  await crashed.advance().catch(() => undefined);
  assert.ok(dead);
  discardTaskRuntime(root);
  const snapshot = async () => {
    const files: Record<string, string> = {};
    const visit = async (relative: string) => {
      for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
        const child = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) await visit(child); else files[child] = (await fs.readFile(path.join(root, child))).toString("base64");
      }
    };
    await visit("");
    return files;
  };
  const before = await snapshot();
  const reader = new LightweightEngine(root, { provider });
  const view = await reader.getState();
  assert.equal(view.openCall?.status, "sent", "the saved status is shown as it is on disk");
  assert.deepEqual(await snapshot(), before);
  assert.equal(provider.count, 1);
});

test("pause and stop while idle take effect at once; stop turns Auto off; a restart always starts with Auto off", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setAuto(true);
  assert.equal((await engine.pause()).control.auto, true);
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "user_paused" });
  const stopped = await engine.stop();
  assert.deepEqual(stopped.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal(stopped.control.auto, false);
  await engine.resume();
  await engine.setAuto(true);
  const reopened = await restart(root, { provider });
  assert.equal((await reopened.getState()).control.auto, false);
  assert.equal((await readJson<{ auto: boolean }>(root, "control.json")).auto, false);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.deepEqual(events.filter(event => event.kind === "user_control").map(event => event.kind === "user_control" && event.control), ["pause", "stop", "resume"]);
  assert.ok(events.filter(event => event.kind === "user_control").every(event => event.class === "user_action"));
});

test("Auto off: one Continue completes one stage and waits; Auto on runs all 25 stages to flow_complete (engineering fixture)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  const one = await engine.advance();
  assert.deepEqual(one.view.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.deepEqual(one.view.position?.delivered, [FIRST]);
  assert.equal((await engine.runAuto()).view.position?.delivered.length, 1, "runAuto does nothing while Auto is off");
  await engine.setAuto(true);
  const done = await engine.runAuto();
  assert.deepEqual(done.view.machine, { kind: "flow_complete" });
  assert.deepEqual(done.view.position?.delivered, LIGHTWEIGHT_STAGES.map(stage => stage.id));
  assert.equal(provider.count, 25);
  assert.deepEqual((await engine.advance()).view.machine, { kind: "flow_complete" });
  assert.equal(provider.count, 25);
  for (const stage of LIGHTWEIGHT_STAGES) {
    const record = await readDelivery(root, stage.id);
    assert.equal(record.pdf.status, "pending", "PDF is off the commit path");
    assert.equal(record.researchNote.givenSeparately, false);
    assert.equal(record.issuesAndRevisions.givenSeparately, false);
    assert.ok(record.localNotes.some(note => note.kind === "whole_answer_as_body"));
  }
});

test("a lock that cannot be removed after an advance keeps the advance's result; the same process continues at once", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  let failUnlock = false;
  const engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: (relative, mutation) => {
    if (failUnlock && mutation === "unlock" && relative === ".engine-lock") { failUnlock = false; throw Object.assign(new Error("resource busy or locked, unlink"), { code: "EIO" }); }
  } } });
  failUnlock = true;
  const first = await engine.advance();
  assert.equal(first.rejection, undefined);
  assert.deepEqual(first.view.position?.delivered, [FIRST], "the committed stage is reported, not an exception");
  assert.ok(await exists(root, ".engine-lock"), "the lock file was left behind");
  const activity = await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl");
  assert.ok(activity.some(entry => entry.kind === "task_lock" && /could not be removed/.test(entry.detail)));
  const second = await engine.advance();
  assert.equal(second.rejection, undefined, "not a duplicate advance");
  assert.deepEqual(second.view.position?.delivered, [FIRST, LIGHTWEIGHT_STAGES[1].id]);
  assert.equal(await exists(root, ".engine-lock"), false);
  assert.ok(!(await readJsonLines<RunEvent>(root, "run/events.jsonl")).some(event => event.kind === "rejection"));
});

test("an empty lock left by a crash before its owner record was written is busy while fresh and recovered once stale, never a permanent duplicate advance", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  await fs.writeFile(path.join(root, ".engine-lock"), "");
  const engine = await restart(root, { provider, store: { unreadableLockStaleMs: 60_000 } });
  assert.equal((await engine.advance()).rejection?.checkId, "duplicate-advance", "it may still be in creation");
  assert.equal(provider.count, 0);
  const old = new Date(Date.now() - 120_000);
  await fs.utimes(path.join(root, ".engine-lock"), old, old);
  const advanced = await engine.advance();
  assert.equal(advanced.rejection, undefined);
  assert.deepEqual(advanced.view.position?.delivered, [FIRST]);
  assert.ok((await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl")).some(entry => entry.kind === "task_lock" && /no readable owner record/.test(entry.detail)));
});

test("open() while another live process holds the lock does not skip restart recovery: the first operation that takes the lock turns Auto off", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  await (await LightweightEngine.open(root, { provider })).setAuto(true);
  let otherAlive = true;
  await fs.writeFile(path.join(root, ".engine-lock"), JSON.stringify({ pid: 424_242, nonce: "00000000-0000-4000-8000-000000000042" }));
  const reopened = await restart(root, { provider, store: { isProcessAlive: pid => (pid === 424_242 ? otherAlive : true) } });
  assert.equal((await reopened.getState()).control.auto, true, "recovery waits for the lock");
  assert.equal((await reopened.advance("auto")).rejection?.checkId, "duplicate-advance");
  otherAlive = false;
  const ran = await reopened.runAuto(5);
  assert.equal(ran.rejection, undefined);
  assert.equal(ran.view.control.auto, false, "restart recovery turned Auto off");
  assert.deepEqual((await readState(root)).position.delivered, [], "the Auto operation requested before recovery does not proceed");
  assert.equal(provider.count, 0);
  const continued = await reopened.advance();
  assert.deepEqual(continued.view.position?.delivered, [FIRST], "a user Continue proceeds");
});

test("createTask writes a new task in a staging directory: a failure leaves no partial task, and the same id can then be created", async t => {
  const tasksRoot = await tempDirectory(t);
  const taskId = "lw-00000000-0000-4000-8000-0000000000aa";
  await assert.rejects(LightweightEngine.createTask(tasksRoot, { taskId, store: { beforeWrite: relative => {
    if (relative === "run/state.json") throw Object.assign(new Error("injected failure"), { code: "EIO" });
  } } }), /injected failure/);
  assert.deepEqual(await fs.readdir(tasksRoot), [], "neither the task nor its staging directory is left");
  const root = await LightweightEngine.createTask(tasksRoot, { taskId });
  assert.deepEqual(await fs.readdir(tasksRoot), [taskId]);
  assert.deepEqual((await fs.readdir(root)).sort(), ["control.json", "run", "task.json"]);
  await assert.rejects(LightweightEngine.createTask(tasksRoot, { taskId }), /refusing to overwrite/);
});

test("a user resume that arrives while a stopped Auto step still holds the task is carried out as the user's operation, not dropped with Auto off (review of M5)", async t => {
  for (const origin of ["auto", "user"] as const) {
    const { root } = await newTask(t);
    const late = deferred<ProviderAnswer>();
    const provider = new ScriptedProvider(() => late.promise); // ignores the abort signal
    const holder: { engine?: LightweightEngine } = {};
    let armed = false;
    const answers: unknown[] = [];
    // The operation wrote user_stopped and is releasing the task lock; its lease is still held.
    const store = { beforeWrite: async (_relative: string, mutation: string) => {
      if (!armed || mutation !== "unlock") return;
      armed = false;
      answers.push(await holder.engine!.resume("user"));
    } };
    const engine = holder.engine = await LightweightEngine.open(root, { provider, stopGraceMs: 60_000, store });
    if (origin === "auto") await engine.setAuto(true);
    const running = engine.advance(origin);
    await waitFor(() => provider.count === 1);
    await engine.stop();
    const callId = provider.requests[0].callId;
    await waitFor(async () => (await readMeta(root, callId)).status === "sent_after_stop");
    armed = true;
    late.resolve(syntheticAnswer(provider.requests[0]));
    const settled = await running;
    assert.equal(answers.length, 1, `${origin}: the resume arrived while the operation held the task`);
    assert.equal((answers[0] as { rejection?: unknown }).rejection, undefined);
    assert.equal(settled.rejection, undefined);
    assert.deepEqual(settled.view.machine, { kind: "waiting_user", reason: "between_stages" }, `${origin}: the resume was carried out`);
    assert.deepEqual(settled.view.position?.delivered, [FIRST]);
    assert.equal(settled.view.control.auto, false, "stop turned Auto off and resume does not turn it on");
    assert.equal(settled.view.control.request, "none");
    assert.equal(provider.count, 1, "the answer received after stop was committed, not requested again");
  }
});

test("an advance (Auto step or Continue) that arrives while a short internal step holds the task waits for it and runs; it is not refused as a duplicate advance (review of M5: an Auto step met a boundary change and Auto stalled)", async t => {
  for (const origin of ["auto", "user"] as const) {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider();
    const entered = deferred<void>(), gate = deferred<void>();
    t.after(() => gate.resolve());
    let hold = false;
    // The boundary change's internal step (it holds the task's lease) is held while it releases the task lock.
    const store = { beforeWrite: async (_relative: string, mutation: string) => {
      if (!hold || mutation !== "unlock") return;
      hold = false;
      entered.resolve();
      await gate.promise;
    } };
    const engine = await LightweightEngine.open(root, { provider, store });
    if (origin === "auto") await engine.setAuto(true);
    hold = true;
    const boundary = engine.setStopBoundary(FIRST);
    await entered.promise;
    assert.equal(taskRuntime(root).leaseHolder, "internal");
    const advancing = engine.advance(origin);
    const early = await Promise.race([advancing.then(() => "answered"), new Promise(resolve => setTimeout(resolve, 300, "waiting"))]);
    assert.equal(early, "waiting", `${origin}: the advance waits for the internal step instead of being refused`);
    gate.resolve();
    assert.equal((await boundary).rejection, undefined);
    const result = await advancing;
    assert.equal(result.rejection, undefined, `${origin}: ${JSON.stringify(result.rejection)}`);
    assert.deepEqual(result.view.position?.delivered, [FIRST]);
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(provider.count, 1);
    assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "rejection"), [], "no duplicate-advance is recorded");
  }
  // An operation that holds the task still refuses a second advance at once.
  const { root } = await newTask(t);
  const answer = deferred<ProviderAnswer>();
  const provider = new ScriptedProvider(() => answer.promise);
  const engine = await LightweightEngine.open(root, { provider });
  const first = engine.advance();
  await waitFor(() => provider.count === 1);
  const started = Date.now();
  assert.equal((await engine.advance("auto")).rejection?.checkId, "duplicate-advance");
  assert.ok(Date.now() - started < 1_000, "no wait while an operation holds the task");
  answer.resolve(syntheticAnswer(provider.requests[0]));
  assert.equal((await first).rejection, undefined);
});
