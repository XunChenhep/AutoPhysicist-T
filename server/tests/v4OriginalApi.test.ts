import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { V4_POLICY } from "../src/v4/contract.js";
import { projectSessionSummary } from "../src/v4/workspaceViews.js";
import type { V4Attempt, V4Session, V4StageState } from "../src/v4/types.js";
import { fetchV4OriginalSession, getV4OriginalSnapshot, originalWorkspaceFetch, rememberV4OriginalSnapshot,
  submitV4OriginalText, v4OriginalCommand } from "../../src/v4OriginalApi.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";

const hash = "a".repeat(64);
const author = { id: "author-one", name: "Researcher", affiliation: "Institute", address: "", email: "", orcid: "", fund: "" };
function session(): V4Session {
  const stages = Object.fromEntries(WORKFLOW_DEFINITION.navigatorStages.map(stage => {
    const state: V4StageState = { status: stage.id === "reference_intake" ? "active" : "not_started", startedAt: null,
      requests: 0, acceptedArtifactIds: [], reason: null,
      calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 } };
    return [stage.id, state];
  }));
  return { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: `v4-${randomUUID()}`,
    revision: 1, definitionSha256: hash, workflowVersion: "test", artifactProtocolVersion: V4_POLICY.artifactProtocolVersion,
    budgetVersion: "test", stageProtocolId: "manual-research-v1", stageProtocolSha256: hash,
    manualProvider: { modelId: "test-manual", contextTokens: 262144, maxOutputTokens: 32768, safetyTokens: 16384 },
    createdAt: 1000, lastObservedAt: 2000, deadlineAt: 9999999999999, status: "ready", stageId: "reference_intake", stages,
    limits: structuredClone(V4_POLICY.limits), totalRequests: 0,
    usage: { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [], attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author",
    nextEligibleAt: 0, repairIssues: [], terminal: null };
}
function waiting(value = session(), attemptId = "waiting-attempt"): V4Session {
  const attempt: V4Attempt = { id: attemptId, commandKey: "saved-command", stageId: value.stageId, kind: "author", modelId: "test-manual",
    ownerId: "test", ownerPid: 1, status: "waiting_manual", inputFingerprint: "b".repeat(64), subject: { kind: "source_scope", artifactId: "seed" },
    startedAt: 2000, deadlineAt: 9999999999999, response: null, responseSha256: null, error: null,
    preparedInput: { protocolId: "manual-research-v1", protocolSha256: hash, prompt: "Exact saved prompt", promptSha256: "c".repeat(64),
      inputBytes: 18, inputTokenUpperBound: 18, contextTokens: 262144, maxOutputTokens: 32768, safetyTokens: 16384,
      estimateKind: "utf8_byte_upper_bound", readArtifactIds: [], sourceReceipts: [], responseTemplate: {} } };
  return { ...value, status: "paused", activeAttemptId: attempt.id, attempts: [attempt], totalRequests: 1 };
}
type Call = { url: string; method: string; body: unknown; init: RequestInit };
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
function metadata(value: V4Session, fields: Record<string, unknown> = {}) {
  return { sessionId: value.id, title: null, authors: [], archived: false, updatedAt: null, ...fields };
}
function registry(items: ReturnType<typeof metadata>[] = [], revision = 0) {
  return { schemaVersion: "v4-workspace-metadata-v1", revision, items, audit: [] };
}
function capture(t: TestContext, responder: (call: Call) => Promise<Response> | Response) {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) as unknown : null, init };
    calls.push(call);
    return responder(call);
  });
  return calls;
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

