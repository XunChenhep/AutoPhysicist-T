// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"; about 31 s, in real time). The
// engine's and the service's wait for a program run they aborted (M11a review finding; charter 9.3: a wait is longer than what
// it wraps). The executor's end after an abort is bounded by its own timers: the process-tree termination (taskkill /T /F is
// waited for at most PROGRAM_TREE_KILL_WAIT_MS, 10 s), then the wait for the process to end (PROGRAM_TERMINATION_WAIT_MS,
// 10 s), then the recording of the end. The wait was 10 s + 2 s, so after a slow taskkill the engine saved the run as
// interrupted, "nothing it may still produce is used", while the executor then recorded it as user cancelled and registered
// its files as program output. The real program execution runs over fake processes (helpers/fakePrograms.ts) with the
// production termination wait, and the tree termination replaced through its test seam by one that takes its whole bound;
// the timers are real, so the cases take their real time (they run side by side):
//   A (engine, pause): the process ends 3 s after the termination's bound; the operation is user cancelled, as its record;
//   B (engine, pause): the process never ends; the executor returns "end not confirmed" after 20 s, the operation says so, as
//     its record;
//   C (engine, pause): a termination that does not return at all; the engine's wait ends and the operation is interrupted
//     without claiming unused what the executor still records: it names the execution record, which then says how it ended;
//   D (service, a user's python request, Cancel): as A through the tools route.
// Before the fix A, B and D were saved as interrupted after 12 s and C claimed the files unused; nothing touches the network.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { CompositeTools } from "../../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, isFinalExecutionStatus, type ExecutionRecord } from "../../../src/lightweight/tools/python.js";
import { PROGRAM_TERMINATION_WAIT_MS, PROGRAM_TREE_KILL_WAIT_MS, programStopGraceMs, toolRoundPaths, type ToolOpRecord } from "../../../src/lightweight/toolRounds.js";
import type { ProviderRequest } from "../../../src/lightweight/types.js";
import { readFileRegistry } from "../../../src/lightweight/userFiles.js";
import { FakePrograms } from "../helpers/fakePrograms.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";
import { ScriptedProvider, waitFor } from "../helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "../helpers/scriptedTools.js";
import { newTask, readJson, readJsonLines } from "../helpers/taskFixture.js";

const RUN = toolBlock([{ tool: "python", entrypoint: "working/long.py" }], "Running the program.\n");
const DELIVERY = structuredAnswer({ body: "Delivered after the program round.\n", note: "Note.\n" });
const author = () => new ScriptedProvider((request: ProviderRequest) => ({ text: request.requestText.includes("## Tool rounds of this stage") ? DELIVERY : RUN, finishReason: "stop" }));
const SCRIPT = () => ({ stdout: "iteration 1\n", files: { "result.csv": "x,y\n1,2\n" }, exit: "hang" as const });
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const LATE_END_MS = 3_000;

async function programTask(t: TestContext, root?: string): Promise<string> {
  const task = root ?? (await newTask(t)).root;
  await fs.mkdir(path.join(task, "working"), { recursive: true });
  await fs.writeFile(path.join(task, "working", "long.py"), "print('long')\n");
  return task;
}

/** The program's output registered as program output of its run (the executor's registration). */
async function registeredOutput(root: string, recordPath: string): Promise<boolean> {
  const registry = await readFileRegistry(new FileRunStore(root));
  return registry.some(file => file.path === "working/result.csv" && file.origin === "program_output" && file.status === "in_use" && file.execution?.recordPath === recordPath);
}

type Termination = "late_end" | "never_ends" | "never_returns";

/** A program run in a stage, paused while it runs; the tree termination takes its whole bound (or never returns). */
async function pausedRun(t: TestContext, termination: Termination) {
  const programs = new FakePrograms();
  programs.script = SCRIPT;
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  // Registered before the task's temporary directory (after hooks run in order): whatever an assertion left, the termination
  // returns and the fake processes end, so the executor records the run's end and the test process can exit.
  t.after(async () => {
    release();
    for (const run of programs.running) await programs.terminate(run.pid);
    await delay(500);
  });
  const root = await programTask(t);
  const terminateTree = async (pid: number) => {
    if (termination === "never_returns") { await released; await programs.terminate(pid); return; }
    await delay(PROGRAM_TREE_KILL_WAIT_MS); // taskkill reached its bound and was given up
    if (termination === "late_end") setTimeout(() => { void programs.terminate(pid); }, LATE_END_MS);
  };
  const provider = author();
  const engine = await LightweightEngine.open(root, { provider, tools: programs.tools({ terminationWaitMs: PROGRAM_TERMINATION_WAIT_MS, terminateTree }) });
  const advancing = engine.advance();
  await waitFor(() => programs.running.length === 1);
  await waitFor(async () => { try { await fs.access(path.join(root, "working", "result.csv")); return true; } catch { return false; } });
  const pausedAt = Date.now();
  await engine.pause();
  const result = await advancing;
  const elapsed = Date.now() - pausedAt;
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.requests[0].callId).op(1));
  const recordPath = executionPaths(op.opId).record;
  return { root, programs, engine, result, elapsed, op, recordPath, release };
}

