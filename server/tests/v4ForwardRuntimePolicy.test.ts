import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import {
  FORWARD_RUNTIME_POLICY, FORWARD_RUNTIME_POLICY_BINDING, FORWARD_RUNTIME_POLICY_SHA256,
  finalReportReservationConsumed, hasForwardRuntimePolicy, remainingStageRequests, remainingTaskRequests,
  stageCallLimit, stageScientificRepairLimit, validForwardRuntimePolicyBinding,
  type ForwardRuntimeCallKind,
} from "../src/v4/forwardRuntimePolicy.js";

const complexStageIds = ["research_target_contract", "derivation_plan", "derivation_execution", "programming_plan",
  "program_data_preparation", "evidence_synthesis", "manuscript_draft"];
const callKinds: ForwardRuntimeCallKind[] = ["author", "scientific_repair", "format_repair", "transport_retry", "artifact_access", "continuation"];
const hash = (value: unknown): string => createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
function fixture(stageId = "research_target_contract", legacy = false) {
  return {
    forwardRuntimePolicy: legacy ? undefined : { ...FORWARD_RUNTIME_POLICY_BINDING },
    stageId, nextCallKind: "author" as ForwardRuntimeCallKind,
    limits: { ...WORKFLOW_DEFINITION.forwardWorkflow.manualValidationLimits }, totalRequests: 0,
    stages: Object.fromEntries(WORKFLOW_DEFINITION.forwardWorkflow.stages.map(stage => [stage.id, {
      requests: 0, calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 },
    }])),
    attempts: [] as Array<{ stageId: string; kind: ForwardRuntimeCallKind; status: string }>,
  };
}
type Fixture = ReturnType<typeof fixture>;
function charge(session: Fixture, kind: ForwardRuntimeCallKind, status = "accepted"): void {
  session.totalRequests += 1;
  session.stages[session.stageId].requests += 1;
  session.stages[session.stageId].calls[kind] += 1;
  session.attempts.push({ stageId: session.stageId, kind, status });
}

test("4.0.3 runtime policy matches the canonical source without changing the historical workflow hash", () => {
  const source = JSON.parse(fs.readFileSync(new URL("../../workflow-definition.json", import.meta.url), "utf8"));
  assert.deepEqual(FORWARD_RUNTIME_POLICY, source.forwardRuntimePolicy);
  assert.equal(FORWARD_RUNTIME_POLICY_SHA256, hash(source.forwardRuntimePolicy));
  assert.deepEqual(FORWARD_RUNTIME_POLICY_BINDING, { version: "4.0.3", sha256: FORWARD_RUNTIME_POLICY_SHA256 });
  assert.equal(hash(source.forwardWorkflow), "f5aa1bcb87b62a3aee0ac1d1bca0380eb9286b357deb60f0072b635fd78e7253");
  assert.equal(hash(WORKFLOW_DEFINITION.forwardWorkflow), hash(source.forwardWorkflow));
  assert.deepEqual(FORWARD_RUNTIME_POLICY.limits, {
    author: 1, scientificRepairs: 1, complexScientificRepairs: 2, formatRepairs: 1,
    transportRetries: 2, artifactAccess: 2, continuations: 1, stageRequests: 8, taskRequests: 100,
  });
  for (const value of [FORWARD_RUNTIME_POLICY, FORWARD_RUNTIME_POLICY.limits, FORWARD_RUNTIME_POLICY.finalReport,
    FORWARD_RUNTIME_POLICY.complexScientificRepairStageIds, FORWARD_RUNTIME_POLICY_BINDING]) assert.ok(Object.isFrozen(value));
});

