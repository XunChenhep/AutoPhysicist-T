// Browser layer, feature list group G and X (FP-G01, FP-G02, FP-G03, FP-G06, FP-X06) and interface items UI-19
// (free text: inline hint), UI-22 (manual hand-off: request package export, declared author, import) and UI-23
// (raw records and diagnostics). No model is registered: every call uses the manual channel (no provider call).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { manifest, sha256, startBrowserHarness, until, writeResult } from "./harness.ts";
import { openWorkspacePage, newProject, send, untilPage, untilView, uploadSyntheticSource, view } from "./steps.ts";

let h, taskId, callId;
const record = { file: "fp-diagnostics", checkpoints: [] };
const ANSWER = "Reference intake answer written by hand for the browser layer (synthetic; not a scientific result).";
before(async () => { h = await startBrowserHarness({ flag: true, compiler: "fake", label: "diagnostics" }); });
beforeEach(async () => { await openWorkspacePage(h, "Files & Manuscript"); });
after(async () => {
  if (!h) return;
  Object.assign(record, { providerCalls: h.provider.calls.length, pageErrors: h.pageErrors, blockedBrowser: h.blockedBrowser, blockedBackend: h.blockedBackend });
  await writeResult("fp-diagnostics", record);
  await h.close();
});

test("UI-19 free text gets an inline hint: nothing is sent or written, the text stays in the composer", async () => {
  await h.gotoApp();
  taskId = await newProject(h);
  const before = await manifest(h.taskRoot(taskId));
  const text = "Could you also look at the low-temperature limit?";
  assert.equal(await send(h, text), 200);
  await untilPage(h, "[data-lw-hint]", "was not sent to a model");
  assert.equal(await h.page.locator("[data-lw-hint]").getAttribute("role"), "note");
  // M6 review, batch 4: the hint is added inside a polite live region that was already there (read out after Send);
  // the region has display: contents, so it adds no box to the composer grid.
  assert.deepEqual(await h.page.locator("[data-lw-hint]").evaluate(element => { const region = element.closest("[aria-live]");
    return region ? [region.getAttribute("aria-live"), region.ownerDocument.defaultView.getComputedStyle(region).display] : null; }), ["polite", "contents"]);
  assert.equal(await h.page.locator(".composer textarea").inputValue(), text, "the text stays");
  assert.equal(await h.page.locator(".error-banner").count(), 0, "not shown as an error");
  assert.deepEqual(await manifest(h.taskRoot(taskId)), before, "nothing was written");
  await h.screenshot("ui-19-free-text-inline-hint", { locator: h.page.locator(".composer") });
  await h.page.locator(".composer textarea").fill("");
  assert.equal(await h.page.locator("[data-lw-hint]").count(), 0, "editing clears the hint");
  record.checkpoints.push("free text -> role=note hint (not an error), text kept, task directory byte-identical");
});

test("FP-G01 export link downloads the current call package (UI-22)", async () => {
  await uploadSyntheticSource(h, taskId);
  assert.equal(await send(h, "continue"), 202);
  const waiting = await untilView(h, taskId, value => value.manualWait !== null, "a manual wait");
  callId = waiting.manualWait.callId;
  assert.equal(waiting.engine.machine.activity, "awaiting_manual");
  await untilPage(h, "[data-lw-manual-wait]", callId);
  // M6 review, batch 4: only the banner's text is a status region; its links and the author select are outside it.
  assert.equal(await h.page.locator("[data-lw-manual-wait]").getAttribute("role"), null);
  assert.deepEqual(await h.page.locator('[data-lw-manual-wait] [role="status"]').evaluateAll(regions => regions.map(region => region.querySelectorAll("a, select, button").length)), [0]);
  assert.equal(await h.page.locator('[data-lw-manual-wait] select[aria-label="Answer written by"]').count(), 1);
  const placeholder = await h.page.locator(".composer textarea").getAttribute("placeholder");
  assert.equal(placeholder, `Paste the complete answer for call ${callId} and Send. It is imported for that call only.`);
  await h.screenshot("ui-22-manual-handoff", { locator: h.page.locator(".composer") });
  const [download] = await Promise.all([h.page.waitForEvent("download"), h.page.locator("[data-lw-export-package]").click()]);
  const file = path.join(h.root, "download-package.json");
  await download.saveAs(file);
  const pkg = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(pkg.callId, callId);
  const request = pkg.files.find(entry => entry.name === "request.md");
  const sent = await fs.readFile(path.join(h.taskRoot(taskId), "calls", callId, "request.md"));
  assert.equal(request.sha256, sha256(sent), "the package is the request as prepared");
  assert.equal(Buffer.from(request.text).length, sent.length);
  const serializedPackage = JSON.stringify(pkg);
  const keyPrefix = /(?<![A-Za-z0-9_-])sk-/;
  assert.equal(serializedPackage.includes("sk-browser-harness-0000"), false, "the browser fixture key is absent");
  assert.equal(keyPrefix.test(serializedPackage) || pkg.files.some(entry => keyPrefix.test(entry.text)), false, "no standalone key prefix in the package");
  assert.equal(h.provider.calls.length, 0, "the manual channel sends nothing");
  record.package = { callId, files: pkg.files.map(entry => ({ name: entry.name, bytes: entry.bytes, sha256: entry.sha256 })) };
  record.checkpoints.push("manual wait: hand-off shows above the composer; Export request package downloads the package whose request.md sha equals calls/<callId>/request.md; no key");
});

