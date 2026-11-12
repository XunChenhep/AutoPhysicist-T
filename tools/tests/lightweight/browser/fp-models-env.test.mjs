// Browser layer, feature list groups M and E (FP-M01, FP-M03, FP-M04, FP-M06, FP-E01, FP-E02, FP-E03, FP-E04) and
// interface item UI-02 for a frontend/backend release mismatch (technical pause identity_mismatch, its exits, and
// the later record in run/events.jsonl). Flag on, one legacy task, two registered models.
/* global document, DataTransfer, DragEvent */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { REPO, startBrowserHarness, strictManifest, until, writeResult } from "./harness.ts";
import { WORKSPACE_PAGES, openWorkspacePage, currentSessionId, newProject, openProject, pageReady, send, untilPage, untilView, uploadSyntheticSource, view } from "./steps.ts";

let h, taskId;
const record = { file: "fp-models-env", checkpoints: [] };
before(async () => { h = await startBrowserHarness({ flag: true, legacy: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }, { id: "browser-b", label: "Browser B" }], label: "models-env" }); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, catalogReads: h.provider.catalogReads, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-models-env", record);
  await h.close();
});
const writes = mark => h.requests.slice(mark).filter(item => item.method !== "GET").map(item => `${item.method} ${item.path} ${item.status}`);
const modelIds = async () => (await (await h.page.request.get(`${h.origin}/api/v4/workspace/config`)).json()).models.map(model => model.id);
const assertWorkspaceShell = async () => {
  const shell = h.page.locator(".codex-shell.dashboard-shell");
  assert.equal(await shell.count(), 1, "the workspace shell remains mounted during startup and failure");
  assert.deepEqual(await h.page.locator(".workspace-navigation").getByRole("button").allInnerTexts(), [...WORKSPACE_PAGES]);
  assert.match(await shell.getAttribute("data-theme"), /^(night|day)$/);
  assert.match(await shell.getAttribute("data-appearance-preference"), /^(system|night|day)$/);
  assert.equal(await h.page.getByRole("combobox", { name: "Appearance", exact: true }).isVisible(), true);
};

test("FP-E03 startup connects, retries and lists lw tasks without calls", async () => {
  h.setConfigFailures(2);
  await h.page.goto(h.origin);
  await untilPage(h, ".workspace-global-message > .panel[role=status]", "The local server is still starting or reconnecting.");
  await assertWorkspaceShell();
  await pageReady(h);
  assert.equal(await h.page.locator('.workspace-global-message > .panel[role="status"][aria-live="polite"]').count(), 0);
  assert.equal(await h.page.getByRole("button", { name: "New Project", exact: true }).isEnabled(), true);
  await assertWorkspaceShell();
  assert.equal(await h.page.locator(".error-banner").count(), 0);
  taskId = await newProject(h);
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".projects-panel", "· Lightweight");
  await assertWorkspaceShell();
  assert.equal(h.provider.calls.length, 0, "startup and listing make no call");
  record.checkpoints.push("two 503 answers: the page shows its retry notice, then connects and lists the lw task; no call");
});

