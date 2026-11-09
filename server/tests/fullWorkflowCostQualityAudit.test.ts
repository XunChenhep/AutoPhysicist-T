import assert from "node:assert/strict";
import test from "node:test";
import {
  collectJournalFitReviewTransportConjunctIssues,
  parseJournalFitStatus,
} from "../src/services/journalFitReview.js";
import { expectedFinalReportAchievedLevel } from "../src/services/finalReport.js";
import { normalizeJournalFitReviewArtifact } from "../src/services/storage.js";
import type { ResearchJournalFitReviewArtifact } from "../src/types.js";

const readyManuscriptReview = { manuscriptReadiness: "journal_ready", allowedToProceed: true } as const;

function readyJournalReview(): Record<string, unknown> {
  return {
    status: "journal_ready",
    contractAlignmentStatus: "aligned",
    implementationValidityStatus: "validated",
    scientificContributionReadiness: "journal_sufficient",
    submissionBlockers: [],
    nextStageRecommendation: "Final Report",
  };
}

test("Journal-Fit rejects a negated or unknown explicit verdict despite permissive legacy flags", () => {
  for (const status of ["not_journal_ready", "not_submission_ready", "journal_ready_pending_validation", "blocked"]) {
    assert.equal(parseJournalFitStatus({ status, allowedJournalSubmission: true }), undefined, status);
  }
  assert.equal(parseJournalFitStatus({ allowedJournalSubmission: true }), "journal_ready");
  assert.equal(parseJournalFitStatus({ status: "internal_only", allowedJournalSubmission: true }), "internal_only");
});

test("Journal-Fit reports all known apply-time contradictions before another costly presentation or stage retry", () => {
  const artifact = {
    ...readyJournalReview(),
    contractAlignmentStatus: "failed",
    implementationValidityStatus: "unresolved",
    scientificContributionReadiness: "arxiv_only",
    submissionBlockers: ["An accepted validation remains open."],
    allowedArxivExport: false,
    nextStageRecommendation: "Manuscript Draft",
  };
  const issues = collectJournalFitReviewTransportConjunctIssues(artifact, {
    manuscriptReadiness: "internal_draft",
    allowedToProceed: false,
  });
  assert.equal(issues.length, 7);
  for (const field of ["ceiling", "contractAlignmentStatus", "implementationValidityStatus", "scientificContributionReadiness", "submissionBlockers", "allowedArxivExport", "nextStageRecommendation"]) {
    assert.ok(issues.some((issue) => issue.includes(field)), field);
  }
  assert.equal(artifact.implementationValidityStatus, "unresolved", "validation must not repair scientific judgments locally");
});

test("Journal-Fit allows conservative venue classification without converting unresolved evidence into readiness", () => {
  assert.deepEqual(collectJournalFitReviewTransportConjunctIssues(readyJournalReview(), readyManuscriptReview), []);
  assert.deepEqual(collectJournalFitReviewTransportConjunctIssues({
    ...readyJournalReview(),
    status: "internal_only",
    implementationValidityStatus: "failed",
    scientificContributionReadiness: "internal_only",
    submissionBlockers: ["Failed implementation evidence is not public-release authority."],
  }, readyManuscriptReview), []);
});

test("Journal-Fit diagnostic traversal preserves its bound blocker and forbids readiness upgrades", () => {
  const marker = "Exact target-bound diagnostic continuation receipt marker";
  const issues = collectJournalFitReviewTransportConjunctIssues(readyJournalReview(), readyManuscriptReview, marker);
  assert.equal(issues.length, 3);
  assert.ok(issues.some((issue) => issue.includes(marker)));
  assert.deepEqual(collectJournalFitReviewTransportConjunctIssues({
    ...readyJournalReview(),
    status: "internal_only",
    scientificContributionReadiness: "internal_only",
    submissionBlockers: [marker],
  }, readyManuscriptReview, marker), []);
});

test("Journal-Fit reload and Final Report preserve an explicit internal-only verdict over stale export flags", () => {
  const normalized = normalizeJournalFitReviewArtifact({
    ...readyJournalReview(),
    id: "conflicting-legacy-export-flags",
    createdAt: "2026-09-07T00:00:00.000Z",
    status: "internal_only",
    scientificContributionReadiness: "internal_only",
    allowedJournalSubmission: true,
    allowedArxivExport: true,
    submissionBlockers: ["Current evidence does not authorize public release."],
  } as ResearchJournalFitReviewArtifact);
  assert.ok(normalized);
  assert.equal(normalized.status, "internal_only");
  assert.equal(normalized.allowedJournalSubmission, false);
  assert.equal(normalized.allowedArxivExport, false);
  assert.equal(expectedFinalReportAchievedLevel(normalized), "internal_only");
  assert.deepEqual(normalized.submissionBlockers, ["Current evidence does not authorize public release."]);
});
