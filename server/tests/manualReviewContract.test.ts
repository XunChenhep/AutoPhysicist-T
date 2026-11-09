import assert from "node:assert/strict";
import test from "node:test";
import {
  WorkflowArtifactContractError,
  collectJournalFitReviewEvidenceSchemaIssues,
  collectManuscriptReviewEvidenceSchemaIssues,
  hasBlockingManuscriptRefereeFinding,
  requireWorkflowArtifactEnumValue,
  workflowGenerationNeedsRetry,
} from "../src/services/manualReviewContract.js";

const allowedRepairTargets = ["Manuscript Draft", "Program Execution"] as const;

function completeEvidenceArrays(): Record<string, unknown> {
  return {
    passedChecks: ["The manuscript evidence was checked."],
    issues: [],
    failedChecks: [],
    refereeFindings: [],
    requiredActions: [],
    journalLevelIssues: [],
    requiredJournalActions: [],
    journalLevelChecks: [],
  };
}

test("review enum validation uses a typed contract error", () => {
  assert.equal(
    requireWorkflowArtifactEnumValue("clean", ["passed_clean"] as const, "status", {
      clean: "passed_clean",
    }),
    "passed_clean",
  );
  assert.throws(
    () => requireWorkflowArtifactEnumValue("invented", ["passed_clean"] as const, "status"),
    WorkflowArtifactContractError,
  );
});

test("blocking and major referee findings prevent a clean manuscript gate", () => {
  assert.equal(hasBlockingManuscriptRefereeFinding([{ severity: "minor" }]), false);
  assert.equal(hasBlockingManuscriptRefereeFinding([{ severity: "observation" }]), false);
  assert.equal(hasBlockingManuscriptRefereeFinding([{ severity: "major" }]), true);
  assert.equal(hasBlockingManuscriptRefereeFinding([{ severity: "blocking" }]), true);
});

test("Manuscript Review evidence arrays are explicit and fail closed", () => {
  assert.deepEqual(
    collectManuscriptReviewEvidenceSchemaIssues(completeEvidenceArrays(), allowedRepairTargets),
    [],
  );
  assert.match(
    collectManuscriptReviewEvidenceSchemaIssues(
      { ...completeEvidenceArrays(), failedChecks: undefined },
      allowedRepairTargets,
    ).join(" "),
    /failedChecks must be an explicit array/,
  );
  assert.match(
    collectManuscriptReviewEvidenceSchemaIssues(
      { ...completeEvidenceArrays(), journalLevelIssues: "none" },
      allowedRepairTargets,
    ).join(" "),
    /journalLevelIssues must be an explicit array/,
  );
  assert.match(
    collectManuscriptReviewEvidenceSchemaIssues(
      { ...completeEvidenceArrays(), refereeFindings: ["major problem"] },
      allowedRepairTargets,
    ).join(" "),
    /refereeFindings\[0\] must be a JSON object/,
  );
});

test("major Manuscript Review findings require actionable canonical repair routing", () => {
  const malformedMajor = {
    ...completeEvidenceArrays(),
    refereeFindings: [{
      severity: "major",
      category: "methodology",
      location: "Section 3",
      finding: "The convergence check is missing.",
      requiredAction: "",
      repairTarget: "",
    }],
  };
  const missingActionIssues = collectManuscriptReviewEvidenceSchemaIssues(
    malformedMajor,
    allowedRepairTargets,
  ).join(" ");
  assert.match(missingActionIssues, /requiredAction must be non-empty for major/);
  assert.match(missingActionIssues, /repairTarget must be non-empty for major/);

  const invalidTargetIssues = collectManuscriptReviewEvidenceSchemaIssues(
    {
      ...malformedMajor,
      refereeFindings: [{
        ...(malformedMajor.refereeFindings as Array<Record<string, unknown>>)[0],
        requiredAction: "Run the registered convergence study.",
        repairTarget: "Imaginary Stage",
      }],
    },
    allowedRepairTargets,
  ).join(" ");
  assert.match(invalidTargetIssues, /one current canonical repair target/);
});

test("Journal-Fit Review requires explicit well-formed submission blockers", () => {
  assert.deepEqual(collectJournalFitReviewEvidenceSchemaIssues({ submissionBlockers: [] }), []);
  assert.match(
    collectJournalFitReviewEvidenceSchemaIssues({}).join(" "),
    /submissionBlockers must be an explicit array/,
  );
  assert.match(
    collectJournalFitReviewEvidenceSchemaIssues({ submissionBlockers: ["valid", 7] }).join(" "),
    /submissionBlockers\[1\] must be a non-empty string/,
  );
});

test("retry detection is exact to both failed status and generation kind", () => {
  const failedJournalFit = {
    id: "run-1",
    kind: "journal_fit_review" as const,
    status: "failed" as const,
    participantModelIds: ["model"],
    startedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  assert.equal(workflowGenerationNeedsRetry(failedJournalFit, "journal_fit_review"), true);
  assert.equal(workflowGenerationNeedsRetry(failedJournalFit, "final_report"), false);
  assert.equal(
    workflowGenerationNeedsRetry({ ...failedJournalFit, status: "completed" }, "journal_fit_review"),
    false,
  );
  assert.equal(
    workflowGenerationNeedsRetry({ ...failedJournalFit, status: "stopped" }, "journal_fit_review"),
    true,
  );
});
