// Program execution in the engine (implementation plan M11a item 1; charter 6, 7.1, 9.3), with the real program execution
// over fake processes (helpers/fakePrograms.ts): a pause or a stop while a program runs ends its process tree and the run is
// returned to the model as user cancelled (the run waits for the user; no technical pause); after a restart a run of unknown
// state is reconciled with its record and returned as interrupted with its output so far, never started again; any stage may
// run programs, bounded only by its supplementary rounds, and each request says what the task's configuration allows.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, waitFor } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertExecutionCorrespondence, CRASHED_PID, newTask, readJson, readJsonLines, restart, restartedStore } from "./helpers/taskFixture.js";

const RUN = toolBlock([{ tool: "python", entrypoint: "working/long.py" }], "Running the check program.\n");
const DELIVERY = structuredAnswer({ body: "Delivered after the program round.\n", note: "Note.\n" });
const author = () => new ScriptedProvider((request: ProviderRequest) => ({ text: request.requestText.includes("## Tool rounds of this stage") ? DELIVERY : RUN, finishReason: "stop" }));

async function programTask(t: TestContext): Promise<string> {
  const { root } = await newTask(t);
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working", "long.py"), "print('long')\n");
  return root;
}
async function opOf(root: string, callId: string): Promise<ToolOpRecord> { return readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(1)); }
async function firstToolCall(provider: ScriptedProvider): Promise<string> { return provider.requests[0].callId; }

for (const control of ["pause", "stop"] as const) {
  test(`${control} while a program runs: its process tree is ended, the operation is returned as user cancelled with its output so far, the run waits for the user (no technical pause); resuming sends the result with the next request`, async t => {
    forgetProgramRuntime();
    const root = await programTask(t);
    const programs = new FakePrograms();
    programs.script = () => ({ stdout: "iteration 1\n", exit: "hang" });
    const provider = author();
    const engine = await LightweightEngine.open(root, { provider, tools: programs.tools() });
    const advancing = engine.advance();
    await waitFor(() => programs.runs.length === 1 && programs.running.length === 1);
    await new Promise(resolve => setTimeout(resolve, 60));
    const view = control === "pause" ? await engine.pause() : await engine.stop();
    void view;
    const result = await advancing;
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
    assert.deepEqual(programs.terminatedPids, [programs.runs[0].pid], "the run's process tree was terminated");
    assert.deepEqual(programs.running, [], "nothing is left running");
    const op = await opOf(root, await firstToolCall(provider));
    assert.equal(op.status, "result_saved");
    assert.equal(op.result?.outcome, "cancelled");
    assert.match(op.result!.summary, new RegExp(`The user ${control === "pause" ? "paused" : "stopped"} the run while the program was running \\(user cancelled\\)`));
    const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
    assert.equal(record.status, "cancelled");
    const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
    assert.equal(events.filter(event => event.kind === "technical_pause").length, 0, "no technical pause");
    assert.equal(provider.count, 1, "no request was sent after the control");
    const resumed = await engine.resume();
    assert.deepEqual(resumed.view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id]);
    const next = provider.requests[1].requestText;
    assert.match(next, /Entry 1 \(python\): cancelled\. The user (paused|stopped) the run while the program was running \(user cancelled\)/);
    assert.match(next, /iteration 1/, "the output so far goes with the next request");
    assert.equal(programs.spawnCount, 1, "the program is never started again by itself");
  });
}

