// Shared parts of the execution injection matrices (M11a review, chunk 7): the scenarios, the injected first process and the
// checks of a model's program run in a tool round (injectionMatrixExecution.test.ts, and its second order in the V2 layer,
// v2/injectionMatrixExecution2.v2.ts) and of a user's program run through the service (injectionMatrixExecutionUser.test.ts
// and the same V2 file). Moved here unchanged from the two quick-layer files so that the V2 file uses the same cells.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { callPaths } from "../../../src/lightweight/calls.js";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import { LIGHTWEIGHT_STAGES } from "../../../src/lightweight/stages.js";
import { FileRunStore, type StoreMutation } from "../../../src/lightweight/store.js";
import { CompositeTools } from "../../../src/lightweight/tools/composite.js";
import { EXECUTIONS_DIRECTORY, executionPaths, forgetProgramRuntime, isFinalExecutionStatus, type ExecutionRecord, type PythonTools } from "../../../src/lightweight/tools/python.js";
import { toolRoundPaths, type ToolOpRecord } from "../../../src/lightweight/toolRounds.js";
import type { ProviderRequest } from "../../../src/lightweight/types.js";
import { readFileRegistry } from "../../../src/lightweight/userFiles.js";
import { armedInjector } from "./armedInjector.js";
import { FakePrograms, type FakeScript } from "./fakePrograms.js";
import { LW, startHarness, type Harness } from "./lightweightHttp.js";
import { ScriptedProvider } from "./scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertKeptCopies, CRASHED_PID, newTask, readJson, readJsonLines, readText } from "./taskFixture.js";

// ---------------------------------------------------------------- a model's run in a tool round (injectionMatrixExecution)

export const FIRST = LIGHTWEIGHT_STAGES[0].id;
export const EXECUTION_WRITE = (relative: string) => /^run\/executions\//.test(relative) || relative === "run/files.jsonl" || /\/ops\/01(?:\.output\.txt|\.json)$/.test(relative);
const RUN = toolBlock([{ tool: "python", entrypoint: "working/main.py" }], "Running the program.\n");
const DELIVERY = structuredAnswer({ body: "Delivered after the program round.\n", note: "Note.\n" });
export const answerFor = (text: string) => (text.includes("## Tool rounds of this stage") ? DELIVERY : RUN);
export const author = () => new ScriptedProvider((request: ProviderRequest) => ({ text: answerFor(request.requestText), finishReason: "stop" }));
export const SCRIPT = () => ({ stdout: "computed 42\n", files: { "result.csv": "x,y\n1,42\n" }, exit: 0 as const });

export async function programTask(t: TestContext): Promise<string> {
  const { root } = await newTask(t);
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working", "main.py"), "print('computed 42')\n");
  return root;
}

export async function driveToDelivery(engine: LightweightEngine, root: string): Promise<void> {
  for (let step = 0; step < 12; step++) {
    if ((JSON.parse(await readText(root, "run/state.json")) as { position: { delivered: string[] } }).position.delivered.includes(FIRST)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      if (view.machine.cause === "storage_io") assert.equal((await engine.executeExit("retry")).rejection, undefined);
      else if (view.machine.cause === "call_outcome_unknown") {
        const callId = view.openCall!.callId;
        assert.equal((await engine.executeExit("import_manual_answer", { callId, text: answerFor(await readText(root, callPaths(callId).request)), declaredAuthorKind: "test-recovery" })).rejection, undefined);
      } else assert.fail(`unexpected pause ${view.machine.cause}: ${view.machine.detail}`);
    } else assert.equal((await engine.advance()).rejection, undefined);
  }
  assert.fail("the stage was not delivered");
}

/** The execution writes of the scenario, in order (a dry run with an injector that never fires). */
export async function executionWrites(t: TestContext): Promise<string[]> {
  forgetProgramRuntime();
  const root = await programTask(t);
  const inject = armedInjector((relative, mutation) => mutation !== "unlock" && EXECUTION_WRITE(relative));
  inject.arm(Number.MAX_SAFE_INTEGER, "fail");
  const programs = new FakePrograms();
  programs.script = SCRIPT;
  const result = await new LightweightEngine(root, { provider: author(), tools: programs.tools({ store: { beforeWrite: inject.hook } }), store: { beforeWrite: inject.hook } }).advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  return inject.state.writes.map(write => write.replace(/call-[0-9a-f-]{36}/g, "<call>"));
}