test("FP-M01 selected ChairAI is the model recorded on the next lw call (a legacy task only changes the local selection)", async () => {
  await openWorkspacePage(h, "Models");
  const selected = h.page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith(`/tasks/${taskId}/run-config`));
  await h.page.locator(".panel select").first().selectOption("browser-b");
  assert.equal((await selected).status(), 200);
  assert.equal((await view(h, taskId)).runConfig.modelId, "browser-b");
  await uploadSyntheticSource(h, taskId);
  await send(h, "continue");
  const delivered = await untilView(h, taskId, value => value.deliveries.length === 1 && !value.engine.busy, "delivered");
  const calls = await fs.readdir(path.join(h.taskRoot(taskId), "calls"));
  const meta = JSON.parse(await fs.readFile(path.join(h.taskRoot(taskId), "calls", calls[0], "meta.json"), "utf8"));
  assert.equal(meta.model.id, "browser-b");
  assert.equal(h.provider.calls[0].model, "browser-b-provider-name");
  assert.equal(delivered.runConfig.modelId, "browser-b");
  // On a legacy task the choice is local only: nothing is written (the legacy task is read-only).
  await openProject(h, "Legacy v4 task (synthetic)");
  await until(() => currentSessionId(h) === h.legacyIds.session, "legacy open");
  await openWorkspacePage(h, "Models");
  const mark = h.requests.length;
  await h.page.locator(".panel select").first().selectOption("browser-a");
  await until(async () => (await h.page.locator(".panel select").first().inputValue()) === "browser-a", "local selection");
  await h.page.waitForTimeout(500);
  assert.deepEqual(writes(mark), [], "no write for a legacy task");
  record.modelSelectionDiagnostics = { requests: h.requests.slice(mark), banners: await h.page.locator(".error-banner").allInnerTexts() };
  assert.equal(await h.page.locator(".error-banner").count(), 0, `no 409 shown: ${record.modelSelectionDiagnostics.banners.join(" | ")}`);
  await openProject(h, "New research task");
  record.checkpoints.push("ChairAI Browser B -> PUT run-config; the next call's meta.json model is browser-b; on a legacy task the choice changes only the page (no write, no 409)");
});

test("FP-M03 registry add, edit and delete behave as M1 baseline with flag on", async () => {
  await openWorkspacePage(h, "Models");
  const mark = h.requests.length;
  h.page.on("dialog", dialog => { if (/^Delete this model config/.test(dialog.message())) void dialog.accept(); });
  await h.page.getByLabel("Provider", { exact: true }).selectOption("ollama");
  await h.page.getByLabel("Display name", { exact: true }).fill("Release smoke model");
  await h.page.getByLabel("Base URL", { exact: true }).fill(`${h.provider.base}/never-inference`);
  await h.page.getByLabel("Model ID", { exact: true }).fill("release-smoke-no-inference");
  await h.page.locator(".model-form").getByRole("button", { name: "Add Model", exact: true }).click();
  await until(async () => (await modelIds()).length === 3, "added");
  await h.page.locator(".registry-card").filter({ hasText: "Release smoke model" }).getByRole("button", { name: "Edit", exact: true }).click();
  await h.page.getByLabel("Display name", { exact: true }).fill("Release smoke edited model");
  await h.page.getByRole("button", { name: "Save Model", exact: true }).click();
  await until(async () => (await (await h.page.request.get(`${h.origin}/api/v4/workspace/config`)).json()).models.some(model => model.label === "Release smoke edited model"), "edited");
  await h.page.locator(".registry-card").filter({ hasText: "Release smoke edited model" }).getByRole("button", { name: "Delete", exact: true }).click();
  await until(async () => (await modelIds()).length === 2, "deleted");
  const sequence = writes(mark).filter(line => line.startsWith("POST /api/models "));
  // M1 Q1 receipt (release-browser-smoke-fresh-clone): the registry steps are three POST /api/models writes, each 200, in this order.
  const m1 = JSON.parse(await fs.readFile(path.join(REPO, "output", "lightweight-impl", "M1", "qa", "release-browser-smoke-fresh-clone", "browser-smoke-receipt.json"), "utf8"));
  const m1Registry = m1.writes.filter(write => write.path === "/api/models").map(write => `${write.method} ${write.path} ${write.status}`);
  assert.deepEqual(sequence, m1Registry);
  assert.equal(await h.page.getByLabel("Context tokens", { exact: true }).count(), 0);
  assert.equal(await h.page.getByLabel("Output tokens", { exact: true }).count(), 0);
  assert.equal(h.provider.calls.length, 1, "no inference call from the registry");
  record.registryWrites = sequence;
  record.checkpoints.push("registry add/edit/delete with flag on: three POST /api/models 200 as in the M1 receipt; no Context/Output tokens inputs; no inference");
});

