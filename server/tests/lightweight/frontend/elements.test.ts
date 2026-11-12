// M6 review, batch 4: accessibility of the lightweight elements that appear after an action, rendered with
// react-dom/server from the page's own components (src/lightweight/LightweightPanels.tsx):
// - UI-19: the free-text hint (role=note, as the adaptation table says) is inside a polite live region that is
//   present before the hint appears, so the "not sent" result is read out after Send; the region adds no box;
// - UI-22: the status role of the manual hand-off banner covers its text only, not its links and author select;
// - UI-16: the default authors' reading line, save result and save failure are in one status region.
// Post-M8 fixes (read from the page's source; the browser layer checks the rendering, fp-projects): A2.2 the project
// card's flow label is one unbreakable piece after a plain space; C2 the Delete All second-click title (flag on); M6-18 the
// accessible name of the x of a lightweight file in Uploaded Files (flag on; the browser layer checks it in fp-sources FP-S04).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { LightweightComposerHint, LightweightDefaultAuthors, LightweightManualHandoff } from "../../../../src/lightweight/LightweightPanels.js";
import { lightweightDeleteAllConfirmTitle, lightweightFlowLabel } from "../../../../src/lightweight/display.js";
import * as display from "../../../../src/lightweight/display.js";
import type { LightweightSession } from "../../../../src/lightweight/projection.js";
import type { SessionDocument } from "../../../../src/types.js";
import { clearLightweightHint, noteLightweightHint } from "../../../../src/lightweight/uiState.js";

// tsx runs the page's .tsx files with the classic JSX transform (React.createElement); vite builds them with react-jsx.
(globalThis as { React?: unknown }).React = React;

const TASK = "lw-00000000-0000-4000-8000-0000000000e1";
const CALL = "call-00000000-0000-4000-8000-0000000000e2";

test("UI-19: the free-text hint is added inside a polite live region that is already present (display: contents, no box of its own)", () => {
  const render = () => renderToStaticMarkup(React.createElement(LightweightComposerHint, { sessionId: TASK }));
  assert.equal(render(), '<div aria-live="polite" style="display:contents" data-lw-hint-live=""></div>', "the region is there before any hint");
  noteLightweightHint(TASK, "This text was not sent to a model and was not added to the user goal record.");
  try {
    assert.equal(render(), '<div aria-live="polite" style="display:contents" data-lw-hint-live="">'
      + '<p class="note-text" role="note" data-lw-hint="">This text was not sent to a model and was not added to the user goal record.</p></div>');
  } finally { clearLightweightHint(TASK); }
  assert.equal(render(), '<div aria-live="polite" style="display:contents" data-lw-hint-live=""></div>', "cleared: the region stays, empty");
});

test("UI-22: the manual hand-off banner's status role covers its text only; the export link, the request link and the author select are outside it", () => {
  const session = { id: TASK, lwProjection: { manualWait: { callId: CALL, stageId: "reference_intake", stageLabel: "Reference Intake", model: null,
    requestPackage: "", requestPackageHref: `/api/v4/lightweight/tasks/${TASK}/requests/${CALL}` } } } as unknown as LightweightSession;
  const markup = renderToStaticMarkup(React.createElement(LightweightManualHandoff, { session }));
  const outer = /^<div [^>]*>/.exec(markup)![0];
  assert.match(outer, /data-lw-manual-wait="call-/);
  assert.doesNotMatch(outer, /role=|aria-live/, "the banner itself is not a live region");
  const regions = [...markup.matchAll(/<div class="workflow-selection-banner-head" role="status">([\s\S]*?)<\/div>/g)];
  assert.equal(regions.length, 1, markup);
  assert.equal((markup.match(/role="status"/g) ?? []).length, 1);
  assert.equal(regions[0][1], `<strong>Waiting for a manual answer</strong><span>Reference Intake · call ${CALL} · manual channel</span>`);
  for (const control of ["<a ", "<select", "<button"]) assert.ok(!regions[0][1].includes(control), `${control} is outside the status region`);
  assert.ok(markup.includes("Export request package") && markup.includes("<select"), "the controls are still in the banner");
});

test("UI-16: the default authors' reading line, save result and save failure are in one status region that is present from the start", () => {
  const markup = renderToStaticMarkup(React.createElement(LightweightDefaultAuthors));
  assert.match(markup, /<div role="status" data-lw-default-authors-status=""><p class="muted"><\/p><\/div><\/details>/);
  assert.equal((markup.match(/role="status"/g) ?? []).length, 1);
  // The save result ("Saved as default authors." / "Save failed; …") is written only inside that region (read from the component source,
  // since the result appears after a click that a server render cannot make).
  const file = path.resolve(import.meta.dirname, "../../../../src/lightweight/LightweightPanels.tsx");
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const regionsWithSaveStatus: string[] = [], saveStatuses: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "className" && node.initializer && ts.isStringLiteral(node.initializer)
      && /\bauthor-save-status\b/.test(node.initializer.text)) saveStatuses.push(node);
    if (ts.isJsxElement(node) && node.openingElement.attributes.properties.some(item => ts.isJsxAttribute(item) && item.name.getText(source) === "data-lw-default-authors-status"))
      regionsWithSaveStatus.push(node.getText(source));
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.equal(saveStatuses.length, 1, "one save status line");
  assert.equal(regionsWithSaveStatus.length, 1);
  const region = regionsWithSaveStatus[0];
  assert.match(region, /role="status"/);
  assert.ok(region.includes(saveStatuses[0].getText(source)), "the save status line is inside the status region");
});

