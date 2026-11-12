import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildSourcePackage, type SourcePackageSeed, type SourcePackageUpload } from "../src/v4/sourcePackage.js";
import { manualSourceContext, intakeManualSource, prepareManualSource, materializeManualSource, validateManualSource } from "../src/v4/manualSourceStages.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const tex = (fileName: string, content: string): SourcePackageUpload => ({ fileName, mediaType: "application/x-tex", contentBase64: Buffer.from(content).toString("base64") });
const fakePdf: SourcePackageUpload = { fileName: "paper.pdf", mediaType: "application/pdf", contentBase64: Buffer.from("%PDF-unit-fixture-not-a-PDF-QA-artifact").toString("base64") };
const extractor = { version: "test-only-extractor-v1", extract: async () => [{ pageNumber: 1, text: "Authored test source: y=x². This is not a research result." }] };
function request(seed: SourcePackageSeed, stageId = "reference_intake", extra: V4Artifact[] = []): V4ProviderRequest {
  return { sessionId: "v4-manual-source-test", attemptId: `attempt-${stageId}`, stageId, kind: "author", modelId: "test-only-human",
    inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: "seed" },
    artifacts: [{ id: "seed", stageId: "reference_intake", kind: "source_seed", content: seed, sha256: hash(seed), author: "user_seed" }, ...extra],
    requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal,
    manualProvider: { modelId: "test-only-human", contextTokens: 262144, maxOutputTokens: 32768, safetyTokens: 2048 } };
}
function authored(request: V4ProviderRequest): V4StageResult {
  if (request.stageId === "reference_intake") return intakeManualSource(request);
  const context = manualSourceContext(request); const ids = context.chunks.map(chunk => chunk.id);
  const content = request.stageId === "source_resolution_digest" ? {
    status: "complete", conciseSummary: "An explicitly authored unit-test source defines algebraic notation only.", sourceRepresentation: context.sourceReceipt.representation,
    mainQuestions: ["Preserve source notation."], sourceClaims: ["A printed relation, not an independently validated result."], reusableInputs: ["Printed definition."],
    formulaLedgerPriorities: ["Exact occurrence coverage."], dataAndValidationAnchors: [], limitationsAndUnknowns: ["Test-only evidence."],
    coverage: { reviewedChunkIds: ids, sourceMaterialReviewed: ["All supplied test text."], unresolvedMaterial: [] },
    calibrationAndInferenceAudit: { applicability: "not_applicable", sourceSignals: [], missingAuthorityDimensions: [], downstreamDisposition: "not_applicable" },
  } : {
    status: "complete", sourceRepresentations: [context.exactTex ? "original_tex_files_not_expanded" : "pdf_text"],
    coverage: { reviewedChunkIds: ids, reviewedMaterial: ["Complete supplied test text, not PDF pixels."], unresolvedMaterial: [] },
    equations: context.exactTex ? context.displayTemplate.map(row => ({ templateId: row.templateId, sourceLocation: "Printed test source display.", symbols: [], role: "Printed test definition.", executableStatus: "executable", missingItems: [] }))
      : [{ id: `${ids[0]}__equation_001`, sourceLocation: "Physical PDF page 1, extracted text.", sourceFaithfulExpression: "y=x²", symbols: [], role: "Extractor transcription, not original TeX.", executableStatus: "partial", missingItems: ["Visual equation validation was not performed."] }],
    inlineMathEntries: context.inlineCandidates.map(row => ({ templateId: row.templateId, sourceLocation: "Printed test notation.", symbols: [], role: "Printed notation.", executableStatus: "executable", missingItems: [] })),
    parametersAndQuantities: [], statementsAndConstraints: [], reportedTables: [], calibrationAndInferenceProvenance: [],
    baselineReproducibility: { status: "not_applicable", reasons: ["No computed baseline in this test fixture."], missingRequirements: [] },
    sourceConsistencyFindings: [], downstreamUseRules: ["No numerical or journal-quality evidence is asserted."],
  };
  return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: request.stageId, disposition: "advance", artifacts: [{ kind: request.stageId, content }],
    decision: { summary: "Authored offline test response.", evidenceIds: context.inputs.map(item => item.id), readArtifactIds: context.inputs.map(item => item.id),
      unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
}
function accepted(result: V4StageResult): V4Artifact {
  const { kind, content } = result.artifacts[0];
  return { id: `${result.stageId}:${kind}`, stageId: result.stageId, kind, content, sha256: hash(content), author: "externally_supplied" };
}
async function runSource(seed: SourcePackageSeed) {
  const prior: V4Artifact[] = [];
  for (const stage of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    const actual = request(seed, stage, prior);
    if (stage !== "reference_intake") {
      const prepared = prepareManualSource(actual);
      assert(!prepared.prompt.includes(seed.files[0].contentBase64), "binary/base64 archive is not copied into the Source prompt");
      assert(prepared.prompt.includes("SOURCE_RECEIPT")); actual.preparedInput = prepared;
    }
    const result = materializeManualSource(authored(actual), actual);
    assert.deepEqual(validateManualSource(result, actual), [], stage);
    prior.push(accepted(result));
  }
  return prior;
}
test("manual Source: three actual stage helpers reuse complete validators for multiple TeX files", async () => {
  const seed = await buildSourcePackage({ mainSourcePath: "main.tex", files: [
    tex("main.tex", String.raw`\documentclass{article}\begin{document} Define \(x\). \begin{equation} y=x^2. \end{equation}\end{document}`),
    tex("parts/appendix.tex", String.raw`Another printed input \(z\). \begin{equation} w=z+1. \end{equation}`),
  ] });
  const before = JSON.stringify(seed); const prior = await runSource(seed);
  const ledger = prior[2].content;
  assert.equal((ledger.equations as unknown[]).length, 2);
  assert.equal((ledger.inlineMathEntries as unknown[]).length, 2);
  assert.equal(JSON.stringify(seed), before);
});
test("manual Source: PDF transcript retains page extraction receipt and cannot be promoted to original sourceExactTex", async () => {
  const seed = await buildSourcePackage({ files: [fakePdf] }, { pdfExtractor: extractor });
  const prior = await runSource(seed);
  const actual = request(seed, "source_formula_ledger", prior.slice(0, 2));
  const result = materializeManualSource(authored(actual), actual);
  (result.artifacts[0].content.equations as Array<Record<string, unknown>>)[0].sourceExactTex = "y=x^2";
  assert(validateManualSource(result, actual).some(issue => /sourceExactTex/.test(issue)));
  const sourceReceipt = prior[2].content.sourceReceipt as Record<string, unknown>;
  assert.equal(sourceReceipt.visualInspectionPerformed, false);
  assert.equal((sourceReceipt.files as Array<Record<string, unknown>>)[0].rawSha256, seed.files[0].rawSha256);
});
test("manual Source: mixed primary TeX/PDF is rejected without losing TeX templates; auxiliary PDF is explicit evidence", async () => {
  const primary = tex("main.tex", String.raw`\begin{equation}x=1\end{equation}`);
  const mixed = await buildSourcePackage({ files: [primary, fakePdf] }, { pdfExtractor: extractor });
  assert.throws(() => manualSourceContext(request(mixed)), /Mixed TeX/);
  const auxiliary = await buildSourcePackage({ files: [primary, { ...fakePdf, role: "literature" }] }, { pdfExtractor: extractor });
  const context = manualSourceContext(request(auxiliary));
  assert.equal(context.exactTex, true); assert.equal(context.displayTemplate.length, 1);
  assert.equal(context.chunks.length, 1, "auxiliary content is inventory only until admitted through the separate evidence route");
});
test("manual Source: empty PDF text, unknown stage, non-intake mechanical call and unbound upstream fail closed", async () => {
  const blank = await buildSourcePackage({ files: [fakePdf] }, { pdfExtractor: { ...extractor, extract: async () => [{ pageNumber: 1, text: "" }] } });
  assert.throws(() => manualSourceContext(request(blank)), /empty\/image-only/);
  const seed = await buildSourcePackage({ files: [tex("main.tex", "Test text.")] });
  assert.throws(() => manualSourceContext(request(seed, "idea_generation")), /three declared Source stages/);
  assert.throws(() => intakeManualSource(request(seed, "source_resolution_digest")), /cannot author another stage/);
  assert.throws(() => manualSourceContext(request(seed, "source_formula_ledger")), /accepted reference_intake/);
});

test("manual Source: supporting uploads remain inventory only and cannot mask a primary source dependency", async () => {
  const metadata: SourcePackageUpload = { fileName: "00README.json", mediaType: "application/json", role: "supporting", contentBase64: Buffer.from('{"metadata":"not read"}').toString("base64") };
  const source = tex("main.tex", String.raw`\begin{equation}q=2r\end{equation}`);
  const seed = await buildSourcePackage({ files: [source, metadata] });
  const context = manualSourceContext(request(seed));
  assert.equal(context.chunks.length, 1); assert.equal(context.displayTemplate.length, 1);
  assert.deepEqual(context.sourceReceipt.sourceTextFileNames, ["main.tex"]);
  assert.equal((context.sourceReceipt.inventoryOnlyNotRead as Array<{ role: string }>)[0].role, "supporting");
  const dependent = await buildSourcePackage({ files: [tex("main.tex", String.raw`\input{00README.json}`), metadata] });
  assert.throws(() => manualSourceContext(request(dependent)), /inventory-only supporting member/);
  const plain = await buildSourcePackage({ files: [{ fileName: "paper.txt", mediaType: "text/plain", contentBase64: Buffer.from("A legitimate operator-supplied primary plain text paper.").toString("base64") }, metadata] });
  assert.equal(manualSourceContext(request(plain)).exactTex, false, "plain text primary uploads remain supported");
  await assert.rejects(buildSourcePackage({ files: [metadata] }), /At least one/);
  await assert.rejects(buildSourcePackage({ files: [source, metadata], mainSourcePath: "00README.json" }), /uploaded source file/);
});
