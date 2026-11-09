// M6 review, batch 5 (UI-22, FP-G02; charter section 9.3: a manual answer is imported only for the same call). The
// composer's text is bound to the call that waited for a manual answer when the text was last edited (the page's
// own textarea onChange, read from src/App.tsx and evaluated), and src/v4OriginalApi.ts sends that call's id. Text
// written for call A is never sent as the answer of a call B that began waiting later (another tab answered A, or
// an import whose answer this page lost went through): nothing is sent and the text stays in the composer. When
// the page's view is stale, the bound id goes out and the backend, which imports only a call that still waits,
// refuses it. M6 review, second pass: the page has one composer for every project (a project switch keeps its
// text), so the binding records the project too and every edit replaces it: text replaced while another project
// was open, lightweight or legacy, is never sent as this task's manual answer. The lightweight routes are the real
// service (the M5 HTTP harness on 127.0.0.1; no model is chosen, so the calls wait on the manual channel); the
// legacy endpoints are stubs. Nothing leaves the process.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import type { LightweightSession } from "../../../../src/lightweight/projection.js";
import * as lightweightUi from "../../../../src/lightweight/uiState.js";
import { fetchV4OriginalSession, originalWorkspaceFetch, originalWorkspaceLightweightEnabled, v4WorkspaceAction } from "../../../../src/v4OriginalApi.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/** The page's transport: lightweight routes to the harness (writes recorded), the configuration and the legacy lists from stubs. */
function install(t: TestContext, h: Harness): Array<{ url: string; body: Record<string, unknown> }> {
  const real = globalThis.fetch;
  const writes: Array<{ url: string; body: Record<string, unknown> }> = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (/^https?:/.test(url)) return real(url, init); // the harness's own calls
    const method = init.method ?? "GET";
    if (url.startsWith(`${LW}/`)) {
      if (method !== "GET") writes.push({ url: url.replace(/lw-[0-9a-f-]{36}/, ":id"), body: typeof init.body === "string" ? JSON.parse(init.body) : {} });
      return real(`${h.base}${url}`, init);
    }
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: true });
    if (url === "/api/v4/sessions") return json({ sessions: [], issues: [] });
    if (url === "/api/v4/workspace/metadata") return json({ schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
    if (url === "/api/v4/workspace/projects" && method === "GET") return json({ drafts: [] });
    throw new Error(`Unexpected transport in the manual answer test: ${method} ${url}`);
  });
  return writes;
}

/**
 * The composer textarea's onChange of the original page (src/App.tsx), evaluated with the lightweight helpers:
 * lightweightSession is the open lightweight task (null: a legacy task or no project is open); flagOn stands for
 * originalWorkspaceLightweightEnabled() (the data layer's own by default).
 */
