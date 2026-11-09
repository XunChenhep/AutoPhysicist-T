// Browser layer, feature list group P (FP-P01 to FP-P07) and interface items UI-01 (flow labels) and UI-21
// (legacy list error as an inline notice), plus the plan's M6 acceptance "old and new tasks in one list with
// flow labels" and "50 GETs leave the task directory byte-identical, browsing triggers no call" (on a task that
// never ran, and again on a task with a delivery, its reading version, a manual wait and Raw records open).
import assert from "node:assert/strict";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { manifest, startBrowserHarness, strictManifest, until, writeResult } from "./harness.ts";
import { openWorkspacePage, currentSessionId, newProject, openProject, pageReady, send, untilPage, untilView, uploadSyntheticSource, view } from "./steps.ts";

let h, first, second;
const record = { file: "fp-projects", checkpoints: [] };
before(async () => { h = await startBrowserHarness({ flag: true, legacy: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }], label: "projects" }); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-projects", record);
  await h.close();
});
const v4Root = () => path.join(h.appData, "v4");
const cards = () => h.page.locator("button.session-card");
const overlay = async () => (await fs.readFile(path.join(h.appData, "lightweight", "legacy", "overlay.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line));
let legacyBefore;

async function holdLegacyProjects() {
  const legacyProjects = "**/api/v4/workspace/projects";
  let releaseList;
  const listGate = new Promise(resolve => { releaseList = resolve; });
  let forwarding;
  const handler = route => {
    forwarding = listGate.then(() => route.continue());
    return forwarding;
  };
  await h.page.route(legacyProjects, handler, { times: 1 });
  return {
    waiting: () => Boolean(forwarding),
    async close() {
      releaseList();
      await forwarding;
      await h.page.unroute(legacyProjects, handler);
    },
  };
}

test("FP-P01 New Project creates an lw task with no call and Auto off; old and new tasks share one list with flow labels (UI-01)", async () => {
  legacyBefore = await manifest(v4Root());
  await h.gotoApp();
  await pageReady(h);
  const list = await holdLegacyProjects();
  try {
    await h.page.locator(".composer textarea").fill("Draft belonging to the previous project");
    const before = h.requests.length;
    const created = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v4/lightweight/tasks");
    await h.page.getByRole("button", { name: "New Project", exact: true }).evaluate(button => { button.click(); button.click(); });
    const response = await created;
    assert.equal(response.status(), 201);
    first = (await response.json()).task.taskId;
    assert.match(first, /^lw-/);
    await until(() => list.waiting() && currentSessionId(h) === first, "the confirmed project opens with the list still waiting", 8000);
    await h.page.waitForFunction(() => Array.from(globalThis.document.querySelectorAll("button"))
      .some(button => button.textContent.trim() === "New Project" && !button.disabled), undefined, { timeout: 5000 });
    assert.equal(await h.page.locator(".composer textarea").inputValue(), "", "the previous draft was cleared on confirmed creation");
    await h.page.locator(".composer textarea").fill("Input is usable while the list is pending");
    assert.equal(await h.page.locator(".composer button[type=submit]").isEnabled(), true);
    await h.page.locator(".composer textarea").fill("");
    assert.equal(h.requests.slice(before).filter(item => item.method === "POST" && item.path === "/api/v4/lightweight/tasks").length, 1);
  } finally {
    await list.close();
  }
  const created = await view(h, first);
  assert.equal(created.task.flowId, "autophysicist-lightweight");
  assert.deepEqual(created.engine.machine, { kind: "waiting_user", reason: "not_started" });
  assert.equal(created.runConfig.autoInThisProcess, false);
  assert.equal(h.provider.calls.length, 0);
  assert.equal(existsSync(path.join(h.taskRoot(first), "calls")), false, "no call was prepared");
  await untilPage(h, ".projects-panel", "Lightweight");
  const texts = await cards().allInnerTexts();
  assert.equal(texts.length, 3);
  assert.ok(texts.some(text => text.includes("New research task") && text.includes("· Lightweight") && text.includes("0 requests") && text.includes("0 files")), texts.join("|"));
  assert.equal(texts.filter(text => text.includes("· v4 · read-only")).length, 2, "the legacy session and the legacy draft");
  await h.screenshot("ui-01-flow-label", { locator: h.page.locator(".projects-panel") });
  record.checkpoints.push("New Project -> lw task (flowId autophysicist-lightweight), waiting not_started, Auto off, no call; list shows Lightweight and v4 · read-only labels");
});

test("refresh of an explicit lightweight task opens Research while legacy projects are still loading", async () => {
  const before = await strictManifest(h.appData);
  const list = await holdLegacyProjects();
  const mark = h.requests.length;
  try {
    await h.page.reload({ waitUntil: "domcontentloaded" });
    await until(() => list.waiting(), "the deferred legacy list request started", 8000);
    await h.page.locator(".editable-conversation-title").waitFor({ timeout: 5000 });
    assert.equal(currentSessionId(h), first);
    await pageReady(h);
    assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "refresh is read-only");
  } finally {
    await list.close();
  }
  await untilPage(h, ".projects-panel", "Legacy v4 task (synthetic)");
  assert.deepEqual(await strictManifest(h.appData), before);
  assert.equal(h.provider.calls.length, 0);
  record.checkpoints.push("verified lightweight deep link opens Research before the legacy list returns, then Projects catches up; no task files changed and no provider called");
});

test("FP-P01 / UI-01 (post-M8 fix A2.2) with a long en-US time line each flow label stays whole: never split at the hyphen of read-only, no dot left at the line end", async () => {
  // The longest en-US time of the year in the page's own time zone (23 characters, "12/26/2026, 11:56:09 PM"): the lw task and
  // the legacy draft are listed with it through this page's list answers only (nothing is written). Before the fix the
  // label broke as "… · v4 · read-" / "only" (a time line of 22 characters or more), or left "·" at the end of the line.
  const longAt = await h.page.evaluate(() => new Date(2026, 11, 26, 23, 56, 9).getTime());
  const longTime = await h.page.evaluate(at => new Date(at).toLocaleString(), longAt);
  assert.ok(longTime.length >= 23 && longTime.startsWith("12/26/2026, 11:56:09"), longTime);
  const relisted = async (route, change) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, json: change(await response.json()) });
  };
  await h.page.route("**/api/v4/lightweight/tasks", route => relisted(route, rows => rows.map(row => ({ ...row, updatedAt: new Date(longAt).toISOString() }))));
  await h.page.route("**/api/v4/workspace/projects", route => relisted(route, body => ({ ...body, drafts: body.drafts.map(draft => ({ ...draft, updatedAt: longAt })) })));
  // The label is one text node, so its client rects are one per line it occupies (lines counts their distinct tops as a cross-check).
  const labels = () => h.page.locator("button.session-card > span > small").evaluateAll(elements => elements.map(element => ({
    line: element.parentElement.textContent, label: element.textContent, textNodes: element.childNodes.length, rects: element.getClientRects().length,
    lines: new Set([...element.getClientRects()].map(rect => Math.round(rect.top))).size, whiteSpace: element.ownerDocument.defaultView.getComputedStyle(element).whiteSpace })));
  try {
    await h.page.reload({ waitUntil: "networkidle" });
    await openWorkspacePage(h, "Projects");
    await until(async () => (await labels()).filter(item => item.line.startsWith(longTime)).length >= 2, "the lw task and the legacy draft listed with the long time");
    const shown = await labels();
    record.longTimeLabels = { longTime, labels: shown };
    const long = shown.filter(item => item.line.startsWith(longTime));
    assert.ok(long.some(item => item.label.trim() === "· Lightweight") && long.some(item => item.label.trim() === "· v4 · read-only"), JSON.stringify(shown));
    await h.screenshot("ui-01-flow-label-long-time", { locator: h.page.locator(".projects-panel") });
    for (const item of shown) assert.deepEqual([item.rects, item.lines], [1, 1], `the flow label is one piece: ${JSON.stringify(item)}`);
  } finally {
    await h.page.unroute("**/api/v4/lightweight/tasks");
    await h.page.unroute("**/api/v4/workspace/projects");
  }
  await h.page.reload({ waitUntil: "networkidle" });
  await until(() => currentSessionId(h) === first, "the lw task open again");
  await h.page.locator(".editable-conversation-title").waitFor();
  record.checkpoints.push(`long en-US time line (${longTime}): the Lightweight and v4 · read-only labels are each one piece (getClientRects 1); a label that does not fit moves to the next line whole`);
});