test("the engine's and the service's wait for an aborted program run is longer than the executor's bounded end (tree termination, then the wait for the end, then recording it): the operation's result agrees with the execution record and the files registered as its program output", async t => {
  forgetProgramRuntime();
  assert.ok(programStopGraceMs(1_000) > PROGRAM_TREE_KILL_WAIT_MS + PROGRAM_TERMINATION_WAIT_MS, "the wait covers both of the executor's bounds");
  const grace = programStopGraceMs(1_000);

  const engineCase = async (termination: Exclude<Termination, "never_returns">) => {
    const run = await pausedRun(t, termination);
    assert.deepEqual(run.result.view.machine, { kind: "waiting_user", reason: "user_paused" }, termination);
    const record = await readJson<ExecutionRecord>(run.root, run.recordPath);
    if (termination === "late_end") {
      assert.ok(run.elapsed >= PROGRAM_TREE_KILL_WAIT_MS + LATE_END_MS - 200, `the engine waited for the run (${run.elapsed} ms), beyond the former 12 s`);
      assert.equal(run.op.result?.outcome, "cancelled", run.op.result?.summary);
      assert.match(run.op.result!.summary, /^The user paused the run while the program was running \(user cancelled\); the program working\/long\.py was ended after/);
      assert.equal(record.status, "cancelled");
    } else {
      assert.ok(run.elapsed >= PROGRAM_TREE_KILL_WAIT_MS + PROGRAM_TERMINATION_WAIT_MS - 200 && run.elapsed < grace, `the executor's own bound was waited for (${run.elapsed} ms)`);
      assert.equal(run.op.result?.outcome, "interrupted", run.op.result?.summary);
      assert.match(run.op.result!.summary, /its end was not confirmed within 10,000 ms/, "the executor's result: its end not confirmed");
      assert.equal(record.status, "interrupted");
      await run.programs.terminate(run.programs.runs[0].pid); // the fake process that never ended
    }
    assert.ok(run.op.result!.summary.startsWith(record.summary), `the operation's result is the executor's account of the run, as its record says: ${record.summary}`);
    assert.doesNotMatch(run.op.result!.summary, /nothing it may still produce is used/);
    assert.ok(await registeredOutput(run.root, run.recordPath), "its file is registered as program output of the run the result names");
    assert.equal((await readJsonLines<RunEvent>(run.root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
    assert.deepEqual(run.programs.running, []);
  };

  const neverReturns = async () => {
    const run = await pausedRun(t, "never_returns");
    assert.deepEqual(run.result.view.machine, { kind: "waiting_user", reason: "user_paused" });
    assert.ok(run.elapsed >= grace - 200 && run.elapsed < grace + 5_000, `the engine's wait ended after ${run.elapsed} ms (${grace} ms allowed)`);
    assert.equal(run.op.result?.outcome, "interrupted");
    assert.equal(run.op.result!.summary, `The user paused the run while this program run was running and it was not returned within ${Math.round(grace / 1000)} s, the time allowed for ending a program run; `
      + `its outcome is not known here. Its execution record (${run.recordPath}) says how it ended once that is recorded, and a file it produced is registered as program output of that run.`);
    // The executor still ends the run: its record says how, and its file is registered, as the operation's result says.
    run.release();
    await waitFor(async () => { const record = await readJson<ExecutionRecord>(run.root, run.recordPath).catch(() => null); return !!record && isFinalExecutionStatus(record.status); }, 10_000);
    assert.equal((await readJson<ExecutionRecord>(run.root, run.recordPath)).status, "cancelled");
    await waitFor(() => registeredOutput(run.root, run.recordPath), 10_000);
    assert.deepEqual(run.programs.running, []);
  };

  const serviceCase = async () => {
    const programs = new FakePrograms();
    programs.script = SCRIPT;
    const terminateTree = async (pid: number) => { await delay(PROGRAM_TREE_KILL_WAIT_MS); setTimeout(() => { void programs.terminate(pid); }, LATE_END_MS); };
    const python = programs.tools({ terminationWaitMs: PROGRAM_TERMINATION_WAIT_MS, terminateTree });
    const h = await startHarness(t, { tools: new CompositeTools([python]), programs: python });
    const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
    const root = await programTask(t, path.join(h.appData, "lightweight", "tasks", taskId));
    const flying = h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "python", params: { entrypoint: "working/long.py" } });
    await waitFor(() => programs.running.length === 1);
    await waitFor(async () => { try { await fs.access(path.join(root, "working", "result.csv")); return true; } catch { return false; } });
    const cancelledAt = Date.now();
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/cancel`, {})).status, 200);
    const answer = await flying;
    const elapsed = Date.now() - cancelledAt;
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    assert.ok(elapsed >= PROGRAM_TREE_KILL_WAIT_MS + LATE_END_MS - 200, `the service waited for the run (${elapsed} ms), beyond the former 12 s`);
    assert.equal(answer.body.operation.status, "cancelled", answer.body.operation.summary);
    assert.match(answer.body.operation.summary, /The user stopped the run while the program was running \(user cancelled\)/);
    const [execution] = (await h.call("GET", `${LW}/tasks/${taskId}/executions`)).body.executions;
    assert.equal(execution.status, "cancelled");
    assert.ok(await registeredOutput(root, executionPaths(execution.execId).record));
    assert.deepEqual(programs.running, []);
  };

  const outcomes = await Promise.allSettled([engineCase("late_end"), engineCase("never_ends"), neverReturns(), serviceCase()]);
  const failed = outcomes.flatMap((outcome, index) => (outcome.status === "rejected" ? [`${["A late end", "B never ends", "C never returns", "D service"][index]}: ${outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)}`] : []));
  assert.deepEqual(failed, []);
});
