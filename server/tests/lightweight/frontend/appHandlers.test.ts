// M6 review, batch 3: the original page's own handlers and the Send button's disabled expression, read from
// src/App.tsx and evaluated with the lightweight helpers (as the legacy vm tests of App functions do):
// - Auto off that could not be saved (500 AutoOffNotSaved) can be sent again from the Off button;
// - Upload Source on a legacy task with the flag on gives the read-only hint and opens no v4 evidence form;
// - the x on a lightweight file asks to stop using it (its original is kept), not to delete it (UI-20);
// - while a lightweight task's request runs, Send is enabled for exactly pause and stop (the Stop notice says
//   "type stop, then Send"; since the second review pass the Stop button itself cancels the call, see
//   stopButton.test.ts); other text and other tasks keep the original rule.
// Task views come from the real service (the M5 HTTP harness on 127.0.0.1); nothing calls a model.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { lightweightChatCommand, workspaceChatCommand } from "../../../../shared/workspace-chat-command.mjs";
import * as lightweightClient from "../../../../src/lightweight/client.js";
import * as lightweightDisplay from "../../../../src/lightweight/display.js";
import * as lightweightProjection from "../../../../src/lightweight/projection.js";
import * as lightweightUi from "../../../../src/lightweight/uiState.js";
import type { LightweightTaskView } from "../../../../src/lightweight/types.js";
import { isV4DraftDocument, isV4DraftSession, isV4OriginalDocument, projectV4Draft } from "../../../../src/v4OriginalProjection.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";

const filename = path.resolve(import.meta.dirname, "../../../../src/App.tsx");
const source = ts.createSourceFile(filename, fs.readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const app = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "App");
assert.ok(app?.body, "the original App implementation is available");

