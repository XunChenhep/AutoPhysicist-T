import assert from "node:assert/strict";
import test from "node:test";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { FORWARD_RUNTIME_POLICY_BINDING, remainingStageRequests, remainingTaskRequests,
  stageCallLimit, stageRequestLimit, stageScientificRepairLimit, type ForwardRuntimeBudgetSession } from "../src/v4/forwardRuntimePolicy.js";

function fixture() {
  return {
    id: "synthetic-maintenance-allowance", stageProtocolId: "manual-research-v1",
    stageId: "derivation_execution", forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING },
    limits: { ...WORKFLOW_DEFINITION.forwardWorkflow.manualValidationLimits }, totalRequests: 20,
    stages: Object.fromEntries(WORKFLOW_DEFINITION.forwardWorkflow.stages.map(stage => [stage.id, {
      requests: stage.id === "derivation_execution" ? 4 : 0,
      calls: { author: stage.id === "derivation_execution" ? 1 : 0,
        scientific_repair: stage.id === "derivation_execution" ? 2 : 0,
        format_repair: stage.id === "derivation_execution" ? 1 : 0,
        transport_retry: 0, artifact_access: 0, continuation: 0 },
    }])), attempts: [],
    maintenanceStageRecoveries: [{ schemaVersion: "v4-maintenance-stage-recovery-v1",
      policyId: WORKFLOW_DEFINITION.maintenanceStageRecoveryPolicy.version, sessionId: "synthetic-maintenance-allowance",
      stageId: "derivation_execution", additionalCalls: { scientific_repair: 1, format_repair: 1 },
      callsAtAdmission: { scientific_repair: 2, format_repair: 1 } }],
  };
}

test("explicit maintenance arithmetic adds exactly one science and format call at the bound stage without changing history", () => {
  const session = fixture(), before = structuredClone(session);
  assert.equal(stageScientificRepairLimit(session), 3);
  assert.equal(stageCallLimit(session, "format_repair"), 2);
  for (const kind of ["author", "transport_retry", "artifact_access", "continuation"] as const)
    assert.equal(stageCallLimit(session, kind), stageCallLimit({ ...session, maintenanceStageRecoveries: undefined }, kind));
  for (const stage of WORKFLOW_DEFINITION.forwardWorkflow.stages.filter(row => row.id !== session.stageId)) {
    assert.equal(stageScientificRepairLimit(session, stage.id), stageScientificRepairLimit({ ...session, maintenanceStageRecoveries: undefined }, stage.id));
    assert.equal(stageCallLimit(session, "format_repair", stage.id), 1);
  }
  assert.deepEqual(session, before);
  session.stages.derivation_execution.calls.scientific_repair++;
  session.stages.derivation_execution.calls.format_repair++;
  assert.equal(stageScientificRepairLimit(session) - session.stages.derivation_execution.calls.scientific_repair, 0);
  assert.equal(stageCallLimit(session, "format_repair") - session.stages.derivation_execution.calls.format_repair, 0);
});

test("maintenance never changes the shared stage/task ceiling or the reserved final request", () => {
  const session = fixture();
  assert.equal(remainingStageRequests(session), 4);
  session.stages.derivation_execution.requests = 8;
  assert.equal(remainingStageRequests(session), 0);
  session.totalRequests = 99;
  assert.equal(remainingTaskRequests(session), 0);
  assert.equal(remainingTaskRequests(session, "final_report", "author"), 1);
});

