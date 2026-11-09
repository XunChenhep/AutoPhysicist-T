import assert from "node:assert/strict";
import test from "node:test";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
const upload = (contentBase64: string) => ({ category: "supporting_document", title: "Exact text upload", fileName: "complete.txt",
  mediaType: "text/plain", contentBase64, accessLevel: "supporting_material", observedAt: "2026-09-08T00:00:00Z" });
test("bounded multi-megabyte evidence uploads are validated linearly without regex-stack failure or text loss", () => {
  const text = "Complete UTF-8 evidence.\n".repeat(70_000);
  const record = prepareExternalEvidence(upload(Buffer.from(text).toString("base64")));
  assert.equal(record.text, text); assert.equal(record.rawBytes, Buffer.byteLength(text));
});
test("linear evidence base64 validation still refuses noncanonical padding and excessive size", () => {
  for (const value of ["Zg=", "Zg===", "Z=g=", "Zh==", "Zg==AAAA", "Zg==\n", "a".repeat(3 * 1024 * 1024 + 4)])
    assert.throws(() => prepareExternalEvidence(upload(value)), /base64|Noncanonical/);
});
