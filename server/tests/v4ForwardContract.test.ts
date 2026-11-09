import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import {
  fingerprintForSession, stageContract, subjectForSession, validateV4Result,
  V4_DEFINITION_SHA256, V4_POLICY, V4_STAGE_IDS, V4ResultValidationError,
} from "../src/v4/contract.js";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import type { V4Artifact, V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";

// These are simulation-envelope/identity contracts, not scientific review tests.
const root = path.resolve(import.meta.dirname, "../..");
const sha = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const candidates = () => Array.from({ length: 5 }, (_, index) => ({ id: `I-${index + 1}`, title: `Candidate ${index + 1}` }));
function artifact(stageId: string, kind: string, content: Record<string, unknown>, author: V4Artifact["author"] = "simulated_api"): V4Artifact {
  return { id: `${stageId}:${kind}`, stageId, kind, content, author, sha256: sha(content) };
}
const seed = () => artifact("seed", "source_seed", { reference: "simulation source" }, "user_seed");
const board = () => artifact("idea_generation", "idea_board", { candidates: candidates() });
const rc = () => artifact("research_target_contract", "research_contract_bundle", {
  target: { scope: "same simulated target" }, targetNovelty: { verdict: "simulated" }, claimEvidenceContract: { claims: ["simulation only"] },
});
function session(stageId = "reference_intake", artifacts = [seed()]): V4Session {
  return {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: "session-a", revision: 0,
    definitionSha256: V4_DEFINITION_SHA256, workflowVersion: V4_POLICY.workflowVersion,
    artifactProtocolVersion: V4_POLICY.artifactProtocolVersion, budgetVersion: V4_POLICY.budgetVersion,
    createdAt: 100, lastObservedAt: 100, deadlineAt: 100 + V4_POLICY.limits.taskMs, status: "ready", stageId,
    stages: {}, limits: { ...V4_POLICY.limits }, totalRequests: 0,
    usage: { status: "simulated_not_billable_measurement", inputTokens: null, outputTokens: null, cost: null },
    artifacts, attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author", nextEligibleAt: 100, repairIssues: [], terminal: null,
  };
}
function request(stageId = "reference_intake", artifacts = [seed()]): V4ProviderRequest {
  const state = session(stageId, artifacts);
  return {
    sessionId: state.id, attemptId: "attempt-a", stageId, kind: "author", modelId: "mock",
    inputFingerprint: fingerprintForSession(state), subject: subjectForSession(state), artifacts,
    requiredArtifactKinds: stageContract(stageId).requiredArtifactKinds, repairIssues: [], signal: new AbortController().signal,
  };
}
function result(req: V4ProviderRequest): V4StageResult {
  const kind = req.requiredArtifactKinds[0];
  const content = kind === "idea_board" ? { candidates: candidates() }
    : kind === "idea_selection" ? { boardArtifactId: board().id, selectedCandidateIds: ["I-1"] }
      : kind === "research_contract_bundle" ? rc().content : { summary: "simulated content; science not validated" };
  return {
    schemaVersion: "autophysicist-v4-stage-result-v1", stageId: req.stageId,
    disposition: req.stageId === "final_report" ? "finish_manuscript_candidate" : "advance",
    artifacts: [{ kind, content }],
    decision: {
      summary: "An explicitly simulated API decision.", evidenceIds: [req.subject.artifactId], readArtifactIds: req.artifacts.map(item => item.id),
      unresolvedIssues: [], blockingIssues: [], reviewStatus: "complete", remainingClaims: "supported", remainingContribution: "supported",
    },
  };
}
function reject(req: V4ProviderRequest, edit: (value: Record<string, unknown>) => void, expected: RegExp): void {
  const value = structuredClone(result(req)) as unknown as Record<string, unknown>;
  edit(value);
  assert.throws(() => validateV4Result(JSON.stringify(value), req), error => {
    assert.ok(error instanceof V4ResultValidationError);
    assert.ok(error.issues.length > 0);
    assert.match(error.issues.join("\n"), expected);
    return true;
  });
}

test("v4 mock machine definition is additive, pending, predeclared and hash-bound", () => {
  const forward = WORKFLOW_DEFINITION.forwardWorkflow;
  assert.equal(forward.mockOnly, true);
  assert.equal(forward.runtimeAdoption, "pending");
  assert.equal(forward.status, "simulation_contract_only");
  assert.match(forward.scientificSchemaCoverage, /Structural acceptance is not scientific truth/);
  assert.match(forward.scientificSchemaCoverage, /autonomous real-provider adoption, program-executed literature retrieval or journal acceptance/);
  assert.equal(forward.manualValidationLimits.requestMs, 86_400_000);
  assert.equal(forward.manualValidationLimits.stageMs, 172_800_000);
  assert.equal(forward.manualValidationLimits.taskMs, 1_209_600_000);
  assert.equal(forward.workflowVersion, "v4-forward-validation-4");
  assert.deepEqual(forward.stageProtocols, [{ id: "source-literature-offline-v1", version: "1",
    stageIds: ["reference_intake", "source_resolution_digest", "source_formula_ledger", "literature_survey"],
    stopBeforeStageId: "idea_generation", localStageIds: ["reference_intake"], simulationOnly: true },
    { id: "user-provided-source-v1", version: "1",
      stageIds: ["reference_intake", "source_resolution_digest", "source_formula_ledger", "literature_survey"],
      stopBeforeStageId: "idea_generation", localStageIds: ["reference_intake"], simulationOnly: true },
    { id: "manual-research-v1", version: "1", stageIds: WORKFLOW_DEFINITION.navigatorStages.map(stage => stage.id),
      stopBeforeStageId: null, localStageIds: ["reference_intake"], simulationOnly: true }]);
  assert.deepEqual(V4_STAGE_IDS, WORKFLOW_DEFINITION.navigatorStages.map(stage => stage.id));
  assert.equal(V4_STAGE_IDS.length, 25);
  assert.equal(Object.isFrozen(V4_STAGE_IDS), true);
  assert.equal(Object.isFrozen(V4_POLICY), true);
  assert.equal(Object.isFrozen(V4_POLICY.limits), true);
  assert.equal(Reflect.set(V4_STAGE_IDS, "0", "upstream"), false);
  assert.equal(Reflect.set(V4_POLICY.limits, "stageRequests", 1000), false);
  assert.equal(V4_DEFINITION_SHA256, sha(forward));
  assert.deepEqual(WORKFLOW_DEFINITION.scientificGateRegistry.data_need_check.allowedUpstreamRoutes, ["Research Contract", "Idea Generation"]);
  assert.ok(WORKFLOW_DEFINITION.runtimeStageOrder.includes("user_scoring"));
  assert.deepEqual(V4_POLICY.limits, { stageRequests: 8, taskRequests: 100, scientificRepairs: 1, formatRepairs: 1, transportRetries: 2, artifactAccess: 2, continuations: 1, stageMs: 1800000, taskMs: 28800000, requestMs: 300000, retryBackoffMs: 1000 });
  assert.deepEqual(stageContract("research_target_contract").internalSteps, ["target", "targetNovelty", "claimEvidenceContract"]);
  for (const id of V4_STAGE_IDS) {
    assert.equal(stageContract(id).requiredArtifactKinds.length, 1);
    assert.equal(stageContract(id).internalStepsHaveSeparateBudgets, false);
  }
  const detached = stageContract("idea_generation");
  detached.requiredArtifactKinds.push("sixth_authority");
  assert.deepEqual(stageContract("idea_generation").requiredArtifactKinds, ["idea_board"]);
  assert.throws(() => stageContract("claim_evidence_contract"), /Unknown v4/);
});

test("v4 generator rejects definition drift without running or writing generated files", () => {
  const source = fs.readFileSync(path.join(root, "tools/sync-workflow-docs.mjs"), "utf8");
  const body = source.slice(source.indexOf("function validateForwardWorkflow("), source.indexOf("\nvalidateForwardWorkflow(definition);"));
  assert.ok(body.startsWith("function"));
  const context = vm.createContext({});
  const check = vm.runInContext(`(${body})`, context) as (definition: unknown) => void;
  check(structuredClone(WORKFLOW_DEFINITION));
  const mutations = [
    (d: Record<string, unknown>) => { d.mockOnly = false; },
    (d: Record<string, unknown>) => { d.runtimeAdoption = "complete"; },
    (d: Record<string, unknown>) => { d.forbidUpstreamRoutes = false; },
    (d: Record<string, unknown>) => { d.allowedUpstreamRoutes = ["Research Contract"]; },
    (d: Record<string, unknown>) => { (d.limits as Record<string, unknown>).stageRequests = 9; },
    (d: Record<string, unknown>) => { (d.limits as Record<string, unknown>).retryBackoffMs = 1001; },
    (d: Record<string, unknown>) => { (d.budgetScope as string[]).push("attemptId"); },
    (d: Record<string, unknown>) => { (d.stages as unknown[]).reverse(); },
    (d: Record<string, unknown>) => { ((d.stages as Array<Record<string, unknown>>)[0].requiredArtifactKinds as string[]).push("extra"); },
    (d: Record<string, unknown>) => { (d.stages as Array<Record<string, unknown>>)[0].returnStage = "idea_generation"; },
    (d: Record<string, unknown>) => { (d.finalReport as Record<string, unknown>).fallbackRequiresAnotherModelCall = true; },
    (d: Record<string, unknown>) => { (d.allowedForwardSkips as unknown[]).push({ stageId: "derivation_review", nextStageId: "research_target_contract" }); },
  ];
  for (const mutate of mutations) {
    const definition = structuredClone(WORKFLOW_DEFINITION) as unknown as { forwardWorkflow: Record<string, unknown> };
    mutate(definition.forwardWorkflow);
    assert.throws(() => check(definition), /Invalid forwardWorkflow/);
  }
});

test("all 25 predeclared mock stage envelopes accept without alleging scientific validation", () => {
  for (const stageId of V4_STAGE_IDS) {
    const index = V4_STAGE_IDS.indexOf(stageId);
    const artifacts = index > V4_STAGE_IDS.indexOf("research_target_contract") ? [seed(), board(), rc()]
      : index > V4_STAGE_IDS.indexOf("idea_generation") ? [seed(), board()] : [seed()];
    const req = request(stageId, artifacts);
    const validated = validateV4Result(JSON.stringify(result(req)), req);
    assert.deepEqual(validated.subject, req.subject);
    assert.equal(validated.inputFingerprint, req.inputFingerprint);
  }
});

test("subject binds source before board and board before accepted atomic Research Contract", () => {
  assert.deepEqual(subjectForSession(session()), { kind: "source_scope", artifactId: seed().id });
  assert.deepEqual(subjectForSession(session("novelty_context_check", [seed(), board()])), { kind: "candidate_board", artifactId: board().id });
  assert.deepEqual(subjectForSession(session("data_need_check", [seed(), board(), rc()])), { kind: "research_target", artifactId: rc().id });
  assert.throws(() => subjectForSession(session("reference_intake", [])), /No accepted/);
  assert.throws(() => subjectForSession(session("reference_intake", [seed(), seed()])), /Ambiguous/);
});

test("fingerprint ignores runtime progress but binds session/stage/definition/ordered immutable evidence", () => {
  const original = session();
  const runtime = structuredClone(original);
  runtime.revision = 42; runtime.totalRequests = 7; runtime.lastObservedAt = 999; runtime.status = "running"; runtime.repairIssues = ["transport"];
  runtime.activeCommandKey = "another-command"; runtime.nextCallKind = "transport_retry";
  assert.equal(fingerprintForSession(runtime), fingerprintForSession(original));
  for (const mutate of [
    (s: V4Session) => { s.stageId = "source_resolution_digest"; },
    (s: V4Session) => { s.definitionSha256 = "f".repeat(64); },
    (s: V4Session) => { s.id = "other-session"; },
    (s: V4Session) => { s.artifacts[0].sha256 = "a".repeat(64); },
    (s: V4Session) => { s.artifacts.push(board()); },
  ]) {
    const changed = structuredClone(original); mutate(changed);
    assert.notEqual(fingerprintForSession(changed), fingerprintForSession(original));
  }
});

test("malformed JSON, missing top-level fields and invented fields/enums are format failures", () => {
  const req = request();
  for (const raw of ["", "{} garbage", "[]", "null", "```json\n{}\n```", "{\"stageId\":"])
    assert.throws(() => validateV4Result(raw, req), V4ResultValidationError);
  for (const key of ["schemaVersion", "stageId", "disposition", "artifacts", "decision"]) reject(req, value => { delete value[key]; }, /must|unknown|requires/);
  reject(req, value => { value.pass = true; }, /not a declared field/);
  reject(req, value => { value.disposition = "return_to_research_contract"; }, /unknown/);
  reject(req, value => { value.stageId = "source_formula_ledger"; }, /stageId/);
  reject(req, value => { value.schemaVersion = "v3"; }, /schemaVersion/);
});

test("legacy upstream instructions cannot be hidden in top-level or nested content", () => {
  const req = request("derivation_review", [seed(), board(), rc()]);
  reject(req, value => { value.repairRoute = "Research Contract"; }, /not a declared field/);
  reject(req, value => { (value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content.review = { recommendedNextStage: "Idea Generation" }; }, /not an allowed routing instruction/);
});

test("subject and fingerprint echoes may be omitted, but not conflicted or spoofed", () => {
  const req = request("data_need_check", [seed(), board(), rc()]);
  const valid = result(req); valid.subject = req.subject; valid.inputFingerprint = req.inputFingerprint;
  validateV4Result(JSON.stringify(valid), req);
  reject(req, value => { value.inputFingerprint = "0".repeat(64); }, /inputFingerprint/);
  reject(req, value => { value.subject = { kind: "candidate_board", artifactId: board().id }; }, /subject conflicts/);
  reject(req, value => { value.subject = { ...req.subject, invented: true }; }, /not a declared field/);
  assert.throws(() => validateV4Result(JSON.stringify(valid), { ...req, subject: { kind: "source_scope", artifactId: seed().id } }), /highest accepted authority/);
});

test("atomic output rejects missing, new, duplicate or empty artifact authority", () => {
  const req = request();
  reject(req, value => { value.artifacts = []; }, /every predeclared/);
  reject(req, value => { value.artifacts = [{ kind: "source_formula_ledger", content: { scientific: "new" } }]; }, /not predeclared/);
  reject(req, value => { const a = value.artifacts as unknown[]; a.push(structuredClone(a[0])); }, /duplicate artifact kinds/);
  reject(req, value => { (value.artifacts as Array<{ content: unknown }>)[0].content = {}; }, /non-empty JSON/);
  reject(req, value => { (value.artifacts as Array<Record<string, unknown>>)[0].id = "invented-id"; }, /not a declared field/);
  assert.throws(() => validateV4Result(JSON.stringify(result(req)), { ...req, requiredArtifactKinds: ["new-authority"] }), /differs from the stage contract/);
  const alreadyAccepted = artifact(req.stageId, req.requiredArtifactKinds[0], { summary: "old" });
  const replayRequest = request(req.stageId, [seed(), alreadyAccepted]);
  assert.throws(() => validateV4Result(JSON.stringify(result(replayRequest)), replayRequest), /overwrite accepted authority/);
});

test("decisive references must exist, be declared read and retain bound-subject coverage", () => {
  const req = request();
  reject(req, value => { (value.decision as Record<string, unknown>).evidenceIds = ["invented"]; }, /not supplied/);
  reject(req, value => { (value.decision as Record<string, unknown>).readArtifactIds = ["invented"]; }, /not supplied/);
  reject(req, value => { (value.decision as Record<string, unknown>).evidenceIds = []; }, /must not be empty/);
  reject(req, value => { (value.decision as Record<string, unknown>).readArtifactIds = []; }, /bound subject/);
  reject(req, value => { (value.decision as Record<string, unknown>).evidenceIds = [seed().id, seed().id]; }, /duplicate/);
  const currentId = `${req.stageId}:${req.requiredArtifactKinds[0]}`;
  const valid = result(req); valid.decision.evidenceIds.push(currentId); valid.decision.readArtifactIds.push(currentId);
  validateV4Result(JSON.stringify(valid), req);
  const invalid = result(req); invalid.decision.evidenceIds.push(currentId);
  assert.throws(() => validateV4Result(JSON.stringify(invalid), req), /absent from readArtifactIds/);
});

test("all decision fields and enum values are required, without accepting scientific prose guesses", () => {
  const req = request();
  for (const key of Object.keys(result(req).decision)) reject(req, value => { delete (value.decision as Record<string, unknown>)[key]; }, /decision/);
  for (const key of ["reviewStatus", "remainingClaims", "remainingContribution"]) reject(req, value => { (value.decision as Record<string, unknown>)[key] = "looks good"; }, /unknown/);
  reject(req, value => { (value.decision as Record<string, unknown>).summary = " "; }, /summary/);
  reject(req, value => { (value.decision as Record<string, unknown>).scientificPass = true; }, /not a declared field/);
});

test("mock candidate fixture freezes exactly five unique identities, not six or hidden combinations", () => {
  const req = request("idea_generation");
  for (const count of [0, 4, 6]) reject(req, value => { (value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content.candidates = candidates().slice(0, count); if (count === 6) ((value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content.candidates as unknown[]).push({ id: "I-6", title: "extra" }); }, /exactly 5/);
  reject(req, value => { const content = (value.artifacts as Array<{ content: { candidates: Array<{ id: string }> } }>)[0].content; content.candidates[4].id = "I-1"; }, /unique/);
  reject(req, value => { const item = (value.artifacts as Array<{ content: { candidates: Array<Record<string, unknown>> } }>)[0].content.candidates[0]; item.companions = ["hidden sixth"]; }, /not a declared field/);
});

test("mock selection uses one or only two-to-three unique entries from the exact frozen board", () => {
  const req = request("idea_confirmation", [seed(), board()]);
  for (const count of [1, 2, 3]) {
    const valid = result(req); valid.artifacts[0].content.selectedCandidateIds = candidates().slice(0, count).map(item => item.id);
    validateV4Result(JSON.stringify(valid), req);
  }
  for (const ids of [[], ["I-1", "I-1"], ["I-1", "I-2", "I-3", "I-4"], ["new-idea"]]) reject(req, value => { (value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content.selectedCandidateIds = ids; }, /empty|duplicate|2–3|not on/);
  reject(req, value => { (value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content.boardArtifactId = "old-board"; }, /current accepted/);
  reject(req, value => { (value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content.companions = ["I-4"]; }, /not a declared field/);
});

test("mock Research Contract cannot partially accept Target, Novelty or CEC", () => {
  const req = request("research_target_contract", [seed(), board()]);
  for (const key of ["target", "targetNovelty", "claimEvidenceContract"]) {
    reject(req, value => { delete (value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content[key]; }, /atomic bundle/);
    reject(req, value => { (value.artifacts as Array<{ content: Record<string, unknown> }>)[0].content[key] = {}; }, /atomic bundle/);
  }
});

test("only explicit Calculation-Need no-calculation can skip, never an unresolved blocker", () => {
  const req = request("calculation_need_check", [seed(), board(), rc()]);
  const valid = result(req); valid.disposition = "no_calculation_required";
  validateV4Result(JSON.stringify(valid), req);
  reject(req, value => { value.disposition = "no_calculation_required"; (value.decision as Record<string, unknown>).blockingIssues = ["missing decisive data"]; }, /cannot silently bypass/);
  reject(request("derivation_review", [seed(), board(), rc()]), value => { value.disposition = "no_calculation_required"; }, /only at Calculation/);
  reject(req, value => { value.disposition = "blocked_return_to_derivation"; }, /unknown/);
});

test("scientific closures work before Target but need prior evidence and completed boundary review", () => {
  for (const artifacts of [[seed()], [seed(), board()], [seed(), board(), rc()]]) {
    const req = request("derivation_review", artifacts);
    for (const disposition of ["close_evidence_insufficient", "close_invalid_premise"] as const) {
      const valid = result(req); valid.disposition = disposition; valid.artifacts = [];
      valid.decision.blockingIssues = ["decisive missing input or contradicted premise"];
      valid.decision.remainingClaims = "insufficient"; valid.decision.remainingContribution = "insufficient";
      validateV4Result(JSON.stringify(valid), req);
      valid.decision.reviewStatus = "unreviewed";
      assert.throws(() => validateV4Result(JSON.stringify(valid), req), /completed review/);
    }
  }
  const req = request();
  reject(req, value => { value.disposition = "close_invalid_premise"; const d = value.decision as Record<string, unknown>; const id = `${req.stageId}:${req.requiredArtifactKinds[0]}`; d.evidenceIds = [id]; d.readArtifactIds = [req.subject.artifactId, id]; }, /existing input evidence/);
});

test("onExhaustion is an explicit reviewed scientific decision, not a local technical-failure inference", () => {
  const req = request("derivation_review", [seed(), board(), rc()]);
  const valid = result(req); valid.disposition = "retry_current"; valid.onExhaustion = "invalid_premise"; valid.artifacts = [];
  valid.decision.blockingIssues = ["current candidate needs one correction"];
  validateV4Result(JSON.stringify(valid), req);
  reject(req, value => { value.onExhaustion = "invalid_premise"; }, /only allowed/);
  reject(req, value => { value.disposition = "retry_current"; value.onExhaustion = "technical_stop"; }, /unknown/);
  valid.decision.reviewStatus = "unreviewed";
  assert.throws(() => validateV4Result(JSON.stringify(valid), req), /completed review/);
});

test("manuscript candidate is Final Report only, target-bound, reviewed, supported and unblocked", () => {
  const req = request("final_report", [seed(), board(), rc()]);
  validateV4Result(JSON.stringify(result(req)), req);
  for (const key of ["remainingClaims", "remainingContribution"]) reject(req, value => { (value.decision as Record<string, unknown>)[key] = "insufficient"; }, /supported/);
  reject(req, value => { (value.decision as Record<string, unknown>).blockingIssues = ["core failure"]; }, /cannot silently bypass/);
  reject(req, value => { (value.decision as Record<string, unknown>).reviewStatus = "not_required"; }, /completed review/);
  reject(req, value => { value.disposition = "advance"; }, /no next stage/);
  const early = request("manuscript_review", [seed(), board(), rc()]);
  reject(early, value => { value.disposition = "finish_manuscript_candidate"; }, /only finish at Final Report/);
  const noTarget = request("final_report");
  assert.throws(() => validateV4Result(JSON.stringify(result(noTarget)), noTarget), /accepted Research Contract/);
});
