/** Runtime wiring tests only. Every scientific reply and HTTP provider is an explicit synthetic fixture. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { AuthorProfile, ModelConfig } from "../src/types.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { fingerprintForSession, stageContract } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { hasLiteratureAssessmentPolicy } from "../src/v4/literatureAssessmentPolicy.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { validateManualLiterature } from "../src/v4/manualLiteratureStage.js";
import { projectFinalDelivery } from "../src/v4/workspaceViews.js";
import { workspaceToolPolicyRecord } from "../src/v4/workspaceToolRequests.js";
import type { V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";
import { providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import { syntheticIdeaWire } from "./helpers/v4IdeaWireFixture.js";

const registered: ModelConfig = { id: "registry-exact-a", model: "synthetic-provider-model-a", label: "Synthetic model A", provider: "openai-compatible", baseUrl: "https://provider.invalid/v1" };
const other: ModelConfig = { ...registered, id: "registry-exact-b", model: "synthetic-provider-model-b", label: "Synthetic model B" };
const author: AuthorProfile = { id: "synthetic-author", name: "Test Author", affiliation: "Test Laboratory", address: "Test address", email: "author@example.invalid", orcid: "", fund: "Synthetic test funding" };
const sourceText = String.raw`\documentclass{article}\begin{document}
Test-only algebra fixture, not a real paper. Define \(r\) and \(q\).
\begin{equation}q=2r.\end{equation}
No experiment or real novelty evidence is supplied.\end{document}`;
function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
  assert(attempt?.preparedInput, `Expected reserved request at ${session.stageId}: ${session.repairIssues.join("; ")}`);
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId, kind: attempt.kind,
    modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: session.artifacts,
    requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: session.repairIssues,
    signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider,
    sourceAssessmentPolicy: session.sourceAssessmentPolicy, literatureAssessmentPolicy: session.literatureAssessmentPolicy, ideaAssessmentPolicy: session.ideaAssessmentPolicy,
    dataSourceDiscoveryPolicy: session.dataSourceDiscoveryPolicy, retrievalIncrementPolicy: session.retrievalIncrementPolicy,
    dataDerivationAssessmentPolicy: session.dataDerivationAssessmentPolicy };
}
type FixtureAnswer = V4StageResult | Record<string, unknown>;
function answerFor(session: V4Session): FixtureAnswer {
  const request = requestFor(session);
  if (["source_resolution_digest", "source_formula_ledger"].includes(session.stageId)) {
    assert.deepEqual(session.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
    assert.equal(request.preparedInput!.responseTemplate.templateKind, "source_assessment_slots_v1");
    return { summary: "Synthetic exact linear relation, not a real scientific result.", read: "all", questions: [], claims: [],
      annotations: [{ ref: "F1", role: "Synthetic source equality.", assessment: "executable", missing: [] },
        { ref: "I1", role: "Synthetic source symbol.", assessment: "executable", missing: [] },
        { ref: "I2", role: "Synthetic source symbol.", assessment: "executable", missing: [] }],
      notes: [], limitations: ["No real-world science or independent verification is established by this fixture."] };
  }
  const reads = request.preparedInput!.readArtifactIds;
  if (session.stageId === "literature_survey") {
    const evidence = session.artifacts.find(item => item.kind === "external_evidence" && (item.content.record as Record<string, unknown>)?.accessLevel === "full_text");
    assert(evidence, "Test comparator must be explicitly admitted before the literature request.");
    if (hasLiteratureAssessmentPolicy(request)) {
      assert.equal(request.preparedInput!.responseTemplate.templateKind, "literature_assessment_slots_v1");
      const directory = request.preparedInput!.responseTemplate.directory as { documents: Array<{ ref: string; evidenceArtifactId: string; accessLevel: string }> };
      const document = directory.documents.find(item => item.evidenceArtifactId === evidence.id); assert(document); assert.equal(document.accessLevel, "full_text");
      return { summary: "Supplied synthetic comparator only; not an actual survey.", read: "all",
        references: [{ ref: document.ref, relevance: "Synthetic relation audit.", findings: "Test-only comparison.", limitations: ["No real novelty evidence."] }],
        searchNotes: [], gaps: ["Real scientific novelty remains unassessed."], limitations: ["No live search was performed. No real journal judgment follows from this fixture."] };
    }
    return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: session.stageId, disposition: "advance",
      artifacts: [{ kind: "literature_survey", content: { summary: "Supplied synthetic comparator only; not an actual survey.", evidenceScope: "supplied_only",
        references: [{ evidenceArtifactId: evidence.id, locator: "/text", accessLevel: "full_text", topicRelevance: "Synthetic relation audit.", findings: "Test-only comparison.", limitations: ["No real novelty evidence."] }],
        searchRecords: [], unresolvedIssues: [], limitationsAndUnknowns: ["No live search was performed."], downstreamUseRules: ["No real journal judgment follows from this fixture."] } }],
      decision: { summary: "Test-only bounded survey.", evidenceIds: reads, readArtifactIds: reads, unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
  }
  const result = providedResearchTestResult(request, { calculationRequired: false });
  result.decision.readArtifactIds = reads;
  if (request.ideaAssessmentPolicy && ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"].includes(request.stageId)) return syntheticIdeaWire(result);
  return result;
}
const wire = (answer: FixtureAnswer) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }],
  usage: { prompt_tokens: 11, completion_tokens: 22 } }), { status: 200 });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
// Hosted Windows has slower durable writes under the full suite. These are test watchdogs only.
const hostedWindowsCorrectness = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" && process.env.AP_LW_HOSTED_CORRECTNESS === "true";
const hostedLifecycleWatchdogMs = hostedWindowsCorrectness ? 30_000 : 5_000;
async function bounded<T>(promise: Promise<T>, milliseconds = 5000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try { return await Promise.race([promise, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`Offline runtime test exceeded ${milliseconds} ms.`)), milliseconds); })]); }
  finally { if (timer) clearTimeout(timer); }
}
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-original-runtime-test-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "science-blobs") }) });
  const controllers: V4Controller[] = [], runtimes: V4OriginalWorkspaceRuntime[] = [];
  const makeController = () => { const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("Legacy provider execution is forbidden in runtime tests."); } } }); controllers.push(controller); return controller; };
  const controller = makeController(), projects = new V4WorkspaceProjects(path.join(root, "projects")), metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  let modelReads = 0, createdId: string | null = null;
  let retrieve: typeof retrieveLiveLiterature = async () => { throw new Error("Live literature acquisition is forbidden in this runtime fixture."); };
  const requests: Array<{ url: string; body: Record<string, unknown>; session: V4Session }> = [], resolvedIds: string[] = [];
  let send = async (session: V4Session): Promise<Response> => wire(answerFor(session));
  const readModels = async () => { modelReads++; return structuredClone([registered, other]); };
  const makeDriver = (owner: V4Controller) => new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller: owner, readModels,
    resolveModel: async id => { resolvedIds.push(id); const model = [registered, other].find(item => item.id === id); assert(model); return { ...model, apiKey: "test-only-not-a-secret" }; },
    fetch: (async (url, init) => {
      assert(createdId); const session = await owner.read(createdId); assert(session?.activeAttemptId, "An HTTP test dispatch must already have a durable reservation.");
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)), session: structuredClone(session) });
      return send(session);
    }) as typeof fetch });
  const driver = makeDriver(controller);
  const makeRuntime = (owner = controller, transport = driver) => {
    const runtime = new V4OriginalWorkspaceRuntime({ projects, controller: owner, driver: transport, metadata, readModels, workspacePath: async () => path.join(root, "workspace"),
      acquire: async () => { throw new Error("Live source acquisition is forbidden in this runtime fixture."); }, retrieve: (...args) => retrieve(...args) });
    runtimes.push(runtime); return runtime;
  };
  const runtime = makeRuntime();
  t.after(async () => {
    runtimes.forEach(item => item.dispose());
    for (const project of await projects.list()) await Promise.all(runtimes.map(item => item.settle(project.id)));
    controllers.forEach(item => item.dispose());
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-original-runtime-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const draft = async () => {
    const created = await runtime.create(); assert(created.draft); createdId = created.draft.id;
    const edited = await runtime.edit(created.draft.id, { expectedRevision: created.draft.revision, title: "Synthetic runtime test", authors: [author] });
    return runtime.file(created.draft.id, { expectedRevision: edited.draft!.revision, fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(sourceText).toString("base64") });
  };
  const action = async (id: string, input: Record<string, unknown>) => { const view = await runtime.read(id); return runtime.action(id, { expectedRevision: view.session?.revision ?? view.draft!.revision, modelId: registered.id, ...input }); };
  const settle = async (id: string, watchdogMs = 180_000) => {
    try { await bounded(runtime.settle(id), watchdogMs); }
    catch (error) { const latest = await controller.read(id); throw new Error(`${(error as Error).message} Stage=${latest?.stageId}; calls=${requests.length}; issues=${latest?.repairIssues.join("; ")}; reason=${latest?.stages[latest.stageId].reason}`, { cause: error }); }
    const view = await runtime.read(id); assert.equal(view.runtime.error, null, view.runtime.error ?? undefined); return view;
  };
  return { root, controller, driver, runtime, projects, metadata, requests, resolvedIds, draft, action, settle, makeController, makeDriver, makeRuntime,
    modelReads: () => modelReads, setSend: (value: typeof send) => { send = value; }, setRetrieve: (value: typeof retrieve) => { retrieve = value; } };
}

test("workspace draft listing uses metadata, excludes corrupt sessions and rechecks concurrent activation", async t => {
  const f = await fixture(t);
  const projects = await Promise.all(Array.from({ length: 4 }, () => f.runtime.create()));
  const [known, corrupt, activating, draft] = projects.map(p => p.draft!.id);
  const list = f.controller.list.bind(f.controller), read = f.controller.read.bind(f.controller);
  const reads: string[] = [];
  f.controller.list = async () => ({ schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only",
    sessions: [{ id: known } as Awaited<ReturnType<typeof list>>["sessions"][number]],
    issues: [{ sessionId: corrupt, code: "integrity_error", message: "Synthetic damaged journal; not a draft." }] });
  f.controller.read = async id => { reads.push(id); return id === activating ? { id } as V4Session : null; };
  const before = await f.projects.list();
  assert.deepEqual((await f.runtime.list()).drafts.map(d => d.id), [draft]);
  assert.deepEqual(reads.sort(), [activating, draft].sort());
  assert.equal((await f.controller.list()).issues.length, 1);
  assert.deepEqual(await f.projects.list(), before);
  f.controller.list = async () => { throw new Error("Metadata unavailable"); };
  await assert.rejects(f.runtime.list(), /Metadata unavailable/);
  f.controller.list = list;
  f.controller.read = async () => { throw new Error("Candidate journal changed or corrupt"); };
  await assert.rejects(f.runtime.list(), /Candidate journal/);
  f.controller.read = read;
  assert.equal(f.requests.length, 0);
});

test("workspace runtime: draft upload activates the same project and a Turn passes mechanical intake into exactly one reserved API call", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  assert.equal(uploaded.session, null); assert.equal(f.requests.length, 0); assert.equal(await f.controller.read(id), null);
  assert.equal(uploaded.draft!.sourceFiles[0].rawBytes, Buffer.byteLength(sourceText));
  await f.action(id, { action: "turn", content: "start" });
  const done = await f.settle(id), session = done.session!;
  assert.equal(session.id, id); assert.equal(done.draft, null); assert.equal(session.stages.reference_intake.status, "accepted");
  assert.equal(session.stages.reference_intake.requests, 0); assert.equal(session.stages.source_resolution_digest.status, "accepted");
  assert.equal(session.stageId, "source_formula_ledger"); assert.equal(session.totalRequests, 1); assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].session.activeAttemptId, f.requests[0].session.attempts[0].id);
  assert.equal(f.requests[0].body.model, registered.model); assert.equal(f.requests[0].url, "https://provider.invalid/v1/chat/completions");
  assert.equal((f.requests[0].body.messages as Array<{ content: string }>)[0].content, f.requests[0].session.attempts[0].preparedInput!.prompt);
  assert.equal((await f.metadata.read()).items.find(item => item.sessionId === id)?.title, "Synthetic runtime test");
  await assert.rejects(f.runtime.file(id, { expectedRevision: session.revision, fileName: "replacement.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(sourceText).toString("base64") }), /frozen/i);
});

test("workspace runtime: native raw provider slots, one bound correction and sparse quarantine reach Literature without an external builder", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  const summary = "Synthetic Source scope with a deliberately incomplete first reading declaration.";
  f.setSend(async session => {
    if (session.stageId === "source_resolution_digest") return wire(session.attempts.at(-1)!.kind === "format_repair"
      ? { patch: { read: "all" } }
      : { summary, read: false, notes: [{ ref: "C1", text: "This synthetic note remains unchanged across format correction." }] });
    assert.equal(session.stageId, "source_formula_ledger");
    return wire({ summary: "Sparse source-only annotations, not a scientific pass.", read: "all",
      annotations: [{ ref: "F1", role: "Synthetic exact relation.", assessment: "partial", missing: ["No independent scientific verification."] },
        { ref: "I1", role: "Status omitted deliberately." }, { ref: "F999", role: "Unknown identity; retain but do not bind.", assessment: "executable", missing: [] }],
      notes: [], limitations: ["Most inline annotations are unassessed."] });
  });
  await f.action(id, { action: "auto", enabled: true, stopAfterStageId: "source_formula_ledger" });
  const stopped = await f.settle(id), snapshot = stopped.session!;
  assert.deepEqual(snapshot.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  assert.equal(snapshot.stageId, "literature_survey"); assert.equal(snapshot.status, "paused");
  assert.equal(snapshot.stages.source_resolution_digest.status, "accepted"); assert.equal(snapshot.stages.source_formula_ledger.status, "accepted");
  assert.equal(snapshot.stages.source_resolution_digest.calls.format_repair, 1); assert.equal(snapshot.stages.source_formula_ledger.calls.format_repair, 0);
  assert.equal(f.requests.length, 3); assert.equal(snapshot.totalRequests, 3);
  const digest = snapshot.artifacts.find(item => item.kind === "source_resolution_digest")!.content;
  const authoring = digest.sourceAuthoring as Record<string, unknown>, history = authoring.correction as Record<string, unknown>;
  assert.deepEqual(JSON.parse(String(authoring.raw)), { patch: { read: "all" } });
  assert.equal(JSON.parse(String(history.sourceResponse)).read, false);
  assert.equal(digest.conciseSummary, summary);
  const ledger = snapshot.artifacts.find(item => item.kind === "source_formula_ledger")!.content;
  assert.equal(ledger.status, "recorded"); assert.equal(ledger.scope, "catalogued_not_scientifically_certified");
  assert.equal((ledger.equations as Record<string, unknown>[])[0].assessmentStatus, "assessed");
  assert((ledger.inlineMathEntries as Record<string, unknown>[]).every(row => row.assessmentStatus === "unassessed"));
  assert.equal((ledger.quarantinedAssessments as unknown[]).length, 2);
  assert.equal(Object.hasOwn(JSON.parse(snapshot.attempts.at(-1)!.response!), "artifacts"), false, "The fake provider sends native slots, not a locally authored envelope.");
  const owner = f.makeController(), restarted = f.makeRuntime(owner, f.makeDriver(owner));
  assert.deepEqual((await restarted.read(id)).session, snapshot); assert.equal(f.requests.length, 3);
  await f.controller.appendEvidence(id, { requestId: "native-source-test-comparator", inputFingerprint: fingerprintForSession(snapshot), content: prepareExternalEvidence({
    category: "literature_document", title: "Synthetic comparator for native Source test", fileName: "comparison.txt", mediaType: "text/plain", accessLevel: "full_text", observedAt: "2026-09-14T00:00:00Z",
    contentBase64: Buffer.from("Test-only comparison text, not a real paper or scientific evidence.").toString("base64") }) });
  f.setSend(async session => wire(answerFor(session)));
  await f.action(id, { action: "resume" }); const continued = (await f.settle(id)).session!;
  assert.equal(continued.stages.literature_survey.status, "accepted", continued.repairIssues.join("; "));
  assert.equal(continued.stageId, "idea_generation"); assert.equal(continued.stages.idea_generation.status, "not_started");
  assert.equal(f.requests.length, 4); assert.equal(continued.totalRequests, 4);
  assert.deepEqual(continued.artifacts.find(item => item.kind === "source_formula_ledger"), snapshot.artifacts.find(item => item.kind === "source_formula_ledger"));
});

test("workspace runtime: persisted partial-run scope survives restart; only explicit user Continue releases a reached stop",async t=>{
  const f=await fixture(t),uploaded=await f.draft(),id=uploaded.draft!.id;
  await f.action(id,{action:"auto",enabled:true,stopAfterStageId:"source_resolution_digest"});
  const paused=await f.settle(id);assert.equal(paused.session!.stageId,"source_formula_ledger");
  assert.equal(paused.session!.status,"paused");assert.equal(paused.session!.stageStopBoundary?.paused,true);assert.equal(f.requests.length,1);
  assert.equal((await f.projects.read(id))!.stopAfterStageId,"source_resolution_digest");
  const owner=f.makeController(),restarted=f.makeRuntime(owner,f.makeDriver(owner));
  assert.deepEqual((await restarted.read(id)).session,paused.session);
  await f.action(id,{action:"auto",enabled:true});await f.settle(id);assert.equal(f.requests.length,1);
  assert.deepEqual((await f.runtime.read(id)).session,paused.session);
  await f.action(id,{action:"resume"});const continued=await f.settle(id);
  assert.equal(continued.session!.stageId,"literature_survey");assert.equal(continued.session!.stageStopBoundary,undefined);
  assert.equal((await f.projects.read(id))!.stopAfterStageId,undefined);assert.equal(f.requests.length,2);
  assert.equal(continued.session!.deadlineAt,paused.session!.deadlineAt);
});

test("workspace runtime: chat 1 and Continue release the same saved boundary without becoming evidence", async t => {
  for (const content of [" 1\n", "Continue"]) await t.test(content.trim(), async sub => {
    const f = await fixture(sub), uploaded = await f.draft(), id = uploaded.draft!.id;
    await f.action(id, { action: "auto", enabled: true, stopAfterStageId: "source_resolution_digest" });
    const paused = (await f.settle(id)).session!;
    assert.equal(paused.stageStopBoundary?.paused, true); assert.equal(f.requests.length, 1);
    const sourceRecords = paused.artifacts.filter(item => item.author === "user_seed" || item.kind === "source_resolution_digest");
    const evidence = paused.artifacts.filter(item => item.kind === "external_evidence");
    await f.action(id, { action: "turn", content });
    const resumed = (await f.settle(id)).session!;
    assert.equal(resumed.stageId, "literature_survey"); assert.equal(resumed.stages.source_formula_ledger.status, "accepted");
    assert.equal(resumed.stageStopBoundary, undefined); assert.equal((await f.projects.read(id))!.stopAfterStageId, undefined);
    assert.equal(resumed.totalRequests, 2); assert.equal(f.requests.length, 2); assert.equal(resumed.deadlineAt, paused.deadlineAt);
    assert.deepEqual(resumed.artifacts.filter(item => item.author === "user_seed" || item.kind === "source_resolution_digest"), sourceRecords);
    assert.deepEqual(resumed.artifacts.filter(item => item.kind === "external_evidence"), evidence);
    assert.equal(resumed.attempts.at(-1)!.inputFingerprint, fingerprintForSession(paused));
  });
});

test("workspace runtime: lightweight 2 syntax remains ordinary complete user evidence in the old runtime", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  await f.action(id, { action: "auto", enabled: true, stopAfterStageId: "source_resolution_digest" });
  const paused = (await f.settle(id)).session!;
  const evidence = paused.artifacts.filter(item => item.kind === "external_evidence");
  // Ordinary prose cannot release an old v4 scope boundary. The new lightweight command
  // must behave exactly like that prose here, not become a Resume alias.
  await f.action(id, { action: "turn", content: "2 Keep this synthetic user instruction, not a lightweight redo." });
  const continued = (await f.settle(id)).session!;
  assert.equal(continued.artifacts.filter(item => item.kind === "external_evidence").length, evidence.length);
  assert.equal(continued.stageStopBoundary?.paused, true);
  assert.equal(continued.totalRequests, 1);
  assert.equal(f.requests.length, 1);
  // After an ordinary first turn, 2-prefixed text remains a complete user instruction.
  const g = await fixture(t), second = await g.draft(), nextId = second.draft!.id;
  await g.action(nextId, { action: "turn", content: "2 Keep this synthetic instruction as source evidence." });
  const admitted = (await g.settle(nextId)).session!;
  assert.ok(admitted.artifacts.some(item => item.kind === "external_evidence"
    && (item.content.record as Record<string, unknown>)?.title === "Complete user instruction"));
});

test("workspace runtime: acquisition is always enabled, rejects disabling and never dispatches or rewrites historical preferences on read", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  assert.equal(uploaded.runtime.externalDataAcquisitionEnabled, true);
  const original = (await f.projects.read(id))!; assert.equal(original.externalDataAcquisitionEnabled, true);
  const historical = await f.projects.update(id, original.revision, next => { next.externalDataAcquisitionEnabled = false; });
  const reads = f.modelReads(), credentials = f.resolvedIds.length;
  for (let index = 0; index < 2; index++) {
    const view = await f.runtime.read(id); assert.equal(view.runtime.externalDataAcquisitionEnabled, true);
    assert.equal(view.runtime.autoResearchEnabled, false); assert.equal(view.runtime.busy, false); assert.equal(view.session, null);
    await f.runtime.action(id, { action: "external-data", enabled: true, expectedRevision: historical.revision });
    await assert.rejects(f.runtime.action(id, { action: "external-data", enabled: false, expectedRevision: historical.revision }), /always available.*cannot be turned off.*No request was dispatched/);
  }
  await f.runtime.list(); await f.runtime.settle(id);
  assert.deepEqual(await f.projects.read(id), historical); assert.equal(await f.controller.read(id), null);
  assert.equal(f.requests.length, 0); assert.equal(f.modelReads(), reads); assert.equal(f.resolvedIds.length, credentials);
});

test("workspace runtime: a legacy false preference and policy cannot suppress future retrieval permission, while frozen pending input stays unchanged", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  for (let index = 0; index < 2; index++) { await f.action(id, { action: "turn" }); await f.settle(id); }
  let state = (await f.controller.read(id))!; assert.equal(state.stageId, "literature_survey");
  const project = (await f.projects.read(id))!;
  const historicalProject = await f.projects.update(id, project.revision, next => { next.externalDataAcquisitionEnabled = false; });
  state = await f.controller.appendEvidence(id, { requestId: "synthetic-historical-disabled-policy", inputFingerprint: fingerprintForSession(state), content: workspaceToolPolicyRecord(false) }, true);
  const historicalPolicy = state.artifacts.at(-1)!;
  await f.runtime.action(id, { action: "pause" });
  const before = (await f.controller.read(id))!, began = deferred<void>(), response = deferred<Response>();
  f.setSend(async current => {
    assert(current.attempts.at(-1)!.preparedInput!.responseTemplate.workspaceToolCapability, "A newly prepared Literature request gets current bounded retrieval permission.");
    began.resolve(); return response.promise;
  });
  await f.action(id, { action: "turn", content: "1" }); await bounded(began.promise, 30_000);
  const pending = (await f.controller.read(id))!, frozen = pending.attempts.at(-1)!;
  assert.equal(f.requests.length, 3); assert.equal(pending.totalRequests, before.totalRequests + 1);
  assert.deepEqual(pending.artifacts.find(item => item.id === historicalPolicy.id), historicalPolicy);
  const policies = pending.artifacts.filter(item => (item.content.record as Record<string, unknown>)?.schemaVersion === "v4-workspace-tool-policy-v1");
  assert.equal((policies.at(-1)!.content.record as Record<string, unknown>).enabled, true);
  await f.runtime.action(id, { action: "external-data", enabled: true, expectedRevision: pending.revision });
  await assert.rejects(f.runtime.action(id, { action: "external-data", enabled: false, expectedRevision: pending.revision }), /cannot be turned off/);
  assert.deepEqual(await f.controller.read(id), pending); assert.deepEqual((await f.controller.read(id))!.attempts.at(-1), frozen);
  await f.runtime.action(id, { action: "pause" }); response.resolve(new Response("Synthetic discarded late response.")); await f.runtime.settle(id);
  assert.equal(f.requests.length, 3); assert.equal((await f.projects.read(id))!.externalDataAcquisitionEnabled, false);
  assert.equal(historicalProject.externalDataAcquisitionEnabled, false);
  for (const artifact of before.artifacts) assert.deepEqual((await f.controller.read(id))!.artifacts.find(item => item.id === artifact.id), artifact);
});

test("workspace runtime: failed source with Literature stop never searches, executes, or locally closes beyond the scope",async t=>{
  const f=await fixture(t),uploaded=await f.draft(),id=uploaded.draft!.id;
  f.setSend(async()=>new Response(JSON.stringify({error:{message:"Synthetic permanent source failure"}}),{status:400}));
  await f.action(id,{action:"auto",enabled:true,stopAfterStageId:"literature_survey"});
  await bounded(f.runtime.settle(id));
  const paused=await f.runtime.read(id),state=paused.session!;
  assert.match(paused.runtime.error!, /Model request failed.*HTTP 400/);
  assert.equal(state.status,"paused");assert.equal(state.stageId,"idea_generation");assert.equal(state.terminal,null);
  assert.equal(state.stages.literature_survey.status,"not_executed");assert.equal(state.stages.idea_generation.status,"not_started");
  assert.equal(state.stages.final_report.status,"not_started");assert(state.attempts.every(a=>a.stageId==="source_resolution_digest"));
  assert.equal(paused.runtime.autoResearchEnabled,false);assert.equal(paused.runtime.busy,false);
  await assert.rejects(f.runtime.action(id,{action:"resume",expectedRevision:state.revision-1}),/revision|checkpoint/i);
  assert.deepEqual((await f.runtime.read(id)).session,state);
});

test("workspace runtime: HTTP 402 stops unbounded Auto at the failed checkpoint without a Final request or altered accepted records", async t => {
  for (const stageId of ["source_resolution_digest", "source_formula_ledger"]) await t.test(stageId, async sub => {
    const f = await fixture(sub), uploaded = await f.draft(), id = uploaded.draft!.id;
    if (stageId === "source_formula_ledger") { await f.action(id, { action: "turn" }); await f.settle(id); }
    const before = await f.controller.read(id), priorCalls = f.requests.length;
    const raw = JSON.stringify({ error: { code: "InsufficientBalance", message: "Synthetic balance refusal; secret-fixture-value must stay private." } });
    f.setSend(async () => new Response(raw, { status: 402 }));
    await f.action(id, { action: "auto", enabled: true }); await bounded(f.runtime.settle(id), hostedLifecycleWatchdogMs);
    const stopped = await f.runtime.read(id), state = stopped.session!, transport = await f.driver.read(id);
    assert.equal(state.stageId, stageId); assert.equal(state.status, "paused"); assert.equal(state.forwardOperatorPaused, true);
    assert.equal(state.terminal, null); assert.equal(state.activeAttemptId, null); assert.equal(state.activeCommandKey, null);
    assert.equal(state.stages[stageId].status, "failed"); assert.equal(state.forwardCompletion?.outcome, "technical_stop");
    assert.equal(state.stages.final_report.status, "not_started"); assert(!state.artifacts.some(item => item.kind === "final_report"));
    assert.equal(stopped.runtime.busy, false); assert.equal(stopped.runtime.autoResearchEnabled, false);
    assert.equal(transport.binding?.enabled, false); assert.equal(f.requests.length, priorCalls + 1);
    assert.equal(state.stages[stageId].calls.transport_retry, 0); assert.equal(state.stages[stageId].calls.format_repair, 0);
    assert.match(stopped.runtime.error!, /HTTP 402.*account payment or balance.*Auto Research is off/);
    assert.doesNotMatch(stopped.runtime.error!, /secret-fixture-value/);
    const receipt = transport.receipts.at(-1)!;
    assert.equal(receipt.status, "failed"); assert.equal(receipt.retryable, false); assert.equal(receipt.wire?.httpStatus, 402);
    const stored = await f.driver.readReceipt(id, receipt.attemptId);
    assert.equal(stored!.wire!.responseText, raw); assert.equal(stored!.wire!.complete, true);
    if (before) for (const [key, stage] of Object.entries(before.stages)) if (stage.status === "accepted") {
      assert.deepEqual(state.stages[key], stage);
      for (const artifactId of stage.acceptedArtifactIds)
        assert.deepEqual(state.artifacts.find(item => item.id === artifactId), before.artifacts.find(item => item.id === artifactId));
    }
    const owner = f.makeController(), restarted = f.makeRuntime(owner, f.makeDriver(owner));
    assert.deepEqual((await restarted.read(id)).session, state); await restarted.list(); await restarted.settle(id);
    assert.equal(f.requests.length, priorCalls + 1);
    await f.driver.cancel(id); assert.deepEqual(await f.driver.read(id), transport, "Repeated disabling is idempotent.");
    assert.deepEqual(await f.controller.read(id), state);
  });
});

test("workspace runtime: recovery of a persisted HTTP 402 pauses before failure admission and never re-enables or schedules Final", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  await f.action(id, { action: "turn" }); const before = (await f.settle(id)).session!;
  const waiting = await f.controller.command(id, { requestId: "prepare-ledger-before-synthetic-crash", action: "continue" });
  f.setSend(async () => new Response(JSON.stringify({ error: { code: "InsufficientBalance", message: "Synthetic account exhausted." } }), { status: 402 }));
  const failed = await f.driver.dispatch(id);
  assert.equal(failed.kind, "failed"); assert.equal(failed.session.activeAttemptId, waiting.activeAttemptId);
  const owner = f.makeController(), driver = f.makeDriver(owner), restarted = f.makeRuntime(owner, driver);
  await restarted.action(id, { action: "resume", expectedRevision: waiting.revision, modelId: registered.id });
  await bounded(restarted.settle(id));
  const stopped = await restarted.read(id), state = stopped.session!;
  assert.equal(state.stageId, "source_formula_ledger"); assert.equal(state.status, "paused"); assert.equal(state.terminal, null);
  assert.equal(state.forwardOperatorPaused, true); assert.equal(state.stages.source_formula_ledger.status, "failed");
  assert.equal(state.activeAttemptId, null); assert.equal(state.activeCommandKey, null); assert.equal(state.stages.final_report.status, "not_started");
  assert.equal(stopped.runtime.autoResearchEnabled, false); assert.equal(stopped.runtime.busy, false);
  assert.equal((await driver.read(id)).binding?.enabled, false); assert.equal(f.requests.length, 2);
  assert.deepEqual(state.stages.source_resolution_digest, before.stages.source_resolution_digest);
  assert.deepEqual(state.artifacts.find(item => item.kind === "source_resolution_digest"), before.artifacts.find(item => item.kind === "source_resolution_digest"));
  assert.equal((await driver.readReceipt(id, failed.failure!.attemptId))!.wire!.httpStatus, 402);
});

test("workspace runtime: the HTTP 402 circuit does not change authentication, rate-limit or server-failure routing", async t => {
  for (const status of [401, 429, 503]) await t.test(String(status), async sub => {
    const f = await fixture(sub), uploaded = await f.draft(), id = uploaded.draft!.id;
    f.setSend(async () => new Response(JSON.stringify({ error: { message: "Synthetic unchanged non-payment failure." } }), { status }));
    await f.action(id, { action: "auto", enabled: true }); await bounded(f.runtime.settle(id), 15_000);
    const stopped = await f.runtime.read(id), transport = await f.driver.read(id);
    assert.equal(transport.binding?.enabled, true, "Only HTTP 402 disables this binding in the new circuit.");
    if (status === 401) { assert(stopped.session!.terminal); assert.equal(f.requests.length, 2); }
    else {
      assert.equal(stopped.session!.status, "paused"); assert.equal(stopped.session!.terminal, null);
      assert.equal(stopped.session!.stageId, "source_resolution_digest"); assert.equal(stopped.session!.nextCallKind, "transport_retry");
      assert.equal(f.requests.length, 1); assert.equal(transport.receipts.at(-1)!.retryable, true);
    }
  });
});

test("workspace runtime: a source authentication failure stays visible after forward movement without exposing provider text or mutating history", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  f.setSend(async () => new Response(JSON.stringify({ error: { message: "Rejected secret-fixture-value", type: "authentication_error" } }), { status: 401 }));
  await f.action(id, { action: "turn" }); await bounded(f.runtime.settle(id));
  const before = await f.controller.read(id), project = await f.projects.read(id), transport = await f.driver.read(id);
  assert.equal(before!.stages.reference_intake.status, "accepted");
  assert.equal(before!.stages.source_resolution_digest.status, "failed");
  assert.equal(before!.stageId, "source_formula_ledger");
  const visible = await f.runtime.read(id);
  assert.match(visible.runtime.error!, /HTTP 401.*Models.*API key.*Save Model/);
  assert.match(visible.runtime.error!, /Source Digest failed.*does not mean it passed/);
  assert.match(visible.runtime.error!, /New Project/);
  assert.doesNotMatch(visible.runtime.error!, /secret-fixture-value/);
  assert.equal(visible.runtime.busy, false); assert.equal(visible.runtime.autoResearchEnabled, false);
  await f.runtime.read(id);
  assert.deepEqual(await f.controller.read(id), before); assert.deepEqual(await f.projects.read(id), project);
  assert.deepEqual(await f.driver.read(id), transport); assert.equal(f.requests.length, 1);
});

test("workspace runtime: Auto completes a bounded synthetic no-calculation chain and supplies exact author metadata before manuscript reservation", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  await f.action(id, { action: "turn" }); let session = (await f.settle(id)).session!;
  await f.controller.appendEvidence(id, { requestId: "synthetic-comparator", inputFingerprint: fingerprintForSession(session), content: prepareExternalEvidence({
    category: "literature_document", title: "Synthetic comparator, not a real paper", fileName: "method.txt", mediaType: "text/plain", accessLevel: "full_text", observedAt: "2026-09-08T00:00:00Z",
    contentBase64: Buffer.from("Synthetic test comparison of exact q=2r; not real literature evidence.").toString("base64") }) });
  await f.action(id, { action: "auto", enabled: true });
  // The 18 synthetic calls include durable state transitions and verification. The hosted
  // Windows watchdog allows for cumulative slow I/O without changing runtime budgets.
  const done = await f.settle(id, hostedWindowsCorrectness ? 1_200_000 : 300_000); session = done.session!;
  assert.equal(session.terminal?.kind, "manuscript_candidate"); assert.equal(session.terminal?.publicationReady, false);
  assert.equal(session.totalRequests, 18); assert.equal(f.requests.length, 18); assert.equal(done.runtime.autoResearchEnabled, false); // empty-contract data stages are mechanical
  const manuscript = f.requests.find(item => item.session.stageId === "manuscript_draft"); assert(manuscript);
  const authorEvidence = manuscript.session.artifacts.filter(item => item.kind === "external_evidence" && (item.content.record as Record<string, unknown>)?.authorProfileSha256);
  assert.equal(authorEvidence.length, 1); assert.equal((authorEvidence[0].content.record as Record<string, unknown>).text, JSON.stringify([author]));
  assert(manuscript.session.attempts.at(-1)!.preparedInput!.readArtifactIds.includes(authorEvidence[0].id));
  assert.equal(session.stages.program_execution.status, "skipped", "This test never executes a scientific program.");
  await f.runtime.read(id); await f.runtime.list(); assert.equal(f.requests.length, 18);
});

test("workspace runtime: explicit registry selection is exact and unknown model IDs never activate or dispatch", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  await assert.rejects(f.action(id, { action: "turn", modelId: registered.model }), /configured Chair AI model/);
  assert.equal(await f.controller.read(id), null); assert.equal(f.requests.length, 0);
  await f.action(id, { action: "model", modelId: other.id }); assert.equal(f.requests.length, 0); assert.equal((await f.runtime.read(id)).runtime.selectedModelId, other.id);
  await f.action(id, { action: "turn", modelId: other.id }); await f.settle(id);
  assert.deepEqual(f.resolvedIds, [other.id]); assert.equal(f.requests[0].body.model, other.model);
  assert.equal((await f.driver.read(id)).binding?.model.id, other.id);
});

test("workspace runtime: Pause stops Auto and a provider ignoring cancellation cannot publish its late scientific answer", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  const began = deferred<void>(), release = deferred<Response>(); let late: FixtureAnswer | undefined;
  f.setSend(async session => { late = answerFor(session); began.resolve(); return release.promise; });
  await f.action(id, { action: "auto", enabled: true }); await bounded(began.promise, hostedLifecycleWatchdogMs);
  await f.runtime.action(id, { action: "pause" });
  const paused = (await f.runtime.read(id)).session!;
  assert.equal(paused.status, "paused"); assert.equal((await f.runtime.read(id)).runtime.autoResearchEnabled, false);
  release.resolve(wire(late!)); await bounded(f.runtime.settle(id), hostedLifecycleWatchdogMs);
  assert.deepEqual((await f.runtime.read(id)).session, paused); assert.equal(f.requests.length, 1);
  assert.notEqual(paused.stages.source_resolution_digest.status, "accepted");
  assert.equal((await f.driver.read(id)).binding?.enabled, false);
});

test("workspace runtime: a fresh runtime never resumes saved Auto state or performs credential/provider work on reads", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  await f.action(id, { action: "turn" }); const saved = (await f.settle(id)).session!;
  const owner = f.makeController(), restarted = f.makeRuntime(owner, f.makeDriver(owner));
  const reads = f.modelReads(), credentials = f.resolvedIds.length;
  const view = await restarted.read(id); await restarted.list(); await restarted.settle(id);
  assert.equal(view.runtime.autoResearchEnabled, false); assert.equal(view.runtime.busy, false);
  assert.equal(view.runtime.automatic?.binding?.enabled, true, "A retained enabled provider binding is not permission to resume Auto.");
  assert.deepEqual(view.session, saved); assert.equal(f.requests.length, 1); assert.equal(f.modelReads(), reads); assert.equal(f.resolvedIds.length, credentials);
  assert.deepEqual(await owner.read(id), saved);
});

test("workspace runtime: typing 1 in a closed task gives New Project guidance without saving text or dispatching", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  await f.action(id, { action: "turn" }); await f.settle(id);
  const stopped = await f.runtime.action(id, { action: "stop" });
  assert(stopped.session!.terminal);
  const project = await f.projects.read(id), transport = await f.driver.read(id);
  const calls = f.requests.length, credentials = f.resolvedIds.length;
  for (const content of ["1", "Continue"]) await assert.rejects(f.action(id, { action: "turn", content }),
    /already closed.*New Project.*Continue cannot reopen.*no provider request was started/);
  await bounded(f.runtime.settle(id));
  assert.deepEqual(await f.controller.read(id), stopped.session);
  assert.deepEqual(await f.projects.read(id), project);
  assert.deepEqual(await f.driver.read(id), transport);
  assert.equal(f.requests.length, calls); assert.equal(f.resolvedIds.length, credentials);
  assert.equal((await f.runtime.read(id)).runtime.busy, false);
});

test("workspace runtime: explicit Stop closes the current checkpoint without another model request", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  await f.action(id, { action: "turn" }); const before = (await f.settle(id)).session!;
  assert(before.forwardRuntimePolicy, "This new manual session uses the pinned mandatory Final Report policy.");
  const modelReads = f.modelReads(), credentials = f.resolvedIds.length;
  const stopped = await f.runtime.action(id, { action: "stop" });
  const session = stopped.session!;
  assert.equal(session.terminal?.kind, "cancelled"); assert.equal(session.totalRequests, before.totalRequests);
  assert.deepEqual(session.attempts, before.attempts, "Stop neither reserves another call nor rewrites the original accepted response history.");
  assert.deepEqual(session.artifacts.slice(0, before.artifacts.length), before.artifacts, "Original content, authorship, identities and hashes remain an exact prefix.");
  assert.deepEqual(session.forwardRuntimePolicy, before.forwardRuntimePolicy);
  for (const [stageId, stage] of Object.entries(before.stages)) {
    if (stage.status === "accepted") assert.deepEqual(session.stages[stageId], stage, "An accepted upstream checkpoint cannot be rewritten by Stop.");
    assert.equal(session.stages[stageId].requests, stage.requests);
    assert.deepEqual(session.stages[stageId].calls, stage.calls);
  }
  const appended = session.artifacts.slice(before.artifacts.length);
  assert.deepEqual(appended.map(({ kind, author }) => ({ kind, author })), [
    { kind: "workflow_downgrade", author: "local_mechanical" },
    { kind: "final_report", author: "local_mechanical" },
  ], "Only the mechanical cancellation record and factual final report are appended; no new scientific answer is invented.");
  const [downgrade, report] = appended;
  assert.equal(downgrade.stageId, before.stageId);
  assert.equal(downgrade.content.schemaVersion, "v4-forward-downgrade-record-v1");
  assert.equal(downgrade.content.kind, "cancelled");
  assert.equal(downgrade.content.scientificAcceptance, false);
  assert.equal(downgrade.content.decisionAttemptId, null);
  assert.equal(downgrade.content.authoredResponse, null); assert.equal(downgrade.content.responseSha256, null);
  assert.deepEqual(session.forwardCompletion, { outcome: "cancelled", issues: [{ stageId: before.stageId, kind: "cancelled",
    reason: downgrade.content.reason, decisionAttemptId: null }] });
  assert.equal(session.stageId, "final_report"); assert.equal(session.terminal?.stageId, "final_report");
  assert.equal(session.stages.final_report.status, "accepted");
  assert.deepEqual(session.stages.final_report.acceptedArtifactIds, ["final_report:final_report"]);
  assert.equal(report.id, "final_report:final_report"); assert.equal(report.stageId, "final_report");
  assert.equal(report.content.schemaVersion, "v4-limited-final-report-v1");
  assert.equal(report.content.deliveryMode, "local_factual_fallback");
  assert.equal(report.content.outcome, "cancelled");
  assert.equal(report.content.scientificAcceptance, false); assert.equal(report.content.publicationReady, false);
  assert.equal(typeof report.content.report, "string"); assert.ok(String(report.content.report).trim());
  assert.equal(session.terminal?.reportText, report.content.report); assert.equal(session.terminal?.publicationReady, false);
  const delivery = projectFinalDelivery(session);
  assert.equal(delivery.scientificFinalReportExecuted, false); assert.equal(delivery.scientificFinalReport, null);
  assert.deepEqual(delivery.factualFinalReport?.content, report.content); assert.equal(delivery.limitedFinalReport, null);
  assert.deepEqual(delivery.claims, []); assert.equal(f.requests.length, 1);
  assert.equal(stopped.runtime.autoResearchEnabled, false); assert.equal(stopped.runtime.automatic?.binding?.enabled, false);
  await f.runtime.settle(id);
  assert.deepEqual((await f.runtime.action(id, { action: "stop" })).session, session, "Repeated Stop does not append a second report or downgrade.");
  const owner = f.makeController(), restarted = f.makeRuntime(owner, f.makeDriver(owner));
  assert.deepEqual((await restarted.read(id)).session, session);
  await restarted.list(); await restarted.settle(id);
  assert.deepEqual((await restarted.action(id, { action: "stop" })).session, session);
  assert.deepEqual(await owner.read(id), session);
  assert.equal(f.requests.length, 1); assert.equal(f.modelReads(), modelReads); assert.equal(f.resolvedIds.length, credentials);
});

test("workspace runtime: trusted injected search records are individually referenceable by the actual Literature gate without claiming full text", async t => {
  const f = await fixture(t), uploaded = await f.draft(), id = uploaded.draft!.id;
  for (let index = 0; index < 2; index++) { await f.action(id, { action: "turn" }); await f.settle(id); }
  assert.equal((await f.runtime.read(id)).session!.stageId, "literature_survey");
  await f.action(id, { action: "external-data", enabled: true });
  let retrievalCalls = 0;
  const query = { id: "explicit-test-query", provider: "arxiv" as const, query: 'ti:"Synthetic test only"', maxResults: 1 };
  const raw = '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>1</opensearch:totalResults><entry><id>http://arxiv.org/abs/2512.01836v1</id><title>Synthetic test hit, not real evidence</title><summary>Complete injected abstract. No actual retrieval occurred.</summary></entry></feed>';
  f.setRetrieve((input, dependencies) => retrieveLiveLiterature(input, { ...dependencies, transport: { mode: "injected_test", send: async url => {
    retrievalCalls++; assert.equal((await f.projects.read(id))!.retrievalClaims!.at(-1)!.state, "claimed", "Operation budget must be durable before dispatch.");
    assert.equal(new URL(url).searchParams.get("search_query"), query.query); return new Response(raw);
  } } }));
  const before = (await f.runtime.read(id)).session!;
  const searched = (await f.runtime.search(id, { expectedRevision: before.revision, queries: [query] })).session!;
  assert.equal(retrievalCalls, 1); assert.equal(searched.totalRequests, before.totalRequests); assert.equal(f.requests.length, 2);
  const search = searched.artifacts.find(item => (item.content.record as Record<string, unknown>)?.category === "literature_search");
  const abstract = searched.artifacts.find(item => (item.content.record as Record<string, unknown>)?.category === "literature_document");
  assert(search && abstract); assert.equal(search.content.admission, "engine_observed"); assert.equal((search.content.record as Record<string, unknown>).text, raw);
  assert.equal((search.content.record as Record<string, unknown>).liveRetrievalByApplication, false);
  assert.equal((abstract.content.record as Record<string, unknown>).accessLevel, "abstract");
  assert.equal((await f.projects.read(id))!.retrievalClaims!.at(-1)!.state, "recorded");
  const prepared = await f.controller.command(id, { requestId: "prepare-injected-literature", action: "continue" });
  const request = requestFor(prepared), reads = request.preparedInput!.readArtifactIds;
  const content = { summary: "One explicitly injected test search and its complete returned abstract.", evidenceScope: "supplied_only",
    references: [{ evidenceArtifactId: abstract.id, locator: "/text", accessLevel: "abstract", topicRelevance: "Test-only adapter exercise.", findings: "The returned abstract is retained without a full-paper claim.", limitations: ["Injected test, not live retrieval."] }],
    searchRecords: [{ evidenceArtifactId: search.id, query: query.query, provider: query.provider, status: "reported_hits", interpretation: "One synthetic returned hit; no real network search or novelty conclusion." }],
    unresolvedIssues: ["Full text not obtained."], limitationsAndUnknowns: ["Only the exact injected response is available."], downstreamUseRules: ["Do not treat an abstract as full-text or scientific validation."] };
  assert.deepEqual(validateManualLiterature(content, prepared.artifacts, reads), []);
  assert(validateManualLiterature({ ...content, references: [{ ...content.references[0], accessLevel: "full_text" }] }, prepared.artifacts, reads).length);
  assert(validateManualLiterature(content, prepared.artifacts, reads.filter(item => item !== search.id)).length);
  let result: FixtureAnswer = { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "literature_survey", disposition: "advance", artifacts: [{ kind: "literature_survey", content }],
    decision: { summary: "Test-only supplied literature admission.", evidenceIds: reads, readArtifactIds: reads, unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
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
    result = { summary: content.summary, read: "all", references: [{ ref: document.ref, relevance: content.references[0].topicRelevance,
      findings: content.references[0].findings, limitations: content.references[0].limitations }],
      searchNotes: [{ ref: observation.ref, interpretation: content.searchRecords[0].interpretation }],
      gaps: content.unresolvedIssues, limitations: [...content.limitationsAndUnknowns, ...content.downstreamUseRules] };
  }
  const accepted = await f.controller.submitManual(id, { requestId: "submit-injected-literature", attemptId: request.attemptId, inputFingerprint: request.inputFingerprint,
    promptSha256: request.preparedInput!.promptSha256, response: JSON.stringify(result) });
  assert.equal(accepted.stages.literature_survey.status, "accepted", accepted.repairIssues.join("; "));
  const acceptedLiterature = accepted.artifacts.find(item => item.kind === "literature_survey")!;
  assert.deepEqual((acceptedLiterature.content.references as Array<{ evidenceArtifactId: string; accessLevel: string }>).map(item => [item.evidenceArtifactId, item.accessLevel]), [[abstract.id, "abstract"]]);
  assert.equal((acceptedLiterature.content.searchRecords as Array<{ status: string }>)[0].status, "reported_hits");
  assert.equal(f.requests.length, 2); assert.equal(retrievalCalls, 1);
});
