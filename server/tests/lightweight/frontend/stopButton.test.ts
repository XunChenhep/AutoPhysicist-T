// M6 review, second pass (feature list FP-R03, FP-R09; charter 9.3 "cancel what can be cancelled" and section 10
// "visible extension and cancel"): the original Stop button beside the request timer keeps its meaning, stop the
// current request (the original runtime's Stop cancelled the request in flight). On a lightweight task it sends
// cancel (POST /tasks/:id/cancel, M5: the call in flight is aborted and Auto is turned off; the run waits for the
// user, user_stopped, and can be resumed; resume checks the aborted call and never sends it again by itself). A typed
// pause is unchanged: the call goes on and its answer is saved, not committed. The page's own handleStopRequest (read
// from src/App.tsx and evaluated) runs through src/v4OriginalApi.ts against the real lightweight service (the M5 HTTP
// harness on 127.0.0.1; the model is the harness's scripted fetch, held open). Nothing leaves the process.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import { lightweightStopNotice } from "../../../../src/lightweight/display.js";
import { isLightweightSession, lightweightComposerPlaceholder, type LightweightSession } from "../../../../src/lightweight/projection.js";
import { fetchV4OriginalSession, originalWorkspaceFetch, originalWorkspaceProjectsEnabled, v4WorkspaceAction } from "../../../../src/v4OriginalApi.js";
import { deferred } from "../helpers/scriptedProvider.js";
import { LW, ScriptedFetch, startHarness, type Harness } from "../helpers/lightweightHttp.js";

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/** The page's transport: lightweight routes to the harness (writes recorded), the configuration and the legacy lists from stubs. */
function install(t: TestContext, h: Harness): string[] {
  const real = globalThis.fetch;
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (/^https?:/.test(url)) return real(url, init); // the harness's own calls
    const method = init.method ?? "GET";
    if (url.startsWith(`${LW}/`)) {
      if (method !== "GET") writes.push(`${method} ${url.slice(LW.length).replace(/lw-[0-9a-f-]{36}/, ":id")}`);
      return real(`${h.base}${url}`, init);
    }
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: true });
    if (url === "/api/v4/sessions") return json({ sessions: [], issues: [] });
    if (url === "/api/v4/workspace/metadata") return json({ schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
    if (url === "/api/v4/workspace/projects" && method === "GET") return json({ drafts: [] });
    throw new Error(`Unexpected transport in the Stop button test: ${method} ${url}`);
  });
  return writes;
}

