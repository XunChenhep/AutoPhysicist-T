import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateResearchClaimEvidenceContractArtifactJson } from "../src/services/orchestrator.js";
import { buildSourceBundleFromSingleText } from "../src/utils/sourceBundle.js";
import {
  compareWorkflowProgressForPersistence,
  mergeMonotonicWorkflowCounters,
  mergeProtectedWorkflowForPersistence,
  normalizeWorkflow,
  resolveExplicitWorkflowArtifactPath,
  resolveAutoResearchEnabledForPersistence,
} from "../src/services/storage.js";
import type {
  ResearchSession,
  ResearchValidationGateDecision,
  ResearchWorkflowGenerationRunState,
  ResearchWorkflowState,
} from "../src/types.js";

function session(
  enabled: boolean,
  updatedAt: string,
  intents: Array<{ enabled: boolean; createdAt: string }> = [],
): ResearchSession {
  return {
    autoResearchEnabled: enabled,
    updatedAt,
    activity: intents.map((intent, index) => ({
      id: `intent-${index}`,
      kind: "session",
      status: "info",
      createdAt: intent.createdAt,
      summary: intent.enabled
        ? "Auto research enabled. The chairperson will keep driving the workflow autonomously."
        : "Auto research disabled. The chairperson will pause at major checkpoints for user input.",
    })),
  } as ResearchSession;
}

test("a current writer can intentionally pause Auto Research", () => {
  const timestamp = "2026-07-17T10:00:00.000Z";
  assert.equal(
    resolveAutoResearchEnabledForPersistence(
      session(true, timestamp, [{ enabled: true, createdAt: timestamp }]),
      session(false, timestamp, [{ enabled: true, createdAt: timestamp }]),
      timestamp,
    ),
    false,
  );
});

test("a stale background writer cannot undo a newer user pause", () => {
  assert.equal(
    resolveAutoResearchEnabledForPersistence(
      session(false, "2026-07-17T10:01:00.000Z", [
        { enabled: false, createdAt: "2026-07-17T10:01:00.000Z" },
      ]),
      session(true, "2026-07-17T10:00:00.000Z", [
        { enabled: true, createdAt: "2026-07-17T10:00:00.000Z" },
      ]),
      "2026-07-17T10:00:00.000Z",
    ),
    false,
  );
});

test("a stale background writer cannot undo a newer user resume", () => {
  assert.equal(
    resolveAutoResearchEnabledForPersistence(
      session(true, "2026-07-17T10:01:00.000Z", [
        { enabled: true, createdAt: "2026-07-17T10:01:00.000Z" },
      ]),
      session(false, "2026-07-17T10:00:00.000Z", [
        { enabled: false, createdAt: "2026-07-17T10:00:00.000Z" },
      ]),
      "2026-07-17T10:00:00.000Z",
    ),
    true,
  );
});

test("a newer explicit incoming intent wins a concurrent persistence race", () => {
  assert.equal(
    resolveAutoResearchEnabledForPersistence(
      session(true, "2026-07-17T10:01:00.000Z", [
        { enabled: true, createdAt: "2026-07-17T10:01:00.000Z" },
      ]),
      session(false, "2026-07-17T10:00:00.000Z", [
        { enabled: false, createdAt: "2026-07-17T10:02:00.000Z" },
      ]),
      "2026-07-17T10:00:00.000Z",
    ),
    false,
  );
});

function workflow(overrides: Partial<ResearchWorkflowState>): ResearchWorkflowState {
  return {
    stage: "program_feedback_choice",
    ideas: [],
    plans: [],
    derivations: [],
    dataArtifacts: [],
    programPlans: [],
    programs: [],
    papers: [],
    literatureReferences: [],
    literatureCitationPlan: [],
    literatureSurveyRound: 0,
    ...overrides,
  } as ResearchWorkflowState;
}

function validationGateDecision(
  overrides: Partial<ResearchValidationGateDecision> = {},
): ResearchValidationGateDecision {
  return {
    gateId: "novelty_context_check",
    gateLabel: "Novelty Context Check",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "The target still has one unresolved novelty boundary.",
    issues: ["The nearest-neighbor distinction remains provisional."],
    artifactPaths: ["novelty-context-check.json"],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-29T10:00:00.000Z",
    ...overrides,
  };
}

test("a completed program execution outranks a stale interrupted run", () => {
  const interrupted = workflow({
    programRun: {
      status: "failed",
      updatedAt: "2026-07-22T19:18:06.879Z",
    } as ResearchWorkflowState["programRun"],
    programCheck: {
      status: "failed",
      checkedAt: "2026-07-22T19:18:06.879Z",
    } as ResearchWorkflowState["programCheck"],
  });
  const completed = workflow({
    programRun: {
      status: "completed",
      updatedAt: "2026-07-22T19:38:28.000Z",
    } as ResearchWorkflowState["programRun"],
    programCheck: {
      status: "execution_complete",
      checkedAt: "2026-07-22T19:38:28.000Z",
    } as ResearchWorkflowState["programCheck"],
  });

  assert.ok(compareWorkflowProgressForPersistence(completed, interrupted) > 0);
  assert.ok(compareWorkflowProgressForPersistence(interrupted, completed) < 0);
});

test("artifact recovery requires an explicit current-workflow pointer", () => {
  const workspacePath = path.resolve(os.tmpdir(), "autophysicist-artifact-recovery-fixture");

  assert.equal(resolveExplicitWorkflowArtifactPath(workspacePath, undefined), undefined);
  assert.equal(resolveExplicitWorkflowArtifactPath(workspacePath, "   "), undefined);
  assert.equal(
    resolveExplicitWorkflowArtifactPath(
      workspacePath,
      "autophysicist-output/session/artifact.json",
    ),
    path.join(workspacePath, "autophysicist-output", "session", "artifact.json"),
  );
});

test("an API-authored Data Intake resume boundary cannot resurrect stale downstream artifacts", () => {
  const latest = workflow({
    stage: "paper_feedback_choice",
    programDataPreparationJsonPath: "old/program-data-preparation.json",
    programDataPreparationPath: "old/program-data-preparation.pdf",
    topProgramId: "old-program",
    programs: [{ id: "old-program" } as ResearchWorkflowState["programs"][number]],
    finalReportJsonPath: "old/final-report.json",
  });
  const incoming = workflow({
    stage: "data_intake_validation",
    derivations: [{ id: "accepted-derivation" } as ResearchWorkflowState["derivations"][number]],
    programPlans: [{ id: "accepted-program-plan" } as ResearchWorkflowState["programPlans"][number]],
    dataIntakeValidation: {
      authorityChangeImpact: "transport_only",
      recommendedResumeStage: "program_data_preparation",
    } as ResearchWorkflowState["dataIntakeValidation"],
    generationRun: {
      kind: "data_intake_validation",
      status: "completed",
    } as ResearchWorkflowState["generationRun"],
  });

  const merged = mergeProtectedWorkflowForPersistence(latest, incoming);
  assert.equal(merged.stage, "data_intake_validation");
  assert.equal(merged.programDataPreparationJsonPath, undefined);
  assert.equal(merged.programDataPreparationPath, undefined);
  assert.equal(merged.topProgramId, undefined);
  assert.equal(merged.programs.length, 0);
  assert.equal(merged.finalReportJsonPath, undefined);
  assert.equal(merged.derivations[0]?.id, "accepted-derivation");
  assert.equal(merged.programPlans[0]?.id, "accepted-program-plan");
});

test("completed Program Data Preparation wins over a stale Data Intake progress snapshot", () => {
  const latest = workflow({
    stage: "data_intake_validation",
    dataIntakeValidation: {
      authorityChangeImpact: "transport_only",
      recommendedResumeStage: "program_data_preparation",
    } as ResearchWorkflowState["dataIntakeValidation"],
    generationRun: {
      kind: "data_intake_validation",
      status: "completed",
    } as ResearchWorkflowState["generationRun"],
  });
  const incoming = workflow({
    stage: "program_data_preparation",
    programDataPreparationJsonPath: "current/program-data-preparation.json",
    programDataPreparationPath: "current/program-data-preparation.pdf",
    programDataBindingManifestPath: "current/data-binding-manifest.json",
    generationRun: undefined,
    programs: [],
    topProgramId: undefined,
  });

  const merged = mergeProtectedWorkflowForPersistence(latest, incoming);
  assert.equal(merged.stage, "program_data_preparation");
  assert.equal(merged.programDataPreparationJsonPath, "current/program-data-preparation.json");
  assert.equal(merged.programDataBindingManifestPath, "current/data-binding-manifest.json");
  assert.equal(merged.generationRun, undefined);
});

test("the spent re-acquisition fuse survives normalizeWorkflow load", () => {
  assert.equal(
    normalizeWorkflow(workflow({ dataIntakeReacquisitionRounds: 1 })).dataIntakeReacquisitionRounds,
    1,
  );
  assert.equal(normalizeWorkflow(workflow({})).dataIntakeReacquisitionRounds, 0);
  assert.equal(
    normalizeWorkflow(
      workflow({ dataIntakeReacquisitionRounds: -3 as unknown as number }),
    ).dataIntakeReacquisitionRounds,
    0,
  );
});

test("the pinned source prompt policy survives normalizeWorkflow and legacy sessions resolve to v1", () => {
  // Round trip: a v2 session keeps its pin across the field-by-field rebuild.
  assert.equal(
    normalizeWorkflow(workflow({ sourcePromptPolicyVersion: "v2" })).sourcePromptPolicyVersion,
    "v2",
  );
  assert.equal(
    normalizeWorkflow(workflow({ sourcePromptPolicyVersion: "v1" })).sourcePromptPolicyVersion,
    "v1",
  );
  // Legacy session (field absent): stays absent and resolves to v1 bundle behavior.
  const legacy = normalizeWorkflow(workflow({}));
  assert.equal(legacy.sourcePromptPolicyVersion, undefined);
  assert.equal(
    buildSourceBundleFromSingleText("@article{a,}", "refs.bib", {
      promptPolicyVersion: legacy.sourcePromptPolicyVersion,
    }).files[0]?.promptRole,
    "source_text",
  );
  // Unknown values are dropped, never promoted.
  assert.equal(
    normalizeWorkflow(workflow({ sourcePromptPolicyVersion: "v9" as unknown as "v1" })).sourcePromptPolicyVersion,
    undefined,
  );
  // A brand-new workflow (createEmptyWorkflow through normalizeWorkflow) pins v2.
  assert.equal(normalizeWorkflow(undefined).sourcePromptPolicyVersion, "v2");
});

