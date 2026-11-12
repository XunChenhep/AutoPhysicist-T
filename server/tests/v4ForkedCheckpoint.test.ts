/** Synthetic local fixtures only; no real scientific execution, provider dispatch or network. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller, V4CommandConflictError, V4ProtocolError } from "../src/v4/controller.js";
import { V4SessionStore, V4StoreIntegrityError } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { V4_STAGE_IDS, stageContract, fingerprintForSession, effectiveManualProvider, manualProviderHash } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { CONTEXT_ECONOMY_BINDING } from "../src/v4/contextEconomyPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { buildForkedSession, forkedSessionId, readForkedCheckpointSources, isRecordedStageOutput, FORKED_CHECKPOINT_KIND, FORKED_CHECKPOINT_ORIGIN_ID, FORKED_CHECKPOINT_SCHEMA, LAST_FORKABLE_STAGE, MAX_FORK_ANCESTORS } from "../src/v4/forkedCheckpoint.js";
import { dataPresentationContentHash } from "../src/v4/dataPresentationContext.js";
import { researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult, researchFixtureArtifact as artifact, researchFixtureReceipt } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

const FORK_ID_SHAPE = /^v4-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NO_CALCULATION_SKIPS = ["programming_plan", "program_data_preparation", "program_execution", "computation_review"];
const STOP_REASON = "Context capacity: input bytes exceed the fixed envelope.";
const stageIndex = (id: string) => V4_STAGE_IDS.indexOf(id);
/** Artifacts whose stage lies at or before the checkpoint, in source order. */
const prefixOf = (session: V4Session, checkpoint: string) => session.artifacts.filter(a => stageIndex(a.stageId) >= 0 && stageIndex(a.stageId) <= stageIndex(checkpoint));

interface FixtureOptions { stopAt?: string; calculationRequired?: boolean; seal?: boolean }
/**
 * Synthetic controller+store session whose stages before `stopAt` are accepted with their exact recorded outputs.
 * The default seals the source as a terminal technical_stop at program_execution (like a real context-capacity stop).
 */
async function fixture(t: TestContext, options: FixtureOptions = {}) {
  const stopAt = options.stopAt ?? "program_execution", computational = options.calculationRequired ?? true, seal = options.seal ?? stopAt === "program_execution";
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-forked-checkpoint-test-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  const controllers: V4Controller[] = [];
  const restart = () => {
    const c = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No real dispatch in synthetic fixture."); } } });
    controllers.push(c); return c;
  };
  const controller = restart();
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-fork-author"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  t.after(async () => {
    controllers.forEach(c => c.dispose());
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-forked-checkpoint-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const artifacts = researchFixtureInitialArtifacts();
  // The fork checks every accepted stage's exact recorded required output, so the intake stage needs its own record.
  artifacts.splice(1, 0, artifact("reference_intake", { schemaVersion: "synthetic-reference-intake-v1", summary: "Synthetic intake record for fork fixtures; not a real source receipt." }));
  const skipped = computational ? [] : NO_CALCULATION_SKIPS;
  for (const stage of V4_STAGE_IDS.slice(stageIndex("idea_generation"), stageIndex(stopAt))) {
    if (skipped.includes(stage)) continue;
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts), { calculationRequired: computational });
    artifacts.push(...result.artifacts.map(a => artifact(a.kind, a.content, stage)));
  }
  if (computational && stageIndex(stopAt) >= stageIndex("program_execution")) { const receipt = researchFixtureReceipt(artifacts); receipt.author = "local_mechanical"; artifacts.push(receipt); }
  const state: V4Session = { ...created, revision: 1, stageId: stopAt, status: "ready", artifacts };
  for (const id of V4_STAGE_IDS.slice(0, stageIndex(stopAt))) {
    if (skipped.includes(id)) { state.stages[id].status = "skipped"; state.stages[id].reason = "Synthetic no_calculation_required forward skip."; continue; }
    state.stages[id].status = "accepted"; state.stages[id].acceptedArtifactIds = artifacts.filter(a => a.stageId === id).map(a => a.id);
  }
  if (seal) {
    state.status = "terminal"; state.stageId = "final_report";
    state.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "program_execution", kind: "technical_stop", reason: STOP_REASON, decisionAttemptId: null }] };
    state.terminal = { kind: "technical_stop", at: state.lastObservedAt, stageId: "program_execution", reason: STOP_REASON, decisionAttemptId: null,
      subject: { kind: "research_target", artifactId: "research_target_contract:research_contract_bundle" }, simulation: true, publicationReady: false, reportText: "Synthetic factual Final Report. No scientific result." };
    state.artifacts.push({ ...artifact("workflow_downgrade", { reason: STOP_REASON }, "program_execution"), author: "local_mechanical" });
  }
  await store.commit(state.id, 0, state);
  const source = (await controller.read(state.id))!;
  return { root, store, controller, restart, source };
}
function requestFor(session: V4Session): V4ProviderRequest {
  const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
  assert(attempt?.preparedInput, JSON.stringify({ stage: session.stageId, status: session.status, reason: session.stages[session.stageId].reason, terminal: session.terminal, issues: session.repairIssues }));
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId, kind: attempt.kind,
    modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: session.artifacts,
    requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: session.repairIssues,
    signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider };
}
function submission(session: V4Session, response: unknown) {
  const request = requestFor(session);
  return { requestId: `fork-answer:${request.attemptId}`, attemptId: request.attemptId, inputFingerprint: request.inputFingerprint,
    promptSha256: request.preparedInput!.promptSha256, response: typeof response === "string" ? response : JSON.stringify(response) };
}
/** Idle source that already spent one counted request: data_need_check answered and accepted, now ready at data_contract. */
async function spentSource(t: TestContext) {
  const f = await fixture(t, { stopAt: "data_need_check" });
  let state = await f.controller.command(f.source.id, { requestId: "source-data-need", action: "continue" });
  assert.equal(state.activeAttemptId, state.attempts.at(-1)!.id);
  state = await f.controller.submitManual(state.id, submission(state, providedResearchTestResult(requestFor(state))));
  assert.equal(state.stages.data_need_check.status, "accepted"); assert.equal(state.stageId, "data_contract"); assert.equal(state.activeAttemptId, null);
  assert.equal(state.totalRequests, 1);
  return { ...f, source: state };
}
/** Workspace-level wiring around an existing controller; no job, driver binding or credentials are ever used. */
function workspace(f: Awaited<ReturnType<typeof fixture>>, t: TestContext) {
  const projects = new V4WorkspaceProjects(path.join(f.root, "projects")), metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(f.root, "metadata") });
  const driver = new V4AutomaticDriver({ rootPath: path.join(f.root, "automatic"), controller: f.controller, readModels: async () => [], resolveModel: async () => { throw new Error("No credentials may be accessed."); } });
  const runtime = new V4OriginalWorkspaceRuntime({ controller: f.controller, projects, metadata, driver, readModels: async () => [], workspacePath: async () => f.root });
  t.after(() => runtime.dispose());
  const project = async (id: string) => {
    const created = await projects.create(f.root, id), receipt = await projects.blobs.put(id, Buffer.from("synthetic retrieval receipt"));
    await projects.update(id, created.revision, p => { p.title = "Synthetic fork fixture"; p.retrievalClaims = [{ id: "used-1", state: "recorded", receipt }, { id: "used-2", state: "recorded", receipt }, { id: "used-3", state: "recorded", receipt }]; });
  };
  return { projects, metadata, driver, runtime, project };
}

