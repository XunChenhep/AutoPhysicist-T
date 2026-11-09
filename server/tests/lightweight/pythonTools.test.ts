// Program execution (implementation plan M11a items 1 and 5; charter 7, 7.1, 8, 9.3): tools/python.ts with fake program
// processes (helpers/fakePrograms.ts: the executor's records, output files, registrations and limits are real; only the
// interpreter is absent). Every outcome is the operation's result for the model, never a pause: a run over its output
// or time limit is ended (python-output-limit), a configuration that does not allow a start starts nothing, and the files
// a run produced are registered as program output linked to its execution record. Real interpreter runs, process trees
// and PIDs are in the V2 layer (v2/python.real.v2.ts).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import { registerFiles } from "../../src/lightweight/provenance.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { RUNTIME_DEFAULTS } from "../../src/lightweight/runtimeDefaults.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import {
  BLANKED_ON_WINDOWS, compactExecutionEnvironmentPath, executionPaths, forgetProgramRuntime, LOCAL_STORAGE_NOTE, OUTPUT_DRAIN_MS, PYTHON_FLAGS, programEnvironment, RUNPY_WRAPPER, type ExecutionRecord,
} from "../../src/lightweight/tools/python.js";
import { PROGRAM_TERMINATION_WAIT_MS, PROGRAM_TREE_KILL_WAIT_MS, programStopGraceMs, userControlAbort, type ToolOperation, type ToolResult } from "../../src/lightweight/toolRounds.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { FakePrograms, type FakeScript } from "./helpers/fakePrograms.js";
import { deferred, waitFor } from "./helpers/scriptedProvider.js";
import { assertExecutionCorrespondence, beforeRemoval, exists, newTask, readJson, readText, tempDirectory } from "./helpers/taskFixture.js";

const CALL = "call-00000000-0000-4000-8000-0000000000a1";
let opNumber = 0;
function operation(root: string, params: Record<string, unknown>, signal = new AbortController().signal): ToolOperation {
  opNumber++;
  return { opId: `${CALL}-op-${String(opNumber).padStart(2, "0")}`, callId: CALL, stageId: "derivation_execution", position: opNumber, tool: "python", params, taskRoot: root, signal, requestedBy: "model" };
}
async function taskWithPrograms(t: TestContext, programs: string[] = ["main.py"]): Promise<string> {
  const { root } = await newTask(t);
  for (const name of programs) {
    await fs.mkdir(path.dirname(path.join(root, "working", name)), { recursive: true });
    await fs.writeFile(path.join(root, "working", name), "print('fixture')\n");
  }
  return root;
}
const record = (root: string, execId: string) => readJson<ExecutionRecord>(root, executionPaths(execId).record);
const config = (root: string, value: Record<string, unknown>) => fs.mkdir(path.join(root, "service"), { recursive: true })
  .then(() => fs.writeFile(path.join(root, "service", "execution-config.json"), JSON.stringify({ schemaVersion: 1, pythonExecutable: null, workingDirectory: "working", timeoutMs: 3_600_000, savedAt: null, ...value })));

test("python-output-limit: output over the task's output limit ends the run's process tree and returns the output up to the limit, marked as cut, naming the limit; within the limit the same tool completes (satisfiable); nothing pauses", async t => {
  const root = await taskWithPrograms(t, ["big.py", "small.py"]);
  await config(root, { outputBytes: 2048 });
  const programs = new FakePrograms();
  programs.script = name => (name === "big.py" ? { stream: { piece: `${"x".repeat(499)}\n`, count: 40 }, exit: "hang" } : { stdout: "small result\n", exit: 0 });
  const tools = programs.tools();
  const big = operation(root, { entrypoint: "working/big.py" });
  const over = await tools.execute(big);
  assert.equal(over.outcome, "failed", over.summary);
  assert.deepEqual(over.limits, ["python-output-limit"]);
  assert.match(over.summary, /Standard output and standard error together exceeded the output limit of 2,048 bytes; the program working\/big\.py was ended after [\d.]+ s \(its process tree was terminated\)/);
  assert.match(over.output ?? "", /--- cut at the output limit: 2,048 of [\d,]+ bytes shown ---/);
  assert.ok(Buffer.byteLength(over.output ?? "") < 2048 + 400, "the output returned is bounded by the limit");
  assert.deepEqual(programs.terminatedPids, [programs.runs[0].pid], "the run's process tree was terminated");
  assert.equal((await record(root, big.opId)).status, "output_limit");
  const small = await tools.execute(operation(root, { entrypoint: "working/small.py" }));
  assert.equal(small.outcome, "completed", small.summary);
  assert.equal(small.limits, undefined, "no limit applied within the limits");
  assert.match(small.output ?? "", /small result/);
  assert.deepEqual(programs.running, [], "no program is left running");
});

test("time limit: a run that reaches the task's program time limit (or the shorter limit the request names) is ended and says so; a longer requested limit is capped at the task's; the result is returned, never a pause", async t => {
  const root = await taskWithPrograms(t, ["slow.py", "quick.py"]);
  await config(root, { timeoutMs: 1000 });
  const programs = new FakePrograms();
  programs.script = name => (name === "slow.py" ? { stdout: "started\n", exit: "hang" } : { stdout: "done\n", exit: 0 });
  const tools = programs.tools();
  const slow = operation(root, { entrypoint: "working/slow.py", timeoutMs: 200 });
  const ended = await tools.execute(slow);
  assert.equal(ended.outcome, "failed");
  assert.deepEqual(ended.limits, ["python-output-limit"]);
  assert.match(ended.summary, /The run reached its time limit of 200 ms; the program working\/slow\.py was ended/);
  assert.match(ended.output ?? "", /started/, "the output so far is returned");
  const saved = await record(root, slow.opId);
  assert.deepEqual([saved.status, saved.limits.timeoutMs, saved.limits.requestedTimeoutMs, saved.limits.configuredTimeoutMs], ["timed_out", 200, 200, 1000]);
  const capped = operation(root, { entrypoint: "working/quick.py", timeoutMs: 86_400_000 });
  const done = await tools.execute(capped);
  assert.equal(done.outcome, "completed", done.summary);
  assert.match(done.summary, /the 86,400,000 ms requested is above the task's program time limit/);
  assert.equal((await record(root, capped.opId)).limits.timeoutMs, 1000, "the task's program time limit applies");
  assert.deepEqual(programs.running, []);
});

test("before a start: no interpreter, a missing interpreter, a missing entrypoint, an unusable configuration or a working directory that leads outside working/ are the run's result (not started, with every reason); nothing starts and nothing pauses", async t => {
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  const none = programs.tools({ detectPython: async () => null });
  const noInterpreter = await none.execute(operation(root, { entrypoint: "working/main.py" }));
  assert.equal(noInterpreter.outcome, "failed");
  assert.match(noInterpreter.summary, /^Not started: no Python interpreter is configured for this task and none was detected in the settings .*Nothing ran\./);
  const tools = programs.tools();
  await config(root, { pythonExecutable: path.join(root, "no-such-python.exe") });
  const missing = await tools.execute(operation(root, { entrypoint: "working/absent.py" }));
  assert.match(missing.summary, /^Not started: the configured interpreter .*no-such-python\.exe is not an existing file; the entrypoint working\/absent\.py does not exist in this task \(write it with write_file first\)\. Nothing ran\./,
    "every reason is named at once");
  await fs.writeFile(path.join(root, "service", "execution-config.json"), "{ not json");
  const unusable = await tools.execute(operation(root, { entrypoint: "working/main.py" }));
  assert.match(unusable.summary, /^Not started: the execution configuration could not be used/);
  // A working directory that is a junction to a directory outside the task is refused on disk, though its path lies in working/.
  const outside = await tempDirectory(t);
  await fs.symlink(outside, path.join(root, "working", "linked"), "junction");
  await config(root, { workingDirectory: "working/linked" });
  const junction = await tools.execute(operation(root, { entrypoint: "working/main.py" }));
  assert.match(junction.summary, /the working directory working\/linked does not lie inside the task's working\/ directory on disk \(a link or junction leads elsewhere\)/);
  assert.equal(programs.spawnCount, 0, "nothing started");
  const attempt = await record(root, `${CALL}-op-${String(opNumber).padStart(2, "0")}`);
  assert.equal(attempt.status, "not_started", "the attempt is on record");
});

test("a pause or stop signal before or during a run ends it as user cancelled (its process tree terminated); the output so far is returned", async t => {
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "first line\n", exit: "hang" });
  const tools = programs.tools();
  const controller = new AbortController();
  const running = tools.execute(operation(root, { entrypoint: "working/main.py" }, controller.signal));
  for (let waited = 0; !programs.runs.length || !tools.running(root).length; waited += 10) { assert.ok(waited < 5000); await new Promise(resolve => setTimeout(resolve, 10)); }
  await new Promise(resolve => setTimeout(resolve, 50));
  controller.abort(userControlAbort("pause"));
  const cancelled = await running;
  assert.equal(cancelled.outcome, "cancelled");
  assert.match(cancelled.summary, /The user paused the run while the program was running \(user cancelled\); the program working\/main\.py was ended/);
  assert.match(cancelled.output ?? "", /first line/);
  assert.deepEqual(programs.terminatedPids, [programs.runs[0].pid]);
  const before = new AbortController();
  before.abort(userControlAbort("stop"));
  const notStarted = await tools.execute(operation(root, { entrypoint: "working/main.py" }, before.signal));
  assert.equal(notStarted.outcome, "cancelled");
  assert.match(notStarted.summary, /the user stopped the run before the program started \(user cancelled\)/);
  assert.equal(programs.spawnCount, 1, "a run cancelled before its start never starts");
});

test("files a run creates or changes in the working directory are registered as program output linked to its execution record; an earlier registration of a changed path is replaced; the record lists them", async t => {
  const root = await taskWithPrograms(t);
  await fs.writeFile(path.join(root, "working", "table.csv"), "a\n1\n");
  const [earlier] = await registerFiles(new FileRunStore(root), [{ path: "working/table.csv", origin: "model_written", requestedBy: "model", bytes: Buffer.from("a\n1\n") }], "2026-09-29T09:00:00.000Z");
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "wrote\n", files: { "out/result.json": "{\"x\": 1}\n", "table.csv": "a\n1\n2\n" }, exit: 0 });
  const tools = programs.tools();
  const op = operation(root, { entrypoint: "working/main.py", args: ["--n", "3"] });
  const result = await tools.execute(op);
  assert.equal(result.outcome, "completed", result.summary);
  assert.match(result.summary, /Files it created or changed in working\/: working\/out\/result\.json \(9 bytes\), working\/table\.csv \(6 bytes\)\./);
  const files = (await readFileRegistry(new FileRunStore(root))).filter(file => file.status === "in_use");
  const recordPath = executionPaths(op.opId).record;
  for (const produced of ["working/out/result.json", "working/table.csv"]) {
    const file = files.find(item => item.path === produced)!;
    assert.deepEqual([file.origin, file.execution?.recordPath, file.operation?.opId, file.requestedBy], ["program_output", recordPath, op.opId, "model"], produced);
  }
  const replaced = (await readFileRegistry(new FileRunStore(root))).find(file => file.fileId === earlier.fileId)!;
  assert.equal(replaced.status, "unused", "the model-written registration of the changed path is replaced");
  assert.equal(replaced.replacedBy, files.find(item => item.path === "working/table.csv")!.fileId);
  const saved = await record(root, op.opId);
  assert.deepEqual(saved.produced.map(file => [file.path, file.change, file.registered]), [["working/out/result.json", "created", true], ["working/table.csv", "changed", true]]);
  assert.deepEqual(saved.args, ["--n", "3"]);
  assert.equal(await readText(root, saved.stdout.path), "wrote\n");
});

test("the process starts the configured interpreter in isolated mode with the runpy wrapper, in the task's real working directory, with SYSTEMROOT and WINDIR as the only values taken from the backend's environment", async t => {
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  const tools = programs.tools();
  const op = operation(root, { entrypoint: "working/main.py", args: ["a b"] });
  assert.equal((await tools.execute(op)).outcome, "completed");
  const [run] = programs.runs;
  assert.equal(run.command, process.execPath, "the detected interpreter (no configured one)");
  assert.deepEqual(run.args.slice(0, PYTHON_FLAGS.length + 2), [...PYTHON_FLAGS, "-c", RUNPY_WRAPPER]);
  assert.deepEqual(PYTHON_FLAGS, ["-I", "-B", "-X", "utf8", "-u"]);
  assert.equal(run.markerPath, path.join(root, ...executionPaths(op.opId).marker.split("/")));
  assert.equal(await fs.realpath(run.entrypoint), await fs.realpath(path.join(root, "working", "main.py")));
  assert.deepEqual(run.args.slice(PYTHON_FLAGS.length + 4), ["a b"]);
  assert.equal(await fs.realpath(run.cwd), await fs.realpath(path.join(root, "working")));
  const env = programEnvironment("C:\\local", { SYSTEMROOT: "C:\\Windows", WINDIR: "C:\\Windows", PATH: "C:\\secret", APPDATA: "C:\\Users\\x", HTTP_PROXY: "http://proxy", OPENAI_API_KEY: "sk-test" });
  const valued = Object.entries(env).filter(([, value]) => value !== "").map(([name]) => name).sort();
  assert.deepEqual(valued, ["APPDATA", "HOME", "LOCALAPPDATA", "MPLBACKEND", "MPLCONFIGDIR", "SYSTEMROOT", "TEMP", "TMP", "USERPROFILE", "WINDIR"].sort());
  for (const name of ["APPDATA", "HOME", "LOCALAPPDATA", "MPLCONFIGDIR", "TEMP", "TMP", "USERPROFILE"]) assert.equal(env[name], "C:\\local", name);
  assert.equal(env.PATH, process.platform === "win32" ? "" : undefined, "PATH carries no value of the backend's");
  if (process.platform === "win32") for (const name of BLANKED_ON_WINDOWS) assert.equal(env[name], "", name);
  assert.equal(env.HTTP_PROXY, undefined);
  assert.equal(env.OPENAI_API_KEY, undefined);
  for (const name of ["SYSTEMROOT", "WINDIR"]) assert.equal(run.env[name], process.env[name], name);
});

