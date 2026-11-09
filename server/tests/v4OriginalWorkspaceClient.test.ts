import assert from "node:assert/strict";
import test from "node:test";
import { createV4WorkspaceProjects, type V4WorkspaceEnvelope } from "../../src/v4WorkspaceProjects.js";
import { projectV4Draft, isV4DraftSession, type V4WorkspaceDraft, type V4WorkspaceRuntime } from "../../src/v4OriginalProjection.js";
import { originalWorkspaceFetch } from "../../src/v4OriginalApi.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";
import type { V4Session } from "../src/v4/types.js";

const id = "v4-11111111-1111-4111-8111-111111111111";
const author = { id: "author", name: "Researcher", affiliation: "Institute", address: "", email: "", orcid: "", fund: "" };
const draft = (): V4WorkspaceDraft => ({ id, revision: 0, createdAt: 1000, updatedAt: 1000, title: "New research project",
  authors: [], archived: false, sourceFiles: [], messages: [] });
const runtime = (): V4WorkspaceRuntime => ({ busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: false,
  selectedModelId: null, error: null, automatic: null });
const envelope = (): V4WorkspaceEnvelope => ({ draft: draft(), session: null, runtime: runtime() });
const response = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(finish => { resolve = finish; }); return { promise, resolve }; }

test("editable drafts project every stage as unstarted and never fabricate a v4 scientific session", () => {
  const data = draft(); data.authors = [author]; data.sourceFiles = [{ id: "file-1", fileName: "source.tex", mediaType: "text/x-tex", rawBytes: 16, rawSha256: "a".repeat(64) }];
  const projected = projectV4Draft(data, runtime());
  assert.equal(isV4DraftSession(projected), true);
  assert.equal("v4Projection" in projected, false); assert.equal("stageProtocolId" in projected, false);
  assert.equal(projected.workflowProjection!.stages.length, 25);
  assert.ok(projected.workflowProjection!.stages.every(stage => stage.status === "upcoming"));
  assert.equal(projected.autoResearchEnabled, false); assert.equal(projected.externalDataAcquisitionEnabled, true);
  assert.equal(projected.v4Workspace!.externalDataAcquisitionEnabled, true);
  assert.deepEqual(projected.authors, [author]); assert.equal(projected.documents[0].uploadedAt, "");
  assert.match(projected.documents[0].sourceResolutionNote!, /Reference Intake has not been accepted/);
  assert.equal(projected.messages.length, 0);
});

test("draft create, upload, removal, model and automation controls use exact workspace CAS routes", async () => {
  let current = envelope(); const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => { throw new Error("No scientific session is expected."); },
    read: async <T>(url: string, init: RequestInit = {}) => {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url, method: init.method ?? "GET", body });
      if (url === "/api/v4/workspace/projects" && init.method === "POST") { assert.deepEqual(body, {}); return structuredClone(current) as T; }
      assert.equal(body.expectedRevision, current.draft!.revision);
      if (url.endsWith("/files")) {
        assert.equal(Buffer.from(String(body.contentBase64), "base64").toString(), "\\alpha\r\n");
        assert.equal(body.fileName, "source.tex"); assert.equal(body.mediaType, "application/x-tex");
      }
      current = { ...current, draft: { ...current.draft!, revision: current.draft!.revision + 1, updatedAt: current.draft!.updatedAt + 1 } };
      return structuredClone(current) as T;
    } });
  await client.create({}); await client.upload(id, new File(["\\alpha\r\n"], "source.tex", { type: "text/x-tex" }));
  await client.removeFile(id, "file-1"); await client.action(id, "model", { modelId: "registry-model-id" });
  await client.action(id, "auto", { enabled: true, modelId: "registry-model-id" });
  await client.action(id, "external-data", { enabled: true }); await client.patch(id, { title: "Renamed", authors: [author] });
  assert.deepEqual(calls.slice(1).map(call => call.body.expectedRevision), [0, 1, 2, 3, 4, 5]);
  assert.ok(calls.every(call => call.url.startsWith("/api/v4/workspace/projects")));
  assert.equal(calls[2].method, "DELETE"); assert.equal(calls[3].body.modelId, "registry-model-id");
  const prior = structuredClone(calls);
  await assert.rejects(client.action(id, "external-data", { enabled: false }), /always available.*cannot be turned off/);
  assert.deepEqual(calls, prior, "The retired toggle never sends a closing mutation.");
});

