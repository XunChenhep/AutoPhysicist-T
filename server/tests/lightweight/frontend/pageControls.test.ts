// M6 review, batch 5: three page controls of the flag-on page, through src/v4OriginalApi.ts against the real
// lightweight service (the M5 HTTP harness on 127.0.0.1; the model is the harness's scripted fetch) with the legacy
// endpoints answered by stubs. Nothing leaves the process.
// - Auto On (FP-R02): the button's v4WorkspaceAction("auto", {enabled: true}) is the lightweight Auto On (POST
//   auto-research/resume, M5): a run the user paused or stopped resumes, as the original Auto On carried on from a
//   pause; the button's "Running" is then true. Auto Off stays POST auto {enabled: false}.
// - /search (FP-S05, UI-19 place): the recorded user operation's summary ("Recorded, not executed: …" before M7) is
//   shown below the composer, where the UI-19 hint is (the page's own component, rendered with react-dom/server);
//   editing the text clears it.
// - An arXiv reference typed in the chat (FP-S02, M7): sent as the user's acquire request, as the note beside Upload
//   Source says; text that only mentions an identifier stays a chat turn. M7 review: every form the page recognises
//   (www.arxiv.org included) is one the backend's acquire reads, fetched through the real source tools over injected
//   bytes; while a call waits for a manual answer such a message is still the acquire request, not that call's answer.
// - ChairAI on a read-only legacy task (FP-M01; feature list section 5 item 5): the page's choice is kept for the
//   task's reads, so the next poll does not put the task's saved model back (the page's own applyActiveSession,
//   read from src/App.tsx and evaluated, is what syncs the ChairAI list).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import vm from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import { arxivChatReference } from "../../../../src/lightweight/client.js";
import { LightweightComposerHint } from "../../../../src/lightweight/LightweightPanels.js";
import type { LightweightSession } from "../../../../src/lightweight/projection.js";
import { noteLightweightDraftEdit } from "../../../../src/lightweight/uiState.js";
import type { ResearchSession } from "../../../../src/types.js";
import { fetchV4OriginalSession, originalWorkspaceFetch, v4WorkspaceAction } from "../../../../src/v4OriginalApi.js";
import { workspaceRuntime } from "../../../../src/v4OriginalProjection.js";
import { checkToolEntries, TOOL_NAMES } from "../../../src/lightweight/toolRequests.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";
import { fakePdfExtractor, sourceArchive, toolsFixture } from "../helpers/sourceFixtures.js";

(globalThis as { React?: unknown }).React = React; // tsx runs the page's .tsx files with the classic JSX transform

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const DRAFT_A = "v4-00000000-0000-4000-8000-0000000000d1";
const DRAFT_C = "v4-00000000-0000-4000-8000-0000000000d3";
const savedModels: Record<string, string> = { [DRAFT_A]: "model-a", [DRAFT_C]: "model-c" };

