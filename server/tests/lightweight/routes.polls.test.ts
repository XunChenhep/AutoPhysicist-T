// M5: every GET is a pure read (implementation plan M5; charter 9.3). Page polls across all read routes
// make no model call, no compile and no write: the task tree and the lightweight data root are byte for
// byte unchanged, and nothing starts. The quick layer polls 100 times in a quiet state; the V2 layer runs
// the plan's 1000 polls (v2/routes.polls.v2.ts), moved there to keep the quick layer within its two
// minutes; both use one route table (quietReadRoutes). Polls in the quiet state and in the states where a
// read could be tempted to act (a call in flight, a PDF compiling or queued, a manual wait, a user pause, a
// technical pause, a restarted process whose startup scan has not run yet, and from M10a a change made
// outside the application and a redo intent pending) are checked against every entry's bytes,
// modification time and file id and every directory, so a rewrite with the same bytes or a directory
// created by a read is seen as well.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { deferred } from "./helpers/scriptedProvider.js";
import { FakeCompiler, LW, quietReadRoutes, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { CRASHED_PID, snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const withoutLocks = (source: string) => !path.basename(source).startsWith(".engine-lock");
async function until(condition: () => boolean, label: string, timeoutMs = 5000): Promise<void> {
  for (const start = Date.now(); !condition();) {
    if (Date.now() - start > timeoutMs) assert.fail(`timed out waiting: ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

/** Every read route of a task the page may poll, with the ids its current state offers. */
async function readRoutes(h: Harness, taskId: string): Promise<string[]> {
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  const routes = [`${LW}/tasks/${taskId}`, `${LW}/tasks/${taskId}/events`, `${LW}/tasks/${taskId}/files`, `${LW}/tasks/${taskId}/pdf`, `${LW}/tasks/${taskId}/authors`,
    `${LW}/tasks/${taskId}/execution-config`, `${LW}/tasks/${taskId}/files/content?path=run%2Fuser-goal.md`, `${LW}/tasks/${taskId}/files/location?path=run%2Fuser-goal.md`,
    `${LW}/tasks/${taskId}/pdf/reference_intake`, `${LW}/tasks/${taskId}/stages/reference_intake`, `${LW}/tasks/${taskId}/calls`, `${LW}/author-defaults`,
    // M6 review: the page polls the run records from the line counts it holds.
    `${LW}/tasks/${taskId}/events?eventsFrom=0&activityFrom=0`, `${LW}/tasks/${taskId}/events?eventsFrom=1&activityFrom=1`];
  if (view.openCall) routes.push(`${LW}/tasks/${taskId}/requests/${view.openCall.callId}`, `${LW}/tasks/${taskId}/requests/${view.openCall.callId}/request.md`);
  const attempt = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status?.attempts?.at(-1);
  if (attempt) routes.push(`${LW}/tasks/${taskId}/pdf/reference_intake/${attempt.attemptId}/tex`);
  return routes;
}

async function poll(h: Harness, routes: string[], count: number): Promise<void> {
  for (let index = 0; index < count; index++) {
    const route = routes[index % routes.length];
    const answer = await h.call("GET", route);
    assert.ok(answer.status === 200 || answer.status === 404, `${route}: ${answer.status} ${answer.raw.toString("utf8").slice(0, 200)}`);
  }
  // Anything a read might have scheduled gets its chance to run before the checks.
  await new Promise(resolve => setTimeout(resolve, 100));
}

test("FP-P04 100 GET polls (quick layer; 1000 in V2) make zero calls and no writes; the task tree sha is unchanged", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model", source: { reference: "Synthetic source reference" } })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
  await h.service.idle();
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake", "source_resolution_digest"]);
  const callId = (await h.call("GET", `${LW}/tasks/${taskId}/stages/reference_intake`)).body.delivery.callIds[0] as string;
  const file = view.files[0].path as string;
  const attempt = view.deliveries[0].pdf.current.attemptId as string;
  const lightweightRoot = path.join(h.appData, "lightweight");
  // M12a part B2: with declared prices and a budget, the view's usage and the call list's costs are computed on every poll, from
  // the records only: nothing is written (the prices file, its history, the call records and the controls stay as they are).
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 50, timeLimitMs: 3_600_000, writingReserveCost: 1,
    modelPrices: { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } } } })).status, 200);
  const usage = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.usage;
  assert.deepEqual([usage.cost.currency, typeof usage.cost.amount, usage.budget.cost.applies, usage.reserve.cost.held], ["USD", "number", true, 1]);
  assert.equal(typeof (await h.call("GET", `${LW}/tasks/${taskId}/calls`)).body[0].cost, "number");
  // M10a review, batch 4 (finding idx 24): every entry's bytes, time and file id and every directory (snapshotTree), as in
  // the run states below; the M10a reads (the linked-run preview and the ZIP export, whole and at a boundary) are polled too.
  const before = await snapshotTree(lightweightRoot);
  const calls = h.fetch.count, compiles = h.compiler.inputs.length;
  const reads = quietReadRoutes(taskId, { callId, file, attempt });
  for (let index = 0; index < 100; index++) {
    const answer = await h.call("GET", reads[index % reads.length]);
    assert.equal(answer.status, 200, reads[index % reads.length]);
  }
  await h.service.idle();
  assert.equal(h.fetch.count, calls, "no model call");
  assert.equal(h.compiler.inputs.length, compiles, "no compile");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(lightweightRoot)), [], "no entry of the lightweight data root was written, replaced or added");
  assert.equal(h.service.runner.active(taskId), false, "nothing started");
});

// M10a review, batch 4 (finding idx 24): the states M10a adds where a read could be tempted to act had no poll of their
// own: a change made outside the application (reads report it; only preparing a request registers it) and a redo whose
// intent is pending (only the next operation or a restart completes or rolls it back: R2, "GET only shows"). Checked
// against every entry's bytes, time and file id and every directory, with the M10a reads (the linked-run preview, the
// ZIP export whole and at a boundary, and both refused at the boundary whose redo is pending).
test("FP-P04 (M10a) GET polls with a change made outside the application and with a redo intent pending write nothing and resolve nothing; the linked-run preview and the ZIP export are pure reads there too", async t => {
  const fail = new Set<string>();
  const beforeWrite = (relative: string) => {
    if (!fail.has(relative)) return;
    fail.delete(relative);
    throw Object.assign(new Error(`injected EIO before ${relative}`), { code: "EIO" });
  };
  const h = await startHarness(t, { engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50, store: { beforeWrite } } });
  const deliveredTo = async (stageId: string) => {
    const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: stageId })).status, 200);
    for (let step = 0; step < 6 && !(await h.call("GET", `${LW}/tasks/${taskId}`)).body.engine.position.delivered.includes(stageId); step++) {
      assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
      await h.service.idle(taskId);
    }
    return taskId;
  };
  const body = "stages/01-reference_intake/body.md";
  const outside = await deliveredTo("reference_intake");
  // A user edit first (run/edits.jsonl holds its records), then a change outside the application.
  assert.equal((await h.call("POST", `${LW}/tasks/${outside}/edits`, { path: body, content: "Edited by the user.\n" })).status, 200);
  await h.service.idle(outside);
  await fs.writeFile(path.join(taskRoot(h, outside), body), "Changed outside the application.\n");
  // The redo of stage 02 fails after its point of no return (rounds.json, step 6): its intent stays pending.
  const redoing = await deliveredTo("source_resolution_digest");
  fail.add("run/rounds.json");
  const redo = await h.call("POST", `${LW}/tasks/${redoing}/redo`, { stageId: "source_resolution_digest" });
  assert.equal(redo.body.redo?.status, "pending", JSON.stringify(redo.body).slice(0, 300));
  await h.service.idle();
  const intentPath = path.join(taskRoot(h, redoing), "run/redo-intent.json");
  assert.equal(JSON.parse(await fs.readFile(intentPath, "utf8")).status, "pending");

  const lightweightRoot = path.join(h.appData, "lightweight");
  const before = await snapshotTree(lightweightRoot);
  const ids = [outside, redoing];
  const counts = { calls: h.fetch.count, compiles: h.compiler.inputs.length, queue: h.service.pdf.size(), engines: h.service.engines.opened().sort(), active: ids.map(id => h.service.runner.active(id)) };
  const expected = new Map<string, number>();
  for (const id of ids) {
    expected.set(`${LW}/tasks/${id}/linked-runs/preview?boundary=reference_intake`, 200);
    expected.set(`${LW}/tasks/${id}/export.zip`, 200);
    expected.set(`${LW}/tasks/${id}/export.zip?boundary=reference_intake`, 200);
  }
  expected.set(`${LW}/tasks/${redoing}/linked-runs/preview?boundary=source_resolution_digest`, 409);
  expected.set(`${LW}/tasks/${redoing}/export.zip?boundary=source_resolution_digest`, 409);
  const routes = [`${LW}/tasks`, `${LW}/status`, ...expected.keys()];
  for (const id of ids) routes.push(...await readRoutes(h, id));
  for (let index = 0; index < 2 * routes.length; index++) {
    const route = routes[index % routes.length];
    const answer = await h.call("GET", route);
    if (expected.has(route)) assert.equal(answer.status, expected.get(route), `${route}: ${answer.raw.toString("utf8").slice(0, 200)}`);
    else assert.ok(answer.status === 200 || answer.status === 404, `${route}: ${answer.status} ${answer.raw.toString("utf8").slice(0, 200)}`);
  }
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(snapshotChanges(before, await snapshotTree(lightweightRoot)), [], "no entry of the lightweight data root was written, replaced or added");
  assert.equal(JSON.parse(await fs.readFile(intentPath, "utf8")).status, "pending", "the redo intent is left for the next operation");
  const outsideView = (await h.call("GET", `${LW}/tasks/${outside}`)).body;
  assert.equal(outsideView.edits.find((item: { path: string }) => item.path === body).unregisteredChange, true, "the change is reported");
  assert.deepEqual({ calls: h.fetch.count, compiles: h.compiler.inputs.length, queue: h.service.pdf.size(), engines: h.service.engines.opened().sort(), active: ids.map(id => h.service.runner.active(id)) },
    counts, "no call, compile, queued job, opened engine or operation");
  // The next operation completes the pending redo (the reads above did not).
  assert.equal((await h.call("POST", `${LW}/tasks/${redoing}/advance`, {})).status, 202);
  await h.service.idle(redoing);
  assert.equal(JSON.parse(await fs.readFile(intentPath, "utf8")).status, "completed");
});

test("FP-P04 GET polls in every run state start nothing and write nothing: a call in flight, a PDF compiling and one queued, a manual wait, a user pause and a technical pause", async t => {
  const compiler = new FakeCompiler();
  const compileHeld = deferred<void>();
  compiler.hold = compileHeld.promise;
  const inFlight = deferred<void>();
  const h = await startHarness(t, { compiler });
  // Call 1 delivers a stage (its PDF compiles until released), call 2 fails with 500 (outcome unknown),
  // call 3 waits (in flight), call 4 delivers a stage whose PDF waits in the queue.
  h.fetch.script = (_text, number) => number === 2 ? { content: "", status: 500, body: "{\"error\":{\"message\":\"upstream failed\"}}" }
    : number === 3 ? { content: "# Late\n", wait: inFlight.promise } : { content: `# Delivery ${number}\n\nBody.\n` };
  const create = async (body: object) => (await h.call("POST", `${LW}/tasks`, body)).body.task.taskId as string;
  try {
    const compiling = await create({ modelId: "route-model" });
    await h.call("POST", `${LW}/tasks/${compiling}/advance`, {});
    await h.service.runner.idle(compiling);
    await until(() => h.compiler.inputs.length === 1, "the first PDF compiles");
    const unknown = await create({ modelId: "route-model" });
    await h.call("POST", `${LW}/tasks/${unknown}/advance`, {});
    await h.service.runner.idle(unknown);
    const flying = await create({ modelId: "route-model" });
    await h.call("POST", `${LW}/tasks/${flying}/advance`, {});
    await until(() => h.fetch.count === 3, "the third call is in flight");
    const queued = await create({ modelId: "route-model" });
    await h.call("POST", `${LW}/tasks/${queued}/advance`, {});
    await h.service.runner.idle(queued);
    const manual = await create({});
    await h.call("POST", `${LW}/tasks/${manual}/advance`, {});
    await h.service.runner.idle(manual);
    const paused = await create({ modelId: "route-model" });
    await h.call("POST", `${LW}/tasks/${paused}/pause`);
    const ids = [compiling, unknown, flying, queued, manual, paused];
    // Everything from here on is a GET: the snapshot is taken before the first one.
    const lightweightRoot = path.join(h.appData, "lightweight");
    const before = await snapshotTree(lightweightRoot);
    const counts = { calls: h.fetch.count, compiles: h.compiler.inputs.length, queue: h.service.pdf.size(), engines: h.service.engines.opened().sort(),
      active: ids.map(id => h.service.runner.active(id)) };
    const machines = Object.fromEntries(await Promise.all(Object.entries({ compiling, unknown, flying, queued, manual, paused })
      .map(async ([name, id]) => [name, (await h.call("GET", `${LW}/tasks/${id}`)).body.engine.machine])));
    assert.deepEqual(machines, {
      compiling: { kind: "waiting_user", reason: "between_stages" }, unknown: machines.unknown, flying: { kind: "executing", activity: "model_call" },
      queued: { kind: "waiting_user", reason: "between_stages" }, manual: { kind: "executing", activity: "awaiting_manual" }, paused: { kind: "waiting_user", reason: "user_paused" },
    });
    assert.deepEqual([machines.unknown.kind, machines.unknown.cause], ["technical_pause", "call_outcome_unknown"]);
    assert.deepEqual(h.service.pdf.size(), { queued: 1, compiling: 1 });
    const routes = [`${LW}/tasks`, `${LW}/tasks?includeArchived=1`, `${LW}/model-limits`, `${LW}/status`];
    for (const id of ids) routes.push(...await readRoutes(h, id));
    await poll(h, routes, 2 * routes.length);
    assert.deepEqual(snapshotChanges(before, await snapshotTree(lightweightRoot)), [], "no entry of the lightweight data root was written, replaced or added");
    assert.deepEqual({ calls: h.fetch.count, compiles: h.compiler.inputs.length, queue: h.service.pdf.size(), engines: h.service.engines.opened().sort(),
      active: ids.map(id => h.service.runner.active(id)) }, counts, "no call, compile, queued job, opened engine or operation");
  } finally {
    inFlight.resolve();
    compileHeld.resolve();
    await h.service.idle();
  }
});

test("FP-P04/FP-P05 GET polls before the startup scan of a restarted process recover nothing, apply nothing, compile nothing and close no deadline record; the scan itself then does all of it", async t => {
  // A stopped process left three tasks: A with Auto on and a call in flight (its deadline record open),
  // B with its PDF compiling, C with a delivery record written before the stage position was updated.
  const compiler = new FakeCompiler();
  const compileHeld = deferred<void>();
  compiler.hold = compileHeld.promise;
  const inFlight = deferred<void>();
  const first = await startHarness(t, { compiler });
  first.fetch.script = (_text, number) => number === 2 ? { content: "# Late\n", wait: inFlight.promise } : { content: "# Reference Intake\n\nBody.\n" };
  let deliveryWritten = false, dead = false;
  const crashing = {
    lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID,
    beforeWrite: (relative: string, mutation: string) => {
      if (dead) throw new Error(`simulated crash: the process is gone (${mutation} ${relative})`);
      if (relative === "stages/01-reference_intake/delivery.json") deliveryWritten = true;
      if (deliveryWritten && relative === "run/state.json" && mutation === "write") { dead = true; throw Object.assign(new Error("injected crash before the position update"), { code: "EIO" }); }
    },
  };
  const crash = await startHarness(t, { engine: { store: crashing, runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 } });
  try {
    const b = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    await first.call("POST", `${LW}/tasks/${b}/advance`, {});
    await first.service.runner.idle(b);
    await until(() => first.compiler.inputs.length === 1, "B's PDF compiles");
    const a = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    await first.call("PUT", `${LW}/tasks/${a}/boundary`, { stopAfterStageId: "reference_intake" });
    await first.call("POST", `${LW}/tasks/${a}/auto`, { enabled: true });
    await until(() => first.fetch.count === 2, "A's Auto step is in flight");
    const c = (await crash.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    await crash.call("POST", `${LW}/tasks/${c}/advance`, {});
    await crash.service.idle();
    assert.ok(dead, "C's process died after writing the delivery record");
    const stopped = await tempDirectory(t);
    for (const [from, id] of [[first, a], [first, b], [crash, c]] as const)
      await fs.cp(taskRoot(from, id), path.join(stopped, "lightweight", "tasks", id), { recursive: true, filter: withoutLocks });

    const h = await startHarness(t, { appData: stopped, skipStart: true });
    const lightweightRoot = path.join(stopped, "lightweight");
    const before = await snapshotTree(lightweightRoot);
    const routes = [`${LW}/tasks`, `${LW}/model-limits`, `${LW}/status`];
    for (const id of [a, b, c]) routes.push(...await readRoutes(h, id));
    await poll(h, routes, 3 * routes.length);
    assert.deepEqual(snapshotChanges(before, await snapshotTree(lightweightRoot)), [], "no entry was written, replaced or added");
    assert.deepEqual([h.fetch.count, h.compiler.inputs.length], [0, 0], "no call, no compile");
    assert.deepEqual(h.service.pdf.size(), { queued: 0, compiling: 0 }, "no PDF queued");
    assert.deepEqual(h.service.engines.opened(), [], "no engine was opened (opening one recovers the task)");
    for (const id of [a, b, c]) assert.equal(h.service.runner.active(id), false);

    // The startup scan does what the polls did not.
    await h.service.start();
    await h.service.idle();
    const viewA = (await h.call("GET", `${LW}/tasks/${a}`)).body;
    assert.equal(viewA.runConfig.auto, false, "Auto is off after the restart");
    assert.deepEqual([viewA.engine.machine.kind, viewA.engine.machine.cause], ["technical_pause", "call_outcome_unknown"]);
    assert.equal(viewA.openCall.timer.ended, "process_stopped");
    const pdfB = (await h.call("GET", `${LW}/tasks/${b}/pdf/reference_intake`)).body.status;
    assert.deepEqual(pdfB.attempts.map((attempt: { reason: string; status: string }) => [attempt.reason, attempt.status]), [["delivery", "interrupted"], ["resume", "available"]]);
    const viewC = (await h.call("GET", `${LW}/tasks/${c}`)).body;
    assert.deepEqual(viewC.engine.position.delivered, ["reference_intake"], "the saved delivery was applied");
    assert.equal(viewC.deliveries[0].pdf.status, "available");
    assert.deepEqual([h.fetch.count, h.compiler.inputs.length], [0, 2]);
  } finally {
    inFlight.resolve();
    compileHeld.resolve();
    await first.service.idle();
  }
});
