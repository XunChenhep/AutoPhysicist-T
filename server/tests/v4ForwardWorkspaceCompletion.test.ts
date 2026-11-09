/** Offline scheduling/projection tests. No model, scientific program, disk store or server is started. */
import assert from "node:assert/strict";
import test from "node:test";
import { V4_DEFINITION_SHA256, V4_POLICY, V4_STAGE_IDS } from "../src/v4/contract.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { localFinalReportContent, prepareLimitedFinalReport, validateLimitedFinalReport } from "../src/v4/forwardCompletion.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { projectFinalDelivery } from "../src/v4/workspaceViews.js";
import type { V4AutomaticFailure, V4AutomaticPublicReceipt, V4AutomaticResult, V4AutomaticSnapshot } from "../src/v4/automaticDriver.js";
import { automaticDigest, automaticModelBinding } from "../src/v4/automaticTransport.js";
import type { V4WorkspaceProject } from "../src/v4/workspaceProjects.js";
import type { V4Artifact, V4Attempt, V4CallKind, V4ProviderRequest, V4Session, V4StageResult } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import { workspaceToolPolicyRecord, workspaceFullTextPolicyRecord } from "../src/v4/workspaceToolRequests.js";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";

const emptyCalls = () => ({ author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 });
function sessionFixture(policy = true): V4Session {
  return {
    schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation",
    id: "v4-11111111-1111-4111-8111-111111111111", revision: 0, definitionSha256: V4_DEFINITION_SHA256,
    workflowVersion: V4_POLICY.workflowVersion, artifactProtocolVersion: V4_POLICY.artifactProtocolVersion,
    budgetVersion: V4_POLICY.budgetVersion, stageProtocolId: "manual-research-v1",
    ...(policy ? { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING } } : {}),
    createdAt: 0, lastObservedAt: 0, deadlineAt: 1_000_000, status: "ready", stageId: "source_resolution_digest",
    stages: Object.fromEntries(V4_STAGE_IDS.map(id => [id, { status: "not_started", startedAt: null, requests: 0,
      calls: emptyCalls(), acceptedArtifactIds: [], reason: null }])),
    limits: { ...V4_POLICY.limits, taskRequests: 100, stageRequests: 8, retryBackoffMs: 0 }, totalRequests: 0,
    usage: { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null },
    artifacts: [{ id: "seed", stageId: "reference_intake", kind: "source_seed", author: "user_seed", sha256: "a".repeat(64), content: { synthetic: true } }],
    attempts: [], activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author",
    nextEligibleAt: 0, repairIssues: [], terminal: null,
  };
}
function finalArtifact(author: V4Artifact["author"], limited = true): V4Artifact {
  return { id: "final_report:final_report", stageId: "final_report", kind: "final_report", author, sha256: "b".repeat(64),
    content: { ...(limited ? { schemaVersion: "v4-limited-final-report-v1", scientificAcceptance: false,
      deliveryMode: author === "local_mechanical" ? "local_factual_fallback" : "api_authored_limited" } : {}),
    report: "Existing bounded report text from the offline fixture.", retainedClaimIds: ["C-not-inferred"], publicationReady: false } };
}
function finish(session: V4Session, artifact = finalArtifact("local_mechanical")): void {
  session.stageId = "final_report";
  session.artifacts.push(artifact);
  session.stages.final_report.status = "accepted";
  session.stages.final_report.acceptedArtifactIds.push(artifact.id);
  session.status = "terminal";
  session.terminal = { kind: "technical_stop", at: 1, stageId: "final_report", reason: "Recorded fixture failure.",
    decisionAttemptId: null, subject: { kind: "source_scope", artifactId: "seed" }, simulation: true,
    publicationReady: false, reportText: "Existing terminal control text." };
}

