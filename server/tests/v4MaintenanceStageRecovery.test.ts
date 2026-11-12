/** Temporary journals and deliberately synthetic science; no live service or provider. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID, dataDerivationAssessmentAdoptionSnapshotSha256,
  validDataDerivationAssessmentAdoptionSession } from "../src/v4/dataDerivationAssessmentAdoption.js";
import { UNACCEPTED_STAGE_RECOVERY_POLICY_ID, unacceptedStageRecoverySnapshotSha256, validUnacceptedStageRecoveries } from "../src/v4/unacceptedStageRecovery.js";
import { MAINTENANCE_STAGE_RECOVERY_POLICY_ID, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID, SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID, SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID, buildMaintenanceStageRecovery, maintenanceStageRecoveryBlocker,
  maintenanceStageRecoverySnapshotSha256, validMaintenanceStageRecoveries, validMaintenanceStageRecoveryTransition,
  maintenanceStageRecoveryOriginalInput, maintenanceStageRecoverySourceMatches } from "../src/v4/maintenanceStageRecovery.js";
import { remainingStageRequests, stageCallLimit, stageRequestLimit } from "../src/v4/forwardRuntimePolicy.js";
import { researchFixtureInitialArtifacts, researchFixtureArtifact, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";

const config = { modelId: "offline-maintenance-only", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
const inputFor = (state: V4Session) => ({ expectedRevision: state.revision, policyId: MAINTENANCE_STAGE_RECOVERY_POLICY_ID,
  stageId: "derivation_execution", attemptId: state.attempts.at(-1)!.id,
  previousSessionSha256: maintenanceStageRecoverySnapshotSha256(state), stopAfterStageId: "calculation_need_check" });
const referenceInputFor = (state: V4Session) => ({ ...inputFor(state), policyId: REFERENCE_REPAIR_MAINTENANCE_POLICY_ID });

async function fixture(t: TestContext, compact = false) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-maintenance-recovery-"));
  const raw = new V4SessionStore(path.join(directory, "sessions")), blobs = new V4BlobStore({ rootPath: path.join(directory, "blobs") });
  const store: V4Store = compact ? new CompactSessionStore({ store: raw, blobs }) : raw;
  // This historical recovery journal predates Data stage holds; pin absence before its first write.
  const create = store.create.bind(store);
  store.create = async session => { const historical = structuredClone(session); delete historical.dataSupplyPolicy; await create(historical); };
  let at = 1_800_000_000_000, sends = 0, serial = 0; const requests: V4ProviderRequest[] = [];
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request) {
    requests.push(request); const prepared = manualResearchProtocol.prepare(request);
    // The initial Data failure models the prior immutable prepared protocol:
    // native inputs, but no later format-exhaustion fallback marker.
    if (request.stageId === "data_need_check") delete prepared.responseTemplate.formatExhaustionRecovery;
    return prepared;
  } };
  const provider = { mode: "simulation" as const, async complete() { sends++; throw new Error("No real provider in maintenance fixtures."); } };
  const controller = new V4Controller({ store, provider, stageProtocols: [protocol], now: () => at });
  t.after(async () => { controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir())); assert.match(path.basename(directory), /^ap-v4-maintenance-recovery-/);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const created = await controller.create({ seed: { synthetic: true, text: "Exact q=2r fixture." }, stageProtocolId: manualResearchProtocol.id, manualProvider: config });
  delete created.dataSupplyPolicy;
  const start = structuredClone(created); start.revision++; start.status = "paused"; start.forwardOperatorPaused = true; start.stageId = "data_need_check";
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    for (const item of result.artifacts) artifacts.push(researchFixtureArtifact(item.kind, item.content, stage));
  }
  start.artifacts = artifacts;
  for (const [stage, state] of Object.entries(start.stages)) { if (stage === start.stageId) break;
    state.status = "accepted"; state.acceptedArtifactIds = artifacts.filter(item => item.stageId === stage).map(item => item.id); }
  await store.commit(start.id, created.revision, start); at++;
  const adopted = await controller.adoptDataDerivationAssessmentPolicy(start.id, { expectedRevision: start.revision,
    policyId: DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID, version: DATA_DERIVATION_ASSESSMENT_BINDING.version,
    previousSessionSha256: dataDerivationAssessmentAdoptionSnapshotSha256(start) });
  const prepare = async () => { at++; return controller.command(start.id, { action: "continue", requestId: `prepare-${serial++}` }); };
  const submit = async (state: V4Session, bad = false, patch = false) => {
    const attempt = state.attempts.find(item => item.id === state.activeAttemptId); assert(attempt, `${state.stageId}: ${state.stages[state.stageId].reason}`);
    const request = requests.at(-1)!; const content = structuredClone(providedResearchTestResult({ ...request, preparedInput: attempt.preparedInput }).artifacts[0].content);
    if (bad) {
      if (request.stageId === "derivation_execution") (content.stepResults as Array<Record<string, unknown>>)[0].status = "invalid-status-for-test";
      else content.status = "invalid-status-for-test";
    }
    const response = JSON.stringify(patch ? { patch: { stepResults: { "0": { status: "derived" } } } }
      : { action: "advance", read: "all", reason: "Synthetic complete author answer, never real science.",
        ...(request.stageId === "derivation_review" ? { reviewComplete: true } : {}), ...content });
    at++; return controller.submitManual(start.id, { requestId: `submit-${serial++}`, attemptId: attempt.id,
      inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response });
  };
  await submit(await prepare(), true); let current = await submit(await prepare(), true);
  assert.equal(current.stageId, "data_contract"); at++; current = await controller.command(start.id, { action: "pause", requestId: "pause-data-failure" });
  const recovered = await controller.recoverUnacceptedStage(start.id, { expectedRevision: current.revision, policyId: UNACCEPTED_STAGE_RECOVERY_POLICY_ID,
    stageId: "data_need_check", attemptId: current.attempts.at(-1)!.id, previousSessionSha256: unacceptedStageRecoverySnapshotSha256(current) });
  assert(recovered.unacceptedStageRecoveries); current = await submit(await prepare());
  // The empty Data Contract (requirements []) lets the v2 context-economy engine record Data Auto Acquisition and
  // Data Intake Validation mechanically (author local_mechanical, no API round trip), so the walk resumes at derivation_plan.
  for (const stage of ["data_contract", "derivation_plan"]) {
    assert.equal(current.stageId, stage); current = await submit(await prepare());
    if (stage === "data_contract") {
      for (const mechanical of ["data_auto_acquisition", "data_intake_validation"]) {
        assert.equal(current.stages[mechanical].status, "accepted"); assert.equal(current.stages[mechanical].requests, 0);
        assert.equal(current.artifacts.find(item => item.id === `${mechanical}:${mechanical}`)?.author, "local_mechanical");
      }
    }
  }
  assert.equal(current.stageId, "derivation_execution");
  for (let index = 0; index < 4; index++) current = await submit(await prepare(), true);
  if (current.stageId === "derivation_execution") current = await prepare();
  assert.equal(current.stageId, "derivation_review", current.stages.derivation_execution.reason ?? "");
  assert.equal(current.stages.derivation_execution.calls.scientific_repair, 2); assert.equal(current.stages.derivation_execution.calls.format_repair, 1);
  at++; current = await controller.command(start.id, { action: "pause", requestId: "pause-maintenance-fixture" });
  const boundary = structuredClone(current); boundary.revision++; boundary.stageId = "programming_plan";
  for (const stage of ["derivation_review", "calculation_need_check"]) {
    boundary.stages[stage].status = "not_executed"; boundary.stages[stage].reason = "Unavailable accepted prerequisites: derivation_execution. No substituted science or fake pass.";
  }
  boundary.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true };
  await store.commit(boundary.id, current.revision, boundary); at++;
  assert.equal(validDataDerivationAssessmentAdoptionSession(boundary), true); assert.equal(validUnacceptedStageRecoveries(boundary), true);
  return { controller, store, raw, blobs, provider, protocol, current: boundary, adopted, prepare, submit, requests,
    clock: () => at, setClock: (value: number) => { at = value; } };
}

function preserved(before: V4Session, after: V4Session) {
  assert.equal(after.revision, before.revision + 1); assert.equal(after.stageId, "derivation_execution");
  assert.equal(after.status, "paused"); assert.equal(after.forwardOperatorPaused, true); assert.equal(after.activeAttemptId, null);
  assert.equal(after.nextCallKind, "scientific_repair"); assert.deepEqual(after.stageStopBoundary, { afterStageId: "calculation_need_check", paused: false });
  assert.deepEqual(after.attempts, before.attempts); assert.deepEqual(after.artifacts, before.artifacts); assert.deepEqual(after.forwardCompletion, before.forwardCompletion);
  assert.deepEqual(after.dataDerivationAssessmentAdoption, before.dataDerivationAssessmentAdoption); assert.deepEqual(after.unacceptedStageRecoveries, before.unacceptedStageRecoveries);
  assert.equal(after.dataDerivationAssessmentPolicy, undefined); assert.deepEqual(after.limits, before.limits); assert.equal(after.totalRequests, before.totalRequests);
  assert.equal(after.lastObservedAt, before.lastObservedAt); assert.equal(after.deadlineAt, before.deadlineAt);
  assert.deepEqual(after.stages.derivation_execution.calls, before.stages.derivation_execution.calls);
  assert.equal(after.stages.derivation_execution.startedAt, before.stages.derivation_execution.startedAt);
  const grant = after.maintenanceStageRecoveries!.at(-1)!;
  assert.deepEqual(grant.additionalCalls, { scientific_repair: 1, format_repair: 1 });
  assert.deepEqual(grant.callsAtAdmission, { scientific_repair: 2, format_repair: 1 });
  assert.deepEqual(grant.reopenedStages.map(item => item.stageId), ["derivation_review", "calculation_need_check"]);
  for (const item of grant.reopenedStages) { assert.deepEqual(item.previous, before.stages[item.stageId]); assert.equal(after.stages[item.stageId].status, "not_started"); }
  assert.equal(stageCallLimit(after, "scientific_repair", "derivation_execution"), 3); assert.equal(stageCallLimit(after, "format_repair", "derivation_execution"), 2);
}

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"}: maintenance preserves adoption/recovery and reaches CNC with one new science plus one format`, async t => {
  const f = await fixture(t, compact), before = structuredClone(f.current), input = inputFor(before);
  assert.equal(maintenanceStageRecoveryBlocker(before, f.clock()), null);
  const recovered = await f.controller.recoverMaintenanceStage(before.id, input); preserved(before, recovered);
  assert.equal(validMaintenanceStageRecoveries(recovered), true); assert.equal(validUnacceptedStageRecoveries(recovered), true);
  assert.notEqual(fingerprintForSession(before), fingerprintForSession(recovered));
  assert.deepEqual(await f.controller.recoverMaintenanceStage(before.id, input), recovered);
  const waiting = await f.prepare(); const newAttempt = waiting.attempts.at(-1)!;
  assert.equal(newAttempt.kind, "scientific_repair"); assert.equal(waiting.totalRequests, before.totalRequests + 1);
  assert.equal(maintenanceStageRecoverySourceMatches(waiting, newAttempt, before.attempts.at(-1)!), true);
  assert.equal(maintenanceStageRecoveryOriginalInput(waiting, recovered.maintenanceStageRecoveries![0])?.artifacts.length, before.artifacts.length - 1);
  await f.submit(waiting, true);
  const correction = await f.prepare(); assert.equal(correction.attempts.at(-1)!.kind, "format_repair");
  assert(f.requests.at(-1)!.responseCorrection, "the new maintenance format slot binds only its new scientific answer");
  let current = await f.submit(correction, false, true);
  assert.equal(current.stages.derivation_execution.status, "accepted", current.attempts.at(-1)?.error ?? "");
  assert.deepEqual(current.attempts.slice(0, before.attempts.length), before.attempts);
  assert.equal(current.stages.derivation_execution.calls.scientific_repair, 3); assert.equal(current.stages.derivation_execution.calls.format_repair, 2);
  assert.equal(current.stageId, "derivation_review"); current = await f.submit(await f.prepare());
  assert.equal(current.stageId, "calculation_need_check"); current = await f.submit(await f.prepare());
  assert.equal(current.stageId, "programming_plan"); assert.equal(current.stageStopBoundary?.paused, true);
  assert.equal(current.stages.programming_plan.requests, 0); assert.equal(current.activeAttemptId, null);
  assert.equal(validUnacceptedStageRecoveries(current), true); assert.equal(validMaintenanceStageRecoveries(current), true);
  const restartedStore = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  const restarted = new V4Controller({ store: restartedStore, provider: f.provider, stageProtocols: [f.protocol] });
  try { assert.deepEqual(await restarted.read(current.id), current); assert.deepEqual(await restarted.recoverMaintenanceStage(before.id, input), current); }
  finally { restarted.dispose(); }
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"}: distinct reference-repair grant preserves both grants, consumes only its extra slots and stops at CNC`, async t => {
  const f = await fixture(t, compact), original = structuredClone(f.current), firstInput = inputFor(original);
  await assert.rejects(f.controller.recoverMaintenanceStage(original.id, referenceInputFor(original)), /required prior grant/);
  assert.deepEqual(await f.controller.read(original.id), original);
  const first = await f.controller.recoverMaintenanceStage(original.id, firstInput);
  await f.submit(await f.prepare(), true);
  let current = await f.submit(await f.prepare(), true);
  if (current.stageId === "derivation_execution") current = await f.prepare();
  assert.equal(current.stageId, "derivation_review"); assert.equal(current.stages.derivation_execution.requests, 6);
  f.setClock(f.clock() + 1);
  current = await f.controller.command(original.id, { action: "pause", requestId: "pause-after-first-maintenance-exhaustion" });
  // Model only the unchanged local runtime's zero-work prerequisite skips.
  const before = structuredClone(current); before.revision++; before.stageId = "programming_plan";
  for (const stage of ["derivation_review", "calculation_need_check"]) {
    before.stages[stage].status = "not_executed"; before.stages[stage].reason = "Unavailable accepted prerequisites; no scientific result was synthesized.";
  }
  before.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true };
  await f.store.commit(before.id, current.revision, before); f.setClock(f.clock() + 1);
  const input = referenceInputFor(before);
  assert.equal(maintenanceStageRecoveryBlocker(before, f.clock(), input.policyId), null);
  assert.notEqual(maintenanceStageRecoveryBlocker(before, f.clock()), null, "default old policy cannot be granted twice");
  for (const mutate of [
    (s: V4Session) => { s.stages.derivation_execution.calls.scientific_repair--; },
    (s: V4Session) => { s.stages.derivation_execution.calls.format_repair--; },
    (s: V4Session) => { s.stages.derivation_execution.requests++; },
    (s: V4Session) => { s.totalRequests = 98; },
  ]) {
    const invalid = structuredClone(before); mutate(invalid);
    assert.notEqual(maintenanceStageRecoveryBlocker(invalid, f.clock(), input.policyId), null);
  }
  const recovered = await f.controller.recoverMaintenanceStage(before.id, input);
  assert.deepEqual(recovered.maintenanceStageRecoveries![0], first.maintenanceStageRecoveries![0]);
  assert.deepEqual(recovered.maintenanceStageRecoveries![1].callsAtAdmission, { scientific_repair: 3, format_repair: 2 });
  assert.deepEqual(recovered.attempts, before.attempts); assert.deepEqual(recovered.artifacts, before.artifacts);
  assert.deepEqual(recovered.forwardCompletion, before.forwardCompletion); assert.deepEqual(recovered.limits, before.limits);
  assert.equal(recovered.deadlineAt, before.deadlineAt); assert.equal(recovered.totalRequests, before.totalRequests);
  assert.deepEqual(recovered.stages.derivation_execution.calls, before.stages.derivation_execution.calls);
  assert.equal(recovered.stages.derivation_execution.startedAt, before.stages.derivation_execution.startedAt);
  assert.equal(validMaintenanceStageRecoveries(recovered), true); assert.equal(validUnacceptedStageRecoveries(recovered), true);
  assert.equal(validDataDerivationAssessmentAdoptionSession(recovered), true);
  assert.equal(stageCallLimit(recovered, "scientific_repair", "derivation_execution"), 4);
  assert.equal(stageCallLimit(recovered, "format_repair", "derivation_execution"), 3);
  assert.equal(remainingStageRequests(recovered, "derivation_execution"), 2);
  const oldView = maintenanceStageRecoveryOriginalInput(recovered, recovered.maintenanceStageRecoveries![1]);
  assert(oldView); assert.deepEqual(oldView.maintenanceStageRecoveries, first.maintenanceStageRecoveries);
  assert.equal(oldView.artifacts.length, before.artifacts.length - 1);
  assert.equal(validMaintenanceStageRecoveries(oldView), true);
  assert.deepEqual(await f.controller.recoverMaintenanceStage(before.id, input), recovered);
  assert.deepEqual(await f.controller.recoverMaintenanceStage(before.id, firstInput), recovered, "old exact replay stays idempotent after the second grant");
  await assert.rejects(f.controller.recoverMaintenanceStage(before.id, { ...input, expectedRevision: recovered.revision }), /one maintenance grant/);
  await assert.rejects(f.controller.recoverMaintenanceStage(before.id, { ...input, policyId: "third-maintenance-policy" }));
  for (const mutate of [
    (s: V4Session) => { s.maintenanceStageRecoveries![1].callsAtAdmission.scientific_repair--; },
    (s: V4Session) => { s.maintenanceStageRecoveries![1].policyId = MAINTENANCE_STAGE_RECOVERY_POLICY_ID; },
    (s: V4Session) => { s.maintenanceStageRecoveries!.reverse(); },
    (s: V4Session) => { s.maintenanceStageRecoveries!.shift(); },
    (s: V4Session) => { s.maintenanceStageRecoveries![0].previousSessionSha256 = "0".repeat(64); },
  ]) {
    const invalid = structuredClone(recovered); invalid.revision++; mutate(invalid);
    await assert.rejects(f.store.commit(invalid.id, recovered.revision, invalid));
  }
  const waiting = await f.prepare();
  assert.equal(waiting.attempts.at(-1)!.kind, "scientific_repair");
  assert.equal(maintenanceStageRecoverySourceMatches(waiting, waiting.attempts.at(-1)!, before.attempts.at(-1)!), true);
  await f.submit(waiting, true);
  const correction = await f.prepare(); assert.equal(correction.attempts.at(-1)!.kind, "format_repair");
  assert.equal(f.requests.at(-1)!.responseCorrection?.sourceAttemptId, waiting.attempts.at(-1)!.id);
  current = await f.submit(correction, false, true);
  assert.equal(current.stages.derivation_execution.status, "accepted", current.attempts.at(-1)?.error ?? "");
  assert.equal(current.stages.derivation_execution.requests, 8);
  assert.equal(current.stages.derivation_execution.calls.scientific_repair, 4); assert.equal(current.stages.derivation_execution.calls.format_repair, 3);
  assert.equal(remainingStageRequests(current, "derivation_execution"), 0);
  current = await f.submit(await f.prepare()); assert.equal(current.stageId, "calculation_need_check");
  current = await f.submit(await f.prepare()); assert.equal(current.stageId, "programming_plan");
  assert.equal(current.stageStopBoundary?.paused, true); assert.equal(current.stages.programming_plan.requests, 0); assert.equal(current.activeAttemptId, null);
  assert.deepEqual(current.attempts.slice(0, before.attempts.length), before.attempts);
  assert.deepEqual(current.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.equal(validMaintenanceStageRecoveries(current), true); assert.equal(validUnacceptedStageRecoveries(current), true);
  assert.equal(validDataDerivationAssessmentAdoptionSession(current), true);
  const restartStore = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  const restarted = new V4Controller({ store: restartStore, provider: f.provider, stageProtocols: [f.protocol] });
  try {
    assert.deepEqual(await restarted.read(current.id), current);
    assert.deepEqual(await restarted.recoverMaintenanceStage(current.id, firstInput), current);
    assert.deepEqual(await restarted.recoverMaintenanceStage(current.id, input), current);
  } finally { restarted.dispose(); }
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"}: third source-use maintenance exhausts 8 before its two reserved slots and stops at CNC`, async t => {
  const f = await fixture(t, compact); let current = f.current;
  const inputs: ReturnType<typeof inputFor>[] = [];
  for (const policyId of [MAINTENANCE_STAGE_RECOVERY_POLICY_ID, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID]) {
    const input = { ...inputFor(current), policyId }; inputs.push(input);
    await f.controller.recoverMaintenanceStage(current.id, input);
    await f.submit(await f.prepare(), true); current = await f.submit(await f.prepare(), true);
    if (current.stageId === "derivation_execution") current = await f.prepare();
    assert.equal(current.stageId, "derivation_review");
    f.setClock(f.clock() + 1);
    current = await f.controller.command(current.id, { action: "pause", requestId: `pause-before-third-${inputs.length}` });
    const boundary = structuredClone(current); boundary.revision++; boundary.stageId = "programming_plan";
    for (const stage of ["derivation_review", "calculation_need_check"]) {
      boundary.stages[stage].status = "not_executed"; boundary.stages[stage].reason = "Unaccepted derivation prerequisite; local zero-work skip only.";
    }
    boundary.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true };
    await f.store.commit(boundary.id, current.revision, boundary); current = boundary; f.setClock(f.clock() + 1);
  }
  const before = structuredClone(current), input = { ...inputFor(before), policyId: SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID };
  assert.equal(before.stages.derivation_execution.requests, 8);
  assert.equal(remainingStageRequests(before, "derivation_execution", "scientific_repair"), 0);
  assert.equal(maintenanceStageRecoveryBlocker(before, f.clock(), input.policyId), null);
  const mutations: Array<(s: V4Session) => void> = [
    s => { s.stages.derivation_execution.requests = 7; }, s => { s.stages.derivation_execution.requests = 9; },
    s => { s.stages.derivation_execution.calls.scientific_repair--; }, s => { s.stages.derivation_execution.calls.format_repair--; },
    s => { s.maintenanceStageRecoveries!.pop(); }, s => { s.totalRequests = 98; }, s => { s.deadlineAt = f.clock(); },
    s => { s.stages.derivation_review.requests = 1; },
  ];
  for (const mutate of mutations) { const invalid = structuredClone(before); mutate(invalid);
    assert.notEqual(maintenanceStageRecoveryBlocker(invalid, f.clock(), input.policyId), null); }
  const recovered = await f.controller.recoverMaintenanceStage(before.id, input);
  assert.equal(validMaintenanceStageRecoveryTransition(before, recovered), true);
  assert.deepEqual(recovered.maintenanceStageRecoveries!.slice(0, 2), before.maintenanceStageRecoveries);
  assert.deepEqual(recovered.maintenanceStageRecoveries![2].sharedStageRequestAllowance, { additional: 2, requestsAtAdmission: 8, ceilingBefore: 8 });
  assert.deepEqual(recovered.maintenanceStageRecoveries![2].callsAtAdmission, { scientific_repair: 4, format_repair: 3 });
  assert.deepEqual(recovered.attempts, before.attempts); assert.deepEqual(recovered.artifacts, before.artifacts);
  assert.deepEqual(recovered.forwardCompletion, before.forwardCompletion); assert.deepEqual(recovered.limits, before.limits);
  assert.deepEqual(recovered.dataDerivationAssessmentAdoption, before.dataDerivationAssessmentAdoption);
  assert.deepEqual(recovered.unacceptedStageRecoveries, before.unacceptedStageRecoveries);
  assert.equal(recovered.totalRequests, before.totalRequests); assert.equal(recovered.deadlineAt, before.deadlineAt);
  assert.equal(recovered.stages.derivation_execution.startedAt, before.stages.derivation_execution.startedAt);
  assert.equal(stageCallLimit(recovered, "scientific_repair", "derivation_execution"), 5);
  assert.equal(stageCallLimit(recovered, "format_repair", "derivation_execution"), 4);
  assert.equal(stageRequestLimit(recovered, "derivation_execution", "scientific_repair"), 10);
  for (const kind of ["author", "artifact_access", "transport_retry", "continuation"] as const)
    assert.equal(remainingStageRequests(recovered, "derivation_execution", kind), 0);
  const oldView = maintenanceStageRecoveryOriginalInput(recovered, recovered.maintenanceStageRecoveries![2]);
  assert(oldView); assert.deepEqual(oldView.maintenanceStageRecoveries, before.maintenanceStageRecoveries);
  for (const oldInput of [...inputs, input]) assert.deepEqual(await f.controller.recoverMaintenanceStage(before.id, oldInput), recovered);
  await assert.rejects(f.controller.recoverMaintenanceStage(before.id, { ...input, expectedRevision: recovered.revision }), /one maintenance grant/);
  await assert.rejects(f.controller.recoverMaintenanceStage(before.id, { ...input, policyId: "unapproved-fourth-maintenance" }));
  for (const mutate of [
    (s: V4Session) => { s.maintenanceStageRecoveries![2].sharedStageRequestAllowance!.additional = 3 as 2; },
    (s: V4Session) => { s.maintenanceStageRecoveries![2].sharedStageRequestAllowance!.requestsAtAdmission = 7; },
    (s: V4Session) => { delete s.maintenanceStageRecoveries![2].sharedStageRequestAllowance; },
    (s: V4Session) => { s.maintenanceStageRecoveries![0].sharedStageRequestAllowance = { additional: 2, requestsAtAdmission: 8, ceilingBefore: 8 }; },
  ]) { const invalid = structuredClone(recovered); invalid.revision++; mutate(invalid); await assert.rejects(f.store.commit(before.id, recovered.revision, invalid)); }
  const waiting = await f.prepare(); assert.equal(waiting.attempts.at(-1)!.kind, "scientific_repair");
  assert.equal(f.requests.at(-1)!.remainingReadingBudget!.requests, 0, "The two extra correction slots never become reading/tool capacity");
  assert.equal(maintenanceStageRecoverySourceMatches(waiting, waiting.attempts.at(-1)!, before.attempts.at(-1)!), true);
  await f.submit(waiting, true);
  const correction = await f.prepare(); assert.equal(correction.attempts.at(-1)!.kind, "format_repair");
  assert.equal(f.requests.at(-1)!.responseCorrection?.sourceAttemptId, waiting.attempts.at(-1)!.id);
  current = await f.submit(correction, false, true);
  assert.equal(current.stages.derivation_execution.status, "accepted", current.attempts.at(-1)?.error ?? "");
  assert.equal(current.stages.derivation_execution.requests, 10);
  assert.equal(current.stages.derivation_execution.calls.scientific_repair, 5); assert.equal(current.stages.derivation_execution.calls.format_repair, 4);
  assert.equal(remainingStageRequests(current, "derivation_execution", "scientific_repair"), 0);
  current = await f.submit(await f.prepare()); assert.equal(current.stageId, "calculation_need_check");
  current = await f.submit(await f.prepare()); assert.equal(current.stageId, "programming_plan");
  assert.equal(current.stageStopBoundary?.paused, true); assert.equal(current.stages.programming_plan.requests, 0); assert.equal(current.activeAttemptId, null);
  assert.deepEqual(current.attempts.slice(0, before.attempts.length), before.attempts);
  assert.deepEqual(current.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.equal(validMaintenanceStageRecoveries(current), true); assert.equal(validUnacceptedStageRecoveries(current), true);
  assert.equal(validDataDerivationAssessmentAdoptionSession(current), true);
  const restartStore = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  const restarted = new V4Controller({ store: restartStore, provider: f.provider, stageProtocols: [f.protocol] });
  try { assert.deepEqual(await restarted.read(current.id), current);
    for (const oldInput of [...inputs, input]) assert.deepEqual(await restarted.recoverMaintenanceStage(current.id, oldInput), current);
  } finally { restarted.dispose(); }
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"}: fourth scientific-routing grant preserves three exhausted grants and adds only one scientific request through CNC`, async t => {
  const f = await fixture(t, compact); let current = f.current;
  const inputs: ReturnType<typeof inputFor>[] = [];
  for (const policyId of [MAINTENANCE_STAGE_RECOVERY_POLICY_ID, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID, SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID]) {
    const input = { ...inputFor(current), policyId }; inputs.push(input);
    await f.controller.recoverMaintenanceStage(current.id, input);
    await f.submit(await f.prepare(), true); current = await f.submit(await f.prepare(), true);
    if (current.stageId === "derivation_execution") current = await f.prepare();
    assert.equal(current.stageId, "derivation_review"); f.setClock(f.clock() + 1);
    current = await f.controller.command(current.id, { action: "pause", requestId: `pause-before-fourth-${inputs.length}` });
    const boundary = structuredClone(current); boundary.revision++; boundary.stageId = "programming_plan";
    for (const stage of ["derivation_review", "calculation_need_check"]) {
      boundary.stages[stage].status = "not_executed"; boundary.stages[stage].reason = "Unaccepted prerequisite; local zero-work skip only.";
    }
    boundary.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true };
    await f.store.commit(boundary.id, current.revision, boundary); current = boundary; f.setClock(f.clock() + 1);
  }
  const before = structuredClone(current), input = { ...inputFor(before), policyId: SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID };
  assert.equal(before.stages.derivation_execution.requests, 10);
  assert.equal(before.stages.derivation_execution.calls.scientific_repair, 5); assert.equal(before.stages.derivation_execution.calls.format_repair, 4);
  assert.equal(maintenanceStageRecoveryBlocker(before, f.clock(), input.policyId), null);
  const oneTaskSlot = structuredClone(before); oneTaskSlot.totalRequests = 98;
  assert.equal(maintenanceStageRecoveryBlocker(oneTaskSlot, f.clock(), input.policyId), null, "Only one non-final task request is required; no hidden extra format reservation");
  for (const mutate of [
    (s: V4Session) => { s.stages.derivation_execution.requests = 9; },
    (s: V4Session) => { s.stages.derivation_execution.calls.scientific_repair--; },
    (s: V4Session) => { s.stages.derivation_execution.calls.format_repair--; },
    (s: V4Session) => { s.maintenanceStageRecoveries!.pop(); },
    (s: V4Session) => { s.totalRequests = 99; }, (s: V4Session) => { s.deadlineAt = f.clock(); },
    (s: V4Session) => { s.stages.derivation_review.requests = 1; },
  ]) { const invalid = structuredClone(before); mutate(invalid); assert.notEqual(maintenanceStageRecoveryBlocker(invalid, f.clock(), input.policyId), null); }
  const recovered = await f.controller.recoverMaintenanceStage(before.id, input), receipt = recovered.maintenanceStageRecoveries!.at(-1)!;
  assert.equal(validMaintenanceStageRecoveryTransition(before, recovered), true);
  assert.deepEqual(recovered.maintenanceStageRecoveries!.slice(0, 3), before.maintenanceStageRecoveries);
  assert.deepEqual(receipt.additionalCalls, { scientific_repair: 1, format_repair: 0 });
  assert.deepEqual(receipt.callsAtAdmission, { scientific_repair: 5, format_repair: 4 });
  assert.deepEqual(receipt.sharedStageRequestAllowance, { additional: 1, requestsAtAdmission: 10, ceilingBefore: 10 });
  assert.match(recovered.repairIssues.at(-1)!, /one additional scientific correction and no additional format correction/);
  assert.doesNotMatch(recovered.repairIssues.at(-1)!, /Return the full native answer/);
  assert.deepEqual(recovered.attempts, before.attempts); assert.deepEqual(recovered.artifacts, before.artifacts);
  assert.deepEqual(recovered.forwardCompletion, before.forwardCompletion); assert.deepEqual(recovered.limits, before.limits);
  assert.deepEqual(recovered.dataDerivationAssessmentAdoption, before.dataDerivationAssessmentAdoption);
  assert.deepEqual(recovered.unacceptedStageRecoveries, before.unacceptedStageRecoveries);
  assert.equal(recovered.totalRequests, before.totalRequests); assert.equal(recovered.deadlineAt, before.deadlineAt);
  assert.equal(stageRequestLimit(recovered, "derivation_execution", "scientific_repair"), 11);
  assert.equal(stageRequestLimit(recovered, "derivation_execution", "format_repair"), 10);
  assert.equal(stageCallLimit(recovered, "scientific_repair", "derivation_execution"), 6);
  assert.equal(stageCallLimit(recovered, "format_repair", "derivation_execution"), 4);
  for (const kind of ["author", "format_repair", "artifact_access", "transport_retry", "continuation"] as const)
    assert.equal(remainingStageRequests(recovered, "derivation_execution", kind), 0);
  const oldView = maintenanceStageRecoveryOriginalInput(recovered, receipt); assert(oldView);
  assert.deepEqual(oldView.maintenanceStageRecoveries, before.maintenanceStageRecoveries);
  for (const oldInput of [...inputs, input]) assert.deepEqual(await f.controller.recoverMaintenanceStage(before.id, oldInput), recovered);
  await assert.rejects(f.controller.recoverMaintenanceStage(before.id, { ...input, expectedRevision: recovered.revision }), /one maintenance grant/);
  await assert.rejects(f.controller.recoverMaintenanceStage(before.id, { ...input, policyId: "unapproved-fifth-maintenance" }));
  for (const mutate of [
    (s: V4Session) => { s.maintenanceStageRecoveries![3].additionalCalls.format_repair = 1; },
    (s: V4Session) => { s.maintenanceStageRecoveries![3].sharedStageRequestAllowance!.additional = 2; },
    (s: V4Session) => { s.maintenanceStageRecoveries![3].sharedStageRequestAllowance!.ceilingBefore = 8; },
    (s: V4Session) => { s.maintenanceStageRecoveries![0].additionalCalls.format_repair = 0; },
    (s: V4Session) => { s.maintenanceStageRecoveries![2].sharedStageRequestAllowance!.additional = 1; },
  ]) { const invalid = structuredClone(recovered); invalid.revision++; mutate(invalid); await assert.rejects(f.store.commit(before.id, recovered.revision, invalid)); }
  const waiting = await f.prepare(), attempt = waiting.attempts.at(-1)!;
  assert.equal(attempt.kind, "scientific_repair"); assert.equal(waiting.stages.derivation_execution.requests, 11);
  assert.equal(f.requests.at(-1)!.remainingReadingBudget!.requests, 0);
  assert.equal(maintenanceStageRecoverySourceMatches(waiting, attempt, before.attempts.at(-1)!), true);
  current = await f.submit(waiting);
  assert.equal(current.stages.derivation_execution.status, "accepted", current.attempts.at(-1)?.error ?? "");
  assert.equal(current.stages.derivation_execution.calls.scientific_repair, 6); assert.equal(current.stages.derivation_execution.calls.format_repair, 4);
  assert.equal(current.stages.derivation_execution.requests, 11);
  assert.equal(remainingStageRequests(current, "derivation_execution", "scientific_repair"), 0);
  current = await f.submit(await f.prepare()); assert.equal(current.stageId, "calculation_need_check");
  current = await f.submit(await f.prepare()); assert.equal(current.stageId, "programming_plan");
  assert.equal(current.stageStopBoundary?.paused, true); assert.equal(current.stages.programming_plan.requests, 0); assert.equal(current.activeAttemptId, null);
  assert.deepEqual(current.attempts.slice(0, before.attempts.length), before.attempts);
  assert.deepEqual(current.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.equal(validMaintenanceStageRecoveries(current), true); assert.equal(validUnacceptedStageRecoveries(current), true);
  assert.equal(validDataDerivationAssessmentAdoptionSession(current), true);
  const restartStore = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  const restarted = new V4Controller({ store: restartStore, provider: f.provider, stageProtocols: [f.protocol] });
  try { assert.deepEqual(await restarted.read(current.id), current);
    for (const oldInput of [...inputs, input]) assert.deepEqual(await restarted.recoverMaintenanceStage(current.id, oldInput), current);
  } finally { restarted.dispose(); }
});

test("wrong CAS, policy, stop, source, snapshot and extra fields cannot grant or prepare a request", async t => {
  const f = await fixture(t), input = inputFor(f.current);
  for (const change of [{ expectedRevision: 0 }, { policyId: "unknown" }, { stageId: "derivation_review" }, { attemptId: "not-latest" },
    { stopAfterStageId: "final_report" }, { previousSessionSha256: "0".repeat(64) }, { auto: true }, { additionalCalls: 100 }]) {
    await assert.rejects(f.controller.recoverMaintenanceStage(f.current.id, { ...input, ...change }));
    assert.deepEqual(await f.controller.read(f.current.id), f.current);
  }
  const recovered = await f.controller.recoverMaintenanceStage(f.current.id, input);
  await assert.rejects(f.controller.recoverMaintenanceStage(recovered.id, { ...input, expectedRevision: recovered.revision }), /one maintenance grant/);
});

test("maintenance refuses reviews, scientific closes, completed/downstream work, disabled/unused budgets and expired clocks", async t => {
  const f = await fixture(t), before = f.current;
  const mutations: Array<(s: V4Session) => void> = [
    s => { s.forwardOperatorPaused = false; }, s => { s.status = "ready"; }, s => { s.activeAttemptId = s.attempts.at(-1)!.id; },
    s => { s.forwardCompletion!.outcome = "evidence_insufficient"; }, s => { s.forwardCompletion!.issues.at(-1)!.decisionAttemptId = s.attempts.at(-1)!.id; },
    s => { s.forwardCompletion!.issues.at(-1)!.stageId = "derivation_review"; },
    s => { s.stages.derivation_execution.acceptedArtifactIds = ["not-accepted"]; },
    s => { s.stages.derivation_review.requests = 1; }, s => { s.stages.derivation_review.startedAt = f.clock(); },
    s => { s.stages.derivation_review.calls = {} as V4Session["stages"][string]["calls"]; },
    s => { s.stages.calculation_need_check.status = "accepted"; },
    s => { s.attempts.push({ ...s.attempts.at(-1)!, id: "downstream-rejected", stageId: "derivation_review" }); },
    s => { s.artifacts.push(researchFixtureArtifact("local-only", { x: 1 }, "derivation_review")); },
    s => { s.limits.scientificRepairs = 0; }, s => { s.limits.formatRepairs = 0; }, s => { s.stages.derivation_execution.calls.scientific_repair--; },
    s => { s.stages.derivation_execution.requests = s.limits.stageRequests - 1; }, s => { s.totalRequests = s.limits.taskRequests - 1; },
    s => { s.deadlineAt = f.clock(); }, s => { s.stages.derivation_execution.startedAt = f.clock() - s.limits.stageMs; },
    s => { s.attempts.at(-1)!.response += "corruption"; }, s => { s.attempts.at(-1)!.preparedInput!.prompt += "corruption"; },
    s => { s.attempts.at(-1)!.modelId = "different-model"; }, s => { s.attempts.at(-1)!.preparedInput!.maxOutputTokens--; },
    s => { s.attempts.at(-1)!.preparedInput!.protocolSha256 = "0".repeat(64); },
    s => { s.artifacts.at(-1)!.content.scientificAcceptance = true; },
  ];
  for (const mutate of mutations) { const changed = structuredClone(before); mutate(changed); assert.notEqual(maintenanceStageRecoveryBlocker(changed, f.clock()), null); }
  assert.deepEqual(await f.controller.read(before.id), before);
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"}: exact grant rejects concurrent payload/counter edits and later receipt/history corruption`, async t => {
  const f = await fixture(t, compact), next = buildMaintenanceStageRecovery(f.current, f.clock());
  assert.equal(validMaintenanceStageRecoveryTransition(f.current, next), true);
  const changes: Array<(s: V4Session) => void> = [
    s => { s.limits.scientificRepairs++; }, s => { s.totalRequests--; }, s => { s.deadlineAt++; },
    s => { s.attempts.at(-1)!.response += "rewritten"; }, s => { s.artifacts[0].content.changed = true; },
    s => { s.attempts.at(-1)!.modelId = "different-model"; },
    s => { s.forwardCompletion!.issues.pop(); }, s => { s.unacceptedStageRecoveries![0].previousSessionSha256 = "0".repeat(64); },
    s => { s.stages.derivation_execution.calls.format_repair = 0; },
    s => { s.maintenanceStageRecoveries![0].additionalCalls.scientific_repair = 2 as 1; },
  ];
  for (const mutate of changes) { const changed = structuredClone(next); mutate(changed);
    await assert.rejects(f.store.commit(f.current.id, f.current.revision, changed)); assert.deepEqual(await f.controller.read(f.current.id), f.current); }
  const saved = await f.controller.recoverMaintenanceStage(f.current.id, inputFor(f.current));
  for (const mutate of changes) { const changed = structuredClone(saved); changed.revision++; mutate(changed);
    if (changed.deadlineAt !== saved.deadlineAt || changed.limits.scientificRepairs !== saved.limits.scientificRepairs || changed.totalRequests !== saved.totalRequests) continue;
    await assert.rejects(f.store.commit(saved.id, saved.revision, changed)); }
  assert.deepEqual(await f.controller.read(saved.id), saved);
});
