import assert from "node:assert/strict";
import test from "node:test";
import {
  getJournalFitReadinessCeiling,
  validateJournalFitReadinessCeiling,
} from "../src/services/journalFitReview.js";
import { normalizeJournalFitReviewArtifact } from "../src/services/storage.js";
import type { ResearchJournalFitReviewArtifact } from "../src/types.js";

test("journal-ready Manuscript Review permits journal-ready classification only when proceeding is allowed", () => {
  assert.equal(
    getJournalFitReadinessCeiling({
      manuscriptReadiness: "journal_ready",
      allowedToProceed: true,
    }),
    "journal_ready",
  );
  assert.equal(
    getJournalFitReadinessCeiling({
      manuscriptReadiness: "journal_ready",
      allowedToProceed: false,
    }),
    "arxiv_ready",
  );
});

test("arXiv and internal Manuscript Review verdicts set matching Journal-Fit ceilings", () => {
  assert.equal(
    getJournalFitReadinessCeiling({
      manuscriptReadiness: "arxiv_ready",
      allowedToProceed: true,
    }),
    "arxiv_ready",
  );
  assert.equal(
    getJournalFitReadinessCeiling({
      manuscriptReadiness: "internal_draft",
      allowedToProceed: false,
    }),
    "internal_only",
  );
});

test("Journal-Fit may downgrade but cannot silently upgrade Manuscript Review readiness", () => {
  assert.deepEqual(
    validateJournalFitReadinessCeiling("internal_only", {
      manuscriptReadiness: "journal_ready",
      allowedToProceed: true,
    }),
    [],
  );
  assert.deepEqual(
    validateJournalFitReadinessCeiling("arxiv_ready", {
      manuscriptReadiness: "arxiv_ready",
      allowedToProceed: true,
    }),
    [],
  );
  assert.match(
    validateJournalFitReadinessCeiling("journal_ready", {
      manuscriptReadiness: "arxiv_ready",
      allowedToProceed: true,
    }).join(" "),
    /exceeds the accepted Manuscript Review readiness ceiling arxiv_ready/,
  );
  assert.match(
    validateJournalFitReadinessCeiling("arxiv_ready", {
      manuscriptReadiness: "internal_draft",
      allowedToProceed: false,
    }).join(" "),
    /exceeds the accepted Manuscript Review readiness ceiling internal_only/,
  );
});

test("Journal-Fit persistence preserves the API-authored readiness evidence", () => {
  const artifact: ResearchJournalFitReviewArtifact = {
    id: "journal-fit-1",
    createdAt: "2026-08-05T00:00:00.000Z",
    status: "internal_only",
    recommendedTarget: "No current journal submission is recommended.",
    alternativeTargets: [],
    unsuitableTargets: ["A journal is unsuitable in the present form."],
    fitRationale: "The accepted scientific target was not achieved.",
    requiredPositioning: ["Retarget before reconsidering venue fit."],
    risks: ["The surviving contribution lacks a current novelty boundary."],
    contractAlignmentStatus: "materially_changed",
    implementationValidityStatus: "validated",
    scientificContributionReadiness: "internal_only",
    submissionBlockers: [
      "The Minimum Publishable Project was not met.",
      "The replacement contribution has not been novelty checked.",
    ],
    allowedToExport: true,
    allowedInternalExport: true,
    allowedArxivExport: false,
    allowedJournalSubmission: false,
    nextStageRecommendation: "Final Report",
  };

  const normalized = normalizeJournalFitReviewArtifact(artifact);

  assert.ok(normalized);
  assert.equal(normalized.contractAlignmentStatus, "materially_changed");
  assert.equal(normalized.implementationValidityStatus, "validated");
  assert.equal(normalized.scientificContributionReadiness, "internal_only");
  assert.deepEqual(normalized.submissionBlockers, artifact.submissionBlockers);
});
