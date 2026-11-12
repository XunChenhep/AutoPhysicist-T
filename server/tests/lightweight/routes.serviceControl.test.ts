// M5 review (service and control semantics) over HTTP: a refused operation changes no setting (a model
// sent with a Continue, a chat continue or Auto on is applied only once that operation holds the task),
// the run configuration is all or nothing with every problem reported in one rejection, the declared
// model limits shared by all tasks lose no change and record where each came from, the legacy
// interface's Auto dispatch keeps its meaning (Auto On turns Auto on, with the model it sends), every
// Auto step checks Auto once it holds the task, concurrent scheduling starts one Auto step, and a
// scheduling call that arrives while the task is marked is checked again (never swallowed).
// Model calls go to an injected fetch; nothing leaves the process.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import type { LightweightEngine } from "../../src/lightweight/engine.js";
import { LightweightRunner, type EngineRegistry } from "../../src/lightweight/service/runner.js";
import type { StoreMutation } from "../../src/lightweight/store.js";
import { deferred } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { readJson, readJsonLines } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const create = async (h: Harness, body: Record<string, unknown> = { modelId: "route-model" }) => (await h.call("POST", `${LW}/tasks`, body)).body.task.taskId as string;
const view = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
const hosts = (h: Harness) => h.fetch.bodies.map(item => [new URL(item.url).host, item.body.model]);
const rejections = async (h: Harness, taskId: string) =>
  (await readJsonLines<{ kind: string; checkId?: string; origin?: string; detail?: string }>(taskRoot(h, taskId), "run/events.jsonl")).filter(event => event.kind === "rejection");
async function callsOf(h: Harness, taskId: string): Promise<string[]> {
  return (await fs.readdir(path.join(taskRoot(h, taskId), "calls")).catch(() => [] as string[])).filter(name => name.startsWith("call-"));
}
async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let wait = 0; !predicate(); wait++) {
    if (wait > 1000) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
const ENGINE_DEFAULTS = { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50 };

test("a Continue, a chat continue or Auto on refused while a stage runs changes no setting; the running stage keeps its model; an accepted Continue applies its model", async t => {
  const tools = new ScriptedTools();
  const hold = deferred<void>();
  t.after(() => hold.resolve()); // registered before the harness: a failed assertion never leaves the stage waiting at teardown
  const h = await startHarness(t, { tools });
  // The first answer asks for a tool, so the stage makes a second call after the refused requests.
  h.fetch.script = (_text, number) => number === 1
    ? { content: toolBlock([{ tool: "list_files", path: "." }]), wait: hold.promise }
    : { content: `# Stage\n\nDelivered by call ${number}.\n` };
  const taskId = await create(h);
  const root = taskRoot(h, taskId);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await until(() => h.fetch.count === 1, "the first call");
  const control = await fs.readFile(path.join(root, "control.json"));

  const refused: [string, Record<string, unknown>][] = [
    ["advance", { modelId: "route-env-model" }],
    ["messages", { content: "continue", chairAiModelId: "route-env-model" }],
    ["workflow/turn", { content: "continue", modelId: "route-env-model" }],
    ["auto", { enabled: true, modelId: "route-env-model" }],
  ];
  for (const [route, body] of refused) {
    const answer = await h.call("POST", `${LW}/tasks/${taskId}/${route}`, body);
    assert.equal(answer.status, 409, `${route}: ${JSON.stringify(answer.body)}`);
    assert.equal(answer.body.rejection.checkId, "duplicate-advance");
    assert.match(answer.body.rejection.message, /not executed/);
    assert.deepEqual(await fs.readFile(path.join(root, "control.json")), control, `${route}: control.json is byte for byte unchanged`);
  }
  const during = await view(h, taskId);
  assert.deepEqual([during.runConfig.modelId, during.runConfig.auto], ["route-model", false]);

  hold.resolve();
  await h.service.idle(taskId);
  assert.equal(tools.count, 1);
  assert.deepEqual(hosts(h), [["provider.invalid", "route-provider-model"], ["provider.invalid", "route-provider-model"]], "both calls of the stage went to the model it started with");
  for (const callId of await callsOf(h, taskId))
    assert.equal((await readJson<{ model: { id: string } }>(root, callPaths(callId).meta)).model.id, "route-model");
  let state = await view(h, taskId);
  assert.deepEqual(state.engine.position.delivered, ["reference_intake"]);
  assert.deepEqual([state.runConfig.modelId, state.runConfig.auto], ["route-model", false]);
  assert.deepEqual((await rejections(h, taskId)).map(event => event.checkId), ["duplicate-advance", "duplicate-advance", "duplicate-advance", "duplicate-advance"]);

  // Accepted: the Continue holds the task, then selects its model for the stage it runs.
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: "continue", chairAiModelId: "route-env-model" })).status, 202);
  await h.service.idle(taskId);
  state = await view(h, taskId);
  assert.equal(state.runConfig.modelId, "route-env-model");
  assert.deepEqual(hosts(h).at(-1), ["provider2.invalid", "route-provider-model-2"]);
  assert.deepEqual(state.engine.position.delivered, ["reference_intake", "source_resolution_digest"]);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: "   " })).body.rejection.checkId, "operation-input-invalid");
});