test("+30m/+1h extend a run in flight (saved in its record first); other amounts and runs that are not running are refused", async t => {
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  programs.script = () => ({ exit: "hang" });
  const tools = programs.tools();
  const controller = new AbortController();
  const op = operation(root, { entrypoint: "working/main.py" }, controller.signal);
  const running = tools.execute(op);
  for (let waited = 0; !tools.running(root).length; waited += 10) { assert.ok(waited < 5000); await new Promise(resolve => setTimeout(resolve, 10)); }
  const before = Date.parse(tools.running(root)[0].deadlineAt!);
  const extended = await tools.extend(root, op.opId, 1800);
  assert.ok(!("location" in extended));
  assert.equal(Date.parse(extended.deadlineAt!) - before, 1_800_000);
  assert.equal((await record(root, op.opId)).extensions.length, 1, "saved in the record");
  assert.deepEqual(await tools.extend(root, op.opId, 60).then(value => "location" in value ? value.acceptable : null), "1800 or 3600");
  assert.match(await tools.extend(root, "call-unknown-op-01", 1800).then(value => "location" in value ? value.acceptable : ""), /a program run that is running now/);
  controller.abort(userControlAbort("stop"));
  assert.equal((await running).outcome, "cancelled");
  assert.match(await tools.extend(root, op.opId, 1800).then(value => "location" in value ? value.acceptable : ""), /running now/, "an ended run is not extended");
});

/** An execution record as a stopped engine left it (status running), with its output so far on disk. */
async function leftRunning(root: string, execId: string, options: { pid: number | null; stdout: string; marker?: { exitCode: number }; produced?: Record<string, string>; requestedBy?: "model" | "user";
  /** The inventory of working/ as it is now (a real start's), instead of an empty one. */
  inventoryNow?: boolean }): Promise<void> {
  const paths = executionPaths(execId);
  const store = new FileRunStore(root);
  const entries: [string, number, number, number][] = [];
  if (options.inventoryNow) for (const name of await fs.readdir(path.join(root, "working"))) {
    const info = await fs.lstat(path.join(root, "working", name));
    if (info.isFile()) entries.push([name, info.size, info.mtimeMs, info.ctimeMs]);
  }
  await store.writeJson(paths.inventory, { schemaVersion: 1, complete: true, entries });
  await store.writeText(paths.stdout, options.stdout);
  await store.writeText(paths.stderr, "");
  if (options.marker) await store.writeJson(paths.marker, { exitCode: options.marker.exitCode, how: "returned" });
  for (const [name, content] of Object.entries(options.produced ?? {})) await store.writeText(`working/${name}`, content);
  const record: ExecutionRecord = {
    schemaVersion: 1, execId, tool: "python", requestedBy: options.requestedBy ?? "model",
    operation: options.requestedBy === "user" ? { opId: execId } : { opId: execId, callId: CALL, stageId: "derivation_execution" }, entrypoint: "working/main.py", args: [],
    interpreter: { path: process.execPath, source: "detected" }, workingDirectory: "working", command: { flags: [...PYTHON_FLAGS], wrapper: "runpy", wrapperSha256: "x", shell: false },
    environment: { inherited: ["SYSTEMROOT", "WINDIR"], set: [], blanked: [], localDirectories: paths.env }, limits: { timeoutMs: 60_000, requestedTimeoutMs: null, configuredTimeoutMs: 60_000, outputBytes: 1_048_576 },
    status: "running", registeredAt: "2026-09-29T10:00:00.000Z", launchedAt: "2026-09-29T10:00:00.100Z", deadlineAt: "2026-09-29T10:01:00.100Z", extensions: [], pid: options.pid, endedAt: null,
    exitCode: null, exitSignal: null, exitMarker: null, stdout: { path: paths.stdout, bytes: null }, stderr: { path: paths.stderr, bytes: null }, inventoryPath: paths.inventory, produced: [], summary: "", notes: [],
  };
  await store.writeJson(paths.record, record);
}

test("reconcile after a restart: no record is a run never started; a run whose program wrote exit.json is registered as completed with its files; any other is interrupted with its output so far; a live process named by its own command line is ended, a reused process id is never touched; nothing is started again", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  const tools = programs.tools();
  const reconcile = (execId: string) => tools.reconcile({ opId: execId, callId: CALL, stageId: "derivation_execution", position: 1, tool: "python", params: { entrypoint: "working/main.py" },
    taskRoot: root, signal: new AbortController().signal, requestedBy: "model" }) as Promise<ToolResult>;
  const never = await reconcile(`${CALL}-op-71`);
  assert.equal(never.outcome, "interrupted");
  assert.match(never.summary, /^Execution interrupted: the engine stopped before this program run was registered, so the program was not started\./);

  const ended = `${CALL}-op-72`;
  await leftRunning(root, ended, { pid: 4_199_001, stdout: "all done\n", marker: { exitCode: 0 }, produced: { "result.txt": "42\n" } });
  const completed = await reconcile(ended);
  assert.equal(completed.outcome, "completed", completed.summary);
  assert.match(completed.summary, /exited with code 0 \(it ended while the engine was stopped and was registered at the restart\)/);
  assert.ok((await readFileRegistry(new FileRunStore(root))).some(file => file.path === "working/result.txt" && file.origin === "program_output" && file.execution?.recordPath === executionPaths(ended).record));
  assert.equal((await record(root, ended)).status, "completed");

  const cut = `${CALL}-op-73`;
  await leftRunning(root, cut, { pid: 4_199_002, stdout: "step 1\nstep 2\n" });
  programs.alive.set(4_199_002, `python -I -B -X utf8 -u -c ... ${path.join(root, ...executionPaths(cut).marker.split("/"))} main.py`);
  const interrupted = await reconcile(cut);
  assert.equal(interrupted.outcome, "interrupted");
  assert.match(interrupted.summary, /^Execution interrupted: the engine stopped \(a restart or a crash\) while working\/main\.py was running/);
  assert.match(interrupted.summary, /still running under process id 4199002 after the restart; its process tree was ended/);
  assert.match(interrupted.output ?? "", /step 1\r?\nstep 2/, "the output so far is returned");
  assert.deepEqual(programs.terminatedPids, [4_199_002]);
  assert.equal((await record(root, cut)).status, "interrupted");

  const reused = `${CALL}-op-74`;
  await leftRunning(root, reused, { pid: 4_199_003, stdout: "" });
  programs.alive.set(4_199_003, "C:\\Windows\\notepad.exe");
  const other = await reconcile(reused);
  assert.match(other.summary, /Process id 4199003 is now used by another process; it was not touched\./);
  assert.deepEqual(programs.terminatedPids, [4_199_002], "a process id now used by another process is never ended");

  const finished = `${CALL}-op-75`;
  await leftRunning(root, finished, { pid: null, stdout: "x\n" });
  const final = await record(root, finished);
  await new FileRunStore(root).writeJson(executionPaths(finished).record, { ...final, status: "completed", exitCode: 0, endedAt: "2026-09-29T10:00:01.000Z", summary: "Python ran working/main.py and exited with code 0." });
  const fromRecord = await reconcile(finished);
  assert.equal(fromRecord.outcome, "completed");
  assert.match(fromRecord.summary, /The run had ended before the engine stopped; its result is given from its record\./);
  assert.equal(programs.spawnCount, 0, "reconcile never starts a program");
});

// M11a review, chunk 4 (findings idx 11 and 24): the runs no engine operation reconciles are reconciled at the service's
// startup scan (reconcileLeftRuns); a model's run whose operation the engine will still meet running is left to the engine,
// and a run of this process is never touched.
test("M11a review (chunk 4): reconcileLeftRuns reconciles a user's run and a model's run whose operation result was already saved, leaves a model's run whose operation is running (or has no record) to the engine, never touches a run of this process, names a record it cannot read, and returns a user's run reconciled earlier only when asked", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t, ["main.py", "live.py"]);
  const programs = new FakePrograms();
  const own = "user-tool-00000000-0000-4000-8000-0000000000c6";
  const enteringRunning = deferred<void>(), releaseRunning = deferred<void>(), monitoringRunning = deferred<void>();
  let ownRecordWrites = 0;
  const tools = programs.tools({ freeSpace: async directory => {
    // The first monitoring check after spawn follows the real running-write
    // attempt. Do not poll the destination while Windows is replacing it.
    let free: number | null = null;
    try { const info = await fs.statfs(directory); free = Number(info.bavail) * Number(info.bsize); } catch { /* same as real freeBytes */ }
    if (programs.spawnCount > 0) monitoringRunning.resolve();
    return free;
  }, store: { beforeWrite: async (relative, mutation) => {
    if (relative === executionPaths(own).record && mutation === "write" && ++ownRecordWrites === 2) {
      // Observe the real running-record write boundary, not wall-clock time
      // spent on filesystem preflight. The original 5 s check starts on release.
      enteringRunning.resolve();
      await releaseRunning.promise;
    }
  } } });
  const store = new FileRunStore(root);
  const op = (position: number, status: string) => store.writeJson(`calls/${CALL}/ops/${String(position).padStart(2, "0")}.json`, { status });
  const user = "user-tool-00000000-0000-4000-8000-0000000000c4";
  await leftRunning(root, user, { pid: 4_199_101, stdout: "user so far\n", produced: { "user.csv": "1\n" }, requestedBy: "user", inventoryNow: true });
  programs.alive.set(4_199_101, `python ... ${path.join(root, ...executionPaths(user).marker.split("/"))} main.py`);
  const engineRunning = `${CALL}-op-81`, engineSaved = `${CALL}-op-82`, engineNoOp = `${CALL}-op-83`;
  await leftRunning(root, engineRunning, { pid: null, stdout: "a\n", inventoryNow: true });
  await op(81, "running");
  await leftRunning(root, engineSaved, { pid: null, stdout: "b\n", produced: { "model.csv": "2\n" }, inventoryNow: true });
  await op(82, "result_saved");
  await leftRunning(root, engineNoOp, { pid: null, stdout: "c\n", inventoryNow: true });
  const unreadable = "user-tool-00000000-0000-4000-8000-0000000000c5";
  await store.writeText(executionPaths(unreadable).record, "{ not json");
  // A run of this process, in flight: never taken for one a stopped process left.
  programs.script = name => (name === "live.py" ? { stdout: "live\n", exit: "hang" } : { exit: 0 });
  const controller = new AbortController();
  const flying = tools.execute({ opId: own, callId: own, stageId: "derivation_execution", position: 1, tool: "python", params: { entrypoint: "working/live.py" }, taskRoot: root, signal: controller.signal, requestedBy: "user" });
  const prematureEnd = flying.then(result => {
    throw new Error(`The deliberately live fixture ended before readiness: ${result.outcome}: ${result.summary}`);
  });
  try {
  await Promise.race([enteringRunning.promise, prematureEnd]);
  assert.equal(programs.spawnCount, 1, "the actual fake process started before the running-record boundary");
  assert.equal((await record(root, own)).status, "starting", "the running write is still held, not fabricated by the fixture");
  releaseRunning.resolve();
  await Promise.race([monitoringRunning.promise, prematureEnd]);
  await Promise.race([waitFor(async () => (await store.readOptionalJson<ExecutionRecord>(executionPaths(own).record))?.status === "running"), prematureEnd]);

  const first = await tools.reconcileLeftRuns(root);
  assert.deepEqual(first.runs.map(run => [run.execId, run.requestedBy, run.result.outcome, run.reconciledNow]).sort(), [[engineSaved, "model", "interrupted", true], [user, "user", "interrupted", true]].sort());
  assert.equal(first.problems.length, 1);
  assert.match(first.problems[0], new RegExp(`run/executions/${unreadable}/record\\.json`));
  assert.deepEqual([(await record(root, engineRunning)).status, (await record(root, engineNoOp)).status], ["running", "running"], "left to the engine, which meets them running");
  assert.equal((await record(root, engineSaved)).status, "interrupted");
  const userRecord = await record(root, user);
  assert.equal(userRecord.status, "interrupted");
  assert.ok(userRecord.reconciledAt);
  assert.deepEqual(programs.terminatedPids, [4_199_101], "only the named left program is ended, never the run of this process");
  const userRun = first.runs.find(run => run.execId === user)!;
  assert.match(userRun.result.output ?? "", /user so far/);
  assert.equal(userRun.record.status, "interrupted", "the record returned is the reconciled one");
  const registry = await readFileRegistry(store);
  const registered = registry.find(file => file.path === "working/user.csv");
  assert.deepEqual([registered?.origin, registered?.requestedBy, registered?.execution?.recordPath], ["program_output", "user", executionPaths(user).record]);
  const modelFile = registry.find(file => file.path === "working/model.csv");
  assert.deepEqual([modelFile?.origin, modelFile?.requestedBy, modelFile?.execution?.recordPath, modelFile?.operation?.callId], ["program_output", "model", executionPaths(engineSaved).record, CALL]);
  assert.equal((await record(root, own)).status, "running", "the run of this process is untouched");

  // Again: nothing left; the user's run reconciled before comes back only when its user tool record is missing.
  assert.deepEqual((await tools.reconcileLeftRuns(root)).runs, []);
  const again = await tools.reconcileLeftRuns(root, execId => execId === user);
  assert.deepEqual(again.runs.map(run => [run.execId, run.reconciledNow, run.result.outcome]), [[user, false, "interrupted"]]);
  assert.match(again.runs[0].result.summary, /This run was reconciled with its record at a restart \(.*\); its result is given from that record\./);
  assert.deepEqual(programs.terminatedPids, [4_199_101], "nothing ended twice");
  controller.abort(userControlAbort("stop"));
  assert.equal((await flying).outcome, "cancelled");
  assert.equal(programs.spawnCount, 1, "only the run of this process was ever started");
  assert.deepEqual(programs.running, []);
  // M11a review, chunk 7 (the user run's injection matrix): a user's run that had ended in a stopped backend before its user
  // tool record was written (its record is final and was never reconciled) comes back the same way, only when that record is
  // missing; its result is given from its record, which is not rewritten.
  const ended = "user-tool-00000000-0000-4000-8000-0000000000c7";
  await leftRunning(root, ended, { pid: null, stdout: "ended\n", requestedBy: "user", inventoryNow: true });
  await store.writeJson(executionPaths(ended).record, { ...await record(root, ended), status: "completed", exitCode: 0, endedAt: "2026-09-29T10:00:02.000Z", summary: "Python ran working/main.py and exited with code 0." });
  assert.deepEqual((await tools.reconcileLeftRuns(root)).runs, [], "not while its user tool record exists");
  const endedAgain = await tools.reconcileLeftRuns(root, execId => execId === ended);
  assert.deepEqual(endedAgain.runs.map(run => [run.execId, run.reconciledNow, run.result.outcome]), [[ended, false, "completed"]]);
  assert.match(endedAgain.runs[0].result.summary, /This run had ended, but its user tool record had not been written \(the backend could not write it, or stopped before it did\); its result is given from its execution record\./);
  assert.equal((await record(root, ended)).reconciledAt, undefined, "its record is not rewritten as reconciled");
  } catch (error) {
    const beforeAbort = await record(root, own).catch(readError => ({ readError: String(readError) }));
    releaseRunning.resolve();
    controller.abort();
    const ended = await flying;
    const afterAbort = await record(root, own).catch(readError => ({ readError: String(readError) }));
    t.diagnostic(JSON.stringify({ kind: "own-live-fixture-failure", ownRecordWrites, beforeAbort, ended, afterAbort }));
    throw error;
  } finally {
    // A failed readiness/assertion must retain its failure without leaving this
    // fixture's deliberately hanging child and executor timer alive.
    releaseRunning.resolve();
    controller.abort();
    await flying;
  }
});

