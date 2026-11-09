// M10a page side (UI-08, UI-09), rendered with react-dom/server from the page's own components over a real task view
// (the M5 HTTP harness on 127.0.0.1; injected fetch and fake PDF compiler; no model call leaves the process):
// - UI-08: the duplicate Stage Navigator reading section is absent; the existing Research Contract delivery card
//   keeps the saved body and PDF accessible, and the backend retains the research anchor and objective records;
// - UI-09: each delivery card has Edit and Redo stage; Redo stage is enabled only on the stage just delivered while the
//   backend says it can be redone, otherwise disabled with the reason in its title; an edit shows its version line;
// - the page client sends POST redo and POST edits to the routes and returns the projected task.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LightweightArtifacts } from "../../../../src/lightweight/LightweightArtifacts.js";
import { createLightweightClient } from "../../../../src/lightweight/client.js";
import { lightweightChipClass } from "../../../../src/lightweight/display.js";
import { lightweightFileHref, projectLightweightSession } from "../../../../src/lightweight/projection.js";
import type { LightweightTaskView } from "../../../../src/lightweight/types.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";

(globalThis as { React?: unknown }).React = React;
const RC = "research_target_contract";

async function toResearchContract(h: Harness): Promise<string> {
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: RC });
  for (let step = 0; step < 8; step++) {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.idle(taskId);
  }
  return taskId;
}
const project = (view: LightweightTaskView) => projectLightweightSession(view, null, { displayOrder: 1 });

test("M203 / UI-08: no duplicate Research Contract panel; the existing delivery card opens its saved MD and PDF", async t => {
  const h = await startHarness(t);
  const app = readFileSync(new URL("../../../../src/App.tsx", import.meta.url), "utf8");
  const panels = readFileSync(new URL("../../../../src/lightweight/LightweightPanels.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(app + panels, /LightweightResearchContractRecord|data-lw-rc-record|data-lw-rc-body|saved research record/);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const empty = project((await h.call("GET", `${LW}/tasks/${taskId}`)).body);
  assert.equal(empty.lwProjection.rcSideBySide, null);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(LightweightArtifacts, { session: empty })), /data-lw-stage="research_target_contract"/);
  const rcTask = await toResearchContract(h);
  const session = project((await h.call("GET", `${LW}/tasks/${rcTask}`)).body);
  assert.equal(session.lwProjection.rcSideBySide?.bodyPath, "stages/08-research_target_contract/body.md");
  assert.equal(session.lwProjection.rcSideBySide?.anchorPath, "run/anchor-research-note.md");
  const markup = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session }));
  assert.doesNotMatch(markup, /saved research record|data-lw-rc-record|data-lw-rc-body|User goal|user goal|Pause after|data-lw-rc-goal|data-lw-rc-options/);
  const card = /<article[^>]*data-lw-stage="research_target_contract"[^>]*>[\s\S]*?<\/article>/.exec(markup)![0];
  for (const label of ["MD", "PDF"]) {
    const href = new RegExp(`<a[^>]*href="([^"]+)"[^>]*aria-label="Open ${label}"`).exec(card)![1].replaceAll("&amp;", "&");
    const file = await h.call("GET", href);
    assert.equal(file.status, 200, `${label} remains available from the delivery card`);
    if (label === "MD") assert.equal(file.raw.toString(), "Synthetic delivery 8.\n");
    else assert.equal(file.raw.subarray(0, 5).toString(), "%PDF-");
  }
  const anchor = await h.call("GET", lightweightFileHref(rcTask, session.lwProjection.rcSideBySide!.anchorPath!));
  assert.equal(anchor.status, 200, "the saved anchor remains readable");
  const goal = await h.call("GET", lightweightFileHref(rcTask, session.lwProjection.rcSideBySide!.userGoalPath));
  assert.equal(goal.status, 200, "the background objective record remains readable");
  assert.equal(h.fetch.count, 8, "reading saved files sends no additional model call");
});

