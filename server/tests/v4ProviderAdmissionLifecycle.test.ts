/** Synthetic controller and mock HTTP lifecycle only; no execution or real provider. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider, MODEL_CAPACITY_REQUEST_BYTES } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4_STAGE_IDS, fingerprintForSession } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { CONTEXT_CAPACITY_FAILURE } from "../src/v4/contextCapacityFailure.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { PROVIDER_INPUT_ADMISSION_POLICY, providerInputAdmissionSnapshotSha256 } from "../src/v4/providerInputAdmission.js";
import { researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult, researchFixtureArtifact as artifact } from "./helpers/v4ResearchFixture.js";
import type { V4Session, V4StageResult } from "../src/v4/types.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const STAGE = "program_data_preparation";
const model = { id: "synthetic-provider-lifecycle", model: "synthetic-provider-lifecycle", label: "Offline test double",
  provider: "openai-compatible" as const, baseUrl: "https://provider.invalid/v1" };
async function fixture(t: TestContext, options: { historical?: boolean; forgeAttempt?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-provider-input-lifecycle-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  if (options.historical) {
    const create = store.create.bind(store);
    store.create = async state => { const old = structuredClone(state); delete old.providerInputAdmissionPolicy; await create(old); };
  }
  const protocol = { ...manualResearchProtocol, prepare: (request: Parameters<typeof manualResearchProtocol.prepare>[0]) => {
    const original = manualResearchProtocol.prepare(request);
    if (request.stageId !== STAGE) return original;
    const padding = "SYNTHETIC TRANSPORT PADDING; NOT SCIENTIFIC EVIDENCE. ".repeat(14_000);
    const result = recoverContextInput(request, `${original.prompt}\n\n${padding}`, original), bytes = Buffer.byteLength(result.prompt);
    const prepared = { ...original, ...result.fields, prompt: result.prompt, promptSha256: hash(result.prompt), inputBytes: bytes, inputTokenUpperBound: bytes };
    if (options.forgeAttempt && prepared.contextAdmission) prepared.contextAdmission.attemptId = "foreign-prepared-attempt";
    return prepared;
  } };
  const controllers: V4Controller[] = [];
  const restart = () => {
    const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation",
      complete: async () => { throw new Error("No simulation author or real API is permitted in this fixture."); } } });
    controllers.push(controller); return controller;
  };
  const controller = restart(), created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider(model.id), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  if (options.historical) delete created.providerInputAdmissionPolicy;
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf(STAGE))) {
    const result = providedResearchTestResult({ ...researchFixtureRequest(stage, artifacts), evidenceIntegrityPolicy: created.evidenceIntegrityPolicy });
    artifacts.push(...result.artifacts.map(item => artifact(item.kind, item.content, stage)));
  }
  const state: V4Session = { ...created, revision: 1, stageId: STAGE, status: "ready", artifacts };
  for (const prior of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(STAGE))) {
    state.stages[prior].status = "accepted"; state.stages[prior].acceptedArtifactIds = artifacts.filter(item => item.stageId === prior).map(item => item.id);
  }
  await store.commit(state.id, 0, state);
  let calls = 0;
  let send: typeof fetch = async () => { throw new Error("No mock response configured."); };
  const driver = new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller,
    readModels: async () => [model], resolveModel: async () => model,
    fetch: async (url, init) => { calls++; return send(url, init); } });
  t.after(async () => {
    controllers.forEach(item => item.dispose());
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-provider-input-lifecycle-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, state, controller, restart, store, driver, calls: () => calls, setFetch: (value: typeof fetch) => { send = value; } };
}
function submission(state: V4Session, result: V4StageResult) {
  const attempt = state.attempts.at(-1)!;
  return { requestId: `synthetic-response-${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(result) };
}

test("required material appended after a spent legacy risk probe can reach the original scientific repair slot", async t => {
  const f = await fixture(t, { historical: true });
  const first = await f.controller.command(f.state.id, { requestId: "legacy-risk-author", action: "continue" }), prior = first.attempts.at(-1)!;
  assert.equal(prior.preparedInput?.contextAdmission?.mode, "bounded_risk_probe");
  assert(prior.preparedInput!.inputBytes > 584_000 && prior.preparedInput!.inputBytes < 1_168_000);
  const answer = providedResearchTestResult({ ...researchFixtureRequest(STAGE, first.artifacts), attemptId: prior.id,
    subject: prior.subject, inputFingerprint: prior.inputFingerprint, preparedInput: prior.preparedInput, evidenceIntegrityPolicy: first.evidenceIntegrityPolicy });
  answer.disposition = "retry_current"; answer.artifacts = [];
  answer.decision.summary = "The synthetic runtime inventory must be supplied before accepting preparation.";
  answer.decision.blockingIssues = ["The required synthetic execution-host inventory is missing."];
  answer.decision.remainingClaims = "insufficient"; answer.decision.remainingContribution = "unassessed";
  const rejected = await f.controller.submitManual(first.id, submission(first, answer));
  assert.equal(rejected.nextCallKind, "scientific_repair"); assert.equal(rejected.totalRequests, 1);
  const text = "REQUIRED_NEW_RUNTIME_EVIDENCE: an offline fixture, not actual host verification.";
  const withEvidence = await f.controller.appendEvidence(first.id, { requestId: "required-runtime-inventory",
    inputFingerprint: fingerprintForSession(rejected), content: prepareExternalEvidence({ category: "supporting_document", accessLevel: "supporting_material",
      title: "Synthetic runtime inventory", fileName: "runtime-inventory.txt", mediaType: "text/plain", observedAt: "2026-09-21T00:00:00Z",
      contentBase64: Buffer.from(text).toString("base64") }) });
  assert.notEqual(fingerprintForSession(withEvidence), prior.inputFingerprint);
  const paused = await f.controller.command(first.id, { requestId: "pause-before-explicit-adoption", action: "pause" });
  const adopted = await f.controller.adoptProviderInputAdmissionPolicy(first.id, { expectedRevision: paused.revision,
    policyId: PROVIDER_INPUT_ADMISSION_POLICY.id, version: PROVIDER_INPUT_ADMISSION_POLICY.version,
    previousSessionSha256: providerInputAdmissionSnapshotSha256(paused) });
  const next = await f.restart().command(first.id, { requestId: "repair-with-complete-new-material", action: "continue" }), attempt = next.attempts.at(-1)!;
  assert.equal(attempt.kind, "scientific_repair"); assert.equal(attempt.preparedInput?.contextAdmission?.mode, "provider_enforced_input");
  assert(attempt.preparedInput!.inputBytes > 584_000);
  assert(attempt.preparedInput!.readArtifactIds.includes(withEvidence.artifacts.at(-1)!.id));
  assert.match(attempt.preparedInput!.prompt, /REQUIRED_NEW_RUNTIME_EVIDENCE/);
  assert.equal(next.totalRequests, 2); assert.equal(next.stages[STAGE].calls.scientific_repair, 1);
  assert.equal(next.stages[STAGE].calls.format_repair, 0); assert.equal(next.stages[STAGE].calls.transport_retry, 0);
  assert.deepEqual(next.attempts[0], rejected.attempts[0]); assert.deepEqual(next.artifacts, adopted.artifacts);
  assert.equal(next.deadlineAt, first.deadlineAt); assert.equal(next.stages[STAGE].startedAt, first.stages[STAGE].startedAt);
  assert.equal(f.calls(), 0);
});

test("a real-shaped HTTP length rejection stays charged and cannot redispatch the identical complete input", async t => {
  const f = await fixture(t);
  await f.driver.configure(f.state.id, { expectedRevision: f.state.revision, modelId: model.id, enabled: true });
  const first = await f.controller.command(f.state.id, { requestId: "provider-enforced-author", action: "continue" }), attempt = first.attempts.at(-1)!;
  assert.equal(attempt.preparedInput?.contextAdmission?.mode, "provider_enforced_input");
  const raw = JSON.stringify({ error: { code: "context_length_exceeded", message: "Synthetic provider rejects the complete input." } });
  f.setFetch(async (_url, init) => {
    assert.equal(JSON.parse(String(init?.body)).messages[0].content, attempt.preparedInput!.prompt);
    return new Response(raw, { status: 400 });
  });
  const result = await f.driver.dispatch(first.id);
  assert.equal(result.kind, "failed"); assert(result.failure); assert.equal(result.failure.retryable, false);
  assert(result.failure.error.startsWith(CONTEXT_CAPACITY_FAILURE));
  assert.equal(result.snapshot.receipts[0].wire?.sha256, hash(raw)); assert.equal(f.calls(), 1);
  const failed = await f.controller.failManualDispatch(first.id, result.failure);
  assert.equal(failed.totalRequests, 1); assert.equal(failed.stages[STAGE].calls.transport_retry, 0);
  assert.equal(failed.contextRecoveryLimit?.attemptId, attempt.id);
  await f.driver.dispatch(first.id); await f.driver.recover(first.id); assert.equal(f.calls(), 1);
  const next = await f.restart().command(first.id, { requestId: "explicit-length-recovery", action: "continue" });
  assert(next.attempts.every(item => item.id === attempt.id || item.preparedInput?.promptSha256 !== attempt.preparedInput!.promptSha256));
  assert.deepEqual(next.attempts[0], failed.attempts[0]); assert.equal(next.deadlineAt, first.deadlineAt);
  assert(next.forwardCompletion || next.activeAttemptId, "Recover through different complete input or an honest technical report.");
  assert.equal(f.calls(), 1);
});

test("provider admission never turns an output-limit response into an accepted scientific result or another call", async t => {
  const f = await fixture(t);
  await f.driver.configure(f.state.id, { expectedRevision: f.state.revision, modelId: model.id, enabled: true });
  const waiting = await f.controller.command(f.state.id, { requestId: "prepare-truncation-check", action: "continue" });
  f.setFetch(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{incomplete" }, finish_reason: "max_output_tokens" }],
    usage: { prompt_tokens: 123, completion_tokens: 384_000 } }), { status: 200 }));
  const result = await f.driver.dispatch(waiting.id);
  assert.equal(result.kind, "failed"); assert.equal(f.calls(), 1); assert.deepEqual(result.session, waiting);
  assert.equal(result.snapshot.usage.outputTokens, 384_000); assert.equal(result.snapshot.usage.status, "provider_reported");
  assert.deepEqual(result.session.artifacts, waiting.artifacts);
  await f.driver.dispatch(waiting.id); assert.equal(f.calls(), 1);
});

test("the controller refuses a valid-looking admission proof borrowed from a different attempt before reservation", async t => {
  const f = await fixture(t, { forgeAttempt: true });
  const result = await f.controller.command(f.state.id, { requestId: "forged-admission-attempt", action: "continue" });
  assert.equal(result.totalRequests, 0); assert.equal(result.stages[STAGE].requests, 0);
  assert.equal(result.attempts.length, 0); assert.equal(f.calls(), 0);
  assert.match(result.stages[STAGE].reason ?? "", /admission|exact.*attempt|bind/i);
});

test("oversized serialized JSON fails locally before any driver claim or HTTP call, preserving the prepared checkpoint", async t => {
  // Exactly one large fixture: raw quotes fit the independent prompt cap, but JSON escaping exceeds the wire cap.
  const f = await fixture(t);
  await f.driver.configure(f.state.id, { expectedRevision: f.state.revision, modelId: model.id, enabled: true });
  const waiting = await f.controller.command(f.state.id, { requestId: "prepare-wire-overflow", action: "continue" });
  const attempt = waiting.attempts.at(-1)!, prompt = '"'.repeat(Math.floor(MODEL_CAPACITY_REQUEST_BYTES / 2) + 1), bytes = Buffer.byteLength(prompt);
  const prepared = { ...attempt.preparedInput!, prompt, promptSha256: hash(prompt), inputBytes: bytes, inputTokenUpperBound: bytes,
    contextAdmission: { ...attempt.preparedInput!.contextAdmission!, promptSha256: hash(prompt) } };
  assert(prepared.inputBytes < MODEL_CAPACITY_REQUEST_BYTES); assert.equal(prepared.contextAdmission.mode, "provider_enforced_input");
  // Inject only the read-only transport snapshot: the separate compact-blob size guard remains intact.
  const snapshot = { ...waiting, attempts: waiting.attempts.map(item => item.id === attempt.id ? { ...item, preparedInput: prepared } : item) };
  const reader = { read: async (id: string) => id === waiting.id ? snapshot : null } as unknown as V4Controller;
  let calls = 0;
  const driver = new V4AutomaticDriver({ rootPath: path.join(f.root, "transport"), controller: reader,
    readModels: async () => [model], resolveModel: async () => model,
    fetch: async () => { calls++; throw new Error("A locally oversized body reached HTTP."); } });
  const transportBefore = await driver.read(waiting.id);
  await assert.rejects(driver.dispatch(waiting.id), /Serialized provider request.*transport limit.*no network request was sent/i);
  assert.equal(calls, 0);
  assert.deepEqual(await driver.read(waiting.id), transportBefore);
  assert.equal((await driver.read(waiting.id)).dispatchCount, 0);
  assert.deepEqual(await f.restart().read(waiting.id), waiting);
  assert.equal(waiting.totalRequests, 1, "The existing scientific reservation is retained; local refusal creates no unknown HTTP dispatch.");
});