test("FP-G02 pasting a manual answer delivers the waiting call (declared author recorded)", async () => {
  await openWorkspacePage(h, "Research");
  await h.page.getByLabel("Answer written by", { exact: true }).first().selectOption("person");
  const posted = h.page.waitForRequest(request => request.method() === "POST" && request.url().endsWith(`/tasks/${taskId}/messages`));
  await send(h, ANSWER);
  const body = (await posted).postDataJSON();
  assert.deepEqual([body.callId, body.declaredAuthorKind], [callId, "person"]);
  const delivered = await untilView(h, taskId, value => value.deliveries.length === 1 && !value.engine.busy, "the manual answer delivered");
  const presentation = await (await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/stages/reference_intake`)).json();
  assert.deepEqual(presentation.delivery.author, { kind: "person", declared: true });
  assert.equal(delivered.deliveries[0].stageId, "reference_intake");
  await untilPage(h, ".message-list", "Reference Intake · Delivered");
  record.checkpoints.push("pasted answer -> POST messages with the waiting callId and declared author 'person' -> Reference Intake delivered; recorded as declared manual author");
});

test("FP-G06 raw call records are downloadable and absent from chat (UI-23)", async () => {
  await openWorkspacePage(h, "Research");
  const chat = await h.page.locator(".message-list").innerText();
  assert.ok(!chat.includes(ANSWER), "the answer itself is not shown in the conversation");
  await openWorkspacePage(h, "Files & Manuscript");
  const raw = h.page.locator("[data-lw-raw-records]");
  await raw.locator("summary").first().click();
  await untilPage(h, "[data-lw-raw-records]", callId);
  const status = await raw.locator(`[data-lw-call="${callId}"] .workflow-artifact-status`).innerText();
  assert.match(status, /^Reference Intake · stage · manual · /, status);
  assert.match(status, /sent \/ .* received/);
  const answerHref = await raw.locator(`[data-lw-call="${callId}"]`).getByRole("link", { name: "Answer", exact: true }).getAttribute("href");
  const answer = Buffer.from(await (await h.page.request.get(`${h.origin}${answerHref}`)).body());
  assert.equal(sha256(answer), sha256(await fs.readFile(path.join(h.taskRoot(taskId), "calls", callId, "answer.txt"))));
  for (const name of ["Request", "Inputs", "Meta"]) {
    const href = await raw.locator(`[data-lw-call="${callId}"]`).getByRole("link", { name, exact: true }).getAttribute("href");
    assert.equal((await h.page.request.get(`${h.origin}${href}`)).status(), 200, name);
  }
  for (const name of ["events.jsonl", "activity", "revision index", "tool operations"]) assert.equal(await raw.locator("[data-lw-run-records]").getByRole("link", { name, exact: true }).count(), 1, name);
  await raw.scrollIntoViewIfNeeded();
  await h.screenshot("ui-23-raw-records-and-diagnostics", { locator: h.page.locator(".artifact-actions-panel") });
  record.checkpoints.push("Raw records & diagnostics (folded): each call with stage, purpose, channel, status, finish, sizes; Request/Inputs/Meta/Answer download the saved bytes; the answer is not in the chat");
});

test("FP-G03 diagnostic entry still loads and main entry stays App", async () => {
  const mark = h.requests.length;
  await h.page.goto(`${h.origin}/?v4ControlTest=1`, { waitUntil: "networkidle" });
  await h.page.locator("#scenario-heading").waitFor();
  assert.equal(await h.page.getByRole("button", { name: "New Project", exact: true }).count(), 0);
  assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET"), [], "the diagnostic entry's first screen only reads");
  await h.gotoApp();
  await h.page.getByRole("button", { name: "New Project", exact: true }).waitFor();
  assert.equal(await h.page.locator("#scenario-heading").count(), 0);
  record.checkpoints.push("?v4ControlTest=1 loads V4ControlLab with reads only; / loads the App");
});

// M11a review fix batch 11 (finding idx 30): the reason was stale (M11a runs programs and keeps their execution records). The page has
// no entry for them by the owner's decision (2026-09-29, "keep the UI unchanged"; implementation log M11a part A, A11): they are read
// through the API, tested at the HTTP layer; a program run in the page (its timer, +30m/+1h, Stop) is fp-run-controls › FP-R09.
test("FP-X06 execution records are readable from the diagnostic entry", { skip: "no page entry for execution records by the owner's decision of 2026-09-29 (the UI stays unchanged; implementation log M11a part A, A11): they are read through GET executions and GET executions/:execId (routes.executions.test.ts); the task's calls and run records stay in Raw records & diagnostics (FP-G06)" }, () => {});

test("no page error, no request outside the origin, no backend request outside loopback, no provider call", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
  assert.equal(h.provider.calls.length, 0);
  void view; void until;
});