test("original API: bootstrap, list and session reads use v4-only passive transports and combine display metadata", async t => {
  const current = session();
  const mock = { ...session(), stageProtocolId: undefined };
  const display = metadata(current, { title: "User project title", authors: [author], updatedAt: 5000 });
  const calls = capture(t, call => {
    assert.equal(call.method, "GET");
    assert.equal(call.init.cache, "no-store");
    if (call.url === "/api/v4/workspace/config") return response({ models: [], settings: { workspacePath: "E:/test-workspace" }, runtime: {}, timeoutPolicy: {}, releaseContract: FRONTEND_RELEASE_CONTRACT });
    if (call.url === "/api/v4/sessions") return response({ sessions: [current, mock].map(projectSessionSummary), issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([display], 7));
    if (call.url === `/api/v4/workspace/metadata/${current.id}`) return response({ schemaVersion: "v4-workspace-metadata-v1", revision: 7, item: display });
    if (call.url === `/api/v4/sessions/${current.id}`) return response(current);
    throw new Error(`Unexpected transport: ${call.url}`);
  });
  const bootstrap = await (await originalWorkspaceFetch("/api/bootstrap")).json() as { sessions: Array<{ id: string; title: string }> };
  assert.deepEqual(bootstrap.sessions.map(item => item.id), [current.id]);
  assert.equal(bootstrap.sessions[0].title, "User project title");
  const loaded = await (await originalWorkspaceFetch(`/api/sessions/${current.id}`)).json() as { title: string; authors: unknown[]; workflowRevision: number };
  assert.equal(loaded.title, "User project title");
  assert.deepEqual(loaded.authors, [author]);
  assert.equal(loaded.workflowRevision, current.revision);
  await originalWorkspaceFetch("/api/sessions");
  assert.ok(calls.every(call => call.url.startsWith("/api/v4/") && call.method === "GET"));
  assert.ok(calls.every(call => !call.url.includes("commands") && !call.url.includes("manual-response")));
});

test("original API: all supported settings transports remain actual local settings requests", async t => {
  const calls = capture(t, call => response({ actualSettingsTransport: call.url }));
  const allowed = [
    { url: "/api/runtime?refresh=true", method: "GET" },
    { url: "/api/models", method: "POST", body: { models: [] } },
    { url: "/api/models/fetch", method: "POST", body: { baseUrl: "http://model.test" } },
    { url: "/api/models/scan-local", method: "POST", body: { baseUrl: "http://127.0.0.1:11434" } },
    { url: "/api/settings/workspace", method: "POST", body: { workspacePath: "E:/workspace" } },
  ];
  for (const item of allowed) {
    const init = { method: item.method, ...(item.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(item.body) } : {}) };
    const actual = await originalWorkspaceFetch(item.url, init);
    assert.equal((await actual.json() as { actualSettingsTransport: string }).actualSettingsTransport, item.url);
  }
  assert.deepEqual(calls.map(({ url, method, body }) => ({ url, method, body })), allowed.map(item => ({ url: item.url, method: item.method, body: item.body ?? null })));
});

test("original API: unknown legacy scientific actions never reach a legacy server or model", async t => {
  const current = session();
  const calls = capture(t, () => { throw new Error("No transport should occur."); });
  for (const url of ["/api/sessions", `/api/sessions/${current.id}/workflow/step`, `/api/sessions/${current.id}/workflow/run-program`,
    `/api/sessions/${current.id}/messages/stream`, "/api/arxiv/search", "/api/programs/run"]) {
    await assert.rejects(originalWorkspaceFetch(url, { method: "POST", body: "{}" }), /not connected|disabled/i);
  }
  assert.equal(calls.length, 0);
});

test("original API: foreign absolute and protocol-relative URLs cannot exploit a settings pathname allowlist", async t => {
  const calls = capture(t, () => response({ shouldNotForward: true }));
  for (const url of ["https://foreign.test/api/models", "//foreign.test/api/settings/workspace", "http://foreign.test/api/bootstrap"]) {
    await assert.rejects(originalWorkspaceFetch(url, { method: "POST", body: "{}" }));
  }
  assert.equal(calls.length, 0);
});

