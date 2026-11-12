// M14a/b page wiring only. All transport answers and records are synthetic; no HTTP
// server, model, old data root, or scientific record is opened or changed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { V4Session } from "../../../src/v4/types.js";
import { WORKFLOW_DEFINITION } from "../../../src/generated/workflowDefinition.generated.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import { V4OriginalArtifacts } from "../../../../src/V4OriginalTools.js";
import { LegacyFrozenBanner, LegacyLinkedRunEntry, LegacyLinkedRunPreviewContents } from "../../../../src/lightweight/LegacyLinkedRun.js";
import {
  attachLegacyStorage, clearLegacyStorage, createLegacyClient, legacyStorageFor, LegacyLinkedRunCreatedError,
  rememberLegacyStorageReply, savedLegacyBoundaries, type LegacyLinkPreview, type LegacyStorageMetadata,
} from "../../../../src/lightweight/legacyClient.js";
import type { LightweightSession } from "../../../../src/lightweight/projection.js";
import type { ResearchSession } from "../../../../src/types.js";
import { RELEASE_REQUEST_HEADER } from "../../../../src/releaseRequest.js";
import { ApiRequestError } from "../../../../src/api.js";
import { fetchV4OriginalSession, getV4OriginalSnapshot, originalWorkspaceFetch } from "../../../../src/v4OriginalApi.js";

(globalThis as { React?: unknown }).React = React;
const ID = "v4-00000000-0000-4000-8000-000000000014";
const NEXT = "lw-00000000-0000-4000-8000-000000000014";
const source = { rootKey: "synthetic-old", sessionId: ID, revision: 51, wireSha256: "a".repeat(64) };
const metadata: LegacyStorageMetadata = { ...source, storageReadOnly: true, limits: [{ kind: "artifact_sha", path: "sessions/source.json", message: "Stored digest disagrees; original bytes retained." }], originalErrors: ["Historical recovery suggestion, verbatim."] };
const BASE = `/api/v4/lightweight/legacy/${source.rootKey}/tasks/${ID}`;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const next = { id: NEXT, lwProjection: { machine: { kind: "waiting_user", reason: "linked_run_created" }, runConfig: { auto: false }, deliveries: [] } } as unknown as LightweightSession;
const accounting = { requestsSent: 7, callRecords: 9, inputTokens: null, outputTokens: null, callsWithoutUsage: 7,
  historicalUsageUnknown: true, cost: null, currency: null, elapsedMs: null, unknown: { cost: ["Historical usage is unknown."], time: ["Historical active time is unknown."] } };