/** A cell's first process: the stage runs its program with execution write `index` injected (a crash: the process dies there). */
export async function firstProcess(t: TestContext, index: number, mode: "fail" | "crash"): Promise<{ root: string; provider: ScriptedProvider; programs: FakePrograms }> {
  forgetProgramRuntime();
  const root = await programTask(t);
  const inject = armedInjector((relative, mutation) => mutation !== "unlock" && EXECUTION_WRITE(relative));
  inject.arm(index, mode);
  const store = { beforeWrite: inject.hook, lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID };
  const provider = author();
  const programs = new FakePrograms();
  programs.script = SCRIPT;
  await new LightweightEngine(root, { provider, tools: programs.tools({ store }), store }).advance().catch(() => undefined);
  assert.ok(inject.state.fired, "the injected write was reached");
  // A program still running when the process died ends with it (on Windows its job object ends it).
  for (const run of programs.running) await programs.terminate(run.pid);
  inject.disarm();
  if (mode === "crash") forgetProgramRuntime(); // a new process: no run and no held record of the old one
  return { root, provider, programs };
}

/** What holds once the stage delivered after the injected failures. */
export async function checkCell(root: string, programs: FakePrograms): Promise<void> {
  await assertInvariants(root);
  // M12a part A: the records, registrations, kept copies, receipt and request entries of the run correspond (acceptance A6).
  await assertExecutionCorrespondence(root);

  assert.ok(programs.spawnCount <= 1, "the program never runs twice");
  assert.deepEqual(programs.running, [], "nothing is left running");
  const answers = (await readJson<{ byStage: Record<string, { answers: { callId: string }[] }> }>(root, "run/rounds.json")).byStage[FIRST]!.answers;
  assert.equal(answers.length, 1, "the round is counted once");
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(answers[0].callId).op(1));
  assert.equal(op.status, "result_saved");
  const outcome = op.result!.outcome;
  assert.ok(["completed", "failed", "interrupted"].includes(outcome), `${outcome}: ${op.result!.summary}`);
  const task = new FileRunStore(root);
  const registry = await readFileRegistry(task);
  // Nothing registered lacks its bytes.
  for (const file of registry) assert.equal(createHash("sha256").update(await task.readBytes(file.path)).digest("hex"), file.sha256, `${file.path} is on disk as registered`);
  const recordPath = executionPaths(op.opId).record;
  const record = await task.readOptionalJson<ExecutionRecord>(recordPath);
  // M11a review, chunk 7: the record, when it was written, has its end; a completed run's record lists its file as registered.
  if (record) assert.ok(isFinalExecutionStatus(record.status), `the execution record has its end (${record.status})`);
  if (outcome === "completed") {
    assert.equal(programs.spawnCount, 1);
    assert.ok(record && record.status === "completed", `the record agrees with the result (${record?.status})`);
    const produced = registry.find(file => file.path === "working/result.csv" && file.status === "in_use");
    assert.ok(produced, "a completed run's file is registered (after a failed registration line, before the next tool operation, or at the restart)");
    assert.deepEqual([produced!.origin, produced!.execution?.recordPath], ["program_output", recordPath]);
    assert.ok(record!.produced.some(file => file.path === "working/result.csv" && file.registered), "the record lists the file as registered");
    assert.match(op.result!.output ?? await readText(root, op.result!.outputPath!), /computed 42/);
  } else if (outcome === "interrupted") {
    assert.match(op.result!.summary, /^Execution interrupted/);
    if (record) assert.ok(isFinalExecutionStatus(record.status), `an interrupted run's record is final (${record.status})`);
  } else {
    // failed: not started (its record could not be written, or its output files could not be prepared).
    assert.match(op.result!.summary, /^Not started: /);
    assert.equal(programs.spawnCount, 0, "a run that was not started never started");
  }
  const pauses = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").map(event => (event as { cause?: string }).cause);
  assert.ok(pauses.every(cause => cause === "storage_io" || cause === "call_outcome_unknown"), `only the engine's own writes pause: ${pauses.join(", ")}`);
}

// ---------------------------------------------------------------- a user's run through the service (injectionMatrixExecutionUser)