test("unknown, repeated, disabled, nonnative, reviewer and unexhausted grants cannot increase a call pool", () => {
  const mutations: Array<(session: ReturnType<typeof fixture>) => void> = [
    s => { s.maintenanceStageRecoveries[0].policyId = "unknown"; },
    s => { s.maintenanceStageRecoveries[0].sessionId = "other"; },
    s => { s.maintenanceStageRecoveries[0].schemaVersion = "unknown"; },
    s => { s.maintenanceStageRecoveries.push(structuredClone(s.maintenanceStageRecoveries[0])); },
    s => { s.maintenanceStageRecoveries[0].additionalCalls.scientific_repair = 2; },
    s => { s.maintenanceStageRecoveries[0].additionalCalls.format_repair = 2; },
    s => { s.maintenanceStageRecoveries[0].callsAtAdmission.scientific_repair = 1; },
    s => { s.maintenanceStageRecoveries[0].callsAtAdmission.format_repair = 0; },
    s => { s.maintenanceStageRecoveries[0].stageId = "derivation_review"; },
    s => { s.stageProtocolId = "custom-legacy"; },
    s => { s.limits.scientificRepairs = 0; },
    s => { s.limits.formatRepairs = 0; },
  ];
  for (const mutate of mutations) {
    const session = fixture(); mutate(session);
    assert.throws(() => stageScientificRepairLimit(session));
    assert.throws(() => stageCallLimit(session, "format_repair"));
  }
  const legacy: ForwardRuntimeBudgetSession = { ...fixture(), forwardRuntimePolicy: undefined };
  assert.throws(() => stageScientificRepairLimit(legacy));
  const noGrant: ForwardRuntimeBudgetSession = { ...fixture(), maintenanceStageRecoveries: undefined };
  assert.equal(stageScientificRepairLimit(noGrant), 2);
  assert.equal(stageCallLimit(noGrant, "format_repair"), 1);
});

test("reference-repair maintenance is a distinct second exhausted grant and never expands the shared caps", () => {
  const session = fixture(), first = structuredClone(session.maintenanceStageRecoveries[0]);
  session.maintenanceStageRecoveries.push({ ...structuredClone(first),
    policyId: WORKFLOW_DEFINITION.referenceRepairMaintenancePolicy.version,
    callsAtAdmission: { scientific_repair: 3, format_repair: 2 } });
  session.stages.derivation_execution.requests = 6;
  session.stages.derivation_execution.calls.scientific_repair = 3;
  session.stages.derivation_execution.calls.format_repair = 2;
  const before = structuredClone(session);
  assert.equal(stageScientificRepairLimit(session), 4); assert.equal(stageCallLimit(session, "format_repair"), 3);
  assert.equal(remainingStageRequests(session), 2); assert.equal(stageScientificRepairLimit(session, "derivation_review"), 1);
  assert.equal(stageCallLimit(session, "author"), 1); assert.deepEqual(session, before);
  assert.deepEqual(session.maintenanceStageRecoveries[0], first);
  session.stages.derivation_execution.requests = 8; assert.equal(remainingStageRequests(session), 0);
  session.totalRequests = 99; assert.equal(remainingTaskRequests(session), 0);
  assert.equal(remainingTaskRequests(session, "final_report", "author"), 1);
  const mutations: Array<(s: ReturnType<typeof fixture>) => void> = [
    s => { s.maintenanceStageRecoveries.shift(); }, s => { s.maintenanceStageRecoveries.reverse(); },
    s => { s.maintenanceStageRecoveries.push(structuredClone(s.maintenanceStageRecoveries[1])); },
    s => { s.maintenanceStageRecoveries[1].callsAtAdmission.scientific_repair = 2; },
    s => { s.maintenanceStageRecoveries[1].callsAtAdmission.format_repair = 1; },
    s => { s.maintenanceStageRecoveries[1].stageId = "data_contract"; },
    s => { s.maintenanceStageRecoveries[1].policyId = "unknown-third-grant"; },
    s => { s.limits.scientificRepairs = 0; }, s => { s.limits.formatRepairs = 0; },
  ];
  for (const mutate of mutations) {
    const invalid = structuredClone(before); mutate(invalid);
    assert.throws(() => stageScientificRepairLimit(invalid)); assert.throws(() => stageCallLimit(invalid, "format_repair"));
  }
});

