// M10a part B page side (UI-13, UI-15), rendered with react-dom/server from the page's own components over real task views
// (the M5 HTTP harness on 127.0.0.1; injected fetch and fake PDF compiler; no model call leaves the process):
// - UI-13: every delivery card of a saved stage boundary has "Create linked run from here…"; the preview route answers
//   what is inherited, the historical judgements and limits, the consumption so far and the new run's configuration, and
//   changes nothing; the page client creates the linked run (POST linked-runs) and returns the new task's session;
// - UI-15: the linked run's stages up to the boundary are "Inherited" (chip label, neutral tone, title with the source
//   task), never "Delivered"; their cards say where they came from and that their judgements are historical.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LightweightArtifacts } from "../../../../src/lightweight/LightweightArtifacts.js";
import { LinkedRunNewConfig, LinkedRunPreviewLimits } from "../../../../src/lightweight/LightweightLinkedRun.js";
import { createLightweightClient } from "../../../../src/lightweight/client.js";
import { lightweightChipClass, lightweightChipTitle, lightweightConsumptionText } from "../../../../src/lightweight/display.js";
import { lightweightPhaseSummary, projectLightweightSession } from "../../../../src/lightweight/projection.js";
import type { LightweightLinkPreview, LightweightTaskView } from "../../../../src/lightweight/types.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";
import { snapshotChanges, snapshotTree } from "../helpers/taskFixture.js";

(globalThis as { React?: unknown }).React = React;
const CONFIRMATION = "idea_confirmation";

async function throughConfirmation(h: Harness): Promise<string> {
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: CONFIRMATION });
  for (let step = 0; step < 7; step++) {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.idle(taskId);
  }
  return taskId;
}
const project = (view: LightweightTaskView) => projectLightweightSession(view, null, { displayOrder: 1 });