test("FP-M04 drag reorder persists registry order after reload", async () => {
  await openWorkspacePage(h, "Models");
  assert.deepEqual(await modelIds(), ["browser-a", "browser-b"]);
  const saved = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/models");
  // HTML5 drag and drop as the browser fires it: dragstart on B, then dragover and drop on A (React state settles between events).
  const fire = (label, type) => h.page.evaluate(([name, eventType]) => {
    const card = Array.from(document.querySelectorAll(".registry-card")).find(element => element.querySelector("strong")?.textContent === name);
    globalThis.__apDrag ??= new DataTransfer();
    card.dispatchEvent(new DragEvent(eventType, { bubbles: true, cancelable: true, dataTransfer: globalThis.__apDrag }));
  }, [label, type]);
  await fire("Browser B", "dragstart");
  await h.page.waitForTimeout(100);
  await fire("Browser A", "dragover");
  await h.page.waitForTimeout(100);
  await fire("Browser A", "drop");
  await fire("Browser B", "dragend");
  assert.equal((await saved).status(), 200);
  await h.page.reload({ waitUntil: "networkidle" });
  await openWorkspacePage(h, "Models");
  assert.deepEqual(await modelIds(), ["browser-b", "browser-a"]);
  assert.deepEqual((await h.page.locator(".registry-card strong").allInnerTexts()), ["Browser B", "Browser A"]);
  assert.equal((await view(h, taskId)).runConfig.modelId, "browser-b", "reordering does not change the task's recorded model");
  record.checkpoints.push("drag Browser B onto Browser A -> POST /api/models; after a reload the order is B, A; the task's model is unchanged");
});

test("FP-M06 Check queries only the entered loopback base URL", async () => {
  await openWorkspacePage(h, "Models");
  const reads = h.provider.catalogReads.length;
  await h.page.getByRole("button", { name: "Reset", exact: true }).click();
  await h.page.getByLabel("Provider", { exact: true }).selectOption("openai-compatible");
  await h.page.getByLabel("Base URL", { exact: true }).fill(h.provider.base);
  await h.page.getByLabel("API key", { exact: true }).fill("sk-browser-check-0000");
  const fetched = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/models/fetch");
  await h.page.getByRole("button", { name: "Check", exact: true }).click();
  assert.equal((await fetched).status(), 200);
  assert.equal(h.provider.catalogReads.length, reads + 1, "exactly one catalog read, at the entered loopback URL");
  assert.deepEqual(h.blockedBackend, [], "no other address was contacted");
  record.checkpoints.push("Check -> POST /api/models/fetch -> exactly one GET <loopback>/v1/models; nothing else contacted");
});

test("FP-E01 Save Workspace persists as M1 baseline", async () => {
  await openWorkspacePage(h, "Settings");
  const target = path.join(h.root, "research-workspace-2");
  await fs.mkdir(target, { recursive: true });
  await h.page.locator("#workspace-path").fill(target);
  const saved = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/settings/workspace");
  await h.page.getByRole("button", { name: "Save Workspace", exact: true }).click();
  assert.equal((await saved).status(), 200);
  await h.page.reload({ waitUntil: "networkidle" });
  await openWorkspacePage(h, "Settings");
  assert.equal(await h.page.locator("#workspace-path").inputValue(), target);
  assert.equal(JSON.parse(await fs.readFile(path.join(h.appData, "settings.json"), "utf8")).workspacePath, target);
  record.checkpoints.push("Save Workspace -> POST /api/settings/workspace; the path persists after a reload (as M1 Q1)");
});