test("fork from an accepted checkpoint of a terminal technical_stop source creates a fresh paused session and never touches the source", async t => {
  const f = await fixture(t), source = f.source, before = structuredClone(source);
  assert.equal(source.status, "terminal"); assert.equal(source.terminal!.kind, "technical_stop");
  const input = { expectedRevision: source.revision, requestId: "fork-research-target-1", fromStageId: "research_target_contract" };
  const fork = await f.controller.createForkedCheckpoint(source.id, input);
  assert.match(fork.id, FORK_ID_SHAPE); assert.notEqual(fork.id, source.id); assert.equal(fork.id, forkedSessionId(source.id, input.requestId));
  assert.equal(fork.revision, 0); assert.equal(fork.stageId, "data_need_check"); assert.equal(fork.status, "paused"); assert.equal(fork.forwardOperatorPaused, true);
  assert.deepEqual(fork.attempts, []); assert.equal(fork.totalRequests, 0); assert.deepEqual(fork.commands, []); assert.deepEqual(fork.repairIssues, []);
  assert.equal(fork.activeAttemptId, null); assert.equal(fork.activeCommandKey, null); assert.equal(fork.nextCallKind, "author"); assert.equal(fork.terminal, null);
  // Artifacts: exact source prefix, then exactly one creation-only origin record.
  const prefix = prefixOf(source, "research_target_contract");
  assert(prefix.length > 0); assert(prefix.some(a => a.id === "research_target_contract:research_contract_bundle"));
  assert.deepEqual(fork.artifacts.slice(0, prefix.length), prefix);
  assert.equal(fork.artifacts.length, prefix.length + 1);
  const origin = fork.artifacts[prefix.length];
  assert.equal(origin.id, FORKED_CHECKPOINT_ORIGIN_ID); assert.equal(origin.kind, FORKED_CHECKPOINT_KIND); assert.equal(origin.author, "local_mechanical"); assert.equal(origin.stageId, "data_need_check");
  assert.deepEqual(origin.content, fork.forkedFrom);
  assert(!fork.artifacts.some(a => a.kind === "workflow_downgrade" || a.id === "external:receipt"), "Nothing past the checkpoint is inherited.");
  const lineage = fork.forkedFrom!;
  assert.equal(lineage.schemaVersion, FORKED_CHECKPOINT_SCHEMA); assert.equal(lineage.sourceSessionId, source.id); assert.equal(lineage.sourceRevision, source.revision);
  assert.equal(lineage.sourceStatus, "terminal"); assert.equal(lineage.sourceTerminalKind, "technical_stop");
  assert.equal(lineage.checkpointStageId, "research_target_contract"); assert.equal(lineage.startStageId, "data_need_check"); assert.equal(lineage.budgetReset, true);
  assert.deepEqual(lineage.inheritedArtifacts, prefix.map(({ id, sha256 }) => ({ id, sha256 })));
  assert.equal(lineage.sourceTotalRequests, source.totalRequests); assert.equal(lineage.sourceAttemptCount, source.attempts.length);
  assert.match(lineage.sourceSnapshotSha256, /^[a-f0-9]{64}$/); assert.match(lineage.requestIdSha256, /^[a-f0-9]{64}$/);
  assert.match(lineage.notice, /No calculation, retrieval or API call was dispatched/);
  // Stages: copied acceptance up to the checkpoint with a reset budget; empty ledgers after it.
  const k = stageIndex("research_target_contract");
  for (const [index, id] of V4_STAGE_IDS.entries()) {
    const stage = fork.stages[id];
    assert.equal(stage.requests, 0, id); assert.equal(stage.startedAt, null, id); assert(Object.values(stage.calls).every(value => value === 0), id);
    if (index <= k) { assert.equal(stage.status, "accepted", id); assert.deepEqual(stage.acceptedArtifactIds, source.stages[id].acceptedArtifactIds, id); }
    else { assert.equal(stage.status, "not_started", id); assert.deepEqual(stage.acceptedArtifactIds, [], id); assert.equal(stage.reason, null, id); }
  }
  assert(fork.artifacts.slice(0, prefix.length).filter(a => a.author !== "user_seed" && stageContract(a.stageId).requiredArtifactKinds.includes(a.kind)).every(a => isRecordedStageOutput(fork, a)));
  // Runtime residue is dropped; bindings are re-pinned to the current policies.
  assert.equal(fork.forwardCompletion, undefined); assert.equal(fork.linkedContinuation, undefined); assert.equal(fork.contextRecoveryLimit, undefined);
  assert.equal(fork.stageStopBoundary, undefined); assert.equal(fork.pendingWorkspaceTool, undefined); assert.equal(fork.capacityPolicyAdoption, undefined);
  assert.equal(fork.contextAdmissionAdoption, undefined); assert.equal(fork.unacceptedStageRecoveries, undefined); assert.equal(fork.maintenanceStageRecoveries, undefined);
  assert.deepEqual(fork.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING); assert.deepEqual(fork.contextRecoveryPolicy, CONTEXT_RECOVERY_BINDING); assert.deepEqual(fork.contextAdmissionPolicy, CONTEXT_ADMISSION_BINDING);
  assert.deepEqual(fork.forwardRuntimePolicy, source.forwardRuntimePolicy); assert.deepEqual(fork.manualProvider, source.manualProvider); assert.equal(fork.manualProviderSha256, source.manualProviderSha256);
  assert.equal(fork.definitionSha256, source.definitionSha256); assert.equal(fork.stageProtocolId, source.stageProtocolId); assert.deepEqual(fork.limits, source.limits);
  assert.equal(fork.createdAt, fork.lastObservedAt); assert.equal(fork.nextEligibleAt, fork.createdAt); assert(fork.createdAt >= source.lastObservedAt);
  assert.equal(fork.deadlineAt, fork.createdAt + source.limits.taskMs);
  // The source is only read; the fork is persisted, validated and survives a compact-store round trip through a fresh controller.
  assert.deepEqual(await f.controller.read(source.id), before);
  assert.deepEqual(await f.controller.read(fork.id), fork);
  assert.deepEqual(await f.restart().read(fork.id), fork);
  assert.deepEqual(await f.store.read(fork.id), fork);
});

