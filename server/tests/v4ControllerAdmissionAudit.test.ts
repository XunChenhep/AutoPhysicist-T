/** Actual controller/store admission checks. No model, network, real workspace, or scientific certification. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { V4CommandConflictError } from "../src/v4/controller.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { controllerAuditFixture, controllerAuditSubmission, injectSyntheticControllerStage, sourceAuditAnswer } from "./helpers/v4ControllerAuditFixture.js";
import { providedResearchTestResult } from "./helpers/v4ResearchFixture.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

test("current public creation and local intake: malformed Digest gets one real same-stage correction without replacing history", {
  // This first real-storage round trip includes creation, correction, and restart reads.
  timeout: process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" && process.env.AP_LW_HOSTED_CORRECTNESS === "true"
    ? 40_000 : 20_000,
}, async t => {
  const f = await controllerAuditFixture(t);
  let state = await f.step(f.controller, f.created);
  assert.equal(state.stageId, "source_resolution_digest");
  assert.equal(state.stages.reference_intake.status, "accepted");
  assert.equal(state.totalRequests, 0, "Local intake consumes no API reservation.");
  const intake = structuredClone(state.artifacts);
  state = await f.step(f.controller, state);
  assert.equal(state.totalRequests, 1);
  const bad = controllerAuditSubmission(state, "{}");
  state = await f.controller.submitManual(state.id, bad);
  assert.equal(state.stageId, "source_resolution_digest");
  assert.equal(state.attempts.at(-1)!.status, "rejected");
  assert.equal(state.attempts.at(-1)!.response, bad.response);
  assert.equal(state.attempts.at(-1)!.responseSha256, sha(bad.response));
  assert.equal(state.nextCallKind, "format_repair");
  assert.equal(state.stages.source_resolution_digest.calls.format_repair, 0);
  assert.deepEqual(state.artifacts, intake);
  const rejected = structuredClone(state.attempts[0]);
  const restarted = f.restart();
  assert.deepEqual(await restarted.read(state.id), state);
  state = await f.step(restarted, state);
  assert.equal(state.attempts.at(-1)!.kind, "format_repair");
  assert.equal(state.totalRequests, 2);
  assert.equal(state.stages.source_resolution_digest.calls.format_repair, 1);
  assert.equal(state.stages.source_resolution_digest.calls.scientific_repair, 0);
  state = await restarted.submitManual(state.id, controllerAuditSubmission(state, sourceAuditAnswer()));
  assert.equal(state.stages.source_resolution_digest.status, "accepted", state.repairIssues.join("; "));
  assert.equal(state.stageId, "source_formula_ledger");
  assert.equal(state.activeAttemptId, null, "A manual response cannot auto-reserve the next stage.");
  assert.equal(state.totalRequests, 2);
  assert.deepEqual(state.artifacts.slice(0, intake.length), intake);
  assert.deepEqual(state.attempts[0], rejected);
  assert.equal(state.artifacts.filter(row => row.kind === "source_resolution_digest").length, 1);
  assert.deepEqual(await f.restart().read(state.id), state);
});

test("prepared Digest survives restart; stale binding and duplicate actions cannot charge or accept twice", { timeout: 20_000 }, async t => {
  const f = await controllerAuditFixture(t);
  let state = await f.step(f.controller, f.created);
  state = await f.step(f.controller, state);
  const prepared = structuredClone(state.attempts.at(-1)!.preparedInput), before = structuredClone(state);
  const restarted = f.restart();
  assert.deepEqual(await restarted.read(state.id), before);
  for (const action of ["continue", "auto", "recover"] as const) {
    const unchanged = await restarted.command(state.id, { requestId: `waiting-${action}`, action });
    assert.deepEqual(unchanged, before);
    assert.deepEqual(unchanged.attempts.at(-1)!.preparedInput, prepared);
  }
  const paused = await restarted.command(state.id, { requestId: "explicit-pause", action: "pause" });
  assert.equal(paused.forwardOperatorPaused, true, "Explicit pause records operator intent, not a new request.");
  assert.equal(paused.totalRequests, before.totalRequests);
  assert.deepEqual(paused.attempts, before.attempts);
  assert.deepEqual(paused.artifacts, before.artifacts);
  state = await restarted.command(state.id, { requestId: "resume-waiting", action: "continue" });
  assert.equal(state.forwardOperatorPaused, false);
  assert.equal(state.totalRequests, before.totalRequests);
  assert.deepEqual(state.attempts, before.attempts);
  assert.deepEqual(state.artifacts, before.artifacts);
  const boundCheckpoint = structuredClone(state);
  const submission = controllerAuditSubmission(state, sourceAuditAnswer());
  await assert.rejects(restarted.submitManual(state.id, { ...submission, inputFingerprint: "0".repeat(64) }), V4CommandConflictError);
  await assert.rejects(restarted.submitManual(state.id, { ...submission, promptSha256: "0".repeat(64) }), V4CommandConflictError);
  assert.deepEqual(await restarted.read(state.id), boundCheckpoint);
  state = await restarted.submitManual(state.id, submission);
  assert.equal(state.stages.source_resolution_digest.status, "accepted", state.repairIssues.join("; "));
  const again = f.restart();
  assert.deepEqual(await again.submitManual(state.id, submission), state);
  assert.deepEqual(await again.submitManual(state.id, { ...submission, requestId: "same-answer-new-request-id" }), state);
  await assert.rejects(again.submitManual(state.id, { ...submission, response: JSON.stringify({ ...sourceAuditAnswer(), summary: "A changed answer must not replace accepted Source." }) }), V4CommandConflictError);
  assert.equal(state.totalRequests, 1);
  assert.equal(state.attempts.length, 1);
  assert.equal(state.artifacts.filter(row => row.kind === "source_resolution_digest").length, 1);
  assert.deepEqual(await again.read(state.id), state);
});

test("exhausted Digest format allowance retains rejected responses and moves forward without fabricating an accepted Digest", { timeout: 20_000 }, async t => {
  const f = await controllerAuditFixture(t);
  let state = await f.step(f.controller, f.created);
  state = await f.step(f.controller, state);
  const originalArtifacts = structuredClone(state.artifacts);
  state = await f.controller.submitManual(state.id, controllerAuditSubmission(state, "{}"));
  state = await f.step(f.controller, state);
  state = await f.controller.submitManual(state.id, controllerAuditSubmission(state, "{}"));
  assert.equal(state.stages.source_resolution_digest.status, "failed");
  assert.equal(state.stages.source_resolution_digest.calls.format_repair, 1);
  assert.equal(state.stages.source_resolution_digest.calls.scientific_repair, 0);
  assert.equal(state.totalRequests, 2);
  assert.equal(state.stageId, "source_formula_ledger");
  assert.equal(state.terminal, null, "Failure is not permission to omit the mandatory final delivery.");
  assert.equal(state.forwardCompletion?.outcome, "technical_stop");
  assert.equal(state.attempts.filter(row => row.status === "rejected").length, 2);
  assert(!state.artifacts.some(row => row.kind === "source_resolution_digest"));
  assert.deepEqual(state.artifacts.slice(0, originalArtifacts.length), originalArtifacts);
  assert(state.artifacts.some(row => row.kind === "workflow_downgrade"));
  assert.deepEqual(await f.restart().read(state.id), state);
});

test("fixture-injected Final Report: protocol-accepted empty closure is rejected by the actual controller and never persisted as a report", { timeout: 20_000 }, async t => {
  const f = await controllerAuditFixture(t);
  let state = await injectSyntheticControllerStage(f.store, f.created, "final_report");
  state = await f.step(f.controller, state);
  assert.equal(state.stageId, "final_report");
  assert(state.activeAttemptId, state.stages.final_report.reason ?? "Final request was not prepared.");
  const request = f.request(state), answer = providedResearchTestResult(request);
  answer.disposition = "close_evidence_insufficient";
  answer.artifacts = [];
  answer.decision.reviewStatus = "complete";
  answer.decision.remainingClaims = "insufficient";
  answer.decision.remainingContribution = "insufficient";
  const raw = JSON.stringify(answer);
  assert.deepEqual(manualResearchProtocol.validate(decodeManualResearchResponse(raw, request), request), [],
    "This is deliberately the known protocol-only/controller admission counterexample.");
  const upstream = structuredClone(state.artifacts);
  state = await f.controller.submitManual(state.id, controllerAuditSubmission(state, raw));
  assert.equal(state.attempts.at(-1)!.status, "rejected");
  assert.match(state.attempts.at(-1)!.error!, /Final Report requires its real report body/);
  assert.equal(state.terminal, null);
  assert.equal(state.nextCallKind, "format_repair");
  assert.equal(state.totalRequests, 1);
  assert(!state.artifacts.some(row => row.kind === "final_report"));
  assert.deepEqual(state.artifacts, upstream);
  assert.deepEqual(await f.restart().read(state.id), state);
});

test("fixture-injected Idea: an honest scientific nonpass is accepted and retained while the workflow moves forward", { timeout: 20_000 }, async t => {
  const f = await controllerAuditFixture(t);
  let state = await injectSyntheticControllerStage(f.store, f.created, "idea_generation");
  state = await f.step(f.controller, state);
  assert(state.activeAttemptId, state.stages.idea_generation.reason ?? "Idea request was not prepared.");
  const originalArtifacts = structuredClone(state.artifacts);
  const template = f.request(state).preparedInput!.responseTemplate;
  const directory = template.directory as { artifacts: Array<{ ref: string }> };
  const answer = { action: "close_evidence_insufficient", read: "all", boundaryComplete: true,
    reason: "Synthetic scientific nonpass: a defensible contribution cannot be established from this fixture.",
    evidence: [directory.artifacts[0].ref], issues: ["Synthetic evidence remains insufficient; do not invent a candidate."] };
  const submission = controllerAuditSubmission(state, answer);
  state = await f.controller.submitManual(state.id, submission);
  assert.equal(state.attempts.at(-1)!.status, "accepted", state.attempts.at(-1)!.error ?? undefined);
  assert.equal(state.attempts.at(-1)!.response, submission.response);
  assert.equal(state.attempts.at(-1)!.responseSha256, sha(submission.response));
  assert.equal(state.stages.idea_generation.status, "failed", "Scientific nonpass must not be relabeled a scientific pass.");
  assert.equal(state.forwardCompletion?.outcome, "evidence_insufficient");
  assert.equal(state.stageId, "novelty_context_check");
  assert.equal(state.terminal, null);
  assert.equal(state.totalRequests, 1);
  assert.equal(state.stages.idea_generation.calls.format_repair, 0);
  assert(!state.artifacts.some(row => row.kind === "idea_board"), "Honest closure must not fabricate a five-candidate board.");
  const record = state.artifacts.find(row => row.kind === "workflow_downgrade");
  assert(record);
  assert.equal(record.content.authoredResponse, submission.response);
  assert.equal(record.content.scientificAcceptance, false);
  assert.deepEqual(state.artifacts.slice(0, originalArtifacts.length), originalArtifacts);
  assert.deepEqual(await f.restart().read(state.id), state);
});