/** A function of the original page's App component (src/App.tsx), evaluated with the given globals. */
function appFunction<T>(name: string, globals: Record<string, unknown>): T {
  const filename = path.resolve(import.meta.dirname, "../../../../src/App.tsx");
  const source = ts.createSourceFile(filename, fs.readFileSync(filename, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const app = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "App");
  const declared = app?.body?.statements.find((item): item is ts.FunctionDeclaration => ts.isFunctionDeclaration(item) && item.name?.text === name);
  assert.ok(declared, `App function ${name}`);
  const exported: { entry?: T } = {};
  const compiled = ts.transpileModule(`exports.entry = (${declared.getText(source)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  new vm.Script(compiled, { filename }).runInNewContext({ exports: exported, ...globals });
  return exported.entry as T;
}

/** The page's Stop button handler for the given open project, with the real dispatch (v4WorkspaceAction). */
function stopButton(activeSession: unknown, notices: string[], action: typeof v4WorkspaceAction = v4WorkspaceAction): () => Promise<void> {
  return appFunction("handleStopRequest", {
    activeSession, originalWorkspaceProjectsEnabled, v4InterruptLock: { current: false }, v4WorkspaceAction: action,
    applyActiveSession: () => undefined, refreshSessions: async () => [], setSessions: () => undefined, setError: (text: string) => notices.push(text),
    isLightweightSession, lightweightStopNotice,
  });
}

/** A harness whose model calls wait on `hold` (the call stays in flight); every call's AbortSignal is kept. */
async function heldHarness(t: TestContext) {
  const hold = deferred<void>();
  t.after(() => hold.resolve()); // registered before the harness: a failed assertion never leaves a call waiting at teardown
  const scripted = new ScriptedFetch();
  const inner = scripted.fetch;
  const signals: AbortSignal[] = [];
  Object.defineProperty(scripted, "fetch", { value: (async (url: string, init?: RequestInit) => { if (init?.signal) signals.push(init.signal); return inner(url, init); }) as typeof fetch });
  scripted.script = (_text, number) => ({ content: `# Reference Intake\n\nSynthetic delivery ${number}.\n`, wait: hold.promise });
  const h = await startHarness(t, { scripted });
  const writes = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  return { h, hold, scripted, signals, writes };
}
async function callInFlight(scripted: ScriptedFetch, count: number): Promise<void> {
  for (let wait = 0; scripted.count < count && wait < 1000; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(scripted.count, count, "a model call is in flight");
}
const viewOf = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
/** The original page's placeholder while a request runs (App.tsx getSkeletonComposerPlaceholder, v4 busy branch). */
const ORIGINAL_RUNNING_PLACEHOLDER = "AutoPhysicist is running the current stage. Wait for its result, or use Stop to interrupt the current request.";

test("FP-R03/FP-R09: the Stop button beside the request timer cancels the lightweight call in flight (POST cancel): the call is aborted, Auto is off, the run waits; the held answer is never committed and resume checks the call before any resend", async t => {
  const { h, hold, scripted, signals, writes } = await heldHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.ok((await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true })).status < 300, "Auto on");
  await callInFlight(scripted, 1);
  const shown = await fetchV4OriginalSession(taskId) as LightweightSession;
  assert.equal(shown.lwProjection.openCall?.timer?.running, true, "the request timer runs (the Stop button is shown)");
  assert.equal(shown.lwProjection.runConfig.autoInThisProcess, true);
  // M6 recheck, second fix: the placeholder shown beside the Stop button says what the button does (interrupt the
  // request, as on the original page), not "pause" (a lightweight pause keeps the call going and saves its answer).
  const appSource = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../src/App.tsx"), "utf8");
  assert.ok(appSource.includes(JSON.stringify(ORIGINAL_RUNNING_PLACEHOLDER)), "the original page's running placeholder");
  assert.equal(lightweightComposerPlaceholder(shown), ORIGINAL_RUNNING_PLACEHOLDER);
  assert.doesNotMatch(lightweightComposerPlaceholder(shown), /pause/i);

  const notices: string[] = [];
  writes.length = 0;
  await stopButton(shown, notices)();
  assert.deepEqual(writes, ["POST /tasks/:id/cancel"], "the Stop button sends cancel, and nothing else");
  await h.service.idle(taskId);
  assert.equal(signals[0]?.aborted, true, "the call in flight was aborted");
  const stopped = await viewOf(h, taskId);
  assert.deepEqual(stopped.engine.machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal(stopped.runConfig.autoInThisProcess, false, "Auto is off in this process");
  assert.equal(stopped.runConfig.auto, false, "and saved off");
  assert.deepEqual(stopped.engine.position.delivered, []);
  assert.deepEqual(notices, ["Request stopped: any call in flight was aborted and Auto is off. The run waits for you; type resume, then Send, to continue. A call the provider may have received is checked first and is never sent again without your choice."]);

  // The held answer arrives late (the provider would have answered): nothing is committed.
  hold.resolve();
  await h.service.idle(taskId);
  assert.deepEqual((await viewOf(h, taskId)).engine.position.delivered, [], "the aborted call's answer is not committed");
  // Resume (typed): the aborted call's outcome is unknown, so the run checks it and waits in a technical pause; nothing is sent again.
  await v4WorkspaceAction(taskId, "turn", { content: "resume" });
  await h.service.idle(taskId);
  const resumed = await viewOf(h, taskId);
  assert.equal(resumed.engine.machine.kind, "technical_pause", JSON.stringify(resumed.engine.machine));
  assert.equal(resumed.engine.machine.cause, "call_outcome_unknown");
  assert.equal(scripted.count, 1, "the stopped call was not sent again");
});

test("a typed pause is unchanged (not the Stop button): the call in flight goes on, its answer is saved and not committed; resume commits it without a resend", async t => {
  const { h, hold, scripted, signals, writes } = await heldHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.ok((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status < 300);
  await callInFlight(scripted, 1);
  await fetchV4OriginalSession(taskId);
  writes.length = 0;
  await v4WorkspaceAction(taskId, "pause"); // the composer's typed pause (submitSessionTurn)
  assert.deepEqual(writes, ["POST /tasks/:id/pause"]);
  await new Promise(resolve => setTimeout(resolve, 200)); // longer than the harness's stop grace (50 ms)
  assert.equal(signals[0]?.aborted, false, "a pause does not interrupt the call");
  hold.resolve();
  await h.service.idle(taskId);
  const paused = await viewOf(h, taskId);
  assert.deepEqual(paused.engine.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.deepEqual(paused.engine.position.delivered, [], "saved, not committed");
  await v4WorkspaceAction(taskId, "turn", { content: "resume" });
  await h.service.idle(taskId);
  assert.deepEqual((await viewOf(h, taskId)).engine.position.delivered, ["reference_intake"], "resume commits the saved answer");
  assert.equal(scripted.count, 1, "without a resend");
});

test("the Stop button keeps the original Stop meaning (pause) on a task that is not a lightweight task", async () => {
  const sent: unknown[][] = [];
  const legacy = { id: "v4-00000000-0000-4000-8000-0000000000aa", documents: [], workflow: {}, v4Workspace: { busy: true } };
  const notices: string[] = [];
  await stopButton(legacy, notices, (async (...args: unknown[]) => { sent.push(args); return legacy; }) as unknown as typeof v4WorkspaceAction)();
  assert.deepEqual(sent, [[legacy.id, "pause"]]);
  assert.deepEqual(notices, ["Request stopped."]);
});