test("fork is idempotent per requestId, distinct per requestId and pinned to the exact source revision", async t => {
  const f = await fixture(t), source = f.source;
  const input = { expectedRevision: source.revision, requestId: "fork-idempotent", fromStageId: "research_target_contract" };
  const first = await f.controller.createForkedCheckpoint(source.id, input);
  assert.deepEqual(await f.controller.createForkedCheckpoint(source.id, input), first);
  assert.deepEqual(await f.restart().createForkedCheckpoint(source.id, input), first);
  const second = await f.controller.createForkedCheckpoint(source.id, { ...input, requestId: "fork-idempotent-2" });
  assert.notEqual(second.id, first.id); assert.match(second.id, FORK_ID_SHAPE);
  assert.deepEqual(second.artifacts.slice(0, -1), first.artifacts.slice(0, -1));
  await assert.rejects(f.controller.createForkedCheckpoint(source.id, { ...input, requestId: "fork-wrong-revision", expectedRevision: source.revision + 1 }), /exact current source revision/);
  await assert.rejects(f.controller.createForkedCheckpoint(source.id, { ...input, requestId: "fork-wrong-revision-0", expectedRevision: 0 }), /exact current source revision/);
  await assert.rejects(f.controller.createForkedCheckpoint("v4-00000000-0000-4000-8000-000000000000", input), V4ProtocolError);
  assert.deepEqual(await f.controller.read(source.id), source);
});