function declared(name: string): ts.FunctionDeclaration {
  const node = app!.body!.statements.find((item): item is ts.FunctionDeclaration => ts.isFunctionDeclaration(item) && item.name?.text === name);
  assert.ok(node, `App function ${name}`);
  return node;
}
function evaluate<T>(code: string, globals: Record<string, unknown>): T {
  const exported: { entry?: T } = {};
  const compiled = ts.transpileModule(`exports.entry = (${code});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  new vm.Script(compiled, { filename }).runInNewContext({ exports: exported, lightweightChatCommand, workspaceChatCommand, isV4DraftSession, ...lightweightProjection, ...lightweightClient,
    ...lightweightDisplay, ...lightweightUi, ...globals });
  return exported.entry as T;
}
/** The disabled expression of the composer's Send button (the only submit button whose rule reads v4RuntimeBusy). */
function sendDisabledExpression(): string {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === "button") {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const type = attributes.find(item => item.name.getText(source) === "type")?.initializer;
      const disabled = attributes.find(item => item.name.getText(source) === "disabled")?.initializer;
      if (type && ts.isStringLiteral(type) && type.text === "submit" && disabled && ts.isJsxExpression(disabled) && disabled.expression
        && /\bv4RuntimeBusy\b/.test(disabled.expression.getText(source))) found.push(disabled.expression.getText(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(app!);
  assert.equal(found.length, 1, "exactly one submit button whose rule reads v4RuntimeBusy (the composer's Send)");
  return found[0];
}

const LEGACY_ID = "v4-00000000-0000-4000-8000-0000000000b1";
const legacySession = (fields: Record<string, unknown> = {}) => ({ id: LEGACY_ID, title: "Legacy", autoResearchEnabled: false, documents: [], workflow: {},
  v4Projection: { schemaVersion: "v4-original-session-projection-v1", engine: "v4-forward", projectionOnly: true }, ...fields });

async function lightweightViews(t: test.TestContext) {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  const session = (change: (value: LightweightTaskView) => void = () => undefined) => {
    const copy = structuredClone(view);
    change(copy);
    return lightweightProjection.projectLightweightSession(copy, null, { displayOrder: 1 });
  };
  return { taskId, session };
}

function autoHandler(activeSession: unknown) {
  const sent: unknown[][] = [], errors: string[] = [];
  const forbidden = () => { throw new Error("the original non-projects Auto path must not be reached"); };
  const handler = evaluate<(enabled: boolean) => Promise<void>>(declared("handleSetAutoResearch").getText(source), {
    activeSession, selectedModelId: "", originalWorkspaceLegacyReadOnly: (id: string) => !lightweightProjection.isLightweightTaskId(id),
    originalWorkspaceProjectsEnabled: () => true, setBusy: () => undefined, setError: (value: string) => { errors.push(value); },
    getSessionForMutation: async (value: unknown) => value, v4WorkspaceAction: async (...args: unknown[]) => { sent.push(args); return activeSession; },
    applyActiveSession: () => undefined, refreshSessions: async () => [], setSessions: () => undefined,
    beginRequestRun: forbidden, resumeSessionAutoResearch: forbidden, updateSessionAutoResearch: forbidden,
  });
  return { handler, sent, errors };
}

test("first manual and Auto start require a registered active source in the normal workspace", async t => {
  const { taskId, session } = await lightweightViews(t);
  const registration: LightweightTaskView["files"][number] = {
    fileId: "source", path: "uploads/source/paper.tex", origin: "user_provided", requestedBy: "user",
    originalName: "paper.tex", mediaType: "application/x-tex", bytes: 100, sha256: "a".repeat(64),
    addedAt: "2026-11-08T00:00:00.000Z", status: "in_use", unusedAt: null,
  };
  const cases = [
    { name: "empty", files: [], starts: false },
    { name: "search only", files: [{ ...registration, origin: "retrieved" as const, path: "sources/search-arxiv-id/results.md" }], starts: false },
    { name: "unused upload", files: [{ ...registration, status: "unused" as const }], starts: false },
    { name: "registered upload", files: [registration], starts: true },
    { name: "registered arXiv source", files: [{ ...registration, origin: "retrieved" as const, path: "sources/acquire-2601.01234-tag/source.tar.gz" }], starts: true },
  ];
  for (const { name, files, starts } of cases) {
    const activeSession = session(view => { view.files = files; });
    const auto = autoHandler(activeSession);
    await auto.handler(true);
    const sent: unknown[][] = [], errors: string[] = [], drafts: string[] = [];
    const submit = evaluate<(content: string, options: { clearDraft: boolean }) => Promise<void>>(declared("submitSessionTurn").getText(source), {
      activeSession, busy: false, v4RuntimeBusy: false, selectedModelId: "route-model", originalWorkspaceProjectsEnabled: () => true,
      getSessionForMutation: async () => activeSession, setBusy: () => undefined, setError: (message: string) => { errors.push(message); },
      v4WorkspaceAction: async (...args: unknown[]) => { sent.push(args); return activeSession; },
      applyActiveSession: () => undefined, refreshSessions: async () => [], setSessions: () => undefined,
      setDraft: (value: string) => { drafts.push(value); },
    });
    await submit("1", { clearDraft: true });
    if (starts) {
      assert.deepEqual(JSON.parse(JSON.stringify(auto.sent)), [[taskId, "auto", { enabled: true }]], name);
      assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[taskId, "resume", { content: "1", modelId: "route-model" }]], name);
      assert.deepEqual(drafts, [""], name);
    } else {
      assert.deepEqual([auto.sent, sent, drafts], [[], [], []], name);
      for (const messages of [auto.errors, errors]) assert.match(messages.at(-1) ?? "", /Send an arXiv identifier or upload a source paper/, name);
    }
  }
});

test("M187: only lightweight 2 uses redo routing and binds the delivery shown before a refresh; legacy 2 remains a normal turn", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const shown = lightweightProjection.projectLightweightSession((await h.call("GET", `${LW}/tasks/${taskId}`)).body, null, { displayOrder: 1 });
  const delivery = shown.lwProjection.deliveries[0];
  for (const activeSession of [shown, legacySession()]) {
    const sent: unknown[][] = [];
    const refreshed = structuredClone(activeSession);
    if (lightweightProjection.isLightweightSession(refreshed)) refreshed.lwProjection.deliveries[0].deliveredAt = "2026-10-20T23:59:59.999Z";
    const submit = evaluate<(content: string) => Promise<void>>(declared("submitSessionTurn").getText(source), {
      activeSession, busy: false, v4RuntimeBusy: false, selectedModelId: "route-model", originalWorkspaceProjectsEnabled: () => true,
      getSessionForMutation: async () => refreshed, setBusy: () => undefined, setError: (message: string) => { assert.equal(message, ""); },
      v4WorkspaceAction: async (...args: unknown[]) => { sent.push(args); return activeSession; },
      applyActiveSession: () => undefined, refreshSessions: async () => [], setSessions: () => undefined,
    });
    await submit("2 Check this delivery only.");
    assert.equal(sent.length, 1);
    assert.equal(sent[0][1], activeSession === shown ? "resume" : "turn");
    const fields = JSON.parse(JSON.stringify(sent[0][2]));
    assert.deepEqual(fields.expectedDelivery, activeSession === shown ? { stageId: delivery.stageId, deliveredAt: delivery.deliveredAt } : undefined);
    assert.equal(fields.content, "2 Check this delivery only.");
  }
});

test("AutoOffNotSaved: Off is sent again while this process holds Auto off and control.json still says on; otherwise Off stays the original no-op", async t => {
  const { taskId, session } = await lightweightViews(t);
  // After the 500 AutoOffNotSaved: control.json (runConfig.auto) still on, this process holds Auto off.
  const unsaved = session(view => { view.runConfig.auto = true; view.runConfig.autoInThisProcess = false; });
  assert.equal(unsaved.autoResearchEnabled, false, "the Auto buttons show Off (autoInThisProcess)");
  assert.equal(lightweightDisplay.lightweightAutoOffUnsaved(unsaved), true);
  const resend = autoHandler(unsaved);
  await resend.handler(false);
  assert.deepEqual(JSON.parse(JSON.stringify(resend.sent)), [[taskId, "auto", { enabled: false }]], "Off reaches POST auto {enabled: false} again");
  assert.deepEqual(resend.errors, [""]);

  // Auto already off and saved: Off sends nothing, as on the original page.
  const off = session(view => { view.runConfig.auto = false; view.runConfig.autoInThisProcess = false; });
  assert.equal(lightweightDisplay.lightweightAutoOffUnsaved(off), false);
  const quiet = autoHandler(off);
  await quiet.handler(false);
  assert.deepEqual(quiet.sent, []); assert.deepEqual(quiet.errors, []);
  // Auto on in this process: Off is sent (unchanged).
  const on = autoHandler(session(view => { view.runConfig.auto = true; view.runConfig.autoInThisProcess = true; }));
  await on.handler(false);
  assert.deepEqual(JSON.parse(JSON.stringify(on.sent)), [[taskId, "auto", { enabled: false }]]);
  // Not a lightweight task: the original early return, nothing sent.
  const legacy = autoHandler(legacySession());
  await legacy.handler(false);
  assert.deepEqual(legacy.sent, []); assert.deepEqual(legacy.errors, []);
  assert.equal(lightweightDisplay.lightweightAutoOffUnsaved(legacySession()), false);
  assert.equal(lightweightDisplay.lightweightAutoOffUnsaved(null), false);
});

function uploadHandler(activeSession: unknown, flagOn: boolean) {
  const calls: string[] = [], errors: string[] = [];
  const handler = evaluate<(event: unknown) => Promise<void>>(declared("handleUploadDocument").getText(source), {
    activeSession, selectedModelId: "", Date,
    originalWorkspaceLegacyReadOnly: (id: string) => flagOn && !lightweightProjection.isLightweightTaskId(id),
    setError: (value: string) => { errors.push(value); }, setV4UploadFile: () => { calls.push("setV4UploadFile"); }, setV4Tools: (value: string) => { calls.push(`setV4Tools:${value}`); },
    setBusy: () => undefined, setSourceUploadStartedAt: () => undefined, setSourceUploadStatus: () => undefined,
    getSessionForMutation: async (value: unknown) => { calls.push("getSessionForMutation"); return value; },
    createSession: async () => { calls.push("createSession"); return activeSession; },
    uploadSourceDocument: async () => { calls.push("uploadSourceDocument"); return activeSession; },
    applyActiveSession: () => undefined, refreshSessions: async () => [], setSessions: () => undefined,
  });
  return { handler, calls, errors };
}
const fileEvent = () => ({ target: { files: [new File(["Synthetic evidence.\n"], "evidence.txt", { type: "text/plain" })], value: "evidence.txt" } });

test("flag on: Upload Source on a legacy task gives the read-only hint at once and opens no v4 evidence form; flag off and lightweight tasks keep their paths", async t => {
  const legacyOn = uploadHandler(legacySession(), true);
  await legacyOn.handler(fileEvent());
  assert.deepEqual(legacyOn.calls, [], "no evidence form, no request");
  assert.deepEqual(legacyOn.errors, [lightweightDisplay.LEGACY_READ_ONLY_HINT]);
  assert.match(legacyOn.errors[0], /^Legacy v4 tasks are read-only in the lightweight flow\./);

  // Flag off: the original page opens the v4 evidence form for the file (unchanged).
  const legacyOff = uploadHandler(legacySession(), false);
  await legacyOff.handler(fileEvent());
  assert.deepEqual(legacyOff.calls, ["setV4UploadFile", "setV4Tools:evidence"]);
  assert.deepEqual(legacyOff.errors, [""]);

  // A lightweight task uploads the file (UI-20; unchanged).
  const { session } = await lightweightViews(t);
  const lightweight = uploadHandler(session(), true);
  await lightweight.handler(fileEvent());
  assert.deepEqual(lightweight.calls, ["getSessionForMutation", "uploadSourceDocument"]);
});

function deleteHandler(activeSession: unknown) {
  const asked: string[] = [], sent: unknown[][] = [];
  const handler = evaluate<(documentId: string, documentName: string) => Promise<void>>(declared("handleDeleteDocument").getText(source), {
    activeSession, window: { confirm: (message: string) => { asked.push(message); return false; } },
    setBusy: () => undefined, setError: () => undefined, getSessionForMutation: async (value: unknown) => value,
    deleteSourceDocument: async (...args: unknown[]) => { sent.push(args); return activeSession; },
    applyActiveSession: () => undefined, refreshSessions: async () => [], setSessions: () => undefined,
  });
  return { handler, asked, sent };
}

test("UI-20: the x on a lightweight file asks to stop using it and says the original is kept; other files keep the original question", async t => {
  const { session } = await lightweightViews(t);
  const lightweight = deleteHandler(session());
  await lightweight.handler("file-00000000-0000-4000-8000-000000000001", "notes \"draft\".tex");
  assert.deepEqual(lightweight.asked, ["Stop using \"notes \"draft\".tex\" in later requests? The original file is kept."]);
  assert.deepEqual(lightweight.sent, [], "declined: nothing sent");
  const draft = deleteHandler({ id: "v4-draft-1", v4Draft: { revision: 1 }, documents: [] });
  await draft.handler("doc-1", "paper.tex");
  assert.deepEqual(draft.asked, ["Delete source file \"paper.tex\"?"]);
});

test("Send while a lightweight request runs: enabled for exactly pause and stop (typed interrupts); other text and other tasks keep the original rule", async t => {
  const expression = sendDisabledExpression();
  const { session } = await lightweightViews(t);
  const running = session(view => { view.engine.busy = true; });
  assert.equal(running.v4Workspace.busy, true);
  const disabled = (fields: Record<string, unknown>) => evaluate<boolean>(expression, {
    busy: false, selectedModelId: "", candidateNoveltyMechanicalControl: () => false, v4Session: null, lightweightSession: null, ...fields });
  const lw = { activeSession: running, lightweightSession: running, v4RuntimeBusy: true };
  for (const draft of ["stop", "pause", " Stop\n", "停止", "安全暂停"]) assert.equal(disabled({ ...lw, draft }), false, `enabled for ${JSON.stringify(draft)}`);
  for (const draft of ["continue", "1", "resume", "Could you check the limit?", ""]) assert.equal(disabled({ ...lw, draft }), true, `disabled for ${JSON.stringify(draft)}`);
  assert.equal(disabled({ ...lw, busy: true, draft: "stop" }), true, "a page operation in progress keeps Send disabled");
  // Not running: Send as before (any text; the manual channel needs no model).
  assert.equal(disabled({ ...lw, v4RuntimeBusy: false, draft: "continue" }), false);
  // A legacy v4 task while its request runs: the original rule (Send disabled; Shift+Enter still sends pause or stop).
  const v4 = legacySession();
  assert.equal(disabled({ activeSession: v4, v4Session: v4, v4RuntimeBusy: true, draft: "stop" }), true);
  assert.equal(lightweightDisplay.lightweightInterruptDraft(null, "stop"), false);
  // The Stop button's notice (it sends cancel since the second review pass): the call is aborted; resume is typed.
  const inFlight = session(view => { view.engine.busy = true; view.engine.machine = { kind: "executing", activity: "model_call" } as never; });
  assert.match(lightweightDisplay.lightweightStopNotice(inFlight), /^Request stopped: any call in flight was aborted and Auto is off\. The run waits for you; type resume, then Send, to continue\./);
  assert.doesNotMatch(lightweightDisplay.lightweightStopNotice(inFlight), /not interrupted|type stop/);
});

/** The JSX expressions of App that print a document's statistics (the Uploaded Files row: its title and its small line). */
function documentStatsExpressions(): string[] {
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxExpression(node) && node.expression && /\bformatDocumentStats\(/.test(node.expression.getText(source))) found.push(node.expression);
    ts.forEachChild(node, visit);
  };
  visit(app!);
  // The innermost ones (the list's map expression around the row contains them too).
  return found.filter(outer => !found.some(inner => inner !== outer && inner.pos >= outer.pos && inner.end <= outer.end)).map(node => node.getText(source));
}

test("M6 review, batch 4 (UI-20): the Uploaded Files row of a lightweight file shows its byte count, not the placeholder \"source | 0 chars\" or \"0 pages | 0 chars\"", async t => {
  const format = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "formatDocumentStats");
  assert.ok(format, "the original formatDocumentStats");
  const formatDocumentStats = evaluate<(document: unknown) => string>(format.getText(source), { isV4DraftDocument, isV4OriginalDocument });
  const expressions = documentStatsExpressions();
  assert.equal(expressions.length, 2, "the row's title and its statistics line");
  const shown = (document: unknown) => expressions.map(code => evaluate<string>(code, { document, formatDocumentStats }));

  const { taskId, session } = await lightweightViews(t);
  const file = (fileId: string, originalName: string, mediaType: string, bytes: number) => ({ fileId, path: `uploads/${fileId}/${originalName}`, origin: "user_provided",
    requestedBy: "user", originalName, mediaType, bytes, sha256: "a".repeat(64), addedAt: "2026-09-25T09:00:00.000Z", status: "in_use", unusedAt: null });
  const withFiles = session(view => { view.files = [file("file-00000000-0000-4000-8000-0000000000c1", "synthetic-source.tex", "text/x-tex", 117),
    file("file-00000000-0000-4000-8000-0000000000c2", "synthetic-paper.pdf", "application/pdf", 191)] as never; });
  assert.equal(withFiles.id, taskId);
  const [tex, pdf] = withFiles.documents;
  assert.equal(formatDocumentStats(tex), "source | 0 chars", "the original function alone would print the projection's placeholders");
  assert.equal(formatDocumentStats(pdf), "0 pages | 0 chars");
  assert.deepEqual(shown(tex), ["synthetic-source.tex - 117 bytes", "117 bytes"]);
  assert.deepEqual(shown(pdf), ["synthetic-paper.pdf - 191 bytes", "191 bytes"]);
  // Other documents keep the original line (flag off there is no lightweight document at all).
  const draft = projectV4Draft({ id: "v4-00000000-0000-4000-8000-0000000000d1", revision: 1, createdAt: 0, updatedAt: 0, title: "Draft", authors: [], archived: false,
    sourceFiles: [{ id: "f", fileName: "a.tex", mediaType: "text/x-tex", rawBytes: 7, rawSha256: "e".repeat(64) }], messages: [] },
  { busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: true, selectedModelId: null, error: null, automatic: null });
  assert.deepEqual(shown(draft.documents[0]), ["a.tex - 7 bytes · editable draft source", "7 bytes · editable draft source"]);
  const plain = { id: "d", name: "notes.csv", fileType: "csv", rowCount: 3, columnNames: ["a"], charCount: 12, pageCount: 0 };
  assert.deepEqual(shown(plain), ["notes.csv - 3 rows | 1 cols | 12 chars", "3 rows | 1 cols | 12 chars"]);
});
