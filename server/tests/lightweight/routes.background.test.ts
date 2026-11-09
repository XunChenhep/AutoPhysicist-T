// M5 background failures of the service layer (charter 7.1: a local exception forms a visible record,
// never only a service log). A failure outside the engine (the engine turns its own failures into
// technical pauses, so these are simulated by a failure that escapes it) is written to the task's
// run/activity.jsonl and shown in its view; a failed Auto step turns Auto off instead of leaving Auto on
// with nothing scheduled; an operation that fails before it starts a stage step is answered 500; each
// step of the startup scan is attempted on its own. The PDF job's failures are in render.pdfQueue.test.ts.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { LightweightEngine } from "../../src/lightweight/engine.js";
import { SERVICE_ERROR_LIMIT, ServiceErrorLog, TASK_ERROR_LIMIT } from "../../src/lightweight/service/errors.js";
import { LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { readJson, readJsonLines, tempDirectory } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const serviceActivity = async (root: string) =>
  (await readJsonLines<{ kind: string; stageId: string | null; detail: string }>(root, "run/activity.jsonl")).filter(entry => entry.kind === "service_error");

/** Makes the task's engine fail an operation with a raw exception, as a failure escaping the engine would. */
async function escapingAdvance(h: Harness, taskId: string, message: string): Promise<LightweightEngine> {
  const engine = await h.service.engines.get(taskId, taskRoot(h, taskId));
  (engine as { advance: LightweightEngine["advance"] }).advance = async () => { throw new Error(message); };
  return engine;
}

test("an Auto step that fails outside the engine turns Auto off and is recorded: the view shows Auto off with the failure, the task's activity has it, nothing stalls with Auto on", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await escapingAdvance(h, taskId, "synthetic failure escaping the engine");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true })).status, 200);
  await h.service.idle();
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(view.runConfig.auto, false, "Auto is off: no page shows Auto on while no step is scheduled");
  assert.equal((await readJson<{ auto: boolean }>(taskRoot(h, taskId), "control.json")).auto, false, "and saved off");
  assert.deepEqual(view.engine.machine, { kind: "waiting_user", reason: "not_started" }, "the run visibly waits for the user");
  assert.equal(view.serviceErrors.length, 1);
  assert.equal(view.serviceErrors[0].label, "auto step");
  assert.equal(view.serviceErrors[0].recorded, true);
  assert.match(view.serviceErrors[0].error, /synthetic failure escaping the engine\. Auto was on and is now off; the run waits for the user\./);
  const activity = await serviceActivity(taskRoot(h, taskId));
  assert.equal(activity.length, 1);
  assert.match(activity[0].detail, /Service auto step failed outside the engine: synthetic failure escaping the engine/);
  assert.equal(h.fetch.count, 0);
  assert.equal(h.service.runner.active(taskId), false);
});

test("an operation that fails in the service before it starts a stage step is answered 500 with its error (never 200 started:false) and recorded", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await escapingAdvance(h, taskId, "synthetic failure before the stage step");
  const answer = await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  assert.equal(answer.status, 500, JSON.stringify(answer.body));
  assert.equal(answer.body.cause, "service_error");
  assert.match(answer.body.error, /before it started a stage step: synthetic failure before the stage step/);
  assert.equal(answer.body.view.task.taskId, taskId);
  await h.service.idle();
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.serviceErrors.map((item: { label: string }) => item.label), ["advance"]);
  assert.match((await serviceActivity(taskRoot(h, taskId)))[0].detail, /Service advance failed outside the engine: synthetic failure before the stage step/);
  assert.equal(h.fetch.count, 0);
});