test("run configuration is all or nothing: every problem in one rejection, nothing saved; a later file that cannot be written is reported as partly saved", async t => {
  let failControl = false, failReviewer = false;
  const failing = (flag: () => boolean, name: string) => ({ beforeWrite: (relative: string, mutation: StoreMutation) => {
    if (mutation === "write" && relative === name && flag()) throw Object.assign(new Error(`injected EIO before ${name}`), { code: "EIO" });
  } });
  const h = await startHarness(t, { engine: { ...ENGINE_DEFAULTS, store: failing(() => failControl, "control.json") }, store: failing(() => failReviewer, "service/run-config.json") });
  const taskId = await create(h, {});
  const root = taskRoot(h, taskId);
  const limitsPath = path.join(h.appData, "lightweight", "model-limits.json");
  const files = async () => ({ control: await fs.readFile(path.join(root, "control.json"), "utf8"), reviewer: await fs.readFile(path.join(root, "service/run-config.json"), "utf8").catch(() => null),
    limits: await fs.readFile(limitsPath, "utf8").catch(() => null) });
  const before = await files();
  assert.equal(JSON.parse(before.control).roundCap, 5);

  // One usable value beside an unusable one: nothing is saved.
  for (const body of [{ roundCap: 7, requestLimit: -1 }, { requestLimit: 4, modelId: "" }, { writingReserveRequests: 2, modelId: "   " }, { roundCap: 9, reviewerModelId: 7 },
    { roundCap: 9, modelLimits: { "route-model": { inputTokens: 0 } } }, { roundCap: 9, unknownKey: true }]) {
    const answer = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, body);
    assert.equal(answer.status, 409, JSON.stringify(body));
    assert.equal(answer.body.rejection.checkId, "operation-input-invalid");
    assert.match(answer.body.rejection.message, /Nothing in the task was changed/);
    assert.deepEqual(await files(), before, `nothing was saved for ${JSON.stringify(body)}`);
  }

  // Every problem of one request in one rejection, one record.
  const recorded = (await rejections(h, taskId)).length;
  const all = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { roundCap: -1, writingReserveRequests: "x", requestLimit: "ten", modelId: "", reviewerModelId: 7,
    modelLimits: { "route-model": { inputTokens: 0 }, "route-env-model": "many", "usable-model": { inputTokens: 1000 } }, unknownKey: 1 });
  assert.equal(all.status, 409);
  const locations = ["run-config: unknownKey", "run configuration: roundCap", "run configuration: writingReserveRequests", "request budget setting: requestLimit",
    "model selection: modelId", "run-config: reviewerModelId", "run-config: modelLimits.route-model", "run-config: modelLimits.route-env-model"];
  assert.deepEqual(all.body.problems.map((problem: { location: string }) => problem.location), locations);
  for (const location of locations) assert.ok(all.body.rejection.location.includes(location), `the rejection names ${location}`);
  assert.equal((await rejections(h, taskId)).length, recorded + 1, "one rejection record for the request");
  assert.deepEqual(await files(), before);

  // Usable values: the control values are one write of control.json.
  failControl = true;
  const notWritten = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { roundCap: 5, requestLimit: 4, modelId: "route-model" });
  failControl = false;
  assert.equal(notWritten.status, 500);
  assert.equal(notWritten.body.cause, "storage_io");
  assert.deepEqual(await files(), before, "a failed write of control.json leaves every value as it was");

  failReviewer = true;
  const partly = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { roundCap: 5, requestLimit: 4, reviewerModelId: "route-env-model", modelLimits: { "route-model": { inputTokens: 5000 } } });
  failReviewer = false;
  assert.equal(partly.status, 500, JSON.stringify(partly.body));
  assert.deepEqual([partly.body.saved, partly.body.notSaved], [["roundCap", "requestLimit"], ["reviewerModelId", "modelLimits"]]);
  assert.match(partly.body.error, /Saved before the failure: roundCap, requestLimit; not saved: reviewerModelId, modelLimits/);
  assert.doesNotMatch(partly.body.error, /Nothing (else )?was changed|nothing it may have written/i, "the answer does not claim that nothing changed");
  const after = await view(h, taskId);
  assert.deepEqual([after.runConfig.roundCap, after.runConfig.requestLimit, after.runConfig.reviewerModelId], [5, 4, null]);
  assert.equal((await files()).limits, null, "the declared limits after the failed file were not written");
});

