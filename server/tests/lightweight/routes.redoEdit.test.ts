// M10a over HTTP (UI-08, UI-09): the Research Contract beside the user goal record in the task view; POST redo of the
// stage just delivered (refused while its reading version compiles, and continued by the runner when Auto is on); POST
// edits saved as new versions (an edited body gets its reading version compiled again); and GETs after a change made
// outside the application report it without writing anything. Model calls go to an injected fetch, PDFs to a fake
// compiler; nothing leaves the process.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { deferred } from "./helpers/scriptedProvider.js";
import { LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { snapshotTask } from "./helpers/taskFixture.js";

const RC = "research_target_contract";
const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const view = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;

async function deliveredTo(h: Harness, stageId: string, boundary: string | null = stageId): Promise<string> {
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  if (boundary) assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: boundary })).status, 200);
  for (let step = 0; step < 30; step++) {
    const current = await view(h, taskId);
    if (current.engine.position.delivered.includes(stageId)) return taskId;
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.idle(taskId);
  }
  assert.fail(`${stageId} was not delivered`);
}

test("UI-08 and UI-09: the Research Contract beside the user goal; redo refused while its PDF compiles, then done; Auto continues the redone stage", async t => {
  const h = await startHarness(t);
  const hold = deferred<void>();
  t.after(() => hold.resolve());
  const taskId = await deliveredTo(h, "idea_confirmation", RC);
  assert.equal((await view(h, taskId)).rcSideBySide, null, "no side-by-side before Research Contract is delivered");
  // The Research Contract's reading version compiles (held) when the stage is delivered.
  h.compiler.hold = hold.promise;
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.runner.idle(taskId);
  let current = await view(h, taskId);
  assert.deepEqual(current.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(current.rcSideBySide.stageId, RC);
  assert.equal(current.rcSideBySide.bodyPath, "stages/08-research_target_contract/body.md");
  assert.equal(current.rcSideBySide.userGoalPath, "run/user-goal.md");
  assert.equal(current.redo.stageId, RC);
  assert.equal(current.redo.available, false);
  assert.match(current.redo.reason, /reading version of Research Contract is (queued|compiling) now/);
  const refused = await h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId: RC });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.rejection.checkId, "operation-input-invalid");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId: RC, reason: "x" })).body.rejection.location, "redo: reason");
  hold.resolve();
  h.compiler.hold = null;
  await h.service.idle(taskId);
  current = await view(h, taskId);
  assert.equal(current.redo.available, true, current.redo.reason);
  assert.equal(current.deliveries.find((item: { stageId: string }) => item.stageId === RC).pdf.status, "available");

  // Auto on at the boundary does nothing; the redo then lets the runner deliver the stage again, and it stops at the boundary again.
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true })).status, 200);
  await h.service.idle(taskId);
  const sent = h.fetch.count;
  const done = await h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId: RC });
  assert.equal(done.status, 200, JSON.stringify(done.body).slice(0, 500));
  assert.equal(done.body.redo.status, "completed");
  await h.service.idle(taskId);
  current = await view(h, taskId);
  assert.equal(h.fetch.count, sent + 1, "Auto delivered the redone stage with one request");
  assert.deepEqual(current.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(current.redo.done.length, 1);
  const earlier = current.redo.done[0];
  assert.match(earlier.bodyPath, /^history\/redo-08-research_target_contract-.*\/stages\/08-research_target_contract\/body\.md$/);
  assert.ok(earlier.pdfPath, "the earlier reading version is kept with the history");
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=${encodeURIComponent(earlier.bodyPath)}`)).status, 200);
  const calls = (await h.call("GET", `${LW}/tasks/${taskId}/calls`)).body as { callId: string; stageId: string; supersededByRedo: string | null }[];
  assert.equal(calls.filter(call => call.supersededByRedo === earlier.redoId).length, 1, "the earlier pass's call is listed and marked");
  assert.equal(calls.filter(call => call.stageId === RC).length, 2, "both calls of the stage stay listed (usage accumulates)");
  const pdf = current.deliveries.find((item: { stageId: string }) => item.stageId === RC).pdf;
  assert.equal(pdf.attempts, 1, "the stage delivered again has its own reading version, not the earlier one");
});

test("UI-09 edits over HTTP: saved as a new version, the edited body is compiled again; every problem refused at once; reads after an outside change write nothing", async t => {
  const h = await startHarness(t);
  const taskId = await deliveredTo(h, "reference_intake", null);
  const body = "stages/01-reference_intake/body.md";
  let current = await view(h, taskId);
  const file = current.edits.find((item: { path: string }) => item.path === body);
  assert.equal(file.changedByUser, false);
  assert.match(file.sha256, /^[0-9a-f]{64}$/);

  const saved = await h.call("POST", `${LW}/tasks/${taskId}/edits`, { path: body, content: "Edited over HTTP.\n", baseSha256: file.sha256 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body).slice(0, 400));
  assert.equal(saved.body.edit.saved, true);
  assert.equal(saved.body.edit.record.editor, "user");
  await h.service.idle(taskId);
  const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.deepEqual(status.attempts.map((attempt: { reason: string }) => attempt.reason), ["delivery", "edit"]);
  assert.ok(h.compiler.inputs.at(-1)!.tex.includes("Edited over HTTP."), "the reading version is compiled from the edited body");
  current = await view(h, taskId);
  assert.equal(current.edits.find((item: { path: string }) => item.path === body).changedByUser, true);

  const refused = await h.call("POST", `${LW}/tasks/${taskId}/edits`, { path: "run/user-goal.md", content: 1, editor: "someone" });
  assert.equal(refused.status, 409);
  assert.match(refused.body.rejection.location, /edit: path; edit: content; edit: editor/);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/edits`, { path: body, content: "x", note: "y" })).body.rejection.location, "edit: note");

  // A change outside the application: reads report it and write nothing.
  await fs.writeFile(path.join(taskRoot(h, taskId), body), "Changed outside.\n");
  const before = await snapshotTask(taskRoot(h, taskId));
  for (let poll = 0; poll < 3; poll++) {
    current = await view(h, taskId);
    await h.call("GET", `${LW}/tasks/${taskId}/files`);
    await h.call("GET", `${LW}/tasks/${taskId}/stages/reference_intake`);
  }
  assert.equal(current.edits.find((item: { path: string }) => item.path === body).unregisteredChange, true);
  const after = await snapshotTask(taskRoot(h, taskId));
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const name of Object.keys(after)) assert.equal(after[name], before[name], `${name} unchanged by reads`);
});