function previewFixture(): LegacyLinkPreview {
  return { legacy: { ...source }, origin: { taskId: ID, title: "Synthetic old task", busy: false, machine: null },
    boundary: { stageId: "evidence_synthesis", stageNumber: 21, label: "Evidence Synthesis" }, cutoff: null,
    inheritedStages: [{ stageId: "evidence_synthesis", stageNumber: 21, label: "Evidence Synthesis", deliveredInTask: ID,
      deliveredAt: null, incomplete: true, definitionVersion: "historical", releaseFingerprint: null, model: null, author: "synthetic-author",
      paths: { delivery: null, body: "inherited/stages/21-evidence_synthesis/record.json", researchNote: null, issuesAndRevisions: null, files: [], presentation: null },
      localNotes: [{ kind: "historical_status", text: "Historical: old flow undetermined, not executed or in progress (active)." },
        { kind: "historical_reason", text: "Historical engine stage record; author not separately recorded. Verbatim: synthetic reason <unchanged>." }], status: "historical judgement, to be re-checked" }],
    limits: [{ kind: "sha_mismatch", path: "inherited/source.json", detail: "Stored hash disagrees; bytes kept unchanged." }],
    afterBoundary: { stages: ["manuscript_draft"], calls: 2, files: 3, records: [] },
    consumption: { origin: { ...accounting, taskId: ID, requestLimit: null, roundCap: null, writingReserveRequests: null }, originInherited: null, cumulative: { ...accounting } },
    newRun: { modelId: null, requestLimit: null, roundCap: 8, writingReserveRequests: null, stopAfterStageId: null, auto: false, reviewerModelId: null, execution: null },
    researchNoteAtBoundary: null, anchor: null, userGoal: null, files: 6, bytes: 1000,
    historical: "Every judgement of these old records is historical, to be re-checked.", afterCreation: "The new task waits for the user, Auto off; no call is sent." };
}
function oldFixture(): V4Session {
  const stages = Object.fromEntries(WORKFLOW_DEFINITION.forwardWorkflow.stages.map(item => [item.id, { status: "not_started", reason: null, startedAt: null, acceptedArtifactIds: [] }]));
  Object.assign(stages.reference_intake, { status: "failed", reason: "Synthetic old adverse reason." });
  Object.assign(stages.source_resolution_digest, { status: "active", startedAt: 1 });
  Object.assign(stages.final_report, { status: "not_executed", reason: "Historical terminal record." });
  return { id: ID, revision: 51, artifacts: [
    { id: "synthetic-a", stageId: "reference_intake", kind: "reference_intake", author: "synthetic-author", sha256: "b".repeat(64) },
    { id: "synthetic-b", stageId: "reference_intake", kind: "repair_record", author: "synthetic-author", sha256: "c".repeat(64) },
  ], attempts: [], stages, terminal: null, forwardCompletion: null } as unknown as V4Session;
}
function adapterFixture(): V4Session {
  return { ...oldFixture(), schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation",
    stageProtocolId: "manual-research-v1", stageId: "reference_intake", status: "paused", createdAt: 1, lastObservedAt: 2,
    totalRequests: 3, activeAttemptId: null, activeCommandKey: null, commands: [], deadlineAt: 100,
    limits: { taskRequests: 100, stageMs: 1000 },
    stages: Object.fromEntries(WORKFLOW_DEFINITION.navigatorStages.map(item => [item.id,
      { status: item.id === "reference_intake" ? "failed" : "not_started", reason: item.id === "reference_intake" ? "Synthetic original adverse reason." : null,
        startedAt: null, acceptedArtifactIds: [] }])) } as unknown as V4Session;
}

test("UI-14 frozen banner is read-only, with historical limits and verbatim errors; draft has no conversion or start control", () => {
  clearLegacyStorage();
  rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata });
  const html = renderToStaticMarkup(React.createElement(LegacyFrozenBanner, { sessionId: ID, sourceRevision: 51 }));
  assert.match(html, /role="status"/);
  assert.match(html, /frozen and read-only/);
  assert.match(html, /Viewing, exports and request-package exports remain available/);
  assert.match(html, /Create linked run from here…/);
  assert.match(html, /Stored digest disagrees; original bytes retained\./);
  assert.match(html, /Original recorded error \(verbatim\): Historical recovery suggestion, verbatim\./);
  assert.doesNotMatch(html, /<button|<a /);
  const draft = renderToStaticMarkup(React.createElement(LegacyFrozenBanner, { sessionId: ID, draft: true }));
  assert.match(draft, /no saved stage boundary/);
  assert.match(draft, /cannot be started or converted/);
  assert.doesNotMatch(draft, /<button|<a /);
  clearLegacyStorage();
});

test("workspace legacyStorage is a cloned projection-only key bound to exactly the shown id/revision", () => {
  clearLegacyStorage();
  const reply = { session: { id: ID, revision: 51 }, legacyStorage: structuredClone(metadata) };
  rememberLegacyStorageReply(reply);
  reply.legacyStorage.originalErrors[0] = "mutated outside held view";
  const original = { id: ID, workflowRevision: 51 } as ResearchSession;
  const projected = attachLegacyStorage(original);
  assert.deepEqual(projected.legacyStorage, metadata);
  assert.equal("legacyStorage" in original, false);
  projected.legacyStorage!.originalErrors.push("local mutation");
  assert.deepEqual(legacyStorageFor(ID, 51), metadata);
  assert.equal(attachLegacyStorage({ id: ID, workflowRevision: 50 } as ResearchSession).legacyStorage, undefined);
  clearLegacyStorage();
});