test("original API: read methods cannot recover, pause, submit or advance a research session", async t => {
  const current = waiting();
  rememberV4OriginalSnapshot(current);
  const calls = capture(t, call => {
    if (call.method !== "GET") return response(current);
    if (call.url.includes("/workspace/metadata/")) return response({ revision: 0, item: metadata(current) });
    return response(current);
  });
  for (const suffix of ["/auto-research/resume", "/auto-research", "/messages", "/workflow/turn"]) {
    try { await originalWorkspaceFetch(`/api/sessions/${current.id}${suffix}`, { method: "GET", body: JSON.stringify({ autoResearchEnabled: false, content: "continue" }) }); }
    catch { /* Rejecting a read of an action-only endpoint is expected. */ }
  }
  assert.equal(calls.filter(call => call.method !== "GET").length, 0);
  assert.deepEqual(getV4OriginalSnapshot(current.id), current);
});

test("original API: title and author edits use independent workspace CAS revisions and exact original author fields", async t => {
  const current = session();
  let metadataRevision = 11;
  let title = "Original title";
  let authors: typeof author[] = [];
  const calls = capture(t, call => {
    if (call.url === "/api/v4/workspace/metadata") return response(registry([metadata(current, { title, authors })], metadataRevision));
    if (call.url === `/api/v4/workspace/metadata/${current.id}`) {
      if (call.method === "PATCH") {
        const body = call.body as { expectedRevision: number; title?: string; authors?: typeof author[] };
        assert.equal(body.expectedRevision, metadataRevision++);
        if (body.title !== undefined) title = body.title;
        if (body.authors !== undefined) authors = body.authors;
        return response(registry([metadata(current, { title, authors })], metadataRevision));
      }
      return response({ revision: metadataRevision, item: metadata(current, { title, authors }) });
    }
    if (call.url === `/api/v4/sessions/${current.id}`) return response(current);
    throw new Error(`Unexpected transport ${call.url}`);
  });
  await originalWorkspaceFetch(`/api/sessions/${current.id}`, { method: "PATCH", body: JSON.stringify({ title: "Renamed project" }) });
  await originalWorkspaceFetch(`/api/sessions/${current.id}/authors`, { method: "PUT", body: JSON.stringify({ authors: [author] }) });
  assert.deepEqual(calls.filter(call => call.method === "PATCH").map(call => call.body), [
    { title: "Renamed project", expectedRevision: 11 }, { authors: [author], expectedRevision: 12 },
  ]);
  assert.ok(calls.filter(call => call.method !== "GET").every(call => call.url.includes("/workspace/metadata/")));
  assert.deepEqual(getV4OriginalSnapshot(current.id), current);
});

test("original API: a workspace CAS conflict is surfaced once without hidden retry or a scientific command", async t => {
  const current = session();
  const calls = capture(t, call => call.method === "GET" ? response(registry([], 4)) : response({ error: "Workspace metadata changed. Refresh." }, 409));
  await assert.rejects(originalWorkspaceFetch(`/api/sessions/${current.id}`, { method: "PATCH", body: JSON.stringify({ title: "Stale edit" }) }), /changed/);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].body, { title: "Stale edit", expectedRevision: 4 });
});

