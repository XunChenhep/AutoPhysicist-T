/** Controller-level synthetic transport fixtures only. No live case, execution, HTTP or model dispatch. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore } from "../src/v4/blobStore.js";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { researchRows as rows } from "../src/v4/scientificScope.js";
import { researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult, researchFixtureArtifact as artifact, researchFixtureReceipt } from "./helpers/v4ResearchFixture.js";
import type { V4Session, V4StageResult } from "../src/v4/types.js";

type TargetStage = "computation_review" | "evidence_synthesis";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const PADDING_MARKER = "SYNTHETIC_IMMUTABLE_CONTEXT_PADDING ";
const padding = `${PADDING_MARKER}${"Transport-only fixture padding; never scientific evidence. ".repeat(11500)}`;

async function fixture(t: TestContext, stageId: TargetStage, options: { historical?: boolean; taskRequests?: number } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-response-recovery-flow-"));
  const store = new CompactSessionStore({ store: new V4SessionStore(path.join(root, "sessions")), blobs: new V4BlobStore({ rootPath: path.join(root, "blobs") }) });
  // Exercise the historical byte-risk correction rules without silently
  // acquiring provider-enforced input admission at fixture creation.
  const create = store.create.bind(store);
  store.create = async session => { const old = structuredClone(session); delete old.providerInputAdmissionPolicy;
    if (options.historical) delete old.responseRecoveryPolicy; await create(old); };
  const controllers: V4Controller[] = [], dispatches: string[] = [];
  const protocol = { ...manualResearchProtocol, prepare: (request: Parameters<typeof manualResearchProtocol.prepare>[0]) => {
    const original = manualResearchProtocol.prepare(request);
    if (request.stageId !== stageId) return original;
    assert.equal(original.prompt.includes(PADDING_MARKER), false, "Inflate each fresh prepared input exactly once; never pad the saved input recursively.");
    // Append unchanged text AFTER normal preparation, preserving any existing correction prefix exactly once.
    const recovered = recoverContextInput(request, `${original.prompt}\n\n${padding}`, original);
    return { ...original, ...recovered.fields, prompt: recovered.prompt, promptSha256: hash(recovered.prompt),
      inputBytes: Buffer.byteLength(recovered.prompt), inputTokenUpperBound: Buffer.byteLength(recovered.prompt) };
  } };
  const restart = () => {
    const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation", complete: async request => {
      dispatches.push(request.stageId); throw new Error("No model or HTTP dispatch is allowed in this synthetic test.");
    } } });
    controllers.push(controller); return controller;
  };
  const controller = restart(), created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-recovery-author"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0,
      ...(options.taskRequests === undefined ? {} : { taskRequests: options.taskRequests }) } });
  delete created.providerInputAdmissionPolicy;
  if (options.historical) delete created.responseRecoveryPolicy;
  t.after(async () => {
    controllers.forEach(c => c.dispose()); assert.deepEqual(dispatches, []);
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-response-recovery-flow-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf(stageId))) {
    if (stage === "program_execution") { const receipt = researchFixtureReceipt(artifacts); receipt.author = "local_mechanical"; artifacts.push(receipt); }
    const result = providedResearchTestResult({ ...researchFixtureRequest(stage, artifacts), evidenceIntegrityPolicy: created.evidenceIntegrityPolicy });
    artifacts.push(...result.artifacts.map(a => artifact(a.kind, a.content, stage)));
  }
  const state: V4Session = { ...created, revision: 1, stageId, status: "ready", artifacts };
  for (const prior of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(stageId))) {
    state.stages[prior].status = "accepted"; state.stages[prior].acceptedArtifactIds = artifacts.filter(a => a.stageId === prior).map(a => a.id);
  }
  await store.commit(state.id, 0, state);
  return { controller, store, restart, state, dispatches };
}

function adverseAnswer(state: V4Session, validEnvelope: boolean): V4StageResult {
  const attempt = state.attempts.at(-1)!, request = { ...researchFixtureRequest(attempt.stageId, state.artifacts),
    attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, preparedInput: attempt.preparedInput,
    evidenceIntegrityPolicy: state.evidenceIntegrityPolicy };
  const result = providedResearchTestResult(request), c = result.artifacts[0].content;
  result.disposition = "close_evidence_insufficient";
  result.decision = { ...result.decision, summary: "Synthetic completed adverse boundary assessment, not real scientific certification.",
    remainingClaims: "insufficient", remainingContribution: "insufficient", blockingIssues: [],
    unresolvedIssues: ["The synthetic original target criterion is not established."], reviewStatus: "complete" };
  if (attempt.stageId === "computation_review") {
    c.status = "failed"; c.scopeChanges = []; rows(c.checks)[0].status = "failed";
    rows(c.checks)[0].finding = "Synthetic controlled negative result: numerical output is readable but the target criterion fails.";
    if (state.evidenceIntegrityPolicy) for (const assessment of rows(c.outputAssessments)) {
      assessment.evidenceUse = "unresolved_for_claims";
      assessment.evidenceUseReason = "Readable numerical output does not establish the unchanged retained target criterion; preserve this negative finding without scientific support.";
    }
    if (!validEnvelope) result.disposition = "advance";
  } else {
    c.contributionStatus = "insufficient"; c.contributionReason = "Synthetic test boundary preserves unsupported contribution instead of inventing a manuscript.";
    rows(c.claimAssessments)[0].status = "insufficient";
    if (!validEnvelope) result.decision.reviewStatus = "not_required";
  }
  return result;
}
function submission(state: V4Session, result: V4StageResult) {
  const attempt = state.attempts.at(-1)!;
  return { requestId: `synthetic-answer-${attempt.id}`, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(result) };
}
function assertRiskAuthor(state: V4Session): void {
  const attempt = state.attempts.at(-1)!;
  assert.equal(attempt.kind, "author"); assert.equal(attempt.preparedInput!.contextAdmission!.mode, "bounded_risk_probe");
  assert(attempt.preparedInput!.inputBytes >= 700000 && attempt.preparedInput!.inputBytes <= 800000, String(attempt.preparedInput!.inputBytes));
  assert.equal(attempt.preparedInput!.prompt.split(PADDING_MARKER).length - 1, 1);
}

for (const stageId of ["computation_review", "evidence_synthesis"] as const) test(`${stageId}: genuine counted same-stage correction survives restart and retains the unchanged negative artifact`, async t => {
  const f = await fixture(t, stageId), before = structuredClone(f.state.artifacts);
  const first = await f.controller.command(f.state.id, { requestId: "author", action: "continue" });
  assertRiskAuthor(first);
  const bad = adverseAnswer(first, false), rejected = await f.controller.submitManual(first.id, submission(first, bad));
  assert.equal(rejected.attempts.at(-1)!.status, "rejected");
  assert.match(rejected.attempts.at(-1)!.error!, stageId === "computation_review" ? /Nonpass scientific status/ : /completed review/);
  assert.equal(rejected.stageId, stageId); assert.equal(rejected.nextCallKind, "format_repair");
  assert.equal(rejected.totalRequests, 1); assert.equal(rejected.stages[stageId].calls.format_repair, 0);
  assert.deepEqual(rejected.artifacts, before); assert.equal(rejected.forwardCompletion, undefined);
  const restarted = f.restart(), correction = await restarted.command(first.id, { requestId: "correct-after-restart", action: "continue" });
  const attempt = correction.attempts.at(-1)!, prepared = attempt.preparedInput!;
  assert.equal(attempt.kind, "format_repair"); assert.equal(prepared.contextAdmission!.mode, "bounded_same_stage_correction");
  assert(prepared.inputBytes >= 700000 && prepared.inputBytes <= 800000, String(prepared.inputBytes));
  assert.deepEqual([prepared.contextTokens, prepared.maxOutputTokens, prepared.safetyTokens],
    [first.attempts[0].preparedInput!.contextTokens, first.attempts[0].preparedInput!.maxOutputTokens, first.attempts[0].preparedInput!.safetyTokens]);
  assert.equal(correction.totalRequests, 2); assert.equal(correction.stages[stageId].calls.format_repair, 1);
  assert.equal(correction.stages[stageId].calls.scientific_repair, 0); assert.equal(correction.stages[stageId].calls.artifact_access, 0);
  assert.equal(prepared.contextAdmission!.responseRecovery!.sourceAttemptId, rejected.attempts[0].id);
  assert.equal(prepared.contextAdmission!.responseRecovery!.sourceResponseSha256, hash(JSON.stringify(bad)));
  assert.equal(prepared.prompt.split(PADDING_MARKER).length - 1, 1);
  assert.equal(prepared.prompt.split("CORRECTION ROUND:").length - 1, 1, "Only one copy of correction guidance survives double preparation.");
  assert(prepared.prompt.includes(JSON.stringify(JSON.stringify(bad))), "Complete exact rejected answer remains supplied as unaccepted diagnostic data.");
  assert.deepEqual(correction.attempts[0], rejected.attempts[0]); assert.deepEqual(correction.artifacts, before);
  const good = adverseAnswer(correction, true);
  assert.deepEqual(good.artifacts, bad.artifacts, "Only the envelope is corrected; the negative science artifact is not relabeled or rewritten.");
  const delivered = await restarted.submitManual(correction.id, submission(correction, good));
  assert.equal(delivered.attempts.at(-1)!.status, "accepted", delivered.attempts.at(-1)!.error);
  assert.notEqual(delivered.stageId, stageId); assert.equal(delivered.terminal, null);
  assert.equal(delivered.forwardCompletion!.outcome, "evidence_insufficient");
  assert.deepEqual(delivered.artifacts.find(a => a.id === `${stageId}:${good.artifacts[0].kind}`)!.content, bad.artifacts[0].content);
  assert.deepEqual(delivered.artifacts.slice(0, before.length), before);
  assert.deepEqual(delivered.attempts[0], rejected.attempts[0]); assert.equal(delivered.totalRequests, 2);
  assert.equal(delivered.stages[stageId].calls.format_repair, 1);
  assert.deepEqual(await f.restart().read(delivered.id), delivered);
});

test("historical absence retains the old risk-band correction failure and cannot silently adopt the new policy", async t => {
  const f = await fixture(t, "computation_review", { historical: true });
  const first = await f.controller.command(f.state.id, { requestId: "legacy-author", action: "continue" }); assertRiskAuthor(first);
  const rejected = await f.controller.submitManual(first.id, submission(first, adverseAnswer(first, false)));
  const next = await f.restart().command(first.id, { requestId: "legacy-correction", action: "continue" });
  assert.equal(next.responseRecoveryPolicy, undefined); assert.equal(next.totalRequests, 1);
  assert.equal(next.stages.computation_review.calls.format_repair, 0);
  assert.equal(next.forwardCompletion!.outcome, "technical_stop");
  assert(next.forwardCompletion!.issues.some(issue => issue.stageId === "computation_review" && /capacity|preflight/.test(issue.reason)));
  assert.deepEqual(next.attempts[0], rejected.attempts[0]);
  const migrated = { ...structuredClone(next), revision: next.revision + 1, responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING } };
  await assert.rejects(f.store.commit(next.id, next.revision, migrated), /response recovery.*immutable|immutable.*response recovery/i);
});

test("empty and whitespace manual answers keep the ordinary fallback without malformed correction proofs; nonempty broken JSON remains correctable", async t => {
  for (const raw of ["", " \n\t ", "{"]) {
    const f = await fixture(t, "computation_review");
    const first = await f.controller.command(f.state.id, { requestId: "blank-boundary-author", action: "continue" }); assertRiskAuthor(first);
    const source = first.attempts.at(-1)!;
    const rejected = await f.controller.submitManual(first.id, { requestId: "blank-boundary-answer", attemptId: source.id,
      inputFingerprint: source.inputFingerprint, promptSha256: source.preparedInput!.promptSha256, response: raw });
    assert.equal(rejected.attempts.at(-1)!.status, "rejected"); assert.equal(rejected.nextCallKind, "format_repair");
    assert.equal(rejected.totalRequests, 1); assert.equal(rejected.attempts.at(-1)!.response, raw);
    const next = await f.restart().command(first.id, { requestId: "blank-boundary-correction", action: "continue" });
    assert.deepEqual(next.attempts[0], rejected.attempts[0]);
    if (raw.trim()) {
      assert.equal(next.attempts.at(-1)!.preparedInput!.contextAdmission!.mode, "bounded_same_stage_correction");
      assert.equal(next.totalRequests, 2); assert.equal(next.stages.computation_review.calls.format_repair, 1);
    } else {
      // This fixture has no eligible complete-output reading path. It must reach
      // that original capacity fallback, not fail earlier on an invalid new proof.
      assert.equal(next.totalRequests, 1); assert.equal(next.stages.computation_review.calls.format_repair, 0);
      const issues = next.forwardCompletion!.issues.filter(issue => issue.stageId === "computation_review");
      assert(issues.some(issue => /Bounded complete-input preflight failed.*Context capacity recovery/.test(issue.reason)));
      assert(issues.every(issue => !/Same-stage correction source|TypeError/.test(issue.reason)));
    }
  }
});

test("one rejected correction consumes the sole format allowance and cannot create another upstream correction", async t => {
  const f = await fixture(t, "computation_review");
  let state = await f.controller.command(f.state.id, { requestId: "author", action: "continue" });
  state = await f.controller.submitManual(state.id, submission(state, adverseAnswer(state, false)));
  state = await f.restart().command(state.id, { requestId: "one-correction", action: "continue" });
  assert.equal(state.attempts.at(-1)!.preparedInput!.contextAdmission!.mode, "bounded_same_stage_correction");
  state = await f.restart().submitManual(state.id, submission(state, adverseAnswer(state, false)));
  assert.equal(state.totalRequests, 2); assert.equal(state.stages.computation_review.requests, 2);
  assert.equal(state.stages.computation_review.calls.format_repair, 1);
  assert.equal(state.forwardCompletion!.outcome, "technical_stop");
  assert(state.forwardCompletion!.issues.some(issue => /format_repair budget exhausted/.test(issue.reason)));
  assert.notEqual(state.stageId, "computation_review");
  assert.equal(state.attempts.filter(a => a.kind === "format_repair").length, 1);
  assert(!state.artifacts.some(a => a.kind === "computation_review"), "Rejected scientific artifacts are not promoted merely because the allowance ended.");
});

test("the task cap and exclusive Final Report reservation still win over same-stage correction", async t => {
  const f = await fixture(t, "computation_review", { taskRequests: 2 });
  const first = await f.controller.command(f.state.id, { requestId: "last-upstream-author", action: "continue" }); assertRiskAuthor(first);
  const ended = await f.controller.submitManual(first.id, submission(first, adverseAnswer(first, false)));
  assert.equal(ended.totalRequests, 1); assert.equal(ended.stages.computation_review.calls.format_repair, 0);
  assert.equal(ended.forwardCompletion!.outcome, "technical_stop");
  assert(ended.forwardCompletion!.issues.some(issue => /Final Report reservation|task request budget/i.test(issue.reason)));
  assert.notEqual(ended.stageId, "computation_review"); assert.equal(ended.limits.taskRequests, 2);
});

test("unknown or removed response recovery bindings are rejected by durable state validation", async t => {
  const f = await fixture(t, "evidence_synthesis"), original = await f.controller.read(f.state.id);
  const unknown = { ...structuredClone(original), revision: original.revision + 1, responseRecoveryPolicy: { version: "invented-recovery", sha256: "a".repeat(64) } };
  await assert.rejects(f.store.commit(original.id, original.revision, unknown), /Invalid response recovery policy/i);
  const removed = structuredClone(original); removed.revision++; delete removed.responseRecoveryPolicy;
  await assert.rejects(f.store.commit(original.id, original.revision, removed), /response recovery.*immutable|immutable.*response recovery/i);
  assert.deepEqual(await f.restart().read(original.id), original);
});
