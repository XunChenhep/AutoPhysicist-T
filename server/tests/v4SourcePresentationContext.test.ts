import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { sourcePresentationContext } from "../src/v4/sourcePresentationContext.js";
import { renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex } from "../src/services/sourceAuthorityLatexRenderer.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
async function fixture(source = String.raw`\def\w{\omega}\begin{equation}\w+1\end{equation}`) {
  const seed = await buildSourcePackage({ files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") }] });
  const chunk = "document_001_source_chunk_0001", formulaId = chunk + "__display_0001";
  const artifact = (id: string, kind: string, content: Record<string, unknown>): V4Artifact => ({ id, kind, stageId: kind, content, sha256: hash(content), author: "externally_supplied" });
  const seedArtifact = { ...artifact("seed", "source_seed", seed), author: "user_seed" as const };
  const intake = artifact("reference_intake:reference_intake", "reference_intake", { sourceReceipt: { schemaVersion: "v4-manual-source-receipt-v1",
    inputArtifactId: "seed", inputArtifactSha256: seedArtifact.sha256, sourceScopeSha256: seed.sourceScopeSha256, chunks: [{ id: chunk }] } });
  const ledger = artifact("source_formula_ledger:source_formula_ledger", "source_formula_ledger", { equations: [{ id: formulaId, sourceChunkId: chunk, sourceExactTex: String.raw`\w+1` }] });
  // Explicit unit fixture, not a controller acceptance or scientific certificate.
  const session = { artifacts: [seedArtifact, intake, ledger], stages: { reference_intake: { status: "accepted", acceptedArtifactIds: [intake.id] } } } as unknown as V4Session;
  return { session, ledger, seedArtifact, intake, formulaId };
}
function bindSeed(f: Awaited<ReturnType<typeof fixture>>, seed: Record<string, unknown>) {
  f.seedArtifact.content = seed; f.seedArtifact.sha256 = hash(seed);
  Object.assign(f.intake.content.sourceReceipt as Record<string, unknown>, { inputArtifactSha256: f.seedArtifact.sha256, sourceScopeSha256: seed.sourceScopeSha256 });
  f.intake.sha256 = hash(f.intake.content);
}
async function multiPrimaryFixture(extraSource = String.raw`\begin{equation}z=1\end{equation}`) {
  const source = String.raw`\def\omega{q}\begin{equation}\omega+1\end{equation}`, f = await fixture(source);
  bindSeed(f, await buildSourcePackage({ mainSourcePath: "source.tex", files: [
    { fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") },
    { fileName: "second.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(extraSource).toString("base64") },
  ] }));
  f.ledger.content.schemaVersion = "v4-source-assessment-v1";
  const equation = (f.ledger.content.equations as Record<string, unknown>[])[0];
  Object.assign(equation, { sourceExactTex: String.raw`\omega+1`, environmentKind: "equation", assessmentStatus: "unassessed", scientificReview: "not_performed" });
  f.ledger.sha256 = hash(f.ledger.content);
  return f;
}
test("source preview context binds exact accepted intake/seed and never changes their science", async () => {
  const f = await fixture(), before = JSON.stringify(f.session);
  const result = sourcePresentationContext(f.session, f.ledger)!;
  assert.match(result.bindingSha256, /^[a-f0-9]{64}$/);
  assert.match(result.warning, /never executed TeX or scientific correction/);
  const entry = result.options.sourceFormulaPreviews!.get(f.formulaId)!;
  assert.equal(entry.sourceExactTex, String.raw`\w+1`); assert.match(entry.previewTex!, /^\\omega *\+1$/);
  assert.equal(JSON.stringify(f.session), before);
});
test("source preview context refuses corrupted seed, receipt and acceptance bindings", async () => {
  for (const mutation of [
    (f: Awaited<ReturnType<typeof fixture>>) => { f.seedArtifact.sha256 = "0".repeat(64); },
    (f: Awaited<ReturnType<typeof fixture>>) => { f.intake.sha256 = "0".repeat(64); },
    (f: Awaited<ReturnType<typeof fixture>>) => { f.session.stages.reference_intake.status = "pending"; },
    (f: Awaited<ReturnType<typeof fixture>>) => { f.session.stages.reference_intake.acceptedArtifactIds = []; },
    (f: Awaited<ReturnType<typeof fixture>>) => { f.session.artifacts.push(structuredClone(f.seedArtifact)); },
    (f: Awaited<ReturnType<typeof fixture>>) => { (f.intake.content.sourceReceipt as Record<string, unknown>).inputArtifactSha256 = "0".repeat(64); f.intake.sha256 = hash(f.intake.content); },
    (f: Awaited<ReturnType<typeof fixture>>) => { const files = f.seedArtifact.content.files as { text: string }[]; files[0].text += "changed"; f.seedArtifact.sha256 = hash(f.seedArtifact.content); },
  ]) { const f = await fixture(); mutation(f); assert.throws(() => sourcePresentationContext(f.session, f.ledger)); }
});
test("source preview context omits unbound or ambiguous math without reverting redefined commands", async () => {
  const f = await fixture(String.raw`\def\w{\omega}\begin{equation}\w+1\end{equation}\def\w{v}`);
  const result = sourcePresentationContext(f.session, f.ledger)!;
  assert.equal(result.options.sourceFormulaPreviews!.get(f.formulaId)!.previewTex, undefined);
  assert.match(result.warning, /Previews omitted/);
  const other = await fixture();
  (other.ledger.content.equations as { sourceChunkId: string }[])[0].sourceChunkId = "different_document";
  assert.equal(sourcePresentationContext(other.session, other.ledger)!.options.sourceFormulaPreviews!.get(other.formulaId)!.previewTex, undefined);
});
test("source preview context leaves old non-package mock rendering unchanged", () => {
  const session = { artifacts: [{ author: "user_seed", content: { simulation: true } }] } as unknown as V4Session;
  assert.equal(sourcePresentationContext(session, {} as V4Artifact), undefined);
});

test("native catalogue identities retain bound previews despite an unused author-note macro", async () => {
  const f = await fixture(String.raw`\newcommand{\AuthorNote}[1]{{\textcolor{red}{\bm{#1}}}}\def\w{\omega}\begin{equation}\w+1\end{equation}`);
  f.ledger.content.schemaVersion = "v4-source-assessment-v1";
  f.ledger.sha256 = hash(f.ledger.content);
  const before = JSON.stringify(f.session), result = sourcePresentationContext(f.session, f.ledger)!;
  const preview = result.options.sourceFormulaPreviews!.get(f.formulaId)!;
  assert.equal(preview.sourceExactTex, String.raw`\w+1`);
  assert.match(preview.previewTex!, /^\\omega *\+1$/);
  assert.doesNotMatch(result.warning, /Previews omitted/);
  assert.equal(JSON.stringify(f.session), before);
});

test("multiple primary TeX files explicitly block both native Digest and Ledger standard-command fallback", async () => {
  const f = await multiPrimaryFixture(), before = JSON.stringify(f.session), result = sourcePresentationContext(f.session, f.ledger)!;
  assert.ok(result); assert.equal(result.options.sourceFormulaPreviews!.size, 0);
  assert.match(result.bindingSha256, /^[a-f0-9]{64}$/); assert.ok(result.warning.includes(result.bindingSha256));
  assert.match(result.warning, /cross-file macro scope\/order is not modeled/);
  for (const render of [renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex]) {
    const unsafeFallback = render(f.ledger.content);
    assert.match(unsafeFallback, /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/, "The fixture exercises the old standard-command fallback.");
    const blocked = render(f.ledger.content, result.options);
    assert.doesNotMatch(blocked, /SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/);
    assert.ok(blocked.includes(String.raw`\char92{}omega+1`), "Original formula bytes remain inert source-exact transcription.");
  }
  assert.equal(JSON.stringify(f.session), before);
});

test("blocked multiple-file preview bindings include every primary source and the target artifact identity/hash", async () => {
  const f = await multiPrimaryFixture(), first = sourcePresentationContext(f.session, f.ledger)!;
  const changedSource = await multiPrimaryFixture(String.raw`\def\omega{r}\begin{equation}z=2\end{equation}`);
  assert.notEqual(sourcePresentationContext(changedSource.session, changedSource.ledger)!.bindingSha256, first.bindingSha256);
  const otherArtifact = { ...f.ledger, id: "source_resolution_digest:source_resolution_digest", stageId: "source_resolution_digest", kind: "source_resolution_digest" };
  assert.notEqual(sourcePresentationContext(f.session, otherArtifact)!.bindingSha256, first.bindingSha256);
  f.ledger.content.extraObservation = "Synthetic changed record."; f.ledger.sha256 = hash(f.ledger.content);
  assert.notEqual(sourcePresentationContext(f.session, f.ledger)!.bindingSha256, first.bindingSha256);
  f.seedArtifact.sha256 = "0".repeat(64);
  assert.throws(() => sourcePresentationContext(f.session, f.ledger), /seed binding mismatch/);
});

test("single PDF and plain-text sources retain their existing non-TeX presentation path", async () => {
  for (const mediaType of ["application/pdf", "text/plain"] as const) {
    const f = await fixture();
    const seed = await buildSourcePackage({ files: [{ fileName: mediaType === "application/pdf" ? "source.pdf" : "source.txt", mediaType,
      contentBase64: Buffer.from(mediaType === "application/pdf" ? "%PDF-1.7\nSynthetic test bytes only.\n%%EOF" : "Synthetic extracted text only.").toString("base64") }] }, {
      pdfExtractor: { version: "offline-test-only", extract: async () => [{ pageNumber: 1, text: "Synthetic extracted text only." }] },
    });
    bindSeed(f, seed);
    const before = JSON.stringify(f.session);
    assert.equal(sourcePresentationContext(f.session, f.ledger), undefined);
    assert.equal(JSON.stringify(f.session), before);
  }
});