test("original API: single and all-project deletion controls issue recoverable archive requests with explicit IDs only", async t => {
  const first = session(); const second = session();
  const calls = capture(t, call => {
    if (call.url === "/api/v4/sessions") return response({ sessions: [first, second].map(projectSessionSummary), issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([], 3));
    if (call.url === "/api/v4/workspace/archive") return response(registry([], 4));
    throw new Error(`Unexpected transport ${call.url}`);
  });
  await originalWorkspaceFetch(`/api/sessions/${first.id}`, { method: "DELETE" });
  await originalWorkspaceFetch("/api/sessions", { method: "DELETE" });
  assert.deepEqual(calls.filter(call => call.method === "POST").map(call => call.body), [
    { sessionIds: [first.id], archived: true, expectedRevision: 3 },
    { sessionIds: [first.id, second.id], archived: true, expectedRevision: 3 },
  ]);
  assert.ok(calls.every(call => call.method !== "DELETE" && !call.url.includes("commands")));
});

test("original API: an empty project list makes delete-all a passive no-op", async t => {
  const calls = capture(t, call => call.url === "/api/v4/sessions" ? response({ sessions: [], issues: [] }) : response(registry()));
  const result = await originalWorkspaceFetch("/api/sessions", { method: "DELETE" });
  assert.equal(result.ok, true);
  assert.ok(calls.every(call => call.method === "GET"));
});

test("original API: late lower-revision reads cannot roll back the cached or displayed research snapshot", async t => {
  const current = session();
  const old = structuredClone(current);
  const newer = { ...structuredClone(current), revision: 9, lastObservedAt: 9000, totalRequests: 7 };
  const slow = deferred<Response>();
  let reads = 0;
  capture(t, call => {
    if (call.url.includes("/workspace/metadata/")) return response({ revision: 0, item: metadata(current) });
    if (call.url === `/api/v4/sessions/${current.id}`) return ++reads === 1 ? slow.promise : response(newer);
    throw new Error(`Unexpected transport ${call.url}`);
  });
  const firstRead = fetchV4OriginalSession(current.id);
  const secondRead = await fetchV4OriginalSession(current.id);
  slow.resolve(response(old));
  const late = await firstRead;
  assert.equal(secondRead.workflowRevision, 9);
  assert.equal(late.workflowRevision, 9);
  assert.equal(getV4OriginalSnapshot(current.id)?.revision, 9);
});

test("original API: wrong-session responses cannot contaminate another session cache", async t => {
  const expected = session(); const foreign = session();
  capture(t, call => call.url.includes("/workspace/metadata/") ? response({ revision: 0, item: metadata(expected) }) : response(foreign));
  await assert.rejects(fetchV4OriginalSession(expected.id));
  assert.equal(getV4OriginalSnapshot(expected.id), null);
  assert.equal(getV4OriginalSnapshot(foreign.id), null);
});

test("original API: response metadata for a different project is rejected instead of projected onto the requested science", async t => {
  const current = session(); const foreign = session();
  capture(t, call => call.url.includes("/workspace/metadata/") ? response({ revision: 0, item: metadata(foreign, { title: "Foreign title" }) }) : response(current));
  await assert.rejects(fetchV4OriginalSession(current.id));
});

test("original API: manual JSON submission preserves exact bytes and reuses its request identity after uncertain transport", async t => {
  const current = waiting();
  rememberV4OriginalSnapshot(current);
  const content = '  {"equation":"\\\\alpha", "value":-0}\r\n';
  const calls = capture(t, call => {
    if (call.method === "POST") throw new TypeError("Connection failed after request upload; acceptance unknown.");
    throw new Error("A retry must not silently select another attempt through a fresh read.");
  });
  await assert.rejects(submitV4OriginalText(current.id, content), /acceptance unknown/);
  await assert.rejects(submitV4OriginalText(current.id, content), /acceptance unknown/);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, `/api/v4/sessions/${current.id}/manual-response`);
  assert.deepEqual(calls[0].body, calls[1].body);
  const body = calls[0].body as Record<string, unknown>;
  assert.equal(body.response, content);
  assert.equal(body.attemptId, current.activeAttemptId);
  assert.equal(body.inputFingerprint, current.attempts[0].inputFingerprint);
  assert.equal(body.promptSha256, current.attempts[0].preparedInput?.promptSha256);
  assert.equal(typeof body.requestId, "string");
  assert.equal(Object.keys(body).length, 5);
  assert.deepEqual(getV4OriginalSnapshot(current.id), current);
});