test("current multi-root ambiguity clears every cached revision of its id, preserves normal science and requires a fresh roots lookup", async () => {
  clearLegacyStorage();
  rememberLegacyStorageReply({ session: { id: ID, revision: 50 }, legacyStorage: { ...metadata, revision: 50 } });
  rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata });
  const otherId = "v4-00000000-0000-4000-8000-000000000099";
  const other = { ...metadata, sessionId: otherId };
  rememberLegacyStorageReply({ session: { id: otherId, revision: 51 }, legacyStorage: other });
  const session = oldFixture(), before = JSON.stringify(session);
  const reply = { session, legacyStorageAmbiguity: { sessionId: ID, rootKeys: ["one", "two"], storageReadOnly: true } };
  const replyBefore = JSON.stringify(reply);
  rememberLegacyStorageReply(reply);
  assert.equal(legacyStorageFor(ID, 50), null);
  assert.equal(legacyStorageFor(ID, 51), null);
  assert.equal(legacyStorageFor(ID), null);
  assert.deepEqual(legacyStorageFor(otherId, 51), other, "only the ambiguous id is invalidated");
  assert.equal(JSON.stringify(session), before);
  assert.equal(JSON.stringify(reply), replyBefore);
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const client = createLegacyClient({ fetch: async (url, init = {}) => { calls.push({ url, init });
    return json({ storageReadOnly: true, roots: [{ key: "one" }, { key: "two" }],
      locations: ["one", "two"].map(rootKey => ({ rootKey, sessionId: ID, revisions: [50, 51] })) }); } });
  await assert.rejects(client.locate(ID, 51), /more than one root; no source was guessed/);
  assert.deepEqual(calls.map(call => call.url), ["/api/v4/lightweight/legacy/roots"]);
  assert.ok(calls.every(call => (call.init.method ?? "GET") === "GET" && call.init.body === undefined));
  clearLegacyStorage();
});

test("a valid ambiguity error directory clears held source without requiring a readable normal session", () => {
  clearLegacyStorage();
  rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata });
  rememberLegacyStorageReply({ code: "historical_source_ambiguous", legacyStorageAmbiguity: { sessionId: ID, rootKeys: ["one", "two"], storageReadOnly: true } });
  assert.equal(legacyStorageFor(ID), null);
});

test("single-source metadata and multi-root ambiguity together are rejected; neither source is adopted", () => {
  clearLegacyStorage();
  rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata });
  assert.throws(() => rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata,
    legacyStorageAmbiguity: { sessionId: ID, rootKeys: ["one", "two"], storageReadOnly: true } }), /ambiguity conflicts/);
  assert.equal(legacyStorageFor(ID), null);
});

test("an auxiliary lookup I/O error invalidates all held revisions without changing normal science, and location must read roots again", async () => {
  clearLegacyStorage();
  rememberLegacyStorageReply({ session: { id: ID, revision: 50 }, legacyStorage: { ...metadata, revision: 50 } });
  rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata });
  const session = oldFixture(), before = JSON.stringify(session);
  const reply = { session, legacyStorageLookupError: { sessionId: ID, storageReadOnly: true, error: "Synthetic EIO while reading the auxiliary root." } };
  const replyBefore = JSON.stringify(reply);
  rememberLegacyStorageReply(reply, ID);
  assert.equal(legacyStorageFor(ID, 50), null);
  assert.equal(legacyStorageFor(ID, 51), null);
  assert.equal(JSON.stringify(session), before);
  assert.equal(JSON.stringify(reply), replyBefore);
  const calls: string[] = [];
  const client = createLegacyClient({ fetch: async (url, init = {}) => {
    calls.push(url); assert.equal(init.method ?? "GET", "GET"); assert.equal(init.body, undefined);
    return json({ error: "Synthetic roots I/O error." }, 500);
  } });
  await assert.rejects(client.locate(ID, 51), /Synthetic roots I\/O error/);
  assert.deepEqual(calls, ["/api/v4/lightweight/legacy/roots"]);
});

for (const kind of ["ambiguity", "lookup-error"] as const) test(`a foreign URL-bound ${kind} directory does not invalidate either task's held source`, () => {
  clearLegacyStorage();
  const otherId = "v4-00000000-0000-4000-8000-000000000099", other = { ...metadata, sessionId: otherId };
  rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata });
  rememberLegacyStorageReply({ session: { id: otherId, revision: 51 }, legacyStorage: other });
  const directory = kind === "ambiguity" ? { legacyStorageAmbiguity: { sessionId: otherId, rootKeys: ["one", "two"], storageReadOnly: true } }
    : { legacyStorageLookupError: { sessionId: otherId, storageReadOnly: true, error: "Synthetic lookup error." } };
  assert.throws(() => rememberLegacyStorageReply(directory, ID), /conflicts with the source identity/);
  assert.deepEqual(legacyStorageFor(ID, 51), metadata);
  assert.deepEqual(legacyStorageFor(otherId, 51), other);
  clearLegacyStorage();
});

