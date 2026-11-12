// Synthetic/offline interaction regressions. No real provider, Native, TeX or research task.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { readUsage } from "../../src/lightweight/budget.js";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { taskRuntime } from "../../src/lightweight/control.js";
import { REDO_INTENT_PATH, type RedoIntent } from "../../src/lightweight/redo.js";
import { REDO_HISTORY_PATH, type RedoHistoryLine } from "../../src/lightweight/redoHistory.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ControlFile } from "../../src/lightweight/types.js";
import { LW, MODEL, ENV_MODEL, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { deferred, ScriptedProvider, waitFor } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { callIdsOnDisk, exists, newTask, readBytes, readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const FIRST = "reference_intake";
const SECOND = "source_resolution_digest";
const DIR = "stages/01-reference_intake";
const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const view = async (h: Harness, id: string) => (await h.call("GET", `${LW}/tasks/${id}`)).body;
const identity = async (root: string) => {
  const delivery = await readJson<DeliveryRecord>(root, `${DIR}/delivery.json`);
  return { stageId: delivery.stageId, deliveredAt: delivery.deliveredAt };
};

test("explicit chat 1 releases a reached old boundary and runs one stage; ordinary advance still respects it", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(FIRST);
  await engine.advance();
  const savedControl = await readBytes(root, "control.json");
  await engine.advance();
  assert.equal(provider.count, 1);
  assert.deepEqual(await readBytes(root, "control.json"), savedControl, "old advance does not clear the boundary");
  await engine.setAuto(true);
  await engine.continueFromChat();
  assert.equal(provider.count, 2);
  assert.deepEqual((await readState(root)).position.delivered, [FIRST, SECOND]);
  const control = await readJson<ControlFile>(root, "control.json");
  assert.equal(control.auto, false);
  assert.equal(control.stopAfterStageId, null);
});

test("chat 2 preserves all old files and usage, runs tools in the same pass, and consumes verbatim instructions only at delivery", async t => {
  const { root } = await newTask(t, { userGoal: { focusOrExclusions: "Synthetic global scope, not research." } });
  const note = "  Check two toy boundary cases.  \r\nKeep the derivation's uncertainty explicit.\n";
  const provider = new ScriptedProvider((_request, number) => ({ text: number === 2
    ? toolBlock([{ tool: "search", query: "neutral toy fixture" }])
    : structuredAnswer({ body: `Synthetic delivery ${number}.\n`, note: `Synthetic note ${number}.\n`, issues: [`Synthetic issue ${number}.\n`],
      files: [{ name: "toy.txt", content: `Synthetic file ${number}.\n` }] }), finishReason: "stop", usage: { inputTokens: 2, outputTokens: 3 } }));
  const engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
  await engine.advance();
  const expected = await identity(root);
  const oldPaths = ["body.md", "research-note.md", "issues-and-revisions.md", "delivery.json", "files/toy.txt"];
  const old = await Promise.all(oldPaths.map(file => readBytes(root, `${DIR}/${file}`)));
  const pdfPath = "presentations/01-reference_intake/attempt-neutral/reading.pdf";
  await fs.mkdir(path.dirname(path.join(root, pdfPath)), { recursive: true });
  const pdf = Buffer.from("%PDF-1.4\nSYNTHETIC ONLY\n");
  await fs.writeFile(path.join(root, pdfPath), pdf);
  const goal = await readBytes(root, "run/user-goal.md");
  await engine.setAuto(true);
  const done = await engine.redoFromChat(expected, note);
  assert.equal(done.rejection, undefined);
  assert.equal(provider.count, 3, "original delivery plus redo tool request and final delivery");
  const intent = await readJson<RedoIntent>(root, REDO_INTENT_PATH);
  assert.equal(intent.status, "completed");
  for (let index = 0; index < oldPaths.length; index++)
    assert.deepEqual(await readBytes(root, `${intent.historyDirectory}/${DIR}/${oldPaths[index]}`), old[index]);
  assert.deepEqual(await readBytes(root, `${intent.historyDirectory}/${pdfPath}`), pdf);
  assert.deepEqual(await readBytes(root, "run/user-goal.md"), goal, "revision text never enters the global goal");
  assert.equal(intent.revisionNote?.text, note);
  assert.deepEqual(await readBytes(root, intent.revisionNote!.path), Buffer.from(note));
  for (const request of provider.requests.slice(1)) {
    assert.ok(request.requestText.includes(note), "every request in the redo pass includes the unmodified instruction");
    const entries = await readJson<{ entries: { path: string; delivery: string; bytes: number }[] }>(root, `calls/${request.callId}/inputs.json`);
    assert.ok(entries.entries.some(entry => entry.path === intent.revisionNote!.path && entry.delivery === "provided" && entry.bytes === Buffer.byteLength(note)));
  }
  assert.equal((await readState(root)).pendingNotes.some(item => item.kind === "redo_instruction"), false);
  assert.equal((await readJson<ControlFile>(root, "control.json")).auto, false);
  assert.equal((await callIdsOnDisk(root)).length, 3);
  assert.equal((await readJsonLines<RedoHistoryLine>(root, REDO_HISTORY_PATH)).length, 1);
  const usage = await readUsage(new FileRunStore(root));
  assert.equal(usage.calls.sent, 3, "all old and new requests still count");
  await engine.continueFromChat();
  assert.equal(provider.requests.at(-1)!.stageId, SECOND);
  assert.equal(provider.requests.at(-1)!.requestText.includes(note), false, "the next stage does not receive the old instruction as an active instruction");
});

test("overlapping and delayed duplicate 2 submissions cannot archive or send twice", async t => {
  const { root } = await newTask(t);
  const hold = deferred<void>();
  t.after(() => hold.resolve());
  const provider = new ScriptedProvider(async (_request, count) => { if (count === 2) await hold.promise; return { text: `Synthetic ${count}.`, finishReason: "stop" }; });
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const expected = await identity(root);
  const first = engine.redoFromChat(expected, "Check the neutral fixture.");
  await waitFor(() => provider.count === 2);
  const overlapping = await engine.redoFromChat(expected, "Check the neutral fixture.");
  assert.equal(overlapping.rejection?.checkId, "duplicate-advance");
  hold.resolve();
  assert.equal((await first).rejection, undefined);
  const delayed = await engine.redoFromChat(expected, "Check the neutral fixture.");
  assert.equal(delayed.rejection?.checkId, "operation-input-invalid");
  assert.equal(provider.count, 2);
  assert.equal((await readJsonLines<RedoHistoryLine>(root, REDO_HISTORY_PATH)).length, 1);
});

for (const stopped of ["pause", "stop"] as const) test(`chat 2 refuses an existing user ${stopped} before archiving anything`, async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const expected = await identity(root);
  await engine[stopped]();
  const body = await readBytes(root, `${DIR}/body.md`);
  const refused = await engine.redoFromChat(expected, "Neutral revision.");
  assert.equal(refused.rejection?.location, "chat redo: control");
  assert.deepEqual(await readBytes(root, `${DIR}/body.md`), body);
  assert.equal(await exists(root, REDO_INTENT_PATH), false);
  assert.equal(provider.count, 1);
});