test("a stale background writer cannot rewind the spent re-acquisition fuse", () => {
  // The persisted spent budget survives an incoming stale snapshot in both merge directions.
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ dataIntakeReacquisitionRounds: 1 }),
      workflow({ dataIntakeReacquisitionRounds: 0 }),
    ).dataIntakeReacquisitionRounds,
    1,
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ dataIntakeReacquisitionRounds: 0 }),
      workflow({ dataIntakeReacquisitionRounds: 1 }),
    ).dataIntakeReacquisitionRounds,
    1,
  );
  // The protected-workflow merge keeps the persisted counter as well.
  assert.equal(
    mergeProtectedWorkflowForPersistence(
      workflow({ dataIntakeReacquisitionRounds: 1 }),
      workflow({ dataIntakeReacquisitionRounds: 0 }),
    ).dataIntakeReacquisitionRounds,
    1,
  );
});

test("a new validation target cannot revive the superseded target's repair state", () => {
  const activePacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "old-target-repair",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Old target repair",
    issues: [],
    verdictArtifacts: [],
    packetSha256: "old-target-packet",
    status: "active",
    createdAt: "2026-08-21T00:00:00.000Z",
    updatedAt: "2026-08-21T00:00:00.000Z",
  } as ResearchWorkflowState["activeRepairPacket"];
  const merged = mergeMonotonicWorkflowCounters(
    workflow({
      validationGateTargetSignature: "old-target",
      activeResearchTargetSignature: "researchTargetSignature_v1:old-target",
      validationGateRepairRounds: { novelty_context_check: 1 },
      continuedValidationGateIds: ["novelty_context_check"],
      activeRepairPacket: activePacket,
      activeRepairPacketPath: "old-repair-packet.json",
      dataIntakeReacquisitionRounds: 1,
      targetNoveltyClosureRetries: 1,
      claimEvidenceContractAttempts: 2,
      researchTargetExternalOffRegenerationCount: 1,
      planRevisionCount: 2,
      derivationRevisionCount: 2,
      dataRevisionCount: 2,
      programRevisionCount: 2,
      paperRevisionCount: 2,
      paperCheckAttemptCount: 2,
      computationReviewRepairRounds: 1,
      claimReconciliationRepairRounds: 1,
      journalFitRouteExecutionRounds: 1,
      stageRerunFailures: { topic: 1, idea_check: 2, claim_evidence_contract: 2 },
    }),
    workflow({
      validationGateTargetSignature: "target-pending-new",
      activeResearchTargetSignature: "researchTargetSignature_v1:new-target",
      validationGateRepairRounds: {},
      continuedValidationGateIds: [],
      activeRepairPacket: undefined,
      activeRepairPacketPath: undefined,
      dataIntakeReacquisitionRounds: 0,
      targetNoveltyClosureRetries: 0,
      claimEvidenceContractAttempts: 0,
      researchTargetExternalOffRegenerationCount: 0,
      planRevisionCount: 0,
      derivationRevisionCount: 0,
      dataRevisionCount: 0,
      programRevisionCount: 0,
      paperRevisionCount: 0,
      paperCheckAttemptCount: 0,
      computationReviewRepairRounds: 0,
      claimReconciliationRepairRounds: 0,
      journalFitRouteExecutionRounds: 0,
      stageRerunFailures: { topic: 1 },
    }),
  );

  assert.deepEqual(merged.validationGateRepairRounds, {});
  assert.deepEqual(merged.continuedValidationGateIds, []);
  assert.equal(merged.activeRepairPacket, undefined);
  assert.equal(merged.activeRepairPacketPath, undefined);
  assert.equal(merged.dataIntakeReacquisitionRounds, 0);
  assert.equal(merged.targetNoveltyClosureRetries, 0);
  assert.equal(merged.claimEvidenceContractAttempts, 0);
  assert.equal(merged.researchTargetExternalOffRegenerationCount, 0);
  assert.equal(merged.planRevisionCount, 0);
  assert.equal(merged.derivationRevisionCount, 0);
  assert.equal(merged.dataRevisionCount, 0);
  assert.equal(merged.programRevisionCount, 0);
  assert.equal(merged.paperRevisionCount, 0);
  assert.equal(merged.paperCheckAttemptCount, 0);
  assert.deepEqual(merged.stageRerunFailures, { topic: 1 });
  const normalized = normalizeWorkflow(merged);
  assert.ok(Object.values(normalized.validationGateRepairRounds ?? {}).every((rounds) => rounds === 0));
  assert.equal(normalized.computationReviewRepairRounds, 0);
  assert.equal(normalized.claimReconciliationRepairRounds, 0);
  assert.equal(normalized.journalFitRouteExecutionRounds, 0);
});

test("the same validation target keeps target-scoped counters and repair state monotonic", () => {
  const activePacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "same-target-repair",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Same-target repair",
    issues: [],
    verdictArtifacts: [],
    packetSha256: "same-target-packet",
    status: "active",
    createdAt: "2026-08-21T00:00:00.000Z",
    updatedAt: "2026-08-21T00:00:00.000Z",
  } as ResearchWorkflowState["activeRepairPacket"];
  const merged = mergeMonotonicWorkflowCounters(
    workflow({
      validationGateTargetSignature: "same-target-before-repair-artifact",
      activeResearchTargetSignature: "researchTargetSignature_v1:same-scientific-target",
      validationGateRepairRounds: { novelty_context_check: 1 },
      continuedValidationGateIds: ["novelty_context_check"],
      activeRepairPacket: activePacket,
      activeRepairPacketPath: "same-target-repair.json",
      targetNoveltyClosureRetries: 1,
      dataIntakeReacquisitionRounds: 1,
      claimEvidenceContractAttempts: 2,
    }),
    workflow({
      validationGateTargetSignature: "same-target-after-repair-artifact",
      activeResearchTargetSignature: "researchTargetSignature_v1:same-scientific-target",
      validationGateRepairRounds: {},
      continuedValidationGateIds: [],
      activeRepairPacket: undefined,
      activeRepairPacketPath: undefined,
      targetNoveltyClosureRetries: 0,
      dataIntakeReacquisitionRounds: 0,
      claimEvidenceContractAttempts: 0,
    }),
  );

  assert.equal(merged.validationGateRepairRounds?.novelty_context_check, 1);
  assert.deepEqual(merged.continuedValidationGateIds, ["novelty_context_check"]);
  assert.equal(merged.activeRepairPacket?.repairId, "same-target-repair");
  assert.equal(merged.activeRepairPacketPath, "same-target-repair.json");
  assert.equal(merged.targetNoveltyClosureRetries, 1);
  assert.equal(merged.dataIntakeReacquisitionRounds, 1);
  assert.equal(merged.claimEvidenceContractAttempts, 2);
});

test("normalizeWorkflow gives a legacy validation decision one stable persistence identity", () => {
  const first = normalizeWorkflow(workflow({
    pendingValidationGateDecision: validationGateDecision(),
  }));
  const firstDecisionId = first.pendingValidationGateDecision?.decisionId;

  assert.match(firstDecisionId ?? "", /^validationGateDecision_v1:[a-f0-9]{64}$/);
  assert.equal(
    normalizeWorkflow(first).pendingValidationGateDecision?.decisionId,
    firstDecisionId,
  );
  assert.equal(
    normalizeWorkflow(workflow({
      pendingValidationGateDecision: validationGateDecision({
        decisionId: " explicit-validation-decision ",
      }),
    })).pendingValidationGateDecision?.decisionId,
    "explicit-validation-decision",
  );

  const resolved = normalizeWorkflow(workflow({
    pendingValidationGateDecision: first.pendingValidationGateDecision,
    resolvedValidationGateDecisionIds: [firstDecisionId!, firstDecisionId!, " "],
  }));
  assert.equal(resolved.pendingValidationGateDecision, undefined);
  assert.deepEqual(resolved.resolvedValidationGateDecisionIds, [firstDecisionId]);
});

test("same-target decision merge preserves unresolved pending state and honors resolution tombstones", () => {
  const pending = normalizeWorkflow(workflow({
    pendingValidationGateDecision: validationGateDecision(),
  })).pendingValidationGateDecision!;
  const targetSignature = "researchTargetSignature_v1:decision-target";

  const staleClear = mergeMonotonicWorkflowCounters(
    workflow({
      activeResearchTargetSignature: targetSignature,
      pendingValidationGateDecision: pending,
    }),
    workflow({
      activeResearchTargetSignature: targetSignature,
      pendingValidationGateDecision: undefined,
    }),
  );
  assert.equal(staleClear.pendingValidationGateDecision?.decisionId, pending.decisionId);

  const resolvedByIncoming = mergeMonotonicWorkflowCounters(
    workflow({
      activeResearchTargetSignature: targetSignature,
      pendingValidationGateDecision: pending,
    }),
    workflow({
      activeResearchTargetSignature: targetSignature,
      pendingValidationGateDecision: undefined,
      resolvedValidationGateDecisionIds: [pending.decisionId!],
    }),
  );
  assert.equal(resolvedByIncoming.pendingValidationGateDecision, undefined);
  assert.deepEqual(resolvedByIncoming.resolvedValidationGateDecisionIds, [pending.decisionId]);

  const staleRevival = mergeMonotonicWorkflowCounters(
    workflow({
      activeResearchTargetSignature: targetSignature,
      pendingValidationGateDecision: undefined,
      resolvedValidationGateDecisionIds: [pending.decisionId!],
    }),
    workflow({
      activeResearchTargetSignature: targetSignature,
      pendingValidationGateDecision: pending,
      resolvedValidationGateDecisionIds: [],
    }),
  );
  assert.equal(staleRevival.pendingValidationGateDecision, undefined);
  assert.deepEqual(staleRevival.resolvedValidationGateDecisionIds, [pending.decisionId]);
});

