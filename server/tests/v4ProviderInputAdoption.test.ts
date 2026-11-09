/** Isolated policy/adoption journal tests. No network or scientific author is used. */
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
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { PROVIDER_INPUT_ADMISSION_BINDING, PROVIDER_INPUT_ADMISSION_POLICY, hasProviderInputAdmission,
  providerInputAdmissionAdoptionBlocker, providerInputAdmissionForAttempt, providerInputAdmissionSnapshotSha256,
  validProviderInputAdmissionSession, validProviderInputAdmissionAdoptionTransition } from "../src/v4/providerInputAdmission.js";
import type { V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import { recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { validInputAdmission } from "../src/v4/contextAdmissionPolicy.js";
import { buildForkedSession } from "../src/v4/forkedCheckpoint.js";
import { buildLinkedContinuation } from "../src/v4/linkedContinuation.js";
import { researchFixtureArtifact, researchFixtureReceipt } from "./helpers/v4ResearchFixture.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const config = fixedManualProvider("offline-provider-adoption");
const inputFor = (session: V4Session) => ({ expectedRevision: session.revision, policyId: PROVIDER_INPUT_ADMISSION_POLICY.id,
  version: PROVIDER_INPUT_ADMISSION_BINDING.version, previousSessionSha256: providerInputAdmissionSnapshotSha256(session) });

async function fixture(t: TestContext, compact = false, providerConfig = config, knownRejection = true) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-provider-adoption-"));
  const raw = new V4SessionStore(path.join(directory, "sessions")), blobs = new V4BlobStore({ rootPath: path.join(directory, "blobs") });
  const store: V4Store = compact ? new CompactSessionStore({ store: raw, blobs }) : raw;
  let sends = 0;
  const provider = { mode: "simulation" as const, async complete() { sends++; throw new Error("No provider permitted in adoption tests."); } };
  // Create a historical fixture before its first journal write, rather than deleting a saved creation binding.
  const seedStore: V4Store = { rootPath: "unused-memory", async create() {}, async read() { return null; }, async commit() { throw new Error("Unexpected fixture commit."); } };
  const seedController = new V4Controller({ store: seedStore, provider, stageProtocols: [manualResearchProtocol], now: () => 1_800_000_000_000 });
  const created = await seedController.create({ seed: { synthetic: true, text: "Historical source and unchanged output." }, stageProtocolId: manualResearchProtocol.id, manualProvider: providerConfig });
  seedController.dispose();
  const current = structuredClone(created); delete current.providerInputAdmissionPolicy;
  current.status = "paused"; current.forwardOperatorPaused = true; current.totalRequests = 1;
  current.stages[current.stageId].requests = 1; current.stages[current.stageId].calls.author = 1;
  current.nextCallKind = "format_repair"; current.repairIssues = ["Synthetic rejected answer, preserved exactly."];
  const prompt = "Complete historical request\nwith exact whitespace.\n", response = "Historical raw rejected response.\n";
  current.attempts = [{ id: "historical-attempt", commandKey: "historical-command", stageId: current.stageId, kind: "author", modelId: providerConfig.modelId,
    ownerId: "test", ownerPid: process.pid, status: "rejected", inputFingerprint: fingerprintForSession(current), subject: subjectForSession(current),
    startedAt: current.createdAt, deadlineAt: current.createdAt + 60_000, response, responseSha256: hash(response), error: current.repairIssues[0],
    preparedInput: { protocolId: manualResearchProtocol.id, protocolSha256: manualResearchProtocol.definitionSha256,
      prompt, promptSha256: hash(prompt), inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt),
      contextTokens: providerConfig.contextTokens, maxOutputTokens: providerConfig.maxOutputTokens, safetyTokens: providerConfig.safetyTokens,
      estimateKind: "utf8_byte_upper_bound", readArtifactIds: [current.artifacts[0].id], sourceReceipts: [], responseTemplate: { synthetic: true } } }];
  // A real prior provider rejection remains binding across adoption.
  if (knownRejection) current.contextRecoveryLimit = { stageId: current.stageId, inputBytes: 450_000, attemptId: "historical-attempt", receiptSha256: hash("real-rejection-receipt") };
  await store.create(current);
  let clock = current.lastObservedAt + 1;
  const controller = new V4Controller({ store, provider, stageProtocols: [manualResearchProtocol], now: () => clock });
  t.after(async () => {
    controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir())); assert.match(path.basename(directory), /^ap-v4-provider-adoption-/);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { current, created, controller, store, raw, blobs, setClock: (value: number) => { clock = value; } };
}

