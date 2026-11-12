import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test, { type TestContext } from "node:test";
import type { Request, Response, NextFunction } from "express";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { createV4Router } from "../src/v4/routes.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import { UNACCEPTED_STAGE_RECOVERY_POLICY_ID, buildUnacceptedStageRecovery, canUseRemainingScientificCorrection,
  unacceptedStageRecoveryBlocker, unacceptedStageRecoverySnapshotSha256, validUnacceptedStageRecoveries,
  REMAINING_SCIENTIFIC_CORRECTION_NOTICE, nativeScientificCorrectionExhaustionReason } from "../src/v4/unacceptedStageRecovery.js";
import type { V4Session, V4Store, V4ProviderRequest } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import { researchFixtureInitialArtifacts, researchFixtureRequest, researchFixtureArtifact, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";

const config = { modelId: "offline-recovery-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const inputFor = (state: V4Session) => ({ expectedRevision: state.revision, policyId: UNACCEPTED_STAGE_RECOVERY_POLICY_ID,
  stageId: state.forwardCompletion!.issues.at(-1)!.stageId, attemptId: state.attempts.at(-1)!.id,
  previousSessionSha256: unacceptedStageRecoverySnapshotSha256(state) });

async function fixture(t: TestContext, compact = false, marker = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-unaccepted-recovery-"));
  const raw = new V4SessionStore(path.join(root, "sessions")), blobs = new V4BlobStore({ rootPath: path.join(root, "blobs") });
  const store: V4Store = compact ? new CompactSessionStore({ store: raw, blobs }) : raw;
  // This historical recovery journal predates Data stage holds; pin absence before its first write.
  const create = store.create.bind(store);
  store.create = async session => { const historical = structuredClone(session); delete historical.dataSupplyPolicy; await create(historical); };
  let at = 1_800_000_000_000, sends = 0, marked = marker;
  const requests: V4ProviderRequest[] = [];
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request) {
    requests.push(request); const prepared = manualResearchProtocol.prepare(request);
    // An unmarked frozen request models the prior release's identical scientific schema.
    if (!marked) delete prepared.responseTemplate.formatExhaustionRecovery;
    return prepared;
  } };
  const provider = { mode: "simulation" as const, async complete() { sends++; throw new Error("No real provider in recovery fixtures."); } };
  const controller = new V4Controller({ store, provider, stageProtocols: [protocol], now: () => at });
  t.after(async () => { controller.dispose(); assert.equal(sends, 0); assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^ap-v4-unaccepted-recovery-/); await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const created = await controller.create({ seed: { synthetic: true, text: "Synthetic exact q=2r." }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: config, dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } });
  delete created.dataSupplyPolicy;
  const start = structuredClone(created); start.revision++; start.stageId = "data_need_check";
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    for (const item of result.artifacts) artifacts.push(researchFixtureArtifact(item.kind, item.content, stageId));
  }
  start.artifacts = artifacts;
  for (const [stageId, state] of Object.entries(start.stages)) { if (stageId === start.stageId) break;
    state.status = "accepted"; state.acceptedArtifactIds = artifacts.filter(item => item.stageId === stageId).map(item => item.id); }
  await store.commit(start.id, created.revision, start); at++;
  let serial = 0;
  const prepare = async () => { at++; return controller.command(start.id, { action: "continue", requestId: `prepare-${serial++}` }); };
  const submit = async (state: V4Session, bad = true) => {
    const attempt = state.attempts.find(item => item.id === state.activeAttemptId)!; assert(attempt);
    const request = requests.at(-1)!;
    const result = providedResearchTestResult({ ...request, preparedInput: attempt.preparedInput });
    const response = JSON.stringify({ action: "advance", read: "all", reason: "Synthetic full scientific answer.",
      ...result.artifacts[0].content, ...(bad ? { status: "invalid-enum-for-test" } : {}) });
    at++; return controller.submitManual(start.id, { requestId: `submit-${serial++}`, attemptId: attempt.id,
      inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response });
  };
  let current = await submit(await prepare()); assert.equal(current.stageId, "data_need_check");
  current = await submit(await prepare());
  at++; current = await controller.command(current.id, { action: "pause", requestId: "explicit-pause" });
  return { controller, store, raw, blobs, provider, current, requests, prepare, submit,
    clock: () => at, setClock: (value: number) => { at = value; }, setMarker: () => { marked = true; } };
}

