// Browser layer, M10a part A (interface adaptation UI-08 and UI-09; charter 3.2 and 4): after the Research Contract is
// delivered, its existing Artifact Actions card opens the saved files without a duplicate Stage Navigator fold; each
// delivery card has Edit (the authoritative body saved as a new version, the original kept) and Redo stage (only the
// stage just delivered, while the next stage has sent no call; the confirm dialog, then the delivery goes to history and
// the stage waits to run again). Constructed run: the scripted provider on 127.0.0.1 answers; fake PDF compiler.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startBrowserHarness, until, writeResult } from "./harness.ts";
import { WORKSPACE_PAGES, openWorkspacePage, newProject, send, untilPage, untilView, view } from "./steps.ts";

let h;
const record = { file: "fp-m10a", checkpoints: [] };
const RC = "research_target_contract";
before(async () => { h = await startBrowserHarness({ flag: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }], label: "m10a" }); });
after(async () => {
  if (!h) return;
  record.providerCalls = h.provider.calls.length; record.pageErrors = h.pageErrors; record.blockedBrowser = h.blockedBrowser; record.blockedBackend = h.blockedBackend;
  record.requests = h.requests.length;
  await writeResult("fp-m10a", record);
  await h.close();
});

let taskId;
const card = stageId => h.page.locator(`[data-lw-stage="${stageId}"]`);
const chipAppearance = index => h.page.locator(".workflow-stage-chip").nth(index).evaluate(element => ({ classes: element.className, fill: globalThis.getComputedStyle(element).backgroundColor }));