for (const author of ["local_mechanical", "externally_supplied"] as const) {
  test(`forward delivery: ${author} limited report stays separate from scientific acceptance and retained claims`, () => {
    const session = sessionFixture(), artifact = finalArtifact(author);
    finish(session, artifact);
    const before = structuredClone(session), delivery = projectFinalDelivery(session);
    assert.equal(delivery.scientificFinalReport, null);
    assert.equal(delivery.scientificFinalReportExecuted, false);
    assert.deepEqual(delivery.claims, []);
    const report = author === "local_mechanical" ? delivery.factualFinalReport : delivery.limitedFinalReport;
    assert.deepEqual(report?.content, artifact.content);
    assert.equal(author === "local_mechanical" ? delivery.limitedFinalReport : delivery.factualFinalReport, null);
    assert.match(delivery.reportText!, /Existing bounded report text/);
    assert.match(delivery.reportText!, /no .*scientific acceptance or journal approval/);
    assert.ok(delivery.execution.executedStageIds.includes("final_report"));
    assert.ok(!delivery.execution.notExecutedStageIds.includes("final_report"));
    report!.content.report = "Changed projection copy.";
    assert.deepEqual(session, before);
  });
}

test("forward delivery: an unaccepted fallback is not projected as a completed report", () => {
  const session = sessionFixture(); session.artifacts.push(finalArtifact("local_mechanical"));
  const delivery = projectFinalDelivery(session);
  assert.equal(delivery.factualFinalReport, null);
  assert.equal(delivery.limitedFinalReport, null);
  assert.equal(delivery.reportText, null);
  assert.equal(delivery.scientificFinalReportExecuted, false);
});

test("forward delivery: a normal authored scientific report retains its own recorded claims", () => {
  const session = sessionFixture(); finish(session, finalArtifact("externally_supplied", false));
  const delivery = projectFinalDelivery(session);
  assert.equal(delivery.scientificFinalReportExecuted, true);
  assert.equal(delivery.scientificFinalReport?.artifactId, "final_report:final_report");
  assert.deepEqual(delivery.claims.map(item => item.claimId), ["C-not-inferred"]);
  assert.equal(delivery.factualFinalReport, null); assert.equal(delivery.limitedFinalReport, null);
});

test("forward delivery: historical sessions keep the old projection shape and are never supplemented on read", () => {
  const session = sessionFixture(false); finish(session, finalArtifact("simulated_api", false));
  const original = JSON.stringify(session), delivery = projectFinalDelivery(session);
  assert.equal(Object.hasOwn(delivery, "factualFinalReport"), false);
  assert.equal(Object.hasOwn(delivery, "limitedFinalReport"), false);
  assert.equal(delivery.scientificFinalReportExecuted, true);
  assert.match(delivery.reportText!, /Read-only control projection/);
  projectFinalDelivery(session);
  assert.equal(JSON.stringify(session), original);
});

test("forward delivery: the real local report renderer carries factual markers into the existing projection", () => {
  const session = sessionFixture();
  session.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "program_execution", kind: "technical_stop",
    reason: "Offline fixture: execution was unavailable.", decisionAttemptId: null }] };
  const before = structuredClone(session), content = localFinalReportContent(session);
  assert.deepEqual(session, before, "Rendering an existing factual record is pure.");
  assert.equal(content.schemaVersion, "v4-limited-final-report-v1");
  assert.equal(content.deliveryMode, "local_factual_fallback");
  assert.equal(content.scientificAcceptance, false); assert.equal(content.publicationReady, false);
  assert.match(String(content.report), /Not formed; no contract or target was invented/);
  finish(session, { ...finalArtifact("local_mechanical"), content });
  const delivery = projectFinalDelivery(session);
  assert.deepEqual(delivery.factualFinalReport?.content, content);
  assert.equal(delivery.scientificFinalReport, null); assert.equal(delivery.limitedFinalReport, null);
  assert.deepEqual(delivery.claims, []);
  assert.ok(delivery.reportText?.includes(String(content.report)));
});