test("original API: identical JSON on a new explicitly shown attempt cannot reuse the old attempt binding or idempotency identity", async t => {
  const current = waiting();
  rememberV4OriginalSnapshot(current);
  const calls = capture(t, () => { throw new TypeError("Uncertain transport."); });
  await assert.rejects(submitV4OriginalText(current.id, "{}"));
  const next = waiting({ ...current, revision: current.revision + 1 }, "next-waiting-attempt");
  next.attempts[0].inputFingerprint = "d".repeat(64);
  next.attempts[0].preparedInput!.promptSha256 = "e".repeat(64);
  rememberV4OriginalSnapshot(next);
  await assert.rejects(submitV4OriginalText(current.id, "{}"));
  const before = calls[0].body as Record<string, unknown>;
  const after = calls[1].body as Record<string, unknown>;
  assert.notEqual(before.requestId, after.requestId);
  assert.equal(after.attemptId, next.activeAttemptId);
  assert.equal(after.inputFingerprint, "d".repeat(64));
  assert.equal(after.promptSha256, "e".repeat(64));
});

test("original API: arbitrary chat on an idle project does not create an API request or advance science", async t => {
  const current = session();
  rememberV4OriginalSnapshot(current);
  const calls = capture(t, () => { throw new Error("No fetch expected."); });
  await assert.rejects(submitV4OriginalText(current.id, "Please derive a result"), /Manual API mode/);
  assert.equal(calls.length, 0);
});

test("original API: the retired acquisition-off transport fails locally without any request", async t => {
  const current = session(); rememberV4OriginalSnapshot(current);
  const calls = capture(t, () => { throw new Error("Disabled acquisition must not dispatch."); });
  await assert.rejects(originalWorkspaceFetch(`/api/sessions/${current.id}/external-data-acquisition`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ externalDataAcquisitionEnabled: false }),
  }), /always available.*cannot be turned off/);
  assert.equal(calls.length, 0);
});

test("original API: an explicit Continue sends one bound v4 command followed by passive display reads", async t => {
  const current = session();
  rememberV4OriginalSnapshot(current);
  const after = { ...current, revision: 2 };
  const calls = capture(t, call => call.url.includes("/workspace/metadata/") ? response({ revision: 0, item: metadata(current) }) : response(after));
  await v4OriginalCommand(current.id, "continue");
  const writes = calls.filter(call => call.method !== "GET");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].url, `/api/v4/sessions/${current.id}/commands`);
  assert.equal((writes[0].body as { action: string }).action, "continue");
  assert.equal(typeof (writes[0].body as { requestId: unknown }).requestId, "string");
  assert.equal(getV4OriginalSnapshot(current.id)?.revision, 2);
});

test("original API: exact chat aliases prepare or recover one request and are never submitted as scientific JSON", async t => {
  for (const [content, expected] of [["1", "continue"], [" Continue ", "continue"], ["继续", "continue"], ["Resume", "recover"], ["Recover", "recover"]]) await t.test(content, async sub => {
    const current = session(); rememberV4OriginalSnapshot(current);
    const calls = capture(sub, call => call.url.includes("/workspace/metadata/") ? response({ revision: 0, item: metadata(current) }) : response({ ...current, revision: 2 }));
    await submitV4OriginalText(current.id, content);
    const writes = calls.filter(call => call.method !== "GET");
    assert.equal(writes.length, 1); assert.equal(writes[0].url, `/api/v4/sessions/${current.id}/commands`);
    assert.equal((writes[0].body as { action: string }).action, expected);
  });
});

test("original API: late old metadata cannot replace saved authors and title even when its scientific snapshot is newer", async t => {
  const current = session();
  const newerScience = { ...current, revision: 9, lastObservedAt: 9000 };
  const slowMetadata = deferred<Response>();
  let sourceReads = 0; let metadataReads = 0;
  capture(t, call => {
    if (call.url === `/api/v4/sessions/${current.id}`) return response(++sourceReads === 1 ? newerScience : current);
    if (call.url === `/api/v4/workspace/metadata/${current.id}`) return ++metadataReads === 1 ? slowMetadata.promise
      : response({ revision: 101, item: metadata(current, { title: "Saved title", authors: [author], updatedAt: 5000 }) });
    throw new Error(`Unexpected transport ${call.url}`);
  });
  const lateRead = fetchV4OriginalSession(current.id);
  const savedView = await fetchV4OriginalSession(current.id);
  slowMetadata.resolve(response({ revision: 100, item: metadata(current, { title: "Old title", authors: [], updatedAt: 4000 }) }));
  const lateView = await lateRead;
  assert.equal(savedView.title, "Saved title");
  assert.equal(lateView.workflowRevision, 9, "Scientific progress remains independently monotonic.");
  assert.equal(lateView.title, "Saved title");
  assert.deepEqual(lateView.authors, [author]);
});

