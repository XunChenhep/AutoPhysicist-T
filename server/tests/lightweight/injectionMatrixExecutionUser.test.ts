// Crash and write-failure injection matrix of a user's program run (M11a review, chunk 7, finding idx 14; implementation plan
// section 3, standing rule: every persistent write joins the matrix). The execution matrix (injectionMatrixExecution.test.ts)
// covered a model's run in a tool round only; a user's python request (POST tools, service.ts userTool) writes the same
// execution record, output files and program-output registration, then its own user tool record (service/user-tools/<id>
// .output.txt and a line of service/user-tools.jsonl), and +30m/+1h write the run's record (PythonTools.extend). Each write of
// a user's run is failed once ("fail": the same backend goes on, its next run and the task's next request follow) and crashed
// ("crash": that write and every later one fail, the program ends with its backend, and a new backend starts on the same
// app-data, whose startup scan reconciles what the stopped one left). The extension's write is injected the same way. Every
// cell ends with (helpers/executionMatrix.ts checkRun): the program never ran twice and nothing is left running; every
// registration has its bytes; the run's execution record, if it was written, has its end; a completed run's file is
// registered as its program output, and the record says so; the run has at most one user tool record, which agrees with its
// execution record; after a restart a run that has an execution record has exactly one; nothing pauses and no execution
// record says running; M12a part A: the run's copies and receipt are among the writes, and the records, registrations, copies
// and receipts correspond (taskFixture assertExecutionCorrespondence). The second order (each write of the next backend's startup scan failed once after each crash) is in
// the V2 layer (v2/injectionMatrixExecution2.v2.ts). No network, no model call: HTTP binds 127.0.0.1:0.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { armedInjector } from "./helpers/armedInjector.js";
import { backend, checkRun, firstBackend, restartBackend, userRun, userRunWrites, userTask, userWriteLabel, type Backend } from "./helpers/executionMatrix.js";
import { LW } from "./helpers/lightweightHttp.js";
import { waitFor } from "./helpers/scriptedProvider.js";

