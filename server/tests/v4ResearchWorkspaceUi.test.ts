import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { V4_POLICY } from "../src/v4/contract.js";
import { projectFinalDelivery, projectSessionSummary } from "../src/v4/workspaceViews.js";
import type { V4Session } from "../src/v4/types.js";
import { createV4LabClient, type V4LabStatus } from "../../src/v4ControlLabClient.js";
import * as clientHelpers from "../../src/v4ControlLabClient.js";
import * as view from "../../src/v4ResearchView.js";

const idA = "v4-00000000-0000-4000-8000-000000000091";
const idB = "v4-00000000-0000-4000-8000-000000000092";
const root = path.resolve(import.meta.dirname, "../..");
const source = fs.readFileSync(path.join(root, "src/V4ResearchApp.tsx"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function sample(id = idA, revision = 1): V4Session {
  return { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id, revision,
    stageProtocolId: "manual-research-v1", createdAt: 100, lastObservedAt: 100, deadlineAt: 9999999999999,
    status: "ready", stageId: "reference_intake", limits: V4_POLICY.limits, totalRequests: 0,
    stages: Object.fromEntries(WORKFLOW_DEFINITION.navigatorStages.map(stage => [stage.id, { status: stage.id === "reference_intake" ? "active" : "not_started", requests: 0, acceptedArtifactIds: [], calls: {}, reason: null }])),
    artifacts: [], attempts: [], commands: [], activeAttemptId: null, activeCommandKey: null, terminal: null, repairIssues: [],
  } as unknown as V4Session;
}
const status = { mode: "simulation", stages: WORKFLOW_DEFINITION.navigatorStages, scenarios: [], limits: V4_POLICY.limits,
  manualResearch: { enabled: true, protocolId: "manual-research-v1", stageIds: WORKFLOW_DEFINITION.navigatorStages.map(item => item.id), limits: V4_POLICY.limits,
    responseByteLimit: 512 * 1024, sourceLimits: { maxFiles: 64, maxFileBytes: 16 * 1024 * 1024, maxRawBytes: 24 * 1024 * 1024, maxTextBytes: 2 * 1024 * 1024, maxSeedBytes: 32 * 1024 * 1024 },
    execution: { enabled: false, approvalRequired: true, isolation: "host_execution_not_sandboxed" } } } as V4LabStatus;
interface Element { type?: unknown; props?: Record<string, unknown> & { children?: unknown; onClick?: () => void; onChange?: (event: unknown) => void; onSubmit?: (event: unknown) => void } }
function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object") return [];
  const node = value as Element; return [node, ...nodes(node.props?.children)];
}
function textOf(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(textOf).join("");
  return value && typeof value === "object" ? textOf((value as Element).props?.children) : "";
}
const response = (value: unknown, code = 200) => new Response(JSON.stringify(value), { status: code });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function flush() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); }