function composerOnChange(): (lightweightSession: LightweightSession | null, text: string, flagOn?: boolean) => void {
  const filename = path.resolve(import.meta.dirname, "../../../../src/App.tsx");
  const source = ts.createSourceFile(filename, fs.readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === "textarea") {
      const handler = node.attributes.properties.filter(ts.isJsxAttribute).find(item => item.name.getText(source) === "onChange")?.initializer;
      if (handler && ts.isJsxExpression(handler) && handler.expression && /setDraft\(event\.target\.value\)/.test(handler.expression.getText(source))) found.push(handler.expression.getText(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.equal(found.length, 1, "exactly one textarea whose onChange sets the draft (the composer)");
  return (lightweightSession, text, flagOn = originalWorkspaceLightweightEnabled()) => {
    const exported: { entry?: (event: unknown) => void } = {};
    const compiled = ts.transpileModule(`exports.entry = (${found[0]});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    new vm.Script(compiled, { filename }).runInNewContext({ exports: exported, ...lightweightUi, lightweightSession, v4Session: null, v4DraftBinding: { current: null },
      setDraft: () => undefined, originalWorkspaceLightweightEnabled: () => flagOn });
    exported.entry!({ target: { value: text } });
  };
}

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
const answerOf = (h: Harness, taskId: string, callId: string) => fs.promises.readFile(path.join(taskRoot(h, taskId), "calls", callId, "answer.txt"), "utf8").catch(() => null);
const viewOf = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
const messages = (writes: Array<{ url: string; body: Record<string, unknown> }>) => writes.filter(item => item.url.endsWith("/messages")).map(item => item.body);

/** A task with Auto on and no model: Auto prepares call A (Reference Intake), which waits for a manual answer. */
async function waitingTask(h: Harness): Promise<{ taskId: string; shown: LightweightSession; callA: string }> {
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  assert.ok((await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true })).status < 300);
  await h.service.idle(taskId);
  const shown = await fetchV4OriginalSession(taskId) as LightweightSession;
  const callA = shown.lwProjection.manualWait?.callId;
  assert.ok(callA, "the page shows call A waiting for a manual answer");
  return { taskId, shown, callA };
}
/** Another tab (or an import whose answer this page lost) answers call A; Auto then prepares call B, which waits. */
async function answeredElsewhere(h: Harness, taskId: string, callA: string): Promise<string> {
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/manual-response`, { callId: callA, text: "# Reference Intake\n\nImported by another tab.\n" })).status, 202);
  await h.service.idle(taskId);
  const callB = (await viewOf(h, taskId)).manualWait?.callId as string;
  assert.ok(callB && callB !== callA, "call B waits for its manual answer");
  return callB;
}

test("the composer's onChange binds the text to the project open and the call shown waiting (App.tsx); every edit replaces the one binding; flag off it records nothing", async t => {
  const h = await startHarness(t);
  install(t, h);
  const edit = composerOnChange();
  // Flag off (the flag-off page): the onChange records nothing.
  edit(null, "Flag-off text.", false);
  assert.equal(lightweightUi.lightweightDraftBinding(), null, "nothing recorded with the flag off");
  await originalWorkspaceFetch("/api/bootstrap");
  assert.equal(originalWorkspaceLightweightEnabled(), true);
  const { taskId, shown, callA } = await waitingTask(h);
  edit(shown, "# Reference Intake\n\nDraft.");
  assert.deepEqual(lightweightUi.lightweightDraftBinding(), { sessionId: taskId, waitingCallId: callA });
  const other = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const idle = await fetchV4OriginalSession(other) as LightweightSession;
  assert.equal(idle.lwProjection.manualWait, null);
  edit(idle, "Draft written with no call waiting.");
  assert.deepEqual(lightweightUi.lightweightDraftBinding(), { sessionId: other, waitingCallId: null }, "one binding, replaced by the edit in the other task");
  // An edit while a legacy task (or no project) is open binds the text to no lightweight task.
  edit(null, "Text typed on a legacy task.");
  assert.deepEqual(lightweightUi.lightweightDraftBinding(), { sessionId: null, waitingCallId: null });
});

test("text written for call A is not sent when call B waits at Send (another tab answered A): nothing is imported for B; re-entered, it answers B", async t => {
  const h = await startHarness(t);
  const writes = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  const { taskId, shown, callA } = await waitingTask(h);
  const textForA = "# Reference Intake\n\nComplete answer written for call A.\n";
  const edit = composerOnChange();
  edit(shown, textForA);
  const callB = await answeredElsewhere(h, taskId, callA);
  const polled = await fetchV4OriginalSession(taskId) as LightweightSession; // the page's poll adopts the new view
  assert.equal(polled.lwProjection.manualWait?.callId, callB);
  writes.length = 0;
  await assert.rejects(v4WorkspaceAction(taskId, "turn", { content: textForA }),
    (error: Error) => error.message === `This text was written while call ${callA} waited for its manual answer; call ${callB} waits now. It was not sent, so it is not imported as another call's answer. To answer call ${callB}, edit or paste the answer again, then Send.`);
  assert.deepEqual(writes, [], "nothing was sent");
  await h.service.idle(taskId);
  assert.equal(await answerOf(h, taskId, callB), null, "call B has no answer");
  assert.deepEqual((await viewOf(h, taskId)).engine.position.delivered, ["reference_intake"], "only A's stage (answered by the other tab) is delivered");
  // The user re-enters the text while B is shown: it is B's answer now, sent with B's id and the declared author kind.
  const textForB = "# Source Resolution / Source Digest\n\nAnswer written for call B.\n";
  edit(polled, textForB);
  await v4WorkspaceAction(taskId, "turn", { content: textForB });
  assert.deepEqual(messages(writes), [{ content: textForB, callId: callB, declaredAuthorKind: "manual" }]);
  await h.service.idle(taskId);
  assert.equal(await answerOf(h, taskId, callB), textForB);
  assert.equal((await viewOf(h, taskId)).engine.position.delivered.length, 2);
  assert.equal(h.fetch.count, 0, "no model call");
});

test("text written before any call waited is not imported as the answer of the call that waits at Send; a stale page view sends the bound id, which the backend refuses", async t => {
  const h = await startHarness(t);
  const writes = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  const edit = composerOnChange();
  // Written while nothing waited (Auto off, not started); then Auto prepares call A.
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const before = await fetchV4OriginalSession(taskId) as LightweightSession;
  assert.equal(before.lwProjection.manualWait, null);
  edit(before, "Notes typed before any call waited.");
  assert.ok((await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true })).status < 300);
  await h.service.idle(taskId);
  const shown = await fetchV4OriginalSession(taskId) as LightweightSession;
  const callA = shown.lwProjection.manualWait!.callId;
  writes.length = 0;
  await assert.rejects(v4WorkspaceAction(taskId, "turn", { content: "Notes typed before any call waited." }),
    (error: Error) => error.message === `This text was written before call ${callA} began waiting for its manual answer. It was not sent. To import it as that call's answer, edit or paste it again, then Send.`);
  assert.deepEqual(writes, []);
  assert.equal(await answerOf(h, taskId, callA), null);
  // Bound to A while the page shows A; another tab answers A and B waits, but this page has not polled yet: the
  // bound id (A) is sent, and the backend refuses it (A no longer waits); B gets no answer.
  const textForA = "# Reference Intake\n\nAnswer written for call A.\n";
  edit(shown, textForA);
  const callB = await answeredElsewhere(h, taskId, callA);
  writes.length = 0;
  await assert.rejects(v4WorkspaceAction(taskId, "turn", { content: textForA }));
  assert.deepEqual(messages(writes), [{ content: textForA, callId: callA, declaredAuthorKind: "manual" }], "the bound call's id, not the one waiting now");
  await h.service.idle(taskId);
  assert.equal(await answerOf(h, taskId, callB), null, "call B has no answer");
  assert.notEqual(await answerOf(h, taskId, callA), textForA, "call A keeps the answer the other tab imported");
  // After the error the page reads the task again (App.tsx submitSessionTurn's catch); sent again, the text is
  // refused on the page: B waits now, not A.
  await fetchV4OriginalSession(taskId);
  writes.length = 0;
  await assert.rejects(v4WorkspaceAction(taskId, "turn", { content: textForA }), (error: Error) => error.message.includes(`call ${callB} waits now`));
  assert.deepEqual(writes, []);
  // A command is still a command, whatever the binding.
  await v4WorkspaceAction(taskId, "turn", { content: "pause" });
  assert.deepEqual(messages(writes), [{ content: "pause" }]);
});