test("user program run injection matrix (M11a review, chunk 7): every write of a user's python request — its start registration, output files, records of the start and the end, program-output registration and its user tool record — failed and crashed; the next run and request, or the next backend's startup scan, keep its records, files and user tool record consistent", async t => {
  const writes = await userRunWrites(t);
  const labels = writes.map(userWriteLabel);
  for (const point of ["write:run/executions/<run>/record.json", "write:run/executions/<run>/inventory-before.json", "write:run/executions/<run>/stdout.txt", "write:run/executions/<run>/stderr.txt",
    "append:run/files.jsonl", "write:service/user-tools/<run>.output.txt", "append:service/user-tools.jsonl",
    // M12a part A (design R22): the copy of the script, the copy of the run's output and its receipt.
    "write:run/executions/<run>/source/working/main.py", "write:run/executions/<run>/outputs/working/result.csv", "write:run/executions/<run>/receipt.md"])
    assert.ok(labels.includes(point), `the matrix covers ${point}: ${labels.join(", ")}`);
  assert.equal(labels.filter(item => item.endsWith("/record.json")).length, 3, "the record is written at the start registration, once the process runs, and at the end");
  t.diagnostic(`${labels.length} writes of a user's run, each failed and crashed: ${labels.join(", ")}`);
  const failures: string[] = [];
  for (const mode of ["fail", "crash"] as const) {
    for (const [index, point] of labels.entries()) {
      try {
        const { b, inject, taskId, root, answer } = await firstBackend(t, index, mode);
        if (mode === "fail") {
          inject.disarm();
          // The backend goes on: the user's next run, then the task's next request (settleRecords, as before each request).
          const next = await userRun(b, taskId, "working/next.py");
          assert.deepEqual([next.status, next.body.operation?.status], [201, "completed"], JSON.stringify(next.body));
          await b.python.settleRecords(root);
          await checkRun(root, taskId, [b], { restarted: false, answer, entrypoint: "working/main.py", produced: "working/result.csv" });
          await checkRun(root, taskId, [b], { restarted: false, answer: next, entrypoint: "working/next.py", produced: null });
        } else {
          const after = await restartBackend(t, b);
          await after.python.settleRecords(root);
          await checkRun(root, taskId, [b, after], { restarted: true, answer: null, entrypoint: "working/main.py", produced: "working/result.csv" });
          const view = (await after.h.call("GET", `${LW}/tasks/${taskId}`)).body;
          assert.ok(!JSON.stringify(view.serviceErrors ?? []).includes("startup scan"), `the startup scan reported nothing: ${JSON.stringify(view.serviceErrors)}`);
          await after.h.close();
        }
        await b.h.close();
      } catch (error) { failures.push(`${mode} at write ${index} (${point}): ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  assert.deepEqual(failures, []);
});

test("user program run injection matrix (M11a review, chunk 7): the +30m extension's write of a run in flight, failed and crashed — a failed write changes neither the deadline in use nor the record and a later extension is saved; after a crash the next backend's scan ends the run with the deadline its record had", async t => {
  const failures: string[] = [];
  for (const mode of ["fail", "crash"] as const) {
    // The backends of the cell: a program still running when the cell fails is ended, so that its request settles.
    const started: Backend[] = [];
    try {
      forgetProgramRuntime();
      const inject = armedInjector((relative, mutation) => mutation !== "unlock" && /^run\/executions\/user-tool-[0-9a-f-]{36}\/record\.json$/.test(relative));
      const b = await backend(t, undefined, inject.hook);
      started.push(b);
      const { taskId, root } = await userTask(b);
      const flying = userRun(b, taskId, "working/hang.py");
      await waitFor(async () => {
        const runs = (await b.h.call("GET", `${LW}/tasks/${taskId}`)).body.programRuns as { execId: string; deadlineAt: string | null }[];
        if (runs?.length !== 1 || typeof runs[0].deadlineAt !== "string") return false;
        // LIVE is visible before the awaited start-record write; arm only after both baselines agree.
        const record = JSON.parse(await fs.readFile(path.join(root, ...executionPaths(runs[0].execId).record.split("/")), "utf8")) as ExecutionRecord;
        return record.deadlineAt !== null && record.deadlineAt === runs[0].deadlineAt;
      });
      const [live] = (await b.h.call("GET", `${LW}/tasks/${taskId}`)).body.programRuns as { execId: string; deadlineAt: string }[];
      const recordPath = path.join(root, ...executionPaths(live.execId).record.split("/"));
      const onDisk = async () => JSON.parse(await fs.readFile(recordPath, "utf8")) as ExecutionRecord;
      const deadline = (await onDisk()).deadlineAt!;
      assert.equal(live.deadlineAt, deadline);
      inject.arm(0, mode);
      const extended = await b.h.call("POST", `${LW}/tasks/${taskId}/executions/${live.execId}/extend`, { additionalSeconds: 1800 });
      assert.ok(inject.state.fired, "the extension's write was reached");
      assert.equal(extended.status, 500, JSON.stringify(extended.body));
      assert.equal(extended.body.cause, "storage_io");
      assert.deepEqual([(await onDisk()).deadlineAt, (await onDisk()).extensions], [deadline, []], "the record is as it was");
      if (mode === "fail") {
        inject.disarm();
        const [still] = (await b.h.call("GET", `${LW}/tasks/${taskId}`)).body.programRuns as { deadlineAt: string; extensions: unknown[] }[];
        assert.deepEqual([still.deadlineAt, still.extensions], [deadline, []], "the deadline in use is as it was");
        const again = await b.h.call("POST", `${LW}/tasks/${taskId}/executions/${live.execId}/extend`, { additionalSeconds: 1800 });
        assert.equal(again.status, 200, JSON.stringify(again.body));
        assert.equal(Date.parse(again.body.execution.deadlineAt) - Date.parse(deadline), 1_800_000);
        assert.equal((await b.h.call("POST", `${LW}/tasks/${taskId}/cancel`, {})).status, 200);
        const cancelled = await flying;
        assert.equal(cancelled.body.operation.status, "cancelled", cancelled.body.operation.summary);
        const final = await onDisk();
        assert.deepEqual([final.status, final.extensions.length, Date.parse(final.deadlineAt!) - Date.parse(deadline)], ["cancelled", 1, 1_800_000], "the saved extension is in the final record");
        await checkRun(root, taskId, [b], { restarted: false, answer: cancelled, entrypoint: "working/hang.py", produced: null });
        await b.h.close();
      } else {
        const after = await restartBackend(t, b);
        started.push(after);
        await flying.catch(() => undefined);
        const final = await onDisk();
        assert.deepEqual([final.status, final.deadlineAt, final.extensions], ["interrupted", deadline, []], "the run is ended at the scan with the deadline its record had");
        assert.equal((await after.h.call("POST", `${LW}/tasks/${taskId}/executions/${live.execId}/extend`, { additionalSeconds: 1800 })).status, 409, "an ended run is not extended");
        await checkRun(root, taskId, [b, after], { restarted: true, answer: null, entrypoint: "working/hang.py", produced: null });
        await after.h.close();
        await b.h.close();
      }
    } catch (error) { failures.push(`${mode}: ${error instanceof Error ? error.message : String(error)}`); }
    finally { for (const item of started) for (const left of item.programs.running) await item.programs.terminate(left.pid); }
  }
  assert.deepEqual(failures, []);
});
