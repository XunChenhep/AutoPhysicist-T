/** Synthetic engineering integration only. Loopback routing is local; provider and retrieval transports are forbidden. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { ModelConfig } from "../src/types.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { fingerprintForSession, V4_STAGE_IDS } from "../src/v4/contract.js";
import { V4Controller } from "../src/v4/controller.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { workspaceDataDiscoveryPolicyRecord } from "../src/v4/dataSourceDiscoveryPolicy.js";
import { retrieveLiveLiterature } from "../src/v4/liveLiterature.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { RETRIEVAL_INCREMENT_BINDING } from "../src/v4/retrievalIncrementPolicy.js";
import type { RetrievalGrantInput } from "../src/v4/retrievalIncrementLedger.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import type { V4Session, V4WorkspaceRetrievalBudget } from "../src/v4/types.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4WorkspaceProjects, type V4WorkspaceProject } from "../src/v4/workspaceProjects.js";
import { projectWorkspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

interface ResponseBody {
  session?: V4Session;
  runtime?: { busy: boolean; autoResearchEnabled: boolean; workspaceRetrievalBudget?: V4WorkspaceRetrievalBudget };
  error?: string;
}
interface FixtureOptions {
  historical?: "increment" | "discovery" | "both";
  paused?: boolean;
  currentAccepted?: boolean;
  lifecycle?: boolean;
}

async function fixture(t: TestContext, options: FixtureOptions = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-discovery-increment-runtime-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "science-blobs") }) });
  // Seed one synthetic checkpoint directly: no scientific stage or provider is run.
  // Historical bindings are omitted at creation, never removed from a saved session.
  const createSession = store.create.bind(store);
  store.create = async session => {
    if (session.forkedFrom) return createSession(session);
    if (["increment", "both"].includes(options.historical ?? "")) delete session.retrievalIncrementPolicy;
    if (["discovery", "both"].includes(options.historical ?? "")) delete session.dataSourceDiscoveryPolicy;
    const artifacts = researchFixtureInitialArtifacts();
    artifacts[0] = session.artifacts[0];
    artifacts.splice(1, 0, researchFixtureArtifact("reference_intake", { summary: "Synthetic checkpoint only; no source acquisition." }));
    for (const stageId of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf("data_contract"))) {
      const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
      if (options.lifecycle && stageId === "data_need_check") {
        result.artifacts[0].content.status = "data_required";
        result.artifacts[0].content.inputs = [{ id: "D1", obligationIds: ["R2"], purpose: "theory", description: "Synthetic independent comparison source.",
          requirement: "central", availability: "to_acquire", evidenceIds: [] }];
      }
      artifacts.push(...result.artifacts.map(item => researchFixtureArtifact(item.kind, item.content, stageId)));
    }
    session.artifacts = artifacts;
    session.stageId = "data_contract";
    for (const stageId of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(session.stageId))) {
      session.stages[stageId].status = "accepted";
      session.stages[stageId].acceptedArtifactIds = artifacts.filter(item => item.stageId === stageId && item.kind !== "source_seed" && item.kind !== "external_evidence").map(item => item.id);
    }
    session.stages.data_contract.status = options.currentAccepted ? "accepted" : "active";
    if (options.currentAccepted) {
      const accepted = researchFixtureArtifact("data_contract", { requirements: [] });
      session.artifacts.push(accepted); session.stages.data_contract.acceptedArtifactIds = [accepted.id];
    }
    session.stages.data_contract.startedAt = session.createdAt;
    session.status = options.paused === false ? "ready" : "paused";
    session.forwardOperatorPaused = options.paused !== false;
    await createSession(session);
  };
  let preparations = 0, providerDispatches = 0, credentialReads = 0, retrievalCalls = 0;
  let now = Date.now();
  const model: ModelConfig = { id: "synthetic-discovery-increment", provider: "openai-compatible", model: "synthetic-only",
    label: "Synthetic local fixture", baseUrl: "https://provider.invalid/v1" };
  const protocol = { ...manualResearchProtocol, prepare: (request: Parameters<typeof manualResearchProtocol.prepare>[0]) => {
    preparations++;
    if (options.lifecycle) return manualResearchProtocol.prepare(request);
    throw new Error(`This fixture forbids scientific preparation at ${request.stageId}.`);
  } };
  const controllers: V4Controller[] = [], runtimes: V4OriginalWorkspaceRuntime[] = [];
  const projects = new V4WorkspaceProjects(path.join(root, "projects"));
  const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  const restart = () => {
    const controller = new V4Controller({ store, stageProtocols: [protocol], now: () => now, provider: { mode: "simulation", complete: async () => {
      providerDispatches++; throw new Error("Synthetic increment fixture forbids model dispatch.");
    } } });
    const readModels = async () => options.lifecycle ? [model] : [];
    const driver = new V4AutomaticDriver({ rootPath: path.join(root, "automatic"), controller, readModels, resolveModel: async () => {
      if (options.lifecycle) return model;
      credentialReads++; throw new Error("Synthetic increment fixture forbids credential lookup.");
    }, fetch: (async () => { providerDispatches++; throw new Error("Synthetic increment fixture forbids provider HTTP."); }) as typeof fetch });
    const forbiddenRetrieval = async () => { retrievalCalls++; throw new Error("Synthetic increment fixture forbids retrieval."); };
    const retrieve: typeof retrieveLiveLiterature = (input, dependencies) => retrieveLiveLiterature(input, { ...dependencies,
      transport: { mode: "injected_test", send: async url => {
        retrievalCalls++; assert.match(url, /^https:\/\/export\.arxiv\.org\/api\/query\?/);
        return new Response('<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/2501.12345v2</id><title>Synthetic source identity only</title><summary>Synthetic abstract; never a full-text reading or a scientific assessment.</summary></entry></feed>');
      } } });
    const runtime = new V4OriginalWorkspaceRuntime({ projects, metadata, controller, driver, readModels, workspacePath: async () => root,
      acquire: forbiddenRetrieval, retrieve: options.lifecycle ? retrieve : forbiddenRetrieval, retrieveFullText: forbiddenRetrieval });
    controllers.push(controller); runtimes.push(runtime);
    return { controller, driver, runtime };
  };
  const initial = restart();
  const seed = options.lifecycle ? await buildSourcePackage({ files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic test only. \(q=2r\).\end{document}`).toString("base64") }] }) : { synthetic: true };
  const session = await initial.controller.create({ seed, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-discovery-increment"), dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  const project = await projects.create(root, session.id);
  const originalClaims = Array.from({ length: 4 }, (_, index) => ({ id: `synthetic-original-operation-${index + 1}`, state: "claimed" as const }));
  await projects.update(session.id, project.revision, next => { next.retrievalClaims = structuredClone(originalClaims); });
  const app = express(); app.use(express.json()); app.use("/api/v4/workspace/projects", createOriginalWorkspaceRouter(initial.runtime));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4/workspace/projects`;
  t.after(async () => {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    runtimes.forEach(runtime => runtime.dispose()); controllers.forEach(controller => controller.dispose());
    assert.equal(providerDispatches, 0); assert.equal(credentialReads, 0);
    if (!options.lifecycle) { assert.equal(preparations, 0); assert.equal(retrievalCalls, 0); }
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-discovery-increment-runtime-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const request = async (body?: unknown, id = session.id, suffix = "/retrieval-grants") => {
    const response = await fetch(`${origin}/${id}${body === undefined ? "" : suffix}`,
      body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as ResponseBody };
  };
  const inputFor = async (id = session.id, requestId = "explicit-synthetic-discovery-grant"): Promise<RetrievalGrantInput> => ({
    expectedRevision: (await initial.controller.read(id))!.revision, expectedProjectRevision: (await projects.read(id))!.revision,
    requestId, operations: 2, purpose: "Discover exact source identities for the unresolved synthetic Data requirement.",
    stageIds: ["data_contract"], tools: ["literature_search"],
  });
  const checkpoint = async (id = session.id) => ({ session: await initial.controller.read(id), project: await projects.read(id),
    automatic: await initial.driver.read(id), metadata: await metadata.read() });
  return { ...initial, root, store, session, projects, metadata, originalClaims, restart, request, inputFor, checkpoint,
    counts: () => ({ preparations, providerDispatches, credentialReads, retrievalCalls }), setNow: (value: number) => { now = value; }, model };
}

function onlyGrantWasAdded(before: V4WorkspaceProject, after: V4WorkspaceProject) {
  const expected = structuredClone(before), actual = structuredClone(after);
  delete expected.retrievalGrants; delete actual.retrievalGrants;
  assert.equal(after.revision, before.revision + 1);
  actual.revision = expected.revision; actual.updatedAt = expected.updatedAt;
  assert.deepEqual(actual, expected, "Grant admission may change only the separate ledger and project journal revision/time.");
}

test("HTTP retrieval grant changes only the increment ledger, preserves original four operations and never resumes the session", async t => {
  const f = await fixture(t), before = await f.checkpoint(), input = await f.inputFor();
  assert.deepEqual(before.session!.retrievalIncrementPolicy, RETRIEVAL_INCREMENT_BINDING);
  assert(before.session!.dataSourceDiscoveryPolicy);
  const response = await f.request(input); assert.equal(response.status, 200, JSON.stringify(response.body));
  const after = await f.checkpoint();
  assert.deepEqual(after.session, before.session, "Science, revision, clocks, requests, attempts, commands and pause must remain byte-equivalent.");
  assert.deepEqual(response.body.session, before.session);
  assert.deepEqual(after.automatic, before.automatic); assert.deepEqual(after.metadata, before.metadata);
  onlyGrantWasAdded(before.project!, after.project!);
  assert.deepEqual(after.project!.retrievalClaims, f.originalClaims);
  const grants = after.project!.retrievalGrants!; assert.equal(grants.length, 1);
  assert.equal(grants[0].ownerSessionId, f.session.id); assert.equal(grants[0].operations, input.operations);
  assert.equal(grants[0].purpose, input.purpose); assert.deepEqual(grants[0].stageIds, input.stageIds); assert.deepEqual(grants[0].tools, input.tools);
  assert.deepEqual(grants[0].grantedBy, { kind: "explicit_workspace_request", requestId: input.requestId });
  assert.equal(response.body.runtime!.busy, false); assert.equal(response.body.runtime!.autoResearchEnabled, false);
  const budget = response.body.runtime!.workspaceRetrievalBudget!;
  assert.deepEqual({ limit: budget.limit, used: budget.used, remaining: budget.remaining }, { limit: 4, used: 4, remaining: 0 });
  assert.equal(budget.increments!.grants[0].remaining, 2); assert.equal(budget.increments!.grants[0].spendable, true);
  assert.equal(after.session!.status, "paused"); assert.equal(after.session!.forwardOperatorPaused, true);
  const restarted = f.restart(); assert.deepEqual((await restarted.runtime.read(f.session.id)).session, before.session);
  assert.deepEqual((await f.request()).body.runtime!.workspaceRetrievalBudget, budget);
  assert.deepEqual(await f.checkpoint(), after, "Restart and passive reads cannot spend, renew or resume anything.");
});

test("HTTP retrieval grant replay precedes stale checks; changed payload and genuinely stale grants do not mutate any journal", async t => {
  const f = await fixture(t), input = await f.inputFor();
  assert.equal((await f.request(input)).status, 200);
  await f.controller.command(f.session.id, { requestId: "explicit-pause-after-grant", action: "pause" });
  const after = await f.checkpoint();
  assert.equal((await f.request(input)).status, 200, "An exact retry succeeds although both its original scientific and project revisions are now stale.");
  assert.deepEqual(await f.checkpoint(), after);
  for (const body of [
    { ...input, operations: 3 },
    { ...input, purpose: "Changed purpose under the same immutable request identity." },
    { ...input, requestId: "new-stale-project-request" },
    { ...await f.inputFor(), requestId: "new-stale-session-request", expectedRevision: after.session!.revision + 1 },
  ]) {
    const response = await f.request(body); assert([400, 409].includes(response.status), JSON.stringify(response));
    assert.deepEqual(await f.checkpoint(), after);
  }
});

test("HTTP retrieval grant validates exact bounded scope and rejects inferred ownership or additional authority", async t => {
  const f = await fixture(t), before = await f.checkpoint(), input = await f.inputFor();
  for (const patch of [
    { operations: 0 }, { operations: 5 }, { operations: 1.5 }, { purpose: " " }, { requestId: "" },
    { stageIds: [] }, { stageIds: ["data_contract", "data_contract"] }, { tools: [] },
    { stageIds: ["literature_survey"] }, { tools: ["arxiv_full_text"] },
    { stageIds: ["data_auto_acquisition"], tools: ["arxiv_full_text"] },
    { tools: ["literature_search", "execute_code"] }, { ownerSessionId: "v4-00000000-0000-0000-0000-000000000000" },
    { resetOriginalAllowance: true }, { autoResume: true },
  ]) {
    const response = await f.request({ ...input, ...patch }); assert([400, 409].includes(response.status), JSON.stringify({ patch, response }));
    assert.deepEqual(await f.checkpoint(), before, JSON.stringify(patch));
  }
  const missingRevision = { ...input } as Partial<RetrievalGrantInput>; delete missingRevision.expectedProjectRevision;
  assert.equal((await f.request(missingRevision)).status, 400);
  assert.deepEqual(await f.checkpoint(), before);
});

test("HTTP retrieval grant requires a current opted-in unaccepted operator-paused checkpoint", async t => {
  for (const options of [{ historical: "increment" }, { historical: "discovery" }, { historical: "both" }, { paused: false }, { currentAccepted: true }] as FixtureOptions[]) {
    await t.test(JSON.stringify(options), async subtest => {
      const f = await fixture(subtest, options), before = await f.checkpoint();
      const response = await f.request(await f.inputFor()); assert([400, 409, 422].includes(response.status), JSON.stringify({ status: response.status, error: response.body.error }));
      assert.deepEqual(await f.checkpoint(), before);
    });
  }
});

test("HTTP concurrent grants consume one exact project revision and busy workspace operations deny grant admission", async t => {
  const f = await fixture(t), input = await f.inputFor();
  const responses = await Promise.all([f.request(input), f.request({ ...input, requestId: "competing-synthetic-grant" })]);
  assert.equal(responses.filter(response => response.status === 200).length, 1, JSON.stringify(responses));
  assert.equal(responses.filter(response => [400, 409].includes(response.status)).length, 1, JSON.stringify(responses));
  assert.equal((await f.projects.read(f.session.id))!.retrievalGrants!.length, 1);
  const before = await f.checkpoint();
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  const operation = f.runtime.atIdleCheckpoint(f.session.id, before.session!.revision, async () => { entered(); await gate; });
  await started;
  try {
    const response = await f.request(await f.inputFor(f.session.id, "grant-during-busy-operation"));
    assert.equal(response.status, 409, JSON.stringify(response));
    assert.deepEqual(await f.checkpoint(), before);
  } finally { release(); await operation; }
});

test("HTTP checkpoint fork preserves original claims and inherited grants as unspendable history until an explicit child grant", async t => {
  const f = await fixture(t), input = await f.inputFor(); assert.equal((await f.request(input)).status, 200);
  const parentBefore = await f.checkpoint();
  const fork = await f.request({ expectedRevision: parentBefore.session!.revision, requestId: "synthetic-increment-fork", fromStageId: "data_need_check" }, f.session.id, "/fork");
  assert.equal(fork.status, 201, JSON.stringify(fork.body));
  const child = fork.body.session!; assert.equal(child.stageId, "data_contract"); assert.equal(child.status, "paused");
  const childBefore = await f.checkpoint(child.id);
  assert.deepEqual(childBefore.project!.retrievalClaims, f.originalClaims);
  assert.deepEqual(childBefore.project!.retrievalGrants, parentBefore.project!.retrievalGrants);
  const inherited = fork.body.runtime!.workspaceRetrievalBudget!;
  assert.deepEqual({ limit: inherited.limit, used: inherited.used, remaining: inherited.remaining }, { limit: 4, used: 4, remaining: 0 });
  assert.equal(inherited.increments!.grants[0].remaining, 2); assert.equal(inherited.increments!.grants[0].spendable, false);
  await assert.rejects(f.controller.command(child.id, { requestId: "borrow-parent-increment-snapshot", action: "continue" },
    { workspaceRetrievalBudget: projectWorkspaceRetrievalBudget(parentBefore.project!) }), /session|owner|project|budget|snapshot/i);
  assert.deepEqual(await f.checkpoint(child.id), childBefore, "A caller cannot turn parent ownership into branch funding through a frozen snapshot.");
  const childInput = await f.inputFor(child.id, "explicit-child-discovery-grant");
  const granted = await f.request(childInput, child.id); assert.equal(granted.status, 200, JSON.stringify(granted.body));
  const childAfter = await f.checkpoint(child.id);
  assert.deepEqual(childAfter.session, childBefore.session);
  assert.equal(childAfter.project!.retrievalGrants!.length, 2);
  assert.equal(childAfter.project!.retrievalGrants![0].ownerSessionId, f.session.id);
  assert.equal(childAfter.project!.retrievalGrants![1].ownerSessionId, child.id);
  assert.deepEqual(granted.body.runtime!.workspaceRetrievalBudget!.increments!.grants.map(grant => grant.spendable), [false, true]);
  assert.deepEqual(await f.controller.read(f.session.id), parentBefore.session);
  assert.deepEqual(await f.projects.read(f.session.id), parentBefore.project, "The fork and child grant cannot alter parent ownership or allowance.");
});

async function heldDiscovery(f: Awaited<ReturnType<typeof fixture>>) {
  const current = (await f.controller.read(f.session.id))!;
  await f.controller.appendEvidence(current.id, { requestId: "synthetic-native-discovery-policy", inputFingerprint: fingerprintForSession(current),
    content: workspaceDataDiscoveryPolicyRecord(true) }, true);
  const waiting = await f.controller.command(current.id, { requestId: "prepare-synthetic-discovery", action: "continue" },
    { workspaceRetrievalBudget: projectWorkspaceRetrievalBudget((await f.projects.read(current.id))!) });
  const attempt = waiting.attempts.find(item => item.id === waiting.activeAttemptId)!;
  assert(attempt?.preparedInput, waiting.stages.data_contract.reason ?? "Expected one offline manual request.");
  assert.equal(attempt.workspaceRetrievalBudget!.remaining, 0, "A permitted unfunded intent is frozen before a grant exists.");
  const pending = await f.controller.submitManual(current.id, { requestId: "synthetic-native-discovery-response", attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput.promptSha256,
    response: JSON.stringify({ discover: { dataNeedId: "D1", scientificObject: "An independent synthetic comparison source.",
      sourceRequirements: "Return an exact observed identity; metadata is not full text or evidence of adequacy.",
      queries: [{ provider: "arxiv", query: 'ti:"Synthetic source identity only"', maxResults: 1 }] } }) });
  assert(pending.pendingWorkspaceTool, pending.repairIssues.join("; "));
  assert.equal(pending.attempts.at(-1)!.status, "tool_requested");
  await f.runtime.action(current.id, { action: "resume", expectedRevision: pending.revision, modelId: f.model.id });
  await f.runtime.settle(current.id);
  const held = (await f.controller.read(current.id))!;
  assert.equal(held.dataStageHold?.recovery, "await_retrieval_increment");
  assert.equal(held.status, "paused"); assert.equal(held.forwardOperatorPaused, true);
  assert.deepEqual(held.pendingWorkspaceTool, pending.pendingWorkspaceTool);
  assert.deepEqual(held.attempts, pending.attempts, "The saved intent is preserved, not replaced by a failed tool response.");
  assert.deepEqual(held.artifacts, pending.artifacts, "No search receipt or scientific artifact exists before funded retrieval.");
  assert.equal(held.totalRequests, 1); assert.equal(held.stages.data_contract.requests, 1);
  assert.equal(held.stages.data_contract.calls.artifact_access, 0);
  assert.equal(held.terminal, null); assert.equal(held.forwardCompletion, undefined);
  assert.deepEqual((await f.projects.read(current.id))!.retrievalClaims, f.originalClaims);
  assert.equal(f.counts().retrievalCalls, 0); assert.equal(f.counts().providerDispatches, 0);
  return { held, pending, attempt };
}

test("native discovery intent holds without claim or failure; explicit grant plus Continue dispatches exactly the same saved operation once", async t => {
  const f = await fixture(t, { lifecycle: true }), { held, pending, attempt } = await heldDiscovery(f);
  const beforeUnfunded = await f.checkpoint();
  await assert.rejects(f.controller.command(held.id, { requestId: "unfunded-discovery-continue", action: "continue" },
    { workspaceRetrievalBudget: projectWorkspaceRetrievalBudget(beforeUnfunded.project!) }), /retrieval|grant|allowance|fund/i);
  assert.deepEqual(await f.checkpoint(), beforeUnfunded);
  const grant = await f.request(await f.inputFor()); assert.equal(grant.status, 200, JSON.stringify(grant.body.error));
  const granted = await f.checkpoint(); assert.deepEqual(granted.session, held);
  assert.equal(f.counts().retrievalCalls, 0);
  f.runtime.dispose(); const restarted = f.restart();
  assert.deepEqual((await restarted.runtime.read(held.id)).session, held);
  await restarted.runtime.action(held.id, { action: "resume", expectedRevision: held.revision, modelId: f.model.id });
  await restarted.runtime.settle(held.id);
  const view = await restarted.runtime.read(held.id), done = view.session!;
  assert.equal(view.runtime.error, null, view.runtime.error ?? undefined);
  assert.equal(done.pendingWorkspaceTool, undefined); assert.equal(done.dataStageHold, undefined);
  assert.equal(done.attempts.length, 1); assert.equal(done.attempts[0].status, "tool_requested");
  assert.equal(done.attempts[0].workspaceToolCompletion!.outcome, "completed");
  assert.equal(done.attempts[0].id, attempt.id); assert.equal(done.attempts[0].deadlineAt, attempt.deadlineAt);
  assert.equal(done.attempts[0].response, pending.attempts[0].response); assert.equal(done.totalRequests, 1);
  assert.deepEqual(done.attempts[0].preparedInput, pending.attempts[0].preparedInput, "A later grant never rewrites the frozen zero-funding request.");
  assert.equal(done.deadlineAt, held.deadlineAt); assert.equal(done.stages.data_contract.startedAt, held.stages.data_contract.startedAt);
  assert.equal(done.stageId, "data_contract"); assert.equal(done.stages.data_contract.status, "active");
  assert.equal(done.stages.data_contract.acceptedArtifactIds.length, 0);
  assert.equal(done.nextCallKind, "artifact_access"); assert.equal(done.forwardCompletion, undefined); assert.equal(done.terminal, null);
  assert.deepEqual(done.artifacts.slice(0, held.artifacts.length), held.artifacts);
  assert.equal(f.counts().providerDispatches, 0); assert.equal(f.counts().retrievalCalls, 1);
  const project = (await f.projects.read(held.id))!, claim = project.retrievalClaims!.at(-1)!;
  assert.deepEqual(project.retrievalClaims!.slice(0, 4), f.originalClaims); assert.equal(project.retrievalClaims!.length, 5);
  assert.equal(claim.grantId, granted.project!.retrievalGrants![0].id); assert.equal(claim.state, "recorded");
  assert.deepEqual(claim.workspaceTool, held.pendingWorkspaceTool);
  assert.deepEqual(view.runtime.workspaceRetrievalBudget!.increments!.grants.map(item => ({ used: item.used, remaining: item.remaining })), [{ used: 1, remaining: 1 }]);
  const recorded = JSON.parse((await f.projects.blobs.read(held.id, claim.receipt!)).toString("utf8"));
  assert.deepEqual(recorded.pending, held.pendingWorkspaceTool);
  assert.equal(recorded.retrievalResult.receipt.observations[0].status, "hits");
  assert(recorded.retrievalResult.evidenceRecords.every((record: { accessLevel: string }) => ["metadata", "abstract"].includes(record.accessLevel)));
  const readBefore = await f.checkpoint(); await restarted.runtime.read(held.id); await restarted.runtime.read(held.id);
  assert.deepEqual(await f.checkpoint(), readBefore); assert.equal(f.counts().retrievalCalls, 1, "Reads cannot replay the granted operation.");
});

test("a granted pending discovery keeps the original request deadline and cannot use an increment to renew it", async t => {
  const f = await fixture(t, { lifecycle: true }), { held, attempt } = await heldDiscovery(f);
  assert.equal((await f.request(await f.inputFor())).status, 200);
  f.setNow(attempt.deadlineAt);
  await assert.rejects(f.controller.preflightWorkspaceTool(held.id), /Original request deadline exhausted/);
  const before = await f.checkpoint();
  await f.controller.command(held.id, { requestId: "expired-funded-discovery-continue", action: "continue" },
    { workspaceRetrievalBudget: projectWorkspaceRetrievalBudget(before.project!) });
  const after = await f.checkpoint();
  assert.equal(after.session!.dataStageHold?.recovery, "inspect_technical_failure");
  assert.equal(after.session!.status, "paused"); assert.equal(after.session!.forwardOperatorPaused, true);
  assert.deepEqual(after.project, before.project); assert.deepEqual(after.session!.pendingWorkspaceTool, before.session!.pendingWorkspaceTool);
  assert.deepEqual(after.session!.attempts, before.session!.attempts); assert.deepEqual(after.session!.artifacts, before.session!.artifacts);
  assert.equal(after.session!.totalRequests, before.session!.totalRequests);
  assert.equal(after.session!.stageId, "data_contract"); assert.equal(after.session!.stages.data_contract.acceptedArtifactIds.length, 0);
  assert.equal(after.session!.terminal, null); assert.equal(after.session!.forwardCompletion, undefined);
  assert.equal(f.counts().retrievalCalls, 0); assert.equal(after.session!.attempts[0].deadlineAt, attempt.deadlineAt);
});

test("an expired Data checkpoint rejects a new increment without changing any journal", async t => {
  const f = await fixture(t), before = await f.checkpoint();
  f.setNow(before.session!.stages.data_contract.startedAt! + before.session!.limits.stageMs);
  const response = await f.request(await f.inputFor());
  assert.equal(response.status, 409, JSON.stringify({ status: response.status, error: response.body.error }));
  assert.match(response.body.error!, /budget|clock|expired|exhausted/i);
  assert.deepEqual(await f.checkpoint(), before);
});

test("grant publication holds the exact scientific checkpoint against a concurrent controller command", async t => {
  const f = await fixture(t), before = await f.checkpoint(), input = await f.inputFor();
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  const update = f.projects.update.bind(f.projects);
  f.projects.update = async (...args: Parameters<typeof f.projects.update>) => { entered(); await gate; return update(...args); };
  const grant = f.request(input);
  await started;
  try {
    await assert.rejects(f.controller.command(f.session.id, { requestId: "pause-racing-grant-publication", action: "pause" }), /grant|checkpoint|operation|mutation/i);
    assert.deepEqual(await f.checkpoint(), before, "Neither journal changes while the publication boundary is held.");
  } finally { release(); }
  const response = await grant; assert.equal(response.status, 200, JSON.stringify(response.body.error));
  f.projects.update = update;
  const after = await f.checkpoint(); assert.deepEqual(after.session, before.session);
  onlyGrantWasAdded(before.project!, after.project!); assert.equal(after.project!.retrievalGrants!.length, 1);
});