// ENGINE GAP (kept, not weakened): controller.createForkedCheckpoint treats an existing fork as idempotent when only
// sourceSnapshotSha256 and requestIdSha256 match, so the same requestId with a different fromStageId returns the earlier
// fork (checkpoint research_target_contract) instead of raising V4CommandConflictError. checkpointStageId should join the comparison.
test("a reused fork requestId cannot be silently rebound to a different checkpoint of the same source", async t => {
    const f = await fixture(t), source = f.source;
    const input = { expectedRevision: source.revision, requestId: "fork-rebound", fromStageId: "research_target_contract" };
    const first = await f.controller.createForkedCheckpoint(source.id, input);
    assert.equal(first.forkedFrom!.checkpointStageId, "research_target_contract");
    await assert.rejects(f.controller.createForkedCheckpoint(source.id, { ...input, fromStageId: "idea_confirmation" }), V4CommandConflictError);
  });

test("fork rejects post-preparation checkpoints, unaccepted checkpoints, malformed input and tampered sources", async t => {
  const f = await fixture(t), source = f.source;
  const input = { expectedRevision: source.revision, requestId: "fork-rejections", fromStageId: "program_execution" };
  await assert.rejects(f.controller.createForkedCheckpoint(source.id, input), new RegExp(`end at ${LAST_FORKABLE_STAGE}`));
  await assert.rejects(f.controller.createForkedCheckpoint(source.id, { ...input, fromStageId: "final_report" }), /end at program_data_preparation/);
  await assert.rejects(f.controller.createForkedCheckpoint(source.id, { ...input, fromStageId: "not_a_stage" }), TypeError);
  await assert.rejects(f.controller.createForkedCheckpoint(source.id, { ...input, fromStageId: "research_target_contract", requestId: " " }), TypeError);
  await assert.rejects(f.controller.createForkedCheckpoint(source.id, { ...input, fromStageId: "research_target_contract", expectedRevision: 1.5 }), TypeError);
  // The last forkable checkpoint itself is allowed and starts at program_execution with the receipt left behind.
  const last = await f.controller.createForkedCheckpoint(source.id, { ...input, fromStageId: LAST_FORKABLE_STAGE, requestId: "fork-last" });
  assert.equal(last.stageId, "program_execution"); assert(!last.artifacts.some(a => a.id === "external:receipt" || a.kind === "workflow_downgrade"));
  assert.equal(last.stages.program_data_preparation.status, "accepted"); assert.equal(last.stages.program_execution.status, "not_started");
  // Unaccepted checkpoints: a ready but unanswered stage and a not-started stage.
  const g = await fixture(t, { stopAt: "data_need_check" });
  await assert.rejects(g.controller.createForkedCheckpoint(g.source.id, { expectedRevision: g.source.revision, requestId: "fork-unaccepted", fromStageId: "data_need_check" }), /must be accepted/);
  await assert.rejects(g.controller.createForkedCheckpoint(g.source.id, { expectedRevision: g.source.revision, requestId: "fork-unaccepted-2", fromStageId: "derivation_plan" }), /must be accepted/);
  // A non-terminal idle source is fine; the fork starts where the source currently waits.
  const open = await g.controller.createForkedCheckpoint(g.source.id, { expectedRevision: g.source.revision, requestId: "fork-open", fromStageId: "research_target_contract" });
  assert.equal(open.stageId, "data_need_check"); assert.equal(open.forkedFrom!.sourceStatus, "ready"); assert.equal(open.forkedFrom!.sourceTerminalKind, null);
  // A downgrade inside the prefix cannot be inherited.
  const downgraded = structuredClone(source);
  downgraded.artifacts.splice(downgraded.artifacts.findIndex(a => a.stageId === "idea_generation"), 0, { ...artifact("workflow_downgrade", { reason: STOP_REASON }, "literature_survey"), author: "local_mechanical" });
  assert.throws(() => buildForkedSession(downgraded, { ...input, fromStageId: "research_target_contract" }, Date.now()), /cannot inherit downgrade/);
  assert.doesNotThrow(() => buildForkedSession(downgraded, { ...input, fromStageId: "source_formula_ledger" }, Date.now()));
  // A protocol-adoption receipt belongs to its original session.
  const adopted = structuredClone(source);
  adopted.dataDerivationAssessmentAdoption = { synthetic: true } as unknown as V4Session["dataDerivationAssessmentAdoption"];
  assert.throws(() => buildForkedSession(adopted, { ...input, fromStageId: "research_target_contract" }, Date.now()), /protocol-adoption receipt/);
  // A stale clock or a foreign protocol is refused.
  assert.throws(() => buildForkedSession(source, { ...input, fromStageId: "research_target_contract" }, source.lastObservedAt - 1), /manual-research forward sessions/);
  // A required recorded output whose hash no longer matches is refused.
  const corrupted = structuredClone(source), contract = corrupted.artifacts.find(a => a.id === "research_target_contract:research_contract_bundle")!;
  contract.sha256 = "0".repeat(64);
  assert.throws(() => buildForkedSession(corrupted, { ...input, fromStageId: "research_target_contract" }, Date.now()), /lacks its exact recorded research_contract_bundle output/);
  // A tampered workflow binding fails closed before any fork is built.
  const tampered = structuredClone(source); tampered.id = forkedSessionId(source.id, "tampered-definition"); tampered.revision = 0; tampered.definitionSha256 = "f".repeat(64);
  await f.store.create(tampered);
  await assert.rejects(f.controller.createForkedCheckpoint(tampered.id, { ...input, fromStageId: "research_target_contract" }), /Unknown or mismatched workflow/);
  assert.deepEqual(await f.controller.read(source.id), source);
});

