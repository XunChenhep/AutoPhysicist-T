// M10a review, batch 1 (finding: visible elements added beyond the agreed forms of UI-09, UI-13 and UI-15, while the documents
// called the executor's pending decisions "coordinator rulings", and the browser assertion that would have noticed a new
// control had been relaxed). Charter 10: the place and form of a new visible element of the main interface need the user's
// prior consent. These tests pin the controls Artifact Actions renders now (a new one fails here until it is registered).
// M11a part C (owner's decision at the M10b stop point, 2026-09-29: "如果不是非常有用就不要加，如果你觉得很有必要就加。你来定，
// 一般来说不要动UI"; the coordinator's ruling under it): the elements added beyond the agreed forms are removed (the Research
// state card's Edit and its "Redone stages (N)" fold, the linked-run preview's Save checkpoint (ZIP) link, and Open inheritance
// list, Open body, Open PDF and Issues and revisions on the inherited cards), their functions staying in the API; the Redo
// confirmation and the linked-run entry are kept. The rows of ui-adaptation.md say so, as the owner's decision, never as an
// executor's or a coordinator's own ruling. Rendered with react-dom/server over real task views (the M5 HTTP harness on 127.0.0.1).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LightweightArtifacts } from "../../../../src/lightweight/LightweightArtifacts.js";
import { projectLightweightSession } from "../../../../src/lightweight/projection.js";
import type { LightweightTaskView } from "../../../../src/lightweight/types.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";
import { adaptationRow } from "../helpers/uiAdaptation.js";

(globalThis as { React?: unknown }).React = React;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const project = (view: LightweightTaskView) => projectLightweightSession(view, null, { displayOrder: 1 });
/** The distinct controls of a rendering: buttons, links and fold titles by their text (counts in fold titles left out). */
const controls = (markup: string) => [...new Set([...markup.matchAll(/<(button|a|summary)\b[^>]*>([\s\S]*?)<\/\1>/g)]
  .map(match => `${match[1]}: ${match[2].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s*\(\d+\)$|\d+ calls?$/, "")}`))].sort();