test("single-root metadata is also bound to the requested project id before being adopted", () => {
  clearLegacyStorage();
  assert.throws(() => rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata }, "v4-00000000-0000-4000-8000-000000000099"), /invalid source identity/);
  assert.equal(legacyStorageFor(ID), null);
});

for (const change of ["foreign-session", "id", "error", "read-only", "coexisting-source"] as const)
  test(`invalid auxiliary lookup directory ${change} refuses without changing normal science or choosing a root`, () => {
    clearLegacyStorage();
    const session = oldFixture(), before = JSON.stringify(session);
    const directory: Record<string, unknown> = { sessionId: ID, storageReadOnly: true, error: "Synthetic EIO." };
    if (change === "foreign-session") directory.sessionId = "v4-00000000-0000-4000-8000-000000000099";
    if (change === "id") directory.sessionId = "../task";
    if (change === "error") directory.error = 5;
    if (change === "read-only") directory.storageReadOnly = false;
    assert.throws(() => rememberLegacyStorageReply({ session, legacyStorageLookupError: directory,
      ...(change === "coexisting-source" ? { legacyStorage: metadata } : {}) }, ID), /storage lookup error/);
    assert.equal(legacyStorageFor(ID), null);
    assert.equal(JSON.stringify(session), before);
  });

test("a normal successful envelope with no storage metadata or uncertainty directory never fabricates a source", () => {
  clearLegacyStorage();
  const session = oldFixture(), before = JSON.stringify(session);
  rememberLegacyStorageReply({ session }, ID);
  assert.equal(legacyStorageFor(ID), null);
  assert.equal(JSON.stringify(session), before);
});

for (const change of ["foreign-session", "id", "root", "duplicate", "one-root", "roots-type", "read-only"] as const)
  test(`invalid historical ambiguity ${change} is rejected without guessing a root or modifying the normal session`, () => {
    clearLegacyStorage();
    const session = oldFixture(), before = JSON.stringify(session);
    const ambiguity: Record<string, unknown> = { sessionId: ID, rootKeys: ["one", "two"], storageReadOnly: true };
    if (change === "foreign-session") ambiguity.sessionId = "v4-00000000-0000-4000-8000-000000000099";
    if (change === "id") ambiguity.sessionId = "../task";
    if (change === "root") ambiguity.rootKeys = ["one", "../two"];
    if (change === "duplicate") ambiguity.rootKeys = ["one", "one"];
    if (change === "one-root") ambiguity.rootKeys = ["one"];
    if (change === "roots-type") ambiguity.rootKeys = "one,two";
    if (change === "read-only") ambiguity.storageReadOnly = false;
    assert.throws(() => rememberLegacyStorageReply({ session, legacyStorageAmbiguity: ambiguity }), /storage ambiguity/);
    assert.equal(legacyStorageFor(ID), null);
    assert.equal(JSON.stringify(session), before);
  });

for (const change of ["id", "revision", "root", "digest", "limits", "errors"] as const) test(`historical workspace metadata rejects mismatched ${change}`, () => {
  clearLegacyStorage();
  const bad: Record<string, unknown> = { ...structuredClone(metadata) };
  if (change === "id") bad.sessionId = "v4-other";
  if (change === "revision") bad.revision = 50;
  if (change === "root") bad.rootKey = "../root";
  if (change === "digest") bad.wireSha256 = "not-a-digest";
  if (change === "limits") bad.limits = [{ kind: "sha", path: "x", message: 5 }];
  if (change === "errors") bad.originalErrors = [5];
  assert.throws(() => rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: bad }), /different or invalid source/);
  assert.equal(legacyStorageFor(ID, 51), null);
});

