/** Explicit synthetic HTTP/science fixtures; these tests never contact a provider or run research code. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test, { type TestContext } from "node:test";
import type { ModelConfig } from "../src/types.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { workspaceToolPolicyRecord } from "../src/v4/workspaceToolRequests.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { fingerprintForSession, stageContract } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { hasSourceAssessmentPolicy } from "../src/v4/sourceAssessmentPolicy.js";
import { hasLiteratureAssessmentPolicy } from "../src/v4/literatureAssessmentPolicy.js";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { readSourcePackageSeed } from "../src/v4/sourcePackage.js";
import { workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import type { V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const model: ModelConfig = { id: "test-tool-registry", provider: "openai-compatible", model: "synthetic-tool-model", label: "Synthetic only", baseUrl: "https://provider.invalid/v1" };
const query = { id: "test-query", provider: "arxiv" as const, query: 'ti:"Synthetic test"', maxResults: 1 };
const raw = '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>1</opensearch:totalResults><entry><id>http://arxiv.org/abs/2512.01836v1</id><title>Test only</title><summary>Complete synthetic abstract; not real literature.</summary></entry></feed>';
const source = String.raw`\documentclass{article}\begin{document}Synthetic test only. Define \(q\) and \(r\).\begin{equation}q=2r.\end{equation}\end{document}`;
function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId); assert(attempt?.preparedInput);
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId,
    ...(session.forwardRuntimePolicy ? { forwardRuntimePolicy: session.forwardRuntimePolicy } : {}),
    ...(session.forwardCompletion ? { forwardCompletion: session.forwardCompletion } : {}),
    ...(session.sourceAssessmentPolicy ? { sourceAssessmentPolicy: session.sourceAssessmentPolicy } : {}),
    ...(session.literatureAssessmentPolicy ? { literatureAssessmentPolicy: session.literatureAssessmentPolicy } : {}),
    kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject,
    artifacts: session.artifacts, requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds,
    repairIssues: session.repairIssues, signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider };
}
function toolAnswer(session: V4Session) {
  const request = requestFor(session);
  const capability = request.preparedInput!.responseTemplate.workspaceToolCapability as { policyArtifactId: string; policySha256: string };
  assert(capability, "Synthetic tool planning requires an actual frozen stage capability.");
  if (hasLiteratureAssessmentPolicy(request)) {
    assert.equal(request.preparedInput!.responseTemplate.templateKind, "literature_assessment_slots_v1");
    return { search: [{ provider: query.provider, query: query.query, maxResults: query.maxResults }] };
  }
  return { schemaVersion: "v4-workspace-tool-request-v1", stageId: session.stageId, inputFingerprint: request.inputFingerprint,
    policyArtifactId: capability.policyArtifactId, policySha256: capability.policySha256, tool: "literature_search", queries: [query] };
}
function literatureAnswer(session: V4Session): V4StageResult | Record<string, unknown> {
  const request = requestFor(session), reads = request.preparedInput!.readArtifactIds;
  const abstract = session.artifacts.find(item => (item.content.record as Record<string, unknown>)?.category === "literature_document");
  const search = session.artifacts.find(item => (item.content.record as Record<string, unknown>)?.category === "literature_search");
  assert(abstract && search);
  if (hasLiteratureAssessmentPolicy(request)) {
    assert.equal(request.preparedInput!.responseTemplate.templateKind, "literature_assessment_slots_v1");
    const directory = request.preparedInput!.responseTemplate.directory as {
      documents: Array<{ ref: string; evidenceArtifactId: string; accessLevel: string }>;
      searches: Array<{ ref: string; evidenceArtifactId: string; query: string; provider: string; status: string }>;
    };
    const document = directory.documents.find(item => item.evidenceArtifactId === abstract.id);
    const observation = directory.searches.find(item => item.evidenceArtifactId === search.id);
    assert(document && observation); assert.equal(document.accessLevel, "abstract");
    assert.equal(observation.query, query.query); assert.equal(observation.provider, query.provider); assert.equal(observation.status, "reported_hits");
    return { summary: "Synthetic supplied abstract only.", read: "all",
      references: [{ ref: document.ref, relevance: "Test only.", findings: "Retained synthetic abstract.", limitations: ["Not real retrieval."] }],
      searchNotes: [{ ref: observation.ref, interpretation: "Injected test only." }], gaps: ["No full text."], limitations: ["No real literature. Not scientific acceptance."] };
  }
  return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "literature_survey", disposition: "advance", artifacts: [{ kind: "literature_survey", content: {
    summary: "Synthetic supplied abstract only.", evidenceScope: "supplied_only",
    references: [{ evidenceArtifactId: abstract.id, locator: "/text", accessLevel: "abstract", topicRelevance: "Test only.", findings: "Retained synthetic abstract.", limitations: ["Not real retrieval."] }],
    searchRecords: [{ evidenceArtifactId: search.id, query: query.query, provider: query.provider, status: "reported_hits", interpretation: "Injected test only." }],
    unresolvedIssues: ["No full text."], limitationsAndUnknowns: ["No real literature."], downstreamUseRules: ["Not scientific acceptance."] } }],
    decision: { summary: "Synthetic gate test.", evidenceIds: reads, readArtifactIds: reads, unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-workspace-tool-runtime-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "science-blobs") }) });
  const controllers: V4Controller[] = [], runtimes: V4OriginalWorkspaceRuntime[] = [];
  const projects = new V4WorkspaceProjects(path.join(root, "projects")), metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  let id = "", apiCalls = 0, retrievalCalls = 0, clockOffset = 0;
  const requests: V4Session[] = [];
  let author = (session: V4Session): unknown => {
    if (["source_resolution_digest", "source_formula_ledger"].includes(session.stageId)) {
      const request = requestFor(session);
      return hasSourceAssessmentPolicy(request)
        ? { summary: "Synthetic source assessment only; no scientific verification performed.", read: "all", annotations: [], notes: [], limitations: [] }
        : providedSourceTestResult(request, manualSourceContext(request));
    }
    return session.artifacts.some(item => (item.content.record as Record<string, unknown>)?.category === "literature_document") ? literatureAnswer(session) : toolAnswer(session);
  };
  let retrieve: typeof retrieveLiveLiterature = (input, dependencies) => retrieveLiveLiterature(input, { ...dependencies, transport: { mode: "injected_test", send: async () => {
    retrievalCalls++; const claim = (await projects.read(id))!.retrievalClaims!.at(-1)!; assert.equal(claim.state, "claimed"); assert(claim.workspaceTool); return new Response(raw);
  } } });
  const create = () => {
    const controller = new V4Controller({ store, now: () => Date.now() + clockOffset, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("Legacy provider forbidden."); } } });
    controllers.push(controller);
    const driver = new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller, readModels: async () => [model], resolveModel: async () => model,
      fetch: (async () => { const session = (await controller.read(id))!; assert(session.activeAttemptId); apiCalls++; requests.push(session);
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(author(session)) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })); }) as typeof fetch });
    const runtime = new V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, readModels: async () => [model], workspacePath: async () => path.join(root, "workspace"),
      acquire: async () => { throw new Error("Live source forbidden."); }, retrieve: (...args) => retrieve(...args) }); runtimes.push(runtime);
    return { controller, driver, runtime };
  };
  const initial = create();
  t.after(async () => {
    runtimes.forEach(runtime => runtime.dispose()); if (id) await Promise.all(runtimes.map(runtime => runtime.settle(id))); controllers.forEach(controller => controller.dispose());
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-workspace-tool-runtime-/); await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const view = await initial.runtime.create(); id = view.draft!.id;
  await initial.runtime.file(id, { expectedRevision: view.draft!.revision, fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") });
  const action = async (input: Record<string, unknown>, runtime = initial.runtime) => { const current = await runtime.read(id);
    return runtime.action(id, { expectedRevision: current.session?.revision ?? current.draft!.revision, modelId: model.id, ...input }); };
  const settle = async (runtime = initial.runtime) => { await runtime.settle(id); return runtime.read(id); };
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    await action({ action: "turn" }); const current = await settle();
    assert.equal(current.runtime.error, null);
    assert.equal(current.session!.stages[stage].status, "accepted", `${stage}: ${current.session!.repairIssues.join("; ")}`);
    assert.equal(current.session!.attempts.at(-1)!.stageId, stage);
    assert.equal(current.session!.attempts.at(-1)!.status, "accepted", `${stage} author must pass before tool-runtime testing.`);
  }
  assert.equal((await initial.controller.read(id))!.stageId, "literature_survey");
  const pending = async () => { await action({ action: "external-data", enabled: true });
    await initial.controller.command(id, { requestId: "explicit-tool-reservation", action: "continue" });
    const dispatched = await initial.driver.dispatch(id); assert(dispatched.session.pendingWorkspaceTool, dispatched.session.repairIssues.join("; ")); return dispatched.session; };
  return { ...initial, id, root, projects, action, settle, create, pending, requests, apiCalls: () => apiCalls, retrievalCalls: () => retrievalCalls,
    expireStage: () => { clockOffset = 10 * 24 * 60 * 60 * 1000; },
    setAuthor: (value: typeof author) => { author = value; }, setRetrieve: (value: typeof retrieve) => { retrieve = value; } };
}

test("workspace tool runtime: always-on permission still requires a Turn for planning, bounded retrieval and a separately counted author call", async t => {
  const f = await fixture(t), before = (await f.controller.read(f.id))!;
  assert.equal(f.requests[0].attempts.at(-1)!.preparedInput!.responseTemplate.workspaceToolCapability, undefined);
  assert.equal((await f.runtime.read(f.id)).runtime.externalDataAcquisitionEnabled, true);
  assert.equal(f.retrievalCalls(), 0); await f.action({ action: "turn" });
  const tool = (await f.settle()).session!;
  assert.equal(f.apiCalls(), 3); assert.equal(f.retrievalCalls(), 1); assert.equal(tool.totalRequests, before.totalRequests + 1);
  assert.equal(tool.stageId, "literature_survey"); assert.equal(tool.stages.literature_survey.acceptedArtifactIds.length, 0);
  assert.equal(tool.pendingWorkspaceTool, undefined); assert.equal(tool.nextCallKind, "artifact_access");
  assert.equal(tool.attempts.at(-1)!.workspaceToolCompletion!.outcome, "completed");
  assert.equal(tool.attempts.at(-1)!.workspaceToolCompletion!.receiptArtifactIds.length, 3);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 1);
  await f.action({ action: "turn" }); const done = await f.settle(); assert.equal(done.runtime.error, null, done.runtime.error ?? undefined);
  assert.equal(done.session!.stages.literature_survey.status, "accepted"); assert.equal(f.apiCalls(), 4); assert.equal(f.retrievalCalls(), 1);
  assert.equal(f.requests.at(-1)!.attempts.at(-1)!.kind, "artifact_access");
  assert.deepEqual(f.requests.at(-1)!.attempts.at(-1)!.workspaceRetrievalBudget, workspaceRetrievalBudget(1));
  assert.deepEqual(f.requests.at(-1)!.attempts.at(-1)!.preparedInput!.workspaceRetrievalBudget, workspaceRetrievalBudget(1));
  const prepared = f.requests.at(-1)!.attempts.at(-1)!.preparedInput!;
  assert(tool.attempts.at(-1)!.workspaceToolCompletion!.receiptArtifactIds.every(id => prepared.readArtifactIds.includes(id)));
  const policies = done.session!.artifacts.filter(item => (item.content.record as Record<string, unknown>)?.schemaVersion === "v4-workspace-tool-policy-v1"); assert.equal(policies.length, 1);
});

test("workspace tool runtime: enabling acquisition cannot grant permission to an older frozen request", async t => {
  const f = await fixture(t);
  const before = (await f.controller.read(f.id))!;
  await f.controller.appendEvidence(f.id, { requestId: "synthetic-historical-disabled-policy", inputFingerprint: fingerprintForSession(before), content: workspaceToolPolicyRecord(false) }, true);
  const waiting = await f.controller.command(f.id, { requestId: "before-opt-in", action: "continue" });
  const original = waiting.attempts.at(-1)!.preparedInput!; assert.equal(original.responseTemplate.workspaceToolCapability, undefined);
  await f.action({ action: "external-data", enabled: true });
  const current = (await f.controller.read(f.id))!; assert.deepEqual(current.attempts.at(-1)!.preparedInput, original);
  assert.equal(current.artifacts.length, waiting.artifacts.length); assert.equal(f.retrievalCalls(), 0);
});

test("workspace tool runtime: abandoned claimed retrieval restarts as outcome unknown without HTTP or another API call", async t => {
  const f = await fixture(t), pendingSession = await f.pending(), pending = pendingSession.pendingWorkspaceTool!;
  const claimId = `tool:${sha(`${pending.attemptId}\0${pending.responseSha256}`)}`;
  const project = (await f.projects.read(f.id))!;
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = [{ id: claimId, state: "claimed", workspaceTool: pending,
    sourceScopeSha256: readSourcePackageSeed(pendingSession.artifacts.find(item => item.id === "seed")!.content).sourceScopeSha256, checkpointFingerprint: fingerprintForSession(pendingSession) }]; });
  f.runtime.dispose(); const restarted = f.create();
  const passive = await restarted.runtime.read(f.id); assert(passive.session!.pendingWorkspaceTool); assert.equal(f.retrievalCalls(), 0);
  await f.action({ action: "resume" }, restarted.runtime); const done = await f.settle(restarted.runtime);
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "outcome_unknown");
  assert.equal(f.apiCalls(), 3); assert.equal(f.retrievalCalls(), 0); assert.equal(done.session!.totalRequests, 3);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims![0].state, "recorded");
});

test("workspace tool runtime: recorded partial admission replays exact missing records with stable IDs and no resend", async t => {
  const f = await fixture(t), pendingSession = await f.pending(), pending = pendingSession.pendingWorkspaceTool!;
  const claimId = `tool:${sha(`${pending.attemptId}\0${pending.responseSha256}`)}`;
  const sourceScopeSha256 = readSourcePackageSeed(pendingSession.artifacts.find(item => item.id === "seed")!.content).sourceScopeSha256;
  let project = (await f.projects.read(f.id))!;
  project = await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = [{ id: claimId, state: "claimed", workspaceTool: pending, sourceScopeSha256, checkpointFingerprint: fingerprintForSession(pendingSession) }]; });
  const result = await retrieveLiveLiterature({ sourceScopeSha256, queries: pending.queries }, { transport: { mode: "injected_test", send: async () => new Response(raw) } });
  const receipt = await f.projects.blobs.put(f.id, Buffer.from(JSON.stringify({ schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256, outcome: "completed", retrievalResult: result })));
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims![0].state = "recorded"; next.retrievalClaims![0].receipt = receipt; });
  const first = await f.controller.appendEvidence(f.id, { requestId: `retrieval:${claimId}`, inputFingerprint: fingerprintForSession(pendingSession), content: {
    schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: workspaceToolReceiptBinding(pending, "completed"), retrievalResult: result } }, true);
  f.runtime.dispose(); const restarted = f.create(); await f.action({ action: "resume" }, restarted.runtime); const done = await f.settle(restarted.runtime);
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.artifacts.length, first.artifacts.length + 2); assert.equal(f.apiCalls(), 3); assert.equal(f.retrievalCalls(), 0);
  const completion = done.session!.attempts.at(-1)!.workspaceToolCompletion!; assert.equal(new Set(completion.receiptArtifactIds).size, 3);
  assert.deepEqual(done.session!.artifacts.find(item => item.id === first.artifacts.at(-1)!.id), first.artifacts.at(-1));
});

test("workspace tool runtime: Pause aborts retrieval and leaves its saved cancelled receipt for explicit local Resume", async t => {
  const f = await fixture(t), began = deferred<void>(), release = deferred<Response>(); let retrievalCalls = 0;
  f.setRetrieve((input, dependencies) => retrieveLiveLiterature(input, { ...dependencies, transport: { mode: "injected_test", send: async () => { retrievalCalls++; began.resolve(); return release.promise; } } }));
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "auto", enabled: true }); await began.promise;
  await f.runtime.action(f.id, { action: "pause" }); await f.settle();
  const paused = (await f.controller.read(f.id))!; assert(paused.pendingWorkspaceTool); assert.equal(paused.status, "paused");
  assert.equal((await f.projects.read(f.id))!.retrievalClaims![0].state, "recorded");
  release.resolve(new Response(raw));
  await f.action({ action: "resume" }); const done = await f.settle();
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "cancelled");
  assert.equal(retrievalCalls, 1); assert.equal(f.apiCalls(), 3); assert.equal(done.session!.stageId, "literature_survey");
});

test("workspace tool runtime: exhausted task retrieval allowance records failure without HTTP and does not reset the four claims", async t => {
  const f = await fixture(t); await f.pending(); const project = (await f.projects.read(f.id))!;
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = Array.from({ length: 4 }, (_, index) => ({ id: `older-user-search-${index}`, state: "claimed" })); });
  await f.action({ action: "resume" }); const done = await f.settle();
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "failed"); assert.equal(f.retrievalCalls(), 0);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 4); assert.equal(done.session!.nextCallKind, "artifact_access");
});

test("workspace tool runtime: new requests disclose exhausted claims and do not offer a retrieval tool", async t => {
  const f = await fixture(t); const project = (await f.projects.read(f.id))!;
  await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = Array.from({ length: 4 }, (_, index) => ({ id: `prior-uncertain-${index}`, state: "claimed" })); });
  f.setAuthor(session => {
    const request = requestFor(session), prepared = request.preparedInput!;
    assert.deepEqual(prepared.workspaceRetrievalBudget, workspaceRetrievalBudget(4));
    assert.equal(prepared.responseTemplate.workspaceToolCapability, undefined);
    assert.equal(prepared.responseTemplate.workspaceToolCapabilities, undefined);
    assert.match(prepared.prompt, /TASK RETRIEVAL BUDGET: \{"limit":4,"used":4,"remaining":0\}/);
    if (hasLiteratureAssessmentPolicy(request)) return { summary: "Synthetic unavailable evidence; no further retrieval was offered.", read: "all",
      references: [], searchNotes: [], gaps: ["Synthetic evidence missing."], limitations: ["A limited source-only record, not a scientific pass or verified novelty."] };
    return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: session.stageId, disposition: "close_evidence_insufficient", artifacts: [],
      decision: { summary: "Synthetic unavailable evidence; no further retrieval was offered.", evidenceIds: prepared.readArtifactIds, readArtifactIds: prepared.readArtifactIds,
        unresolvedIssues: ["Synthetic evidence missing."], blockingIssues: [], reviewStatus: "complete", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
  });
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" }); const done = await f.settle();
  assert.equal(done.runtime.error, null); assert.equal(f.retrievalCalls(), 0); assert.equal(f.apiCalls(), 3);
  assert.equal(done.session!.attempts.at(-1)!.status, "accepted", done.session!.repairIssues.join("; "));
  assert.equal((await f.projects.read(f.id))!.retrievalClaims!.length, 4);
});

test("workspace tool runtime: disabling is rejected while a tool is pending, and only explicit Resume dispatches retrieval", async t => {
  const f = await fixture(t), pending = await f.pending();
  await assert.rejects(f.action({ action: "external-data", enabled: false }), /cannot be turned off/);
  assert.deepEqual(await f.controller.read(f.id), pending); assert.equal(f.retrievalCalls(), 0);
  await f.action({ action: "resume" }); const done = await f.settle();
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  assert.equal(done.session!.attempts.at(-1)!.workspaceToolCompletion!.outcome, "completed"); assert.equal(f.retrievalCalls(), 1);
});

test("workspace retrieval claim journal cannot delete, rebind, refund or replace recorded results", async t => {
  const f = await fixture(t); let project = (await f.projects.read(f.id))!;
  project = await f.projects.update(f.id, project.revision, next => { next.retrievalClaims = [{ id: "first", state: "claimed" }]; });
  await assert.rejects(f.projects.update(f.id, project.revision, next => { next.retrievalClaims = []; }), /immutable/);
  await assert.rejects(f.projects.update(f.id, project.revision, next => { next.retrievalClaims![0].id = "second"; }), /immutable/);
  const receipt = await f.projects.blobs.put(f.id, Buffer.from("synthetic result"));
  project = await f.projects.update(f.id, project.revision, next => { next.retrievalClaims![0].state = "recorded"; next.retrievalClaims![0].receipt = receipt; });
  await assert.rejects(f.projects.update(f.id, project.revision, next => { next.retrievalClaims![0].state = "claimed"; delete next.retrievalClaims![0].receipt; }), /immutable/);
  const other = await f.projects.blobs.put(f.id, Buffer.from("different result"));
  await assert.rejects(f.projects.update(f.id, project.revision, next => { next.retrievalClaims![0].receipt = other; }), /immutable/);
});

test("workspace tool runtime: Auto follows completed retrieval only through the next counted artifact-access reservation", async t => {
  const f = await fixture(t);
  f.setAuthor(session => {
    if (session.stageId !== "literature_survey") throw new Error("Synthetic fixture stops at the first downstream stage.");
    return session.artifacts.some(item => (item.content.record as Record<string, unknown>)?.category === "literature_document") ? literatureAnswer(session) : toolAnswer(session);
  });
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "auto", enabled: true }); const done = await f.settle();
  assert.equal(done.session!.stages.literature_survey.status, "accepted"); assert.equal(f.retrievalCalls(), 1);
  assert.equal(f.requests[2].attempts.at(-1)!.kind, "author"); assert.equal(f.requests[3].attempts.at(-1)!.kind, "artifact_access");
  assert.equal(done.session!.stages.literature_survey.requests, 2); assert.equal(f.apiCalls(), 5);
});

test("workspace tool runtime: provider over-return keeps all raw data as explicit failed material without selectively admitting extra hits", async t => {
  const f = await fixture(t);
  const second = '<entry><id>http://arxiv.org/abs/2512.01837v1</id><title>Second injected hit</title><summary>Second complete abstract.</summary></entry>';
  const oversized = raw.replace("</feed>", `${second}</feed>`).replace("<opensearch:totalResults>1", "<opensearch:totalResults>2");
  f.setRetrieve((input, dependencies) => {
    assert.equal(input.queries.length, 1); assert.equal(input.queries[0].maxResults, 1, "Two returned hits must exceed the frozen one-hit request, not the compact default of ten.");
    return retrieveLiveLiterature(input, { ...dependencies, transport: { mode: "injected_test", send: async () => new Response(oversized) } });
  });
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" }); const done = await f.settle();
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  const completion = done.session!.attempts.at(-1)!.workspaceToolCompletion!; assert.equal(completion.outcome, "failed"); assert.equal(completion.receiptArtifactIds.length, 1);
  const root = done.session!.artifacts.find(item => item.id === completion.receiptArtifactIds[0])!.content.record as Record<string, unknown>;
  assert.equal(root.retrievalResult, undefined); assert.match(JSON.stringify(root.rejectedRetrievalResult), /Second complete abstract/);
  assert.equal(done.session!.artifacts.filter(item => (item.content.record as Record<string, unknown>)?.category === "literature_document").length, 0);
});

test("workspace tool runtime: serialized caller lookalikes cannot be upgraded into engine-observed acquisition", async t => {
  const f = await fixture(t);
  f.setRetrieve(async (input, dependencies) => structuredClone(await retrieveLiveLiterature(input, { ...dependencies, transport: { mode: "injected_test", send: async () => new Response(raw) } })));
  await f.action({ action: "external-data", enabled: true }); await f.action({ action: "turn" }); const done = await f.settle();
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined); assert.equal(done.session!.pendingWorkspaceTool, undefined);
  const completion = done.session!.attempts.at(-1)!.workspaceToolCompletion!; assert.equal(completion.outcome, "outcome_unknown"); assert.equal(completion.receiptArtifactIds.length, 1);
  const root = done.session!.artifacts.find(item => item.id === completion.receiptArtifactIds[0])!.content.record as Record<string, unknown>;
  assert.equal(root.retrievalResult, undefined); assert.match(String(root.error), /fresh unmodified application/); assert.equal(done.session!.stages.literature_survey.status, "active");
});

test("workspace tool runtime: invalid public search inputs cannot reserve a claim or perform HTTP", async t => {
  const f = await fixture(t); await f.action({ action: "external-data", enabled: true });
  const session = (await f.controller.read(f.id))!;
  for (const queries of [[], [query, query], [{ ...query, maxResults: 11 }], [{ ...query, extra: "not permitted" }]])
    await assert.rejects(f.runtime.search(f.id, { expectedRevision: session.revision, queries }), /one or two exact queries/);
  assert.equal((await f.projects.read(f.id))!.retrievalClaims, undefined); assert.equal(f.retrievalCalls(), 0);
  assert.equal((await f.controller.read(f.id))!.revision, session.revision);
});

test("workspace tool runtime: an expired pending tool preserves failure evidence and advances technically without HTTP or a scientific verdict", async t => {
  const f = await fixture(t), pending = await f.pending(); f.expireStage();
  await f.action({ action: "resume" }); const done = await f.settle();
  assert.equal(done.runtime.error, null, done.runtime.error ?? undefined);
  const completed = done.session!;
  assert.equal(completed.pendingWorkspaceTool, undefined); assert.equal(completed.terminal, null);
  assert.equal(completed.stageId, "idea_generation"); assert.equal(completed.status, "ready");
  assert.equal(completed.forwardCompletion!.outcome, "technical_stop"); assert.equal(completed.forwardCompletion!.issues.at(-1)!.decisionAttemptId, null);
  assert.equal(completed.attempts.at(-1)!.workspaceToolCompletion!.outcome, "failed");
  assert.equal(completed.attempts.at(-1)!.response, pending.attempts.at(-1)!.response);
  assert.equal(completed.attempts.at(-1)!.status, "tool_requested"); assert.equal(completed.attempts.length, pending.attempts.length);
  assert.equal(completed.totalRequests, pending.totalRequests); assert.deepEqual(completed.stages.literature_survey.calls, pending.stages.literature_survey.calls);
  assert.equal(completed.attempts.at(-1)!.deadlineAt, pending.attempts.at(-1)!.deadlineAt);
  assert.deepEqual(completed.limits, pending.limits); assert.equal(completed.deadlineAt, pending.deadlineAt);
  assert.deepEqual(completed.artifacts.slice(0, pending.artifacts.length), pending.artifacts);
  const added = completed.artifacts.slice(pending.artifacts.length), downgrade = added.find(artifact => artifact.kind === "workflow_downgrade")!;
  assert(downgrade); assert.equal(downgrade.author, "local_mechanical"); assert.equal(downgrade.content.scientificAcceptance, false);
  const completion = completed.attempts.at(-1)!.workspaceToolCompletion!;
  assert.equal(completion.receiptArtifactIds.length, 1);
  assert(added.some(artifact => artifact.id === completion.receiptArtifactIds[0] && artifact.author === "local_mechanical"));
  assert.equal(completed.artifacts.some(artifact => artifact.kind === "final_report"), false, "No final scientific report is fabricated from an expired tool.");
  assert.equal(f.retrievalCalls(), 0); assert.equal(f.apiCalls(), 3); assert.equal(completed.stages.literature_survey.acceptedArtifactIds.length, 0);
  const claims = (await f.projects.read(f.id))!.retrievalClaims;
  await f.runtime.read(f.id); await f.driver.dispatch(f.id);
  assert.deepEqual(await f.controller.read(f.id), completed); assert.deepEqual((await f.projects.read(f.id))!.retrievalClaims, claims);
  assert.equal(f.apiCalls(), 3); assert.equal(f.retrievalCalls(), 0, "Neither reads nor dispatch without a fresh reservation may resend the expired operation.");
});
