// Program execution through the service (implementation plan M11a items 1, 4, 5; FP-R07, FP-R08, FP-R09, FP-X01, FP-X06 at the
// HTTP layer): the execution configuration takes the output limit with the time limit (every problem named at once); a user's
// python request runs through program execution (fake processes, helpers/fakePrograms.ts); the execution records are served
// (GET executions, GET executions/:execId); while a run is in flight the task view carries its timer (programRuns) and
// +30m/+1h extend it (POST executions/:execId/extend, saved in its record); Cancel ends its process tree and returns it as user
// cancelled; the reviewer model is saved in the run configuration and shown in the view. M11a review (chunk 4): user runs a
// stopped backend left running are reconciled at the next start.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { armedInjector } from "./helpers/armedInjector.js";
import { FakePrograms, type FakeScript } from "./helpers/fakePrograms.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { waitFor } from "./helpers/scriptedProvider.js";
import { tempDirectory } from "./helpers/taskFixture.js";

test("execution configuration, a user's program run, its records, its timer with +30m/+1h, Cancel, and the reviewer model through the routes", async t => {
  forgetProgramRuntime();
  const programs = new FakePrograms();
  const python = programs.tools();
  const h = await startHarness(t, { tools: new CompositeTools([python]), programs: python });
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working", "main.py"), "print('x')\n");

  // Configuration: the output limit with the time limit; every unusable value named at once, nothing saved.
  const refused = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { timeoutMs: 10, outputBytes: 12 });
  assert.equal(refused.status, 409);
  assert.match(refused.body.rejection.location, /execution-config: timeoutMs/);
  const saved = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { timeoutMs: 600_000, outputBytes: 65_536 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual([saved.body.timeoutMs, saved.body.outputBytes, saved.body.workingDirectory], [600_000, 65_536, "working"]);
  const tooSmall = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { outputBytes: 12 });
  assert.equal(tooSmall.status, 409);
  assert.match(tooSmall.body.rejection.acceptable, /an integer number of bytes from 1024 to 67108864/);

  // A completed run, served as execution records.
  programs.script = () => ({ stdout: "user run\n", files: { "user.csv": "1\n" }, exit: 0 });
  const done = await h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "python", params: { entrypoint: "working/main.py" } });
  assert.equal(done.status, 201);
  assert.equal(done.body.operation.status, "completed", done.body.operation.summary);
  const list = await h.call("GET", `${LW}/tasks/${taskId}/executions`);
  assert.equal(list.body.executions.length, 1);
  const [first] = list.body.executions;
  assert.deepEqual([first.status, first.requestedBy, first.limits.timeoutMs, first.limits.outputBytes], ["completed", "user", 600_000, 65_536]);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/executions/${first.execId}`)).body.execId, first.execId);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/executions/no-such-run`)).status, 404);

  // A run in flight: the view's timer, +30m, then Cancel ends its process tree (user cancelled).
  programs.script = () => ({ stdout: "working\n", exit: "hang" });
  const flying = h.call("POST", `${LW}/tasks/${taskId}/tools`, { tool: "python", params: { entrypoint: "working/main.py" } });
  await waitFor(async () => ((await h.call("GET", `${LW}/tasks/${taskId}`)).body.programRuns ?? []).length === 1);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  const [run] = view.programRuns;
  assert.equal(run.timeoutMs, 600_000);
  const extended = await h.call("POST", `${LW}/tasks/${taskId}/executions/${run.execId}/extend`, { additionalSeconds: 1800 });
  assert.equal(extended.status, 200, JSON.stringify(extended.body));
  assert.equal(Date.parse(extended.body.execution.deadlineAt) - Date.parse(run.deadlineAt), 1_800_000);
  assert.equal(extended.body.view.programRuns[0].extensions.length, 1);
  const badAmount = await h.call("POST", `${LW}/tasks/${taskId}/executions/${run.execId}/extend`, { additionalSeconds: 60 });
  assert.equal(badAmount.status, 409);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/cancel`, {})).status, 200);
  const cancelled = await flying;
  assert.equal(cancelled.body.operation.status, "cancelled", cancelled.body.operation.summary);
  assert.match(cancelled.body.operation.summary, /The user stopped the run while the program was running \(user cancelled\)/);
  assert.deepEqual(programs.running, [], "nothing is left running");
  assert.deepEqual((await h.call("GET", `${LW}/tasks/${taskId}`)).body.programRuns, []);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/executions/${run.execId}/extend`, { additionalSeconds: 1800 })).status, 409, "an ended run is not extended");

  // The reviewer model: saved in the run configuration, shown in the view; null returns to the author model.
  const reviewer = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { reviewerModelId: "reviewer-model" });
  assert.equal(reviewer.status, 200, JSON.stringify(reviewer.body));
  assert.equal(reviewer.body.runConfig.reviewerModelId, "reviewer-model");
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { reviewerModelId: null })).body.runConfig.reviewerModelId, null);
  assert.equal(h.fetch.count, 0, "no model call");
});

