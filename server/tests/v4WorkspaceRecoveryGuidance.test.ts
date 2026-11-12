import assert from "node:assert/strict";
import test from "node:test";
import { ACQUISITION_LIMITS, acquisitionHash, type AcquisitionHttpReceipt } from "../src/v4/acquisitionHttp.js";
import type { SourceAcquisitionReceipt } from "../src/v4/sourceAcquisition.js";
import { isSourceStartupError, LEGACY_SOURCE_ACQUISITION_ERROR, SOURCE_REQUIRED_MESSAGE,
  sourceAcquisitionFailureMessage } from "../src/v4/workspaceRecoveryGuidance.js";

const observation = (status: AcquisitionHttpReceipt["status"], httpStatus: number | null, error?: string): AcquisitionHttpReceipt => ({
  requestUrl: "https://export.arxiv.org/api/query?id_list=2512.01836&max_results=1",
  startedAt: "2026-09-14T00:00:00.000Z", finishedAt: "2026-09-14T00:00:01.000Z", dispatched: true,
  status, httpStatus, headers: {}, observedBytes: 0,
  rawResponse: { contentBase64: "", sha256: acquisitionHash(""), byteLength: 0, complete: true }, ...(error ? { error } : {}),
});
const receipt = (observations: AcquisitionHttpReceipt[]): SourceAcquisitionReceipt => ({
  schemaVersion: "v4-source-acquisition-receipt-v1", requestedId: "2512.01836", resolvedId: null, status: "unavailable",
  representation: null, sourceFiles: [], archive: null, issues: ["Untrusted provider text is not a UI instruction."], limitations: [],
  http: { transportMode: "injected_test", liveRetrievalPerformed: false, limits: { ...ACQUISITION_LIMITS },
    startedAt: "2026-09-14T00:00:00.000Z", finishedAt: "2026-09-14T00:00:04.000Z",
    dispatchedRequests: observations.filter(row => row.dispatched).length, responseBytesObserved: 0, observations },
});

test("source recovery distinguishes final rate limit, HTTP failure, timeout, connection and extraction without echoing remote instructions", () => {
  for (const [rows, expected] of [
    [[observation("http_error", 429), observation("http_error", 429)], /rate limit \(HTTP 429\).*2 HTTP requests/],
    [[observation("http_error", 404)], /HTTP 404.*1 HTTP request was/],
    [[observation("failed", null, "request timeout")], /timed out/],
    [[observation("failed", null, "socket connection refused")], /could not complete/],
    [[observation("ok", 200)], /identity, extraction or safety/],
    [[], /0 HTTP requests/],
  ] as Array<[AcquisitionHttpReceipt[], RegExp]>) {
    const original = receipt(rows), before = structuredClone(original), message = sourceAcquisitionFailureMessage(original);
    assert.match(message, expected); assert.match(message, /Upload Source.*Continue.*Send/);
    assert.match(message, /No model request was sent/); assert.doesNotMatch(message, /Untrusted provider text/);
    assert(message.length < 1500); assert.deepEqual(original, before);
  }
  const recovered = sourceAcquisitionFailureMessage(receipt([observation("http_error", 429), observation("ok", 200)]));
  assert.doesNotMatch(recovered, /rate limit|HTTP 429/);
});

test("successful source preparation clears only known source-start messages, not unrelated errors", () => {
  assert(isSourceStartupError(LEGACY_SOURCE_ACQUISITION_ERROR)); assert(isSourceStartupError(SOURCE_REQUIRED_MESSAGE));
  assert(isSourceStartupError(sourceAcquisitionFailureMessage(receipt([observation("http_error", 429)]))));
  assert.equal(isSourceStartupError(null), false); assert.equal(isSourceStartupError("Disk integrity failed"), false);
});