test("M11a review: the engine's and the service's wait for an aborted program run (programStopGraceMs) is longer than the executor's bounded end: the tree termination bound, then the termination wait, which no configuration raises above PROGRAM_TERMINATION_WAIT_MS", () => {
  const grace = programStopGraceMs(RUNTIME_DEFAULTS.stopGraceMs);
  assert.ok(grace > PROGRAM_TREE_KILL_WAIT_MS + PROGRAM_TERMINATION_WAIT_MS, `${grace} ms covers ${PROGRAM_TREE_KILL_WAIT_MS} + ${PROGRAM_TERMINATION_WAIT_MS} ms and a margin to record the end`);
  assert.equal(programStopGraceMs(grace + 1), grace + 1, "never less than the stop grace period");
  assert.equal(new FakePrograms().tools().internals.terminationWaitMs, 2_000, "a shorter wait is kept (tests)");
  assert.equal(new FakePrograms().tools({ terminationWaitMs: 60_000 }).internals.terminationWaitMs, PROGRAM_TERMINATION_WAIT_MS, "a longer one is capped: the engine's wait is built on it");
});

// M11a review, chunk 5 (finding idx 9): standard output and standard error went straight to their files and the output limit
// was checked every 100 ms by the files' size, so the limit bounded only the text returned: a program that wrote fast (or one
// large string) left hundreds of MB on disk (830 MB under a 1 MiB limit in the finding's reproduction). They now come through
// pipes and the executor keeps at most the output limit of both together; the record says what the program wrote.
test("M11a review (chunk 5): the output limit bounds the bytes kept on disk, not only the text returned — one very large write and interleaved standard output and error are kept up to the limit of both together; the record says what the program wrote; the output is not the program's own file", async t => {
  const root = await taskWithPrograms(t, ["burst.py", "mixed.py"]);
  await config(root, { outputBytes: 2048 });
  const programs = new FakePrograms();
  const burst = 5 * 1024 * 1024;
  programs.script = name => (name === "burst.py" ? { burstBytes: burst, exit: "hang" }
    : { stdout: "o".repeat(1500), stream: { piece: "e".repeat(300), count: 10, to: "stderr" }, exit: "hang" });
  const tools = programs.tools();
  const size = (relative: string) => fs.stat(path.join(root, ...relative.split("/"))).then(info => info.size);

  const big = operation(root, { entrypoint: "working/burst.py" });
  const one = await tools.execute(big);
  assert.equal(one.outcome, "failed", one.summary);
  assert.deepEqual(one.limits, ["python-output-limit"]);
  assert.deepEqual(programs.runs[0].stdio, ["ignore", "pipe", "pipe"], "the program writes to pipes, not to the files themselves");
  const bigRecord = await record(root, big.opId);
  assert.equal(bigRecord.status, "output_limit");
  assert.equal(await size(bigRecord.stdout.path), 2048, "only the output limit is on disk");
  assert.equal(await size(bigRecord.stderr.path), 0);
  assert.deepEqual([bigRecord.stdout.bytes, bigRecord.stdout.receivedBytes, bigRecord.stderr.bytes, bigRecord.stderr.receivedBytes], [2048, burst, 0, 0]);
  assert.match(one.summary, /the program wrote 5,242,880 bytes to standard output and 0 bytes to standard error, and only the first 2,048 bytes of the two together were kept \(2,048 in run\/executions\/[^ ]+\/stdout\.txt, 0 in run\/executions\/[^ ]+\/stderr\.txt\); the rest was not saved\./);
  assert.doesNotMatch(one.summary, /keep everything/);
  assert.match(one.output ?? "", /^--- standard output \(5,242,880 bytes\) ---\nx{2048}\n\n--- cut at the output limit: 2,048 of 5,242,880 bytes shown ---\n--- standard error \(0 bytes\) ---\n$/);

  const mixed = operation(root, { entrypoint: "working/mixed.py" });
  const two = await tools.execute(mixed);
  assert.deepEqual([two.outcome, two.limits], ["failed", ["python-output-limit"]], two.summary);
  const mixedRecord = await record(root, mixed.opId);
  assert.equal(mixedRecord.status, "output_limit");
  const [out, err] = [await size(mixedRecord.stdout.path), await size(mixedRecord.stderr.path)];
  assert.deepEqual([out, err], [1500, 548], "both files together hold exactly the limit, in the order the output arrived");
  assert.deepEqual([mixedRecord.stdout.bytes, mixedRecord.stderr.bytes], [1500, 548]);
  assert.equal(mixedRecord.stdout.receivedBytes, 1500);
  assert.ok(mixedRecord.stderr.receivedBytes! > 548, `standard error written: ${mixedRecord.stderr.receivedBytes}`);
  assert.equal(await readText(root, mixedRecord.stderr.path), "e".repeat(548));
  assert.match(two.output ?? "", /--- standard error \([\d,]+ bytes\) ---\ne{548}\n\n--- cut at the output limit: 548 of [\d,]+ bytes shown ---\n$/);

  // The result given again from the final record (after a restart) keeps the program's own byte counts.
  forgetProgramRuntime();
  const again = await programs.tools().reconcile(big);
  assert.match(again?.output ?? "", /--- cut at the output limit: 2,048 of 5,242,880 bytes shown ---/);
  assert.deepEqual(programs.running, []);
});