test("declared model limits are shared: concurrent changes through two tasks are all kept, each recorded with the task it came through", async t => {
  const h = await startHarness(t);
  const a = await create(h, {}), b = await create(h, {});
  const rounds = 8;
  for (let round = 0; round < rounds; round++) {
    const answers = await Promise.all([
      h.call("PUT", `${LW}/tasks/${a}/run-config`, { modelLimits: { [`model-a-${round}`]: { inputTokens: 1000 + round } } }),
      h.call("PUT", `${LW}/tasks/${b}/run-config`, { modelLimits: { [`model-b-${round}`]: { inputTokens: 2000 + round } } }),
    ]);
    assert.deepEqual(answers.map(answer => answer.status), [200, 200]);
  }
  const limits = await readJson<{ models: Record<string, { inputTokens: number }> }>(path.join(h.appData, "lightweight"), "model-limits.json");
  assert.equal(Object.keys(limits.models).length, 2 * rounds, "no change was lost");
  for (let round = 0; round < rounds; round++) {
    assert.deepEqual(limits.models[`model-a-${round}`], { inputTokens: 1000 + round });
    assert.deepEqual(limits.models[`model-b-${round}`], { inputTokens: 2000 + round });
  }
  assert.deepEqual((await h.call("GET", `${LW}/model-limits`)).body, limits);
  const history = await readJsonLines<{ taskId: string; changes: Record<string, unknown> }>(path.join(h.appData, "lightweight"), "model-limits-history.jsonl");
  assert.equal(history.length, 2 * rounds);
  assert.ok(history.every(entry => Object.keys(entry.changes).every(id => id.startsWith(entry.taskId === a ? "model-a-" : "model-b-"))), "each change is recorded with the task it came through");
  for (const [taskId, prefix] of [[a, "model-a-"], [b, "model-b-"]]) {
    const activity = (await readJsonLines<{ kind: string; detail: string }>(taskRoot(h, taskId), "run/activity.jsonl")).filter(entry => entry.kind === "model_limits");
    assert.equal(activity.length, rounds);
    assert.ok(activity.every(entry => entry.detail.includes(prefix) && /shared by all tasks/.test(entry.detail)));
  }
  // null removes a declaration.
  assert.equal((await h.call("PUT", `${LW}/tasks/${a}/run-config`, { modelLimits: { "model-a-0": null } })).status, 200);
  assert.equal((await readJson<{ models: Record<string, unknown> }>(path.join(h.appData, "lightweight"), "model-limits.json")).models["model-a-0"], undefined);
});

