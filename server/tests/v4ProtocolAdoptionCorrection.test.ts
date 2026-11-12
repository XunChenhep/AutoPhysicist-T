/** Isolated synthetic journals only; no model, acquisition or real research dispatch. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { fingerprintForSession, subjectForSession } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID, dataDerivationAssessmentAdoptionSnapshotSha256 } from "../src/v4/dataDerivationAssessmentAdoption.js";
import { protocolAdoptionCorrectionSourceMatches } from "../src/v4/protocolAdoptionCorrection.js";
import { responseCorrectionSource } from "../src/v4/responseCorrectionSource.js";
import { stageContinuationSource } from "../src/v4/stageContinuationSource.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4Attempt, V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const providerConfig = { modelId: "synthetic-adoption-correction", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };

async function fixture(t: TestContext, kind: "format_repair" | "scientific_repair" = "format_repair", compact = false) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-adoption-correction-"));
  const raw = new V4SessionStore(path.join(directory, "sessions"));
  const store: V4Store = compact ? new CompactSessionStore({ store: raw, blobs: new V4BlobStore({ rootPath: path.join(directory, "blobs") }) }) : raw;
  const captured: V4ProviderRequest[] = [];
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request) {
    captured.push(structuredClone({ ...request, signal: undefined }) as unknown as V4ProviderRequest);
    return manualResearchProtocol.prepare(request);
  } };
  let sends = 0;
  const controller = new V4Controller({ store, stageProtocols: [protocol], now: () => 1_800_000_000_001,
    provider: { mode: "simulation", complete: async () => { sends++; throw new Error("No provider permitted in correction tests."); } } });
  t.after(async () => {
    controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir())); assert.match(path.basename(directory), /^ap-v4-adoption-correction-/);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id, manualProvider: providerConfig });
  const old = structuredClone(created); old.revision++; old.status = "paused"; old.forwardOperatorPaused = true;
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    for (const artifact of result.artifacts) artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, stageId));
  }
  old.artifacts = artifacts; old.stageId = "data_need_check";
  for (const [id, state] of Object.entries(old.stages)) {
    if (id === old.stageId) break;
    state.status = "accepted"; state.acceptedArtifactIds = artifacts.filter(artifact => artifact.stageId === id).map(artifact => artifact.id);
  }
  const stage = old.stages.data_need_check; stage.status = "active"; stage.startedAt = old.createdAt; stage.requests = 1; stage.calls.author = 1;
  const request: V4ProviderRequest = { ...researchFixtureRequest(old.stageId, artifacts), sessionId: old.id, modelId: providerConfig.modelId,
    subject: subjectForSession(old), inputFingerprint: fingerprintForSession(old), manualProvider: providerConfig, attemptId: "old-rejected-data" };
  const preparedInput = manualResearchProtocol.prepare(request);
  const response = JSON.stringify({ ...providedResearchTestResult({ ...request, preparedInput }), decision: {
    summary: "Synthetic negative finding is retained, not accepted.", readArtifactIds: ["~bad"], evidenceIds: ["~bad"],
    unresolvedIssues: ["Evidence unavailable; do not delete this adverse finding."], blockingIssues: [],
    reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } });
  old.attempts = [{ id: request.attemptId, commandKey: "synthetic-old-command", stageId: old.stageId, kind: "author", modelId: providerConfig.modelId,
    ownerId: "test", ownerPid: process.pid, status: "rejected", inputFingerprint: request.inputFingerprint, subject: request.subject,
    startedAt: old.createdAt, deadlineAt: old.createdAt + 60_000, response, responseSha256: sha(response), error: "decision reference ~bad is not supplied", preparedInput }];
  old.totalRequests = 1; old.nextCallKind = kind; old.repairIssues = ["decision reference ~bad is not supplied"];
  await store.commit(old.id, created.revision, old);
  const adopted = await controller.adoptDataDerivationAssessmentPolicy(old.id, { expectedRevision: old.revision,
    policyId: DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID, version: DATA_DERIVATION_ASSESSMENT_BINDING.version,
    previousSessionSha256: dataDerivationAssessmentAdoptionSnapshotSha256(old) });
  const prepared = await controller.command(old.id, { action: "continue", requestId: "explicit-adopted-correction" });
  assert(prepared.activeAttemptId, prepared.repairIssues.join("; "));
  const attempt = prepared.attempts.find(row => row.id === prepared.activeAttemptId)!;
  return { controller, old, adopted, prepared, attempt, captured };
}

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} adoption prepares a real bound format correction without rewriting the old request or its count`, async t => {
  const f = await fixture(t, "format_repair", compact), request = f.captured.at(-1)!;
  assert.equal(f.attempt.kind, "format_repair"); assert.equal(f.attempt.status, "waiting_manual");
  assert.equal(f.attempt.preparedInput!.responseTemplate.templateKind, "data_derivation_assessment_slots_v1");
  assert.deepEqual(request.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert(request.responseCorrection, "native template alone is insufficient: the durable rejected-answer correction must be present");
  assert.equal(request.responseCorrection.sourceAttemptId, f.old.attempts[0].id);
  assert.equal(request.responseCorrection.sourceResponse, f.old.attempts[0].response);
  assert.equal(request.responseCorrection.sourceResponseSha256, f.old.attempts[0].responseSha256);
  assert.equal(request.responseCorrection.inputFingerprint, f.attempt.inputFingerprint);
  assert.notEqual(request.responseCorrection.inputFingerprint, f.old.attempts[0].inputFingerprint);
  assert.deepEqual(f.prepared.attempts[0], f.old.attempts[0]);
  assert.deepEqual(f.prepared.artifacts, f.old.artifacts);
  assert.equal(f.adopted.totalRequests, f.old.totalRequests);
  assert.equal(f.prepared.totalRequests, f.old.totalRequests + 1);
  assert.deepEqual(f.adopted.stages.data_need_check.calls, f.old.stages.data_need_check.calls);
  assert.equal(f.prepared.stages.data_need_check.calls.format_repair, f.old.stages.data_need_check.calls.format_repair + 1);
  assert.equal(f.prepared.deadlineAt, f.old.deadlineAt);
  assert.deepEqual(await f.controller.read(f.prepared.id), f.prepared);
});

test("the same exact boundary supplies scientific correction continuity but never artifact access", async t => {
  const f = await fixture(t, "scientific_repair"), request = f.captured.at(-1)!;
  assert.equal(f.attempt.kind, "scientific_repair"); assert(request.stageContinuation);
  assert.equal(request.stageContinuation.sourceAttemptId, f.old.attempts[0].id);
  assert.equal(request.stageContinuation.sourceInputFingerprint, f.old.attempts[0].inputFingerprint);
  assert.equal(request.stageContinuation.inputFingerprint, f.attempt.inputFingerprint);
  assert.equal(request.stageContinuation.sourceResponse, f.old.attempts[0].response);
  assert.deepEqual(request.stageContinuation.addedArtifactIds, []);
  assert.deepEqual(f.prepared.attempts[0], f.old.attempts[0]);
  assert.equal(f.prepared.stages.data_need_check.calls.scientific_repair, f.old.stages.data_need_check.calls.scientific_repair + 1);
  const changed = structuredClone(f.prepared), attempt = changed.attempts.at(-1)!; attempt.kind = "artifact_access";
  assert.equal(protocolAdoptionCorrectionSourceMatches(changed, attempt, changed.attempts[0]), false);
  assert.equal(stageContinuationSource(changed, attempt), undefined);
});

test("adoption correction cannot borrow past any intervening same-stage or other-stage attempt", async t => {
  const f = await fixture(t);
  for (const stageId of ["data_need_check", "literature_survey"]) for (const status of ["rejected", "failed", "cancelled"] as const) {
    const changed = structuredClone(f.prepared), source = changed.attempts[0], attempt = changed.attempts.at(-1)!;
    changed.attempts.splice(1, 0, { ...structuredClone(source), id: "intervening", stageId, status } as V4Attempt);
    assert.equal(protocolAdoptionCorrectionSourceMatches(changed, attempt, source), false, `${stageId}/${status}`);
    assert.equal(responseCorrectionSource(changed, attempt), undefined, `${stageId}/${status}`);
  }
});

test("the bridge refuses a different stage, missing or malformed receipt, wrong boundary, old request or changed source identity", async t => {
  const f = await fixture(t);
  const mutations: Array<(state: V4Session) => void> = [
    state => { state.dataDerivationAssessmentAdoption!.binding.sha256 = "0".repeat(64); },
    state => { state.dataDerivationAssessmentAdoption!.previousAttemptIds = []; },
    state => { state.dataDerivationAssessmentAdoption!.previousAttemptIds = ["wrong-source"]; },
    state => { state.dataDerivationAssessmentAdoption!.stageId = "research_target_contract"; },
    state => { state.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING }; },
    state => { state.id += "-different-session"; },
    state => { state.attempts[0].status = "accepted"; },
    state => { state.attempts[0].inputFingerprint = "0".repeat(64); },
    state => { state.stageId = "data_contract"; state.attempts.at(-1)!.stageId = "data_contract"; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(f.prepared); mutate(changed); const attempt = changed.attempts.at(-1)!;
    attempt.inputFingerprint = fingerprintForSession(changed);
    assert.equal(protocolAdoptionCorrectionSourceMatches(changed, attempt, changed.attempts[0]), false);
    assert.equal(responseCorrectionSource(changed, attempt), undefined);
  }
  const legacy = structuredClone(f.prepared); delete legacy.dataDerivationAssessmentAdoption;
  const legacyAttempt = legacy.attempts.at(-1)!; legacyAttempt.inputFingerprint = fingerprintForSession(legacy);
  assert.equal(protocolAdoptionCorrectionSourceMatches(legacy, legacyAttempt, legacy.attempts[0]), false);
  assert(responseCorrectionSource(legacy, legacyAttempt), "unchanged-fingerprint historical correction must remain supported without adoption");
  assert.equal(protocolAdoptionCorrectionSourceMatches(f.prepared, f.prepared.attempts[0], f.prepared.attempts[0]), false);
});

test("existing complete-response, provider, evidence, subject and one-format-correction checks remain load-bearing", async t => {
  const f = await fixture(t);
  const mutations: Array<(state: V4Session) => void> = [
    state => { state.attempts[0].response += "altered"; },
    state => { state.attempts[0].responseSha256 = "0".repeat(64); },
    state => { state.attempts[0].preparedInput!.prompt += "altered"; },
    state => { state.attempts[0].preparedInput!.inputBytes++; },
    state => { state.attempts[0].preparedInput!.maxOutputTokens--; },
    state => { state.attempts[0].modelId = "other-model"; },
    state => { state.attempts.at(-1)!.modelId = "other-model"; },
    state => { state.attempts.at(-1)!.subject.artifactId = "other-subject"; },
    state => { state.artifacts[0].sha256 = "0".repeat(64); },
    state => { state.artifacts.push(researchFixtureArtifact("external_evidence", { synthetic: "new evidence" }, "data_need_check")); },
    state => { state.repairIssues = []; },
    state => { state.attempts[0].kind = "format_repair"; },
    state => { state.contextRecoveryLimit = { stageId: state.stageId, inputBytes: 500000, attemptId: "known-rejection", receiptSha256: "a".repeat(64) }; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(f.prepared); mutate(changed); const attempt = changed.attempts.at(-1)!;
    attempt.inputFingerprint = fingerprintForSession(changed);
    assert.equal(responseCorrectionSource(changed, attempt), undefined);
  }
});

test("scientific repair still checks full evidence content hashes and refuses newly appended authority after adoption", async t => {
  const f = await fixture(t, "scientific_repair");
  for (const change of [
    (state: V4Session) => { state.artifacts[0].content = { unrecorded: "altered" }; },
    (state: V4Session) => { state.artifacts.push(researchFixtureArtifact("external_evidence", { synthetic: "new evidence" }, "data_need_check")); },
  ]) {
    const state = structuredClone(f.prepared); change(state); const attempt = state.attempts.at(-1)!;
    attempt.inputFingerprint = fingerprintForSession(state);
    assert.equal(stageContinuationSource(state, attempt), undefined);
  }
});