function adoptedSnapshot(current: V4Session): V4Session {
  const next = structuredClone(current); next.revision++;
  next.providerInputAdmissionAdoption = { schemaVersion: "v4-provider-input-admission-adoption-v1", sessionId: current.id,
    policyId: PROVIDER_INPUT_ADMISSION_POLICY.id, binding: { ...PROVIDER_INPUT_ADMISSION_BINDING }, previousRevision: current.revision,
    previousSessionSha256: providerInputAdmissionSnapshotSha256(current), previousAttemptIds: current.attempts.map(attempt => attempt.id),
    stageId: current.stageId, adoptedAt: current.lastObservedAt + 1 };
  return next;
}

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} adoption changes only receipt/revision and preserves historical prompts, counters and real rejection`, async t => {
  const f = await fixture(t, compact), input = inputFor(f.current);
  const adopted = await f.controller.adoptProviderInputAdmissionPolicy(f.current.id, input);
  assert.equal(adopted.revision, f.current.revision + 1); assert.equal(adopted.providerInputAdmissionPolicy, undefined);
  const restored = structuredClone(adopted); delete restored.providerInputAdmissionAdoption; restored.revision = f.current.revision;
  assert.deepEqual(restored, f.current);
  assert.deepEqual(providerInputAdmissionForAttempt(adopted), PROVIDER_INPUT_ADMISSION_BINDING);
  assert.equal(providerInputAdmissionForAttempt(adopted, f.current.attempts[0]), undefined);
  assert.deepEqual(providerInputAdmissionForAttempt(adopted, { id: "future-request" }), PROVIDER_INPUT_ADMISSION_BINDING);
  assert.deepEqual(await f.controller.read(adopted.id), adopted);
  const reopened = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  assert.deepEqual(await reopened.read(adopted.id), adopted);
  assert.deepEqual(await f.controller.adoptProviderInputAdmissionPolicy(adopted.id, input), adopted, "exact repeat is passive");
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} journal rejects adoption that rewrites science, history, rejection handling or budgets`, async t => {
  const f = await fixture(t, compact), legitimate = adoptedSnapshot(f.current);
  for (const change of [
    (state: V4Session) => { state.artifacts[0].content.text = "altered"; },
    (state: V4Session) => { state.attempts[0].preparedInput!.prompt += "changed"; },
    (state: V4Session) => { state.attempts[0].response += "changed"; },
    (state: V4Session) => { state.contextRecoveryLimit!.inputBytes++; },
    (state: V4Session) => { delete state.contextRecoveryLimit; },
    (state: V4Session) => { state.totalRequests = 0; },
    (state: V4Session) => { state.deadlineAt++; },
    (state: V4Session) => { state.status = "ready"; },
    (state: V4Session) => { delete state.contextAdmissionPolicy; },
    (state: V4Session) => { state.providerInputAdmissionAdoption!.previousSessionSha256 = "0".repeat(64); },
    (state: V4Session) => { state.providerInputAdmissionAdoption!.previousAttemptIds = []; },
    (state: V4Session) => { state.providerInputAdmissionPolicy = { ...PROVIDER_INPUT_ADMISSION_BINDING }; },
  ]) {
    const changed = structuredClone(legitimate); change(changed);
    await assert.rejects(f.store.commit(changed.id, f.current.revision, changed), /[Pp]rovider input admission/);
    assert.deepEqual(await f.store.read(f.current.id), f.current);
  }
  await f.store.commit(legitimate.id, f.current.revision, legitimate);
  assert.deepEqual(await f.store.read(legitimate.id), legitimate);
});

