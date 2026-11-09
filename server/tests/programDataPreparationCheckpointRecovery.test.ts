import assert from "node:assert/strict";
import test from "node:test";

import {
  completedProgramDataPreparationSupersedesTransportValidationCheckpoint,
  programDataPreparationSnapshotNeedsCompletion,
} from "../src/services/orchestrator.js";
import type { ResearchWorkflowState } from "../src/types.js";

function transportRepairWorkflow(): ResearchWorkflowState {
  return {
    stage: "data_intake_validation",
    generationRun: {
      id: "data-intake-run",
      kind: "data_intake_validation",
      status: "completed",
      startedAt: "2026-08-07T00:00:00.000Z",
      updatedAt: "2026-08-07T00:01:00.000Z",
      finishedAt: "2026-08-07T00:01:00.000Z",
      summary: "completed",
      issues: [],
    },
    dataIntakeValidation: {
      id: "validation",
      selectedIdeaId: "idea",
      selectedIdeaTitle: "Idea",
      summary: "Transport repair accepted.",
      status: "ready_with_documented_limitations",
      rowCount: 1,
      verifiedRowCount: 1,
      correctedRowCount: 0,
      rejectedRowCount: 0,
      validationRecords: [],
      acceptedDataNeedIds: ["D1"],
      unresolvedDataNeedIds: [],
      declaredScopeReady: true,
      loadBearingInputsReady: true,
      loadBearingUsabilityStatus: "ready",
      authorityChangeImpact: "transport_only",
      recommendedResumeStage: "program_data_preparation",
      supportingOrOptionalGaps: [],
      issues: [],
      repairRoute: "Program Data Preparation",
      nextStageRecommendation: "Rebuild Program Data Preparation.",
    },
    derivations: [{ id: "derivation", rank: 1 }],
    programPlans: [{ id: "current-plan", rank: 1 }],
    topProgramPlanId: "current-plan",
  } as ResearchWorkflowState;
}

test("a current completed Program Data Preparation supersedes a stale transport-validation checkpoint", () => {
  assert.equal(
    completedProgramDataPreparationSupersedesTransportValidationCheckpoint(
      transportRepairWorkflow(),
      { status: "ready_for_code_generation", programPlanId: "current-plan" },
    ),
    true,
  );
});

test("checkpoint recovery rejects stale or mismatched preparation artifacts", () => {
  const workflow = transportRepairWorkflow();
  assert.equal(
    completedProgramDataPreparationSupersedesTransportValidationCheckpoint(
      workflow,
      { status: "ready_for_code_generation", programPlanId: "superseded-plan" },
    ),
    false,
  );
  assert.equal(
    completedProgramDataPreparationSupersedesTransportValidationCheckpoint(
      workflow,
      { status: "needs_repair", programPlanId: "current-plan" },
    ),
    false,
  );
});

test("an interrupted Program Data Preparation snapshot retries before advancing", () => {
  assert.equal(programDataPreparationSnapshotNeedsCompletion({
    inputSnapshotExists: true,
    artifactExists: true,
    bindingManifestExists: true,
    codeHandoffExists: true,
    inputSnapshotMtimeMs: 200,
    artifactMtimeMs: 100,
  }), true);
  assert.equal(programDataPreparationSnapshotNeedsCompletion({
    inputSnapshotExists: true,
    artifactExists: true,
    bindingManifestExists: true,
    codeHandoffExists: true,
    inputSnapshotMtimeMs: 100,
    artifactMtimeMs: 200,
  }), false);
  assert.equal(programDataPreparationSnapshotNeedsCompletion({
    inputSnapshotExists: true,
    artifactExists: true,
    bindingManifestExists: false,
    codeHandoffExists: true,
  }), true);
});
