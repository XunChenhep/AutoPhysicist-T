// Browser layer, feature list group R (FP-R01 to FP-R06, FP-R08, FP-R09), M187 simple stage controls
// and UI-24 (request timing). Constructed runs: the scripted provider on 127.0.0.1 answers or holds; no real model.
// M11a review fix batch 11 (finding idx 30): the harness runs programs over fake processes (options.programs), so FP-R09 (Stop
// during a model's program run) and the program run's timer with +30m/+1h (UI-24, FP-R07, FP-R08) run in the page.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { startBrowserHarness, until, writeResult } from "./harness.ts";
import { newProject, send, untilPage, untilView, uploadSyntheticSource, view } from "./steps.ts";

let h, taskId;
const record = { file: "fp-run-controls", checkpoints: [] };
before(async () => { h = await startBrowserHarness({ flag: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }], programs: true, label: "run-controls" }); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-run-controls", record);
  await h.close();
});
const seconds = text => { const [minutes, secs] = text.split(":").map(Number); return minutes * 60 + secs; };
const timerText = () => h.page.locator(".request-timer").first().innerText();

test("FP-R01 typing Continue delivers exactly the current stage and stops between stages", async () => {
  await h.gotoApp();
  taskId = await newProject(h);
  const assertBlockedStart = async start => {
    const dispatched = [];
    const track = request => {
      const pathname = new URL(request.url()).pathname;
      if (request.method() !== "GET" && pathname.startsWith(`/api/v4/lightweight/tasks/${taskId}/`)) dispatched.push(pathname);
    };
    h.page.on("request", track);
    try {
      await start();
      await untilPage(h, ".error-banner", /arXiv.*upload|upload.*arXiv/i);
      assert.deepEqual(dispatched, [], "the page sends no task write for a source-less start");
      const blank = await view(h, taskId);
      assert.deepEqual(blank.engine.machine, { kind: "waiting_user", reason: "not_started" });
      assert.equal(blank.openCall, null);
      assert.equal(blank.runConfig.autoInThisProcess, false);
      assert.equal(h.provider.calls.length, 0);
    } finally { h.page.off("request", track); }
  };
  await assertBlockedStart(() => h.page.getByRole("button", { name: "On", exact: true }).click());
  await h.page.reload({ waitUntil: "networkidle" });
  const composer = h.page.locator(".composer textarea");
  await composer.fill("1");
  await assertBlockedStart(() => h.page.locator(".composer button[type=submit]").click());
  assert.equal(await composer.inputValue(), "1", "the source-less start keeps the typed command");
  await uploadSyntheticSource(h, taskId);
  assert.equal(await send(h, "1"), 202);
  const after1 = await untilView(h, taskId, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1 delivered");
  await h.waitIdle();
  assert.deepEqual((await view(h, taskId)).engine.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.equal(h.provider.calls.length, 1, "one call for one stage");
  assert.equal(after1.engine.position.stageId, "source_resolution_digest");
  const calls = await fs.readdir(path.join(h.taskRoot(taskId), "calls"));
  assert.equal(calls.length, 1, "the next stage prepared nothing");
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you · between stages");
  await h.screenshot("m187-simplified-composer", { locator: h.page.locator(".composer") });
  record.checkpoints.push("empty first start by Auto or 1 leaves the task unstarted with no task write or provider call; the real fixture upload admits the first stage");
  record.checkpoints.push("'1' then Send: one call, one delivery, waits between stages; the next stage is not started");
});

test("M187: Pause after is removed; reload preserves a saved boundary and explicit 1 releases it for one stage", async () => {
  assert.equal(await h.page.getByLabel("Pause after", { exact: true }).count(), 0);
  assert.equal((await h.service().setBoundary(taskId, { stopAfterStageId: "reference_intake" })).ok, true);
  await h.service().advance(taskId, {});
  await h.waitIdle();
  await h.page.reload({ waitUntil: "networkidle" });
  assert.equal((await view(h, taskId)).runConfig.stopAfterStageId, "reference_intake", "reload never clears it");
  await untilPage(h, ".message-list", "Latest delivered: Reference Intake. Next stage: Source Resolution / Source Digest.");
  assert.equal(await send(h, "1"), 202);
  const next = await untilView(h, taskId, value => value.deliveries.length === 2 && !value.engine.busy, "one next stage delivered");
  assert.equal(next.runConfig.stopAfterStageId, null);
  assert.equal(next.runConfig.autoInThisProcess, false);
  record.checkpoints.push("no Pause after input; reload preserved the legacy boundary; 1 released it and delivered one stage with Auto off");
});

test("M187: 2 with instructions redoes the shown delivery once; running disables repeat submission and keeps history and usage", async () => {
  const before = await view(h, taskId), latest = before.deliveries.at(-1), calls = h.provider.calls.length;
  h.provider.script = () => ({ content: "# Source Resolution / Source Digest\n\nSynthetic redo delivery.\n", hold: new Promise(() => undefined) });
  const submitted = h.page.waitForRequest(request => request.method() === "POST" && request.url().endsWith(`/tasks/${taskId}/messages`));
  assert.equal(await send(h, "2 Check the low-temperature limit for this redo."), 202);
  const body = (await submitted).postDataJSON();
  assert.deepEqual(body.expectedDelivery, { stageId: latest.stageId, deliveredAt: latest.deliveredAt });
  await untilView(h, taskId, value => value.engine.busy && value.openCall?.timer?.running, "redo call running");
  await h.page.locator(".composer textarea").fill("2");
  assert.equal(await h.page.locator(".composer button[type=submit]").isDisabled(), true);
  await h.page.locator(".composer textarea").press("Shift+Enter");
  assert.equal(h.provider.calls.length, calls + 1, "no second request while running");
  h.provider.releaseAll();
  await untilView(h, taskId, value => value.deliveries.length === 2 && !value.engine.busy && !value.redo.pending, "redo delivered and stopped");
  const after = await view(h, taskId);
  assert.equal(after.runConfig.autoInThisProcess, false);
  assert.equal(after.redo.done.length, (before.redo?.done.length ?? 0) + 1);
  assert.ok(after.task.requestCount > before.task.requestCount, "usage is accumulated");
  assert.equal(h.provider.calls.length, calls + 1);
  await untilPage(h, ".message-list", "Type 2 and Send to redo Source Resolution / Source Digest");
  await h.screenshot("m187-off-stage-choices", { locator: h.page.locator(".conversation-body") });
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}.\n` });
  record.checkpoints.push("2 plus scoped instructions carries the shown delivery identity, makes one redo request, preserves earlier delivery and usage; Send and Shift+Enter cannot duplicate while running");
});

test("FP-R02 Auto on advances without page GETs and restart turns it off", async () => {
  await untilPage(h, ".auto-research-panel", "On");
  assert.equal((await h.service().setBoundary(taskId, { stopAfterStageId: "source_resolution_digest" })).ok, true);
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}.\n`, hold: new Promise(() => undefined) });
  const switched = h.page.waitForRequest(request => request.method() === "POST" && request.url().endsWith(`/tasks/${taskId}/auto-research/resume`));
  await h.page.getByRole("button", { name: "On", exact: true }).click();
  await untilView(h, taskId, value => value.runConfig.autoInThisProcess === true, "Auto on");
  assert.equal((await switched).postDataJSON().clearBoundary, true);
  assert.equal((await view(h, taskId)).runConfig.stopAfterStageId, null, "explicit Auto On cleared the old boundary atomically");
  await untilView(h, taskId, value => value.openCall?.timer?.running, "first Auto call held");
  // The frozen backend boundary API remains available as fixture setup; it does not add a page control.
  assert.equal((await h.service().setBoundary(taskId, { stopAfterStageId: "research_target_contract" })).ok, true);
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}.\n` });
  h.provider.releaseAll();
  await h.page.goto("about:blank");
  const mark = h.requests.length;
  await untilView(h, taskId, value => value.deliveries.length === 8 && value.engine.machine.reason === "stop_boundary", "Auto reached the boundary with no page open", 60_000);
  assert.deepEqual(h.requests.slice(mark), [], "no page request while Auto advanced");
  await h.restartBackend();
  const restarted = await view(h, taskId);
  assert.equal(restarted.runConfig.autoInThisProcess, false, "restart: Auto is off in the new process");
  assert.equal(restarted.runConfig.auto, false, "restart: the saved Auto flag is off");
  await h.gotoApp(`?session=${taskId}`);
  await untilPage(h, ".auto-research-panel", "On");
  assert.equal(await h.page.getByRole("button", { name: "Running", exact: true }).count(), 0);
  record.checkpoints.push("Auto advanced three stages to the boundary with no page request; after a backend restart Auto is off and the page shows Off");
});

test("FP-R06 request timer survives reload and matches call metadata (UI-24)", async () => {
  assert.equal((await h.service().setBoundary(taskId, { stopAfterStageId: null })).ok, true);
  await untilView(h, taskId, value => value.runConfig.stopAfterStageId === null, "boundary cleared");
  h.provider.script = () => ({ content: "Held answer.\n", hold: new Promise(() => undefined) });
  await send(h, "continue");
  const running = await untilView(h, taskId, value => value.openCall?.timer?.running === true, "a call in flight with its timer");
  await untilPage(h, ".request-status", "Request active");
  const timer = JSON.parse(await fs.readFile(path.join(h.taskRoot(taskId), "service", "timers", `${running.openCall.callId}.json`), "utf8"));
  const check = async () => {
    const text = await timerText();
    const match = /^Request active · (\d+:\d\d) elapsed · (\d+:\d\d) left$/.exec(text);
    assert.ok(match, text);
    const now = Date.now();
    assert.ok(Math.abs(seconds(match[1]) - (now - Date.parse(timer.startedAt)) / 1000) <= 3, `elapsed ${text}`);
    return { text, left: seconds(match[2]), expectedLeft: (Date.parse((await view(h, taskId)).openCall.timer.deadlineAt) - now) / 1000 };
  };
  const first = await check();
  assert.ok(Math.abs(first.left - first.expectedLeft) <= 3, JSON.stringify(first));
  await h.screenshot("ui-24-request-timing", { locator: h.page.locator(".composer") });
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".request-status", "Request active");
  const second = await check();
  assert.ok(Math.abs(second.left - second.expectedLeft) <= 3, JSON.stringify(second));
  record.timer = { callId: running.openCall.callId, startedAt: timer.startedAt, deadlineAt: timer.deadlineAt, before: first.text, afterReload: second.text };
  record.checkpoints.push("the existing request timer shows the call record's start and deadline, the same after a reload");
});

test("FP-R08 +30m and +1h extend the lw deadline once each without redispatch", async () => {
  const before = await view(h, taskId), calls = h.provider.calls.length;
  const deadline0 = Date.parse(before.openCall.timer.deadlineAt);
  await h.page.getByRole("button", { name: "+30m", exact: true }).click();
  await untilView(h, taskId, value => Date.parse(value.openCall.timer.deadlineAt) === deadline0 + 1800_000, "+30 min");
  await h.page.getByRole("button", { name: "+1h", exact: true }).click();
  const extended = await untilView(h, taskId, value => Date.parse(value.openCall.timer.deadlineAt) === deadline0 + 5400_000, "+1 h");
  assert.equal(extended.openCall.timer.extensions.length, 2);
  assert.equal(h.provider.calls.length, calls, "no call was sent again");
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".request-status", "Request active");
  const left = seconds(/(\d+:\d\d) left/.exec(await timerText())[1]);
  assert.ok(Math.abs(left - (deadline0 + 5400_000 - Date.now()) / 1000) <= 3, `left ${left}`);
  record.checkpoints.push("+30m and +1h each extend the recorded deadline once (1800 s, 3600 s); no resend; the reload shows the extended deadline");
});

test("FP-R03 Stop button stops the in-flight lw call (sends cancel: the call is aborted, Auto is off, the run waits; the answer is never committed)", async () => {
  // M6 review, second pass: the Stop button keeps its original meaning, stop the current request (the original runtime's
  // Stop cancelled the request in flight): on a lightweight task it sends cancel (M5: the same as a typed stop).
  const before = await view(h, taskId), calls = h.provider.calls.length;
  const callId = before.openCall.callId;
  assert.equal(before.openCall.timer.running, true, "a call in flight (FP-R06, FP-R08)");
  const stopped_ = h.page.waitForResponse(response => response.request().method() === "POST" && /\/tasks\/[^/]+\/(cancel|pause|stop)$/.test(new URL(response.url()).pathname));
  await h.page.getByRole("button", { name: "Stop", exact: true }).click();
  const answer = await stopped_;
  assert.equal(new URL(answer.url()).pathname, `/api/v4/lightweight/tasks/${taskId}/cancel`, "the Stop button sends cancel");
  assert.equal(answer.status(), 200);
  await until(() => h.provider.calls.at(-1).aborted, "the provider saw the request in flight end");
  const stopped = await untilView(h, taskId, value => !value.engine.busy && value.engine.machine.kind === "waiting_user", "the run waits after the Stop button");
  assert.deepEqual(stopped.engine.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal(stopped.runConfig.autoInThisProcess, false, "Stop turns Auto off");
  assert.equal(stopped.deliveries.length, before.deliveries.length, "nothing was committed");
  assert.equal(h.provider.calls.length, calls, "nothing was sent again");
  await untilPage(h, ".error-banner", "Request stopped: any call in flight was aborted and Auto is off.");
  assert.doesNotMatch(await h.page.locator(".error-banner").first().innerText(), /not interrupted|type stop/);
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you · stopped");
  // The badge can render from the stop answer before the next poll drops the request timer, so wait for the button to go.
  await until(async () => (await h.page.getByRole("button", { name: "Stop", exact: true }).count()) === 0, "the request timer and its Stop button are gone", 20_000);
  await h.screenshot("fp-r03-stop-button-cancel", { fullPage: true });
  // A held answer released now arrives for an aborted request: nothing is committed.
  h.provider.releaseAll();
  await h.waitIdle();
  assert.equal((await view(h, taskId)).deliveries.length, before.deliveries.length, "the aborted call's answer is not committed");
  const meta = JSON.parse(await fs.readFile(path.join(h.taskRoot(taskId), "calls", callId, "meta.json"), "utf8"));
  record.stopButton = { callId, status: meta.status, machine: stopped.engine.machine, route: new URL(answer.url()).pathname.replace(taskId, ":id") };
  record.checkpoints.push(`Stop (button) sends cancel: the in-flight call was aborted (provider saw it end; call status ${meta.status}); Auto off; the run waits (user_stopped); nothing committed or resent`);
});

test("FP-R04 pause is immediate and resume never re-sends an unknown-outcome call", async () => {
  // Resume after the Stop button: the aborted call's outcome is unknown, so resume checks it and waits in a technical
  // pause (call_outcome_unknown) with that cause's exits; it is never dropped, moved past or sent again by itself.
  const stopCalls = h.provider.calls.length, delivered = (await view(h, taskId)).deliveries.length;
  await send(h, "resume");
  await h.waitIdle();
  const after = await view(h, taskId);
  assert.equal(h.provider.calls.length, stopCalls, "the unknown-outcome call was not sent again without a user choice");
  assert.equal(after.engine.machine.kind, "technical_pause", JSON.stringify(after.engine.machine));
  assert.equal(after.engine.machine.cause, "call_outcome_unknown", JSON.stringify(after.engine.machine));
  assert.deepEqual(after.engine.machine.exits, ["retry_after_check", "continue_with_limitation_new_call", "import_manual_answer"]);
  assert.ok(after.openCall, "the call that needs checking is still the open call");
  const panel = h.page.locator('[data-lw-pause-panel="engine"]');
  await untilPage(h, '[data-lw-pause-panel="engine"]', "Technical pause · Call outcome unknown");
  assert.deepEqual(await panel.locator(":scope > .workflow-action-row > button").allInnerTexts(),
    ["Retry with a new call after checking", "Record as a limitation and continue with a new call", "Import a manual answer for this call"], "the panel lists the three exits of the cause");
  await h.screenshot("ui-02a-technical-pause-panel", { locator: panel });
  // The user checks and retries with a new call (held); a typed pause while it runs is immediate and saved, and the
  // call goes on: its answer is saved, not committed; resume commits it without sending anything again.
  h.provider.script = () => ({ content: "# Source Resolution / Source Digest\n\nAnswer after the check.\n", hold: new Promise(() => undefined) });
  await panel.getByRole("button", { name: "Retry with a new call after checking", exact: true }).click();
  const retry = await untilView(h, taskId, value => value.openCall?.timer?.running === true && value.openCall.callId !== after.openCall.callId, "a new call in flight after the check");
  assert.equal(h.provider.calls.length, stopCalls + 1, "one new call, by the user's choice");
  // Typed as the composer allows while a call runs (Send is enabled for pause and stop; M6 review).
  assert.equal(await send(h, "pause"), 200);
  assert.equal((await view(h, taskId)).engine.control.request, "pause", "the pause is saved at once");
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal((await view(h, taskId)).openCall?.timer?.running, true, "a pause does not interrupt the call");
  assert.equal(h.provider.calls.at(-1).aborted, false);
  h.provider.releaseAll();
  const paused = await untilView(h, taskId, value => value.engine.machine.kind === "waiting_user" && value.engine.machine.reason === "user_paused", "paused after the answer arrived");
  assert.equal(paused.deliveries.length, delivered, "the answer was saved, not committed");
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you · paused");
  const callsBeforeResume = h.provider.calls.length;
  await send(h, "resume");
  await untilView(h, taskId, value => value.deliveries.length === delivered + 1 && !value.engine.busy, "the saved answer committed on resume");
  assert.equal(h.provider.calls.length, callsBeforeResume, "resume used the saved answer; nothing was sent again");
  record.typedPause = { retryCall: retry.openCall.callId, afterStopResume: after.engine.machine, callsBefore: stopCalls, callsAfter: h.provider.calls.length };
  record.checkpoints.push(`resume after the Stop button gives ${after.engine.machine.kind} (${after.engine.machine.cause}) with its three exits on the pause panel and never re-sends the aborted call; after the retry exit a typed pause keeps the call, saves its answer uncommitted, and resume commits it without a resend`);
});

test("FP-R09 Stop during a program run cancels it; UI-24 (FP-R07, FP-R08): the program run's timer shows its record's start and deadline, +30m and +1h extend the run (executions/:execId/extend) once each without a resend", async () => {
  // M11a review fix batch 11 (finding idx 30): before, this case was skipped ("no program run in this build") although M11a runs
  // programs: the harness offered the source tools only. The stage's request asks for a program (write_file, then python); the fake
  // process runs until its tree is ended.
  const programs = h.programs;
  programs.script = () => ({ stdout: "iteration 1\n", exit: "hang" });
  const before = await view(h, taskId), calls = h.provider.calls.length, spawned = programs.spawnCount;
  assert.equal(before.engine.busy, false, "the run waits between stages (FP-R04)");
  const program = "print('iteration 1')\n";
  h.provider.script = call => (call.requestText.includes("## Tool rounds of this stage") ? { content: "Delivered after the program round (browser harness fixture).\n" }
    : { content: `A check program first.\n=== AP:TOOL-REQUESTS ===\n${JSON.stringify([{ tool: "write_file", path: "working/fp-r09.py", content: program }, { tool: "python", entrypoint: "working/fp-r09.py" }])}\n` });
  await send(h, "continue");
  const running = await untilView(h, taskId, value => value.programRuns?.length === 1 && Boolean(value.programRuns[0].launchedAt && value.programRuns[0].deadlineAt), "a program run in flight");
  const [run] = running.programRuns;
  assert.deepEqual([run.requestedBy, run.entrypoint, programs.running.length, programs.spawnCount], ["model", "working/fp-r09.py", 1, spawned + 1]);
  assert.match(run.execId, /^call-[0-9a-f-]{36}-op-\d{2,}$/);
  await untilPage(h, ".request-status", "Program run active");
  const check = async () => {
    const text = await timerText();
    const match = /^Program run active · (\d+:\d\d) elapsed · (\d+:\d\d) left$/.exec(text);
    assert.ok(match, text);
    const now = Date.now(), current = (await view(h, taskId)).programRuns[0];
    assert.ok(Math.abs(seconds(match[1]) - (now - Date.parse(run.launchedAt)) / 1000) <= 3, `elapsed ${text}`);
    assert.ok(Math.abs(seconds(match[2]) - (Date.parse(current.deadlineAt) - now) / 1000) <= 3, `left ${text} (deadline ${current.deadlineAt})`);
    return text;
  };
  const shown = await check();
  await h.screenshot("ui-24-program-timing", { locator: h.page.locator(".composer") });
  // +30m and +1h: the run's own route (the page's dispatch by kind program_execution), each once; nothing sent or started again.
  const deadline0 = Date.parse(run.deadlineAt);
  const extendRoute = `/api/v4/lightweight/tasks/${taskId}/executions/${run.execId}/extend`;
  const extend = async (name, total) => {
    const answered = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === extendRoute);
    await h.page.getByRole("button", { name, exact: true }).click();
    assert.equal((await answered).status(), 200, name);
    await untilView(h, taskId, value => Date.parse(value.programRuns?.[0]?.deadlineAt) === deadline0 + total, `${name} on the program run`);
  };
  await extend("+30m", 1_800_000);
  await extend("+1h", 5_400_000);
  assert.deepEqual((await view(h, taskId)).programRuns[0].extensions.map(item => item.additionalSeconds), [1800, 3600]);
  assert.deepEqual([h.provider.calls.length, programs.spawnCount], [calls + 1, spawned + 1], "no call sent and no program started again");
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".request-status", "Program run active");
  const afterReload = await check();

  // Stop: cancel ends the program's process tree; the run is returned as user cancelled and the run waits (user_stopped).
  const stopped_ = h.page.waitForResponse(response => response.request().method() === "POST" && /\/tasks\/[^/]+\/(cancel|pause|stop)$/.test(new URL(response.url()).pathname));
  await h.page.getByRole("button", { name: "Stop", exact: true }).click();
  const answer = await stopped_;
  assert.deepEqual([new URL(answer.url()).pathname, answer.status()], [`/api/v4/lightweight/tasks/${taskId}/cancel`, 200], "the Stop button sends cancel");
  const stopped = await untilView(h, taskId, value => !value.engine.busy && value.engine.machine.kind === "waiting_user", "the run waits after the Stop button");
  assert.deepEqual(stopped.engine.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.deepEqual([stopped.programRuns, programs.running.length, programs.terminatedPids.includes(programs.runs.at(-1).pid)], [[], 0, true], "the process tree was ended");
  const execution = JSON.parse(await fs.readFile(path.join(h.taskRoot(taskId), run.recordPath), "utf8"));
  assert.equal(execution.status, "cancelled");
  assert.deepEqual([stopped.deliveries.length, h.provider.calls.length, programs.spawnCount], [before.deliveries.length, calls + 1, spawned + 1], "nothing committed, sent or started again");
  await until(async () => (await h.page.locator(".request-timer").count()) === 0 && (await h.page.getByRole("button", { name: "Stop", exact: true }).count()) === 0,
    "the program timer and its Stop button are gone", 20_000);
  await h.screenshot("fp-r09-stop-program-run", { fullPage: true });
  record.programRun = { execId: run.execId.replace(/^call-[0-9a-f-]{36}/, "call-*"), shown, afterReload, extensions: [1800, 3600], executionStatus: execution.status, machine: stopped.engine.machine,
    route: new URL(answer.url()).pathname.replace(taskId, ":id") };
  record.checkpoints.push("a model's program run shows 'Program run active' with its record's start and deadline (UI-24); +30m and +1h extend the run once each through executions/:execId/extend (no resend, no new start); Stop sends cancel, ends the process tree, the run is recorded cancelled and waits (user_stopped); the timer and Stop are gone");
});

// AP-UX-001: the normal page has no Run settings, reviewer selector, limit/budget editor or Usage row.
// Backend fixtures still set budgets so actual technical-boundary behavior remains covered in the browser.
async function assertMinimalRunUI() {
  for (const selector of ["[data-lw-run-settings]", "[data-lw-usage]", "[data-lw-reviewer-model]", "[data-lw-limit-output]", "[data-lw-limit-transport]", "[data-lw-limit-budget]", "[data-lw-budget]"])
    assert.equal(await h.page.locator(selector).count(), 0, selector);
  for (const name of ["Reviewer model", "Context tokens", "Output tokens"])
    assert.equal(await h.page.getByLabel(name, { exact: true }).count(), 0, name);
  assert.equal(await h.page.getByRole("button", { name: "Save budget", exact: true }).count(), 0);
  assert.equal(await h.page.locator(".panel").filter({ hasText: "ChairAI" }).first().locator("select").count(), 1, "one ordinary ChairAI model selector");
  assert.equal(await h.page.locator(".conversation-header .header-stats .stat-card").count(), 4);
  assert.equal(await h.page.locator(".composer button[type=submit]").count(), 1, "Send remains the only composer submit");
}

// Observe the page's actual polling response, not an independent backend read, when no hidden accounting text is rendered.
async function untilPageView(id, predicate) {
  await h.page.waitForResponse(async response => response.request().method() === "GET"
    && new URL(response.url()).pathname === `/api/v4/lightweight/tasks/${id}` && predicate(await response.json()), { timeout: 20_000 });
  await h.waitIdle();
}

test("AP-UX-001: no Run settings or Usage; hidden budgets still stop before a call and the existing technical exit preserves accounting", async () => {
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  const id = await newProject(h);
  await uploadSyntheticSource(h, id);
  await assertMinimalRunUI();
  const saved = await h.service().setRunConfig(id, { requestLimit: 1, timeLimitMs: 7_200_000 });
  assert.equal(saved.ok, true);
  const beforeReload = JSON.parse(await fs.readFile(path.join(h.taskRoot(id), "control.json"), "utf8"));
  const mark = h.requests.length;
  await h.page.reload({ waitUntil: "networkidle" });
  await assertMinimalRunUI();
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(h.taskRoot(id), "control.json"), "utf8")), beforeReload, "reload does not rewrite hidden settings");
  assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "reading the hidden configuration sends no write");
  const calls = h.provider.calls.length;
  assert.equal(await send(h, "1"), 202);
  const first = await untilView(h, id, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1 delivered");
  assert.deepEqual([first.usage.calls.sent, first.usage.tokens.input + first.usage.tokens.output, first.usage.budget.requests.remaining], [1, 18, 0]);
  assert.equal(first.usage.cost.amount, null);
  assert.match(first.usage.cost.reasons.join("; "), /no price is declared for model browser-a/);
  await assertMinimalRunUI();
  const before = first.usage;
  assert.equal((await h.service().setRunConfig(id, { timeLimitMs: 7_200_001 })).ok, true);
  await send(h, "continue");
  await untilView(h, id, value => value.engine.machine.kind === "technical_pause" && value.engine.machine.cause === "hard_budget", "the hard budget reached");
  assert.equal(h.provider.calls.length, calls + 1, "hard budget creates no new call");
  const panel = h.page.locator("[data-lw-pause-panel]");
  await untilPage(h, "[data-lw-pause-panel]", "Technical pause · Hard budget reached.");
  assert.doesNotMatch(await panel.locator("p").first().innerText(), /· call /);
  await panel.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const fields = panel.getByRole("form", { name: "Adjust the budget fields" });
  assert.deepEqual(await fields.locator("input").evaluateAll(elements => elements.map(element => [element.closest("label").firstChild.textContent, element.value])),
    [["Budget · requests", "1"], ["Budget · cost", ""], ["Budget · time (minutes)", "120"]]);
  await fields.getByLabel("Budget · requests", { exact: true }).fill("");
  const exitMark = h.requests.length;
  const exited = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/v4/lightweight/tasks/${id}/exit`);
  await fields.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  assert.ok((await exited).status() < 300);
  const resumed = await untilView(h, id, value => value.deliveries.length === 2 && !value.engine.busy, "the run resumed and delivered the stage");
  assert.deepEqual(h.requests.slice(exitMark).filter(item => item.method !== "GET").map(item => `${item.method} ${item.path}`), [`POST /api/v4/lightweight/tasks/${id}/exit`]);
  assert.deepEqual([resumed.runConfig.requestLimit, resumed.runConfig.timeLimitMs], [null, 7_200_001], "untouched time stays exact to the millisecond");
  assert.deepEqual([resumed.usage.calls.sent, resumed.usage.tokens.input + resumed.usage.tokens.output], [before.calls.sent + 1, before.tokens.input + before.tokens.output + 18], "usage is never reset");
  assert.equal(await h.page.locator("[data-lw-pause-panel]").count(), 0);
  await assertMinimalRunUI();
  const header = h.page.locator(".conversation-header");
  await header.locator("h2").click();
  const rename = header.locator("input.conversation-title-input");
  await rename.fill("Test");
  await rename.press("Enter");
  await until(async () => (await header.locator("h2").count()) === 1 && (await header.locator("h2").innerText()).trim() === "Test" || null, "short title kept");
  await assertMinimalRunUI();
  await h.screenshot("minimal-run-ui-no-settings-no-usage", { fullPage: true });
  record.usageBudget = { before: { calls: before.calls.sent, tokens: before.tokens.input + before.tokens.output }, after: { calls: resumed.usage.calls.sent, tokens: resumed.usage.tokens.input + resumed.usage.tokens.output } };
  record.checkpoints.push("Run settings/reviewer/output/transport/budget editor and Usage absent before and after reload/delivery/rename; sole ChairAI selector and existing header/Send remain; hidden hard budget stops before dispatch; existing exit resumes once, retains precise time and cumulative accounting");
});