test("original API: an old in-flight project list cannot undo metadata adopted from a completed save", async t => {
  const current = session();
  const slowRegistry = deferred<Response>();
  let registryReads = 0;
  const calls = capture(t, call => {
    if (call.url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary(current)], issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return ++registryReads === 1 ? slowRegistry.promise
      : response(registry([metadata(current, { title: "Before edit" })], 202));
    if (call.url === `/api/v4/workspace/metadata/${current.id}`) return call.method === "PATCH"
      ? response(registry([metadata(current, { title: "After save", authors: [author], updatedAt: 5000 })], 203))
      : response({ revision: 203, item: metadata(current, { title: "After save", authors: [author], updatedAt: 5000 }) });
    if (call.url === `/api/v4/sessions/${current.id}`) return response(current);
    throw new Error(`Unexpected transport ${call.url}`);
  });
  const oldList = originalWorkspaceFetch("/api/sessions");
  await originalWorkspaceFetch(`/api/sessions/${current.id}`, { method: "PATCH", body: JSON.stringify({ title: "After save", authors: [author] }) });
  slowRegistry.resolve(response(registry([metadata(current, { title: "Before edit", authors: [] })], 201)));
  const projected = await (await oldList).json() as Array<{ title: string }>;
  assert.equal(projected[0].title, "After save");
  assert.deepEqual(calls.filter(call => call.method !== "GET").map(call => call.body), [{ title: "After save", authors: [author], expectedRevision: 202 }]);
});

test("original API: a newer single-project metadata receipt survives an older full registry response", async t => {
  const current = session();
  capture(t, call => {
    if (call.url === `/api/v4/workspace/metadata/${current.id}`) return response({ revision: 302, item: metadata(current, { title: "New per-project title" }) });
    if (call.url === `/api/v4/sessions/${current.id}`) return response(current);
    if (call.url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary(current)], issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([metadata(current, { title: "Stale registry title" })], 301));
    throw new Error(`Unexpected transport ${call.url}`);
  });
  assert.equal((await fetchV4OriginalSession(current.id)).title, "New per-project title");
  const listing = await (await originalWorkspaceFetch("/api/sessions")).json() as Array<{ title: string }>;
  assert.equal(listing[0].title, "New per-project title");
});

test("original API: archived paused manual requests stay visible using only passive reads and unchanged scientific summary schemas", async t => {
  const current = waiting();
  const before = JSON.stringify(current);
  const calls = capture(t, call => {
    if (call.url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary(current)], issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([metadata(current, { title: "Active archived project", archived: true })], 401));
    if (call.url === `/api/v4/sessions/${current.id}`) return response(current);
    throw new Error(`Unexpected transport ${call.url}`);
  });
  const listing = await (await originalWorkspaceFetch("/api/sessions")).json() as Array<{ id: string; v4Summary: { status: string } }>;
  assert.equal(listing.length, 1);
  assert.equal(listing[0].id, current.id);
  assert.equal(listing[0].v4Summary.status, "paused");
  assert.equal(getV4OriginalSnapshot(current.id)?.activeAttemptId, current.activeAttemptId);
  assert.ok(calls.every(call => call.method === "GET"));
  assert.equal(calls.filter(call => call.url === `/api/v4/sessions/${current.id}`).length, 1);
  assert.equal(Object.hasOwn(projectSessionSummary(current), "activeAttemptId"), false, "No scientific DTO or protocol schema was changed.");
  assert.equal(JSON.stringify(current), before);
});