test("a new scientific target inherits neither validation decisions nor execution approval requests", () => {
  const pending = normalizeWorkflow(workflow({
    pendingValidationGateDecision: validationGateDecision(),
  })).pendingValidationGateDecision!;
  const oldRequest = {
    schemaVersion: "autophysicist-program-execution-approval-request-v1" as const,
    status: "awaiting_approval" as const,
    programId: "old-target-program",
    packageSha256: "a".repeat(64),
    requestedAt: "2026-08-29T11:00:00.000Z",
  };
  const merged = mergeMonotonicWorkflowCounters(
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:old-target",
      pendingValidationGateDecision: pending,
      resolvedValidationGateDecisionIds: ["old-resolved-decision"],
      programExecutionApprovalRequest: oldRequest,
    }),
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:new-target",
      pendingValidationGateDecision: undefined,
      resolvedValidationGateDecisionIds: [],
      programExecutionApprovalRequest: undefined,
    }),
  );

  assert.equal(merged.pendingValidationGateDecision, undefined);
  assert.deepEqual(merged.resolvedValidationGateDecisionIds, []);
  assert.equal(merged.programExecutionApprovalRequest, undefined);

  const sameTarget = mergeMonotonicWorkflowCounters(
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:old-target",
      programExecutionApprovalRequest: oldRequest,
    }),
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:old-target",
      programExecutionApprovalRequest: undefined,
    }),
  );
  assert.equal(sameTarget.programExecutionApprovalRequest?.programId, "old-target-program");
});

test("target-scoped persistence isolates a new scientific target and a new acceptance of the same target", () => {
  const oldRequest = {
    schemaVersion: "autophysicist-program-execution-approval-request-v1" as const,
    status: "awaiting_approval" as const,
    programId: "old-acceptance-program",
    packageSha256: "e".repeat(64),
    requestedAt: "2026-08-29T12:00:00.000Z",
  };

  const newScientificTarget = mergeMonotonicWorkflowCounters(
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:old-science",
      researchTargetAcceptanceId: "researchTargetAcceptance_v1:old-science-a",
      dataAutoAcquisitionDowngradeCount: 2,
    }),
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:new-science",
      researchTargetAcceptanceId: "researchTargetAcceptance_v1:new-science-a",
      dataAutoAcquisitionDowngradeCount: 0,
    }),
  );
  assert.equal(
    newScientificTarget.dataAutoAcquisitionDowngradeCount,
    0,
    "a new scientific Target must receive a fresh data-acquisition downgrade budget",
  );

  const sameScientificTargetNewAcceptance = mergeMonotonicWorkflowCounters(
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:same-science",
      researchTargetAcceptanceId: "researchTargetAcceptance_v1:same-science-a",
      programExecutionApprovalRequest: oldRequest,
      continuedValidationGateIds: ["computation_review"],
    }),
    workflow({
      activeResearchTargetSignature: "researchTargetSignature_v1:same-science",
      researchTargetAcceptanceId: "researchTargetAcceptance_v1:same-science-b",
      programExecutionApprovalRequest: undefined,
      continuedValidationGateIds: [],
    }),
  );
  assert.equal(
    sameScientificTargetNewAcceptance.researchTargetAcceptanceId,
    "researchTargetAcceptance_v1:same-science-b",
  );
  assert.equal(
    sameScientificTargetNewAcceptance.programExecutionApprovalRequest,
    undefined,
    "an approval request belongs to one exact Target acceptance, not merely its scientific signature",
  );
  assert.deepEqual(
    sameScientificTargetNewAcceptance.continuedValidationGateIds,
    [],
    "continued-gate authority must not cross a Target acceptance boundary",
  );
});

test("repair-round recovery accepts only the receipt bound to the exact active packet", () => {
  const packet = {
    schemaVersion: "autophysicist-repair-packet-v1" as const,
    repairId: "repair-exact",
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected" as const,
    mode: "automatic" as const,
    attempt: 1,
    maxAttempts: 1 as const,
    summary: "Repair the target boundary.",
    issues: [],
    verdictArtifacts: [],
    packetSha256: "packet-sha-exact",
    status: "receipt_recorded" as const,
    createdAt: "2026-08-29T09:00:00.000Z",
    updatedAt: "2026-08-29T09:01:00.000Z",
  };
  const receipt = {
    schemaVersion: "autophysicist-repair-receipt-v1" as const,
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: [],
    unresolvedIssueIds: [],
    revisedArtifactIds: [],
    effectiveChangeStatus: "changed" as const,
    revisionEvidence: [],
    stageLabel: "Research Contract",
    createdAt: "2026-08-29T09:01:00.000Z",
  };

  assert.equal(
    normalizeWorkflow(workflow({
      activeRepairPacket: packet,
      activeRepairReceipt: receipt,
      validationGateRepairRounds: { novelty_context_check: 0 },
    })).validationGateRepairRounds?.novelty_context_check,
    1,
  );
  assert.equal(
    normalizeWorkflow(workflow({
      activeRepairPacket: packet,
      activeRepairReceipt: { ...receipt, repairId: "another-repair" },
      validationGateRepairRounds: { novelty_context_check: 0 },
    })).validationGateRepairRounds?.novelty_context_check,
    0,
  );
  assert.equal(
    normalizeWorkflow(workflow({
      activeRepairPacket: packet,
      activeRepairReceipt: { ...receipt, reviewedPacketSha256: "another-packet" },
      validationGateRepairRounds: { novelty_context_check: 0 },
    })).validationGateRepairRounds?.novelty_context_check,
    0,
  );
});

