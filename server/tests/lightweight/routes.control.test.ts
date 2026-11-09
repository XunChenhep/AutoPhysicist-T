// M5 control routes over HTTP: one advance per task at a time, Continue with Auto off, Auto scheduled by
// the server without page requests, stop and resume, the stop boundary, the run configuration, the
// deadline extension and exits. Model calls go to an injected fetch; nothing leaves the process.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { StorageIoError } from "../../src/lightweight/store.js";
import { deferred } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { readJson, readJsonLines } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const create = async (h: Harness, body: Record<string, unknown> = { modelId: "route-model" }) => (await h.call("POST", `${LW}/tasks`, body)).body.task.taskId as string;
const view = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
async function callsOf(h: Harness, taskId: string): Promise<string[]> {
  return (await fs.readdir(path.join(taskRoot(h, taskId), "calls")).catch(() => [] as string[])).filter(name => name.startsWith("call-"));
}

test("FP-R01 concurrent advance has one winner; the others are rejected as duplicate advances and nothing pauses", async t => {
  const release = deferred<void>();
  t.after(() => release.resolve()); // registered before the harness: a failed assertion never leaves the call waiting at teardown
  const h = await startHarness(t);
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: release.promise } : {}) });
  const taskId = await create(h);
  // Ten Continues at once, five as POST advance and five as the chat command. The service records how many
  // were inside it together, and each waits (at most 2 s) until a second one has arrived before it goes on,
  // so the requests really overlap in the service (not one after another) and the lease decides the winner.
  const advance = h.service.advance.bind(h.service);
  const second = deferred<void>();
  let inside = 0, together = 0;
  h.service.advance = async (...args) => {
    together = Math.max(together, ++inside);
    if (together >= 2) second.resolve();
    try {
      await Promise.race([second.promise, new Promise(resolve => setTimeout(resolve, 2_000))]);
      return await advance(...args);
    } finally { inside--; }
  };
  const answers = await Promise.all(Array.from({ length: 10 }, (_, index) => index % 2
    ? h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: "continue" })
    : h.call("POST", `${LW}/tasks/${taskId}/advance`, {})));
  assert.ok(together >= 2, `the requests overlapped in the service (${together} at once)`);
  assert.deepEqual(answers.map(answer => answer.status).sort(), [202, ...Array(9).fill(409)], answers.map(answer => answer.status).join(" "));
  for (const loser of answers.filter(answer => answer.status === 409)) assert.equal(loser.body.rejection.checkId, "duplicate-advance");
  release.resolve();
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 1, "exactly one request was sent");
  const state = await view(h, taskId);
  assert.deepEqual(state.engine.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.deepEqual(state.engine.position.delivered, ["reference_intake"]);
  const events = await readJsonLines<{ kind: string; checkId?: string; class: string }>(taskRoot(h, taskId), "run/events.jsonl");
  assert.deepEqual(events.filter(event => event.kind === "rejection").map(event => [event.checkId, event.class]), Array(9).fill(["duplicate-advance", "user_action"]));
  assert.ok(!events.some(event => event.kind === "technical_pause"));
});

test("FP-R01 with Auto off one Continue runs several tool rounds and stops between stages, never starting the next stage", async t => {
  const tools = new ScriptedTools();
  const h = await startHarness(t, { tools });
  h.fetch.script = (_text, number) => number <= 2
    ? { content: toolBlock([{ tool: "list_files", path: "." }]) }
    : { content: "# Reference Intake\n\nDelivered after two tool rounds.\n" };
  const taskId = await create(h);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const state = await view(h, taskId);
  assert.deepEqual(state.engine.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.deepEqual(state.engine.position.delivered, ["reference_intake"]);
  assert.equal(state.engine.control.auto, false);
  assert.equal(h.fetch.count, 3, "two tool-round answers and one delivery");
  assert.equal(tools.count, 2);
  const rounds = await readJson<{ byStage: Record<string, { answers: unknown[] }> }>(taskRoot(h, taskId), "run/rounds.json");
  assert.equal(rounds.byStage.reference_intake.answers.length, 2);
  for (const callId of await callsOf(h, taskId)) assert.equal((await readJson<{ stageId: string }>(taskRoot(h, taskId), callPaths(callId).meta)).stageId, "reference_intake", "no call of the next stage");
  // A second Continue runs exactly the next stage.
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  assert.deepEqual((await view(h, taskId)).engine.position.delivered, ["reference_intake", "source_resolution_digest"]);
});

test("FP-R02 Auto advances with no page requests and stops at the stop boundary; clearing the boundary lets Auto continue", async t => {
  const hold = deferred<void>();
  t.after(() => hold.resolve()); // registered before the harness (see above)
  const h = await startHarness(t);
  // The first stage's call is held until the POST auto has been answered: every stage is delivered after the last request.
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: hold.promise } : {}) });
  const taskId = await create(h);
  const root = taskRoot(h, taskId);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_formula_ledger" })).status, 200);
  const auto = await Promise.race([h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true }), new Promise<null>(resolve => setTimeout(resolve, 10_000, null))]);
  assert.ok(auto, "POST auto is answered while the first stage's call is still held (Auto does not run inside the request)");
  assert.equal(auto.status, 200);
  const received = h.requests.length;
  assert.deepEqual((await readJson<{ position: { delivered: string[] } }>(root, "run/state.json")).position.delivered, [], "nothing was delivered before the answer");
  hold.resolve();
  // No request of any kind reaches the server from here on (the app counts every one): the runner advances on its own.
  await h.service.idle(taskId);
  assert.deepEqual(h.requests.slice(received), [], "no request reached the server while Auto delivered the stages");
  const state = await readJson<{ machine: unknown; position: { delivered: string[] } }>(root, "run/state.json");
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.deepEqual(state.position.delivered, ["reference_intake", "source_resolution_digest", "source_formula_ledger"]);
  assert.equal(h.fetch.count, 3);
  assert.equal((await readJson<{ auto: boolean }>(root, "control.json")).auto, true);
  // The boundary holds for Continue as well; changing it lets Auto go on.
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 3, "Continue does not cross the boundary");
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "literature_survey" });
  await h.service.idle(taskId);
  assert.deepEqual((await readJson<{ position: { delivered: string[] } }>(root, "run/state.json")).position.delivered.length, 4);
  assert.equal(h.fetch.count, 4);
});