function exactRecovery(before: V4Session, after: V4Session) {
  assert.equal(after.revision, before.revision + 1); assert.equal(after.stageId, "data_need_check");
  assert.equal(after.status, "paused"); assert.equal(after.forwardOperatorPaused, true); assert.equal(after.activeAttemptId, null);
  assert.equal(after.nextCallKind, "scientific_repair"); assert.equal(after.stages.data_need_check.status, "active");
  assert.deepEqual(after.attempts, before.attempts); assert.deepEqual(after.artifacts, before.artifacts); assert.deepEqual(after.forwardCompletion, before.forwardCompletion);
  assert.equal(after.totalRequests, before.totalRequests); assert.equal(after.deadlineAt, before.deadlineAt); assert.equal(after.lastObservedAt, before.lastObservedAt);
  assert.deepEqual(after.limits, before.limits); assert.deepEqual(after.stages.data_need_check.calls, before.stages.data_need_check.calls);
}

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"}: explicit recovery preserves failure, then a new counted scientific reply actually accepts and survives restart`, async t => {
  const f = await fixture(t, compact); assert.equal(f.current.stageId, "data_contract"); assert.equal(f.current.stages.data_need_check.status, "failed");
  const input = inputFor(f.current), recovered = await f.controller.recoverUnacceptedStage(f.current.id, input); exactRecovery(f.current, recovered);
  assert.notEqual(fingerprintForSession(recovered), fingerprintForSession(f.current));
  assert.deepEqual(await f.controller.recoverUnacceptedStage(f.current.id, input), recovered);
  const waiting = await f.prepare(), attempt = waiting.attempts.at(-1)!;
  assert.equal(attempt.kind, "scientific_repair"); assert.equal(attempt.status, "waiting_manual");
  assert.equal(attempt.preparedInput!.responseTemplate.templateKind, "data_derivation_assessment_slots_v1");
  assert.equal(f.requests.at(-1)!.responseCorrection, undefined, "a fresh scientific answer is not a format patch");
  assert.equal(f.requests.at(-1)!.stageContinuation, undefined, "recovery borrows no old capacity or proven-fit exception");
  assert.equal(f.requests.at(-1)!.rejectedResponseDiagnostic?.response, f.current.attempts.at(-1)!.response);
  assert.equal(waiting.totalRequests, f.current.totalRequests + 1); assert.equal(waiting.stages.data_need_check.calls.scientific_repair, 1);
  const accepted = await f.submit(waiting, false);
  assert.equal(accepted.stages.data_need_check.status, "accepted", JSON.stringify(accepted.attempts.at(-1)));
  assert.equal(accepted.stageId, "data_contract"); assert.deepEqual(accepted.attempts.slice(0, 2), f.current.attempts);
  assert.deepEqual(accepted.forwardCompletion, f.current.forwardCompletion); assert.equal(validUnacceptedStageRecoveries(accepted), true);
  const downstream = await f.submit(await f.prepare(), false); assert.equal(downstream.stages.data_contract.status, "accepted");
  const restartStore = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  const restart = new V4Controller({ store: restartStore, provider: f.provider, stageProtocols: [manualResearchProtocol] });
  try { assert.deepEqual(await restart.read(downstream.id), downstream); } finally { restart.dispose(); }
});

test("wrong CAS, policy, stage, attempt or snapshot never changes a checkpoint; replay cannot open another pool", async t => {
  const f = await fixture(t), input = inputFor(f.current);
  for (const change of [{ expectedRevision: 0 }, { policyId: "unknown" }, { stageId: "source_formula_ledger" }, { attemptId: "old" },
    { previousSessionSha256: "0".repeat(64) }, { resume: true }]) {
    await assert.rejects(f.controller.recoverUnacceptedStage(f.current.id, { ...input, ...change }));
    assert.deepEqual(await f.controller.read(f.current.id), f.current);
  }
  const recovered = await f.controller.recoverUnacceptedStage(f.current.id, input);
  await assert.rejects(f.controller.recoverUnacceptedStage(recovered.id, { ...input, expectedRevision: recovered.revision }), /different recovery checkpoint/);
  assert.deepEqual(await f.controller.read(f.current.id), recovered);
});

