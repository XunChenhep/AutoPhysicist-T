/** Full controller/bridge integration with fixed toy arithmetic; no research run or provider dispatch. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { createExecutionBridge } from "../src/v4/executionBridge.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { stageContract, V4_STAGE_IDS } from "../src/v4/contract.js";
import { PROGRAM_AMENDMENT_REPAIR_REQUEST, PROGRAM_AMENDMENT_REVISION, programAmendmentPhase } from "../src/v4/programAmendment.js";
import { PROGRAM_AMENDMENT_INITIAL_KIND, PROGRAM_AMENDMENT_CANDIDATE_KIND, PROGRAM_AMENDMENT_VERSION_KIND,
  matchingProgramAmendmentReceipt } from "../src/v4/programAmendmentBindings.js";
import { projectResearchScope, researchArtifact } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";
import type { V4ProgramPackage } from "../src/v4/programPackage.js";

const python = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
const originalCode = 'import json\nfrom pathlib import Path\nPath("result.json").write_text(json.dumps({"q": 2 * 3 + 1}) + "\\n", encoding="utf-8")\n';
const correctedCode = originalCode.replace("2 * 3 + 1", "2 * 3");
function request(s: V4Session): V4ProviderRequest {
  const a = s.attempts.find(item => item.id === s.activeAttemptId);
  assert(a?.preparedInput, JSON.stringify({ stage: s.stageId, issues: s.repairIssues, reason: s.stages[s.stageId].reason }));
  return { ...researchFixtureRequest(s.stageId, s.artifacts), sessionId: s.id, attemptId: a.id, kind: a.kind, modelId: a.modelId,
    inputFingerprint: a.inputFingerprint, subject: a.subject, preparedInput: a.preparedInput, programAmendmentPolicy: s.programAmendmentPolicy,
    evidenceIntegrityPolicy: s.evidenceIntegrityPolicy, flowHardeningPolicy: s.flowHardeningPolicy };
}
async function fixture(t: TestContext, stageId: "program_execution" | "computation_review", executionAttempts = 2) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-program-amendment-controller-")), store = new V4SessionStore(path.join(root, "sessions"));
  let fixedNow: number | undefined;
  const controllers: V4Controller[] = [], bridges: Array<ReturnType<typeof createExecutionBridge>> = [];
  const restart = () => { const c = new V4Controller({ store, now: () => fixedNow ?? Date.now(), stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No API is allowed"); } } });
    controllers.push(c); const bridge = createExecutionBridge(c, { rootPath: path.join(root, "execution"), pythonExecutable: python, limits: { attempts: executionAttempts, timeoutMs: 5000 } });
    bridges.push(bridge); return { c, bridge }; };
  t.after(async () => { bridges.forEach(bridge => bridge.dispose()); controllers.forEach(c => c.dispose());
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-program-amendment-controller-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); });
  const { c, bridge } = restart(), created = await c.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("test-only-author"), limits: MANUAL_RESEARCH_LIMITS });
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf("program_execution"))) {
    const result = providedResearchTestResult({ ...researchFixtureRequest(stage, artifacts), evidenceIntegrityPolicy: created.evidenceIntegrityPolicy });
    for (const a of result.artifacts) {
      if (a.kind === "program_data_preparation") (a.content.programPackage as V4ProgramPackage).files[0].content = originalCode;
      artifacts.push(researchFixtureArtifact(a.kind, a.content, stage));
    }
  }
  const ready = { ...created, revision: 1, artifacts, stageId: "program_execution" };
  for (const stage of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(ready.stageId))) {
    ready.stages[stage].status = "accepted";
    ready.stages[stage].acceptedArtifactIds = artifacts.filter(a => a.stageId === stage && stageContract(stage).requiredArtifactKinds.includes(a.kind)).map(a => a.id);
  }
  ready.stages.program_execution.status = "active";
  await store.commit(ready.id, 0, ready);
  let state = (await bridge.runForTask(ready.id, { requestId: "synthetic-original-execution" })).session;
  if (stageId === "computation_review") {
    // Original PE accepts file presence; CR is where the deliberate numeric defect is detected.
    state = await c.command(state.id, { requestId: crypto.randomUUID(), action: "continue" });
    state = await submit(c, state, providedResearchTestResult(request(state)));
    assert.equal(state.stageId, "computation_review", state.attempts.at(-1)?.error ?? undefined);
  }
  return { c, bridge, state, restart, setNow: (at: number) => { fixedNow = at; },
    open: (controller = c) => controller.command(ready.id, { requestId: crypto.randomUUID(), action: "continue" }) };
}
async function submit(c: V4Controller, state: V4Session, answer: unknown): Promise<V4Session> {
  const r = request(state);
  return c.submitManual(state.id, { requestId: `answer:${r.attemptId}`, attemptId: r.attemptId, inputFingerprint: r.inputFingerprint,
    promptSha256: r.preparedInput!.promptSha256, response: JSON.stringify(answer) });
}
function failed(state: V4Session): V4StageResult {
  const r = request(state), result = providedResearchTestResult(r), content = result.artifacts[0].content;
  result.disposition = "close_evidence_insufficient"; result.decision.remainingClaims = "insufficient"; result.decision.remainingContribution = "insufficient";
  result.decision.reviewStatus = "complete"; result.decision.unresolvedIssues = ["Toy implementation adds an unintended one; exact control expects q=6."];
  content.status = "failed"; content.scopeChanges = [];
  const output = (content.outputAssessments as Array<Record<string, unknown>>)[0]; output.status = "invalid";
  if (state.stageId === "computation_review") { output.evidenceUse = "unresolved_for_claims"; output.evidenceUseReason = "The observed incorrect value cannot support the fixed claim."; }
  if (state.stageId === "computation_review") content.checks = [{ id: "check-local", subjectId: "O1", status: "failed",
    method: "Compare actual arithmetic output against the unchanged exact equality.", finding: "Actual q=7 fails the existing q=6 criterion.",
    evidenceIds: [researchArtifact(state.artifacts, "program_execution")!.id] }];
  return result;
}
function repair(state: V4Session) {
  return { schemaVersion: PROGRAM_AMENDMENT_REPAIR_REQUEST, inputFingerprint: request(state).inputFingerprint,
    failedCheckIds: [state.stageId === "program_execution" ? "O1" : "check-local"], repairReason: "Remove the unintended implementation offset and rerun the unchanged exact arithmetic control.", assessment: failed(state) };
}
function revision(state: V4Session) {
  const original = state.artifacts.find(a => a.kind === "program_data_preparation")!, initial = state.artifacts.find(a => a.kind === PROGRAM_AMENDMENT_INITIAL_KIND)!;
  const content = structuredClone(original.content); (content.programPackage as V4ProgramPackage).files[0].content = correctedCode;
  return { schemaVersion: PROGRAM_AMENDMENT_REVISION, inputFingerprint: request(state).inputFingerprint, originalArtifactId: original.id, originalSha256: original.sha256,
    assessmentArtifactId: initial.id, assessmentSha256: initial.sha256, unchangedTargetAndStandards: true,
    changes: [{ checkId: state.stageId === "program_execution" ? "O1" : "check-local", filePaths: ["main.py"], description: "Remove the spurious +1.",
      verificationMethod: "Run exact candidate bytes and compare observed q with the pre-existing q=6 criterion." }], content };
}
function finalAssessment(state: V4Session): V4StageResult {
  const r = request(state), receipt = matchingProgramAmendmentReceipt(state)!, originalReceipt = state.artifacts.find(a => a.kind === "external_evidence"
    && (a.content.record as { schemaVersion?: string } | undefined)?.schemaVersion === "v4-execution-receipt-v1")!;
  const result = JSON.parse(JSON.stringify(providedResearchTestResult(r)).replaceAll(originalReceipt.id, receipt.id)) as V4StageResult;
  result.decision.readArtifactIds = r.preparedInput!.readArtifactIds;
  if (state.stageId === "computation_review") {
    const candidate = state.artifacts.find(a => a.kind === PROGRAM_AMENDMENT_CANDIDATE_KIND)!, content = result.artifacts[0].content;
    content.reviewedArtifactIds = r.preparedInput!.readArtifactIds;
    (content.checks as Array<Record<string, unknown>>)[0].id = "check-local";
    (content.checks as Array<Record<string, unknown>>).push({ id: "program-amendment-frozen-scope", subjectId: candidate.id, status: "passed",
      method: "Read exact original and revised toy code, fixed plan and every unchanged declaration.", finding: "Only the unintended offset was removed; q=2r, inputs and q=6 criterion stay fixed.",
      evidenceIds: [String(candidate.content.originalArtifactId), String(candidate.content.assessmentArtifactId), candidate.id, receipt.id] });
  }
  return result;
}

for (const stageId of ["program_execution", "computation_review"] as const) test(`${stageId} controller amendment survives restart, waits for actual execution and advances with one accepted version`, async t => {
  const f = await fixture(t, stageId), oldArtifacts = structuredClone(f.state.artifacts), oldDeadline = f.state.deadlineAt,
    oldJournal = (await f.bridge.read(f.state.id))!, original = oldArtifacts.find(a => a.kind === "program_data_preparation")!;
  let state = await f.open(); const initialRequests = state.totalRequests;
  state = await submit(f.c, state, repair(state));
  assert.equal(state.stageId, stageId); assert.equal(state.attempts.at(-1)!.status, "revision_requested", state.attempts.at(-1)!.error ?? undefined);
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.X1, "unresolved");
  const resumed = f.restart(); state = await f.open(resumed.c); assert.equal(request(state).kind, "scientific_repair");
  assert.match(request(state).preparedInput!.prompt, /CURRENT ROLE: PROGRAM AUTHOR/);
  state = await submit(resumed.c, state, revision(state));
  assert.equal(state.attempts.at(-1)!.status, "revision_recorded", state.attempts.at(-1)!.error ?? undefined);
  assert.equal(state.stageId, stageId); assert.equal(programAmendmentPhase(state), "awaiting_execution");
  assert.deepEqual(researchArtifact(state.artifacts, "program_data_preparation"), original, "unreviewed code cannot replace accepted authority");
  const beforeBarrier = state; state = await f.open(resumed.c);
  assert.equal(state.activeAttemptId, null); assert.equal(state.totalRequests, beforeBarrier.totalRequests);
  assert.deepEqual(state.attempts, beforeBarrier.attempts, "waiting for execution cannot reserve another provider request");
  assert.equal(state.stageId, stageId); assert.equal((await resumed.bridge.read(state.id))!.attempts.length, 1);
  const execution = await resumed.bridge.runForTask(state.id, { requestId: "synthetic-revised-execution" }); state = execution.session;
  assert.equal(state.stageId, stageId); assert.equal(execution.attempt.runId, "run-2"); assert.equal(execution.attempt.receipt!.stageId, stageId);
  assert.equal(execution.attempt.receipt!.outputs[0].text!.trim(), '{"q": 6}');
  assert.equal((await resumed.bridge.read(state.id))!.attemptLimit, oldJournal.attemptLimit);
  assert.deepEqual((await resumed.bridge.read(state.id))!.attempts[0], oldJournal.attempts[0]);
  const final = f.restart(); state = await f.open(final.c); assert.equal(request(state).kind, "scientific_repair");
  assert.match(request(state).preparedInput!.prompt, /FINAL INDEPENDENT ASSESSOR/);
  state = await submit(final.c, state, finalAssessment(state));
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.attempts.at(-1)!.error ?? undefined);
  assert.equal(state.stageId, stageId === "program_execution" ? "computation_review" : "evidence_synthesis");
  assert.equal(state.totalRequests, initialRequests + 2); assert.equal(state.stages[stageId].calls.scientific_repair, 2);
  assert.equal(state.deadlineAt, oldDeadline); assert.equal(state.artifacts.filter(a => a.kind === PROGRAM_AMENDMENT_VERSION_KIND).length, 1);
  assert.deepEqual(state.artifacts.slice(0, oldArtifacts.length), oldArtifacts); assert.equal(state.forwardCompletion, undefined); assert.equal(state.terminal, null);
  assert.equal(researchArtifact(state.artifacts, "program_data_preparation")!.id, state.artifacts.find(a => a.kind === PROGRAM_AMENDMENT_CANDIDATE_KIND)!.id);
  assert.equal(projectResearchScope(state.artifacts).dependencyStatuses.X1, stageId === "program_execution" ? "unresolved" : "supported");
  assert.deepEqual(await f.restart().c.read(state.id), state);
  const next = await f.open(final.c); assert.equal(programAmendmentPhase(request(next)), null, "following stages cannot open a second repair window");
  for (const kind of [PROGRAM_AMENDMENT_INITIAL_KIND, PROGRAM_AMENDMENT_CANDIDATE_KIND, PROGRAM_AMENDMENT_VERSION_KIND])
    assert(request(next).preparedInput!.readArtifactIds.includes(state.artifacts.find(a => a.kind === kind)!.id));
});

for (const stageId of ["program_execution", "computation_review"] as const) for (const expired of ["task", "stage"] as const)
  for (const entry of ["controller", "workspace"] as const) test(`${stageId} ${entry} awaiting candidate execution cannot hide an exhausted ${expired} clock`, async t => {
    const f = await fixture(t, stageId);
    let state = await f.open(); state = await submit(f.c, state, repair(state));
    assert.equal(state.attempts.at(-1)!.status, "revision_requested", state.attempts.at(-1)!.error ?? undefined);
    state = await f.open(); state = await submit(f.c, state, revision(state));
    assert.equal(state.attempts.at(-1)!.status, "revision_recorded", state.attempts.at(-1)!.error ?? undefined);
    state = await f.open(); assert.equal(state.activeAttemptId, null); assert.equal(programAmendmentPhase(state), "awaiting_execution");
    const before = structuredClone(state), journal = (await f.bridge.read(state.id))!;
    const cutoff = expired === "task" ? state.deadlineAt : state.stages[stageId].startedAt! + state.limits.stageMs;
    if (expired === "stage") assert.ok(cutoff < state.deadlineAt, "the stage clock must expire while task time remains");
    f.setNow(cutoff);
    const resumed = f.restart();
    if (entry === "controller") state = await f.open(resumed.c);
    else {
      const runtime = new V4OriginalWorkspaceRuntime({ controller: resumed.c, execution: resumed.bridge } as never);
      t.after(() => runtime.dispose());
      state = await (runtime as unknown as { executeCurrentPackage(s: V4Session, signal: AbortSignal): Promise<V4Session> })
        .executeCurrentPackage(state, new AbortController().signal);
    }
    assert.ok(state.forwardCompletion, "expired waiting must enter the existing forward completion route");
    assert.notEqual(state.stageId, stageId, "the candidate must not remain trapped in its expired execution barrier");
    assert.equal(programAmendmentPhase(state), null); assert.equal(state.activeAttemptId, null);
    assert.equal(state.totalRequests, before.totalRequests); assert.deepEqual(state.attempts, before.attempts);
    assert.deepEqual((await resumed.bridge.read(state.id))!, journal, "no execution attempt or refund may occur at expiry");
    assert.equal(state.deadlineAt, before.deadlineAt); assert.equal(state.stages[stageId].startedAt, before.stages[stageId].startedAt);
    assert.deepEqual(state.artifacts.slice(0, before.artifacts.length), before.artifacts, "candidate, initial adverse review and original evidence remain exact");
    assert.equal(state.stages[stageId].status, "failed");
    assert.match(state.stages[stageId].reason!, expired === "task" ? /Task wall-clock budget exhausted/ : /Stage wall-clock budget exhausted/);
    if (expired === "task") { assert.equal(state.stageId, "final_report"); assert.equal(state.terminal?.kind, "technical_stop"); }
    else assert.equal(state.terminal, null, "stage expiry retains the existing forward route while task time remains");
    assert.deepEqual(await f.restart().c.read(state.id), state);
  });

test("workspace candidate with exhausted original journal advances without another run or hidden allowance", async t => {
  const f = await fixture(t, "computation_review", 1);
  let state = await f.open(); state = await submit(f.c, state, repair(state));
  assert.equal(state.attempts.at(-1)!.status, "revision_requested", state.attempts.at(-1)!.error ?? undefined);
  state = await f.open(); state = await submit(f.c, state, revision(state));
  assert.equal(state.attempts.at(-1)!.status, "revision_recorded", state.attempts.at(-1)!.error ?? undefined);
  const before = structuredClone(state), journal = (await f.bridge.read(state.id))!;
  assert.equal(journal.attempts.length, journal.attemptLimit); assert.equal(journal.attempts[0].receipt!.processExitConfirmed, true);
  const runtime = new V4OriginalWorkspaceRuntime({ controller: f.c, execution: f.bridge } as never);
  t.after(() => runtime.dispose());
  state = await (runtime as unknown as { executeCurrentPackage(s: V4Session, signal: AbortSignal): Promise<V4Session> })
    .executeCurrentPackage(state, new AbortController().signal);
  assert.ok(state.forwardCompletion); assert.notEqual(state.stageId, before.stageId); assert.equal(programAmendmentPhase(state), null);
  assert.equal(state.totalRequests, before.totalRequests); assert.deepEqual(state.attempts, before.attempts);
  assert.deepEqual(await f.bridge.read(state.id), journal); assert.equal(state.deadlineAt, before.deadlineAt);
  assert.deepEqual(state.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.match(state.stages.computation_review.reason!, /execution attempt allowance|execution-attempt allowance|attempt budget/i);
});

test("amendment execution preflight preserves an explicit operator pause even after deadline", async t => {
  const f = await fixture(t, "program_execution");
  let state = await f.open(); state = await submit(f.c, state, repair(state));
  assert.equal(state.attempts.at(-1)!.status, "revision_requested", state.attempts.at(-1)!.error ?? undefined);
  state = await f.open(); state = await submit(f.c, state, revision(state));
  assert.equal(state.attempts.at(-1)!.status, "revision_recorded", state.attempts.at(-1)!.error ?? undefined);
  state = await f.c.command(state.id, { requestId: crypto.randomUUID(), action: "pause" });
  const before = structuredClone(state), journal = await f.bridge.read(state.id);
  assert.equal(state.forwardOperatorPaused, true); f.setNow(state.deadlineAt);
  assert.deepEqual(await f.c.settleProgramAmendmentExecutionBudget(state.id), before);
  const runtime = new V4OriginalWorkspaceRuntime({ controller: f.c, execution: f.bridge } as never);
  t.after(() => runtime.dispose());
  state = await (runtime as unknown as { executeCurrentPackage(s: V4Session, signal: AbortSignal): Promise<V4Session> })
    .executeCurrentPackage(state, new AbortController().signal);
  assert.deepEqual(state, before); assert.deepEqual(await f.bridge.read(state.id), journal);
});

async function sealedCandidateAwaitingAdmission(f: Awaited<ReturnType<typeof fixture>>) {
  let state = await f.open(); state = await submit(f.c, state, repair(state));
  assert.equal(state.attempts.at(-1)!.status, "revision_requested", state.attempts.at(-1)!.error ?? undefined);
  state = await f.open(); state = await submit(f.c, state, revision(state));
  assert.equal(state.attempts.at(-1)!.status, "revision_recorded", state.attempts.at(-1)!.error ?? undefined);
  const appendEvidence = f.c.appendEvidence;
  f.c.appendEvidence = async () => { throw new Error("Injected admission failure after actual candidate receipt sealing."); };
  try { await assert.rejects(f.bridge.runForTask(state.id, { requestId: "candidate-sealed-before-admission" }), /Injected admission failure/); }
  finally { f.c.appendEvidence = appendEvidence; }
  assert.deepEqual(await f.c.read(state.id), state, "the failed admission cannot mutate research state");
  const journal = (await f.bridge.read(state.id))!;
  assert.equal(journal.attempts.length, 2); assert.equal(journal.attempts[1].receipt!.status, "completed");
  assert.equal(journal.attempts[1].receipt!.processExitConfirmed, true);
  assert.equal(journal.attempts[1].receipt!.outputs[0].text!.trim(), '{"q": 6}');
  assert.equal(matchingProgramAmendmentReceipt(state), null); assert.equal(programAmendmentPhase(state), "awaiting_execution");
  return { state, journal };
}

for (const stageId of ["program_execution", "computation_review"] as const) for (const expired of ["task", "stage"] as const)
  test(`${stageId} sealed candidate awaiting admission survives ${expired} expiry without late-admission deadlock`, async t => {
    const f = await fixture(t, stageId), { state: before, journal } = await sealedCandidateAwaitingAdmission(f);
    f.setNow(expired === "task" ? before.deadlineAt : before.stages[stageId].startedAt! + before.limits.stageMs);
    const resumed = f.restart(), runtime = new V4OriginalWorkspaceRuntime({ controller: resumed.c, execution: resumed.bridge } as never);
    t.after(() => runtime.dispose());
    const state = await (runtime as unknown as { executeCurrentPackage(s: V4Session, signal: AbortSignal): Promise<V4Session> })
      .executeCurrentPackage(before, new AbortController().signal);
    assert.ok(state.forwardCompletion); assert.notEqual(state.stageId, stageId); assert.equal(programAmendmentPhase(state), null);
    assert.equal(state.activeAttemptId, null); assert.equal(state.totalRequests, before.totalRequests); assert.deepEqual(state.attempts, before.attempts);
    assert.deepEqual(await resumed.bridge.read(state.id), journal, "the complete sealed receipt remains unchanged and no third run exists");
    assert.deepEqual(state.artifacts.slice(0, before.artifacts.length), before.artifacts);
    assert.equal(matchingProgramAmendmentReceipt(state), null, "late receipt cannot be admitted as current scientific evidence after expiry");
    assert.ok(!state.artifacts.some(a => a.kind === PROGRAM_AMENDMENT_VERSION_KIND));
    assert.equal(researchArtifact(state.artifacts, "program_data_preparation")!.kind, "program_data_preparation");
    assert.equal(state.deadlineAt, before.deadlineAt); assert.equal(state.stages[stageId].startedAt, before.stages[stageId].startedAt);
    assert.match(state.stages[stageId].reason!, expired === "task" ? /Task wall-clock budget exhausted/ : /Stage wall-clock budget exhausted/);
    if (expired === "task") { assert.equal(state.stageId, "final_report"); assert.equal(state.terminal?.kind, "technical_stop"); }
    assert.deepEqual(await f.restart().c.read(state.id), state);
  });

test("unexpired sealed candidate recovers through the real controller without running or reviewing again", async t => {
  const f = await fixture(t, "computation_review"), { state: before, journal } = await sealedCandidateAwaitingAdmission(f), resumed = f.restart();
  const runtime = new V4OriginalWorkspaceRuntime({ controller: resumed.c, execution: resumed.bridge } as never);
  t.after(() => runtime.dispose());
  const execute = (runtime as unknown as { executeCurrentPackage(s: V4Session, signal: AbortSignal): Promise<V4Session> }).executeCurrentPackage.bind(runtime);
  const state = await execute(before, new AbortController().signal), receipt = matchingProgramAmendmentReceipt(state)!;
  assert.equal(state.stageId, before.stageId); assert.equal(programAmendmentPhase(state), "final_assessment");
  assert.deepEqual(receipt.content.record, journal.attempts[1].receipt); assert.equal(receipt.author, "local_mechanical");
  assert.equal(receipt.stageId, "computation_review"); assert.equal(state.activeAttemptId, null);
  assert.equal(state.totalRequests, before.totalRequests); assert.deepEqual(state.attempts, before.attempts);
  assert.deepEqual(await resumed.bridge.read(state.id), journal); assert.equal(state.deadlineAt, before.deadlineAt);
  assert.deepEqual(state.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.ok(!state.artifacts.some(a => a.kind === PROGRAM_AMENDMENT_VERSION_KIND), "mechanical recovery is not scientific acceptance");
  assert.equal(researchArtifact(state.artifacts, "program_data_preparation")!.kind, "program_data_preparation");
  assert.deepEqual(await execute(state, new AbortController().signal), state, "already admitted receipt is idempotent");
  assert.deepEqual(await f.restart().c.read(state.id), state);
});