// A step scheduled before Auto was turned off and run after it: routes.serviceControl.test.ts ("every Auto step checks Auto once it holds the task").
test("FP-R02 Auto turned off while a step runs: no next step is scheduled after it", async t => {
  const h = await startHarness(t);
  const release = deferred<void>();
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: release.promise } : {}) });
  const taskId = await create(h);
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
  // The first stage's call is in flight; Auto is turned off meanwhile.
  for (let wait = 0; h.fetch.count === 0 && wait < 200; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: false });
  release.resolve();
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 1);
  assert.deepEqual((await view(h, taskId)).engine.machine, { kind: "waiting_user", reason: "between_stages" });
});

test("FP-R03 stop closes Auto and waits for the user; resume checks the unconfirmed call before any resend; an exit continues", async t => {
  const h = await startHarness(t);
  const hold = deferred<void>();
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: hold.promise } : {}) });
  const taskId = await create(h);
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
  for (let wait = 0; h.fetch.count === 0 && wait < 200; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const stopped = await h.call("POST", `${LW}/tasks/${taskId}/stop`);
  assert.equal(stopped.status, 200);
  await h.service.idle(taskId);
  let state = await view(h, taskId);
  assert.deepEqual(state.engine.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal(state.engine.control.auto, false, "stop turns Auto off");
  const [callId] = await callsOf(h, taskId);
  assert.equal((await readJson<{ status: string }>(taskRoot(h, taskId), callPaths(callId).meta)).status, "sent_after_stop");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/resume`)).status, 202);
  await h.service.idle(taskId);
  state = await view(h, taskId);
  assert.equal(state.pause.cause, "call_outcome_unknown", "resume checks first, it never resends an unconfirmed call");
  assert.equal(h.fetch.count, 1);
  const exit = await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "retry_after_check" });
  assert.equal(exit.status, 202);
  await h.service.idle(taskId);
  state = await view(h, taskId);
  assert.deepEqual(state.engine.position.delivered, ["reference_intake"]);
  assert.equal(h.fetch.count, 2);
  const wrong = await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "no_such_exit" });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.rejection.checkId, "operation-input-invalid");
  const notOffered = await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "retry" });
  assert.equal(notOffered.status, 409);
  assert.equal(notOffered.body.rejection.checkId, "exit-not-offered");
});

test("FP-R08 a running call's deadline can be extended; without an extension the deadline ends it as an unknown outcome, never resent", async t => {
  const h = await startHarness(t, { callTimeoutMs: 400 });
  const hold = deferred<void>();
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: hold.promise } : {}) });
  const taskId = await create(h);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  for (let wait = 0; h.fetch.count === 0 && wait < 200; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const [callId] = await callsOf(h, taskId);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/extend`, { additionalSeconds: 60 })).body.rejection.checkId, "operation-input-invalid");
  const extended = await h.call("POST", `${LW}/tasks/${taskId}/extend`, { callId, additionalSeconds: 1800 });
  assert.equal(extended.status, 200, JSON.stringify(extended.body));
  assert.equal(extended.body.timer.extensions.length, 1);
  assert.ok(Date.parse(extended.body.timer.deadlineAt) - Date.parse(extended.body.timer.startedAt) >= 1800_000);
  const timer = await readJson<{ extensions: unknown[] }>(taskRoot(h, taskId), `service/timers/${callId}.json`);
  assert.equal(timer.extensions.length, 1, "the extension is recorded for the timer display");
  await new Promise(resolve => setTimeout(resolve, 600));
  hold.resolve();
  await h.service.idle(taskId);
  assert.deepEqual((await view(h, taskId)).engine.position.delivered, ["reference_intake"], "the extended call answered after its original deadline");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/extend`, { callId, additionalSeconds: 3600 })).status, 409, "no call in flight");
  // Without an extension the deadline aborts the call: unknown outcome, not resent.
  const never = deferred<void>();
  h.fetch.script = () => ({ content: "late", wait: never.promise });
  const before = h.fetch.count;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const state = await view(h, taskId);
  assert.equal(state.pause.cause, "call_outcome_unknown");
  assert.match(state.pause.detail, /deadline/);
  assert.equal(h.fetch.count, before + 1);
});

// Post-M8 sweep review (M7-13): since M7-13 a write of a task file is reported failed when, between its rename and the check
// after it, another write of other bytes replaced the file at the path. The timer record of a call is written by the call's
// start and end and by each extension; its writes are now made one after another (handoff.ts writeTimer), so an extension
// that the end of its call overtakes is refused as designed (FP-R08) instead of answering a storage failure (HTTP 500).
test("post-M8 sweep review (M7-13): an extension overtaken by the end of its call is refused, not answered as a storage failure; the call's final timer record waits for the extension's write and its check", async t => {
  const hold = deferred<void>();
  t.after(() => hold.resolve()); // registered before the harness: a failed assertion never leaves the call waiting at teardown
  const h = await startHarness(t);
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: hold.promise } : {}) });
  const taskId = await create(h);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  const pause = () => new Promise(resolve => setTimeout(resolve, 5));
  for (let wait = 0; h.fetch.count === 0 && wait < 400; wait++) await pause();
  const root = taskRoot(h, taskId);
  const [callId] = await callsOf(h, taskId);
  assert.ok(h.service.channel.isRunning(root, callId), "the call is in flight");
  const timerPath = `service/timers/${callId}.json`;
  const eventsBefore = (await readJsonLines(root, "run/events.jsonl")).length;
  const originalRename = fs.rename.bind(fs);
  let overtaken = false, finalRecordBeforeCheck = false;
  const mocked = t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    await originalRename(...args);
    if (overtaken || path.resolve(String(args[1])) !== path.resolve(root, timerPath)) return;
    overtaken = true;
    // The extension's record is in place and its check has not run: the call ends now, and its end writes the final record.
    hold.resolve();
    for (let wait = 0; h.service.channel.isRunning(root, callId) && wait < 2000; wait++) await pause();
    // Before the fix the final record's write ran at once and replaced the extension's file before its check (that check then
    // failed the extension: HTTP 500, storage_io). Now it waits until the extension's write has been checked.
    for (const giveUp = Date.now() + 750; Date.now() < giveUp && !finalRecordBeforeCheck;) {
      finalRecordBeforeCheck = await readJson<{ ended: string | null }>(root, timerPath).then(timer => timer.ended !== null, () => false);
      if (!finalRecordBeforeCheck) await pause();
    }
  });
  const answer = await h.call("POST", `${LW}/tasks/${taskId}/extend`, { callId, additionalSeconds: 1800 });
  mocked.mock.restore();
  await h.service.idle(taskId);
  assert.ok(overtaken, "the call ended between the extension's rename and its check");
  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.equal(finalRecordBeforeCheck, false, "the final record was not written between the extension's rename and its check");
  assert.equal(answer.body.rejection.checkId, "operation-input-invalid");
  assert.match(JSON.stringify(answer.body.rejection), /this call ended while the extension was being saved/);
  const timer = await readJson<{ ended: string | null; extensions: unknown[] }>(root, timerPath);
  assert.deepEqual([timer.ended, timer.extensions], ["answered", []], "the final record stands, without the refused extension");
  const events = await readJsonLines<{ kind: string; checkId?: string }>(root, "run/events.jsonl");
  assert.deepEqual(events.slice(eventsBefore).filter(event => event.kind === "rejection").map(event => event.checkId), ["operation-input-invalid"], "the refusal is recorded as a rejection");
  assert.deepEqual((await view(h, taskId)).engine.position.delivered, ["reference_intake"], "the call's answer was delivered");
});

test("run configuration: round cap, writing reserve, budget, model, reviewer model and declared limits; unusable values are rejected", async t => {
  const h = await startHarness(t);
  const taskId = await create(h, {});
  const saved = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { roundCap: 3, writingReserveRequests: 1, requestLimit: 10, modelId: "route-model",
    reviewerModelId: "route-env-model", modelLimits: { "route-model": { inputTokens: 100000 } } });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  // reviewerModelUnreadable (M11a review, chunk 5): null while service/run-config.json can be read. M12a part B2: the cost and time
  // budgets and their writing reserves, not set (M12a review fix batch 2: nor the currencies of the cost values).
  assert.deepEqual(saved.body.runConfig, { roundCap: 3, requestLimit: 10, writingReserveRequests: 1, modelId: "route-model", reviewerModelId: "route-env-model", reviewerModelUnreadable: null,
    stopAfterStageId: null, auto: false, autoInThisProcess: false, costLimit: null, timeLimitMs: null, writingReserveCost: null, writingReserveTimeMs: null,
    costCurrency: null, writingReserveCostCurrency: null });
  const limits = JSON.parse(await fs.readFile(path.join(h.appData, "lightweight", "model-limits.json"), "utf8"));
  assert.deepEqual(limits, { schemaVersion: 1, models: { "route-model": { inputTokens: 100000 } } });
  assert.deepEqual((await h.call("GET", `${LW}/model-limits`)).body, limits);
  // A request with the declared limits alone is accepted as before (the blind harness's declare-limit; design M12a section 4, risk 9).
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelLimits: { "route-model": { inputTokens: 120000 } } })).status, 200);
  for (const body of [{ roundCap: -1 }, { requestLimit: "ten" }, { modelId: "" }, { reviewerModelId: 7 }, { modelLimits: { x: { inputTokens: 0 } } }, { unknownKey: 1 }, {},
    { costLimit: -1 }, { timeLimitMs: 1.5 }, { writingReserveCost: "half" }, { writingReserveTimeMs: -60000 }, { modelPrices: [] }, { modelPrices: {} }, { modelPrices: { currency: "" } },
    { modelPrices: { models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 1 } } } },
    { modelPrices: { currency: "USD", models: { "route-model": { inputPerMillionTokens: -1, outputPerMillionTokens: 1 } } } },
    { modelPrices: { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1 } } } }]) {
    const answer = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, body);
    assert.equal(answer.status, 409, JSON.stringify(body));
    assert.equal(answer.body.rejection.checkId, "operation-input-invalid");
  }
  assert.deepEqual((await view(h, taskId)).runConfig.roundCap, 3, "a rejected change changes nothing");
  assert.equal(await fs.stat(path.join(h.appData, "lightweight", "model-prices.json")).catch(() => null), null, "no price was declared");
  // null returns to the manual channel: the next request waits for a manual answer.
  await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelId: null });
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const state = await view(h, taskId);
  assert.deepEqual(state.engine.machine, { kind: "executing", activity: "awaiting_manual" });
  assert.equal(state.manualWait.callId, state.engine.openCall.callId);
  assert.equal(h.fetch.count, 0);
});

test("M12a part B2 (decisions D9, D13-D15): the run configuration sets the cost and time budgets, their writing reserves and the declared model prices (shared, with a history and the task's activity); the cost budget is reached at the prices declared now, and exit adjust_budget takes every budget value", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  const lightweightRoot = path.join(h.appData, "lightweight");
  const prices = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 } } };
  const saved = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 12, timeLimitMs: 3_600_000, writingReserveCost: 0.5, writingReserveTimeMs: 600_000, modelPrices: prices });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual([saved.body.runConfig.costLimit, saved.body.runConfig.timeLimitMs, saved.body.runConfig.writingReserveCost, saved.body.runConfig.writingReserveTimeMs], [12, 3_600_000, 0.5, 600_000]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(lightweightRoot, "model-prices.json"), "utf8")), { schemaVersion: 1, ...prices });
  const history = await readJsonLines<{ taskId: string; changes: unknown }>(lightweightRoot, "model-prices-history.jsonl");
  assert.deepEqual(history.map(line => [line.taskId, line.changes]), [[taskId, prices]]);
  const activity = await readJsonLines<{ kind: string; detail: string }>(taskRoot(h, taskId), "run/activity.jsonl");
  assert.ok(activity.some(entry => entry.kind === "model_prices" && entry.detail.includes("route-model")), "the change is in this task's activity");
  // Before any request: nothing used, every budget applies; the writing reserve is all kept before Manuscript Draft.
  const before = (await view(h, taskId)).usage;
  assert.deepEqual([before.cost.currency, before.cost.amount, before.budget.cost.applies, before.budget.cost.remaining, before.reserve.cost.held], ["USD", 0, true, 12, 0.5]);
  // One stage: the provider reports 3 input and 5 output tokens, 3 * 1 + 5 * 2 = 13 USD at the prices declared now: over 12.
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const used = await view(h, taskId);
  assert.deepEqual(used.engine.position.delivered, ["reference_intake"]);
  assert.deepEqual([used.usage.cost.amount, used.usage.budget.cost.reached, used.usage.budget.time.applies], [13, true, true]);
  assert.match(used.usage.text.remainingBudget, /cost: 0 USD of 12 USD remain \(13 USD used, at the prices declared now\)/);
  const [row] = (await h.call("GET", `${LW}/tasks/${taskId}/calls`)).body;
  assert.deepEqual([row.cost, row.currency, typeof row.receivedAt, typeof row.elapsedMs, row.notSent], [13, "USD", "string", "number", false]);
  // The next request is not prepared: the run pauses at the hard budget; adjust_budget takes every budget value, all problems at once.
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const paused = await view(h, taskId);
  assert.equal(paused.pause.cause, "hard_budget");
  assert.match(paused.pause.detail, /cost: 13 USD used of 12 USD at the prices declared now/);
  const refused = await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "adjust_budget", costLimit: -1, timeLimitMs: 0.5 });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.match(JSON.stringify(refused.body.rejection), /costLimit[\s\S]*timeLimitMs/, "both problems are named");
  const values = { requestLimit: 10, costLimit: 100, timeLimitMs: 7_200_000, writingReserveRequests: 1, writingReserveCost: null, writingReserveTimeMs: null };
  const adjusted = await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "adjust_budget", ...values });
  assert.ok(adjusted.status < 300, JSON.stringify(adjusted.body));
  await h.service.idle(taskId);
  const control = await readJson<Record<string, unknown>>(taskRoot(h, taskId), "control.json");
  assert.deepEqual(Object.fromEntries(Object.keys(values).map(key => [key, control[key]])), values);
  const after = await view(h, taskId);
  assert.deepEqual(after.engine.position.delivered, ["reference_intake", "source_resolution_digest"]);
  assert.equal(after.usage.cost.amount, 26, "usage is never reset");
  // A corrected price corrects the cost of every call (decision D14); a change of the currency restates or removes every price.
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: { models: { "route-model": { inputPerMillionTokens: 0, outputPerMillionTokens: 1_000_000 } } } })).status, 200);
  assert.equal((await view(h, taskId)).usage.cost.amount, 10);
  const currency = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: { currency: "EUR" } });
  assert.equal(currency.status, 409);
  assert.match(JSON.stringify(currency.body.rejection), /route-model/, "the price to restate is named");
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: { currency: "EUR", models: { "route-model": null } } })).status, 200);
  const unpriced = (await view(h, taskId)).usage;
  assert.deepEqual([unpriced.cost.amount, unpriced.cost.currency, unpriced.budget.cost.applies], [null, "EUR", false]);
  assert.match(unpriced.cost.reasons.join("; "), /no price is declared for model route-model \(2 API calls\)/);
  // M12a review fix batch 2: the cost budget of 100 was given in USD; it is not read in EUR (and would not be applied for that alone).
  assert.equal(unpriced.budget.cost.reason, "the cost budget was given in USD, and the prices are now declared in EUR; restate the cost budget");
  assert.equal((await readJsonLines(lightweightRoot, "model-prices-history.jsonl")).length, 3, "each change is recorded once");
});

test("M12a part C (review ruling F2): a model-prices.json that cannot be parsed is kept aside, never answered with 'try again': the change writes the declaration anew, and the history and the activity say so", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  const lightweightRoot = path.join(h.appData, "lightweight");
  const unreadable = "{\"currency\": \"USD\", \"models\": {\"route-model\": \n";
  await fs.writeFile(path.join(lightweightRoot, "model-prices.json"), unreadable, "utf8");
  // A price with no currency cannot be read in one: the rejection says the file cannot be parsed (a user input problem, never storage).
  const noCurrency = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: { models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } } } });
  assert.equal(noCurrency.status, 409, JSON.stringify(noCurrency.body));
  assert.equal(noCurrency.body.rejection.checkId, "operation-input-invalid");
  assert.match(JSON.stringify(noCurrency.body.rejection), /model-prices\.json cannot be parsed: it is not JSON/);
  assert.equal(await fs.readFile(path.join(lightweightRoot, "model-prices.json"), "utf8"), unreadable, "nothing was written");
  const prices = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } } };
  const saved = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: prices });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.ok(!/try again/.test(JSON.stringify(saved.body)));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(lightweightRoot, "model-prices.json"), "utf8")), { schemaVersion: 1, ...prices });
  const kept = (await fs.readdir(lightweightRoot)).filter(name => /^model-prices\.unreadable-.+\.json$/.test(name));
  assert.equal(kept.length, 1, "the unreadable bytes are kept beside the file");
  assert.equal(await fs.readFile(path.join(lightweightRoot, kept[0]), "utf8"), unreadable, "byte for byte");
  const [line] = await readJsonLines<{ changes: unknown; unparseable?: { reason: string; keptAs: string } }>(lightweightRoot, "model-prices-history.jsonl");
  assert.deepEqual(line.changes, prices);
  assert.equal(line.unparseable?.keptAs, kept[0]);
  assert.match(line.unparseable?.reason ?? "", /^it is not JSON/);
  const activity = await readJsonLines<{ kind: string; detail: string }>(taskRoot(h, taskId), "run/activity.jsonl");
  const recorded = activity.find(entry => entry.kind === "model_prices");
  assert.ok(recorded?.detail.includes(`so it declared no price; its bytes were kept as ${kept[0]} and the declared prices were written anew from this change only.`), recorded?.detail);
  assert.match(recorded?.detail ?? "", /model-prices\.json could not be parsed \(it is not JSON/);
  assert.equal((await view(h, taskId)).usage.cost.currency, "USD", "the new declaration is the one read");
  // A file whose models value is not an object is kept aside the same way (its prices would otherwise be dropped unseen).
  await fs.writeFile(path.join(lightweightRoot, "model-prices.json"), "{\"currency\": \"USD\", \"models\": 5}", "utf8");
  h.service.tasks.now = () => "2026-10-02T12:00:00.000Z";
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: prices })).status, 200);
  assert.equal(await fs.readFile(path.join(lightweightRoot, "model-prices.unreadable-2026-10-02T12-00-00-000Z.json"), "utf8"), "{\"currency\": \"USD\", \"models\": 5}");
});

test("review ruling G3: a model-prices.json that lists prices but names no currency is kept aside like one that cannot be parsed: its prices are never read in the currency of a later change", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  const lightweightRoot = path.join(h.appData, "lightweight");
  const noCurrency = "{\"schemaVersion\": 1, \"models\": {\"route-model\": {\"inputPerMillionTokens\": 1, \"outputPerMillionTokens\": 2}}}\n";
  await fs.writeFile(path.join(lightweightRoot, "model-prices.json"), noCurrency, "utf8");
  // As read by the budget: no price is declared (the reason is the engine's).
  assert.match((await view(h, taskId)).usage.cost.reasons.join("; ") + JSON.stringify((await view(h, taskId)).usage.cost.priceProblems), /names no currency/);
  // A price with no currency: refused, the file cannot be parsed as a declaration, so no currency is declared now; nothing is written.
  const refused = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: { models: { "other-model": { inputPerMillionTokens: 3, outputPerMillionTokens: 4 } } } });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.rejection.checkId, "operation-input-invalid");
  assert.match(JSON.stringify(refused.body.rejection), /model-prices\.json cannot be parsed: it lists prices but names no currency; so no currency is declared now/);
  assert.equal(await fs.readFile(path.join(lightweightRoot, "model-prices.json"), "utf8"), noCurrency, "nothing was written");
  assert.deepEqual((await fs.readdir(lightweightRoot)).filter(name => name.includes("unreadable")), []);
  // A change in EUR: the listed price is not carried into EUR; the bytes are kept aside, the declaration is written anew from this change.
  h.service.tasks.now = () => "2026-10-02T13:00:00.000Z";
  const eur = { currency: "EUR", models: { "other-model": { inputPerMillionTokens: 3, outputPerMillionTokens: 4 } } };
  const saved = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: eur });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(lightweightRoot, "model-prices.json"), "utf8")), { schemaVersion: 1, ...eur }, "route-model is not priced in EUR");
  const keptAs = "model-prices.unreadable-2026-10-02T13-00-00-000Z.json";
  assert.equal(await fs.readFile(path.join(lightweightRoot, keptAs), "utf8"), noCurrency, "the bytes kept aside, byte for byte");
  const [line] = await readJsonLines<{ changes: unknown; unparseable?: { reason: string; keptAs: string } }>(lightweightRoot, "model-prices-history.jsonl");
  assert.deepEqual(line.unparseable, { reason: "it lists prices but names no currency", keptAs });
  const activity = await readJsonLines<{ kind: string; detail: string }>(taskRoot(h, taskId), "run/activity.jsonl");
  const recorded = activity.find(entry => entry.kind === "model_prices");
  assert.ok(recorded?.detail.endsWith(` model-prices.json could not be parsed (it lists prices but names no currency), so it declared no price; its bytes were kept as ${keptAs} and the declared prices were written anew from this change only.`), recorded?.detail);
  // An empty currency counts as none, and the reason gives the value; a file that lists no price needs no currency and is read as it is.
  const blank = "{\"currency\": \" \", \"models\": {\"route-model\": null}}";
  await fs.writeFile(path.join(lightweightRoot, "model-prices.json"), blank, "utf8");
  h.service.tasks.now = () => "2026-10-02T13:05:00.000Z";
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: eur })).status, 200);
  assert.equal(await fs.readFile(path.join(lightweightRoot, "model-prices.unreadable-2026-10-02T13-05-00-000Z.json"), "utf8"), blank);
  assert.equal((await readJsonLines<{ unparseable?: { reason: string } }>(lightweightRoot, "model-prices-history.jsonl"))[1].unparseable?.reason, "it lists prices but names no currency (its currency value is \" \")");
  await fs.writeFile(path.join(lightweightRoot, "model-prices.json"), "{\"schemaVersion\": 1, \"models\": {}}", "utf8");
  h.service.tasks.now = () => "2026-10-02T13:10:00.000Z";
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: eur })).status, 200);
  assert.deepEqual((await fs.readdir(lightweightRoot)).filter(name => name.includes("2026-10-02T13-10")), [], "nothing kept aside");
  assert.equal((await readJsonLines<{ unparseable?: unknown }>(lightweightRoot, "model-prices-history.jsonl"))[2].unparseable, undefined);
});

test("M12a part C (review ruling F3): two interleaved price changes: the one checked against a currency that another change replaced before it was saved is refused as an input conflict, and nothing of it is saved", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  const lightweightRoot = path.join(h.appData, "lightweight");
  const usd = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: usd })).status, 200);
  // Request A changes the currency to EUR (restating its one price); request B, checked while USD is declared, adds a price given in USD
  // (no currency named) and a request limit. A is held in the queue just before it writes; B is checked, then queued behind A.
  const service = h.service as unknown as { modelPricesQueued: <T>(work: () => Promise<T>) => Promise<T> };
  const queue = service.modelPricesQueued.bind(h.service);
  const bQueued = deferred<void>(), aEntered = deferred<void>(), releaseA = deferred<void>();
  t.after(() => releaseA.resolve());
  let queued = 0;
  service.modelPricesQueued = work => {
    queued += 1;
    if (queued === 1) return queue(async () => { aEntered.resolve(); await releaseA.promise; return work(); });
    if (queued === 2) bQueued.resolve();
    return queue(work);
  };
  const eur = { currency: "EUR", models: { "route-model": { inputPerMillionTokens: 0.9, outputPerMillionTokens: 1.8 } } };
  const a = h.service.setRunConfig(taskId, { modelPrices: eur });
  await aEntered.promise;
  const b = h.service.setRunConfig(taskId, { requestLimit: 7, modelPrices: { models: { "other-model": { inputPerMillionTokens: 3, outputPerMillionTokens: 4 } } } });
  await bQueued.promise;
  releaseA.resolve();
  const [answerA, answerB] = await Promise.all([a, b]);
  assert.equal(answerA.ok, true);
  assert.equal(answerB.ok, false);
  const refused = (answerB as unknown as { body: { rejection: { checkId: string; location: string } } }).body.rejection;
  assert.equal(refused.checkId, "operation-input-invalid");
  assert.match(refused.location, /^run-config: modelPrices(;|$)/);
  assert.match(JSON.stringify(refused), /checked against the declared currency USD: another change of the declared prices, saved after this request was checked, made the declared currency EUR; nothing of this request was saved/);
  // The USD price of other-model was never written in EUR, and the request limit of B was not saved either. M12a review fix batch 2: the
  // first currency declared is kept beside the currency that replaced it.
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(lightweightRoot, "model-prices.json"), "utf8")), { schemaVersion: 1, currency: "EUR", firstCurrency: "USD", models: eur.models });
  assert.equal((await readJson<{ requestLimit: number | null }>(taskRoot(h, taskId), "control.json")).requestLimit, null);
  assert.equal((await readJsonLines(lightweightRoot, "model-prices-history.jsonl")).length, 2, "the first declaration and A only");
});

test("M12a part B2 (decision D15): exit adjust_budget through the service sets aside a call prepared before the budget was lowered; the call list shows it as not sent and the activity records budget_adjusted", async t => {
  let pauseOnPrepare: (() => Promise<unknown>) | null = null;
  const h = await startHarness(t, { engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50, store: { beforeWrite: async (relative: string) => {
    // The user pauses just as the first call's record is written (prepared): the call stays prepared and is never sent.
    if (pauseOnPrepare && /^calls\/call-[^/]+\/meta\.json$/.test(relative)) { const pause = pauseOnPrepare; pauseOnPrepare = null; await pause(); }
  } } } });
  const taskId = await create(h);
  pauseOnPrepare = () => h.service.pause(taskId);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const prepared = (await view(h, taskId)).engine.openCall;
  assert.equal(prepared.status, "prepared");
  assert.equal(h.fetch.count, 0);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 0 })).status, 200);
  await h.call("POST", `${LW}/tasks/${taskId}/resume`, {});
  await h.service.idle(taskId);
  assert.equal((await view(h, taskId)).pause?.cause, "hard_budget");
  assert.equal(h.fetch.count, 0, "the prepared call is held back");
  await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "adjust_budget", requestLimit: null });
  await h.service.idle(taskId);
  assert.deepEqual((await view(h, taskId)).engine.position.delivered, ["reference_intake"]);
  assert.equal(h.fetch.count, 1, "one new call, composed with the adjusted budget");
  const rows = (await h.call("GET", `${LW}/tasks/${taskId}/calls`)).body as { callId: string; status: string; notSent: boolean }[];
  const setAside = rows.find(row => row.callId === prepared.callId);
  assert.deepEqual([setAside?.status, setAside?.notSent], ["no_response_confirmed", true]);
  const events = (await h.call("GET", `${LW}/tasks/${taskId}/events`)).body as { activity: { kind: string; detail: string }[] };
  assert.ok(events.activity.some(entry => entry.kind === "budget_adjusted" && entry.detail.includes(prepared.callId)), "the activity names the call set aside");
  const usage = (await view(h, taskId)).usage;
  assert.deepEqual([usage.calls.sent, usage.calls.notSent], [1, 1], "the call set aside is never counted");
});

test("FP-R03 cancel ends the call in flight like Stop; pause is immediate and a paused run resumes", async t => {
  const h = await startHarness(t);
  const hold = deferred<void>();
  h.fetch.script = (_text, number) => ({ content: `Delivery ${number}.\n`, ...(number === 1 ? { wait: hold.promise } : {}) });
  const taskId = await create(h);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  for (let wait = 0; h.fetch.count === 0 && wait < 200; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/cancel`)).status, 200);
  await h.service.idle(taskId);
  assert.deepEqual((await view(h, taskId)).engine.machine, { kind: "waiting_user", reason: "user_stopped" });
  const other = await create(h, {});
  assert.equal((await h.call("POST", `${LW}/tasks/${other}/pause`)).status, 200);
  assert.deepEqual((await view(h, other)).engine.machine, { kind: "waiting_user", reason: "user_paused" });
  await h.call("POST", `${LW}/tasks/${other}/resume`);
  await h.service.idle(other);
  assert.deepEqual((await view(h, other)).engine.machine, { kind: "executing", activity: "awaiting_manual" });
});

