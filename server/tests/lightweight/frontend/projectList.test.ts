// M6 review, batch 5 (UI-21, FP-P04): the merged project list of the flag-on page (src/v4OriginalApi.ts list()).
// - Polling: a flow whose list cannot be read keeps the projects of its last successful read, with the UI-21
//   notice saying so, instead of dropping out of Projects for a poll (with the flag off a failed poll leaves the
//   shown list as it was).
// - Startup: a list read with no answer (TypeError) or 502/503/504 fails the startup read as the flag-off list does,
//   so readStartupResource retries it; a page address naming a task of a flow whose list could not be read gets
//   that failure named, not "unavailable or archived".
// The page's own startup (src/startupConnection.ts loadStartupConnection) and transport (src/api.ts with the page's
// originalWorkspaceFetch, as App.tsx configures it) are used. The lightweight routes are the real service (the M5 HTTP
// harness on 127.0.0.1); the legacy endpoints are stubs; each fault is injected once. Nothing leaves the process.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import { configureWorkspaceTransport, fetchBootstrap, refreshSessions } from "../../../../src/api.js";
import { loadStartupConnection, type StartupConnectionProgress } from "../../../../src/startupConnection.js";
import { originalWorkspaceFetch, originalWorkspaceListNotice } from "../../../../src/v4OriginalApi.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";

configureWorkspaceTransport(originalWorkspaceFetch); // as App.tsx does

const LEGACY_ID = "v4-00000000-0000-4000-8000-0000000000aa";
const legacySummary = { id: LEGACY_ID, title: "Legacy project", revision: 3, status: "ready", stageId: "data_need_check", stageProtocolId: "manual-research-v1",
  createdAt: Date.parse("2026-09-20T08:00:00.000Z"), lastObservedAt: Date.parse("2026-09-24T08:00:00.000Z"), totalRequests: 9, artifactCount: 8, terminalKind: null };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

type Fault = null | { target: "tasks" | "legacy"; kind: "network" | 500 | 503 };
interface Backend { lightweightFlow: boolean; legacySessions: unknown[]; fault: Fault; reads: Record<string, number> }
function install(t: TestContext, h: Harness, backend: Backend): void {
  const real = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (/^https?:/.test(url)) return real(url, init); // the harness's own calls
    const method = init.method ?? "GET";
    backend.reads[`${method} ${url}`] = (backend.reads[`${method} ${url}`] ?? 0) + 1;
    const fault = (target: "tasks" | "legacy") => {
      if (backend.fault?.target !== target) return null;
      const kind = backend.fault.kind;
      backend.fault = null; // once
      if (kind === "network") throw new TypeError("fetch failed");
      return json({ error: `Injected ${kind}.` }, kind);
    };
    if (url === `${LW}/tasks` && method === "GET") { const failed = fault("tasks"); if (failed) return failed; }
    if (url.startsWith(`${LW}/`)) return real(`${h.base}${url}`, init);
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/workspace" }, runtime: {}, timeoutPolicy: {},
      releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, ...(backend.lightweightFlow ? { lightweightFlow: true } : {}) });
    if (url === "/api/v4/sessions") { const failed = fault("legacy"); return failed ?? json({ sessions: backend.legacySessions, issues: [] }); }
    if (url === "/api/v4/workspace/metadata") return json({ schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
    if (url === "/api/v4/workspace/projects" && method === "GET") return json({ drafts: [] });
    throw new Error(`Unexpected transport in the project list test: ${method} ${url}`);
  });
}
/** The page address (?session=…): loadStartupConnection reads window.location.search, the data layer location.href. */
function address(t: TestContext, session: string | null): void {
  const href = `http://127.0.0.1/${session ? `?session=${session}` : ""}`;
  Object.defineProperty(globalThis, "window", { value: { location: { href, search: new URL(href).search } }, configurable: true });
  Object.defineProperty(globalThis, "location", { value: { href }, configurable: true });
  t.after(() => { delete (globalThis as { window?: unknown }).window; delete (globalThis as { location?: unknown }).location; });
}
const startup = (progress: StartupConnectionProgress[]) => loadStartupConnection({ signal: new AbortController().signal, retryDelaysMs: [1, 1, 1, 1], onProgress: item => progress.push(item) });
const ids = (list: Array<{ id: string }>) => list.map(item => item.id).sort();

