import assert from "node:assert/strict";
import test from "node:test";
import {
  auditManuscriptFigureDisposition,
  parseManuscriptFigureDisposition,
} from "../src/services/manuscriptFigureDisposition.js";

test("accepts one API-authored disposition for every generated figure", () => {
  const audit = auditManuscriptFigureDisposition(
    [
      "figures/main_result.pdf",
      "figures/robustness_summary.pdf",
    ],
    [
      {
        file: "program/figures/main_result.pdf",
        disposition: "main_text",
        rationale: "Carries the central result.",
      },
      {
        file: "figures/robustness_summary.pdf",
        disposition: "omitted",
        rationale: "The review found that this diagnostic does not support a surviving claim.",
      },
    ],
  );

  assert.deepEqual(audit.issues, []);
  assert.equal(audit.entries.length, 2);
  assert.deepEqual(audit.missingFigureFiles, []);
});

test("reports a generated figure that the API did not classify", () => {
  const audit = auditManuscriptFigureDisposition(
    [
      "figures/main_result.pdf",
      "figures/robustness_summary.pdf",
    ],
    [
      {
        file: "figures/main_result.pdf",
        disposition: "main_text",
        rationale: "Carries the central result.",
      },
    ],
  );

  assert.deepEqual(audit.missingFigureFiles, ["figures/robustness_summary.pdf"]);
  assert.match(audit.issues.join("\n"), /does not classify every generated figure/);
});

test("normalizes only structure and preserves the API-authored rationale", () => {
  const rationale = "  Keep this exact scientific rationale.  ";
  const entries = parseManuscriptFigureDisposition([
    {
      file: " figures/result.pdf ",
      disposition: "MAIN_TEXT",
      rationale,
    },
    {
      file: "figures/invalid.pdf",
      disposition: "unknown",
      rationale: "Invalid structural label.",
    },
  ]);

  assert.deepEqual(entries, [
    {
      file: "figures/result.pdf",
      disposition: "main_text",
      rationale: rationale.trim(),
    },
  ]);
});