test("M11a review (chunk 5): a process the program started that keeps its output open does not hold the run: the output is read for the drain time after the program exits, the run ends with the program's own exit, and the result says what happened", async t => {
  const root = await taskWithPrograms(t, ["held.py", "heldslow.py"]);
  await config(root, { timeoutMs: 1000 });
  const programs = new FakePrograms();
  programs.script = name => (name === "held.py" ? { stdout: "done\n", exit: 0, holdOutputOpen: true } : { stdout: "started\n", exit: "hang", holdOutputOpen: true });
  const tools = programs.tools({ outputDrainMs: 100 });
  assert.equal(programs.tools({ outputDrainMs: 60_000 }).internals.outputDrainMs, OUTPUT_DRAIN_MS, "the drain time is capped");
  const started = Date.now();
  const held = await tools.execute(operation(root, { entrypoint: "working/held.py" }));
  assert.equal(held.outcome, "completed", held.summary);
  assert.ok(Date.now() - started < 1500, "the run did not wait for the pipes to close");
  assert.match(held.output ?? "", /done/);
  assert.match(held.summary, /A process the program started kept its standard output or standard error open after the program ended \(it left the program's process tree and may still be running\); the output was read for 100 ms after the program ended, and what came after that was not saved\./);
  // A time limit on such a program: its exit confirms the end (not the pipes), so the run is timed out, not "end not confirmed".
  const slow = operation(root, { entrypoint: "working/heldslow.py", timeoutMs: 200 });
  const ended = await tools.execute(slow);
  assert.equal(ended.outcome, "failed", ended.summary);
  assert.equal((await record(root, slow.opId)).status, "timed_out");
  assert.doesNotMatch(ended.summary, /not confirmed/);
  assert.deepEqual(programs.running, []);
});

// M11a review, chunk 5 (finding idx 1; coordinator decision, implementation log): a file of the run itself that cannot be written
// or read before the start stays the operation's result (the tool's own files, decisions R1/R2; the engine's own records pause),
// and the result now says that the cause is local storage, not the program or the research (charter 7: never a scientific negative).
test("M11a review (chunk 5): a run not started because its record or output files could not be written, or its execution configuration could not be read from disk, says the cause is local storage and that it can be requested again; a configuration whose content is invalid does not; nothing pauses or starts", async t => {
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  for (const target of ["record.json", "inventory-before.json", "stdout.txt"]) {
    let fired = false;
    const tools = programs.tools({ store: { beforeWrite: relative => {
      if (!fired && relative.startsWith("run/executions/") && relative.endsWith(`/${target}`)) { fired = true; throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${target}'`), { code: "EBUSY" }); }
    } } });
    const result = await tools.execute(operation(root, { entrypoint: "working/main.py" }));
    assert.ok(fired, target);
    assert.equal(result.outcome, "failed", target);
    assert.match(result.summary, /^Not started: /, target);
    assert.ok(result.summary.includes(LOCAL_STORAGE_NOTE), `${target}: ${result.summary}`);
  }
  await fs.mkdir(path.join(root, "service", "execution-config.json"), { recursive: true });
  const unreadable = await programs.tools().execute(operation(root, { entrypoint: "working/main.py" }));
  assert.match(unreadable.summary, /^Not started: the execution configuration could not be used \(Task file read failed for service\/execution-config\.json: EISDIR/);
  assert.ok(unreadable.summary.includes(LOCAL_STORAGE_NOTE), unreadable.summary);
  await fs.rm(path.join(root, "service", "execution-config.json"), { recursive: true });
  await fs.writeFile(path.join(root, "service", "execution-config.json"), "{ not json");
  const invalid = await programs.tools().execute(operation(root, { entrypoint: "working/main.py" }));
  assert.match(invalid.summary, /^Not started: the execution configuration could not be used/);
  assert.ok(!invalid.summary.includes(LOCAL_STORAGE_NOTE), "content that names no valid configuration is not a storage failure of this machine");
  assert.equal(programs.spawnCount, 0, "nothing started");
});

// M11a review, chunk 6 (finding idx 10; charter 9.3 "输出大小与磁盘保护"): the files a run wrote were compared only after it
// ended, and a run could write without bound to its working directory (1 GiB in 0.32 s in the finding's reproduction,
// "completed"). What a run adds to its working directory and its local directories is now measured while it runs, and the run
// is ended like at the output limit (python-output-limit) past the bytes or the new files a run may add there, or when the
// free space on the task's disk falls below the floor (a run is not started then). The files stay. (The chunk 6 tests name no
// export that only the fix added, so that they also run against the executor before it.)
const repeatUntilEnded = async (isEnded: () => boolean, step: () => Promise<void>, most: number) => {
  for (let index = 0; index < most && !isEnded(); index++) { await step(); await new Promise(resolve => setTimeout(resolve, 5)); }
};

test("M11a review (chunk 6): a run that writes past what a run may add to its working directory or local directories, or creates too many files there, is ended while it runs (python-output-limit); the files stay; one that ends before a check is measured at its end", async t => {
  const root = await taskWithPrograms(t, ["grow.py", "many.py", "local.py", "small.py", "burst.py"]);
  // A time limit of 5 s, so that before the fix (no disk protection) these programs end at it instead of running for an hour.
  await config(root, { timeoutMs: 5000 });
  const programs = new FakePrograms();
  const scripts: Record<string, FakeScript> = {
    "grow.py": { exit: "hang", act: (cwd, _env, isEnded) => repeatUntilEnded(isEnded, () => fs.appendFile(path.join(cwd, "grow.bin"), Buffer.alloc(8192)), 400) },
    "many.py": { exit: "hang", act: async (cwd, _env, isEnded) => {
      await fs.mkdir(path.join(cwd, "many"), { recursive: true });
      let index = 0;
      await repeatUntilEnded(isEnded, () => fs.writeFile(path.join(cwd, "many", `f${String(index++).padStart(4, "0")}.txt`), "1"), 400);
    } },
    "local.py": { exit: "hang", act: (_cwd, env, isEnded) => repeatUntilEnded(isEnded, () => fs.appendFile(path.join(env.TEMP!, "scratch.bin"), Buffer.alloc(8192)), 400) },
    "small.py": { files: { "small.csv": "a,b\n1,2\n" }, exit: 0 },
    "burst.py": { exit: 0, act: cwd => fs.writeFile(path.join(cwd, "burst.bin"), Buffer.alloc(200_000)) },
  };
  programs.script = name => scripts[name];
  const tools = programs.tools({ workingLimits: { bytes: 65_536, files: 20 } });
  const size = (relative: string) => fs.stat(path.join(root, ...relative.split("/"))).then(info => info.size, () => -1);

  const grow = operation(root, { entrypoint: "working/grow.py" });
  const grown = await tools.execute(grow);
  assert.deepEqual([grown.outcome, grown.limits], ["failed", ["python-output-limit"]], grown.summary);
  assert.match(grown.summary, /^The files the program wrote in working\/ and its local directories \(run\/env\/[a-f0-9]{16}\/\) added more than 65,536 bytes, what a run may add there \(disk protection\); the program working\/grow\.py was ended after [\d.]+ s \(its process tree was terminated\)\./);
  assert.match(grown.summary, /The files the program wrote stay in working\/ and its local directories \(run\/env\/[a-f0-9]{16}\/\); nothing was removed\./);
  const growRecord = await record(root, grow.opId);
  assert.equal(growRecord.environment.localDirectories, compactExecutionEnvironmentPath(grow.opId));
  assert.equal(growRecord.status, "output_limit");
  assert.deepEqual([growRecord.limits.workingBytes, growRecord.limits.workingFiles], [65_536, 20]);
  const grownBytes = await size("working/grow.bin");
  assert.ok(grownBytes > 65_536 && grownBytes < 400 * 8192, `ended while it wrote: ${grownBytes} bytes of at most ${400 * 8192}`);
  assert.ok(growRecord.workingArea!.bytesAdded > 65_536, JSON.stringify(growRecord.workingArea));
  assert.deepEqual(programs.terminatedPids, [programs.runs[0].pid], "its process tree was terminated");

  const many = operation(root, { entrypoint: "working/many.py" });
  const manyResult = await tools.execute(many);
  assert.deepEqual([manyResult.outcome, manyResult.limits], ["failed", ["python-output-limit"]], manyResult.summary);
  assert.match(manyResult.summary, /^The program created more than 20 files in working\/ and its local directories \(run\/env\/[a-f0-9]{16}\/\), the number of new files a run may create there \(disk protection\)/);
  assert.equal((await record(root, many.opId)).environment.localDirectories, compactExecutionEnvironmentPath(many.opId));
  const made = (await fs.readdir(path.join(root, "working", "many"))).length;
  assert.ok(made > 20 && made < 400, `ended while it created files: ${made}`);

  const local = operation(root, { entrypoint: "working/local.py" });
  const localResult = await tools.execute(local);
  assert.deepEqual([localResult.outcome, localResult.limits], ["failed", ["python-output-limit"]], localResult.summary);
  assert.match(localResult.summary, /added more than 65,536 bytes/, "the local directories (TEMP, HOME) count too");
  const localRecord = await record(root, local.opId);
  assert.equal(localRecord.environment.localDirectories, compactExecutionEnvironmentPath(local.opId));
  assert.ok(await size(`${localRecord.environment.localDirectories}/scratch.bin`) > 65_536);

  const small = await tools.execute(operation(root, { entrypoint: "working/small.py" }));
  assert.equal(small.outcome, "completed", small.summary);
  assert.equal(small.limits, undefined, "within the bounds nothing applies");
  assert.match(small.summary, /Limits: time 5,000 ms, output 1,048,576 bytes, files added in working\/ and its local directories 65,536 bytes and 20 new files, free space kept on the task's disk 1,073,741,824 bytes\./);

  // A program that wrote more than the bound and ended before any check ran (checks every 60 s here) is measured at its end: completed, and said.
  const burst = operation(root, { entrypoint: "working/burst.py" });
  const burstResult = await programs.tools({ workingLimits: { bytes: 65_536, files: 20 }, pollMs: 60_000 }).execute(burst);
  assert.equal(burstResult.outcome, "completed", burstResult.summary);
  assert.match(burstResult.summary, /The files the program wrote in working\/ and its local directories \([^)]+\) added more than 65,536 bytes, what a run may add there \(disk protection\), as measured once the program had ended \(it ended before a check while it ran could end it\); the files stay where they are\./);
  assert.equal((await record(root, burst.opId)).workingArea?.bytesAdded, 200_000);
  assert.equal(await size("working/burst.bin"), 200_000);
  assert.deepEqual(programs.running, [], "no program is left running");
});

test("M11a review (chunk 6): the free space on the task's disk — below the floor a run is not started (local storage, not the program); falling below it while a run runs ends the run (python-output-limit)", async t => {
  const root = await taskWithPrograms(t, ["main.py", "slow.py"]);
  await config(root, { timeoutMs: 5000 });
  const floor = 1024 * 1024 * 1024;
  const programs = new FakePrograms();
  programs.script = name => (name === "slow.py" ? { stdout: "still working\n", exit: "hang" } : { stdout: "ok\n", exit: 0 });
  let free = floor - 1;
  let fallWhileRunning = false;
  let runningLowSpaceSamples = 0;
  const tools = programs.tools({ freeSpace: async () => {
    // Change the injected disk reading at the real fake-process boundary, not
    // after polling a transient record state that may be missed under load.
    if (fallWhileRunning && programs.running.some(run => path.basename(run.entrypoint) === "slow.py")) {
      runningLowSpaceSamples++;
      return floor - 4096;
    }
    return free;
  } });
  const refused = await tools.execute(operation(root, { entrypoint: "working/main.py" }));
  assert.equal(refused.outcome, "failed");
  assert.match(refused.summary, /^Not started: the disk that holds this task has 1,073,741,823 bytes free, less than the 1,073,741,824 bytes kept free for the task's own records \(disk protection\); a run starts again once there is room\. Nothing ran\./);
  assert.ok(refused.summary.includes(LOCAL_STORAGE_NOTE), refused.summary);
  assert.equal(programs.spawnCount, 0, "nothing started");
  free = floor * 4;
  fallWhileRunning = true;
  const slow = operation(root, { entrypoint: "working/slow.py" });
  const ended = await tools.execute(slow);
  assert.equal(programs.spawnCount, 1, "the low-space transition happened after the program actually started");
  assert.ok(runningLowSpaceSamples > 0, "the disk floor was checked while the fake process was live");
  assert.deepEqual([ended.outcome, ended.limits], ["failed", ["python-output-limit"]], ended.summary);
  assert.match(ended.summary, /^The free space on the disk that holds this task fell to 1,073,737,728 bytes while the program ran, below the 1,073,741,824 bytes kept free for the task's own records \(disk protection\); the program working\/slow\.py was ended/);
  assert.match(ended.output ?? "", /still working/);
  assert.equal((await record(root, slow.opId)).status, "output_limit");
  // Free space that cannot be read stops nothing.
  const unknown = await programs.tools({ freeSpace: async () => null }).execute(operation(root, { entrypoint: "working/main.py" }));
  assert.equal(unknown.outcome, "completed", unknown.summary);
  assert.deepEqual(programs.running, []);
});

test("M11a review (chunk 6): a hard link the run made in its working directory is listed but not registered as its output (its bytes are another file's)", async t => {
  const root = await taskWithPrograms(t);
  const outside = await tempDirectory(t);
  await fs.writeFile(path.join(outside, "elsewhere.txt"), "not the program's bytes\n");
  const programs = new FakePrograms();
  programs.script = () => ({ exit: 0, files: { "own.txt": "own\n" }, act: cwd => fs.link(path.join(outside, "elsewhere.txt"), path.join(cwd, "linked.txt")) });
  const result = await programs.tools().execute(operation(root, { entrypoint: "working/main.py" }));
  assert.equal(result.outcome, "completed", result.summary);
  assert.match(result.summary, /working\/linked\.txt \(24 bytes, not registered: a hard link: its bytes are shared with another file, so they are not registered as this run's output\)/);
  const registry = await readFileRegistry(new FileRunStore(root));
  assert.deepEqual(registry.filter(file => file.origin === "program_output").map(file => file.path), ["working/own.txt"]);
});

// M11a review, chunk 6 (finding idx 12; charter 8: every file keeps its origin class): a file whose size, mtime or ctime changed
// was registered as the run's output even when its bytes had not changed, so a model-written or user-provided file became
// "program output" (the earlier registration marked unused) after a run only touched it or wrote the same bytes again.
test("M11a review (chunk 6): a file whose bytes are those it is registered with keeps that registration — a program that writes the same bytes again or only changes a file's times does not make it program output; after a restart it is not registered either; other bytes are, and the result says which registered bytes were replaced", async t => {
  const root = await taskWithPrograms(t, ["same.py", "touch.py", "other.py"]);
  const store = new FileRunStore(root);
  await fs.writeFile(path.join(root, "working", "data.csv"), "x,y\n1,2\n");
  await fs.writeFile(path.join(root, "working", "notes.txt"), "user notes\n");
  const [modelWritten] = await registerFiles(store, [{ path: "working/data.csv", origin: "model_written", requestedBy: "model", bytes: Buffer.from("x,y\n1,2\n") }], "2026-09-29T09:00:00.000Z");
  const [userProvided] = await registerFiles(store, [{ path: "working/notes.txt", origin: "user_provided", requestedBy: "user", bytes: Buffer.from("user notes\n") }], "2026-09-29T09:00:01.000Z");
  const programs = new FakePrograms();
  const scripts: Record<string, FakeScript> = {
    "same.py": { exit: 0, act: async cwd => { await new Promise(resolve => setTimeout(resolve, 20)); await fs.writeFile(path.join(cwd, "data.csv"), "x,y\n1,2\n"); } },
    "touch.py": { exit: 0, act: cwd => fs.utimes(path.join(cwd, "notes.txt"), new Date(), new Date(Date.now() + 5000)) },
    "other.py": { exit: 0, files: { "data.csv": "x,y\n1,3\n" } },
  };
  programs.script = name => scripts[name];
  const tools = programs.tools();
  const same = operation(root, { entrypoint: "working/same.py" });
  const sameResult = await tools.execute(same);
  assert.equal(sameResult.outcome, "completed", sameResult.summary);
  assert.match(sameResult.summary, /Files it created or changed in working\/: working\/data\.csv \(8 bytes, the bytes it is registered with: it keeps its registration as model_written\)\./);
  const touch = operation(root, { entrypoint: "working/touch.py" });
  const touchResult = await tools.execute(touch);
  assert.match(touchResult.summary, /working\/notes\.txt \(11 bytes, the bytes it is registered with: it keeps its registration as user_provided\)/);
  let registry = await readFileRegistry(store);
  assert.deepEqual(registry.filter(file => file.status === "in_use").map(file => [file.path, file.origin, file.fileId]).sort(),
    [["working/data.csv", "model_written", modelWritten.fileId], ["working/notes.txt", "user_provided", userProvided.fileId]], "both keep their registrations; neither is program output");
  assert.equal(registry.length, 2, "no registration line was added");
  const sameRecord = await record(root, same.opId);
  assert.deepEqual(sameRecord.produced.map(file => [file.path, file.registered, file.sameAs?.origin, file.sameAs?.fileId]), [["working/data.csv", false, "model_written", modelWritten.fileId]]);
  const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcf", stageId: "manuscript_review", now: "2026-09-29T12:00:00.000Z" });
  assert.match(summary.split("\n").find(line => line.includes(`| ${same.opId} (model request)`)) ?? "", /working\/data\.csv \(bytes unchanged: kept as model_written\)/);

  // After a restart: the result from the final record and the settling of records do not register the kept file.
  forgetProgramRuntime();
  const again = programs.tools();
  await again.settleRecords(root);
  const fromRecord = await again.reconcile(same);
  assert.equal(fromRecord?.outcome, "completed");
  assert.equal((await readFileRegistry(store)).length, 2, "still no registration line was added");

  // Other bytes: registered as the run's output; the result says which registered bytes it replaced and (M12a part A, decision D6)
  // that no copy of bytes of another origin is kept.
  const other = operation(root, { entrypoint: "working/other.py" });
  const otherResult = await again.execute(other);
  assert.ok(otherResult.summary.includes("It replaced the registered bytes of working/data.csv (registered as model_written; this run keeps no copy of those bytes: a run keeps copies only of its own script and of the files it registers); their sha256 stays in run/files.jsonl."), otherResult.summary);
  // The kept registrations (sameAs) are not copied; the file of other bytes is.
  assert.equal((await record(root, same.opId)).produced[0].keptAt, undefined, "a file that kept its registration is not copied");
  assert.equal((await record(root, other.opId)).produced[0].keptAt, executionPaths(other.opId).outputs + "/working/data.csv");
  registry = await readFileRegistry(store);
  const current = registry.find(file => file.path === "working/data.csv" && file.status === "in_use")!;
  assert.deepEqual([current.origin, current.execution?.recordPath], ["program_output", executionPaths(other.opId).record]);
});

// M11a review, chunk 6 (finding idx 12): two runs of one task that overlapped registered each other's files (in the finding's
// reproduction a user's run that only printed was recorded as having written the model's run's output).
test("M11a review (chunk 6): the runs of one task do not overlap — a run requested while another run of the task runs is not started and says which; a run of another task is not held; once the first has ended a run starts again", async t => {
  const root = await taskWithPrograms(t, ["long.py", "print.py"]);
  // This checks overlap, not elapsed-time limits. Leave the synthetic hanging run
  // alive until the explicit abort even when the quick layer shares busy disk/CPU.
  await config(root, { timeoutMs: 60_000 });
  const otherTask = await taskWithPrograms(t, ["print.py"]);
  const programs = new FakePrograms();
  programs.script = name => (name === "long.py" ? { stdout: "long\n", files: { "out_a.csv": "a\n" }, exit: "hang" } : { stdout: "printed\n", exit: 0 });
  const tools = programs.tools();
  const controller = new AbortController();
  const first = operation(root, { entrypoint: "working/long.py" }, controller.signal);
  const running = tools.execute(first);
  beforeRemoval(root, async () => {
    controller.abort(userControlAbort("stop"));
    await running; // No task deletion races the original executor's pending writes.
  });
  // Observe the real executor's live state, not a repeated target-file reader that
  // can interfere with its Windows atomic replacement. All disk registry checks stay below.
  await waitFor(() => tools.running(root).some(run => run.execId === first.opId && run.status === "running"), 30_000);
  const userOp: ToolOperation = { ...operation(root, { entrypoint: "working/print.py" }), requestedBy: "user" };
  const refused = await tools.execute(userOp);
  assert.equal(refused.outcome, "failed");
  assert.ok(refused.summary.startsWith(`Not started: another program run of this task is running now (${first.opId}, requested by the model); the runs of one task do not overlap, so that the files each run writes are registered as its own output. Request this run again once that run has ended. Nothing ran.`), refused.summary);
  assert.equal((await record(root, userOp.opId)).status, "not_started", "the attempt is on record");
  assert.equal(programs.spawnCount, 1, "the second run was not started");
  const elsewhere = await tools.execute(operation(otherTask, { entrypoint: "working/print.py" }));
  assert.equal(elsewhere.outcome, "completed", "another task's run is not held by this one");
  controller.abort(userControlAbort("stop"));
  assert.equal((await running).outcome, "cancelled");
  const later = await tools.execute({ ...operation(root, { entrypoint: "working/print.py" }), requestedBy: "user" });
  assert.equal(later.outcome, "completed", later.summary);
  assert.match(later.summary, /It created or changed no file in working\//, "the first run's output is not this run's");
  const registry = await readFileRegistry(new FileRunStore(root));
  assert.deepEqual(registry.filter(file => file.path === "working/out_a.csv").map(file => [file.status, file.execution?.recordPath]), [["in_use", executionPaths(first.opId).record]]);
  assert.deepEqual(programs.running, []);
});

// M11a review, chunk 6 (finding idx 13; keeping earlier results is implementation plan M12a): a run that rewrote an earlier
// run's output said nothing of the bytes it replaced, a file it removed was not reported, and the records summary still showed
// the earlier run as having produced the file (whose content is now the later run's). M12a part A: the earlier run kept a copy of
// the bytes it left, and the later run's result says where they are (it said "this run keeps no copy").
test("M11a review (chunk 6): a later run that rewrites an earlier run's output says which registered bytes it replaced and where the earlier run kept them (M12a), the files gone after it are reported and recorded, and the records summary marks the earlier run's file as replaced later", async t => {
  const root = await taskWithPrograms(t, ["v1.py", "v2.py"]);
  const programs = new FakePrograms();
  const scripts: Record<string, FakeScript> = {
    "v1.py": { exit: 0, files: { "result.csv": "run,1\n", "gone.txt": "g\n" } },
    "v2.py": { exit: 0, files: { "result.csv": "run,2\n" }, act: cwd => fs.rm(path.join(cwd, "gone.txt")) },
  };
  programs.script = name => scripts[name];
  const tools = programs.tools();
  const one = operation(root, { entrypoint: "working/v1.py" });
  assert.equal((await tools.execute(one)).outcome, "completed");
  const two = operation(root, { entrypoint: "working/v2.py" });
  const second = await tools.execute(two);
  assert.equal(second.outcome, "completed", second.summary);
  const first = executionPaths(one.opId).record;
  const kept = `${executionPaths(one.opId).outputs}/working/result.csv`;
  assert.ok(second.summary.includes(`It replaced the registered bytes of working/result.csv (registered as program_output by ${first}; those bytes are kept at ${kept}); their sha256 stays in run/files.jsonl.`), second.summary);
  assert.equal(await readText(root, kept), "run,1\n", "the earlier run's bytes are where the result says");
  assert.equal(await readText(root, "working/result.csv"), "run,2\n");
  assert.match(second.summary, /Files of working\/ that were there before the run and are gone after it: working\/gone\.txt\./);
  const secondRecord = await record(root, two.opId);
  assert.deepEqual([secondRecord.removed, secondRecord.removedCount], [["working/gone.txt"], 1]);
  const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abce", stageId: "manuscript_review", now: "2026-09-29T12:00:00.000Z" });
  const rowOf = (execId: string) => summary.split("\n").find(line => line.includes(`| ${execId} (model request)`)) ?? "";
  assert.match(rowOf(one.opId), /working\/result\.csv \(replaced later: its content now is not this run's; a copy of this run's bytes is in outputs\/ beside its record\)/);
  assert.doesNotMatch(rowOf(one.opId), /gone\.txt \(/, "a removed file keeps its registration (third level: not found)");
  assert.doesNotMatch(rowOf(two.opId), /replaced later/);
});

test("M11a review (chunk 6): the disk protection bounds the executor applies by default are the ones python-output-limit states to the model (1 GiB, 2,000 new files, 1 GiB kept free), and the test seam cannot raise them", async () => {
  // Imported here, not at the top: the other chunk 6 tests also run against the executor before the fix, which lacks these names.
  const python = await import("../../src/lightweight/tools/python.js") as unknown as Record<string, number>;
  const { registryEntry } = await import("../../src/lightweight/checkRegistry.js");
  const promptText = registryEntry("python-output-limit").promptText;
  assert.deepEqual([python.WORKING_BYTES_LIMIT, python.WORKING_FILES_LIMIT, python.FREE_SPACE_FLOOR_BYTES], [1024 ** 3, 2000, 1024 ** 3]);
  assert.ok(promptText.includes("add more than 1 GiB or more than 2,000 new files, or when the free space on the task's disk falls below 1 GiB (no run starts then)"), promptText);
  assert.ok(promptText.includes("a file whose bytes are those it is registered with keeps that registration"), promptText);
  const raised = new FakePrograms().tools({ workingLimits: { bytes: 2 * 1024 ** 3, files: 10_000 } }).internals.workingLimits;
  assert.deepEqual([raised.bytes, raised.files, raised.freeSpaceFloorBytes], [1024 ** 3, 2000, 1024 ** 3]);
});

// M12a part A (implementation plan M12a item 1 "保留旧程序与旧结果"; decisions D4, D5, D6; acceptance A6): a run keeps a copy of its
// script as it started (source/) and of the bytes it left in each file it registered (outputs/), and writes a receipt of what it
// produced (receipt.md) from its final record: facts only, without the absolute paths of the machine.
test("M12a part A: a run keeps a copy of its script as it started and of the bytes it left in each file it registered (not of a file that kept its registration, nor of one not registered); its receipt states the run and lists every file it produced exactly once, with the copy kept, and names no absolute path; records, registrations, copies and receipt correspond", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const store = new FileRunStore(root);
  const outside = await tempDirectory(t);
  await fs.writeFile(path.join(outside, "elsewhere.txt"), "not the program's bytes\n");
  await fs.writeFile(path.join(root, "working", "data.csv"), "x,y\n1,2\n");
  await registerFiles(store, [{ path: "working/data.csv", origin: "model_written", requestedBy: "model", bytes: Buffer.from("x,y\n1,2\n") }], "2026-10-02T09:00:00.000Z");
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "done\n", stderr: "a warning\n", exit: 0, files: { "out/result.json": "{\"x\": 1}\n", "notes.txt": "a text result\n" },
    act: async cwd => {
      await new Promise(resolve => setTimeout(resolve, 20));
      await fs.writeFile(path.join(cwd, "data.csv"), "x,y\n1,2\n");
      await fs.link(path.join(outside, "elsewhere.txt"), path.join(cwd, "linked.txt"));
    } });
  const op = operation(root, { entrypoint: "working/main.py", args: ["--n", "3"] });
  const result = await programs.tools().execute(op);
  assert.equal(result.outcome, "completed", result.summary);
  // The script is changed after the run: the copy keeps the bytes the run started from.
  await fs.writeFile(path.join(root, "working", "main.py"), "print('changed later')\n");
  const saved = await record(root, op.opId);
  const paths = executionPaths(op.opId);
  assert.deepEqual(saved.entrypointCopy, { path: `${paths.dir}/source/working/main.py`, sha256: saved.entrypointSha256 });
  assert.equal(await readText(root, saved.entrypointCopy!.path), "print('fixture')\n");
  const byPath = new Map(saved.produced.map(file => [file.path, file]));
  for (const [file, content] of [["working/out/result.json", "{\"x\": 1}\n"], ["working/notes.txt", "a text result\n"]] as const) {
    assert.equal(byPath.get(file)?.keptAt, `${paths.dir}/outputs/${file}`, file);
    assert.equal(await readText(root, byPath.get(file)!.keptAt!), content, `${file}: the copy holds the bytes the run left`);
  }
  assert.deepEqual([byPath.get("working/data.csv")?.sameAs?.origin, byPath.get("working/data.csv")?.keptAt], ["model_written", undefined], "a file that kept its registration is not copied");
  assert.deepEqual([byPath.get("working/linked.txt")?.registered, byPath.get("working/linked.txt")?.keptAt], [false, undefined], "a file not registered is not copied");
  // The receipt: written from the final record, every produced file exactly once, the copies named, no absolute path.
  assert.equal(saved.receipt, paths.receipt);
  const receipt = await readText(root, paths.receipt);
  assert.ok(receipt.startsWith(`# Receipt of program run ${op.opId}\n\nWritten by the application from the execution record ${paths.record} once the run had ended; no model wrote it.`), receipt);
  assert.match(receipt, /- Program: working\/main\.py with the arguments \["--n","3"\]\n- Requested by: the model \(call call-[0-9a-f-]+, stage 14 Derivation Execution \(derivation_execution\)\)\n- Interpreter: the interpreter detected in the settings; working directory working\/\n- Status: completed, exit code 0;/);
  assert.ok(receipt.includes(`- Script: working/main.py, sha256 ${saved.entrypointSha256}; a copy of the bytes the run started from is kept at ${saved.entrypointCopy!.path}`), receipt);
  assert.ok(receipt.includes(`| working/out/result.json | created | 9 | ${byPath.get("working/out/result.json")!.sha256} | registered as program output of this run | kept at ${paths.dir}/outputs/working/out/result.json |`), receipt);
  assert.match(receipt, /\| working\/data\.csv \| changed \| 8 \| [0-9a-f]{64} \| not registered again: its bytes are those it is registered with as model_written \| not kept \(its bytes are those of that registration\) \|/);
  assert.match(receipt, /\| working\/linked\.txt \| created \| 24 \| not read \| not registered: a hard link: [^|]+\| not kept \(not registered\) \|/);
  assert.ok(receipt.includes("## Result\n\nPython ran working/main.py [\"--n\",\"3\"] and exited with code 0"), receipt);
  for (const absolute of [root, await fs.realpath(root), process.execPath]) assert.ok(!receipt.toLowerCase().includes(absolute.toLowerCase()), `no ${absolute} in the receipt`);
  await assertExecutionCorrespondence(root);
});

test("M12a part A: a rerun that rewrites a file keeps the earlier run's bytes at its copy (the sha256 of the replaced registration), each run of a rewritten script kept the bytes it started from; the receipt and (second review) the result give the absolute paths of a launch error only as task paths and placeholders, a quoted path whole", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t, ["main.py", "run.py"]);
  const programs = new FakePrograms();
  let round = 0;
  programs.script = () => ({ exit: 0, files: { "result.csv": `run,${++round}\n` } });
  const tools = programs.tools();
  const first = operation(root, { entrypoint: "working/run.py" });
  await tools.execute(first);
  await fs.writeFile(path.join(root, "working", "run.py"), "print('second version')\n");
  const second = operation(root, { entrypoint: "working/run.py" });
  await tools.execute(second);
  const [one, two] = [await record(root, first.opId), await record(root, second.opId)];
  const registry = await readFileRegistry(new FileRunStore(root));
  const earlier = registry.find(file => file.execution?.recordPath === executionPaths(first.opId).record)!;
  assert.equal(earlier.status, "unused", "the first run's registration was replaced");
  assert.equal(await readText(root, one.produced[0].keptAt!), "run,1\n");
  assert.equal(one.produced[0].sha256, earlier.sha256, "the copy has the sha256 of the replaced registration");
  assert.equal(await readText(root, "working/result.csv"), "run,2\n");
  assert.notEqual(one.entrypointSha256, two.entrypointSha256);
  assert.deepEqual([await readText(root, one.entrypointCopy!.path), await readText(root, two.entrypointCopy!.path)], ["print('fixture')\n", "print('second version')\n"]);
  await assertExecutionCorrespondence(root);

  // A launch error that names the interpreter and the task's directory: neither the receipt nor (second review, finding 2) the tool
  // result gives them; the record keeps the text as it was.
  const { withoutAbsolutePaths } = await import("../../src/lightweight/tools/python.js");
  const failing = programs.tools({ spawnProcess: () => { throw new Error(`spawn ${process.execPath} EACCES (in ${path.join(root, "working")}, beside D:\\elsewhere\\x.txt)`); } });
  const launch = operation(root, { entrypoint: "working/main.py" });
  const failed = await failing.execute(launch);
  assert.equal(failed.outcome, "failed");
  const launchError = /Python could not be started for working\/main\.py: spawn <the interpreter> EACCES \(in working, beside <a path outside the task>\)\. Nothing ran\./;
  assert.match(failed.summary, launchError);
  assert.ok(!failed.summary.toLowerCase().includes(root.toLowerCase()) && !failed.summary.includes(process.execPath), failed.summary);
  assert.ok((await record(root, launch.opId)).summary.includes(process.execPath), "the record keeps the text as it was");
  const receipt = await readText(root, executionPaths(launch.opId).receipt);
  assert.match(receipt, launchError);
  assert.ok(!receipt.toLowerCase().includes(root.toLowerCase()) && !receipt.includes(process.execPath));
  assert.equal(withoutAbsolutePaths("open '/home/someone/task/x' and C:\\Users\\x\\y.txt, 1 / 2 and/or https://example.org/a", [], null),
    "open '<a path outside the task>' and <a path outside the task>, 1 / 2 and/or https://example.org/a");
  // Second review (finding 3): a quoted path is masked whole, blanks included (a user directory whose name holds a blank); a path in
  // the task stays a task path, with or without quotes.
  assert.equal(withoutAbsolutePaths("EPERM: operation not permitted, lstat 'C:\\Users\\John Smith\\AppData'", ["D:\\Tasks\\lw-1"], null),
    "EPERM: operation not permitted, lstat '<a path outside the task>'");
  const spaced = "C:\\Users\\John Smith\\task", python = "C:\\Program Files\\Python312\\python.exe";
  assert.equal(withoutAbsolutePaths(`open '${spaced}\\working\\my data.csv' and ${spaced}\\working\\x.py; spawn '${python}' ENOENT`, [spaced], python),
    "open 'working/my data.csv' and working/x.py; spawn '<the interpreter>' ENOENT");
  assert.equal(withoutAbsolutePaths(`  File "${spaced}\\working\\fail.py", line 1, in <module>\n  File "C:\\Program Files\\Python312\\Lib\\runpy.py", line 291, in run_path`, [spaced], python),
    "  File \"working/fail.py\", line 1, in <module>\n  File \"<a path outside the task>\", line 291, in run_path");
  assert.equal(withoutAbsolutePaths("open '/home/john smith/task/x y.txt' or \"/srv/other dir/z\"", ["/home/john smith/task"], null), "open 'x y.txt' or \"<a path outside the task>\"");
  await assertExecutionCorrespondence(root);
});

test("M12a part A: a copy of the script that cannot be kept means the run is not started (local storage); a copy of the output that cannot be kept, or that would leave less than the free-space floor, is said in the result and the record and the run stands; a receipt that cannot be written is written before the task's next request; nothing pauses", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "ok\n", exit: 0, files: { "out.csv": "a\n1\n" } });
  const failing = (part: string) => {
    let fired = false;
    return { fired: () => fired, store: { beforeWrite: (relative: string) => {
      if (!fired && relative.startsWith("run/executions/") && relative.includes(part)) { fired = true; throw Object.assign(new Error(`EIO: injected for ${part}`), { code: "EIO" }); }
    } } };
  };
  // The script's copy.
  const source = failing("/source/");
  const notStarted = await programs.tools({ store: source.store }).execute(operation(root, { entrypoint: "working/main.py" }));
  assert.ok(source.fired());
  assert.equal(notStarted.outcome, "failed");
  // The injected text "/source/" reads as an absolute POSIX path: the result gives it as one outside the task (second review, finding 2).
  assert.match(notStarted.summary, /^Not started: a copy of its program script could not be kept at run\/executions\/[^ ]+\/source\/working\/main\.py \(.*EIO: injected for <a path outside the task>\)\. Nothing ran\./);
  assert.ok(notStarted.summary.includes(LOCAL_STORAGE_NOTE), notStarted.summary);
  assert.equal(programs.spawnCount, 0, "nothing started");
  // The output's copy.
  const outputs = failing("/outputs/");
  const noCopy = operation(root, { entrypoint: "working/main.py" });
  const completed = await programs.tools({ store: outputs.store }).execute(noCopy);
  assert.ok(outputs.fired());
  assert.equal(completed.outcome, "completed", completed.summary);
  assert.match(completed.summary, /No copy of the bytes it left in working\/out\.csv could be kept \(the execution record says why\); the files themselves are registered as usual\./);
  const noCopyRecord = await record(root, noCopy.opId);
  assert.deepEqual([noCopyRecord.produced[0].registered, noCopyRecord.produced[0].keptAt], [true, undefined]);
  assert.match(noCopyRecord.produced[0].notKept ?? "", /^the copy could not be written \(.*EIO: injected for \/outputs\/\)$/);
  assert.match(await readText(root, executionPaths(noCopy.opId).receipt), /\| working\/out\.csv \| created \| 4 \| [0-9a-f]{64} \| registered as program output of this run \| not kept: the copy could not be written/);
  // Too little free space for the copies (the run itself started with enough).
  let free = 4 * 1024 ** 3;
  const low = operation(root, { entrypoint: "working/main.py" });
  programs.script = () => ({ exit: 0, act: async cwd => { await fs.writeFile(path.join(cwd, "out.csv"), "a\n2\n"); free = 1024 ** 3 + 2; } });
  const lowResult = await programs.tools({ freeSpace: async () => free }).execute(low);
  assert.equal(lowResult.outcome, "completed", lowResult.summary);
  assert.match(lowResult.summary, /No copy of the bytes it left in the files it produced was kept: the disk that holds this task has 1,073,741,826 bytes free, and copies of 4 bytes would leave less than the 1,073,741,824 bytes kept free for the task's own records \(disk protection\); the files themselves are registered as usual\./);
  assert.match((await record(root, low.opId)).produced[0].notKept ?? "", /disk protection/);
  // The receipt.
  programs.script = () => ({ exit: 0, files: { "out.csv": "a\n3\n" } });
  const receiptFails = failing("/receipt.md");
  const tools = programs.tools({ store: receiptFails.store });
  const late = operation(root, { entrypoint: "working/main.py" });
  const lateResult = await tools.execute(late);
  assert.ok(receiptFails.fired());
  assert.equal(lateResult.outcome, "completed", lateResult.summary);
  assert.match(lateResult.summary, /Its receipt run\/executions\/[^ ]+\/receipt\.md could not be written \(.*\); it is written before the task's next request\./);
  assert.equal(await fs.stat(path.join(root, ...executionPaths(late.opId).receipt.split("/"))).then(() => true, () => false), false);
  await tools.settleRecords(root);
  assert.match(await readText(root, executionPaths(late.opId).receipt), /^# Receipt of program run /);
  await assertExecutionCorrespondence(root);
});

test("M12a part A: after a restart, a receipt that is missing or out of date with its final record is written (before the task's next request, or by the reconcile of the run); a record written before receipts (none named) gets none", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  programs.script = () => ({ exit: 0, files: { "out.csv": "a\n1\n" } });
  const tools = programs.tools();
  const op = operation(root, { entrypoint: "working/main.py" });
  await tools.execute(op);
  const paths = executionPaths(op.opId);
  const written = await readText(root, paths.receipt);
  // A record of an earlier build: final, without a receipt named.
  const old = operation(root, { entrypoint: "working/main.py" });
  await tools.execute(old);
  const oldRecord = await record(root, old.opId);
  delete oldRecord.receipt;
  await new FileRunStore(root).writeJson(executionPaths(old.opId).record, oldRecord);
  await fs.rm(path.join(root, ...executionPaths(old.opId).receipt.split("/")));
  // The receipt edited outside the application, then removed.
  await fs.writeFile(path.join(root, ...paths.receipt.split("/")), "edited\n");
  forgetProgramRuntime();
  await programs.tools().settleRecords(root);
  assert.equal(await readText(root, paths.receipt), written, "an out-of-date receipt is written again from the record");
  assert.equal(await fs.stat(path.join(root, ...executionPaths(old.opId).receipt.split("/"))).then(() => true, () => false), false, "a record that names no receipt gets none");
  await fs.rm(path.join(root, ...paths.receipt.split("/")));
  forgetProgramRuntime();
  const again = await programs.tools().reconcile(op);
  assert.equal(again?.outcome, "completed");
  assert.equal(await readText(root, paths.receipt), written, "the reconcile of the run writes the missing receipt");
});

// M12a part A review (coordinator's findings 4 and 5): the paths of the copies the part A tests did not reach.
test("M12a part A review: a script found before the start that can no longer be read when its copy is to be kept means the run is not started (local storage); no copy, no receipt, nothing pauses", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "ok\n", exit: 0 });
  // The free-space check runs after the entrypoint was found and before its bytes are read: the script goes away in between.
  const op = operation(root, { entrypoint: "working/main.py" });
  const result = await programs.tools({ freeSpace: async () => { await fs.rm(path.join(root, "working", "main.py")); return null; } }).execute(op);
  assert.equal(result.outcome, "failed");
  // The operating system's text names the script's absolute path: given as its task path (second review, finding 2).
  assert.match(result.summary, /^Not started: its program script working\/main\.py could not be read to keep a copy of it \(ENOENT: [^)]*'working\/main\.py'\)\. Nothing ran\./);
  assert.ok(!result.summary.toLowerCase().includes(root.toLowerCase()) && !result.summary.toLowerCase().includes((await fs.realpath(root)).toLowerCase()), result.summary);
  assert.ok(result.summary.includes(LOCAL_STORAGE_NOTE), result.summary);
  assert.equal(programs.spawnCount, 0, "nothing started");
  const saved = await record(root, op.opId);
  assert.deepEqual([saved.status, saved.entrypointSha256, saved.entrypointCopy, saved.receipt], ["not_started", undefined, undefined, undefined]);
  for (const kept of [executionPaths(op.opId).source, executionPaths(op.opId).receipt]) assert.equal(await exists(root, kept), false, kept);
  await assertExecutionCorrespondence(root);
});

