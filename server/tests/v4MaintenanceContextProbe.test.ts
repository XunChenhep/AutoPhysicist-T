/** Isolated synthetic maintenance grants; no live task, external provider or service. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { fingerprintForSession, subjectForSession } from "../src/v4/contract.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { CONTEXT_ADMISSION_BINDING, validInputAdmission } from "../src/v4/contextAdmissionPolicy.js";
import { recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { MAINTENANCE_STAGE_RECOVERY_POLICY_ID, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID, SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID,
  SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID, buildMaintenanceStageRecovery, validMaintenanceStageRecoveries } from "../src/v4/maintenanceStageRecovery.js";
import { MAINTENANCE_CONTEXT_PROBE_BINDING, maintenanceContextProbeFor, requestMaintenanceContextProbe,
  validMaintenanceContextProbeHistory } from "../src/v4/maintenanceContextProbe.js";
import { researchFixtureInitialArtifacts, researchFixtureArtifact, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import type { V4Attempt, V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import type { V4PreparedInput, V4StageProtocol } from "../src/v4/stageProtocol.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const config = { modelId: "synthetic-science-probe", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
const methods = (controller: V4Controller) => controller as unknown as {
  providerRequest(s: V4Session, a: V4Attempt, signal: AbortSignal): V4ProviderRequest;
  checkedPreparedInput(input: V4PreparedInput, protocol: V4StageProtocol, request: V4ProviderRequest): V4PreparedInput;
  recordFailure(id: string, attemptId: string, error: unknown): Promise<void>;
};
class MemoryStore implements V4Store {
  rootPath = "synthetic-only"; value: V4Session | null = null; history: V4Session[] = [];
  async create(s: V4Session) { this.value = structuredClone(s); delete this.value.providerInputAdmissionPolicy; this.history.push(structuredClone(this.value)); }
  async read() { return structuredClone(this.value); }
  async commit(_id: string, revision: number, s: V4Session) { assert.equal(this.value!.revision, revision); this.value = structuredClone(s); this.history.push(structuredClone(s)); }
}
function prepared(request: V4ProviderRequest, bytes = 665948): V4PreparedInput {
  const native = manualResearchProtocol.prepare(request);
  const prompt = native.prompt + "X".repeat(Math.max(0, bytes - Buffer.byteLength(native.prompt)));
  const fields = { readArtifactIds: native.readArtifactIds, sourceReceipts: native.sourceReceipts, responseTemplate: native.responseTemplate };
  const result = recoverContextInput(request, prompt, fields);
  return { ...config, protocolId: manualResearchProtocol.id, protocolSha256: manualResearchProtocol.definitionSha256,
    prompt: result.prompt, promptSha256: hash(result.prompt), inputBytes: Buffer.byteLength(result.prompt), inputTokenUpperBound: Buffer.byteLength(result.prompt),
    estimateKind: "utf8_byte_upper_bound", ...result.fields };
}
async function fixture(t: TestContext) {
  const memory = new MemoryStore(); let at = 100, calls = 0;
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare: request => prepared(request) };
  const provider = { mode: "simulation" as const, async complete() { calls++; throw new Error("No provider allowed."); } };
  const controller = new V4Controller({ store: memory, stageProtocols: [protocol], provider, now: () => at });
  t.after(() => { controller.dispose(); assert.equal(calls, 0); });
  let session = await controller.create({ seed: { synthetic: true }, stageProtocolId: protocol.id, manualProvider: config,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING });
  // This fixture models historical policy absence; it tests capacity, not diagnostic construction.
  delete session.providerInputAdmissionPolicy; delete session.responseRecoveryPolicy; delete session.stageContinuityPolicy;
  session.artifacts = researchFixtureInitialArtifacts();
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check",
    "data_contract", "data_auto_acquisition", "data_intake_validation", "derivation_plan"]) {
    for (const item of providedResearchTestResult(researchFixtureRequest(stageId, session.artifacts)).artifacts)
      session.artifacts.push(researchFixtureArtifact(item.kind, item.content, stageId));
  }
  for (const [stageId, state] of Object.entries(session.stages)) {
    if (stageId === "derivation_execution") break;
    state.status = "accepted"; state.acceptedArtifactIds = session.artifacts.filter(row => row.stageId === stageId).map(row => row.id);
  }
  session.stageId = "derivation_execution"; session.stages.derivation_execution.startedAt = at;
  memory.history = [structuredClone(session)];
  const next = (kind: V4Attempt["kind"], id = `synthetic-${session.attempts.length}`): V4Attempt => ({ id, commandKey: id,
    stageId: "derivation_execution", kind, modelId: config.modelId, ownerId: "not-a-live-owner", ownerPid: 99999999, status: "dispatching",
    inputFingerprint: fingerprintForSession(session), subject: subjectForSession(session), startedAt: at, deadlineAt: at + 10000,
    response: null, responseSha256: null, error: null });
  const append = (kind: V4Attempt["kind"]) => {
    const attempt = next(kind), prompt = session.attempts.length ? "Exact synthetic native saved prompt." : "X".repeat(600000);
    attempt.preparedInput = { ...config, protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: hash(prompt),
      inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt), estimateKind: "utf8_byte_upper_bound",
      readArtifactIds: session.artifacts.map(row => row.id), sourceReceipts: [], responseTemplate: {
        templateKind: "data_derivation_assessment_slots_v1", dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } } };
    if (!session.attempts.length) attempt.preparedInput.contextAdmission = { policy: { ...CONTEXT_ADMISSION_BINDING }, mode: "bounded_risk_probe",
      attemptId: attempt.id, stageId: attempt.stageId, inputFingerprint: attempt.inputFingerprint, promptSha256: hash(prompt),
      fallback: "forward_limited_report", fallbackRequests: 0, fallbackMaterialAccess: 0, notice: "Previously spent synthetic risk probe." };
    attempt.status = "rejected"; attempt.response = "{}"; attempt.responseSha256 = hash("{}"); attempt.error = "Synthetic rejected answer.";
    attempt.rejectionIssues = [attempt.error]; session.attempts.push(attempt);
    session.totalRequests++; session.stages.derivation_execution.requests++; session.stages.derivation_execution.calls[kind]++;
    session.revision++; at++; memory.history.push(structuredClone(session));
  };
  const policyIds = [MAINTENANCE_STAGE_RECOVERY_POLICY_ID, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID,
    SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID, SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID];
  for (const [index, policyId] of policyIds.entries()) {
    for (const kind of index === 0 ? ["author", "format_repair", "scientific_repair", "scientific_repair"] as const : ["scientific_repair", "format_repair"] as const) append(kind);
    const state = session.stages.derivation_execution; state.status = "failed"; state.reason = "Synthetic exhausted corrections.";
    const issue = { stageId: "derivation_execution", kind: "technical_stop" as const, reason: state.reason, decisionAttemptId: null };
    session.forwardCompletion = { outcome: "technical_stop", issues: [...(session.forwardCompletion?.issues ?? []), issue] };
    session.artifacts.push({ ...researchFixtureArtifact("workflow_downgrade", { schemaVersion: "v4-forward-downgrade-record-v1", ...issue,
      scientificAcceptance: false }, issue.stageId, `${issue.stageId}:workflow_downgrade:${index + 1}`), author: "local_mechanical" });
    for (const stageId of ["derivation_review", "calculation_need_check"]) {
      session.stages[stageId].status = "not_executed"; session.stages[stageId].reason = "Synthetic untouched successor.";
    }
    session.stageId = "programming_plan"; session.status = "paused"; session.forwardOperatorPaused = true;
    session.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true }; session.revision++; at++;
    memory.history.push(structuredClone(session));
    session = buildMaintenanceStageRecovery(session, at, policyId);
    memory.history.push(structuredClone(session));
  }
  memory.value = structuredClone(session);
  const request = (attempt: V4Attempt, s = session) => methods(controller).providerRequest(s, attempt, new AbortController().signal);
  const reserve = async () => controller.command(session.id, { action: "continue", requestId: "reserve-single-probe" });
  return { session, next, request, reserve, controller, memory, protocol, provider, setClock: (value: number) => { at = value; } };
}

test("the exact fourth grant admits one science risk probe without resetting the old probe, counts or fixed envelope", async t => {
  const f = await fixture(t), before = structuredClone(f.session), attempt = f.next("scientific_repair"), request = f.request(attempt);
  assert.equal(request.contextRiskProbeUsed, true); assert(request.maintenanceContextProbe);
  assert.deepEqual(f.session.maintenanceStageRecoveries!.at(-1)!.contextProbeAuthorization, MAINTENANCE_CONTEXT_PROBE_BINDING);
  const input = methods(f.controller).checkedPreparedInput(prepared(request), f.protocol, request);
  assert.equal(input.contextAdmission?.mode, "bounded_risk_probe"); assert.equal(input.contextAdmission?.fallback, "operator_pause");
  assert.equal(validInputAdmission(input), true); assert.equal(input.inputBytes, 665948);
  assert.equal(input.contextTokens, 1000000); assert.equal(input.maxOutputTokens, 384000); assert.equal(input.safetyTokens, 32000);
  assert.deepEqual(f.session, before);
  const reserved = await f.reserve(); assert.equal(reserved.totalRequests, before.totalRequests + 1);
  assert.equal(reserved.stages.derivation_execution.requests, 11); assert.equal(reserved.stages.derivation_execution.calls.scientific_repair, 6);
  assert.equal(reserved.stages.derivation_execution.calls.format_repair, 4); assert.equal(validMaintenanceContextProbeHistory(reserved), true);
  assert.deepEqual(reserved.attempts.slice(0, 10), before.attempts); assert.deepEqual(reserved.artifacts, before.artifacts);
  assert.deepEqual(reserved.limits, before.limits); assert.equal(reserved.deadlineAt, before.deadlineAt);
});

test("other kinds, stages, attempts, models, altered grants and previously prepared requests cannot borrow the probe", async t => {
  const f = await fixture(t);
  for (const kind of ["author", "format_repair", "artifact_access", "transport_retry", "continuation"] as const)
    assert.equal(maintenanceContextProbeFor(f.session, f.next(kind)), undefined);
  const attempt = f.next("scientific_repair"), req = f.request(attempt);
  for (const change of [{ attemptId: "other" }, { stageId: "derivation_review" }, { kind: "format_repair" }, { modelId: "other" },
    { inputFingerprint: hash("other") }, { sessionId: "v4-other" }, { subject: { kind: "source_scope", artifactId: "other" } }])
    assert.throws(() => requestMaintenanceContextProbe({ ...req, ...change } as V4ProviderRequest));
  const changed = structuredClone(f.session); changed.maintenanceStageRecoveries!.at(-1)!.contextProbeAuthorization!.sha256 = hash("other");
  assert.equal(validMaintenanceStageRecoveries(changed), false); assert.equal(maintenanceContextProbeFor(changed, attempt), undefined);
  const old = { ...attempt, preparedInput: structuredClone(f.session.attempts.at(-1)!.preparedInput) };
  assert.equal(maintenanceContextProbeFor(f.session, old), undefined);
  const reserved = await f.reserve(); assert.equal(maintenanceContextProbeFor(reserved, f.next("scientific_repair", "second-unapproved-probe")), undefined);
  assert.throws(() => requestMaintenanceContextProbe({ ...req, preparedInput: old.preparedInput }));
});

test("byte hard limit, accurate arithmetic and saved probe metadata remain mandatory", async t => {
  const f = await fixture(t), req = f.request(f.next("scientific_repair"));
  for (const [bytes, valid] of [[584000, true], [584001, true], [1168000, true], [1168001, false]] as const) {
    const input = prepared(req, bytes); assert.equal(validInputAdmission(input), valid);
    if (bytes === 584000) assert.equal(input.contextAdmission?.maintenanceProbe, undefined);
  }
  for (const mutate of [(p: V4PreparedInput) => { p.contextTokens++; }, (p: V4PreparedInput) => { p.maxOutputTokens--; },
    (p: V4PreparedInput) => { p.safetyTokens--; }, (p: V4PreparedInput) => { p.inputTokenUpperBound--; },
    (p: V4PreparedInput) => { p.contextAdmission!.fallback = "forward_limited_report"; },
    (p: V4PreparedInput) => { p.contextAdmission!.maintenanceProbe!.attemptId = "other"; },
    (p: V4PreparedInput) => { delete p.contextAdmission!.maintenanceProbe; }]) {
    const input = prepared(req); mutate(input); assert.equal(validInputAdmission(input), false);
  }
  const fabricated = structuredClone(prepared(req)); fabricated.contextAdmission!.maintenanceProbe!.maintenanceReceiptSha256 = hash("forged");
  assert.throws(() => methods(f.controller).checkedPreparedInput(fabricated, f.protocol, req), /exact explicitly granted/);
});

test("a legitimate scientific answer proceeds under the original validators and historical proof survives forward progress", async t => {
  const f = await fixture(t), reserved = await f.reserve(), attempt = reserved.attempts.at(-1)!;
  const request = f.request(attempt, reserved);
  const response = JSON.stringify({ action: "advance", read: "all", reason: "Synthetic scientific correction assessed explicitly.",
    ...providedResearchTestResult(request).artifacts[0].content });
  const after = await f.controller.submitManual(reserved.id, { requestId: "synthetic-valid-science", attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response });
  assert.equal(after.attempts.at(-1)!.status, "accepted", after.attempts.at(-1)!.error ?? "");
  assert.equal(after.stageId, "derivation_review"); assert.equal(validMaintenanceContextProbeHistory(after), true);
  assert.deepEqual(await f.controller.read(after.id), after);
});

test("provider field insertion order does not alter a valid exact model declaration", async t => {
  const f = await fixture(t);
  f.session.manualProvider = { safetyTokens: 32000, maxOutputTokens: 384000, modelId: config.modelId, contextTokens: 1000000 };
  const req = f.request(f.next("scientific_repair")); assert(requestMaintenanceContextProbe(req));
  const input = prepared(req); assert.equal(validInputAdmission(input), true);
  f.memory.value = structuredClone(f.session);
  const reserved = await f.reserve(); assert.equal(validMaintenanceContextProbeHistory(reserved), true);
  assert.deepEqual(await f.controller.read(reserved.id), reserved);
});

for (const failure of ["AP_CONTEXT_CAPACITY_FAILURE: synthetic context_length_exceeded", "HTTP 401 rejected", "Network outcome unknown", "Provider deadline exceeded"]) {
  test(`provider failure pauses without another call, downgrade or implicit retry: ${failure}`, async t => {
    const f = await fixture(t), reserved = await f.reserve(), attempt = reserved.attempts.at(-1)!, before = structuredClone(reserved);
    const input = { attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint, error: failure, retryable: !failure.includes("401"), receiptSha256: hash(failure) };
    const failed = await f.controller.failManualDispatch(reserved.id, input);
    assert.equal(failed.status, "paused"); assert.equal(failed.forwardOperatorPaused, true); assert.equal(failed.nextCallKind, "scientific_repair");
    assert.equal(failed.activeAttemptId, null); assert.equal(failed.terminal, null); assert.equal(failed.attempts.at(-1)!.status, "outcome_unknown");
    assert.equal(failed.totalRequests, before.totalRequests); assert.deepEqual(failed.stages.derivation_execution.calls, before.stages.derivation_execution.calls);
    assert.deepEqual(failed.artifacts, before.artifacts); assert.deepEqual(failed.forwardCompletion, before.forwardCompletion); assert.equal(failed.contextRecoveryLimit, undefined);
    for (const action of ["continue", "auto", "recover"] as const)
      assert.deepEqual(await f.controller.command(failed.id, { action, requestId: `after-failure-${action}` }), failed);
    assert.deepEqual(await f.controller.failManualDispatch(failed.id, input), failed);
  });
}

test("orphan recovery and an interrupted dispatch retain the one spent probe and an operator-paused checkpoint", async t => {
  for (const action of ["recover", "pause"] as const) {
    const f = await fixture(t), reserved = await f.reserve(), unknown = structuredClone(reserved);
    unknown.attempts.at(-1)!.status = "dispatching"; unknown.attempts.at(-1)!.ownerId = "expired-runtime-owner";
    unknown.attempts.at(-1)!.ownerPid = 99999999; unknown.status = "running"; unknown.forwardOperatorPaused = false;
    f.memory.value = unknown;
    const result = await f.controller.command(unknown.id, { action, requestId: `orphan-${action}` });
    assert.equal(result.status, "paused"); assert.equal(result.forwardOperatorPaused, true); assert.equal(result.nextCallKind, "scientific_repair");
    assert.equal(result.totalRequests, unknown.totalRequests); assert.equal(result.terminal, null); assert.deepEqual(result.artifacts, unknown.artifacts);
    assert.equal(result.attempts.at(-1)!.status, "outcome_unknown");
  }
});

test("manual deadline and direct transport errors pause, never refunding or closing the task", async t => {
  for (const action of ["continue", "submit", "directFailure"] as const) {
    const f = await fixture(t), reserved = await f.reserve(), attempt = reserved.attempts.at(-1)!;
    if (action === "directFailure") await methods(f.controller).recordFailure(reserved.id, attempt.id, new Error("Synthetic timed out dispatch"));
    else {
      f.setClock(attempt.deadlineAt);
      if (action === "continue") await f.controller.command(reserved.id, { action: "continue", requestId: "expired-request" });
      else await assert.rejects(f.controller.submitManual(reserved.id, { requestId: "late-answer", attemptId: attempt.id,
        inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response: "{}" }));
    }
    const after = await f.controller.read(reserved.id); assert(after);
    assert.equal(after.status, "paused"); assert.equal(after.forwardOperatorPaused, true); assert.equal(after.nextCallKind, "scientific_repair");
    assert.equal(after.terminal, null); assert.equal(after.totalRequests, reserved.totalRequests); assert.deepEqual(after.artifacts, reserved.artifacts);
    assert.equal(after.attempts.at(-1)!.status, "outcome_unknown");
  }
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} restart preserves the exact prepared proof and rejects its replacement`, async t => {
  const f = await fixture(t), reserved = await f.reserve();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-science-probe-"));
  t.after(async () => { assert.equal(path.dirname(directory), path.resolve(os.tmpdir())); await fs.rm(directory, { recursive: true, force: true }); });
  const raw = new V4SessionStore(path.join(directory, "sessions"));
  const store = compact ? new CompactSessionStore({ store: raw, blobs: new V4BlobStore({ rootPath: path.join(directory, "blobs") }) }) : raw;
  await store.create(f.memory.history[0]);
  for (const snapshot of f.memory.history.slice(1)) await store.commit(snapshot.id, snapshot.revision - 1, snapshot);
  const restarted = new V4Controller({ store, provider: f.provider, stageProtocols: [f.protocol], now: () => reserved.lastObservedAt }); t.after(() => restarted.dispose());
  assert.deepEqual(await restarted.read(reserved.id), reserved);
  const changed = structuredClone(reserved); changed.revision++; delete changed.attempts.at(-1)!.preparedInput!.contextAdmission!.maintenanceProbe;
  await assert.rejects(store.commit(reserved.id, reserved.revision, changed));
  const failed = await restarted.failManualDispatch(reserved.id, { attemptId: reserved.activeAttemptId!, inputFingerprint: reserved.attempts.at(-1)!.inputFingerprint,
    error: "HTTP context rejection", retryable: true, receiptSha256: hash("restart failure") });
  assert.equal(validMaintenanceContextProbeHistory(failed), true); assert.equal(failed.status, "paused"); assert.equal(failed.terminal, null);
  assert.deepEqual(await restarted.read(failed.id), failed);
});