test("compact and hydrated commitments match and reject slot substitution", async t => {
  const f = await fixture(t, true), wire = await f.raw.read(f.current.id); assert(wire);
  assert.equal(providerInputAdmissionSnapshotSha256(wire), providerInputAdmissionSnapshotSha256(f.current));
  type TestWire = V4Session & { __v4CompactStorage: { slots: Array<{ index: number; blob: { sha256: string } }> } };
  const badIndex = structuredClone(wire) as TestWire; badIndex.__v4CompactStorage.slots[0].index++;
  assert.throws(() => providerInputAdmissionSnapshotSha256(badIndex), /exact provider admission slot/);
  const badHash = structuredClone(wire) as TestWire; badHash.__v4CompactStorage.slots[0].blob.sha256 = "a".repeat(64);
  assert.notEqual(providerInputAdmissionSnapshotSha256(badHash), providerInputAdmissionSnapshotSha256(f.current));
});

test("legacy smaller declarations adopt provider input admission without raising output limits or inventing a prior rejection", async t => {
  const smaller = { modelId: "legacy-small-provider", contextTokens: 128_000, maxOutputTokens: 32_768, safetyTokens: 2_048 };
  const f = await fixture(t, true, smaller, false);
  const adopted = await f.controller.adoptProviderInputAdmissionPolicy(f.current.id, inputFor(f.current));
  assert.deepEqual(adopted.manualProvider, smaller); assert.equal(adopted.capacityPolicyAdoption, undefined);
  assert.equal(adopted.contextRecoveryLimit, undefined); assert.deepEqual(adopted.attempts, f.current.attempts);
  const request: V4ProviderRequest = { sessionId: adopted.id, stageProtocolId: manualResearchProtocol.id,
    attemptId: "future-small-provider-input", stageId: adopted.stageId, kind: "author", modelId: smaller.modelId,
    inputFingerprint: fingerprintForSession(adopted), subject: subjectForSession(adopted), artifacts: adopted.artifacts,
    manualProvider: adopted.manualProvider, contextAdmissionPolicy: adopted.contextAdmissionPolicy, contextRecoveryPolicy: adopted.contextRecoveryPolicy,
    providerInputAdmissionPolicy: providerInputAdmissionForAttempt(adopted, { id: "future-small-provider-input" }),
    requiredArtifactKinds: [], repairIssues: [], signal: new AbortController().signal };
  const prompt = "Complete synthetic authority.\n".repeat(8_000);
  assert(Buffer.byteLength(prompt) > smaller.contextTokens);
  const recovered = recoverContextInput(request, prompt, { readArtifactIds: adopted.artifacts.map(a => a.id), sourceReceipts: [], responseTemplate: { synthetic: true } });
  assert.equal(recovered.prompt, prompt); assert.equal(recovered.fields.contextAdmission!.mode, "provider_enforced_input");
  assert(validInputAdmission({ ...smaller, inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt),
    promptSha256: hash(prompt), contextAdmission: recovered.fields.contextAdmission }));
  assert.equal(adopted.totalRequests, f.current.totalRequests); assert.equal(adopted.deadlineAt, f.current.deadlineAt);
});

test("only explicit idle manual checkpoints can adopt and unknown policies cannot fall back", async t => {
  const f = await fixture(t);
  assert.equal(providerInputAdmissionAdoptionBlocker(f.current), null);
  for (const change of [
    (state: V4Session) => { state.status = "ready"; },
    (state: V4Session) => { delete state.forwardOperatorPaused; },
    (state: V4Session) => { state.activeAttemptId = "pending"; },
    (state: V4Session) => { state.activeCommandKey = "pending"; },
    (state: V4Session) => { delete state.manualProvider; },
    (state: V4Session) => { state.stageProtocolId = "other"; },
    (state: V4Session) => { state.attempts[0].status = "waiting_manual"; },
    (state: V4Session) => { state.attempts[0].status = "dispatching"; },
    (state: V4Session) => { state.attempts[0].status = "response_recorded"; },
    (state: V4Session) => { state.attempts[0].status = "tool_requested"; },
    (state: V4Session) => { state.stageId = "program_execution"; },
    (state: V4Session) => { state.forwardCompletion = { outcome: "technical_stop", issues: [] }; },
    (state: V4Session) => { state.providerInputAdmissionPolicy = { ...PROVIDER_INPUT_ADMISSION_BINDING }; },
  ]) { const state = structuredClone(f.current); change(state); assert(providerInputAdmissionAdoptionBlocker(state)); }
  assert.equal(hasProviderInputAdmission({}), false);
  assert.equal(hasProviderInputAdmission({ providerInputAdmissionPolicy: PROVIDER_INPUT_ADMISSION_BINDING }), true);
  assert.throws(() => hasProviderInputAdmission({ providerInputAdmissionPolicy: { ...PROVIDER_INPUT_ADMISSION_BINDING, sha256: "0".repeat(64) } }), /Unknown/);
});