// ---------------------------------------------------------------- M12a review fix batch 2 (findings 9, 12, 13)

/** The cost values of a task's control.json and the currency each was given in. */
const costValues = async (h: Harness, taskId: string) => {
  const control = await readJson<Record<string, unknown>>(taskRoot(h, taskId), "control.json");
  return [control.costLimit, control.costCurrency, control.writingReserveCost, control.writingReserveCostCurrency];
};

test("M12a review fix batch 2 (findings 9 and 12): a cost budget and a writing reserve of cost keep the currency they were given in; a change of the declared currency made through another task leaves them set but not applied (visible, never deciding) until they are restated; exit adjust_budget keeps a value in the currency declared then", async t => {
  const h = await startHarness(t);
  const [a, b] = [await create(h), await create(h)];
  const lightweightRoot = path.join(h.appData, "lightweight");
  const jpy = { currency: "JPY", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${a}/run-config`, { costLimit: 12, writingReserveCost: 5, modelPrices: jpy })).status, 200);
  assert.deepEqual(await costValues(h, a), [12, "JPY", 5, "JPY"], "kept with the currency the same request declares");
  // One stage: 3 * 1 + 5 * 2 = 13 JPY, over the 12 JPY budget.
  assert.equal((await h.call("POST", `${LW}/tasks/${a}/advance`, {})).status, 202);
  await h.service.idle(a);
  assert.deepEqual([(await view(h, a)).usage.budget.cost.applies, (await view(h, a)).usage.budget.cost.reached], [true, true]);
  // Through task B the prices are restated in USD at 1/150 (the reviewers' reproduction): before the fix A read "11.9133 USD of 12 USD remain".
  const usd = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000 / 150, outputPerMillionTokens: 2_000_000 / 150 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${b}/run-config`, { modelPrices: usd })).status, 200);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(lightweightRoot, "model-prices.json"), "utf8")), { schemaVersion: 1, currency: "USD", firstCurrency: "JPY", models: usd.models });
  const reason = "the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget";
  const switched = await view(h, a);
  assert.deepEqual([switched.usage.budget.cost.applies, switched.usage.budget.cost.reached, switched.usage.budget.cost.reason, switched.usage.budget.cost.remaining], [false, false, reason, null]);
  assert.equal(switched.usage.costCurrency.reserve.notApplied, "the writing reserve of cost was given in JPY, and the prices are now declared in USD; restate the writing reserve of cost");
  assert.match(switched.usage.text.remainingBudget, /cost: 12 JPY set but not applied: the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget/);
  assert.match(switched.usage.text.writingReserve, /cost: 5 JPY set but not applied: the writing reserve of cost was given in JPY/);
  assert.deepEqual([switched.runConfig.costLimit, switched.runConfig.costCurrency, switched.runConfig.writingReserveCostCurrency], [12, "JPY", "JPY"]);
  assert.deepEqual(await costValues(h, a), [12, "JPY", 5, "JPY"], "the change through B writes nothing of A");
  const bActivity = await readJsonLines<{ kind: string; detail: string }>(taskRoot(h, b), "run/activity.jsonl");
  assert.ok(bActivity.some(entry => entry.kind === "model_prices" && entry.detail.endsWith(" The declared currency changed from JPY to USD: a cost budget or writing reserve of cost read in JPY (in any task) is set but not applied until it is restated.")),
    JSON.stringify(bActivity));
  // Never deciding (decision D11): A's next Continue is not held by a budget it cannot read; its request states why it is not applied.
  const sent = h.fetch.count;
  const callsBefore = await callsOf(h, a);
  await h.call("POST", `${LW}/tasks/${a}/advance`, {});
  await h.service.idle(a);
  const next = await view(h, a);
  assert.deepEqual([next.pause, next.engine.position.delivered.length, h.fetch.count], [null, 2, sent + 1]);
  const [lastCall] = (await callsOf(h, a)).filter(callId => !callsBefore.includes(callId));
  const inventory = await readJson<{ budget: { cost: { applies: boolean; reason: string }; costCurrency: { budget: { readIn: string } } } }>(taskRoot(h, a), callPaths(lastCall).inputs);
  assert.deepEqual([inventory.budget.cost.applies, inventory.budget.cost.reason, inventory.budget.costCurrency.budget.readIn], [false, reason, "JPY"]);
  assert.ok((await fs.readFile(path.join(taskRoot(h, a), callPaths(lastCall).request), "utf8")).includes(`cost: 12 JPY set but not applied: ${reason}`));
  // Restated in USD: applied again. Two calls of 13/150 USD are 0.1733 USD, over 0.1: the next Continue pauses at the hard budget.
  assert.equal((await h.call("PUT", `${LW}/tasks/${a}/run-config`, { costLimit: 0.1, writingReserveCost: 0.05 })).status, 200);
  assert.deepEqual(await costValues(h, a), [0.1, "USD", 0.05, "USD"], "kept with the currency declared now");
  const restated = (await view(h, a)).usage;
  assert.deepEqual([restated.budget.cost.applies, restated.budget.cost.reached, restated.costCurrency.budget.notApplied], [true, true, null]);
  await h.call("POST", `${LW}/tasks/${a}/advance`, {});
  await h.service.idle(a);
  const paused = await view(h, a);
  assert.equal(paused.pause?.cause, "hard_budget");
  assert.match(paused.pause.detail, /cost: 0\.1733 USD used of 0\.1 USD at the prices declared now/);
  // Exit adjust_budget keeps the value given with it in the currency declared now; the reserve not given keeps its own.
  const adjusted = await h.call("POST", `${LW}/tasks/${a}/exit`, { exitId: "adjust_budget", costLimit: 1 });
  assert.ok(adjusted.status < 300, JSON.stringify(adjusted.body));
  await h.service.idle(a);
  assert.deepEqual(await costValues(h, a), [1, "USD", 0.05, "USD"]);
  assert.equal((await view(h, a)).engine.position.delivered.length, 3);
});