test("StorageService persistence rejects cross-target stale canonical overlays and same-target decision revival", async () => {
  const originalWorkingDirectory = process.cwd();
  const isolatedRoot = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-target-overlay-"),
  );
  const isolatedServerDirectory = path.join(isolatedRoot, "server");
  await fs.promises.mkdir(isolatedServerDirectory, { recursive: true });
  process.chdir(isolatedServerDirectory);

  try {
    const moduleNonce = `${Date.now()}-${Math.random()}`;
    const { StorageService } = await import(
      `../src/services/storage.js?target-overlay=${moduleNonce}`
    );
    const storage = new StorageService();
    const oldDecision = validationGateDecision({
      decisionId: "validationGateDecision_v1:old-target-pending",
    });
    const oldRepairPacket = {
      schemaVersion: "autophysicist-repair-packet-v1" as const,
      repairId: "old-target-active-repair",
      sourceGateId: "novelty_context_check",
      sourceGateLabel: "Novelty Context Check",
      targetRoute: "Research Contract",
      targetStage: "idea_selected" as const,
      mode: "automatic" as const,
      attempt: 1,
      maxAttempts: 1 as const,
      summary: "Old target repair must not cross the Target boundary.",
      issues: [],
      verdictArtifacts: [],
      packetSha256: "old-target-packet-sha",
      status: "active" as const,
      createdAt: "2026-08-29T08:00:00.000Z",
      updatedAt: "2026-08-29T08:00:00.000Z",
    };
    const oldApprovalRequest = {
      schemaVersion: "autophysicist-program-execution-approval-request-v1" as const,
      status: "awaiting_approval" as const,
      programId: "old-target-program",
      packageSha256: "b".repeat(64),
      requestedAt: "2026-08-29T08:00:00.000Z",
    };
    const buildSession = (
      id: string,
      targetSignature: string,
      workflowOverrides: Partial<ResearchWorkflowState>,
    ): ResearchSession => ({
      schemaVersion: "autophysicist-research-session-v1",
      id,
      title: "Target overlay persistence regression",
      createdAt: "2026-08-29T08:00:00.000Z",
      updatedAt: "2026-08-29T08:00:00.000Z",
      workspacePath: path.join(isolatedRoot, `workspace-${id}`),
      autoResearchEnabled: false,
      externalDataAcquisitionEnabled: false,
      workflow: workflow({
        stage: "idea_selected",
        activeResearchTargetSignature: targetSignature,
        validationGateTargetSignature: `${targetSignature}:artifact`,
        ...workflowOverrides,
      }),
      authors: [],
      documents: [],
      messages: [],
      pendingWrites: [],
      pendingCommands: [],
      isolatedRuns: [],
      activity: [],
      workflowRevision: 1,
    });

    const crossTargetId = `cross-target-overlay-${Date.now()}`;
    const persistedOldTarget = await storage.saveSession(buildSession(
      crossTargetId,
      "researchTargetSignature_v1:old-target",
      {
        stage: "final_report",
        finalReportJsonPath: "old-target/final-report.json",
        manuscriptDraftPdfPath: "old-target/manuscript.pdf",
        pendingValidationGateDecision: oldDecision,
        activeRepairPacket: oldRepairPacket,
        activeRepairPacketPath: "old-target/repair-packet.json",
        repairHistory: [{
          repairId: oldRepairPacket.repairId,
          sourceGateId: oldRepairPacket.sourceGateId,
          sourceGateLabel: oldRepairPacket.sourceGateLabel,
          targetRoute: oldRepairPacket.targetRoute,
          targetStage: oldRepairPacket.targetStage,
          packetPath: "old-target/repair-packet.json",
          status: "active",
          createdAt: oldRepairPacket.createdAt,
          updatedAt: oldRepairPacket.updatedAt,
        }],
        programExecutionApprovalRequest: oldApprovalRequest,
      },
    ));
    const staleOldTarget = structuredClone(persistedOldTarget);
    staleOldTarget.updatedAt = "2026-08-29T08:00:00.000Z";

    const newTargetWriter = structuredClone(persistedOldTarget);
    newTargetWriter.workflow.stage = "idea_selected";
    newTargetWriter.workflow.activeResearchTargetSignature =
      "researchTargetSignature_v1:new-target";
    newTargetWriter.workflow.validationGateTargetSignature = "new-target:artifact";
    newTargetWriter.workflow.pendingValidationGateDecision = undefined;
    newTargetWriter.workflow.resolvedValidationGateDecisionIds = [];
    newTargetWriter.workflow.activeRepairPacket = undefined;
    newTargetWriter.workflow.activeRepairPacketPath = undefined;
    newTargetWriter.workflow.activeRepairReceipt = undefined;
    newTargetWriter.workflow.activeRepairReceiptPath = undefined;
    newTargetWriter.workflow.programExecutionApprovalRequest = undefined;
    newTargetWriter.workflow.programExecutionApprovalReceipts = [];
    newTargetWriter.workflow.finalReportJsonPath = undefined;
    newTargetWriter.workflow.manuscriptDraftPdfPath = undefined;
    await storage.saveSession(newTargetWriter);

    await storage.saveSession(staleOldTarget);
    const afterCrossTargetStaleWrite = await storage.readSessionAuthorityRecord(crossTargetId);
    assert.equal(
      afterCrossTargetStaleWrite.workflow.activeResearchTargetSignature,
      "researchTargetSignature_v1:new-target",
    );
    assert.equal(afterCrossTargetStaleWrite.workflow.pendingValidationGateDecision, undefined);
    assert.equal(afterCrossTargetStaleWrite.workflow.activeRepairPacket, undefined);
    assert.equal(afterCrossTargetStaleWrite.workflow.activeRepairPacketPath, undefined);
    assert.equal(afterCrossTargetStaleWrite.workflow.programExecutionApprovalRequest, undefined);
    assert.equal(afterCrossTargetStaleWrite.workflow.stage, "idea_selected");
    assert.equal(afterCrossTargetStaleWrite.workflow.finalReportJsonPath, undefined);
    assert.equal(afterCrossTargetStaleWrite.workflow.manuscriptDraftPdfPath, undefined);

    const sameTargetId = `same-target-resolution-${Date.now()}`;
    const sameTargetSignature = "researchTargetSignature_v1:same-target";
    const persistedPending = await storage.saveSession(buildSession(
      sameTargetId,
      sameTargetSignature,
      {
        stage: "final_report",
        finalReportJsonPath: "same-target/stale-final-report.json",
        pendingValidationGateDecision: oldDecision,
      },
    ));
    const stalePendingWriter = structuredClone(persistedPending);
    stalePendingWriter.updatedAt = "2026-08-29T08:00:00.000Z";
    const resolvingWriter = structuredClone(persistedPending);
    resolvingWriter.workflow.stage = "claim_evidence_contract";
    resolvingWriter.workflow.pendingValidationGateDecision = undefined;
    resolvingWriter.workflow.resolvedValidationGateDecisionIds = [oldDecision.decisionId!];
    resolvingWriter.workflow.finalReportJsonPath = undefined;
    await storage.saveSession(resolvingWriter);

    await storage.saveSession(stalePendingWriter);
    const afterSameTargetStaleWrite = await storage.readSessionAuthorityRecord(sameTargetId);
    assert.equal(afterSameTargetStaleWrite.workflow.pendingValidationGateDecision, undefined);
    assert.equal(afterSameTargetStaleWrite.workflow.stage, "claim_evidence_contract");
    assert.equal(afterSameTargetStaleWrite.workflow.finalReportJsonPath, undefined);
    assert.deepEqual(
      afterSameTargetStaleWrite.workflow.resolvedValidationGateDecisionIds,
      [oldDecision.decisionId],
    );

    const rerunId = `same-target-rerun-${Date.now()}`;
    const persistedBeforeRerun = await storage.saveSession(buildSession(
      rerunId,
      sameTargetSignature,
      {
        stage: "final_report",
        finalReportJsonPath: "same-target/pre-rerun-final-report.json",
        pendingValidationGateDecision: oldDecision,
      },
    ));
    const staleBeforeRerun = structuredClone(persistedBeforeRerun);
    staleBeforeRerun.updatedAt = "2026-08-29T08:00:00.000Z";
    const manualRepairPacket = {
      ...oldRepairPacket,
      repairId: "same-target-manual-repair",
      mode: "manual" as const,
      packetSha256: "same-target-manual-packet-sha",
      summary: "Operator selected the bounded manual repair route.",
    };
    const rerunWriter = structuredClone(persistedBeforeRerun);
    rerunWriter.workflow.stage = "idea_selected";
    rerunWriter.workflow.pendingValidationGateDecision = undefined;
    rerunWriter.workflow.resolvedValidationGateDecisionIds = [oldDecision.decisionId!];
    rerunWriter.workflow.finalReportJsonPath = undefined;
    rerunWriter.workflow.activeRepairPacket = manualRepairPacket;
    rerunWriter.workflow.activeRepairPacketPath = "same-target/manual-repair-packet.json";
    rerunWriter.workflow.repairHistory = [{
      repairId: manualRepairPacket.repairId,
      sourceGateId: manualRepairPacket.sourceGateId,
      sourceGateLabel: manualRepairPacket.sourceGateLabel,
      targetRoute: manualRepairPacket.targetRoute,
      targetStage: manualRepairPacket.targetStage,
      packetPath: "same-target/manual-repair-packet.json",
      status: "active",
      createdAt: manualRepairPacket.createdAt,
      updatedAt: manualRepairPacket.updatedAt,
    }];
    await storage.saveSession(rerunWriter);

    await storage.saveSession(staleBeforeRerun);
    const afterRerunStaleWrite = await storage.readSessionAuthorityRecord(rerunId);
    assert.equal(afterRerunStaleWrite.workflow.stage, "idea_selected");
    assert.equal(afterRerunStaleWrite.workflow.finalReportJsonPath, undefined);
    assert.equal(afterRerunStaleWrite.workflow.pendingValidationGateDecision, undefined);
    assert.deepEqual(
      afterRerunStaleWrite.workflow.resolvedValidationGateDecisionIds,
      [oldDecision.decisionId],
    );
    assert.equal(
      afterRerunStaleWrite.workflow.activeRepairPacket?.repairId,
      manualRepairPacket.repairId,
    );
    assert.equal(afterRerunStaleWrite.workflow.activeRepairPacket?.mode, "manual");

    const unawareDecisionId = `unaware-decision-${Date.now()}`;
    const persistedBeforeUnknownDecision = await storage.saveSession(buildSession(
      unawareDecisionId,
      sameTargetSignature,
      {
        stage: "final_report",
        finalReportJsonPath: "same-target/unaware-stale-final-report.json",
        pendingValidationGateDecision: undefined,
        resolvedValidationGateDecisionIds: [],
      },
    ));
    const staleUnawareOfDecision = structuredClone(persistedBeforeUnknownDecision);
    staleUnawareOfDecision.updatedAt = "2026-08-29T08:00:00.000Z";
    const continuedAfterUnknownDecision = structuredClone(persistedBeforeUnknownDecision);
    continuedAfterUnknownDecision.workflow.stage = "claim_evidence_contract";
    continuedAfterUnknownDecision.workflow.finalReportJsonPath = undefined;
    continuedAfterUnknownDecision.workflow.resolvedValidationGateDecisionIds = [
      "validationGateDecision_v1:created-after-stale-snapshot",
    ];
    await storage.saveSession(continuedAfterUnknownDecision);

    await storage.saveSession(staleUnawareOfDecision);
    const afterDecisionUnawareStaleWrite = await storage.readSessionAuthorityRecord(
      unawareDecisionId,
    );
    assert.equal(afterDecisionUnawareStaleWrite.workflow.stage, "claim_evidence_contract");
    assert.equal(afterDecisionUnawareStaleWrite.workflow.finalReportJsonPath, undefined);
    assert.deepEqual(
      afterDecisionUnawareStaleWrite.workflow.resolvedValidationGateDecisionIds,
      ["validationGateDecision_v1:created-after-stale-snapshot"],
    );

    const closedRepairId = `closed-repair-${Date.now()}`;
    const closeableRepairPacket = {
      ...manualRepairPacket,
      repairId: "same-target-repair-later-closed",
      packetSha256: "same-target-repair-later-closed-sha",
    };
    const activeRepairHistory = [{
      repairId: closeableRepairPacket.repairId,
      sourceGateId: closeableRepairPacket.sourceGateId,
      sourceGateLabel: closeableRepairPacket.sourceGateLabel,
      targetRoute: closeableRepairPacket.targetRoute,
      targetStage: closeableRepairPacket.targetStage,
      packetPath: "same-target/closeable-repair-packet.json",
      status: "active" as const,
      createdAt: closeableRepairPacket.createdAt,
      updatedAt: closeableRepairPacket.updatedAt,
    }];
    const persistedActiveRepair = await storage.saveSession(buildSession(
      closedRepairId,
      sameTargetSignature,
      {
        stage: "final_report",
        finalReportJsonPath: "same-target/stale-before-repair-close.json",
        activeRepairPacket: closeableRepairPacket,
        activeRepairPacketPath: "same-target/closeable-repair-packet.json",
        repairHistory: activeRepairHistory,
      },
    ));
    const staleBeforeRepairClose = structuredClone(persistedActiveRepair);
    staleBeforeRepairClose.updatedAt = "2026-08-29T08:00:00.000Z";
    const repairClosingWriter = structuredClone(persistedActiveRepair);
    repairClosingWriter.workflow.stage = "idea_selected";
    repairClosingWriter.workflow.finalReportJsonPath = undefined;
    repairClosingWriter.workflow.activeRepairPacket = undefined;
    repairClosingWriter.workflow.activeRepairPacketPath = undefined;
    repairClosingWriter.workflow.repairHistory = activeRepairHistory.map((entry) => ({
      ...entry,
      status: "closed" as const,
      updatedAt: "2026-08-29T09:00:00.000Z",
      closedAt: "2026-08-29T09:00:00.000Z",
    }));
    await storage.saveSession(repairClosingWriter);

    await storage.saveSession(staleBeforeRepairClose);
    const afterClosedRepairStaleWrite = await storage.readSessionAuthorityRecord(closedRepairId);
    assert.equal(afterClosedRepairStaleWrite.workflow.stage, "idea_selected");
    assert.equal(afterClosedRepairStaleWrite.workflow.finalReportJsonPath, undefined);
    assert.equal(afterClosedRepairStaleWrite.workflow.activeRepairPacket, undefined);
    assert.equal(afterClosedRepairStaleWrite.workflow.activeRepairPacketPath, undefined);
    assert.equal(
      afterClosedRepairStaleWrite.workflow.repairHistory?.find(
        (entry) => entry.repairId === closeableRepairPacket.repairId,
      )?.status,
      "closed",
    );

    const higherRepairId = `higher-repair-${Date.now()}`;
    const higherRepairPacket = {
      ...closeableRepairPacket,
      repairId: "same-target-repair-closed-by-incoming",
      packetSha256: "same-target-repair-closed-by-incoming-sha",
    };
    const higherActiveHistory = activeRepairHistory.map((entry) => ({
      ...entry,
      repairId: higherRepairPacket.repairId,
    }));
    const persistedBeforeHigherStatus = await storage.saveSession(buildSession(
      higherRepairId,
      sameTargetSignature,
      {
        stage: "idea_selected",
        activeRepairPacket: higherRepairPacket,
        activeRepairPacketPath: "same-target/higher-repair-packet.json",
        repairHistory: higherActiveHistory,
      },
    ));
    const incomingHigherStatus = structuredClone(persistedBeforeHigherStatus);
    incomingHigherStatus.updatedAt = "2026-08-29T08:00:00.000Z";
    incomingHigherStatus.workflow.stage = "final_report";
    incomingHigherStatus.workflow.finalReportJsonPath = "same-target/accepted-higher-status.json";
    incomingHigherStatus.workflow.activeRepairPacket = undefined;
    incomingHigherStatus.workflow.activeRepairPacketPath = undefined;
    incomingHigherStatus.workflow.repairHistory = higherActiveHistory.map((entry) => ({
      ...entry,
      status: "closed" as const,
      updatedAt: "2026-08-29T10:00:00.000Z",
      closedAt: "2026-08-29T10:00:00.000Z",
    }));
    await storage.saveSession(incomingHigherStatus);

    const afterIncomingHigherStatus = await storage.readSessionAuthorityRecord(higherRepairId);
    assert.equal(afterIncomingHigherStatus.workflow.stage, "final_report");
    assert.equal(
      afterIncomingHigherStatus.workflow.finalReportJsonPath,
      "same-target/accepted-higher-status.json",
    );
    assert.equal(afterIncomingHigherStatus.workflow.activeRepairPacket, undefined);
    assert.equal(
      afterIncomingHigherStatus.workflow.repairHistory?.find(
        (entry) => entry.repairId === higherRepairPacket.repairId,
      )?.status,
      "closed",
    );

    const acceptanceBoundaryId = `same-target-new-acceptance-${Date.now()}`;
    const acceptanceTargetSignature =
      "researchTargetSignature_v1:same-scientific-target-new-acceptance";
    const acceptanceA = "researchTargetAcceptance_v1:same-target-acceptance-a";
    const acceptanceB = "researchTargetAcceptance_v1:same-target-acceptance-b";
    const acceptanceDecision = validationGateDecision({
      decisionId: "validationGateDecision_v1:acceptance-a-pending",
      gateId: "computation_review",
      gateLabel: "Computation Review",
      recommendedRoute: "Programming Plan",
      continueStage: "evidence_ledger",
      createdAt: "2026-08-29T12:00:00.000Z",
    });
    const acceptanceRepairPacket = {
      schemaVersion: "autophysicist-repair-packet-v1" as const,
      repairId: "same-target-acceptance-a-repair",
      sourceGateId: "computation_review",
      sourceGateLabel: "Computation Review",
      targetRoute: "Programming Plan",
      targetStage: "program_plan_feedback_choice" as const,
      mode: "automatic" as const,
      attempt: 1,
      maxAttempts: 1 as const,
      summary: "This repair transaction belongs only to Target acceptance A.",
      issues: [],
      verdictArtifacts: [],
      packetSha256: "same-target-acceptance-a-packet-sha",
      status: "receipt_recorded" as const,
      createdAt: "2026-08-29T12:01:00.000Z",
      updatedAt: "2026-08-29T12:02:00.000Z",
    };
    const acceptanceRepairReceipt = {
      schemaVersion: "autophysicist-repair-receipt-v1" as const,
      repairId: acceptanceRepairPacket.repairId,
      reviewedPacketSha256: acceptanceRepairPacket.packetSha256,
      reviewedVerdictHashes: [],
      addressedIssueIds: [],
      unresolvedIssueIds: [],
      revisedArtifactIds: ["acceptance-a-programming-plan"],
      effectiveChangeStatus: "changed" as const,
      revisionEvidence: [],
      stageLabel: "Programming Plan",
      createdAt: "2026-08-29T12:02:00.000Z",
    };
    const acceptanceARepairHistory = [{
      repairId: acceptanceRepairPacket.repairId,
      sourceGateId: acceptanceRepairPacket.sourceGateId,
      sourceGateLabel: acceptanceRepairPacket.sourceGateLabel,
      targetRoute: acceptanceRepairPacket.targetRoute,
      targetStage: acceptanceRepairPacket.targetStage,
      packetPath: "acceptance-a/repair-packet.json",
      receiptPath: "acceptance-a/repair-receipt.json",
      status: "receipt_recorded" as const,
      createdAt: acceptanceRepairPacket.createdAt,
      updatedAt: acceptanceRepairPacket.updatedAt,
    }];
    const acceptanceAApprovalRequest = {
      schemaVersion: "autophysicist-program-execution-approval-request-v1" as const,
      status: "awaiting_approval" as const,
      programId: "same-target-acceptance-a-program",
      packageSha256: "f".repeat(64),
      requestedAt: "2026-08-29T12:03:00.000Z",
    };
    const persistedAcceptanceA = await storage.saveSession(buildSession(
      acceptanceBoundaryId,
      acceptanceTargetSignature,
      {
        stage: "final_report",
        researchTargetAcceptanceId: acceptanceA,
        programExecutionEpoch: 7,
        pendingValidationGateDecision: acceptanceDecision,
        continuedValidationGateIds: ["computation_review"],
        activeRepairPacket: acceptanceRepairPacket,
        activeRepairPacketPath: "acceptance-a/repair-packet.json",
        activeRepairReceipt: acceptanceRepairReceipt,
        activeRepairReceiptPath: "acceptance-a/repair-receipt.json",
        repairHistory: acceptanceARepairHistory,
        programExecutionApprovalRequest: acceptanceAApprovalRequest,
        programRun: {
          id: "same-target-acceptance-a-run",
          mode: "validation",
          status: "completed",
          programId: acceptanceAApprovalRequest.programId,
          programTitle: "Acceptance A stale program",
          participantModelIds: ["test-chair"],
          chairAiModelId: "test-chair",
          command: "node stale-acceptance-a.js",
          absoluteCwd: path.join(isolatedRoot, "acceptance-a-program"),
          relativeCwd: "acceptance-a-program",
          startedAt: "2026-08-29T12:04:00.000Z",
          updatedAt: "2026-08-29T12:05:00.000Z",
          finishedAt: "2026-08-29T12:05:00.000Z",
          timeoutSeconds: 60,
          expectedOutputs: ["acceptance-a/result.json"],
          generatedFiles: ["acceptance-a/result.json"],
        },
        programCheck: {
          status: "execution_complete",
          checkedAt: "2026-08-29T12:05:00.000Z",
          summary: "Acceptance A completed before the Target was accepted again.",
          programId: acceptanceAApprovalRequest.programId,
          generatedFileCount: 1,
          expectedOutputCount: 1,
          datasetContractCount: 0,
          technicalIssues: [],
          scholarlyIssues: [],
          technicalActions: [],
          scholarlyActions: [],
        },
        generationRun: generationRun("final_report", "completed"),
        computationReviewJsonPath: "acceptance-a/computation-review.json",
        manuscriptDraftPath: "acceptance-a/manuscript.md",
        finalReportJsonPath: "acceptance-a/final-report.json",
      },
    ));
    const staleAcceptanceAWriter = structuredClone(persistedAcceptanceA);

    const acceptanceBWriter = structuredClone(persistedAcceptanceA);
    acceptanceBWriter.workflow.stage = "idea_selected";
    acceptanceBWriter.workflow.researchTargetAcceptanceId = acceptanceB;
    acceptanceBWriter.workflow.programExecutionEpoch = 8;
    acceptanceBWriter.workflow.pendingValidationGateDecision = undefined;
    acceptanceBWriter.workflow.resolvedValidationGateDecisionIds = [
      acceptanceDecision.decisionId!,
    ];
    acceptanceBWriter.workflow.continuedValidationGateIds = [];
    acceptanceBWriter.workflow.activeRepairPacket = undefined;
    acceptanceBWriter.workflow.activeRepairPacketPath = undefined;
    acceptanceBWriter.workflow.activeRepairReceipt = undefined;
    acceptanceBWriter.workflow.activeRepairReceiptPath = undefined;
    acceptanceBWriter.workflow.repairHistory = acceptanceARepairHistory.map((entry) => ({
      ...entry,
      status: "superseded" as const,
      updatedAt: "2026-08-29T12:06:00.000Z",
      closedAt: "2026-08-29T12:06:00.000Z",
    }));
    acceptanceBWriter.workflow.programExecutionApprovalRequest = undefined;
    acceptanceBWriter.workflow.programRun = undefined;
    acceptanceBWriter.workflow.programCheck = undefined;
    acceptanceBWriter.workflow.generationRun = undefined;
    acceptanceBWriter.workflow.computationReviewJsonPath = undefined;
    acceptanceBWriter.workflow.manuscriptDraftPath = undefined;
    acceptanceBWriter.workflow.finalReportJsonPath = undefined;
    const persistedAcceptanceB = await storage.saveSession(acceptanceBWriter);

    assert.equal(persistedAcceptanceB.workflow.researchTargetAcceptanceId, acceptanceB);
    assert.equal(persistedAcceptanceB.workflow.programExecutionEpoch, 8);
    assert.equal(
      persistedAcceptanceB.workflow.programExecutionApprovalRequest,
      undefined,
      "the acceptance-B save itself must not inherit acceptance A's approval request",
    );
    assert.deepEqual(
      persistedAcceptanceB.workflow.continuedValidationGateIds,
      [],
      "the acceptance-B save itself must not inherit acceptance A's continued gate",
    );
    assert.equal(persistedAcceptanceB.workflow.pendingValidationGateDecision, undefined);
    assert.equal(persistedAcceptanceB.workflow.activeRepairPacket, undefined);
    assert.equal(persistedAcceptanceB.workflow.activeRepairReceipt, undefined);

    staleAcceptanceAWriter.updatedAt = persistedAcceptanceB.updatedAt;
    assert.equal(
      staleAcceptanceAWriter.updatedAt,
      persistedAcceptanceB.updatedAt,
      "the race must use an exactly equal millisecond timestamp",
    );
    assert.ok(
      (staleAcceptanceAWriter.workflowRevision ?? 0) <
        (persistedAcceptanceB.workflowRevision ?? 0),
      "acceptance B must carry the newer workflow revision before the stale write",
    );
    await storage.saveSession(staleAcceptanceAWriter);

    const afterAcceptanceAStaleWrite = await storage.readSessionAuthorityRecord(
      acceptanceBoundaryId,
    );
    assert.equal(afterAcceptanceAStaleWrite.workflow.researchTargetAcceptanceId, acceptanceB);
    assert.equal(afterAcceptanceAStaleWrite.workflow.programExecutionEpoch, 8);
    assert.equal(afterAcceptanceAStaleWrite.workflow.stage, "idea_selected");
    assert.equal(afterAcceptanceAStaleWrite.workflow.pendingValidationGateDecision, undefined);
    assert.deepEqual(afterAcceptanceAStaleWrite.workflow.continuedValidationGateIds, []);
    assert.equal(afterAcceptanceAStaleWrite.workflow.activeRepairPacket, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.activeRepairPacketPath, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.activeRepairReceipt, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.activeRepairReceiptPath, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.programExecutionApprovalRequest, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.programRun, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.programCheck, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.generationRun, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.computationReviewJsonPath, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.manuscriptDraftPath, undefined);
    assert.equal(afterAcceptanceAStaleWrite.workflow.finalReportJsonPath, undefined);
    assert.equal(
      afterAcceptanceAStaleWrite.workflow.repairHistory?.find(
        (entry) => entry.repairId === acceptanceRepairPacket.repairId,
      )?.status,
      "superseded",
    );
    assert.deepEqual(
      afterAcceptanceAStaleWrite.workflow.resolvedValidationGateDecisionIds,
      [acceptanceDecision.decisionId],
    );
    assert.ok(
      (afterAcceptanceAStaleWrite.workflowRevision ?? 0) >
        (persistedAcceptanceB.workflowRevision ?? 0),
      "the rejected stale save still advances the server revision without reviving its state",
    );

    const corruptRepairSessionId = `corrupt-repair-recovery-${Date.now()}`;
    const corruptRepairWorkspace = path.join(
      isolatedRoot,
      `workspace-${corruptRepairSessionId}`,
    );
    const corruptRepairDirectory = path.join(corruptRepairWorkspace, "repair");
    const corruptRepairPacketPath = path.join(corruptRepairDirectory, "repair-packet.json");
    const corruptRepairReceiptPath = path.join(corruptRepairDirectory, "repair-receipt.json");
    const corruptRepairPacket = {
      schemaVersion: "autophysicist-repair-packet-v1" as const,
      repairId: "corrupt-repair-missing-packet-hash",
      sourceGateId: "novelty_context_check",
      sourceGateLabel: "Novelty Context Check",
      targetRoute: "Research Contract",
      targetStage: "idea_selected" as const,
      mode: "automatic" as const,
      attempt: 1,
      maxAttempts: 1 as const,
      summary: "A damaged packet without packetSha256 must not gain receipt authority.",
      issues: [],
      verdictArtifacts: [],
      status: "active" as const,
      createdAt: "2026-08-29T13:00:00.000Z",
      updatedAt: "2026-08-29T13:00:00.000Z",
    } as unknown as NonNullable<ResearchWorkflowState["activeRepairPacket"]>;
    const corruptRepairReceipt = {
      schemaVersion: "autophysicist-repair-receipt-v1" as const,
      repairId: corruptRepairPacket.repairId,
      reviewedVerdictHashes: [],
      addressedIssueIds: [],
      unresolvedIssueIds: [],
      revisedArtifactIds: [],
      effectiveChangeStatus: "changed" as const,
      revisionEvidence: [],
      stageLabel: "Research Contract",
      createdAt: "2026-08-29T13:01:00.000Z",
    };
    await fs.promises.mkdir(corruptRepairDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(
        corruptRepairPacketPath,
        JSON.stringify(corruptRepairPacket, null, 2),
        "utf8",
      ),
      fs.promises.writeFile(
        corruptRepairReceiptPath,
        JSON.stringify(corruptRepairReceipt, null, 2),
        "utf8",
      ),
    ]);
    await storage.saveSession(buildSession(
      corruptRepairSessionId,
      "researchTargetSignature_v1:corrupt-repair-target",
      {
        activeRepairPacket: corruptRepairPacket,
        activeRepairPacketPath: corruptRepairPacketPath,
        activeRepairReceipt: undefined,
        activeRepairReceiptPath: corruptRepairReceiptPath,
      },
    ));
    const afterCorruptRepairRecovery = await storage.getSession(corruptRepairSessionId);
    assert.equal(afterCorruptRepairRecovery.workflow.activeRepairPacket?.status, "active");
    assert.equal(afterCorruptRepairRecovery.workflow.activeRepairReceipt, undefined);

    const recoveryRaceId = `get-session-recovery-race-${Date.now()}`;
    const recoveryAcceptanceA = "researchTargetAcceptance_v1:recovery-race-a";
    const recoveryAcceptanceB = "researchTargetAcceptance_v1:recovery-race-b";
    const persistedRecoveryA = await storage.saveSession(buildSession(
      recoveryRaceId,
      "researchTargetSignature_v1:recovery-race-target",
      {
        stage: "final_report",
        researchTargetAcceptanceId: recoveryAcceptanceA,
        programExecutionEpoch: 1,
        finalReportJsonPath: "recovery-a/final-report.json",
        exportArtifact: {
          status: "pdf_generated",
          pdfPath: path.join(isolatedRoot, "missing-recovery-a-manuscript.pdf"),
        },
      },
    ));
    const recoveryBWriter = structuredClone(persistedRecoveryA);
    recoveryBWriter.workflow.stage = "idea_selected";
    recoveryBWriter.workflow.researchTargetAcceptanceId = recoveryAcceptanceB;
    recoveryBWriter.workflow.programExecutionEpoch = 2;
    recoveryBWriter.workflow.finalReportJsonPath = undefined;
    recoveryBWriter.workflow.exportArtifact = undefined;

    type MutableStorageRecoveryInternals = {
      reconcileSessionExportArtifact: (
        candidate: ResearchSession,
        persistChanges?: boolean,
      ) => Promise<ResearchSession>;
    };
    const mutableStorage = storage as unknown as MutableStorageRecoveryInternals;
    const reconcileSessionExportArtifact =
      mutableStorage.reconcileSessionExportArtifact.bind(storage);
    let notifyRecoveryEntered!: () => void;
    const recoveryEntered = new Promise<void>((resolve) => {
      notifyRecoveryEntered = resolve;
    });
    let releaseRecovery!: () => void;
    const recoveryReleased = new Promise<void>((resolve) => {
      releaseRecovery = resolve;
    });
    let recoveryBlocked = false;
    mutableStorage.reconcileSessionExportArtifact = async (candidate, persistChanges = true) => {
      if (candidate.id === recoveryRaceId && !recoveryBlocked) {
        recoveryBlocked = true;
        notifyRecoveryEntered();
        await recoveryReleased;
      }
      return reconcileSessionExportArtifact(candidate, persistChanges);
    };

    const staleRecoveryRead = storage.getSession(recoveryRaceId);
    await recoveryEntered;
    let acceptanceBSaveSettled = false;
    const acceptanceBSave = storage.saveSession(recoveryBWriter).finally(() => {
      acceptanceBSaveSettled = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const acceptanceBSaveWasSerialized = !acceptanceBSaveSettled;
    releaseRecovery();
    const [recoveredAcceptanceA, persistedRecoveryB] = await Promise.all([
      staleRecoveryRead,
      acceptanceBSave,
    ]);

    assert.equal(
      acceptanceBSaveWasSerialized,
      true,
      "a recovery read/write cycle must hold the same session queue as acceptance persistence",
    );
    assert.equal(recoveredAcceptanceA.workflow.researchTargetAcceptanceId, recoveryAcceptanceA);
    assert.equal(recoveredAcceptanceA.workflow.exportArtifact?.status, "pending");
    assert.equal(persistedRecoveryB.workflow.researchTargetAcceptanceId, recoveryAcceptanceB);
    const afterRecoveryRace = await storage.readSessionAuthorityRecord(recoveryRaceId);
    assert.equal(afterRecoveryRace.workflow.researchTargetAcceptanceId, recoveryAcceptanceB);
    assert.equal(afterRecoveryRace.workflow.programExecutionEpoch, 2);
    assert.equal(afterRecoveryRace.workflow.stage, "idea_selected");
    assert.equal(afterRecoveryRace.workflow.finalReportJsonPath, undefined);
    assert.equal(afterRecoveryRace.workflow.exportArtifact, undefined);
    assert.equal(
      afterRecoveryRace.workflowRevision,
      persistedRecoveryB.workflowRevision,
      "the stale recovery must not write after the newer acceptance revision",
    );
    assert.ok(
      (afterRecoveryRace.workflowRevision ?? 0) > (persistedRecoveryA.workflowRevision ?? 0),
      "the accepted Target must retain the newer server revision",
    );
    let nestedReadTimeout: NodeJS.Timeout | undefined;
    try {
      const nestedRecoveryRead = await Promise.race([
        storage.runSessionMutation(recoveryRaceId, () => storage.getSession(recoveryRaceId)),
        new Promise<never>((_resolve, reject) => {
          nestedReadTimeout = setTimeout(
            () => reject(new Error("nested getSession mutation deadlocked")),
            1_000,
          );
        }),
      ]);
      assert.equal(nestedRecoveryRead.workflow.researchTargetAcceptanceId, recoveryAcceptanceB);
    } finally {
      if (nestedReadTimeout) clearTimeout(nestedReadTimeout);
    }
  } finally {
    process.chdir(originalWorkingDirectory);
    await fs.promises.rm(isolatedRoot, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 100,
    }).catch(() => undefined);
  }
});