test("FP-E02 Rescan Python refreshes detection through the original page button without rewriting the task's configured interpreter", async () => {
  const interpreter = path.join(h.root, "task-owned-python", "python.exe");
  await fs.mkdir(path.dirname(interpreter), { recursive: true });
  await fs.writeFile(interpreter, "Synthetic configured path only; never executed.\n");
  assert.equal((await h.service().saveExecutionConfig(taskId, { pythonExecutable: interpreter })).ok, true);
  const configPath = path.join(h.taskRoot(taskId), "service", "execution-config.json");
  const configBefore = await fs.readFile(configPath);
  // Neutral detector fixture only: the real StorageService cache and /api/runtime route still run.
  // No interpreter, dependency installer, scientific program or provider is launched by this test.
  const originalDetector = h.storage.detectPythonRuntime;
  let probes = 0;
  const detected = path.join(h.root, "rescanned-python", "python.exe");
  h.storage.detectPythonRuntime = async () => ({ detected: true, executable: detected, version: `Python 3.12.${++probes}`,
    source: "synthetic browser detector", checkedAt: new Date().toISOString() });
  try {
    await h.storage.getRuntimeInfo(true);
    await h.page.reload({ waitUntil: "networkidle" });
    await untilPage(h, ".runtime-card", "Python 3.12.1");
    const probesBefore = probes, callsBefore = h.provider.calls.length, mark = h.requests.length;
    const taskBefore = await strictManifest(h.taskRoot(taskId));
    const refreshed = h.page.waitForResponse(response => response.request().method() === "GET"
      && new URL(response.url()).pathname === "/api/runtime" && new URL(response.url()).searchParams.get("refresh") === "1");
    await h.page.getByRole("button", { name: "Rescan Python", exact: true }).click();
    const response = await refreshed;
    assert.equal(response.status(), 200);
    const runtime = await response.json();
    assert.equal(probes, probesBefore + 1, "refresh=1 bypasses the real cached runtime");
    assert.deepEqual([runtime.python.executable, runtime.python.version], [detected, `Python 3.12.${probes}`]);
    await untilPage(h, ".runtime-card", `${detected} - ${runtime.python.version}`);
    assert.match(await h.page.locator(".runtime-card small").innerText(), /Source: synthetic browser detector/);
    assert.deepEqual(await fs.readFile(configPath), configBefore, "the task's saved interpreter bytes are unchanged");
    assert.equal((await view(h, taskId)).executionConfig.pythonExecutable, interpreter);
    assert.deepEqual(await strictManifest(h.taskRoot(taskId)), taskBefore, "rescan creates no task execution or other task record");
    assert.equal(h.provider.calls.length, callsBefore, "rescan never requests inference");
    assert.deepEqual(writes(mark), [], "rescan makes no task, registry or settings write");
    await h.screenshot("fp-e02-rescan-python", { locator: h.page.locator(".runtime-card") });
    record.rescanPython = { probesBefore, probesAfter: probes, detected, configured: interpreter, request: "GET /api/runtime?refresh=1" };
  } finally {
    h.storage.detectPythonRuntime = originalDetector;
    await h.storage.getRuntimeInfo(true);
  }
  record.checkpoints.push("Rescan Python button -> real GET /api/runtime?refresh=1 and StorageService cache bypass -> updated neutral detected interpreter; task interpreter bytes unchanged, no inference or settings write");
});