test("UI-13: each saved boundary's card has Create linked run from here…; the preview is a pure read; the page client creates the linked run and gets the new task (waiting, Auto off, no call)", async t => {
  const h = await startHarness(t);
  const taskId = await throughConfirmation(h);
  const session = project((await h.call("GET", `${LW}/tasks/${taskId}`)).body);
  assert.deepEqual(session.lwProjection.boundaries.map(item => [item.stageId, item.available]).slice(0, 2), [["reference_intake", true], ["source_resolution_digest", true]]);
  const markup = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session }));
  const entries = [...markup.matchAll(/data-lw-linked-run-entry="([a-z_]+)"><button type="button" class="ghost"( disabled="")?[^>]*>Create linked run from here…<\/button>/g)];
  assert.equal(entries.length, 7, "one entry per delivered stage");
  assert.ok(entries.every(([, , disabled]) => !disabled), "every saved boundary is available");
  const root = h.service.tasks.root(taskId);
  // M11a review (chunk 4): the origin's reviewer model and execution configuration (service/, not inherited) are the new run's
  // defaults and the preview names them; before, the linked run silently lost both (its review stages used the author model).
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { reviewerModelId: "reviewer-model" })).status, 200);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { timeoutMs: 600_000, outputBytes: 65_536 })).status, 200);
  const before = await snapshotTree(root);
  const preview = await h.call("GET", `${LW}/tasks/${taskId}/linked-runs/preview?boundary=${CONFIRMATION}`);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.preview.inheritedStages.length, 7);
  assert.equal(preview.body.preview.newRun.auto, false);
  assert.equal(preview.body.preview.newRun.reviewerModelId, "reviewer-model");
  assert.deepEqual(preview.body.preview.newRun.execution, { pythonExecutable: null, workingDirectory: "working", timeoutMs: 600_000, outputBytes: 65_536 });
  const configText = renderToStaticMarkup(React.createElement(LinkedRunNewConfig, { preview: preview.body.preview as LightweightLinkPreview }));
  assert.match(configText, /Auto off · reviewer model reviewer-model · program execution detected interpreter, time limit 600,000 ms, output limit 65,536 bytes<\/p>/);
  const none = { ...preview.body.preview, newRun: { ...preview.body.preview.newRun, reviewerModelId: null, execution: null } } as LightweightLinkPreview;
  assert.match(renderToStaticMarkup(React.createElement(LinkedRunNewConfig, { preview: none })), /reviewer model none \(the author model\) · program execution not configured \(detected interpreter, default limits\)/);
  assert.match(preview.body.preview.historical, /historical judgement, to be re-checked/);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/linked-runs/preview?boundary=data_contract`)).status, 409, "not a saved boundary");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "previews change nothing, not even a rejection record");
  const client = createLightweightClient({ fetch: ((url: string | URL, init?: RequestInit) => fetch(`${h.base}${String(url)}`, init)) as typeof fetch, storage: null });
  const linked = await client.createLinkedRun(taskId, { boundaryStageId: CONFIRMATION });
  assert.notEqual(linked.id, taskId);
  assert.deepEqual(linked.lwProjection.machine, { kind: "waiting_user", reason: "linked_run_created" });
  assert.equal(linked.lwSummary.requestCount, 0, "no call");
  assert.equal(linked.lwProjection.runConfig.auto, false);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "creating it does not change the origin");
  // The new task has the reviewer model and the execution configuration the preview named.
  assert.equal((await h.call("GET", `${LW}/tasks/${linked.id}`)).body.runConfig.reviewerModelId, "reviewer-model");
  const linkedExecution = (await h.call("GET", `${LW}/tasks/${linked.id}/execution-config`)).body;
  assert.deepEqual([linkedExecution.configured, linkedExecution.timeoutMs, linkedExecution.outputBytes, linkedExecution.workingDirectory], [true, 600_000, 65_536, "working"]);
  // A creation may choose the author model for the review stages (null); a value that is no model id is refused.
  const authorReviews = await h.call("POST", `${LW}/tasks/${taskId}/linked-runs`, { boundaryStageId: CONFIRMATION, reviewerModelId: null });
  assert.equal(authorReviews.status, 201);
  assert.equal(authorReviews.body.runConfig.reviewerModelId, null);
  const badReviewer = await h.call("POST", `${LW}/tasks/${taskId}/linked-runs`, { boundaryStageId: CONFIRMATION, reviewerModelId: 5 });
  assert.equal(badReviewer.status, 409);
  assert.match(badReviewer.body.rejection.location, /linked run: reviewerModelId/);
  const created = await h.call("POST", `${LW}/tasks/${taskId}/linked-runs`, { boundaryStageId: "nope" });
  assert.equal(created.status, 409);
  assert.equal(created.body.rejection.checkId, "operation-input-invalid");
  const zip = await fetch(`${h.base}${client.exportHref(taskId, CONFIRMATION)}`);
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get("content-type"), "application/zip");
  assert.ok(Number(zip.headers.get("x-export-files")) > 10);
});

test("UI-15: a linked run's stages up to its boundary are Inherited (chip label, neutral class, source task in the title), their cards name where they came from; the Research Contract card appears only once delivered in this run", async t => {
  const h = await startHarness(t);
  const origin = await throughConfirmation(h);
  const createdAnswer = await h.call("POST", `${LW}/tasks/${origin}/linked-runs`, { boundaryStageId: CONFIRMATION });
  assert.equal(createdAnswer.status, 201);
  const taskId = createdAnswer.body.task.taskId as string;
  assert.deepEqual(createdAnswer.body.task.linkedFrom, { taskId: origin, boundaryStageId: CONFIRMATION });
  // Its author snapshot is the origin's current one, marked as such; its title names the boundary stage.
  const authors = (await h.call("GET", `${LW}/tasks/${taskId}/authors`)).body.snapshot;
  assert.deepEqual([authors.source, authors.originTaskId, authors.version], ["origin_task_at_link", origin, 1]);
  assert.match(createdAnswer.body.task.title, / · linked run after Idea Selection$/);
  const session = project((await h.call("GET", `${LW}/tasks/${taskId}`)).body);
  const idea = session.lwProjection.stages.filter(stage => stage.phase === session.lwProjection.stages[4].phase);
  assert.deepEqual(session.lwProjection.stages.slice(0, 7).map(stage => [stage.state, stage.statusLabel, stage.tone]), Array(7).fill(["inherited", "Inherited", "neutral"]));
  assert.equal(session.lwProjection.stages[7].state, "current");
  assert.equal(lightweightChipClass(session, "reference_intake"), "delivered", "the neutral chip, never the success colour");
  assert.match(lightweightChipTitle(session, CONFIRMATION)!, new RegExp(`^Inherited · from ${origin} · delivered there .* · historical judgement, to be re-checked$`));
  assert.equal(lightweightPhaseSummary(session, idea[0].phase), "3 inherited / 1 waiting for you");
  const navigator = session.workflowProjection!.stages.slice(0, 7);
  assert.ok(navigator.every(stage => stage.statusLabel === "Inherited"));
  const markup = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session }));
  assert.ok(markup.includes('aria-label="Linked run"'));
  assert.match(markup, new RegExp(`Inherited from ${origin} after 07 Idea Selection`));
  // M12a part C (UI-13 registration): the accounts name the API cost (no price declared here: unknown, with the backend's reason; no API
  // call yet in this run) and the active time, and the origin's cost and time budgets.
  assert.match(markup, /This run: 0 requests sent, 0 input and 0 output tokens reported, no API call, active time 0 ms\. Before this run \(lw-[0-9a-f-]+\): 7 requests sent, 21 input and 35 output tokens reported, API cost unknown \(no price is declared for model route-model \(7 API calls\) \(call-[^)]+\)\), active time \d+ (ms|s); the budget of lw-[0-9a-f-]+: not set; cost budget: not set; time budget: not set\./);
  const inheritedCards = [...markup.matchAll(/data-lw-inherited-stage="([a-z_]+)"/g)].map(match => match[1]);
  assert.equal(inheritedCards.length, 7);
  assert.doesNotMatch(markup, /data-lw-edit-redo=/, "no Edit or Redo on inherited stages");
  assert.match(markup, /data-lw-linked-run-entry="idea_confirmation"/, "the boundary where this run starts can start another linked run");
  assert.doesNotMatch(markup, /data-lw-linked-run-entry="reference_intake"/);
  assert.match(markup, /No stage delivered in this linked run yet/);
  assert.match(session.messages.at(-1)!.content, /This linked run inherited stages 1-7 \(read-only, not delivered in this run\); nothing has been sent\./);
  // An inherited stage's derived presentation reads from inherited/.
  const derived = await h.call("GET", `${LW}/tasks/${taskId}/stages/${CONFIRMATION}`);
  assert.equal(derived.status, 200);
  assert.match(derived.body.body.path, /^inherited\/stages\/07-idea_confirmation\/body\.md$/);
  assert.match(derived.body.notice, /historical judgement, to be re-checked/);
  // Its reading version opens from inherited/ (the origin's attempt, read-only here).
  const inheritedStage = session.lwProjection.linkedRun!.stages.find(stage => stage.stageId === CONFIRMATION)!;
  assert.match(inheritedStage.pdf?.current?.pdfPath ?? "", /^inherited\/presentations\/07-idea_confirmation\//);
  const pdf = await fetch(`${h.base}${LW}/tasks/${taskId}/pdf/${CONFIRMATION}/${inheritedStage.pdf!.current!.attemptId}/pdf`);
  assert.equal(pdf.status, 200);
  assert.match((await pdf.text()).slice(0, 5), /^%PDF-/);
  const retry = await h.call("POST", `${LW}/tasks/${taskId}/pdf/${CONFIRMATION}/regenerate`, {});
  assert.equal(retry.status, 409, "the reading version of an inherited stage is not made again");
});

// M12a part C (UI-13 registration; charter 11, design C4, decision D18): the preview names the new run's cost and time budgets (by
// default what the origin's budgets leave), their writing reserves and how the defaults were derived, and the origin's API cost at the
// declared prices and active time; text only, from the preview the backend gives (an older preview names none of them).
test("M12a part C (C4, D18): the preview's New run configuration names the cost and time budgets, their writing reserves and budgetNotes; the consumption names the API cost and the active time; an older preview names none", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 100, timeLimitMs: 3_600_000, writingReserveCost: 2, writingReserveTimeMs: 600_000,
    modelPrices: { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 } } } })).status, 200);
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_formula_ledger" });
  for (let step = 0; step < 3; step++) { assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202); await h.service.idle(taskId); }
  const preview = (await h.call("GET", `${LW}/tasks/${taskId}/linked-runs/preview?boundary=source_formula_ledger`)).body.preview as LightweightLinkPreview;
  assert.equal(preview.newRun.costLimit, 61, "100 USD less 3 calls of 13 USD");
  assert.ok(preview.newRun.budgetNotes?.length, "the backend says how the defaults were derived");
  const config = renderToStaticMarkup(React.createElement(LinkedRunNewConfig, { preview }));
  assert.match(config, /request budget not set · cost budget 61 USD · time budget (59 min \d+ s|1 h) · round cap \d+ · writing reserve not set · writing reserve cost 2 USD · writing reserve time 10 min · pause after/);
  assert.ok(config.includes(`<p class="muted" data-lw-preview-budget-notes="">${preview.newRun.budgetNotes!.join(" ").replace(/'/g, "&#x27;")}</p>`), config);
  assert.match(lightweightConsumptionText(preview.consumption.origin), /^3 requests sent, 9 input and 15 output tokens reported, API cost 39 USD at the declared prices, active time \d+ (ms|s)$/);
  // An older preview (no cost or time fields): the text names neither, as before.
  const older = { ...preview, newRun: { ...preview.newRun, costLimit: undefined, timeLimitMs: undefined, writingReserveCost: undefined, writingReserveTimeMs: undefined, budgetNotes: undefined } };
  const olderConfig = renderToStaticMarkup(React.createElement(LinkedRunNewConfig, { preview: older as LightweightLinkPreview }));
  assert.doesNotMatch(olderConfig, /cost budget|time budget|writing reserve cost|writing reserve time|data-lw-preview-budget-notes/);
  assert.equal(lightweightConsumptionText({ requestsSent: 2, callRecords: 2, inputTokens: 6, outputTokens: 10, callsWithoutUsage: 0 }), "2 requests sent, 6 input and 10 output tokens reported");
});

