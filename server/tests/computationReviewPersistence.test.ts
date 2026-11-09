import assert from "node:assert/strict";
import test from "node:test";
import {
  recoveredComputationReviewMatchesCurrentExecution,
  resolveComputationReviewRerunTarget,
  resolveProgramExecutionTerminalStatus,
} from "../src/services/orchestrator.js";
import { normalizeComputationReviewArtifactForPersistence } from "../src/services/storage.js";
import type { ResearchComputationReviewArtifact } from "../src/types.js";

test("a recovered computation review must postdate the current execution", () => {
  const topProgram = { id: "program-1" };
  const currentRun = {
    programId: "program-1",
    startedAt: "2026-08-07T03:04:05.000Z",
    finishedAt: "2026-08-07T03:04:10.000Z",
  };

  assert.equal(
    recoveredComputationReviewMatchesCurrentExecution(
      {
        programId: "program-1",
        checkedAt: "2026-08-07T03:03:59.000Z",
      },
      topProgram,
      currentRun,
    ),
    false,
  );
  assert.equal(
    recoveredComputationReviewMatchesCurrentExecution(
      {
        programId: "program-1",
        checkedAt: "2026-08-07T03:04:11.000Z",
      },
      topProgram,
      currentRun,
    ),
    true,
  );
  assert.equal(
    recoveredComputationReviewMatchesCurrentExecution(
      {
        programId: "program-2",
        checkedAt: "2026-08-07T03:04:11.000Z",
      },
      topProgram,
      currentRun,
    ),
    false,
  );
});

test("Computation Review retry reruns execution until a current review exists", () => {
  assert.equal(resolveComputationReviewRerunTarget(undefined), "program_execution");
  assert.equal(resolveComputationReviewRerunTarget({ id: "review-1" }), "computation_review");
});

test("runtime completion remains distinct from API-reviewed scientific output sufficiency", () => {
  assert.equal(resolveProgramExecutionTerminalStatus(false, 0), "completed");
  assert.equal(resolveProgramExecutionTerminalStatus(false, 1), "failed");
  assert.equal(resolveProgramExecutionTerminalStatus(true, 0), "stopped");
});

test("computation review persistence preserves the complete API-authored audit and route", () => {
  const artifact: ResearchComputationReviewArtifact = {
    id: "review-1",
    checkedAt: "2026-07-23T10:00:00.000Z",
    status: "needs_repair",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Selected target",
    programId: "program-1",
    programTitle: "Numerical program",
    summary: "The implementation is valid but the minimum publishable project is not yet met.",
    checkedOutputs: ["results.json"],
    missingOutputs: [],
    passedChecks: ["Execution completed."],
    failedChecks: ["The central quantitative consequence is missing."],
    supplementalComputations: ["Evaluate the named consequence metric."],
    allowedEvidence: ["Use the reproduced numerical closure test."],
    forbiddenClaims: ["Do not claim a global endpoint."],
    manuscriptUse: ["Report the bounded negative result."],
    journalLevelStatus: "needs_repair",
    journalLevelIssues: ["Result-level novelty is incomplete."],
    requiredJournalActions: ["Repair the program plan."],
    journalLevelChecks: ["Named source claim reassessed."],
    preRegistrationAudit: ["Primary test was declared upstream."],
    figureAudit: [
      {
        path: "figures/result.pdf",
        pdfIntegrityStatus: "valid",
        structuredEvidenceStatus: "present",
        directVisualInspectionStatus: "inspected",
        manuscriptReadiness: "needs_revision",
        notes: ["Legend overlaps one data point."],
      },
    ],
    visualInspectionLimitations: ["Only the first page was rendered."],
    contractCriteriaAudit: [
      {
        criterionId: "C1",
        criterion: "Reassess the named source claim.",
        status: "partially_met",
        evidence: ["results.json"],
        consequence: "Programming Plan repair is required.",
      },
    ],
    centralClaimStatus: "preserved",
    minimumPublishableProjectStatus: "not_met_repairable",
    implementationValidityStatus: "validated",
    negativeResultStatus: "scientifically_interpretable",
    scopeChangeRequired: false,
    blockingFailure: true,
    repairRoute: "programming_plan",
    repairAttempt: 7,
    maxRepairAttempts: 7,
    forcedProceedAfterMaxRepairs: false,
    allowedToProceed: false,
    artifactReadiness: "needs_program_repair",
    projectPublicationReadiness: "needs_repair",
    nextStageRecommendation: "Return to Programming Plan.",
  };

  const normalized = normalizeComputationReviewArtifactForPersistence(artifact);

  assert.ok(normalized);
  assert.deepEqual(normalized.figureAudit, artifact.figureAudit);
  assert.deepEqual(normalized.visualInspectionLimitations, artifact.visualInspectionLimitations);
  assert.deepEqual(normalized.contractCriteriaAudit, artifact.contractCriteriaAudit);
  assert.equal(normalized.centralClaimStatus, "preserved");
  assert.equal(normalized.minimumPublishableProjectStatus, "not_met_repairable");
  assert.equal(normalized.implementationValidityStatus, "validated");
  assert.equal(normalized.negativeResultStatus, "scientifically_interpretable");
  assert.equal(normalized.scopeChangeRequired, false);
  assert.equal(normalized.blockingFailure, true);
  assert.equal(normalized.repairRoute, "programming_plan");
  assert.equal(normalized.repairAttempt, 1);
  assert.equal(normalized.maxRepairAttempts, 1);
  assert.equal(normalized.forcedProceedAfterMaxRepairs, false);
});
