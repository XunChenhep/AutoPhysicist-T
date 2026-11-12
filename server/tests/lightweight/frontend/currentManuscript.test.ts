// M13a part E (interface adaptation v0.24; design Part E, decision D29), rendered with react-dom/server from the page's own
// components over real task views (the M5 HTTP harness on 127.0.0.1; the part A manuscript fixture, the part B recording compiler
// and the part D flow-complete task; no model call leaves the process):
// - UI-07: the Research state card's current manuscript: "none yet" before a manuscript stage (one line, no button); the draft's body,
//   then Manuscript Review's paper.tex and refs.bib with one FileRow each and the manuscript PDF's FileRow and state line; a user's
//   edit, a change outside the app not registered yet, a compile in flight, an earlier author snapshot; a delivery record that cannot
//   be read and an inherited manuscript (the view's note only);
// - UI-26: the local part of the Final Report: a FileRow on the Final Report card and one Supporting Files card per version, the
//   earlier versions marked; the card's line while a newer version may follow; after a redo of the Final Report, the version marked
//   as belonging to the earlier delivery;
// - the new parts reuse FileRow only (Copy Path, Open), call no flow ready for submission, and are registered in ui-adaptation.md.
// The page's shapes are tied to the server's view types at compile time (the form of part C's decision L1).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RedoIntent } from "../../../src/lightweight/redo.js";
import { REDO_INTENT_PATH } from "../../../src/lightweight/redoHistory.js";
import type { CurrentManuscriptView, LocalConclusionView, ManuscriptPdfView } from "../../../src/lightweight/service/tasks.js";
import type { RunState } from "../../../src/lightweight/types.js";
import { LightweightArtifacts } from "../../../../src/lightweight/LightweightArtifacts.js";
import {
  lightweightClock, lightweightCurrentManuscriptLine, lightweightLocalConclusionDetail, lightweightLocalConclusionStatus, lightweightManuscriptPdfHref,
  lightweightManuscriptPdfLine, projectLightweightSession,
} from "../../../../src/lightweight/projection.js";
import type { LightweightCurrentManuscript, LightweightLocalConclusion, LightweightManuscriptPdf, LightweightTaskView } from "../../../../src/lightweight/types.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";
import { copyServiceBase } from "../helpers/localConclusion.js";
import { afterManuscriptReview, atManuscriptReview, MD, MR, NEW_PAPER, paperPath, refsPath } from "../helpers/manuscriptMatrix.js";
import { AUTHOR_B, RecordingCompiler, saveAuthorSnapshot, serviceWithTask, sha256 } from "../helpers/manuscriptPdf.js";
import { readJson, snapshotChanges, snapshotTree } from "../helpers/taskFixture.js";
import { adaptationRevision, adaptationRow } from "../helpers/uiAdaptation.js";

(globalThis as { React?: unknown }).React = React;

// Compile time: every value of the server's views is one of the page's types, and the two name the same fields (a field added on
// either side, or a value the page does not expect, fails tsc here).
const MANUSCRIPT_SHAPE: LightweightCurrentManuscript = {} as CurrentManuscriptView;
const PDF_SHAPE: LightweightManuscriptPdf = {} as ManuscriptPdfView;
const LOCAL_SHAPE: LightweightLocalConclusion = {} as LocalConclusionView;
type SameKeys<A, B> = [keyof A] extends [keyof B] ? ([keyof B] extends [keyof A] ? true : false) : false;
const SAME_FIELDS: [
  SameKeys<CurrentManuscriptView, LightweightCurrentManuscript>, SameKeys<CurrentManuscriptView["files"][number], LightweightCurrentManuscript["files"][number]>,
  SameKeys<ManuscriptPdfView, LightweightManuscriptPdf>, SameKeys<ManuscriptPdfView["authorSnapshot"], LightweightManuscriptPdf["authorSnapshot"]>,
  SameKeys<LocalConclusionView, LightweightLocalConclusion>, SameKeys<NonNullable<LocalConclusionView["current"]>, NonNullable<LightweightLocalConclusion["current"]>>,
  SameKeys<LocalConclusionView["versions"][number], LightweightLocalConclusion["versions"][number]>,
] = [true, true, true, true, true, true, true];

const FR = "final_report";
const LOCAL_HEADING = "# Final Report — local part (本地生成 / generated locally)";
const project = (view: LightweightTaskView) => projectLightweightSession(view, null, { displayOrder: 1 });
const viewOf = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
const render = (view: LightweightTaskView) => renderToStaticMarkup(React.createElement(LightweightArtifacts, { session: project(view) }));
/** The markup of one card: the Research state card, a delivery card, or a Supporting Files card of a local conclusion version. */
const articleOf = (markup: string, marker: string) => {
  const found = new RegExp(`<article[^>]*${marker}[^>]*>[\\s\\S]*?</article>`).exec(markup);
  assert.ok(found, marker);
  return found[0];
};
const researchState = (markup: string) => articleOf(markup, 'data-lw-research-state=""');
const manuscriptShortcut = (markup: string) => articleOf(markup, 'data-lw-manuscript-shortcut=""');
const shortcutLinks = (markup: string) => [...markup.matchAll(/<a [^>]*href="([^"]+)"[^>]*aria-label="([^"]+)"/g)]
  .map(([, href, label]) => [label, href.replace(/&amp;/g, "&")] as const);