test("fork requires an idle source: an active attempt is a command conflict, never a partial fork", async t => {
  const f = await fixture(t, { stopAt: "data_need_check" });
  const busy = await f.controller.command(f.source.id, { requestId: "source-busy", action: "continue" });
  assert(busy.activeAttemptId);
  const input = { expectedRevision: busy.revision, requestId: "fork-busy", fromStageId: "research_target_contract" };
  await assert.rejects(f.controller.createForkedCheckpoint(busy.id, input), V4CommandConflictError);
  assert.throws(() => buildForkedSession(busy, input, Date.now()), /idle source/);
  assert.equal(await f.controller.read(forkedSessionId(busy.id, input.requestId)), null);
  assert.deepEqual(await f.controller.read(busy.id), busy);
});

test("fork absorbs a capacity-policy adoption into its pinned provider without copying the receipt", async t => {
  const f = await fixture(t), source = structuredClone(f.source), adopted = fixedManualProvider("synthetic-adopted-author");
  assert.notDeepEqual(adopted, source.manualProvider);
  source.capacityPolicyAdoption = { policyId: "autophysicist-deepseek-v4-fixed-v1", previousRevision: 0, adoptedAt: source.lastObservedAt,
    previousManualProviderSha256: source.manualProviderSha256!, manualProvider: adopted, manualProviderSha256: manualProviderHash(adopted) };
  const fork = buildForkedSession(source, { expectedRevision: source.revision, requestId: "fork-adoption", fromStageId: "research_target_contract" }, Date.now());
  assert.deepEqual(fork.manualProvider, effectiveManualProvider(source)); assert.deepEqual(fork.manualProvider, adopted);
  assert.equal(fork.manualProviderSha256, manualProviderHash(adopted)); assert.equal(fork.capacityPolicyAdoption, undefined);
});

test("fork keeps allowed forward skips declared at or before the checkpoint and reopens them for earlier checkpoints", async t => {
  const f = await fixture(t, { stopAt: "evidence_synthesis", calculationRequired: false }), source = f.source;
  assert.equal(source.stages.calculation_need_check.status, "accepted");
  for (const id of NO_CALCULATION_SKIPS) assert.equal(source.stages[id].status, "skipped");
  const atCheck = await f.controller.createForkedCheckpoint(source.id, { expectedRevision: source.revision, requestId: "fork-keep-skips", fromStageId: "calculation_need_check" });
  assert.equal(atCheck.stageId, "evidence_synthesis"); assert.equal(atCheck.forkedFrom!.startStageId, "evidence_synthesis");
  assert.equal(atCheck.artifacts.at(-1)!.stageId, "evidence_synthesis");
  for (const id of NO_CALCULATION_SKIPS) { assert.equal(atCheck.stages[id].status, "skipped", id); assert.equal(atCheck.stages[id].reason, source.stages[id].reason, id); assert.equal(atCheck.stages[id].requests, 0, id); }
  assert.equal(atCheck.stages.evidence_synthesis.status, "not_started");
  assert.deepEqual(atCheck.artifacts.slice(0, -1), prefixOf(source, "calculation_need_check"));
  const beforeCheck = await f.controller.createForkedCheckpoint(source.id, { expectedRevision: source.revision, requestId: "fork-reopen-skips", fromStageId: "derivation_review" });
  assert.equal(beforeCheck.stageId, "calculation_need_check"); assert.equal(beforeCheck.forkedFrom!.startStageId, "calculation_need_check");
  for (const id of [...NO_CALCULATION_SKIPS, "calculation_need_check", "evidence_synthesis"]) { assert.equal(beforeCheck.stages[id].status, "not_started", id); assert.equal(beforeCheck.stages[id].reason, null, id); }
  // Only the origin record may carry the start stage id; no calculation_need_check output is inherited.
  assert(!beforeCheck.artifacts.some(a => a.stageId === "calculation_need_check" && a.id !== FORKED_CHECKPOINT_ORIGIN_ID));
  assert.equal(beforeCheck.artifacts.at(-1)!.id, FORKED_CHECKPOINT_ORIGIN_ID); assert.equal(beforeCheck.artifacts.at(-1)!.stageId, "calculation_need_check");
  assert.deepEqual(await f.controller.read(source.id), source);
});