test("restart while a program runs: the operation is reconciled with its execution record and returned as execution interrupted with its output so far; it is never started again, the round is counted once, nothing pauses", async t => {
  forgetProgramRuntime();
  const root = await programTask(t);
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "partial result 1\n", exit: "hang" });
  const provider = author();
  // The first process dies while the program runs: every later write of its store fails, as after a crash.
  let dead = false;
  const store = { beforeWrite: () => { if (dead) throw Object.assign(new Error("simulated crash: the process is gone"), { code: "EIO" }); }, lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID };
  const first = new LightweightEngine(root, { provider, tools: programs.tools({ store }), store });
  const advancing = first.advance().catch(() => undefined);
  await waitFor(() => programs.running.length === 1);
  await new Promise(resolve => setTimeout(resolve, 60));
  dead = true;
  // The dead process's program ends with it (its job object on Windows); its engine cannot record anything.
  const [orphan] = programs.running;
  await programs.terminate(orphan.pid);
  await advancing;
  forgetProgramRuntime();
  const restarted = await restart(root, { provider, tools: programs.tools({ store: restartedStore() }), store: restartedStore() });
  const callId = provider.requests[0].callId;
  assert.equal((await opOf(root, callId)).status, "running", "the operation was running when the process died");
  const done = await restarted.advance();
  assert.deepEqual(done.view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id], JSON.stringify(done.view.machine));
  const op = await opOf(root, callId);
  assert.equal(op.result?.outcome, "interrupted");
  assert.match(op.result!.summary, /^Execution interrupted: the engine stopped \(a restart or a crash\) while working\/long\.py was running/);
  const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
  assert.equal(record.status, "interrupted");
  assert.ok(record.reconciledAt);
  const request = provider.requests.at(-1)!.requestText;
  assert.match(request, /Entry 1 \(python\): interrupted\. Execution interrupted/);
  assert.match(request, /partial result 1/, "the output so far goes back to the model");
  assert.equal(programs.spawnCount, 1, "never started again");
  const rounds = (await readJson<{ byStage: Record<string, { answers: unknown[] }> }>(root, "run/rounds.json")).byStage[LIGHTWEIGHT_STAGES[0].id]!.answers;
  assert.equal(rounds.length, 1, "the round is counted once");
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
  assert.deepEqual(programs.running, []);
  // M12a part A: the run reconciled after the restart has the copy of its script and its receipt (written from the reconciled record).
  assert.equal(record.receipt, executionPaths(op.opId).receipt);
  assert.match(await fs.readFile(path.join(root, ...record.receipt!.split("/")), "utf8"), /- Status: interrupted, no exit code;.*reconciled with its record after a restart/);
  await assertExecutionCorrespondence(root);
});

test("every stage offers python when program execution is configured, bounded only by the supplementary rounds; each request states the task's interpreter, working directory and limits; a stage runs a program and delivers", async t => {
  forgetProgramRuntime();
  const root = await programTask(t);
  await fs.mkdir(path.join(root, "service"), { recursive: true });
  await fs.writeFile(path.join(root, "service", "execution-config.json"), JSON.stringify({ schemaVersion: 1, pythonExecutable: null, workingDirectory: "working", timeoutMs: 120_000, outputBytes: 4096, savedAt: null }));
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "checked\n", files: { "check.txt": "ok\n" }, exit: 0 });
  // Stage 25 (Final Report) runs a program: late stages may execute too.
  const provider = new ScriptedProvider((request: ProviderRequest) => ({ finishReason: "stop",
    text: request.stageId === "final_report" && !request.requestText.includes("## Tool rounds of this stage") ? RUN : `Body of ${request.stageId}.\n` }));
  const engine = await LightweightEngine.open(root, { provider, tools: programs.tools() });
  await engine.setAuto(true);
  const done = await engine.runAuto(80);
  assert.deepEqual(done.view.machine, { kind: "flow_complete" });
  for (const request of provider.requests) {
    assert.match(request.requestText, /- python: Run a Python file of this task/, `${request.stageId} offers python`);
    assert.match(request.requestText, /In this task: the interpreter detected in the settings \(none is configured for this task\); working directory working\/; program time limit 120,000 ms; output limit 4,096 bytes/, request.stageId);
  }
  assert.equal(programs.spawnCount, 1);
  const last = provider.requests.at(-1)!;
  assert.equal(last.stageId, "final_report");
  assert.match(last.requestText, /Entry 1 \(python\): completed\. Python ran working\/long\.py and exited with code 0/);
  const meta = JSON.parse(await fs.readFile(path.join(root, callPaths(last.callId).meta), "utf8")) as { offeredTools: string[] };
  assert.ok(meta.offeredTools.includes("python"));
  // M12a part A: the run's copies and receipt correspond to its record and registrations.
  await assertExecutionCorrespondence(root);
});