test("forward delivery: the real limited-report validator supplies API-authored markers without scientific acceptance", () => {
  const session = sessionFixture(); session.stageId = "final_report";
  session.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "program_execution", kind: "technical_stop",
    reason: "Offline fixture: execution was unavailable.", decisionAttemptId: null }] };
  const request: V4ProviderRequest = { stageProtocolId: "manual-research-v1", sessionId: session.id, attemptId: "offline-report",
    stageId: "final_report", kind: "author", modelId: "offline-test", inputFingerprint: "c".repeat(64),
    subject: { kind: "source_scope", artifactId: "seed" }, artifacts: session.artifacts,
    requiredArtifactKinds: ["final_report"], repairIssues: [], signal: new AbortController().signal,
    forwardRuntimePolicy: session.forwardRuntimePolicy, forwardCompletion: session.forwardCompletion,
    manualProvider: { modelId: "offline-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 } };
  request.preparedInput = prepareLimitedFinalReport(request, { id: "manual-research-v1", definitionSha256: "d".repeat(64) } as V4StageProtocol);
  const response = structuredClone(request.preparedInput.responseTemplate) as unknown as V4StageResult;
  response.decision.summary = "Offline factual report only; no scientific work or independent review was performed.";
  response.artifacts[0].content.sections = {
    originalRequest: "A synthetic source registration is the sole task record.", actualTarget: "No research contract was formed.",
    completedWork: "Only this offline fixture's source identity is available.", unexecutedWork: "No scientific program was executed.",
    evidenceAssessment: "There is no independently verified scientific result.", failuresAndUncertainty: "Execution was unavailable in the fixture.",
    nextSteps: "Inspect the existing failure record; no new research is authorized by this report.",
  };
  const validated = validateLimitedFinalReport(JSON.stringify(response), request), content = validated.artifacts[0].content;
  assert.equal(validated.disposition, "finish_limited_report");
  assert.equal(content.deliveryMode, "api_authored_limited");
  assert.equal(content.scientificAcceptance, false); assert.equal(content.publicationReady, false);
  assert.equal(validated.decision.reviewStatus, "unreviewed");
  finish(session, { ...finalArtifact("externally_supplied"), content });
  const delivery = projectFinalDelivery(session);
  assert.deepEqual(delivery.limitedFinalReport?.content, content);
  assert.equal(delivery.scientificFinalReport, null); assert.equal(delivery.factualFinalReport, null);
  assert.deepEqual(delivery.claims, []);
  assert.ok(delivery.reportText?.includes(String(content.report)));
});