test("accepted science, scientific closes, downstream rejected/local activity, no allowance and expired clocks reject recovery", async t => {
  const f = await fixture(t);
  const changes: Array<(s: V4Session) => void> = [
    s => { s.stages.data_need_check.acceptedArtifactIds = ["accepted"]; }, s => { s.stages.data_need_check.status = "accepted"; },
    s => { s.forwardCompletion!.outcome = "evidence_insufficient"; }, s => { s.forwardCompletion!.issues[0].decisionAttemptId = s.attempts[0].id; },
    s => { s.stages.data_contract.requests = 1; }, s => { s.stages.data_contract.startedAt = f.clock(); },
    s => { s.attempts.push({ ...s.attempts.at(-1)!, id: "downstream-rejected", stageId: "data_contract", status: "rejected" }); },
    s => { s.artifacts.push({ ...researchFixtureArtifact("local-note", {}, "data_contract"), author: "local_mechanical" }); },
    s => { s.stages.data_need_check.calls.scientific_repair = 1; }, s => { s.limits.scientificRepairs = 0; },
    s => { s.stages.data_need_check.requests = s.limits.stageRequests; }, s => { s.totalRequests = s.limits.taskRequests; },
    s => { s.deadlineAt = f.clock(); }, s => { s.stages.data_need_check.startedAt = f.clock() - s.limits.stageMs; },
    s => { s.attempts.at(-1)!.response += "tamper"; }, s => { s.attempts.at(-1)!.preparedInput!.prompt += "tamper"; },
    s => { s.artifacts[0].content.tamper = true; }, s => { s.artifacts.at(-1)!.sha256 = "a".repeat(64); },
    s => { s.status = "ready"; }, s => { s.activeAttemptId = s.attempts.at(-1)!.id; },
    s => { s.commands.push({ key: "pending", payloadSha256: "a".repeat(64), status: "running", revisionStarted: s.revision }); },
    s => { s.stageId = "data_auto_acquisition"; }, s => { s.terminal = { kind: "technical_stop" } as V4Session["terminal"]; },
  ];
  for (const change of changes) { const state = structuredClone(f.current); change(state); assert(unacceptedStageRecoveryBlocker(state, f.clock())); }
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"}: recovery journal rejects any concurrent science, response, deadline or usage edit and immutable receipt tampering`, async t => {
  const f = await fixture(t, compact), next = buildUnacceptedStageRecovery(f.current, f.clock());
  for (const change of [
    (s: V4Session) => { s.artifacts[0].content.extra = "science"; }, (s: V4Session) => { s.attempts[0].response += "changed"; },
    (s: V4Session) => { s.deadlineAt++; }, (s: V4Session) => { s.totalRequests = 0; },
    (s: V4Session) => { s.forwardCompletion!.issues = []; },
    (s: V4Session) => { s.unacceptedStageRecoveries![0].sourcePreparedInputSha256 = "a".repeat(64); },
    (s: V4Session) => { s.unacceptedStageRecoveries![0].previousSessionSha256 = "a".repeat(64); },
  ]) { const bad = structuredClone(next); change(bad); await assert.rejects(f.store.commit(bad.id, f.current.revision, bad), /recovery/i); }
  await f.store.commit(next.id, f.current.revision, next);
  for (const change of [
    (s: V4Session) => { s.attempts.at(-1)!.preparedInput!.prompt += "changed-after-recovery"; },
    (s: V4Session) => { s.artifacts.at(-1)!.content.reason = "rewritten technical failure"; },
    (s: V4Session) => { s.artifacts[0].content.extra = "rewritten accepted upstream"; },
    (s: V4Session) => { s.artifacts.at(-1)!.stageId = "data_contract"; },
    (s: V4Session) => { s.artifacts.at(-1)!.author = "externally_supplied"; },
  ]) { const bad = structuredClone(next); bad.revision++; change(bad); await assert.rejects(f.store.commit(bad.id, next.revision, bad), /recovery/i); }
  const altered = structuredClone(next); altered.revision++; altered.unacceptedStageRecoveries![0].admittedAt++;
  await assert.rejects(f.store.commit(altered.id, next.revision, altered), /recovery/i);
  const other = structuredClone(next); other.id = "v4-other"; assert.equal(validUnacceptedStageRecoveries(other), false);
  assert.deepEqual(await f.controller.read(next.id), next);
});