test("FP-E04 release mismatch shows technical pause with reload exit and is counted later (UI-02)", async () => {
  await openProject(h, "New research task");
  await until(() => currentSessionId(h) === taskId, "lw task open");
  const eventsFile = path.join(h.taskRoot(taskId), "run", "events.jsonl");
  const recorded = async () => (await fs.readFile(eventsFile, "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line))
    .filter(event => event.kind === "technical_pause" && event.cause === "identity_mismatch" && event.scope === "frontend");
  assert.equal((await recorded()).length, 0);
  // 1: the backend now runs another release; a write is refused (409) and the task shows a technical pause.
  h.setWriteRelease(true);
  const calls = h.provider.calls.length;
  const refused = h.page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/tasks/${taskId}/messages`));
  await h.page.locator(".composer textarea").fill("continue");
  await h.page.locator(".composer button[type=submit]").click();
  assert.equal((await refused).status(), 409);
  await untilPage(h, "[data-lw-pause-panel=\"frontend\"]", "Frontend and backend versions differ");
  const panel = h.page.locator("[data-lw-pause-panel=\"frontend\"]");
  assert.deepEqual(await panel.locator(".workflow-action-row button").allInnerTexts(), ["Retry after restarting the matching backend", "Refresh page"]);
  assert.match(await h.page.locator(".workflow-panel .section-head .subtle-badge").innerText(), /Technical pause · Frontend and backend versions differ/);
  await panel.locator("summary").click();
  assert.match(await panel.locator("summary").innerText(), /technical pauses 0 \(\+1 not yet recorded\)/);
  await h.screenshot("ui-02b-version-mismatch", { fullPage: true });
  assert.equal(h.provider.calls.length, calls, "nothing was sent");
  // 2: the matching backend is back; Refresh page -> the handshake passes and the mismatch is recorded in events (counted).
  h.setWriteRelease(false);
  await panel.getByRole("button", { name: "Refresh page", exact: true }).click();
  await h.page.waitForLoadState("networkidle");
  await until(async () => (await recorded()).length === 1, "the mismatch recorded after the reload");
  const [first] = await recorded();
  assert.equal(first.source, "write_guard");
  await untilPage(h, ".message-list", "Frontend and backend versions differ");
  // 3: once more, now through "Retry after restarting the matching backend": the refused write is sent again unchanged.
  h.setWriteRelease(true);
  await h.page.locator(".composer textarea").fill("continue");
  await h.page.locator(".composer button[type=submit]").click();
  await untilPage(h, "[data-lw-pause-panel=\"frontend\"]", "Frontend and backend versions differ");
  h.setWriteRelease(false);
  const retried = h.page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/tasks/${taskId}/messages`));
  await h.page.locator("[data-lw-pause-panel=\"frontend\"]").getByRole("button", { name: "Retry after restarting the matching backend", exact: true }).click();
  assert.equal((await retried).status(), 202);
  await untilView(h, taskId, value => value.deliveries.length === 2 && !value.engine.busy, "the retried continue delivered stage 2");
  await until(async () => (await recorded()).length === 2, "the second mismatch recorded");
  const events = await (await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/events`)).json();
  assert.equal(events.countsByClass.technical_condition, 2);
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you · between stages");
  record.mismatchEvents = await recorded();
  record.checkpoints.push("write guard 409 -> technical pause (identity_mismatch, frontend) with Retry/Refresh exits and '+1 not yet recorded'; Refresh with the matching backend records it in run/events.jsonl; Retry re-sends the refused write unchanged and records the second; technical_condition counted 2");
});

test("FP-E04 a failed release handshake while an lw task is open is shown, kept for that task, and recorded (source: handshake) after the next handshake passes (plan M6 item 3)", async () => {
  const eventsFile = path.join(h.taskRoot(taskId), "run", "events.jsonl");
  const mismatches = async () => (await fs.readFile(eventsFile, "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line))
    .filter(event => event.kind === "technical_pause" && event.cause === "identity_mismatch" && event.scope === "frontend");
  const kept = () => h.page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "[]"), "autophysicist.lightweight.releaseMismatch.v1");
  const before = (await mismatches()).length, calls = h.provider.calls.length;
  // 1: the page is opened on the lw task while the backend reports another release: the startup fails and says why.
  h.setConfigRelease(true);
  const mark = h.requests.length;
  await h.page.goto(`${h.origin}/?session=${taskId}`, { waitUntil: "networkidle" });
  await untilPage(h, ".error-banner", "The frontend and backend do not match", 60_000);
  assert.match(await h.page.locator(".error-banner[role=alert] p").innerText(), /^Could not load AutoPhysicist\. The frontend and backend do not match/);
  await assertWorkspaceShell();
  assert.equal(await h.page.getByRole("button", { name: "Retry connection", exact: true }).isVisible(), true);
  assert.equal(await h.page.getByRole("button", { name: "New Project", exact: true }).isEnabled(), false);
  await openWorkspacePage(h, "Settings");
  assert.equal(await h.page.locator('.workspace-global-message > .error-banner[role="alert"]').isVisible(), true);
  await assertWorkspaceShell();
  await openWorkspacePage(h, "Research");
  const [stored, ...more] = await kept();
  assert.deepEqual([more.length, stored.taskId, stored.source], [0, taskId, "handshake"], "kept once, for the task in the address");
  assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "nothing is written while the releases differ");
  assert.equal((await mismatches()).length, before);
  await h.screenshot("fp-e04-handshake-mismatch", { fullPage: true });
  // 2: the matching backend is back; the page is refreshed, the handshake passes and the kept mismatch is recorded once.
  h.setConfigRelease(false);
  await h.page.reload({ waitUntil: "networkidle" });
  await until(async () => (await mismatches()).length === before + 1, "the handshake mismatch recorded after the handshake passed");
  const last = (await mismatches()).at(-1);
  assert.deepEqual([last.source, last.recordId], ["handshake", stored.recordId]);
  assert.match(last.detail, /the release handshake failed/);
  const events = await (await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/events`)).json();
  assert.equal(events.countsByClass.technical_condition, before + 1);
  await until(async () => (await kept()).length === 0, "the recorded mismatch leaves the page's storage");
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you");
  assert.equal(await h.page.locator(".error-banner").count(), 0);
  assert.equal(h.provider.calls.length, calls, "nothing was sent to a model");
  record.handshakeMismatch = last;
  record.checkpoints.push("config handshake with another release while ?session=<lw> is open: 'Could not load AutoPhysicist. The frontend and backend do not match…', kept once in the page's storage for that task, nothing written; after the matching backend is back and the page is refreshed it is recorded in run/events.jsonl (source handshake, same recordId) and counted; storage emptied");
});

