// Browser layer, feature list group A (FP-W06, FP-A01 to FP-A06) and the plan's M6 acceptance "flag on: new
// lw -> Continue -> Reference Intake delivered -> shows Delivered, PDF opens" (real XeLaTeX, TeX Live first on PATH).
// M13a part E: UI-07 (the current manuscript on the Research state card, its manuscript PDF) and UI-26 (the local part of the
// Final Report on its card and in Supporting Files), on a second task driven through all 25 stages.
// Constructed runs: the scripted provider on 127.0.0.1 answers; no real model is called.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { manifest, sha256, startBrowserHarness, strictManifest, until, writeResult } from "./harness.ts";
import { openWorkspacePage, newProject, send, untilPage, untilView, uploadSyntheticSource, view } from "./steps.ts";

let h;
const record = { file: "fp-artifacts", checkpoints: [] };
before(async () => { h = await startBrowserHarness({ flag: true, legacy: true, compiler: "real", models: [{ id: "browser-a", label: "Browser A" }], label: "artifacts" }); });
beforeEach(async () => { await openWorkspacePage(h, "Files & Manuscript"); });
after(async () => {
  if (!h) return;
  record.providerCalls = h.provider.calls.length; record.pageErrors = h.pageErrors; record.blockedBrowser = h.blockedBrowser; record.blockedBackend = h.blockedBackend;
  record.requests = h.requests.length;
  await writeResult("fp-artifacts", record);
  await h.close();
});

let taskId;
const card = stageId => h.page.locator(`[data-lw-stage="${stageId}"]`);

test("M6 acceptance: flag on, New Project -> Continue -> Reference Intake delivered, shown as Delivered (neutral), and its PDF opens (real XeLaTeX)", async () => {
  await h.gotoApp();
  taskId = await newProject(h);
  assert.equal(h.provider.calls.length, 0, "creating a task sends nothing");
  assert.equal((await view(h, taskId)).runConfig.autoInThisProcess, false);
  await uploadSyntheticSource(h, taskId);
  assert.equal(await send(h, "continue"), 202);
  const delivered = await untilView(h, taskId, value => value.deliveries[0]?.pdf.status === "available" || value.deliveries[0]?.pdf.status === "failed", "Reference Intake delivered and compiled", 240_000);
  assert.equal(delivered.deliveries[0].stageId, "reference_intake");
  assert.equal(delivered.deliveries[0].pdf.status, "available", delivered.deliveries[0].pdf.latestError ?? "");
  assert.equal(h.provider.calls.length, 1, "exactly one call for the one stage");
  await untilPage(h, '[data-lw-stage="reference_intake"]', "Reading version: available", 30_000);
  const chip = h.page.locator(".workflow-stage-chip").first();
  assert.match(await chip.innerText(), /Delivered/i);
  assert.doesNotMatch(await chip.getAttribute("class"), /\bdone\b/, "Delivered never uses the success class");
  assert.match(await chip.getAttribute("title"), /^Delivered · flow definition \d+\.\d+\.\d+ · build [0-9a-f]{8} · /);
  // The PDF link opens the reading version (a GET; the bytes are a PDF).
  const href = await card("reference_intake").getByRole("link", { name: "Open PDF" }).getAttribute("href");
  const pdf = await h.page.request.get(`${h.origin}${href}`);
  assert.equal(pdf.status(), 200);
  const bytes = Buffer.from(await pdf.body());
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(bytes.length > 2000, `a real XeLaTeX PDF (${bytes.length} bytes)`);
  record.acceptancePdf = { href, bytes: bytes.length, sha256: sha256(bytes) };
  await h.screenshot("ui-04-definition-version-card-and-chip", { locator: h.page.locator(".artifact-actions-panel") });
  await openWorkspacePage(h, "Research");
  await h.page.locator(".workflow-panel").scrollIntoViewIfNeeded();
  await h.screenshot("m6-acceptance-reference-intake-delivered", { fullPage: true });
  record.checkpoints.push("new lw task -> Continue -> Reference Intake Delivered (neutral chip, UI-04 title); real XeLaTeX PDF opens");
});

test("FP-W06 lightweight cards render inside the original Artifact Actions panel", async () => {
  const panel = h.page.locator(".artifact-actions-panel");
  assert.equal(await panel.locator("[data-lw-stage]").count(), 1);
  assert.equal(await panel.locator("[data-lw-research-state]").count(), 1, "UI-06 Research state card");
  assert.equal(await panel.locator(".section-head .subtle-badge").innerText(), "1 delivered");
  const box = await panel.boundingBox();
  const viewport = h.page.viewportSize();
  assert.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= viewport.width + 1, JSON.stringify(box));
  await h.screenshot("ui-06-research-state-entries", { locator: panel.locator("[data-lw-research-state]") });
  record.checkpoints.push("cards inside the original Artifact Actions panel, reachable within the selected Files & Manuscript page");
});