interface Wire { method: string; url: string; body: unknown }
function install(t: TestContext, h: Harness): Wire[] {
  const real = globalThis.fetch;
  const wire: Wire[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (/^https?:/.test(url)) return real(url, init); // the harness's own calls
    const method = init.method ?? "GET";
    wire.push({ method, url: url.replace(/lw-[0-9a-f-]{36}/, ":id"), body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    if (url.startsWith(`${LW}/`)) return real(`${h.base}${url}`, init);
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: true });
    if (url === "/api/v4/sessions") return json({ sessions: [], issues: [] });
    if (url === "/api/v4/workspace/metadata") return json({ schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
    if (url === "/api/v4/workspace/projects" && method === "GET") return json({ drafts: [] });
    const draft = /^\/api\/v4\/workspace\/projects\/(v4-[0-9a-f-]{36})$/.exec(url);
    // A legacy draft with its saved ChairAI (the legacy runtime persists selectedModelId).
    if (draft && method === "GET" && savedModels[draft[1]]) return json({ session: null, draft: { id: draft[1], revision: 1, createdAt: 0, updatedAt: 0, title: "Legacy draft",
      authors: [], archived: false, sourceFiles: [], messages: [] }, runtime: { busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: true,
      selectedModelId: savedModels[draft[1]], error: null, automatic: null } });
    throw new Error(`Unexpected transport in the page controls test: ${method} ${url}`);
  });
  return wire;
}
const lwWire = (wire: Wire[]) => wire.filter(item => item.url.startsWith(`${LW}/`) && item.method !== "GET").map(item => `${item.method} ${item.url.slice(LW.length)}`);
const viewOf = async (h: Harness, taskId: string) => (await h.call("GET", `${LW}/tasks/${taskId}`)).body;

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

test("M187: only explicit Auto On releases an old boundary and resumes; reads preserve it and Auto Off stays POST auto", async t => {
  const h = await startHarness(t);
  const wire = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  for (const control of ["pause", "stop"] as const) {
    const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
    await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" });
    await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 2 });
    await v4WorkspaceAction(taskId, control); // the page's Stop button sends pause; typed stop sends stop
    assert.equal((await viewOf(h, taskId)).engine.machine.reason, control === "pause" ? "user_paused" : "user_stopped");
    wire.length = 0;
    await fetchV4OriginalSession(taskId);
    assert.deepEqual(lwWire(wire), [], "reading the task never changes its saved boundary");
    assert.equal((await viewOf(h, taskId)).runConfig.stopAfterStageId, "source_resolution_digest");
    const calls = h.fetch.count;
    const answer = await v4WorkspaceAction(taskId, "auto", { enabled: true, modelId: "route-model" });
    assert.deepEqual(lwWire(wire), ["POST /tasks/:id/auto-research/resume"], control);
    assert.deepEqual(wire.find(item => item.method === "POST")!.body, { modelId: "route-model", clearBoundary: true });
    assert.equal(answer.autoResearchEnabled, true, `${control}: the Auto button shows Running`);
    await h.service.idle(taskId);
    const view = await viewOf(h, taskId);
    assert.deepEqual([view.engine.machine.cause, view.engine.position.delivered, view.runConfig.modelId, view.runConfig.autoInThisProcess, view.runConfig.stopAfterStageId],
      ["hard_budget", ["reference_intake", "source_resolution_digest"], "route-model", true, null], `${control}: resumed, crossed the old boundary and stopped at the test budget`);
    assert.ok(h.fetch.count > calls, `${control}: the model was called after Auto On`);
    wire.length = 0;
    const off = await v4WorkspaceAction(taskId, "auto", { enabled: false, modelId: "route-model" });
    assert.deepEqual(lwWire(wire)[0], "POST /tasks/:id/auto");
    assert.deepEqual(wire.find(item => item.method === "POST")!.body, { enabled: false });
    assert.equal(off.autoResearchEnabled, false);
  }
  // Between stages Auto On is Auto on as before (nothing to resume): it schedules the next stage.
  const fresh = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${fresh}/boundary`, { stopAfterStageId: "reference_intake" });
  await h.call("PUT", `${LW}/tasks/${fresh}/run-config`, { requestLimit: 1 });
  await v4WorkspaceAction(fresh, "auto", { enabled: true, modelId: "route-model" });
  await h.service.idle(fresh);
  assert.deepEqual((await viewOf(h, fresh)).engine.position.delivered, ["reference_intake"]);
  assert.equal((await h.call("GET", `${LW}/tasks/${fresh}/events`)).body.events.filter((event: { control?: string }) => event.control === "resume").length, 0, "no resume was recorded");
});

test("/search on a lightweight task: the recorded operation's summary is shown below the composer (UI-19 place) and editing clears it", async t => {
  const h = await startHarness(t);
  install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const hint = () => renderToStaticMarkup(React.createElement(LightweightComposerHint, { sessionId: taskId }));
  assert.equal(hint(), '<div aria-live="polite" style="display:contents" data-lw-hint-live=""></div>');
  const answer = await v4WorkspaceAction(taskId, "turn", { content: "/search arxiv QCD critical point" }) as LightweightSession;
  const recorded = (await viewOf(h, taskId)).userTools;
  assert.deepEqual(recorded.map((item: { tool: string; status: string }) => [item.tool, item.status]), [["search", "not_executed"]]);
  const expected = `Search request: ${recorded[0].summary} It is listed under Raw records & diagnostics › Tool operations.`;
  assert.match(recorded[0].summary, /^Recorded, not executed: /);
  assert.equal(answer.lwProjection.notice, expected);
  assert.equal(hint(), `<div aria-live="polite" style="display:contents" data-lw-hint-live=""><p class="note-text" role="note" data-lw-hint="">${expected.replace(/&/g, "&amp;")}</p></div>`);
  noteLightweightDraftEdit(taskId, null); // the composer's onChange (App.tsx)
  assert.equal(hint(), '<div aria-live="polite" style="display:contents" data-lw-hint-live=""></div>');
  // A write without a notice shows nothing (a later read does not bring the notice back either).
  await v4WorkspaceAction(taskId, "pause");
  assert.equal(hint(), '<div aria-live="polite" style="display:contents" data-lw-hint-live=""></div>');
  assert.equal((await fetchV4OriginalSession(taskId) as LightweightSession).lwProjection.notice, undefined);
  assert.equal(h.fetch.count, 0);
});

test("FP-S02 (M7): an arXiv reference typed in the chat of a lightweight task is the user's acquire request, as the note beside Upload Source says; other text is not", async t => {
  const h = await startHarness(t);
  const wire = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  for (const [typed, url] of [["2512.01836", "2512.01836"], [" arXiv:2512.01836v2 ", "2512.01836v2"], ["arXiv: hep-th/9901001", "hep-th/9901001"],
    ["https://arxiv.org/abs/2512.01836v1", "https://arxiv.org/abs/2512.01836v1"], ["(arxiv.org/pdf/2512.01836).", "arxiv.org/pdf/2512.01836"]] as const) {
    wire.length = 0;
    const answer = await v4WorkspaceAction(taskId, "turn", { content: typed }) as LightweightSession;
    assert.deepEqual(wire.filter(item => item.method === "POST").map(item => [item.url.replace(LW, ""), item.body]), [["/tasks/:id/tools", { tool: "acquire", params: { url } }]], typed);
    assert.match(answer.lwProjection.notice!, /^Acquire request: Recorded, not executed: .* It is listed under Raw records & diagnostics › Tool operations\.$/, "the harness has no executor; the page shows what the backend recorded");
  }
  assert.deepEqual((await viewOf(h, taskId)).userTools.map((item: { tool: string; origin: string }) => [item.tool, item.origin]),
    Array.from({ length: 5 }, () => ["acquire", "user"]));
  // Text that only mentions an identifier, a search and a command keep their own routes.
  for (const [typed, route] of [["2512.01836 is the paper I mean", "/tasks/:id/messages"], ["/search arxiv 2512.01836", "/tasks/:id/tools"], ["continue", "/tasks/:id/messages"]] as const) {
    wire.length = 0;
    await v4WorkspaceAction(taskId, "turn", { content: typed }).catch(() => undefined);
    const post = wire.find(item => item.method === "POST")!;
    assert.equal(post.url.replace(LW, ""), route, typed);
    if (route === "/tasks/:id/tools") assert.deepEqual(post.body, { tool: "search", params: { provider: "arxiv", query: "2512.01836" } });
    await h.service.idle(taskId);
  }
});

test("FP-S02 (M7 review): every arXiv reference the page recognises in the chat is one the backend's acquire reads, www.arxiv.org included (read as arxiv.org, the reading noted); a malformed identifier in an address is left to the backend, which refuses it", () => {
  const forms: (readonly [typed: string, id: string])[] = [
    ["2512.01836", "2512.01836"], [" arXiv:2512.01836v2 ", "2512.01836v2"], ["hep-th/9901001", "hep-th/9901001"], ["math.GT/0309136v1", "math.GT/0309136v1"],
    ["https://arxiv.org/abs/2512.01836v1", "2512.01836v1"], ["http://arxiv.org/pdf/2512.01836", "2512.01836"], ["(arxiv.org/src/2512.01836v2).", "2512.01836v2"],
    ["export.arxiv.org/abs/2512.01836", "2512.01836"], ["https://export.arxiv.org/pdf/2512.01836v2.pdf", "2512.01836v2"],
    ["https://www.arxiv.org/abs/2512.01836", "2512.01836"], ["http://www.arxiv.org/pdf/2512.01836v2", "2512.01836v2"], ["www.arxiv.org/abs/hep-th/9901001", "hep-th/9901001"],
    ["WWW.ArXiv.org/src/2512.01836v1", "2512.01836v1"],
  ];
  for (const [typed, id] of forms) {
    const reference = arxivChatReference(typed);
    assert.ok(reference, `the page recognises ${typed}`);
    const [checked] = checkToolEntries([{ tool: "acquire", url: reference }], TOOL_NAMES);
    assert.equal(checked.executable, true, `${typed}: ${JSON.stringify(checked.problems)}`);
    assert.ok(String(checked.params.url).includes(id), `${typed} → ${String(checked.params.url)}`);
    if (/www\./i.test(typed)) {
      assert.match(String(checked.params.url), /^https:\/\/arxiv\.org\/(?:abs|pdf|src)\//);
      assert.deepEqual(checked.adjustments.map(item => [item.checkId, item.detail]), [["tool-parameter-alias", `the address was read as ${String(checked.params.url)}`]]);
    }
  }
  // The page takes an address's shape as a reference; whether it names a paper is the backend's to say (a refusal that names the accepted forms).
  for (const typed of ["arxiv.org/abs/not-an-id", "www.arxiv.org/abs/2513.01836"]) {
    assert.ok(arxivChatReference(typed), typed);
    const [checked] = checkToolEntries([{ tool: "acquire", url: arxivChatReference(typed)! }], TOOL_NAMES);
    assert.deepEqual([checked.executable, checked.problems[0]?.checkId], [false, "tool-parameter-unexecutable"], typed);
  }
  // Other hosts are neither recognised nor read (no look-alike of arxiv.org).
  for (const typed of ["https://wwwarxiv.org/abs/2512.01836", "https://www.arxiv.org.example.com/abs/2512.01836", "https://www.arxiv.org/abs/2512.01836?download=1"]) {
    assert.equal(arxivChatReference(typed), null, typed);
    assert.equal(checkToolEntries([{ tool: "acquire", url: typed }], TOOL_NAMES)[0].executable, false, typed);
  }
});

test("FP-S02 (M7 review): a www.arxiv.org address typed in the chat is fetched (it was refused with 409); while a call waits for a manual answer, a message that is one arXiv reference is still the user's acquire request and not that call's answer, as /search and commands are", async t => {
  const f = await toolsFixture(t, url => (url === "https://arxiv.org/src/2512.01836" ? { body: sourceArchive() } : url === "https://arxiv.org/pdf/2512.01836v2" ? { body: "%PDF-1.4 synthetic" } : { status: 404, body: "missing" }),
    { pdfExtractor: fakePdfExtractor(["synthetic page"]) });
  const h = await startHarness(t, { tools: f.tools });
  const wire = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  // Auto with no model: the first call waits for a manual answer, and the composer's text is written while it waits.
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const waiting = (await viewOf(h, taskId)).manualWait?.callId as string;
  assert.ok(waiting, "a call waits for a manual answer");
  // M11a (definition 0.6.0): an identifier without a version is looked up first (the fixture answers 404: downloaded without a version).
  for (const [typed, requested] of [["https://www.arxiv.org/abs/2512.01836", ["https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1", "https://arxiv.org/src/2512.01836"]], ["www.arxiv.org/pdf/2512.01836v2", ["https://arxiv.org/pdf/2512.01836v2"]]] as const) {
    noteLightweightDraftEdit(taskId, waiting); // the composer's onChange while the call waits (App.tsx)
    wire.length = 0;
    const sent = f.transport.count;
    const answer = await v4WorkspaceAction(taskId, "turn", { content: typed }) as LightweightSession;
    assert.deepEqual(wire.filter(item => item.method === "POST").map(item => [item.url.replace(LW, ""), item.body]), [["/tasks/:id/tools", { tool: "acquire", params: { url: typed } }]], typed);
    assert.match(answer.lwProjection.notice!, /^Acquire request: Obtained arXiv 2512\.01836(?:v2)? as its (?:TeX source|PDF) from https:\/\/arxiv\.org\//, typed);
    assert.deepEqual(f.transport.calls.slice(sent).map(call => call.url), [...requested], typed);
  }
  const view = await viewOf(h, taskId);
  const recorded = view.userTools as { tool: string; origin: string; status: string; notes?: string[] }[];
  assert.deepEqual(recorded.map(item => [item.tool, item.origin, item.status]), [["acquire", "user", "completed"], ["acquire", "user", "completed"]]);
  assert.ok(recorded.every(item => item.notes?.some(note => /the address was read as https:\/\/arxiv\.org\//.test(note))), "the reading of www.arxiv.org is noted");
  assert.equal(view.manualWait?.callId, waiting, "the call still waits: neither reference was imported as its answer");
  assert.deepEqual(view.engine.position.delivered, []);
  assert.equal(h.fetch.count, 0, "no model call");
});

test("ChairAI on a read-only legacy task: the page's choice is kept for the task's reads, so a poll does not put the saved model back; nothing is written", async t => {
  const h = await startHarness(t);
  const wire = install(t, h);
  await originalWorkspaceFetch("/api/bootstrap");
  const selected: string[] = [];
  const applyActiveSession = appFunction<(next: ResearchSession | null) => void>("applyActiveSession", {
    activeProjectRef: { current: DRAFT_A }, navigationEpoch: { current: 0 }, workspaceRuntime, setSelectedModelId: (value: string) => { selected.push(value); },
    setActiveSession: () => undefined, shouldAcceptSessionSnapshot: () => true,
  });
  // Opening the task syncs the ChairAI list to its saved model, as before.
  applyActiveSession(await fetchV4OriginalSession(DRAFT_A));
  assert.deepEqual(selected, ["model-a"]);
  // The user picks model-b (App.tsx handlePrimaryModelChange: v4WorkspaceAction("model"), applyActiveSession, then the choice).
  wire.length = 0;
  const chosen = await v4WorkspaceAction(DRAFT_A, "model", { modelId: "model-b" });
  applyActiveSession(chosen);
  assert.equal(workspaceRuntime(chosen)?.selectedModelId, "model-b");
  // The next poll reads the task again: the choice stays.
  applyActiveSession(await fetchV4OriginalSession(DRAFT_A));
  assert.deepEqual(selected, ["model-a", "model-b", "model-b"], "the poll keeps model-b (before: it put model-a back)");
  assert.deepEqual(wire.filter(item => item.method !== "GET"), [], "nothing was written");
  // Another legacy task keeps its saved model until a choice is made on it; choosing none selects nothing.
  assert.equal(workspaceRuntime(await fetchV4OriginalSession(DRAFT_C))?.selectedModelId, "model-c");
  assert.equal(workspaceRuntime(await v4WorkspaceAction(DRAFT_C, "model", { modelId: "" }))?.selectedModelId, null);
  assert.equal(workspaceRuntime(await fetchV4OriginalSession(DRAFT_C))?.selectedModelId, null);
  assert.equal(workspaceRuntime(await fetchV4OriginalSession(DRAFT_A))?.selectedModelId, "model-b");
});
