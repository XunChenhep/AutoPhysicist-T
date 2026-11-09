/** Synthetic source/diagnostic fixtures only; no live session, provider or scientific execution. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { CONTEXT_ADMISSION_BINDING, validInputAdmission } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { intakeManualSource } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { rejectedResponseDiagnostic, stageRejectedResponseDiagnostics } from "../src/v4/rejectedResponseDiagnostics.js";
import { RESPONSE_RECOVERY_BINDING, validResponseRecoveryPolicy } from "../src/v4/responseRecoveryPolicy.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256 } from "../src/v4/sameStageCorrection.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import type { V4Artifact, V4Attempt, V4ProviderRequest, V4Session } from "../src/v4/types.js";
import { PROVIDED_SOURCE_TEST_TEXT, providedSourceTestRequest } from "./helpers/v4ProvidedSourceFixture.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const rec = (value: unknown) => value as Record<string, unknown>;

function attempt(id: string, status: V4Attempt["status"] = "rejected"): V4Attempt {
  const response = JSON.stringify({ diagnostic: `Synthetic rejected response ${id}; not accepted science.` });
  return { id, commandKey: `command-${id}`, stageId: "source_resolution_digest", kind: "author", modelId: "synthetic-diagnostics",
    ownerId: "synthetic-owner", ownerPid: process.pid, status, inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: "seed" }, startedAt: 1, deadlineAt: 1000,
    response, responseSha256: sha(response), error: `Original rejection for ${id}` };
}

function snapshot(): V4Session {
  return {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: "v4-recovery-diagnostic-test", revision: 0,
    definitionSha256: "a".repeat(64), workflowVersion: "v4-forward-v1", artifactProtocolVersion: "v1", budgetVersion: "v1",
    createdAt: 1, lastObservedAt: 1, deadlineAt: 10000, status: "ready", stageId: "source_resolution_digest",
    stages: { source_resolution_digest: { status: "active", startedAt: 1, requests: 0, calls: {
      author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0,
    }, acceptedArtifactIds: [], reason: null } },
    limits: { stageRequests: 1, taskRequests: 1, scientificRepairs: 0, formatRepairs: 0, transportRetries: 0,
      artifactAccess: 0, continuations: 0, stageMs: 5000, taskMs: 10000, requestMs: 1000, retryBackoffMs: 1 },
    totalRequests: 0, usage: { status: "simulated_not_billable_measurement", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [{ id: "seed", stageId: "reference_intake", kind: "source_seed", content: { reference: "synthetic only" }, sha256: "b".repeat(64), author: "user_seed" }],
    attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author", nextEligibleAt: 1,
    repairIssues: [], terminal: null,
  };
}

async function sourceRequest(): Promise<V4ProviderRequest> {
  const seed = await buildSourcePackage({ files: [{ fileName: "synthetic-recovery.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  const artifacts: V4Artifact[] = [{ id: "seed", stageId: "reference_intake", kind: "source_seed", author: "user_seed", content: seed, sha256: sha(JSON.stringify(seed)) }];
  const request: V4ProviderRequest = { ...providedSourceTestRequest("reference_intake"), stageProtocolId: "manual-research-v1",
    modelId: "synthetic-diagnostics", manualProvider: fixedManualProvider("synthetic-diagnostics"), artifacts,
    forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
    contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING }, responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING },
    remainingReadingBudget: { requests: 8, artifactAccess: 2 } };
  const intake = intakeManualSource(request).artifacts[0];
  artifacts.push({ ...intake, id: `reference_intake:${intake.kind}`, stageId: "reference_intake", author: "local_mechanical", sha256: sha(JSON.stringify(intake.content)) });
  return { ...request, stageId: "source_resolution_digest", requiredArtifactKinds: ["source_resolution_digest"], attemptId: "synthetic-original" };
}

test("full-workflow Source correction contains the exact rejected response once after final wrapper recovery", async () => {
  const request = await sourceRequest(), original = manualResearchProtocol.prepare(request), source = attempt(request.attemptId);
  source.preparedInput = original;
  request.kind = "format_repair"; request.attemptId = "synthetic-format-repair";
  request.repairIssues = ["Synthetic field has an invalid enum; keep all adverse findings."];
  request.rejectedResponseDiagnostic = rejectedResponseDiagnostic(source, request.repairIssues);
  request.responseCorrection = { sourceAttemptId: source.id, sourcePromptSha256: original.promptSha256, sourceInputBytes: original.inputBytes,
    sourceResponseSha256: source.responseSha256!, sourceResponse: source.response!, inputFingerprint: request.inputFingerprint,
    stageId: request.stageId, modelId: request.modelId, repairIssuesSha256: correctionFeedbackSha256(request.repairIssues),
    authoritySha256: correctionAuthoritiesSha256(request.artifacts), providerSha256: correctionProviderSha256(request.manualProvider!) };
  const before = JSON.stringify(request), prepared = manualResearchProtocol.prepare(request);
  assert.equal(prepared.prompt.split("REJECTED_RESPONSE_DIAGNOSTIC ").length - 1, 1);
  assert.equal(prepared.prompt.split(JSON.stringify(source.response)).length - 1, 1);
  assert.equal(prepared.prompt.split("CORRECTION_ISSUES ").length - 1, 1);
  assert.equal(prepared.promptSha256, sha(prepared.prompt)); assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
  assert(validInputAdmission(prepared)); assert.deepEqual(prepared.readArtifactIds, original.readArtifactIds);
  assert.deepEqual(prepared.sourceReceipts, original.sourceReceipts); assert.equal(JSON.stringify(request), before);
  const rules = rec(prepared.responseTemplate.dispositionRules);
  assert.deepEqual(rules.policy, RESPONSE_RECOVERY_BINDING);
  assert.match(String(rules.placement), /Do not copy dispositionRules/);
  assert.equal(rec(prepared.responseTemplate.envelope).dispositionRules, undefined);
  const wire = prepared.prompt.split("\n\n").find(block => block.startsWith("RESPONSE_STRUCTURE "));
  assert(wire); assert.deepEqual(JSON.parse(wire.slice("RESPONSE_STRUCTURE ".length)), prepared.responseTemplate);
});

test("historical Source preparation retains its frozen schema and gains no recovery metadata or diagnostic prose", async () => {
  const request = await sourceRequest(); delete request.responseRecoveryPolicy;
  request.kind = "format_repair"; request.repairIssues = ["Existing historical format issue."];
  const originalArtifacts = JSON.stringify(request.artifacts), prepared = manualResearchProtocol.prepare(request);
  assert.equal(prepared.responseTemplate.dispositionRules, undefined);
  assert(!prepared.prompt.includes("CORRECTION ROUND:"));
  assert(!prepared.prompt.includes("REJECTED_RESPONSE_DIAGNOSTIC "));
  assert.equal(JSON.stringify(request.artifacts), originalArtifacts);
});

test("diagnostics preserve exact response bytes, adverse text and original durable rejection issues", () => {
  const source = attempt("original"); source.rejectionIssues = ["Original full validator field issue."];
  const before = JSON.stringify(source), diagnostic = rejectedResponseDiagnostic(source, ["Later unrelated issue."]);
  assert(diagnostic); assert.equal(diagnostic.response, source.response);
  assert.equal(diagnostic.responseSha256, sha(diagnostic.response)); assert.equal(diagnostic.responseBytes, Buffer.byteLength(diagnostic.response));
  assert.deepEqual(diagnostic.rejectionIssues, source.rejectionIssues);
  assert.equal(diagnostic.scientificAcceptance, false); assert.equal(diagnostic.status, "rejected_unvalidated");
  assert.equal(JSON.stringify(source), before);
});

test("later unknown or unfinished transport never becomes an earlier response's rejection reason", () => {
  for (const status of ["outcome_unknown", "dispatching"] as const) {
    const session = snapshot(); session.responseRecoveryPolicy = { ...RESPONSE_RECOVERY_BINDING };
    const first = attempt("rejected-author"), later = attempt("later-send", status);
    later.response = null; later.responseSha256 = null;
    session.attempts = [first, later]; session.repairIssues = ["Transport receipt for the later send."];
    const diagnostics = stageRejectedResponseDiagnostics(session);
    assert.equal(diagnostics.length, 1); assert.deepEqual(diagnostics[0].rejectionIssues, [first.error]);
    assert(!JSON.stringify(diagnostics).includes(session.repairIssues[0]));
  }
});

test("only the latest actual rejection can use current issues; historical absence grants no diagnostic projection", () => {
  const session = snapshot(); session.responseRecoveryPolicy = { ...RESPONSE_RECOVERY_BINDING };
  session.attempts = [attempt("first"), attempt("last")]; session.repairIssues = ["Latest complete validation issues."];
  const diagnostics = stageRejectedResponseDiagnostics(session);
  assert.deepEqual(diagnostics.map(item => item.rejectionIssues), [[session.attempts[0].error], session.repairIssues]);
  delete session.responseRecoveryPolicy; assert.deepEqual(stageRejectedResponseDiagnostics(session), []);
});

test("accepted, unknown and response-hash mismatch records cannot be converted to rejected diagnostics", () => {
  for (const status of ["accepted", "outcome_unknown", "response_recorded"] as const)
    assert.equal(rejectedResponseDiagnostic(attempt(status, status)), undefined);
  const corrupt = attempt("corrupt"); corrupt.response += "altered";
  assert.equal(rejectedResponseDiagnostic(corrupt), undefined);
});

test("persisted response-recovery binding and historical absence are both immutable", async t => {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), "v4-response-diagnostic-"));
  t.after(async () => {
    const resolved = path.resolve(temporaryRoot), relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.equal(path.dirname(relative), "."); assert(path.basename(resolved).startsWith("v4-response-diagnostic-"));
    await fs.rm(resolved, { recursive: true, force: true });
  });
  for (const bound of [false, true]) {
    const store = new V4SessionStore(path.join(temporaryRoot, String(bound))), initial = snapshot();
    if (bound) initial.responseRecoveryPolicy = { ...RESPONSE_RECOVERY_BINDING };
    await store.create(initial);
    const next = structuredClone(initial); next.revision++;
    if (bound) delete next.responseRecoveryPolicy;
    else next.responseRecoveryPolicy = { ...RESPONSE_RECOVERY_BINDING };
    await assert.rejects(store.commit(initial.id, initial.revision, next), /Response recovery policy is creation-only and immutable/);
    assert.deepEqual(await store.read(initial.id), initial);
  }
  assert(validResponseRecoveryPolicy(undefined)); assert(validResponseRecoveryPolicy(RESPONSE_RECOVERY_BINDING));
  assert.equal(validResponseRecoveryPolicy({ ...RESPONSE_RECOVERY_BINDING, sha256: sha("unknown") }), false);
});
