// Browser layer, feature list group S (FP-S01, FP-S02 (M7), FP-S03, FP-S04, FP-S05) and interface item UI-20 (upload and
// "no longer used"). Starts from an empty workspace: the first upload creates the task, as before.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { sha256, startBrowserHarness, until, writeResult } from "./harness.ts";
import { openWorkspacePage, currentSessionId, LW_ID, newProject, send, SYNTHETIC_SOURCE as SOURCE, untilPage, untilView, view } from "./steps.ts";

let h, taskId, fileId, filePath;
const record = { file: "fp-sources", checkpoints: [] };
before(async () => { h = await startBrowserHarness({ flag: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }], label: "sources" }); });
beforeEach(async () => { await openWorkspacePage(h, "Files & Manuscript"); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-sources", record);
  await h.close();
});
const upload = async (name, buffer, mimeType = "application/x-tex") => {
  await openWorkspacePage(h, "Research");
  await h.page.locator('.upload-control input[type="file"]').setInputFiles({ name, mimeType, buffer });
};
const row = name => h.page.locator(".document-row").filter({ hasText: name });

test("FP-S01 upload registers a user-provided file offered in full in the next request (Reference Intake: a task source file at level two since M7; the first upload creates the task)", async () => {
  await h.gotoApp();
  const registered = h.page.waitForResponse(response => response.request().method() === "POST" && /\/api\/v4\/lightweight\/tasks\/[^/]+\/files$/.test(new URL(response.url()).pathname));
  await upload("synthetic-source.tex", SOURCE);
  assert.equal((await registered).status(), 201);
  taskId = await until(() => { const value = currentSessionId(h); return value && LW_ID.test(value) ? value : null; }, "the task created by the first upload");
  const current = await view(h, taskId);
  assert.equal(current.files.length, 1);
  ({ fileId, path: filePath } = current.files[0]);
  assert.equal(current.files[0].origin, "user_provided");
  assert.equal(current.files[0].sha256, sha256(SOURCE));
  await untilPage(h, ".pdf-documents-panel", "User provided");
  assert.equal(await row("synthetic-source.tex").locator('[data-lw-origin="user_provided"]').innerText(), "User provided");
  assert.equal(await row("synthetic-source.tex").getByRole("button").getAttribute("title"), "No longer use this file in later requests; the original is kept");
  const registry = (await fs.readFile(path.join(h.taskRoot(taskId), "run", "files.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(registry.map(line => [line.event, line.origin, line.originalName]), [["registered", "user_provided", "synthetic-source.tex"]]);
  await send(h, "continue");
  await untilView(h, taskId, value => value.deliveries.length === 1 && !value.engine.busy, "stage 1");
  // M7 (M4 decision D2): stages 01-03 give the task source files at level two, so the stage-01 request carries the upload's
  // whole text in its file block; a path alone (level three, as before M7) does not pass.
  const requestText = h.provider.calls[0].requestText;
  assert.ok(requestText.includes(`User-provided file "synthetic-source.tex"`), "the next request labels the upload as user-provided");
  assert.ok(requestText.includes(`----- begin ${filePath} -----\n${SOURCE.toString("utf8")}----- end ${filePath} -----`), "the next request carries the upload in full (level two)");
  await openWorkspacePage(h, "Files & Manuscript");
  await h.screenshot("ui-20-upload-user-provided", { locator: h.page.locator(".pdf-documents-panel") });
  record.checkpoints.push("first upload creates the lw task and registers the file as user_provided; the next request (Reference Intake) carries its whole text at level two");
});

test("FP-S03 opening a listed file returns the exact original bytes", async () => {
  const href = await row("synthetic-source.tex").locator("a").getAttribute("href");
  const answer = await h.page.request.get(`${h.origin}${href}`);
  assert.equal(answer.status(), 200);
  assert.equal(sha256(Buffer.from(await answer.body())), sha256(SOURCE));
  record.checkpoints.push("the file link returns the original bytes (sha256 equal)");
});

test("FP-S04 delete marks a file unused and keeps the original", async () => {
  let confirmation = null;
  h.page.once("dialog", dialog => { confirmation = dialog.message(); void dialog.accept(); });
  const marked = h.page.waitForResponse(response => response.request().method() === "DELETE" && response.url().endsWith(`/files/${fileId}`));
  // Post-M8 fix M6-18: the x is named for screen readers as what it does (flag on, a lightweight file), never "Delete".
  assert.equal(await row("synthetic-source.tex").getByRole("button", { name: "Delete synthetic-source.tex" }).count(), 0, "no x of the row is named Delete");
  await row("synthetic-source.tex").getByRole("button", { name: "Stop using synthetic-source.tex (original kept)", exact: true }).click();
  assert.equal((await marked).status(), 200);
  await untilPage(h, ".pdf-documents-panel", "No longer used · original kept");
  // UI-20 (M6 review): the confirmation says what x does on a lightweight file, not "Delete source file".
  assert.equal(confirmation, 'Stop using "synthetic-source.tex" in later requests? The original file is kept.');
  record.confirmation = confirmation;
  assert.ok(await row("synthetic-source.tex").getByRole("button").isDisabled());
  assert.equal(sha256(await fs.readFile(path.join(h.taskRoot(taskId), filePath))), sha256(SOURCE), "the original bytes are kept");
  await h.screenshot("ui-20-upload-and-delete", { locator: h.page.locator(".pdf-documents-panel") });
  const calls = h.provider.calls.length;
  await send(h, "continue");
  await untilView(h, taskId, value => value.deliveries.length === 2 && !value.engine.busy, "stage 2");
  assert.ok(!h.provider.calls[calls].requestText.includes(filePath), "a file no longer used is not offered again");
  record.checkpoints.push("x marks the file no longer used (row greyed with time, x disabled); original kept; the next request no longer lists it");
});

test("FP-S05 supplementary upload and user search are recorded as user operations", async () => {
  // A supplementary file while a call is in flight.
  h.provider.script = () => ({ content: "Held.", hold: new Promise(() => undefined) });
  await send(h, "continue");
  await untilView(h, taskId, value => value.openCall?.timer?.running === true, "a call in flight");
  const registered = h.page.waitForResponse(response => response.request().method() === "POST" && /\/files$/.test(new URL(response.url()).pathname));
  await upload("supplement.csv", Buffer.from("x,y\n1,2\n"), "text/csv");
  const status = (await registered).status();
  record.uploadWhileRunning = status;
  assert.equal(status, 201, "a supplementary upload is accepted while the stage runs");
  h.provider.script = () => ({ content: "Delivered after the supplement." });
  h.provider.releaseAll();
  await untilView(h, taskId, value => !value.engine.busy && value.deliveries.length === 3, "stage 3");
  // A user search: recorded as a user operation and executed by the source tools (M7; the harness injects the source bytes).
  assert.ok((await send(h, "/search arxiv synthetic browser query")) < 300);
  const tools = (await fs.readFile(path.join(h.taskRoot(taskId), "service", "user-tools.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(tools.length, 1);
  assert.equal(tools[0].origin, "user");
  assert.equal(tools[0].tool, "search");
  record.userTool = { status: tools[0].status, summary: tools[0].summary };
  // M6 review, batch 5: the page says what happened to the request (the recorded summary, below the composer where the
  // UI-19 hint is), instead of clearing the text with no feedback.
  await untilPage(h, "[data-lw-hint]", `Search request: ${tools[0].summary}`);
  // The notice is noted when the write answers; the page clears the text after it has re-read the project list (M6 gate).
  await until(async () => (await h.page.locator(".composer textarea").inputValue()) === "", "the text to be cleared (the request was recorded)", 20_000);
  assert.equal(await h.page.locator(".error-banner").count(), 0);
  const registry = (await fs.readFile(path.join(h.taskRoot(taskId), "run", "files.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.ok(registry.some(line => line.event === "registered" && line.originalName === "supplement.csv" && line.origin === "user_provided" && line.requestedBy === "user"));
  record.checkpoints.push(`upload while the stage ran: HTTP ${status}, registered user_provided; /search recorded in service/user-tools.jsonl with origin user (${tools[0].status}), its summary shown below the composer`);
});

test("FP-S02 pasting an arXiv id creates the source (the user's acquire request: TeX first, retrieved and extracted files registered, the result below the composer)", async () => {
  await openWorkspacePage(h, "Research");
  // M7: an arXiv reference typed in the chat is fetched, as the note beside Upload Source says (the harness serves synthetic TeX bytes).
  assert.equal(await h.page.locator(".composer-tools p.muted").innerText(), "For best results, upload the source paper as TeX or enter its arXiv identifier in the chat.");
  assert.ok((await send(h, "arXiv:2401.00001")) < 300);
  const tools = (await fs.readFile(path.join(h.taskRoot(taskId), "service", "user-tools.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const acquire = tools.at(-1);
  assert.deepEqual([acquire.tool, acquire.origin, acquire.status, acquire.params], ["acquire", "user", "completed", { url: "2401.00001" }]);
  assert.match(acquire.summary, /^Obtained arXiv 2401\.00001 as its TeX source from https:\/\/arxiv\.org\/src\/2401\.00001\./);
  await untilPage(h, "[data-lw-hint]", `Acquire request: ${acquire.summary}`);
  const registry = (await fs.readFile(path.join(h.taskRoot(taskId), "run", "files.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const retrieved = registry.find(line => line.event === "registered" && line.origin === "retrieved" && line.retrieval?.url === "https://arxiv.org/src/2401.00001");
  assert.ok(retrieved, "the original is registered as retrieved");
  assert.equal(retrieved.requestedBy, "user");
  assert.equal(retrieved.retrieval.mode, "injected_test", "the harness's bytes are never a live retrieval");
  assert.ok(registry.some(line => line.event === "registered" && line.origin === "extracted_from_source" && line.extraction?.representation === "tex_source" && line.requestedBy === "user"));
  assert.equal(await h.page.locator(".error-banner").count(), 0);
  // Post-M8 sweep review (M7-32): the retrieved original and the extracted text are rows of Uploaded Files with their origin
  // labels (UI-20), and each row's link opens the registered bytes. Before, only the user-provided row (FP-S01) was asserted
  // on the page, so a view or a page that left these files out failed no layer.
  const current = await view(h, taskId);
  await openWorkspacePage(h, "Files & Manuscript");
  const shown = {};
  for (const [origin, label] of [["retrieved", "Retrieved"], ["extracted_from_source", "Extracted"]]) {
    const files = current.files.filter(file => file.origin === origin && file.status === "in_use");
    assert.ok(files.length >= 1, `the task view lists the ${origin} file(s)`);
    const rows = h.page.locator(".pdf-documents-panel .document-row").filter({ has: h.page.locator(`[data-lw-origin="${origin}"]`) });
    await until(async () => (await rows.count()) === files.length, `${files.length} ${origin} row(s) in Uploaded Files`);
    const opened = [];
    for (let index = 0; index < files.length; index++) {
      const item = rows.nth(index);
      assert.equal(await item.locator(`[data-lw-origin="${origin}"]`).innerText(), label);
      const answer = await h.page.request.get(`${h.origin}${await item.locator("a").getAttribute("href")}`);
      assert.equal(answer.status(), 200);
      opened.push(sha256(Buffer.from(await answer.body())));
    }
    assert.deepEqual(opened.sort(), files.map(file => file.sha256).sort(), `each ${origin} row opens the registered bytes`);
    for (const file of files) assert.equal(sha256(await fs.readFile(path.join(h.taskRoot(taskId), ...file.path.split("/")))), file.sha256, `${file.path} on disk`);
    shown[origin] = files.length;
  }
  record.checkpoints.push(`arXiv:2401.00001 typed in the chat: acquire recorded as a user operation (${acquire.status}); original registered retrieved (${retrieved.path}), TeX text extracted; summary shown below the composer; Uploaded Files lists ${shown.retrieved} Retrieved and ${shown.extracted_from_source} Extracted row(s), each opening the registered bytes (UI-20; post-M8 sweep review, M7-32)`);
});

test("Uploaded Files scrolls a long list inside its own panel", async () => {
  const lastName = "scroll-fixture-14.tex";
  for (let index = 1; index <= 14; index++) {
    const saved = await h.service().addFile(taskId, { fileName: `scroll-fixture-${index}.tex`, mediaType: "application/x-tex", contentBase64: SOURCE.toString("base64") });
    assert.equal(saved.status, 201);
  }
  await h.page.reload({ waitUntil: "networkidle" });
  await openWorkspacePage(h, "Files & Manuscript");
  const panel = h.page.locator(".pdf-documents-panel");
  const list = panel.locator(".pdf-documents-scrollable-content");
  await list.getByRole("link", { name: lastName, exact: true }).waitFor();
  await list.hover();
  const before = await list.evaluate(element => ({ height: element.clientHeight, content: element.scrollHeight, top: element.scrollTop }));
  assert.ok(before.content > before.height, "the list is shorter than its contents");
  const header = panel.getByRole("heading", { name: "Uploaded Files", exact: true });
  const headerTop = (await header.boundingBox()).y;
  await h.page.mouse.wheel(0, 260);
  await until(() => list.evaluate((element, top) => element.scrollTop > top, before.top), "wheel scrolls the file list");
  assert.equal((await header.boundingBox()).y, headerTop, "the panel heading stays above the scrolling list");
  await list.getByRole("link", { name: lastName, exact: true }).scrollIntoViewIfNeeded();
  const href = await list.getByRole("link", { name: lastName, exact: true }).getAttribute("href");
  const answer = await h.page.request.get(`${h.origin}${href}`);
  assert.equal(answer.status(), 200);
  assert.equal(sha256(Buffer.from(await answer.body())), sha256(SOURCE), "a file at the end still opens its original bytes");
  record.checkpoints.push("Uploaded Files: the mouse wheel scrolls long lists independently of the heading, and the last file still opens");
});

test("an acquired arXiv original admits the first browser stage without an upload", async () => {
  const id = await newProject(h);
  const calls = h.provider.calls.length;
  assert.ok((await send(h, "arXiv:2401.00001")) < 300);
  await untilPage(h, "[data-lw-hint]", /Acquire request: Obtained arXiv 2401\.00001/);
  const { files } = await view(h, id);
  assert.ok(files.some(file => file.origin === "retrieved" && file.requestedBy === "user" && file.status === "in_use"));
  assert.ok(files.every(file => file.origin !== "user_provided"));
  assert.equal(h.provider.calls.length, calls, "acquisition makes no model call");
  assert.equal(await send(h, "1"), 202);
  await untilView(h, id, value => value.deliveries[0]?.stageId === "reference_intake" && !value.engine.busy, "arXiv-only first stage delivered");
  assert.equal(h.provider.calls.length, calls + 1);
  record.checkpoints.push("a new task with only the arXiv original acquired through chat starts Reference Intake normally");
});

test("no page error, no request outside the origin, no backend request outside loopback", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});