test("M12a part A review: a run that replaces registered program output says where the earlier run's bytes are only when that run's copy is on disk — not for a record made before copies were kept, a copy deleted since, a copy that could not be kept (its reason without the absolute paths of the machine), or (second review) a copy that cannot be looked up now", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  let round = 0;
  // The second run writes only unchecked.csv; the first and the third write every file.
  programs.script = () => {
    round++;
    return { exit: 0, files: round === 2 ? { "unchecked.csv": "unchecked,2\n" }
      : { "old.csv": `old,${round}\n`, "deleted.csv": `deleted,${round}\n`, "failed.csv": `failed,${round}\n`, "kept.csv": `kept,${round}\n`, ...(round === 3 ? { "unchecked.csv": "unchecked,3\n" } : {}) } };
  };
  // The first run: the copy of failed.csv cannot be written (notKept), the error naming the copy's absolute path as the system does.
  const first = operation(root, { entrypoint: "working/main.py" });
  const firstResult = await programs.tools({ store: { beforeWrite: relative => {
    if (relative.endsWith("/outputs/working/failed.csv")) throw Object.assign(new Error(`EIO: injected for the copy of failed.csv, open '${path.join(root, ...relative.split("/"))}'`), { code: "EIO" });
  } } }).execute(first);
  assert.equal(firstResult.outcome, "completed", firstResult.summary);
  const earlier = await record(root, first.opId);
  const fileOf = (name: string) => earlier.produced.find(file => file.path === `working/${name}`)!;
  assert.match(fileOf("failed.csv").notKept ?? "", /^the copy could not be written \(.*EIO: injected for the copy of failed\.csv, open '.+'\)$/);
  assert.ok(fileOf("failed.csv").notKept!.includes(root), "the record keeps the text as it was");
  // old.csv as a record made before copies were kept names it (no keptAt, no notKept; M12a review, finding 15: and no copy of its
  // script, which every run of this build that started keeps); the copy of deleted.csv is removed since.
  delete fileOf("old.csv").keptAt;
  delete earlier.entrypointCopy;
  await new FileRunStore(root).writeJson(executionPaths(first.opId).record, earlier);
  await fs.rm(path.join(root, ...fileOf("deleted.csv").keptAt!.split("/")));
  // The second run's copy of unchecked.csv cannot be looked up: its outputs/ is a file now (a task path parent that is not a directory).
  const middle = operation(root, { entrypoint: "working/main.py" });
  assert.equal((await programs.tools().execute(middle)).outcome, "completed");
  const unchecked = (await record(root, middle.opId)).produced.find(file => file.path === "working/unchecked.csv")!;
  const outputs = path.join(root, ...executionPaths(middle.opId).outputs.split("/"));
  await fs.rm(outputs, { recursive: true });
  await fs.writeFile(outputs, "not a directory\n");
  const second = await programs.tools().execute(operation(root, { entrypoint: "working/main.py" }));
  assert.equal(second.outcome, "completed", second.summary);
  const by = `registered as program_output by ${executionPaths(first.opId).record}`;
  for (const said of [
    `working/old.csv (${by}; no copy of those bytes is kept (the run that wrote them was recorded before copies were kept))`,
    `working/deleted.csv (${by}; a copy of those bytes was kept at ${fileOf("deleted.csv").keptAt}, which is not on disk now)`,
    `working/failed.csv (${by}; no copy of those bytes is kept (the copy could not be written (`,
    `open '${fileOf("failed.csv").keptAt ?? `${executionPaths(first.opId).outputs}/working/failed.csv`}'))`,
    `working/kept.csv (${by}; those bytes are kept at ${fileOf("kept.csv").keptAt})`,
    // Second review (finding 6): a lookup that fails is not a copy off the disk.
    `working/unchecked.csv (registered as program_output by ${executionPaths(middle.opId).record}; a copy of those bytes was kept at ${unchecked.keptAt}; whether it is on disk could not be checked now)`,
  ]) assert.ok(second.summary.includes(said), `${said}\n${second.summary}`);
  assert.ok(!second.summary.toLowerCase().includes(root.toLowerCase()), "the result names no absolute path (second review, finding 2)");
});

