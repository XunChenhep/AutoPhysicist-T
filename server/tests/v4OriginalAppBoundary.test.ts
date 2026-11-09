import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { isV4DiagnosticMessage } from "../../src/v4Conversation.js";
import { workspaceChatCommand } from "../../shared/workspace-chat-command.mjs";
import type { SessionMessage } from "../../src/types.js";
// M6 (plan item 6): App functions evaluated here may use the lightweight dispatch helpers (isLightweightTaskId,
// isLightweightSession, the projection, the client, and in part B the display helpers and the page-local UI state);
// they are provided like the other imports.
import * as lightweightClient from "../../src/lightweight/client.js";
import * as lightweightProjection from "../../src/lightweight/projection.js";
import * as lightweightDisplay from "../../src/lightweight/display.js";
import * as lightweightUi from "../../src/lightweight/uiState.js";

const filename = path.resolve(import.meta.dirname, "../../src/App.tsx");
const source = ts.createSourceFile(filename, fs.readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const app = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "App");
assert.ok(app?.body, "The actual original App implementation is available.");

function declared(name: string): ts.FunctionDeclaration {
  const node = [...source.statements, ...app!.body!.statements].find((item): item is ts.FunctionDeclaration => ts.isFunctionDeclaration(item) && item.name?.text === name);
  assert.ok(node, `Actual function declaration: ${name}`);
  return node;
}
function containsVariable(node: ts.Node, name: string): boolean {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) return true;
  return ts.forEachChild(node, child => containsVariable(child, name) ? true : undefined) === true;
}
function pollCallback(): ts.ArrowFunction {
  for (const statement of app!.body!.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)
      || !ts.isIdentifier(statement.expression.expression) || statement.expression.expression.text !== "useEffect") continue;
    const callback = statement.expression.arguments[0];
    if (ts.isArrowFunction(callback) && containsVariable(callback.body, "polling")) return callback;
  }
  throw new Error("Actual single-flight polling effect was not found.");
}
function evaluate<T>(node: ts.Node, globals: Record<string, unknown>): T {
  const exported: { entry?: T } = {};
  const compiled = ts.transpileModule(`exports.entry = (${node.getText(source)});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  new vm.Script(compiled, { filename }).runInNewContext({ exports: exported, AbortController, workspaceChatCommand, ...lightweightProjection, ...lightweightClient, ...lightweightDisplay, ...lightweightUi, ...globals });
  assert.ok(exported.entry);
  return exported.entry;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}

test("the actual original chat hides v4 audit rows while retaining ordinary user and scientific assistant messages", () => {
  const visible = evaluate<(message: SessionMessage) => boolean>(declared("shouldDisplayMessage"), { isV4DiagnosticMessage });
  for (const toolName of ["v4_attempt_receipt", "v4_raw_response", "v4_checkpoint_projection"])
    assert.equal(visible({ id: toolName, role: "tool", createdAt: "", toolName, content: "Private request diagnostics" }), false);
  assert.equal(visible({ id: "user", role: "user", createdAt: "", content: "Exact user text" }), true);
  assert.equal(visible({ id: "summary", role: "assistant", createdAt: "", toolName: "v4_scientific_summary", content: "Recorded scientific prose" }), true);
  assert.match(source.getText(), /messages\.filter\(shouldDisplayMessage\)\.length/, "The header counts displayed conversation, not hidden audit records");
});
async function flush() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); }
type Snapshot = { id: string; workflowRevision: number; updatedAt: string };
const a: Snapshot = { id: "v4-project-a", workflowRevision: 10, updatedAt: "2026-09-08T10:00:00Z" };
const b: Snapshot = { id: "v4-project-b", workflowRevision: 1, updatedAt: "2026-09-08T10:01:00Z" };
function selection() {
  let visible: Snapshot | null = a;
  const activeProjectRef = { current: a.id as string | null };
  const navigationEpoch = { current: 0 };
  const accept = evaluate<(current: Snapshot | null, next: Snapshot) => boolean>(declared("shouldAcceptSessionSnapshot"), {});
  const apply = evaluate<(next: Snapshot | null, select?: boolean) => void>(declared("applyActiveSession"), {
    activeProjectRef, navigationEpoch, shouldAcceptSessionSnapshot: accept,
    setActiveSession: (setter: (current: Snapshot | null) => Snapshot | null) => { visible = setter(visible); },
  });
  return { activeProjectRef, navigationEpoch, applySnapshot: apply, visible: () => visible };
}

test("actual original App snapshot guard rejects another project and older revisions after explicit selection", () => {
  const state = selection();
  state.applySnapshot(b, true);
  assert.equal(state.visible(), b); assert.equal(state.navigationEpoch.current, 1);
  state.applySnapshot({ ...a, workflowRevision: 100 });
  assert.equal(state.visible(), b, "A later old-project response cannot navigate back");
  state.applySnapshot({ ...b, workflowRevision: 0 });
  assert.equal(state.visible(), b, "same-project stale revision cannot replace a newer snapshot");
  state.applySnapshot(null);
  assert.equal(state.visible(), b, "an unbound null callback cannot clear the selected project");
  state.applySnapshot(null, true);
  assert.equal(state.visible(), null); assert.equal(state.activeProjectRef.current, null);
});

test("draft activation changes revision domains without allowing a late draft to replace science", () => {
  const accept = evaluate<(current: unknown, next: unknown) => boolean>(declared("shouldAcceptSessionSnapshot"), {});
  const draft = { ...a, workflowRevision: 20, v4Draft: { revision: 20 } };
  const scientific = { ...a, workflowRevision: 0, v4Projection: { engine: "v4-forward" } };
  assert.equal(accept(draft, scientific), true); assert.equal(accept(scientific, draft), false);
});

function polling(fetchSession: (id: string, signal: AbortSignal) => Promise<Snapshot>, refreshSessions: () => Promise<Snapshot[]>) {
  const state = selection();
  const listings: Snapshot[][] = [];
  let tick: (() => void) | undefined;
  let cleared = false;
  const effect = evaluate<() => (() => void) | undefined>(pollCallback(), {
    activeSessionId: a.id, busy: false, activeSessionAutoResearchEnabled: false,
    activeGenerationRunId: "", activeProgramRunId: "", activePaperRunId: "",
    lightweightRunInProgress: false, projectListRefreshPending: { current: false },
    ...state, applyActiveSession: state.applySnapshot, fetchSession, refreshSessions,
    setSessions: (value: Snapshot[]) => { listings.push(value); },
    window: { setInterval: (callback: () => void, delay: number) => { assert.equal(delay, 5000); tick = callback; return 19; },
      clearInterval: (id: number) => { assert.equal(id, 19); cleared = true; } },
  });
  const cleanup = effect(); assert.ok(cleanup); assert.ok(tick);
  return { ...state, tick: () => tick!(), cleanup, listings, cleared: () => cleared };
}

test("actual polling effect discards a delayed A snapshot after selecting B, without loading A's listing", async () => {
  const pending = deferred<Snapshot>(); let lists = 0; let signal: AbortSignal | undefined;
  const poll = polling(async (id, receivedSignal) => { assert.equal(id, a.id); signal = receivedSignal; return pending.promise; },
    async () => { lists++; return [a]; });
  poll.tick(); poll.applySnapshot(b, true); pending.resolve({ ...a, workflowRevision: 11 }); await flush();
  assert.equal(poll.visible(), b); assert.equal(lists, 0); assert.equal(poll.listings.length, 0);
  poll.cleanup(); assert.equal(signal?.aborted, true); assert.equal(poll.cleared(), true);
});

test("actual polling effect keeps one in-flight read per surface and keeps the session responsive during listing", async () => {
  const first = deferred<Snapshot>(); const list = deferred<Snapshot[]>(); let reads = 0; let listings = 0;
  const poll = polling(async () => { reads++; return first.promise; }, async () => { listings++; return list.promise; });
  poll.tick(); poll.tick(); poll.tick(); assert.equal(reads, 1);
  first.resolve({ ...a, workflowRevision: 11 }); await flush();
  poll.tick(); assert.equal(reads, 2, "a pending project list does not hold the next session read");
  await flush(); assert.equal(listings, 1, "the session read cannot start a duplicate listing");
  list.resolve([a]); await flush(); poll.tick(); assert.equal(reads, 3);
  await flush(); assert.equal(listings, 2, "the next eligible poll can refresh the completed listing");
  poll.cleanup(); await flush();
});

test("actual polling effect cannot replace the sidebar with an old listing after navigation", async () => {
  const list = deferred<Snapshot[]>();
  const poll = polling(async () => a, async () => list.promise);
  poll.tick(); await flush(); poll.applySnapshot(b, true); list.resolve([a]); await flush();
  assert.equal(poll.visible(), b); assert.equal(poll.listings.length, 0);
  poll.cleanup();
});

function composer(binding: { sessionId: string; attemptId: string | null } | null) {
  const sent: Array<{ id: string; content: string }> = [];
  const errors: string[] = []; const drafts: string[] = []; const busy: boolean[] = [];
  const forbidden = () => { throw new Error("Legacy request execution must not be reached."); };
  const submit = evaluate<(content: string, options?: { clearDraft?: boolean }) => Promise<void>>(declared("submitSessionTurn"), {
    activeSession: a, busy: false, v4Session: { id: a.id, activeAttemptId: "current-attempt" }, v4DraftBinding: { current: binding },
    originalWorkspaceProjectsEnabled: () => false,
    setBusy: (value: boolean) => { busy.push(value); }, setError: (value: string) => { errors.push(value); },
    submitV4OriginalText: async (id: string, content: string) => { sent.push({ id, content }); return a; },
    applyActiveSession: () => {}, refreshSessions: async () => [a], setSessions: () => {}, setDraft: (value: string) => { drafts.push(value); },
    fetchV4OriginalSession: forbidden, beginRequestRun: forbidden, sendMessage: forbidden, advanceResearchWorkflow: forbidden,
  });
  return { submit, sent, errors, drafts, busy };
}

test("actual composer rejects stale project, stale attempt, and unbound JSON without any API call", async () => {
  for (const binding of [null, { sessionId: b.id, attemptId: "current-attempt" }, { sessionId: a.id, attemptId: "old-attempt" }]) {
    const editor = composer(binding);
    await editor.submit(' {"answer":"kept"}\n', { clearDraft: true });
    assert.equal(editor.sent.length, 0); assert.equal(editor.drafts.length, 0); assert.equal(editor.busy.length, 0);
    assert.match(editor.errors[0], /different request.*not been submitted/);
  }
});

test("actual composer accepts explicit control commands even when an old JSON binding remains", async () => {
  for (const command of ["1", " 1\n", "Continue", "continue", "pause", "resume", "recover", "stop", " CONTINUE ", "继续", "安全暂停", "停止"]) {
    const editor = composer({ sessionId: b.id, attemptId: "old-attempt" });
    await editor.submit(command);
    assert.deepEqual(editor.sent, [{ id: a.id, content: command }]);
    assert.deepEqual(editor.busy, [true, false]);
  }
});

test("actual composer forwards a correctly bound JSON response verbatim, once", async () => {
  const editor = composer({ sessionId: a.id, attemptId: "current-attempt" });
  const content = '  {"formula":"\\\\alpha"}\r\n';
  await editor.submit(content, { clearDraft: true });
  assert.deepEqual(editor.sent, [{ id: a.id, content }]); assert.deepEqual(editor.drafts, [""]);
});

test("actual original App module installs its guarded transport before any component initialization", () => {
  const calls = source.statements.filter((statement): statement is ts.ExpressionStatement => ts.isExpressionStatement(statement)
    && ts.isCallExpression(statement.expression) && ts.isIdentifier(statement.expression.expression)
    && statement.expression.expression.text === "configureWorkspaceTransport");
  assert.equal(calls.length, 1);
  const actual = calls[0]; assert.ok(actual.getStart(source) < app!.getStart(source));
  const adapter = async () => new Response(); let installed: unknown;
  const compiled = ts.transpileModule(actual.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  new vm.Script(compiled).runInNewContext({ configureWorkspaceTransport: (value: unknown) => { installed = value; }, originalWorkspaceFetch: adapter });
  assert.equal(installed, adapter);
});

test("the original composer sends actual API turns with the selected registry model, not a manual JSON submission", async () => {
  const sent: unknown[] = [];
  const forbidden = () => { throw new Error("A manual or legacy provider path must not be called."); };
  // setError("") clears an old message and is not a failed run.
  const errors: string[] = [];
  const actual = evaluate<(content: string) => Promise<void>>(declared("submitSessionTurn"), {
    activeSession: a, busy: false, originalWorkspaceProjectsEnabled: () => true, v4Tools: null, v4RuntimeBusy: false,
    v4Session: { id: a.id, activeAttemptId: null }, selectedModelId: "configured-registry-model",
    setBusy: () => {}, setError: (value: string) => errors.push(value), getSessionForMutation: async () => a,
    v4WorkspaceAction: async (...args: unknown[]) => { sent.push(args); return a; },
    applyActiveSession: () => {}, refreshSessions: async () => [a], setSessions: () => {},
    submitV4OriginalText: forbidden, beginRequestRun: forbidden, sendMessage: forbidden,
  });
  await actual("arXiv:2512.01836");
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[a.id, "turn", { content: "arXiv:2512.01836", modelId: "configured-registry-model" }]]);
  assert.deepEqual(errors, [""]);
});

test("the original composer routes 1 and Continue to the same saved-checkpoint action without rewriting authored prose", async () => {
  const sent: unknown[] = [], errors: string[] = [];
  const actual = evaluate<(content: string) => Promise<void>>(declared("submitSessionTurn"), {
    activeSession: a, busy: false, originalWorkspaceProjectsEnabled: () => true, v4RuntimeBusy: false,
    selectedModelId: "configured-registry-model", setBusy: () => {}, setError: (value: string) => errors.push(value),
    getSessionForMutation: async () => a, v4WorkspaceAction: async (...args: unknown[]) => { sent.push(args); return a; },
    applyActiveSession: () => {}, refreshSessions: async () => [a], setSessions: () => {},
  });
  const commands = ["1", "Continue", " CONTINUE ", "继续", "Resume", "Recover"];
  for (const text of commands) await actual(text);
  await actual("1. Retain the v4 model comparison.");
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [...commands.map(content => [a.id, "resume", { content, modelId: "configured-registry-model" }]),
    [a.id, "turn", { content: "1. Retain the v4 model comparison.", modelId: "configured-registry-model" }]]);
  assert(errors.every(error => error === ""));
});

test("pause and stop bypass unsaved-author work and model requirements while automatic work is busy", async () => {
  const sent: string[] = [], errors: string[] = [];
  const submit = evaluate<(content: string) => Promise<void>>(declared("submitSessionTurn"), {
    activeSession: a, busy: false, originalWorkspaceProjectsEnabled: () => true, v4Tools: null, v4RuntimeBusy: true,
    selectedModelId: "", setBusy: () => {}, setError: (value: string) => errors.push(value),
    getSessionForMutation: () => { throw new Error("Interrupts must not wait on author persistence."); },
    v4WorkspaceAction: async (_id: string, action: string) => { sent.push(action); return a; },
    applyActiveSession: () => {}, refreshSessions: async () => [a], setSessions: () => {},
  });
  await submit("pause"); await submit("stop"); await submit("安全暂停"); await submit("停止");
  assert.deepEqual(sent, ["pause", "stop", "pause", "stop"]); assert.deepEqual(errors, ["", "", "", ""]);
});

test("the original visible Stop interrupts a v4 request without issuing a terminal stop or legacy request", async () => {
  const sent: unknown[] = [], errors: string[] = [];
  const gate = deferred<Snapshot>();
  const stop = evaluate<() => Promise<void>>(declared("handleStopRequest"), {
    activeSession: a, originalWorkspaceProjectsEnabled: () => true, v4InterruptLock: { current: false },
    v4WorkspaceAction: async (...args: unknown[]) => { sent.push(args); return gate.promise; },
    applyActiveSession: () => {}, refreshSessions: async () => [a], setSessions: () => {}, setError: (value: string) => errors.push(value),
    stopActiveRequest: () => { throw new Error("The original UI must not enter a retired request endpoint."); },
  });
  const pending = stop(); await stop();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[a.id, "pause"]]);
  gate.resolve(a); await pending;
  assert.deepEqual(errors, ["Request stopped."]);
});

test("v4 time extension uses the bound current attempt and never changes the local countdown optimistically", async () => {
  const sent: unknown[] = [], busy: boolean[] = [];
  const extend = evaluate<(seconds: number) => Promise<void>>(declared("handleExtendRequest"), {
    activeSession: a, originalWorkspaceProjectsEnabled: () => true,
    v4RequestTiming: { attemptId: "exact-attempt", expired: false }, v4ExtensionLock: { current: false },
    setV4ExtensionBusy: (value: boolean) => busy.push(value), setError: () => {},
    extendV4WorkspaceRequest: async (...args: unknown[]) => { sent.push(args); return a; }, applyActiveSession: () => {},
    setRequestTimeoutSeconds: () => { throw new Error("No invented local deadline extension."); },
  });
  await extend(1800);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[a.id, "exact-attempt", 1800]]);
  assert.deepEqual(busy, [true, false]);
});

test("the original main composer has no added manual API or permanent task-control buttons", () => {
  const text = source.getFullText();
  assert.doesNotMatch(text, /Manual API tools|API transport receipts/);
  assert.doesNotMatch(text, /External Data Acquisition|handleSetExternalDataAcquisition|updateSessionExternalDataAcquisition/);
  assert.match(text, /aria-label="Auto Research mode"/);
  assert.doesNotMatch(text, /<button[^>]*[\s\S]{0,250}submitSessionTurn\("stop"\)/);
  assert.match(text, /v4Session && v4Tools === "evidence" && <V4OriginalTools[^\n]*mode="evidence"/);
  assert.doesNotMatch(text, /<V4OriginalTools[^\n]*mode="execution"/);
  assert.doesNotMatch(text, /Separate Execution Approval|<h2>Program Execution<\/h2>|<summary>Execution settings<\/summary>|V4ExecutionSettings/);
  assert.match(text, /className="request-timer"/);
  assert.match(text, /\+30m/); assert.match(text, /\+1h/);
});

test("the original time-extension handler targets the exact program run without creating an API attempt", async () => {
  const sent: unknown[] = [], busy: boolean[] = [];
  const extend = evaluate<(seconds: number) => Promise<void>>(declared("handleExtendRequest"), {
    activeSession: a, originalWorkspaceProjectsEnabled: () => true,
    v4RequestTiming: { kind: "program_execution", attemptId: "run-1", expired: false }, v4ExtensionLock: { current: false },
    setV4ExtensionBusy: (value: boolean) => busy.push(value), setError: () => {},
    extendV4WorkspaceExecution: async (...args: unknown[]) => { sent.push(args); return a; }, applyActiveSession: () => {},
    extendV4WorkspaceRequest: () => { throw new Error("Program extra time is not an API request."); },
    setRequestTimeoutSeconds: () => { throw new Error("No invented local deadline extension."); },
  });
  await extend(1800);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [[a.id, "run-1", 1800]]);
  assert.deepEqual(busy, [true, false]);
});