// M12a review fix batch 10 (recheck of findings 9 and 12; registered in ui-adaptation.md UI-10 and UI-02): a budget given in one currency
// is never read in another. The page's Save budget sends every input and the hard-budget exit sends its cost input as prefilled, and the
// engine keeps a cost value sent with the currency declared now; so a cost value set but not applied for its currency is prefilled with
// that currency ("12 JPY"), the reason is written under it, and an input left so is not sent; edited, it is restated in the one declared now.
test("hidden currency configuration and UI-02: original budget/reserve currencies remain intact; technical exit omits untouched cost, explicit cost update restates only that budget", async () => {
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  const id = await newProject(h);
  await uploadSyntheticSource(h, id);
  const price = { inputPerMillionTokens: 1, outputPerMillionTokens: 2 };
  assert.equal((await h.service().setRunConfig(id, { costLimit: 12, writingReserveCost: 5, modelPrices: { currency: "JPY", models: { "browser-a": price } } })).ok, true);
  assert.equal((await h.service().setRunConfig(id, { modelPrices: { currency: "USD", models: { "browser-a": price } } })).ok, true);
  const budgetReason = "the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget";
  const reserveReason = "the writing reserve of cost was given in JPY, and the prices are now declared in USD; restate the writing reserve of cost";
  await assertMinimalRunUI();
  const currencyBefore = await view(h, id);
  assert.deepEqual([currencyBefore.usage.costCurrency.budget.notApplied, currencyBefore.usage.costCurrency.reserve.notApplied], [budgetReason, reserveReason]);
  // Hidden configuration fixture changes no cost keys and retains both original currencies.
  assert.equal((await h.service().setRunConfig(id, { requestLimit: 1 })).ok, true);
  const kept = await view(h, id);
  assert.deepEqual([kept.runConfig.costLimit, kept.runConfig.costCurrency, kept.runConfig.writingReserveCost, kept.runConfig.writingReserveCostCurrency], [12, "JPY", 5, "JPY"]);
  // One stage reaches the request budget; the exit prefills the cost budget in JPY with the reason and leaves it out unless edited.
  assert.equal(await send(h, "1"), 202);
  await untilView(h, id, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1 delivered");
  await send(h, "continue");
  await untilView(h, id, value => value.engine.machine.kind === "technical_pause" && value.engine.machine.cause === "hard_budget", "the hard budget reached");
  const panel = h.page.locator("[data-lw-pause-panel]");
  await untilPage(h, "[data-lw-pause-panel]", "Technical pause · Hard budget reached.");
  await panel.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const fields = panel.getByRole("form", { name: "Adjust the budget fields" });
  assert.equal(await fields.getByLabel("Budget · cost (USD)", { exact: true }).inputValue(), "12 JPY");
  assert.equal(await fields.locator('[data-lw-budget-not-applied="cost"]').innerText(), `Cannot be applied: ${budgetReason}`);
  await h.screenshot("ui-02-hard-budget-cost-in-another-currency", { locator: panel });
  await fields.getByLabel("Budget · requests", { exact: true }).fill("");
  const exited = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/v4/lightweight/tasks/${id}/exit`);
  await fields.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const exitAnswer = await exited;
  assert.ok(exitAnswer.status() < 300);
  assert.equal("costLimit" in exitAnswer.request().postDataJSON(), false, "the exit sends no cost budget");
  const resumed = await untilView(h, id, value => value.deliveries.length === 2 && !value.engine.busy, "the run resumed and delivered the stage");
  assert.deepEqual([resumed.runConfig.requestLimit, resumed.runConfig.costLimit, resumed.runConfig.costCurrency], [null, 12, "JPY"]);
  // An explicit backend update restates the cost, without restating the reserve.
  assert.equal((await h.service().setRunConfig(id, { costLimit: 12 })).ok, true);
  const after = await untilView(h, id, value => value.runConfig.costCurrency === "USD", "the cost budget restated in USD");
  assert.deepEqual([after.runConfig.costLimit, after.usage.budget.cost.applies, after.runConfig.writingReserveCost, after.runConfig.writingReserveCostCurrency], [12, true, 5, "JPY"]);
  await assertMinimalRunUI();
  record.costCurrency = { fixtureBudgetKeys: ["requestLimit"], exitSentCost: false, restated: [after.runConfig.costLimit, after.runConfig.costCurrency] };
  record.checkpoints.push("Hidden budget/reserve retain JPY while prices are USD; existing technical exit shows true currency/reason and sends no untouched cost; an explicit fixture cost update restates only that budget; Run settings and Usage stay absent");
});

// M12a review fix batch 11 (registered in ui-adaptation.md UI-02): the Adjust the budget form takes its prefills when it opens. A change
// of the declared currency while it is open (here through the service; the page's next poll shows it) prefills it again: the pause panel
// keys the form on usage.costCurrency.budget.notApplied, as Run settings keys the budget form. Before, the form kept the prefill "12" of a
// budget given in USD, and submitting it with only the request budget cleared re-saved the cost budget as 12 JPY.
test("UI-02 (M12a review fix batch 11): the Adjust the budget form is prefilled again when the declared currency changes while it is open, so its cost budget left as prefilled is not re-saved in the new currency", async () => {
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  const id = await newProject(h);
  await uploadSyntheticSource(h, id);
  const price = { inputPerMillionTokens: 1, outputPerMillionTokens: 2 };
  assert.equal((await h.service().setRunConfig(id, { requestLimit: 1, costLimit: 12, modelPrices: { currency: "USD", models: { "browser-a": price } } })).ok, true);
  assert.equal(await send(h, "1"), 202);
  await untilView(h, id, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1 delivered");
  await send(h, "continue");
  await untilView(h, id, value => value.engine.machine.kind === "technical_pause" && value.engine.machine.cause === "hard_budget", "the hard budget reached");
  const panel = h.page.locator("[data-lw-pause-panel]");
  await untilPage(h, "[data-lw-pause-panel]", "Technical pause · Hard budget reached.");
  await panel.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const fields = panel.getByRole("form", { name: "Adjust the budget fields" });
  assert.equal(await fields.getByLabel("Budget · cost (USD)", { exact: true }).inputValue(), "12", "applied in the currency declared: prefilled as the number");
  assert.equal(await fields.locator('[data-lw-budget-not-applied="cost"]').count(), 0);
  // The prices are now declared in JPY while the form is open: the form is prefilled again with the budget in its own currency and the reason.
  assert.equal((await h.service().setRunConfig(id, { modelPrices: { currency: "JPY", models: { "browser-a": price } } })).ok, true);
  const reason = "the cost budget was given in USD, and the prices are now declared in JPY; restate the cost budget";
  const cost = fields.getByLabel("Budget · cost (JPY)", { exact: true });
  await until(async () => (await cost.count()) === 1 && (await cost.inputValue()) === "12 USD" || null, "the open form prefilled again in the cost budget's own currency", 20_000);
  assert.equal(await fields.locator('[data-lw-budget-not-applied="cost"]').innerText(), `Cannot be applied: ${reason}`);
  await h.screenshot("ui-02-hard-budget-currency-changed-while-open", { locator: panel });
  // Only the request budget cleared: the exit sends no cost budget, which keeps USD (before: costLimit 12, saved as 12 JPY).
  await fields.getByLabel("Budget · requests", { exact: true }).fill("");
  const exited = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/v4/lightweight/tasks/${id}/exit`);
  await fields.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const exitAnswer = await exited;
  assert.ok(exitAnswer.status() < 300);
  assert.equal("costLimit" in exitAnswer.request().postDataJSON(), false, "the exit sends no cost budget");
  const resumed = await untilView(h, id, value => value.deliveries.length === 2 && !value.engine.busy, "the run resumed and delivered the stage");
  assert.deepEqual([resumed.runConfig.requestLimit, resumed.runConfig.costLimit, resumed.runConfig.costCurrency, resumed.usage.budget.cost.applies], [null, 12, "USD", false]);
  record.currencyChangedWhileOpen = { prefilledAgain: "12 USD", exitSentCost: false, kept: [resumed.runConfig.costLimit, resumed.runConfig.costCurrency] };
  record.checkpoints.push("UI-02 (review fix batch 11): with Adjust the budget open (cost budget 12 given in USD, prefilled '12'), the prices declared in JPY through the service: the open form is prefilled again as '12 USD' with the reason; submitted with only the request budget cleared it sends no cost value, so the cost budget stays 12 USD (not applied)");
});