test("continuing a fork reserves a fresh request at the start stage with its own fingerprint and reads the inherited prefix plus the origin", async t => {
  const f = await spentSource(t), source = f.source;
  const sourceFingerprints = new Set(source.attempts.map(a => a.inputFingerprint)); assert.equal(sourceFingerprints.size, 1);
  const fork = await f.controller.createForkedCheckpoint(source.id, { expectedRevision: source.revision, requestId: "fork-continue", fromStageId: "research_target_contract" });
  const prefix = prefixOf(source, "research_target_contract");
  assert.equal(fork.stageId, "data_need_check"); assert.equal(fork.stages.data_need_check.status, "not_started");
  assert(!fork.artifacts.some(a => a.id === "data_need_check:data_need_check"), "The source's later stage output is not inherited.");
  let state = await f.controller.command(fork.id, { requestId: "fork-first-continue", action: "continue" });
  assert.equal(state.forwardOperatorPaused, false); assert.equal(state.stageId, "data_need_check"); assert.equal(state.totalRequests, 1); assert.equal(state.terminal, null);
  const attempt = state.attempts.find(a => a.id === state.activeAttemptId)!;
  assert.equal(state.attempts.length, 1); assert.equal(attempt.stageId, "data_need_check"); assert.equal(attempt.kind, "author"); assert.equal(attempt.status, "waiting_manual");
  assert.equal(attempt.inputFingerprint, fingerprintForSession(state)); assert.equal(attempt.inputFingerprint, fingerprintForSession(fork));
  assert(!sourceFingerprints.has(attempt.inputFingerprint), "A fork never reuses a source request identity.");
  assert.equal(attempt.subject.kind, "research_target"); assert.equal(attempt.subject.artifactId, "research_target_contract:research_contract_bundle");
  const reads = attempt.preparedInput!.readArtifactIds;
  assert(reads.includes(FORKED_CHECKPOINT_ORIGIN_ID)); assert(reads.includes("research_target_contract:research_contract_bundle"));
  assert(reads.every(id => state.artifacts.some(a => a.id === id)));
  assert.match(attempt.preparedInput!.prompt, /forked/i);
  assert.deepEqual(state.artifacts.slice(0, prefix.length), prefix); assert.deepEqual(state.forkedFrom, fork.forkedFrom);
  assert.equal(state.stages.data_need_check.requests, 1); assert.equal(state.stages.research_target_contract.requests, 0);
  // Answering the reserved request accepts the stage in the fork only; the inherited prefix and the source stay byte-identical.
  state = await f.controller.submitManual(state.id, submission(state, providedResearchTestResult(requestFor(state))));
  assert.equal(state.stages.data_need_check.status, "accepted"); assert.equal(state.stageId, "data_contract"); assert.equal(state.activeAttemptId, null);
  assert.deepEqual(state.stages.data_need_check.acceptedArtifactIds, ["data_need_check:data_need_check"]);
  assert.deepEqual(state.artifacts.slice(0, prefix.length), prefix); assert.equal(state.artifacts[prefix.length].id, FORKED_CHECKPOINT_ORIGIN_ID);
  assert.deepEqual(state.forkedFrom, fork.forkedFrom); assert.equal(state.totalRequests, 1);
  assert.deepEqual(await f.controller.read(source.id), source);
  assert.deepEqual(await f.restart().read(state.id), state);
});

test("fork lineage is creation-only: the store refuses to drop it and reads refuse a tampered origin record", async t => {
  const f = await fixture(t), source = f.source;
  const fork = await f.controller.createForkedCheckpoint(source.id, { expectedRevision: source.revision, requestId: "fork-immutable", fromStageId: "research_target_contract" });
  const dropped = structuredClone(fork); delete dropped.forkedFrom; dropped.revision++;
  await assert.rejects(f.store.commit(fork.id, fork.revision, dropped), /creation-only and immutable/);
  await assert.rejects(f.store.commit(fork.id, fork.revision, dropped), V4StoreIntegrityError);
  const rebound = structuredClone(fork); rebound.forkedFrom = { ...rebound.forkedFrom!, sourceRevision: rebound.forkedFrom!.sourceRevision + 1 }; rebound.revision++;
  await assert.rejects(f.store.commit(fork.id, fork.revision, rebound), /creation-only and immutable/);
  assert.deepEqual(await f.controller.read(fork.id), fork);
  // A tampered origin record makes the whole session unreadable rather than silently trusted.
  const tampered = structuredClone(fork), origin = tampered.artifacts.find(a => a.id === FORKED_CHECKPOINT_ORIGIN_ID)!;
  origin.content = { ...origin.content, sourceRevision: 99 }; tampered.revision++;
  await f.store.commit(fork.id, fork.revision, tampered);
  await assert.rejects(f.controller.read(fork.id), /Forked checkpoint lost/);
  await assert.rejects(f.restart().read(fork.id), V4ProtocolError);
  // A lineage record without its lineage field is equally refused at read time.
  const orphan = structuredClone(fork); orphan.id = forkedSessionId(fork.id, "orphan"); delete orphan.forkedFrom;
  await f.store.create(orphan);
  await assert.rejects(f.controller.read(orphan.id), /requires its creation-only lineage/);
  assert.deepEqual(await f.controller.read(source.id), source);
});

