import assert from "node:assert/strict";
import test from "node:test";
import {
  collectManuscriptReviewTransportConjunctIssues,
  parseJournalLevelGateStatus,
  parseManuscriptReadinessValue,
} from "../src/services/orchestrator.js";
import { normalizeJournalFitReviewArtifact } from "../src/services/storage.js";
import { parseJournalFitStatus } from "../src/services/journalFitReview.js";

for (const value of [
  "not_journal_ready", "not_submission_ready", "journal_ready_pending_validation",
  "not_arxiv_ready", "journal_ready_if_repaired", "failed_journal_ready",
]) {
  test(`readiness never upgrades the non-enum value ${value}`, () => {
    assert.equal(parseManuscriptReadinessValue(value), undefined);
    assert.equal(parseJournalLevelGateStatus(value), undefined);
    const issues = collectManuscriptReviewTransportConjunctIssues({
      allowedToProceed: false, manuscriptReadiness: value, journalLevelStatus: value,
      primaryRepairRoute: { target: "Manuscript Draft", reason: "Unresolved checks", action: "Revise manuscript" },
      nextStageRecommendation: "Manuscript Draft",
    }, undefined);
    assert.ok(issues.some((issue) => issue.includes("journalLevelStatus")));
  });
}

test("readiness aliases normalize spelling without interpreting conditional prose", () => {
  assert.equal(parseManuscriptReadinessValue("Journal Ready"), "journal_ready");
  assert.equal(parseManuscriptReadinessValue("arxiv-ready"), "arxiv_ready");
  assert.equal(parseManuscriptReadinessValue("internal_draft"), "internal_draft");
  assert.equal(parseJournalLevelGateStatus("minor-revision"), "minor_revision");
  assert.equal(parseJournalLevelGateStatus("needs_repair"), "needs_repair");
});

for (const status of ["internal_only", "arxiv_ready", "not_journal_ready"]) {
  test(`persisted status ${status} cannot be overruled by a stale export flag`, () => {
    const normalized = normalizeJournalFitReviewArtifact({
      status, allowedJournalSubmission: true, allowedArxivExport: true,
    } as never);
    assert.equal(normalized?.status, status === "arxiv_ready" ? "arxiv_ready" : "internal_only");
    assert.equal(normalized?.allowedJournalSubmission, false);
    assert.equal(normalized?.allowedArxivExport, status === "arxiv_ready");
  });
}

test("legacy Journal-Fit export flags are usable only when no status was supplied", () => {
  assert.equal(normalizeJournalFitReviewArtifact({ allowedJournalSubmission: true } as never)?.status, "journal_ready");
});

test("malformed explicit status and object prototype names are not legacy readiness", () => {
  for (const status of ["__proto__", "constructor", "toString", "", null, 1, true, []]) {
    assert.equal(parseJournalFitStatus({ status, allowedJournalSubmission: true }), undefined);
    assert.equal(normalizeJournalFitReviewArtifact({ status, allowedJournalSubmission: true } as never)?.status,
      "internal_only");
  }
});