// M11a review, chunk 7 (finding idx 32): the acceptance "超时、取消、配置错误交还不暂停" held only at the executor (pythonTools.test.ts,
// V2 python.real) for a time limit, an output limit and a configuration that allows no start; through the engine only a pause, a
// stop, a restart and a completed run were checked. Each of the three is a tool result the engine returns with the next request of
// the stage: the operation's result is failed (the limit named, or "Not started"), no technical pause is recorded, and the stage
// delivers. A technical pause added for such a result (a python result that failed with limits, or was not started) fails here.
for (const kind of ["time limit", "output limit", "no interpreter"] as const) {
  test(`python ${kind} through the engine: the operation's result is failed and goes to the model with the next request; nothing pauses; the stage delivers`, async t => {
    forgetProgramRuntime();
    const root = await programTask(t);
    if (kind === "output limit") {
      await fs.mkdir(path.join(root, "service"), { recursive: true });
      await fs.writeFile(path.join(root, "service", "execution-config.json"), JSON.stringify({ schemaVersion: 1, pythonExecutable: null, workingDirectory: "working", timeoutMs: 120_000, outputBytes: 2048, savedAt: null }));
    }
    const programs = new FakePrograms();
    programs.script = () => (kind === "time limit" ? { stdout: "started\n", exit: "hang" } : { stream: { piece: `${"y".repeat(255)}\n`, count: 200 }, exit: "hang" });
    const run = toolBlock([{ tool: "python", entrypoint: "working/long.py", ...(kind === "time limit" ? { timeoutMs: 200 } : {}) }], "Running the check program.\n");
    const provider = new ScriptedProvider((request: ProviderRequest) => ({ text: request.requestText.includes("## Tool rounds of this stage") ? DELIVERY : run, finishReason: "stop" }));
    const engine = await LightweightEngine.open(root, { provider, tools: programs.tools(kind === "no interpreter" ? { detectPython: async () => null } : {}) });
    const done = await engine.advance();
    assert.deepEqual(done.view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id], JSON.stringify(done.view.machine));
    assert.notEqual(done.view.machine.kind, "technical_pause");
    const op = await opOf(root, await firstToolCall(provider));
    assert.equal(op.status, "result_saved");
    assert.equal(op.result?.outcome, "failed", op.result?.summary);
    const expected = kind === "time limit" ? /^The run reached its time limit of 200 ms; the program working\/long\.py was ended/
      : kind === "output limit" ? /^Standard output and standard error together exceeded the output limit of 2,048 bytes; the program working\/long\.py was ended/
        : /^Not started: no Python interpreter is configured for this task and none was detected in the settings/;
    assert.match(op.result!.summary, expected);
    if (kind === "no interpreter") {
      assert.equal(programs.spawnCount, 0, "nothing is started");
      assert.equal(op.result!.limits, undefined);
    } else {
      assert.deepEqual(op.result!.limits, ["python-output-limit"]);
      assert.deepEqual(programs.terminatedPids, [programs.runs[0].pid], "the run's process tree was ended");
      const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
      assert.equal(record.status, kind === "time limit" ? "timed_out" : "output_limit");
    }
    assert.deepEqual(programs.running, [], "nothing is left running");
    assert.equal(provider.count, 2, "the stage's next request carries the result, and it delivers");
    const next = provider.requests[1].requestText;
    assert.match(next, new RegExp(String.raw`Entry 1 \(python\): failed\. ` + expected.source.slice(1)));
    assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0, "no technical pause");
  });
}