// M12a review (finding 15): a run whose final record could not be written (held by this process, written before the task's next run
// and request) left its record on disk without an end; a later run that replaced its output read only that record and said the run
// "was recorded before copies were kept", in its result, its record and its receipt, though the copy was on disk.
test("M12a review (finding 15): a run whose final record is held (it could not be written) is never said to be recorded before copies were kept: a later run that replaces its output says where the copy is, from the record held; after a restart, while its record on disk has no end, that its final record is not written yet; a final record that names no copy says so", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  let round = 0;
  const writtenBy: Record<string, string>[] = [{ "x.csv": "x,1\n", "y.csv": "y,1\n", "z.csv": "z,1\n" }, { "x.csv": "x,2\n" }, { "y.csv": "y,3\n" }, { "z.csv": "z,4\n" }];
  programs.script = (): FakeScript => ({ exit: 0, files: writtenBy[round++] });
  const first = operation(root, { entrypoint: "working/main.py" });
  const firstRecord = executionPaths(first.opId).record;
  // The first run's record takes its start registration and its launch; every later write of it fails.
  let writes = 0;
  const tools = programs.tools({ store: { beforeWrite: relative => { if (relative === firstRecord && ++writes > 2) throw Object.assign(new Error("EIO: injected for the first run's record"), { code: "EIO" }); } } });
  const held = await tools.execute(first);
  assert.equal(held.outcome, "completed", held.summary);
  assert.ok(held.summary.includes(`The end of the run could not be written to its record ${firstRecord}`), held.summary);
  const onDisk = await record(root, first.opId);
  assert.deepEqual([onDisk.status, onDisk.produced, onDisk.receipt, Boolean(onDisk.entrypointCopy)], ["running", [], undefined, true], "the record on disk has no end");
  const copyOf = (name: string) => `${executionPaths(first.opId).outputs}/working/${name}`;
  assert.equal(await readText(root, copyOf("x.csv")), "x,1\n", "the run kept its copy");
  const by = `registered as program_output by ${firstRecord}`;
  // While its final record is held (writing it again before this run fails too): where the copy is, from that record.
  const second = operation(root, { entrypoint: "working/main.py" });
  const secondResult = await tools.execute(second);
  assert.equal((await record(root, first.opId)).status, "running", "its final record is still not written");
  const kept = `working/x.csv (${by}; those bytes are kept at ${copyOf("x.csv")})`;
  assert.ok(secondResult.summary.includes(kept), secondResult.summary);
  assert.ok((await record(root, second.opId)).notes.some(note => note.includes(kept)), "the record of the run keeps the note");
  assert.ok((await readText(root, executionPaths(second.opId).receipt)).includes(kept), "so does its receipt");
  // After a restart (the record held is gone with the process) its record on disk still has no end: nothing is said of a copy.
  forgetProgramRuntime();
  const thirdResult = await tools.execute(operation(root, { entrypoint: "working/main.py" }));
  assert.ok(thirdResult.summary.includes(`working/y.csv (${by}; the final record of the run that wrote them is not written yet, so whether that run kept a copy of those bytes is not known here)`), thirdResult.summary);
  for (const result of [secondResult, thirdResult]) assert.doesNotMatch(result.summary, /recorded before copies were kept/);
  // A final record of this build whose entry of the file names no copy (and no reason) says only that.
  const store = new FileRunStore(root);
  const zBytes = Buffer.from("z,1\n");
  await store.writeJson(firstRecord, { ...onDisk, status: "completed", endedAt: onDisk.launchedAt, exitCode: 0,
    produced: [{ path: "working/z.csv", bytes: zBytes.length, sha256: (await import("node:crypto")).createHash("sha256").update(zBytes).digest("hex"), registered: true, change: "created" }] });
  const fourthResult = await tools.execute(operation(root, { entrypoint: "working/main.py" }));
  assert.ok(fourthResult.summary.includes(`working/z.csv (${by}; the record of the run that wrote them names no copy of those bytes)`), fourthResult.summary);
});