function generationRun(
  kind: ResearchWorkflowGenerationRunState["kind"],
  status: ResearchWorkflowGenerationRunState["status"],
): ResearchWorkflowGenerationRunState {
  return {
    id: "generation-run",
    kind,
    status,
    participantModelIds: ["test-chair"],
    chairAiModelId: "test-chair",
    startedAt: "2026-08-21T00:00:00.000Z",
    updatedAt: "2026-08-21T00:00:00.000Z",
  };
}

test("the literature-survey abort fuse survives persistence and cannot be rewound by a stale writer", () => {
  // normalizeWorkflow rebuilds the workflow field-by-field, so a counter it does not list is
  // dropped on every disk read and the fuse would silently re-arm on each load.
  assert.equal(
    normalizeWorkflow(workflow({ literatureSurveyAbortCount: 2 })).literatureSurveyAbortCount,
    2,
  );
  assert.equal(normalizeWorkflow(workflow({})).literatureSurveyAbortCount, 0);

  // A stale snapshot taken mid-survey budget cannot lower the spent count in either direction.
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ literatureSurveyAbortCount: 2, literatureSurveyRound: 1 }),
      workflow({ literatureSurveyAbortCount: 0, literatureSurveyRound: 1 }),
    ).literatureSurveyAbortCount,
    2,
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ literatureSurveyAbortCount: 0, literatureSurveyRound: 1 }),
      workflow({ literatureSurveyAbortCount: 2, literatureSurveyRound: 1 }),
    ).literatureSurveyAbortCount,
    2,
  );

  // The id scopes the counter, so it must survive persistence too: without it the junction
  // cannot tell whether a spent count belongs to the idea it is about to survey.
  assert.equal(
    normalizeWorkflow(workflow({ literatureSurveyAbortIdeaId: "idea-z" })).literatureSurveyAbortIdeaId,
    "idea-z",
  );
  assert.equal(normalizeWorkflow(workflow({})).literatureSurveyAbortIdeaId, undefined);

  // On an equal count a writer carrying no id must not clear it. An absent id would make the
  // next junction entry read the count as another idea's and reset it, disarming the fuse.
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ literatureSurveyAbortCount: 1, literatureSurveyAbortIdeaId: "idea-a", literatureSurveyRound: 1 }),
      workflow({ literatureSurveyAbortCount: 1, literatureSurveyRound: 1 }),
    ).literatureSurveyAbortIdeaId,
    "idea-a",
  );
  // A writer that does carry an id on an equal count still owns the scope.
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ literatureSurveyAbortCount: 1, literatureSurveyAbortIdeaId: "idea-a", literatureSurveyRound: 1 }),
      workflow({ literatureSurveyAbortCount: 1, literatureSurveyAbortIdeaId: "idea-b", literatureSurveyRound: 1 }),
    ).literatureSurveyAbortIdeaId,
    "idea-b",
  );
});