test("source-use maintenance adds two shared slots only for the target science/format kinds after both earlier grants", () => {
  const seed = fixture(), first = seed.maintenanceStageRecoveries[0];
  const session = { ...seed, maintenanceStageRecoveries: [first, { ...structuredClone(first),
    policyId: WORKFLOW_DEFINITION.referenceRepairMaintenancePolicy.version, callsAtAdmission: { scientific_repair: 3, format_repair: 2 } },
    { ...structuredClone(first), policyId: WORKFLOW_DEFINITION.sourceUseConditionalMaintenancePolicy.version,
      callsAtAdmission: { scientific_repair: 4, format_repair: 3 }, sharedStageRequestAllowance: { additional: 2, requestsAtAdmission: 8, ceilingBefore: 8 } }] };
  session.stages.derivation_execution.requests = 8;
  session.stages.derivation_execution.calls.scientific_repair = 4; session.stages.derivation_execution.calls.format_repair = 3;
  const before = structuredClone(session);
  assert.equal(stageScientificRepairLimit(session), 5); assert.equal(stageCallLimit(session, "format_repair"), 4);
  for (const kind of ["scientific_repair", "format_repair"] as const) {
    assert.equal(stageRequestLimit(session, session.stageId, kind), 10);
    assert.equal(remainingStageRequests(session, session.stageId, kind), 2);
  }
  for (const kind of ["author", "artifact_access", "transport_retry", "continuation"] as const) {
    assert.equal(stageRequestLimit(session, session.stageId, kind), 8);
    assert.equal(remainingStageRequests(session, session.stageId, kind), 0);
  }
  assert.equal(stageRequestLimit(session, "derivation_review", "scientific_repair"), 8);
  assert.equal(stageRequestLimit({ ...session, maintenanceStageRecoveries: undefined }, session.stageId, "scientific_repair"), 8);
  assert.deepEqual(session, before);
  session.stages.derivation_execution.requests = 10; assert.equal(remainingStageRequests(session, session.stageId, "format_repair"), 0);
  session.totalRequests = 99; assert.equal(remainingTaskRequests(session), 0); assert.equal(remainingTaskRequests(session, "final_report", "author"), 1);
  const mutations: Array<(s: typeof session) => void> = [
    s => { s.maintenanceStageRecoveries.splice(1, 1); }, s => { s.maintenanceStageRecoveries.reverse(); },
    s => { s.maintenanceStageRecoveries.push(structuredClone(s.maintenanceStageRecoveries[2])); },
    s => { s.maintenanceStageRecoveries[2].policyId = "unapproved-fourth-maintenance"; },
    s => { s.maintenanceStageRecoveries[2].sharedStageRequestAllowance!.additional = 3; },
    s => { s.maintenanceStageRecoveries[2].sharedStageRequestAllowance!.ceilingBefore = 10; },
    s => { s.maintenanceStageRecoveries[2].sharedStageRequestAllowance!.requestsAtAdmission = 7; },
    s => { delete s.maintenanceStageRecoveries[2].sharedStageRequestAllowance; },
    s => { s.maintenanceStageRecoveries[0].sharedStageRequestAllowance = { additional: 2, requestsAtAdmission: 8, ceilingBefore: 8 }; },
    s => { s.stages.derivation_execution.requests = 7; }, s => { s.limits.stageRequests = 7; },
    s => { s.limits.scientificRepairs = 0; }, s => { s.limits.formatRepairs = 0; },
  ];
  for (const mutate of mutations) {
    const invalid = structuredClone(before); mutate(invalid);
    assert.throws(() => stageScientificRepairLimit(invalid));
    assert.throws(() => remainingStageRequests(invalid, invalid.stageId, "scientific_repair"));
  }
});