// M12a review (finding 16): a script that rewrites itself replaces the registration of its own file with the bytes the run started
// from; the note said "this run keeps no copy of those bytes", in its result, its record and its receipt, beside the receipt's own
// line naming the copy of the script this run kept when it started (decision D6: the script is covered by that copy).
test("M12a review (finding 16): a script that rewrites itself says that the registered bytes it replaced are kept in the copy of its script this run kept when it started; a registration of other bytes than the run started from still says that this run keeps no copy of them", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t, ["main.py", "other.py"]);
  await registerFiles(new FileRunStore(root), [{ path: "working/main.py", origin: "model_written", requestedBy: "model", bytes: Buffer.from("print('fixture')\n") },
    { path: "working/other.py", origin: "model_written", requestedBy: "model", bytes: Buffer.from("print('registered')\n") }], "2026-10-02T09:00:00.000Z");
  const programs = new FakePrograms();
  programs.script = name => ({ exit: 0, files: { [name]: `print('${name} rewritten by itself')\n` } });
  const tools = programs.tools();
  const self = operation(root, { entrypoint: "working/main.py" });
  const result = await tools.execute(self);
  assert.equal(result.outcome, "completed", result.summary);
  const saved = await record(root, self.opId);
  assert.equal(await readText(root, saved.entrypointCopy!.path), "print('fixture')\n", "the copy holds the registered bytes it replaced");
  const said = `It replaced the registered bytes of working/main.py (registered as model_written; those bytes are kept at ${saved.entrypointCopy!.path} (the copy of this run's script as it started)); their sha256 stays in run/files.jsonl.`;
  assert.ok(result.summary.includes(said), result.summary);
  assert.ok(saved.notes.includes(said), "the record keeps the note");
  const receipt = await readText(root, executionPaths(self.opId).receipt);
  assert.ok(receipt.includes(said), receipt);
  for (const text of [result.summary, receipt]) assert.doesNotMatch(text, /this run keeps no copy of those bytes/);
  // other.py was changed outside the registry before its run: the bytes registered are not those the run started from (nor kept).
  await fs.writeFile(path.join(root, "working", "other.py"), "print('changed outside')\n");
  const other = await tools.execute(operation(root, { entrypoint: "working/other.py" }));
  assert.equal(other.outcome, "completed", other.summary);
  assert.ok(other.summary.includes("It replaced the registered bytes of working/other.py (registered as model_written; this run keeps no copy of those bytes: a run keeps copies only of its own script and of the files it registers)"), other.summary);
  await assertExecutionCorrespondence(root);
});

// M12a review (finding 14): the receipt folded the blanks of a file name (cellText: two blanks, a no-break space and an ideographic
// space, all legal in a file name, became one ASCII space), so its File and copy cells named files that do not exist and check (d)
// of the correspondence failed; and the masking of absolute paths could change a task path that looks like one.
test("M12a review (finding 14): the receipt gives the task path of each file a run produced and of its copy exactly — two blanks, a no-break space or an ideographic space stay as they are; a name one line cannot show (a control character, a line break, a blank at its end) is a JSON string; a task path is never masked; records, registrations, copies and receipt correspond", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const names = ["T  scan.csv", "a\u00a0b.csv", "结果\u3000表.csv"];
  const programs = new FakePrograms();
  programs.script = () => ({ exit: 0, files: Object.fromEntries(names.map((name, index) => [name, `k,v\n${index},1\n`])) });
  const op = operation(root, { entrypoint: "working/main.py" });
  assert.equal((await programs.tools().execute(op)).outcome, "completed");
  const saved = await record(root, op.opId);
  const outputs = executionPaths(op.opId).outputs;
  const receipt = await readText(root, executionPaths(op.opId).receipt);
  for (const [index, name] of names.entries()) {
    const file = saved.produced.find(item => item.path === `working/${name}`);
    assert.ok(file?.registered && file.keptAt === `${outputs}/working/${name}`, JSON.stringify(file));
    assert.equal(await readText(root, file.keptAt!), `k,v\n${index},1\n`, "the copy is at the path the receipt gives");
    assert.ok(receipt.includes(`\n| working/${name} | created | ${file.bytes} | ${file.sha256} | registered as program output of this run | kept at ${outputs}/working/${name} |\n`), `${JSON.stringify(name)}\n${receipt}`);
  }
  assert.ok(!receipt.includes("working/T scan.csv") && !receipt.includes("working/a b.csv") && !receipt.includes("working/结果 表.csv"), "no blank folded");
  await assertExecutionCorrespondence(root);
  // Names a Windows file system refuses (a run elsewhere may leave them), through the receipt's own function and the task's masking.
  const { executionReceipt, withoutAbsolutePaths } = await import("../../src/lightweight/tools/python.js");
  const odd = ["working/a\nb.csv", "working/tab\there.csv", "working/end.csv ", "working/l\u2028s.csv", "working/c1\u0085.csv", "working/D:\\x.csv", "working/dir /y.csv", "working/pipe|x.csv"];
  const shown = ['"working/a\\nb.csv"', '"working/tab\\there.csv"', '"working/end.csv "', '"working/l\\u2028s.csv"', '"working/c1\\u0085.csv"', "working/D:\\x.csv", "working/dir /y.csv", "working/pipe\\|x.csv"];
  const copyShown = (index: number) => (shown[index].startsWith('"') ? `"${outputs}/${shown[index].slice(1)}` : `${outputs}/${shown[index]}`);
  const synthetic: ExecutionRecord = { ...saved, produced: odd.map(relative => ({ path: relative, bytes: 1, sha256: "f".repeat(64), registered: true, change: "created" as const, keptAt: `${outputs}/${relative}` })),
    removed: ["working/gone\r.txt", "working/plain gone.txt"], removedCount: 2 };
  const text = executionReceipt(synthetic, line => withoutAbsolutePaths(line, [root], null));
  for (const [index, cell] of shown.entries())
    assert.equal(text.split("\n").filter(line => line === `| ${cell} | created | 1 | ${"f".repeat(64)} | registered as program output of this run | kept at ${copyShown(index)} |`).length, 1, `${JSON.stringify(odd[index])}\n${text}`);
  assert.ok(text.includes('\n- "working/gone\\r.txt"\n- working/plain gone.txt\n'), text);
  assert.doesNotMatch(text, /<a path outside the task>/, "a task path is not masked as a path of the machine");
});

// The other registration bound, the number of files a run registers (REGISTER_FILE_LIMIT, 500), takes 500 registrations and copies
// (about 3 s): it is in the V2 layer with the real interpreter (v2/python.real.v2.ts).
test("M12a part A review: a file larger than the registration bound is not registered and no copy of it is kept; the file registered beside it is copied", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const { REGISTER_FILE_BYTES } = await import("../../src/lightweight/tools/python.js");
  const programs = new FakePrograms();
  programs.script = () => ({ exit: 0, files: { "small.csv": "a\n1\n" }, act: cwd => fs.writeFile(path.join(cwd, "big.bin"), Buffer.alloc(REGISTER_FILE_BYTES + 1)) });
  const op = operation(root, { entrypoint: "working/main.py" });
  assert.equal((await programs.tools().execute(op)).outcome, "completed");
  const saved = await record(root, op.opId);
  const big = saved.produced.find(file => file.path === "working/big.bin")!;
  assert.match(big.note ?? "", /^larger than the registration bound/);
  assert.deepEqual([big.registered, big.keptAt, big.notKept], [false, undefined, undefined]);
  assert.equal(saved.produced.find(file => file.path === "working/small.csv")?.keptAt, `${executionPaths(op.opId).outputs}/working/small.csv`);
  assert.equal(await exists(root, `${executionPaths(op.opId).outputs}/working/big.bin`), false);
  assert.match(await readText(root, executionPaths(op.opId).receipt), /\| working\/big\.bin \| created \| 67,108,865 \| not read \| not registered: larger than the registration bound [^|]*\| not kept \(not registered\) \|/);
  await assertExecutionCorrespondence(root);
});