/**
 * Holds the page's reads of one task's view (GET /api/v4/lightweight/tasks/<id>) until released (M12a review fix batch 11, recheck), so
 * the page cannot learn of a change made meanwhile: what a form holds is what it took before the change. held resolves when one read is
 * held (the page polls one read at a time, so none is then in flight); release lets it through to the server and stops holding once
 * every request this handler took is passed on. A route of the browser context, registered after the harness's own, so it runs first
 * and falls back to it (with a page route instead, the harness's route was reached a second time for the held request, after it had
 * been let through: "Route is already handled!").
 */
async function holdViewReads(taskId) {
  const viewPath = `/api/v4/lightweight/tasks/${taskId}`;
  let open, heldOne;
  const released = new Promise(resolve => { open = resolve; });
  const held = new Promise(resolve => { heldOne = resolve; });
  const taken = [];
  const matches = url => url.pathname === viewPath;
  const handler = route => {
    const passed = (async () => {
      if (route.request().method() === "GET") { heldOne(); await released; }
      await route.fallback();
    })();
    taken.push(passed);
    return passed;
  };
  await h.context.route(matches, handler);
  return { held, release: async () => { open(); await Promise.all(taken); await h.context.unroute(matches, handler); } };
}

// M12a review fix batch 11, recheck (registered in ui-adaptation.md UI-02): the form is prefilled again only with the page's next poll
// (every 5 s while paused). Before, a form submitted before that poll still sent its cost input as prefilled ("12"), which the service
// saved in the currency declared at saving (12 JPY); Save budget likewise. Now Save budget and Adjust the budget send a cost input only
// when it is edited. The page's view reads are held here, so the change is certainly not polled before the submission.
test("UI-02: with page reads held across a currency change, the existing budget exit never resaves an untouched historical cost; hidden time update also preserves it", async () => {
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  const id = await newProject(h);
  await uploadSyntheticSource(h, id);
  const price = { inputPerMillionTokens: 1, outputPerMillionTokens: 2 };
  const declare = async currency => assert.equal((await h.service().setRunConfig(id, { modelPrices: { currency, models: { "browser-a": price } } })).ok, true);
  assert.equal((await h.service().setRunConfig(id, { requestLimit: 1, costLimit: 12, modelPrices: { currency: "USD", models: { "browser-a": price } } })).ok, true);
  await assertMinimalRunUI();
  // The removed Save budget editor is not simulated; its retained serializer has independent frontend coverage.
  await declare("JPY");
  assert.equal((await h.service().setRunConfig(id, { timeLimitMs: 7_200_000 })).ok, true);
  const kept = await view(h, id);
  assert.deepEqual([kept.runConfig.costLimit, kept.runConfig.costCurrency, kept.usage.budget.cost.applies], [12, "USD", false]);
  let gate;
  // Adjust the budget: the cost budget applies again (USD declared), the request budget is reached, the form opens prefilled "12".
  await declare("USD");
  assert.equal(await send(h, "1"), 202);
  await untilView(h, id, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1 delivered");
  await send(h, "continue");
  await untilView(h, id, value => value.engine.machine.kind === "technical_pause" && value.engine.machine.cause === "hard_budget", "the hard budget reached");
  const panel = h.page.locator("[data-lw-pause-panel]");
  await untilPage(h, "[data-lw-pause-panel]", "Technical pause · Hard budget reached.");
  await assertMinimalRunUI();
  await panel.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const fields = panel.getByRole("form", { name: "Adjust the budget fields" });
  assert.equal(await fields.getByLabel("Budget · cost (USD)", { exact: true }).inputValue(), "12", "applied in USD: prefilled as the number");
  gate = await holdViewReads(id);
  await gate.held;
  await declare("JPY");
  await fields.getByLabel("Budget · requests", { exact: true }).fill("");
  assert.equal(await fields.getByLabel("Budget · cost (USD)", { exact: true }).inputValue(), "12", "the form still holds the prefill taken before the change");
  const exited = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/v4/lightweight/tasks/${id}/exit`);
  await fields.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const exitAnswer = await exited;
  await gate.release();
  assert.ok(exitAnswer.status() < 300);
  const exitBody = exitAnswer.request().postDataJSON();
  assert.equal("costLimit" in exitBody, false, `the exit sends no cost budget left as prefilled: ${JSON.stringify(exitBody)}`);
  const resumed = await untilView(h, id, value => value.deliveries.length === 2 && !value.engine.busy, "the run resumed and delivered the stage");
  assert.deepEqual([resumed.runConfig.requestLimit, resumed.runConfig.costLimit, resumed.runConfig.costCurrency, resumed.usage.budget.cost.applies], [null, 12, "USD", false],
    "Adjust the budget: never re-saved as 12 JPY");
  record.notPolledYet = { fixtureUpdateKeys: ["timeLimitMs"], exitBody: Object.keys(exitBody).sort(), kept: [resumed.runConfig.costLimit, resumed.runConfig.costCurrency] };
  record.checkpoints.push("UI-02: with page reads held while prices change to JPY, Adjust the budget sends no untouched cost; historical USD remains unchanged; hidden narrow time update also preserves currency; no Run settings or Usage row");
});

// M12a review fix batch 11, recheck (registered in ui-adaptation.md UI-02): the batch 11 key opened again every form the pause panel
// opens. Now only a form with a cost input is keyed on the cost budget's currency state (lightweightExitFormKey), and a view that cannot
// read control.json does not change that state (lightweightCostBudgetState). Before: the manual answer's text was lost with a currency
// change, and Adjust the budget was opened again, with empty prefills, by a poll that could not read control.json, and again after it.
test("UI-02 (M12a review fix batch 11, recheck): only Adjust the budget is opened again when the cost budget's currency state changes; the manual answer's form keeps its text across a currency change, and Adjust the budget keeps its edits across a view that cannot read control.json", async () => {
  const price = { inputPerMillionTokens: 1, outputPerMillionTokens: 2 };
  // A call whose outcome is unknown (stopped in flight, then resumed): its pause offers Import a manual answer for this call.
  h.provider.script = () => ({ content: "Held answer. Browser harness fixture; not a scientific result.\n", hold: new Promise(() => undefined) });
  const id = await newProject(h);
  await uploadSyntheticSource(h, id);
  const declare = async (taskId, currency) => assert.equal((await h.service().setRunConfig(taskId, { modelPrices: { currency, models: { "browser-a": price } } })).ok, true);
  assert.equal((await h.service().setRunConfig(id, { costLimit: 12, modelPrices: { currency: "USD", models: { "browser-a": price } } })).ok, true);
  assert.equal(await send(h, "1"), 202);
  await untilView(h, id, value => value.openCall?.timer?.running === true, "a call in flight");
  await h.page.getByRole("button", { name: "Stop", exact: true }).click();
  await untilView(h, id, value => !value.engine.busy && value.engine.machine.kind === "waiting_user" && value.engine.machine.reason === "user_stopped", "the run waits after Stop");
  h.provider.releaseAll();
  await h.waitIdle();
  await send(h, "resume");
  await untilView(h, id, value => value.engine.machine.kind === "technical_pause" && value.engine.machine.cause === "call_outcome_unknown", "the call's outcome unknown");
  const panel = h.page.locator("[data-lw-pause-panel]");
  await untilPage(h, "[data-lw-pause-panel]", "Technical pause · Call outcome unknown");
  await assertMinimalRunUI();
  await panel.getByRole("button", { name: "Import a manual answer for this call", exact: true }).click();
  const manual = panel.getByRole("form", { name: "Import a manual answer for this call fields" });
  const answer = "# Reference Intake\n\nA complete answer typed by the user while the form is open. Browser harness fixture; not a scientific result.\n";
  // The textarea by its tag: once typed into, its label's text holds the answer too (React keeps a controlled textarea's defaultValue).
  const answerInput = manual.locator("textarea");
  await answerInput.fill(answer);
  const callId = await manual.getByLabel("Call ID", { exact: true }).inputValue();
  assert.ok(callId, "the call ID is prefilled");
  await manual.evaluate(element => { element.lwSameForm = true; });
  // The prices are now declared in JPY: the cost budget given in USD is not applied, and the page's next poll shows it.
  await declare(id, "JPY");
  await untilPageView(id, value => value.usage?.costCurrency?.budget.notApplied?.includes("given in USD"));
  await h.waitIdle();
  assert.equal(await answerInput.inputValue(), answer, "the typed answer is kept (before: the form was opened again, empty)");
  assert.equal(await manual.getByLabel("Call ID", { exact: true }).inputValue(), callId);
  assert.equal(await manual.evaluate(element => element.lwSameForm === true), true, "the same form: not opened again");
  await h.screenshot("ui-02-manual-answer-kept-across-currency-change", { locator: panel });
  await manual.getByRole("button", { name: "Cancel", exact: true }).click();
  // Adjust the budget with an edit, over one poll whose view cannot read control.json and the poll after it.
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  const second = await newProject(h);
  await uploadSyntheticSource(h, second);
  assert.equal((await h.service().setRunConfig(second, { requestLimit: 1, costLimit: 12 })).ok, true);
  await declare(second, "USD");
  assert.equal(await send(h, "1"), 202);
  await untilView(h, second, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1 delivered");
  await send(h, "continue");
  await untilView(h, second, value => value.engine.machine.kind === "technical_pause" && value.engine.machine.cause === "hard_budget", "the hard budget reached");
  const reason = "the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget";
  await untilPage(h, "[data-lw-pause-panel]", "Technical pause · Hard budget reached.");
  await untilPageView(second, value => value.usage?.costCurrency?.budget.notApplied === reason);
  await panel.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const fields = panel.getByRole("form", { name: "Adjust the budget fields" });
  const requests = fields.getByLabel("Budget · requests", { exact: true });
  // By place, not by label: the label names the currency the view gives, whatever a poll brings.
  const cost = fields.locator("input").nth(1);
  assert.deepEqual([await requests.inputValue(), await fields.getByLabel("Budget · cost (USD)", { exact: true }).inputValue()], ["1", "12 JPY"]);
  await requests.fill("3");
  await fields.evaluate(element => { element.lwSameForm = true; });
  const controlPath = path.join(h.taskRoot(second), "control.json");
  const control = await fs.readFile(controlPath);
  await fs.writeFile(controlPath, "{");
  try {
    await untilPageView(second, value => Boolean(value.usage?.budgetUnreadable));
    assert.deepEqual([await requests.inputValue(), await cost.inputValue(), await fields.evaluate(element => element.lwSameForm === true)], ["3", "12 JPY", true],
      "a view that cannot read control.json opens no form again (before: opened with its empty prefills)");
  } finally { await fs.writeFile(controlPath, control); }
  await untilPageView(second, value => value.usage?.costCurrency?.budget.notApplied === reason);
  assert.deepEqual([await requests.inputValue(), await cost.inputValue(), await fields.evaluate(element => element.lwSameForm === true)], ["3", "12 JPY", true],
    "nor does the next view that can (the same currency state as before)");
  assert.equal(await fields.locator('[data-lw-budget-not-applied="cost"]').innerText(), `Cannot be applied: ${reason}`);
  const exited = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/v4/lightweight/tasks/${second}/exit`);
  await fields.getByRole("button", { name: "Adjust the budget", exact: true }).click();
  const exitAnswer = await exited;
  assert.ok(exitAnswer.status() < 300);
  const exitBody = exitAnswer.request().postDataJSON();
  assert.deepEqual([exitBody.requestLimit, "costLimit" in exitBody], [3, false], JSON.stringify(exitBody));
  const resumed = await untilView(h, second, value => value.deliveries.length === 2 && !value.engine.busy, "the run resumed and delivered the stage");
  assert.deepEqual([resumed.runConfig.requestLimit, resumed.runConfig.costLimit, resumed.runConfig.costCurrency], [3, 12, "JPY"]);
  record.formsKept = { manualAnswerKept: true, callId, adjustEditKept: "3", exitBody: Object.keys(exitBody).sort() };
  record.checkpoints.push("UI-02 (review fix batch 11, recheck): the Import a manual answer for this call form keeps its typed answer and call ID (the same form) when the prices are declared in JPY and the page's poll shows the cost budget not applied; Adjust the budget (cost '12 JPY' not applied, request budget edited to 3) stays the same form with its edit over a poll whose view cannot read control.json and the poll after it, and sends requestLimit 3 and no cost value");
});