// M10a review, batch 2 (finding idx 7): a redo left pending by a write failure (the stage still listed as delivered, its
// reading version already in history/) had the service's scan after the operation queue a compile of the stage; the job
// found no delivery record, wrote a failed status and so made presentations/NN again, and every later completion (or
// rollback) of the redo met both directories: a storage_io pause at every exit and at every restart.
test("M10a review: a pending redo is completed (or rolled back) by the next operation while the PDF queue runs; the scan after the redo never makes the stage's reading-version directory again (before: storage_io at every exit)", async t => {
  const fail = new Set<string>();
  const beforeWrite = (relative: string) => {
    if (!fail.has(relative)) return;
    fail.delete(relative);
    throw Object.assign(new Error(`injected EIO before ${relative}`), { code: "EIO" });
  };
  const h = await startHarness(t, { engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50, store: { beforeWrite } } });
  const presentations = "presentations/01-reference_intake";
  for (const form of ["completed after the point of no return", "rolled back before it"] as const) {
    const taskId = await deliveredTo(h, "reference_intake");
    const root = taskRoot(h, taskId);
    await h.service.idle(taskId);
    const original = await fs.readFile(path.join(root, presentations, "status.json"), "utf8");
    assert.equal(JSON.parse(original).status, "available");
    // Completed form: rounds.json (step 6) fails. Rolled-back form: the revision entry (step 5) fails, and so does the
    // rollback's move of the reading version back, so the redo stays pending in both.
    if (form === "completed after the point of no return") fail.add("run/rounds.json");
    else { fail.add("run/revision-record.md"); fail.add(presentations); }
    const redo = await h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId: "reference_intake" });
    assert.equal(redo.status, 500, `${form}: ${JSON.stringify(redo.body).slice(0, 300)}`);
    assert.equal(redo.body.redo.status, "pending", form);
    await h.service.idle(taskId);
    assert.equal(await fs.stat(path.join(root, presentations)).then(() => true, () => false), false, `${form}: the scan after the redo makes no ${presentations}`);
    // A retry asked for meanwhile is queued, and its job writes nothing for a stage whose redo is pending.
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/retry`, {})).status, 202);
    await h.service.idle(taskId);
    assert.equal(await fs.stat(path.join(root, presentations)).then(() => true, () => false), false, `${form}: nor does a retry's job`);
    // The next operation (whatever it then does) finishes the pending redo first.
    await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
    await h.service.idle(taskId);
    const intent = JSON.parse(await fs.readFile(path.join(root, "run/redo-intent.json"), "utf8")) as { status: string };
    const current = await view(h, taskId);
    assert.notEqual(current.engine.machine.kind, "technical_pause", `${form}: ${JSON.stringify(current.engine.machine)}`);
    if (form === "completed after the point of no return") {
      assert.equal(intent.status, "completed");
      assert.deepEqual(current.engine.machine, { kind: "waiting_user", reason: "stop_boundary" }, "delivered again at its stop boundary");
      const pdf = current.deliveries.find((item: { stageId: string }) => item.stageId === "reference_intake").pdf;
      assert.deepEqual([pdf.status, pdf.attempts], ["available", 1], "the stage delivered again has its own reading version");
    } else {
      assert.equal(intent.status, "rolled_back");
      assert.equal(await fs.readFile(path.join(root, presentations, "status.json"), "utf8"), original, "the reading version is back as it was");
      assert.equal(await fs.stat(path.join(root, "history")).then(() => true, () => false), false, "no history is left");
    }
  }
});