test("route admits only the paused recovery record and never dispatches or accepts the rejected raw answer", async t => {
  const f = await fixture(t), router = createV4Router(f.controller);
  const layer = router.stack.find(item => item.route?.path === "/sessions/:id/unaccepted-stage-recovery" && item.route.methods.post); assert(layer);
  const handler = layer.route.stack[0].handle as (request: Request, response: Response, next: NextFunction) => void;
  const recovered = await new Promise<V4Session>((resolve, reject) => handler({ body: inputFor(f.current), params: { id: f.current.id } } as unknown as Request,
    { json(value: V4Session) { resolve(value); } } as Response, reject));
  exactRecovery(f.current, recovered); assert.equal(f.requests.length, 2); assert.equal(recovered.stages.data_need_check.acceptedArtifactIds.length, 0);
});

test("new marked native format exhaustion selects only remaining scientific allowance without a developer recovery or new call", async t => {
  const f = await fixture(t, false, true);
  assert.equal(f.current.stageId, "data_need_check"); assert.equal(f.current.forwardCompletion, undefined);
  assert.equal(f.current.nextCallKind, "scientific_repair"); assert.equal(f.current.stages.data_need_check.calls.scientific_repair, 0);
  assert.equal(f.current.totalRequests, 2); assert.equal(f.current.activeAttemptId, null); assert(f.current.repairIssues.includes(REMAINING_SCIENTIFIC_CORRECTION_NOTICE));
  const waiting = await f.prepare(); assert.equal(waiting.attempts.at(-1)!.kind, "scientific_repair");
  const accepted = await f.submit(waiting, false); assert.equal(accepted.stages.data_need_check.status, "accepted");
  assert.equal(accepted.totalRequests, 3); assert.equal(accepted.stages.data_need_check.calls.scientific_repair, 1);
  assert.equal(accepted.unacceptedStageRecoveries, undefined); assert.equal(accepted.forwardCompletion, undefined);
});

test("pre-acceptance fallback never applies to old requests, wrong marker, exhausted science/shared budgets or incomplete responses", async t => {
  const f = await fixture(t, false, true), base = structuredClone(f.current), attempt = base.attempts.at(-1)!;
  assert.equal(canUseRemainingScientificCorrection(base, attempt, f.clock()), true);
  for (const change of [
    (s: V4Session) => { delete s.attempts.at(-1)!.preparedInput!.responseTemplate.formatExhaustionRecovery; },
    (s: V4Session) => { s.attempts.at(-1)!.preparedInput!.responseTemplate.formatExhaustionRecovery = { policyId: UNACCEPTED_STAGE_RECOVERY_POLICY_ID, rule: "other" }; },
    (s: V4Session) => { s.stages.data_need_check.calls.scientific_repair = 1; },
    (s: V4Session) => { s.totalRequests = s.limits.taskRequests; }, (s: V4Session) => { s.deadlineAt = f.clock(); },
    (s: V4Session) => { s.attempts.at(-1)!.responseSha256 = sha("other"); },
    (s: V4Session) => { s.attempts.at(-1)!.preparedInput!.responseTemplate.formatExhaustionRecovery = UNACCEPTED_STAGE_RECOVERY_POLICY_ID; },
  ]) { const state = structuredClone(base); change(state); assert.equal(canUseRemainingScientificCorrection(state, state.attempts.at(-1)!, f.clock()), false); }
  assert.equal(WORKFLOW_DEFINITION.unacceptedStageRecoveryPolicy.preAcceptanceRule, "new_native_data_derivation_request_format_exhaustion_uses_remaining_scientific_repair");
});