test("duplicate turns are refused while pause stays available, and an older response cannot undo pause", async () => {
  const pending = deferred<V4WorkspaceEnvelope>(); let turns = 0; let pauses = 0;
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => { throw new Error("No science."); },
    read: async <T>(_url: string, init: RequestInit = {}) => {
      if (!init.method) return envelope() as T;
      const body = JSON.parse(String(init.body));
      if (body.action === "turn") { turns++; return pending.promise as Promise<T>; }
      pauses++; return { ...envelope(), draft: { ...draft(), revision: 2, updatedAt: 2000 } } as T;
    } });
  await client.get(id);
  const turn = client.action(id, "turn", { content: "continue", modelId: "registry-model" });
  await assert.rejects(client.action(id, "turn", { content: "continue" }), /in-flight/);
  await client.action(id, "pause");
  pending.resolve({ ...envelope(), draft: { ...draft(), revision: 1 } });
  assert.equal((await turn).workflowRevision, 2); assert.equal(turns, 1); assert.equal(pauses, 1);
});

test("wrong-project envelopes cannot contaminate the shown project or authorize a mutation", async () => {
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => { throw new Error("No science."); },
    read: async <T>() => ({ ...envelope(), draft: { ...draft(), id: "v4-22222222-2222-4222-8222-222222222222" } }) as T });
  await assert.rejects(client.get(id), /different project identity/);
  assert.equal(client.peek(id), null); await assert.rejects(client.action(id, "turn"), /Open the current project/);
});

test("release mismatch stops bootstrap before any draft, journal or metadata hydration", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async input => {
    calls.push(String(input)); return response({ releaseContract: { ...FRONTEND_RELEASE_CONTRACT, sourceFingerprint: "f".repeat(64) }, settings: { workspacePath: "" } });
  });
  await assert.rejects(originalWorkspaceFetch("/api/bootstrap"), /do not match/);
  assert.deepEqual(calls, ["/api/v4/workspace/config"]);
});

test("original facade creates an ordinary draft and forwards chat through real v4 workspace routes", async t => {
  const calls: Array<{ url: string; body: Record<string, unknown>; method: string }> = [];
  let current = envelope();
  t.mock.method(globalThis, "fetch", async (input, init: RequestInit = {}) => {
    const url = String(input), body = JSON.parse(String(init.body ?? "{}"));
    calls.push({ url, body, method: init.method ?? "GET" });
    if (url === "/api/v4/workspace/config") return response({ models: [], runtime: {}, timeoutPolicy: {}, settings: { workspacePath: "" }, workspaceProjects: true, releaseContract: FRONTEND_RELEASE_CONTRACT });
    if (url === "/api/v4/workspace/metadata") return response({ revision: 0, items: [] });
    if (url === "/api/v4/sessions") return response({ sessions: [], issues: [] });
    if (url === "/api/v4/workspace/projects") return response(init.method === "POST" ? current : { drafts: [] });
    if (url.endsWith("/action")) {
      assert.equal(body.expectedRevision, current.draft!.revision);
      current = { ...current, draft: { ...current.draft!, revision: current.draft!.revision + 1 } };
      return response(current);
    }
    throw new Error(`Unexpected endpoint ${url}`);
  });
  await originalWorkspaceFetch("/api/bootstrap");
  const created = await (await originalWorkspaceFetch("/api/sessions", { method: "POST", body: JSON.stringify({ chairAiModelId: "selected-model" }) })).json();
  assert.equal(created.v4Draft.projectionOnly, true);
  await originalWorkspaceFetch(`/api/sessions/${id}/messages`, { method: "POST", body: JSON.stringify({ content: "arXiv:2512.01836", modelId: "selected-model" }) });
  const action = calls.find(call => call.url.endsWith("/action"))!;
  assert.equal(action.body.modelId, "selected-model"); assert.equal(action.body.content, "arXiv:2512.01836");
  assert.ok(calls.every(call => call.url.startsWith("/api/v4/")));
});