test("UI-13 available saved boundaries include failed, active, reason-only and attempt-only; no accepted gate and FR is disabled", () => {
  const session = oldFixture();
  session.attempts = [{ stageId: "source_formula_ledger" }] as V4Session["attempts"];
  const before = JSON.stringify(session);
  const boundaries = savedLegacyBoundaries(session);
  assert.deepEqual(boundaries.map(item => [item.stageId, item.available]), [["reference_intake", true], ["source_resolution_digest", true], ["source_formula_ledger", true], ["final_report", false]]);
  assert.match(boundaries.at(-1)!.reason, /No stage follows Final Report/);
  assert.equal(savedLegacyBoundaries({ stages: {}, artifacts: [] }).length, 0);
  assert.equal(JSON.stringify(session), before);
});

test("UI-13 old artifact cards get one entry per stage, including an active stage without artifact; flag off keeps original card form", () => {
  const session = oldFixture();
  const before = JSON.stringify(session);
  const html = renderToStaticMarkup(React.createElement(V4OriginalArtifacts, { session, legacyReadOnly: true }));
  assert.equal([...html.matchAll(/data-lw-legacy-linked-run-entry="reference_intake"/g)].length, 1);
  assert.match(html, /data-lw-legacy-saved-stage="source_resolution_digest"/);
  assert.match(html, /Historical saved stage record · active/);
  assert.match(html, /data-lw-legacy-linked-run-entry="final_report"><button type="button" class="ghost" disabled=""/);
  assert.equal(JSON.stringify(session), before);
  const off = renderToStaticMarkup(React.createElement(V4OriginalArtifacts, { session }));
  assert.doesNotMatch(off, /data-lw-legacy-|Create linked run from here…|historical record/);
});

test("opening entry itself is not a transport or creation; inline preview content keeps old notes, unknown accounting and shared LW sections", () => {
  const session = oldFixture(), boundary = savedLegacyBoundaries(session)[0];
  const entry = renderToStaticMarkup(React.createElement(LegacyLinkedRunEntry, { session, boundary }));
  assert.match(entry, /aria-expanded="false"/);
  assert.doesNotMatch(entry, /role="dialog"/);
  const value = previewFixture(), before = JSON.stringify(value);
  const html = renderToStaticMarkup(React.createElement(LegacyLinkedRunPreviewContents, { preview: value }));
  assert.match(html, /historical source v4-/);
  assert.match(html, /old flow undetermined, not executed or in progress \(active\)/);
  assert.match(html, /author not separately recorded\. Verbatim: synthetic reason &lt;unchanged&gt;/);
  assert.match(html, /input and output tokens unknown/);
  assert.doesNotMatch(html, /0 input|0 output|delivered in v4-|delivered there/);
  assert.match(html, /Historical conclusions and limits/);
  assert.match(html, /data-lw-limit="sha_mismatch"/);
  assert.match(html, /New run configuration/);
  assert.match(html, /Auto off/);
  assert.match(html, /Records after this boundary are listed, not inherited/);
  assert.doesNotMatch(html, /Save checkpoint|<button|<a /);
  assert.equal(JSON.stringify(value), before);
});

test("historical roots, exact revision facts and preview use only cache-disabled local GETs", async () => {
  clearLegacyStorage();
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const client = createLegacyClient({ fetch: async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith("/roots")) return json({ storageReadOnly: true, roots: [{ key: source.rootKey, snapshotSha256: null }], locations: [{ rootKey: source.rootKey, sessionId: ID, revisions: [51] }] });
    if (url.endsWith("/revisions/51")) return json({ storageReadOnly: true, source, session: { id: ID, revision: 51 }, limits: [], originalErrors: [] });
    return json({ preview: previewFixture() });
  } });
  const located = await client.locate(ID, 51);
  await client.facts(located, 51);
  const value = await client.preview(located, 51, "evidence_synthesis");
  assert.deepEqual(value.legacy, source);
  assert.deepEqual(calls.map(item => item.url), ["/api/v4/lightweight/legacy/roots", `${BASE}/revisions/51`, `${BASE}/linked-runs/preview?revision=51&boundary=evidence_synthesis`]);
  assert.ok(calls.every(item => item.init.cache === "no-store" && !item.init.method && item.init.body === undefined));
});