test("M203 / UI-08: no duplicate Research Contract fold; the existing delivery card opens MD and PDF", async () => {
  await h.gotoApp();
  taskId = await newProject(h);
  h.provider.script = (call, number) => ({ content: call.requestText.includes("(research_target_contract)")
    ? "# Research Contract\n\nResearch question: a synthetic browser fixture question.\n\nEvidence plan: synthetic, not a scientific result.\n"
    : `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  assert.equal((await h.service().setBoundary(taskId, { stopAfterStageId: RC })).ok, true);
  assert.equal((await h.service().setAuto(taskId, { enabled: true, modelId: "browser-a" })).ok, true);
  const waiting = await untilView(h, taskId, value => value.deliveries.some(item => item.stageId === RC) && value.deliveries.every(item => item.pdf.status === "available"), "Research Contract delivered, its PDF compiled", 120_000);
  assert.deepEqual(waiting.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal((await h.service().setAuto(taskId, { enabled: false })).ok, true);
  await untilPage(h, `[data-lw-stage="${RC}"]`, "Reading version: available");
  assert.equal(await h.page.locator("[data-lw-rc-record], [data-lw-rc-body], [data-lw-rc-goal], [data-lw-rc-options]").count(), 0);
  assert.doesNotMatch(await h.page.locator(".workflow-panel").innerText(), /saved research record/);
  const rc = card(RC);
  assert.deepEqual(await chipAppearance(7), { classes: "workflow-stage-chip delivered delivered-complete", fill: "rgb(20, 63, 52)" });
  for (const label of ["MD", "PDF"]) {
    const href = await rc.getByRole("link", { name: `Open ${label}`, exact: true }).getAttribute("href");
    const response = await h.page.request.get(`${h.origin}${href}`);
    assert.equal(response.status(), 200, `${label} remains accessible`);
    if (label === "MD") assert.match(await response.text(), /Research question: a synthetic browser fixture question\./);
    else assert.equal(Buffer.from(await response.body()).subarray(0, 5).toString(), "%PDF-");
  }
  assert.equal(waiting.rcSideBySide.anchorPath, "run/anchor-research-note.md", "the saved research anchor remains registered");
  assert.equal(h.provider.calls.length, 8, "opening saved files sends no model call");
  await rc.scrollIntoViewIfNeeded();
  await h.screenshot("ui-08-rc-artifact-access", { locator: rc });
  record.checkpoints.push("duplicate RC fold absent; existing stage-08 MD/PDF links return saved files, anchor retained, no extra call");
});

test("UI-09 Edit: the stage body is edited in its card and saved as a new version; the original is kept; the card says so", async () => {
  const rc = card(RC);
  await rc.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = rc.locator(`[data-lw-edit="stages/08-research_target_contract/body.md"] textarea`);
  await editor.waitFor();
  await h.page.waitForFunction(`document.querySelector('[data-lw-edit="stages/08-research_target_contract/body.md"] textarea')?.value.includes("Research question")`);
  await editor.fill("# Research Contract\n\nResearch question: the user's own wording of the synthetic question.\n");
  const draft = await editor.inputValue(), mark = h.requests.length, calls = h.provider.calls.length;
  for (const page of WORKSPACE_PAGES) await openWorkspacePage(h, page);
  await openWorkspacePage(h, "Files & Manuscript");
  assert.equal(await editor.inputValue(), draft, "the unsaved body editor survives all five navigation pages");
  assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "page navigation does not save or mutate the editor");
  assert.equal(h.provider.calls.length, calls, "navigation sends no model call");
  await rc.scrollIntoViewIfNeeded();
  await h.screenshot("ui-09a-edit-open", { locator: rc });
  await rc.getByRole("button", { name: "Save as new version" }).click();
  await untilPage(h, `[data-lw-stage="${RC}"]`, /Body: Version 2 · saved by you · /);
  const value = await view(h, taskId);
  const body = value.edits.find(file => file.path === "stages/08-research_target_contract/body.md");
  assert.deepEqual(body.versions.map(item => [item.kind, item.version, item.editor]), [["original", 1, "engine"], ["edit", 2, "user"]]);
  assert.equal(h.provider.calls.length, 8, "an edit calls no model");
  record.checkpoints.push("UI-09 Edit: body saved as version 2 (editor user), original kept as version 1; no model call");
});

test("UI-09 Redo stage: enabled only on the stage just delivered; confirmed, the delivery goes to history and the stage waits to run again", async () => {
  // The edit of the previous test queued the reading version of that stage again (no model call); while it compiles Redo
  // stage says so. Wait for that compile to end (the page's next poll), then read the buttons (M10a part B: the view reads
  // a few more records, and the poll that shows the ended compile came after the first read here).
  const redoButtons = h.page.locator('[data-lw-stage] button[aria-label^="Redo stage"]');
  await until(async () => (await redoButtons.evaluateAll(buttons => buttons.filter(button => !button.disabled).length)) === 1, "the reading-version compile after the edit has ended");
  const titles = await redoButtons.evaluateAll(buttons => buttons.map(button => ({ disabled: button.disabled, title: button.title })));
  assert.equal(titles.length, 8);
  assert.deepEqual(titles.filter(item => !item.disabled).length, 1, `only one card's Redo stage is enabled: ${JSON.stringify(titles.at(-1))}`);
  assert.ok(titles.slice(0, 7).every(item => item.disabled && /Only the most recently delivered stage can be redone/.test(item.title)));
  const rc = card(RC);
  await rc.scrollIntoViewIfNeeded();
  await h.screenshot("ui-09b-edit-and-redo", { locator: rc });
  h.page.once("dialog", dialog => { record.confirmText = dialog.message(); void dialog.accept(); });
  const redone = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/redo"));
  await rc.getByRole("button", { name: "Redo stage Research Contract" }).click();
  assert.equal((await redone).status(), 200);
  assert.match(record.confirmText, /^Redo Research Contract\? Its delivery is kept as history/);
  const value = await untilView(h, taskId, item => !item.deliveries.some(delivery => delivery.stageId === RC), "Research Contract redone");
  assert.equal(value.engine.position.stageId, RC);
  assert.equal(value.redo.done.length, 1);
  // M11a part C (owner's decision of 2026-09-29): no "Redone stages (N)" fold on the page; the redone delivery is in the view (API).
  await until(async () => (await h.page.locator(`[data-lw-stage="${RC}"]`).count()) === 0, "the card of the redone stage is gone until it is delivered again");
  assert.equal(await h.page.locator("[data-lw-redone]").count(), 0, "no Redone stages fold");
  const theme = await h.page.locator(".dashboard-shell").getAttribute("data-theme");
  assert.ok(["night", "day"].includes(theme));
  assert.deepEqual(await chipAppearance(7), { classes: "workflow-stage-chip current", fill: theme === "night" ? "rgb(43, 59, 92)" : "rgb(230, 237, 252)" }, "redo removes the active delivery fill and uses the resolved theme current-stage fill");
  assert.equal(await h.page.locator(".workflow-stage-chip.delivered-complete").count(), 7, "earlier full deliveries retain their green fill");
  assert.equal((await chipAppearance(6)).fill, "rgb(20, 63, 52)");
  assert.match(value.redo.done[0].bodyPath, /^history\//, "the earlier delivery is kept in history/");
  assert.equal(await h.page.locator("[data-lw-rc-record]").count(), 0, "the duplicate record panel stays absent");
  const earlierBody = await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/files/content?path=${encodeURIComponent(value.redo.done[0].bodyPath)}`);
  assert.equal(earlierBody.status(), 200);
  assert.match(await earlierBody.text(), /Research question: the user's own wording of the synthetic question\./, "redo preserves the edited body in history");
  assert.ok(value.redo.done[0].pdfPath, "redo retains the earlier PDF path");
  const earlierPdf = await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/files/content?path=${encodeURIComponent(value.redo.done[0].pdfPath)}`);
  assert.equal(earlierPdf.status(), 200);
  assert.equal(Buffer.from(await earlierPdf.body()).subarray(0, 5).toString(), "%PDF-", "the historical PDF remains readable");
  assert.equal(h.provider.calls.length, 8, "a redo calls no model");
  const state = h.page.locator("[data-lw-research-state]");
  assert.equal(await state.getByRole("button", { name: "Edit" }).count(), 0, "the Research state card has no Edit (M11a part C)");
  await state.scrollIntoViewIfNeeded();
  await h.screenshot("ui-09c-redo-done", { locator: state });
  record.checkpoints.push("UI-09 Redo stage: one enabled button (the stage just delivered), confirm dialog, POST redo 200, RC back to waiting, earlier delivery kept in history/ (the view's redo.done; no Redone stages fold since M11a part C); no model call");
});

test("M205 redelivery restores only the actual delivery fill and preserves the earlier body and PDF history", async () => {
  const before = await view(h, taskId);
  assert.equal(await send(h, "1"), 202);
  const delivered = await untilView(h, taskId, value => value.deliveries.some(item => item.stageId === RC) && !value.engine.busy && !value.redo.pending, "Research Contract delivered again");
  await untilPage(h, `[data-lw-stage="${RC}"]`, "Delivered");
  assert.deepEqual(await chipAppearance(7), { classes: "workflow-stage-chip delivered delivered-complete", fill: "rgb(20, 63, 52)" });
  assert.equal(await h.page.locator(".workflow-stage-chip.delivered-complete").count(), 8);
  assert.deepEqual(delivered.redo.done, before.redo.done, "redelivery keeps the prior delivery history");
  assert.equal(h.provider.calls.length, 9, "redelivery makes exactly one synthetic request");
  assert.equal(await h.page.locator("[data-lw-rc-record], [data-lw-rc-body], [data-lw-rc-goal], [data-lw-rc-options]").count(), 0);
  for (const relative of [delivered.redo.done[0].bodyPath, delivered.redo.done[0].pdfPath]) {
    const response = await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/files/content?path=${encodeURIComponent(relative)}`);
    assert.equal(response.status(), 200, "historical body and PDF stay readable after redelivery");
  }
  record.checkpoints.push("M205 redo removes current green, earlier stages stay green, full redelivery restores green with original body/PDF history still readable");
});
