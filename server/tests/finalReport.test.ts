import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFinalReportWorkflowStatusSnapshot,
  expectedFinalReportAchievedLevel,
  materializeFinalReportArtifactJson,
  resolveFinalReportEngineEchoFields,
  validateFinalReportAuthorityEcho,
  validateFinalReportCompletionStatus,
  validateFinalReportStageEcho,
} from "../src/services/finalReport.js";
import { normalizeFinalReportArtifact } from "../src/services/storage.js";
import type {
  ResearchFinalReportArtifact,
  ResearchJournalFitReviewArtifact,
  ResearchWorkflowNavigatorProjection,
} from "../src/types.js";

const journalFitReview: ResearchJournalFitReviewArtifact = {
  id: "journal-fit-1",
  createdAt: "2026-08-05T00:00:00.000Z",
  status: "internal_only",
  recommendedTarget: "No current journal submission is recommended.",
  alternativeTargets: [],
  unsuitableTargets: ["Physical Review D"],
  fitRationale: "The contracted contribution was not completed.",
  requiredPositioning: ["Preserve the bounded conclusion."],
  risks: ["Do not upgrade the result."],
  contractAlignmentStatus: "materially_changed",
  implementationValidityStatus: "validated",
  scientificContributionReadiness: "internal_only",
  submissionBlockers: ["The Minimum Publishable Project was not met."],
  allowedToExport: true,
  allowedInternalExport: true,
  allowedArxivExport: false,
  allowedJournalSubmission: false,
  nextStageRecommendation: "Final Report",
};

const projection: ResearchWorkflowNavigatorProjection = {
  schemaVersion: "autophysicist-workflow-navigator-projection-v1",
  revision: 10,
  generatedAt: "2026-08-05T00:00:00.000Z",
  runtimeStage: "journal_fit_review",
  activeStageId: "journal_fit_review",
  nextStageId: "final_report",
  badge: "Journal-Fit Review",
  reason: "checkpoint",
  stages: [
    { id: "reference_intake", status: "done", statusLabel: "received" },
    { id: "data_auto_acquisition", status: "skipped", statusLabel: "skipped" },
    { id: "journal_fit_review", status: "current", statusLabel: "ready" },
    { id: "final_report", status: "upcoming", statusLabel: "waiting" },
  ],
  invariantIssues: [],
};

test("Final Report snapshot uses canonical operational stages without inventing retired sub-stages", () => {
  const snapshot = buildFinalReportWorkflowStatusSnapshot(projection, true);
  assert.deepEqual(snapshot.completedStages, [
    "Reference Intake",
    "Journal-Fit Review",
    "Final Report",
  ]);
  assert.deepEqual(snapshot.skippedStages, ["Data Auto Acquisition"]);
  assert.equal(snapshot.stageSummary.some((entry) => entry.label === "Code Generation"), false);
  assert.equal(snapshot.stageSummary.some((entry) => entry.label === "Export Paper"), false);
});

test("Final Report authority validation requires an exact Journal-Fit echo", () => {
  const artifact = {
    achievedLevel: "internal_only",
    contractAlignmentStatus: "materially_changed",
    implementationValidityStatus: "validated",
    scientificContributionReadiness: "internal_only",
    submissionBlockers: ["The Minimum Publishable Project was not met."],
  };
  assert.equal(expectedFinalReportAchievedLevel(journalFitReview), "internal_only");
  assert.deepEqual(validateFinalReportAuthorityEcho(artifact, journalFitReview), []);
  assert.match(
    validateFinalReportAuthorityEcho(
      { ...artifact, scientificContributionReadiness: "journal_sufficient" },
      journalFitReview,
    ).join(" "),
    /scientificContributionReadiness/,
  );
});

test("Final Report stage validation requires the exact canonical snapshot", () => {
  const snapshot = buildFinalReportWorkflowStatusSnapshot(projection, true);
  const artifact = {
    completedStages: snapshot.completedStages,
    skippedStages: snapshot.skippedStages,
    workflowStageSummary: snapshot.stageSummary,
  };
  assert.deepEqual(validateFinalReportStageEcho(artifact, snapshot), []);
  assert.match(
    validateFinalReportStageEcho(
      { ...artifact, completedStages: [...snapshot.completedStages, "Code Generation"] },
      snapshot,
    ).join(" "),
    /completedStages/,
  );
});

test("Final Report completion status reflects the canonical warning state", () => {
  assert.deepEqual(
    validateFinalReportCompletionStatus({ status: "completed_with_warnings" }, true),
    [],
  );
  assert.match(
    validateFinalReportCompletionStatus({ status: "completed" }, true).join(" "),
    /completed_with_warnings/,
  );
  assert.deepEqual(validateFinalReportCompletionStatus({ status: "completed" }, false), []);
});

