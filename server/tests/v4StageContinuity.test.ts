/** Synthetic immutable-history and transport tests. No scientific task or live provider is run. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { fingerprintForSession, manualProviderHash, subjectForSession } from "../src/v4/contract.js";
import { CONTEXT_ADMISSION_BINDING, validInputAdmission } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { recoverContextInput, CONTEXT_READING_KIND, CONTEXT_READING_VERSION, materializeContextReading } from "../src/v4/contextEvidenceReading.js";
import { stageContinuationSource } from "../src/v4/stageContinuationSource.js";
import { stageContinuationAdmission, stageContinuationGuidance, validStageContinuationAdmission } from "../src/v4/stageContinuityAdmission.js";
import { STAGE_CONTINUITY_BINDING, STAGE_CONTINUITY_POLICY, hasStageContinuityPolicy } from "../src/v4/stageContinuityPolicy.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { workspaceToolCapability, workspaceToolReceiptBinding, parseWorkspaceToolRequest, validateWorkspaceToolReceipts } from "../src/v4/workspaceToolRequests.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4Controller } from "../src/v4/controller.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { prepareFullTextReading, materializeFullTextReading, FULL_TEXT_READING_KIND } from "../src/v4/fullTextReading.js";
import { validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { verifyAutomaticInput, automaticModelBinding, dispatchAutomaticOnce } from "../src/v4/automaticTransport.js";
import { researchFixtureArtifact as artifact, researchFixtureReceipt } from "./helpers/v4ResearchFixture.js";
import { fixture as fullTextFixture, admitted as admitFullTextFixture } from "./helpers/v4FullTextResourceFixture.js";
import type { V4Attempt, V4PendingWorkspaceTool, V4ProviderRequest, V4Session } from "../src/v4/types.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const model = "synthetic-stage-continuity";
function snapshot(): V4Session {
  const provider = fixedManualProvider(model);
  return {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: "v4-stage-continuity-test", revision: 0,
    definitionSha256: sha("synthetic-definition"), workflowVersion: "v4-forward-v1", artifactProtocolVersion: "v1", budgetVersion: "v1",
    createdAt: 1, lastObservedAt: 1, deadlineAt: 10000, status: "ready", stageId: "evidence_synthesis",
    stageProtocolId: manualResearchProtocol.id, stageProtocolSha256: manualResearchProtocol.sha256,
    stageContinuityPolicy: { ...STAGE_CONTINUITY_BINDING }, manualProvider: provider, manualProviderSha256: manualProviderHash(provider),
    forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING },
    contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING }, responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING },
    stages: { evidence_synthesis: { status: "active", startedAt: 1, requests: 1, calls: {
      author: 1, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0,
    }, acceptedArtifactIds: [], reason: null } },
    limits: { stageRequests: 8, taskRequests: 100, scientificRepairs: 2, formatRepairs: 1, transportRetries: 2,
      artifactAccess: 4, continuations: 1, stageMs: 5000, taskMs: 10000, requestMs: 1000, retryBackoffMs: 1 },
    totalRequests: 1, usage: { status: "simulated_not_billable_measurement", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [{ ...artifact("source_seed", { synthetic: true, reference: "No actual scientific source." }, "reference_intake", "seed"), author: "user_seed" }],
    attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "artifact_access", nextEligibleAt: 1,
    repairIssues: [], terminal: null,
  };
}
function prepared(prompt: string, responseTemplate: Record<string, unknown> = {}): V4PreparedInput {
  return { ...fixedManualProvider(model), prompt, promptSha256: sha(prompt), inputBytes: Buffer.byteLength(prompt),
    inputTokenUpperBound: Buffer.byteLength(prompt), estimateKind: "utf8_byte_upper_bound", protocolId: "synthetic-only",
    protocolSha256: sha("synthetic-protocol"), readArtifactIds: [], sourceReceipts: [], responseTemplate };
}
function attempt(session: V4Session, id: string, kind: V4Attempt["kind"], status: V4Attempt["status"], promptBytes = 748809): V4Attempt {
  const response = JSON.stringify({ synthetic: true, diagnostic: "Complete answer, not accepted scientific evidence." });
  return { id, commandKey: `command:${id}`, stageId: session.stageId, kind, modelId: model, ownerId: "synthetic-owner", ownerPid: process.pid,
    status, inputFingerprint: fingerprintForSession(session), subject: subjectForSession(session), startedAt: 1, deadlineAt: 1000,
    response, responseSha256: sha(response), error: null, preparedInput: prepared("Synthetic full frozen authority packet. ".padEnd(promptBytes, "A")) };
}
function materialReceipt(source: V4Attempt) {
  const envelope = JSON.parse(source.response!);
  const pending = { ...envelope, schemaVersion: "v4-pending-workspace-tool-v1", attemptId: source.id,
    responseSha256: source.responseSha256 } as V4PendingWorkspaceTool;
  return { ...artifact("external_evidence", { admission: "engine_observed", sourceInputFingerprint: source.inputFingerprint, record: {
    schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", synthetic: true,
    workspaceToolBinding: workspaceToolReceiptBinding(pending, "failed"),
    error: "Synthetic known tool failure; the author can still judge existing evidence, but no source was acquired.",
    notice: "Synthetic observed receipt; no network request or literature claim.",
  } }, source.stageId, "external:synthetic-completed-tool"), author: "local_mechanical" as const };
}
function historyFixture(kind: "tool" | "scientific" | "reading" = "tool") {
  const session = snapshot();
  if (kind === "tool") session.artifacts.push({ ...artifact("external_evidence", { admission: "engine_observed",
    record: contributionEvidencePolicyRecord(true) }, session.stageId, "policy:synthetic-tool"), author: "local_mechanical" });
  if (kind === "reading") {
    const programPackage = { files: [{ path: "main.py", content: "# Synthetic fixture, never executed.\n" }], entryPoint: "main.py", arguments: [],
      requirements: [], inputBindings: [], outputContracts: [{ id: "O1", relativePath: "result.json", kind: "json", claimIds: ["C1"] }], smokeChecks: [] };
    session.artifacts.push(artifact("program_data_preparation", { programPackage }));
    const receipt = researchFixtureReceipt(session.artifacts); receipt.author = "local_mechanical"; session.artifacts.push(receipt);
  }
  const source = attempt(session, "completed-source", "author", kind === "scientific" ? "rejected" : kind === "tool" ? "tool_requested" : "reading_recorded");
  session.attempts.push(source);
  if (kind === "scientific") session.repairIssues = ["Justified synthetic retry_current: correct only the unfinished local argument."];
  if (kind === "tool") {
    source.preparedInput!.readArtifactIds = session.artifacts.map(a => a.id);
    const capability = workspaceToolCapability(session.stageId, session.artifacts, source.preparedInput!.readArtifactIds)!;
    assert(capability); source.preparedInput!.responseTemplate.workspaceToolCapability = capability;
    source.response = JSON.stringify({ schemaVersion: "v4-workspace-tool-request-v1", stageId: session.stageId,
      inputFingerprint: source.inputFingerprint, policyArtifactId: capability.policyArtifactId, policySha256: capability.policySha256,
      tool: "literature_search", queries: [{ id: "synthetic-query", provider: "inspire", query: "Synthetic transport test only" }] });
    source.responseSha256 = sha(source.response);
    const receipt = materialReceipt(source); session.artifacts.push(receipt);
    const completion = { attemptId: source.id, responseSha256: source.responseSha256, receiptArtifactIds: [receipt.id], outcome: "failed" };
    source.workspaceToolCompletion = { outcome: "failed", receiptArtifactIds: [receipt.id], completedAt: 2,
      payloadSha256: artifact("synthetic", completion).sha256 };
    const pending = parseWorkspaceToolRequest(source.response, { ...requestFor(session, source), preparedInput: source.preparedInput });
    assert(pending); validateWorkspaceToolReceipts(pending, "failed", session.artifacts, [receipt.id]);
  }
  if (kind === "reading") {
    const receipt = session.artifacts.at(-1)!, text = '{"q":6}\n';
    const unit = { unitId: sha(JSON.stringify([receipt.id, receipt.sha256, "O1", sha(text)])), artifactId: receipt.id,
      artifactSha256: receipt.sha256, outputId: "O1", sha256: sha(text), bytes: Buffer.byteLength(text) };
    source.preparedInput!.responseTemplate = { templateKind: CONTEXT_READING_VERSION, batchId: "synthetic-batch", units: [unit] };
    source.response = JSON.stringify({ schemaVersion: CONTEXT_READING_VERSION, batchId: "synthetic-batch", inputFingerprint: source.inputFingerprint,
      mode: "author_reading", notes: [{ unitId: unit.unitId, status: "read", findings: "Synthetic exact integer output, not physics.",
        limitations: ["No live science or provider."], excerpts: [{ start: 0, end: 7, text: text.slice(0, 7) }] }] });
    source.responseSha256 = sha(source.response);
    const request = requestFor(session, source);
    const note = materializeContextReading(source.response, { ...request, preparedInput: source.preparedInput })!;
    assert(note); session.artifacts.push(artifact(CONTEXT_READING_KIND, note.content, session.stageId, note.id));
  }
  const current = attempt(session, "follow-up", kind === "scientific" ? "scientific_repair" : "artifact_access", "dispatching");
  current.response = null; current.responseSha256 = null; delete current.preparedInput;
  session.nextCallKind = current.kind;
  return { session, source, current };
}
function requestFor(session: V4Session, current: V4Attempt): V4ProviderRequest {
  const source = stageContinuationSource(session, current);
  return { sessionId: session.id, attemptId: current.id, stageId: current.stageId, kind: current.kind, modelId: current.modelId,
    inputFingerprint: current.inputFingerprint, subject: current.subject, artifacts: session.artifacts, requiredArtifactKinds: [], repairIssues: session.repairIssues,
    signal: new AbortController().signal, manualProvider: session.manualProvider, stageContinuityPolicy: session.stageContinuityPolicy,
    forwardRuntimePolicy: session.forwardRuntimePolicy, responseRecoveryPolicy: session.responseRecoveryPolicy,
    contextRecoveryPolicy: session.contextRecoveryPolicy, contextAdmissionPolicy: session.contextAdmissionPolicy, contextRecoveryLimit: session.contextRecoveryLimit,
    contextRiskProbeUsed: true, remainingReadingBudget: { requests: 7, artifactAccess: 4 }, ...(source ? { stageContinuation: source } : {}) };
}
function prepare(request: V4ProviderRequest, bytes = 779295) {
  const result = recoverContextInput(request, "Complete synthetic authorities. ".padEnd(bytes, "S"),
    { readArtifactIds: request.artifacts.map(a => a.id), sourceReceipts: [], responseTemplate: { synthetic: true } });
  return { ...prepared(result.prompt), ...result.fields };
}

for (const kind of ["tool", "scientific", "reading"] as const)
  test(`completed ${kind} history admits a 779 KB same-stage packet without another risk probe or quota change`, () => {
    const f = historyFixture(kind), before = structuredClone(f.session), request = requestFor(f.session, f.current);
    assert(request.stageContinuation); const input = prepare(request);
    assert.equal(input.contextAdmission?.mode, "bounded_stage_continuation");
    assert.equal(validInputAdmission(input), true); verifyAutomaticInput(input);
    assert.equal(input.contextTokens, 1000000); assert.equal(input.maxOutputTokens, 384000); assert.equal(input.safetyTokens, 32000);
    assert.match(input.contextAdmission!.notice, /not measured tokens or proof of provider fit/);
    assert.deepEqual(f.session, before); assert.deepEqual(request.remainingReadingBudget, { requests: 7, artifactAccess: 4 });
    if (kind === "scientific") {
      assert(input.prompt.includes(JSON.stringify(f.source.response))); assert(input.prompt.includes(JSON.stringify(f.session.repairIssues)));
      assert.equal(request.stageContinuation.sourceResponse, f.source.response);
      assert.deepEqual(request.stageContinuation.addedArtifactIds, []);
    } else assert.equal(request.stageContinuation.sourceResponse, undefined);
  });

test("proof reconstructs the exact pre-material prefix rather than requiring the new material fingerprint to equal the old one", () => {
  const f = historyFixture(), proof = stageContinuationSource(f.session, f.current)!;
  assert(proof); assert.notEqual(f.current.inputFingerprint, f.source.inputFingerprint);
  assert.equal(proof.sourceInputFingerprint, f.source.inputFingerprint); assert.equal(proof.inputFingerprint, f.current.inputFingerprint);
  assert.deepEqual(proof.addedArtifactIds, [f.session.artifacts.at(-1)!.id]);
  assert.equal(proof.addedArtifactBytes, Buffer.byteLength(JSON.stringify(f.session.artifacts.slice(-1))));
  f.session.attempts.push(f.current);
  assert.deepEqual(stageContinuationSource(f.session, f.current), proof, "Reserved and not-yet-reserved preparation derive the same proof.");
});

test("a complete full-text reading note also authorizes its bounded final material judgment", async () => {
  const f = await fullTextFixture({ count: 1, contributionStage: "evidence_synthesis" }); admitFullTextFixture(f);
  const session = { ...snapshot(), id: f.session.id, artifacts: f.session.artifacts };
  const source = attempt(session, "full-text-read", "artifact_access", "reading_recorded"); session.attempts.push(source);
  const request = requestFor(session, source), reading = prepareFullTextReading(request, 1000); assert(reading);
  const fullPrompt = reading.prompt + "S".repeat(748809 - Buffer.byteLength(reading.prompt));
  source.preparedInput = { ...reading, ...prepared(fullPrompt, reading.responseTemplate), readArtifactIds: reading.readArtifactIds, sourceReceipts: reading.sourceReceipts };
  const resources = validatedFullTextResources(session.artifacts);
  const template = reading.responseTemplate as { batchId: string; resources: Array<{ resourceArtifactId: string; files: unknown[] }> };
  source.response = JSON.stringify({ schemaVersion: "v4-full-text-reading-result-v1", batchId: template.batchId, inputFingerprint: source.inputFingerprint,
    notes: template.resources.map(item => {
      const resource = resources.find(r => r.artifact.id === item.resourceArtifactId)!, file = resource.files.find(row => row.fileName === "part.tex")!;
      return { resourceArtifactId: item.resourceArtifactId, coverage: item.files, status: "read_with_limitations", comparison: "Synthetic exact complete reading, not real novelty.",
        unitsAndConventions: "No physical claims in this test.", limitations: ["No real provider or article."],
        evidenceQuotes: [{ fileName: file.fileName, text: file.text }] };
    }) });
  source.responseSha256 = sha(source.response);
  const materialized = materializeFullTextReading(source.response, { ...request, preparedInput: source.preparedInput }); assert(materialized);
  session.artifacts.push(artifact(FULL_TEXT_READING_KIND, materialized.content, session.stageId, materialized.id));
  const current = attempt(session, "final-material-verdict", "artifact_access", "dispatching"), followup = requestFor(session, current);
  assert(followup.stageContinuation);
  const input = prepare(followup); assert.equal(input.contextAdmission?.mode, "bounded_stage_continuation"); assert.equal(validInputAdmission(input), true);
  assert.equal(input.responseTemplate.synthetic, true, "Reading completion now permits a stage judgment; it is not itself a scientific acceptance.");
});

test("an intervening unknown or unfinished provider attempt cannot borrow older completed history", () => {
  for (const status of ["outcome_unknown", "dispatching", "waiting_manual", "response_recorded", "accepted"] as const) {
    const f = historyFixture(); const intervening = attempt(f.session, "intervening", "transport_retry", status);
    f.session.attempts.push(intervening);
    assert.equal(stageContinuationSource(f.session, f.current), undefined, status);
  }
  for (const kind of ["author", "format_repair", "transport_retry", "continuation"] as const) {
    const f = historyFixture(); f.current.kind = kind;
    assert.equal(stageContinuationSource(f.session, f.current), undefined, kind);
  }
});

test("complete history proof rejects altered hashes, missing completion, foreign additions and changed authorities", () => {
  const mutations: Array<[string, (f: ReturnType<typeof historyFixture>) => void]> = [
    ["response hash", f => { f.source.response += "corrupt"; }],
    ["prompt hash", f => { f.source.preparedInput!.prompt += "corrupt"; }],
    ["byte count", f => { f.source.preparedInput!.inputBytes++; }],
    ["missing completion", f => { delete f.source.workspaceToolCompletion; }],
    ["foreign completion ID", f => { f.source.workspaceToolCompletion!.receiptArtifactIds = ["unrelated"]; }],
    ["receipt provenance", f => { f.session.artifacts.at(-1)!.author = "externally_supplied"; }],
    ["new scientific artifact", f => { f.session.artifacts.push(artifact("scientific_rewrite", { synthetic: true })); }],
    ["changed authority content and hash", f => { f.session.artifacts[0] = { ...artifact("source_seed", { synthetic: "changed" }, "reference_intake", "seed"), author: "user_seed" }; }],
    ["changed source subject", f => { f.source.subject = { kind: "source_scope", artifactId: "different" }; }],
    ["changed model", f => { f.source.modelId = "other"; }],
    ["changed capacity", f => { f.source.preparedInput!.maxOutputTokens--; }],
  ];
  for (const [label, mutate] of mutations) {
    const f = historyFixture(); mutate(f); f.current.inputFingerprint = fingerprintForSession(f.session);
    assert.equal(stageContinuationSource(f.session, f.current), undefined, label);
  }
});

test("unhashed content corruption cannot receive a new proof by retaining the old artifact identity", () => {
  for (const index of [0, 1, 2]) {
    const f = historyFixture(); f.session.artifacts[index].content.corrupted = true;
    assert.equal(stageContinuationSource(f.session, f.current), undefined, `corrupt artifact ${index}`);
  }
});

test("unknown or cancelled tool outcomes and tampered completed receipt bindings do not establish continuity", () => {
  for (const outcome of ["outcome_unknown", "cancelled"] as const) {
    const f = historyFixture(); f.source.workspaceToolCompletion!.outcome = outcome;
    assert.equal(stageContinuationSource(f.session, f.current), undefined);
  }
  const corrupt = historyFixture(); corrupt.source.workspaceToolCompletion!.payloadSha256 = sha("wrong completion payload");
  assert.equal(stageContinuationSource(corrupt.session, corrupt.current), undefined);
  const missing = historyFixture(); delete missing.source.preparedInput!.responseTemplate.workspaceToolCapability;
  assert.equal(stageContinuationSource(missing.session, missing.current), undefined);
});

test("reading continuity requires the exact accepted note materialized from the original response, not just its ID", () => {
  for (const mutation of ["finding", "binding", "kind", "stage", "response"] as const) {
    const f = historyFixture("reading"), note = f.session.artifacts.at(-1)!;
    if (mutation === "finding") (note.content.notes as Array<{ findings: string }>)[0].findings = "Changed after reading, not in original API answer.";
    if (mutation === "binding") (note.content.readingBinding as Record<string, unknown>).inputFingerprint = sha("foreign reading");
    if (mutation === "kind") note.kind = "full_text_reading_note";
    if (mutation === "stage") note.stageId = "computation_review";
    if (mutation === "response") { f.source.response = '{"synthetic":"another complete response"}'; f.source.responseSha256 = sha(f.source.response); }
    note.sha256 = artifact(note.kind, note.content, note.stageId, note.id).sha256;
    f.current.inputFingerprint = fingerprintForSession(f.session);
    assert.equal(stageContinuationSource(f.session, f.current), undefined, mutation);
  }
});

test("scientific continuation cannot add evidence, omit feedback, or omit the complete unaccepted answer", () => {
  const f = historyFixture("scientific"), request = requestFor(f.session, f.current);
  assert.throws(() => stageContinuationAdmission(request, "S".repeat(779295)), /complete unaccepted answer and exact feedback/);
  assert.throws(() => stageContinuationAdmission(request, `${JSON.stringify(f.source.response)}\n${"S".repeat(779295)}`), /exact feedback/);
  f.session.repairIssues = []; assert.equal(stageContinuationSource(f.session, f.current), undefined);
  f.session.repairIssues = ["restored synthetic correction"];
  f.session.artifacts.push(materialReceipt(f.source)); f.current.inputFingerprint = fingerprintForSession(f.session);
  assert.equal(stageContinuationSource(f.session, f.current), undefined);
});

test("recursive scientific preparation retains a single complete correction and continuity guidance prefix", () => {
  const f = historyFixture("scientific"), request = requestFor(f.session, f.current), once = prepare(request);
  const twice = recoverContextInput(request, once.prompt, once);
  assert.equal(twice.prompt.length, once.prompt.length, "Recursive preparation must not duplicate the full answer and both guidance prefixes.");
  assert.equal(twice.prompt, once.prompt);
});

test("known provider length rejection never reuses a previous completed source for an oversized send", () => {
  const f = historyFixture(); f.session.contextRecoveryLimit = { stageId: f.session.stageId, inputBytes: 584000,
    attemptId: "length-rejected", receiptSha256: sha("exact length refusal") };
  assert.equal(stageContinuationSource(f.session, f.current), undefined);
  const g = historyFixture(), request = requestFor(g.session, g.current); request.contextRecoveryLimit = f.session.contextRecoveryLimit;
  assert.equal(stageContinuationAdmission(request, "S".repeat(779295)), null);
  assert.throws(() => prepare(request), /No identical provider resend/);
});

test("admission checks the exact growth and 1,168,000-byte boundaries without changing token policy", () => {
  const f = historyFixture(), request = requestFor(f.session, f.current), source = request.stageContinuation!;
  const boundary = source.baselineInputBytes + source.addedArtifactBytes + STAGE_CONTINUITY_POLICY.maximumAdditionalInstructionBytes;
  assert(stageContinuationAdmission(request, "S".repeat(boundary)));
  assert.equal(stageContinuationAdmission(request, "S".repeat(boundary + 1)), null);
  source.baselineInputBytes = 1100000;
  assert(stageContinuationAdmission(request, "S".repeat(1168000)));
  assert.equal(stageContinuationAdmission(request, "S".repeat(1168001)), null);
});

test("request-level proof refuses changed authority, provider, feedback, model and category", () => {
  const mutations: Array<(r: V4ProviderRequest) => void> = [
    r => { r.stageContinuation!.authoritySha256 = sha("wrong authority"); },
    r => { r.stageContinuation!.providerSha256 = sha("wrong provider"); },
    r => { r.stageContinuation!.sourceAttemptId = r.attemptId; },
    r => { r.stageContinuation!.sourcePromptSha256 = "bad"; },
    r => { r.stageContinuation!.inputFingerprint = sha("new inputs"); },
    r => { r.modelId = "another-model"; },
    r => { r.kind = "transport_retry"; },
    r => { r.repairIssues.push("new unsaved feedback"); },
    r => { r.manualProvider = { ...r.manualProvider!, maxOutputTokens: 123 }; },
  ];
  for (const mutate of mutations) {
    const f = historyFixture(), request = requestFor(f.session, f.current); mutate(request);
    assert.throws(() => stageContinuationAdmission(request, "S".repeat(779295)), /differs from the exact completed source/);
  }
});

test("wire metadata requires exact mode, policy, byte count and mutually exclusive correction proofs", () => {
  const f = historyFixture(), input = prepare(requestFor(f.session, f.current)), good = input.contextAdmission!.stageContinuation!;
  assert(validStageContinuationAdmission(good, input.inputBytes));
  for (const value of [{ ...good, inputBytes: input.inputBytes + 1 }, { ...good, measuredTokens: 42 },
    { ...good, policy: { ...good.policy, sha256: sha("unknown") } }, { ...good, source: { ...good.source, sourceResponseSha256: "bad" } },
    { ...good, source: { ...good.source, measuredProviderFit: true } }])
    assert.equal(validStageContinuationAdmission(value, input.inputBytes), false);
  const absent = structuredClone(input); delete absent.contextAdmission!.stageContinuation; assert.equal(validInputAdmission(absent), false);
  const other = structuredClone(input); other.contextAdmission!.mode = "bounded_risk_probe"; assert.equal(validInputAdmission(other), false);
  const enlarged = structuredClone(input); enlarged.contextTokens++; assert.equal(validInputAdmission(enlarged), false);
});

test("a completed-material packet dispatches exactly once and does not retry a real-shaped length error", async () => {
  const f = historyFixture(), input = prepare(requestFor(f.session, f.current)); let calls = 0;
  const selectedModel = { id: model, model, label: "Synthetic", provider: "openai-compatible" as const, baseUrl: "https://synthetic.invalid/v1" };
  const result = await dispatchAutomaticOnce({ model: selectedModel, binding: automaticModelBinding(selectedModel), preparedInput: input,
    signal: new AbortController().signal, fetch: (async (_url, init) => {
      calls++; const body = JSON.parse(String(init?.body)); assert.equal(body.messages[0].content, input.prompt); assert.equal(body.max_tokens, 384000);
      return new Response(JSON.stringify({ error: { code: "context_length_exceeded" } }), { status: 400 });
    }) as typeof fetch });
  assert.equal(calls, 1); assert.equal(result.httpStatus, 400); assert.equal(result.complete, true);
});

test("policy absence is historical, unknown policies fail closed, and guidance does not ban retry_current", () => {
  const f = historyFixture(); delete f.session.stageContinuityPolicy;
  assert.equal(stageContinuationSource(f.session, f.current), undefined); assert.equal(hasStageContinuityPolicy(f.session), false);
  assert.deepEqual(stageContinuationGuidance(requestFor(f.session, f.current)), []);
  f.session.stageContinuityPolicy = { ...STAGE_CONTINUITY_BINDING, version: "unknown" };
  assert.throws(() => stageContinuationSource(f.session, f.current), /Unknown stage continuity policy/);
  const g = historyFixture("scientific"); assert.match(stageContinuationGuidance(requestFor(g.session, g.current)).join(" "), /retry_current/);
});

test("new manual tasks bind continuity once; durable history cannot gain or lose it", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-continuity-policy-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => {
    throw new Error("This policy test must not call a provider.");
  } } });
  t.after(async () => {
    controller.dispose(); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^ap-v4-continuity-policy-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const fresh = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider(model) });
  assert.deepEqual(fresh.stageContinuityPolicy, STAGE_CONTINUITY_BINDING);
  assert.equal(fresh.totalRequests, 0); assert.equal(fresh.attempts.length, 0);
  const changed = structuredClone(fresh); changed.revision++; delete changed.stageContinuityPolicy;
  await assert.rejects(store.commit(fresh.id, fresh.revision, changed), /Stage continuity policy is creation-only and immutable/);
  const old = { ...structuredClone(fresh), id: `${fresh.id}-historical` }; delete old.stageContinuityPolicy;
  await store.create(old); const migrated = { ...structuredClone(old), revision: old.revision + 1, stageContinuityPolicy: { ...STAGE_CONTINUITY_BINDING } };
  await assert.rejects(store.commit(old.id, old.revision, migrated), /Stage continuity policy is creation-only and immutable/);
  assert.equal((await new V4SessionStore(path.join(root, "sessions")).read(old.id))!.stageContinuityPolicy, undefined);
});