function inFlightEnvelope(): V4WorkspaceEnvelope {
  return { draft: null, session: { id, revision: 7, terminal: null, activeAttemptId: "current-attempt" } as V4Session,
    runtime: { ...runtime(), busy: true, automatic: { revision: 9, sessionId: id, dispatchCount: 1, notice: "Test receipt", binding: { enabled: true },
      receipts: [{ attemptId: "current-attempt", model: { model: "test" }, status: "dispatching", error: null, startedAt: 1000, deadlineAt: 10000, effectiveDeadlineAt: 10000 }] } } };
}

test("original time buttons send one exact v4 extension with both recorded revisions and no local deadline mutation", async () => {
  let current = inFlightEnvelope(); const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(url: string, init: RequestInit = {}) => {
      if (!init.method) return structuredClone(current) as T;
      const body = JSON.parse(String(init.body)); calls.push({ url, body });
      assert.equal(body.expectedRevision, 7); assert.equal(body.expectedTransportRevision, 9);
      assert.equal(body.expectedDeadlineAt, 10000); assert.equal(body.additionalSeconds, 1800);
      assert.equal(typeof body.requestId, "string");
      current = structuredClone(current);
      current.runtime.automatic!.revision = 10;
      current.runtime.automatic!.receipts[0].effectiveDeadlineAt = 1810000;
      return current as T;
    } });
  await client.get(id);
  await client.extendRequest(id, "current-attempt", 1800);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, `/api/v4/workspace/projects/${id}/requests/current-attempt/extend`);
  assert.equal(client.peek(id)!.runtime.automatic!.receipts[0].deadlineAt, 10000);
  assert.equal(client.peek(id)!.runtime.automatic!.receipts[0].effectiveDeadlineAt, 1810000);
});

test("an uncertain extension retry reuses its exact request identity and never assumes additional time", async () => {
  const current = inFlightEnvelope(), bodies: unknown[] = [];
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      if (!init.method) return structuredClone(current) as T;
      bodies.push(JSON.parse(String(init.body))); throw new Error("Uncertain response");
    } });
  await client.get(id);
  await assert.rejects(client.extendRequest(id, "current-attempt", 3600), /Uncertain/);
  await assert.rejects(client.extendRequest(id, "current-attempt", 3600), /Uncertain/);
  assert.deepEqual(bodies[0], bodies[1]);
  assert.equal(client.peek(id)!.runtime.automatic!.receipts[0].effectiveDeadlineAt, 10000);
});

test("a stale transport poll cannot undo a confirmed extension at the same scientific revision", async () => {
  let current = inFlightEnvelope();
  const stale = structuredClone(current);
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      if (!init.method) return structuredClone(current) as T;
      current.runtime.automatic!.revision = 11;
      current.runtime.automatic!.receipts[0].effectiveDeadlineAt = 1810000;
      return structuredClone(current) as T;
    } });
  await client.get(id);
  await client.extendRequest(id, "current-attempt", 1800);
  current = stale;
  await client.get(id);
  assert.equal(client.peek(id)!.runtime.automatic!.revision, 11);
  assert.equal(client.peek(id)!.runtime.automatic!.receipts[0].effectiveDeadlineAt, 1810000);
});

test("paused, mismatched and invalid time-extension intents cannot send a request", async () => {
  const current = inFlightEnvelope(); current.runtime.busy = false;
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      assert.equal(init.method, undefined, "Only the explicit initial read is allowed"); return current as T;
    } });
  await client.get(id);
  await assert.rejects(client.extendRequest(id, "current-attempt", 1800), /not active/);
  await assert.rejects(client.extendRequest(id, "other-attempt", 1800), /not active/);
  await assert.rejects(client.extendRequest(id, "current-attempt", 2), /original time-extension amounts/);
});

function inFlightExecutionEnvelope(): V4WorkspaceEnvelope {
  return { draft: null, session: { id, revision: 7, terminal: null, stageId: "program_execution", activeAttemptId: null } as V4Session,
    runtime: { ...runtime(), busy: true, execution: { sessionId: id, revision: 3, runId: "run-1", status: "running", initiatedAt: 1000,
      startedAt: 1050, originalDeadlineAt: 1801000, deadlineAt: 1801000, effectiveDeadlineAt: 1801000, timeoutMs: 1800000,
      deadlineExtensions: [], deadlineDeliveries: [], scopeSha256: "a".repeat(64), receiptSha256: null, issues: [] } } };
}