test("FP-P03 rename writes lw metadata or legacy overlay only", async () => {
  await h.page.locator(".editable-conversation-title").click();
  await h.page.locator(".conversation-title-input").fill("Browser lw task one");
  const renamed = h.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/api/v4/lightweight/tasks/${first}`));
  await h.page.locator(".conversation-title-input").press("Enter");
  assert.equal((await renamed).status(), 200);
  await h.page.locator(".conversation-title-input").waitFor({ state: "detached" });
  assert.equal((await view(h, first)).task.title, "Browser lw task one");
  // A legacy task renamed from the list goes to the overlay; app-data/v4 is unchanged.
  await openWorkspacePage(h, "Projects");
  await cards().filter({ hasText: "Legacy v4 task (synthetic)" }).locator("strong").click();
  await h.page.locator(".session-card-editing input").fill("Legacy v4 task (renamed in overlay)");
  const legacyRename = h.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().includes("/api/v4/workspace/metadata/"));
  await h.page.locator(".session-card-editing input").press("Enter");
  assert.equal((await legacyRename).status(), 200);
  await untilPage(h, ".projects-panel", "Legacy v4 task (renamed in overlay)");
  await h.page.locator(".session-card-editing").waitFor({ state: "detached" });
  const lines = await overlay();
  assert.ok(lines.some(line => line.action === "rename" || line.title === "Legacy v4 task (renamed in overlay)"), JSON.stringify(lines));
  assert.deepEqual(await manifest(v4Root()), legacyBefore, "app-data/v4 is byte for byte unchanged");
  record.checkpoints.push("lw rename -> PATCH /api/v4/lightweight/tasks/:id; legacy rename -> app-data/lightweight/legacy/overlay.jsonl; app-data/v4 unchanged");
});

test("FP-P02 switching between lw and legacy tasks is read-only and keeps author drafts; 50 switches leave every directory byte-identical, no call", async () => {
  await openProject(h, "Browser lw task one");
  await until(() => currentSessionId(h) === first, "lw task open");
  const lwBefore = await manifest(h.taskRoot(first)), appDataBefore = await strictManifest(h.appData), calls = h.provider.calls.length, mark = h.requests.length;
  for (let round = 0; round < 25; round++) {
    await openProject(h, "Legacy v4 task (renamed in overlay)");
    await until(() => currentSessionId(h) === h.legacyIds.session, "legacy open");
    await h.page.locator(".workflow-panel").waitFor();
    await openProject(h, "Browser lw task one");
    await until(() => currentSessionId(h) === first, "lw open");
    await untilPage(h, ".artifact-actions-panel", "Research state");
  }
  const during = h.requests.slice(mark);
  assert.ok(during.length >= 50, `${during.length} requests`);
  assert.deepEqual(during.filter(item => item.method !== "GET"), [], "switching sent only GETs");
  assert.deepEqual(await manifest(h.taskRoot(first)), lwBefore, "the lw task directory is byte for byte unchanged");
  assert.deepEqual(await manifest(v4Root()), legacyBefore, "app-data/v4 is byte for byte unchanged");
  assert.deepEqual(await strictManifest(h.appData), appDataBefore, "the whole app-data is unchanged: bytes, mtimes and directory entries");
  assert.equal(h.provider.calls.length, calls, "browsing triggered no call");
  record.fiftySwitches = { requests: during.length, gets: during.filter(item => item.method === "GET").length, providerCalls: h.provider.calls.length - calls };
  // An unsaved author edit is saved before the switch, as the original page does (a new snapshot version).
  await openWorkspacePage(h, "Settings");
  await h.page.locator('input[name="authors.0.name"]').fill("Switch Draft Author");
  const saved = h.page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith(`/tasks/${first}/authors`));
  await openProject(h, "Legacy v4 task (renamed in overlay)");
  assert.equal((await saved).status(), 200);
  await until(() => currentSessionId(h) === h.legacyIds.session, "legacy open");
  const snapshot = (await view(h, first)).authors;
  assert.equal(snapshot.authors[0].name, "Switch Draft Author");
  assert.equal(snapshot.version, 2);
  await openProject(h, "Browser lw task one");
  await until(async () => (await h.page.locator('input[name="authors.0.name"]').inputValue()) === "Switch Draft Author", "author kept");
  record.checkpoints.push(`50 switches: ${during.length} requests, all GET; lw task and app-data/v4 byte-identical; no call. An unsaved author edit was saved before the switch (snapshot v2)`);
});

test("FP-P04 merged list sorts by updatedAt and isolates legacy integrity errors (UI-21)", async () => {
  second = await newProject(h);
  await h.page.locator(".editable-conversation-title").click();
  await h.page.locator(".conversation-title-input").fill("Browser lw task two");
  await h.page.locator(".conversation-title-input").press("Enter");
  await h.page.locator(".conversation-title-input").waitFor({ state: "detached" });
  await untilPage(h, ".projects-panel", "Browser lw task two");
  const listed = await (await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks`)).json();
  const titles = (await cards().locator("strong").allInnerTexts());
  assert.equal(titles[0], "Browser lw task two", `most recent first: ${titles.join(" | ")}`);
  assert.equal(listed.length, 2);
  // A legacy integrity issue (injected into the legacy list answer in this page only) is an inline notice; every lw task stays listed.
  await h.page.route("**/api/v4/sessions", async route => {
    const response = await route.fetch();
    const body = await response.json();
    body.issues = [...(body.issues ?? []), { sessionId: "v4-00000000-0000-4000-8000-00000000dead", message: "Session snapshot hash mismatch (injected by the browser test)." }];
    await route.fulfill({ response, json: body });
  });
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, "[data-lw-list-notice]", "could not be listed");
  const notice = await h.page.locator("[data-lw-list-notice]").innerText();
  assert.match(notice, /1 project could not be listed \(workspace integrity check\)\. All other projects are shown\./);
  const after = await cards().locator("strong").allInnerTexts();
  assert.ok(after.includes("Browser lw task one") && after.includes("Browser lw task two") && after.includes("Legacy v4 task (renamed in overlay)"), after.join(" | "));
  await h.page.locator("[data-lw-list-notice] summary").click();
  assert.match(await h.page.locator("[data-lw-list-notice]").innerText(), /v4 v4-00000000-0000-4000-8000-00000000dead: Session snapshot hash mismatch/);
  await h.screenshot("ui-21-legacy-list-error-inline-notice", { locator: h.page.locator(".projects-panel") });
  await h.page.unroute("**/api/v4/sessions");
  await h.page.reload({ waitUntil: "networkidle" });
  assert.equal(await h.page.locator("[data-lw-list-notice]").count(), 0, "no notice once every project can be listed");
  record.checkpoints.push("merged list sorted by updatedAt (newest first); an injected legacy integrity issue is an inline notice with details, every other project listed");
});