test("Final Report persistence preserves final authority and makes warnings explicit", () => {
  const artifact: ResearchFinalReportArtifact = {
    id: "final-report-1",
    createdAt: "2026-08-05T00:00:00.000Z",
    status: "completed",
    achievedLevel: "internal_only",
    contractAlignmentStatus: "materially_changed",
    implementationValidityStatus: "validated",
    scientificContributionReadiness: "internal_only",
    submissionBlockers: ["The Minimum Publishable Project was not met."],
    summary: "The workflow completed but the manuscript remains internal.",
    completedStages: ["Reference Intake", "Journal-Fit Review", "Final Report"],
    skippedStages: ["Data Auto Acquisition"],
    workflowStageSummary: [
      {
        id: "reference_intake",
        label: "Reference Intake",
        status: "completed",
        statusLabel: "received",
      },
    ],
    keyArtifacts: ["final-report.pdf"],
    remainingWarnings: ["The Minimum Publishable Project was not met."],
    finalRecommendation: "Retarget the project before submission.",
  };
  const normalized = normalizeFinalReportArtifact(artifact);
  assert.equal(normalized?.status, "completed_with_warnings");
  assert.equal(normalized?.contractAlignmentStatus, "materially_changed");
  assert.equal(normalized?.implementationValidityStatus, "validated");
  assert.equal(normalized?.scientificContributionReadiness, "internal_only");
  assert.deepEqual(normalized?.submissionBlockers, artifact.submissionBlockers);
  assert.deepEqual(normalized?.skippedStages, artifact.skippedStages);
  assert.deepEqual(normalized?.workflowStageSummary, artifact.workflowStageSummary);
});

// ---------------------------------------------------------------------------------------
// Engine-injected echo fields (materializeArtifactJson hook) and the shared resolver.
// ---------------------------------------------------------------------------------------

function finalReportValidatorIssues(
  artifact: Record<string, unknown>,
  review: ResearchJournalFitReviewArtifact | undefined,
  snapshot: ReturnType<typeof buildFinalReportWorkflowStatusSnapshot>,
  canonicalWarningsExist: boolean,
): string[] {
  return [
    ...(review
      ? validateFinalReportAuthorityEcho(artifact, review)
      : String(artifact.achievedLevel ?? "").trim().toLowerCase() === "internal_only"
        ? []
        : ["achievedLevel must be internal_only because this run produced no Journal-Fit Review authority."]),
    ...validateFinalReportStageEcho(artifact, snapshot),
    ...validateFinalReportCompletionStatus(artifact, canonicalWarningsExist),
  ];
}

test("Final Report echo resolver reads every engine-owned value from the Journal-Fit Review and the snapshot", () => {
  const snapshot = buildFinalReportWorkflowStatusSnapshot(projection, true);
  const echo = resolveFinalReportEngineEchoFields({
    journalFitReview,
    workflowStatusSnapshot: snapshot,
    canonicalWarningsExist: true,
  });
  assert.deepEqual(echo, {
    status: "completed_with_warnings",
    achievedLevel: "internal_only",
    contractAlignmentStatus: "materially_changed",
    implementationValidityStatus: "validated",
    scientificContributionReadiness: "internal_only",
    submissionBlockers: ["The Minimum Publishable Project was not met."],
    completedStages: snapshot.completedStages,
    skippedStages: snapshot.skippedStages,
    workflowStageSummary: snapshot.stageSummary,
  });
  const journalReadyEcho = resolveFinalReportEngineEchoFields({
    journalFitReview: { ...journalFitReview, allowedArxivExport: true, allowedJournalSubmission: true },
    workflowStatusSnapshot: snapshot,
    canonicalWarningsExist: false,
  });
  assert.equal(journalReadyEcho.status, "completed");
  assert.equal(journalReadyEcho.achievedLevel, "journal_ready");
  const noReviewEcho = resolveFinalReportEngineEchoFields({
    workflowStatusSnapshot: buildFinalReportWorkflowStatusSnapshot(projection, false),
    canonicalWarningsExist: true,
  });
  assert.equal(noReviewEcho.achievedLevel, "internal_only");
  for (const field of [
    "contractAlignmentStatus",
    "implementationValidityStatus",
    "scientificContributionReadiness",
    "submissionBlockers",
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(noReviewEcho, field), false, `${field} is API-authored without a review`);
  }
});