// M11a review, chunk 4 (findings idx 11 and 24): a user's program run keeps no operation record of the engine, so before the
// fix nothing reconciled it after a restart: its execution record said running for ever, GET executions and the records
// summary reported it running, the files it wrote were never registered and service/user-tools.jsonl had no line for it.
// Two tasks, one user run each, are in flight when the backend stops (the disk is copied at that moment and a new service
// starts on the copy, as a new process). Task A's program still runs under its recorded process id (named by its command
// line); task B's program wrote exit.json while the backend was down. The startup scan reconciles both: A is ended and
// returned as interrupted with its output and files, B is registered as completed; each file is registered as program
// output of its run; each run gets its user tool record once. The first user tool record written at the scan fails (an
// injected write failure): the scan reports it and the next start writes it, from the reconciled record, and no record twice.
test("M11a review (chunk 4): user program runs left running by a stopped backend are reconciled at the next start — a live program named by its command line is ended (interrupted, output and files kept), one that wrote exit.json while the backend was down is registered as completed; files registered as their program output; the user tool record written once (a failed write is written at the following start); GET executions and the records summary no longer say running", async t => {
  forgetProgramRuntime();
  const programs = new FakePrograms();
  const python = programs.tools();
  const h = await startHarness(t, { tools: new CompositeTools([python]), programs: python });
  programs.script = (name): FakeScript => (name === "fit.py" ? { stdout: "iteration 1\n", files: { "fit.csv": "a,b\n1,2\n" }, exit: "hang" } : { stdout: "partial sum\n", files: { "sum.txt": "3\n" }, exit: "hang" });
  const tasks: { taskId: string; entrypoint: string; produced: string }[] = [];
  for (const [entrypoint, produced] of [["working/fit.py", "working/fit.csv"], ["working/sum.py", "working/sum.txt"]]) {
    const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
    const root = path.join(h.appData, "lightweight", "tasks", taskId);
    await fs.mkdir(path.join(root, "working"), { recursive: true });
    await fs.writeFile(path.join(root, ...entrypoint.split("/")), "print('x')\n");
    tasks.push({ taskId, entrypoint, produced });
  }
  const flying = tasks.map(task => h.call("POST", `${LW}/tasks/${task.taskId}/tools`, { tool: "python", params: { entrypoint: task.entrypoint } }));
  await waitFor(async () => {
    for (const task of tasks) {
      const listed = (await h.call("GET", `${LW}/tasks/${task.taskId}/executions`)).body.executions;
      if (listed.length !== 1 || listed[0].status !== "running") return false;
      if (!await fs.stat(path.join(h.appData, "lightweight", "tasks", task.taskId, ...task.produced.split("/"))).then(() => true, () => false)) return false;
    }
    return true;
  });
  // The disk as the backend stops, copied to the app-data root of the next process.
  const appData = await tempDirectory(t);
  await fs.cp(h.appData, appData, { recursive: true });
  // The first backend's runs end with it (here Cancel ends them, so no fake process is left).
  for (const task of tasks) assert.equal((await h.call("POST", `${LW}/tasks/${task.taskId}/cancel`, {})).status, 200);
  await Promise.all(flying);
  await h.close();
  forgetProgramRuntime();

  const rootOf = (taskId: string) => path.join(appData, "lightweight", "tasks", taskId);
  const recordOf = async (taskId: string) => {
    const [execId] = await fs.readdir(path.join(rootOf(taskId), "run", "executions"));
    return JSON.parse(await fs.readFile(path.join(rootOf(taskId), ...executionPaths(execId).record.split("/")), "utf8")) as ExecutionRecord;
  };
  const [a, b] = [await recordOf(tasks[0].taskId), await recordOf(tasks[1].taskId)];
  assert.deepEqual([a.status, a.requestedBy, b.status, b.requestedBy], ["running", "user", "running", "user"], "the copy is the disk while both ran");
  const programs2 = new FakePrograms();
  programs2.alive.set(a.pid!, `python -I -B -X utf8 -u -c ... ${path.join(rootOf(tasks[0].taskId), ...executionPaths(a.execId).marker.split("/"))} fit.py`);
  await fs.writeFile(path.join(rootOf(tasks[1].taskId), ...executionPaths(b.execId).marker.split("/")), JSON.stringify({ exitCode: 0, how: "returned", job: 1 }));
  const python2 = programs2.tools();
  const inject = armedInjector(relative => relative === "service/user-tools.jsonl");
  inject.arm(0, "fail");
  const h2 = await startHarness(t, { appData, tools: new CompositeTools([python2]), programs: python2, store: { beforeWrite: inject.hook } });
  assert.ok(inject.state.fired, "the first user tool record written at the scan failed");
  assert.deepEqual(programs2.terminatedPids, [a.pid], "the program still running under its process id was ended");
  assert.equal(programs2.spawnCount, 0, "nothing is started again");

  const lines = async (taskId: string) => {
    const text = await fs.readFile(path.join(rootOf(taskId), "service", "user-tools.jsonl"), "utf8").catch(() => "");
    return text.split("\n").filter(Boolean).map(line => JSON.parse(line) as { operationId: string; status: string; summary: string; notes?: string[]; outputPath?: string; files?: string[]; at: string });
  };
  const summaryOf = (taskId: string) => generateRecordsSummary({ root: rootOf(taskId), callId: "call-00000000-0000-4000-8000-00000000c4c4", stageId: "derivation_review", now: "2026-09-29T20:00:00.000Z" });
  const check = async (index: number, expected: { status: string; summary: RegExp }, record: ExecutionRecord) => {
    const { taskId, produced } = tasks[index];
    const listed = (await h2.call("GET", `${LW}/tasks/${taskId}/executions`)).body.executions;
    assert.equal(listed.length, 1);
    assert.equal(listed[0].status, expected.status, `task ${index}: the record has its end`);
    assert.ok(listed[0].reconciledAt && listed[0].endedAt, `task ${index}: reconciled at the start`);
    assert.match(listed[0].summary, expected.summary);
    const registry = await readFileRegistry(new FileRunStore(rootOf(taskId)));
    const file = registry.find(item => item.path === produced && item.status === "in_use");
    assert.ok(file, `task ${index}: ${produced} is registered`);
    assert.deepEqual([file!.origin, file!.requestedBy, file!.execution?.recordPath], ["program_output", "user", executionPaths(record.execId).record]);
    assert.ok(listed[0].produced.some((item: { path: string; registered: boolean }) => item.path === produced && item.registered), `task ${index}: the record lists ${produced} as registered`);
    const summary = await summaryOf(taskId);
    assert.match(summary, new RegExp(`by status: ${expected.status} 1\\)`), `task ${index}: the records summary gives the run's end`);
    assert.doesNotMatch(summary, /by status: [^)]*running/, `task ${index}: the records summary no longer says running`);
  };
  await check(0, { status: "interrupted", summary: /^Execution interrupted: the engine stopped \(a restart or a crash\) while working\/fit\.py was running/ }, a);
  await check(1, { status: "completed", summary: /exited with code 0 \(it ended while the engine was stopped and was registered at the restart\)/ }, b);
  // The user tool records: the one whose write failed is missing now, and the scan said so in the task's view.
  const [firstA, firstB] = [await lines(tasks[0].taskId), await lines(tasks[1].taskId)];
  assert.equal(firstA.length + firstB.length, 1, "one user tool record was written, one failed");
  const failedIndex = firstA.length ? 1 : 0;
  const view = (await h2.call("GET", `${LW}/tasks/${tasks[failedIndex].taskId}`)).body;
  assert.ok(JSON.stringify(view).includes("reconciling the program runs a stopped process left"), "the failure is reported in the task's view");
  await h2.close();

  // The following start writes the missing record from the reconciled record, and writes no record twice.
  forgetProgramRuntime();
  const programs3 = new FakePrograms();
  const python3 = programs3.tools();
  const h3 = await startHarness(t, { appData, tools: new CompositeTools([python3]), programs: python3 });
  const expected = [{ record: a, status: "interrupted", output: /iteration 1/ }, { record: b, status: "completed", output: /partial sum/ }];
  for (const [index, task] of tasks.entries()) {
    const written = await lines(task.taskId);
    assert.equal(written.length, 1, `task ${index}: exactly one user tool record`);
    const [line] = written;
    assert.deepEqual([line.operationId, line.status, line.at], [expected[index].record.execId, expected[index].status, expected[index].record.registeredAt]);
    assert.match(line.notes!.join(" "), /Recorded at the startup scan of .*: the backend stopped while this request was running/);
    assert.match(await fs.readFile(path.join(rootOf(task.taskId), ...line.outputPath!.split("/")), "utf8"), expected[index].output, `task ${index}: the output so far is kept with the record`);
    assert.ok(line.files!.includes(task.produced));
    if (index === failedIndex) assert.match(line.summary, /This run was reconciled with its record at a restart \(.*\); its result is given from that record\./);
  }
  assert.deepEqual([programs3.terminatedPids, programs3.spawnCount], [[], 0], "a run already reconciled is not touched again");
  assert.equal(h3.fetch.count, 0, "no model call");
});
