/** Actual loopback HTTP routers with temporary projects and injected model replies only. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import type { AuthorProfile, ModelConfig } from "../src/types.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { createV4Router } from "../src/v4/routes.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { stageContract } from "../src/v4/contract.js";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { acquireArxivSource } from "../src/v4/sourceAcquisition.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { originalWorkspaceFetch } from "../../src/v4OriginalApi.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";
import type { ResearchSession } from "../../src/types.js";

type Envelope = Awaited<ReturnType<V4OriginalWorkspaceRuntime["read"]>>;
const route = "/api/v4/workspace/projects";
const nativeFetch = globalThis.fetch.bind(globalThis);
const model: ModelConfig = { id: "route-registry-model", label: "Synthetic route model", model: "synthetic-route-provider-model", provider: "openai-compatible", baseUrl: "https://provider.invalid/v1" };
const author: AuthorProfile = { id: "route-author", name: "Route Test Author", affiliation: "Synthetic Laboratory", email: "test@example.invalid", address: "Test address", orcid: "", fund: "" };
const source = String.raw`\documentclass{article}\begin{document}
Synthetic route fixture, not a real paper. Define \(q\) and \(r\).
\begin{equation}q=2r.\end{equation}
No actual scientific evidence is asserted.\end{document}`;
const upload = { fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") };
const json = (body: unknown, method = "POST"): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function bounded<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try { return await Promise.race([promise, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Offline route test exceeded 15 seconds.")), 15_000); })]); }
  finally { if (timer) clearTimeout(timer); }
}
function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId); assert(attempt?.preparedInput);
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId, kind: attempt.kind,
    modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: session.artifacts,
    requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: session.repairIssues,
    signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider,
    sourceAssessmentPolicy: session.sourceAssessmentPolicy };
}
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-original-routes-test-"));
  const controller = new V4Controller({ store: new V4SessionStore(path.join(root, "sessions")), stageProtocols: [manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { throw new Error("Legacy provider must never execute in route integration tests."); } } });
  const projects = new V4WorkspaceProjects(path.join(root, "projects")), metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  let activeId: string | null = null, providerCalls = 0, credentialReads = 0, modelReads = 0, registryHook: (() => Promise<void>) | undefined;
  let retrieve: typeof retrieveLiveLiterature = async () => { throw new Error("No live literature retrieval in route tests."); };
  let acquire: typeof acquireArxivSource = async () => { throw new Error("No live source retrieval in route tests."); };
  const providerBodies: string[] = [], http: Array<{ method: string; path: string; body: unknown }> = [], legacy: string[] = [];
  const readModels = async () => { modelReads++; await registryHook?.(); return [structuredClone(model)]; };
  const driver = new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller, readModels,
    resolveModel: async id => { credentialReads++; assert.equal(id, model.id); return { ...model, apiKey: "route-test-credential-not-a-secret" }; },
    fetch: (async (url, init) => {
      providerCalls++; assert.equal(String(url), "https://provider.invalid/v1/chat/completions"); assert(activeId);
      const session = (await controller.read(activeId))!, request = requestFor(session);
      assert.equal(JSON.parse(String(init?.body)).messages[0].content, request.preparedInput!.prompt);
      assert(["source_resolution_digest", "source_formula_ledger"].includes(request.stageId), "Only synthetic source replies are allowed in this fixture.");
      assert.deepEqual(request.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
      assert.equal(request.preparedInput!.responseTemplate.templateKind, "source_assessment_slots_v1");
      const result = { summary: "Synthetic source observation for route wiring, not scientific validation.", read: "all", questions: [], claims: [], annotations: [], notes: [], limitations: ["All formula science is deliberately unassessed in this route fixture."] };
      const body = JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 9 } });
      providerBodies.push(body); return new Response(body, { status: 200, headers: { "x-request-id": "injected-route-provider" } });
    }) as typeof fetch });
  const runtime = new V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, readModels, workspacePath: async () => path.join(root, "workspace"),
    acquire: (...args) => acquire(...args), retrieve: (...args) => retrieve(...args) });
  const app = express(); app.use(express.json({ limit: "40mb" }));
  app.use((request, _response, next) => { http.push({ method: request.method, path: request.path, body: request.body }); next(); });
  app.get("/api/v4/workspace/config", (_request, response) => response.json({ workspaceProjects: true, releaseContract: FRONTEND_RELEASE_CONTRACT,
    models: [model], settings: { workspacePath: path.join(root, "workspace") }, runtime: {}, timeoutPolicy: {} }));
  app.use(route, createOriginalWorkspaceRouter(runtime));
  app.use("/api/v4", createV4Router(controller, { manualResearch: true, workspaceMetadataStore: metadata }));
  app.use((request, response) => { legacy.push(request.path); response.status(418).json({ error: "No legacy route is installed in this fixture." }); });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    registryHook = undefined; runtime.dispose();
    for (const project of await projects.list()) await runtime.settle(project.id);
    controller.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-original-routes-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const send = (url: string, init?: RequestInit) => nativeFetch(`${base}${url}`, init);
  const body = async <T = Envelope>(url: string, init?: RequestInit, status = 200): Promise<T> => { const response = await send(url, init); const text = await response.text(); assert.equal(response.status, status, text); return JSON.parse(text) as T; };
  const create = async () => { const created = await body(route, json({}), 201); activeId = created.draft!.id; return created; };
  const uploaded = async () => { const draft = await create(); return body(`${route}/${activeId}/files`, json({ ...upload, expectedRevision: draft.draft!.revision })); };
  const settle = async () => { assert(activeId); await bounded(runtime.settle(activeId)); return body(`${route}/${activeId}`); };
  return { root, base, controller, projects, metadata, driver, runtime, http, legacy, providerBodies, send, body, create, uploaded, settle,
    setActive: (id: string) => { activeId = id; }, counts: () => ({ providerCalls, credentialReads, modelReads }), registryHook: (hook: (() => Promise<void>) | undefined) => { registryHook = hook; },
    setAcquire: (value: typeof acquire) => { acquire = value; }, setRetrieve: (value: typeof retrieve) => { retrieve = value; } };
}

test("original routes: source selection accepts legacy and modern IDs through acquisition and persisted intake", async t => {
  const f = await fixture(t), acquired: string[] = [];
  f.setAcquire(async (input, dependencies) => {
    acquired.push(input.arxivId);
    return acquireArxivSource(input, { ...dependencies, transport: { mode: "injected_test", send: async () => new Response(source) } });
  });
  for (const [content, expectedId] of [["arXiv:gr-qc/9504004v2", "gr-qc/9504004v2"],
    ["hep-th/0405231v2", "hep-th/0405231v2"], ["https://arxiv.org/pdf/hep-th/9907001v3.pdf", "hep-th/9907001v3"],
    ["arXiv:1001.0785v1", "1001.0785v1"], ["https://export.arxiv.org/src/0809.4266v1", "0809.4266v1"]]) {
    const created = await f.create(), id = created.draft!.id;
    await f.body(`${route}/${id}/action`, json({ action: "turn", content, modelId: model.id, expectedRevision: created.draft!.revision }));
    const accepted = await f.settle();
    assert.equal(accepted.runtime.error, null);
    assert.equal(acquired.at(-1), expectedId);
    assert.equal(accepted.session!.stages.reference_intake.status, "accepted");
    assert.equal(accepted.session!.stages.source_resolution_digest.status, "accepted");
    const persisted = await f.projects.read(id);
    assert(persisted?.preparedSeed); assert(persisted.sourceFiles.length > 0);
    const receipt = JSON.parse((await f.projects.blobs.read(id, persisted.acquisitionReceipt!)).toString("utf8"));
    assert.equal(receipt.resolvedId, expectedId);
  }
  assert.equal(f.counts().providerCalls, 5); assert.deepEqual(f.legacy, []);
});

test("original routes: invalid source selection is a visible persisted error with no acquisition or research dispatch", async t => {
  const f = await fixture(t); let acquisitionCalls = 0;
  f.setAcquire(async () => { acquisitionCalls++; throw new Error("Invalid references must not dispatch acquisition."); });
  for (const content of ["arXiv:gr-qc/9504004v0", "arXiv:", "arXiv:gr-qc/9504004v2 arXiv:hep-th/0405231v2", "https://arxiv.org.evil.invalid/abs/2512.01836v1"]) {
    const created = await f.create(), id = created.draft!.id;
    await f.body(`${route}/${id}/action`, json({ action: "turn", content, modelId: model.id, expectedRevision: created.draft!.revision }));
    const failed = await f.settle();
    assert.equal(failed.session, null); assert.equal(failed.draft!.sourceFiles.length, 0);
    assert.match(failed.runtime.error!, /valid arXiv reference/);
    assert.equal((await new V4WorkspaceProjects(path.join(f.root, "projects")).read(id))!.error, failed.runtime.error);
    assert.equal(await f.controller.read(id), null);
  }
  assert.equal(acquisitionCalls, 0); assert.equal(f.counts().providerCalls, 0);
});

test("original routes: retained rate-limit failures show recovery steps without writes and local upload resumes the same draft", async t => {
  const f = await fixture(t); let acquisitionCalls = 0, httpCalls = 0;
  f.setAcquire(async (input, dependencies) => {
    acquisitionCalls++; let elapsed = 0;
    return acquireArxivSource(input, { ...dependencies,
      clock: { now: () => 1_700_000_000_000 + elapsed, monotonicNow: () => elapsed, sleep: async milliseconds => { elapsed += milliseconds; } },
      transport: { mode: "injected_test", send: async () => { httpCalls++; return new Response("Synthetic rate limit", { status: 429 }); } } });
  });
  const created = await f.create(), id = created.draft!.id, endpoint = `${route}/${id}`;
  await f.body(`${endpoint}/action`, json({ action: "turn", content: "arXiv:2512.01836v1", modelId: model.id, expectedRevision: created.draft!.revision }));
  const failed = await f.settle();
  assert.equal(failed.session, null); assert.equal(failed.runtime.busy, false); assert.equal(failed.runtime.autoResearchEnabled, false);
  for (const text of ["HTTP 429", "2 HTTP requests", "Upload Source", "Continue", "Send", "No model request"])
    assert(failed.runtime.error?.includes(text), `Missing recovery guidance: ${text}; actual: ${failed.runtime.error}`);
  assert.equal(acquisitionCalls, 1); assert.equal(httpCalls, 2);
  assert.equal(f.counts().providerCalls, 0); assert.equal(f.counts().credentialReads, 0);
  const retained = (await f.projects.read(id))!; assert(retained.acquisitionReceipt);
  const retainedBytes = await f.projects.blobs.read(id, retained.acquisitionReceipt);
  const receipt = JSON.parse(retainedBytes.toString("utf8"));
  assert.equal(receipt.status, "unavailable"); assert.equal(receipt.http.dispatchedRequests, 2);
  assert.deepEqual(receipt.http.observations.map((row: { httpStatus: number }) => row.httpStatus), [429, 429]);
  const counts = f.counts();
  for (let index = 0; index < 2; index++) assert.deepEqual(await f.body(endpoint), failed);
  assert.deepEqual(await f.projects.read(id), retained); assert.deepEqual(f.counts(), counts);
  assert.equal(acquisitionCalls, 1); assert.equal(httpCalls, 2);

  // Simulate a pre-fix persisted error. Reading may improve its presentation, not rewrite its journal.
  const legacyError = "arXiv acquisition did not produce a complete usable source. The failed receipt is retained; no research was created.";
  const historical = await f.projects.update(id, retained.revision, next => { next.error = legacyError; });
  const historicalView = await f.body(endpoint);
  assert.match(historicalView.runtime.error!, /HTTP 429/); assert.match(historicalView.runtime.error!, /Upload Source/);
  assert.deepEqual(await f.projects.read(id), historical); assert.equal((await f.projects.read(id))!.error, legacyError);
  assert.deepEqual(f.counts(), counts); assert.equal(acquisitionCalls, 1); assert.equal(httpCalls, 2);

  const uploaded = await f.body(`${endpoint}/files`, json({ ...upload, expectedRevision: historicalView.draft!.revision }));
  assert.equal(uploaded.draft!.id, id); assert.equal(uploaded.session, null); assert.equal(uploaded.runtime.error, null);
  const ready = (await f.projects.read(id))!;
  assert(ready.preparedSeed); assert.equal(ready.acquisitionReceipt, null); assert.equal(ready.sourceFiles.length, 1);
  assert.deepEqual(await f.projects.blobs.read(id, retained.acquisitionReceipt), retainedBytes);
  const oldRevision = JSON.parse(await fs.readFile(path.join(f.projects.rootPath, "records", id, `revision-${retained.revision}.json`), "utf8"));
  assert.deepEqual(oldRevision.project, retained, "The failed historical revision must survive source replacement.");
  assert.equal(f.counts().providerCalls, 0); assert.equal(acquisitionCalls, 1);
  await f.body(`${endpoint}/action`, json({ action: "turn", content: "Continue", modelId: model.id, expectedRevision: uploaded.draft!.revision }));
  const resumed = await f.settle();
  assert.equal(resumed.session!.id, id); assert.equal(resumed.runtime.error, null);
  assert.equal(resumed.session!.stages.reference_intake.status, "accepted");
  assert.equal(resumed.session!.stages.source_resolution_digest.status, "accepted");
  assert.equal(f.counts().providerCalls, 1); assert.equal(acquisitionCalls, 1); assert.equal(httpCalls, 2);
  assert.deepEqual(await f.projects.blobs.read(id, retained.acquisitionReceipt), retainedBytes);
});

test("original routes: chat 1 starts an uploaded source and Continue processes the next stage without instruction evidence", async t => {
  const f = await fixture(t), draft = await f.uploaded(), id = draft.draft!.id, endpoint = `${route}/${id}/action`;
  await f.body(endpoint, json({ action: "turn", content: "1", modelId: model.id, expectedRevision: draft.draft!.revision }));
  const started = await f.settle(); assert.equal(started.runtime.error, null);
  assert.equal(started.session!.stages.source_resolution_digest.status, "accepted"); assert.equal(f.counts().providerCalls, 1);
  const evidence = started.session!.artifacts.filter(item => item.kind === "external_evidence");
  await f.body(endpoint, json({ action: "turn", content: "Continue", modelId: model.id, expectedRevision: started.session!.revision }));
  const next = await f.settle(); assert.equal(next.runtime.error, null);
  assert.equal(next.session!.stageId, "literature_survey"); assert.equal(next.session!.stages.source_formula_ledger.status, "accepted");
  assert.equal(f.counts().providerCalls, 2); assert.deepEqual(next.session!.artifacts.filter(item => item.kind === "external_evidence"), evidence);
  assert.deepEqual(f.legacy, []);
});

test("original routes: an empty draft Auto, 1 or Continue explains how to submit a source without acquisition or model dispatch", async t => {
  const f = await fixture(t); let acquisitionCalls = 0;
  f.setAcquire(async () => { acquisitionCalls++; throw new Error("Empty drafts must not acquire a source."); });
  for (const action of [{ action: "auto", enabled: true }, { action: "turn", content: "Continue" }, { action: "turn", content: "1" }]) {
    const created = await f.create(), id = created.draft!.id;
    await f.body(`${route}/${id}/action`, json({ ...action, modelId: model.id, expectedRevision: created.draft!.revision }));
    const idle = await f.settle();
    assert.equal(idle.session, null); assert.equal(idle.runtime.busy, false); assert.equal(idle.runtime.autoResearchEnabled, false);
    assert.match(idle.runtime.error!, /No source is ready/);
    assert.match(idle.runtime.error!, /Auto Research does not send unsent chat text/);
    assert.match(idle.runtime.error!, /Upload Source/); assert.match(idle.runtime.error!, /Send/);
    assert.equal(idle.draft!.sourceFiles.length, 0);
    const before = await f.projects.read(id); await f.body(`${route}/${id}`); assert.deepEqual(await f.projects.read(id), before);
  }
  assert.equal(acquisitionCalls, 0); assert.equal(f.counts().providerCalls, 0); assert.equal(f.counts().credentialReads, 0);
});

test("original routes: acquisition is fixed on; disabling fails and repeated enabling is a passive compatibility acknowledgement", async t => {
  const f = await fixture(t), created = await f.create(), id = created.draft!.id, endpoint = `${route}/${id}`;
  assert.equal(created.runtime.externalDataAcquisitionEnabled, true);
  const project = (await f.projects.read(id))!;
  const historical = await f.projects.update(id, project.revision, next => { next.externalDataAcquisitionEnabled = false; });
  const counts = f.counts();
  const failure = await f.body<{ error: string }>(`${endpoint}/action`, json({ action: "external-data", enabled: false, expectedRevision: historical.revision }), 400);
  assert.match(failure.error, /always available.*cannot be turned off.*No request was dispatched/);
  for (let index = 0; index < 2; index++) {
    const reply = await f.body(`${endpoint}/action`, json({ action: "external-data", enabled: true, expectedRevision: historical.revision }));
    assert.equal(reply.runtime.externalDataAcquisitionEnabled, true); assert.equal(reply.runtime.busy, false);
    assert.equal(reply.runtime.autoResearchEnabled, false); assert.equal(reply.session, null);
  }
  await f.body(endpoint); assert.deepEqual(await f.projects.read(id), historical);
  assert.equal(await f.controller.read(id), null); assert.deepEqual(f.counts(), counts); assert.deepEqual(f.legacy, []);
});

test("original routes: source preparation after a recovered 429 is not misreported as current rate limiting", async t => {
  const f = await fixture(t); let httpCalls = 0;
  f.setAcquire(async (input, dependencies) => {
    let elapsed = 0;
    return acquireArxivSource(input, { ...dependencies,
      clock: { now: () => 1_700_000_000_000 + elapsed, monotonicNow: () => elapsed, sleep: async milliseconds => { elapsed += milliseconds; } },
      transport: { mode: "injected_test", send: async () => ++httpCalls === 1
        ? new Response("Synthetic rate limit", { status: 429 }) : new Response("Not a recognizable source archive or a PDF") } });
  });
  const created = await f.create(), id = created.draft!.id;
  await f.body(`${route}/${id}/action`, json({ action: "turn", content: "arXiv:2512.01836v1", modelId: model.id, expectedRevision: created.draft!.revision }));
  const failed = await f.settle();
  assert.equal(failed.session, null); assert.match(failed.runtime.error!, /Upload Source/);
  assert.doesNotMatch(failed.runtime.error!, /rate.limit|HTTP 429/i);
  const persisted = (await f.projects.read(id))!;
  const receipt = JSON.parse((await f.projects.blobs.read(id, persisted.acquisitionReceipt!)).toString("utf8"));
  assert.deepEqual(receipt.http.observations.map((row: { httpStatus: number }) => row.httpStatus), [429, 200, 200]);
  assert.equal(f.counts().providerCalls, 0); assert.equal(f.counts().credentialReads, 0);
});

test("original routes: source request timeouts explain local upload recovery without claiming a rate limit", async t => {
  const f = await fixture(t); let httpCalls = 0;
  f.setAcquire(async (input, dependencies) => acquireArxivSource(input, { ...dependencies,
    transport: { mode: "injected_test", send: async () => { httpCalls++; throw new Error("synthetic_request_timeout"); } } }));
  const created = await f.create(), id = created.draft!.id;
  await f.body(`${route}/${id}/action`, json({ action: "turn", content: "arXiv:2512.01836v1", modelId: model.id, expectedRevision: created.draft!.revision }));
  const failed = await f.settle();
  assert.equal(failed.session, null); assert.match(failed.runtime.error!, /timed out/i);
  for (const text of ["Upload Source", "Continue", "Send", "No model request"])
    assert(failed.runtime.error?.includes(text), `Missing timeout recovery guidance: ${text}`);
  assert.doesNotMatch(failed.runtime.error!, /rate.limit|HTTP 429/i);
  assert.equal(httpCalls, 2, "The explicit prefer_tex policy may try the PDF representation, without retrying failed endpoints.");
  assert.equal(f.counts().providerCalls, 0); assert.equal(f.counts().credentialReads, 0);
});

test("original routes: stage stop is durable before source activation and rejects unknown scope without calls",async t=>{
  const f=await fixture(t),created=await f.uploaded(),id=created.draft!.id,endpoint=`${route}/${id}`;
  await f.body(`${endpoint}/action`,json({action:"auto",enabled:true,modelId:model.id,expectedRevision:created.draft!.revision,stopAfterStageId:"unknown"}),400);
  assert.equal(f.counts().providerCalls,0);assert.equal(await f.controller.read(id),null);
  await f.body(`${endpoint}/action`,json({action:"auto",enabled:true,modelId:model.id,expectedRevision:created.draft!.revision,stopAfterStageId:"reference_intake"}));
  const paused=await f.settle();assert.equal(paused.session!.stageId,"source_resolution_digest");
  assert.equal(paused.session!.stages.reference_intake.status,"accepted");assert.equal(paused.session!.stages.source_resolution_digest.status,"not_started");
  assert.equal(paused.session!.status,"paused");assert.equal(f.counts().providerCalls,0);
  assert.equal((await f.projects.read(id))!.stopAfterStageId,"reference_intake");
  await f.body(`${endpoint}/action`,json({action:"resume",expectedRevision:paused.session!.revision-1}),409);
  assert.deepEqual((await f.body(endpoint)).session,paused.session);
});

test("original routes: draft JSON lifecycle, exact source download/delete and stale or wrong CAS fail without dispatch", async t => {
  const f = await fixture(t); assert.deepEqual(await f.body(route), { drafts: [] });
  await f.body(route, json({ copiedScientificState: true }), 400); await f.body(route, json([]), 400);
  const created = await f.create(), id = created.draft!.id, endpoint = `${route}/${id}`;
  assert.equal(created.session, null); assert.equal(created.draft!.revision, 0);
  assert.equal((await f.send(endpoint)).headers.get("cache-control"), "no-store");
  await f.body(endpoint, json({ expectedRevision: "0", title: "No guessed revision" }, "PATCH"), 409);
  await f.body(endpoint, json({ expectedRevision: 0, arbitrary: true }, "PATCH"), 400);
  const edited = await f.body(endpoint, json({ expectedRevision: 0, title: "Route project", authors: [author] }, "PATCH"));
  await f.body(endpoint, json({ expectedRevision: 0, title: "Stale edit" }, "PATCH"), 409);
  const uploaded = await f.body(`${endpoint}/files`, json({ expectedRevision: edited.draft!.revision, ...upload }));
  const file = uploaded.draft!.sourceFiles[0]; assert.equal(file.rawBytes, Buffer.byteLength(source));
  const downloaded = await f.send(`${endpoint}/files/${file.id}`);
  assert.equal(await downloaded.text(), source); assert.equal(downloaded.headers.get("x-content-type-options"), "nosniff");
  assert.match(downloaded.headers.get("content-disposition")!, /^attachment;/);
  await f.body(`${endpoint}/files/${file.id}`, json({ expectedRevision: edited.draft!.revision }, "DELETE"), 409);
  const removed = await f.body(`${endpoint}/files/${file.id}`, json({ expectedRevision: uploaded.draft!.revision }, "DELETE"));
  assert.equal(removed.draft!.sourceFiles.length, 0); await f.body(`${endpoint}/files/${file.id}`, undefined, 404);
  assert.equal(await f.controller.read(id), null); assert.deepEqual(f.counts(), { providerCalls: 0, credentialReads: 0, modelReads: 0 });
  assert.deepEqual(f.legacy, []); await f.body(`${route}/invalid-id`, undefined, 400);
});

test("original routes: activation requires a registered model, freezes source, and provider receipt reads/downloads are passive", async t => {
  const f = await fixture(t), uploaded = await f.uploaded(), id = uploaded.draft!.id, endpoint = `${route}/${id}`;
  await f.body(`${endpoint}/action`, json({ action: "turn", expectedRevision: uploaded.draft!.revision }), 400);
  await f.body(`${endpoint}/action`, json({ action: "turn", modelId: model.model, expectedRevision: uploaded.draft!.revision }), 400);
  assert.equal(await f.controller.read(id), null); assert.equal(f.counts().providerCalls, 0);
  await f.body(`${endpoint}/action`, json({ action: "turn", modelId: model.id, expectedRevision: uploaded.draft!.revision }));
  const accepted = await f.settle(); assert.equal(accepted.session!.id, id); assert.equal(accepted.session!.stages.source_resolution_digest.status, "accepted");
  assert.equal(accepted.session!.totalRequests, 1); assert.equal(f.counts().providerCalls, 1);
  const before = structuredClone(accepted.session), counts = f.counts(), attemptId = accepted.session!.attempts[0].id;
  const receipt = await f.send(`${endpoint}/provider-receipts/${encodeURIComponent(attemptId)}`);
  assert.equal(receipt.status, 200); assert.match(receipt.headers.get("content-disposition")!, /attachment;.*provider-receipt/);
  const raw = await receipt.text(); assert(!raw.includes("route-test-credential-not-a-secret"));
  assert.equal(JSON.parse(raw).wire.responseText, f.providerBodies[0]);
  assert.equal((await f.body(endpoint)).runtime.automatic!.receipts.length, 1);
  await f.body(`${endpoint}/provider-receipts/missing-attempt`, undefined, 404);
  assert.deepEqual(f.counts(), counts); assert.deepEqual(await f.controller.read(id), before);
  await f.body(`${endpoint}/files`, json({ expectedRevision: before!.revision, ...upload }), 422);
  await f.body(`${endpoint}/files/${uploaded.draft!.sourceFiles[0].id}`, json({ expectedRevision: before!.revision }, "DELETE"), 422);
  assert.deepEqual(await f.controller.read(id), before); assert.equal(f.counts().providerCalls, 1); assert.deepEqual(f.legacy, []);
});

test("original routes: real frontend JSON/FormData facade preserves exact fields and never calls legacy scientific routes", async t => {
  const f = await fixture(t);
  t.mock.method(globalThis, "fetch", (async (input, init) => {
    assert.equal(typeof input, "string"); assert(String(input).startsWith("/api/v4/"), `Legacy transport escaped facade: ${String(input)}`);
    return nativeFetch(`${f.base}${String(input)}`, init);
  }) as typeof fetch);
  await originalWorkspaceFetch("/api/bootstrap");
  let projected = await (await originalWorkspaceFetch("/api/sessions", json({ title: "Facade project" }))).json() as ResearchSession;
  const id = projected.id; f.setActive(id);
  projected = await (await originalWorkspaceFetch(`/api/sessions/${id}/authors`, json({ authors: [author] }, "PUT"))).json() as ResearchSession;
  assert.deepEqual(projected.authors, [author]);
  const form = new FormData(); form.set("file", new File([source], "source.tex", { type: "application/octet-stream" }));
  projected = await (await originalWorkspaceFetch(`/api/sessions/${id}/documents`, { method: "POST", body: form })).json() as ResearchSession;
  const uploadRequest = f.http.findLast(item => item.method === "POST" && item.path === `${route}/${id}/files`)!;
  assert.deepEqual(Object.keys(uploadRequest.body as object).sort(), ["contentBase64", "expectedRevision", "fileName", "mediaType"]);
  assert.equal((uploadRequest.body as typeof upload).mediaType, "application/x-tex"); assert.equal((uploadRequest.body as typeof upload).contentBase64, upload.contentBase64);
  assert.equal(projected.documents[0].name, "source.tex");
  projected = await (await originalWorkspaceFetch(`/api/sessions/${id}/documents/${projected.documents[0].id}`, { method: "DELETE" })).json() as ResearchSession;
  assert.equal(projected.documents.length, 0);
  await originalWorkspaceFetch(`/api/sessions/${id}/documents`, { method: "POST", body: form });
  await originalWorkspaceFetch(`/api/sessions/${id}/messages`, json({ content: "start", chairAiModelId: model.id }));
  const accepted = await f.settle(); assert.equal(accepted.session!.id, id); assert.equal(f.counts().providerCalls, 1);
  const action = f.http.findLast(item => item.path === `${route}/${id}/action`)!.body as Record<string, unknown>;
  assert.deepEqual(Object.keys(action).sort(), ["action", "content", "expectedRevision", "modelId"]); assert.equal(action.modelId, model.id); assert.equal(action.action, "turn");
  const before = f.http.length;
  for (const url of [`/api/sessions/${id}/workflow/run-program`, "/api/arxiv/search", "/api/programs/run"])
    await assert.rejects(originalWorkspaceFetch(url, json({})), /not connected|disabled/);
  assert.equal(f.http.length, before); assert.deepEqual(f.legacy, []);
});

test("original routes: Pause during pre-dispatch model selection prevents the older Turn from activating or dispatching", async t => {
  const f = await fixture(t), uploaded = await f.uploaded(), id = uploaded.draft!.id, endpoint = `${route}/${id}`;
  const began = deferred<void>(), release = deferred<void>();
  f.registryHook(async () => { began.resolve(); await release.promise; });
  const pending = f.send(`${endpoint}/action`, json({ action: "turn", modelId: model.id, expectedRevision: uploaded.draft!.revision }));
  await bounded(began.promise);
  const paused = await f.body(`${endpoint}/action`, json({ action: "pause" })); assert.equal(paused.runtime.autoResearchEnabled, false);
  f.registryHook(undefined); release.resolve(); const response = await bounded(pending); await response.text(); await f.settle();
  assert.equal(f.counts().providerCalls, 0, "An earlier action cannot revive after a later Pause.");
  assert.equal(await f.controller.read(id), null, "A paused draft cannot become a scientific session after the interruption.");
});

test("original routes: Pause during search preflight prevents a later external retrieval dispatch", async t => {
  const f = await fixture(t), uploaded = await f.uploaded(), id = uploaded.draft!.id, endpoint = `${route}/${id}`;
  await f.body(`${endpoint}/action`, json({ action: "turn", modelId: model.id, expectedRevision: uploaded.draft!.revision }));
  let current = await f.settle();
  current = await f.body(`${endpoint}/action`, json({ action: "external-data", enabled: true, expectedRevision: current.session!.revision }));
  let retrievalCalls = 0;
  f.setRetrieve((input, dependencies) => retrieveLiveLiterature(input, { ...dependencies, transport: { mode: "injected_test", send: async () => {
    retrievalCalls++; return new Response('<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>0</opensearch:totalResults></feed>');
  } } }));
  const began = deferred<void>(), release = deferred<void>(), originalRead = f.projects.read.bind(f.projects); let delayed = false;
  t.mock.method(f.projects, "read", async (projectId: string) => { if (!delayed) { delayed = true; began.resolve(); await release.promise; } return originalRead(projectId); });
  const pending = f.send(`${endpoint}/search`, json({ expectedRevision: current.session!.revision, queries: [{ id: "cancel-search", provider: "arxiv", query: "all:test", maxResults: 1 }] }));
  await bounded(began.promise); await f.body(`${endpoint}/action`, json({ action: "pause" })); release.resolve();
  const response = await bounded(pending); await response.text();
  assert([409, 422].includes(response.status)); assert.equal(retrievalCalls, 0, "Preflight interruption must stop the external request, not merely reject its later admission.");
});

test("original routes: explicit Resume repairs a raw-receipt publication boundary without resending the old provider attempt", async t => {
  const f = await fixture(t), uploaded = await f.uploaded(), id = uploaded.draft!.id, endpoint = `${route}/${id}`;
  const append = f.driver.store.append.bind(f.driver.store); let interrupted = false;
  t.mock.method(f.driver.store, "append", async (...args: Parameters<typeof append>) => {
    if (!interrupted && args[2].kind === "admitted") { interrupted = true; throw new Error("Synthetic publication interruption after scientific acceptance."); }
    return append(...args);
  });
  await f.body(`${endpoint}/action`, json({ action: "turn", modelId: model.id, expectedRevision: uploaded.draft!.revision }));
  const saved = await f.settle(); assert.equal(f.counts().providerCalls, 1); assert(saved.runtime.error);
  const attemptId = saved.session!.attempts[0].id;
  const recorded = await f.body<Record<string, unknown>>(`${endpoint}/provider-receipts/${encodeURIComponent(attemptId)}`);
  assert.equal(recorded.status, "response_recorded"); assert.equal(saved.session!.stages.source_resolution_digest.status, "accepted");
  const beforeRead = structuredClone(saved.session); await f.body(endpoint); assert.deepEqual(await f.controller.read(id), beforeRead);
  await f.body(`${endpoint}/action`, json({ action: "resume", modelId: model.id, expectedRevision: saved.session!.revision }));
  const resumed = await f.settle(); assert.equal(resumed.runtime.error, null);
  assert.equal(resumed.session!.stages.source_formula_ledger.status, "accepted"); assert.equal(f.counts().providerCalls, 2, "The second call belongs only to the new Source Formula Ledger attempt.");
  assert.equal(resumed.runtime.automatic!.receipts.length, 2);
  assert.equal(resumed.runtime.automatic!.receipts.filter(receipt => receipt.attemptId === attemptId).length, 1);
  assert.equal(resumed.runtime.automatic!.receipts.find(receipt => receipt.attemptId === attemptId)!.status, "admitted");
});