type Scenario = "failure" | "unknown" | "long" | "resume" | "degraded_program" | "execution_unavailable";
function schedulerFixture(scenario: Scenario, options: { policy?: boolean; auto?: boolean; cancelOnDispatch?: boolean;
  pausedAttempt?: "waiting_manual" | "response_recorded"; cancelOnResume?: boolean; pauseOnDegradedRouting?: boolean } = {}) {
  const session = sessionFixture(options.policy ?? true);
  const job = { cancelled: false, auto: options.auto ?? true, abort: new AbortController() };
  const project: V4WorkspaceProject = { schemaVersion: "v4-workspace-project-v1", id: session.id, revision: 0,
    createdAt: 0, updatedAt: 0, title: "Offline scheduler fixture", authors: [], archived: false, sourceFiles: [], messages: [],
    sourceInput: null, acquisitionReceipt: null, selectedModelId: "offline-test", externalDataAcquisitionEnabled: false,
    workspacePath: "unused-offline-path", error: null };
  let commands = 0, dispatches = 0, failures = 0;
  let executionAccesses = 0;
  const events: string[] = [];
  const copy = () => structuredClone(session);
  const model = automaticModelBinding({ id: "offline-test", label: "Offline scheduler fixture", provider: "openai-compatible",
    model: "synthetic-offline-model", baseUrl: "https://provider.invalid/v1" });
  let binding: V4AutomaticSnapshot["binding"] = null;
  const receipts: V4AutomaticPublicReceipt[] = [];
  const snapshot = (): V4AutomaticSnapshot => ({
    schemaVersion: "v4-automatic-transport-v1", sessionId: session.id, revision: receipts.length + Number(binding !== null),
    sha256: binding || receipts.length ? "f".repeat(64) : null, binding: structuredClone(binding), receipts: structuredClone(receipts),
    bindingHistory: binding ? [structuredClone(binding)] : [], automaticProvider: true, dispatchCount: receipts.length,
    usage: { status: "unknown", inputTokens: null, outputTokens: null, cost: null, measuredAttempts: 0, unknownAttempts: receipts.length },
    notice: "Offline scheduler fixture only; synthetic receipt identities, no actual network transport or cryptographic journal.",
  });
  const recordReceipt = (attempt: V4Attempt, status: V4AutomaticPublicReceipt["status"]): V4AutomaticSnapshot => {
    const unknown = status === "outcome_unknown", failed = status === "failed" || unknown;
    receipts.push({ attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint, promptSha256: "e".repeat(64),
      preparedInputSha256: "e".repeat(64), model, ownerId: "offline-owner", startedAt: 0, deadlineAt: 1_000_000,
      effectiveDeadlineAt: 1_000_000, status, responseSha256: status === "admitted" ? "e".repeat(64) : null,
      wire: { httpStatus: unknown ? null : failed ? 400 : 200, complete: !unknown, failure: unknown ? "network_error" : null,
        providerRequestId: null, utf8Bytes: 0, sha256: "e".repeat(64) },
      usage: { status: "unknown", inputTokens: null, outputTokens: null, cost: null }, finishReason: failed ? null : "stop",
      completedAt: 1, error: failed ? "Recorded offline transport failure." : null, retryable: unknown, receiptSha256: "d".repeat(64) });
    return snapshot();
  };
  const kinds: V4CallKind[] = ["author", "scientific_repair", "format_repair", "transport_retry", "transport_retry", "artifact_access", "continuation"];
  if (scenario === "degraded_program" || scenario === "execution_unavailable") {
    session.stageId = "program_execution";
    if (scenario === "degraded_program") {
      session.stages.program_data_preparation.status = "failed";
      session.stages.program_data_preparation.reason = "The fixture's program package was never produced.";
      session.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "program_data_preparation", kind: "technical_stop",
        reason: session.stages.program_data_preparation.reason, decisionAttemptId: null }] };
    } else {
      const pkg: V4Artifact = { id: "program_data_preparation:program_data_preparation", stageId: "program_data_preparation",
        kind: "program_data_preparation", author: "externally_supplied", sha256: "e".repeat(64), content: { synthetic: "Nonexecuting package identity only." } };
      session.artifacts.push(pkg);
      session.stages.program_data_preparation.status = "accepted";
      session.stages.program_data_preparation.acceptedArtifactIds.push(pkg.id);
    }
  }
  if (options.pausedAttempt) {
    if (options.pausedAttempt === "response_recorded") session.stageId = "final_report";
    session.status = "paused"; session.forwardOperatorPaused = true; session.totalRequests = 1;
    session.activeAttemptId = "already-reserved-attempt";
    session.stages[session.stageId].requests = 1; session.stages[session.stageId].calls.author = 1;
    session.attempts.push({ id: session.activeAttemptId, commandKey: "original-command", stageId: session.stageId,
      kind: "author", modelId: "offline-test", ownerId: "offline-owner", ownerPid: 1, status: options.pausedAttempt,
      inputFingerprint: "c".repeat(64), subject: { kind: "source_scope", artifactId: "seed" }, startedAt: 0, deadlineAt: 1_000_000,
      response: options.pausedAttempt === "response_recorded" ? "  Exact previously recorded report response.\n" : null,
      responseSha256: options.pausedAttempt === "response_recorded" ? "d".repeat(64) : null, error: null });
  }
  const controller = {
    read: async () => copy(),
    // Existing transport and fixed acquisition permissions are operational
    // metadata only. Validate the exact native policy shape; never admit an
    // arbitrary record or dispatch retrieval in this scheduling-only fixture.
    appendEvidence: async (_id: string, input: { requestId: string; content: Record<string, unknown> }, engineObserved: boolean) => {
      assert.equal(engineObserved, true);
      const policy = [workspaceToolPolicyRecord(true), workspaceFullTextPolicyRecord(true, true), contributionEvidencePolicyRecord(true, true)]
        .find(record => record.schemaVersion === input.content.schemaVersion);
      if (policy) {
        assert.match(input.requestId, /^tool-policy:/);
        assert.deepEqual(input.content, policy);
        assert.equal(session.activeAttemptId, null); assert.equal(session.terminal, null);
      } else assert.equal(input.content.schemaVersion, "v4-workspace-transport-binding-v1");
      const content = { admission: "engine_observed", record: structuredClone(input.content) };
      session.artifacts.push({ id: `external:${automaticDigest(input.requestId)}`, stageId: session.stageId,
        kind: "external_evidence", author: "local_mechanical", content, sha256: automaticDigest(content) });
      session.revision++;
      return copy();
    },
    advanceDegradedCheckpoint: async () => {
      events.push("degraded-routing");
      if (options.pauseOnDegradedRouting) { session.forwardOperatorPaused = true; session.status = "paused"; }
      if (!session.forwardCompletion || session.terminal || session.forwardOperatorPaused || session.activeAttemptId || session.pendingWorkspaceTool) return copy();
      if (scenario === "degraded_program" && session.stageId === "program_execution") {
        assert.ok(!session.artifacts.some(artifact => artifact.kind === "program_data_preparation"));
        // This fixture has no downstream prerequisites. Record their absence;
        // a separate continue must still create the final factual artifact.
        for (const stageId of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf(session.stageId), -1)) {
          session.stages[stageId].status = "not_executed";
          session.stages[stageId].reason = "The fixture has no required upstream execution evidence.";
        }
        session.stageId = "final_report"; session.revision++;
      }
      return copy();
    },
    recordOperationFailure: async (_id: string, input: { expectedRevision: number; stageId: string; reason: string }) => {
      assert.equal(input.expectedRevision, session.revision); assert.equal(input.stageId, session.stageId);
      assert.equal(session.activeAttemptId, null); assert.notEqual(session.forwardOperatorPaused, true);
      events.push("operation-failure");
      session.stages[session.stageId].status = "failed"; session.stages[session.stageId].reason = input.reason;
      session.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: input.stageId, kind: "technical_stop",
        reason: input.reason, decisionAttemptId: null }] };
      // Every later scientific input is absent in this fixture. The mock routes
      // forward mechanically and never supplies an invented API response.
      session.stageId = "final_report"; session.status = "ready"; session.revision++;
      return copy();
    },
    command: async () => {
      commands++;
      events.push("continue");
      if (session.forwardOperatorPaused) {
        if (options.cancelOnResume) { job.cancelled = true; return copy(); }
        session.forwardOperatorPaused = false; session.status = "ready"; session.revision++;
        const original = session.attempts.find(attempt => attempt.id === session.activeAttemptId)!;
        if (original.status === "response_recorded") {
          original.status = "accepted"; session.activeAttemptId = null;
          finish(session, finalArtifact("externally_supplied"));
        }
        return copy();
      }
      session.revision++;
      if (session.stageId === "final_report") { finish(session); return copy(); }
      if (scenario === "long" && session.totalRequests === 99) { session.stageId = "final_report"; return copy(); }
      const stage = session.stages[session.stageId];
      if (scenario === "long" && stage.requests === 7) {
        stage.status = "accepted";
        session.stageId = V4_STAGE_IDS[V4_STAGE_IDS.indexOf(session.stageId) + 1];
        return copy();
      }
      const kind = kinds[stage.requests % kinds.length];
      const attempt: V4Attempt = { id: `attempt-${session.totalRequests + 1}`, commandKey: `command-${commands}`,
        stageId: session.stageId, kind, modelId: "offline-test", ownerId: "offline-owner", ownerPid: 1,
        status: "waiting_manual", inputFingerprint: "c".repeat(64), subject: { kind: "source_scope", artifactId: "seed" },
        startedAt: 0, deadlineAt: 1_000_000, response: null, responseSha256: null, error: null };
      session.attempts.push(attempt); session.activeAttemptId = attempt.id;
      session.totalRequests++; stage.requests++; stage.calls[kind]++; stage.status = "active";
      return copy();
    },
    failManualDispatch: async (_id: string, failure: V4AutomaticFailure) => {
      failures++;
      session.attempts.find(attempt => attempt.id === failure.attemptId)!.status = scenario === "unknown" ? "outcome_unknown" : "rejected";
      session.activeAttemptId = null; session.status = "ready"; session.stageId = "final_report"; session.revision++;
      session.forwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "source_resolution_digest",
        kind: "technical_stop", reason: failure.error, decisionAttemptId: null }] };
      return copy();
    },
  };
  const driver = {
    configure: async () => {
      events.push("configure");
      if (options.pausedAttempt) assert.equal(session.forwardOperatorPaused, false, "Explicit resume must precede transport enablement.");
      binding = { model, enabled: true, boundSessionRevision: session.revision, boundAt: 0 };
      return snapshot();
    },
    read: async () => snapshot(),
    cancel: async () => { if (binding) binding.enabled = false; return snapshot(); },
    dispatch: async (): Promise<V4AutomaticResult> => {
      dispatches++;
      events.push("dispatch");
      if (options.cancelOnDispatch) job.cancelled = true;
      const attempt = session.attempts.find(item => item.id === session.activeAttemptId)!;
      if (scenario === "resume") {
        assert.equal(attempt.id, "already-reserved-attempt", "Recover the original reservation, never a replacement.");
        return { kind: "recorded", session: copy(), snapshot: recordReceipt(attempt, "response_recorded") };
      }
      if (scenario === "long") {
        attempt.status = "accepted"; session.activeAttemptId = null; session.status = "ready";
        return { kind: "admitted", session: copy(), snapshot: recordReceipt(attempt, "admitted") };
      }
      return { kind: scenario === "unknown" ? "outcome_unknown" : "failed", session: copy(),
        snapshot: recordReceipt(attempt, scenario === "unknown" ? "outcome_unknown" : "failed"),
        failure: { attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint, error: "Recorded offline transport failure.",
          retryable: scenario === "unknown", receiptSha256: "d".repeat(64) } };
    },
  };
  const unexpectedExecutionAccess = async () => { executionAccesses++; throw new Error("Missing-prerequisite work must route before touching the execution bridge."); };
  const runtime = new V4OriginalWorkspaceRuntime({ controller, driver, projects: { read: async () => structuredClone(project) },
    ...(scenario === "degraded_program" ? { execution: { read: unexpectedExecutionAccess, runForTask: unexpectedExecutionAccess,
      admit: unexpectedExecutionAccess, recover: unexpectedExecutionAccess } } : {}),
    metadata: { read: async () => ({ items: [] }) } } as unknown as ConstructorParameters<typeof V4OriginalWorkspaceRuntime>[0]);
  // Exercise the real scheduling loop with injected controller/transport boundaries.
  // Draft acquisition and the HTTP/UI entrypoint have their own integration tests.
  const scheduler = runtime as unknown as { run(id: string, initial: V4WorkspaceProject, content: string,
    job: { cancelled: boolean; auto: boolean; abort: AbortController }): Promise<void> };
  return { session, events, run: () => scheduler.run(session.id, project, "", job),
    read: () => runtime.read(session.id), settle: () => runtime.settle(session.id), cancel: () => { job.cancelled = true; },
    executionAccesses: () => executionAccesses, counts: () => ({ commands, dispatches, failures }) };
}

