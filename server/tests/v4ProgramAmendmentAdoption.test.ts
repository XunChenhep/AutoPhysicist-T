/** Synthetic policy journals only: no scientific author, program or provider is invoked. */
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
import { PROGRAM_AMENDMENT_BINDING, PROGRAM_AMENDMENT_POLICY, hasProgramAmendmentPolicy,
  programAmendmentAdoptionBlocker, programAmendmentPolicyForAttempt, programAmendmentSnapshotSha256,
  validProgramAmendmentSession, validProgramAmendmentAdoptionTransition } from "../src/v4/programAmendmentPolicy.js";
import type { V4Session, V4Store } from "../src/v4/types.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const config = fixedManualProvider("offline-program-amendment-adoption");
const inputFor = (session: V4Session) => ({ expectedRevision: session.revision, policyId: PROGRAM_AMENDMENT_POLICY.id,
  version: PROGRAM_AMENDMENT_POLICY.version, previousSessionSha256: programAmendmentSnapshotSha256(session) });

async function fixture(t: TestContext, compact = false) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-program-amendment-adoption-"));
  const raw = new V4SessionStore(path.join(directory, "sessions")), blobs = new V4BlobStore({ rootPath: path.join(directory, "blobs") });
  const store: V4Store = compact ? new CompactSessionStore({ store: raw, blobs }) : raw;
  let sends = 0;
  const provider = { mode: "simulation" as const, async complete() { sends++; throw new Error("No provider permitted in adoption tests."); } };
  // This seed is never persisted. The separate historical store receives its original unbound record exactly once.
  const seedStore: V4Store = { rootPath: "unused-memory", async create() {}, async read() { return null; }, async commit() { throw new Error("Unexpected seed commit."); } };
  const seedController = new V4Controller({ store: seedStore, provider, stageProtocols: [manualResearchProtocol], now: () => 1_800_000_000_000 });
  const created = await seedController.create({ seed: { synthetic: true, text: "Historical immutable research fixture." }, stageProtocolId: manualResearchProtocol.id, manualProvider: config });
  seedController.dispose();
  const current = structuredClone(created); delete current.programAmendmentPolicy;
  current.status = "paused"; current.forwardOperatorPaused = true; current.stageId = "programming_plan";
  current.totalRequests = 1; current.stages.reference_intake.requests = 1; current.stages.reference_intake.calls.author = 1;
  const prompt = "Complete old request\nwith unchanged whitespace.\n", response = "Complete old rejected response.\n";
  current.attempts = [{ id: "historical-attempt", commandKey: "historical-command", stageId: "reference_intake", kind: "author", modelId: config.modelId,
    ownerId: "test", ownerPid: process.pid, status: "rejected", inputFingerprint: fingerprintForSession(current), subject: subjectForSession(current),
    startedAt: current.createdAt, deadlineAt: current.createdAt + 60_000, response, responseSha256: hash(response), error: "Synthetic historical failure.",
    preparedInput: { protocolId: manualResearchProtocol.id, protocolSha256: manualResearchProtocol.definitionSha256,
      prompt, promptSha256: hash(prompt), inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt),
      contextTokens: config.contextTokens, maxOutputTokens: config.maxOutputTokens, safetyTokens: config.safetyTokens,
      estimateKind: "utf8_byte_upper_bound", readArtifactIds: [current.artifacts[0].id], sourceReceipts: [], responseTemplate: { synthetic: true } } }];
  await store.create(current);
  let clock = current.lastObservedAt + 1;
  const controller = new V4Controller({ store, provider, stageProtocols: [manualResearchProtocol], now: () => clock });
  t.after(async () => {
    controller.dispose(); assert.equal(sends, 0);
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir())); assert.match(path.basename(directory), /^ap-v4-program-amendment-adoption-/);
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  return { current, created, controller, store, raw, blobs, setClock: (value: number) => { clock = value; } };
}