test("the legacy interface's Auto dispatch: Auto on applies the model it sends, POST auto-research/resume is Auto On (resuming a paused run), Auto off applies no model", async t => {
  const h = await startHarness(t);
  // POST auto and PATCH auto-research with the ChairAI model on a task that selected none.
  for (const [method, route, body] of [["POST", "auto", { enabled: true, modelId: "route-model" }], ["PATCH", "auto-research", { autoResearchEnabled: true, chairAiModelId: "route-model" }]] as const) {
    const before = h.fetch.count;
    const taskId = await create(h, {});
    await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "reference_intake" });
    const on = await h.call(method, `${LW}/tasks/${taskId}/${route}`, body);
    assert.equal(on.status, 200, JSON.stringify(on.body));
    await h.service.idle(taskId);
    const state = await view(h, taskId);
    assert.deepEqual([state.runConfig.modelId, state.runConfig.auto], ["route-model", true], `${method} ${route}`);
    assert.deepEqual(state.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(h.fetch.count, before + 1, "the step went to the model sent with Auto, not to the manual channel");
  }

  // Auto On from the legacy interface: Auto runs on until the boundary, not a single stage.
  const fresh = await create(h);
  await h.call("PUT", `${LW}/tasks/${fresh}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  const autoOn = await h.call("POST", `${LW}/tasks/${fresh}/auto-research/resume`, {});
  assert.ok([200, 202].includes(autoOn.status), JSON.stringify(autoOn.body));
  await h.service.idle(fresh);
  let state = await view(h, fresh);
  assert.equal(state.runConfig.auto, true);
  assert.deepEqual(state.engine.position.delivered, ["reference_intake", "source_resolution_digest"]);
  assert.deepEqual(state.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });

  // A paused run: Auto On turns Auto on with the model it sends and resumes.
  const paused = await create(h);
  await h.call("PUT", `${LW}/tasks/${paused}/boundary`, { stopAfterStageId: "reference_intake" });
  await h.call("POST", `${LW}/tasks/${paused}/pause`);
  assert.deepEqual((await view(h, paused)).engine.machine, { kind: "waiting_user", reason: "user_paused" });
  const resumed = await h.call("POST", `${LW}/tasks/${paused}/auto-research/resume`, { modelId: "route-env-model" });
  assert.ok([200, 202].includes(resumed.status), JSON.stringify(resumed.body));
  await h.service.idle(paused);
  state = await view(h, paused);
  assert.deepEqual([state.runConfig.modelId, state.runConfig.auto], ["route-env-model", true]);
  assert.deepEqual(state.engine.position.delivered, ["reference_intake"]);
  assert.deepEqual(hosts(h).at(-1), ["provider2.invalid", "route-provider-model-2"]);

  // Auto off selects no model; an unusable model with Auto on is rejected and changes nothing.
  const off = await h.call("POST", `${LW}/tasks/${paused}/auto`, { enabled: false, modelId: "route-model" });
  assert.equal(off.status, 200);
  assert.match(off.body.notice, /not applied/);
  assert.deepEqual([off.body.runConfig.modelId, off.body.runConfig.auto], ["route-env-model", false]);
  const invalid = await h.call("POST", `${LW}/tasks/${paused}/auto`, { enabled: true, modelId: 5 });
  assert.equal(invalid.status, 409);
  assert.equal(invalid.body.rejection.checkId, "operation-input-invalid");
  assert.match(invalid.body.rejection.location, /Auto setting: modelId/);
  assert.deepEqual([(await view(h, paused)).runConfig.modelId, (await view(h, paused)).runConfig.auto], ["route-env-model", false]);
  // As with Continue, no model, an empty one or null keeps the selected model.
  for (const modelId of [null, ""]) {
    const kept = await h.call("POST", `${LW}/tasks/${paused}/auto`, { enabled: true, modelId });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.deepEqual([kept.body.runConfig.modelId, kept.body.runConfig.auto], ["route-env-model", true], JSON.stringify(modelId));
    assert.equal((await h.call("POST", `${LW}/tasks/${paused}/auto`, { enabled: false })).status, 200);
  }
  await h.service.idle(paused);
});

test("every Auto step checks Auto once it holds the task: a step scheduled before Auto was turned off, or asked for while Auto is off, sends nothing", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  const root = taskRoot(h, taskId);
  const engine = await h.service.engines.get(taskId, root); // opened with restart recovery: this check is not the recovery one
  const direct = await engine.advance("auto");
  assert.equal(direct.rejection, undefined);
  assert.deepEqual(direct.view.machine, { kind: "waiting_user", reason: "not_started" });

  await engine.setAuto(true); // engine level: nothing is scheduled yet
  await h.service.runner.scheduleAuto(taskId, root);
  assert.equal(h.service.runner.active(taskId), true, "an Auto step is scheduled");
  // Before the scheduled step runs (it waits for setImmediate), Auto is turned off on disk.
  const control = JSON.parse(readFileSync(path.join(root, "control.json"), "utf8")) as { auto: boolean };
  writeFileSync(path.join(root, "control.json"), `${JSON.stringify({ ...control, auto: false }, null, 2)}\n`);
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 0, "no request was sent");
  assert.deepEqual(await callsOf(h, taskId), [], "no call was prepared");
  assert.deepEqual((await view(h, taskId)).engine.machine, { kind: "waiting_user", reason: "not_started" });
  assert.deepEqual(h.service.runner.errors, []);
  assert.deepEqual(await rejections(h, taskId), []);
});

test("concurrent scheduling starts one Auto step: no duplicate-advance is recorded for Auto, one request is sent", async t => {
  const hold = deferred<void>();
  t.after(() => hold.resolve());
  const h = await startHarness(t);
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: hold.promise } : {}) });
  const taskId = await create(h);
  const root = taskRoot(h, taskId);
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "reference_intake" });
  const engine = await h.service.engines.get(taskId, root);
  await engine.setAuto(true);
  // Two schedulers at once (an operation's end, Auto on, a boundary change).
  await Promise.all([h.service.runner.scheduleAuto(taskId, root), h.service.runner.scheduleAuto(taskId, root)]);
  // The scheduled step has started (setImmediate ran) but may not hold the task yet: a third scheduler.
  await new Promise(resolve => setImmediate(resolve));
  await h.service.runner.scheduleAuto(taskId, root);
  await until(() => h.fetch.count === 1, "the Auto step's call");
  await h.service.runner.scheduleAuto(taskId, root);
  hold.resolve();
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 1);
  assert.deepEqual(await rejections(h, taskId), [], "no Auto step was refused as a duplicate advance");
  assert.deepEqual((await view(h, taskId)).engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
  // Over HTTP: Auto on and a boundary change at the same time, on new tasks.
  for (let round = 0; round < 6; round++) {
    h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n` });
    const id = await create(h);
    await h.call("PUT", `${LW}/tasks/${id}/boundary`, { stopAfterStageId: "source_resolution_digest" });
    const answers = await Promise.all([h.call("POST", `${LW}/tasks/${id}/auto`, { enabled: true }), h.call("PUT", `${LW}/tasks/${id}/boundary`, { stopAfterStageId: "reference_intake" })]);
    assert.deepEqual(answers.map(answer => answer.status), [200, 200]);
    await h.service.idle(id);
    assert.deepEqual(await rejections(h, id), [], `round ${round}`);
  }
});

