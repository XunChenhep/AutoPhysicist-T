import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { Request, Response, NextFunction } from "express";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { createV4Router } from "../src/v4/routes.js";
import { fingerprintForSession, subjectForSession } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID, dataDerivationAssessmentAdoptionBlocker,
  dataDerivationAssessmentAdoptionSnapshotSha256, effectiveDataDerivationAssessmentPolicy,
  validDataDerivationAssessmentAdoptionSession } from "../src/v4/dataDerivationAssessmentAdoption.js";
import type { V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const config = { modelId: "offline-adoption-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
const inputFor = (state: V4Session) => ({ expectedRevision: state.revision, policyId: DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID,
  version: DATA_DERIVATION_ASSESSMENT_BINDING.version, previousSessionSha256: dataDerivationAssessmentAdoptionSnapshotSha256(state) });

async function fixture(t: TestContext, compact = false, rejectedData = true) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-data-adoption-"));
  const raw = new V4SessionStore(path.join(directory, "sessions"));
  const blobs = new V4BlobStore({ rootPath: path.join(directory, "blobs") });
  const store: V4Store = compact ? new CompactSessionStore({ store: raw, blobs }) : raw;
  const captured: V4ProviderRequest[] = [];
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request) { captured.push(structuredClone({ ...request, signal: undefined }) as unknown as V4ProviderRequest); return manualResearchProtocol.prepare(request); } };
  let sends = 0, clock = 1_800_000_000_000;
  const provider = { mode: "simulation" as const, async complete() { sends++; throw new Error("No real provider in adoption tests."); } };
  const controller = new V4Controller({ store, provider, stageProtocols: [protocol], now: () => clock });
  t.after(async () => { controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir())); assert.match(path.basename(directory), /^ap-v4-data-adoption-/);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const seed = await buildSourcePackage({ files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from(String.raw`\documentclass{article}\begin{document}Synthetic adoption only. \[q=2r\]\end{document}`).toString("base64") }] });
  const created = await controller.create({ seed, stageProtocolId: manualResearchProtocol.id, manualProvider: config });
  const current = structuredClone(created); current.revision++; current.status = "paused"; current.forwardOperatorPaused = true;
  if (rejectedData) {
    const artifacts = researchFixtureInitialArtifacts();
    for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
      const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
      for (const artifact of result.artifacts) artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, stageId));
    }
    current.artifacts = artifacts; current.stageId = "data_need_check";
    for (const [id, state] of Object.entries(current.stages)) {
      if (id === "data_need_check") break;
      state.status = "accepted"; state.acceptedArtifactIds = artifacts.filter(artifact => artifact.stageId === id).map(artifact => artifact.id);
    }
    const stage = current.stages.data_need_check; stage.status = "active"; stage.startedAt = clock; stage.requests = 1; stage.calls.author = 1;
    const request: V4ProviderRequest = { ...researchFixtureRequest(current.stageId, current.artifacts), sessionId: current.id,
      subject: subjectForSession(current), inputFingerprint: fingerprintForSession(current), manualProvider: config, modelId: config.modelId, attemptId: "old-data-answer" };
    const preparedInput = manualResearchProtocol.prepare(request);
    const response = JSON.stringify({ ...providedResearchTestResult({ ...request, preparedInput }), decision: {
      summary: "Rejected synthetic wire-reference error.", readArtifactIds: ["~old"], evidenceIds: ["~old"],
      unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } });
    current.attempts = [{ id: request.attemptId, commandKey: "old-command", stageId: current.stageId, kind: "author", modelId: config.modelId,
      ownerId: "test", ownerPid: process.pid, status: "rejected", inputFingerprint: request.inputFingerprint, subject: request.subject,
      startedAt: clock, deadlineAt: clock + 60_000, response, responseSha256: hash(response), error: "decision reference is not supplied", preparedInput }];
    current.totalRequests = 1; current.nextCallKind = "format_repair"; current.repairIssues = ["decision reference ~old is not supplied"];
  }
  await store.commit(current.id, created.revision, current); clock += 1;
  assert.deepEqual(await controller.read(current.id), current);
  return { controller, store, raw, blobs, current, captured, provider, protocol, setClock: (at: number) => { clock = at; } };
}

