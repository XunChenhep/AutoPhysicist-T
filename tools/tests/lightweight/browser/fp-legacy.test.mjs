// Browser layer, legacy tasks with the flag on (plan M6 acceptance "legacy read-only, rename/archive write the
// overlay and app-data/v4 unchanged"; feature list FP-A06 legacy part, FP-T04 entry state before M14b). The linked
// run builder is M14b and the frozen banner M14a: here the advancement entries are disabled (Auto) or answered by
// the backend's read-only refusal (a typed command), and nothing of the lightweight elements appears on a legacy task.
// The synthetic legacy session is a new manual-research session (no stage run): it has no adverse or unaccepted
// artifact. Those, and the comparison of legacy copies with the M1 screenshots and Q5 samples, are M14a/M16b (V5).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import { LEGACY_READ_ONLY_MESSAGE } from "../../../../server/src/lightweight/legacy/readOnlyGuard.ts";
import { LEGACY_READ_ONLY_HINT } from "../../../../src/lightweight/legacyRefusal.ts";
import { manifest, startBrowserHarness, until, writeResult } from "./harness.ts";
import { openWorkspacePage, currentSessionId, untilPage } from "./steps.ts";

let h, legacyBefore;
const record = { file: "fp-legacy", checkpoints: [] };
before(async () => { h = await startBrowserHarness({ flag: true, legacy: true, compiler: "fake", models: [{ id: "browser-a", label: "Browser A" }], label: "legacy" }); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-legacy", record);
  await h.close();
});
const v4Root = () => path.join(h.appData, "v4");
const overlay = async () => (await fs.readFile(path.join(h.appData, "lightweight", "legacy", "overlay.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line));
const HINT = "Legacy v4 tasks are read-only in the lightweight flow.";

test("a legacy task opens read-only: Auto is disabled with the linked-run hint, a typed command gets the read-only refusal, no active lw research control appears", async () => {
  legacyBefore = await manifest(v4Root());
  await h.gotoApp(`?session=${h.legacyIds.session}`);
  await until(() => currentSessionId(h) === h.legacyIds.session, "legacy open");
  await untilPage(h, ".projects-panel", "· v4 · read-only");
  await untilPage(h, "[data-lw-legacy-frozen]", "frozen and read-only");
  await openWorkspacePage(h, "Research");
  const on = h.page.getByRole("button", { name: "On", exact: true }), off = h.page.getByRole("button", { name: "Off", exact: true });
  assert.ok(await on.isDisabled()); assert.ok(await off.isDisabled());
  assert.ok((await on.getAttribute("title")).startsWith(HINT), await on.getAttribute("title"));
  for (const selector of ["[data-lw-research-state]", "[data-lw-stop-boundary]", "[data-lw-goal-append]", "[data-lw-pause-panel]", "[data-lw-manual-wait]"])
    assert.equal(await h.page.locator(selector).count(), 0, selector);
  const mark = h.requests.length;
  await h.page.locator(".composer textarea").fill("continue");
  const refused = h.page.waitForResponse(response => response.request().method() !== "GET" && response.url().includes(h.legacyIds.session));
  await h.page.locator(".composer button[type=submit]").click();
  const answer = await refused;
  assert.equal(answer.status(), 409);
  // The answer is the guard's (M5): the plan's text (M5 item 6(a), check registry legacy-task-read-only), its code and
  // rejection record, for the records.
  const refusal = await answer.json();
  assert.deepEqual([refusal.error, refusal.code, refusal.rejection?.checkId], [LEGACY_READ_ONLY_MESSAGE, "legacy_task_read_only", "legacy-task-read-only"]);
  // M14 retains the exact refusal notice, but now names the connected Linked Run entry.
  // The separate historical runtime notice is not the command's refusal banner.
  await untilPage(h, ".error-banner", HINT);
  const refusalBanner = h.page.locator(".error-banner").filter({ hasText: HINT });
  assert.equal(await refusalBanner.count(), 1, "one exact command-refusal notice, distinct from the historical runtime notice");
  const banner = (await refusalBanner.innerText()).trim();
  assert.equal(banner, `${LEGACY_READ_ONLY_HINT} No automatic resubmission. Your text remains in the editor.`);
  assert.match(banner, /use Linked Run/);
  assert.doesNotMatch(banner, /not available in this build/);
  assert.doesNotMatch(banner, /\p{Script=Han}/u, "no Chinese text in the banner");
  assert.ok(!banner.includes(refusal.error), "the guard's text stays in the answer");
  for (const raw of ["{", "\"code\"", "legacy_task_read_only", "checkId"]) assert.ok(!banner.includes(raw), `no ${raw} in the banner: ${banner}`);
  assert.equal(await h.page.locator(".composer textarea").inputValue(), "continue", "the text stays");
  record.refusal = { status: answer.status(), path: new URL(answer.url()).pathname, requests: h.requests.slice(mark).map(item => `${item.method} ${item.path} ${item.status}`) };
  await h.screenshot("m6-legacy-read-only-advancement-disabled", { fullPage: true });
  // M6 review: Upload Source on a legacy task gives the read-only hint at once; the v4 evidence form does not open and nothing is written.
  const uploadMark = h.requests.length;
  await h.page.locator('.upload-control input[type="file"]').setInputFiles({ name: "legacy-evidence.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic evidence.\n") });
  // The refusal above starts with the same hint, so wait for the banner to be exactly the hint (the upload's own notice).
  await until(async () => (await refusalBanner.allInnerTexts()).join("\n").trim() === LEGACY_READ_ONLY_HINT, "the upload's read-only hint");
  assert.equal(await h.page.locator("#research-evidence-heading").count(), 0, "the v4 evidence form does not open");
  assert.deepEqual(h.requests.slice(uploadMark).filter(item => item.method !== "GET"), [], "no write was sent");
  record.legacyUpload = { requests: h.requests.slice(uploadMark).map(item => `${item.method} ${item.path} ${item.status}`) };
  assert.deepEqual(await manifest(v4Root()), legacyBefore);
  assert.equal(h.provider.calls.length, 0);
  record.checkpoints.push("legacy task: frozen banner; Auto On/Off disabled with the hint; 'continue' answered 409 read-only (text kept); Upload Source gives the hint without the evidence form or a write; no active lw research controls; app-data/v4 unchanged; no call");
});

test("FP-A06 (legacy part in M6) a legacy task keeps the original artifact panel and viewing it only reads (adverse and unaccepted legacy artifacts: M14a)", async () => {
  await openWorkspacePage(h, "Files & Manuscript");
  const panel = h.page.locator(".artifact-actions-panel");
  assert.match(await panel.locator(".section-head .subtle-badge").innerText(), /artifacts$/, "the original V4OriginalArtifacts panel");
  assert.equal(await panel.locator("[data-lw-stage]").count(), 0);
  const mark = h.requests.length;
  await h.page.reload({ waitUntil: "networkidle" });
  await untilPage(h, ".artifact-actions-panel", "Artifact Actions");
  assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "viewing a legacy task only reads");
  assert.deepEqual(await manifest(v4Root()), legacyBefore);
  record.checkpoints.push("legacy task keeps the original artifact panel; viewing is GET only (the storage-level fallback reader of adverse and unaccepted records is M14a)");
});

test("legacy author edits and archive go to the overlay; Save Authors also sets the default authors (as before the flag, M5 decision); app-data/v4 is byte-identical", async () => {
  await openWorkspacePage(h, "Settings");
  const defaultAuthors = async () => JSON.parse(await fs.readFile(path.join(h.appData, "settings.json"), "utf8")).defaultAuthors ?? [];
  assert.deepEqual(await defaultAuthors(), []);
  await h.page.locator('input[name="authors.0.name"]').fill("Legacy Overlay Author");
  const saved = h.page.waitForResponse(response => response.request().method() === "PATCH" && response.url().includes(`/api/v4/workspace/metadata/${h.legacyIds.session}`));
  await h.page.getByRole("button", { name: "Save Authors", exact: true }).click();
  assert.equal((await saved).status(), 200);
  await until(async () => (await overlay()).some(line => Array.isArray(line.authors) && line.authors[0]?.name === "Legacy Overlay Author"), "authors in the overlay");
  // UI-17 (reconciled with the M5 decision): the legacy route keeps its original effect on the default authors for new
  // projects (FP-AU04); lw tasks created afterwards start from them. The original note under the form is unchanged.
  assert.deepEqual((await defaultAuthors()).map(author => author.name), ["Legacy Overlay Author"]);
  assert.match(await h.page.locator(".author-metadata .author-metadata-head p.muted").innerText(), /Saved as project metadata\. This does not modify accepted research artifacts/);
  h.page.once("dialog", dialog => void dialog.accept());
  const archived = h.page.waitForResponse(response => response.request().method() !== "GET" && response.url().includes("/api/v4/workspace/archive"));
  await openWorkspacePage(h, "Projects");
  await h.page.getByRole("button", { name: "Delete Legacy v4 task (synthetic)", exact: true }).click();
  assert.equal((await archived).status(), 200);
  await until(async () => (await overlay()).some(line => line.action === "archive" && line.sessionIds?.includes(h.legacyIds.session)), "archive in the overlay");
  await until(async () => !(await h.page.locator("button.session-card").allInnerTexts()).some(text => text.includes("Legacy v4 task (synthetic)")), "hidden");
  assert.deepEqual(await manifest(v4Root()), legacyBefore, "app-data/v4 is byte for byte unchanged");
  record.overlay = await overlay();
  record.checkpoints.push("legacy Save Authors and x (archive) write app-data/lightweight/legacy/overlay.jsonl; Save Authors also sets settings.defaultAuthors (original behaviour, UI-17 as reconciled); app-data/v4 byte-identical");
});

test("no page error, no request outside the origin, no backend request outside loopback", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});