test("normal workspace source metadata avoids index guessing; ambiguous roots never choose one", async () => {
  clearLegacyStorage();
  rememberLegacyStorageReply({ session: { id: ID, revision: 51 }, legacyStorage: metadata });
  const noRead = createLegacyClient({ fetch: async () => { throw new Error("Index read should not be needed."); } });
  assert.deepEqual(await noRead.locate(ID, 51), { rootKey: source.rootKey, sessionId: ID });
  clearLegacyStorage();
  const ambiguous = createLegacyClient({ fetch: async () => json({ storageReadOnly: true, roots: [{ key: "one" }, { key: "two" }],
    locations: ["one", "two"].map(rootKey => ({ rootKey, sessionId: ID, revisions: [51] })) }) });
  await assert.rejects(ambiguous.locate(ID, 51), /more than one root/);
});

for (const scenario of [
  { name: "registered 404 opens read-only without fabricating metadata", registered: true, flag: true, status: 404, opens: true },
  { name: "normal 404 without verified storage still rejects", registered: false, flag: true, status: 404, opens: false },
  { name: "registered 500 still rejects", registered: true, flag: true, status: 500, opens: false },
  { name: "foreign metadata identity still rejects", registered: true, flag: true, status: 200, opens: false },
  { name: "flag-off 404 is not softened by a storage envelope", registered: true, flag: false, status: 404, opens: false },
]) test(`M14 real workspace adapter: ${scenario.name}; GET-only, no repair or overlay write`, async t => {
  const session = adapterFixture();
  const bytesBefore = JSON.stringify(session);
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    assert.equal(init.method ?? "GET", "GET", "the real adapter must never repair, create metadata, or write the historical record");
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/synthetic-m14-workspace" },
      runtime: {}, timeoutPolicy: {}, releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: scenario.flag });
    if (url === "/api/v4/sessions") return json({ sessions: [], issues: [] });
    if (url === "/api/v4/lightweight/tasks") return json([]);
    if (url === "/api/v4/workspace/metadata") return json({ revision: 0, items: [] });
    if (url === "/api/v4/workspace/projects") return json({ drafts: [] });
    if (url === `/api/v4/workspace/projects/${ID}`) return json({ draft: null, session,
      runtime: { busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: true, selectedModelId: null,
        error: "Synthetic original stored error.", automatic: null }, ...(scenario.registered ? { legacyStorage: metadata } : {}) });
    if (url === `/api/v4/workspace/metadata/${ID}`) return scenario.status === 200
      ? json({ revision: 0, item: { sessionId: "v4-00000000-0000-4000-8000-000000000099", title: "Foreign synthetic title" } })
      : json({ error: `Synthetic metadata ${scenario.status}.` }, scenario.status);
    throw new Error(`Unexpected local adapter request: ${url}`);
  });
  await originalWorkspaceFetch("/api/bootstrap");
  const mark = calls.length;
  if (scenario.opens) {
    const shown = await fetchV4OriginalSession(ID);
    assert.deepEqual([shown.id, shown.workflowRevision, shown.autoResearchEnabled], [ID, 51, false]);
    assert.deepEqual(legacyStorageFor(ID, 51), metadata);
    assert.deepEqual(attachLegacyStorage(shown).legacyStorage, metadata);
    assert.equal(JSON.stringify(getV4OriginalSnapshot(ID)), bytesBefore, "original historical science is retained without repair");
    assert.deepEqual(shown.authors, [], "no synthetic saved author metadata is invented");
  } else if (scenario.status === 200) {
    await assert.rejects(fetchV4OriginalSession(ID), /metadata belongs to another project/);
  } else {
    await assert.rejects(fetchV4OriginalSession(ID), (error: unknown) => error instanceof ApiRequestError && error.status === scenario.status);
  }
  assert.deepEqual(calls.slice(mark).map(item => item.url), [`/api/v4/workspace/projects/${ID}`, `/api/v4/workspace/metadata/${ID}`]);
  assert.ok(calls.every(item => (item.init.method ?? "GET") === "GET" && item.init.body === undefined && item.init.cache === "no-store"));
  assert.equal(JSON.stringify(session), bytesBefore);
  if (!scenario.registered || !scenario.flag) assert.equal(legacyStorageFor(ID, 51), null);
  clearLegacyStorage();
});