test("UI-09: Edit and Redo stage on the delivery cards; Redo only on the stage just delivered, its reason in the title otherwise; an edit shows its version", async t => {
  const h = await startHarness(t);
  const taskId = await toResearchContract(h);
  let session = project((await h.call("GET", `${LW}/tasks/${taskId}`)).body);
  assert.equal(lightweightChipClass(session, RC), "delivered delivered-complete");
  assert.equal(session.lwProjection.redo.available, true, session.lwProjection.redo.reason);
  let markup = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session }));
  const cards = [...markup.matchAll(/<div class="workflow-action-row" data-lw-edit-redo="([a-z_]+)">([\s\S]*?)<\/div>/g)];
  assert.equal(cards.length, 8, "every delivery card has the two buttons");
  for (const [, stageId, row] of cards) {
    assert.ok(row.includes(">Edit</button>"), `${stageId}: Edit`);
    const redo = /<button[^>]*aria-label="Redo stage [^"]*"[^>]*>Redo stage<\/button>/.exec(row)![0];
    if (stageId === RC) assert.doesNotMatch(redo, /disabled/, "the stage just delivered can be redone");
    else {
      assert.match(redo, /disabled=""/);
      assert.match(redo, /title="Only the most recently delivered stage can be redone, and only before the next stage sends any call\."/);
    }
  }
  // M11a part C (owner's decision of 2026-09-29): the Research state card has no Edit (the research note is edited outside the
  // application or through POST edits); the delivery cards keep Edit and Redo stage (UI-09 as agreed).
  const researchState = /<article[^>]*data-lw-research-state=""[^>]*>[\s\S]*?<\/article>/.exec(markup)![0];
  assert.ok(researchState.includes("Research state") && !researchState.includes(">Edit</button>"), "the Research state card has no Edit");

  // The page client: an edit, then the card's version line; a redo, then the stage is no longer delivered and is listed as redone.
  const client = createLightweightClient({ fetch: (url, init) => globalThis.fetch(`${h.base}${url}`, init), storage: null });
  const body = "stages/08-research_target_contract/body.md";
  session = await client.edit(taskId, { path: body, content: "The Research Contract as the user wrote it.\n", baseSha256: session.lwProjection.edits.find(file => file.path === body)!.sha256 });
  markup = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session }));
  assert.match(markup, /data-lw-edit-line="stages\/08-research_target_contract\/body.md">Body: Version 2 · saved by you · /);
  await h.service.idle(taskId);
  session = await client.redo(taskId, RC);
  assert.equal(session.lwProjection.deliveries.some(item => item.stageId === RC), false);
  assert.equal(session.lwProjection.redo.done.length, 1);
  assert.equal(lightweightChipClass(session, RC), "current", "redo removes the active completion fill");
  assert.equal(lightweightChipClass(session, "idea_confirmation"), "delivered delivered-complete", "earlier deliveries retain their fill");
  markup = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session }));
  // M11a part C: the "Redone stages (N)" fold is removed; the redone delivery stays in the API (redo.done, its files in history/).
  assert.doesNotMatch(markup, /Redone stages|data-lw-redone|Open earlier body|Open earlier PDF/);
  assert.match(session.lwProjection.redo.done[0].bodyPath, /^history\//);
  const earlierBody = await h.call("GET", lightweightFileHref(taskId, session.lwProjection.redo.done[0].bodyPath));
  assert.equal(earlierBody.status, 200);
  assert.equal(earlierBody.raw.toString(), "The Research Contract as the user wrote it.\n", "redo keeps the edited body in history");
  const earlierPdfPath = session.lwProjection.redo.done[0].pdfPath;
  assert.ok(earlierPdfPath, "redo retains the earlier PDF path");
  const earlierPdf = await h.call("GET", lightweightFileHref(taskId, earlierPdfPath));
  assert.equal(earlierPdf.status, 200);
  assert.equal(earlierPdf.raw.subarray(0, 5).toString(), "%PDF-", "the historical PDF remains readable");
  const refused = await client.redo(taskId, "idea_confirmation").then(() => null, (error: Error) => error);
  assert.match(refused!.message, /parameters cannot be used|cannot be used/);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  session = project((await h.call("GET", `${LW}/tasks/${taskId}`)).body);
  assert.equal(lightweightChipClass(session, RC), "delivered delivered-complete", "redelivery restores the completion fill");
  assert.equal(session.lwProjection.redo.done.length, 1, "redelivery retains the earlier delivery history");
});
