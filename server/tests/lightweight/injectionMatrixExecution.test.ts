// Crash and write-failure injection matrix of program execution (implementation plan M11a acceptance "注入矩阵扩展：执行记录的
// 启动登记、输出落盘、结果登记"; standing rule: every new persistent write joins the matrix). A stage runs one program in a tool
// round (tools/python.ts over a fake process, helpers/fakePrograms.ts: every record, output file and registration is the
// executor's own) and then delivers. Each write of the run is injected twice, as a failed write and as a crash (that write
// and every later one fail, as if the process had died; the program dies with it): the start registration (the execution
// record written before the process starts, and the inventory of the working directory), the output files on disk (standard
// output and standard error), the record of the start, the result registration (the final record and the program-output
// lines of run/files.jsonl) and the engine's saved operation result (ops/01.output.txt, ops/01.json). The task is reopened
// as after a restart and driven to delivery: the program never runs twice, the round is counted once, a completed run's
// files are registered with their bytes and linked to its record, the operation's result agrees with the record, nothing is
// left running, and the run pauses only for the engine's own writes (storage_io or an unknown call outcome, charter 7.1).
// M12a part A (design R22): the run's new writes join the matrix — the copy of its script (before the start registration: a
// failure means not started), the copy of the bytes it left in its output (a failure is noted, nothing pauses) and its receipt
// (after the final record; one not written is written before the next request or at the restart) — and every cell ends with
// the correspondence of records, registrations, copies, receipt and request entries (taskFixture assertExecutionCorrespondence).
// M11a review, chunk 7: the scenario, the injected first process and the checks are in helpers/executionMatrix.ts (shared with
// the second order in the V2 layer, v2/injectionMatrixExecution2.v2.ts: each write of the recovery after each crash failed once).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { discardTaskRuntime } from "../../src/lightweight/control.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { armedInjector } from "./helpers/armedInjector.js";
import { checkCell, driveToDelivery, EXECUTION_WRITE, executionWrites, firstProcess, programTask } from "./helpers/executionMatrix.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { readJson, restart, restartedStore } from "./helpers/taskFixture.js";