test("an Auto step that ends without holding the task does not swallow Auto turned on meanwhile: once its mark is removed the next step is scheduled", async t => {
  const h = await startHarness(t);
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n` });
  const taskId = await create(h);
  const root = taskRoot(h, taskId);
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "reference_intake" });
  const engine = await h.service.engines.get(taskId, root);
  await engine.setAuto(true);
  // Auto on arrives over HTTP while the step that found Auto off is ending (its end queues the PDFs of new deliveries).
  const queue = h.service.pdf;
  const enqueue = queue.enqueueDelivered.bind(queue);
  const answers: number[] = [];
  queue.enqueueDelivered = async (deliveredRoot: string) => {
    await enqueue(deliveredRoot);
    if (path.resolve(deliveredRoot) === path.resolve(root) && !answers.length) answers.push((await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true })).status);
  };
  await h.service.runner.scheduleAuto(taskId, root);
  assert.equal(h.service.runner.active(taskId), true, "an Auto step is scheduled");
  // Before the scheduled step runs, Auto is turned off on disk: the step finds Auto off under the lock and ends without holding the task.
  const control = JSON.parse(readFileSync(path.join(root, "control.json"), "utf8")) as { auto: boolean };
  writeFileSync(path.join(root, "control.json"), `${JSON.stringify({ ...control, auto: false }, null, 2)}\n`);
  await h.service.idle(taskId);
  assert.deepEqual(answers, [200], "Auto was turned on while the ended step was still marked");
  assert.equal(h.fetch.count, 1, "the step scheduled after Auto on ran");
  const after = await view(h, taskId);
  assert.equal(after.engine.control.auto, true);
  assert.deepEqual(after.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(h.service.runner.active(taskId), false);
  assert.deepEqual(await rejections(h, taskId), []);
  assert.deepEqual(h.service.runner.errors, []);
});

test("a scheduling call that arrives while another one checks the task is not lost: the check runs again once the first ends", async () => {
  // The runner alone, over an engine stand-in: the first check reads Auto off and waits (its I/O); meanwhile Auto is turned on and scheduled.
  const state = { auto: false, reason: "between_stages" };
  let gate: Promise<void> | null = null;
  const entered = deferred<void>();
  const advances: string[] = [];
  const view = () => ({ control: { auto: state.auto }, busy: false, machine: { kind: "waiting_user", reason: state.reason } });
  const engine = {
    async getState() {
      const read = view();
      if (gate) { const waiting = gate; gate = null; entered.resolve(); await waiting; }
      return read;
    },
    // The step reaches a stop boundary: Auto stays on, and nothing more is scheduled.
    async advance(origin: string) { advances.push(origin); state.reason = "stop_boundary"; return { view: view() }; },
  } as unknown as LightweightEngine;
  const runner = new LightweightRunner({ engines: { get: async () => engine, opened: () => [] } as unknown as EngineRegistry, afterOperation: async () => undefined });
  const held = deferred<void>();
  gate = held.promise;
  const first = runner.scheduleAuto("task-1", "C:/unused-root");
  await entered.promise; // the first check has read the state (Auto off) and waits for its I/O
  state.auto = true;
  await runner.scheduleAuto("task-1", "C:/unused-root");
  held.resolve();
  await first;
  await runner.idle("task-1");
  assert.deepEqual(advances, ["auto"], "one Auto step ran");
  assert.equal(runner.active("task-1"), false);
  assert.deepEqual(runner.errors, []);
});