test("FP-P05 reload and backend restart preserve lw task state with Auto off", async () => {
  await openProject(h, "Browser lw task two");
  await until(() => currentSessionId(h) === second, "second open");
  await uploadSyntheticSource(h, second);
  assert.equal((await h.service().setBoundary(second, { stopAfterStageId: "source_resolution_digest" })).ok, true);
  await untilView(h, second, value => value.runConfig.stopAfterStageId === "source_resolution_digest", "boundary");
  await send(h, "continue");
  await untilView(h, second, value => value.deliveries.length === 1 && !value.engine.busy, "delivered");
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you · between stages");
  const badge = await h.page.locator(".workflow-panel .section-head .subtle-badge").innerText();
  const firstChip = h.page.locator(".workflow-stage-chip").first();
  assert.equal(await firstChip.evaluate(element => globalThis.getComputedStyle(element).backgroundColor), "rgb(20, 63, 52)");
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", badge);
  await h.restartBackend();
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".workflow-panel .section-head .subtle-badge", badge);
  const restarted = await view(h, second);
  assert.equal(restarted.runConfig.stopAfterStageId, "source_resolution_digest", "the boundary survives the restart");
  assert.equal(restarted.runConfig.autoInThisProcess, false);
  assert.equal(await h.page.getByLabel("Pause after", { exact: true }).count(), 0, "the old boundary is preserved without a boundary input");
  assert.equal(await firstChip.evaluate(element => globalThis.getComputedStyle(element).backgroundColor), "rgb(20, 63, 52)", "delivery green survives page and backend restart");
  record.checkpoints.push("badge, boundary and deliveries identical after a page reload and after a backend restart; Auto off");
});