const ENGINE_DEFAULTS = { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 };
export const USER_WRITE = (relative: string) => /^run\/executions\//.test(relative) || relative === "run/files.jsonl" || relative.startsWith("service/user-tools");
export const userWriteLabel = (write: string) => write.replace(/user-tool-[0-9a-f-]{36}/g, "<run>");
const SCRIPTS: Record<string, FakeScript> = {
  "main.py": { stdout: "computed 42\n", files: { "result.csv": "x,y\n1,42\n" }, exit: 0 },
  "next.py": { stdout: "next\n", exit: 0 },
  "hang.py": { stdout: "working\n", files: { "partial.csv": "x\n1\n" }, exit: "hang" },
};
/** The user tool record's status for an execution record's end (service.ts userTool: the tool result's outcome). */
const OUTCOME: Record<string, string> = { completed: "completed", cancelled: "cancelled", interrupted: "interrupted", failed: "failed", timed_out: "failed", output_limit: "failed", not_started: "failed" };

export interface Backend { h: Harness; programs: FakePrograms; python: PythonTools }
export type Hook = (relative: string, mutation: StoreMutation) => void;

/** A backend process: the service with program execution over fake processes; every write of the process goes through `hook`. */
export async function backend(t: TestContext, appData?: string, hook?: Hook): Promise<Backend> {
  const programs = new FakePrograms();
  programs.script = name => SCRIPTS[name] ?? { exit: 0 };
  const store = hook ? { beforeWrite: hook } : undefined;
  const python = programs.tools(store ? { store } : {});
  const h = await startHarness(t, { ...(appData ? { appData } : {}), tools: new CompositeTools([python]), programs: python, ...(store ? { store, engine: { ...ENGINE_DEFAULTS, store } } : {}) });
  return { h, programs, python };
}

/** The backend dies: its program ends with it (its job object on Windows), and a new backend starts on the same app-data. */
export async function restartBackend(t: TestContext, dead: Backend, hook?: Hook): Promise<Backend> {
  for (const run of dead.programs.running) await dead.programs.terminate(run.pid);
  await dead.h.close();
  await dead.h.service.forgetRuntime();
  forgetProgramRuntime();
  return backend(t, dead.h.appData, hook);
}

export async function userTask(b: Backend): Promise<{ taskId: string; root: string }> {
  const answer = await b.h.call("POST", `${LW}/tasks`, {});
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  const taskId = answer.body.task.taskId as string;
  const root = path.join(b.h.appData, "lightweight", "tasks", taskId);
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  for (const name of Object.keys(SCRIPTS)) await fs.writeFile(path.join(root, "working", name), `print('${name}')\n`);
  return { taskId, root };
}
export const userRun = (b: Backend, taskId: string, entrypoint = "working/main.py") => b.h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "python", params: { entrypoint } });