test("only an explicit survey restart or an accepted survey artifact re-arms the literature-abort fuse", () => {
  // The reset sites these exemptions serve are the fresh literature kickoff after topic
  // confirmation, the paper-style entry, and the forced-forward junction clears (saved
  // while the failed epoch's round is still 0). The operator rerun is deliberately not
  // among them: rerunning never resets a counter, so a rerun restarts the round budget
  // but carries the abort count forward, and success re-arms the fuse at commit time.
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ literatureSurveyAbortCount: 2, literatureSurveyRound: 1 }),
      workflow({ literatureSurveyAbortCount: 0, literatureSurveyRound: 0 }),
    ).literatureSurveyAbortCount,
    0,
    "every reset site also restarts the survey budget, which is what identifies the reset",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ literatureSurveyAbortCount: 2, literatureSurveyRound: 1 }),
      workflow({
        literatureSurveyAbortCount: 0,
        literatureSurveyRound: 2,
        literatureSurveyPdfPath: "/workspace/literature-survey/literature_survey.pdf",
        generationRun: generationRun("literature", "completed"),
      }),
    ).literatureSurveyAbortCount,
    0,
    "an accepted survey artifact legitimately re-arms the fuse for a later re-survey",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ literatureSurveyAbortCount: 2, literatureSurveyRound: 1 }),
      workflow({
        literatureSurveyAbortCount: 0,
        literatureSurveyRound: 2,
        literatureSurveyPdfPath: "/workspace/literature-survey/literature_survey.pdf",
        generationRun: generationRun("idea_generation", "completed"),
      }),
    ).literatureSurveyAbortCount,
    2,
    "a completed run of another kind is not a survey acceptance and must not re-arm the fuse",
  );
});

