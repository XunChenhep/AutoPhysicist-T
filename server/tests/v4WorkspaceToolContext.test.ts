/** Fast synthetic capacity tests. The only store is an in-memory CAS map; all source HTTP is injected. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider, MODEL_CAPACITY_POLICY } from "../../shared/model-capacity.mjs";
import { effectiveManualProvider, fingerprintForSession, manualProviderHash, stageContract, subjectForSession } from "../src/v4/contract.js";
import { V4Controller } from "../src/v4/controller.js";
import { retrieveLiveFullText } from "../src/v4/liveFullText.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { V4OperatorActionRequired } from "../src/v4/manualResearchPolicy.js";
import { V4ResultValidationError } from "../src/v4/contract.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import type { V4PendingWorkspaceTool, V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import { checkWorkspaceToolContinuationContext } from "../src/v4/workspaceToolContext.js";
import { workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { researchContextReadingHistory } from "../src/v4/researchContext.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { hasForwardRuntimePolicy, remainingTaskRequests, stageCallLimit } from "../src/v4/forwardRuntimePolicy.js";
import { providerInputAdmissionForAttempt } from "../src/v4/providerInputAdmission.js";
import { PROGRAM_AMENDMENT_BINDING, programAmendmentPolicyForAttempt } from "../src/v4/programAmendmentPolicy.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest, researchFixtureReceipt } from "./helpers/v4ResearchFixture.js";

class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-workspace-context-test";
  session: V4Session | null = null;
  commits = 0;
  constructor(private readonly historicalByteAdmission = false) {}
  async create(session: V4Session) { assert.equal(this.session, null); this.session = structuredClone(session);
    // This suite's shallow receipts exercise historical capacity projection, not trusted Data supply admission.
    delete this.session.dataSupplyPolicy;
    if (this.historicalByteAdmission) delete this.session.providerInputAdmissionPolicy; }
  async read(id: string) { return this.session?.id === id ? structuredClone(this.session) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.session?.id !== id || this.session.revision !== revision) throw new V4StoreConflictError();
    this.session = structuredClone(next); this.commits++;
  }
}
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const query = { id: "synthetic-full-text", provider: "arxiv" as const, query: "2501.00001v1" };
type Records = Parameters<typeof checkWorkspaceToolContinuationContext>[2];
async function fixture(historicalByteAdmission = false) {
  const store = new MemoryStore(historicalByteAdmission);
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("This pure context test must not reserve or call a provider."); } } });
  const created = await controller.create({ seed: { synthetic: true, description: "Capacity-only test source, not a scientific paper." }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-capacity-author") });
  if (historicalByteAdmission) delete created.providerInputAdmissionPolicy;
  delete created.dataSupplyPolicy;
  const artifacts = [created.artifacts[0], ...researchFixtureInitialArtifacts().slice(1)];
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract"]) {
    const response = providedResearchTestResult(researchFixtureRequest(stageId, artifacts)), artifact = response.artifacts[0];
    artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, stageId));
  }
  const session = { ...created, stageId: "data_auto_acquisition", artifacts };
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: session.stageId, attemptId: "synthetic-tool-attempt",
    responseSha256: "a".repeat(64), inputFingerprint: fingerprintForSession(session), policyArtifactId: "external:synthetic-policy", policySha256: "b".repeat(64), tool: "arxiv_full_text", queries: [query] };
  session.pendingWorkspaceTool = pending;
  store.session = structuredClone(session);
  return { session, pending, store, controller };
}
async function completeRecords(pending: V4PendingWorkspaceTool): Promise<Records> {
  const result = await retrieveLiveFullText({ sourceScopeSha256: "c".repeat(64), queries: [query] }, { transport: { mode: "injected_test", send: async url => {
    assert.equal(url, `https://arxiv.org/src/${query.query}`);
    return new Response(String.raw`\documentclass{article}\begin{document}Synthetic complete paper, not actual arXiv content. \[u=3v\]\end{document}`);
  } } });
  assert.equal(result.evidenceRecords.length, 1);
  const workspaceToolBinding = workspaceToolReceiptBinding(pending, "completed");
  return [{ requestId: "synthetic-root", content: { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding, retrievalResult: result, syntheticOrderProbe: { z: 1, Z: 2, a: 3, A: 4, _A: 5 } } },
  ...result.evidenceRecords.map((record, index) => ({ requestId: `synthetic-document:${index}`, content: { ...record, workspaceToolBinding } }))];
}
function actualRequest(session: V4Session, pending: V4PendingWorkspaceTool): V4ProviderRequest {
  const provider = effectiveManualProvider(session)!;
  const providerInputPolicy = providerInputAdmissionForAttempt(session, { id: `${pending.attemptId}:actual-test-request` });
  const amendmentPolicy = programAmendmentPolicyForAttempt(session, { id: `${pending.attemptId}:actual-test-request` });
  return { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: `${pending.attemptId}:actual-test-request`, stageId: session.stageId,
    ...(providerInputPolicy ? { providerInputAdmissionPolicy: providerInputPolicy } : {}),
    ...(amendmentPolicy ? { programAmendmentPolicy: amendmentPolicy } : {}),
    ...(session.forwardRuntimePolicy ? { forwardRuntimePolicy: { ...session.forwardRuntimePolicy } } : {}),
    ...(session.responseRecoveryPolicy ? { responseRecoveryPolicy: { ...session.responseRecoveryPolicy } } : {}),
    ...(session.stageContinuityPolicy ? { stageContinuityPolicy: { ...session.stageContinuityPolicy } } : {}),
    ...(session.evidenceIntegrityPolicy ? { evidenceIntegrityPolicy: { ...session.evidenceIntegrityPolicy } } : {}),
    ...(session.contextEconomyPolicy ? { contextEconomyPolicy: { ...session.contextEconomyPolicy } } : {}),
    ...(session.forwardCompletion ? { forwardCompletion: structuredClone(session.forwardCompletion) } : {}),
    remainingReadingBudget: {
      requests: Math.min(hasForwardRuntimePolicy(session) ? remainingTaskRequests(session, session.stageId, "artifact_access")
        : session.limits.taskRequests - session.totalRequests, session.limits.stageRequests - session.stages[session.stageId].requests),
      artifactAccess: stageCallLimit(session, "artifact_access") - session.stages[session.stageId].calls.artifact_access,
    },
    contextReadingHistory: researchContextReadingHistory(session),
    kind: "artifact_access", modelId: provider.modelId, inputFingerprint: fingerprintForSession(session), subject: subjectForSession(session), artifacts: structuredClone(session.artifacts),
    requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: [], signal: new AbortController().signal, manualProvider: structuredClone(provider) };
}
function distinctText(prefix: string, bytes: number) {
  const blocks: string[] = [];
  for (let index = 0; blocks.length * 64 < bytes; index++) blocks.push(hash(`${prefix}:${index}`));
  return blocks.join("").slice(0, bytes);
}
function textRecord(requestId: string, text: string): Records[number] {
  return { requestId, content: { schemaVersion: "synthetic-text-only-record", category: "literature_document", accessLevel: "full_text",
    title: `Synthetic unique text ${requestId}`, text, contentBase64: Buffer.from(text).toString("base64") } };
}

test("continuation context: complete acquired root and separate full text fit without mutating or reserving", async t => {
  const f = await fixture(); t.after(() => f.controller.dispose()); const records = await completeRecords(f.pending);
  const before = structuredClone({ session: f.session, pending: f.pending, records });
  const result = checkWorkspaceToolContinuationContext(f.session, f.pending, records);
  assert.equal(result.fits, true); if (result.fits) { assert(result.inputBytes > 0); assert(result.inputBytes <= 584_000); }
  assert.deepEqual({ session: f.session, pending: f.pending, records }, before); assert.equal(f.store.commits, 0);
  assert.equal(f.session.totalRequests, 0); assert.equal(f.session.attempts.length, 0);
});

for (const historical of [false, true]) test(`continuation context: ${historical ? "historical absence" : "creation-bound program amendment"} matches the complete actual review request`, async t => {
  const f = await fixture(); t.after(() => f.controller.dispose());
  for (const stageId of ["data_auto_acquisition", "data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review",
    "calculation_need_check", "programming_plan", "program_data_preparation", "program_execution"]) {
    if (stageId === "program_execution") f.session.artifacts.push({ ...researchFixtureReceipt(f.session.artifacts), author: "local_mechanical" });
    const result = providedResearchTestResult(researchFixtureRequest(stageId, f.session.artifacts));
    f.session.artifacts.push(...result.artifacts.map(artifact => researchFixtureArtifact(artifact.kind, artifact.content, stageId)));
  }
  if (historical) delete f.session.programAmendmentPolicy;
  f.session.stageId = "computation_review"; f.pending.stageId = f.session.stageId;
  f.pending.inputFingerprint = fingerprintForSession(f.session); f.store.session = structuredClone(f.session);
  const records = [textRecord("synthetic-review-context-only", "Synthetic supplemental context record. This preflight grants no tool authorization.")];
  const before = structuredClone(f.session), preview = checkWorkspaceToolContinuationContext(f.session, f.pending, records);
  assert.equal(preview.fits, true); assert.deepEqual(f.session, before); assert.equal(f.store.commits, 0);
  delete f.store.session!.pendingWorkspaceTool;
  let admitted = f.session;
  for (const record of records) admitted = await f.controller.appendEvidence(admitted.id, { ...record, inputFingerprint: fingerprintForSession(admitted) }, true);
  // Compare identical request identity so the measured byte difference only
  // reflects policy/context projection, not an unrelated attempt-label length.
  const request = { ...actualRequest(admitted, f.pending), attemptId: `${f.pending.attemptId}:context-preflight` }, prepared = manualResearchProtocol.prepare(request);
  assert.deepEqual(request.programAmendmentPolicy, historical ? undefined : PROGRAM_AMENDMENT_BINDING);
  assert.deepEqual(prepared.responseTemplate.programAmendmentPolicy, historical ? undefined : PROGRAM_AMENDMENT_BINDING);
  assert.deepEqual(preview, { fits: true, inputBytes: prepared.inputBytes }, "Preflight must include exactly the same amendment instructions and template as the actual stage request");
  assert.equal(admitted.totalRequests, before.totalRequests); assert.equal(admitted.attempts.length, before.attempts.length);
});

test("continuation context: sequential fingerprint, canonical hash and id match actual in-memory controller admission including a recovered prefix", async t => {
  const f = await fixture(); t.after(() => f.controller.dispose()); const records = await completeRecords(f.pending);
  const budget = workspaceRetrievalBudget(4);
  const before = checkWorkspaceToolContinuationContext(f.session, f.pending, records, budget); assert.equal(before.fits, true);
  // This test compares the real appendEvidence byte/binding operation, not the already separately tested tool lifecycle.
  // Pending control state does not enter a scientific fingerprint; keep the memory controller at an idle admission checkpoint.
  delete f.store.session!.pendingWorkspaceTool;
  let admitted = f.session;
  for (const [index, record] of records.entries()) {
    const priorFingerprint = fingerprintForSession(admitted);
    admitted = await f.controller.appendEvidence(admitted.id, { ...record, inputFingerprint: priorFingerprint }, true);
    const item = admitted.artifacts.at(-1)!;
    assert.equal(item.id, `external:${hash(JSON.stringify(record.requestId))}`); assert.equal(item.content.sourceInputFingerprint, priorFingerprint);
    assert.deepEqual(checkWorkspaceToolContinuationContext({ ...admitted, pendingWorkspaceTool: f.pending }, f.pending, records, budget), before, `Already-admitted prefix ${index + 1} remains exactly equivalent.`);
  }
  assert.notEqual(admitted.artifacts.at(-1)!.content.sourceInputFingerprint, admitted.artifacts.at(-2)!.content.sourceInputFingerprint);
  const prepared = manualResearchProtocol.prepare({ ...actualRequest(admitted, f.pending), workspaceRetrievalBudget: budget });
  assert.deepEqual(prepared.workspaceRetrievalBudget, budget);
  assert.deepEqual(prepared.responseTemplate.responseRecoveryPolicy, admitted.responseRecoveryPolicy);
  assert.deepEqual(prepared.responseTemplate.stageContinuityPolicy, admitted.stageContinuityPolicy);
  assert.deepEqual(prepared.responseTemplate.evidenceIntegrityPolicy, admitted.evidenceIntegrityPolicy);
  assert.match(prepared.prompt, /BOUND FORWARD RUNTIME POLICY/);
  assert.deepEqual(before, { fits: true, inputBytes: prepared.inputBytes });
  const corrupted = structuredClone({ ...admitted, pendingWorkspaceTool: f.pending }); corrupted.artifacts.at(-1)!.content.sourceInputFingerprint = "d".repeat(64);
  assert.throws(() => checkWorkspaceToolContinuationContext(corrupted, f.pending, records), /immutable receipt|sequential input binding/);
});

test("continuation context: historical sessions keep their own instructions, without silently acquiring the bound policy", async t => {
  const f = await fixture(true); t.after(() => f.controller.dispose());
  delete f.session.forwardRuntimePolicy;
  delete f.session.responseRecoveryPolicy;
  delete f.session.stageContinuityPolicy;
  delete f.session.evidenceIntegrityPolicy;
  f.pending.inputFingerprint = fingerprintForSession(f.session);
  f.store.session = structuredClone(f.session);
  const records = await completeRecords(f.pending), original = structuredClone(f.session);
  const preview = checkWorkspaceToolContinuationContext(f.session, f.pending, records);
  assert.equal(preview.fits, true); assert.deepStrictEqual(f.session, original);
  delete f.store.session!.pendingWorkspaceTool;
  let admitted = f.session;
  for (const record of records) admitted = await f.controller.appendEvidence(admitted.id, { ...record, inputFingerprint: fingerprintForSession(admitted) }, true);
  const prepared = manualResearchProtocol.prepare(actualRequest(admitted, f.pending));
  assert.doesNotMatch(prepared.prompt, /BOUND FORWARD RUNTIME POLICY/);
  assert.equal(actualRequest(admitted, f.pending).responseRecoveryPolicy, undefined);
  assert.equal(prepared.responseTemplate.responseRecoveryPolicy, undefined);
  assert.equal(actualRequest(admitted, f.pending).stageContinuityPolicy, undefined);
  assert.equal(prepared.responseTemplate.stageContinuityPolicy, undefined);
  assert.equal(Object.hasOwn(actualRequest(admitted, f.pending), "evidenceIntegrityPolicy"), false);
  assert.equal(Object.hasOwn(admitted, "evidenceIntegrityPolicy"), false);
  assert.equal(prepared.responseTemplate.evidenceIntegrityPolicy, undefined);
  assert.equal(prepared.responseTemplate.dispositionRules, undefined);
  assert.deepStrictEqual(preview, { fits: true, inputBytes: prepared.inputBytes });
  assert.equal(admitted.totalRequests, 0); assert.equal(admitted.attempts.length, 0);
});

test("continuation context: bound adverse earlier outputs remain in the preview exactly as in the real request", async t => {
  const f = await fixture(); t.after(() => f.controller.dispose());
  const adverse = researchFixtureArtifact("synthetic_adverse_earlier_output", { summary: "Complete synthetic adverse finding, never a real scientific pass.", evidenceIds: [] }, "reference_intake");
  const downgrade = { ...researchFixtureArtifact("workflow_downgrade", { reason: "Retain the complete prior adverse record." }, "reference_intake"), author: "local_mechanical" as const };
  f.session.artifacts.push(adverse, downgrade);
  f.session.forwardCompletion = { outcome: "evidence_insufficient", issues: [{ stageId: "reference_intake", kind: "evidence_insufficient", reason: "Synthetic prior adverse assessment.", decisionAttemptId: null }] };
  f.pending.inputFingerprint = fingerprintForSession(f.session);
  f.store.session = structuredClone(f.session);
  const records = await completeRecords(f.pending), original = structuredClone(f.session);
  const preview = checkWorkspaceToolContinuationContext(f.session, f.pending, records);
  assert.equal(preview.fits, true); assert.deepStrictEqual(f.session, original); assert.equal(f.store.commits, 0);
  delete f.store.session!.pendingWorkspaceTool;
  let admitted = f.session;
  for (const record of records) admitted = await f.controller.appendEvidence(admitted.id, { ...record, inputFingerprint: fingerprintForSession(admitted) }, true);
  const request = actualRequest(admitted, f.pending), prepared = manualResearchProtocol.prepare(request);
  for (const item of [adverse, downgrade]) assert(prepared.readArtifactIds.includes(item.id));
  assert.deepStrictEqual(request.forwardCompletion, f.session.forwardCompletion);
  assert.deepStrictEqual(preview, { fits: true, inputBytes: prepared.inputBytes });
  assert.equal(admitted.totalRequests, 0); assert.equal(admitted.attempts.length, 0);
});

test("continuation context: soft band is admitted but historical hard bounds and the split ceiling remain without changes", async t => {
  const f = await fixture(true); t.after(() => f.controller.dispose());
  const first = distinctText("first-unique-paper", 300 * 1024), second = distinctText("second-unique-paper", 300 * 1024); assert.notEqual(first, second);
  const records = [textRecord("synthetic-paper-1", first), textRecord("synthetic-paper-2", second)];
  const before = structuredClone({ session: f.session, pending: f.pending, records });
  const result = checkWorkspaceToolContinuationContext(f.session, f.pending, records);
  assert.equal(result.fits, true); if (result.fits) assert(result.inputBytes > 584000 && result.inputBytes <= 1168000);
  const historical = structuredClone(f.session); delete historical.contextAdmissionPolicy;
  const old = checkWorkspaceToolContinuationContext(historical, f.pending, records);
  assert.equal(old.fits, false); if (!old.fits) assert.match(old.reason, /(?:Complete request needs|Context capacity recovery).*584000/);
  const oversized = [...records, textRecord("synthetic-paper-3", distinctText("third-unique-paper", 300 * 1024)),
    textRecord("synthetic-paper-4", distinctText("fourth-unique-paper", 300 * 1024))];
  const split = checkWorkspaceToolContinuationContext(f.session, f.pending, oversized);
  assert.equal(split.fits, false); if (!split.fits) assert.match(split.reason, /Context capacity recovery/);
  assert.deepEqual({ session: f.session, pending: f.pending, records }, before); assert.equal(f.store.commits, 0);
});

test("continuation context: historical smaller capacity is not expanded and only explicit effective adoption governs future context", async t => {
  const f = await fixture(true); t.after(() => f.controller.dispose());
  f.session.manualProvider = { modelId: f.session.manualProvider!.modelId, contextTokens: 100_000, maxOutputTokens: 20_000, safetyTokens: 5_000 };
  f.session.manualProviderSha256 = manualProviderHash(f.session.manualProvider);
  f.pending.inputFingerprint = fingerprintForSession(f.session);
  const records = [textRecord("synthetic-adoption-text", distinctText("unique-adoption", 90 * 1024))];
  const small = structuredClone(f.session); const denied = checkWorkspaceToolContinuationContext(f.session, f.pending, records);
  assert.equal(denied.fits, false); assert.deepEqual(f.session, small);
  const provider = fixedManualProvider(f.session.manualProvider.modelId);
  f.session.capacityPolicyAdoption = { policyId: MODEL_CAPACITY_POLICY.id, previousRevision: 0, adoptedAt: f.session.createdAt,
    previousManualProviderSha256: f.session.manualProviderSha256, manualProvider: provider, manualProviderSha256: manualProviderHash(provider) };
  f.pending.inputFingerprint = fingerprintForSession(f.session);
  const adopted = structuredClone(f.session);
  assert.equal(checkWorkspaceToolContinuationContext(f.session, f.pending, records).fits, true);
  assert.deepEqual(f.session, adopted); assert.equal(f.session.manualProvider.contextTokens, 100_000); assert.equal(f.store.commits, 0);
});

test("continuation context: missing scientific authority and malformed provider errors are not swallowed as capacity failures", async t => {
  const f = await fixture(); t.after(() => f.controller.dispose()); const records = await completeRecords(f.pending);
  const missing = structuredClone(f.session); missing.artifacts = missing.artifacts.filter(item => item.kind !== "data_contract");
  assert.throws(() => checkWorkspaceToolContinuationContext(missing, f.pending, records), V4ResultValidationError);
  const badProvider = structuredClone(f.session); badProvider.manualProvider!.maxOutputTokens = badProvider.manualProvider!.contextTokens;
  assert.throws(() => checkWorkspaceToolContinuationContext(badProvider, f.pending, records), V4ResultValidationError);
  const unrelatedAction = structuredClone(f.session); unrelatedAction.stageId = "program_execution"; unrelatedAction.pendingWorkspaceTool!.stageId = "program_execution";
  assert.throws(() => checkWorkspaceToolContinuationContext(unrelatedAction, unrelatedAction.pendingWorkspaceTool!, records), error =>
    error instanceof V4OperatorActionRequired && /awaits an engine-observed receipt/.test(error.message)
      && /no separate per-run approval is required/.test(error.message), "Missing real execution evidence remains a non-capacity error, without reintroducing per-run approval.");
  assert.throws(() => checkWorkspaceToolContinuationContext(f.session, { ...f.pending, stageId: "literature_survey" }, records), /exact current manual workspace tool binding/);
  assert.throws(() => checkWorkspaceToolContinuationContext(f.session, f.pending, [records[0], records[0]]), /unique receipt record inventory/);
});