// M10a review, batch 3 (finding: the refusal of a redo while the stage's reading version compiles is checked once, before
// the redo holds anything, and the PDF queue took neither the lease nor the edit queue; a compile that ended after the
// redo's step 2 wrote presentations/NN again with a PDF of the earlier delivery, which the stage delivered again showed
// as its own and never compiled). The queue now writes on the task's edit queue, which the redo holds throughout, and
// writes its result only while the stage still has the delivery it compiled.
test("M10a review: a reading-version compile racing a redo never writes into the redone stage; the stage delivered again gets its own reading version (before: the earlier delivery's PDF, never compiled again)", async t => {
  const gate = { armed: false, reached: deferred<void>(), release: deferred<void>() };
  const beforeWrite = async (relative: string) => {
    if (!gate.armed || relative !== "run/redo-intent.json") return;
    gate.armed = false;
    gate.reached.resolve();
    await gate.release.promise;
  };
  const h = await startHarness(t, { engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50, store: { beforeWrite } } });
  const hold = deferred<void>();
  t.after(() => { hold.resolve(); gate.release.resolve(); });
  const stageId = "reference_intake";
  const presentations = "presentations/01-reference_intake";
  const exists = (root: string, relative: string) => fs.stat(path.join(root, relative)).then(() => true, () => false);
  const sha = async (root: string, relative: string) => (await import("node:crypto")).createHash("sha256").update(await fs.readFile(path.join(root, relative))).digest("hex");
  /** Waits (bounded) for the fake compiler to receive one more TeX; false when it did not within the time. */
  const compileStarted = async (count: number, tries = 30) => { for (let i = 0; i < tries && h.compiler.inputs.length <= count; i++) await new Promise(resolve => setTimeout(resolve, 10)); return h.compiler.inputs.length > count; };
  const afterRedelivery = async (taskId: string, root: string, form: string, deliver: boolean) => {
    if (deliver) assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.idle(taskId);
    const status = JSON.parse(await fs.readFile(path.join(root, presentations, "status.json"), "utf8")) as { status: string; attempts: { reason: string; inputs: { path: string; sha256: string }[] }[] };
    assert.deepEqual(status.attempts.map(attempt => attempt.reason), ["delivery"], `${form}: the stage delivered again has one attempt, its own (${JSON.stringify(status.attempts.map(attempt => attempt.reason))})`);
    assert.equal(status.status, "available");
    assert.equal(status.attempts[0].inputs[0].sha256, await sha(root, "stages/01-reference_intake/body.md"), `${form}: compiled from the body delivered again`);
    const pdf = (await view(h, taskId)).deliveries.find((item: { stageId: string }) => item.stageId === stageId).pdf;
    assert.deepEqual([pdf.status, pdf.attempts], ["available", 1], form);
  };

  await t.test("A: a regenerate queued while a redo holds the task (the service's refusal was checked before the compile was queued)", async () => {
    const taskId = await deliveredTo(h, stageId);
    const root = taskRoot(h, taskId);
    await h.service.idle(taskId);
    h.compiler.hold = hold.promise;
    gate.armed = true;
    const redoing = h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId });
    await gate.reached.promise;
    const compiled = h.compiler.inputs.length;
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/${stageId}/regenerate`, {})).status, 202);
    await compileStarted(compiled); // before the fix the job compiled at once; now it waits for the redo
    gate.release.resolve();
    const redo = await redoing;
    assert.equal(redo.status, 200, JSON.stringify(redo.body).slice(0, 300));
    assert.equal(redo.body.redo.status, "completed");
    hold.resolve();
    h.compiler.hold = null;
    await h.service.idle(taskId);
    assert.equal(await exists(root, presentations), false, `A: nothing is written for the redone stage (${presentations})`);
    await afterRedelivery(taskId, root, "A", true);
  });

  await t.test("B: a compile that started before the redo ends after the stage was delivered again (the redo made through the engine, as when the service's check passed just before the compile was queued)", async sub => {
    const again = deferred<void>();
    sub.after(() => again.resolve());
    const taskId = await deliveredTo(h, stageId);
    const root = taskRoot(h, taskId);
    await h.service.idle(taskId);
    h.compiler.hold = again.promise;
    const compiled = h.compiler.inputs.length;
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/${stageId}/regenerate`, {})).status, 202);
    assert.ok(await compileStarted(compiled, 1000), "B: the regenerate compiles (held)");
    const engine = await h.service.engines.get(taskId, root);
    assert.equal((await engine.redoStage(stageId, "user")).redo?.status, "completed");
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.runner.idle(taskId);
    assert.ok((await view(h, taskId)).engine.position.delivered.includes(stageId), "B: delivered again while the earlier compile is held");
    again.resolve();
    h.compiler.hold = null;
    await h.service.idle(taskId);
    const kept = (await view(h, taskId)).redo.done.at(-1) as { pdfPath: string | null };
    assert.ok(kept.pdfPath, "B: the earlier reading version is kept with the history");
    await afterRedelivery(taskId, root, "B", false);
  });
});