test("stage active time accumulates separate call intervals and redo, survives reload/restart, and does not replace Request active", async t => {
  await h.gotoApp();
  const baselineCalls = h.provider.calls.length;
  h.provider.script = (_call, number) => number === baselineCalls + 1
    ? { content: '=== AP:TOOL-REQUESTS ===\n[{"tool":"list_files","path":"."}]\n' }
    : { content: "Offline accumulated-timing delivery.", hold: new Promise(() => undefined) };
  t.after(() => h.provider.releaseAll());
  const id = await newProject(h);
  await uploadSyntheticSource(h, id);
  // The accepted stage step can return before the first timer is ready. Hold the
  // separate Projects refresh to make sure the running task can still update.
  const advanceUrl = `**/api/v4/lightweight/tasks/${id}/advance`;
  const projectsUrl = "**/api/v4/lightweight/tasks";
  let releaseProjects;
  const projectsReleased = new Promise(resolve => { releaseProjects = resolve; });
  await h.page.route(advanceUrl, async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, view: { ...body.view, openCall: null } } });
  }, { times: 1 });
  await h.page.route(projectsUrl, async route => {
    await projectsReleased;
    await route.continue();
  });
  let active;
  try {
    assert.equal(await send(h, "1"), 202);
    active = await untilView(h, id, value => value.openCall?.timer?.running && h.provider.calls.length === baselineCalls + 2, "second call in the same stage");
    await untilPage(h, ".request-timer", /^Request active · \d+:\d\d elapsed · \d+:\d\d left$/, 8000);
  } finally {
    releaseProjects();
    await h.page.unroute(projectsUrl);
    await h.page.unroute(advanceUrl);
  }
  const metas = await Promise.all((await fs.readdir(path.join(h.taskRoot(id), "calls"))).map(async callId => ({
    file: path.join(h.taskRoot(id), "calls", callId, "meta.json"),
    meta: JSON.parse(await fs.readFile(path.join(h.taskRoot(id), "calls", callId, "meta.json"), "utf8")),
  })));
  const first = metas.find(item => item.meta.callId !== active.openCall.callId && item.meta.status === "received");
  assert.ok(first, "the first request really ended and led to the second request through a tool round");
  // Synthetic fixture only: give the closed first call a deterministic 20-second interval, so a
  // sub-second machine cannot make the distinct request/stage displays accidentally indistinguishable.
  const sample = Date.now();
  first.meta.preparedAt = new Date(sample - 36_000).toISOString();
  first.meta.history.find(item => item.status === "prepared").at = first.meta.preparedAt;
  first.meta.history.find(item => item.status === "sent").at = new Date(sample - 35_000).toISOString();
  first.meta.endedAt = new Date(sample - 15_000).toISOString();
  await fs.writeFile(first.file, `${JSON.stringify(first.meta, null, 2)}\n`);
  const assertDistinct = async () => {
    await untilPage(h, ".request-status", "Request active");
    await until(async () => {
      const inline = await h.page.locator(".send-adjacent-timer").innerText();
      const current = await timerText();
      const stageMatch = /^Elapsed (\d+:\d\d)$/.exec(inline), requestMatch = /^Request active · (\d+:\d\d) elapsed · (\d+:\d\d) left$/.exec(current);
      return stageMatch && requestMatch && seconds(stageMatch[1]) >= seconds(requestMatch[1]) + 18 ? { inline, current } : null;
    }, "the accumulated stage time is distinct from this request's elapsed time");
    assert.match(await h.page.locator(".send-adjacent-timer").getAttribute("title"), /Reference Intake.*accumulated active time.*excludes waits/);
  };
  await h.page.reload({ waitUntil: "networkidle" });
  await assertDistinct();
  await h.screenshot("stage-elapsed-vs-request-active", { locator: h.page.locator(".composer") });
  h.provider.releaseAll();
  const beforeRedo = await untilView(h, id, value => value.deliveries.length === 1 && !value.engine.busy, "the stage delivered after two requests");
  await h.waitIdle();
  await untilPage(h, ".message-list", "Type 2 and Send to redo Reference Intake");
  assert.equal(await send(h, "2"), 202);
  await untilView(h, id, value => value.openCall?.timer?.running && h.provider.calls.length === baselineCalls + 3, "redo request held");
  await h.page.reload({ waitUntil: "networkidle" });
  await assertDistinct();
  h.provider.releaseAll();
  const redone = await untilView(h, id, value => value.deliveries.length === 1 && value.redo.done.length === 1 && !value.engine.busy, "redo delivered");
  await h.waitIdle();
  assert.ok(redone.stageTiming.knownMs >= beforeRedo.stageTiming.knownMs, "redo preserves the earlier stage time");
  assert.equal(redone.stageTiming.unmeasured, 0);
  const callsBeforeRestart = h.provider.calls.length;
  await h.restartBackend();
  await h.page.reload({ waitUntil: "networkidle" });
  const restored = await view(h, id);
  assert.equal(restored.stageTiming.knownMs, redone.stageTiming.knownMs);
  assert.equal(restored.stageTiming.running, false);
  const expected = `Elapsed ${Math.floor(restored.stageTiming.knownMs / 60_000)}:${String(Math.floor(restored.stageTiming.knownMs / 1_000) % 60).padStart(2, "0")}`;
  await untilPage(h, ".send-adjacent-timer", expected);
  assert.equal(h.provider.calls.length, callsBeforeRestart, "reload/restart reads do not dispatch a request");
  assert.equal(restored.runConfig.autoInThisProcess, false);
  record.stageElapsed = { stageId: restored.stageTiming.stageId, knownMs: restored.stageTiming.knownMs, ownCalls: restored.task.requestCount, syntheticFirstSpanMs: 20_000 };
  record.checkpoints.push("Reference Intake: Request active appears without reload when the accepted response lacks a timer and Projects refresh is pending; two loopback calls separated by a real tool round, deterministic synthetic first span 20s, redo adds without refund; reload/restart retain saved stage elapsed and do not dispatch");
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
});

test("no page error, no request outside the origin, no backend request outside loopback", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});