test("no page error, no request outside the origin, no backend request outside loopback", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});

// Neutral navigation regressions: all traffic and faults below are page-only loopback
// fixtures over the existing synthetic legacy projects. No product endpoint is added.
const NAVIGATION_BUDGET_MS = 30_000;
// Assertion-only allowance for scheduling after an awaited operation; never supplied
// to gotoApp, Playwright, a route, or the production/test navigation policy.
const NAVIGATION_SCHEDULING_MARGIN_MS = 2_000;
const navigationElapsed = started => {
  const elapsed = Date.now() - started;
  assert.ok(elapsed <= NAVIGATION_BUDGET_MS + NAVIGATION_SCHEDULING_MARGIN_MS, `one navigation budget, not a second wait: ${elapsed} ms`);
  return elapsed;
};
const navigationHolds = () => {
  const held = new Set();
  return {
    wait(ms) { return new Promise(resolve => {
      let timer;
      const release = () => { clearTimeout(timer); held.delete(release); resolve(); };
      held.add(release);
      if (ms !== undefined) timer = setTimeout(release, ms);
    }); },
    release() { for (const release of [...held]) release(); },
    count: () => held.size,
  };
};
async function readOnlyNavigation(name, run) {
  await h.gotoApp(`?session=${h.legacyIds.session}`);
  await h.waitIdle();
  const legacyRoot = path.join(h.appData, "v4"), tasksRoot = path.join(h.appData, "lightweight", "tasks");
  const before = { legacy: await strictManifest(legacyRoot), tasks: await strictManifest(tasksRoot), calls: h.provider.calls.length,
    requests: h.requests.length, pageErrors: [...h.pageErrors], blockedBrowser: [...h.blockedBrowser], blockedBackend: [...h.blockedBackend] };
  try { await run(); }
  finally {
    await h.page.goto("about:blank");
    await h.waitIdle();
    assert.equal(h.provider.calls.length, before.calls, "navigation does not request inference");
    assert.deepEqual(writes(before.requests), [], "navigation makes no task, registry or settings write");
    assert.deepEqual(await strictManifest(legacyRoot), before.legacy, "synthetic legacy bytes, directories and mtimes are unchanged");
    assert.deepEqual(await strictManifest(tasksRoot), before.tasks, "existing lightweight tasks and mismatch audit records are unchanged");
    assert.deepEqual(h.pageErrors, before.pageErrors, "a missing hydration is not simulated by a JavaScript exception");
    assert.deepEqual(h.blockedBrowser, before.blockedBrowser);
    assert.deepEqual(h.blockedBackend, before.blockedBackend);
  }
  record.checkpoints.push(name);
}