test("FP-A01 each delivered lw stage shows one primary card with the navigator label", async () => {
  h.provider.script = (_call, number) => ({ content: `Source digest body ${number}.\n` });
  await send(h, "continue");
  await untilView(h, taskId, value => value.deliveries.length === 2, "second delivery");
  await untilPage(h, ".artifact-actions-panel", "Source Resolution / Source Digest");
  const labels = await h.page.locator("[data-lw-stage] .workflow-artifact-card-head strong").allInnerTexts();
  assert.deepEqual(labels, ["Reference Intake", "Source Resolution / Source Digest"]);
  const derived = await (await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/stages/source_resolution_digest`)).json();
  for (const legacyField of ["acceptedArtifactIds", "stageProtocolId", "artifactSha256"]) assert.ok(!JSON.stringify(derived).includes(legacyField), legacyField);
  assert.equal(derived.primaryArtifact.identity, "source_resolution_digest");
  record.checkpoints.push("one card per delivered stage, labelled with the navigator stage; derived JSON has no legacy fields");
});

test("FP-A02 lw card lists MD, TEX, TXT, PDF and derived JSON", async () => {
  await untilView(h, taskId, value => value.deliveries[1]?.pdf.status === "available", "second PDF", 240_000);
  await untilPage(h, '[data-lw-stage="source_resolution_digest"]', "Reading version: available", 30_000);
  const labels = await card("reference_intake").locator(".workflow-artifact-file-label").allInnerTexts();
  assert.deepEqual(labels, ["MD", "TXT", "TEX", "PDF", "JSON"]);
  const current = await view(h, taskId);
  const body = await fs.readFile(path.join(h.taskRoot(taskId), current.deliveries[0].bodyPath));
  for (const [label, type, bytesOf] of [["MD", /text\/plain/, body], ["TXT", /text\/plain/, body], ["TEX", /text\/plain/, null], ["PDF", /application\/pdf/, null], ["JSON", /application\/json/, null]]) {
    const href = await card("reference_intake").getByRole("link", { name: `Open ${label}` }).getAttribute("href");
    const answer = await h.page.request.get(`${h.origin}${href}`);
    assert.equal(answer.status(), 200, label);
    assert.match(answer.headers()["content-type"], type, label);
    if (bytesOf) assert.equal(sha256(Buffer.from(await answer.body())), sha256(bytesOf), `${label} is the stage body as saved`);
  }
  record.checkpoints.push("MD/TXT = body.md bytes, TEX and PDF of the current attempt, derived JSON");
});

test("FP-A03 Open is read-only and never renders", async () => {
  await h.waitIdle();
  const root = h.taskRoot(taskId);
  const before = await manifest(root);
  const compiles = h.compileCount(), calls = h.provider.calls.length, mark = h.requests.length;
  // Every Open of the two delivered cards (MD, TXT, TEX, PDF, JSON each) and of the research state is a link that answers.
  const cards = await h.page.locator("[data-lw-stage]").count();
  const links = await h.page.locator("[data-lw-stage] a", { hasText: "Open" }).all();
  assert.deepEqual([cards, links.length], [2, 10], "five Open links per delivered card (an empty list would pass the loop below vacuously)");
  for (const link of links) {
    assert.equal(await link.getAttribute("target"), "_blank");
    const answer = await h.page.request.get(`${h.origin}${await link.getAttribute("href")}`);
    assert.equal(answer.status(), 200);
  }
  const stateLinks = await h.page.locator("[data-lw-research-state] a").all();
  assert.equal(stateLinks.length, 2, "Research note and Revision record");
  for (const link of stateLinks) assert.equal((await h.page.request.get(`${h.origin}${await link.getAttribute("href")}`)).status(), 200);
  // Clicked as a user clicks them: the PDF opens in a new tab (the browser's viewer), the MD downloads.
  const current = (await view(h, taskId)).deliveries[0];
  const pdfLink = card("reference_intake").getByRole("link", { name: "Open PDF" });
  const pdfUrl = `${h.origin}${await pdfLink.getAttribute("href")}`;
  const responded = h.context.waitForEvent("response", response => response.url() === pdfUrl);
  const popup = h.page.waitForEvent("popup");
  await pdfLink.click();
  const [pdfPage, pdfAnswer] = await Promise.all([popup, responded]);
  assert.equal(pdfPage.url(), pdfUrl);
  assert.deepEqual([pdfAnswer.status(), pdfAnswer.headers()["content-type"]], [200, "application/pdf"]);
  // The viewer replaces the body it shows; the bytes sent are the current attempt's PDF (its length and, through a GET, its hash).
  const pdfOnDisk = await fs.readFile(path.join(root, current.pdf.current.pdfPath));
  assert.equal(Number(pdfAnswer.headers()["content-length"]), pdfOnDisk.length);
  assert.equal(sha256(Buffer.from(await (await h.page.request.get(pdfUrl)).body())), sha256(pdfOnDisk));
  await pdfPage.close();
  const download = h.page.waitForEvent("download");
  await card("reference_intake").getByRole("link", { name: "Open MD" }).click();
  const downloaded = await download;
  assert.equal(downloaded.suggestedFilename(), "body.md");
  assert.equal(sha256(await fs.readFile(await downloaded.path())), sha256(await fs.readFile(path.join(root, current.bodyPath))), "the downloaded MD is the stage body as saved");
  await h.page.bringToFront();
  await h.page.waitForTimeout(500);
  assert.deepEqual(h.requests.slice(mark).filter(item => item.method !== "GET").map(item => `${item.method} ${item.path} ${item.status}`), [], "only reads");
  assert.deepEqual(await manifest(root), before, "the task directory is byte for byte unchanged");
  assert.equal(h.compileCount(), compiles, "no compile was started");
  assert.equal(h.provider.calls.length, calls, "no call was sent");
  record.openLinks = { cards, links: links.length, researchState: stateLinks.length, clicked: { pdf: { bytes: pdfOnDisk.length }, md: downloaded.suggestedFilename() } };
  record.checkpoints.push("10 Open links (2 cards x MD/TXT/TEX/PDF/JSON) and 2 research-state links answer 200; clicking Open PDF opens the current PDF in a new tab, Open MD downloads body.md byte for byte; only GETs: task directory unchanged, no compile, no call");
});

test("FP-A04 Copy Path copies a verified absolute path inside the task directory", async () => {
  await card("reference_intake").getByRole("button", { name: "Copy Path MD" }).click();
  const copied = await until(async () => { const text = await h.page.evaluate(() => navigator.clipboard.readText()); return text.includes("body.md") ? text : null; }, "clipboard path");
  const root = h.taskRoot(taskId);
  assert.ok(path.resolve(copied).toLowerCase().startsWith(root.toLowerCase()), copied);
  const current = await view(h, taskId);
  assert.equal(sha256(await fs.readFile(copied)), sha256(await fs.readFile(path.join(root, current.deliveries[0].bodyPath))));
  // A path of the caller's choosing is not served or located.
  assert.equal((await h.page.request.get(`${h.origin}/api/v4/lightweight/tasks/${taskId}/files/location?path=${encodeURIComponent("../../settings.json")}`)).status(), 404);
  assert.ok(await card("reference_intake").getByRole("button", { name: "Copy Path JSON" }).isDisabled(), "the derived JSON has no file path");
  record.checkpoints.push("Copy Path: verified absolute path inside the task; same bytes as recorded; outside paths refused");
});

// Post-M8 sweep review (M7-32): the title said "attachments and tool outputs appear under Supporting Files". Since M7 (UI-20) a file
// a tool keeps is registered in run/files.jsonl and listed in Uploaded Files with its origin label; Supporting Files lists the file
// blocks of the stage answers and the issues-and-revisions record. The stage now also asks for one write_file round.
test("FP-A05 stage file blocks and the issues-and-revisions record appear under Supporting Files; a file the model writes with a tool is listed in Uploaded Files (UI-20), not there", async () => {
  const notes = "Synthetic working note written through a model tool request (browser harness fixture).\n";
  const calls = h.provider.calls.length;
  h.provider.script = call => (call.requestText.includes("## Tool rounds of this stage") ? { content: [
    "Formula ledger body (synthetic).", "=== AP:RESEARCH-NOTE ===", "Synthetic research note, version 3.", "=== AP:ISSUES-AND-REVISIONS ===",
    "No issue; synthetic fixture.", "=== AP:FILE ledger.csv ===", "symbol,meaning", "q,synthetic", "=== AP:END-FILE ===", ""].join("\n") }
    : { content: `A working note first.\n=== AP:TOOL-REQUESTS ===\n${JSON.stringify([{ tool: "write_file", path: "working/fp-a05-note.md", content: notes }])}\n` });
  await send(h, "continue");
  await untilView(h, taskId, value => value.deliveries.length === 3, "third delivery with a file");
  assert.equal(h.provider.calls.length, calls + 2, "the tool request and the round after it");
  await untilPage(h, ".artifact-actions-panel", "Source Formula Ledger");
  const supporting = h.page.locator("[data-lw-supporting]");
  await supporting.waitFor();
  await supporting.locator("summary").click();
  const names = await supporting.locator(".workflow-artifact-card-head strong").allInnerTexts();
  assert.ok(names.includes("ledger.csv"), names.join());
  assert.ok(names.includes("Issues and revisions"), names.join());
  assert.ok(!names.some(name => name.includes("fp-a05-note")), `the model-written file is not a Supporting File: ${names.join()}`);
  assert.match(await supporting.locator("summary .subtle-badge").innerText(), /^2 files$/);
  const href = await supporting.locator(".workflow-action-card", { hasText: "ledger.csv" }).getByRole("link", { name: "Open File" }).getAttribute("href");
  assert.equal(Buffer.from(await (await h.page.request.get(`${h.origin}${href}`)).body()).toString(), "symbol,meaning\nq,synthetic\n");
  // The file the tool wrote: registered as model-written and listed in Uploaded Files with its label; its link opens its bytes.
  const written = (await view(h, taskId)).files.filter(file => file.origin === "model_written");
  assert.deepEqual(written.map(file => [file.path, file.requestedBy, file.status]), [["working/fp-a05-note.md", "model", "in_use"]]);
  const row = h.page.locator(".pdf-documents-panel .document-row").filter({ has: h.page.locator('[data-lw-origin="model_written"]') });
  await until(async () => (await row.count()) === 1, "the model-written row in Uploaded Files");
  assert.equal(await row.locator('[data-lw-origin="model_written"]').innerText(), "Model-written");
  const bytes = Buffer.from(await (await h.page.request.get(`${h.origin}${await row.locator("a").getAttribute("href")}`)).body());
  assert.equal(bytes.toString(), notes);
  assert.equal(sha256(bytes), written[0].sha256);
  await h.screenshot("fp-a05-supporting-files", { locator: h.page.locator(".artifact-actions-panel") });
  record.checkpoints.push("stage file and issues-and-revisions record listed under Supporting Files with exact bytes (2 files); the file the model wrote with write_file is listed in Uploaded Files as Model-written with its bytes, not under Supporting Files (UI-20; post-M8 sweep review, M7-32)");
});

test("FP-A06 incomplete and superseded deliveries stay viewable", async () => {
  // A stage whose answer stays cut off after the wrap-up: a technical pause, and the exit that registers it as incomplete.
  h.provider.script = () => ({ content: "Literature survey text that stops mid-sentence because of the length limit", finish: "length" });
  await send(h, "continue");
  await untilView(h, taskId, value => value.engine.machine.kind === "technical_pause", "incomplete_after_wrapup pause", 60_000);
  assert.equal((await view(h, taskId)).engine.machine.cause, "incomplete_after_wrapup");
  await untilPage(h, "[data-lw-pause-panel]", "Register as an incomplete delivery and continue");
  await h.page.locator("[data-lw-pause-panel]").getByRole("button", { name: "Register as an incomplete delivery and continue" }).click();
  await untilView(h, taskId, value => value.deliveries.some(item => item.stageId === "literature_survey" && item.status === "delivered_incomplete"), "incomplete delivery");
  await untilPage(h, '[data-lw-stage="literature_survey"]', "Delivered (incomplete)");
  await untilPage(h, ".workflow-panel", "DELIVERED (INCOMPLETE)");
  // Superseded PDFs stay viewable: Regenerate keeps the earlier attempt (history/ of a redo is M10a).
  await untilView(h, taskId, value => value.deliveries[0].pdf.job === null, "no PDF job");
  const calls = h.provider.calls.length;
  await openWorkspacePage(h, "Files & Manuscript");
  await card("reference_intake").getByRole("button", { name: "Regenerate PDF" }).click();
  await untilView(h, taskId, value => value.deliveries[0].pdf.attempts === 2 && value.deliveries[0].pdf.status === "available", "regenerated PDF", 240_000);
  assert.equal(h.provider.calls.length, calls, "Regenerate never calls a model");
  await untilPage(h, '[data-lw-stage="reference_intake"]', "Earlier PDF presentations", 30_000);
  await card("reference_intake").locator("details summary", { hasText: "Earlier PDF presentations" }).click();
  const earlier = await card("reference_intake").getByRole("link", { name: /Open earlier PDF/ }).getAttribute("href");
  assert.equal(Buffer.from(await (await h.page.request.get(`${h.origin}${earlier}`)).body()).subarray(0, 5).toString(), "%PDF-");
  await h.screenshot("fp-a06-incomplete-and-earlier-pdf", { locator: h.page.locator(".artifact-actions-panel") });
  record.checkpoints.push("Delivered (incomplete) registered through the pause exit and viewable; the earlier PDF stays after Regenerate (no call)");
});

test("PDF Retry after a failed compile (M5 decision: Retry only when no PDF is available; Regenerate when one is)", async () => {
  h.setCompileFailure(true);
  h.provider.script = () => ({ content: "Idea generation body (synthetic).\n" });
  await send(h, "continue");
  await untilView(h, taskId, value => value.deliveries.find(item => item.stageId === "idea_generation")?.pdf.status === "failed", "failed compile");
  await untilPage(h, '[data-lw-stage="idea_generation"]', "Reading version: failed");
  assert.equal(await card("idea_generation").getByRole("link", { name: "Open PDF" }).count(), 0, "no empty PDF link");
  await h.screenshot("fp-a02-pdf-failed-retry", { locator: card("idea_generation") });
  h.setCompileFailure(false);
  const calls = h.provider.calls.length;
  await card("idea_generation").getByRole("button", { name: "Retry PDF" }).click();
  await untilView(h, taskId, value => value.deliveries.find(item => item.stageId === "idea_generation")?.pdf.status === "available", "retried PDF", 240_000);
  await untilPage(h, '[data-lw-stage="idea_generation"]', "Regenerate PDF");
  assert.equal(h.provider.calls.length, calls, "Retry never calls a model");
  record.checkpoints.push("failed compile: status and Retry PDF (no empty link); after Retry: available with Regenerate PDF; no call");
});

test("FP-A02/FP-A05 (M6 review, batch 4) a failed stage read is sent again at the next poll and the card says so meanwhile; a change to one stage reads only that stage", async () => {
  await untilView(h, taskId, value => value.deliveries.every(item => item.pdf.job === null), "no PDF job", 240_000);
  const stagePath = stageId => `/api/v4/lightweight/tasks/${taskId}/stages/${stageId}`;
  // One read of the formula ledger's derived JSON fails (injected in the browser) when the page loads.
  let injected = 0;
  await h.page.route(url => url.pathname === stagePath("source_formula_ledger"), async route => {
    injected++;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Injected read failure (browser test)." }) });
  }, { times: 1 });
  const mark = h.requests.length;
  await h.page.reload({ waitUntil: "networkidle" });
  const ledger = card("source_formula_ledger");
  await untilPage(h, '[data-lw-stage="source_formula_ledger"]', "could not be read");
  assert.equal(injected, 1);
  assert.equal(await ledger.getByRole("link", { name: "Open PDF" }).count(), 1, "the PDF link comes from the delivery itself");
  // Read again at the next poll of the task (no reload, no change of another stage): TEX and the Supporting Files come back.
  await ledger.getByRole("link", { name: "Open TEX" }).waitFor({ timeout: 30_000 });
  assert.equal(await ledger.locator("[data-lw-presentation-problem]").count(), 0, "the line is gone once the files are read");
  const names = await h.page.locator("[data-lw-supporting] .workflow-artifact-card-head strong").allTextContents();
  assert.ok(names.includes("ledger.csv"), names.join());
  const served = h.requests.slice(mark).filter(item => item.method === "GET" && item.path === stagePath("source_formula_ledger"));
  assert.equal(served.length, 1, "the backend served the one read sent again (the failed one never reached it)");
  // A Regenerate of one stage reads only that stage again (each answer carries the stage body in full).
  const regenerateMark = h.requests.length;
  await card("source_resolution_digest").getByRole("button", { name: "Regenerate PDF" }).click();
  await untilView(h, taskId, value => {
    const pdf = value.deliveries.find(item => item.stageId === "source_resolution_digest").pdf;
    return pdf.attempts === 2 && pdf.status === "available" && pdf.job === null;
  }, "regenerated second stage", 240_000);
  await untilPage(h, '[data-lw-stage="source_resolution_digest"]', "Earlier PDF presentations", 30_000);
  // The earlier-PDF list comes from the task view; the stage's own read is sent after the page sees the new signature and
  // is logged when its answer finishes (M6 gate): wait for it, then 1 s for any other read the same change could send.
  const stageReads = () => h.requests.slice(regenerateMark).filter(item => item.method === "GET" && item.path.startsWith(`/api/v4/lightweight/tasks/${taskId}/stages/`))
    .map(item => item.path.split("/").pop());
  await until(() => stageReads().length >= 1, "the changed stage to be read", 30_000);
  await h.page.waitForTimeout(1_000);
  const reads = stageReads();
  assert.ok(reads.length >= 1, "the changed stage was read");
  assert.deepEqual([...new Set(reads)], ["source_resolution_digest"], `only the changed stage was read: ${reads.join()}`);
  record.presentationReads = { injected, retried: served.length, afterRegenerate: reads };
  record.checkpoints.push(`a failed stage read shows a line on the card and is sent again at the next poll (TEX and Supporting Files come back); a Regenerate reads only that stage (${reads.length} read(s))`);
});

// M13a part E (interface adaptation v0.24; UI-07, UI-26): a second task, driven with Auto by the scripted provider through the
// manuscript stages (Manuscript Draft's body is the manuscript; Manuscript Review gives paper.tex and refs.bib as manuscript files)
// and the Final Report; every PDF, the two manuscript PDFs among them (Markdown, and REVTeX with BibTeX), is real XeLaTeX.
let manuscriptTask;
const MANUSCRIPT_DRAFT = "# Synthetic manuscript of the browser harness\n\n## Abstract\n\nA synthetic abstract; browser harness fixture, not research.\n\n"
  + "## Introduction\n\nSynthetic text with a formula \\(E = m c^2\\).\n";
const PAPER_TEX = String.raw`\documentclass[aps,prd,reprint]{revtex4-2}
\begin{document}
\title{Synthetic manuscript of the browser harness}
\author{Fixture Author}
\affiliation{Synthetic Fixture Institute}
\begin{abstract}A synthetic abstract; browser harness fixture, not research.\end{abstract}
\maketitle
Synthetic text that cites a synthetic reference~\cite{fixture}.
\bibliography{refs}
\end{document}
`;
const REFS_BIB = "@article{fixture, author = {Fixture, A.}, title = {Synthetic reference}, journal = {Synthetic Journal}, volume = {1}, pages = {1}, year = {2026}}\n";
const MANUSCRIPT_REVIEW = `Review of the draft (browser harness fixture; not a scientific result).\n=== AP:MANUSCRIPT-FILE paper.tex ===\n${PAPER_TEX}=== AP:END-FILE ===\n`
  + `=== AP:MANUSCRIPT-FILE refs.bib ===\n${REFS_BIB}=== AP:END-FILE ===\n`;
/** The stage a request is for (its first line names it: "…: stage N of 25, <label> (<stageId>)"). */
const stageOf = call => /: stage \d+ of \d+, [^\n]*?\(([a-z_]+)\)/.exec(call.requestText)?.[1] ?? null;
const researchState = () => h.page.locator("[data-lw-research-state]");
const manuscriptShortcut = () => h.page.locator("[data-lw-manuscript-shortcut]");
const LOCAL_LABEL = n => `Local conclusion v${n} (locally generated)`;

test("UI-07 (M13a part E) the Research state card's current manuscript: none yet before the manuscript stages; then Manuscript Review's paper.tex and refs.bib, each with Copy Path and Open, and its manuscript PDF (REVTeX with BibTeX, real XeLaTeX) with its state; a user's edit of paper.tex names its version and opens as saved", async () => {
  manuscriptTask = await newProject(h);
  await untilPage(h, "[data-lw-research-state] [data-lw-current-manuscript]", "Current manuscript: none yet");
  assert.equal(await researchState().locator("[data-lw-current-manuscript-files]").count(), 0, "nothing to open before a manuscript stage");
  assert.match(await manuscriptShortcut().innerText(), /Current manuscript: none yet/);
  assert.equal(await manuscriptShortcut().getByRole("link").count(), 0, "the top shortcut invents no manuscript before delivery");
  const calls = h.provider.calls.length;
  h.provider.script = (call, number) => {
    const stage = stageOf(call);
    if (stage === "manuscript_draft") return { content: MANUSCRIPT_DRAFT };
    if (stage === "manuscript_review") return { content: MANUSCRIPT_REVIEW };
    return { content: `Synthetic delivery ${number}. Browser harness fixture; not a scientific result.\n` };
  };
  assert.equal((await h.service().setBoundary(manuscriptTask, { stopAfterStageId: "manuscript_review" })).ok, true);
  assert.equal((await h.service().setAuto(manuscriptTask, { enabled: true, modelId: "browser-a" })).ok, true);
  const reviewed = await untilView(h, manuscriptTask, value => value.deliveries.some(item => item.stageId === "manuscript_review")
    && value.researchState.currentManuscriptPdf?.job === null && value.researchState.currentManuscriptPdf?.status !== "pending", "Manuscript Review delivered and its manuscript PDF compiled", 600_000);
  assert.equal((await h.service().setAuto(manuscriptTask, { enabled: false })).ok, true);
  assert.equal(h.provider.calls.length - calls, 23, "one call for each of stages 1-23");
  const pdf = reviewed.researchState.currentManuscriptPdf;
  assert.deepEqual([pdf.stageId, pdf.status, pdf.format], ["manuscript_review", "available", "revtex"], pdf.latestError ?? "");
  assert.equal(pdf.latestWarning, null, "the complete neutral REVTeX fixture must compile without warnings before measuring its compact shortcut");
  const manuscript = reviewed.researchState.currentManuscript;
  assert.deepEqual(manuscript.files.map(file => file.path), ["stages/23-manuscript_review/files/paper.tex", "stages/23-manuscript_review/files/refs.bib"]);
  await untilPage(h, "[data-lw-research-state] [data-lw-current-manuscript]", /^Current manuscript: Stage 23 Manuscript Review · registered \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  await untilPage(h, "[data-lw-research-state] [data-lw-manuscript-pdf-status]", /^Manuscript PDF: available · REVTeX source, main file /);
  const labels = await researchState().locator(".workflow-artifact-file-label").allInnerTexts();
  assert.deepEqual(labels, ["Research note", "Revision record", "paper.tex", "refs.bib", "Manuscript PDF"]);
  assert.equal(await h.page.locator(".workflow-action-grid > article").first().getAttribute("data-lw-manuscript-shortcut"), "", "the shortcut is at the top; original cards remain");
  assert.deepEqual(await manuscriptShortcut().getByRole("link").allInnerTexts(), ["Open PDF", "paper.tex", "refs.bib"]);
  assert.equal(await manuscriptShortcut().getByRole("button").count(), 0, "no duplicate Copy Path buttons in the compact shortcut");
  assert.ok((await manuscriptShortcut().boundingBox()).height <= 260, "two-source fixture remains a small cell, not a second full manuscript panel");
  // Open: paper.tex as saved; the manuscript PDF is a real XeLaTeX PDF (the attempt's bytes).
  const root = h.taskRoot(manuscriptTask);
  const paperHref = await researchState().getByRole("link", { name: "Open paper.tex" }).getAttribute("href");
  assert.equal(Buffer.from(await (await h.page.request.get(`${h.origin}${paperHref}`)).body()).toString(), PAPER_TEX);
  const pdfHref = await researchState().getByRole("link", { name: "Open Manuscript PDF" }).getAttribute("href");
  assert.equal(pdfHref, `/api/v4/lightweight/tasks/${manuscriptTask}/pdf/manuscript_review/manuscript/${pdf.current.attemptId}/pdf`);
  assert.equal(await manuscriptShortcut().getByRole("link", { name: "Open Current manuscript PDF" }).getAttribute("href"), pdfHref);
  assert.equal(await manuscriptShortcut().getByRole("link", { name: "Open Editable source: paper.tex" }).getAttribute("href"), paperHref);
  await h.service().idle(manuscriptTask);
  const beforeShortcut = await strictManifest(root), markShortcut = h.requests.length, callsShortcut = h.provider.calls.length;
  const shortcutAnswer = await h.page.request.get(`${h.origin}${await manuscriptShortcut().getByRole("link", { name: "Open Current manuscript PDF" }).getAttribute("href")}`);
  assert.equal(shortcutAnswer.status(), 200);
  assert.equal(sha256(await shortcutAnswer.body()), sha256(await fs.readFile(path.join(root, pdf.current.pdfPath))));
  assert.deepEqual(h.requests.slice(markShortcut).filter(item => item.method !== "GET"), [], "shortcut opening is read-only");
  assert.deepEqual(await strictManifest(root), beforeShortcut, "opening the shortcut neither regenerates nor edits a task");
  assert.equal(h.provider.calls.length, callsShortcut);
  const pdfAnswer = await h.page.request.get(`${h.origin}${pdfHref}`);
  assert.deepEqual([pdfAnswer.status(), pdfAnswer.headers()["content-type"]], [200, "application/pdf"]);
  const pdfBytes = Buffer.from(await pdfAnswer.body());
  assert.equal(sha256(pdfBytes), sha256(await fs.readFile(path.join(root, pdf.current.pdfPath))));
  assert.ok(pdfBytes.subarray(0, 5).toString() === "%PDF-" && pdfBytes.length > 2000, `a real XeLaTeX PDF (${pdfBytes.length} bytes)`);
  // Copy Path of a manuscript file: the verified absolute path of paper.tex.
  await researchState().getByRole("button", { name: "Copy Path paper.tex" }).click();
  const copied = await until(async () => { const text = await h.page.evaluate(() => navigator.clipboard.readText()); return text.endsWith("paper.tex") ? text : null; }, "clipboard path of paper.tex");
  assert.equal(await fs.readFile(copied, "utf8"), PAPER_TEX);
  // A user's edit of paper.tex (an API write: the card has no Edit for manuscript files): version 2 named, its manuscript PDF made again.
  const edited = PAPER_TEX.replace("Synthetic text", "Synthetic text, as the user edited it,");
  const answer = await h.service().edit(manuscriptTask, { path: "stages/23-manuscript_review/files/paper.tex", content: edited });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  await untilView(h, manuscriptTask, value => value.researchState.currentManuscriptPdf?.attempts === 2 && value.researchState.currentManuscriptPdf.job === null, "the edited manuscript compiled", 240_000);
  await untilPage(h, "[data-lw-research-state] [data-lw-current-manuscript]", /· paper\.tex: user edit v2 · saved \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  await untilPage(h, "[data-lw-research-state] [data-lw-manuscript-pdf-status]", /^Manuscript PDF: available · REVTeX source/);
  assert.equal(Buffer.from(await (await h.page.request.get(`${h.origin}${paperHref}`)).body()).toString(), edited, "Open gives the edited version");
  const controls = await researchState().locator("button, a").evaluateAll(elements => elements.map(element => element.textContent));
  assert.deepEqual([...new Set(controls)].sort(), ["Copy Path", "Open"], "only FileRow's controls: no Retry, Regenerate, source bundle or Edit (decision D29)");
  await h.screenshot("ui-current-manuscript-shortcut", { locator: manuscriptShortcut() });
  await h.screenshot("ui-07-current-manuscript", { locator: researchState() });
  record.currentManuscript = { calls: h.provider.calls.length - calls, pdfBytes: pdfBytes.length, attempts: 2, labels };
  record.checkpoints.push("UI-07: none yet before the manuscript stages; Manuscript Review's paper.tex and refs.bib with Copy Path and Open (as saved), the REVTeX manuscript PDF (real XeLaTeX with BibTeX) opens; a user's edit is named user edit v2 and recompiled; only Copy Path and Open");
});

test("UI-26 (M13a part E) the local part of the Final Report: after the Final Report its current version is a FileRow on the Final Report card (Open gives the file as saved, Copy Path its verified path) and every version is a Supporting Files card; after Regenerate PDF the earlier version is marked", async () => {
  assert.ok(manuscriptTask, "the UI-07 case ran");
  const calls = h.provider.calls.length;
  assert.equal((await h.service().setBoundary(manuscriptTask, { stopAfterStageId: null })).ok, true);
  assert.equal((await h.service().setAuto(manuscriptTask, { enabled: true, modelId: "browser-a" })).ok, true);
  const written = await untilView(h, manuscriptTask, value => value.engine.machine.kind === "flow_complete" && value.localConclusion?.current && value.localConclusion.pendingReason === null,
    "flow complete and the local part written", 600_000);
  assert.equal(h.provider.calls.length - calls, 2, "Journal-Fit Review and the Final Report");
  const current = written.localConclusion.current;
  const card = h.page.locator('[data-lw-stage="final_report"]');
  await untilPage(h, '[data-lw-stage="final_report"]', LOCAL_LABEL(current.n), 30_000);
  assert.deepEqual(await card.locator(".workflow-artifact-file-label").allInnerTexts(), ["MD", "TXT", "TEX", "PDF", "JSON", LOCAL_LABEL(current.n)]);
  assert.equal(await card.locator("[data-lw-local-conclusion-status]").count(), 0, "written, and no PDF waiting: no line");
  // T14: use this complete task; no additional run through all 25 stages is needed.
  const finalLink = card.getByRole("button", { name: "Create linked run from here…", exact: true });
  const earlierLink = h.page.locator('[data-lw-stage="journal_fit_review"]').getByRole("button", { name: "Create linked run from here…", exact: true });
  assert.equal(await finalLink.isDisabled(), true);
  assert.equal(await finalLink.getAttribute("title"), "Not available here: a linked run goes on with the stage after its boundary, and no stage follows Final Report; create one after an earlier stage.");
  assert.equal(await earlierLink.isEnabled(), true);
  const root = h.taskRoot(manuscriptTask);
  const onDisk = await fs.readFile(path.join(root, current.path));
  assert.equal(onDisk.toString("utf8").split("\n")[0], "# Final Report — local part (本地生成 / generated locally)");
  // Open, as a user clicks it: the Markdown downloads, byte for byte the file as saved.
  const download = h.page.waitForEvent("download");
  await card.getByRole("link", { name: `Open ${LOCAL_LABEL(current.n)}` }).click();
  const downloaded = await download;
  assert.equal(downloaded.suggestedFilename(), path.posix.basename(current.path));
  assert.equal(sha256(await fs.readFile(await downloaded.path())), sha256(onDisk));
  await h.page.bringToFront();
  await card.getByRole("button", { name: `Copy Path ${LOCAL_LABEL(current.n)}` }).click();
  const copied = await until(async () => { const text = await h.page.evaluate(() => navigator.clipboard.readText()); return text.endsWith(path.posix.basename(current.path)) ? text : null; }, "clipboard path of the local part");
  assert.equal(sha256(await fs.readFile(copied)), sha256(onDisk));
  // UI-09: both existing lines must receive the after-FR predicate, and polling must only report the outside changes.
  await h.service().idle(manuscriptTask);
  const notePath = "run/current-research.md", bodyPath = "stages/25-final_report/body.md";
  for (const relative of [notePath, bodyPath]) await fs.appendFile(path.join(root, relative), "\nSYNTHETIC UI-09 BROWSER FIXTURE: changed outside the application.\n");
  const beforePolling = await strictManifest(root);
  const registration = "changed outside the app since; registered when the app next saves an edit or builds a PDF for this task, or starts again";
  for (const relative of [notePath, bodyPath]) {
    const selector = `[data-lw-edit-line="${relative}"]`;
    await untilPage(h, selector, registration);
    assert.ok(!(await h.page.locator(selector).innerText()).includes("when the next request"));
  }
  const outside = await view(h, manuscriptTask);
  for (const relative of [notePath, bodyPath]) assert.equal(outside.edits.find(file => file.path === relative)?.unregisteredChange, true, relative);
  assert.deepEqual(await strictManifest(root), beforePolling, "GET polling writes and registers nothing");
  assert.equal(h.provider.calls.length - calls, 2, "reading outside changes calls no model");
  // Regenerate PDF on the Final Report card (no model call): a newer version; the earlier one stays listed and is marked.
  await untilView(h, manuscriptTask, value => value.deliveries.find(item => item.stageId === "final_report").pdf.job === null, "no Final Report PDF job");
  await card.getByRole("button", { name: "Regenerate PDF" }).click();
  const newer = await untilView(h, manuscriptTask, value => (value.localConclusion?.current?.n ?? 0) > current.n && value.localConclusion.pendingReason === null, "a newer local part", 240_000);
  for (const relative of [notePath, bodyPath]) {
    const file = newer.edits.find(item => item.path === relative);
    assert.equal(file?.unregisteredChange, false, relative);
    assert.equal(file?.versions.at(-1)?.kind, "external_edit", "the local PDF action registered the outside change");
  }
  assert.equal(h.provider.calls.length - calls, 2, "Regenerate PDF calls no model");
  const latest = newer.localConclusion.current;
  await untilPage(h, '[data-lw-stage="final_report"]', LOCAL_LABEL(latest.n), 30_000);
  const supporting = h.page.locator("[data-lw-supporting]");
  await supporting.locator("summary").click();
  for (const version of newer.localConclusion.versions) {
    const entry = supporting.locator(`[data-lw-local-conclusion="${version.n}"]`);
    await entry.waitFor();
    assert.equal(await entry.locator(".workflow-artifact-card-head strong").innerText(), LOCAL_LABEL(version.n));
    assert.match(await entry.locator(".workflow-artifact-status").innerText(), version.n === latest.n ? / · current version$/ : / · earlier version$/);
    const href = await entry.getByRole("link", { name: "Open File" }).getAttribute("href");
    assert.equal(sha256(Buffer.from(await (await h.page.request.get(`${h.origin}${href}`)).body())), sha256(await fs.readFile(path.join(root, version.path))));
  }
  assert.doesNotMatch(await h.page.locator(".artifact-actions-panel").innerText(), /ready for submission|submission[- ]ready|submittable|可投稿/i);
  await card.scrollIntoViewIfNeeded();
  await h.screenshot("ui-26-local-conclusion-final-report-card", { locator: card });
  await supporting.scrollIntoViewIfNeeded();
  await h.screenshot("ui-26-local-conclusion-supporting-files", { locator: supporting });
  record.localConclusion = { versions: newer.localConclusion.versions.map(version => ({ n: version.n, trigger: version.trigger })), calls: h.provider.calls.length - calls };
  record.checkpoints.push("UI-26: after flow_complete the Final Report card lists the current local part (Open downloads it byte for byte, Copy Path gives its verified path); T14 disables the FR linked-run entry with its reason and keeps JFR available; UI-09 reports outside changes of Research note and Body with local registration, GET polling writes nothing; Regenerate PDF registers both changes without a model call, the newer local part is on the card and every version is a Supporting Files card, the earlier marked; no text calls the flow ready for submission");
});

test("no page error, no request outside the origin, no backend request outside loopback", () => {
  assert.deepEqual(h.pageErrors, []);
  assert.deepEqual(h.blockedBrowser, []);
  assert.deepEqual(h.blockedBackend, []);
});