// M12a part A second review (finding 2): no absolute path of this machine reaches a request. A run's result goes to the model with the
// next request of its stage, and the operating system's error texts in it name absolute paths: a script that could not be read to
// keep its copy, a copy or a receipt that could not be written, and (in the result of a later run that replaces the file) the reason
// recorded for a copy that was not kept.
test("M12a part A second review: the results of runs whose script could not be read for its copy, or whose copy or receipt could not be written, go to the model without the absolute paths of this machine; the records keep the texts as they were", async t => {
  forgetProgramRuntime();
  const root = await programTask(t);
  const absolute = (relative: string) => path.join(root, ...relative.split("/"));
  await fs.writeFile(absolute("working/gone.py"), "print('gone')\n");
  const programs = new FakePrograms();
  let runs = 0;
  programs.script = () => ({ stdout: "ran\n", files: { "out.csv": `a\n${++runs}\n` }, exit: 0 });
  // The script goes away between the check that found it and the read of its bytes (the free-space check runs in between); the first
  // copy of an output and the first receipt cannot be written, the error naming the file's absolute path as the system's do.
  let removed = false;
  const failed: string[] = [];
  const tools = programs.tools({
    freeSpace: async () => { if (!removed) { removed = true; await fs.rm(absolute("working/gone.py")); } return null; },
    store: { beforeWrite: (relative: string) => {
      const part = relative.endsWith("/outputs/working/out.csv") ? "copy" : relative.endsWith("/receipt.md") ? "receipt" : null;
      if (part && !failed.includes(part)) { failed.push(part); throw Object.assign(new Error(`EIO: i/o error, open '${absolute(relative)}'`), { code: "EIO" }); }
    } },
  });
  const entries = [{ tool: "python", entrypoint: "working/gone.py" }, { tool: "python", entrypoint: "working/long.py" }, { tool: "python", entrypoint: "working/long.py" }];
  const provider = new ScriptedProvider((request: ProviderRequest) => ({ finishReason: "stop",
    text: request.requestText.includes("## Tool rounds of this stage") ? DELIVERY : toolBlock(entries, "Running the programs.\n") }));
  const engine = await LightweightEngine.open(root, { provider, tools });
  const done = await engine.advance();
  assert.deepEqual(done.view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id], JSON.stringify(done.view.machine));
  assert.deepEqual(failed, ["copy", "receipt"]);
  const second = `${await firstToolCall(provider)}-op-02`;
  const copy = `${executionPaths(second).outputs}/working/out.csv`, receipt = executionPaths(second).receipt;
  const next = provider.requests[1].requestText;
  assert.match(next, /Entry 1 \(python\): failed\. Not started: its program script working\/gone\.py could not be read to keep a copy of it \(ENOENT: [^)\n]*'working\/gone\.py'\)\. Nothing ran\./);
  assert.ok(next.includes(`Its receipt ${receipt} could not be written (Task file write failed for ${receipt}: EIO: i/o error, open '${receipt}'); it is written before the task's next request.`), next);
  assert.ok(next.includes(`working/out.csv (registered as program_output by ${executionPaths(second).record}; no copy of those bytes is kept (the copy could not be written (Task file write failed for ${copy}: EIO: i/o error, open '${copy}')))`), next);
  for (const form of new Set([root, await fs.realpath(root), root.replaceAll("\\", "/")])) assert.ok(!next.toLowerCase().includes(form.toLowerCase()), `no ${form} in the request`);
  assert.doesNotMatch(next, /(?:^|[\s('"`])[A-Za-z]:[\\/]/m, "no drive-letter path in the request");
  // The record keeps the text as it was (the receipt gives it masked, assertExecutionCorrespondence (d)).
  assert.ok((await readJson<ExecutionRecord>(root, executionPaths(second).record)).produced[0].notKept?.includes(absolute(copy)));
  await assertExecutionCorrespondence(root);
});