test("2 never steps back over the next stage's sent or unknown call", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const firstEngine = await LightweightEngine.open(root, { provider });
  await firstEngine.advance();
  const expected = await identity(root);
  const manual = await restart(root);
  await manual.advance();
  assert.equal((await readState(root)).openCall?.stageId, SECOND);
  assert.equal((await manual.redoFromChat(expected)).rejection?.checkId, "operation-input-invalid");
  const state = await readState(root);
  state.machine = { kind: "technical_pause", cause: "call_outcome_unknown", detail: "Synthetic unknown outcome", saved: ["run/state.json"], exits: ["retry_after_check", "continue_with_limitation_new_call", "import_manual_answer"] };
  await new FileRunStore(root).writeState(state);
  assert.equal((await manual.redoFromChat(expected)).rejection?.checkId, "operation-input-invalid");
  assert.equal(await exists(root, REDO_INTENT_PATH), false);
  assert.equal((await callIdsOnDisk(root)).length, 2);
});

test("missing/stale/future redo identities and invalid instructions refuse without history or usage changes", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const expected = await identity(root);
  for (const value of [null, {}, { ...expected, stageId: SECOND }, { ...expected, deliveredAt: "stale" }])
    assert.equal((await engine.redoFromChat(value)).rejection?.checkId, "operation-input-invalid");
  for (const note of [" ", 123, "x".repeat(100_001)])
    assert.equal((await engine.redoFromChat(expected, note)).rejection?.checkId, "operation-input-invalid");
  assert.equal(await exists(root, REDO_INTENT_PATH), false);
  assert.equal(provider.count, 1);
  assert.equal((await callIdsOnDisk(root)).length, 1);
});

test("a redo transaction interrupted after its revision entry keeps its scoped note and Auto off, without sending", async t => {
  const { root } = await newTask(t);
  let fail = false;
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider, hooks: { beforeRedoStep: step => { if (fail && step === 6) { fail = false; throw new Error("Synthetic redo interruption"); } } } });
  await engine.advance();
  await engine.setAuto(true);
  fail = true;
  const interrupted = await engine.redoFromChat(await identity(root), "  Keep the scoped note.  \n");
  assert.equal((interrupted as { redo?: { status: string } }).redo?.status, "pending");
  assert.equal(provider.count, 1);
  assert.equal((await readJson<ControlFile>(root, "control.json")).auto, false);
  const reopened = await restart(root, { provider });
  assert.equal(provider.count, 1, "restart recovery does not make a model call");
  await reopened.continueFromChat();
  assert.equal(provider.count, 2);
  assert.ok(provider.requests[1].requestText.includes("  Keep the scoped note.  \n"));
});

