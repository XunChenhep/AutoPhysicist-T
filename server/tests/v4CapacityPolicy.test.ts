import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { MODEL_CAPACITY_POLICY, MODEL_CAPACITY_RESPONSE_BYTES, MODEL_CAPACITY_HTTP_JSON_BYTES, fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { effectiveManualProvider, fingerprintForSession, manualProviderHash, manualResponseByteLimitForAttempt, stageContract, subjectForSession, V4_STAGE_IDS } from "../src/v4/contract.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4OperatorActionRequired } from "../src/v4/manualResearchPolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { providedSourceProtocol } from "../src/v4/providedSourceProtocol.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { createV4Router } from "../src/v4/routes.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

const oldProvider = { modelId: "isolated-capacity-test", contextTokens: 100_000, maxOutputTokens: 1_000, safetyTokens: 100 };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const protocol: V4StageProtocol = {
  id: "isolated-capacity-policy-v1", definitionSha256: "c".repeat(64), stageIds: V4_STAGE_IDS.slice(0, 4),
  prepare(request) {
    const provider = request.manualProvider!;
    const prompt = JSON.stringify({ inputFingerprint: request.inputFingerprint, artifacts: request.artifacts,
      manualProvider: provider, testPadding: request.stageId === "source_formula_ledger" ? "x".repeat(220_000) : "" });
    const inputBytes = Buffer.byteLength(prompt);
    if (inputBytes + provider.maxOutputTokens + provider.safetyTokens > provider.contextTokens)
      throw new V4OperatorActionRequired("Synthetic historical capacity preflight failure.");
    return { protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: hash(prompt), inputBytes,
      inputTokenUpperBound: inputBytes, contextTokens: provider.contextTokens, maxOutputTokens: provider.maxOutputTokens,
      safetyTokens: provider.safetyTokens, estimateKind: "utf8_byte_upper_bound",
      readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [],
      responseTemplate: mockStageSuccess(request) as unknown as Record<string, unknown> };
  },
  validate: () => [],
  localIntake(request) {
    const result = mockStageSuccess(request);
    result.decision.reviewStatus = "not_required";
    result.decision.remainingClaims = "unassessed";
    result.decision.remainingContribution = "unassessed";
    return result;
  },
};

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-capacity-"));
  const raw = new V4SessionStore(path.join(root, "sessions"));
  const store = new CompactSessionStore({ store: raw, blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  let calls = 0;
  let at = 1_000_000;
  const provider = { mode: "simulation" as const, complete: async () => { calls++; throw new Error("No external call is allowed in capacity tests."); } };
  const engines: V4Controller[] = [];
  const restart = () => {
    const engine = new V4Controller({ store, provider, now: () => at, stageProtocols: [protocol, manualResearchProtocol, providedSourceProtocol] });
    engines.push(engine); return engine;
  };
  const engine = restart();
  const initial = await engine.create({ seed: { text: "Synthetic capacity fixture only." }, stageProtocolId: protocol.id,
    manualProvider: oldProvider, limits: { retryBackoffMs: 0 } });
  t.after(async () => {
    engines.forEach(item => item.dispose()); assert.equal(calls, 0);
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^autophysicist-v4-capacity-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { root, raw, store, engine, initial, restart, setTime: (value: number) => { at = value; }, calls: () => calls };
}
const adoption = (state: V4Session) => ({ expectedRevision: state.revision, policyId: MODEL_CAPACITY_POLICY.id });
const answer = (state: V4Session) => {
  const attempt = state.attempts.find(item => item.id === state.activeAttemptId)!;
  return { requestId: `answer-${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(attempt.preparedInput!.responseTemplate) };
};
const futureRequest = (state: V4Session): V4ProviderRequest => ({
  stageProtocolId: state.stageProtocolId, sessionId: state.id, attemptId: "not-reserved-read-only-audit", stageId: state.stageId,
  kind: state.nextCallKind, modelId: effectiveManualProvider(state)!.modelId, inputFingerprint: fingerprintForSession(state),
  subject: subjectForSession(state), artifacts: state.artifacts, requiredArtifactKinds: stageContract(state.stageId).requiredArtifactKinds,
  repairIssues: state.repairIssues, signal: new AbortController().signal, manualProvider: effectiveManualProvider(state),
});

test("historical reads are byte preserving; explicit adoption preserves all accepted history and budgets", async t => {
  const f = await fixture(t);
  let state = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare-first" });
  state = await f.engine.submitManual(state.id, answer(state));
  state = await f.engine.command(state.id, { action: "continue", requestId: "old-capacity-blocked" });
  assert.equal(state.status, "paused"); assert.equal(state.activeAttemptId, null); assert.equal(state.totalRequests, 1);
  const revisionPath = path.join(f.raw.rootPath, state.id, `revision-${state.revision}.json`);
  const beforeBytes = await fs.readFile(revisionPath);
  const before = JSON.stringify(state);
  const files = await fs.readdir(path.dirname(revisionPath));
  assert.equal(JSON.stringify(await f.restart().read(state.id)), before);
  assert.deepEqual(await fs.readdir(path.dirname(revisionPath)), files);
  const saved = await f.engine.adoptCapacityPolicy(state.id, adoption(state));
  const restored = structuredClone(saved); delete restored.capacityPolicyAdoption; restored.revision = state.revision;
  assert.equal(JSON.stringify(restored), before, "the capacity-only commit does not rewrite any scientific or budget field");
  assert.deepEqual(await fs.readFile(revisionPath), beforeBytes);
  assert.deepEqual(saved.manualProvider, oldProvider);
  assert.deepEqual(effectiveManualProvider(saved), fixedManualProvider(oldProvider.modelId));
  assert.notEqual(fingerprintForSession(saved), fingerprintForSession(state));
  assert.deepEqual(await f.restart().read(saved.id), saved);
  assert.deepEqual(await f.restart().adoptCapacityPolicy(saved.id, adoption(state)), saved);
  assert.deepEqual(await f.engine.adoptCapacityPolicy(saved.id, adoption(saved)), saved);
  const prepared = protocol.prepare(futureRequest(saved));
  assert(prepared.inputBytes > 220_000); assert.equal(prepared.contextTokens, 1_000_000);
  assert.equal(prepared.maxOutputTokens, 384_000); assert.equal(prepared.safetyTokens, 32_000);
  assert.deepEqual(await f.engine.read(saved.id), saved, "preflight does not reserve a request or clear historical reasons");
  const waiting = await f.engine.command(saved.id, { action: "continue", requestId: "explicit-next-request" });
  assert.equal(waiting.totalRequests, 2); assert.equal(waiting.attempts[1].preparedInput!.contextTokens, 1_000_000);
  assert.deepEqual(waiting.attempts[0], state.attempts[0]);
  await assert.rejects(f.engine.submitManual(waiting.id, { ...answer(waiting), inputFingerprint: fingerprintForSession(state) }), /binding|fingerprint|match/i);
  assert.deepEqual(await f.engine.read(waiting.id), waiting);
  assert.equal(f.calls(), 0);
});

for (const busy of ["waiting_attempt", "active_command", "running", "terminal"] as const) {
  test(`capacity adoption rejects ${busy} without a revision or budget change`, async t => {
    const f = await fixture(t);
    let state = f.initial;
    if (busy === "waiting_attempt") state = await f.engine.command(state.id, { action: "auto", requestId: "prepare" });
    else if (busy === "terminal") state = await f.engine.command(state.id, { action: "stop", requestId: "stop" });
    else {
      const next = structuredClone(state); next.revision++;
      if (busy === "running") next.status = "running";
      else next.activeCommandKey = "explicit-test-command";
      await f.store.commit(state.id, state.revision, next); state = next;
    }
    await assert.rejects(f.engine.adoptCapacityPolicy(state.id, adoption(state)), /idle, nonterminal/);
    assert.deepEqual(await f.engine.read(state.id), state);
  });
}

test("adoption rejects unknown policy, stale CAS, malformed fields and backwards clock", async t => {
  const f = await fixture(t);
  for (const body of [{ expectedRevision: 0, policyId: "unknown" }, { expectedRevision: -1, policyId: MODEL_CAPACITY_POLICY.id },
    { ...adoption(f.initial), manualProvider: fixedManualProvider("forbidden-change") }])
    await assert.rejects(f.engine.adoptCapacityPolicy(f.initial.id, body), /exact expected revision/);
  await assert.rejects(f.engine.adoptCapacityPolicy(f.initial.id, { ...adoption(f.initial), expectedRevision: 1 }), /revision changed/);
  f.setTime(999_999);
  await assert.rejects(f.engine.adoptCapacityPolicy(f.initial.id, adoption(f.initial)), /clock/);
  assert.deepEqual(await f.engine.read(f.initial.id), f.initial);
});

test("capacity adoption cannot invalidate a separate execution approval; an already adopted policy remains a passive replay", async t => {
  const f = await fixture(t);
  const execution = structuredClone(f.initial); execution.revision++; execution.stageId = "program_execution";
  await f.store.commit(execution.id, f.initial.revision, execution);
  await assert.rejects(f.engine.adoptCapacityPolicy(execution.id, adoption(execution)), /cannot invalidate an execution approval/);
  assert.deepEqual(await f.engine.read(execution.id), execution);
  const provider = fixedManualProvider(oldProvider.modelId);
  const forged = structuredClone(execution); forged.revision++;
  forged.capacityPolicyAdoption = { policyId: MODEL_CAPACITY_POLICY.id, previousRevision: execution.revision, adoptedAt: execution.lastObservedAt,
    previousManualProviderSha256: execution.manualProviderSha256!, manualProvider: provider, manualProviderSha256: manualProviderHash(provider) };
  await assert.rejects(f.store.commit(execution.id, execution.revision, forged), /idle, nonterminal checkpoint/);
  const other = await f.engine.create({ seed: { testOnly: true }, stageProtocolId: protocol.id, manualProvider: oldProvider });
  const saved = await f.engine.adoptCapacityPolicy(other.id, adoption(other));
  const later = structuredClone(saved); later.revision++; later.stageId = "program_execution";
  await f.store.commit(later.id, saved.revision, later);
  assert.deepEqual(await f.engine.adoptCapacityPolicy(later.id, adoption(other)), later);
  const fixed = await f.engine.create({ seed: { testOnly: true }, stageProtocolId: protocol.id, manualProvider: provider });
  const fixedLater = structuredClone(fixed); fixedLater.revision++; fixedLater.stageId = "program_execution";
  await f.store.commit(fixedLater.id, fixed.revision, fixedLater);
  assert.deepEqual(await f.engine.adoptCapacityPolicy(fixedLater.id, adoption(fixedLater)), fixedLater);
});

test("store rejects capacity receipt tampering, removal, unsupported identity and history rewrites", async t => {
  const f = await fixture(t);
  const provider = fixedManualProvider(oldProvider.modelId);
  const next = structuredClone(f.initial); next.revision++;
  next.capacityPolicyAdoption = { ...adoption(f.initial), previousRevision: 0, adoptedAt: f.initial.createdAt,
    previousManualProviderSha256: f.initial.manualProviderSha256!, manualProvider: provider, manualProviderSha256: manualProviderHash(provider) } as never;
  // Exact receipts forbid undeclared expectedRevision; it belongs only to the HTTP request.
  await assert.rejects(f.store.commit(next.id, 0, next), /Invalid fixed capacity/);
  delete (next.capacityPolicyAdoption as unknown as Record<string, unknown>).expectedRevision;
  next.totalRequests = 1;
  await assert.rejects(f.store.commit(next.id, 0, next), /cannot rewrite/);
  next.totalRequests = 0;
  next.capacityPolicyAdoption!.policyId = "unsupported" as never;
  await assert.rejects(f.store.commit(next.id, 0, next), /Invalid fixed capacity/);
  const saved = await f.engine.adoptCapacityPolicy(f.initial.id, adoption(f.initial));
  for (const change of ["remove", "change_time", "change_provider"] as const) {
    const forged = structuredClone(saved); forged.revision++;
    if (change === "remove") delete forged.capacityPolicyAdoption;
    else if (change === "change_time") forged.capacityPolicyAdoption!.adoptedAt++;
    else forged.capacityPolicyAdoption!.manualProvider.contextTokens++;
    await assert.rejects(f.store.commit(saved.id, saved.revision, forged), /immutable|Invalid fixed capacity/);
  }
  assert.deepEqual(await f.engine.read(saved.id), saved);
});

test("concurrent identical adoption requests publish only one receipt", async t => {
  const f = await fixture(t);
  const outcomes = await Promise.allSettled([f.engine.adoptCapacityPolicy(f.initial.id, adoption(f.initial)), f.restart().adoptCapacityPolicy(f.initial.id, adoption(f.initial))]);
  assert(outcomes.some(item => item.status === "fulfilled"));
  for (const item of outcomes) if (item.status === "rejected") assert.match(String(item.reason), /revision changed/);
  const state = (await f.engine.read(f.initial.id))!;
  assert.equal(state.revision, 1); assert.equal(state.totalRequests, 0);
});

test("new fixed-capacity sessions need no historical adoption receipt", async t => {
  const f = await fixture(t);
  const state = await f.engine.create({ seed: { testOnly: true }, stageProtocolId: protocol.id, manualProvider: fixedManualProvider("different-api") });
  assert.deepEqual(await f.engine.adoptCapacityPolicy(state.id, adoption(state)), state);
  assert.equal(state.capacityPolicyAdoption, undefined);
});

for (const fixedKind of ["new", "adopted"] as const) {
  test(`a ${fixedKind} fixed-policy request records complete responses beyond the old 512 KiB envelope`, async t => {
    const f = await fixture(t);
    const state = fixedKind === "new"
      ? await f.engine.create({ seed: { testOnly: true }, stageProtocolId: protocol.id, manualProvider: fixedManualProvider(oldProvider.modelId) })
      : await f.engine.adoptCapacityPolicy(f.initial.id, adoption(f.initial));
    const waiting = await f.engine.command(state.id, { action: "auto", requestId: "prepare-large-answer" });
    const submission = answer(waiting);
    const value = JSON.parse(submission.response);
    value.decision.summary = "Synthetic long response, not a scientific claim. ".repeat(15_000);
    submission.response = JSON.stringify(value);
    assert(Buffer.byteLength(submission.response) > 512 * 1024);
    assert.equal(manualResponseByteLimitForAttempt(waiting, submission.attemptId), MODEL_CAPACITY_RESPONSE_BYTES);
    const accepted = await f.engine.submitManual(waiting.id, submission);
    assert.equal(accepted.stages.source_resolution_digest.status, "accepted");
    assert.equal(accepted.attempts[0].response, submission.response);
    assert.equal(accepted.totalRequests, 1);
    assert.deepEqual(await f.restart().read(accepted.id), accepted);
  });
}

test("historical waiting requests retain their old transport cap and fixed requests retain a finite raw byte bound", async t => {
  const f = await fixture(t);
  const old = await f.engine.command(f.initial.id, { action: "auto", requestId: "prepare-legacy" });
  assert.equal(manualResponseByteLimitForAttempt(old, old.activeAttemptId!), 128 * 1024);
  await assert.rejects(f.engine.submitManual(old.id, { ...answer(old), response: "x".repeat(128 * 1024 + 1) }), /oversized manual submission/);
  assert.deepEqual(await f.engine.read(old.id), old);
  const fixed = await f.engine.create({ seed: { testOnly: true }, stageProtocolId: protocol.id, manualProvider: fixedManualProvider(oldProvider.modelId) });
  const waiting = await f.engine.command(fixed.id, { action: "auto", requestId: "prepare-fixed" });
  await assert.rejects(f.engine.submitManual(waiting.id, { ...answer(waiting), response: "x".repeat(MODEL_CAPACITY_RESPONSE_BYTES + 1) }), /oversized manual submission/);
  assert.deepEqual(await f.engine.read(waiting.id), waiting);
  assert(MODEL_CAPACITY_HTTP_JSON_BYTES > MODEL_CAPACITY_RESPONSE_BYTES * 6 + 64 * 1024,
    "the wire ceiling covers worst-case string escaping plus the bounded submission envelope, not a token estimate");
});

test("public creation endpoints force the fixed policy for every model; explicit adoption route uses CAS", async t => {
  const f = await fixture(t);
  const app = express(); app.use(express.json({ limit: "8mb" })); app.use("/api/v4", createV4Router(f.engine, { providedSource: true, manualResearch: true }));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
  const status = await (await fetch(`${base}/status`)).json();
  assert.equal(status.manualResearch.responseByteLimit, MODEL_CAPACITY_RESPONSE_BYTES);
  assert.equal(status.sourceValidation.responseByteLimit, MODEL_CAPACITY_RESPONSE_BYTES);
  const post = (route: string, value: unknown) => fetch(`${base}${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
  const source = { fileName: "source.txt", mediaType: "text/plain", contentBase64: Buffer.from("Synthetic source for capacity routing tests; no scientific finding.").toString("base64") };
  const provided = await post("/source-validation/sessions", { mode: "simulation", source, manualProvider: { ...oldProvider, contextTokens: 1 } });
  assert.equal(provided.status, 201, await provided.clone().text());
  const providedState = await provided.json() as V4Session;
  assert.deepEqual(providedState.manualProvider, fixedManualProvider(oldProvider.modelId)); assert.equal(providedState.totalRequests, 0);
  const research = await post("/manual-research/sessions", { mode: "simulation", sourcePackage: { files: [{ fileName: source.fileName, mediaType: source.mediaType, contentBase64: source.contentBase64 }] },
    manualProvider: { modelId: "another-weak-api", contextTokens: 9_999_999, maxOutputTokens: 2, safetyTokens: 0 } });
  assert.equal(research.status, 201, await research.clone().text());
  const researchState = await research.json() as V4Session;
  assert.deepEqual(researchState.manualProvider, fixedManualProvider("another-weak-api")); assert.equal(researchState.totalRequests, 0);
  const bad = await post(`/sessions/${f.initial.id}/capacity-policy`, { ...adoption(f.initial), expectedRevision: 999 });
  assert.equal(bad.status, 409);
  const saved = await post(`/sessions/${f.initial.id}/capacity-policy`, adoption(f.initial));
  assert.equal(saved.status, 200); const savedState = await saved.json() as V4Session;
  assert.equal(savedState.revision, 1); assert.deepEqual(savedState.artifacts, f.initial.artifacts);
  const replay = await post(`/sessions/${f.initial.id}/capacity-policy`, adoption(f.initial));
  assert.equal(replay.status, 200); assert.deepEqual(await replay.json(), savedState);
  assert.equal((await fetch(`${base}/sessions/${f.initial.id}/capacity-policy`)).status, 404, "GET never adopts capacity");
});
