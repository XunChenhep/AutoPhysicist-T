/** Exact synthetic diagnostic history; no real model, service or research task. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { mergeScientificCorrection, rejectedScientificPatchBaseline, SCIENTIFIC_CORRECTION_PROMPT_GUIDANCE } from "../src/v4/scientificCorrectionPatch.js";
import { RESEARCH_SCIENTIFIC_SCHEMA_VERSION } from "../src/v4/scientificSchemas.js";
import { fingerprintForSession, manualProviderHash, subjectForSession, V4_STAGE_IDS } from "../src/v4/contract.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { STAGE_CONTINUITY_BINDING } from "../src/v4/stageContinuityPolicy.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { rejectedResponseDiagnostic } from "../src/v4/rejectedResponseDiagnostics.js";
import { responseCorrectionSource } from "../src/v4/responseCorrectionSource.js";
import { scientificRepairDiagnostic, assertScientificRepairDiagnosticPrompt, bindScientificRepairPreparedInput } from "../src/v4/scientificRepairDiagnostics.js";
import { stageContinuationAdmission } from "../src/v4/stageContinuityAdmission.js";
import { STAGE_CONTINUITY_POLICY } from "../src/v4/stageContinuityPolicy.js";
import { buildMaintenanceStageRecovery, maintenanceStageRecoverySourceMatches, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID,
  SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID } from "../src/v4/maintenanceStageRecovery.js";
import { readScientificRepairPromptSections, scientificRepairContextBinding, SCIENTIFIC_REPAIR_CONTEXT_LABEL,
  SCIENTIFIC_REPAIR_AUTHORING_LABEL, SCIENTIFIC_REPAIR_DIAGNOSTIC_LOCATION, scientificRepairAuthoringProjection } from "../src/v4/losslessPromptSections.js";
import { LOSSLESS_CONTEXT_FORMAT } from "../src/v4/losslessContextEncoding.js";
import { responseCorrectionGuidance } from "../src/v4/responseRecoveryGuidance.js";
import { researchContextArtifacts } from "../src/v4/manualResearchProtocol.js";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { researchFixtureInitialArtifacts, researchFixtureArtifact, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import type { V4Attempt, V4ProviderRequest, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";
import type { V4PreparedInput, V4StageProtocol } from "../src/v4/stageProtocol.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const provider = { modelId: "synthetic-history-only", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
const adverse = "UNACCEPTED ORIGINAL ADVERSE FACT: this synthetic regression has not been performed; no physical conclusion is certified.";
const methods = (controller: V4Controller) => controller as unknown as {
  providerRequest(session: V4Session, attempt: V4Attempt, signal: AbortSignal): V4ProviderRequest;
  checkedPreparedInput(input: V4PreparedInput, protocol: V4StageProtocol, request: V4ProviderRequest): V4PreparedInput;
  validateStageResult(raw: string, session: V4Session, request: V4ProviderRequest): V4StageResult;
};

function fixture(extraArgument = "") {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check",
    "data_contract", "data_auto_acquisition", "data_intake_validation", "derivation_plan"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    for (const item of result.artifacts) artifacts.push(researchFixtureArtifact(item.kind, item.content, stage));
  }
  const session: V4Session = {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: "v4-exact-scientific-history", revision: 1,
    definitionSha256: sha("synthetic-history-definition"), workflowVersion: "v4-forward-v1", artifactProtocolVersion: "v1", budgetVersion: "v1",
    createdAt: 1, lastObservedAt: 1, deadlineAt: 100000, status: "paused", stageId: "derivation_execution",
    stageProtocolId: manualResearchProtocol.id, stageProtocolSha256: manualResearchProtocol.definitionSha256,
    dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING },
    stageContinuityPolicy: { ...STAGE_CONTINUITY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
    contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING }, forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING },
    manualProvider: provider, manualProviderSha256: manualProviderHash(provider),
    stages: { derivation_execution: { status: "active", startedAt: 1, requests: 2, calls: { author: 1, scientific_repair: 0,
      format_repair: 1, transport_retry: 0, artifact_access: 0, continuation: 0 }, acceptedArtifactIds: [], reason: null } },
    limits: { stageRequests: 8, taskRequests: 100, scientificRepairs: 2, formatRepairs: 1, transportRetries: 2,
      artifactAccess: 2, continuations: 1, stageMs: 100000, taskMs: 100000, requestMs: 1000, retryBackoffMs: 1 },
    totalRequests: 2, usage: { status: "simulated_not_billable_measurement", inputTokens: null, outputTokens: null, cost: null },
    artifacts, attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "scientific_repair",
    nextEligibleAt: 1, repairIssues: [], terminal: null,
  };
  let calls = 0;
  const controller = new V4Controller({ store: {} as V4Store, stageProtocols: [manualResearchProtocol], provider: {
    mode: "simulation", async complete() { calls++; throw new Error("No provider is allowed in diagnostic history tests."); },
  } });
  const impl = methods(controller);
  const next = (id: string, kind: V4Attempt["kind"]): V4Attempt => ({ id, commandKey: `test:${id}`, stageId: session.stageId,
    kind, modelId: provider.modelId, ownerId: "synthetic-owner", ownerPid: process.pid, status: "dispatching",
    inputFingerprint: fingerprintForSession(session), subject: subjectForSession(session), startedAt: 2, deadlineAt: 1000,
    response: null, responseSha256: null, error: null });
  const request = (attempt: V4Attempt) => impl.providerRequest(session, attempt, new AbortController().signal);
  const prepare = (attempt: V4Attempt) => {
    const req = request(attempt); const input = impl.checkedPreparedInput(bindScientificRepairPreparedInput(req, manualResearchProtocol.prepare(req)), manualResearchProtocol, req);
    attempt.preparedInput = input; return { req, input };
  };
  const reject = (attempt: V4Attempt, response: string, issues: string[]) => {
    attempt.response = response; attempt.responseSha256 = sha(response); attempt.status = "rejected";
    attempt.error = issues.join("; "); attempt.rejectionIssues = [...issues]; session.repairIssues = [...issues]; session.attempts.push(attempt);
  };
  const author = next("original-full-answer", "author"), authorRequest = prepare(author).req;
  const result = providedResearchTestResult({ ...authorRequest, preparedInput: author.preparedInput });
  const content = structuredClone(result.artifacts[0].content);
  content.limitations = [adverse];
  if (extraArgument) (content.analysis as Record<string, unknown>).derivation += extraArgument;
  const complete = { action: "advance", read: "all", reason: "Synthetic original complete scientific work, never accepted.", ...content };
  reject(author, JSON.stringify({ ...complete, stepResults: [{ incorrect: true }] }), ["stepResults[0].planStepId must match the frozen derivation plan."]);
  const format = next("minimal-format-patch", "format_repair"); prepare(format);
  reject(format, JSON.stringify({ patch: { read: "all", stepResults: { "0": { planStepId: "D-1" } } } }), ["stepResults[0].status is missing; the patch was not accepted."]);
  const scientific = next("scientific-repair", "scientific_repair");
  return { session, controller, impl, author, format, scientific, complete, next, request, prepare, reject, calls: () => calls };
}

function maintenanceFixture(extraArgument = " TEST-ONLY UNACCEPTED PROOF DETAIL.".repeat(2000)) {
  const f = fixture(extraArgument);
  f.prepare(f.scientific);
  f.reject(f.scientific, '{"analysis":{"derivation":"Incomplete synthetic JSON', ["Scientific response was incomplete JSON."]);
  const last = f.next("last-pre-maintenance-scientific", "scientific_repair"); f.prepare(last);
  f.reject(last, JSON.stringify({ ...f.complete, reason: "Last synthetic rejected scientific answer." }), ["A downstream use is not an exact plan-step ID."]);
  const stageOrder = V4_STAGE_IDS.indexOf("derivation_execution");
  for (const [index, stageId] of V4_STAGE_IDS.entries()) {
    if (stageId === "derivation_execution") continue;
    f.session.stages[stageId] = { status: index < stageOrder ? "accepted" : "not_started", startedAt: null, requests: 0,
      calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 },
      acceptedArtifactIds: f.session.artifacts.filter(row => row.stageId === stageId).map(row => row.id), reason: null };
  }
  const failed = f.session.stages.derivation_execution;
  failed.status = "failed"; failed.requests = 4; failed.calls.scientific_repair = 2;
  failed.reason = "Synthetic existing correction allowances exhausted.";
  const issue = { stageId: "derivation_execution", kind: "technical_stop" as const, reason: failed.reason, decisionAttemptId: null };
  f.session.forwardCompletion = { outcome: "technical_stop", issues: [issue] };
  f.session.artifacts.push({ ...researchFixtureArtifact("workflow_downgrade", { schemaVersion: "v4-forward-downgrade-record-v1", ...issue,
    authoredResponse: null, responseSha256: null, scientificAcceptance: false,
    rejectedResponseDiagnostics: f.session.attempts.map(row => rejectedResponseDiagnostic(row)!) }, "derivation_execution", "derivation_execution:workflow_downgrade:1"), author: "local_mechanical" });
  for (const stageId of ["derivation_review", "calculation_need_check"]) {
    f.session.stages[stageId].status = "not_executed";
    f.session.stages[stageId].reason = "Unavailable accepted prerequisites: derivation_execution. No substituted science or fake pass.";
  }
  f.session.stageId = "programming_plan"; f.session.totalRequests = 4; f.session.nextCallKind = "author";
  f.session.repairIssues = []; f.session.forwardOperatorPaused = true;
  f.session.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true };
  const before = structuredClone(f.session);
  Object.assign(f.session, buildMaintenanceStageRecovery(f.session, 10));
  const current = f.next("first-maintenance-scientific", "scientific_repair");
  return { ...f, before, current, author: f.session.attempts.find(row => row.id === f.author.id)!,
    format: f.session.attempts.find(row => row.id === f.format.id)!, scientific: f.session.attempts.find(row => row.id === f.scientific.id)!,
    last: f.session.attempts.find(row => row.id === last.id)! };
}

function scientificPatch(f: ReturnType<typeof fixture>, extra: Record<string, unknown> = {}) {
  return { action: "advance", read: "all", reason: "Current synthetic scientific correction, never an independent review.", scientificReviewComplete: true,
    scientificPatch: { stepResults: structuredClone(f.complete.stepResults), ...extra } };
}

test("scientific patch keeps the complete baseline exactly, applies only explicit changes and reaches all original validators", t => {
  const f = fixture(" Exact retained full algebra."); t.after(() => f.controller.dispose());
  const before = structuredClone(f.session); f.prepare(f.scientific); const req = f.request(f.scientific);
  const binding = req.preparedInput!.responseTemplate.scientificCorrection as Record<string, unknown>;
  assert(binding);
  assert.equal(binding.baselineAttemptId, f.author.id); assert.equal(binding.baselineResponseSha256, f.author.responseSha256);
  assert.equal((req.preparedInput!.responseTemplate.wireShape as Record<string, unknown>).scientificReviewComplete, true);
  const raw = JSON.stringify(scientificPatch(f, { summary: "Explicit synthetic revised summary." }));
  const result = f.impl.validateStageResult(raw, f.session, req), content = result.artifacts[0].content;
  assert.equal(content.summary, "Explicit synthetic revised summary.");
  assert.deepEqual(content.analysis, f.complete.analysis); assert.deepEqual(content.limitations, [adverse]);
  assert.deepEqual(content.stepResults, f.complete.stepResults);
  const audit = content.dataDerivationAssessment as Record<string, unknown>;
  assert.equal(audit.rawResponseSha256, sha(raw));
  assert.deepEqual((audit.scientificCorrection as Record<string, unknown>).submittedPatch, JSON.parse(raw));
  assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
});

test("scientific patch cannot inherit current reading, action, reason or complete scientific review declarations", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific); const req = f.request(f.scientific);
  for (const key of ["action", "read", "reason", "scientificReviewComplete"]) {
    const body: Record<string, unknown> = scientificPatch(f); delete body[key];
    assert.throws(() => decodeManualResearchResponse(JSON.stringify(body), req), /current action|scientificReviewComplete/);
  }
  for (const key of ["read", "action", "scientificReviewComplete", "reviewComplete", "boundaryComplete", "scientificCorrection", "patch"]) {
    const body = scientificPatch(f, { [key]: true });
    assert.throws(() => decodeManualResearchResponse(JSON.stringify(body), req), /displayed scientific|declarations/);
  }
  const closing = scientificPatch(f); closing.action = "close_evidence_insufficient";
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(closing), req), /boundaryComplete/);
});

test("scientific patch is unavailable to old prepared, ordinary author, format and foreign bound requests", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific);
  const prepared = structuredClone(f.scientific.preparedInput!); delete prepared.responseTemplate.scientificCorrection;
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), { ...f.request(f.scientific), preparedInput: prepared }), /exact current scientific/);
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), f.request(f.author)), /exact current scientific/);
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), f.request(f.format)), /exact current scientific/);
  for (const key of ["baselineAttemptId", "baselineResponseSha256", "historySha256", "authoritySha256", "inputFingerprint", "currentSchemaSha256"]) {
    const changed = structuredClone(f.scientific.preparedInput!); (changed.responseTemplate.scientificCorrection as Record<string, unknown>)[key] = "changed";
    assert.throws(() => decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), { ...f.request(f.scientific), preparedInput: changed }), /exact prepared policy/);
  }
});

test("scientific patch audit replays complete mapping and decisions and cannot conceal tampered science", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific); const req = f.request(f.scientific);
  const original = decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), req);
  for (const change of [
    (r: V4StageResult) => { r.artifacts[0].content.summary = "Unsubmitted scientific replacement."; const content = r.artifacts[0].content;
      const science = { ...content }; delete science.dataDerivationAssessment;
      (content.dataDerivationAssessment as Record<string, unknown>).mappedContentSha256 = sha(JSON.stringify(science)); },
    (r: V4StageResult) => { r.decision.summary = "Unsubmitted favorable decision."; },
    (r: V4StageResult) => { ((r.artifacts[0].content.dataDerivationAssessment as Record<string, unknown>).scientificCorrection as Record<string, unknown>).mergedResponseSha256 = sha("fake"); },
    (r: V4StageResult) => { const a = (r.artifacts[0].content.dataDerivationAssessment as Record<string, unknown>).scientificCorrection as Record<string, unknown>;
      (a.submittedPatch as Record<string, unknown>).reason = "Unsubmitted reason."; },
  ]) { const changed = structuredClone(original); change(changed); assert(manualResearchProtocol.validate(changed, req).some(issue => /patch audit/.test(issue))); }
  const invalid = scientificPatch(f, { scopeChanges: [{ kind: "dependency", id: "D-DER-1", status: "supported", reason: "Author cannot certify itself.", evidenceIds: [req.artifacts[0].id] }] });
  assert.throws(() => f.impl.validateStageResult(JSON.stringify(invalid), f.session, req));
});

test("scientific merge is literal, preserves untouched arrays and forbids prototype, depth, duplicate and invalid index tricks", () => {
  const old = { proof: "$x$ exact negative argument", rows: [{ status: "unresolved", reason: "Adverse unchanged." }, { status: "conditional" }] };
  assert.deepEqual(mergeScientificCorrection(old, { rows: { "1": { status: "unresolved" } } }), { ...old, rows: [old.rows[0], { status: "unresolved" }] });
  assert.deepEqual(mergeScientificCorrection(old, { rows: [] }), { ...old, rows: [] });
  for (const key of ["-1", "01", "2", "9007199254740992", "status"]) assert.throws(() => mergeScientificCorrection(old, { rows: { [key]: {} } }), /indices/);
  for (const key of ["__proto__", "constructor", "prototype"]) assert.throws(() => mergeScientificCorrection(old, JSON.parse(`{"rows":{"0":{"${key}":{}}}}`)), /prototype/);
  let deep: unknown = {}; for (let n = 0; n < 65; n++) deep = { nested: deep };
  assert.throws(() => mergeScientificCorrection(old, deep), /nesting/); assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("latest complete scientific reply supersedes the author baseline while even a complete format rewrite does not", t => {
  const f = fixture(); t.after(() => f.controller.dispose());
  f.format.response = JSON.stringify({ ...f.complete, summary: "Forbidden format rewrite." }); f.format.responseSha256 = sha(f.format.response);
  f.prepare(f.scientific); assert.equal((f.scientific.preparedInput!.responseTemplate.scientificCorrection as Record<string, unknown>).baselineAttemptId, f.author.id);
  f.reject(f.scientific, JSON.stringify({ ...f.complete, summary: "Latest genuine scientific change.", schemaVersion: RESEARCH_SCIENTIFIC_SCHEMA_VERSION }), ["Synthetic scientific issue remains."]);
  const next = f.next("next-real-scientific", "scientific_repair"); f.prepare(next);
  const baseline = next.preparedInput!.responseTemplate.scientificCorrection as Record<string, unknown>;
  assert.equal(baseline.baselineAttemptId, f.scientific.id); assert.equal(baseline.baselineLocation, "REJECTED_RESPONSE_DIAGNOSTIC.response");
  const result = decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), f.request(next));
  assert.equal(result.artifacts[0].content.summary, "Latest genuine scientific change.");
});

test("a scientific patch rejection supports exact next-science and format baselines without importing failed format science", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific);
  const raw = JSON.stringify(scientificPatch(f, { summary: "Latest explicit scientific patch change." }));
  f.reject(f.scientific, raw, ["Synthetic formatting defect after complete mechanical reconstruction."]);
  const sourceBaseline = rejectedScientificPatchBaseline(f.scientific, f.session.artifacts)!;
  assert.equal(sourceBaseline.body.summary, "Latest explicit scientific patch change."); assert.equal(sourceBaseline.sourceResponseSha256, sha(raw));
  const next = f.next("next-science-after-patch", "scientific_repair"); f.prepare(next);
  assert.equal((next.preparedInput!.responseTemplate.scientificCorrection as Record<string, unknown>).baselineAttemptId, f.scientific.id);
  const result = decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), f.request(next));
  assert.equal(result.artifacts[0].content.summary, "Latest explicit scientific patch change.");
  // Exact format source normally comes from controller source selection; this
  // fixture previously spent format, so bind the source explicitly to isolate
  // reconstruction without granting or resetting any session allowance.
  const base = { ...f.request(next), kind: "format_repair" as const, preparedInput: undefined, rejectedResponseDiagnostic: undefined, stageContinuation: undefined,
    responseCorrection: { sourceAttemptId: f.scientific.id, sourcePromptSha256: f.scientific.preparedInput!.promptSha256,
      sourceInputBytes: f.scientific.preparedInput!.inputBytes, sourceResponseSha256: sha(raw), sourceResponse: raw,
      inputFingerprint: next.inputFingerprint, stageId: next.stageId, modelId: next.modelId,
      repairIssuesSha256: sha(JSON.stringify(f.session.repairIssues)), authoritySha256: sha(JSON.stringify(f.session.artifacts)),
      providerSha256: sha(JSON.stringify(provider)), nativeScientificBaseline: sourceBaseline } };
  const formatReq = { ...base, preparedInput: manualResearchProtocol.prepare(base) };
  assert.throws(() => decodeManualResearchResponse(JSON.stringify({ patch: {} }), formatReq), /read:'all'/);
  const repaired = decodeManualResearchResponse(JSON.stringify({ patch: { read: "all" } }), formatReq);
  assert.equal(repaired.artifacts[0].content.summary, "Latest explicit scientific patch change.");
  assert.deepEqual(repaired.artifacts[0].content.analysis, f.complete.analysis);
  assert.deepEqual(manualResearchProtocol.validate(repaired, formatReq), []);
  assert.throws(() => decodeManualResearchResponse(JSON.stringify({ patch: { read: "all", summary: "Format cannot rewrite scientific finding." } }), formatReq), /preserve authored/);
});

test("invalid authored scientific patches remain readable rejected history rather than corrupting the next request", t => {
  for (const invalid of [{ scientificPatch: {} }, { action: "advance", read: "all", reason: "Current actual reason", scientificReviewComplete: true,
    scientificPatch: { stepResults: { "999": { status: "derived" } } } }]) {
    const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific);
    f.reject(f.scientific, JSON.stringify(invalid), ["Authored patch was incomplete or invalid."]);
    const next = f.next("next-science-after-invalid-patch", "scientific_repair"); f.prepare(next);
    assert.equal((next.preparedInput!.responseTemplate.scientificCorrection as Record<string, unknown>).baselineAttemptId, f.author.id);
    assert.equal(f.request(next).rejectedResponseDiagnostic!.response, JSON.stringify(invalid));
  }
});

test("new scientific patch capability does not retrofit a previously prepared request and full-native remains usable", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific);
  const req = f.request(f.scientific);
  for (const currentDeclaration of [false, true]) {
    const body = { ...f.complete, ...(currentDeclaration ? { scientificReviewComplete: true } : {}) };
    assert.deepEqual(manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(body), req), req), []);
  }
  const old = structuredClone(f.scientific.preparedInput!);
  delete old.responseTemplate.scientificCorrection; delete old.responseTemplate.scientificCorrectionPolicy;
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(scientificPatch(f)), { ...req, preparedInput: old }), /exact current scientific/);
  assert.deepEqual(manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(f.complete), { ...req, preparedInput: old }), { ...req, preparedInput: old }), []);
});

test("new bound scientific corrections lead with the current patch form without rewriting immutable diagnostic instructions", t => {
  const f = fixture(); t.after(() => f.controller.dispose());
  const before = f.request(f.scientific).rejectedResponseDiagnostic!, { req, input } = f.prepare(f.scientific);
  assert.equal(input.responseTemplate.scientificCorrectionPromptGuidance, SCIENTIFIC_CORRECTION_PROMPT_GUIDANCE);
  assert(input.prompt.startsWith("CORRECTION ROUND: prefer the bound scientificPatch"));
  const header = responseCorrectionGuidance(req, input.prompt, input.responseTemplate)[0];
  assert.match(header, /current action, read:'all', reason and scientificReviewComplete:true/);
  assert.match(header, /do not use \{patch:\{\.\.\.\}\}/);
  assert.match(header, /complete native answer.*legitimate alternative/);
  assert.match(header, /scientificRepairHistory.notice.*immutable diagnostic history/);
  assert.doesNotMatch(header, /otherwise return the complete answer/);
  assert.deepEqual(req.rejectedResponseDiagnostic, before);
  assert.equal(sha(req.rejectedResponseDiagnostic!.scientificRepairHistory!.notice), sha(before.scientificRepairHistory!.notice));
  assert.match(before.scientificRepairHistory!.notice, /Return one complete current-stage scientific answer/);
  assert.doesNotThrow(() => assertScientificRepairDiagnosticPrompt(req, input.prompt, input.responseTemplate));
  assert.equal(f.author.preparedInput!.responseTemplate.scientificCorrectionPromptGuidance, undefined);
  assert.equal(f.format.preparedInput!.responseTemplate.scientificCorrectionPromptGuidance, undefined);
  const forged = structuredClone(input.responseTemplate); delete forged.scientificCorrection;
  assert.throws(() => responseCorrectionGuidance(req, input.prompt, forged), /exact available scientific baseline/);
  assert.equal(f.calls(), 0);
});

test("an already prepared scientific-patch request without the new presentation marker keeps its old header and exact history", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific);
  const req = f.request(f.scientific), old = structuredClone(req.preparedInput!);
  delete old.responseTemplate.scientificCorrectionPromptGuidance;
  assert(old.responseTemplate.scientificCorrection); assert(old.responseTemplate.scientificCorrectionPolicy);
  const oldReq = { ...req, preparedInput: old }, before = structuredClone(oldReq.rejectedResponseDiagnostic);
  const oldGuidance = responseCorrectionGuidance(oldReq, old.prompt, req.preparedInput!.responseTemplate);
  assert.match(oldGuidance[0], /^CORRECTION ROUND: use the same direct Data & Derivation answer shape/);
  assert.match(oldGuidance[0], /otherwise return the complete answer/);
  assert.doesNotMatch(oldGuidance[0], /CURRENT WIRE NOTICE/);
  const rebuilt = bindScientificRepairPreparedInput(oldReq, manualResearchProtocol.prepare(oldReq));
  assert.equal(rebuilt.responseTemplate.scientificCorrectionPromptGuidance, undefined);
  assert.deepEqual(rebuilt.responseTemplate.scientificCorrection, old.responseTemplate.scientificCorrection);
  assert(rebuilt.prompt.startsWith(oldGuidance.join("\n\n")));
  assert.deepEqual(oldReq.rejectedResponseDiagnostic, before);
  assert.doesNotThrow(() => assertScientificRepairDiagnosticPrompt(oldReq, rebuilt.prompt, rebuilt.responseTemplate));
  for (const response of [JSON.stringify(f.complete), JSON.stringify(scientificPatch(f))])
    assert.deepEqual(manualResearchProtocol.validate(decodeManualResearchResponse(response, oldReq), oldReq), []);
  assert.equal(req.preparedInput!.responseTemplate.scientificCorrectionPromptGuidance, SCIENTIFIC_CORRECTION_PROMPT_GUIDANCE);
  assert.equal(f.calls(), 0);
});

test("a mismatched latest source directory disables the patch rather than interpreting old aliases or falling back to older science", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific);
  f.reject(f.scientific, JSON.stringify({ ...f.complete, summary: "Latest non-format science must not be lost." }), ["Synthetic issue remains."]);
  const prepared = f.scientific.preparedInput!, before = prepared.responseTemplate.directory;
  const directory = structuredClone(before) as { artifacts: Array<Record<string, unknown>> };
  directory.artifacts[0].ref = "A999";
  const oldPrinted = prepared.prompt.split("\n").find(line => line.startsWith("RESPONSE_STRUCTURE "))!;
  const printed = JSON.parse(oldPrinted.slice("RESPONSE_STRUCTURE ".length));
  printed.directory = directory; printed.directorySha256 = sha(JSON.stringify(directory));
  prepared.prompt = prepared.prompt.replace(oldPrinted, () => `RESPONSE_STRUCTURE ${JSON.stringify(printed)}`);
  prepared.promptSha256 = sha(prepared.prompt); prepared.inputBytes = Buffer.byteLength(prepared.prompt);
  prepared.responseTemplate.directory = directory; prepared.responseTemplate.directorySha256 = sha(JSON.stringify(directory));
  const next = f.next("scientific-after-real-different-directory", "scientific_repair"); f.prepare(next);
  assert.equal(next.preparedInput!.responseTemplate.scientificCorrection, undefined);
  const history = f.request(next).rejectedResponseDiagnostic!.scientificRepairHistory!;
  assert.equal(history.latestResponseNativeInput!.nativeInputBinding!.directorySha256, sha(JSON.stringify(directory)));
  assert.equal(history.previousResponses.filter(row => row.nativeInputBinding).length, 0, "An older draft is not silently selected instead.");
});

test("scientific input metadata cannot rewrite an old printed directory, and an unsupported author patch is only a rejected answer", t => {
  const f = fixture(); t.after(() => f.controller.dispose());
  const directory = f.author.preparedInput!.responseTemplate.directory as { artifacts: Array<Record<string, unknown>> };
  directory.artifacts[0].ref = "A999"; f.author.preparedInput!.responseTemplate.directorySha256 = sha(JSON.stringify(directory));
  assert.throws(() => f.prepare(f.scientific), /saved prompt/);
  const g = fixture(); t.after(() => g.controller.dispose());
  g.author.response = JSON.stringify({ scientificPatch: {} }); g.author.responseSha256 = sha(g.author.response);
  assert.equal(rejectedScientificPatchBaseline(g.author, g.session.artifacts), undefined);
});

test("scientific repair gets the exact full answer plus minimal patch once, without changing history or authority", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); const before = structuredClone(f.session);
  const { req, input } = f.prepare(f.scientific), diagnostic = req.rejectedResponseDiagnostic!, history = diagnostic.scientificRepairHistory!;
  assert(history); assert.equal(diagnostic.response, f.format.response); assert.equal(history.previousResponses.length, 1);
  assert.equal(history.previousResponses[0].response, f.author.response);
  assert.deepEqual(history.previousResponses[0].rejectionIssues, f.author.rejectionIssues);
  assert.deepEqual(diagnostic.rejectionIssues, f.format.rejectionIssues);
  assert(input.prompt.includes(adverse)); assert.equal(input.prompt.split(JSON.stringify(f.author.response)).length - 1, 1);
  assert.equal(input.prompt.split(JSON.stringify(f.format.response)).length - 1, 1);
  assert.equal(history.previousResponses[0].scientificAcceptance, false);
  assert.match(history.notice, /No patch is applied here/);
  assert.deepEqual(req.artifacts, before.artifacts); assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
  assert.equal(req.responseCorrection, undefined, "scientific work is a complete answer, not a mechanical format baseline");
  assert.equal(input.responseTemplate.correctionBaseline, undefined);
  assert.deepEqual(f.request(f.scientific).rejectedResponseDiagnostic, diagnostic, "later validation rederives the exact new prepared diagnostic");
});

test("large new native maintenance science shares complete authorities and diagnostic history without a second risk probe", t => {
  const text = Array.from({ length: 6000 }, (_, index) => sha(`synthetic exact uninterpreted argument ${index}`)).join(" ");
  const f = maintenanceFixture(text); t.after(() => f.controller.dispose());
  const before = structuredClone(f.session), req = { ...f.request(f.current), contextRiskProbeUsed: true };
  const prepared = bindScientificRepairPreparedInput(req, manualResearchProtocol.prepare(req));
  f.impl.checkedPreparedInput(prepared, manualResearchProtocol, req);
  const joint = readScientificRepairPromptSections(prepared.prompt); assert(joint);
  assert.deepEqual(joint.REJECTED_RESPONSE_DIAGNOSTIC, req.rejectedResponseDiagnostic);
  assert.deepEqual(joint.AUTHORITIES, researchContextArtifacts(req).map(artifact => evidenceTextRepresentation(artifact, true)));
  assert.deepEqual(prepared.responseTemplate.scientificRepairContextEncoding, scientificRepairContextBinding(joint));
  const originalTemplate = Object.fromEntries(Object.entries(prepared.responseTemplate)
    .filter(([key]) => !["canonicalContentSchema", "scientificRepairDiagnostics", "scientificRepairContextEncoding"].includes(key)));
  const responseLine = prepared.prompt.split("\n").find(value => value.startsWith("RESPONSE_STRUCTURE "))!;
  assert.deepEqual(JSON.parse(responseLine.slice("RESPONSE_STRUCTURE ".length)), originalTemplate,
    "the entire literal authoring schema and guidance remain unencoded and unchanged");
  const manifestLine = prepared.prompt.split("\n").find(value => value.startsWith("READ_MANIFEST "))!;
  assert.deepEqual(JSON.parse(manifestLine.slice("READ_MANIFEST ".length)).map((row: { id: string }) => row.id), prepared.readArtifactIds);
  assert(prepared.inputBytes <= 584000); assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
  assert.notEqual(prepared.contextAdmission?.mode, "bounded_risk_probe");
  assert.notEqual(prepared.contextAdmission?.mode, "bounded_stage_continuation");
  assert.notEqual(prepared.contextAdmission?.mode, "bounded_same_stage_correction");
  assert.equal(req.stageContinuation, undefined); assert.equal(req.responseCorrection, undefined);
  assert.equal(prepared.prompt.split(`\n${SCIENTIFIC_REPAIR_CONTEXT_LABEL} `).length - 1, 1);
  assert.equal(prepared.prompt.split("\nREJECTED_RESPONSE_DIAGNOSTIC ").length - 1, 0);
  const prefix = responseCorrectionGuidance(req, prepared.prompt, prepared.responseTemplate).join("\n\n");
  assert(prepared.prompt.startsWith(`${prefix}\n\n`));
  assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
  for (const row of [f.author, f.format, f.scientific, f.last]) {
    const encoded = JSON.stringify(joint.REJECTED_RESPONSE_DIAGNOSTIC);
    assert.equal(encoded.split(JSON.stringify(row.response)).length - 1, 1, "each exact rejected response occurs once in the diagnostic, never a nested prepared history");
  }
  assert.doesNotThrow(() => assertScientificRepairDiagnosticPrompt(req, prepared.prompt, prepared.responseTemplate));
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, prepared.prompt, {}));
  assert.throws(() => assertScientificRepairDiagnosticPrompt({ ...req, rejectedResponseDiagnostic: undefined }, prepared.prompt, prepared.responseTemplate));
  assert.throws(() => assertScientificRepairDiagnosticPrompt({ ...req, rejectedResponseDiagnostic: undefined }, prepared.prompt, {}));
  assert.throws(() => assertScientificRepairDiagnosticPrompt({ ...req, kind: "format_repair" }, prepared.prompt, prepared.responseTemplate));
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, prepared.prompt,
    { ...prepared.responseTemplate, scientificRepairContextEncoding: { ...scientificRepairContextBinding(joint), sha256: "0".repeat(64) } }));
  const line = prepared.prompt.split("\n").find(value => value.startsWith(`${SCIENTIFIC_REPAIR_CONTEXT_LABEL} `))!;
  for (const conflict of [line, `AUTHORITIES {}`, `REJECTED_RESPONSE_DIAGNOSTIC {}`])
    assert.throws(() => assertScientificRepairDiagnosticPrompt(req, `${prepared.prompt}\n${conflict}`, prepared.responseTemplate));
  const altered = structuredClone(joint); (altered.AUTHORITIES[0] as Record<string, unknown>).id = "foreign-authority";
  const different = prepared.prompt.replace(line, `${SCIENTIFIC_REPAIR_CONTEXT_LABEL} ${JSON.stringify({ format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: altered })}`);
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, different,
    { ...prepared.responseTemplate, scientificRepairContextEncoding: scientificRepairContextBinding(altered) }), "rehashed shared data cannot omit or replace frozen authorities");
  const incomplete = prepared.prompt.replace(line, `${SCIENTIFIC_REPAIR_CONTEXT_LABEL} ${JSON.stringify({ format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: { AUTHORITIES: joint.AUTHORITIES } })}`);
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, incomplete, prepared.responseTemplate));
  const foreignVersion = prepared.prompt.replace(line, line.replace(LOSSLESS_CONTEXT_FORMAT, "autophysicist.lossless-context.v6"));
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, foreignVersion, prepared.responseTemplate));
});

test("v2 joint template keeps an exact literal author form and refuses missing, changed or ambiguous full-template representations", t => {
  const f = maintenanceFixture(); t.after(() => f.controller.dispose());
  const { req, input } = f.prepare(f.current);
  assert.equal(readScientificRepairPromptSections(input.prompt), null, "small historical literal preparation stays literal");
  const lines = input.prompt.split("\n"), responseLine = lines.find(line => line.startsWith("RESPONSE_STRUCTURE "))!;
  const response = JSON.parse(responseLine.slice("RESPONSE_STRUCTURE ".length));
  const sections = { AUTHORITIES: researchContextArtifacts(req).map(artifact => evidenceTextRepresentation(artifact, true)),
    REJECTED_RESPONSE_DIAGNOSTIC: req.rejectedResponseDiagnostic as unknown as Record<string, unknown>, RESPONSE_STRUCTURE: response };
  const jointLine = `${SCIENTIFIC_REPAIR_CONTEXT_LABEL} ${JSON.stringify({ format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: sections })}`;
  const authorLine = `${SCIENTIFIC_REPAIR_AUTHORING_LABEL} ${JSON.stringify(scientificRepairAuthoringProjection(response))}`;
  const prompt = lines.map(line => line.startsWith("AUTHORITIES ") ? jointLine
    : line.startsWith("REJECTED_RESPONSE_DIAGNOSTIC ") ? SCIENTIFIC_REPAIR_DIAGNOSTIC_LOCATION
    : line === responseLine ? authorLine : line).join("\n");
  const template = { ...input.responseTemplate, scientificRepairContextEncoding: scientificRepairContextBinding(sections) };
  assert.equal(template.scientificRepairContextEncoding.schemaVersion, "v4-scientific-repair-joint-context-v2");
  assert.deepEqual(readScientificRepairPromptSections(prompt), sections);
  assert.doesNotThrow(() => assertScientificRepairDiagnosticPrompt(req, prompt, template));
  assert.doesNotThrow(() => responseCorrectionGuidance(req, prompt));
  for (const altered of [prompt.replace(`${authorLine}\n`, ""), `${prompt}\n${authorLine}`, `${prompt}\n${responseLine}`,
    prompt.replace(authorLine, `${SCIENTIFIC_REPAIR_AUTHORING_LABEL} {"wireShape":{}}`)])
    assert.throws(() => assertScientificRepairDiagnosticPrompt(req, altered, template), /projection/);
  const changed = structuredClone(sections); changed.RESPONSE_STRUCTURE.directorySha256 = sha("another frozen directory");
  const rewritten = prompt.replace(jointLine, () =>
    `${SCIENTIFIC_REPAIR_CONTEXT_LABEL} ${JSON.stringify({ format: LOSSLESS_CONTEXT_FORMAT, mode: "plain", data: changed })}`);
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, rewritten,
    { ...template, scientificRepairContextEncoding: scientificRepairContextBinding(changed) }), /diagnostic history/,
  "a changed complete template cannot be authorized merely by rehashing the joint envelope");
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, prompt,
    { ...template, scientificRepairContextEncoding: { ...template.scientificRepairContextEncoding, schemaVersion: "v4-scientific-repair-joint-context-v1" } }));
  assert.deepEqual(f.current.preparedInput, input, "constructing a new representation never rewrites an old prepared request");
  assert.equal(f.calls(), 0);
});

test("another malformed scientific answer retains the original full argument, exact patch and all errors", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific);
  const malformed = '{"analysis":{"derivation":"' + "Synthetic malformed scientific re-answer; no new evidence. ".repeat(30) + '}}';
  f.reject(f.scientific, malformed, ["The scientific answer is not valid JSON; no scientific fields were accepted."]);
  const next = f.next("second-scientific-repair", "scientific_repair"), before = structuredClone(f.session);
  const { req, input } = f.prepare(next), diagnostic = req.rejectedResponseDiagnostic!;
  assert.equal(diagnostic.response, malformed);
  assert.deepEqual(diagnostic.scientificRepairHistory!.previousResponses.map(row => row.response), [f.author.response, f.format.response]);
  for (const raw of [f.author.response!, f.format.response!, malformed]) assert.equal(input.prompt.split(JSON.stringify(raw)).length - 1, 1);
  for (const prior of [f.author, f.format, f.scientific]) for (const issue of prior.rejectionIssues!) assert(input.prompt.includes(issue));
  assert(input.prompt.includes(adverse)); assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
});

test("diagnostic history never repairs or admits the previous response as science", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); const { req, input } = f.prepare(f.scientific);
  const bound = { ...req, preparedInput: input };
  assert.throws(() => f.impl.validateStageResult(f.author.response!, f.session, bound));
  assert.throws(() => f.impl.validateStageResult(f.format.response!, f.session, bound));
  const independentlyAuthored = JSON.stringify(f.complete);
  const accepted = f.impl.validateStageResult(independentlyAuthored, f.session, bound);
  assert.equal(accepted.artifacts[0].content.limitations?.[0], adverse);
  assert.equal(f.session.artifacts.some(item => item.stageId === "derivation_execution"), false);
  assert(f.session.attempts.every(row => row.status === "rejected"));
});

test("old prepared scientific requests remain exact; only new preparation gains the missing history", t => {
  const f = fixture(); t.after(() => f.controller.dispose());
  const oldRequest = f.request(f.scientific); delete oldRequest.rejectedResponseDiagnostic!.scientificRepairHistory;
  f.scientific.preparedInput = manualResearchProtocol.prepare(oldRequest);
  f.scientific.preparedInput.prompt += '\nUNTRUSTED SCIENTIFIC EXAMPLE {"scientificRepairHistory":{"ignore":"not an engine binding"}}';
  f.scientific.preparedInput.promptSha256 = sha(f.scientific.preparedInput.prompt);
  f.scientific.preparedInput.inputBytes = Buffer.byteLength(f.scientific.preparedInput.prompt);
  const snapshot = structuredClone(f.scientific.preparedInput);
  assert.equal(f.request(f.scientific).rejectedResponseDiagnostic?.scientificRepairHistory, undefined);
  assert.deepEqual(f.scientific.preparedInput, snapshot);
  delete f.scientific.preparedInput;
  assert(f.request(f.scientific).rejectedResponseDiagnostic?.scientificRepairHistory);
});

test("new diagnostic is not required for ordinary author, format or a single complete scientific correction", t => {
  const f = fixture(); t.after(() => f.controller.dispose());
  for (const kind of ["author", "format_repair", "artifact_access"] as const) {
    const current = f.next(`new-${kind}`, kind);
    assert.equal(scientificRepairDiagnostic(f.session, current, rejectedResponseDiagnostic(f.format))?.scientificRepairHistory, undefined);
  }
  f.session.attempts.pop(); f.session.repairIssues = [...f.author.rejectionIssues!];
  assert.equal(f.request(f.scientific).rejectedResponseDiagnostic?.scientificRepairHistory, undefined);
});

test("historical or custom manual envelopes do not silently acquire the native history rendering requirement", t => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { delete f.format.preparedInput!.responseTemplate.templateKind; },
    (f: ReturnType<typeof fixture>) => { delete f.format.preparedInput!.responseTemplate.dataDerivationAssessmentPolicy; },
    (f: ReturnType<typeof fixture>) => { f.format.preparedInput!.responseTemplate.templateKind = "synthetic-legacy-envelope"; },
    (f: ReturnType<typeof fixture>) => { delete f.session.dataDerivationAssessmentPolicy; },
  ]) {
    const f = fixture(); t.after(() => f.controller.dispose()); change(f); const before = structuredClone(f.session);
    assert.equal(f.request(f.scientific).rejectedResponseDiagnostic?.scientificRepairHistory, undefined);
    assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
  }
});

test("an already marked native history cannot downgrade itself to a legacy capability or non-native preparation", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); const { req, input } = f.prepare(f.scientific);
  const legacy = { ...input, responseTemplate: { templateKind: "synthetic-legacy-envelope" } };
  assert.throws(() => bindScientificRepairPreparedInput(req, legacy), /Scientific correction diagnostic history/);
  delete f.format.preparedInput!.responseTemplate.templateKind;
  assert.throws(() => f.request(f.scientific), /Scientific correction diagnostic history/);
});

test("a new prepared history marker cannot silently fall back to latest-only when its derivation becomes unavailable", t => {
  const changes: Array<[string, (f: ReturnType<typeof fixture>) => void]> = [
    ["feedback removed", f => { f.session.repairIssues = []; }],
    ["source response no longer rejected", f => { f.format.status = "accepted"; }],
    ["source now a different input", f => { f.format.inputFingerprint = sha("foreign-input"); }],
    ["source moved to a different stage", f => { f.format.stageId = "data_contract"; }],
    ["source disappeared", f => { f.session.attempts = []; }],
    ["source chain now has only a complete original", f => { f.session.attempts = [f.author]; f.session.repairIssues = [...f.author.rejectionIssues!]; }],
  ];
  for (const [label, change] of changes) {
    const f = fixture(); t.after(() => f.controller.dispose()); f.prepare(f.scientific); change(f);
    assert.throws(() => f.request(f.scientific), /Scientific correction diagnostic history/, label);
  }
});

test("the prepared engine marker binds its exact session, attempt, history hash and fields", t => {
  for (const change of [{ sessionId: "foreign-session" }, { attemptId: "foreign-attempt" }, { historySha256: sha("other-history") },
    { schemaVersion: "other-version" }, { extra: "not-an-engine-field" }]) {
    const f = fixture(); t.after(() => f.controller.dispose()); const { req, input } = f.prepare(f.scientific);
    const template = { ...input.responseTemplate, scientificRepairDiagnostics: { ...input.responseTemplate.scientificRepairDiagnostics as object, ...change } };
    assert.throws(() => assertScientificRepairDiagnosticPrompt(req, input.prompt, template), /Scientific correction diagnostic history/);
    f.scientific.preparedInput!.responseTemplate = template;
    assert.throws(() => f.request(f.scientific), /Scientific correction diagnostic history/);
  }
});

test("changed original response, prompt, bytes, provider, subject or format baseline cannot join the chain", t => {
  const changes: Array<[string, (f: ReturnType<typeof fixture>) => void]> = [
    ["original raw hash", f => { f.author.response += "altered"; }],
    ["original prompt hash", f => { f.author.preparedInput!.prompt += "altered"; }],
    ["original bytes", f => { f.author.preparedInput!.inputBytes++; }],
    ["original model", f => { f.author.modelId = "foreign-model"; }],
    ["original subject", f => { f.author.subject = { kind: "research_target", artifactId: "foreign-target" }; }],
    ["original provider", f => { f.author.preparedInput!.maxOutputTokens--; }],
    ["baseline identity", f => { (f.format.preparedInput!.responseTemplate.correctionBaseline as Record<string, unknown>).sourceAttemptId = "foreign-answer"; }],
    ["baseline response hash", f => { (f.format.preparedInput!.responseTemplate.correctionBaseline as Record<string, unknown>).sourceResponseSha256 = sha("foreign-answer"); }],
    ["baseline source removed", f => { f.session.attempts.shift(); }],
    ["original input fingerprint", f => { f.author.inputFingerprint = sha("foreign-input"); }],
  ];
  for (const [label, change] of changes) {
    const f = fixture(); t.after(() => f.controller.dispose()); change(f);
    assert.throws(() => f.request(f.scientific), /Scientific correction diagnostic history/, label);
    assert.equal(f.calls(), 0);
  }
});

test("an intervening accepted, material-reading or other-stage attempt is never silently imported", t => {
  for (const status of ["accepted", "reading_recorded", "tool_requested"] as const) {
    const f = fixture(); t.after(() => f.controller.dispose()); f.author.status = status;
    assert.throws(() => f.request(f.scientific), /Scientific correction diagnostic history/);
  }
  const f = fixture(); t.after(() => f.controller.dispose()); f.author.stageId = "data_intake_validation";
  assert.throws(() => f.request(f.scientific), /Scientific correction diagnostic history/);
});

test("prepared prompts cannot omit the exact history or change its session, target, current error or authority binding", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); const { req, input } = f.prepare(f.scientific);
  assert.doesNotThrow(() => assertScientificRepairDiagnosticPrompt(req, input.prompt));
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, "Only the latest short patch was retained."), /diagnostic history/);
  for (const mutate of [
    (r: V4ProviderRequest) => { r.sessionId = "foreign-session"; },
    (r: V4ProviderRequest) => { r.inputFingerprint = sha("foreign-input"); },
    (r: V4ProviderRequest) => { r.repairIssues = ["different error"]; },
    (r: V4ProviderRequest) => { r.artifacts = []; },
    (r: V4ProviderRequest) => { r.rejectedResponseDiagnostic!.scientificRepairHistory!.previousResponses[0].response += "rewritten"; },
  ]) {
    const copy = { ...req, artifacts: structuredClone(req.artifacts), rejectedResponseDiagnostic: structuredClone(req.rejectedResponseDiagnostic) };
    mutate(copy); assert.throws(() => assertScientificRepairDiagnosticPrompt(copy, input.prompt), /diagnostic history/);
  }
});

test("history consumes ordinary input bytes and grants no larger continuation limit", t => {
  const f = fixture(); t.after(() => f.controller.dispose()); const { req, input } = f.prepare(f.scientific);
  const source = req.stageContinuation!; assert(source); assert.equal(source.sourceResponse, f.format.response);
  assert.equal(source.sourceResponseSha256, f.format.responseSha256);
  const max = source.baselineInputBytes + source.addedArtifactBytes + STAGE_CONTINUITY_POLICY.maximumAdditionalInstructionBytes
    + Buffer.byteLength(JSON.stringify(source.sourceResponse));
  assert.equal(stageContinuationAdmission(req, input.prompt + "x".repeat(Math.max(1, max - input.inputBytes + 1))), null);
  assert.equal(f.session.stages.derivation_execution.calls.scientific_repair, 0); assert.equal(f.session.totalRequests, 2);
  assert.equal(input.inputBytes, Buffer.byteLength(input.prompt));
});

test("an exact maintenance boundary retains the full rejected argument and every intermediate raw reply without new authority or capacity credit", t => {
  const f = maintenanceFixture(); t.after(() => f.controller.dispose());
  assert(Buffer.byteLength(f.author.response!) >= 60720);
  assert.notEqual(f.current.inputFingerprint, f.last.inputFingerprint);
  assert.equal(maintenanceStageRecoverySourceMatches(f.session, f.current, f.last), true);
  const saved = structuredClone(f.session), { req, input } = f.prepare(f.current);
  const diagnostic = req.rejectedResponseDiagnostic!, history = diagnostic.scientificRepairHistory!;
  assert(history); assert.equal(diagnostic.response, f.last.response);
  assert.deepEqual(history.previousResponses.map(row => row.response), [f.author.response, f.format.response, f.scientific.response]);
  assert.deepEqual(history.previousResponses.map(row => row.attemptId), [f.author.id, f.format.id, f.scientific.id]);
  assert(history.previousResponses.every(row => row.scientificAcceptance === false && row.status === "rejected_unvalidated"));
  assert(history.previousResponses.every(row => !Object.hasOwn(row, "preparedInput") && !Object.hasOwn(row, "scientificRepairHistory")));
  assert.equal(JSON.stringify(diagnostic).split(JSON.stringify(f.author.response)).length - 1, 1,
    "the new diagnostic presents each earlier raw answer only once");
  const downgrade = saved.artifacts.at(-1)!;
  assert.equal(downgrade.kind, "workflow_downgrade");
  assert.equal(JSON.stringify(downgrade.content).split(JSON.stringify(f.author.response)).length - 1, 1,
    "the immutable earlier downgrade retains its independently recorded original diagnostic");
  assert.equal(input.prompt.split(JSON.stringify(f.author.response)).length - 1, 2,
    "the complete frozen downgrade plus the new diagnostic are two explicit sources, not a recursively expanded history");
  assert.equal(req.stageContinuation, undefined, "maintenance history does not bridge input-capacity credit");
  assert.equal(req.responseCorrection, undefined, "maintenance scientific work is a new answer, not applying the old patch");
  assert.deepEqual(req.artifacts, saved.artifacts); assert.deepEqual(f.session, saved); assert.equal(f.calls(), 0);
  assert.deepEqual(f.request(f.current).rejectedResponseDiagnostic, diagnostic);
  assert.equal(input.inputBytes, Buffer.byteLength(input.prompt));
});

test("a marked maintenance history rejects altered receipts, original bytes and unrelated rejected chains", t => {
  const changes: Array<[string, (f: ReturnType<typeof maintenanceFixture>) => void]> = [
    ["receipt old fingerprint", f => { f.session.maintenanceStageRecoveries![0].sourceInputFingerprint = sha("unrelated-old-input"); }],
    ["receipt source response hash", f => { f.session.maintenanceStageRecoveries![0].sourceResponseSha256 = sha("unrelated-old-answer"); }],
    ["receipt source identity", f => { f.session.maintenanceStageRecoveries![0].sourceAttemptId = f.format.id; }],
    ["foreign session", f => { f.session.maintenanceStageRecoveries![0].sessionId = "v4-other-session"; }],
    ["changed original full answer", f => { f.author.response += "changed original adverse proof"; }],
    ["another original stage", f => { f.author.stageId = "derivation_plan"; }],
    ["accepted original rather than rejected", f => { f.author.status = "accepted"; }],
    ["different original input", f => { f.author.inputFingerprint = sha("unrelated-original"); }],
    ["intervening unrelated attempt", f => { f.session.attempts.push({ ...f.last, id: "unrelated-intervening", stageId: "derivation_review" }); }],
  ];
  for (const [label, change] of changes) {
    const f = maintenanceFixture(); t.after(() => f.controller.dispose()); f.prepare(f.current); change(f);
    assert.throws(() => f.request(f.current), /Scientific correction diagnostic history/, label);
    assert.equal(f.calls(), 0);
  }
});

test("maintenance does not retrofit diagnostic history into an already frozen unmarked prepared request", t => {
  const f = maintenanceFixture(); t.after(() => f.controller.dispose());
  const old = f.request(f.current); delete old.rejectedResponseDiagnostic!.scientificRepairHistory;
  f.current.preparedInput = manualResearchProtocol.prepare(old);
  const before = structuredClone(f.current.preparedInput);
  assert.equal(f.request(f.current).rejectedResponseDiagnostic?.scientificRepairHistory, undefined);
  assert.deepEqual(f.current.preparedInput, before); assert.equal(f.calls(), 0);
});

test("a subsequent maintenance format correction uses the new input identity without importing the old scientific history again", t => {
  const f = maintenanceFixture(); t.after(() => f.controller.dispose()); f.prepare(f.current);
  f.reject(f.current, JSON.stringify({ reason: "New synthetic answer needs its own format repair." }), ["New scientific answer lacks analysis."]);
  const format = f.next("maintenance-format", "format_repair"), latest = rejectedResponseDiagnostic(f.current)!;
  assert.equal(format.inputFingerprint, f.current.inputFingerprint);
  assert.notEqual(format.inputFingerprint, f.last.inputFingerprint);
  const before = structuredClone(f.session);
  assert.deepEqual(scientificRepairDiagnostic(f.session, format, latest), latest);
  assert.equal(latest.scientificRepairHistory, undefined);
  assert.equal(maintenanceStageRecoverySourceMatches(f.session, format, f.last), false);
  assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
});

function maintenanceFormatFixture() {
  const f = maintenanceFixture(); f.prepare(f.current);
  const content = structuredClone(f.complete);
  content.stepResults = [{ ...(content.stepResults as Record<string, unknown>[])[0], planStepId: "unknown-new-step" }];
  const response = JSON.stringify(content);
  f.reject(f.current, response, ["The new scientific answer needs its exact supplied plan-step ID."]);
  f.session.stages.derivation_execution.calls.scientific_repair++;
  f.session.stages.derivation_execution.requests++; f.session.totalRequests++;
  return { ...f, response, correction: f.next("first-maintenance-format", "format_repair") };
}

test("maintenance format receives only the adjacent new scientific response as its same-input baseline despite the old spent format call", t => {
  const f = maintenanceFormatFixture(); t.after(() => f.controller.dispose());
  const before = structuredClone(f.session), source = responseCorrectionSource(f.session, f.correction)!;
  assert(source); assert.equal(f.session.attempts.filter(row => row.kind === "format_repair").length, 1);
  assert.equal(source.sourceAttemptId, f.current.id); assert.equal(source.sourceResponse, f.response);
  assert.equal(source.sourceResponseSha256, f.current.responseSha256);
  assert.equal(source.sourcePromptSha256, f.current.preparedInput!.promptSha256);
  assert.equal(source.inputFingerprint, f.correction.inputFingerprint);
  assert.equal(source.inputFingerprint, f.current.inputFingerprint); assert.notEqual(source.inputFingerprint, f.last.inputFingerprint);
  assert.equal(Object.hasOwn(source, "scientificRepairHistory"), false);
  assert.equal(Object.hasOwn(source, "preparedInput"), false);
  const { req, input } = f.prepare(f.correction);
  assert.deepEqual(req.responseCorrection, source);
  assert.equal(req.rejectedResponseDiagnostic!.attemptId, f.current.id);
  assert.equal(req.rejectedResponseDiagnostic!.scientificRepairHistory, undefined);
  assert.equal((input.responseTemplate.correctionBaseline as Record<string, unknown>).sourceAttemptId, f.current.id);
  assert.equal((input.responseTemplate.correctionBaseline as Record<string, unknown>).sourceResponseSha256, f.current.responseSha256);
  assert.equal(input.responseTemplate.scientificRepairDiagnostics, undefined);
  assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
});

test("maintenance format cannot borrow a second slot, an old prepared format, foreign identity or a tampered grant", t => {
  const changes: Array<[string, (f: ReturnType<typeof maintenanceFormatFixture>) => void]> = [
    ["foreign source fingerprint", f => { f.current.inputFingerprint = sha("another-scientific-input"); }],
    ["foreign current fingerprint", f => { f.correction.inputFingerprint = sha("another-correction-input"); }],
    ["different source subject", f => { f.current.subject = { kind: "research_target", artifactId: "foreign-target" }; }],
    ["different current subject", f => { f.correction.subject = { kind: "research_target", artifactId: "foreign-target" }; }],
    ["different source model", f => { f.current.modelId = "another-model"; }],
    ["different current model", f => { f.correction.modelId = "another-model"; }],
    ["changed source response", f => { f.current.response += "changed"; }],
    ["changed source prompt", f => { f.current.preparedInput!.prompt += "changed"; }],
    ["changed grant fingerprint", f => { f.session.maintenanceStageRecoveries![0].sourceInputFingerprint = sha("other-input"); }],
    ["changed grant allowance", f => { f.session.maintenanceStageRecoveries![0].additionalCalls.format_repair = 2 as 1; }],
    ["second format", f => { const first = f.next("already-used-maintenance-format", "format_repair");
      f.session.attempts.push({ ...first, status: "rejected", response: '{"patch":{}}', responseSha256: sha('{"patch":{}}'),
        error: "Synthetic first maintenance format was rejected.", preparedInput: structuredClone(f.current.preparedInput) });
      f.session.stages.derivation_execution.calls.format_repair++; f.session.stages.derivation_execution.requests++; f.session.totalRequests++; }],
  ];
  for (const [label, change] of changes) {
    const f = maintenanceFormatFixture(); t.after(() => f.controller.dispose()); change(f);
    const before = structuredClone(f.session);
    assert.equal(responseCorrectionSource(f.session, f.correction), undefined, label);
    assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
  }
  const f = maintenanceFormatFixture(); t.after(() => f.controller.dispose());
  const oldPrepared = structuredClone(f.format.preparedInput);
  assert.equal(responseCorrectionSource(f.session, f.format), undefined, "the old prepared format cannot use the new maintenance grant");
  assert.deepEqual(f.format.preparedInput, oldPrepared);
});

function secondMaintenanceFixture() {
  const f = maintenanceFormatFixture(); f.prepare(f.correction);
  f.reject(f.correction, JSON.stringify({ patch: { stepResults: { "0": { planStepId: "still-unknown" } } } }),
    ["The first maintenance format correction still used an unknown plan-step identity."]);
  const failed = f.session.stages.derivation_execution;
  failed.calls.format_repair++; failed.requests++; f.session.totalRequests++;
  failed.status = "failed"; failed.reason = "Synthetic first maintenance correction pools exhausted.";
  const issue = { stageId: "derivation_execution", kind: "technical_stop" as const, reason: failed.reason, decisionAttemptId: null };
  f.session.forwardCompletion!.issues.push(issue);
  f.session.artifacts.push({ ...researchFixtureArtifact("workflow_downgrade", { schemaVersion: "v4-forward-downgrade-record-v1", ...issue,
    authoredResponse: null, responseSha256: null, scientificAcceptance: false,
    rejectedResponseDiagnostics: f.session.attempts.map(row => rejectedResponseDiagnostic(row)!) }, "derivation_execution", "derivation_execution:workflow_downgrade:2"), author: "local_mechanical" });
  for (const stageId of ["derivation_review", "calculation_need_check"]) {
    f.session.stages[stageId].status = "not_executed";
    f.session.stages[stageId].reason = "Unavailable accepted prerequisites: derivation_execution. No substituted science or fake pass.";
  }
  f.session.stageId = "programming_plan"; f.session.nextCallKind = "author";
  f.session.repairIssues = []; f.session.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true };
  const beforeSecondGrant = structuredClone(f.session);
  Object.assign(f.session, buildMaintenanceStageRecovery(f.session, 20, REFERENCE_REPAIR_MAINTENANCE_POLICY_ID));
  return { ...f, beforeSecondGrant, firstMaintenanceScientific: f.session.attempts.find(row => row.id === f.current.id)!,
    firstMaintenanceFormat: f.session.attempts.find(row => row.id === f.correction.id)!,
    author: f.session.attempts.find(row => row.id === f.author.id)!,
    current: f.next("second-maintenance-scientific", "scientific_repair") };
}

function thirdMaintenanceFixture() {
  const f = secondMaintenanceFixture(); f.prepare(f.current);
  f.reject(f.current, '{"summary":"Synthetic complete transport but unclosed authored JSON"', ["Authored scientific JSON remains unclosed."]);
  const failed = f.session.stages.derivation_execution;
  failed.calls.scientific_repair++; failed.requests++; f.session.totalRequests++;
  const format = f.next("second-maintenance-format", "format_repair"); f.prepare(format);
  f.reject(format, JSON.stringify({ ...f.complete, reason: "Synthetic complete format reply retains conditional source findings." }),
    ["The retained conditional source classification requires a scientific reassessment, not a local pass."]);
  failed.calls.format_repair++; failed.requests++; f.session.totalRequests++;
  failed.status = "failed"; failed.reason = "Synthetic second maintenance correction pools and original eight shared requests exhausted.";
  const issue = { stageId: "derivation_execution", kind: "technical_stop" as const, reason: failed.reason, decisionAttemptId: null };
  f.session.forwardCompletion!.issues.push(issue);
  f.session.artifacts.push({ ...researchFixtureArtifact("workflow_downgrade", { schemaVersion: "v4-forward-downgrade-record-v1", ...issue,
    authoredResponse: null, responseSha256: null, scientificAcceptance: false,
    rejectedResponseDiagnostics: f.session.attempts.map(row => rejectedResponseDiagnostic(row)!) }, "derivation_execution", "derivation_execution:workflow_downgrade:3"), author: "local_mechanical" });
  for (const stageId of ["derivation_review", "calculation_need_check"]) {
    f.session.stages[stageId].status = "not_executed";
    f.session.stages[stageId].reason = "Unavailable accepted prerequisites: derivation_execution. No substituted science or fake pass.";
  }
  f.session.stageId = "programming_plan"; f.session.nextCallKind = "author"; f.session.repairIssues = [];
  f.session.stageStopBoundary = { afterStageId: "calculation_need_check", paused: true };
  const beforeThirdGrant = structuredClone(f.session);
  Object.assign(f.session, buildMaintenanceStageRecovery(f.session, 30, SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID));
  return { ...f, beforeThirdGrant, previousScience: f.session.attempts.find(row => row.id === f.current.id)!,
    previousFormat: f.session.attempts.find(row => row.id === format.id)!, current: f.next("third-maintenance-scientific", "scientific_repair") };
}

test("third independent maintenance preserves all eight exact rejected replies and cannot replace any prior boundary", t => {
  const f = thirdMaintenanceFixture(); t.after(() => f.controller.dispose());
  const before = structuredClone(f.session), request = f.request(f.current), diagnostic = request.rejectedResponseDiagnostic!;
  const history = diagnostic.scientificRepairHistory!; assert(history);
  assert.equal(f.session.maintenanceStageRecoveries!.length, 3); assert.equal(f.session.attempts.length, 8);
  assert.deepEqual([...history.previousResponses.map(row => row.response), diagnostic.response], f.session.attempts.map(row => row.response));
  assert.equal(history.previousResponses[0].response, f.author.response);
  assert.equal(history.previousResponses.at(-1)!.response, f.previousScience.response);
  assert.equal(diagnostic.response, f.previousFormat.response);
  assert(history.previousResponses.every(row => row.scientificAcceptance === false && row.status === "rejected_unvalidated"
    && !Object.hasOwn(row, "preparedInput") && !Object.hasOwn(row, "scientificRepairHistory")));
  assert.equal(request.stageContinuation, undefined); assert.equal(request.responseCorrection, undefined);
  for (let index = 0; index < 3; index++) {
    const corrupted = structuredClone(f.session); corrupted.maintenanceStageRecoveries![index].sourcePreparedInputSha256 = sha(`changed boundary ${index}`);
    const attempt = { ...f.current, inputFingerprint: fingerprintForSession(corrupted) };
    const result = scientificRepairDiagnostic(corrupted, attempt, rejectedResponseDiagnostic(corrupted.attempts.at(-1)!, corrupted.repairIssues));
    assert.equal(result?.scientificRepairHistory, undefined, `bad receipt ${index} cannot authorize cross-boundary history`);
  }
  const input = bindScientificRepairPreparedInput(request, manualResearchProtocol.prepare(request));
  assertScientificRepairDiagnosticPrompt(request, input.prompt, input.responseTemplate);
  assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
});

test("two independently authorized maintenance boundaries recover every exact earlier answer through their own frozen input views", t => {
  const f = secondMaintenanceFixture(); t.after(() => f.controller.dispose()); const before = structuredClone(f.session);
  const expected = f.session.attempts.map(row => row.response), { req, input } = f.prepare(f.current);
  const diagnostic = req.rejectedResponseDiagnostic!, history = diagnostic.scientificRepairHistory!;
  assert.equal(f.session.maintenanceStageRecoveries!.length, 2);
  assert.notEqual(f.current.inputFingerprint, f.firstMaintenanceScientific.inputFingerprint);
  assert.notEqual(f.firstMaintenanceScientific.inputFingerprint, f.author.inputFingerprint);
  assert.equal(diagnostic.response, f.firstMaintenanceFormat.response);
  assert.deepEqual([...history.previousResponses.map(row => row.response), diagnostic.response], expected);
  assert.equal(history.previousResponses[0].response, f.author.response);
  assert(history.previousResponses.every(row => row.scientificAcceptance === false && !Object.hasOwn(row, "preparedInput")
    && !Object.hasOwn(row, "scientificRepairHistory")));
  for (const raw of expected) assert.equal(JSON.stringify(diagnostic).split(JSON.stringify(raw)).length - 1, 1);
  assert.deepEqual(f.session, before); assert.equal(f.calls(), 0);
  assert.equal(req.stageContinuation, undefined); assert.equal(req.responseCorrection, undefined);
  assert.equal(input.inputBytes, Buffer.byteLength(input.prompt));
  assert.deepEqual(f.request(f.current).rejectedResponseDiagnostic, diagnostic);
});

test("two-grant history rejects alterations at either boundary without rewriting previously prepared markers", t => {
  for (const grantIndex of [0, 1]) {
    const f = secondMaintenanceFixture(); t.after(() => f.controller.dispose()); f.prepare(f.current);
    const oldPrompt = structuredClone(f.firstMaintenanceScientific.preparedInput);
    f.session.maintenanceStageRecoveries![grantIndex].sourcePreparedInputSha256 = sha(`foreign-grant-${grantIndex}`);
    assert.throws(() => f.request(f.current), /Scientific correction diagnostic history/);
    assert.deepEqual(f.firstMaintenanceScientific.preparedInput, oldPrompt); assert.equal(f.calls(), 0);
  }
  const f = secondMaintenanceFixture(); t.after(() => f.controller.dispose());
  const oldPrompt = structuredClone(f.firstMaintenanceScientific.preparedInput);
  assert.throws(() => f.request(f.firstMaintenanceScientific), /Scientific correction diagnostic history/,
    "a historical marked request is not silently rederived against the newer grant's view");
  assert.deepEqual(f.firstMaintenanceScientific.preparedInput, oldPrompt);
});

test("the second maintenance format uses only its newest scientific baseline and cannot reuse that format window", t => {
  const f = secondMaintenanceFixture(); t.after(() => f.controller.dispose()); f.prepare(f.current);
  f.reject(f.current, JSON.stringify({ ...f.complete, reason: "Second maintenance synthetic scientific answer." }), ["New answer still needs a mechanical correction."]);
  f.session.stages.derivation_execution.calls.scientific_repair++; f.session.stages.derivation_execution.requests++; f.session.totalRequests++;
  const format = f.next("second-maintenance-format", "format_repair"), source = responseCorrectionSource(f.session, format)!;
  assert(source); assert.equal(source.sourceAttemptId, f.current.id); assert.equal(source.sourceResponse, f.current.response);
  assert.equal(source.inputFingerprint, format.inputFingerprint); assert.notEqual(source.inputFingerprint, f.firstMaintenanceScientific.inputFingerprint);
  const { req, input } = f.prepare(format);
  assert.equal(req.rejectedResponseDiagnostic?.scientificRepairHistory, undefined);
  assert.equal((input.responseTemplate.correctionBaseline as Record<string, unknown>).sourceAttemptId, f.current.id);
  assert.equal(responseCorrectionSource(f.session, f.firstMaintenanceFormat), undefined);
  f.reject(format, '{"patch":{}}', ["The second maintenance format response remains invalid."]);
  const duplicate = f.next("forbidden-extra-maintenance-format", "format_repair");
  assert.equal(responseCorrectionSource(f.session, duplicate), undefined); assert.equal(f.calls(), 0);
});