test("forward scheduler: a definite dispatch failure continues to the actual local Final Report", async () => {
  const fixture = schedulerFixture("failure"); await fixture.run();
  assert.equal(fixture.session.terminal?.stageId, "final_report");
  assert.equal(fixture.session.artifacts.at(-1)?.content.deliveryMode, "local_factual_fallback");
  assert.deepEqual(fixture.counts(), { commands: 2, dispatches: 1, failures: 1 });
});

test("forward scheduler: local transitions do not spend the request-count allowance or strand final delivery after 100 scheduling turns", async () => {
  const fixture = schedulerFixture("long"); await fixture.run();
  assert.equal(fixture.session.terminal?.stageId, "final_report");
  assert.equal(fixture.session.totalRequests, 99);
  assert.equal(fixture.counts().dispatches, 99);
  assert.ok(fixture.counts().commands > 100);
});

for (const options of [{ policy: false }, { auto: false }] as const) {
  test(`forward scheduler: ${"policy" in options ? "historical" : "one-step"} failure keeps the existing stop boundary`, async () => {
    const fixture = schedulerFixture("failure", options); await fixture.run();
    assert.equal(fixture.session.terminal, null);
    assert.deepEqual(fixture.counts(), { commands: 1, dispatches: 1, failures: 1 });
  });
}

