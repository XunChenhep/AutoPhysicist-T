// Browser layer, M10a part B (interface adaptation UI-13 and UI-15; charter 11): each delivery card of a saved stage
// boundary has "Create linked run from here…"; its preview lists the inherited content, the historical judgements and
// limits, the consumption so far and the new run's configuration (M11a part C: no Save checkpoint (ZIP) link); Create linked run opens
// the new task, which waits for the user with Auto off and nothing sent; its inherited stages are "Inherited" (chips and
// cards, with their source task), never "Delivered". Constructed run: the scripted provider on 127.0.0.1; fake PDF compiler.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startBrowserHarness, until, writeResult } from "./harness.ts";
import { openWorkspacePage, currentSessionId, newProject, untilPage, untilView, view } from "./steps.ts";

let h;
const record = { file: "fp-m10a-linked", checkpoints: [] };
const CONFIRMATION = "idea_confirmation";
before(async () => { h = await startBrowserHarness({ flag: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }], label: "m10a-linked" }); });
after(async () => {
  if (!h) return;
  record.providerCalls = h.provider.calls.length; record.pageErrors = h.pageErrors; record.blockedBrowser = h.blockedBrowser; record.blockedBackend = h.blockedBackend;
  record.requests = h.requests.length;
  await writeResult("fp-m10a-linked", record);
  await h.close();
});

let origin;
let linked;

test("UI-13: Create linked run from here… on the Idea Selection card opens the preview (inherited content, historical judgements and limits, consumption, new run configuration; Create linked run and Cancel only)", async () => {
  await h.gotoApp();
  origin = await newProject(h);
  h.provider.script = (_call, number) => ({ content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` });
  assert.equal((await h.service().setBoundary(origin, { stopAfterStageId: CONFIRMATION })).ok, true);
  assert.equal((await h.service().setAuto(origin, { enabled: true, modelId: "browser-a" })).ok, true);
  await untilView(h, origin, value => value.deliveries.some(item => item.stageId === CONFIRMATION) && value.deliveries.every(item => item.pdf.status === "available"), "Idea Selection delivered, PDFs compiled", 120_000);
  assert.equal((await h.service().setAuto(origin, { enabled: false })).ok, true);
  const card = h.page.locator(`[data-lw-stage="${CONFIRMATION}"]`);
  await untilPage(h, `[data-lw-stage="${CONFIRMATION}"] [data-lw-linked-run-entry]`, "Create linked run from here…");
  const entries = await h.page.locator("[data-lw-linked-run-entry] button").evaluateAll(buttons => buttons.map(button => ({ disabled: button.disabled })));
  assert.equal(entries.length, 7, "one entry per delivered stage");
  assert.ok(entries.every(item => !item.disabled), "every saved boundary");
  const calls = h.provider.calls.length;
  await card.getByRole("button", { name: "Create linked run from here…" }).click();
  const dialog = h.page.locator(`[data-lw-linked-run-preview="${CONFIRMATION}"]`);
  await untilPage(h, `[data-lw-linked-run-preview="${CONFIRMATION}"]`, "Historical conclusions and limits");
  const text = await dialog.innerText();
  assert.match(text, /Inherited content \(7 stages, \d+ files/);
  assert.match(text, /historical judgement, to be re-checked/);
  assert.match(text, /Consumption so far/);
  assert.match(text, /New run configuration/);
  assert.match(text, /Auto off/);
  assert.match(text, /The linked run waits for you \(linked run created\), Auto off; nothing is sent\./);
  // M11a part C (owner's decision of 2026-09-29): the Save checkpoint (ZIP) link is removed; the export stays in the API.
  assert.equal(await dialog.getByRole("link").count(), 0, "no link in the preview");
  assert.deepEqual(await dialog.getByRole("button").allInnerTexts(), ["Create linked run", "Cancel"]);
  assert.equal((await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${origin}/export.zip?boundary=${CONFIRMATION}`)).status(), 200, "the checkpoint export is still an API route");
  // The dialog is taller than the panel at 1000 px: a taller window for the picture only, then back.
  await h.page.setViewportSize({ width: 1440, height: 2400 });
  await dialog.scrollIntoViewIfNeeded();
  await h.screenshot("ui-13-linked-run-preview", { locator: dialog });
  await h.page.setViewportSize({ width: 1440, height: 1000 });
  assert.equal(h.provider.calls.length, calls, "the preview calls no model");
  record.checkpoints.push("UI-13: entry on every delivered stage's card; preview with inherited content, historical judgements, limits, consumption, new run configuration, Create linked run and Cancel (no Save checkpoint (ZIP) since M11a part C; the export route answers 200); no model call");
});