test("exactly the seven declared author stages get two repairs, replacing one rather than adding to it", () => {
  const session = fixture();
  assert.deepEqual(FORWARD_RUNTIME_POLICY.complexScientificRepairStageIds, complexStageIds);
  for (const stage of WORKFLOW_DEFINITION.forwardWorkflow.stages) {
    const expected = complexStageIds.includes(stage.id) ? 2 : 1;
    assert.equal(stageScientificRepairLimit(session, stage.id), expected, stage.id);
    assert.equal(stageCallLimit(session, "scientific_repair", stage.id), expected, stage.id);
  }
  for (const stage of ["derivation_review", "computation_review", "manuscript_review", "journal_fit_review", "final_report"])
    assert.equal(stageScientificRepairLimit(session, stage), 1, stage);
  session.limits.scientificRepairs = 20;
  assert.equal(stageScientificRepairLimit(session), 2);
  assert.equal(stageScientificRepairLimit(session, "derivation_review"), 1);
  session.limits.scientificRepairs = 0;
  assert.equal(stageScientificRepairLimit(session), 0);
});

test("per-kind ceilings cap overrides, respect reductions and do not provide independent total pools", () => {
  const session = fixture();
  assert.deepEqual(callKinds.map(kind => stageCallLimit(session, kind)), [1, 2, 1, 2, 2, 1]);
  session.limits.formatRepairs = 20;
  session.limits.transportRetries = 20;
  session.limits.artifactAccess = 0;
  session.limits.continuations = 0;
  assert.deepEqual(callKinds.map(kind => stageCallLimit(session, kind)), [1, 2, 1, 2, 0, 0]);
  session.limits.stageRequests = 100;
  for (const kind of ["author", "format_repair", "transport_retry", "transport_retry", "artifact_access", "artifact_access", "continuation"] as const)
    charge(session, kind);
  assert.equal(remainingStageRequests(session), 1);
  charge(session, "scientific_repair");
  assert.equal(session.stages[session.stageId].calls.scientific_repair, 1);
  assert.equal(stageScientificRepairLimit(session), 2);
  assert.equal(remainingStageRequests(session), 0);
  assert.equal(remainingTaskRequests(session), 91);
});

test("99 non-final requests leave exactly one report generation inside the 100 total", () => {
  const session = fixture();
  session.totalRequests = 99;
  for (const kind of callKinds) assert.equal(remainingTaskRequests(session, session.stageId, kind), 0);
  session.stageId = "final_report";
  assert.equal(remainingTaskRequests(session, session.stageId, "author"), 1);
  assert.equal(remainingStageRequests(session), 1);
  for (const kind of callKinds.filter(kind => kind !== "author"))
    assert.equal(remainingTaskRequests(session, session.stageId, kind), 0, kind);
  charge(session, "author", "outcome_unknown");
  assert.equal(finalReportReservationConsumed(session), true);
  for (const kind of callKinds) assert.equal(remainingTaskRequests(session, session.stageId, kind), 0);
  assert.equal(remainingStageRequests(session), 0);
});

test("Final Report can start early and use remaining shared capacity for bounded repairs", () => {
  const session = fixture("final_report");
  session.totalRequests = 94;
  assert.equal(remainingTaskRequests(session, "final_report", "author"), 6);
  assert.equal(remainingTaskRequests(session, "final_report", "artifact_access"), 5);
  charge(session, "author", "rejected");
  assert.equal(remainingTaskRequests(session, "final_report", "format_repair"), 5);
  charge(session, "format_repair", "accepted");
  assert.equal(remainingStageRequests(session), 4);
  assert.equal(remainingTaskRequests(session, "manuscript_review", "author"), 4);
  assert.equal(stageCallLimit(session, "author"), 1);
  assert.equal(session.stages.final_report.calls.author, 1);
});

test("report reservations are not returned by failure, uncertain delivery, reload or model-independent attempts", () => {
  for (const status of ["dispatching", "waiting_manual", "rejected", "outcome_unknown", "response_recorded", "accepted"]) {
    const session = fixture("final_report");
    session.totalRequests = 97;
    charge(session, "author", status);
    const restored = JSON.parse(JSON.stringify(session)) as Fixture;
    assert.equal(finalReportReservationConsumed(restored), true, status);
    assert.equal(remainingTaskRequests(restored, "final_report", "transport_retry"), 2, status);
  }
  const compacted = fixture("final_report");
  compacted.totalRequests = 99;
  compacted.stages.final_report.requests = 1;
  compacted.stages.final_report.calls.author = 1;
  assert.equal(finalReportReservationConsumed(compacted), true);
  assert.equal(remainingTaskRequests(compacted, "final_report", "format_repair"), 1);
});