test("forward scheduler: an unknown outcome remains stopped even if the failure suggests retry", async () => {
  const fixture = schedulerFixture("unknown"); await fixture.run();
  assert.equal(fixture.session.terminal, null);
  assert.equal(fixture.session.attempts[0].status, "outcome_unknown");
  assert.deepEqual(fixture.counts(), { commands: 1, dispatches: 1, failures: 1 });
});

test("forward scheduler: cancellation during dispatch prevents failure routing and extra work", async () => {
  const fixture = schedulerFixture("failure", { cancelOnDispatch: true }); await fixture.run();
  assert.equal(fixture.session.terminal, null);
  assert.equal(fixture.session.stageId, "source_resolution_digest");
  assert.deepEqual(fixture.counts(), { commands: 1, dispatches: 1, failures: 0 });
});

test("forward scheduler: explicit turn clears the pause before recovering the same waiting attempt", async () => {
  const fixture = schedulerFixture("resume", { auto: false, pausedAttempt: "waiting_manual" });
  await fixture.run();
  assert.deepEqual(fixture.events, ["continue", "configure", "dispatch"]);
  assert.equal(fixture.session.forwardOperatorPaused, false);
  assert.equal(fixture.session.totalRequests, 1); assert.equal(fixture.session.attempts.length, 1);
  assert.equal(fixture.session.activeAttemptId, "already-reserved-attempt");
  assert.deepEqual(fixture.counts(), { commands: 1, dispatches: 1, failures: 0 });
});