test("M12a review fix batch 2 (findings 9 and 12): a cost budget given before any currency was declared is read in the first currency declared and the texts say so; after a change of the currency it is set but not applied; a control record written before the currencies were kept reads the same", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 5 })).status, 200);
  assert.deepEqual(await costValues(h, taskId), [5, null, null, null], "no currency was declared");
  const none = (await view(h, taskId)).usage;
  assert.deepEqual([none.budget.cost.applies, none.costCurrency.budget], [true, { given: null, readIn: null, notApplied: null, note: null }]);
  assert.match(none.text.remainingBudget, /cost: 5 of 5 remain \(0 used, at the prices declared now\)/);
  const usd = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: usd })).status, 200);
  const first = (await view(h, taskId)).usage;
  assert.deepEqual([first.budget.cost.applies, first.costCurrency.budget.readIn], [true, "USD"]);
  assert.match(first.text.remainingBudget, /cost: 5 USD of 5 USD remain \(0 USD used, at the prices declared now; the cost budget was given before any currency was declared, so read in USD, the first currency declared\)/);
  const eur = { currency: "EUR", models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelPrices: eur })).status, 200);
  const reason = "the cost budget was given before any currency was declared, so read in USD, the first currency declared, and the prices are now declared in EUR; restate the cost budget";
  const later = (await view(h, taskId)).usage;
  assert.deepEqual([later.budget.cost.applies, later.budget.cost.reason], [false, reason]);
  assert.match(later.text.remainingBudget, /cost: 5 USD set but not applied: /);
  // A record of schemaVersion 1 without the currency fields (written before this fix) is read with both null: the same judgement.
  const controlPath = path.join(taskRoot(h, taskId), "control.json");
  const { costCurrency: _cost, writingReserveCostCurrency: _reserve, ...older } = JSON.parse(await fs.readFile(controlPath, "utf8")) as Record<string, unknown>;
  void _cost; void _reserve;
  await fs.writeFile(controlPath, JSON.stringify(older));
  const reread = await view(h, taskId);
  assert.deepEqual([reread.usage.budget.cost.reason, reread.runConfig.costCurrency, reread.runConfig.writingReserveCostCurrency], [reason, null, null]);
  // Restated: kept in EUR and applied.
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 5 })).status, 200);
  assert.deepEqual([...(await costValues(h, taskId)), (await view(h, taskId)).usage.budget.cost.applies], [5, "EUR", null, null, true]);
});