test("original program time buttons send exact science and execution CAS without locally granting time", async () => {
  let current = inFlightExecutionEnvelope();
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(url: string, init: RequestInit = {}) => {
      if (!init.method) return structuredClone(current) as T;
      const body = JSON.parse(String(init.body)); calls.push({ url, body });
      assert.deepEqual(Object.keys(body).sort(), ["additionalSeconds", "expectedDeadlineAt", "expectedExecutionRevision", "expectedRevision", "requestId"]);
      assert.equal(body.expectedRevision, 7); assert.equal(body.expectedExecutionRevision, 3);
      assert.equal(body.expectedDeadlineAt, 1801000); assert.equal(body.additionalSeconds, 1800);
      assert.match(body.requestId, /^[a-f0-9-]{36}$/i);
      assert.equal(client.peek(id)!.runtime.execution!.effectiveDeadlineAt, 1801000, "no optimistic deadline mutation");
      current = structuredClone(current); current.runtime.execution!.revision = 5;
      current.runtime.execution!.deadlineAt = 3601000; current.runtime.execution!.effectiveDeadlineAt = 3601000;
      return structuredClone(current) as T;
    } });
  await client.get(id); await client.extendExecution(id, "run-1", 1800);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, `/api/v4/workspace/projects/${id}/executions/run-1/extend`);
  assert.equal(client.peek(id)!.runtime.execution!.originalDeadlineAt, 1801000);
  assert.equal(client.peek(id)!.runtime.execution!.effectiveDeadlineAt, 3601000);
  assert.equal(client.peek(id)!.session!.revision, 7);
});

test("an uncertain program extension retry reuses its exact intent and never assumes extra time", async () => {
  const current = inFlightExecutionEnvelope(), bodies: unknown[] = [];
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      if (!init.method) return structuredClone(current) as T;
      bodies.push(JSON.parse(String(init.body))); throw new Error("Uncertain execution extension response");
    } });
  await client.get(id);
  await assert.rejects(client.extendExecution(id, "run-1", 3600), /Uncertain/);
  await assert.rejects(client.extendExecution(id, "run-1", 3600), /Uncertain/);
  assert.deepEqual(bodies[0], bodies[1]); assert.equal(client.peek(id)!.runtime.execution!.effectiveDeadlineAt, 1801000);
  assert.equal(client.peek(id)!.runtime.execution!.revision, 3);
});

test("a stale execution poll cannot undo confirmed time or drop the run at the same scientific revision", async () => {
  let current = inFlightExecutionEnvelope(); const stale = structuredClone(current);
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      if (!init.method) return structuredClone(current) as T;
      current.runtime.execution!.revision = 5; current.runtime.execution!.deadlineAt = 3601000;
      current.runtime.execution!.effectiveDeadlineAt = 3601000; return structuredClone(current) as T;
    } });
  await client.get(id); await client.extendExecution(id, "run-1", 1800);
  current = stale; await client.get(id);
  assert.equal(client.peek(id)!.runtime.execution!.revision, 5);
  assert.equal(client.peek(id)!.runtime.execution!.effectiveDeadlineAt, 3601000);
  current = { ...stale, runtime: { ...stale.runtime, execution: null } }; await client.get(id);
  assert.equal(client.peek(id)!.runtime.execution!.revision, 5);
  assert.equal(client.peek(id)!.session!.revision, 7);
});

test("stopped, mismatched and malformed program extension intents never send a mutation", async () => {
  const current = inFlightExecutionEnvelope(); current.runtime.execution!.status = "cancelled";
  const client = createV4WorkspaceProjects({ workspacePath: () => "", active: async () => projectV4Draft(draft(), runtime()),
    read: async <T>(_url: string, init: RequestInit = {}) => {
      assert.equal(init.method, undefined); return structuredClone(current) as T;
    } });
  await client.get(id);
  await assert.rejects(client.extendExecution(id, "run-1", 1800), /not active/);
  await assert.rejects(client.extendExecution(id, "run-2", 1800), /not active/);
  await assert.rejects(client.extendExecution(id, "../run-1", 1800), /original time-extension amounts/);
  await assert.rejects(client.extendExecution(id, "run-1", 60), /original time-extension amounts/);
});