test("forward scheduler: explicit resume can accept a saved final response without another reservation or dispatch", async () => {
  const fixture = schedulerFixture("resume", { auto: false, pausedAttempt: "response_recorded" });
  const raw = fixture.session.attempts[0].response;
  await fixture.run();
  assert.equal(fixture.session.terminal?.stageId, "final_report");
  assert.equal(fixture.session.attempts[0].response, raw);
  assert.equal(fixture.session.totalRequests, 1); assert.equal(fixture.session.attempts.length, 1);
  assert.deepEqual(fixture.events, ["continue"]);
  assert.deepEqual(fixture.counts(), { commands: 1, dispatches: 0, failures: 0 });
});

test("forward scheduler: passive reads and settle never clear a paused recorded final response", async () => {
  const fixture = schedulerFixture("resume", { pausedAttempt: "response_recorded" });
  const original = structuredClone(fixture.session);
  await fixture.read(); await fixture.settle(); await fixture.read();
  assert.deepEqual(fixture.session, original);
  assert.deepEqual(fixture.events, []);
  assert.deepEqual(fixture.counts(), { commands: 0, dispatches: 0, failures: 0 });
});

test("forward scheduler: cancellation before resume leaves the recorded final response paused", async () => {
  const fixture = schedulerFixture("resume", { pausedAttempt: "response_recorded" });
  const original = structuredClone(fixture.session);
  fixture.cancel(); await fixture.run();
  assert.deepEqual(fixture.session, original);
  assert.deepEqual(fixture.events, []);
});

