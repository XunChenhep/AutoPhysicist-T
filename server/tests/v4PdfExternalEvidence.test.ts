import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { preparePdfExternalEvidence } from "../src/v4/pdfExternalEvidence.js";
const bytes = Buffer.from("%PDF-test-fixture-not-a-valid-PDF-or-visual-QA");
const input = { category: "literature_document", title: "Exact title χ₆", sourceUrl: "https://example.invalid/paper.pdf",
  observedAt: "2026-09-08T12:00:00Z", accessLevel: "full_text", fileName: "paper.pdf", mediaType: "application/pdf", contentBase64: bytes.toString("base64") };
const extractor = { version: "test-only-pdf-extractor", extract: async () => [{ pageNumber: 1, text: "Printed x² and μ_B." }, { pageNumber: 2, text: "" }] };
test("external PDF: uploaded bytes and server extraction are bound, not upgraded to visual/data/search validation", async () => {
  const record = await preparePdfExternalEvidence(input, { pdfExtractor: extractor });
  assert.equal(record.schemaVersion, "v4-operator-evidence-record-v1");
  assert.equal(record.category, input.category); assert.equal(record.title, input.title); assert.equal(record.sourceUrl, input.sourceUrl);
  assert.equal(record.contentBase64, input.contentBase64);
  assert.equal(record.rawSha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(record.text, "Printed x² and μ_B.\n\f\n");
  assert.equal(record.liveRetrievalByApplication, false);
  const extraction = record.extraction as Record<string, unknown>;
  assert.equal(extraction.representation, "pdf_text"); assert.equal(extraction.visualInspectionPerformed, false); assert.equal(extraction.pageCount, 2);
  assert(!Object.hasOwn(record, "sourceScopeSha256"), "an external PDF never replaces the research Source scope");
});
test("external PDF: client hashes/receipts, numeric status, local/credential URLs and bad types are rejected before extraction", async () => {
  let calls = 0; const tracked = { ...extractor, extract: async () => { calls++; return extractor.extract(); } };
  for (const patch of [{ extraction: {} }, { rawSha256: "a".repeat(64) }, { acquisition: "engine_observed" }, { category: "dataset" }, { category: "literature_search" },
    { accessLevel: "numeric_payload" }, { sourceUrl: "file:///private" }, { sourceUrl: "https://user:pass@example.invalid/file" }, { mediaType: "text/plain" }, { fileName: "../paper.pdf" }])
    await assert.rejects(preparePdfExternalEvidence({ ...input, ...patch }, { pdfExtractor: tracked }));
  assert.equal(calls, 0);
});