function receiptOnly(before: V4Session, after: V4Session) {
  assert.equal(after.revision, before.revision + 1);
  assert(after.dataDerivationAssessmentAdoption);
  assert.equal(after.dataDerivationAssessmentPolicy, undefined);
  const restored = structuredClone(after); delete restored.dataDerivationAssessmentAdoption; restored.revision = before.revision;
  assert.deepEqual(restored, before, "adoption cannot alter evidence, attempts, status, correction type, clocks, calls or budgets");
}

for (const compact of [false, true]) test(`explicit ${compact ? "compact" : "inline"} adoption changes only receipt/revision and restart preserves rejected history`, async t => {
  const f = await fixture(t, compact), input = inputFor(f.current);
  const adopted = await f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, input); receiptOnly(f.current, adopted);
  assert.equal(adopted.dataDerivationAssessmentAdoption!.previousSessionSha256, input.previousSessionSha256);
  assert.deepEqual(adopted.dataDerivationAssessmentAdoption!.previousAttemptIds, ["old-data-answer"]);
  assert.deepEqual(effectiveDataDerivationAssessmentPolicy(adopted), DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.equal(effectiveDataDerivationAssessmentPolicy(adopted, f.current.attempts[0]), undefined);
  assert.deepEqual(effectiveDataDerivationAssessmentPolicy(adopted, { id: "future-correction" }), DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.notEqual(fingerprintForSession(f.current), fingerprintForSession(adopted));
  assert.deepEqual(await f.controller.read(adopted.id), adopted);
  const restartStore = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  const restarted = new V4Controller({ store: restartStore, provider: f.provider, stageProtocols: [manualResearchProtocol] });
  try { assert.deepEqual(await restarted.read(adopted.id), adopted); } finally { restarted.dispose(); }
  assert.deepEqual(await f.controller.adoptDataDerivationAssessmentPolicy(adopted.id, input), adopted, "exact replay is passive");
});

test("future prepared correction receives native policy without reinterpreting old raw reply or resetting its allowance", async t => {
  const f = await fixture(t), adopted = await f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, inputFor(f.current));
  const prepared = await f.controller.command(adopted.id, { action: "continue", requestId: "explicit-new-format-correction" });
  assert(prepared.activeAttemptId, prepared.repairIssues.join("; "));
  const attempt = prepared.attempts.find(item => item.id === prepared.activeAttemptId)!;
  assert.equal(attempt.kind, "format_repair"); assert.equal(attempt.status, "waiting_manual");
  assert.equal(attempt.preparedInput!.responseTemplate.templateKind, "data_derivation_assessment_slots_v1");
  assert.deepEqual(f.captured.at(-1)!.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.deepEqual(prepared.attempts[0], f.current.attempts[0]);
  assert.equal(prepared.totalRequests, f.current.totalRequests + 1);
  assert.equal(prepared.stages.data_need_check.calls.format_repair, f.current.stages.data_need_check.calls.format_repair + 1);
  assert.equal(prepared.deadlineAt, f.current.deadlineAt);
});

test("operator-paused upstream boundary is eligible but ordinary ready state never silently adopts", async t => {
  const f = await fixture(t, false, false);
  const adopted = await f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, inputFor(f.current)); receiptOnly(f.current, adopted);
  const ready = structuredClone(f.current); ready.status = "ready"; delete ready.forwardOperatorPaused;
  assert.match(dataDerivationAssessmentAdoptionBlocker(ready)!, /operator-paused/);
});

test("wrong policy, version, snapshot, revision and extra command fields fail without writes", async t => {
  const f = await fixture(t), input = inputFor(f.current);
  for (const replacement of [{ policyId: "unknown" }, { version: "unknown" }, { expectedRevision: -1 }, { expectedRevision: 0 },
    { previousSessionSha256: "0".repeat(64) }, { previousSessionSha256: "bad" }, { resume: true }]) {
    await assert.rejects(f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, { ...input, ...replacement }));
    assert.deepEqual(await f.controller.read(f.current.id), f.current);
  }
  const adopted = await f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, input);
  await assert.rejects(f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, { ...input, previousSessionSha256: "1".repeat(64) }), /different explicit checkpoint/);
  await assert.rejects(f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, inputFor(adopted)), /different explicit checkpoint/);
  assert.deepEqual(await f.controller.read(adopted.id), adopted);
});

