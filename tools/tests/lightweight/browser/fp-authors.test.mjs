// Browser layer, feature list group AU (FP-AU01 to FP-AU04, FP-AU06, FP-AU07) and interface items UI-16
// (empty-workspace author entry), UI-17 (task author snapshot line) and M187 (removed goal panels, retained default
// objective). Starts from an empty workspace (no legacy data, no task).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { BUILTIN_AUTHOR_EXAMPLE } from "../../../../server/src/lightweight/authorDefaults.ts";
import { startBrowserHarness, until, writeResult } from "./harness.ts";
import { openWorkspacePage, currentSessionId, newProject, openProject, pageReady, untilPage, untilView, view } from "./steps.ts";

let h, taskId, again;
const record = { file: "fp-authors", checkpoints: [] };
before(async () => { h = await startBrowserHarness({ flag: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }], label: "authors" }); });
beforeEach(async () => { await openWorkspacePage(h, "Settings"); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-authors", record);
  await h.close();
});
const settings = async () => JSON.parse(await fs.readFile(path.join(h.appData, "settings.json"), "utf8"));
const lwTasks = async () => (await (await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks?includeArchived=1`)).json()).length;
const field = (index, name) => h.page.locator(`input[name="authors.${index}.${name}"]`);

test("FP-AU06 empty workspace exposes author editing that saves defaults without creating a task (UI-16), reachable at three widths", async () => {
  await h.gotoApp();
  await openWorkspacePage(h, "Settings");
  assert.equal(currentSessionId(h), null, "no project is open");
  const entry = h.page.locator("[data-lw-default-authors]");
  for (const width of [1440, 1100, 820]) {
    await h.page.setViewportSize({ width, height: 1000 });
    await entry.scrollIntoViewIfNeeded();
    assert.ok(await entry.locator("summary").isVisible(), `reachable at ${width}px`);
  }
  await h.page.setViewportSize({ width: 1440, height: 1000 });
  await entry.locator("summary").click();
  for (const name of ["name", "affiliation", "address", "email", "orcid", "fund"])
    assert.equal(await entry.locator(`input[name="defaultAuthors.0.${name}"]`).inputValue(), BUILTIN_AUTHOR_EXAMPLE[name], `unconfigured new-task default ${name}`);
  assert.deepEqual((await settings()).defaultAuthors, [], "displaying the example does not rewrite historical settings");
  await entry.locator('input[name="defaultAuthors.0.name"]').fill("Default Author One");
  await entry.locator('input[name="defaultAuthors.0.affiliation"]').fill("Synthetic Institute");
  const saved = h.page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith("/api/v4/lightweight/author-defaults"));
  await entry.getByRole("button", { name: "Save Default Authors", exact: true }).click();
  assert.equal((await saved).status(), 200);
  await untilPage(h, "[data-lw-default-authors]", "Saved as default authors.");
  assert.equal((await settings()).defaultAuthors[0].name, "Default Author One");
  assert.equal((await settings()).lightweightAuthorDefaultsSaved, true);
  assert.equal(await lwTasks(), 0, "no task was created");
  await entry.scrollIntoViewIfNeeded();
  await h.screenshot("ui-16-empty-workspace-author-entry", { locator: entry });
  record.checkpoints.push("empty workspace: folded Author Information reachable at 1440/1100/820 px; Save Default Authors writes settings.defaultAuthors; 0 tasks");
});

test("M187: New Project records the backend default objective without a User goal panel", async () => {
  await openWorkspacePage(h, "Research");
  assert.equal(await h.page.locator("[data-lw-goal-create]").count(), 0);
  await h.screenshot("m187-source-only-empty-state", { locator: h.page.locator(".conversation-body") });
  const created = h.page.waitForRequest(request => request.method() === "POST" && new URL(request.url()).pathname === "/api/v4/lightweight/tasks");
  taskId = await newProject(h);
  const body = (await created).postDataJSON();
  assert.equal(body.userGoal, undefined);
  const metadata = JSON.parse(await fs.readFile(path.join(h.taskRoot(taskId), "run", "user-goal.json"), "utf8"));
  assert.equal(metadata.submissionPotentialDefaulted, true);
  assert.equal(h.provider.calls.length, 0);
  record.checkpoints.push("New Project -> POST /tasks with no userGoal -> recorded backend default; no User goal panel or model call");
});

test("FP-AU04 saved authors become defaults for the next New Project (and again after a backend restart)", async () => {
  assert.equal(await field(0, "name").inputValue(), "Default Author One");
  const snapshot = (await view(h, taskId)).authors;
  assert.deepEqual([snapshot.version, snapshot.source, snapshot.authors[0].name], [1, "defaults_at_creation", "Default Author One"]);
  // UI-17: the description line names the snapshot version.
  assert.match(await h.page.locator(".author-metadata .muted").first().innerText(), /^Task author snapshot v1 · saved \d{4}-\d\d-\d\d \d\d:\d\d\./);
  await h.restartBackend();
  again = await newProject(h);
  assert.notEqual(again, taskId, "New Project names the task it created");
  assert.equal((await view(h, again)).authors.authors[0].name, "Default Author One");
  await openProject(h, "New research task");
  record.checkpoints.push("New Project copies the saved default authors into snapshot v1 (defaults_at_creation), also after a backend restart");
});

test("FP-AU01 add, move and remove authors then save to the lw snapshot (UI-17 line shows the new version)", async () => {
  await h.page.goto(`${h.origin}/?session=${taskId}`, { waitUntil: "networkidle" });
  await openWorkspacePage(h, "Settings");
  await until(() => currentSessionId(h) === taskId, "first task open");
  await h.page.getByRole("button", { name: "Add Author", exact: true }).click();
  await field(1, "name").fill("Second Author");
  await h.page.getByRole("button", { name: "Add Author", exact: true }).click();
  await field(2, "name").fill("Third Author");
  await h.page.locator(".author-card").nth(2).getByRole("button", { name: "Up", exact: true }).click();
  await h.page.locator(".author-card").nth(0).getByRole("button", { name: "Down", exact: true }).click();
  await h.page.locator(".author-card").nth(2).getByRole("button", { name: "Remove", exact: true }).click();
  const saved = h.page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith(`/tasks/${taskId}/authors`));
  await h.page.getByRole("button", { name: "Save Authors", exact: true }).click();
  assert.equal((await saved).status(), 200);
  const snapshot = await untilView(h, taskId, value => value.authors.version === 2, "snapshot v2");
  assert.deepEqual(snapshot.authors.authors.map(author => author.name), ["Third Author", "Default Author One"]);
  await untilPage(h, ".author-metadata", "Task author snapshot v2");
  await h.page.reload({ waitUntil: "networkidle" });
  await openWorkspacePage(h, "Settings");
  assert.deepEqual([await field(0, "name").inputValue(), await field(1, "name").inputValue()], ["Third Author", "Default Author One"]);
  await h.screenshot("ui-17-author-snapshot", { locator: h.page.locator(".author-metadata") });
  record.checkpoints.push("add two, move, remove one, Save Authors -> PUT authors -> snapshot v2 in the saved order; the line reads 'Task author snapshot v2 · saved …'");
});

test("FP-AU02 all six visible author fields round-trip", async () => {
  const values = { name: "Full Field Author", affiliation: "Synthetic Laboratory", address: "1 Synthetic Road", email: "full.field@example.invalid", orcid: "0000-0000-0000-0001", fund: "Synthetic grant 42" };
  for (const [name, value] of Object.entries(values)) await field(0, name).fill(value);
  const saved = h.page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith(`/tasks/${taskId}/authors`));
  await h.page.getByRole("button", { name: "Save Authors", exact: true }).click();
  assert.equal((await saved).status(), 200);
  const snapshot = await untilView(h, taskId, value => value.authors.version === 3, "snapshot v3");
  const saved0 = snapshot.authors.authors[0];
  assert.deepEqual(Object.keys(saved0).sort(), ["address", "affiliation", "email", "fund", "id", "name", "orcid"]);
  for (const [name, value] of Object.entries(values)) assert.equal(saved0[name], value, name);
  await h.page.reload({ waitUntil: "networkidle" });
  for (const [name, value] of Object.entries(values)) assert.equal(await field(0, name).inputValue(), value, name);
  record.checkpoints.push("six fields saved (seven keys with id) and read back after a reload");
});

test("FP-AU03 unsaved author draft survives reload and project switch", async () => {
  await field(0, "affiliation").fill("Unsaved Draft Affiliation");
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".author-metadata", "Unsaved author draft restored.");
  assert.equal(await field(0, "affiliation").inputValue(), "Unsaved Draft Affiliation");
  // Switching saves the draft first, as the original page does.
  const saved = h.page.waitForResponse(response => response.request().method() === "PUT" && response.url().endsWith(`/tasks/${taskId}/authors`));
  await openWorkspacePage(h, "Projects");
  await h.page.locator("button.session-card").filter({ hasNotText: "Does the synthetic" }).nth(0).locator("span").first().click();
  assert.equal((await saved).status(), 200);
  await untilView(h, taskId, value => value.authors.authors[0].affiliation === "Unsaved Draft Affiliation", "draft saved before the switch");
  // The switch has finished only when the address bar names the other project (the next step starts from there).
  await until(() => currentSessionId(h) === again, "the project switched to in the address bar");
  record.checkpoints.push("unsaved edit restored after reload ('Unsaved author draft restored.'); saved as a new snapshot before a project switch");
});

test("FP-AU07 author form reachable after New Project, reload and restart", async () => {
  // The feature list asks for the save flow in each of the three cases, on the project New Project created
  // (its id from the POST /tasks answer; the author PUT of each case must name that id).
  const id = await newProject(h);
  assert.ok(![taskId, again].includes(id), "a project that did not exist before New Project");
  const saves = [];
  const saveOn = async (label, orcid) => {
    await openWorkspacePage(h, "Settings");
    await pageReady(h);
    assert.equal(currentSessionId(h), id, `${label}: the new project is open`);
    const button = h.page.getByRole("button", { name: "Save Authors", exact: true });
    assert.ok(await button.isVisible(), `${label}: Save Authors is visible`);
    await until(async () => (await field(0, "name").inputValue()).length > 0, `${label}: the task's authors shown`);
    const version = (await view(h, id)).authors.version;
    await field(0, "orcid").fill(orcid);
    const saved = h.page.waitForResponse(response => response.request().method() === "PUT" && /^\/api\/v4\/lightweight\/tasks\/[^/]+\/authors$/.test(new URL(response.url()).pathname));
    await button.click();
    try {
      const answer = await saved;
      assert.equal(new URL(answer.url()).pathname, `/api/v4/lightweight/tasks/${id}/authors`, `${label}: saved to the new project`);
      assert.equal(answer.status(), 200);
    } catch (error) {
      record.au07Failure = { label, url: h.page.url(), id, banners: await h.page.locator(".error-banner").allInnerTexts(), status: await h.page.locator(".author-save-status").allInnerTexts(),
        requests: h.requests.slice(-12).map(item => `${item.method} ${item.path} ${item.status}`) };
      await h.screenshot("failure-fp-au07", { fullPage: true });
      throw error;
    }
    const after = await untilView(h, id, value => value.authors.version === version + 1, `${label}: snapshot v${version + 1}`);
    assert.equal(after.authors.authors[0].orcid, orcid, `${label}: the saved value`);
    saves.push({ case: label, version: after.authors.version });
  };
  await saveOn("after New Project", "0000-0000-0000-0005");
  await h.page.reload({ waitUntil: "networkidle" });
  await saveOn("after a page reload", "0000-0000-0000-0006");
  await h.restartBackend();
  await h.page.reload({ waitUntil: "networkidle" });
  await saveOn("after a backend restart and a reload", "0000-0000-0000-0007");
  assert.deepEqual(saves.map(item => item.version), [2, 3, 4], "one new snapshot per case, starting from the creation snapshot v1");
  record.au07 = { id, saves };
  record.checkpoints.push("on the project New Project created (id from the POST answer): the form is there and saves after New Project, after a page reload and after a backend restart (three PUT authors to that id, versions 2, 3, 4)");
});