test("scientific-routing fourth grant adds one science-only slot without lending it to format, tools or another stage", () => {
  const seed = fixture(), first = seed.maintenanceStageRecoveries[0];
  const session = { ...seed, maintenanceStageRecoveries: [first,
    { ...structuredClone(first), policyId: WORKFLOW_DEFINITION.referenceRepairMaintenancePolicy.version,
      callsAtAdmission: { scientific_repair: 3, format_repair: 2 } },
    { ...structuredClone(first), policyId: WORKFLOW_DEFINITION.sourceUseConditionalMaintenancePolicy.version,
      callsAtAdmission: { scientific_repair: 4, format_repair: 3 }, sharedStageRequestAllowance: { additional: 2, requestsAtAdmission: 8, ceilingBefore: 8 } },
    { ...structuredClone(first), policyId: WORKFLOW_DEFINITION.scientificRoutingMaintenancePolicy.version,
      additionalCalls: { scientific_repair: 1, format_repair: 0 }, callsAtAdmission: { scientific_repair: 5, format_repair: 4 },
      sharedStageRequestAllowance: { additional: 1, requestsAtAdmission: 10, ceilingBefore: 10 } }] };
  session.stages.derivation_execution.requests = 10;
  session.stages.derivation_execution.calls.scientific_repair = 5; session.stages.derivation_execution.calls.format_repair = 4;
  const before = structuredClone(session);
  assert.equal(stageScientificRepairLimit(session), 6); assert.equal(stageCallLimit(session, "format_repair"), 4);
  assert.equal(stageRequestLimit(session, session.stageId, "scientific_repair"), 11);
  assert.equal(remainingStageRequests(session, session.stageId, "scientific_repair"), 1);
  assert.equal(stageRequestLimit(session, session.stageId, "format_repair"), 10);
  for (const kind of ["format_repair", "author", "artifact_access", "transport_retry", "continuation"] as const) {
    assert.equal(remainingStageRequests(session, session.stageId, kind), 0);
    if (kind !== "format_repair") assert.equal(stageRequestLimit(session, session.stageId, kind), 8);
  }
  assert.equal(stageRequestLimit(session, "derivation_review", "scientific_repair"), 8);
  assert.equal(stageScientificRepairLimit(session, "derivation_review"), 1);
  assert.deepEqual(session, before); assert.deepEqual(session.maintenanceStageRecoveries.slice(0, 3), before.maintenanceStageRecoveries.slice(0, 3));
  session.totalRequests = 98; assert.equal(remainingStageRequests(session, session.stageId, "scientific_repair"), 1);
  session.stages.derivation_execution.requests++; session.stages.derivation_execution.calls.scientific_repair++; session.totalRequests++;
  assert.equal(remainingStageRequests(session, session.stageId, "scientific_repair"), 0);
  assert.equal(remainingTaskRequests(session), 0); assert.equal(remainingTaskRequests(session, "final_report", "author"), 1);
  const mutations: Array<(s: typeof session) => void> = [
    s => { s.maintenanceStageRecoveries.splice(2, 1); }, s => { s.maintenanceStageRecoveries.reverse(); },
    s => { s.maintenanceStageRecoveries.push(structuredClone(s.maintenanceStageRecoveries[3])); },
    s => { s.maintenanceStageRecoveries[3].additionalCalls.format_repair = 1; },
    s => { s.maintenanceStageRecoveries[3].sharedStageRequestAllowance!.additional = 2; },
    s => { s.maintenanceStageRecoveries[3].sharedStageRequestAllowance!.ceilingBefore = 8; },
    s => { s.maintenanceStageRecoveries[3].callsAtAdmission.scientific_repair = 4; },
    s => { s.maintenanceStageRecoveries[3].callsAtAdmission.format_repair = 3; },
    s => { s.maintenanceStageRecoveries[3].policyId = "unapproved-fifth-maintenance"; },
    s => { s.maintenanceStageRecoveries[0].additionalCalls.format_repair = 0; },
    s => { s.maintenanceStageRecoveries[2].sharedStageRequestAllowance!.additional = 1; },
    s => { s.stages.derivation_execution.requests = 9; }, s => { s.limits.scientificRepairs = 0; },
  ];
  for (const mutate of mutations) { const invalid = structuredClone(before); mutate(invalid);
    assert.throws(() => stageScientificRepairLimit(invalid));
    assert.throws(() => remainingStageRequests(invalid, invalid.stageId, "scientific_repair"));
  }
});