for (const replyKind of ["success", "refusal", "lookup-error"] as const) test(`the real adapter replaces a previously single-root reply with ${replyKind} uncertainty, retaining normal session science and not reusing held source`, async t => {
  const session = adapterFixture(), before = JSON.stringify(session);
  const calls: string[] = [];
  let ambiguous = false;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push(url);
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(init.body, undefined);
    if (url === "/api/v4/workspace/config") return json({ models: [], settings: { workspacePath: "E:/synthetic-m14-workspace" },
      runtime: {}, timeoutPolicy: {}, releaseContract: FRONTEND_RELEASE_CONTRACT, workspaceProjects: true, lightweightFlow: true });
    if (url === "/api/v4/sessions") return json({ sessions: [], issues: [] });
    if (url === "/api/v4/lightweight/tasks") return json([]);
    if (url === "/api/v4/workspace/metadata") return json({ revision: 0, items: [] });
    if (url === "/api/v4/workspace/projects") return json({ drafts: [] });
    if (url === `/api/v4/workspace/projects/${ID}`) {
      if (ambiguous && replyKind === "refusal") return json({ code: "historical_source_ambiguous", error: "Synthetic source ambiguity.",
        legacyStorageAmbiguity: { sessionId: ID, rootKeys: ["one", "two"], storageReadOnly: true } }, 409);
      return json({ draft: null, session,
        runtime: { busy: false, autoResearchEnabled: false, externalDataAcquisitionEnabled: true, selectedModelId: null, error: null, automatic: null },
        ...(ambiguous ? replyKind === "lookup-error" ? { legacyStorageLookupError: { sessionId: ID, storageReadOnly: true, error: "Synthetic auxiliary lookup I/O error." } }
          : { legacyStorageAmbiguity: { sessionId: ID, rootKeys: ["one", "two"], storageReadOnly: true } } : { legacyStorage: metadata }) });
    }
    if (url === `/api/v4/workspace/metadata/${ID}`) return json({ revision: 0, item: { sessionId: ID } });
    if (url === "/api/v4/lightweight/legacy/roots") return json({ storageReadOnly: true, roots: [{ key: "one" }, { key: "two" }],
      locations: ["one", "two"].map(rootKey => ({ rootKey, sessionId: ID, revisions: [51] })) });
    throw new Error(`Unexpected local adapter request: ${url}`);
  });
  await originalWorkspaceFetch("/api/bootstrap");
  const first = await fetchV4OriginalSession(ID);
  assert.deepEqual(legacyStorageFor(ID, 51), metadata);
  ambiguous = true;
  if (replyKind !== "refusal") {
    const second = await fetchV4OriginalSession(ID);
    const { legacyStorage: projectionOnlySource, ...normalFirst } = attachLegacyStorage(first);
    assert.deepEqual(projectionOnlySource, metadata);
    assert.deepEqual(second, normalFirst, "normal projection is unchanged except that the unsafe source cache is no longer attached");
  } else await assert.rejects(fetchV4OriginalSession(ID), (error: unknown) => error instanceof ApiRequestError && error.status === 409);
  assert.equal(legacyStorageFor(ID), null);
  assert.equal(JSON.stringify(getV4OriginalSnapshot(ID)), before);
  assert.equal(JSON.stringify(session), before);
  const mark = calls.length;
  await assert.rejects(createLegacyClient().locate(ID, 51), /more than one root; no source was guessed/);
  assert.deepEqual(calls.slice(mark), ["/api/v4/lightweight/legacy/roots"]);
  clearLegacyStorage();
});

for (const mismatch of ["rootKey", "sessionId", "revision", "wireSha256", "boundary"] as const) test(`preview refuses wrong ${mismatch}; source pin is not guessed`, async () => {
  const value = previewFixture();
  if (mismatch === "rootKey") value.legacy.rootKey = "another-root";
  if (mismatch === "sessionId") value.legacy.sessionId = "v4-another";
  if (mismatch === "revision") value.legacy.revision = 50;
  if (mismatch === "wireSha256") value.legacy.wireSha256 = "invalid";
  if (mismatch === "boundary") value.boundary.stageId = "idea_confirmation";
  const client = createLegacyClient({ fetch: async () => json({ preview: value }) });
  await assert.rejects(client.preview(source, 51, "evidence_synthesis"), /different historical source or boundary/);
});