test("Final Report materialization injects status and lists unconditionally and the enumerations only when empty", () => {
  const snapshot = buildFinalReportWorkflowStatusSnapshot(projection, true);
  const echo = resolveFinalReportEngineEchoFields({
    journalFitReview,
    workflowStatusSnapshot: snapshot,
    canonicalWarningsExist: true,
  });
  // The recorded failure shape: everything right except the status the API guessed.
  const statusOnly: Record<string, unknown> = {
    status: "completed",
    achievedLevel: "internal_only",
    contractAlignmentStatus: "materially_changed",
    implementationValidityStatus: "validated",
    scientificContributionReadiness: "internal_only",
    submissionBlockers: ["The Minimum Publishable Project was not met."],
    completedStages: snapshot.completedStages,
    skippedStages: snapshot.skippedStages,
    workflowStageSummary: snapshot.stageSummary,
    summary: "Authored summary.",
    finalRecommendation: "Authored recommendation.",
  };
  assert.ok(finalReportValidatorIssues(statusOnly, journalFitReview, snapshot, true).length > 0);
  const frozen = structuredClone(statusOnly);
  const materialized = materializeFinalReportArtifactJson(statusOnly, echo);
  assert.deepEqual(materialized.issues, []);
  assert.deepEqual(statusOnly, frozen, "the API-authored artifact is never mutated");
  assert.equal(materialized.artifactJson.status, "completed_with_warnings");
  assert.equal(materialized.artifactJson.summary, "Authored summary.");
  assert.deepEqual(finalReportValidatorIssues(materialized.artifactJson, journalFitReview, snapshot, true), []);

  // Empty enumerations and wrong lists are filled from the engine values.
  const empty: Record<string, unknown> = {
    status: "",
    achievedLevel: "",
    implementationValidityStatus: "   ",
    submissionBlockers: [],
    completedStages: ["Code Generation"],
    skippedStages: [],
    workflowStageSummary: [{ id: "reference_intake" }],
    summary: "Authored summary.",
    finalRecommendation: "Authored recommendation.",
  };
  const filled = materializeFinalReportArtifactJson(empty, echo).artifactJson;
  assert.equal(filled.achievedLevel, "internal_only");
  assert.equal(filled.contractAlignmentStatus, "materially_changed");
  assert.equal(filled.implementationValidityStatus, "validated");
  assert.equal(filled.scientificContributionReadiness, "internal_only");
  assert.deepEqual(filled.submissionBlockers, ["The Minimum Publishable Project was not met."]);
  assert.deepEqual(filled.completedStages, snapshot.completedStages);
  assert.deepEqual(filled.skippedStages, snapshot.skippedStages);
  assert.deepEqual(filled.workflowStageSummary, snapshot.stageSummary);
  assert.deepEqual(finalReportValidatorIssues(filled, journalFitReview, snapshot, true), []);

  // A written disagreement with the review is left as authored and stays a defect.
  const disagreeing = materializeFinalReportArtifactJson(
    { ...statusOnly, achievedLevel: "journal_ready", scientificContributionReadiness: "journal_sufficient" },
    echo,
  ).artifactJson;
  assert.equal(disagreeing.achievedLevel, "journal_ready");
  assert.equal(disagreeing.scientificContributionReadiness, "journal_sufficient");
  const disagreementIssues = finalReportValidatorIssues(disagreeing, journalFitReview, snapshot, true);
  assert.match(disagreementIssues.join(" "), /achievedLevel must copy Journal-Fit Review value internal_only/);
  assert.match(disagreementIssues.join(" "), /scientificContributionReadiness must copy Journal-Fit Review value internal_only/);
  assert.equal(disagreementIssues.length, 2);
});

test("Final Report materialization without a Journal-Fit Review echoes only internal_only and leaves the other judgments to the API", () => {
  const snapshot = buildFinalReportWorkflowStatusSnapshot(projection, false);
  const echo = resolveFinalReportEngineEchoFields({
    workflowStatusSnapshot: snapshot,
    canonicalWarningsExist: true,
  });
  const authored: Record<string, unknown> = {
    status: "completed",
    contractAlignmentStatus: "failed",
    submissionBlockers: ["The run stopped before Manuscript Review."],
    completedStages: [],
    skippedStages: [],
    workflowStageSummary: [],
  };
  const accepted = materializeFinalReportArtifactJson(authored, echo).artifactJson;
  assert.equal(accepted.status, "completed_with_warnings");
  assert.equal(accepted.achievedLevel, "internal_only");
  assert.equal(accepted.contractAlignmentStatus, "failed", "an API-authored judgment is kept");
  assert.equal(Object.prototype.hasOwnProperty.call(accepted, "implementationValidityStatus"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(accepted, "scientificContributionReadiness"), false);
  assert.deepEqual(accepted.submissionBlockers, ["The run stopped before Manuscript Review."], "API-authored blockers stay");
  assert.deepEqual(accepted.completedStages, snapshot.completedStages);
  assert.deepEqual(finalReportValidatorIssues(accepted, undefined, snapshot, true), []);
  // A level the API asserted without a review is left as authored and stays a defect.
  const asserted = materializeFinalReportArtifactJson({ ...authored, achievedLevel: "arxiv_ready" }, echo).artifactJson;
  assert.equal(asserted.achievedLevel, "arxiv_ready");
  assert.deepEqual(finalReportValidatorIssues(asserted, undefined, snapshot, true), [
    "achievedLevel must be internal_only because this run produced no Journal-Fit Review authority.",
  ]);
});