test("M12a review fix batch 2 (finding 13): a model-prices.json that cannot be read is answered as a storage failure before anything is saved, never as a user input problem (no currency is declared yet) nor as a change made meanwhile; nothing is recorded as a user rejection", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  const pricesFile = path.join(h.appData, "lightweight", "model-prices.json");
  const rejections = async () => (await readJsonLines<{ kind: string; checkId?: string }>(taskRoot(h, taskId), "run/events.jsonl").catch(() => [])).filter(line => line.kind === "rejection");
  const before = (await rejections()).length;
  // The file is a directory: every read fails (EISDIR), the same answer with or without a currency, and for a cost value given without prices.
  await fs.mkdir(pricesFile);
  const price = { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } };
  for (const body of [{ modelPrices: { models: price } }, { modelPrices: { currency: "USD", models: price } }, { requestLimit: 5, costLimit: 3 }]) {
    const answer = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, body);
    assert.equal(answer.status, 500, `${JSON.stringify(body)}: ${JSON.stringify(answer.body)}`);
    assert.equal(answer.body.cause, "storage_io");
    assert.match(answer.body.error, /model-prices\.json/);
    assert.equal(answer.body.saved, undefined, "nothing was saved");
    assert.ok(!JSON.stringify(answer.body).includes("no currency is declared yet"));
  }
  assert.deepEqual(await costValues(h, taskId), [null, null, null, null]);
  assert.equal((await readJson<{ requestLimit: number | null }>(taskRoot(h, taskId), "control.json")).requestLimit, null);
  // A change that gives no cost value and no price reads no price file: it is saved.
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 5 })).status, 200);
  // A read that fails once (EBUSY), then succeeds: the storage answer, never "another change ... made the declared currency USD".
  await fs.rmdir(pricesFile);
  const declared = JSON.stringify({ schemaVersion: 1, currency: "USD", models: price });
  await fs.writeFile(pricesFile, declared);
  const service = h.service as unknown as { readPricesFile: (store: unknown) => Promise<unknown> };
  const read = service.readPricesFile.bind(h.service);
  let failures = 1;
  service.readPricesFile = async store => {
    if (failures-- > 0) throw new StorageIoError("read", "model-prices.json", Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }));
    return read(store);
  };
  const change = { requestLimit: 6, modelPrices: { currency: "USD", models: { "other-model": { inputPerMillionTokens: 3, outputPerMillionTokens: 4 } } } };
  const busy = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, change);
  assert.deepEqual([busy.status, busy.body.cause], [500, "storage_io"], JSON.stringify(busy.body));
  assert.ok(!/another change/.test(JSON.stringify(busy.body)));
  assert.equal(await fs.readFile(pricesFile, "utf8"), declared, "nothing was written");
  assert.equal((await readJson<{ requestLimit: number | null }>(taskRoot(h, taskId), "control.json")).requestLimit, 5);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, change)).status, 200, "the same request again");
  assert.ok(Object.keys(JSON.parse(await fs.readFile(pricesFile, "utf8")).models).includes("other-model"));
  assert.equal((await rejections()).length, before, "no rejection was recorded: a storage failure is not a user input problem");
});