test("navigation readiness does not require silence from overlapping read-only loopback probes", async () => {
  await readOnlyNavigation("ready synthetic legacy identity returns while read-only probes are still active", async () => {
    const key = "ap.browser.navigation.probes", probePath = "/__browser_navigation_probe__";
    const probeRule = `${h.origin}${probePath}*`, holds = navigationHolds();
    let active = 0, maximumActive = 0, startedProbes = 0, stopping = false;
    const probeHandler = async route => {
      active++; startedProbes++; maximumActive = Math.max(maximumActive, active);
      try {
        await holds.wait(1_000);
        if (stopping) await route.abort("aborted");
        else await route.fulfill({ status: 200, contentType: "text/plain", body: "neutral loopback probe" });
      } catch (error) { if (!stopping) throw error; }
      finally { active--; }
    };
    await h.page.route(probeRule, probeHandler);
    await h.page.addInitScript({ content: `(() => {
      if (location.origin !== ${JSON.stringify(h.origin)} || sessionStorage.getItem(${JSON.stringify(key)}) !== "on") return;
      const state = { stopped: false, timer: null };
      globalThis.__apNavigationProbe = state;
      const probe = () => { if (!state.stopped) void fetch(${JSON.stringify(probePath)} + "?at=" + Date.now()).catch(() => undefined); };
      probe(); state.timer = setInterval(probe, 100);
    })();` });
    await h.page.evaluate(key => globalThis.sessionStorage.setItem(key, "on"), key);
    try {
      const started = Date.now();
      await h.gotoApp(`?session=${h.legacyIds.session}`);
      const elapsed = navigationElapsed(started), activeAtReturn = active;
      assert.ok(activeAtReturn > 0, "gotoApp returned before outstanding probes became idle");
      await until(() => startedProbes >= 3 && maximumActive >= 2, "overlapping 100 ms probes with 1 s replies", 2_000);
      assert.equal(currentSessionId(h), h.legacyIds.session);
      assert.equal(await h.page.locator("[data-lw-legacy-frozen]").getAttribute("data-lw-legacy-frozen"), h.legacyIds.session);
      assert.equal(await h.page.getByRole("button", { name: "New Project", exact: true }).isEnabled(), true);
      record.navigationBackground = { elapsed, activeAtReturn, startedProbes, maximumActive, intervalMs: 100, replyDelayMs: 1_000 };
    } finally {
      stopping = true;
      await h.page.evaluate(key => { globalThis.sessionStorage.removeItem(key); const state = globalThis.__apNavigationProbe; if (state) { state.stopped = true; clearInterval(state.timer); } }, key).catch(() => undefined);
      holds.release();
      await until(() => active === 0 && holds.count() === 0, "all neutral probe routes released", 2_000);
      await h.page.unroute(probeRule, probeHandler);
    }
  });
});

test("a delayed document followed by held config shares one total 30 s navigation budget", async () => {
  await readOnlyNavigation("document and configuration waits share the same original 30 s deadline", async () => {
    const documentRule = url => url.origin === h.origin && url.pathname === "/";
    const configRule = `${h.origin}/api/v4/workspace/config`, holds = navigationHolds();
    let documentSeen = false, configSeen = false, active = 0, stopping = false;
    const documentHandler = async route => {
      active++;
      try { documentSeen = true; await holds.wait(20_000); if (stopping) await route.abort("aborted"); else await route.continue(); }
      catch (error) { if (!stopping) throw error; }
      finally { active--; }
    };
    const configHandler = async route => {
      active++;
      try { configSeen = true; await holds.wait(); await route.abort("aborted"); }
      catch (error) { if (!stopping) throw error; }
      finally { active--; }
    };
    await h.page.route(documentRule, documentHandler);
    await h.page.route(configRule, configHandler);
    try {
      const started = Date.now();
      await assert.rejects(h.gotoApp(`?session=${h.legacyIds.session}`));
      const elapsed = navigationElapsed(started);
      assert.ok(elapsed >= NAVIGATION_BUDGET_MS - 1_000, "a held config exhausts the original budget, not an unrelated early error");
      assert.equal(documentSeen, true); assert.equal(configSeen, true);
      record.navigationHeld = { elapsed, documentDelayMs: 20_000, documentSeen, configSeen };
    } finally {
      stopping = true; holds.release();
      await until(() => active === 0 && holds.count() === 0, "held document/config routes released", 2_000);
      await h.page.unroute(documentRule, documentHandler);
      await h.page.unroute(configRule, configHandler);
    }
  });
});