test("each step of the startup scan is attempted on its own and a failed step is recorded: a deadline record that cannot be closed does not keep the PDFs from resuming; a task that cannot be opened is shown with its failure", async t => {
  const first = await startHarness(t);
  const a = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const b = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  for (const id of [a, b]) await first.call("POST", `${LW}/tasks/${id}/advance`, {});
  await first.service.idle();
  await first.close();
  await first.service.forgetRuntime();
  // Left by a stopped process: an open deadline record and a stage whose PDF status was never written.
  const rootA = taskRoot(first, a), callId = `call-${randomUUID()}`;
  const timer = { schemaVersion: 1, callId, startedAt: "2026-09-25T00:00:00.000Z", deadlineAt: "2026-09-25T00:30:00.000Z", timeoutMs: 1_800_000, extensions: [], endedAt: null, ended: null };
  await fs.mkdir(path.join(rootA, "service/timers"), { recursive: true });
  await fs.writeFile(path.join(rootA, `service/timers/${callId}.json`), `${JSON.stringify(timer)}\n`);
  await fs.rm(path.join(rootA, "presentations/01-reference_intake/status.json"));
  const second = await startHarness(t, {
    appData: first.appData,
    store: { beforeWrite: relative => { if (relative.startsWith("service/timers/")) throw Object.assign(new Error("injected EIO on the deadline record"), { code: "EIO" }); } },
    beforeStart: service => {
      const open = service.engines.get.bind(service.engines);
      service.engines.get = (id, root) => id === b ? Promise.reject(new Error("injected: the task cannot be opened")) : open(id, root);
    },
  });
  await second.service.idle();
  const viewA = (await second.call("GET", `${LW}/tasks/${a}`)).body;
  assert.deepEqual(viewA.serviceErrors.map((item: { label: string }) => item.label), ["startup scan (closing the deadline records of a stopped process)"]);
  assert.match(viewA.serviceErrors[0].error, new RegExp(`service/timers/${callId}\\.json: .*injected EIO on the deadline record`));
  assert.equal(viewA.deliveries[0].pdf.status, "available", "the PDF step ran after the failed timer step");
  assert.equal(second.compiler.inputs.length, 1);
  assert.equal((await serviceActivity(rootA)).length, 1);
  const viewB = (await second.call("GET", `${LW}/tasks/${b}`)).body;
  assert.deepEqual(viewB.serviceErrors.map((item: { label: string; error: string }) => [item.label, item.error]),
    [["startup scan (opening the task and applying a saved delivery)", "injected: the task cannot be opened"]]);
  assert.match((await serviceActivity(taskRoot(first, b)))[0].detail, /Service startup scan \(opening the task and applying a saved delivery\) failed outside the engine: injected: the task cannot be opened/);
  assert.equal(second.fetch.count, 0, "the scan sent nothing");
});

test("a failure no task record can hold goes to the service log; the in-memory record is bounded", async t => {
  const root = await tempDirectory(t);
  const lines: string[] = [];
  const failing = new ServiceErrorLog({ store: { beforeWrite: () => { throw new Error("injected: the activity record cannot be written"); } }, log: line => lines.push(line) });
  const unrecorded = await failing.report({ taskId: "lw-00000000-0000-4000-8000-000000000001", root, stageId: "reference_intake", label: "PDF job", error: new Error("compile job failed") });
  assert.equal(unrecorded.recorded, false);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /service PDF job failed outside the engine \(its activity record could not be written: .*injected: the activity record cannot be written\): compile job failed/);
  const noTask = await failing.report({ taskId: null, root: null, label: "startup", error: "no task" });
  assert.equal(noTask.recorded, false);
  assert.equal(lines.length, 2);
  const log = new ServiceErrorLog({ log: line => lines.push(line) });
  const recorded = await log.report({ taskId: "lw-00000000-0000-4000-8000-000000000002", root, label: "auto step", error: new Error("escaped") });
  assert.equal(recorded.recorded, true);
  assert.equal(lines.length, 2, "a failure the task's record holds is not only in a service log");
  assert.match((await serviceActivity(root))[0].detail, /Service auto step failed outside the engine: escaped/);
  for (let index = 0; index < SERVICE_ERROR_LIMIT + 50; index++) await log.report({ taskId: "lw-00000000-0000-4000-8000-000000000003", root: null, label: "loop", error: String(index) });
  assert.equal(log.all().length, SERVICE_ERROR_LIMIT);
  assert.equal(log.forTask("lw-00000000-0000-4000-8000-000000000003").length, TASK_ERROR_LIMIT);
  assert.equal(log.forTask("lw-00000000-0000-4000-8000-000000000003").at(-1)!.error, String(SERVICE_ERROR_LIMIT + 49), "the newest are kept");
});