test("M205 read-only page fixtures keep incomplete and inherited stages neutral without changing their saved delivery", async () => {
  await h.waitIdle();
  const before = await strictManifest(h.appData), calls = h.provider.calls.length, compiles = h.compileCount(), mark = h.requests.length;
  const routePattern = `**/api/v4/lightweight/tasks/${second}`;
  let fixture = "incomplete";
  await h.page.route(routePattern, async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch(), body = await response.json();
    if (fixture === "incomplete") body.deliveries[0].status = "delivered_incomplete";
    else body.engine.position.inherited = ["reference_intake"];
    await route.fulfill({ response, json: body });
  });
  const firstChip = h.page.locator(".workflow-stage-chip").first();
  const appearance = () => firstChip.evaluate(element => ({ classes: element.className, fill: globalThis.getComputedStyle(element).backgroundColor,
    indexFill: globalThis.getComputedStyle(element.querySelector(".workflow-stage-index")).backgroundColor }));
  const neutralAppearance = async () => {
    const theme = await h.page.locator(".dashboard-shell").getAttribute("data-theme");
    const indexFill = { night: "rgb(37, 46, 62)", day: "rgb(237, 241, 248)" };
    assert.ok(Object.hasOwn(indexFill, theme), "the dashboard resolves its theme");
    return { classes: "workflow-stage-chip delivered", fill: "rgba(255, 255, 255, 0.035)", indexFill: indexFill[theme] };
  };
  try {
    await h.page.reload({ waitUntil: "networkidle" });
    await untilPage(h, ".workflow-stage-chip", /Delivered \(incomplete\)/i);
    assert.deepEqual(await appearance(), await neutralAppearance());
    fixture = "inherited";
    await h.page.reload({ waitUntil: "networkidle" });
    await untilPage(h, ".workflow-stage-chip", /Inherited/i);
    assert.deepEqual(await appearance(), await neutralAppearance());
  } finally {
    await h.page.unroute(routePattern);
    await h.page.reload({ waitUntil: "networkidle" });
    await untilPage(h, ".workflow-panel .section-head .subtle-badge", "Waiting for you · between stages");
    await h.waitIdle();
  }
  assert.equal(await firstChip.evaluate(element => globalThis.getComputedStyle(element).backgroundColor), "rgb(20, 63, 52)", "the original full delivery is green again once the read fixture is removed");
  assert.deepEqual(await strictManifest(h.appData), before, "page-only status fixtures preserve saved files, timestamps and directories");
  assert.equal(h.provider.calls.length, calls, "display fixtures send no synthetic provider request");
  assert.equal(h.compileCount(), compiles, "display fixtures send no compile");
  assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "status fixtures only read");
  record.checkpoints.push("M205 computed fill/index styles stay neutral for incomplete and inherited page-only views; saved files and all existing classes remain unchanged");
});