test("lower task and stage limits still reserve a report slot without automatically increasing budgets", () => {
  const session = fixture();
  session.limits.taskRequests = 1;
  assert.equal(remainingTaskRequests(session), 0);
  assert.equal(remainingTaskRequests(session, "final_report", "author"), 1);
  assert.equal(remainingTaskRequests(session, "final_report", "artifact_access"), 0);
  session.limits.taskRequests = 5;
  session.limits.stageRequests = 2;
  assert.equal(remainingTaskRequests(session), 4);
  charge(session, "author");
  assert.equal(remainingStageRequests(session), 1);
  session.limits.taskRequests = 1000;
  assert.equal(remainingTaskRequests(session), 98);
});

test("historical sessions retain their original limits and do not silently adopt report reservation", () => {
  const session = fixture("research_target_contract", true);
  const original = JSON.stringify(session);
  assert.equal(validForwardRuntimePolicyBinding(session), true);
  assert.equal(hasForwardRuntimePolicy(session), false);
  assert.equal(stageScientificRepairLimit(session), 1);
  assert.equal(remainingTaskRequests(session), 100);
  assert.equal(remainingStageRequests(session), 8);
  assert.equal(finalReportReservationConsumed(session), false);
  assert.equal(JSON.stringify(session), original);
  session.limits.scientificRepairs = 3;
  session.limits.transportRetries = 4;
  session.limits.stageRequests = 10;
  session.limits.taskRequests = 102;
  session.totalRequests = 100;
  assert.equal(stageScientificRepairLimit(session), 3);
  assert.equal(stageCallLimit(session, "transport_retry"), 4);
  assert.equal(remainingTaskRequests(session), 2);
  assert.equal(remainingStageRequests(session), 2);
});

test("unknown, mismatched and malformed explicit bindings cannot fall back to historical quotas", () => {
  assert.equal(hasForwardRuntimePolicy(fixture()), true);
  for (const value of [null, [], "4.0.3", { version: "future", sha256: FORWARD_RUNTIME_POLICY_SHA256 },
    { version: "4.0.3", sha256: "a".repeat(64) }, { ...FORWARD_RUNTIME_POLICY_BINDING, ignored: true }]) {
    assert.equal(validForwardRuntimePolicyBinding({ forwardRuntimePolicy: value }), false);
    const session = { ...fixture(), forwardRuntimePolicy: value } as unknown as Fixture;
    for (const calculate of [stageScientificRepairLimit, remainingTaskRequests, remainingStageRequests])
      assert.throws(() => calculate(session), /Unknown or altered forward runtime policy/);
    assert.throws(() => stageCallLimit(session, "author"), /Unknown or altered forward runtime policy/);
  }
});

test("policy queries neither mutate ledgers nor alter time limits, and reject invalid counts", () => {
  const session = fixture();
  const original = JSON.stringify(session);
  for (const kind of callKinds) {
    stageCallLimit(session, kind);
    remainingTaskRequests(session, "final_report", kind);
    remainingStageRequests(session, session.stageId, kind);
  }
  assert.equal(JSON.stringify(session), original);
  assert.equal(session.limits.requestMs, 86_400_000);
  assert.equal(session.limits.stageMs, 172_800_000);
  assert.equal(session.limits.taskMs, 1_209_600_000);
  session.totalRequests = -1;
  assert.throws(() => remainingTaskRequests(session), /Invalid nonnegative request count/);
  session.totalRequests = Number.NaN;
  assert.throws(() => remainingTaskRequests(session), /Invalid nonnegative request count/);
});