test("the card's flow label stays in one piece; the Delete All title explains recycling and legacy archive", () => {
  const app = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../src/App.tsx"), "utf8");
  // A2.2: both time lines (the card, and the card being renamed) put the separating space outside the label and keep the label
  // whole (white-space: nowrap): a long time line moves "· v4 · read-only" to the next line instead of breaking it at the hyphen.
  // One text node: the browser test counts the label's client rects, one per text fragment on each line.
  const label = '? <>{" "}<small style={{ whiteSpace: "nowrap" }}>{`· ${lightweightFlowLabel(session, originalWorkspaceLightweightEnabled())}`}</small></> : null}';
  assert.equal(app.split(label).length - 1, 2, "both project card time lines");
  assert.ok(!app.includes("<small> · {lightweightFlowLabel"), "no label keeps its separating space inside");
  assert.deepEqual([lightweightFlowLabel({ id: "x", lwSummary: {} }, true), lightweightFlowLabel({ id: "x" }, true), lightweightFlowLabel({ id: "x" }, false)],
    ["Lightweight", "v4 · read-only", null], "the label text is unchanged; flag off there is no label");
  // Flag on, the title distinguishes recycling from legacy archive. Flag off retains the original text.
  const title = lightweightDeleteAllConfirmTitle(true);
  assert.equal(title, "Click again to move lightweight projects, including archived ones, to the Windows Recycle Bin and archive eligible legacy projects.");
  assert.doesNotMatch(title!, /permanent/i);
  assert.equal(lightweightDeleteAllConfirmTitle(false), null);
  assert.equal(app.split('lightweightDeleteAllConfirmTitle(originalWorkspaceLightweightEnabled()) ?? "Click again to permanently delete all projects."').length - 1, 1,
    "the armed title: the flag-on text, else the original one (M1 comparison)");
  assert.ok(app.includes('"Delete all projects after an in-page confirmation step."'), "the title before the first click is unchanged");
});

test("post-M8 fix M6-18: flag on, the x of a listed lightweight file is named for screen readers as what it does (\"Stop using <name> (original kept)\"), as its title and confirmation say; other documents and flag off keep \"Delete <name>\"", () => {
  // Read through the module namespace so that, before the fix, only this test fails (the helper is missing) instead of the whole file.
  const label = (display as unknown as Record<string, unknown>).lightweightFileButtonLabel as ((document: SessionDocument, enabled: boolean) => string | null) | undefined;
  assert.equal(typeof label, "function", "display.ts names the x of a lightweight file");
  const listed = { id: "file-00000000-0000-4000-8000-0000000000f1", name: "synthetic-source.tex", lwFile: { fileId: "file-00000000-0000-4000-8000-0000000000f1",
    path: "uploads/file-00000000-0000-4000-8000-0000000000f1/synthetic-source.tex", origin: "user_provided", originLabel: "User provided", requestedBy: "user", status: "in_use" } } as unknown as SessionDocument;
  const other = { id: "doc-1", name: "draft-source.tex" } as unknown as SessionDocument;
  assert.equal(label!(listed, true), "Stop using synthetic-source.tex (original kept)");
  assert.doesNotMatch(label!(listed, true)!, /delete/i, "a screen reader no longer hears Delete for a file whose original is kept");
  assert.equal(label!(listed, false), null, "flag off: the original label");
  assert.equal(label!(other, true), null, "a draft or v4 document keeps the original label");
  const app = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../src/App.tsx"), "utf8");
  assert.equal(app.split("aria-label={lightweightFileButtonLabel(document, originalWorkspaceLightweightEnabled()) ?? `Delete ${document.name}`}").length - 1, 1,
    "the Uploaded Files x: the flag-on label of a lightweight file, else the original one");
  assert.ok(!app.includes("aria-label={`Delete ${document.name}`}"), "no Uploaded Files x keeps the unconditional label");
  assert.equal(app.split("aria-label={`Delete ${session.title}`}").length - 1, 2, "the project list's delete buttons are unchanged");
});