test("official nested fork preserves the exact accepted prefix and both original histories with one new origin and explicit new budget", async t => {
  const f = await spentSource(t), root = f.source, rootBefore = structuredClone(root);
  let first = await f.controller.createForkedCheckpoint(root.id, { expectedRevision: root.revision, requestId: "nested-first", fromStageId: "research_target_contract" });
  first = await f.controller.command(first.id, { requestId: "nested-first-data", action: "continue" });
  first = await f.controller.submitManual(first.id, submission(first, providedResearchTestResult(requestFor(first))));
  const before = structuredClone(first), input = { expectedRevision: first.revision, requestId: "nested-second", fromStageId: "data_need_check" };
  const second = await f.controller.createForkedCheckpoint(first.id, input);
  const prefix = prefixOf(first, input.fromStageId).filter(item => item.id !== FORKED_CHECKPOINT_ORIGIN_ID);
  assert.deepEqual(second.artifacts.slice(0, -1), prefix);
  assert.equal(second.artifacts.filter(item => item.kind === FORKED_CHECKPOINT_KIND).length, 1);
  assert.deepEqual(second.forkedFrom!.sourceOrigin, first.artifacts.find(item => item.id === FORKED_CHECKPOINT_ORIGIN_ID));
  assert.equal(second.forkedFrom!.sourceSessionId, first.id); assert.equal(second.forkedFrom!.sourceTotalRequests, 1);
  assert.equal(second.forkedFrom!.budgetReset, true); assert.equal(second.totalRequests, 0); assert.deepEqual(second.attempts, []);
  assert.equal(second.stageId, "data_contract"); assert.equal(second.status, "paused");
  assert.deepEqual(await f.controller.read(root.id), rootBefore); assert.deepEqual(await f.controller.read(first.id), before);
  assert.deepEqual(await f.restart().read(second.id), second);
  assert.deepEqual(await f.controller.createForkedCheckpoint(first.id, input), second);
  // A later negative history stays in its bound original snapshot; it is not relabeled as inherited success.
  const failed = structuredClone(first); failed.stages.data_contract.status = "failed"; failed.stages.data_contract.reason = "Synthetic insufficient evidence.";
  failed.artifacts.push(artifact("workflow_downgrade", { reason: "Synthetic insufficient evidence." }, "data_contract"));
  failed.forwardCompletion = { outcome: "evidence_insufficient", issues: [{ stageId: "data_contract", kind: "evidence_insufficient", reason: "Synthetic insufficient evidence.", decisionAttemptId: null }] };
  const failedBefore = structuredClone(failed), fromFailed = buildForkedSession(failed, { ...input, requestId: "nested-after-negative" }, Date.now(), [root]);
  assert.deepEqual(failed, failedBefore); assert.equal(fromFailed.forkedFrom!.sourceSnapshotSha256.length, 64);
  assert.equal(fromFailed.stages.data_contract.status, "not_started"); assert(!fromFailed.artifacts.some(item => item.kind === "workflow_downgrade"));
});

test("nested fork rejects unavailable or changed snapshots, tampered origin, unrelated ancestors, cycles and excessive depth", async t => {
  const f = await fixture(t), root = f.source;
  const first = await f.controller.createForkedCheckpoint(root.id, { expectedRevision: root.revision, requestId: "nested-rejection-first", fromStageId: "research_target_contract" });
  const input = { expectedRevision: first.revision, requestId: "nested-rejected", fromStageId: "research_target_contract" };
  assert.throws(() => buildForkedSession(first, input, Date.now()), /every exact frozen source/);
  const changed = structuredClone(root); changed.totalRequests++;
  assert.throws(() => buildForkedSession(first, input, Date.now(), [changed]), /source snapshot/);
  const bad = structuredClone(first); bad.artifacts.find(item => item.id === FORKED_CHECKPOINT_ORIGIN_ID)!.sha256 = "f".repeat(64);
  assert.throws(() => buildForkedSession(bad, input, Date.now(), [root]), /exact origin/);
  assert.throws(() => buildForkedSession(first, input, Date.now(), [root, root]), /unrelated source/);
  await assert.rejects(readForkedCheckpointSources(first, async () => null), /every exact frozen source/);
  const cycle = structuredClone(first); cycle.forkedFrom!.sourceSessionId = cycle.id;
  const origin = cycle.artifacts.find(item => item.id === FORKED_CHECKPOINT_ORIGIN_ID)!;
  origin.content = structuredClone(cycle.forkedFrom!) as unknown as Record<string, unknown>; origin.sha256 = dataPresentationContentHash(origin.content);
  await assert.rejects(readForkedCheckpointSources(cycle, async () => { throw new Error("Cyclic source must not be read."); }), /exact origin|cycle/);
  const ancestors: V4Session[] = [];
  let latest = root;
  for (let index = 0; index < MAX_FORK_ANCESTORS; index++) {
    const next = buildForkedSession(latest, { expectedRevision: latest.revision, requestId: `depth-${index}`, fromStageId: "research_target_contract" }, Date.now(), ancestors);
    ancestors.unshift(latest); latest = next;
  }
  assert.throws(() => buildForkedSession(latest, { ...input, requestId: "over-depth" }, Date.now(), ancestors), /depth bound/);
  const laterRoot = structuredClone(root); laterRoot.revision++;
  await f.store.commit(root.id, root.revision, laterRoot);
  await assert.rejects(f.controller.createForkedCheckpoint(first.id, input), /source snapshot/);
  assert.equal(await f.controller.read(forkedSessionId(first.id, input.requestId)), null);
  assert.deepEqual(await f.controller.read(first.id), first);
});