test("M6 review, second pass: text replaced while another project was open is not sent as this task's manual answer (one composer for every project); re-entered here, it answers this task's call", async t => {
  const h = await startHarness(t);
  const writes = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  const edit = composerOnChange();
  // Two tasks, each with a call waiting for its manual answer: Y and X.
  const y = await waitingTask(h);
  const x = await waitingTask(h);
  // In Y a note is typed. The user switches to X (the composer keeps its text), replaces it with X's answer, and
  // switches back to Y, where the composer still shows X's answer; Send.
  edit(y.shown, "Note typed in Y.");
  const answerForX = "# Reference Intake\n\nComplete answer written for the call of task X.\n";
  edit(x.shown, answerForX);
  const backInY = await fetchV4OriginalSession(y.taskId) as LightweightSession;
  assert.equal(backInY.lwProjection.manualWait?.callId, y.callA, "Y's call still waits");
  writes.length = 0;
  await assert.rejects(v4WorkspaceAction(y.taskId, "turn", { content: answerForX }),
    (error: Error) => error.message === `This text was last edited while another project was open, not while call ${y.callA} of this task waited for its manual answer. It was not sent, so it is not imported as that call's answer. To answer call ${y.callA}, edit or paste the answer again, then Send.`);
  assert.deepEqual(writes, [], "nothing was sent");
  await h.service.idle(y.taskId);
  assert.equal(await answerOf(h, y.taskId, y.callA), null, "Y's call has no answer");
  assert.deepEqual((await viewOf(h, y.taskId)).engine.position.delivered, [], "nothing delivered in Y");
  assert.equal((await viewOf(h, x.taskId)).manualWait?.callId, x.callA, "X's call still waits");
  // The same through a legacy task: typed in Y, replaced while a legacy task was open, sent in Y: refused.
  edit(y.shown, "Note typed in Y again.");
  edit(null, answerForX);
  await assert.rejects(v4WorkspaceAction(y.taskId, "turn", { content: answerForX }), (error: Error) => error.message.startsWith("This text was last edited while another project was open"));
  assert.deepEqual(writes, []);
  // Edited in Y while its call waits, the text is that call's answer: sent with its id and imported for Y only.
  const answerForY = "# Reference Intake\n\nAnswer written in Y for its call.\n";
  edit(backInY, answerForY);
  await v4WorkspaceAction(y.taskId, "turn", { content: answerForY });
  assert.deepEqual(messages(writes), [{ content: answerForY, callId: y.callA, declaredAuthorKind: "manual" }]);
  await h.service.idle(y.taskId);
  assert.equal(await answerOf(h, y.taskId, y.callA), answerForY);
  assert.equal(await answerOf(h, x.taskId, x.callA), null, "X's call still has no answer");
  // Free text sent to a task with no call waiting, after an edit elsewhere, is not a manual answer: it goes to the
  // chat endpoint without a call id (the backend answers it with the UI-19 hint).
  const idle = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  await fetchV4OriginalSession(idle);
  edit(x.shown, "Question typed in X.");
  writes.length = 0;
  await v4WorkspaceAction(idle, "turn", { content: "Question typed in X." }).catch(() => undefined);
  assert.deepEqual(messages(writes), [{ content: "Question typed in X." }]);
  assert.equal(h.fetch.count, 0, "no model call");
});