test("a program epoch advance carries a same-plan attempt reset through the monotonic merge", () => {
  // Every legitimate reset of programExecutionAttemptsTotal advances programExecutionEpoch
  // in the same write. Without the epoch, the plan-keyed merge erased same-plan resets
  // (Computation Review code_generation routing, the no-artifact recovery grant, operator
  // reruns) on the very next save, silently revoking the granted attempt.
  const base = { programExecutionPlanId: "plan-a", topProgramPlanId: "plan-a" };
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...base, programExecutionAttemptsTotal: 2, programExecutionEpoch: 1 }),
      workflow({ ...base, programExecutionAttemptsTotal: 0, programExecutionEpoch: 2 }),
    ).programExecutionAttemptsTotal,
    0,
    "a higher incoming epoch is authority: the same-plan reset must persist",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...base, programExecutionAttemptsTotal: 2, programExecutionEpoch: 2 }),
      workflow({ ...base, programExecutionAttemptsTotal: 0, programExecutionEpoch: 2 }),
    ).programExecutionAttemptsTotal,
    2,
    "an equal epoch is not a reset: the monotonic maximum must hold against stale writers",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...base, programExecutionAttemptsTotal: 2, programExecutionEpoch: 3 }),
      workflow({ ...base, programExecutionAttemptsTotal: 0, programExecutionEpoch: 2 }),
    ).programExecutionAttemptsTotal,
    2,
    "a stale writer with an older epoch cannot rewind the counter",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...base, programExecutionAttemptsTotal: 2, programExecutionEpoch: 3 }),
      workflow({ ...base, programExecutionAttemptsTotal: 0, programExecutionEpoch: 2 }),
    ).programExecutionEpoch,
    3,
    "the epoch itself is monotonic",
  );
  assert.equal(
    normalizeWorkflow(workflow({ programExecutionEpoch: 4 })).programExecutionEpoch,
    4,
    "the epoch survives normalization",
  );
});

test("normalizeWorkflow preserves well-formed reacquisitionRequests and drops malformed entries", () => {
  const normalized = normalizeWorkflow(workflow({
    dataIntakeValidation: {
      id: "div-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "ready_with_documented_limitations",
      summary: "One acquired payload lacks the contracted values.",
      validationRecords: [],
      issues: [],
      reacquisitionRequests: [
        { dataNeedId: "D2", reason: "The acquired payload does not contain the contracted values." },
        { dataNeedId: "", reason: "Missing identifier must be dropped." },
        { dataNeedId: "D3", reason: "" },
      ],
    } as unknown as ResearchWorkflowState["dataIntakeValidation"],
  }));
  assert.deepEqual(normalized.dataIntakeValidation?.reacquisitionRequests, [
    { dataNeedId: "D2", reason: "The acquired payload does not contain the contracted values." },
  ]);
});

test("a Data Intake Validation artifact without reacquisitionRequests still normalizes without the field", () => {
  const normalized = normalizeWorkflow(workflow({
    dataIntakeValidation: {
      id: "div-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      status: "ready_for_declared_scope",
      summary: "All contracted inputs validated.",
      validationRecords: [],
      issues: [],
    } as unknown as ResearchWorkflowState["dataIntakeValidation"],
  }));
  assert.ok(normalized.dataIntakeValidation);
  assert.equal(normalized.dataIntakeValidation?.reacquisitionRequests, undefined);
});

test("a repair context written by the engine survives the persistence rebuild", () => {
  // normalizeWorkflow rebuilds field by field with no spread, so a field it does not list
  // is dropped. normalizeSession runs on save as well as load, so an unlisted field never
  // reaches disk at all: the engine writes this one at eleven repair-routing sites and
  // reads it back into the regeneration prompts, and every one of those reads saw
  // undefined. A stage re-entered as a repair carried no statement of what it was
  // repairing. This pins the round trip alongside its already-listed sibling.
  assert.equal(
    normalizeWorkflow(workflow({ scientificRepairContext: "prior attempt failed its contract" }))
      .scientificRepairContext,
    "prior attempt failed its contract",
  );
  assert.equal(
    normalizeWorkflow(workflow({ researchTargetRepairContext: "target was not supportable" }))
      .researchTargetRepairContext,
    "target was not supportable",
  );
  // Absent stays absent, and a non-string is discarded rather than carried as a value the
  // prompt builders would render.
  assert.equal(normalizeWorkflow(workflow({})).scientificRepairContext, undefined);
  assert.equal(
    normalizeWorkflow(
      workflow({ scientificRepairContext: { note: "x" } as unknown as string }),
    ).scientificRepairContext,
    undefined,
  );
});