test("flag on, polling: a flow whose list read fails keeps the projects of its last successful read, and the notice says so; the next read replaces them", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const backend: Backend = { lightweightFlow: true, legacySessions: [legacySummary], fault: null, reads: {} };
  install(t, h, backend);
  assert.deepEqual(ids((await fetchBootstrap()).sessions), ids([{ id: taskId }, { id: LEGACY_ID }]));
  // One failed GET /tasks (the page's poll: refreshSessions, then setSessions with its answer).
  backend.fault = { target: "tasks", kind: 500 };
  assert.deepEqual(ids(await refreshSessions()), ids([{ id: taskId }, { id: LEGACY_ID }]), "the lightweight task stays listed");
  assert.equal(originalWorkspaceListNotice()!.message,
    "The lightweight task list could not be read: Injected 500.; the 1 lightweight task listed by its last successful read is still shown. All other projects are shown.");
  // The next read lists afresh: a task created meanwhile appears, and the notice goes.
  const second = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  assert.deepEqual(ids(await refreshSessions()), ids([{ id: taskId }, { id: second }, { id: LEGACY_ID }]));
  assert.equal(originalWorkspaceListNotice(), null);
  // The same for the legacy flow.
  backend.fault = { target: "legacy", kind: 500 };
  assert.deepEqual(ids(await refreshSessions()), ids([{ id: taskId }, { id: second }, { id: LEGACY_ID }]), "the v4 project stays listed");
  assert.match(originalWorkspaceListNotice()!.message, /^The v4 project list could not be read: .*; the 1 v4 project listed by its last successful read is still shown\. All other projects are shown\.$/);
  // An archived task drops out with the next successful read (what is kept is only the last read, never added to).
  await h.call("DELETE", `${LW}/tasks/${second}`);
  assert.deepEqual(ids(await refreshSessions()), ids([{ id: taskId }, { id: LEGACY_ID }]));
});

test("flag on, startup: a list read with no answer or a 503 is retried like the flag-off list, and the page starts with every project", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  address(t, null);
  for (const kind of ["network", 503] as const) {
    const backend: Backend = { lightweightFlow: true, legacySessions: [], fault: { target: "tasks", kind }, reads: {} };
    install(t, h, backend);
    const progress: StartupConnectionProgress[] = [];
    const { bootstrap, session } = await startup(progress);
    assert.deepEqual(ids(bootstrap.sessions), [taskId], `${kind}: the lightweight task is listed`);
    assert.equal(session?.id, taskId);
    assert.equal(backend.reads[`GET ${LW}/tasks`], 2, `${kind}: the list was read again`);
    assert.deepEqual(progress.filter(item => item.phase === "waiting").map(item => item.resource), ["workspace"], `${kind}: one retry of the workspace read`);
    t.mock.restoreAll();
  }
});

test("flag on, startup: an address naming a task whose flow's list failed (500, not retried) names that failure; another flow's failure is the inline notice", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  address(t, taskId);
  const backend: Backend = { lightweightFlow: true, legacySessions: [], fault: { target: "tasks", kind: 500 }, reads: {} };
  install(t, h, backend);
  const progress: StartupConnectionProgress[] = [];
  await assert.rejects(startup(progress), (error: Error) => error.message
    === `The requested project ${taskId} could not be opened: the lightweight task list could not be read (Injected 500.). No different project was selected.`);
  assert.equal(backend.reads[`GET ${LW}/tasks`], 1, "a 500 is not retried (as with the flag off)");
  // Without an address the other flow starts, with the notice (UI-21); the lightweight list fails once more.
  t.mock.restoreAll();
  address(t, null);
  const legacyFails: Backend = { lightweightFlow: true, legacySessions: [], fault: { target: "legacy", kind: 500 }, reads: {} };
  install(t, h, legacyFails);
  const { bootstrap } = await startup([]);
  assert.deepEqual(ids(bootstrap.sessions), [taskId]);
  assert.match(originalWorkspaceListNotice()!.message, /^The v4 project list could not be read: .*\. All other projects are shown\.$/);
});

test("flag off (unchanged): a legacy list read with no answer is retried at startup, and a failed poll fails the read (the page keeps its list)", async t => {
  const h = await startHarness(t);
  address(t, null);
  const backend: Backend = { lightweightFlow: false, legacySessions: [], fault: { target: "legacy", kind: "network" }, reads: {} };
  install(t, h, backend);
  const progress: StartupConnectionProgress[] = [];
  const { bootstrap } = await startup(progress);
  assert.deepEqual(bootstrap.sessions, []);
  assert.equal(backend.reads["GET /api/v4/sessions"], 2);
  assert.equal(progress.filter(item => item.phase === "waiting").length, 1);
  backend.fault = { target: "legacy", kind: 500 };
  await assert.rejects(refreshSessions());
  assert.equal(originalWorkspaceListNotice(), null);
  assert.equal(backend.reads[`GET ${LW}/tasks`], undefined, "no lightweight route was read");
});