function adoptedSnapshot(current: V4Session): V4Session {
  const next = structuredClone(current); next.revision++;
  next.programAmendmentAdoption = { schemaVersion: "v4-program-amendment-adoption-v1", sessionId: current.id,
    policyId: PROGRAM_AMENDMENT_POLICY.id, binding: { ...PROGRAM_AMENDMENT_BINDING }, previousRevision: current.revision,
    previousSessionSha256: programAmendmentSnapshotSha256(current), previousAttemptIds: current.attempts.map(attempt => attempt.id),
    stageId: current.stageId, adoptedAt: current.lastObservedAt + 1 };
  return next;
}

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} program adoption is passive, durable and idempotent with historical requests unchanged`, async t => {
  const f = await fixture(t, compact), input = inputFor(f.current);
  assert.deepEqual(f.created.programAmendmentPolicy, PROGRAM_AMENDMENT_BINDING);
  assert.equal(hasProgramAmendmentPolicy(f.current), false);
  assert.deepEqual(await f.controller.read(f.current.id), f.current, "reading a historical journal does not migrate its policy");
  const adopted = await f.controller.adoptProgramAmendmentPolicy(f.current.id, input);
  assert.equal(adopted.revision, f.current.revision + 1); assert.equal(adopted.programAmendmentPolicy, undefined);
  const restored = structuredClone(adopted); delete restored.programAmendmentAdoption; restored.revision = f.current.revision;
  assert.deepEqual(restored, f.current);
  assert.deepEqual(programAmendmentPolicyForAttempt(adopted), PROGRAM_AMENDMENT_BINDING);
  assert.equal(programAmendmentPolicyForAttempt(adopted, f.current.attempts[0]), undefined);
  assert.deepEqual(programAmendmentPolicyForAttempt(adopted, { id: "future-request" }), PROGRAM_AMENDMENT_BINDING);
  const reopened = compact ? new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }) : new V4SessionStore(f.raw.rootPath);
  assert.deepEqual(await reopened.read(adopted.id), adopted);
  assert.deepEqual(await f.controller.adoptProgramAmendmentPolicy(adopted.id, input), adopted);
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} program adoption store refuses simultaneous history, science, quota or policy edits`, async t => {
  const f = await fixture(t, compact), legitimate = adoptedSnapshot(f.current);
  for (const change of [
    (state: V4Session) => { state.artifacts[0].content.text = "altered"; },
    (state: V4Session) => { state.attempts[0].preparedInput!.prompt += "changed"; },
    (state: V4Session) => { state.attempts[0].response += "changed"; },
    (state: V4Session) => { state.totalRequests = 0; },
    (state: V4Session) => { state.stages.reference_intake.calls.author = 0; },
    (state: V4Session) => { state.deadlineAt++; },
    (state: V4Session) => { state.status = "ready"; },
    (state: V4Session) => { delete state.forwardOperatorPaused; },
    (state: V4Session) => { state.programAmendmentAdoption!.previousSessionSha256 = "0".repeat(64); },
    (state: V4Session) => { state.programAmendmentAdoption!.previousAttemptIds = []; },
    (state: V4Session) => { state.programAmendmentPolicy = { ...PROGRAM_AMENDMENT_BINDING }; },
  ]) {
    const changed = structuredClone(legitimate); change(changed);
    await assert.rejects(f.store.commit(changed.id, f.current.revision, changed));
    assert.deepEqual(await f.store.read(f.current.id), f.current);
  }
  await f.store.commit(legitimate.id, f.current.revision, legitimate);
  assert.deepEqual(await f.store.read(legitimate.id), legitimate);
});

test("program amendment snapshot is identical for compact and hydrated storage, with distinct policy domain", async t => {
  const f = await fixture(t, true), wire = await f.raw.read(f.current.id); assert(wire);
  assert.equal(programAmendmentSnapshotSha256(wire), programAmendmentSnapshotSha256(f.current));
  type TestWire = V4Session & { __v4CompactStorage: { slots: Array<{ index: number; blob: { sha256: string } }> } };
  const badIndex = structuredClone(wire) as TestWire; badIndex.__v4CompactStorage.slots[0].index++;
  assert.throws(() => programAmendmentSnapshotSha256(badIndex), /exact provider admission slot/);
  const badHash = structuredClone(wire) as TestWire; badHash.__v4CompactStorage.slots[0].blob.sha256 = "a".repeat(64);
  assert.notEqual(programAmendmentSnapshotSha256(badHash), programAmendmentSnapshotSha256(f.current));
});

test("program amendment adoption rejects stale identity, expired deadlines and clock rollback without mutation", async t => {
  const f = await fixture(t), input = inputFor(f.current);
  for (const override of [{ expectedRevision: 99 }, { expectedRevision: -1 }, { policyId: "unknown" }, { version: "unknown" },
    { previousSessionSha256: "0".repeat(64) }, { previousSessionSha256: "not-a-sha256" }, { resume: true }]) {
    await assert.rejects(f.controller.adoptProgramAmendmentPolicy(f.current.id, { ...input, ...override }));
    assert.deepEqual(await f.store.read(f.current.id), f.current);
  }
  for (const at of [f.current.lastObservedAt - 1, f.current.deadlineAt]) {
    f.setClock(at); await assert.rejects(f.controller.adoptProgramAmendmentPolicy(f.current.id, input), /clock|deadline|expired/i);
    assert.deepEqual(await f.store.read(f.current.id), f.current);
  }
});

test("concurrent program policy adoption publishes at most one revision and exact retry remains passive", async t => {
  const f = await fixture(t, true), input = inputFor(f.current);
  const outcomes = await Promise.allSettled([
    f.controller.adoptProgramAmendmentPolicy(f.current.id, input),
    f.controller.adoptProgramAmendmentPolicy(f.current.id, input),
  ]);
  assert(outcomes.some(result => result.status === "fulfilled"));
  const current = await f.store.read(f.current.id); assert(current);
  assert.equal(current.revision, f.current.revision + 1);
  assert.equal(current.totalRequests, f.current.totalRequests); assert.equal(current.deadlineAt, f.current.deadlineAt);
  assert.deepEqual(await f.controller.adoptProgramAmendmentPolicy(f.current.id, input), current);
});

