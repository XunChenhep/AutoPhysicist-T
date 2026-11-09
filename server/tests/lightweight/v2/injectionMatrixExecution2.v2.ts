// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). Second order of the execution
// injection matrices (M11a review, chunk 7, finding idx 14): the first-order cells (injectionMatrixExecution.test.ts for a model's
// run in a tool round, injectionMatrixExecutionUser.test.ts for a user's run through the service) restart without injection, so
// the writes of the recovery itself were never injected. Here, after a crash at each write of the run, each write of the
// recovery fails once — for a model's run the reconcile of the operation found running, the held records and the registration
// before the task's next request (settleRecords); for a user's run the next backend's startup scan (reconcileLeftRuns and the
// user tool record) and the task's next request — and the work is then completed (the same process's next request, or the next
// start): the same checks as the first-order cells hold. In the V2 layer because the cells re-run the whole first process
// (about 14 s and 7 s alone, about 12 s of the quick layer's wall time at concurrency 12); the new write points themselves are
// all in the quick layer's first-order cells. Fake processes (helpers/fakePrograms.ts); no network; HTTP binds 127.0.0.1:0.
// M12a part A (design R22): the run's copy of its script, copy of its output and receipt are among the writes (each crashed, and each
// recovery write after it failed once: 43 and 41 cells instead of 25 and 24), and the shared checks end with the correspondence of
// records, registrations, copies, receipts and request entries (taskFixture assertExecutionCorrespondence).
import assert from "node:assert/strict";
import test from "node:test";
import { armedInjector } from "../helpers/armedInjector.js";
import { checkCell, checkRun, driveToDelivery, EXECUTION_WRITE, executionWrites, firstBackend, firstProcess, restartBackend, USER_WRITE, userRunWrites, userWriteLabel, type Hook } from "../helpers/executionMatrix.js";
import { LW } from "../helpers/lightweightHttp.js";
import { restart, restartedStore } from "../helpers/taskFixture.js";