test("confirmed creation POST contains only revision/boundary/source SHA, carries release identity, then opens LW projection without advancing", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [], opened: string[] = [];
  const client = createLegacyClient({ fetch: async (url, init = {}) => { calls.push({ url, init }); return json({ task: { taskId: NEXT } }, 201); },
    openTask: async id => { opened.push(id); return next; } });
  const value = previewFixture(), before = JSON.stringify(value);
  assert.equal(await client.create(value), next);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/linked-runs`);
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { revision: 51, boundaryStageId: "evidence_synthesis", sourceWireSha256: source.wireSha256 });
  assert.equal(new Headers(calls[0].init.headers).get(RELEASE_REQUEST_HEADER), FRONTEND_RELEASE_CONTRACT.fingerprint);
  assert.deepEqual(opened, [NEXT]);
  assert.equal(next.lwProjection.runConfig.auto, false);
  assert.deepEqual(next.lwProjection.machine, { kind: "waiting_user", reason: "linked_run_created" });
  assert.equal(JSON.stringify(value), before);
});

test("one creation per in-flight source and boundary; no duplicate POST", async () => {
  let resolve!: (response: Response) => void, writes = 0;
  const client = createLegacyClient({ fetch: async () => { writes++; return new Promise<Response>(done => { resolve = done; }); }, openTask: async () => next });
  const first = client.create(previewFixture());
  await assert.rejects(client.create(previewFixture()), /no duplicate request/);
  assert.equal(writes, 1);
  resolve(json({ task: { taskId: NEXT } }, 201));
  assert.equal(await first, next);
});

test("stale-preview server refusal is honest and creates no fallback request", async () => {
  let writes = 0, reads = 0;
  const client = createLegacyClient({ fetch: async () => { writes++; return json({ error: "Source bytes changed since the preview." }, 409); }, openTask: async () => { reads++; return next; } });
  await assert.rejects(client.create(previewFixture()), /Source bytes changed since the preview/);
  assert.deepEqual([writes, reads], [1, 0]);
});

test("created task with unreadable view is not called not-created and records its new id", async () => {
  const client = createLegacyClient({ fetch: async () => json({ task: { taskId: NEXT } }, 201), openTask: async () => { throw new Error("Synthetic view read failure."); } });
  await assert.rejects(client.create(previewFixture()), (error: unknown) => error instanceof LegacyLinkedRunCreatedError && error.taskId === NEXT && /was created/.test(error.message));
  const serverFailedRead = createLegacyClient({ fetch: async () => json({ created: true, taskId: NEXT, cause: "storage_io" }, 500) });
  await assert.rejects(serverFailedRead.create(previewFixture()), (error: unknown) => error instanceof LegacyLinkedRunCreatedError && error.taskId === NEXT);
});

test("invalid/traversal source or missing revision refuses before transport", async () => {
  let calls = 0;
  const client = createLegacyClient({ fetch: async () => { calls++; return json({}); } });
  await assert.rejects(client.facts({ rootKey: "../source", sessionId: ID }, 51), /identified historical source/);
  await assert.rejects(client.facts({ rootKey: source.rootKey, sessionId: "../session" }, 51), /identified historical source/);
  await assert.rejects(client.preview(source, -1, "evidence_synthesis"), /saved historical revision/);
  await assert.rejects(client.create({ ...previewFixture(), legacy: { ...source, wireSha256: "" } }), /bound historical preview/);
  assert.equal(calls, 0);
});

test("UI registration and normal-read-first transport hooks stay explicit; App mount is root-owned", async () => {
  const doc = await readFile(new URL("../../../../docs/lightweight/ui-adaptation.md", import.meta.url), "utf8");
  assert.match(doc, /M14a\/b 预登记（v0\.25/);
  assert.match(doc, /正常旧读取优先/);
  assert.match(doc, /revision、boundaryStageId、sourceWireSha256/);
  const api = await readFile(new URL("../../../../src/v4OriginalApi.ts", import.meta.url), "utf8");
  assert.match(api, /attachLegacyStorage\(await projects\.get\(id, signal\)\)/);
  assert.match(api, /rememberLegacyStorageReply\(body, [^)]+\)/);
});