test("forward scheduler: a newer pause during controller resume prevents transport enablement and late final scheduling", async () => {
  const fixture = schedulerFixture("resume", { pausedAttempt: "response_recorded", cancelOnResume: true });
  await fixture.run();
  assert.equal(fixture.session.forwardOperatorPaused, true); assert.equal(fixture.session.status, "paused");
  assert.equal(fixture.session.terminal, null); assert.equal(fixture.session.attempts[0].status, "response_recorded");
  assert.deepEqual(fixture.events, ["continue"]);
  assert.deepEqual(fixture.counts(), { commands: 1, dispatches: 0, failures: 0 });
});

test("forward scheduler: degraded Program Execution routes missing prerequisites before any execution access", async () => {
  const fixture = schedulerFixture("degraded_program"); await fixture.run();
  assert.deepEqual(fixture.events, ["configure", "degraded-routing", "continue"]);
  assert.equal(fixture.executionAccesses(), 0);
  assert.equal(fixture.session.stages.program_execution.status, "not_executed");
  assert.match(fixture.session.stages.program_execution.reason!, /no required upstream execution evidence/);
  assert.equal(fixture.session.terminal?.stageId, "final_report");
  assert.equal(fixture.session.totalRequests, 0); assert.deepEqual(fixture.session.attempts, []);
  assert.deepEqual(fixture.counts(), { commands: 1, dispatches: 0, failures: 0 });
});

test("forward scheduler: missing execution capability records a technical fact without fabricating an API attempt", async () => {
  const fixture = schedulerFixture("execution_unavailable"), pkg = structuredClone(fixture.session.artifacts.at(-1));
  await fixture.run();
  assert.deepEqual(fixture.events, ["configure", "operation-failure", "continue"]);
  assert.equal(fixture.session.stages.program_execution.status, "failed");
  assert.equal(fixture.session.forwardCompletion?.outcome, "technical_stop");
  assert.equal(fixture.session.forwardCompletion?.issues[0].decisionAttemptId, null);
  assert.match(fixture.session.forwardCompletion!.issues[0].reason, /Local execution is not available/);
  assert.deepEqual(fixture.session.artifacts.find(artifact => artifact.kind === "program_data_preparation"), pkg);
  assert.equal(fixture.session.terminal?.stageId, "final_report");
  assert.equal(fixture.session.totalRequests, 0); assert.deepEqual(fixture.session.attempts, []);
});

test("forward scheduler: a pause at degraded routing prevents execution access and final-report scheduling", async () => {
  const fixture = schedulerFixture("degraded_program", { pauseOnDegradedRouting: true }); await fixture.run();
  assert.deepEqual(fixture.events, ["configure", "degraded-routing"]);
  assert.equal(fixture.executionAccesses(), 0); assert.equal(fixture.session.terminal, null);
  assert.equal(fixture.session.forwardOperatorPaused, true); assert.equal(fixture.session.status, "paused");
  assert.equal(fixture.session.stageId, "program_execution");
  assert.deepEqual(fixture.counts(), { commands: 0, dispatches: 0, failures: 0 });
});