test("stale command identity or clock cannot mutate a checkpoint", async t => {
  const f = await fixture(t), input = inputFor(f.current);
  for (const override of [{ expectedRevision: 99 }, { expectedRevision: -1 }, { policyId: "unknown" }, { version: "unknown" },
    { previousSessionSha256: "0".repeat(64) }, { resume: true }]) {
    await assert.rejects(f.controller.adoptProviderInputAdmissionPolicy(f.current.id, { ...input, ...override }));
    assert.deepEqual(await f.store.read(f.current.id), f.current);
  }
  f.setClock(f.current.lastObservedAt - 1);
  await assert.rejects(f.controller.adoptProviderInputAdmissionPolicy(f.current.id, input), /clock/i);
  assert.deepEqual(await f.store.read(f.current.id), f.current);
});

test("the latest current-stage unknown outcome blocks adoption without permanently blocking settled or advanced history", async t => {
  const f = await fixture(t), unknown = structuredClone(f.current);
  unknown.revision++; unknown.attempts[0].status = "outcome_unknown";
  await f.store.commit(unknown.id, f.current.revision, unknown);
  assert.match(providerInputAdmissionAdoptionBlocker(unknown)!, /latest current-stage unknown outcome/);
  await assert.rejects(f.controller.adoptProviderInputAdmissionPolicy(unknown.id, inputFor(unknown)), /latest current-stage unknown outcome/);
  assert.deepEqual(await f.store.read(unknown.id), unknown);
  const settled = structuredClone(unknown);
  settled.attempts.push({ ...structuredClone(settled.attempts[0]), id: "later-settled-attempt", status: "rejected" });
  assert.equal(providerInputAdmissionAdoptionBlocker(settled), null);
  const advanced = structuredClone(unknown); advanced.stageId = "source_resolution_digest";
  assert.equal(providerInputAdmissionAdoptionBlocker(advanced), null);
  const newerUnknown = structuredClone(settled);
  newerUnknown.attempts.push({ ...structuredClone(newerUnknown.attempts[0]), id: "newer-unknown-attempt" });
  assert.match(providerInputAdmissionAdoptionBlocker(newerUnknown)!, /latest current-stage unknown outcome/);
});

test("receipt cannot be replaced, removed, transplanted or retrospectively applied to previous attempts", async t => {
  const f = await fixture(t), adopted = adoptedSnapshot(f.current);
  assert.deepEqual(f.created.providerInputAdmissionPolicy, PROVIDER_INPUT_ADMISSION_BINDING);
  assert.equal(f.created.providerInputAdmissionAdoption, undefined);
  await f.store.commit(adopted.id, f.current.revision, adopted);
  for (const change of [
    (state: V4Session) => { delete state.providerInputAdmissionAdoption; },
    (state: V4Session) => { state.providerInputAdmissionAdoption!.adoptedAt++; },
    (state: V4Session) => { state.providerInputAdmissionAdoption!.previousAttemptIds = []; },
    (state: V4Session) => { state.providerInputAdmissionPolicy = { ...PROVIDER_INPUT_ADMISSION_BINDING }; },
  ]) { const next = structuredClone(adopted); next.revision++; change(next); await assert.rejects(f.store.commit(next.id, adopted.revision, next), /[Pp]rovider input admission/); }
  const transplanted = structuredClone(adopted); transplanted.id = "v4-different-session";
  assert.equal(validProviderInputAdmissionSession(transplanted), false);
  const altered = structuredClone(adopted); altered.providerInputAdmissionAdoption!.binding.sha256 = "0".repeat(64);
  assert.throws(() => providerInputAdmissionForAttempt(altered), /Invalid/);
  const extraField = structuredClone(adopted);
  (extraField.providerInputAdmissionAdoption as unknown as Record<string, unknown>).renewBudget = true;
  assert.equal(validProviderInputAdmissionSession(extraField), false);
  const creationBound = structuredClone(f.current); creationBound.providerInputAdmissionPolicy = { ...PROVIDER_INPUT_ADMISSION_BINDING };
  assert.equal(validProviderInputAdmissionSession(creationBound), true);
  assert.deepEqual(providerInputAdmissionForAttempt(creationBound), PROVIDER_INPUT_ADMISSION_BINDING);
  const removed = structuredClone(creationBound); delete removed.providerInputAdmissionPolicy; removed.revision++;
  assert.equal(validProviderInputAdmissionAdoptionTransition(creationBound, removed), false);
});

