import assert from "node:assert/strict";
import test from "node:test";
import {
  MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS,
  MANUSCRIPT_REVIEW_ROUTE_MESSAGES,
  parseManuscriptReviewPrimaryRepairRoute,
  validateManuscriptReviewPrimaryRepairRoute,
} from "../src/services/manuscriptReviewRouting.js";

const validRoute = {
  target: "Research Contract",
  reason: "The current contribution no longer matches the accepted contract.",
  action: "Re-author the target and claim boundary from the review evidence.",
};

test("Manuscript Review repair targets follow the current merged workflow", () => {
  assert.ok(MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS.includes("Novelty Context Check"));
  assert.ok(MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS.includes("Derivation Execution"));
  assert.ok(MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS.includes("Program Execution"));
  assert.equal(MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS.includes("Code Generation"), false);
});

test("a non-journal-ready verdict accepts one complete canonical primary route", () => {
  assert.deepEqual(validateManuscriptReviewPrimaryRepairRoute(validRoute, true), []);
  assert.deepEqual(parseManuscriptReviewPrimaryRepairRoute(validRoute), validRoute);
});

test("a non-journal-ready verdict rejects missing, incomplete, or stale routes", () => {
  assert.deepEqual(validateManuscriptReviewPrimaryRepairRoute(null, true), [
    MANUSCRIPT_REVIEW_ROUTE_MESSAGES.requiredForNonJournalReady,
  ]);
  const issues = validateManuscriptReviewPrimaryRepairRoute(
    { target: "Code Generation", reason: "", action: "" },
    true,
  );
  assert.ok(issues.includes(
    MANUSCRIPT_REVIEW_ROUTE_MESSAGES.targetMustBeCanonical(MANUSCRIPT_REVIEW_ALLOWED_REPAIR_TARGET_LABELS),
  ));
  assert.ok(issues.includes(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.reasonRequired));
  assert.ok(issues.includes(MANUSCRIPT_REVIEW_ROUTE_MESSAGES.actionRequired));
});

test("a journal-ready verdict requires no repair route", () => {
  assert.deepEqual(validateManuscriptReviewPrimaryRepairRoute(null, false), []);
  assert.deepEqual(validateManuscriptReviewPrimaryRepairRoute(validRoute, false), [
    MANUSCRIPT_REVIEW_ROUTE_MESSAGES.mustBeNullForJournalReady,
  ]);
});