test("HTTP 2 requires the visible delivery identity and then performs one archive-and-rerun action", async t => {
  const h = await startHarness(t);
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: MODEL.id })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "1" });
  await h.service.idle(id);
  const current = await view(h, id);
  const expectedDelivery = { stageId: current.deliveries.at(-1).stageId, deliveredAt: current.deliveries.at(-1).deliveredAt };
  const noBinding = await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "2" });
  assert.equal(noBinding.status, 409);
  assert.match(noBinding.body.rejection.acceptable, /refresh/i);
  assert.equal(h.fetch.count, 1);
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "2 Recheck the synthetic boundary.", expectedDelivery })).status, 202);
  await h.service.idle(id);
  const result = await view(h, id);
  assert.equal(h.fetch.count, 2);
  assert.deepEqual(result.engine.position.delivered, [FIRST]);
  assert.equal(result.redo.done.length, 1);
  assert.equal(result.engine.control.auto, false);
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "2", expectedDelivery })).status, 409);
  assert.equal(h.fetch.count, 2);
});

test("HTTP 2 refuses a pending PDF without archiving or changing control", async t => {
  const h = await startHarness(t);
  const hold = deferred<void>();
  t.after(() => hold.resolve());
  h.compiler.hold = hold.promise;
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: MODEL.id })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "1" });
  await h.service.runner.idle(id);
  const expectedDelivery = await identity(taskRoot(h, id));
  const control = await readBytes(taskRoot(h, id), "control.json");
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "2", expectedDelivery })).status, 409);
  assert.deepEqual(await readBytes(taskRoot(h, id), "control.json"), control);
  assert.equal(await exists(taskRoot(h, id), REDO_INTENT_PATH), false);
  assert.equal(h.fetch.count, 1);
  hold.resolve();
  h.compiler.hold = null;
  await h.service.idle(id);
});

test("an explicit manual callId imports text beginning with 2 verbatim instead of invoking redo", async t => {
  const h = await startHarness(t);
  const id = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "1" });
  await h.service.idle(id);
  const callId = (await view(h, id)).manualWait.callId as string;
  const text = "2 Neutral manual-answer body, not a redo command.\n";
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/messages`, { callId, content: text })).status, 202);
  await h.service.idle(id);
  assert.equal(await readText(taskRoot(h, id), `${DIR}/body.md`), text);
  assert.equal(await exists(taskRoot(h, id), REDO_INTENT_PATH), false);
});

test("explicit Auto on atomically clears an old boundary with the selected model; old Auto calls keep it", async t => {
  const h = await startHarness(t);
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: MODEL.id })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${id}/run-config`, { requestLimit: 2 });
  await h.call("PUT", `${LW}/tasks/${id}/boundary`, { stopAfterStageId: FIRST });
  await h.call("POST", `${LW}/tasks/${id}/advance`, {});
  await h.service.idle(id);
  await h.call("POST", `${LW}/tasks/${id}/auto-research/resume`, {});
  await h.service.idle(id);
  assert.equal(h.fetch.count, 1);
  assert.equal((await view(h, id)).runConfig.stopAfterStageId, FIRST);
  const hold = deferred<void>();
  t.after(() => hold.resolve());
  h.fetch.script = () => ({ content: "Synthetic second-stage delivery.", wait: hold.promise });
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/auto-research/resume`, { modelId: ENV_MODEL.id, clearBoundary: true })).status, 200);
  await waitFor(() => h.fetch.count === 2);
  assert.equal(h.fetch.bodies[1].body.model, ENV_MODEL.model);
  assert.equal((await view(h, id)).runConfig.stopAfterStageId, null);
  const duplicated = await h.call("POST", `${LW}/tasks/${id}/auto-research/resume`, { modelId: ENV_MODEL.id, clearBoundary: true });
  assert.equal(duplicated.status, 409, "cannot clear or change a running task again");
  hold.resolve();
  await h.service.idle(id);
  assert.equal(h.fetch.count, 2, "budget is still the original total; no duplicate dispatch");
});

test("invalid Auto model/flag and an unknown call leave the boundary/control unchanged", async t => {
  const h = await startHarness(t);
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: MODEL.id })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${id}/boundary`, { stopAfterStageId: FIRST });
  const root = taskRoot(h, id);
  const original = await readBytes(root, "control.json");
  for (const input of [{ clearBoundary: "true" }, { clearBoundary: true, modelId: "unregistered-synthetic-model" }, { clearBoundary: true, modelId: 2 }])
    assert.equal((await h.call("POST", `${LW}/tasks/${id}/auto-research/resume`, input)).status, 409);
  assert.deepEqual(await readBytes(root, "control.json"), original);
  assert.equal(h.fetch.count, 0);
  const engine = await LightweightEngine.open(root);
  await engine.advance();
  const before = await readBytes(root, "control.json");
  assert.equal((await engine.setAuto(true, "user", { clearBoundary: true })).rejection?.checkId, "operation-input-invalid");
  assert.deepEqual(await readBytes(root, "control.json"), before);
});