/** The row records the owner's decision of 2026-09-29 on the elements added beyond its agreed form (M11a part C). */
function registeredDecision(row: string, removed: readonly string[], kept: readonly string[]): void {
  assert.match(row, /M11a part C[^|]*所有者 2026-09-29 决定/, "the row records the owner's decision and its implementation");
  for (const element of removed) assert.match(row, new RegExp(`已移除[^|]*${element.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), `${element} is recorded as removed`);
  for (const element of kept) assert.match(row, new RegExp(`保留[^|]*${element.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), `${element} is recorded as kept`);
  assert.doesNotMatch(row, /待协调者确认/, "no element of the row is left pending");
}

test("M11a part C: the controls of Artifact Actions are pinned after the owner's decision (a task with a redone stage, and a linked run): the Research state card has no Edit and no Redone stages fold, the inherited cards have no Open controls; the delivery cards keep Edit and Redo stage, the boundary keeps Create linked run from here…", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  for (let step = 0; step < 2; step++) { assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202); await h.service.idle(taskId); }
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/redo`, { stageId: "source_resolution_digest" })).status, 200);
  const originView = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  const origin = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session: project(originView) }));
  assert.deepEqual(controls(origin), [
    "a: Open", "a: activity", "a: events.jsonl", "a: revision index", "a: tool operations",
    "button: Copy Path", "button: Create linked run from here…", "button: Edit", "button: Redo stage", "button: Regenerate PDF",
    "summary: Raw records & diagnostics",
  ], "a new control of Artifact Actions is registered in ui-adaptation.md (with its consent) before this list changes");
  const researchState = /<article[^>]*data-lw-research-state=""[^>]*>[\s\S]*?<\/article>/.exec(origin)![0];
  assert.ok(!researchState.includes(">Edit</button>"), "the Research state card has no Edit");
  assert.doesNotMatch(origin, /Redone stages|data-lw-redone/);
  assert.equal(project(originView).lwProjection.redo.done.length, 1, "the redone stage stays in the task view (API)");
  const linked = await h.call("POST", `${LW}/tasks/${taskId}/linked-runs`, { boundaryStageId: "reference_intake" });
  assert.equal(linked.status, 201);
  const runView = (await h.call("GET", `${LW}/tasks/${linked.body.task.taskId}`)).body as LightweightTaskView;
  const run = renderToStaticMarkup(React.createElement(LightweightArtifacts, { session: project(runView) }));
  assert.deepEqual(controls(run), [
    "a: Open", "a: activity", "a: events.jsonl", "a: revision index", "a: tool operations",
    "button: Copy Path", "button: Create linked run from here…", "summary: Raw records & diagnostics",
  ]);
  assert.ok(run.includes('aria-label="Linked run"') && run.includes('data-lw-inherited-stage="reference_intake"'), "the cards and their status lines stay");
  assert.doesNotMatch(run, /Open inheritance list|>Open body<|>Open PDF<|>Issues and revisions</);
  // The files the removed controls opened stay readable through the file routes.
  const inherited = project(runView).lwProjection.linkedRun!;
  assert.equal((await fetch(`${h.base}${LW}/tasks/${linked.body.task.taskId}/files/content?path=${encodeURIComponent(inherited.inheritanceList)}`)).status, 200);
  registeredDecision(await adaptationRow("UI-09"), ["Research state 卡片上的 Edit", "Redone stages (N)"], ["window.confirm"]);
  registeredDecision(await adaptationRow("UI-15"), ["Open inheritance list", "Open body", "Open PDF", "Issues and revisions"], ["Create linked run from here…"]);
});

test("M11a part C: the Save checkpoint (ZIP) link of the linked-run preview is removed and UI-13 records it; the export stays in the API", async () => {
  const source = await fs.readFile(path.join(REPO, "src", "lightweight", "LightweightLinkedRun.tsx"), "utf8");
  assert.ok(!source.includes(">Save checkpoint (ZIP)</a>") && !source.includes("exportHref"), "no checkpoint link in the page");
  registeredDecision(await adaptationRow("UI-13"), ["Save checkpoint (ZIP)"], ["Create linked run from here…"]);
  const client = await fs.readFile(path.join(REPO, "src", "lightweight", "client.ts"), "utf8");
  assert.ok(client.includes("exportHref"), "the client keeps the export address (the API route export.zip?boundary= is unchanged; linkedRunView.test.ts downloads it)");
});

test("M10a review: the documents do not present the executor's pending decisions of M10a as coordinator rulings", async () => {
  const handoff = await fs.readFile(path.join(REPO, "docs", "lightweight", "file-handoff.md"), "utf8");
  const sections = handoff.slice(handoff.indexOf("## 27 "), handoff.includes("\n## 31 ") ? handoff.indexOf("\n## 31 ") : undefined);
  assert.ok(sections.startsWith("## 27 ") && sections.includes("## 30 "), "sections 27-30 (M10a)");
  const rows = await Promise.all(["UI-09", "UI-13", "UI-15"].map(adaptationRow));
  for (const [where, text] of [["file-handoff.md sections 27-30", sections], ...rows.map((row, index) => [`ui-adaptation.md ${["UI-09", "UI-13", "UI-15"][index]}`, row])] as const) {
    assert.doesNotMatch(text, /协调者裁定\s*[LR]\d/, `${where}: an L or R decision of M10a is the executor's, pending the coordinator (implementation-log.md)`);
    assert.doesNotMatch(text, /协调者按 2026-09-24 委托裁定/, where);
  }
  const log = await fs.readFile(path.join(REPO, "docs", "lightweight", "implementation-log.md"), "utf8");
  const r16 = log.split("\n").find(line => line.startsWith("- R16 "));
  assert.ok(r16 && r16.includes("Redone stages"), "R16 lists the Redone stages fold with the other additions");
});
