/** Synthetic local fixtures only; no real scientific execution or HTTP. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createHash } from "node:crypto";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { manualResearchProtocol, admittedExecutionArtifacts } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { CONTEXT_READING_KIND, CONTEXT_READING_VERSION, recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { CONTEXT_CAPACITY_FAILURE } from "../src/v4/contextCapacityFailure.js";
import { buildLinkedContinuation } from "../src/v4/linkedContinuation.js";
import { researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult, researchFixtureArtifact as artifact, researchFixtureReceipt } from "./helpers/v4ResearchFixture.js";
import type { V4Session } from "../src/v4/types.js";
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
async function fixture(t: TestContext, large = false, historical = false, inflateFirst = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-context-controller-test-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  // These fixtures intentionally exercise the historical byte-admission and
  // recovery contracts, before provider-enforced admission was introduced.
  const create = store.create.bind(store);
  store.create = async s => { const old = structuredClone(s); delete old.providerInputAdmissionPolicy;
    if (historical) delete old.contextAdmissionPolicy; await create(old); };
  const controllers: V4Controller[] = [];
  const protocol = inflateFirst ? { ...manualResearchProtocol, prepare: (r: Parameters<typeof manualResearchProtocol.prepare>[0]) => {
    const original = manualResearchProtocol.prepare(r);
    if (r.stageId !== "program_execution" || r.contextRiskProbeUsed) return original;
    const prompt = "Synthetic context-only padding. ".repeat(20000) + original.prompt;
    const result = recoverContextInput(r, prompt, original);
    return { ...original, ...result.fields, prompt: result.prompt, promptSha256: hash(result.prompt), inputBytes: Buffer.byteLength(result.prompt), inputTokenUpperBound: Buffer.byteLength(result.prompt) };
  } } : manualResearchProtocol;
  const restart = () => { const c = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation", complete: async () => { throw new Error("No real dispatch in synthetic fixture."); } } }); controllers.push(c); return c; };
  const controller = restart(), created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-context-author"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  delete created.providerInputAdmissionPolicy;
  if (historical) delete created.contextAdmissionPolicy;
  t.after(async () => { controllers.forEach(c => c.dispose()); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-context-controller-test-/); await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf("program_execution"))) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(...result.artifacts.map(a => artifact(a.kind, a.content, stage)));
  }
  const receipt = researchFixtureReceipt(artifacts); receipt.author = "local_mechanical";
  if (large) {
    const text = Array.from({ length: 10800 }, (_, i) => hash(`synthetic-${i}`)).join("\n");
    // Three complete independently named output texts exceed a single packet.
    const outputs = Array.from({ length: 3 }, (_, i) => { const part = text.slice(i * 234000, (i + 1) * 234000); return { outputId: `O${i + 1}`, relativePath: `synthetic-${i}.txt`, text: part, contentBase64: Buffer.from(part).toString("base64"), sha256: hash(part), bytes: Buffer.byteLength(part) }; });
    (receipt.content.record as Record<string, unknown>).outputs = outputs;
    receipt.sha256 = artifact(receipt.kind, receipt.content).sha256;
  }
  artifacts.push(receipt);
  const state: V4Session = { ...created, revision: 1, stageId: "program_execution", status: "ready", artifacts };
  for (const id of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(state.stageId))) { state.stages[id].status = "accepted"; state.stages[id].acceptedArtifactIds = artifacts.filter(a => a.stageId === id).map(a => a.id); }
  await store.commit(state.id, 0, state);
  return { root, store, controller, restart, state, receipt };
}
function answer(state: V4Session) {
  const a = state.attempts.at(-1)!, t = a.preparedInput!.responseTemplate;
  assert.equal(t.templateKind, CONTEXT_READING_VERSION);
  const outputs = (state.artifacts.find(x => x.id === "external:receipt")!.content.record as { outputs: Array<{ outputId: string; text: string }> }).outputs;
  return { schemaVersion: CONTEXT_READING_VERSION, batchId: t.batchId, inputFingerprint: a.inputFingerprint, mode: t.mode,
    notes: (t.units as Array<{ unitId: string; outputId: string }>).map(u => ({ unitId: u.unitId, status: "read_with_limitations", findings: "Synthetic transport check only.", limitations: ["No real scientific verdict."], excerpts: [{ start: 0, end: 30, text: outputs.find(o => o.outputId === u.outputId)!.text.slice(0, 30) }] })) };
}
function submission(state: V4Session) { const a = state.attempts.at(-1)!; return { requestId: `answer-${a.id}`, attemptId: a.id, inputFingerprint: a.inputFingerprint, promptSha256: a.preparedInput!.promptSha256, response: JSON.stringify(answer(state)) }; }

test("context recovery controller preserves counted readings across restart and reserves the final assessment", async t => {
  const f = await fixture(t, true), original = structuredClone(f.state.artifacts);
  let state = await f.controller.command(f.state.id, { requestId: "batch1", action: "continue" });
  assert.equal(state.totalRequests, 1); const reply = submission(state);
  const restarted = f.restart(); state = await restarted.submitManual(state.id, reply);
  assert.equal(state.attempts.at(-1)!.status, "reading_recorded"); assert.equal(state.stageId, "program_execution");
  assert.deepEqual(await restarted.submitManual(state.id, reply), state);
  state = await restarted.command(state.id, { requestId: "batch2", action: "continue" });
  state = await restarted.submitManual(state.id, submission(state));
  assert.equal(state.totalRequests, 2); assert.equal(state.artifacts.filter(a => a.kind === CONTEXT_READING_KIND).length, 2);
  state = await f.restart().command(state.id, { requestId: "assessment", action: "continue" });
  assert.equal(state.totalRequests, 3); assert.equal(state.stages.program_execution.calls.artifact_access, 2);
  assert.equal(state.attempts.at(-1)!.preparedInput!.responseTemplate.contextRecovery !== undefined, true);
  assert.deepEqual(state.artifacts.slice(0, original.length), original);
  assert.equal(state.stages.program_execution.status, "active"); assert.equal(state.terminal, null);
});

test("known provider capacity rejection stays charged, remains schedulable and never resends identical input", async t => {
  const f = await fixture(t), first = await f.controller.command(f.state.id, { requestId: "first", action: "continue" }), a = first.attempts.at(-1)!;
  const failure = { attemptId: a.id, inputFingerprint: a.inputFingerprint, error: `${CONTEXT_CAPACITY_FAILURE} synthetic complete HTTP 400`, retryable: false, receiptSha256: hash("rejection") };
  const failed = await f.controller.failManualDispatch(first.id, failure);
  assert.equal(failed.status, "ready"); assert.equal(failed.nextCallKind, "artifact_access"); assert.equal(failed.totalRequests, 1);
  assert.equal(failed.contextRecoveryLimit!.inputBytes, Math.floor(a.preparedInput!.inputBytes * .75));
  assert.equal(failed.stages.program_execution.calls.transport_retry, 0); assert.equal(failed.stages.program_execution.calls.scientific_repair, 0);
  assert.deepEqual(await f.controller.failManualDispatch(first.id, failure), failed);
  const next = await f.restart().command(first.id, { requestId: "recover", action: "continue" });
  assert(next.attempts.every(attempt => attempt.id === a.id || attempt.preparedInput?.promptSha256 !== a.preparedInput!.promptSha256));
  assert.deepEqual(next.attempts[0], failed.attempts[0]);
  assert(next.forwardCompletion || next.activeAttemptId, "Either a smaller request or honest forward fallback, never a dead retry.");
});

test("explicit linked handoff is idempotent, preserves the sealed parent and copied retrieval quota, never reruns execution", async t => {
  const f = await fixture(t), sealed = structuredClone(f.state), reason = "Context capacity: input bytes exceed the fixed envelope.";
  sealed.revision++; sealed.status = "terminal"; sealed.stageId = "final_report";
  sealed.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "program_execution", kind: "technical_stop", reason, decisionAttemptId: null }] };
  sealed.terminal = { kind: "technical_stop", at: sealed.lastObservedAt, stageId: "program_execution", reason, decisionAttemptId: null, subject: { kind: "research_target", artifactId: "research_target_contract:research_contract_bundle" }, simulation: true, publicationReady: false, reportText: "Synthetic factual Final Report. No scientific result." };
  sealed.artifacts.push({ ...artifact("workflow_downgrade", { reason }, "program_execution"), author: "local_mechanical" });
  await f.store.commit(sealed.id, f.state.revision, sealed);
  const projects = new V4WorkspaceProjects(path.join(f.root, "projects")), metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(f.root, "metadata") });
  const project = await projects.create(f.root, sealed.id), receipt = await projects.blobs.put(sealed.id, Buffer.from("synthetic retrieval receipt"));
  await projects.update(sealed.id, project.revision, p => { p.title = "Synthetic linked fixture"; p.retrievalClaims = [{ id: "used-1", state: "recorded", receipt }, { id: "used-2", state: "recorded", receipt }, { id: "used-3", state: "recorded", receipt }]; });
  const driver = new V4AutomaticDriver({ rootPath: path.join(f.root, "automatic"), controller: f.controller, readModels: async () => [], resolveModel: async () => { throw new Error("No credentials may be accessed."); } });
  const runtime = new V4OriginalWorkspaceRuntime({ controller: f.controller, projects, metadata, driver, readModels: async () => [], workspacePath: async () => f.root });
  const input = { expectedRevision: sealed.revision, requestId: "explicit-same-paper-handoff" }, before = await f.controller.read(sealed.id);
  const child = await runtime.createLinkedContinuation(sealed.id, input), linked = child.session!;
  assert.notEqual(linked.id, sealed.id); assert.equal(linked.stageId, "program_execution"); assert.equal(linked.status, "paused");
  assert.equal(child.runtime.autoResearchEnabled, false); assert.equal(linked.activeAttemptId, null); assert.equal(linked.terminal, null);
  assert.deepEqual(linked.attempts, sealed.attempts); assert.equal(linked.totalRequests, sealed.totalRequests);
  assert.deepEqual(await f.controller.read(sealed.id), before);
  assert.deepEqual(admittedExecutionArtifacts(linked.artifacts), admittedExecutionArtifacts(sealed.artifacts));
  const draft = (await projects.read(linked.id))!; assert.equal(draft.retrievalClaims!.length, 3);
  assert.equal((await projects.blobs.read(linked.id, draft.retrievalClaims![0].receipt!)).toString(), "synthetic retrieval receipt");
  assert.equal((await runtime.createLinkedContinuation(sealed.id, input)).session!.id, linked.id);
  // The runtime reuses the already admitted complete receipt before needing any execution bridge.
  assert.deepEqual(await (runtime as unknown as { executeCurrentPackage(s: V4Session, signal: AbortSignal): Promise<V4Session> }).executeCurrentPackage(linked, new AbortController().signal), linked);
  await assert.rejects(runtime.createLinkedContinuation(sealed.id, { ...input, expectedRevision: 0 }), /exact sealed/);
  const altered = structuredClone(sealed); altered.artifacts.push(artifact("evidence_synthesis", { synthetic: true }));
  assert.throws(() => buildLinkedContinuation(altered, input, Date.now()), /Later scientific work/);
  const mutation = structuredClone(linked); delete mutation.linkedContinuation; mutation.revision++;
  await assert.rejects(f.store.commit(linked.id, linked.revision, mutation), /continuation|immutable/i);
});

test("explicit byte-policy adoption survives compact restart and cannot change old science, calls or deadlines", async t => {
  const f = await fixture(t, false, true);
  const paused = await f.controller.command(f.state.id, { requestId: "pause-for-policy", action: "pause" });
  const input = { expectedRevision: paused.revision, requestId: "explicit-soft-byte-adoption" };
  const adopted = await f.controller.adoptContextAdmissionPolicy(paused.id, input);
  assert.equal(adopted.revision, paused.revision + 1); assert(adopted.contextAdmissionPolicy); assert(adopted.contextAdmissionAdoption);
  const restored = structuredClone(adopted); delete restored.contextAdmissionPolicy; delete restored.contextAdmissionAdoption; restored.revision = paused.revision;
  assert.deepEqual(restored, paused); assert.deepEqual(await f.restart().read(paused.id), adopted);
  assert.deepEqual(await f.controller.adoptContextAdmissionPolicy(paused.id, input), adopted);
  const altered = structuredClone(adopted); altered.revision++; altered.totalRequests++;
  delete altered.contextAdmissionPolicy;
  await assert.rejects(f.store.commit(paused.id, adopted.revision, altered), /admission|immutable/i);
});

test("a counted risk probe survives restart; explicit length rejection returns to conservative admission, unknown timeout stays paused", async t => {
  for (const known of [true, false]) {
    const f = await fixture(t, false, false, true);
    const first = await f.controller.command(f.state.id, { requestId: "risk-probe", action: "continue" }), a = first.attempts.at(-1)!;
    assert.equal(a.preparedInput!.contextAdmission!.mode, "bounded_risk_probe"); assert.equal(first.totalRequests, 1);
    const failed = await f.restart().failManualDispatch(first.id, { attemptId: a.id, inputFingerprint: a.inputFingerprint,
      error: known ? `${CONTEXT_CAPACITY_FAILURE} synthetic explicit context rejection` : "Synthetic unknown network timeout", retryable: !known, receiptSha256: hash(String(known)) });
    assert.equal(failed.totalRequests, 1); assert.equal(failed.status, known ? "ready" : "paused");
    assert.equal(failed.contextRecoveryLimit?.inputBytes, known ? 584000 : undefined);
    const next = await f.restart().command(first.id, { requestId: "explicit-next", action: "continue" });
    const b = next.attempts.at(-1)!;
    assert.equal(next.totalRequests, 2); assert(b.preparedInput!.inputBytes <= 584000);
    assert.notEqual(b.preparedInput!.promptSha256, a.preparedInput!.promptSha256);
    assert.equal(next.stages.program_execution.calls.scientific_repair, 0);
    assert.deepEqual(next.artifacts, first.artifacts); assert.deepEqual(next.attempts[0], failed.attempts[0]);
  }
});