/** The text of an element by its data attribute (entities of renderToStaticMarkup undone). */
const textOf = (markup: string, attribute: string) => {
  const found = new RegExp(`<p[^>]*${attribute}[^>]*>([\\s\\S]*?)</p>`).exec(markup);
  return found ? found[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : null;
};
/** The FileRows of a piece of markup: [label, Copy Path enabled, Open href or null]. */
const fileRows = (markup: string) => [...markup.matchAll(/<div class="workflow-artifact-file-row"><span class="workflow-artifact-file-label">([\s\S]*?)<\/span>([\s\S]*?)<\/div><\/div>/g)]
  .map(([, label, actions]) => [label.replace(/&amp;/g, "&"), !/<button[^>]*disabled=""/.test(actions), /<a [^>]*href="([^"]+)"/.exec(actions)?.[1]?.replace(/&amp;/g, "&") ?? null] as const);
/** Every control of a piece of markup by its text (buttons, links and fold titles). */
const controlsOf = (markup: string) => [...new Set([...markup.matchAll(/<(button|a|summary)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(match => `${match[1]}: ${match[2].replace(/<[^>]+>/g, "")}`))].sort();
const fileHref = (taskId: string, relative: string) => `/api/v4/lightweight/tasks/${taskId}/files/content?path=${encodeURIComponent(relative)}`;
const settle = async (h: Harness, taskId: string) => { await h.service.idle(taskId); await h.service.idle(taskId); };

test("M13a part E compile-time check: the page's shapes of the current manuscript, the manuscript PDF and the local part of the Final Report name the server view's fields", () => {
  assert.deepEqual(SAME_FIELDS, [true, true, true, true, true, true, true]);
  assert.deepEqual([MANUSCRIPT_SHAPE, PDF_SHAPE, LOCAL_SHAPE], [{}, {}, {}]);
});

test("UI-07 (M13a part E) before a manuscript stage: the Research state card says the current manuscript is none yet, in one line with no control; its two rows are as before", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const view = await viewOf(h, taskId);
  assert.deepEqual(view.researchState.currentManuscript, { stageId: null, stageLabel: null, deliveredAt: null, registeredAs: null, files: [], incomplete: false, note: "none yet" });
  const card = researchState(render(view));
  assert.ok(card.includes("Current research note, the revision record and the current manuscript of this task, as saved."));
  assert.equal(textOf(card, 'data-lw-current-manuscript=""'), "Current manuscript: none yet");
  assert.ok(!card.includes("data-lw-current-manuscript-files") && !card.includes("data-lw-manuscript-pdf-status"), "nothing to open yet");
  assert.deepEqual(fileRows(card).map(([label]) => label), ["Research note", "Revision record"]);
  assert.deepEqual(controlsOf(card), ["a: Open", "button: Copy Path"]);
  assert.equal(h.fetch.count, 0);
});

test("owner-approved current manuscript shortcut is first, follows saved stage/attempt/files, retains the original entry, and never offers an earlier PDF as current", async t => {
  const { h, taskId } = await serviceWithTask(t, await afterManuscriptReview());
  const view = await viewOf(h, taskId);
  const pdf = view.researchState.currentManuscriptPdf!;
  const route = lightweightManuscriptPdfHref(taskId, MR, pdf.current!.attemptId);
  const markup = render(view), shortcut = manuscriptShortcut(markup);
  assert.match(markup, /^<div class="workflow-action-grid"><article[^>]*data-lw-manuscript-shortcut=""/);
  assert.deepEqual(shortcutLinks(shortcut), [["Open Current manuscript PDF", route],
    ["Open Editable source: paper.tex", fileHref(taskId, paperPath)], ["Open Editable source: refs.bib", fileHref(taskId, refsPath)]]);
  assert.deepEqual(fileRows(researchState(markup)).slice(2), [["paper.tex", true, fileHref(taskId, paperPath)],
    ["refs.bib", true, fileHref(taskId, refsPath)], ["Manuscript PDF", true, route]], "the original entry and its controls remain");
  assert.deepEqual(controlsOf(shortcut), ["a: Open PDF", "a: paper.tex", "a: refs.bib"], "compact read-only links, no duplicate Copy Path or generation action");
  assert.match(shortcut, /Manuscript Review · paper\.tex: v1 · refs\.bib: v1/);
  assert.doesNotMatch(shortcut, /registered \d|data-lw-manuscript-shortcut-pdf-status/, "normal saved state has no repeated registration/status block");

  for (const stageId of [MD, MR, "journal_fit_review"]) {
    const dynamic = structuredClone(view);
    dynamic.researchState.currentManuscript!.stageId = stageId;
    dynamic.researchState.currentManuscriptPdf!.stageId = stageId;
    dynamic.researchState.currentManuscriptPdf!.current!.attemptId = `saved-${stageId}`;
    const link = shortcutLinks(manuscriptShortcut(render(dynamic)))[0];
    assert.equal(link[1], lightweightManuscriptPdfHref(taskId, stageId, `saved-${stageId}`), "no hardcoded draft/review stage or attempt");
  }
  for (const variant of ["queued", "failed", "missing", "outside-edit", "wrong-stage", "unreadable-edits"]) {
    const stale = structuredClone(view);
    if (variant === "queued") stale.researchState.currentManuscriptPdf!.job = { reason: "edit", state: "queued" };
    if (variant === "failed") stale.researchState.currentManuscriptPdf!.latestError = "new rendering failed";
    if (variant === "missing") stale.researchState.currentManuscript!.files[0].version = null;
    if (variant === "outside-edit") stale.edits = [{ path: paperPath, stageId: MR, role: "stage_file", versions: [], changedByUser: false,
      unregisteredChange: true, sha256: null }];
    if (variant === "wrong-stage") stale.researchState.currentManuscriptPdf!.stageId = MD;
    if (variant === "unreadable-edits") {
      stale.researchState.currentManuscript!.note = "whether the user changed its files is not known: run/edits.jsonl could not be read";
      stale.edits = [];
    }
    const staleMarkup = render(stale);
    assert.ok(!shortcutLinks(manuscriptShortcut(staleMarkup)).some(([label]) => label === "Open Current manuscript PDF"), variant);
    assert.match(manuscriptShortcut(staleMarkup), /PDF not available/);
    if (variant === "unreadable-edits") assert.match(manuscriptShortcut(staleMarkup), /run\/edits\.jsonl could not be read; a current PDF is not confirmed/);
    assert.ok(fileRows(researchState(staleMarkup)).some(([label, , href]) => label === "Manuscript PDF" && href), "the original saved-PDF entry remains");
  }
  const empty = structuredClone(view);
  empty.researchState.currentManuscript = { stageId: null, stageLabel: null, deliveredAt: null, registeredAs: null, files: [], incomplete: false, note: "none yet" };
  empty.researchState.currentManuscriptPdf = null;
  assert.match(manuscriptShortcut(render(empty)), /Current manuscript: none yet/);
  assert.deepEqual(shortcutLinks(manuscriptShortcut(render(empty))), []);
  assert.equal(h.fetch.count, 0, "rendering the shortcut never calls a model");
});

test("UI-07 (M13a part E) the draft's body as the current manuscript: the line names Stage 22 and its registration, one FileRow opens the body as saved, the manuscript PDF's FileRow opens its PDF and its line says Markdown; a newer author snapshot is named as not used (decision D12)", async t => {
  const { h, taskId, root } = await serviceWithTask(t, await atManuscriptReview());
  let view = await viewOf(h, taskId);
  const manuscript = view.researchState.currentManuscript!;
  const pdf = view.researchState.currentManuscriptPdf!;
  assert.deepEqual([manuscript.stageId, manuscript.registeredAs, pdf.status, pdf.format], [MD, "stage_body", "available", "markdown"]);
  let card = researchState(render(view));
  assert.equal(textOf(card, `data-lw-current-manuscript="${MD}"`), `Current manuscript: Stage 22 ${manuscript.stageLabel} · registered ${lightweightClock(manuscript.deliveredAt)} · the stage body`);
  const pdfHref = lightweightManuscriptPdfHref(taskId, MD, pdf.current!.attemptId);
  assert.deepEqual(fileRows(card).slice(2), [
    ["body.md", true, fileHref(taskId, manuscript.files[0].path)],
    ["Manuscript PDF", true, pdfHref],
  ]);
  assert.equal(textOf(card, "data-lw-manuscript-pdf-status"), `Manuscript PDF: available · Markdown manuscript, main file ${path.posix.basename(pdf.mainFile!)}`);
  assert.ok(card.includes('aria-label="Open body.md"') && card.includes('aria-label="Copy Path Manuscript PDF"'));
  // Open answers the saved bytes: the body, and the PDF of the attempt shown.
  const body = await fetch(`${h.base}${fileHref(taskId, manuscript.files[0].path)}`);
  assert.equal(sha256(Buffer.from(await body.arrayBuffer())), sha256(await fs.readFile(path.join(root, manuscript.files[0].path))));
  const opened = await fetch(`${h.base}${pdfHref}`);
  assert.deepEqual([opened.status, opened.headers.get("content-type")], [200, "application/pdf"]);
  assert.equal(sha256(Buffer.from(await opened.arrayBuffer())), sha256(await fs.readFile(path.join(root, pdf.current!.pdfPath))));
  // Decision D12: a newer author snapshot is not used until the manuscript PDF is made again (no compile by itself).
  await saveAuthorSnapshot(root, 2, [AUTHOR_B]);
  view = await viewOf(h, taskId);
  card = researchState(render(view));
  assert.equal(textOf(card, "data-lw-manuscript-pdf-status"), `Manuscript PDF: available · Markdown manuscript, main file ${path.posix.basename(pdf.mainFile!)} · typeset with author snapshot v1; the task's author snapshot is now v2 (not compiled again by itself)`);
  assert.deepEqual(controlsOf(card), ["a: Open", "button: Copy Path"], "no Retry, Regenerate, source bundle or Edit (decision D29)");
  assert.equal(h.fetch.count, 0);
});

test("UI-07 (M13a part E) Manuscript Review's paper.tex and refs.bib: one FileRow each and the REVTeX manuscript PDF; a user's edit names its version and time; a change outside the app is named as not registered yet; while the PDF compiles the line says so and Open keeps the PDF available", async t => {
  const compiler = new RecordingCompiler();
  const { h, taskId, root } = await serviceWithTask(t, await afterManuscriptReview(), { compiler });
  let view = await viewOf(h, taskId);
  let manuscript = view.researchState.currentManuscript!;
  let pdf = view.researchState.currentManuscriptPdf!;
  const head = `Current manuscript: Stage 23 ${manuscript.stageLabel} · registered ${lightweightClock(manuscript.deliveredAt)}`;
  let card = researchState(render(view));
  assert.equal(textOf(card, `data-lw-current-manuscript="${MR}"`), head);
  assert.deepEqual(fileRows(card).slice(2), [
    ["paper.tex", true, fileHref(taskId, paperPath)], ["refs.bib", true, fileHref(taskId, refsPath)],
    ["Manuscript PDF", true, lightweightManuscriptPdfHref(taskId, MR, pdf.current!.attemptId)],
  ]);
  assert.equal(textOf(card, "data-lw-manuscript-pdf-status"), `Manuscript PDF: available · REVTeX source, main file ${path.posix.basename(pdf.mainFile!)}`);
  // A user's edit of paper.tex: version 2, saved now; its manuscript PDF is made again and Open names the new attempt.
  const edited = await h.call("POST", `${LW}/tasks/${taskId}/edits`, { path: paperPath, content: NEW_PAPER });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  await settle(h, taskId);
  view = await viewOf(h, taskId);
  manuscript = view.researchState.currentManuscript!;
  pdf = view.researchState.currentManuscriptPdf!;
  const saved = manuscript.files.find(file => file.path === paperPath)!;
  assert.deepEqual([saved.version, saved.changedBy, pdf.attempts], [2, "user", 2]);
  card = researchState(render(view));
  assert.equal(textOf(card, `data-lw-current-manuscript="${MR}"`), `${head} · paper.tex: user edit v2 · saved ${lightweightClock(saved.at)}`);
  assert.equal(fileRows(card).find(([label]) => label === "Manuscript PDF")?.[2], lightweightManuscriptPdfHref(taskId, MR, pdf.current!.attemptId));
  // Changed outside the app and not registered yet (the view is a pure read): the line says so, the version stays 2.
  await fs.writeFile(path.join(root, paperPath), `${NEW_PAPER}% changed in another editor\n`);
  view = await viewOf(h, taskId);
  assert.equal(textOf(researchState(render(view)), `data-lw-current-manuscript="${MR}"`),
    `${head} · paper.tex: user edit v2 · saved ${lightweightClock(saved.at)}, changed outside the app since; not registered yet`);
  // A compile in flight: the line says compiling; Open keeps the PDF that is available.
  let release!: () => void;
  compiler.hold = new Promise<void>(resolve => { release = resolve; });
  try {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/${MR}/manuscript/regenerate`)).status, 202);
    view = await viewOf(h, taskId);
    for (let tries = 0; view.researchState.currentManuscriptPdf?.job?.state !== "compiling" && tries < 200; tries++) {
      await new Promise(resolve => setImmediate(resolve));
      view = await viewOf(h, taskId);
    }
    card = researchState(render(view));
    assert.equal(textOf(card, "data-lw-manuscript-pdf-status"), `Manuscript PDF: compiling · REVTeX source, main file ${path.posix.basename(pdf.mainFile!)}`);
    assert.equal(fileRows(card).find(([label]) => label === "Manuscript PDF")?.[2], lightweightManuscriptPdfHref(taskId, MR, pdf.current!.attemptId));
  } finally { release(); }
  await settle(h, taskId);
  assert.equal(h.fetch.count, 0);
});

test("UI-07 (M13a part E) the view's note only: a manuscript delivery record that cannot be read (decision D4) and a linked run's inherited manuscript (charter 11) give one line and no FileRow; a file found missing keeps its row with nothing to open", async t => {
  const { h, taskId, root } = await serviceWithTask(t, await afterManuscriptReview());
  // A file the records say was found missing (an outside change registered with no bytes): its FileRow has nothing to copy or open.
  const determined = await viewOf(h, taskId);
  const at = "2026-10-04T10:05:00.000Z";
  determined.researchState.currentManuscript!.files[1] = { ...determined.researchState.currentManuscript!.files[1], version: null, changedBy: "external", changedByUser: true, at };
  const missingCard = researchState(render(determined));
  assert.deepEqual(fileRows(missingCard).slice(2, 4), [["paper.tex", true, fileHref(taskId, paperPath)], ["refs.bib", false, null]]);
  assert.ok(missingCard.includes(`title="${refsPath} was found missing outside the app."`));
  assert.match(textOf(missingCard, `data-lw-current-manuscript="${MR}"`)!, new RegExp(` · refs\\.bib: found missing outside the app · ${lightweightClock(at)}$`));
  const created = await h.call("POST", `${LW}/tasks/${taskId}/linked-runs`, { boundaryStageId: MR });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const linked = created.body.task.taskId as string;
  await settle(h, linked);
  const inheritedCard = researchState(render(await viewOf(h, linked)));
  assert.equal(textOf(inheritedCard, 'data-lw-current-manuscript=""'), `Current manuscript: inherited manuscript of ${taskId} is not the current manuscript`);
  assert.ok(!inheritedCard.includes("data-lw-current-manuscript-files"));
  await fs.writeFile(path.join(root, "stages/23-manuscript_review/delivery.json"), "{ not json");
  const view = await viewOf(h, taskId);
  assert.match(view.researchState.currentManuscript!.note!, /^cannot be determined: stages\/23-manuscript_review\/delivery\.json could not be read \(/);
  const card = researchState(render(view));
  assert.equal(textOf(card, 'data-lw-current-manuscript=""'), `Current manuscript: ${view.researchState.currentManuscript!.note}`);
  assert.ok(!card.includes("data-lw-current-manuscript-files") && !card.includes("data-lw-manuscript-pdf-status"));
  assert.ok(!card.includes(root), "no absolute path of this machine");
});

test("UI-07 (M13a part E) the line's facts as the records give them: each kind of change, a delivery recorded as incomplete, a file block not terminated, a file found missing, edit records that cannot be read; the manuscript PDF's states", () => {
  const at = "2026-10-04T10:05:00.000Z";
  const base: LightweightCurrentManuscript = { stageId: MR, stageLabel: "Manuscript Review", deliveredAt: "2026-10-04T10:00:00.000Z", registeredAs: "manuscript_files", files: [], incomplete: false, note: null };
  const file = (name: string, fields: Partial<LightweightCurrentManuscript["files"][number]>) => ({ path: `stages/23-manuscript_review/files/${name}`, version: 1, changedByUser: false,
    changedBy: null, at: base.deliveredAt!, terminated: true, ...fields });
  const head = `Current manuscript: Stage 23 Manuscript Review · registered ${lightweightClock(base.deliveredAt)}`;
  const clock = lightweightClock(at);
  assert.equal(lightweightCurrentManuscriptLine({ ...base, files: [file("a.tex", {})] }), head, "nothing changed: the stage and its registration only");
  assert.equal(lightweightCurrentManuscriptLine({ ...base, incomplete: true, note: "whether the user changed its files is not known: run/edits.jsonl could not be read (x)", files: [
    file("a.tex", { version: 3, changedBy: "user", changedByUser: true, at }), file("b.tex", { version: 2, changedBy: "external", changedByUser: true, at, terminated: false }),
    file("c.tex", { version: 2, changedBy: "test-driver", changedByUser: true, at }), file("d.tex", { version: null, changedBy: "external", changedByUser: true, at }),
    file("e.tex", { version: 3, at }), file("f.tex", {}),
  ] }, [{ path: "stages/23-manuscript_review/files/f.tex", stageId: MR, role: "stage_file", versions: [], changedByUser: false, unregisteredChange: true, sha256: null }]), [head,
    "registered by a delivery recorded as incomplete", `a.tex: user edit v3 · saved ${clock}`, `b.tex: changed outside the app, v2 · registered ${clock}, file block not terminated`,
    `c.tex: saved by a test driver, v2 · ${clock}`, `d.tex: found missing outside the app · ${clock}`, `e.tex: v3 restored by a redo · ${clock}`,
    "f.tex: changed outside the app since; not registered yet", "whether the user changed its files is not known: run/edits.jsonl could not be read (x)"].join(" · "));
  assert.equal(lightweightCurrentManuscriptLine({ ...base, stageId: MD, stageLabel: "Manuscript Draft", registeredAs: "stage_body", files: [file("body.md", { version: 2, changedBy: "user", at })] }),
    `Current manuscript: Stage 22 Manuscript Draft · registered ${lightweightClock(base.deliveredAt)} · the stage body · user edit v2 · saved ${clock}`, "one file: its facts without its name");
  const pdf: LightweightManuscriptPdf = { stageId: MR, status: "available", current: { attemptId: "a", pdfPath: "p" }, attempts: 2, job: null, latestError: null, latestWarning: null,
    format: "revtex", mainFile: "paper.tex", authorSnapshot: { used: null, current: 1, note: null }, sourceBundle: null };
  assert.equal(lightweightManuscriptPdfLine({ ...pdf, job: { reason: "edit", state: "queued" } }), "Manuscript PDF: queued · REVTeX source, main file paper.tex");
  assert.equal(lightweightManuscriptPdfLine({ ...pdf, latestError: "XeLaTeX pass 1 ended with exit code 1.", latestWarning: "BibTeX: 1 warning." }),
    "Manuscript PDF: available · REVTeX source, main file paper.tex · latest attempt failed: XeLaTeX pass 1 ended with exit code 1. · BibTeX: 1 warning.");
  assert.equal(lightweightManuscriptPdfLine({ ...pdf, status: "failed", current: null, format: "none", mainFile: null, latestError: "No main file." }), "Manuscript PDF: failed (No main file.)");
  assert.equal(lightweightManuscriptPdfLine({ ...pdf, status: "unreadable", current: null, format: null, mainFile: null, latestError: "The manuscript PDF status cannot be read: x" }),
    "The manuscript PDF status cannot be read: x");
  assert.equal(lightweightManuscriptPdfLine({ ...pdf, status: "pending", current: null, format: null, mainFile: null, attempts: 0 }), "Manuscript PDF: pending");
  assert.equal(lightweightManuscriptPdfLine({ ...pdf, format: "markdown", mainFile: "body.md", authorSnapshot: { used: 2, current: 2, note: null } }),
    "Manuscript PDF: available · Markdown manuscript, main file body.md", "the snapshot it was typeset with is the task's now: nothing to say");
});

test("UI-26 (M13a part E) the local part of the Final Report: a FileRow on the Final Report card opens the current version as saved and one Supporting Files card per version marks the earlier ones; while a PDF compiles the card says a newer version may follow; after a redo of the Final Report the version is marked as belonging to the earlier delivery", async t => {
  const copy = await copyServiceBase(t);
  const compiler = new RecordingCompiler();
  const h = await startHarness(t, { appData: copy.appData, texCompiler: compiler.compile });
  await h.service.idle();
  const label = (n: number) => `Local conclusion v${n} (locally generated)`;
  let view = await viewOf(h, copy.taskId);
  assert.equal(view.localConclusion?.current?.n, 1);
  let markup = render(view);
  let card = articleOf(markup, `data-lw-stage="${FR}"`);
  assert.deepEqual(fileRows(card).map(([name]) => name), ["MD", "TXT", "TEX", "PDF", "JSON", label(1)]);
  const href = fileHref(copy.taskId, "final/local-conclusion-1.md");
  assert.deepEqual(fileRows(card).at(-1), [label(1), true, href]);
  assert.ok(card.includes(`aria-label="Open ${label(1)}"`) && card.includes(`aria-label="Copy Path ${label(1)}"`));
  assert.equal(textOf(card, "data-lw-local-conclusion-status"), null, "written, and no PDF of the task waiting: no line");
  const opened = await fetch(`${h.base}${href}`);
  const bytes = Buffer.from(await opened.arrayBuffer());
  assert.equal(sha256(bytes), sha256(await fs.readFile(path.join(copy.root, "final/local-conclusion-1.md"))), "Open answers the file as saved");
  assert.equal(bytes.toString("utf8").split("\n")[0], LOCAL_HEADING);
  const versionCard = (n: number) => articleOf(markup, `data-lw-local-conclusion="${n}"`);
  assert.ok(versionCard(1).includes(`<strong>${label(1)}</strong>`));
  assert.equal(/<p class="muted workflow-artifact-status">([^<]*)<\/p>/.exec(versionCard(1))?.[1], lightweightLocalConclusionDetail(view.localConclusion!.versions[0], view.localConclusion!.current));
  assert.match(versionCard(1), /Final Report · local part · generated [^<]+ · current version</);
  assert.deepEqual(fileRows(versionCard(1)), [["File", true, href]]);
  // A regenerated reading version of the Final Report: version 2 is current, version 1 is marked earlier; both stay listed.
  assert.equal((await h.call("POST", `${LW}/tasks/${copy.taskId}/pdf/${FR}/regenerate`)).status, 202);
  await settle(h, copy.taskId);
  view = await viewOf(h, copy.taskId);
  assert.equal(view.localConclusion?.current?.n, 2);
  markup = render(view);
  card = articleOf(markup, `data-lw-stage="${FR}"`);
  assert.deepEqual(fileRows(card).at(-1), [label(2), true, fileHref(copy.taskId, "final/local-conclusion-2.md")]);
  assert.match(versionCard(1), / · earlier version</);
  assert.match(versionCard(2), / · current version</);
  assert.match(markup, /<summary><span>Supporting Files<\/span><span class="subtle-badge">2 files<\/span><\/summary>/);
  // While a PDF of the task compiles, a newer version may follow: the Final Report card says so (the view's pendingReason).
  let release!: () => void;
  compiler.hold = new Promise<void>(resolve => { release = resolve; });
  try {
    assert.equal((await h.call("POST", `${LW}/tasks/${copy.taskId}/pdf/${FR}/regenerate`)).status, 202);
    view = await viewOf(h, copy.taskId);
    for (let tries = 0; !view.localConclusion?.pendingReason && tries < 200; tries++) { await new Promise(resolve => setImmediate(resolve)); view = await viewOf(h, copy.taskId); }
    card = articleOf(render(view), `data-lw-stage="${FR}"`);
    assert.equal(textOf(card, "data-lw-local-conclusion-status"), "Local conclusion: a PDF of this task is compiling; version 2 may be followed by a newer one when its compiles have ended");
    assert.equal(fileRows(card).at(-1)?.[0], label(2), "the current version stays open meanwhile");
  } finally { release(); }
  await settle(h, copy.taskId);
  // A redo of the Final Report: no Final Report card; its versions stay listed, marked as belonging to the earlier delivery.
  const redo = await h.call("POST", `${LW}/tasks/${copy.taskId}/redo`, { stageId: FR });
  assert.equal(redo.status, 200, JSON.stringify(redo.body));
  await settle(h, copy.taskId);
  view = await viewOf(h, copy.taskId);
  assert.equal(view.localConclusion?.current, null);
  markup = render(view);
  assert.ok(!markup.includes(`data-lw-stage="${FR}"`));
  const versions = view.localConclusion!.versions;
  assert.ok(versions.length >= 3 && versions.every(version => version.earlierDelivery === true));
  for (const version of versions) assert.match(versionCard(version.n), /Final Report · local part · generated [^<]+ · earlier version · belongs to an earlier delivery of the Final Report \(delivered [^)]+; it was redone since\)</);
  assert.equal(h.fetch.count, 0, "no model call");
});

test("M13a T14 UI-13: the real flow-complete view renders Final Report's linked-run button disabled with its reason, while Journal-Fit Review stays available", async t => {
  const copy = await copyServiceBase(t);
  const h = await startHarness(t, { appData: copy.appData, texCompiler: new RecordingCompiler().compile, skipStart: true });
  const before = await snapshotTree(copy.root);
  const markup = render(await viewOf(h, copy.taskId));
  const entry = (stageId: string) => {
    const found = new RegExp(`<div[^>]*data-lw-linked-run-entry="${stageId}"[^>]*>([\\s\\S]*?)</div>`).exec(markup);
    assert.ok(found, stageId);
    return found[1];
  };
  assert.match(entry(FR), /<button[^>]*disabled=""/);
  assert.ok(entry(FR).includes('title="Not available here: a linked run goes on with the stage after its boundary, and no stage follows Final Report; create one after an earlier stage."'));
  assert.doesNotMatch(entry("journal_fit_review"), /disabled=""/);
  assert.ok(entry("journal_fit_review").includes('title="Preview a linked run that inherits the stages up to Journal-Fit Review; nothing is created until you confirm."'));
  assert.deepEqual(snapshotChanges(before, await snapshotTree(copy.root)), [], "GET and rendering write nothing");
  assert.equal(h.fetch.count, 0);
});

test("M13a UI-09: real GET and rendering name local registration of both outside changes after Final Report, but the next request before it and while its redo is pending", async t => {
  const copy = await copyServiceBase(t);
  const h = await startHarness(t, { appData: copy.appData, texCompiler: new RecordingCompiler().compile, skipStart: true });
  const notePath = "run/current-research.md";
  const bodyPath = "stages/25-final_report/body.md";
  const earlierBodyPath = "stages/24-journal_fit_review/body.md";
  const noteBefore = await fs.readFile(path.join(copy.root, notePath), "utf8");
  for (const relative of [notePath, bodyPath, earlierBodyPath]) {
    const absolute = path.join(copy.root, relative);
    await fs.appendFile(absolute, "\nSYNTHETIC UI-09 FIXTURE: changed outside the application.\n");
  }
  const local = "changed outside the app since; registered when the app next saves an edit or builds a PDF for this task, or starts again";
  const nextRequest = "changed outside the app since; registered when the next request is prepared";
  const check = async (stageId: string, body: string, expected: string, absent: string) => {
    const before = await snapshotTree(copy.root);
    const view = await viewOf(h, copy.taskId);
    for (const relative of [notePath, body]) assert.equal(view.edits?.find(file => file.path === relative)?.unregisteredChange, true, relative);
    const markup = render(view);
    for (const [label, card] of [["Research note", researchState(markup)], ["Body", articleOf(markup, `data-lw-stage="${stageId}"`)]] as const) {
      const line = textOf(card, 'data-lw-edit-line=');
      assert.ok(line, `${label}: the edit line exists`);
      assert.ok(line.startsWith(`${label}: `) && line.endsWith(expected), `${label}: ${line}`);
      assert.ok(!line.includes(absent), `${label}: no incorrect registration time`);
    }
    assert.deepEqual(snapshotChanges(before, await snapshotTree(copy.root)), [], "GET reports the changes without registering or writing them");
    assert.equal(h.fetch.count, 0);
    return view;
  };
  const complete = await check(FR, bodyPath, local, "when the next request");
  // The saved intent is a synthetic pending redo; no recovery or operation is run. GET must expose it without consuming it.
  const intent: RedoIntent = { schemaVersion: 1, redoId: "redo-ui09-synthetic", status: "pending", stageId: FR, stageNumber: 25, origin: "user",
    requestedAt: "2026-10-04T10:30:00.000Z", deliveredBefore: complete.engine.position!.delivered as RedoIntent["deliveredBefore"],
    deliveredAt: complete.deliveries.find(delivery => delivery.stageId === FR)!.deliveredAt,
    historyDirectory: "history/redo-ui09-synthetic", moves: [], researchNote: { restoreFrom: "stages/25-final_report/research-note.md",
      restoreSha256: sha256(noteBefore), keptAtRedo: null, atRedoSha256: sha256(noteBefore) }, anchor: null, supersededCallIds: [] };
  await fs.writeFile(path.join(copy.root, REDO_INTENT_PATH), `${JSON.stringify(intent)}\n`);
  const pending = await check(FR, bodyPath, nextRequest, "when the app next");
  assert.equal(pending.redo?.pending?.stageId, FR);
  // A constructed state immediately before FR, using the same saved fixture: no second run through the manuscript stages.
  await fs.writeFile(path.join(copy.root, REDO_INTENT_PATH), `${JSON.stringify({ ...intent, status: "rolled_back", rolledBackAt: intent.requestedAt })}\n`);
  const state = await readJson<RunState>(copy.root, "run/state.json");
  state.position = { ...state.position, stageId: FR, delivered: state.position.delivered.filter(stageId => stageId !== FR) };
  state.machine = { kind: "waiting_user", reason: "between_stages" };
  await fs.writeFile(path.join(copy.root, "run/state.json"), `${JSON.stringify(state)}\n`);
  const beforeFinalReport = await check("journal_fit_review", earlierBodyPath, nextRequest, "when the app next");
  assert.ok(!beforeFinalReport.deliveries.some(delivery => delivery.stageId === FR));
  assert.equal(beforeFinalReport.redo?.pending, null);
});

test("UI-26 (M13a part E) the card's line and the version marks as the view gives them: no current version (with its reason), an index that cannot be read, a version whose delivery is not known", () => {
  const version = (n: number, fields: Partial<LightweightLocalConclusion["versions"][number]> = {}) => ({ n, path: `final/local-conclusion-${n}.md`, sha256: "0".repeat(64),
    generatedAt: "2026-10-04T10:00:00.000Z", trigger: "pdf", earlierDelivery: false, note: null, ...fields });
  const generated = `generated ${lightweightClock("2026-10-04T10:00:00.000Z")} after a PDF compile ended`;
  assert.equal(lightweightLocalConclusionStatus({ current: null, versions: [], pendingReason: "the Final Report is not delivered", unreadable: null }),
    "Local conclusion: the Final Report is not delivered");
  assert.equal(lightweightLocalConclusionStatus({ current: null, versions: [], pendingReason: null, unreadable: "final/local-conclusions.jsonl could not be read (x)" }),
    "Local conclusion: final/local-conclusions.jsonl could not be read (x)");
  assert.equal(lightweightLocalConclusionStatus({ current: { n: 1, path: "final/local-conclusion-1.md", generatedAt: "", trigger: "pdf" }, versions: [], pendingReason: null, unreadable: null }), null);
  const unknown = "whether it belongs to the Final Report delivery the task has now is not known: the redo of Final Report is pending";
  assert.equal(lightweightLocalConclusionDetail(version(1, { earlierDelivery: null, note: unknown }), null), `Final Report · local part · ${generated} · ${unknown}`,
    "not known: neither current nor earlier is said");
  assert.equal(lightweightLocalConclusionDetail(version(1, { trigger: "startup" }), { n: 2, path: "", generatedAt: "", trigger: "edit" }),
    `Final Report · local part · generated ${lightweightClock("2026-10-04T10:00:00.000Z")} at a backend start · earlier version`);
});

test("UI-07 and UI-26 (M13a part E) are registered before they are built: ui-adaptation.md v0.24 gives each its necessity under the owner's rule of 2026-09-29 and UI-26 its consent under the owner's delegation; the page adds no control and calls no flow ready for submission", async t => {
  const ui07 = await adaptationRow("UI-07");
  assert.match(ui07, /M13a part E 登记（v0\.24[^|]*必要性（所有者 2026-09-29“一般来说不要动UI”之下）[^|]*charter:126/);
  assert.match(ui07, /M13a part E 实际/);
  const ui26 = await adaptationRow("UI-26");
  assert.match(ui26, /M13a part E 登记（v0\.24[^|]*必要性（所有者 2026-09-29“一般来说不要动UI”之下）/);
  assert.match(ui26, /Local conclusion vN \(locally generated · 本地生成\)/);
  assert.match(ui26, /\| owner delegated decisions to Claude \(S3[^|]*\); default applied \(design D29\), owner may override \|/);
  assert.match(ui26, /M13a part E 实际/);
  const revision = await adaptationRevision("v0.24");
  assert.ok(revision.includes("UI-07") && revision.includes("UI-26") && revision.includes("App.tsx 未改"));
  // Excluding only the owner-approved 2026-10-23 shortcut (covered above), the flow-complete task's original Artifact Actions
  // still have exactly the same controls (FileRow's Copy Path and Open among them).
  const copy = await copyServiceBase(t);
  const h = await startHarness(t, { appData: copy.appData, texCompiler: new RecordingCompiler().compile });
  await h.service.idle();
  const markup = render(await viewOf(h, copy.taskId));
  assert.deepEqual(controlsOf(markup.replace(manuscriptShortcut(markup), "")).filter(control => !/^summary: (Supporting Files|Raw records &amp; diagnostics)/.test(control)), [
    "a: Open", "a: activity", "a: events.jsonl", "a: revision index", "a: tool operations",
    "button: Copy Path", "button: Create linked run from here…", "button: Edit", "button: Redo stage", "button: Regenerate PDF",
  ]);
  assert.doesNotMatch(markup, /ready for submission|submission[- ]ready|submittable|可投稿/i);
});