test("explicit forks preserve legacy absence or effective source policy without copying adoption receipts", async t => {
  const f = await fixture(t), base = structuredClone(f.current);
  const intake = researchFixtureArtifact("reference_intake", { synthetic: "accepted checkpoint" });
  base.artifacts.push(intake); base.stages.reference_intake.status = "accepted";
  base.stages.reference_intake.acceptedArtifactIds = [intake.id]; base.stageId = "source_resolution_digest";
  for (const mode of ["legacy", "creation", "adopted"] as const) {
    let source = structuredClone(base);
    if (mode === "creation") source.providerInputAdmissionPolicy = { ...PROVIDER_INPUT_ADMISSION_BINDING };
    if (mode === "adopted") source = adoptedSnapshot(source);
    const before = structuredClone(source);
    const fork = buildForkedSession(source, { expectedRevision: source.revision, requestId: `explicit-fork-${mode}`, fromStageId: "reference_intake" }, source.lastObservedAt + 5);
    assert.deepEqual(source, before); assert.equal(fork.providerInputAdmissionAdoption, undefined);
    assert.deepEqual(fork.providerInputAdmissionPolicy, mode === "legacy" ? undefined : PROVIDER_INPUT_ADMISSION_BINDING);
    assert.deepEqual(providerInputAdmissionForAttempt(fork), fork.providerInputAdmissionPolicy);
    assert.equal(validProviderInputAdmissionSession(fork), true); assert.deepEqual(fork.attempts, []);
    await f.store.create(fork); assert.deepEqual(await f.store.read(fork.id), fork);
  }
});

test("linked continuations preserve creation policy or legacy absence, but cannot transplant adoption over inherited attempts", async t => {
  const f = await fixture(t), base = structuredClone(f.current), reason = "Context capacity handoff failed.";
  const pkg = researchFixtureArtifact("program_data_preparation", { programPackage: { files: [{ path: "main.py", content: "print(1)\n" }] } });
  base.artifacts.push(pkg);
  const receipt = researchFixtureReceipt(base.artifacts); receipt.author = "local_mechanical"; base.artifacts.push(receipt);
  base.artifacts.push({ ...researchFixtureArtifact("workflow_downgrade", { reason }, "program_execution"), author: "local_mechanical" });
  base.stageId = "final_report"; base.status = "terminal";
  base.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "program_execution", kind: "technical_stop", reason, decisionAttemptId: null }] };
  base.terminal = { kind: "technical_stop", at: base.lastObservedAt, stageId: "program_execution", reason, decisionAttemptId: null,
    subject: subjectForSession(base), simulation: true, publicationReady: false, reportText: "Synthetic capacity stop." };
  for (const mode of ["legacy", "creation"] as const) {
    const source = structuredClone(base);
    if (mode === "creation") source.providerInputAdmissionPolicy = { ...PROVIDER_INPUT_ADMISSION_BINDING };
    const before = structuredClone(source);
    const linked = buildLinkedContinuation(source, { expectedRevision: source.revision, requestId: `explicit-linked-${mode}` }, source.lastObservedAt + 5);
    assert.deepEqual(source, before); assert.equal(linked.providerInputAdmissionAdoption, undefined);
    assert.deepEqual(linked.providerInputAdmissionPolicy, source.providerInputAdmissionPolicy);
    assert.deepEqual(linked.attempts, source.attempts); assert.equal(validProviderInputAdmissionSession(linked), true);
  }
  const adopted = adoptedSnapshot(f.current);
  assert.throws(() => buildLinkedContinuation(adopted, { expectedRevision: adopted.revision, requestId: "cannot-transplant" }, adopted.lastObservedAt + 5), /cannot reinterpret inherited historical attempts/);
});