test("M12a review fix batch 10 (recheck of findings 9, 12 and 13): while model-prices.json exists and cannot be read, a cost budget and a writing reserve of cost are set but not applied because the declared currency is not known (the read failure is named; never 'no currency is declared now' and no restatement asked for, which would fail), in the view and in the request; a linked run given a cost budget then is not created", async t => {
  const h = await startHarness(t);
  const taskId = await create(h);
  const pricesFile = path.join(h.appData, "lightweight", "model-prices.json");
  const usd = { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1, outputPerMillionTokens: 2 } } };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 12, writingReserveCost: 2, modelPrices: usd })).status, 200);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const kept = await fs.readFile(pricesFile, "utf8");
  await fs.rm(pricesFile);
  await fs.mkdir(pricesFile);
  const reason = "the cost budget was given in USD, and the currency the prices are declared in now is not known: model-prices.json could not be read (EISDIR)";
  const usage = (await view(h, taskId)).usage;
  assert.deepEqual([usage.budget.cost.applies, usage.budget.cost.reached, usage.budget.cost.reason, usage.budget.cost.remaining], [false, false, reason, null]);
  assert.equal(usage.costCurrency.reserve.notApplied,
    "the writing reserve of cost was given in USD, and the currency the prices are declared in now is not known: model-prices.json could not be read (EISDIR)");
  assert.deepEqual(usage.cost.priceProblems, ["model-prices.json could not be read (EISDIR); no price is declared."]);
  assert.match(usage.text.remainingBudget, /cost: 12 USD set but not applied: the cost budget was given in USD, and the currency the prices are declared in now is not known: model-prices\.json could not be read \(EISDIR\); time: /);
  assert.match(usage.text.writingReserve, /cost: 2 USD set but not applied: the writing reserve of cost was given in USD, and the currency/);
  assert.ok(!/no currency is declared now|restate/.test(JSON.stringify(usage.costCurrency) + usage.text.remainingBudget + usage.text.writingReserve), "neither 'no currency is declared now' nor a restatement");
  // A restatement would fail (a storage error, finding 13), which is why the reason does not ask for one.
  const restated = await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 12 });
  assert.deepEqual([restated.status, restated.body.cause], [500, "storage_io"]);
  // The request sent next states the same reason (never deciding: the run goes on).
  const callsBefore = await callsOf(h, taskId);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  assert.deepEqual([(await view(h, taskId)).pause, (await view(h, taskId)).engine.position.delivered.length], [null, 2]);
  const [lastCall] = (await callsOf(h, taskId)).filter(callId => !callsBefore.includes(callId));
  const inventory = await readJson<{ budget: { cost: { applies: boolean; reason: string } } }>(taskRoot(h, taskId), callPaths(lastCall).inputs);
  assert.deepEqual([inventory.budget.cost.applies, inventory.budget.cost.reason], [false, reason]);
  assert.ok((await fs.readFile(path.join(taskRoot(h, taskId), callPaths(lastCall).request), "utf8")).includes(`cost: 12 USD set but not applied: ${reason}`));
  // A linked run given a cost budget is not created while the currency it would be kept with cannot be read (never a currency guessed).
  const tasks = async () => (await fs.readdir(path.join(h.appData, "lightweight", "tasks"))).sort();
  const before = await tasks();
  const boundaryStageId = (await view(h, taskId)).engine.position.delivered.at(-1);
  const linked = await h.call("POST", `${LW}/tasks/${taskId}/linked-runs`, { boundaryStageId, costLimit: 3 });
  assert.deepEqual([linked.status, linked.body.cause, linked.body.created], [500, "storage_io", false], JSON.stringify(linked.body));
  assert.match(linked.body.error, /model-prices\.json.*EISDIR.*No linked run was created/s);
  assert.deepEqual(await tasks(), before, "no task and no staging directory");
  // Readable again: applied as given, in USD.
  await fs.rmdir(pricesFile);
  await fs.writeFile(pricesFile, kept);
  assert.deepEqual([(await view(h, taskId)).usage.budget.cost.applies, (await view(h, taskId)).usage.costCurrency.budget.notApplied], [true, null]);
});