test("failure of the remaining scientific attempt still degrades normally without restoring a spent pool", async t => {
  const f = await fixture(t, false, true), final = await f.submit(await f.prepare(), true);
  assert.equal(final.stageId, "data_contract"); assert.equal(final.stages.data_need_check.status, "failed");
  assert.equal(final.stages.data_need_check.calls.scientific_repair, 1); assert.equal(final.totalRequests, 3);
  const latest = final.attempts.at(-1)!, reason = `Format and scientific correction allowances exhausted (format_repair 1/1; scientific_repair 1/1). Latest rejected response: ${latest.error}`;
  assert.equal(final.stages.data_need_check.reason, reason);
  assert.equal(final.forwardCompletion!.issues.at(-1)!.reason, reason);
  assert.equal(final.artifacts.at(-1)!.content.reason, reason);
  assert.equal(latest.status, "rejected"); assert.equal(latest.responseSha256, sha(latest.response!));
  assert.deepEqual(final.attempts.slice(0, 2), f.current.attempts);
  assert.deepEqual(final.artifacts.slice(0, -1), f.current.artifacts);
  assert.equal(final.deadlineAt, f.current.deadlineAt); assert.deepEqual(final.limits, f.current.limits);
  const paused = await f.controller.command(final.id, { action: "pause", requestId: "pause-after-all-exhausted" });
  assert.match(unacceptedStageRecoveryBlocker(paused, f.clock())!, /unconsumed scientific_repair/);
});

test("correction exhaustion diagnostic uses the complex-stage limit, retains the latest error and cannot change state", async t => {
  const f = await fixture(t, false, true), state = structuredClone(f.current);
  // A diagnostic-only projection: no scientific answer is decoded or accepted here.
  state.stageId = "derivation_execution"; state.nextCallKind = "format_repair";
  const stage = state.stages.derivation_execution;
  stage.status = "active"; stage.requests = 4; stage.calls.author = 1; stage.calls.format_repair = 1; stage.calls.scientific_repair = 2;
  const attempt = state.attempts.at(-1)!;
  attempt.stageId = "derivation_execution"; attempt.kind = "scientific_repair";
  attempt.error = "Source downstreamUses references an unknown plan step.";
  const before = structuredClone(state);
  assert.equal(nativeScientificCorrectionExhaustionReason(state),
    "Format and scientific correction allowances exhausted (format_repair 1/1; scientific_repair 2/2). Latest rejected response: Source downstreamUses references an unknown plan step.");
  assert.deepEqual(state, before);
  for (const change of [
    (s: V4Session) => { delete s.attempts.at(-1)!.preparedInput!.responseTemplate.formatExhaustionRecovery; },
    (s: V4Session) => { s.attempts.at(-1)!.preparedInput!.responseTemplate.formatExhaustionRecovery = { policyId: "unknown", rule: "unknown" }; },
    (s: V4Session) => { s.attempts.at(-1)!.preparedInput!.responseTemplate.dataDerivationAssessmentPolicy = {}; },
    (s: V4Session) => { s.attempts.at(-1)!.kind = "format_repair"; },
    (s: V4Session) => { s.attempts.at(-1)!.stageId = "derivation_review"; },
    (s: V4Session) => { s.attempts.at(-1)!.status = "accepted"; },
    (s: V4Session) => { s.stages.derivation_execution.calls.scientific_repair = 1; },
    (s: V4Session) => { s.stages.derivation_execution.calls.format_repair = 0; },
    (s: V4Session) => { s.nextCallKind = "transport_retry"; },
    (s: V4Session) => { s.stages.derivation_execution.status = "failed"; },
  ]) { const other = structuredClone(state); change(other); const saved = structuredClone(other);
    assert.equal(nativeScientificCorrectionExhaustionReason(other), null); assert.deepEqual(other, saved); }
});

test("old frozen requests retain their saved format-only exhaustion reason on passive reads", async t => {
  const f = await fixture(t), before = structuredClone(f.current);
  assert.equal(before.stages.data_need_check.reason, "format_repair budget exhausted.");
  assert.equal(before.stages.data_need_check.calls.scientific_repair, 0);
  f.setMarker();
  assert.deepEqual(await f.controller.read(before.id), before);
  assert.equal(nativeScientificCorrectionExhaustionReason(before), null);
});