test("dual-axis selection, semantic Target identity, and post-Target Novelty authority survive reload losslessly", () => {
  const postTargetNoveltyAuthority = {
    authorityKind: "research_target_recheck" as const,
    researchTargetSignature: "scientificTargetIdentityProjection_v1:abc123",
    metadataIdentityScheme: "canonical_primary_identity_v1",
    metadataCandidateCount: 11,
    noveltyEvidenceLevel: "abstract_metadata_review_partial" as const,
    retrievalManifestStatus: "partial_failure" as const,
    providerFailureCount: 2,
    providerTruncationCount: 7,
    recommendedIdeaId: "idea-1",
    recommendedIdeaTitle: "Target",
    targetRecommendation: "advance" as const,
    unresolvedSearchGaps: ["One bounded provider gap."],
    riskAdvisories: [],
    obligationDisposition: [],
    obligationClosure: [],
  };
  const ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2" as const,
    selectionMode: "single" as const,
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Idea One",
    constituentIdeaIds: ["idea-1"],
    constituents: [{
      ideaId: "idea-1",
      ideaTitle: "Idea One",
      ideaSemanticSignature: "scientificTargetIdentityProjection_v1:def456",
      contribution: "Central contribution.",
      noveltyStatus: "provisionally_novel" as const,
      standaloneRecommendation: "advance" as const,
      synthesisEligibility: "constituent_eligible" as const,
      evidenceAnchorIdentifiers: [],
      riskAdvisories: [],
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      remainingRisk: "Bounded risk.",
    }],
    synergyIncrement: "No combination required.",
    minimalSufficiencyRationale: "The single candidate is sufficient.",
    antiBundlingRationale: "No bundle.",
    journalLevelPotential: "journal_candidate" as const,
    consolidatedNoveltyBoundary: "Bounded metadata review.",
    requiresConsolidatedNoveltyRecheck: false,
    selectionRationale: "Selected by dual-axis authority.",
  };
  const semanticProjection = {
    schemaVersion: "scientificTargetIdentityProjection_v1" as const,
    physicalSystem: "system",
    regime: "regime",
    researchQuestion: "question",
    primaryObservableOrEstimand: "observable",
    noveltyDeltaOverSource: "delta",
    allowedClaims: ["claim"],
    forbiddenClaims: ["overclaim"],
    centralDeliverable: "deliverable",
    minimalPublishableProject: "minimum",
    journalTargetClass: "specialized_article",
    loadBearingScientificInterpretation: {
      feasibilityVerdict: "plausible" as const,
      rationale: "routed",
      criticalDependencies: [{
        description: "central result",
        authorityStatus: "requires_new_derivation" as const,
        evidenceRoute: "derivation plan",
        failureConsequence: "target fails",
      }],
    },
  };
  const candidateNoveltyReuseReceipt = {
    schemaVersion: "candidateNoveltyReuseReceipt_v1" as const,
    candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:board",
    noveltyAuthorityVersion: "noveltyContextAuthority_v1:novelty",
    candidateIdeaId: "idea-1",
    candidateScientificTargetIdentityProjection: semanticProjection,
    candidateIdeaSemanticSignature: "scientificTargetIdentityProjection_v1:abc123",
    targetScientificTargetIdentityProjection: semanticProjection,
    targetScientificTargetIdentityHash: "scientificTargetIdentityProjection_v1:abc123",
    exactEquality: true as const,
  };
  const companionSection = {
    ideaId: "idea-2",
    ideaTitle: "Companion",
    ideaSemanticSignature: "scientificTargetIdentityProjection_v1:companion",
    standaloneRecommendation: "standalone_insufficient" as const,
    synthesisEligibility: "companion_only" as const,
    sectionScope: "Bounded robustness section.",
    scientificPurpose: "Supporting interpretation only.",
    incrementalCost: "One supporting calculation.",
    costJustification: "Reuses the central pipeline.",
    evidenceAnchorIdentifiers: [],
    riskAdvisories: [],
    prohibitedOverclaims: [],
    unresolvedObligations: [],
    removalTest: {
      centralQuestionUnchanged: true as const,
      primaryObservableUnchanged: true as const,
      centralClaimUnchanged: true as const,
      minimumEvidencePackageUnchanged: true as const,
      journalTargetClassUnchanged: true as const,
      rationale: "Removal leaves every central field unchanged.",
    },
  };
  const companionSectionBindings = [{
    schemaVersion: "companionSectionBinding_v1" as const,
    centrality: "non_central_companion" as const,
    excludedFromScientificTargetIdentityHash: true as const,
    excludedFromCriticalPath: true as const,
    section: companionSection,
    coverageFidelity: {
      schemaVersion: "companionCoverageFidelity_v1" as const,
      noveltyAuthorityVersion: "noveltyContextAuthority_v1:novelty",
      searchReliability: {
        retrievalManifestStatus: "partial_failure" as const,
        providerFailureCount: 2,
        providerTruncationCount: 7,
        consequenceForNoveltyClaim: "The bounded coverage gap remains explicit.",
      },
      unresolvedSearchGaps: ["One bounded provider gap."],
      candidateConstraints: companionSection,
      candidateConstraintsHash: createHash("sha256")
        .update(JSON.stringify(companionSection), "utf8")
        .digest("hex"),
    },
  }];
  const normalized = normalizeWorkflow(workflow({
    ideaSelectionContract,
    activeResearchTargetSemanticProjection: semanticProjection,
    activeResearchTargetScientificIdentityHash: "scientificTargetIdentityProjection_v1:abc123",
    activeResearchTargetSignature: "researchTargetSignature_v1:target",
    activeCandidateNoveltyReuseReceipt: candidateNoveltyReuseReceipt,
    claimEvidenceContract: {
      id: "cec-1",
      createdAt: "2026-08-23T00:00:00.000Z",
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Target",
      claimBoundarySummary: "Bounded.",
      noveltyEvidenceStatus: "abstract_metadata_reviewed_provisional_boundary",
      activeNoveltyObligations: [],
      archivalNoveltyObligations: [],
      noveltyRiskAdvisories: [],
      postTargetNoveltyAuthority,
      candidateNoveltyReuseReceipt,
      companionSectionBindings,
      companionEvidenceBindings: [{ ideaId: "idea-2", evidenceRequirementIds: ["E-COMP"] }],
      allowedClaims: [{
        id: "C1",
        statement: "The central result may be reported after validation.",
        evidenceIds: ["E1"],
        originCompanionIdeaIds: [],
        validationGate: "The central evidence passes.",
        manuscriptUse: "allowed_after_validation",
      }],
      forbiddenClaims: [],
      evidenceRequirements: [{
        id: "E1",
        claimIds: ["C1"],
        originCompanionIdeaIds: [],
        kind: "source",
        role: "load_bearing",
        description: "Central source authority.",
        status: "available",
        provenance: "Source Formula Ledger.",
        validationGate: "The source authority is verified.",
        nextStage: "Data-Need Check",
      }, {
        id: "E-COMP",
        claimIds: [],
        originCompanionIdeaIds: ["idea-2"],
        kind: "program",
        role: "supporting",
        description: "Bounded robustness appendix evidence.",
        status: "required",
        provenance: "Companion selection authority.",
        validationGate: "The appendix calculation is reproduced.",
        nextStage: "Calculation-Need Check",
      }],
      dataNeedPreview: ["Preserve central inputs."],
      derivationNeedPreview: ["Derive the central result."],
      programNeedPreview: ["Compute the central result."],
      journalEvidencePackage: ["Central result plus bounded appendix."],
      manuscriptRules: ["Keep the companion non-central."],
      stopConditions: ["Stop if central evidence fails."],
      repairRoutes: [],
      nextStageHandoff: ["Proceed to Data-Need Check."],
    },
  } as Partial<ResearchWorkflowState>));

  assert.deepEqual(normalized.ideaSelectionContract, ideaSelectionContract);
  assert.deepEqual(normalized.activeResearchTargetSemanticProjection, semanticProjection);
  assert.equal(normalized.activeResearchTargetScientificIdentityHash, "scientificTargetIdentityProjection_v1:abc123");
  assert.equal(normalized.activeResearchTargetSignature, "researchTargetSignature_v1:target");
  assert.deepEqual(normalized.activeCandidateNoveltyReuseReceipt, candidateNoveltyReuseReceipt);
  assert.deepEqual(
    normalized.claimEvidenceContract?.postTargetNoveltyAuthority,
    postTargetNoveltyAuthority,
  );
  assert.equal(
    normalized.claimEvidenceContract?.postTargetNoveltyAuthority?.providerTruncationCount,
    7,
  );
  assert.deepEqual(
    normalized.claimEvidenceContract?.candidateNoveltyReuseReceipt,
    candidateNoveltyReuseReceipt,
  );
  assert.deepEqual(
    normalized.claimEvidenceContract?.companionSectionBindings,
    companionSectionBindings,
  );
  assert.deepEqual(
    normalized.claimEvidenceContract?.companionEvidenceBindings,
    [{ ideaId: "idea-2", evidenceRequirementIds: ["E-COMP"] }],
  );
  const reloadedContract = normalized.claimEvidenceContract!;
  assert.deepEqual(
    validateResearchClaimEvidenceContractArtifactJson(
      reloadedContract as unknown as Record<string, unknown>,
      {
        selectedIdeaId: "idea-1",
        selectedIdeaTitle: "Target",
        noveltyEvidenceStatus: "abstract_metadata_reviewed_provisional_boundary",
        unresolvedNoveltyObligations: [],
        noveltyRiskAdvisories: [],
        postTargetNoveltyAuthority,
        candidateNoveltyReuseReceipt,
        companionSectionBindings,
      },
    ),
    [],
    "normalized/reloaded companion authority must pass the same exhaustive validator",
  );
  const hiddenAfterReload = structuredClone(reloadedContract) as unknown as Record<string, unknown>;
  (hiddenAfterReload.allowedClaims as Array<Record<string, unknown>>)[0]
    .evidenceIds = ["E1", "E-HIDDEN-COMP"];
  (hiddenAfterReload.evidenceRequirements as Array<Record<string, unknown>>).push({
    id: "E-HIDDEN-COMP",
    claimIds: ["C1"],
    originCompanionIdeaIds: [],
    kind: "review",
    role: "load_bearing",
    description: "Hidden authority from exact companion idea-2.",
    status: "required",
    provenance: "Companion selection authority.",
    validationGate: "The hidden evidence passes.",
    nextStage: "Evidence Synthesis",
  });
  assert.match(
    validateResearchClaimEvidenceContractArtifactJson(hiddenAfterReload, {
      selectedIdeaId: "idea-1",
      selectedIdeaTitle: "Target",
      noveltyEvidenceStatus: "abstract_metadata_reviewed_provisional_boundary",
      unresolvedNoveltyObligations: [],
      noveltyRiskAdvisories: [],
      postTargetNoveltyAuthority,
      candidateNoveltyReuseReceipt,
      companionSectionBindings,
    }).join(" "),
    /exactly names companion idea-2 without matching structured origin/,
    "reload must not normalize a hidden companion origin into valid central evidence",
  );
});

test("a fuse-reset epoch advance carries the stage-rerun re-arm through the monotonic merge", () => {
  // A kind that commits a completed generation run re-arms its stage-rerun fuse and
  // advances stageRerunFuseResetEpochs[kind] in the same write. Without the epoch, the
  // Math.max merge on counts alone revived the cleared fuse from any stale concurrent
  // snapshot, and every later call of the now-working kind kept receiving the
  // degraded-artifact directive.
  const target = { researchTargetContractPath: "contracts/target.json" };
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...target, stageRerunFailures: { program: 4 }, stageRerunFuseResetEpochs: {} }),
      workflow({ ...target, stageRerunFailures: {}, stageRerunFuseResetEpochs: { program: 1 } }),
    ).stageRerunFailures?.program,
    undefined,
    "a higher incoming reset epoch is authority: the committed re-arm must persist",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...target, stageRerunFailures: { program: 4 }, stageRerunFuseResetEpochs: { program: 1 } }),
      workflow({ ...target, stageRerunFailures: { program: 2 }, stageRerunFuseResetEpochs: { program: 1 } }),
    ).stageRerunFailures?.program,
    4,
    "equal epochs keep the conservative maximum against stale writers",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...target, stageRerunFailures: {}, stageRerunFuseResetEpochs: { program: 2 } }),
      workflow({ ...target, stageRerunFailures: { program: 4 }, stageRerunFuseResetEpochs: { program: 1 } }),
    ).stageRerunFailures?.program,
    undefined,
    "a stale writer with an older epoch cannot revive the cleared fuse",
  );
  assert.equal(
    mergeMonotonicWorkflowCounters(
      workflow({ ...target, stageRerunFailures: {}, stageRerunFuseResetEpochs: { program: 2 } }),
      workflow({ ...target, stageRerunFailures: { program: 4 }, stageRerunFuseResetEpochs: { program: 1 } }),
    ).stageRerunFuseResetEpochs?.program,
    2,
    "the reset epoch itself merges monotonically",
  );
});