test("workspace fork copies project files and retrieval claims, registers metadata and starts nothing", async t => {
  const f = await fixture(t), source = f.source, w = workspace(f, t), before = structuredClone(source);
  await w.project(source.id);
  const input = { expectedRevision: source.revision, requestId: "workspace-fork", fromStageId: "research_target_contract" };
  const envelope = await w.runtime.createForkedCheckpoint(source.id, input), fork = envelope.session!;
  assert.match(fork.id, FORK_ID_SHAPE); assert.notEqual(fork.id, source.id); assert.equal(fork.stageId, "data_need_check"); assert.equal(fork.status, "paused");
  assert.equal(envelope.runtime.autoResearchEnabled, false); assert.equal(envelope.runtime.busy, false); assert.equal(fork.activeAttemptId, null); assert.equal(fork.terminal, null);
  assert.deepEqual(fork, await f.controller.read(fork.id));
  const project = (await w.projects.read(fork.id))!;
  assert.equal(project.retrievalClaims!.length, 3); assert.match(project.title, /fork @ research_target_contract/);
  assert.equal((await w.projects.blobs.read(fork.id, project.retrievalClaims![0].receipt!)).toString(), "synthetic retrieval receipt");
  const metadata = await w.metadata.read();
  assert(metadata.items.some(item => item.sessionId === fork.id)); assert.equal(metadata.items.filter(item => item.sessionId === fork.id).length, 1);
  assert.equal((await w.runtime.createForkedCheckpoint(source.id, input)).session!.id, fork.id);
  assert.equal((await w.metadata.read()).items.filter(item => item.sessionId === fork.id).length, 1);
  assert.deepEqual(await f.controller.read(source.id), before);
  assert.deepEqual(await w.projects.read(source.id), await w.projects.read(source.id));
  // A second explicit request identity is a second, distinct fork with its own project and metadata entry.
  const second = (await w.runtime.createForkedCheckpoint(source.id, { ...input, requestId: "workspace-fork-2" })).session!;
  assert.notEqual(second.id, fork.id); assert.equal((await w.projects.read(second.id))!.retrievalClaims!.length, 3);
  assert.equal((await w.metadata.read()).items.filter(item => item.sessionId === second.id).length, 1);
  await assert.rejects(w.runtime.createForkedCheckpoint(source.id, { expectedRevision: source.revision, requestId: "workspace-fork-3" }), TypeError);
  await assert.rejects(w.runtime.createForkedCheckpoint(source.id, { ...input, requestId: "workspace-fork-4", extra: true }), TypeError);
  await assert.rejects(w.runtime.createForkedCheckpoint(forkedSessionId(source.id, "no-project"), { ...input, requestId: "workspace-fork-5" }), /Source project metadata is required/);
});

test("HTTP fork route answers 201 with a new session id, 400 for malformed input, 409 for a busy source and 422 for a science precondition", async t => {
  const f = await spentSource(t), source = f.source, w = workspace(f, t);
  await w.project(source.id);
  const app = express(); app.use(express.json({ limit: "4mb" })); app.use("/api/v4/workspace/projects", createOriginalWorkspaceRouter(w.runtime));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4/workspace/projects`;
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const post = async (id: string, body: unknown) => {
    const response = await fetch(`${base}/${id}/fork`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, json: JSON.parse(await response.text()) as { session?: V4Session; runtime?: { autoResearchEnabled: boolean }; error?: string } };
  };
  const input = { expectedRevision: source.revision, requestId: "http-fork", fromStageId: "research_target_contract" };
  const created = await post(source.id, input);
  assert.equal(created.status, 201, JSON.stringify(created.json)); assert.match(created.json.session!.id, FORK_ID_SHAPE); assert.notEqual(created.json.session!.id, source.id);
  assert.equal(created.json.session!.stageId, "data_need_check"); assert.equal(created.json.runtime!.autoResearchEnabled, false);
  assert.deepEqual((await post(source.id, input)).json.session!.id, created.json.session!.id);
  const missing = await post(source.id, { expectedRevision: source.revision, requestId: "http-fork-missing" });
  assert.equal(missing.status, 400); assert.match(missing.json.error!, /checkpoint stage/);
  assert.equal((await post(source.id, [])).status, 400);
  const science = await post(source.id, { ...input, requestId: "http-fork-science", fromStageId: "program_execution" });
  assert.equal(science.status, 422); assert.match(science.json.error!, /end at program_data_preparation/);
  assert.equal((await post(source.id, { ...input, requestId: "http-fork-unaccepted", fromStageId: "data_contract" })).status, 422);
  assert.equal((await post(source.id, { ...input, requestId: "http-fork-stale", expectedRevision: source.revision + 5 })).status, 422);
  const busy = await f.controller.command(source.id, { requestId: "http-source-busy", action: "continue" });
  assert(busy.activeAttemptId);
  const conflict = await post(source.id, { ...input, requestId: "http-fork-busy", expectedRevision: busy.revision });
  assert.equal(conflict.status, 409); assert.match(conflict.json.error!, /idle source/);
  assert.equal(await f.controller.read(forkedSessionId(source.id, "http-fork-busy")), null);
  assert.deepEqual(await f.controller.read(source.id), busy);
});
