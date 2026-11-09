import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import test from "node:test";
import { buildSourcePackage, readSourcePackageSeed, SOURCE_PACKAGE_LIMITS, defaultSourcePackagePdfExtractor,
  type SourcePackageUpload, type SourcePackagePdfExtractor } from "../src/v4/sourcePackage.js";
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const upload = (fileName = "main.tex", text = String.raw`\documentclass{article}\begin{document} $G_5$ 中文 \end{document}`): SourcePackageUpload => ({
  fileName, mediaType: fileName.endsWith(".tex") ? "application/x-tex" : "text/plain", contentBase64: Buffer.from(text).toString("base64"),
});
const fakePdf = { fileName: "paper.pdf", mediaType: "application/pdf", contentBase64: Buffer.from("%PDF-TEST fixture bytes, not a valid PDF or visual QA artifact").toString("base64") };
const pdfExtractor: SourcePackagePdfExtractor = { version: "test-only-page-extractor-v1", extract: async () => [{ pageNumber: 1, text: "Page 1: x² and μ_B." }, { pageNumber: 2, text: "" }, { pageNumber: 3, text: "χ₆ equation extraction uncertainty." }] };
test("package: long UTF-8/TeX source beyond old 64KiB seed keeps all bytes without claiming resolved TeX", async () => {
  const text = "\uFEFF" + "长文 $G_5$ \r\n".repeat(9000);
  const seed = await buildSourcePackage({ files: [upload("main.tex", text)], claimedIdentity: { arxivId: "2501.01234v2", version: "v2" } });
  assert(Buffer.byteLength(JSON.stringify(seed)) > 65536);
  assert.equal(seed.files[0].rawSha256, sha(Buffer.from(text)));
  assert.equal(seed.files[0].text, text);
  assert.equal(seed.files[0].extraction.representation, "tex_source");
  assert.equal(seed.files[0].extraction.equationFidelity, "original_tex_characters");
  assert.deepEqual(readSourcePackageSeed(JSON.parse(JSON.stringify(seed))), seed);
  assert.equal(seed.retrievalReceipt.liveRetrievalPerformed, false);
  assert.equal(seed.mainSourcePath, "main.tex");
});
test("package: multi-TeX retains every virtual file including unrelated input, main is explicit not guessed", async () => {
  const files = [upload("main.tex", String.raw`\input{sections/body}`), upload("sections/body.tex", "Formula $x^2$."), upload("appendix.tex", "An unreferenced limitation.")];
  const unresolved = await buildSourcePackage({ files });
  assert.equal(unresolved.mainSourcePath, null);
  const declared = await buildSourcePackage({ files, mainSourcePath: "main.tex" });
  assert.equal(declared.mainSourcePath, "main.tex");
  assert.deepEqual(declared.files.map(file => file.fileName), files.map(file => file.fileName));
  assert.deepEqual(readSourcePackageSeed(declared), declared);
  await assert.rejects(buildSourcePackage({ files, mainSourcePath: "not-uploaded.tex" }));
  await assert.rejects(buildSourcePackage({ files: [files[0], upload("MAIN.tex")] }));
});
test("package: PDF page text has exact physical-page ranges, empty pages, raw binding and explicit equation/visual uncertainty", async () => {
  const seed = await buildSourcePackage({ files: [fakePdf] }, { pdfExtractor });
  const file = seed.files[0];
  assert.equal(file.extraction.representation, "pdf_text");
  assert.equal(file.extraction.visualInspectionPerformed, false);
  assert.equal(file.extraction.equationFidelity, "not_verified");
  assert.equal(file.extraction.pageCount, 3);
  assert.equal(file.text, "Page 1: x² and μ_B.\n\f\n\n\f\nχ₆ equation extraction uncertainty.");
  for (const page of file.extraction.pages) assert.equal(sha(file.text.slice(page.startOffset, page.endOffset)), page.textSha256);
  assert.equal(file.extraction.pages[1].textBytes, 0);
  assert.deepEqual(readSourcePackageSeed(seed), seed);
  assert.match(file.extraction.limitations[0], /not visual inspection, OCR, original TeX/);
});
test("package: supplied external literature and raw numeric files retain declared provenance but never become validated data", async () => {
  const seed = await buildSourcePackage({ files: [upload(), { ...upload("external.txt", "Original externally obtained text."), role: "literature", provenance: { sourceUrl: "https://example.invalid/paper", retrievedAt: "operator-declared-time" } },
    { fileName: "data.npy", mediaType: "application/octet-stream", contentBase64: Buffer.from([0, 1, 2, 3]).toString("base64"), role: "data" }] });
  assert.equal(seed.files[1].provenance.origin, "operator_upload");
  assert.equal(seed.files[2].extraction.status, "not_text");
  assert.equal(seed.files[2].text, "");
  assert.match(seed.files[2].extraction.limitations[0], /no numerical decoding/);
  assert.deepEqual(readSourcePackageSeed(seed), seed);
});
test("package: the declared 16 MiB raw-file boundary is actually accepted without base64 regex stack overflow", async () => {
  const raw = Buffer.alloc(SOURCE_PACKAGE_LIMITS.maxFileBytes, 1);
  const seed = await buildSourcePackage({ files: [upload(), { fileName: "boundary.bin", mediaType: "application/octet-stream", role: "data", contentBase64: raw.toString("base64") }] });
  assert.equal(seed.files[1].rawBytes, SOURCE_PACKAGE_LIMITS.maxFileBytes);
  assert.equal(seed.files[1].rawSha256, sha(raw));
  assert.equal(readSourcePackageSeed(seed).files[1].contentBase64, raw.toString("base64"));
});
test("package: exact seed validator rejects altered original bytes, PDF page offsets, extractor claims and extra fields", async () => {
  const seed = await buildSourcePackage({ files: [fakePdf] }, { pdfExtractor });
  for (const modify of [
    (value: typeof seed) => { value.files[0].contentBase64 = Buffer.from("%PDF-other").toString("base64"); },
    (value: typeof seed) => { value.files[0].text += "invented"; },
    (value: typeof seed) => { value.files[0].extraction.pages[1].startOffset++; },
    (value: typeof seed) => { value.files[0].extraction.visualInspectionPerformed = true as false; },
    (value: typeof seed) => { value.files[0].extraction.representation = "tex_source"; },
    (value: typeof seed) => { value.files[0].provenance.origin = "verified_api" as "operator_upload"; },
    (value: typeof seed) => { value.extra = "not allowed"; },
  ]) { const changed = structuredClone(seed); modify(changed); assert.throws(() => readSourcePackageSeed(changed)); }
});
test("package: limits, archives, invalid UTF-8, path escapes and malformed PDF coverage fail without source substitution", async () => {
  const oversizedText = "x".repeat(SOURCE_PACKAGE_LIMITS.maxTextBytes + 1);
  await assert.rejects(buildSourcePackage({ files: [upload("long.txt", oversizedText)] }), /text.*budget|text.*limit/);
  for (const name of ["../main.tex", "C:/main.tex", "/main.tex", "folder\\main.tex", "a//main.tex", "CON.tex", "source.tar.gz"]) await assert.rejects(buildSourcePackage({ files: [upload(name)] }));
  await assert.rejects(buildSourcePackage({ files: [{ ...upload(), contentBase64: Buffer.from([0xc3, 0x28]).toString("base64") }] }));
  await assert.rejects(buildSourcePackage({ files: [fakePdf] }, { pdfExtractor: { ...pdfExtractor, extract: async () => [{ pageNumber: 2, text: "missing page 1" }] } }));
  await assert.rejects(buildSourcePackage({ files: [fakePdf] }, { pdfExtractor: { ...pdfExtractor, extract: async () => { throw new Error("simulated extraction failure"); } } }), /simulated extraction failure/);
});
test("package: default PDF child obeys its hard timeout and does not fetch a substitute source", async () => {
  await assert.rejects(defaultSourcePackagePdfExtractor.extract(Buffer.from("%PDF-invalid non-document fixture"), { ...SOURCE_PACKAGE_LIMITS, pdfTimeoutMs: 10 }), /timeout|failed|EPIPE/);
  const source = await fs.readFile(new URL("../src/v4/sourcePackage.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\bfetch\s*\(|resolvePdfPreferredSource|downloadArxiv|gunzip|unzip/);
  assert.match(source, /shell: false/); assert.match(source, /isEvalSupported:false/);
});