test("FP-P02 (delivered state) switching to a task with a delivery, its reading version, a manual wait and Raw records open only reads: 50 switches leave the whole app-data identical (bytes, mtimes, directories), no call, no compile", async () => {
  // The second task (FP-P05) has one delivery and its reading version. With no model for this task (the manual
  // channel; set through the service, not the page, whose ChairAI list has no manual entry) Continue leaves it
  // waiting for a manual answer: a state whose page reads include the stage presentation, the call list and the hand-off.
  const configured = await h.service().setRunConfig(second, { modelId: null });
  assert.equal(configured.ok, true, JSON.stringify(configured));
  const advanced = await h.service().advance(second, {});
  assert.equal(advanced.ok, true, JSON.stringify(advanced));
  const waiting = await untilView(h, second, value => value.manualWait !== null && value.deliveries[0]?.pdf.status === "available" && !value.engine.busy, "a manual wait next to a delivered stage with its PDF");
  const callId = waiting.manualWait.callId;
  await h.waitIdle();
  const openSecond = async () => {
    await openProject(h, "Browser lw task two");
    await until(() => currentSessionId(h) === second, "second open");
    await untilPage(h, "[data-lw-manual-wait]", callId);
    await openWorkspacePage(h, "Files & Manuscript");
    await h.page.locator('[data-lw-stage="reference_intake"]').getByRole("link", { name: "Open PDF", exact: true }).waitFor();
    const raw = h.page.locator("[data-lw-raw-records]");
    if (!(await raw.evaluate(element => element.open))) await raw.locator("summary").first().click();
    await untilPage(h, "[data-lw-raw-records]", callId);
  };
  await openSecond();
  await h.waitIdle();
  const before = await strictManifest(h.appData), legacy = await manifest(v4Root()), calls = h.provider.calls.length, compiles = h.compileCount(), mark = h.requests.length;
  for (let round = 0; round < 25; round++) {
    await openProject(h, "Legacy v4 task (renamed in overlay)");
    await until(() => currentSessionId(h) === h.legacyIds.session, "legacy open");
    await h.page.locator(".workflow-panel").waitFor();
    await openSecond();
  }
  await h.waitIdle();
  const during = h.requests.slice(mark);
  const derived = suffix => during.filter(item => item.path === `/api/v4/lightweight/tasks/${second}${suffix}`).length;
  record.fiftySwitchesDelivered = { requests: during.length, gets: during.filter(item => item.method === "GET").length, callsReads: derived("/calls"),
    stageReads: during.filter(item => item.path.startsWith(`/api/v4/lightweight/tasks/${second}/stages/`)).length, providerCalls: h.provider.calls.length - calls, compiles: h.compileCount() - compiles,
    files: Object.keys(before.files).length, directories: before.directories.length };
  assert.deepEqual(during.filter(item => item.method !== "GET"), [], "switching sent only GETs");
  assert.ok(derived("/calls") >= 25, `the call list was read on every visit (${derived("/calls")})`);
  assert.ok(record.fiftySwitchesDelivered.stageReads >= 25, `the delivered stage was read on every visit (${record.fiftySwitchesDelivered.stageReads})`);
  assert.deepEqual(await strictManifest(h.appData), before, "the whole app-data is unchanged: bytes, mtimes and directory entries");
  assert.deepEqual(await manifest(v4Root()), legacy, "app-data/v4 is byte for byte unchanged");
  assert.equal(h.provider.calls.length, calls, "browsing triggered no call");
  assert.equal(h.compileCount(), compiles, "browsing triggered no compile");
  assert.equal((await view(h, second)).manualWait?.callId, callId, "still waiting for the same manual answer");
  // Stop ends the wait but preserves the unresolved call. FP-P06 verifies that deletion keeps it.
  assert.equal((await h.service().stop(second)).ok, true);
  await untilView(h, second, value => value.engine.machine.kind === "waiting_user" && !value.engine.busy, "the manual wait ended by stop");
  record.checkpoints.push(`50 switches with a delivered task (PDF available, manual wait for ${callId}, Raw records open): ${during.length} requests, all GET, `
    + `${derived("/calls")} call-list and ${record.fiftySwitchesDelivered.stageReads} stage reads; the whole app-data identical (${Object.keys(before.files).length} files with mtimes, ${before.directories.length} directories); no call, no compile`);
});