test("execution injection matrix (M11a): the start registration, the output on disk and the result registration of a program run, each failed and crashed; restart and delivery never run the program twice and keep its records, files and result consistent", async t => {
  const labels = await executionWrites(t);
  for (const point of ["write:run/executions/<call>-op-01/record.json", "write:run/executions/<call>-op-01/inventory-before.json", "write:run/executions/<call>-op-01/stdout.txt",
    "write:run/executions/<call>-op-01/stderr.txt", "append:run/files.jsonl", "write:calls/<call>/ops/01.output.txt", "write:calls/<call>/ops/01.json",
    // M12a part A (design R22): the copy of the script, the copy of the run's output and its receipt.
    "write:run/executions/<call>-op-01/source/working/main.py", "write:run/executions/<call>-op-01/outputs/working/result.csv", "write:run/executions/<call>-op-01/receipt.md"])
    assert.ok(labels.includes(point), `the matrix covers ${point}: ${labels.join(", ")}`);
  assert.equal(labels.filter(label => label.endsWith("/record.json")).length, 3, "the record is written at the start registration, once the process runs, and at the end");
  t.diagnostic(`${labels.length} execution writes, each failed and crashed: ${labels.join(", ")}`);
  const failures: string[] = [];
  for (const mode of ["fail", "crash"] as const) {
    for (const [index, label] of labels.entries()) {
      try { await runCell(t, index, mode); }
      catch (error) { failures.push(`${mode} at write ${index} (${label}): ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  assert.deepEqual(failures, []);
});

async function runCell(t: TestContext, index: number, mode: "fail" | "crash"): Promise<void> {
  const { root, provider, programs } = await firstProcess(t, index, mode);
  const engine = await restart(root, { provider, tools: programs.tools({ store: restartedStore() }), store: restartedStore() });
  await driveToDelivery(engine, root);
  await checkCell(root, programs);
}

// M11a review, chunk 4 (findings idx 11 and 24): the startup scan reconciles the runs no engine operation meets (a user's run
// left running by a stopped backend; tools/python.ts reconcileLeftRuns). Its writes join the matrix (standing rule): the run's
// final record and its program-output registration, each failed and crashed; then the next start (a crash: a new process) or,
// for a held registration, the task's next request (settleRecords) completes it. The service's user tool record written at
// the scan is injected in routes.executions.test.ts.
const LEFT_RUN = "user-tool-00000000-0000-4000-8000-0000000000d4";
async function leftUserRun(t: TestContext): Promise<string> {
  forgetProgramRuntime();
  const root = await programTask(t);
  const store = new FileRunStore(root);
  const paths = executionPaths(LEFT_RUN);
  const main = await fs.lstat(path.join(root, "working", "main.py"));
  await store.writeJson(paths.inventory, { schemaVersion: 1, complete: true, entries: [["main.py", main.size, main.mtimeMs, main.ctimeMs]] });
  await store.writeText(paths.stdout, "so far\n");
  await store.writeText(paths.stderr, "");
  await store.writeText("working/user.csv", "1\n");
  const record: ExecutionRecord = {
    schemaVersion: 1, execId: LEFT_RUN, tool: "python", requestedBy: "user", operation: { opId: LEFT_RUN }, entrypoint: "working/main.py", args: [],
    interpreter: { path: process.execPath, source: "detected" }, workingDirectory: "working", command: { flags: [], wrapper: "runpy", wrapperSha256: "x", shell: false },
    environment: { inherited: [], set: [], blanked: [], localDirectories: paths.env }, limits: { timeoutMs: 60_000, requestedTimeoutMs: null, configuredTimeoutMs: 60_000, outputBytes: 1_048_576 },
    status: "running", registeredAt: "2026-09-29T10:00:00.000Z", launchedAt: "2026-09-29T10:00:00.100Z", deadlineAt: "2026-09-29T10:01:00.100Z", extensions: [], pid: 4_188_001, endedAt: null,
    exitCode: null, exitSignal: null, exitMarker: null, stdout: { path: paths.stdout, bytes: null }, stderr: { path: paths.stderr, bytes: null }, inventoryPath: paths.inventory, produced: [], summary: "", notes: [],
  };
  await store.writeJson(paths.record, record);
  return root;
}

test("execution injection matrix (M11a review, chunk 4): the startup scan's reconciliation of a user's run left running — its final record and its program-output registration — each failed and crashed; the next start, or the task's next request, completes it (record ended, file registered to the run, nothing started)", async t => {
  const dry = await leftUserRun(t);
  const probe = armedInjector((relative, mutation) => mutation !== "unlock" && EXECUTION_WRITE(relative));
  probe.arm(Number.MAX_SAFE_INTEGER, "fail");
  const dryRun = await new FakePrograms().tools({ store: { beforeWrite: probe.hook } }).reconcileLeftRuns(dry);
  assert.deepEqual(dryRun.runs.map(run => [run.execId, run.result.outcome]), [[LEFT_RUN, "interrupted"]]);
  const labels = probe.state.writes;
  for (const point of [`write:${executionPaths(LEFT_RUN).record}`, "append:run/files.jsonl"]) assert.ok(labels.includes(point), `the matrix covers ${point}: ${labels.join(", ")}`);
  t.diagnostic(`${labels.length} writes of the scan's reconciliation, each failed and crashed: ${labels.join(", ")}`);
  const failures: string[] = [];
  for (const mode of ["fail", "crash"] as const) {
    for (const [index, label] of labels.entries()) {
      try {
        const root = await leftUserRun(t);
        const inject = armedInjector((relative, mutation) => mutation !== "unlock" && EXECUTION_WRITE(relative));
        inject.arm(index, mode);
        const programs = new FakePrograms();
        await programs.tools({ store: { beforeWrite: inject.hook } }).reconcileLeftRuns(root).catch(() => undefined);
        assert.ok(inject.state.fired, "the injected write was reached");
        inject.disarm();
        if (mode === "crash") { forgetProgramRuntime(); discardTaskRuntime(root); } // a new process
        const tools = programs.tools();
        assert.deepEqual((await tools.reconcileLeftRuns(root)).problems, []);
        await tools.settleRecords(root);
        const record = await readJson<ExecutionRecord>(root, executionPaths(LEFT_RUN).record);
        assert.equal(record.status, "interrupted", "the record has its end");
        const file = (await readFileRegistry(new FileRunStore(root))).find(item => item.path === "working/user.csv" && item.status === "in_use");
        assert.deepEqual([file?.origin, file?.requestedBy, file?.execution?.recordPath], ["program_output", "user", executionPaths(LEFT_RUN).record]);
        assert.ok(record.produced.some(item => item.path === "working/user.csv" && item.registered), "the record lists the file as registered");
        assert.equal(programs.spawnCount, 0, "nothing is started");
      } catch (error) { failures.push(`${mode} at write ${index} (${label}): ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  assert.deepEqual(failures, []);
});