test("original API: archived idle projects remain hidden without becoming cancelled or consuming a request", async t => {
  const current = session();
  const calls = capture(t, call => {
    if (call.url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary(current)], issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([metadata(current, { archived: true })], 501));
    if (call.url === `/api/v4/sessions/${current.id}`) return response(current);
    throw new Error(`Unexpected transport ${call.url}`);
  });
  assert.deepEqual(await (await originalWorkspaceFetch("/api/sessions")).json(), []);
  assert.ok(calls.every(call => call.method === "GET"));
  assert.deepEqual(getV4OriginalSnapshot(current.id), current);
});

test("original API: stale archived detail reads cannot hide work whose compact listing already reports a newer revision", async t => {
  const current = session();
  capture(t, call => {
    if (call.url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary({ ...current, revision: 5, status: "paused" })], issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([metadata(current, { archived: true })], 601));
    if (call.url === `/api/v4/sessions/${current.id}`) return response(current);
    throw new Error(`Unexpected transport ${call.url}`);
  });
  await assert.rejects(originalWorkspaceFetch("/api/sessions"), /older than its listing/);
});

test("original API: an old archived list cannot undo a newer restore receipt", async t => {
  const current = session();
  const slow = deferred<Response>();
  let reads = 0;
  const calls = capture(t, call => {
    if (call.url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary(current)], issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return ++reads === 1 ? slow.promise : response(registry([metadata(current, { archived: false })], 702));
    throw new Error(`No archived detail or mutation expected: ${call.url}`);
  });
  const older = originalWorkspaceFetch("/api/sessions");
  assert.equal((await (await originalWorkspaceFetch("/api/sessions")).json() as unknown[]).length, 1);
  slow.resolve(response(registry([metadata(current, { archived: true })], 701)));
  assert.equal((await (await older).json() as unknown[]).length, 1);
  assert.ok(calls.every(call => call.method === "GET"));
});

test("original API: metadata changes during an archived detail check abort the stale list instead of hiding a restored project", async t => {
  const current = session();
  const slowDetail = deferred<Response>();
  let listReads = 0;
  capture(t, call => {
    if (call.url === "/api/v4/sessions") return response({ sessions: [projectSessionSummary(current)], issues: [] });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([metadata(current, { archived: ++listReads === 1 })], listReads === 1 ? 801 : 802));
    if (call.url === `/api/v4/sessions/${current.id}`) return slowDetail.promise;
    throw new Error(`Unexpected transport ${call.url}`);
  });
  const stale = originalWorkspaceFetch("/api/sessions");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await (await originalWorkspaceFetch("/api/sessions")).json() as unknown[]).length, 1);
  slowDetail.resolve(response(current));
  await assert.rejects(stale, /metadata changed while checking archived/);
});

test("original API: initial draft and session lists run concurrently with the same read-only cancellation signal", async t => {
  const draftSeen = deferred<void>(), abort = new AbortController();
  const calls = capture(t, async call => {
    assert.equal(call.method, "GET"); assert.equal(call.init.signal, abort.signal);
    if (call.url === "/api/v4/workspace/config") return response({ models: [], settings: { workspacePath: "E:/synthetic" },
      runtime: {}, timeoutPolicy: {}, releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true });
    if (call.url === "/api/v4/workspace/metadata") return response(registry([], 900));
    if (call.url === "/api/v4/workspace/projects") { draftSeen.resolve(); return response({ drafts: [] }); }
    if (call.url === "/api/v4/sessions") {
      let timer: NodeJS.Timeout | undefined;
      try { await Promise.race([draftSeen.promise, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Draft listing was incorrectly serialized")), 2000); })]); }
      finally { clearTimeout(timer); }
      return response({ sessions: [], issues: [] });
    }
    throw new Error(`Unexpected request ${call.url}`);
  });
  const result = await (await originalWorkspaceFetch("/api/bootstrap", { signal: abort.signal })).json() as { sessions: unknown[] };
  assert.deepEqual(result.sessions, []); assert.equal(calls.length, 4);
});