test("FP-P06 delete retains an unresolved manual call and moves a fresh idle lw task's files to the reversible Recycle Bin fixture", async () => {
  await h.waitIdle();
  const unresolvedBefore = await manifest(h.taskRoot(second));
  await openWorkspacePage(h, "Projects");
  h.page.once("dialog", dialog => void dialog.accept());
  const refused = h.page.waitForResponse(response => response.request().method() === "DELETE" && response.url().endsWith(`/api/v4/lightweight/tasks/${second}?disposition=recycle`));
  await h.page.getByRole("button", { name: "Delete Browser lw task two", exact: true }).click();
  const keptResponse = await refused;
  assert.equal(keptResponse.status(), 409);
  assert.match((await keptResponse.json()).error, /active or unresolved work/);
  assert.deepEqual(await manifest(h.taskRoot(second)), unresolvedBefore);

  const fresh = await h.service().create({ title: "Idle project for recycle" });
  assert.equal(fresh.ok, true, JSON.stringify(fresh));
  const freshId = fresh.value.task.taskId;
  const before = await manifest(h.taskRoot(freshId));
  await until(async () => (await cards().locator("strong").allInnerTexts()).includes("Idle project for recycle"), "the idle project is listed");
  h.page.once("dialog", dialog => void dialog.accept());
  const recycled = h.page.waitForResponse(response => response.request().method() === "DELETE" && response.url().endsWith(`/api/v4/lightweight/tasks/${freshId}?disposition=recycle`));
  await h.page.getByRole("button", { name: "Delete Idle project for recycle", exact: true }).click();
  const response = await recycled;
  assert.equal(response.status(), 200, await response.text());
  assert.equal((await response.json()).recycled, true);
  await until(async () => !(await cards().locator("strong").allInnerTexts()).includes("Idle project for recycle"), "hidden from the list");
  assert.equal(existsSync(h.taskRoot(freshId)), false, "the task directory left the active storage root");
  const destination = path.join(h.root, "recycle-bin-fixture", freshId);
  const moved = await manifest(destination);
  assert.deepEqual(Object.fromEntries(Object.keys(before).map(name => [name, moved[name]])), before, "all research files are preserved at the moved destination");
  assert.equal((await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${freshId}`)).status(), 404);
  record.checkpoints.push("x keeps a stopped task with its unresolved manual call; a fresh idle task uses DELETE ?disposition=recycle and a reversible fixture disk move, full research bytes preserved, active directory gone");
});

test("FP-P07 Delete All includes hidden archived lw tasks, retains unresolved work with reasons, and archives verified legacy drafts without editing old files", async () => {
  const hidden = await h.service().create({ title: "Previously archived project" });
  assert.equal(hidden.ok, true, JSON.stringify(hidden));
  const hiddenId = hidden.value.task.taskId;
  assert.equal((await h.service().editMetadata(hiddenId, { archived: true })).ok, true);
  const unresolvedId = second;
  await h.waitIdle();
  const preserved = await manifest(h.taskRoot(unresolvedId));
  const firstBefore = await manifest(h.taskRoot(first)), hiddenBefore = await manifest(h.taskRoot(hiddenId));
  await openWorkspacePage(h, "Projects");
  await until(async () => (await cards().locator("strong").allInnerTexts()).includes("Browser lw task two"), "the unresolved task is listed");
  assert.equal((await cards().locator("strong").allInnerTexts()).includes("Previously archived project"), false);
  const button = h.page.getByRole("button", { name: /^(Delete All|Confirm Delete All)$/ });
  await button.click();
  const armedTitle = await h.page.getByRole("button", { name: "Confirm Delete All", exact: true }).getAttribute("title");
  record.deleteAllArmedTitle = armedTitle;
  assert.equal(armedTitle, "Click again to move lightweight projects, including archived ones, to the Windows Recycle Bin and archive eligible legacy projects.");
  assert.doesNotMatch(armedTitle, /permanent/i);
  const deleted = h.page.waitForResponse(response => response.request().method() === "DELETE" && response.url().endsWith("/api/v4/lightweight/tasks?disposition=recycle"));
  await h.page.getByRole("button", { name: "Confirm Delete All", exact: true }).click();
  const answer = await (await deleted).json();
  record.deleteAll = answer;
  assert.deepEqual(new Set(answer.recycled), new Set([first, hiddenId]));
  assert.deepEqual(new Set(answer.archivedLegacy), new Set([h.legacyIds.session, h.legacyIds.draft]));
  assert.deepEqual(answer.kept.map(item => item.id), [unresolvedId]);
  assert.match(answer.kept[0].reason, /active or unresolved work/);
  await untilPage(h, "[data-lw-archive-outcome]", "not removed");
  const outcome = await h.page.locator("[data-lw-archive-outcome]").innerText();
  assert.match(outcome, /Moved 2 lightweight projects to the Windows Recycle Bin\. Archived 2 legacy projects in the workspace\. 1 was not removed\./);
  assert.ok(outcome.includes(unresolvedId), outcome);
  await h.screenshot("fp-p07-delete-all-outcome", { locator: h.page.locator(".projects-panel") });
  for (const [id, before] of [[first, firstBefore], [hiddenId, hiddenBefore]]) {
    assert.equal(existsSync(h.taskRoot(id)), false);
    const moved = await manifest(path.join(h.root, "recycle-bin-fixture", id));
    assert.deepEqual(Object.fromEntries(Object.keys(before).map(name => [name, moved[name]])), before, "all moved task files retain their original bytes");
  }
  assert.deepEqual(await manifest(h.taskRoot(unresolvedId)), preserved, "unresolved task records remain unchanged");
  assert.ok((await overlay()).some(line => line.action === "archive" && line.sessionIds?.includes(h.legacyIds.session) && line.sessionIds?.includes(h.legacyIds.draft)), "legacy session and draft archive only in the overlay");
  assert.deepEqual(await manifest(v4Root()), legacyBefore, "app-data/v4 is byte for byte unchanged");
  await until(async () => (await cards().locator("strong").allInnerTexts()).length === 1, "only the unresolved task remains listed");
  assert.deepEqual(await cards().locator("strong").allInnerTexts(), ["Browser lw task two"]);
  record.checkpoints.push("Delete All: visible and hidden archived idle lw tasks moved reversibly; unresolved request kept with its reason; legacy session/draft archived in overlay; frozen legacy files unchanged");
});

test("no page error, no request outside the origin, no backend request outside loopback; browsing made no call", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});