test("DOMContentLoaded with successful empty JavaScript is not hydrated navigation readiness", async () => {
  await readOnlyNavigation("empty JavaScript 200 and DOMContentLoaded cannot substitute for hydration", async () => {
    const scriptsRule = url => url.origin === h.origin && /\.(?:m?js|tsx)$/.test(url.pathname);
    let scripts = 0;
    const scriptsHandler = async route => { scripts++; await route.fulfill({ status: 200, contentType: "application/javascript", body: "" }); };
    await h.page.route(scriptsRule, scriptsHandler);
    try {
      const started = Date.now();
      await assert.rejects(h.gotoApp(`?session=${h.legacyIds.session}`));
      const elapsed = navigationElapsed(started);
      assert.ok(elapsed >= NAVIGATION_BUDGET_MS - 1_000);
      assert.ok(scripts > 0, "the built entry JavaScript was replaced by a valid empty 200 response");
      assert.ok(["interactive", "complete"].includes(await h.page.evaluate(() => document.readyState)));
      assert.equal(await h.page.getByRole("button", { name: "New Project", exact: true }).count(), 0);
      record.navigationEmptyJavaScript = { elapsed, scripts, hydrated: false };
    } finally { await h.page.unroute(scriptsRule, scriptsHandler); }
  });
});

test("gotoApp rejects an incompatible release without writing an existing task or its audit", async () => {
  await readOnlyNavigation("release mismatch is rejected on a synthetic legacy target without touching lw mismatch history", async () => {
    h.setConfigRelease(true);
    try {
      const started = Date.now();
      await assert.rejects(h.gotoApp(`?session=${h.legacyIds.session}`), { message: /^Could not load AutoPhysicist\. The frontend and backend do not match/ });
      const elapsed = navigationElapsed(started);
      await untilPage(h, ".error-banner", "The frontend and backend do not match");
      await assertWorkspaceShell();
      assert.equal(await h.page.getByRole("button", { name: "Retry connection", exact: true }).isVisible(), true);
      assert.equal(currentSessionId(h), h.legacyIds.session);
      record.navigationReleaseMismatch = { elapsed, rejected: true };
    } finally { h.setConfigRelease(false); }
  });
});

test("gotoApp rejects workspace A when its successful response identifies synthetic workspace B", async () => {
  await readOnlyNavigation("workspace response identity B is not accepted as requested identity A", async () => {
    const requested = h.legacyIds.session, other = h.legacyIds.draft;
    assert.notEqual(requested, other);
    const workspaceRule = `${h.origin}/api/v4/workspace/projects/${requested}`;
    let substituted = 0;
    const workspaceHandler = async route => {
      const response = await route.fetch(), body = await response.json();
      assert.equal(response.status(), 200); assert.equal(body.session.id, requested);
      body.session.id = other; substituted++;
      await route.fulfill({ response, json: body });
    };
    await h.page.route(workspaceRule, workspaceHandler);
    try {
      const started = Date.now();
      await assert.rejects(h.gotoApp(`?session=${requested}`));
      const elapsed = navigationElapsed(started);
      assert.ok(substituted > 0); assert.equal(currentSessionId(h), requested);
      assert.equal(await h.page.locator(`[data-lw-legacy-frozen="${other}"]`).count(), 0, "workspace B was not adopted");
      record.navigationWrongIdentity = { elapsed, requested, returned: other, substituted, rejected: true };
    } finally { await h.page.unroute(workspaceRule, workspaceHandler); }
  });
});