/** Actual default-page TSX + actual browser transport. React scheduling and HTTP alone are isolated. */
function mount(options: { search?: string; sessions?: V4Session[]; fetch?: (url: string, init: RequestInit) => Promise<Response> } = {}) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const sessions = options.sessions ?? [sample()];
  const location = { search: options.search ?? "", href: `http://127.0.0.1:5174/${options.search ?? ""}` };
  const client = createV4LabClient(async (url, init = {}) => {
    const target = String(url);
    assert.ok(target.startsWith("/api/v4/"), `Old API is forbidden: ${target}`);
    calls.push({ url: target, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
    if (options.fetch) return options.fetch(target, init);
    if (target === "/api/v4/status") return response(status);
    if (target === "/api/v4/sessions") return response({ schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only", sessions: sessions.map(projectSessionSummary), issues: [] });
    const session = sessions.find(item => target.includes(item.id));
    if (session && target.endsWith("/final-delivery")) return response(projectFinalDelivery(session));
    return session ? response(session) : response({ error: "Unexpected test request" }, 404);
  });
  const states: unknown[] = []; const refs: Array<{ current: unknown }> = [];
  const callbacks: Array<{ deps: unknown[]; callback: unknown }> = [];
  const effects: Array<{ deps?: unknown[]; cleanup?: () => void }> = [];
  let stateIndex = 0; let refIndex = 0; let callbackIndex = 0; let effectIndex = 0;
  let pending: Array<() => void> = []; let uuid = 0;
  const changed = (left: unknown[] | undefined, right: unknown[] | undefined) => !left || !right || left.length !== right.length || left.some((item, index) => !Object.is(item, right[index]));
  const exports: { default?: () => unknown } = {};
  const forbidden = () => { throw new Error("No timer, storage, implicit model dispatch or legacy import allowed."); };
  const element = (type: unknown, props: unknown) => ({ type, props });
  const context = vm.createContext({ exports, URL, URLSearchParams, AbortController, TextEncoder, Error, JSON, Promise,
    window: { location, history: { replaceState: (_state: unknown, _title: string, href: string) => { location.href = href; location.search = new URL(href).search; } } },
    crypto: { randomUUID: () => `explicit-workspace-action-${++uuid}` }, setTimeout: forbidden, setInterval: forbidden,
    localStorage: new Proxy({}, { get: forbidden }), sessionStorage: new Proxy({}, { get: forbidden }),
    require: (name: string) => {
      if (name === "react") return {
        useState: (initial: unknown) => { const index = stateIndex++; if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
          return [states[index], (next: unknown) => { states[index] = typeof next === "function" ? next(states[index]) : next; }]; },
        useRef: (initial: unknown) => { const index = refIndex++; refs[index] ??= { current: initial }; return refs[index]; },
        useCallback: (callback: unknown, deps: unknown[]) => { const index = callbackIndex++; if (!callbacks[index] || changed(callbacks[index].deps, deps)) callbacks[index] = { callback, deps }; return callbacks[index].callback; },
        useEffect: (effect: () => void | (() => void), deps?: unknown[]) => { const index = effectIndex++; const previous = effects[index];
          if (!previous || changed(previous.deps, deps)) pending.push(() => { previous?.cleanup?.(); const cleanup = effect(); effects[index] = { deps, ...(typeof cleanup === "function" ? { cleanup } : {}) }; }); },
      };
      if (name === "react/jsx-runtime") return { jsx: element, jsxs: element };
      if (name === "./v4ControlLabClient") return { ...clientHelpers, createV4LabClient: () => client };
      if (name === "./v4ResearchView") return view;
      if (name === "../server/src/generated/workflowDefinition.generated") return { WORKFLOW_DEFINITION };
      if (name === "./V4ManualResearchPanel") return { default: "ManualPanel" };
      if (name === "./assets/autophysicist-logo-mark.svg") return { default: "original-logo.svg" };
      if (name === "./v4ResearchApp.css") return {};
      throw new Error(`Unexpected actual UI dependency: ${name}`);
    },
  });
  new vm.Script(compiled).runInContext(context);
  let tree: unknown;
  function render() { stateIndex = 0; refIndex = 0; callbackIndex = 0; effectIndex = 0; pending = []; tree = exports.default!(); pending.forEach(effect => effect()); return tree; }
  function button(label: string) { const node = nodes(tree).find(item => item.type === "button" && textOf(item.props?.children) === label); assert.ok(node, `Button exists: ${label}`); return node; }
  function click(label: string) { const node = button(label); assert.equal(Boolean(node.props?.disabled), false, `Button enabled: ${label}`); node.props!.onClick!(); }
  render();
  return { calls, render, button, click, location, tree: () => tree, uuid: () => uuid, nodes: () => nodes(tree), text: () => textOf(tree), unmount: () => effects.forEach(effect => effect.cleanup?.()) };
}

test("default original-look workspace mounts and refreshes with GET v4 only, never creates or dispatches", async () => {
  const page = mount(); await flush(); page.render();
  assert.deepEqual(page.calls.map(call => call.url).sort(), ["/api/v4/sessions", "/api/v4/status"]);
  assert.equal(page.calls.every(call => call.method === "GET"), true); assert.equal(page.uuid(), 0);
  for (const section of ["Models", "Workspace", "API Settings", "Projects", "Uploaded Files", "Research Workflow", "AutoPhysicist"]) assert.ok(page.text().includes(section));
  assert.ok(page.nodes().some(node => node.props?.className === "codex-shell v4-research-workspace"));
  assert.equal(page.nodes().some(node => node.type === "ManualPanel"), false, "source upload is hidden until an explicit action");
  page.click("只读刷新"); await flush(); page.render();
  assert.equal(page.calls.every(call => call.method === "GET"), true);
  page.click("New Project"); page.render(); assert.equal(page.nodes().some(node => node.type === "ManualPanel"), true);
  assert.equal(page.calls.every(call => call.method === "GET"), true, "opening a form never creates a task");
  page.unmount();
});

test("default entry reuses the original App with a v4 transport; retired alternate page keeps its passive historical boundary", async () => {
  const main = fs.readFileSync(path.join(root, "src/main.tsx"), "utf8");
  assert.match(main, /import\("\.\/App"\)/); assert.doesNotMatch(main, /import\("\.\/V4ResearchApp"\)/);
  assert.match(fs.readFileSync(path.join(root, "src/App.tsx"), "utf8"), /configureWorkspaceTransport\(originalWorkspaceFetch\)/);
  const page = mount({ search: `?legacyResearch=1&session=${idA}` }); await flush(); page.render();
  assert.deepEqual(page.calls, []); assert.match(page.text(), /旧任务只读浏览尚未接入/); assert.equal(page.button("New Project").props?.disabled, true); page.unmount();
});

test("workspace layout inherits original desktop dimensions and responsive rules without compact lab overrides", () => {
  const css = fs.readFileSync(path.join(root, "src/v4ResearchApp.css"), "utf8");
  assert.doesNotMatch(css, /grid-template-columns\s*:\s*repeat\(2/);
  assert.doesNotMatch(css, /\.conversation-body\s*\{[^}]*min-height\s*:\s*260px/);
  assert.doesNotMatch(css, /\.conversation-header\s*\{[^}]*flex-direction\s*:\s*column/);
  assert.doesNotMatch(css, /\.inspector-scroll-panel\s*\{[^}]*min-height\s*:\s*120px/);
  for (const className of ["projects-scrollable-content", "pdf-documents-scrollable-content", "artifact-actions-panel", "artifact-actions-scrollable-content"]) assert.ok(source.includes(className));
});

test("URL restoration is read-only and delayed old-session reads cannot replace a newly selected project", async () => {
  const old = deferred<Response>(); const a = sample(); const b = sample(idB, 4);
  const page = mount({ search: `?session=${idA}`, fetch: async url => url === "/api/v4/status" ? response(status)
    : url === "/api/v4/sessions" ? response({ sessions: [a, b].map(item => ({ ...projectSessionSummary(item), title: item.id === idA ? "Project A" : "Project B" })), issues: [] })
    : url.endsWith(idA) ? old.promise : response(b) });
  await flush(); page.render();
  const project = page.nodes().find(node => node.type === "button" && textOf(node.props?.children).startsWith("Project B")); assert.ok(project); project.props!.onClick!();
  page.render(); await flush(); page.render(); assert.match(page.location.search, new RegExp(idB)); assert.doesNotMatch(page.location.search, /v4ControlTest/);
  old.resolve(response(a)); await flush(); page.render();
  assert.ok(page.nodes().some(node => node.type === "h2" && textOf(node.props?.children) === "Project B"));
  assert.equal(page.calls.every(call => call.method === "GET"), true); page.unmount();
});

test("full-workspace projection rejects mock protocols, stale revisions, and terminal regression", () => {
  const current = sample(idA, 8); const old = sample(idA, 4);
  assert.equal(view.retainV4ResearchSnapshot(current, old, idA), current);
  assert.equal(view.retainV4ResearchSnapshot(current, { ...current, stageProtocolId: "user-provided-source-v1", revision: 9 }, idA), current);
  assert.equal(view.retainV4ResearchSnapshot(current, sample(idB, 99), idA), current);
  const terminal = { ...current, terminal: { kind: "technical_stop" } } as V4Session;
  assert.equal(view.retainV4ResearchSnapshot(terminal, sample(idA, 99), idA), terminal);
  assert.equal(new URL(view.v4ResearchHref(`http://127.0.0.1:5174/?v4ControlTest=1`, idA)).searchParams.has("v4ControlTest"), false);
});

test("early scientific closure shows unified delivery without pretending the Final Report stage passed", async () => {
  const closed = sample(); closed.status = "terminal";
  closed.terminal = { kind: "evidence_insufficient", at: 200, stageId: "reference_intake", reason: "Source evidence incomplete", decisionAttemptId: "attempt-1",
    subject: { kind: "source_scope", artifactId: "source-1" }, simulation: true, publicationReady: false, reportText: "Recorded control result" };
  for (const stage of Object.values(closed.stages)) stage.status = "not_executed";
  const page = mount({ search: `?session=${idA}`, sessions: [closed] }); await flush(); page.render(); await flush(); page.render();
  assert.match(page.text(), /科学 Final Report 阶段未执行/); assert.match(page.text(), /证据不足结案/);
  assert.equal(page.button("Continue").props?.disabled, true); assert.equal(page.button("Resume").props?.disabled, true);
  assert.equal(page.nodes().some(node => typeof node.props?.className === "string" && node.props.className === "workflow-stage-chip done"), false);
  assert.equal(page.calls.every(call => call.method === "GET"), true); page.unmount();
});

test("attempted but rejected final report is not described as an accepted scientific artifact", async () => {
  const closed = sample(); closed.status = "terminal"; closed.stageId = "final_report"; closed.stages.final_report.requests = 1; closed.stages.final_report.status = "failed";
  closed.terminal = { kind: "technical_stop", at: 200, stageId: "final_report", reason: "Format exhaustion", decisionAttemptId: null,
    subject: { kind: "source_scope", artifactId: "source-1" }, simulation: true, publicationReady: false, reportText: "Technical stop" };
  const page = mount({ search: `?session=${idA}`, sessions: [closed] }); await flush(); page.render(); await flush(); page.render();
  assert.match(page.text(), /曾尝试，但没有已接受的科学报告/); assert.doesNotMatch(page.text(), /科学 Final Report 产物已接受/); page.unmount();
});

test("explicit continuation sends one command; a pending command cannot block a separate pause", async () => {
  const pending = deferred<Response>(); const current = sample();
  const page = mount({ search: `?session=${idA}`, fetch: async (url, init) => {
    if (url === "/api/v4/status") return response(status);
    if (url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary(current)], issues: [] });
    if (init.method === "POST") return JSON.parse(String(init.body)).action === "continue" ? pending.promise : response({ ...current, revision: 3, status: "paused" });
    return response(current);
  } });
  await flush(); page.render(); page.click("Continue"); page.render(); assert.equal(page.button("Continue").props?.disabled, true);
  page.click("Pause"); await flush(); page.render();
  assert.deepEqual(page.calls.filter(call => call.method === "POST").map(call => (call.body as { action: string }).action), ["continue", "pause"]);
  pending.resolve(response({ ...current, revision: 2 })); await flush(); page.render();
  assert.ok(page.text().includes("已暂停")); assert.equal(page.button("Continue").props?.disabled, true, "older continue completion cannot undo pause"); page.unmount();
});

test("uncertain manual submission never retries itself and preserves the exact request key for explicit resubmission", async () => {
  const current = sample(); current.stageId = "source_resolution_digest"; current.activeAttemptId = "waiting-1";
  current.attempts = [{ id: "waiting-1", stageId: current.stageId, status: "waiting_manual", startedAt: 100, kind: "author", response: null,
    inputFingerprint: "f".repeat(64), preparedInput: { promptSha256: "a".repeat(64) } }] as V4Session["attempts"];
  const page = mount({ search: `?session=${idA}`, fetch: async (url, init) => url === "/api/v4/status" ? response(status)
    : url === "/api/v4/sessions" ? response({ sessions: [projectSessionSummary(current)], issues: [] })
    : init.method === "POST" ? response({ error: "Uncertain outcome" }, 502) : response(current) });
  await flush(); page.render();
  const textarea = page.nodes().find(node => node.type === "textarea"); assert.ok(textarea);
  textarea.props!.onChange!({ target: { value: '{"authored":"complete response"}' } }); page.render();
  const submit = () => { const form = page.nodes().find(node => node.type === "form"); assert.ok(form); form.props!.onSubmit!({ preventDefault() {} }); };
  submit(); await flush(); page.render();
  assert.equal(page.calls.filter(call => call.method === "POST").length, 1); assert.match(page.text(), /未自动重交/);
  assert.equal(page.nodes().find(node => node.type === "textarea")!.props!.value, '{"authored":"complete response"}');
  submit(); await flush(); page.render();
  const writes = page.calls.filter(call => call.method === "POST").map(call => call.body as { requestId: string });
  assert.equal(writes.length, 2); assert.equal(writes[0].requestId, writes[1].requestId); page.unmount();
});

test("draft response is scoped to its exact attempt and cannot carry into a later request after refresh", async () => {
  let current = sample(); current.stageId = "source_resolution_digest"; current.activeAttemptId = "waiting-1";
  current.attempts = [{ id: "waiting-1", stageId: current.stageId, status: "waiting_manual", startedAt: 100, kind: "author", response: null,
    inputFingerprint: "f".repeat(64), preparedInput: { promptSha256: "a".repeat(64) } }] as V4Session["attempts"];
  const page = mount({ search: `?session=${idA}`, fetch: async url => url === "/api/v4/status" ? response(status)
    : url === "/api/v4/sessions" ? response({ sessions: [projectSessionSummary(current)], issues: [] }) : response(current) });
  await flush(); page.render();
  page.nodes().find(node => node.type === "textarea")!.props!.onChange!({ target: { value: "old answer" } }); page.render();
  current = { ...current, revision: 2, activeAttemptId: "waiting-2", attempts: [{ ...current.attempts[0], id: "waiting-2" }] };
  page.click("只读刷新"); await flush(); page.render();
  assert.equal(page.nodes().find(node => node.type === "textarea")!.props!.value, "");
  assert.equal(page.button("提交 API 回答").props?.disabled, true); assert.equal(page.calls.every(call => call.method === "GET"), true); page.unmount();
});

test("Uploaded Files expands the actual source package and lists external evidence with matching file counts", async () => {
  const current = sample(); current.artifacts = [
    { id: "seed", author: "user_seed", stageId: "reference_intake", kind: "source_seed", sha256: "a".repeat(64), content: {
      schemaVersion: "v4-source-package-v1", files: [{ fileName: "main.tex", rawBytes: 1240, mediaType: "application/x-tex" }, { fileName: "ref.bib", rawBytes: 320, mediaType: "application/x-tex" }] } },
    { id: "external:1", author: "externally_supplied", stageId: "literature_survey", kind: "external_evidence", sha256: "b".repeat(64), content: {
      schemaVersion: "v4-external-evidence-v1", record: { fileName: "search.json", rawBytes: 900, mediaType: "application/json" } } },
  ];
  const page = mount({ search: `?session=${idA}`, sessions: [current] }); await flush(); page.render();
  const section = page.nodes().find(node => node.type === "section" && String(node.props?.className).includes("pdf-documents-panel")); assert.ok(section);
  const sectionText = textOf(section); assert.match(sectionText, /Uploaded Files3/);
  for (const exact of ["main.tex", "ref.bib", "search.json", "1240 bytes", "320 bytes", "900 bytes", "application/x-tex", "application/json"]) assert.ok(sectionText.includes(exact), exact);
  const links = nodes(section).filter(node => node.type === "a").map(node => node.props?.href);
  assert.ok(links.includes(`/api/v4/sessions/${idA}/source-files/0`)); assert.ok(links.includes(`/api/v4/sessions/${idA}/source-files/1`));
  assert.ok(links.includes(`/api/v4/sessions/${idA}/artifacts/external%3A1`));
  const header = page.nodes().find(node => node.type === "header"); assert.ok(header); assert.match(textOf(header), /3uploaded files/);
  assert.equal(page.calls.every(call => call.method === "GET"), true); page.unmount();
});

test("unreadable source structure keeps an explicit unknown registration link and invents no filename or file download", async () => {
  const current = sample(); current.artifacts = [{ id: "seed", author: "user_seed", stageId: "reference_intake", kind: "source_seed", sha256: "a".repeat(64),
    content: { schemaVersion: "unrecognized-package", title: "Do not infer source.tex from a title" } }];
  const page = mount({ search: `?session=${idA}`, sessions: [current] }); await flush(); page.render();
  const section = page.nodes().find(node => node.type === "section" && String(node.props?.className).includes("pdf-documents-panel")); assert.ok(section);
  assert.match(textOf(section), /0 \+ 1 未知登记/); assert.match(textOf(section), /来源文件明细未知/); assert.doesNotMatch(textOf(section), /source\.tex/);
  const links = nodes(section).filter(node => node.type === "a").map(node => node.props?.href);
  assert.ok(links.includes(`/api/v4/sessions/${idA}/artifacts/seed`)); assert.equal(links.some(link => String(link).includes("/source-files/")), false); page.unmount();
});

test("source file href validates a nonnegative exact index and duplicate source authorities never guess an index", () => {
  const client = createV4LabClient();
  for (const invalid of [-1, 1.5, NaN, Infinity]) assert.throws(() => client.sourceFileHref(idA, invalid), /Invalid source file index/);
  assert.throws(() => client.sourceFileHref("legacy-session", 0), /Invalid v4 session ID/);
  const current = sample(); current.artifacts = ["seed-1", "seed-2"].map(id => ({ id, author: "user_seed", stageId: "reference_intake", kind: "source_seed", sha256: "a".repeat(64),
    content: { schemaVersion: "v4-source-package-v1", files: [{ fileName: "main.tex", rawBytes: 12, mediaType: "application/x-tex" }] } }));
  const files = view.v4UploadedFiles(current); assert.equal(files.length, 2); assert.equal(files.every(item => item.sourceIndex === null && !item.knownFile), true);
});