test("M187: an existing task keeps its goal record and has no append panel", async () => {
  await h.page.goto(`${h.origin}/?session=${taskId}`, { waitUntil: "networkidle" });
  await pageReady(h);
  const before = await fs.readFile(path.join(h.taskRoot(taskId), "run", "user-goal.md"), "utf8");
  assert.equal(await h.page.locator("[data-lw-goal-append], [data-lw-rc-goal]").count(), 0);
  await h.page.reload({ waitUntil: "networkidle" });
  assert.equal(await fs.readFile(path.join(h.taskRoot(taskId), "run", "user-goal.md"), "utf8"), before);
  assert.equal(h.provider.calls.length, 0);
  record.checkpoints.push("existing task: no User goal append panel; record unchanged by opening and reloading");
});

test("M187: with a project open, New Project creates exactly one task immediately", async () => {
  await pageReady(h);
  assert.equal(currentSessionId(h), taskId, "a project is open");
  const tasksBefore = await lwTasks();
  const id = await newProject(h);
  assert.equal(await lwTasks(), tasksBefore + 1, "one task created");
  assert.equal(await h.page.locator("[data-lw-goal-create]").count(), 0);
  assert.equal(h.provider.calls.length, 0);
  record.checkpoints.push(`a project open: one click creates and opens ${id}; one task added, no model call or goal form`);
});

test("no page error, no request outside the origin, no backend request outside loopback", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});