test("only an idle pre-Programming-Plan checkpoint with no degraded or later evidence is eligible", async t => {
  const f = await fixture(t); assert.equal(programAmendmentAdoptionBlocker(f.current), null);
  const changes: Array<[string, (state: V4Session) => void]> = [
    ["unpaused", state => { state.status = "ready"; }],
    ["operator not paused", state => { delete state.forwardOperatorPaused; }],
    ["active attempt", state => { state.activeAttemptId = "pending"; }],
    ["active command", state => { state.activeCommandKey = "pending"; }],
    ["missing provider", state => { delete state.manualProvider; }],
    ["wrong protocol", state => { state.stageProtocolId = "other"; }],
    ["already bound", state => { state.programAmendmentPolicy = { ...PROGRAM_AMENDMENT_BINDING }; }],
    ["wrong stage", state => { state.stageId = "program_execution"; }],
    ["plan request", state => { state.stages.programming_plan.requests = 1; }],
    ["accepted plan", state => { state.stages.programming_plan.status = "accepted"; }],
    ["accepted plan artifact", state => { state.stages.programming_plan.acceptedArtifactIds.push("programming_plan:programming_plan"); }],
    ["downgrade", state => { state.forwardCompletion = { outcome: "technical_stop", issues: [] }; }],
    ["later evidence", state => { state.artifacts.push({ ...state.artifacts[0], id: "later-program", stageId: "program_data_preparation" }); }],
    ["downgrade artifact", state => { state.artifacts.push({ ...state.artifacts[0], id: "prior-downgrade", kind: "workflow_downgrade" }); }],
    ["prior amendment", state => { state.artifacts.push({ ...state.artifacts[0], id: "prior-amendment", kind: "program_amendment_request" }); }],
  ];
  for (const status of ["waiting_manual", "dispatching", "response_recorded", "tool_requested", "outcome_unknown"] as const)
    changes.push([status, state => { state.attempts[0].status = status; }]);
  for (const [label, change] of changes) {
    const state = structuredClone(f.current); change(state);
    assert(programAmendmentAdoptionBlocker(state), label);
  }
  assert.equal(hasProgramAmendmentPolicy({}), false);
  assert.throws(() => hasProgramAmendmentPolicy({ programAmendmentPolicy: { ...PROGRAM_AMENDMENT_BINDING, sha256: "0".repeat(64) } }), /Unknown/);
});

for (const compact of [false, true]) test(`${compact ? "compact" : "inline"} adopted program policy cannot be removed, rewritten, transplanted or retroactively enabled`, async t => {
  const f = await fixture(t, compact), adopted = adoptedSnapshot(f.current);
  await f.store.commit(adopted.id, f.current.revision, adopted);
  for (const change of [
    (state: V4Session) => { delete state.programAmendmentAdoption; },
    (state: V4Session) => { state.programAmendmentAdoption!.adoptedAt++; },
    (state: V4Session) => { state.programAmendmentAdoption!.previousAttemptIds = []; },
    (state: V4Session) => { state.programAmendmentPolicy = { ...PROGRAM_AMENDMENT_BINDING }; },
  ]) {
    const next = structuredClone(adopted); next.revision++; change(next);
    await assert.rejects(f.store.commit(next.id, adopted.revision, next));
    assert.deepEqual(await f.store.read(adopted.id), adopted);
  }
  const transplanted = structuredClone(adopted); transplanted.id = "v4-different-session"; transplanted.revision = 0;
  assert.equal(validProgramAmendmentSession(transplanted), false);
  await assert.rejects(f.store.create(transplanted));
  const altered = structuredClone(adopted); altered.programAmendmentAdoption!.binding.sha256 = "0".repeat(64);
  assert.throws(() => programAmendmentPolicyForAttempt(altered), /Invalid/);
  const extraField = structuredClone(adopted);
  (extraField.programAmendmentAdoption as unknown as Record<string, unknown>).renewBudget = true;
  assert.equal(validProgramAmendmentSession(extraField), false);
  const removed = structuredClone(f.created); delete removed.programAmendmentPolicy; removed.revision++;
  assert.equal(validProgramAmendmentAdoptionTransition(f.created, removed), false);
});

test("creation-bound program policy is immutable after its first durable write", async t => {
  const f = await fixture(t), bound = structuredClone(f.created);
  bound.id = "v4-creation-bound-program-policy";
  await f.store.create(bound);
  const removed = structuredClone(bound); delete removed.programAmendmentPolicy; removed.revision++;
  await assert.rejects(f.store.commit(bound.id, bound.revision, removed));
  assert.deepEqual(await f.store.read(bound.id), bound);
});