async function executionRecords(root: string): Promise<ExecutionRecord[]> {
  const store = new FileRunStore(root);
  const records: ExecutionRecord[] = [];
  for (const name of await store.list(EXECUTIONS_DIRECTORY).catch(() => [] as string[])) {
    const record = await store.readOptionalJson<ExecutionRecord>(executionPaths(name).record);
    if (record) records.push(record);
  }
  return records;
}
interface UserToolLine { operationId: string; status: string; summary: string; executed?: { entrypoint?: string }; notes?: string[]; outputPath?: string }
async function userToolLines(root: string): Promise<UserToolLine[]> {
  const text = await fs.readFile(path.join(root, "service", "user-tools.jsonl"), "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map(line => JSON.parse(line) as UserToolLine);
}

/**
 * What must hold once the work after the failure is done. `backends`: every backend of the cell (the programs of each), the
 * last one current; `restarted`: a new backend started after the run (its startup scan saw the run); `answer`: the first
 * backend's answer to the request (null after a crash, when the process is gone). `entrypoint`: the run checked.
 */
export async function checkRun(root: string, taskId: string, backends: Backend[], options: { restarted: boolean; answer: { status: number; body: Record<string, unknown> } | null; entrypoint: string; produced: string | null }): Promise<void> {
  const current = backends.at(-1)!;
  // M12a part A: the records, registrations, kept copies and receipts of the task's runs correspond (acceptance A6).
  await assertExecutionCorrespondence(root);
  // M12a review fix batch 11: and every copy a record names is on disk with the sha256 the record gives (assertKeptCopies). checkCell has
  // it through assertInvariants; checkRun ran neither, so the cells of a user's run did not check its kept copies (the rest of
  // assertInvariants is of delivered stages, model calls and usage records, which a user's run does not change).
  await assertKeptCopies(root);
  const name = path.posix.basename(options.entrypoint);
  const starts = backends.flatMap(item => item.programs.runs).filter(item => path.basename(item.entrypoint) === name).length;
  assert.ok(starts <= 1, `the program never runs twice (${starts} starts)`);
  for (const item of backends) assert.deepEqual(item.programs.running, [], "nothing is left running");
  const task = new FileRunStore(root);
  const registry = await readFileRegistry(task);
  for (const file of registry) assert.equal(createHash("sha256").update(await task.readBytes(file.path)).digest("hex"), file.sha256, `${file.path} is on disk as registered`);
  const records = await executionRecords(root);
  assert.equal(records.filter(record => !isFinalExecutionStatus(record.status)).length, 0, `no execution record says running: ${records.map(record => `${record.execId} ${record.status}`).join(", ")}`);
  const record = records.find(item => item.entrypoint === options.entrypoint) ?? null;
  const lines = (await userToolLines(root)).filter(line => line.executed?.entrypoint === options.entrypoint);
  if (!record) {
    // Its start registration was never written: nothing ran, and at most the answer's own record says so.
    assert.equal(starts, 0, "a run without an execution record never started");
    assert.ok(lines.length <= 1 && lines.every(line => line.status === "failed" && /^Not started: /.test(line.summary)), JSON.stringify(lines));
    return;
  }
  if (record.status === "not_started") assert.equal(starts, 0, "a run not started never started");
  if (record.status === "completed" && options.produced) {
    const file = registry.find(item => item.path === options.produced && item.status === "in_use");
    assert.deepEqual([file?.origin, file?.requestedBy, file?.execution?.recordPath], ["program_output", "user", executionPaths(record.execId).record], `${options.produced} is the run's program output`);
    assert.ok(record.produced.some(item => item.path === options.produced && item.registered), "the record lists the file as registered");
  }
  const own = lines.filter(line => line.operationId === record.execId);
  assert.ok(own.length <= 1, `at most one user tool record for the run (${own.length})`);
  if (own.length) assert.equal(own[0].status, OUTCOME[record.status], `the user tool record agrees with the execution record (${own[0].status}: ${own[0].summary})`);
  if (options.restarted) {
    assert.equal(own.length, 1, `after a restart the run has its user tool record (execution record ${record.status})`);
    // A record the startup scan wrote says why: the backend stopped while the run ran (it was reconciled), or the run had ended
    // and only its user tool record was missing.
    const scan = (own[0].notes ?? []).find(note => note.startsWith("Recorded at the startup scan"));
    if (scan) assert.match(scan, record.reconciledAt ? /the backend stopped while this request was running/ : /the run had ended, but this record of the request had not been written/);
  }
  else if (options.answer) {
    if (options.answer.status === 201) assert.equal(own.length, 1, "an answered request has its record");
    else assert.deepEqual([options.answer.status, options.answer.body.cause, options.answer.body.toolExecuted, own.length], [500, "storage_io", true, 0], "a record that could not be saved is said so");
  }
  const view = (await current.h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.notEqual(view.engine?.machine?.kind, "technical_pause", "nothing pauses");
  assert.deepEqual(view.programRuns, []);
  assert.equal(current.h.fetch.count, 0, "no model call");
}

/** The writes of a user's run, in order (a dry run with an injector that never fires). */
export async function userRunWrites(t: TestContext): Promise<string[]> {
  forgetProgramRuntime();
  const probe = armedInjector((relative, mutation) => mutation !== "unlock" && USER_WRITE(relative));
  const b = await backend(t, undefined, probe.hook);
  const { taskId } = await userTask(b);
  probe.arm(Number.MAX_SAFE_INTEGER, "fail");
  const answer = await userRun(b, taskId);
  assert.deepEqual([answer.status, answer.body.operation?.status], [201, "completed"], JSON.stringify(answer.body));
  await b.h.close();
  return probe.state.writes;
}

/** A cell's first backend: the user's run with write `index` injected. */
export async function firstBackend(t: TestContext, index: number, mode: "fail" | "crash") {
  forgetProgramRuntime();
  const inject = armedInjector((relative, mutation) => mutation !== "unlock" && USER_WRITE(relative));
  const b = await backend(t, undefined, inject.hook);
  const { taskId, root } = await userTask(b);
  inject.arm(index, mode);
  const answer = await userRun(b, taskId);
  assert.ok(inject.state.fired, "the injected write was reached");
  return { b, inject, taskId, root, answer };
}