test("only idle nonterminal manual checkpoints with no accepted Data/Derivation are eligible", async t => {
  const f = await fixture(t);
  const mutate: Array<(state: V4Session) => void> = [
    state => { delete state.manualProvider; }, state => { state.stageProtocolId = "other"; }, state => { state.status = "ready"; },
    state => { delete state.forwardOperatorPaused; }, state => { state.activeAttemptId = "old-data-answer"; },
    state => { state.activeCommandKey = "active"; }, state => { state.commands.push({ key: "a", payloadSha256: "a".repeat(64), status: "running", revisionStarted: 0 }); },
    state => { state.forwardCompletion = { outcome: "technical_stop", issues: [] }; },
    state => { state.terminal = { kind: "technical_stop" } as V4Session["terminal"]; },
    state => { state.pendingWorkspaceTool = { attemptId: "old-data-answer" } as V4Session["pendingWorkspaceTool"]; },
    state => { state.attempts[0].status = "waiting_manual"; }, state => { state.attempts[0].status = "dispatching"; },
    state => { state.attempts[0].status = "response_recorded"; }, state => { state.attempts[0].status = "tool_requested"; },
    state => { state.stages.data_need_check.status = "accepted"; }, state => { state.stages.derivation_review.status = "not_executed"; },
    state => { state.stages.data_need_check.acceptedArtifactIds = ["accepted-data"]; }, state => { state.attempts[0].status = "accepted"; },
    state => { state.artifacts.push({ ...researchFixtureArtifact("data_need_check", {}, "data_need_check"), author: "simulated_api" }); },
    state => { state.stageId = "data_contract"; }, state => { state.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING }; },
  ];
  for (const change of mutate) { const state = structuredClone(f.current); change(state); assert(dataDerivationAssessmentAdoptionBlocker(state)); }
  assert.equal(dataDerivationAssessmentAdoptionBlocker(f.current), null);
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} journal forbids adoption with any simultaneous scientific, budget or state rewrite`, async t => {
  const f = await fixture(t, compact), input = inputFor(f.current);
  const legitimate = structuredClone(f.current); legitimate.revision++;
  legitimate.dataDerivationAssessmentAdoption = { schemaVersion: "v4-data-derivation-assessment-adoption-v1", sessionId: f.current.id, policyId: input.policyId,
    binding: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, previousRevision: f.current.revision,
    previousSessionSha256: input.previousSessionSha256, previousAttemptIds: f.current.attempts.map(attempt => attempt.id),
    stageId: f.current.stageId, adoptedAt: f.current.lastObservedAt + 1 };
  for (const change of [
    (state: V4Session) => { state.artifacts[0].content.science = "rewritten"; },
    (state: V4Session) => { state.attempts[0].response += "altered"; },
    (state: V4Session) => { state.attempts[0].preparedInput!.prompt += "altered"; },
    (state: V4Session) => { state.deadlineAt++; }, (state: V4Session) => { state.lastObservedAt++; },
    (state: V4Session) => { state.totalRequests = 0; }, (state: V4Session) => { state.nextCallKind = "author"; },
    (state: V4Session) => { state.status = "ready"; }, (state: V4Session) => { state.repairIssues = []; },
    (state: V4Session) => { state.dataDerivationAssessmentAdoption!.previousSessionSha256 = "0".repeat(64); },
    (state: V4Session) => { state.dataDerivationAssessmentAdoption!.previousAttemptIds = []; },
  ]) {
    const changed = structuredClone(legitimate); change(changed);
    await assert.rejects(f.store.commit(changed.id, f.current.revision, changed), /Data and Derivation/);
    assert.deepEqual(await f.controller.read(f.current.id), f.current);
  }
  await f.store.commit(legitimate.id, f.current.revision, legitimate);
  assert.deepEqual(await f.controller.read(legitimate.id), legitimate);
});

test("compact and hydrated snapshot commitments agree and reject mismatched slot metadata", async t => {
  const f = await fixture(t, true);
  const wire = await f.raw.read(f.current.id);
  assert(wire); assert.equal(dataDerivationAssessmentAdoptionSnapshotSha256(wire), dataDerivationAssessmentAdoptionSnapshotSha256(f.current));
  type TestWire = V4Session & { __v4CompactStorage: { slots: Array<{ index: number; blob: { sha256: string } }> } };
  const changed = structuredClone(wire) as TestWire; changed.__v4CompactStorage.slots[0].index++;
  assert.throws(() => dataDerivationAssessmentAdoptionSnapshotSha256(changed), /exact adoption slot/);
  const changedHash = structuredClone(wire) as TestWire; changedHash.__v4CompactStorage.slots[0].blob.sha256 = "a".repeat(64);
  assert.notEqual(dataDerivationAssessmentAdoptionSnapshotSha256(changedHash), dataDerivationAssessmentAdoptionSnapshotSha256(f.current));
});

test("adoption receipt and creation absence stay immutable on subsequent revisions", async t => {
  const f = await fixture(t), adopted = await f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, inputFor(f.current));
  for (const change of [
    (state: V4Session) => { delete state.dataDerivationAssessmentAdoption; },
    (state: V4Session) => { state.dataDerivationAssessmentAdoption!.adoptedAt++; },
    (state: V4Session) => { state.dataDerivationAssessmentAdoption!.previousAttemptIds = []; },
    (state: V4Session) => { state.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING }; },
  ]) { const next = structuredClone(adopted); next.revision++; change(next); await assert.rejects(f.store.commit(next.id, adopted.revision, next), /Data and Derivation/); }
  assert.deepEqual(await f.controller.read(adopted.id), adopted);
  const malformed = structuredClone(adopted); malformed.dataDerivationAssessmentAdoption!.binding.sha256 = "f".repeat(64);
  assert.equal(validDataDerivationAssessmentAdoptionSession(malformed), false);
  assert.throws(() => effectiveDataDerivationAssessmentPolicy(malformed), /Invalid/);
});

test("new creation-bound sessions remain native without an adoption receipt", async t => {
  const f = await fixture(t, false, false);
  const state = await f.controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: config, dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } });
  assert.equal(state.dataDerivationAssessmentAdoption, undefined);
  assert.deepEqual(effectiveDataDerivationAssessmentPolicy(state), DATA_DERIVATION_ASSESSMENT_BINDING);
});

test("low-level explicit adoption POST is passive and rejects payloads that attempt to resume", async t => {
  const f = await fixture(t), router = createV4Router(f.controller);
  const layer = router.stack.find(item => item.route?.path === "/sessions/:id/data-derivation-assessment-policy" && item.route.methods.post); assert(layer);
  const handler = layer.route.stack[0].handle as (request: Request, response: Response, next: NextFunction) => void;
  const invoke = (body: unknown) => new Promise<V4Session>((resolve, reject) => handler({ body, params: { id: f.current.id } } as unknown as Request,
    { json(value: V4Session) { resolve(value); } } as Response, reject));
  await assert.rejects(invoke({ ...inputFor(f.current), resume: true }), /exact revision/);
  const adopted = await invoke(inputFor(f.current)); receiptOnly(f.current, adopted);
  assert.equal(f.captured.length, 0); assert.equal(adopted.activeAttemptId, null);
});

test("a backward adoption clock fails without changing the checkpoint or deadline", async t => {
  const f = await fixture(t); f.setClock(f.current.lastObservedAt - 1);
  await assert.rejects(f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, inputFor(f.current)), /Invalid adoption clock/);
  assert.deepEqual(await f.controller.read(f.current.id), f.current);
});

test("receipt cannot be copied across sessions or carry unrecognized fields", async t => {
  const f = await fixture(t), adopted = await f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, inputFor(f.current));
  const transplanted = structuredClone(adopted); transplanted.id = "v4-different-session";
  assert.equal(validDataDerivationAssessmentAdoptionSession(transplanted), false);
  assert.throws(() => effectiveDataDerivationAssessmentPolicy(transplanted), /Invalid/);
  const unexpected = structuredClone(adopted);
  (unexpected.dataDerivationAssessmentAdoption as unknown as Record<string, unknown>).allowScientificRewrite = true;
  assert.equal(validDataDerivationAssessmentAdoptionSession(unexpected), false);
  const badPrefix = structuredClone(adopted); badPrefix.dataDerivationAssessmentAdoption!.previousAttemptIds = ["other-attempt"];
  assert.equal(validDataDerivationAssessmentAdoptionSession(badPrefix), false);
});

test("concurrent identical adoption uses a single CAS revision; explicit repeat remains passive", async t => {
  const f = await fixture(t), input = inputFor(f.current);
  const results = await Promise.allSettled([
    f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, input),
    f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, input),
  ]);
  assert(results.some(result => result.status === "fulfilled"));
  const current = await f.controller.read(f.current.id); assert(current); receiptOnly(f.current, current);
  assert.deepEqual(await f.controller.adoptDataDerivationAssessmentPolicy(f.current.id, input), current);
});