test("UI-13/UI-15: Create linked run opens the new task: waiting for the user (linked run created), Auto off, nothing sent; its inherited stages are Inherited in the chips and the cards", async () => {
  const calls = h.provider.calls.length;
  const dialog = h.page.locator(`[data-lw-linked-run-preview="${CONFIRMATION}"]`);
  const created = h.page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/linked-runs"));
  await dialog.getByRole("button", { name: "Create linked run" }).click();
  const answer = await created;
  assert.equal(answer.status(), 201);
  linked = String((await answer.json())?.task?.taskId ?? "");
  assert.notEqual(linked, origin);
  await until(() => currentSessionId(h) === linked, "the linked run opened in the workspace");
  await untilPage(h, "[data-lw-linked-run]", `Inherited from ${origin} after 07 Idea Selection`);
  const value = await view(h, linked);
  assert.deepEqual(value.engine.machine, { kind: "waiting_user", reason: "linked_run_created" });
  assert.equal(value.runConfig.auto, false);
  assert.equal(value.task.requestCount, 0);
  assert.equal(h.provider.calls.length, calls, "creating the linked run calls no model");
  const chips = await h.page.locator(".workflow-stage-chip").evaluateAll(elements => elements.slice(0, 8).map(element => ({ text: element.querySelector("small")?.textContent ?? "", className: element.className, title: element.getAttribute("title") ?? "" })));
  assert.ok(chips.slice(0, 7).every(chip => chip.text === "Inherited" && /\bdelivered\b/.test(chip.className) && !/\bdone\b/.test(chip.className)), JSON.stringify(chips.slice(0, 7)));
  assert.ok(chips.slice(0, 7).every(chip => chip.title.startsWith(`Inherited · from ${origin} · delivered there `)));
  assert.match(chips[7].className, /\bcurrent\b/);
  const cards = h.page.locator("[data-lw-inherited-stage]");
  assert.equal(await cards.count(), 7);
  assert.match(await cards.first().innerText(), new RegExp(`Inherited · from ${origin} · delivered there .* · historical judgement, to be re-checked`));
  assert.equal(await h.page.locator("[data-lw-edit-redo]").count(), 0, "no Edit or Redo on inherited stages");
  // M11a part C: no Open controls on the Linked run card and the inherited cards; the boundary card keeps the linked-run entry.
  assert.equal(await h.page.locator("[data-lw-linked-run] a, [data-lw-inherited-stage] a").count(), 0, "no Open inheritance list, Open body, Open PDF or Issues and revisions");
  assert.equal(await h.page.locator(`[data-lw-inherited-stage="${CONFIRMATION}"] [data-lw-linked-run-entry]`).count(), 1);
  const navigator = h.page.locator(".workflow-stage-track").first();
  await openWorkspacePage(h, "Research");
  await navigator.scrollIntoViewIfNeeded();
  await h.screenshot("ui-15a-inherited-chips", { locator: h.page.locator(".workflow-phase-card").nth(1) });
  const panel = h.page.locator("[data-lw-linked-run]");
  await openWorkspacePage(h, "Files & Manuscript");
  await h.page.setViewportSize({ width: 1440, height: 1800 });
  await panel.scrollIntoViewIfNeeded();
  await h.screenshot("ui-15b-inherited-cards", { locator: h.page.locator(".artifact-actions-panel") });
  await h.page.setViewportSize({ width: 1440, height: 1000 });
  record.checkpoints.push("UI-13/UI-15: POST linked-runs 201; the page opens the new task (waiting, linked run created, Auto off, 0 calls); stages 1-7 Inherited (neutral chips, title with the source task), inherited cards without Edit or Redo and without Open controls (M11a part C), the boundary card keeps Create linked run from here…; no model call");
});