test("failed atomic Auto control write does not clear the old boundary or dispatch", async t => {
  const { root } = await newTask(t);
  let fail = false;
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: relative => { if (fail && relative === "control.json") { fail = false; throw new Error("Synthetic control write failure"); } } } });
  await engine.setStopBoundary(FIRST);
  await engine.advance();
  const before = await readBytes(root, "control.json");
  fail = true;
  const result = await engine.setAuto(true, "user", { clearBoundary: true });
  assert.equal(result.view.machine.kind, "technical_pause");
  assert.deepEqual(await readBytes(root, "control.json"), before);
  assert.equal(provider.count, 1);
});

for (const control of ["pause", "stop"] as const) test(`explicit Auto on never cancels a new user ${control} arriving after the atomic control write`, async t => {
  const h = await startHarness(t);
  const id = (await h.call("POST", `${LW}/tasks`, { modelId: MODEL.id })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${id}/run-config`, { requestLimit: 3 });
  await h.call("PUT", `${LW}/tasks/${id}/boundary`, { stopAfterStageId: FIRST });
  const setAuto = h.service.setAuto.bind(h.service);
  h.service.setAuto = async (...args) => {
    const answer = await setAuto(...args);
    if (answer.ok) await h.service[control](id);
    return answer;
  };
  let resumes = 0;
  const resume = h.service.resume.bind(h.service);
  h.service.resume = async (...args) => { resumes++; return resume(...args); };
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/auto-research/resume`, { clearBoundary: true })).status, 200);
  await h.service.idle(id);
  assert.equal(resumes, 0, "no legacy second resume may undo the newly arrived control");
  assert.deepEqual((await view(h, id)).engine.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
});

for (const control of ["pause", "stop"] as const) test(`a new ${control} inside the Auto boundary-release lease has priority over the earlier Auto on`, async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(FIRST);
  await engine.advance();
  const store = (engine as unknown as { store: FileRunStore }).store;
  const readState = store.readState.bind(store);
  let inject = true;
  store.readState = async () => {
    const state = await readState();
    if (inject && taskRuntime(root).leased && taskRuntime(root).leaseHolder === "operation") {
      inject = false;
      await engine[control]();
    }
    return state;
  };
  await engine.setAuto(true, "user", { clearBoundary: true });
  assert.equal((await readJson<ControlFile>(root, "control.json")).request, control);
  await engine.advance("auto");
  assert.equal(provider.count, 1);
  assert.deepEqual((await readState()).machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
});

for (const limit of [25, 26]) test(`chat 2 at Final Report preserves completion/history and the real total budget ${limit}`, async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setRequestLimit(limit);
  for (let stage = 0; stage < 25; stage++) await engine.advance();
  assert.equal((await readState(root)).machine.kind, "flow_complete");
  const previous = await readJson<DeliveryRecord>(root, "stages/25-final_report/delivery.json");
  const oldBody = await readBytes(root, "stages/25-final_report/body.md");
  const result = await engine.redoFromChat({ stageId: previous.stageId, deliveredAt: previous.deliveredAt }, "Check this synthetic final handoff.");
  assert.equal(result.rejection, undefined);
  const [history] = await readJsonLines<RedoHistoryLine>(root, REDO_HISTORY_PATH);
  assert.deepEqual(await readBytes(root, `${history.historyDirectory}/stages/25-final_report/body.md`), oldBody);
  assert.equal((await readJson<ControlFile>(root, "control.json")).requestLimit, limit);
  assert.equal(provider.count, limit, "no refund, extra allowance or wraparound to the first stage");
  assert.equal((await readUsage(new FileRunStore(root))).calls.sent, limit);
  if (limit === 26) {
    assert.equal((await readState(root)).machine.kind, "flow_complete");
    assert.equal((await readState(root)).position.delivered.length, 25);
  } else {
    assert.equal((await readState(root)).machine.kind, "technical_pause");
    assert.equal((await readState(root)).position.delivered.length, 24);
    assert.equal((await readState(root)).position.stageId, "final_report");
  }
});
