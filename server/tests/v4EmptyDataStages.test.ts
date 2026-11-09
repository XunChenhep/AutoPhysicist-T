/** Temporary journals and deliberately synthetic science; no live provider, network or real research. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_BEHAVIOUR_VERSION, CONTEXT_ECONOMY_POLICY, HISTORICAL_CONTEXT_ECONOMY_BINDINGS, contextEconomyVersion } from "../src/v4/contextEconomyPolicy.js";
import { buildForkedSession, isRecordedStageOutput, FORKED_CHECKPOINT_ORIGIN_ID } from "../src/v4/forkedCheckpoint.js";
import { projectResearchScope } from "../src/v4/scientificScope.js";
import { researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult, researchFixtureArtifact as artifact } from "./helpers/v4ResearchFixture.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4ProviderRequest, V4Session } from "../src/v4/types.js";

const MECHANICAL = ["data_auto_acquisition", "data_intake_validation"] as const;
const isMechanicalStage = (id: string) => (MECHANICAL as readonly string[]).includes(id);
const V1_CONTEXT_ECONOMY = { version: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[0].version, sha256: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[0].sha256 };
const stageIndex = (id: string) => V4_STAGE_IDS.indexOf(id);
const zeroCalls = (calls: Record<string, number>) => Object.values(calls).every(value => value === 0);

interface FixtureOptions { stopAt?: string; edit?: (stage: string, content: Record<string, unknown>) => void }
/** Idle manual-research session (current v2 context-economy binding) whose stages before `stopAt` carry exact recorded fixture outputs. */
async function fixture(t: TestContext, options: FixtureOptions = {}) {
  const stopAt = options.stopAt ?? "data_need_check";
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-empty-data-stages-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let at = 1_900_000_000_000, calls = 0; const requests: V4ProviderRequest[] = [], controllers: V4Controller[] = [];
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request) { requests.push(request); return manualResearchProtocol.prepare(request); } };
  const provider = { mode: "simulation" as const, async complete() { calls++; throw new Error("No provider dispatch is allowed in this fixture."); } };
  const restart = () => { const c = new V4Controller({ store, provider, stageProtocols: [protocol], now: () => at }); controllers.push(c); return c; };
  const controller = restart();
  const created = await controller.create({ seed: { synthetic: true, text: "Exact q=2r fixture; no external data." }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-empty-data-author"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 } });
  t.after(async () => {
    controllers.forEach(c => c.dispose()); assert.equal(calls, 0, "the simulated provider must never be reached");
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-empty-data-stages-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const artifacts = researchFixtureInitialArtifacts();
  // Forks check every accepted stage's exact recorded required output, so the intake stage needs its own record.
  artifacts.splice(1, 0, artifact("reference_intake", { schemaVersion: "synthetic-reference-intake-v1", summary: "Synthetic intake record; not a real source receipt." }));
  for (const stage of V4_STAGE_IDS.slice(stageIndex("idea_generation"), stageIndex(stopAt))) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    for (const item of result.artifacts) { options.edit?.(stage, item.content); artifacts.push(artifact(item.kind, item.content, stage)); }
  }
  const state: V4Session = { ...structuredClone(created), revision: 1, stageId: stopAt, status: "ready", artifacts };
  for (const id of V4_STAGE_IDS.slice(0, stageIndex(stopAt))) {
    state.stages[id].status = "accepted"; state.stages[id].acceptedArtifactIds = artifacts.filter(a => a.stageId === id).map(a => a.id);
  }
  await store.commit(state.id, 0, state);
  const source = (await controller.read(state.id))!;
  assert.equal(contextEconomyVersion(source), CONTEXT_ECONOMY_BEHAVIOUR_VERSION); assert.deepEqual(source.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING);
  const advance = async (id: string, action: "continue" | "auto" = "continue") => { at++; return controller.command(id, { requestId: `drive-${randomUUID()}`, action }); };
  const answer = async (session: V4Session) => {
    const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
    assert(attempt?.preparedInput, JSON.stringify({ stage: session.stageId, status: session.status, reason: session.stages[session.stageId].reason, terminal: session.terminal }));
    const request: V4ProviderRequest = { stageProtocolId: session.stageProtocolId!, sessionId: session.id, attemptId: attempt.id, stageId: session.stageId, kind: attempt.kind,
      modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, artifacts: session.artifacts,
      requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: session.repairIssues,
      signal: new AbortController().signal, preparedInput: attempt.preparedInput, manualProvider: session.manualProvider };
    at++;
    return controller.submitManual(session.id, { requestId: `answer:${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
      promptSha256: attempt.preparedInput.promptSha256, response: JSON.stringify(providedResearchTestResult(request)) });
  };
  return { root, store, controller, restart, source, advance, answer, requests, calls: () => calls, clock: () => at };
}

/** Both empty-contract stages were recorded by the engine alone: accepted, zero requests, no attempt, mechanical author, exact recorded output. */
function assertMechanical(session: V4Session, attemptsBefore: number, totalRequestsBefore: number) {
  for (const id of MECHANICAL) {
    const stage = session.stages[id], record = session.artifacts.find(item => item.id === `${id}:${id}`);
    assert.equal(stage.status, "accepted", `${id}: ${stage.reason ?? ""}`); assert.equal(stage.requests, 0); assert(zeroCalls(stage.calls));
    assert.deepEqual(stage.acceptedArtifactIds, [`${id}:${id}`]);
    assert(record, `${id} record missing`); assert.equal(record.author, "local_mechanical"); assert.equal(record.stageId, id); assert.equal(record.kind, id);
    assert.equal(isRecordedStageOutput(session, record), true);
    assert.match(String(record.content.summary), /Mechanical completion/); assert.match(String(record.content.summary), /No API call was made/);
    assert.deepEqual(record.content.scopeChanges, []);
  }
  assert.deepEqual(session.artifacts.find(item => item.id === "data_auto_acquisition:data_auto_acquisition")!.content.acquisitions, []);
  const intake = session.artifacts.find(item => item.id === "data_intake_validation:data_intake_validation")!.content;
  assert.equal(intake.status, "usable"); assert.deepEqual(intake.validations, []);
  assert.equal(session.attempts.length, attemptsBefore); assert.equal(session.totalRequests, totalRequestsBefore);
  assert(session.attempts.every(item => !isMechanicalStage(item.stageId)));
  assert.equal(session.stageId, "derivation_plan"); assert.equal(session.stages.derivation_plan.requests, 0);
}

test("policy flag: the current binding enables mechanical empty-data stages and the v1 binding stays at behaviour version 1", () => {
  assert.equal(CONTEXT_ECONOMY_POLICY.mechanicalEmptyDataStages, true);
  assert.equal(contextEconomyVersion({ contextEconomyPolicy: V1_CONTEXT_ECONOMY }), 1);
  assert.equal(contextEconomyVersion({ contextEconomyPolicy: CONTEXT_ECONOMY_BINDING }), CONTEXT_ECONOMY_BEHAVIOUR_VERSION);
  assert.equal(contextEconomyVersion({}), 0);
});

test("an accepted empty Data Contract records Data Auto Acquisition and Data Intake Validation mechanically and lands on derivation_plan", async t => {
  const f = await fixture(t);
  let s = await f.advance(f.source.id); s = await f.answer(s);
  assert.equal(s.stageId, "data_contract"); assert.equal(s.totalRequests, 1);
  s = await f.advance(s.id); assert.equal(s.attempts.at(-1)!.stageId, "data_contract"); assert.equal(s.attempts.at(-1)!.status, "waiting_manual");
  const before = structuredClone(s), providerCallsBefore = f.calls(), preparedBefore = f.requests.length;
  s = await f.answer(s);
  assert.equal(s.stages.data_contract.status, "accepted");
  assert.deepEqual(s.artifacts.find(item => item.id === "data_contract:data_contract")!.content.requirements, []);
  assertMechanical(s, before.attempts.length, before.totalRequests);
  assert.equal(s.status, "ready"); assert.equal(s.activeAttemptId, null); assert.equal(s.activeCommandKey, null); assert.equal(s.terminal, null);
  assert.equal(f.calls(), providerCallsBefore); assert.equal(f.requests.length, preparedBefore, "no prompt was prepared for either mechanical stage");
  assert(f.requests.every(request => !isMechanicalStage(request.stageId)));
  // The stored checkpoint is the same record a restarted controller reads back.
  const restarted = f.restart(); assert.deepEqual(await restarted.read(s.id), s);
  // The next request goes to Derivation Plan, not to either data stage.
  const next = await f.advance(s.id);
  assert.equal(next.stageId, "derivation_plan"); assert.equal(next.attempts.at(-1)!.stageId, "derivation_plan"); assert.equal(next.attempts.at(-1)!.kind, "author");
  assert.equal(next.stages.derivation_plan.requests, 1); assert.equal(next.totalRequests, before.totalRequests + 1);
  assert.equal(f.requests.at(-1)!.stageId, "derivation_plan"); assert.equal(f.calls(), providerCallsBefore);
});

test("a non-empty Data Contract still dispatches Data Auto Acquisition to the API", async t => {
  const requirement = { dataNeedId: "N-1", sourceIdentity: "synthetic-table-v1", requiredAccess: "numeric_payload", quantities: ["q"], unitsAndNormalization: "Dimensionless toy scalar.",
    uncertaintyRequirement: "None for the synthetic fixture.", domainCoverage: "Toy domain.", independenceRequirement: "None.", disjointFromDataNeedIds: [], acceptanceChecks: ["Row present."], fallbackBoundary: "Close the target." };
  const f = await fixture(t, { stopAt: "data_auto_acquisition", edit: (stage, content) => { if (stage === "data_contract") content.requirements = [requirement]; } });
  assert.deepEqual(f.source.artifacts.find(item => item.id === "data_contract:data_contract")!.content.requirements, [requirement]);
  const s = await f.advance(f.source.id);
  assert.equal(s.stageId, "data_auto_acquisition"); assert.equal(s.terminal, null, s.stages.data_auto_acquisition.reason ?? "");
  const attempt = s.attempts.find(item => item.id === s.activeAttemptId);
  assert(attempt, s.stages.data_auto_acquisition.reason ?? ""); assert.equal(attempt.stageId, "data_auto_acquisition"); assert.equal(attempt.kind, "author"); assert.equal(attempt.status, "waiting_manual");
  assert.equal(s.stages.data_auto_acquisition.status, "active"); assert.equal(s.stages.data_auto_acquisition.requests, 1); assert.equal(s.totalRequests, 1);
  assert.equal(f.requests.at(-1)!.stageId, "data_auto_acquisition");
  assert.equal(s.artifacts.some(item => isMechanicalStage(item.kind)), false);
  assert.equal(s.stages.data_intake_validation.status, "not_started");
});

test("an unresolved data-kind dependency in the contract keeps Data Auto Acquisition on the API even with an empty Data Contract", async t => {
  const dependency = { id: "D1", kind: "data", description: "Synthetic external table whose intake is still undecided.", dependsOn: [], status: "unresolved", evidenceIds: [] };
  const f = await fixture(t, { stopAt: "data_auto_acquisition", edit: (stage, content) => {
    if (stage === "research_target_contract") (content.claimEvidenceContract as { dependencies: unknown[] }).dependencies.push(dependency);
  } });
  const scope = projectResearchScope(f.source.artifacts);
  assert.equal(scope.dependencyStatuses.D1, "unresolved"); assert.equal(scope.dependencies.find(item => item.id === "D1")?.kind, "data");
  assert.deepEqual(f.source.artifacts.find(item => item.id === "data_contract:data_contract")!.content.requirements, []);
  const s = await f.advance(f.source.id);
  assert.equal(s.stageId, "data_auto_acquisition"); assert.equal(s.terminal, null, s.stages.data_auto_acquisition.reason ?? "");
  const attempt = s.attempts.find(item => item.id === s.activeAttemptId);
  assert(attempt, s.stages.data_auto_acquisition.reason ?? ""); assert.equal(attempt.stageId, "data_auto_acquisition"); assert.equal(attempt.status, "waiting_manual");
  assert.equal(s.stages.data_auto_acquisition.requests, 1); assert.equal(s.totalRequests, 1); assert.equal(f.requests.at(-1)!.stageId, "data_auto_acquisition");
  assert.equal(s.artifacts.some(item => item.author === "local_mechanical" && isMechanicalStage(item.kind)), false);
  // Control: the same seeded checkpoint without the pending data dependency completes both stages before any reservation.
  const control = await fixture(t, { stopAt: "data_auto_acquisition" });
  const c = await control.advance(control.source.id);
  assertMechanical(c, 0, 0); assert.equal(c.activeAttemptId, null); assert.equal(c.status, "ready"); assert.equal(control.requests.length, 0);
});

for (const action of ["continue", "auto"] as const) test(`a stage boundary after data_contract pauses before the mechanical stages; ${action} resumes them before any reservation`, async t => {
  const f = await fixture(t);
  const bounded = await f.controller.setStageStopBoundary(f.source.id, { expectedRevision: f.source.revision, afterStageId: "data_contract" });
  assert.deepEqual(bounded.stageStopBoundary, { afterStageId: "data_contract", paused: false });
  let s = await f.advance(bounded.id); s = await f.answer(s); assert.equal(s.stageId, "data_contract");
  s = await f.advance(s.id); const before = structuredClone(s); s = await f.answer(s);
  assert.equal(s.stages.data_contract.status, "accepted"); assert.equal(s.stageId, "data_auto_acquisition");
  assert.equal(s.status, "paused"); assert.equal(s.forwardOperatorPaused, true); assert.deepEqual(s.stageStopBoundary, { afterStageId: "data_contract", paused: true });
  for (const id of MECHANICAL) { assert.equal(s.stages[id].status, "not_started"); assert.equal(s.artifacts.some(item => item.id === `${id}:${id}`), false); }
  assert.equal(s.attempts.length, before.attempts.length); assert.equal(s.totalRequests, before.totalRequests);
  // While the boundary holds, driving is a no-op: nothing is completed or dispatched.
  const held = await f.advance(s.id, action);
  assert.deepEqual(held, s);
  const restarted = f.restart(); assert.deepEqual(await restarted.read(s.id), s);
  // Clearing the boundary and resuming completes both stages in the executeOne path, before any provider reservation.
  const cleared = await f.controller.setStageStopBoundary(s.id, { expectedRevision: s.revision, afterStageId: null });
  assert.equal(cleared.stageStopBoundary, undefined); assert.equal(cleared.stageId, "data_auto_acquisition"); assert.equal(cleared.status, "paused");
  const preparedBefore = f.requests.length;
  const resumed = await f.advance(cleared.id, action);
  assert.equal(resumed.forwardOperatorPaused, false); assert.equal(resumed.terminal, null);
  if (action === "continue") {
    assertMechanical(resumed, before.attempts.length, before.totalRequests);
    assert.equal(resumed.activeAttemptId, null); assert.equal(resumed.status, "ready"); assert.equal(f.requests.length, preparedBefore);
  } else {
    // Auto keeps driving: the one new reservation is Derivation Plan, never a data stage.
    for (const id of MECHANICAL) {
      assert.equal(resumed.stages[id].status, "accepted"); assert.equal(resumed.stages[id].requests, 0);
      assert.equal(resumed.artifacts.find(item => item.id === `${id}:${id}`)?.author, "local_mechanical");
    }
    assert.equal(resumed.stageId, "derivation_plan"); assert.equal(resumed.attempts.length, before.attempts.length + 1);
    assert.equal(resumed.attempts.at(-1)!.stageId, "derivation_plan"); assert.equal(resumed.attempts.at(-1)!.status, "waiting_manual");
    assert.equal(resumed.totalRequests, before.totalRequests + 1); assert.equal(f.requests.length, preparedBefore + 1); assert.equal(f.requests.at(-1)!.stageId, "derivation_plan");
  }
  assert(f.requests.every(request => !isMechanicalStage(request.stageId)));
});

for (const action of ["continue", "auto"] as const) test(`a boundary between empty data stages holds and ${action} resumes only the remaining mechanical stage`, async t => {
  const f = await fixture(t, { stopAt: "data_auto_acquisition" });
  const bounded = await f.controller.setStageStopBoundary(f.source.id, { expectedRevision: f.source.revision, afterStageId: "data_auto_acquisition" });
  const paused = await f.advance(bounded.id, action);
  assert.equal(paused.stageId, "data_intake_validation");
  assert.equal(paused.status, "paused"); assert.equal(paused.forwardOperatorPaused, true);
  assert.deepEqual(paused.stageStopBoundary, { afterStageId: "data_auto_acquisition", paused: true });
  assert.equal(paused.stages.data_auto_acquisition.status, "accepted");
  const acquisition = paused.artifacts.find(item => item.id === "data_auto_acquisition:data_auto_acquisition")!;
  assert.equal(acquisition.author, "local_mechanical");
  assert.equal(paused.stages.data_intake_validation.status, "not_started");
  assert.equal(paused.artifacts.some(item => item.id === "data_intake_validation:data_intake_validation"), false);
  assert.equal(paused.activeAttemptId, null); assert.equal(paused.activeCommandKey, null);
  assert.equal(paused.totalRequests, 0); assert.deepEqual(paused.attempts, []); assert.deepEqual(f.requests, []);
  assert.deepEqual(await f.advance(paused.id, action), paused, "a held boundary cannot complete intake or reserve a request");
  const restarted = f.restart(); assert.deepEqual(await restarted.read(paused.id), paused);

  // Move the explicit boundary forward, then resume from the preserved intake cursor.
  const moved = await restarted.setStageStopBoundary(paused.id, { expectedRevision: paused.revision, afterStageId: "data_intake_validation" });
  const resumed = await restarted.command(moved.id, { requestId: `resume-intake-${action}`, action });
  assertMechanical(resumed, 0, 0);
  assert.equal(resumed.status, "paused"); assert.equal(resumed.forwardOperatorPaused, true);
  assert.deepEqual(resumed.stageStopBoundary, { afterStageId: "data_intake_validation", paused: true });
  assert.deepEqual(resumed.artifacts.find(item => item.id === acquisition.id), acquisition);
  for (const id of MECHANICAL) assert.equal(resumed.artifacts.filter(item => item.id === `${id}:${id}`).length, 1);
  assert.equal(resumed.activeAttemptId, null); assert.equal(resumed.activeCommandKey, null); assert.deepEqual(f.requests, []);
  assert.deepEqual(await restarted.command(resumed.id, { requestId: `held-intake-${action}`, action }), resumed);

  // An explicitly cleared boundary permits exactly the next ordinary plan request.
  const cleared = await restarted.setStageStopBoundary(resumed.id, { expectedRevision: resumed.revision, afterStageId: null });
  const next = await restarted.command(cleared.id, { requestId: `next-plan-${action}`, action: "continue" });
  assert.equal(next.stageId, "derivation_plan"); assert.equal(next.totalRequests, 1); assert.equal(next.attempts.length, 1);
  assert.equal(next.attempts[0].stageId, "derivation_plan"); assert.equal(next.attempts[0].status, "waiting_manual");
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].stageId, "derivation_plan"); assert.equal(f.calls(), 0);
});

test("an empty contract does not turn API-authored acquisition into mechanical intake", async t => {
  const f = await fixture(t, { stopAt: "data_intake_validation" });
  const acquisition = f.source.artifacts.find(item => item.id === "data_auto_acquisition:data_auto_acquisition")!;
  assert.notEqual(acquisition.author, "local_mechanical");
  const next = await f.advance(f.source.id);
  assert.equal(next.stageId, "data_intake_validation"); assert.equal(next.totalRequests, 1);
  assert.equal(next.attempts.length, 1); assert.equal(next.attempts[0].stageId, "data_intake_validation");
  assert.equal(next.attempts[0].status, "waiting_manual");
  assert.equal(next.artifacts.some(item => item.id === "data_intake_validation:data_intake_validation"), false);
  assert.deepEqual(next.artifacts.find(item => item.id === acquisition.id), acquisition);
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].stageId, "data_intake_validation"); assert.equal(f.calls(), 0);
});

for (const missing of ["accepted_status", "accepted_record"] as const) test(`mechanical intake requires its acquisition's ${missing}`, async t => {
  const f = await fixture(t, { stopAt: "data_intake_validation" });
  const seeded = structuredClone(f.source);
  seeded.artifacts.find(item => item.id === "data_auto_acquisition:data_auto_acquisition")!.author = "local_mechanical";
  if (missing === "accepted_status") seeded.stages.data_auto_acquisition.status = "not_started";
  else seeded.stages.data_auto_acquisition.acceptedArtifactIds = [];
  seeded.revision++;
  await f.store.commit(seeded.id, f.source.revision, seeded);
  const next = await f.advance(seeded.id);
  assert.equal(next.stageId, "data_intake_validation"); assert.equal(next.totalRequests, 1);
  assert.equal(next.attempts.length, 1); assert.equal(next.attempts[0].stageId, "data_intake_validation");
  assert.equal(next.attempts[0].status, "waiting_manual");
  assert.equal(next.artifacts.some(item => item.id === "data_intake_validation:data_intake_validation"), false);
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].stageId, "data_intake_validation"); assert.equal(f.calls(), 0);
});

test("a v1-bound session keeps both data stages on the API after an empty Data Contract", async t => {
  const f = await fixture(t);
  const v1 = structuredClone(f.source); v1.id = `v4-${randomUUID()}`; v1.revision = 0; v1.contextEconomyPolicy = { ...V1_CONTEXT_ECONOMY };
  await f.store.create(v1);
  const seeded = (await f.controller.read(v1.id))!;
  assert.equal(contextEconomyVersion(seeded), 1); assert.deepEqual(seeded.contextEconomyPolicy, V1_CONTEXT_ECONOMY);
  let s = await f.advance(seeded.id); s = await f.answer(s); assert.equal(s.stageId, "data_contract");
  s = await f.advance(s.id); const before = structuredClone(s); s = await f.answer(s);
  assert.equal(s.stages.data_contract.status, "accepted");
  assert.deepEqual(s.artifacts.find(item => item.id === "data_contract:data_contract")!.content.requirements, []);
  assert.equal(s.stageId, "data_auto_acquisition"); assert.equal(s.status, "ready"); assert.equal(s.activeAttemptId, null);
  for (const id of MECHANICAL) { assert.equal(s.stages[id].status, "not_started"); assert.equal(s.artifacts.some(item => item.id === `${id}:${id}`), false); }
  assert.equal(s.attempts.length, before.attempts.length); assert.equal(s.totalRequests, before.totalRequests);
  s = await f.advance(s.id);
  const attempt = s.attempts.find(item => item.id === s.activeAttemptId);
  assert(attempt, s.stages.data_auto_acquisition.reason ?? ""); assert.equal(attempt.stageId, "data_auto_acquisition"); assert.equal(attempt.status, "waiting_manual");
  assert.equal(s.stages.data_auto_acquisition.requests, 1); assert.equal(s.totalRequests, before.totalRequests + 1);
  assert.equal(f.requests.at(-1)!.stageId, "data_auto_acquisition");
  // The sibling v2 source in the same store is untouched by the v1 walk.
  assert.deepEqual(await f.controller.read(f.source.id), f.source);
});

test("a fork from data_contract of a mechanically completed source drops the mechanical records and its first continue re-records them", async t => {
  const f = await fixture(t);
  let s = await f.advance(f.source.id); s = await f.answer(s);
  s = await f.advance(s.id); s = await f.answer(s);
  assertMechanical(s, 2, 2);
  const source = (await f.controller.read(s.id))!; assert.deepEqual(source, s);
  assert.equal(source.activeAttemptId, null); assert.equal(source.activeCommandKey, null);
  const input = { expectedRevision: source.revision, requestId: "fork-after-empty-contract", fromStageId: "data_contract" };
  const built = buildForkedSession(source, input, f.clock());
  assert.equal(built.stageId, "data_auto_acquisition"); assert.equal(built.status, "paused"); assert.equal(built.forwardOperatorPaused, true);
  assert.equal(built.forkedFrom?.checkpointStageId, "data_contract"); assert.equal(built.forkedFrom?.startStageId, "data_auto_acquisition");
  assert.deepEqual(built.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING); assert.equal(built.totalRequests, 0); assert.deepEqual(built.attempts, []);
  for (const id of MECHANICAL) {
    assert.equal(built.stages[id].status, "not_started"); assert.deepEqual(built.stages[id].acceptedArtifactIds, []);
    assert.equal(built.artifacts.some(item => item.id === `${id}:${id}`), false);
  }
  assert.equal(built.artifacts.at(-1)!.id, FORKED_CHECKPOINT_ORIGIN_ID); assert.equal(built.artifacts.at(-1)!.stageId, "data_auto_acquisition");
  assert.deepEqual(built.forkedFrom?.inheritedArtifacts.map(item => item.id), source.artifacts.filter(item => stageIndex(item.stageId) <= stageIndex("data_contract")).map(item => item.id));
  const fork = await f.controller.createForkedCheckpoint(source.id, input);
  assert.deepEqual(fork, built);
  const preparedBefore = f.requests.length;
  const driven = await f.advance(fork.id);
  assertMechanical(driven, 0, 0);
  assert.equal(driven.status, "ready"); assert.equal(driven.activeAttemptId, null); assert.equal(driven.terminal, null); assert.equal(driven.forwardOperatorPaused, false);
  assert.equal(f.requests.length, preparedBefore); assert.equal(f.calls(), 0);
  assert.equal(driven.artifacts.find(item => item.id === FORKED_CHECKPOINT_ORIGIN_ID)?.stageId, "data_auto_acquisition");
  assert.deepEqual(driven.forkedFrom, built.forkedFrom);
  // The source is only read by the fork and by the fork's own drive.
  assert.deepEqual(await f.controller.read(source.id), source);
  const next = await f.advance(driven.id);
  assert.equal(next.stageId, "derivation_plan"); assert.equal(next.attempts.at(-1)!.stageId, "derivation_plan"); assert.equal(next.totalRequests, 1);
});