// M10a review, batch 3 (finding: "limits visible" was proved only on the plan, the manifest and INHERITANCE.md; every page
// and browser test used a clean origin, so the dialog's list of limits (one item per limit) was never rendered).
test("UI-13: a verification limit of the origin (a delivered body changed outside the engine) is in the preview over HTTP and listed one by one in the dialog, kind and path", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  for (let step = 0; step < 2; step++) {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.idle(taskId);
  }
  const body = "stages/01-reference_intake/body.md";
  await fs.writeFile(path.join(h.service.tasks.root(taskId), body), "Changed outside the engine.\n");
  const answer = await h.call("GET", `${LW}/tasks/${taskId}/linked-runs/preview?boundary=source_resolution_digest`);
  assert.equal(answer.status, 200);
  const preview = answer.body.preview as LightweightLinkPreview;
  const limit = preview.limits.find(item => item.kind === "sha_mismatch");
  assert.ok(limit, JSON.stringify(preview.limits));
  assert.ok(limit.detail.includes(body), limit.detail);
  const markup = renderToStaticMarkup(React.createElement(LinkedRunPreviewLimits, { preview }));
  const count = preview.limits.length;
  assert.ok(markup.includes(`Historical conclusions and limits (${count} limit${count === 1 ? "" : "s"})`), markup.slice(0, 300));
  const items = [...markup.matchAll(/<li class="muted" data-lw-limit="([a-z_]+)">([^<]*)<\/li>/g)].map(match => [match[1], match[2]]);
  assert.equal(items.length, preview.limits.length, "one item per limit");
  assert.ok(items.some(([kind, text]) => kind === "sha_mismatch" && text.startsWith("sha_mismatch: ") && text.includes(body)), JSON.stringify(items));
  assert.doesNotMatch(markup, /No verification limit was found/);
  // A clean preview says so instead.
  assert.match(renderToStaticMarkup(React.createElement(LinkedRunPreviewLimits, { preview: { ...preview, limits: [] } })), /No verification limit was found\./);
});