// M12a part A review (finding 4): the receipt of a run recorded before copies were kept (a build before M12a left it running; this
// build reconciled it) said "no copy of these bytes is kept", which decision D7 rules out (write_file keeps the versions it replaced).
test("M12a part A review: the receipt of a run recorded before copies were kept that this build reconciles says so in the words of decision D7, never that the bytes are not kept", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const tools = new FakePrograms().tools();
  const reconcile = (execId: string) => tools.reconcile({ opId: execId, callId: CALL, stageId: "derivation_execution", position: 1, tool: "python", params: { entrypoint: "working/main.py" },
    taskRoot: root, signal: new AbortController().signal, requestedBy: "model" }) as Promise<ToolResult>;
  const known = `${CALL}-op-81`, unknown = `${CALL}-op-82`;
  await leftRunning(root, known, { pid: null, stdout: "done\n", marker: { exitCode: 0 } });
  // A record of the M11a review fix (batch 2) on: the sha256 of the script it started from, no copy.
  await new FileRunStore(root).writeJson(executionPaths(known).record, { ...await record(root, known), entrypointSha256: "c".repeat(64) });
  await leftRunning(root, unknown, { pid: null, stdout: "done\n", marker: { exitCode: 0 } });
  for (const execId of [known, unknown]) assert.equal((await reconcile(execId)).outcome, "completed");
  const receiptOf = (execId: string) => readText(root, executionPaths(execId).receipt);
  assert.ok((await receiptOf(known)).includes(`\n- Script: working/main.py, sha256 ${"c".repeat(64)}; recorded before copies were kept; write_file keeps the versions it replaced under history/working/\n`), await receiptOf(known));
  assert.ok((await receiptOf(unknown)).includes("\n- Script: working/main.py; the bytes the run started from are not recorded; recorded before copies were kept; write_file keeps the versions it replaced under history/working/\n"));
  for (const execId of [known, unknown]) assert.doesNotMatch(await receiptOf(execId), /no copy of these bytes/);
  await assertExecutionCorrespondence(root);
});

// M12a review (finding 6): the local-records block, which every request carries, listed a run's directory as "its record, its standard
// output and standard error, its receipt …" and said "runs recorded before these were kept have only the first three": read as listed
// (the two output files under one "its"), the first three are the record, the output files and the receipt, while a run recorded before
// M12a has no receipt (part A writes none for it). The block now names what such a run has; this build gives one it finds unfinished at a
// restart a receipt and copies of its output (finish), never a copy of its script, so the block says "may also have" for that case.
test("M12a review (finding 6): the local-records block every request carries names what a run's directory holds and what a run recorded before receipts and copies were kept has (its record, its standard output and its standard error; a receipt and copies of its output only if found unfinished at a restart), as the executor leaves them", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "ok\n", exit: 0, files: { "out.csv": "a\n1\n" } });
  const tools = programs.tools();
  const entries = async (execId: string) => new Set(await fs.readdir(path.join(root, ...executionPaths(execId).dir.split("/"))));
  const KEPT = ["receipt.md", "source", "outputs"];
  const OLDER = ["record.json", "stdout.txt", "stderr.txt"];
  // A run of this build: its record, its two output files, its receipt and both kinds of copies.
  const current = operation(root, { entrypoint: "working/main.py" });
  assert.equal((await tools.execute(current)).outcome, "completed");
  const own = await entries(current.opId);
  for (const name of [...OLDER, ...KEPT]) assert.ok(own.has(name), `a run of this build has ${name}`);
  // A run recorded (and ended) before receipts and copies were kept: the record as an earlier build wrote it, nothing of M12a beside it.
  const older = operation(root, { entrypoint: "working/main.py" });
  assert.equal((await tools.execute(older)).outcome, "completed");
  const olderRecord = await record(root, older.opId);
  delete olderRecord.receipt;
  delete olderRecord.entrypointCopy;
  for (const file of olderRecord.produced) { delete file.keptAt; delete file.notKept; }
  await new FileRunStore(root).writeJson(executionPaths(older.opId).record, olderRecord);
  for (const name of KEPT) await fs.rm(path.join(root, ...executionPaths(older.opId).dir.split("/"), name), { recursive: true, force: true });
  // An earlier build left a run unfinished; this build finds it at a restart and ends its record.
  const unfinished = `${CALL}-op-83`;
  await leftRunning(root, unfinished, { pid: null, stdout: "done\n", marker: { exitCode: 0 }, produced: { "made.csv": "x\n1\n" }, inventoryNow: true });
  forgetProgramRuntime();
  const restarted = programs.tools();
  await restarted.settleRecords(root);
  assert.equal((await restarted.reconcile(older))?.outcome, "completed");
  assert.equal((await restarted.reconcile({ ...older, opId: unfinished }))?.outcome, "completed");
  const ended = await entries(older.opId);
  for (const name of OLDER) assert.ok(ended.has(name), `a run recorded before receipts and copies were kept has ${name}`);
  for (const name of KEPT) assert.equal(ended.has(name), false, `a run recorded before receipts and copies were kept has no ${name}, after the restart too`);
  const found = await entries(unfinished);
  for (const name of [...OLDER, "receipt.md", "outputs"]) assert.ok(found.has(name), `a run found unfinished at a restart has ${name}`);
  assert.equal(found.has("source"), false, "a run found unfinished at a restart has no copy of its script (it is kept when a run starts)");
  assert.equal(await readText(root, `${executionPaths(unfinished).outputs}/working/made.csv`), "x\n1\n", "its output was copied when its record was ended");
  // The block says so, naming each item (the request carries this text: request.ts fills it for every request).
  const block = fillCommon("local-records", { summary: "" });
  assert.ok(block.includes("(run/executions/<execId>/: its record, its standard output, its standard error, its receipt of what it produced, a copy of its script as it started in source/ and copies of the bytes it left in the files it registered in outputs/; "
    + "a run recorded before receipts and copies were kept has only its record, its standard output and its standard error, except that one this application found unfinished at a restart may also have a receipt and copies of its output)."), block);
  assert.doesNotMatch(block, /first three|before these were kept/, "no count or pronoun the reader has to resolve");
  await assertExecutionCorrespondence(root);
});

// M12a review (finding 17): the copy of the script was written with no check of the free-space floor (the check before the start
// counted no copy) and with no bound on the script's size, while the copies of the outputs were checked against the floor and bounded
// like registered files; a run could take the task's disk below the floor by the size of its script.
test("M12a review (finding 17): a copy of the script that would leave less than the free-space floor on the task's disk means the run is not started (disk protection, local storage), as does a script larger than a registered file may be (not read); a copy that leaves the floor is kept", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const { REGISTER_FILE_BYTES } = await import("../../src/lightweight/tools/python.js");
  const floor = 1024 ** 3;
  const script = `# ${"x".repeat(5000)}\nprint('big')\n`;
  assert.equal(Buffer.byteLength(script), 5016);
  await fs.writeFile(path.join(root, "working", "big.py"), script);
  const programs = new FakePrograms();
  programs.script = () => ({ exit: 0, files: { "out.csv": "a\n".repeat(100) } });
  const tools = programs.tools({ freeSpace: async () => floor + 100 });
  const refused = operation(root, { entrypoint: "working/big.py" });
  const result = await tools.execute(refused);
  assert.equal(result.outcome, "failed", result.summary);
  assert.match(result.summary, /^Not started: the disk that holds this task has 1,073,741,924 bytes free, and a copy of its program script \(5,016 bytes\) would leave less than the 1,073,741,824 bytes kept free for the task's own records \(disk protection\); a run starts again once there is room\. Nothing ran\./);
  assert.ok(result.summary.includes(LOCAL_STORAGE_NOTE), result.summary);
  assert.equal(programs.spawnCount, 0, "nothing started");
  const saved = await record(root, refused.opId);
  assert.deepEqual([saved.status, saved.entrypointCopy, saved.receipt], ["not_started", undefined, undefined]);
  assert.equal(await exists(root, executionPaths(refused.opId).source), false, "no copy of the script");
  // The fixture's script (17 bytes) leaves the floor: the run starts and its copy is kept; the copies of its 200 bytes of output would not.
  const small = operation(root, { entrypoint: "working/main.py" });
  const ran = await tools.execute(small);
  assert.equal(ran.outcome, "completed", ran.summary);
  const smallRecord = await record(root, small.opId);
  assert.equal(await readText(root, smallRecord.entrypointCopy!.path), "print('fixture')\n");
  assert.match(smallRecord.produced[0].notKept ?? "", /copies of 200 bytes would leave less than the 1,073,741,824 bytes kept free/);
  // A script larger than a registered file may be: only its size is looked at, nothing is hashed or copied, the run is not started.
  const huge = path.join(root, "working", "huge.py");
  await fs.writeFile(huge, "");
  await fs.truncate(huge, REGISTER_FILE_BYTES + 1);
  const hugeOp = operation(root, { entrypoint: "working/huge.py" });
  const hugeResult = await programs.tools({ freeSpace: async () => null }).execute(hugeOp);
  assert.equal(hugeResult.outcome, "failed", hugeResult.summary);
  assert.match(hugeResult.summary, /^Not started: its program script working\/huge\.py has 67,108,865 bytes, more than the 67,108,864 bytes a copy kept of a run's script may have \(the bound of a registered file\)\. Nothing ran\./);
  assert.ok(!hugeResult.summary.includes(LOCAL_STORAGE_NOTE), "a bound, not a failure of local storage");
  assert.equal(programs.spawnCount, 1, "only the fixture's script started");
  const hugeRecord = await record(root, hugeOp.opId);
  assert.deepEqual([hugeRecord.status, hugeRecord.entrypointSha256, hugeRecord.entrypointCopy], ["not_started", undefined, undefined]);
  assert.equal(await exists(root, executionPaths(hugeOp.opId).source), false);
  await assertExecutionCorrespondence(root);
});

// M12a review (finding 22): the restart scan compared each receipt with a receipt made again from its record, and the text made again
// depends on the task's directory (the absolute paths it leaves out); the record keeps error texts as they were, with the paths of the
// directory the run was made in. So after the task was copied to another directory (a carried or chained run), the receipt of an
// unchanged run was written again, the old directory's task paths turned into "<a path outside the task>".
test("M12a review (finding 22): a receipt names the sha256 of its record's bytes and is written again only when it does not name its record as it is now: after the task is copied to another directory, the restart scan and the reconcile of the run leave the receipt of an unchanged run byte for byte; a record changed since gets its receipt written again", async t => {
  forgetProgramRuntime();
  const root = await taskWithPrograms(t);
  const programs = new FakePrograms();
  programs.script = () => ({ exit: 0, files: { "out.csv": "a\n1\n" } });
  // The output's copy cannot be written; the error text names its absolute path, as the system's do (the record keeps it so).
  let failed = false;
  const tools = programs.tools({ store: { beforeWrite: (relative: string) => {
    if (!failed && relative.endsWith("/outputs/working/out.csv")) { failed = true; throw Object.assign(new Error(`EIO: i/o error, open '${path.join(root, ...relative.split("/"))}'`), { code: "EIO" }); }
  } } });
  const op = operation(root, { entrypoint: "working/main.py" });
  assert.equal((await tools.execute(op)).outcome, "completed");
  assert.ok(failed);
  const paths = executionPaths(op.opId);
  const saved = await record(root, op.opId);
  assert.ok(saved.produced[0].notKept!.includes(root), "the record keeps the error text as it was");
  const receipt = await readText(root, paths.receipt);
  assert.match(receipt, /\| not kept: the copy could not be written \(.*open 'run\/executions\/[^']+\/outputs\/working\/out\.csv'\) \|/);
  const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  const recordBytes = await fs.readFile(path.join(root, ...paths.record.split("/")));
  assert.ok(receipt.includes(` The record's bytes had sha256 ${sha(recordBytes)} when this receipt was written from them.\n`), receipt);
  await assertExecutionCorrespondence(root);
  // The task is copied to another directory; the process restarts.
  const moved = path.join(await tempDirectory(t), "task");
  await fs.cp(root, moved, { recursive: true });
  const receiptAt = path.join(moved, ...paths.receipt.split("/"));
  const copiedAt = (await fs.stat(receiptAt)).mtimeMs;
  forgetProgramRuntime();
  const next = programs.tools();
  await next.settleRecords(moved);
  assert.equal(await readText(moved, paths.receipt), receipt, "the restart scan leaves the receipt of an unchanged run as it is");
  // The reconcile of the run (the engine found its operation running) gives its result from the record; the receipt stays too.
  const again = await next.reconcile({ ...op, taskRoot: moved });
  assert.equal(again?.outcome, "completed");
  assert.equal(await readText(moved, paths.receipt), receipt, "the reconcile leaves it as it is");
  assert.equal((await fs.stat(receiptAt)).mtimeMs, copiedAt, "the receipt was not written again");
  assert.deepEqual(await fs.readFile(path.join(moved, ...paths.record.split("/"))), recordBytes, "the record is unchanged");
  // A record changed since (here outside the application) gets its receipt written again at the next restart, from the record as it is.
  const changed = { ...saved, notes: [...saved.notes, "A note added later."] };
  await new FileRunStore(moved).writeJson(paths.record, changed);
  forgetProgramRuntime();
  await programs.tools().settleRecords(moved);
  const rewritten = await readText(moved, paths.receipt);
  assert.ok(rewritten.includes("A note added later."), rewritten);
  assert.ok(rewritten.includes(` The record's bytes had sha256 ${sha(await fs.readFile(path.join(moved, ...paths.record.split("/"))))} when this receipt was written from them.\n`), rewritten);
});
