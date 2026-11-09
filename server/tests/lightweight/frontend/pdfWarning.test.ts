// M9 F1 (batch other-flow after M9): a reading version whose compile reported characters without a glyph stays
// available, and its card says which characters are missing from the PDF (the service view's latestWarning).
import assert from "node:assert/strict";
import test from "node:test";
import { lightweightPdfStatusLine } from "../../../../src/lightweight/projection.js";
import type { LightweightPdfView } from "../../../../src/lightweight/types.js";

test("M9 F1: the PDF status line of an available reading version names the characters missing from it", () => {
  const warning = "4 characters of the stage text have no glyph in the fonts of the reading version and are missing from its PDF: ⁂ (U+2042) ×4. The stage files keep them.";
  const available: LightweightPdfView = { status: "available", current: { attemptId: "attempt-1", pdfPath: "presentations/01-reference_intake/attempt-1/reading.pdf" },
    attempts: 1, job: null, latestError: null, latestWarning: warning };
  assert.equal(lightweightPdfStatusLine(available), `Reading version: available (${warning})`);
  assert.equal(lightweightPdfStatusLine({ ...available, latestWarning: null }), "Reading version: available");
  assert.equal(lightweightPdfStatusLine({ ...available, latestError: "XeLaTeX pass 1 ended with exit code 1." }),
    `Reading version: available (latest attempt failed: XeLaTeX pass 1 ended with exit code 1.; ${warning})`);
});