// A model's run. The first-order cells (injectionMatrixExecution.test.ts) restart without any injection, so the writes of the
// recovery itself were never injected — the reconcile of the operation found running (its final record, its program-output
// registration), the held records written again, and the program output registered before the task's next request
// (settleRecords, with the record rewritten). Second order: after a crash at each execution write, each write of the recovery fails once (the restarted process
// goes on: a storage pause is retried, a held record or registration line is written before the next request), the stage
// delivers, and after the task's next request (settleRecords) everything the first-order cells check holds.
test("execution injection matrix, second order (M11a review, chunk 7): after a crash at each execution write of a model's run, each write of the recovery — the reconcile, the held records, the registration before the next request — fails once; delivery and the task's next request keep its records, files and result consistent", async t => {
  const labels = await executionWrites(t);
  const failures: string[] = [];
  let cells = 0;
  const recoveryWith = async (index: number, hook: Hook) => {
    const { root, provider, programs } = await firstProcess(t, index, "crash");
    const store = { ...restartedStore(), beforeWrite: hook };
    const tools = programs.tools({ store });
    await driveToDelivery(await restart(root, { provider, tools, store }), root);
    return { root, programs, tools };
  };
  for (const [index, point] of labels.entries()) {
    // The execution writes of the recovery after this crash (a dry run whose injector never fires).
    const probe = armedInjector((relative, mutation) => mutation !== "unlock" && EXECUTION_WRITE(relative));
    probe.arm(Number.MAX_SAFE_INTEGER, "fail");
    const dry = await recoveryWith(index, probe.hook);
    await dry.tools.settleRecords(dry.root);
    const recovery = probe.state.writes.map(write => write.replace(/call-[0-9a-f-]{36}/g, "<call>"));
    // A crash before the run's start registration leaves an operation that never ran: the restarted process runs it anew, and
    // those writes, each failed once, are the first-order cells' own.
    if (recovery.some(write => write.endsWith("/inventory-before.json"))) {
      t.diagnostic(`crash at write ${index} (${point}): the recovery runs the program anew (the first-order cells inject those writes)`);
      continue;
    }
    t.diagnostic(`crash at write ${index} (${point}): the recovery writes ${recovery.length ? recovery.join(", ") : "nothing of the run"}`);
    for (const [second, write] of recovery.entries()) {
      cells++;
      try {
        const inject = armedInjector((relative, mutation) => mutation !== "unlock" && EXECUTION_WRITE(relative));
        inject.arm(second, "fail");
        const { root, programs, tools } = await recoveryWith(index, inject.hook);
        assert.ok(inject.state.fired, "the injected write of the recovery was reached");
        inject.disarm();
        await tools.settleRecords(root); // the task's next request
        await checkCell(root, programs);
      } catch (error) { failures.push(`crash at write ${index} (${point}), then the recovery's write ${second} (${write}) failed: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  t.diagnostic(`${cells} second-order cells`);
  assert.deepEqual(failures, []);
});

// A user's run. After a crash at each write of the run (injectionMatrixExecutionUser.test.ts), the next backend's startup scan
// and the task's next request are injected once at each of their writes; a third backend completes the work.
test("user program run injection matrix, second order (M11a review, chunk 7): after a crash at each write of a user's run, each write of the next backend's startup scan and of the task's next request fails once; the backend after it completes the reconciliation (record ended, file registered to the run, exactly one user tool record)", async t => {
  const labels = (await userRunWrites(t)).map(userWriteLabel);
  const failures: string[] = [];
  let cells = 0;
  for (const [index, point] of labels.entries()) {
    // The writes of the recovery after this crash (a dry run whose injector never fires).
    let recovery: string[];
    {
      const { b, root } = await firstBackend(t, index, "crash");
      const probe = armedInjector((relative, mutation) => mutation !== "unlock" && USER_WRITE(relative));
      probe.arm(Number.MAX_SAFE_INTEGER, "fail");
      const after = await restartBackend(t, b, probe.hook);
      await after.python.settleRecords(root);
      recovery = [...probe.state.writes];
      await after.h.close();
    }
    t.diagnostic(`crash at write ${index} (${point}): the recovery writes ${recovery.length ? recovery.map(userWriteLabel).join(", ") : "nothing of the run"}`);
    for (const [second, write] of recovery.entries()) {
      cells++;
      try {
        const { b, taskId, root } = await firstBackend(t, index, "crash");
        const inject = armedInjector((relative, mutation) => mutation !== "unlock" && USER_WRITE(relative));
        inject.arm(second, "fail");
        const after = await restartBackend(t, b, inject.hook);
        await after.python.settleRecords(root);
        assert.ok(inject.state.fired, "the injected write of the recovery was reached");
        inject.disarm();
        // A user tool record the scan could not write is reported in the task's view (the next start writes it); a record or a
        // registration line that could not be written is held and written before the task's next request.
        if (/^(?:append|write):service\/user-tools/.test(write))
          assert.match(JSON.stringify((await after.h.call("GET", `${LW}/tasks/${taskId}`)).body.serviceErrors), /startup scan \(reconciling the program runs a stopped process left\)/);
        // The work that failed is done by the same backend before the task's next request, or at the next start.
        await after.python.settleRecords(root);
        const last = await restartBackend(t, after);
        await last.python.settleRecords(root);
        await checkRun(root, taskId, [b, after, last], { restarted: true, answer: null, entrypoint: "working/main.py", produced: "working/result.csv" });
        assert.deepEqual((await last.h.call("GET", `${LW}/tasks/${taskId}`)).body.serviceErrors, [], "the last start reports nothing");
        await last.h.close();
        await b.h.close();
      } catch (error) { failures.push(`crash at write ${index} (${point}), then the recovery's write ${second} (${userWriteLabel(write)}) failed: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
  t.diagnostic(`${cells} second-order cells`);
  assert.deepEqual(failures, []);
});
