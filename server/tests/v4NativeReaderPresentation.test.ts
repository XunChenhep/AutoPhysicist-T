import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex,
  renderResearchArtifactJsonAsLatex } from "../src/services/sourceAuthorityLatexRenderer.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const clean = (tex: string) => tex.replaceAll("\\allowbreak{}", "");
function source() {
  const authored = { summary: "SOURCE-SUMMARY", questions: ["QUESTION"], claims: ["CLAIM"], limitations: ["ADVERSE-LIMIT"],
    annotations: [{ ref: "F1", role: "DISPLAY-ROLE", assessment: "formula_family", missing: [] }], notes: [{ ref: "C1", text: "SOURCE-NOTE" }], read: "all" };
  const raw = JSON.stringify(authored, null, 2), chunk = "document_001_source_chunk_0001";
  return { schemaVersion: "v4-source-assessment-v1", status: "recorded", scope: "catalogued_not_scientifically_certified",
    sourceAssessmentPolicy: { version: "v1" }, sourceReceipt: { schemaVersion: "v4-manual-source-receipt-v1", representation: "original_tex_files_not_expanded",
      mainSourcePath: "main.tex", sourceTextFileNames: ["main.tex"], files: [], limitations: ["READING-NOT-VERIFICATION"], visualInspectionPerformed: false },
    conciseSummary: authored.summary, mainQuestions: authored.questions, sourceClaims: authored.claims, limitationsAndUnknowns: authored.limitations,
    equations: [{ id: `${chunk}__display_0001`, sourceChunkId: chunk, displayIndexInChunk: 1, environmentKind: "equation",
      sourceExactTex: String.raw`q=\frac{1}{2}`, role: "DISPLAY-ROLE", assessmentStatus: "assessed", executableStatus: "formula_family", scientificReview: "not_performed", missingItems: [] }],
    inlineMathEntries: Array.from({ length: 122 }, (_, index) => ({ id: `${chunk}__inline_${index}`, sourceChunkId: chunk,
      inlineIndexInChunk: index + 1, sourceExactTex: "x", assessmentStatus: "unassessed", scientificReview: "not_performed" })),
    statementsAndConstraints: [{ id: `${chunk}__note_1`, sourceChunkId: chunk, sourceLocation: chunk, statement: "SOURCE-NOTE",
      assessmentStatus: "assessed", scientificReview: "not_performed", noteRef: "C1" }],
    sourceAuthoring: { raw, responseSha256: sha(raw), authored, merged: structuredClone(authored), correction: null }, quarantinedAssessments: [],
    coverage: { inventoryStatus: "complete", scientificAssessmentStatus: "partial", readDeclaration: "author_declared_all_supplied_text",
      readChunkIds: [chunk], readArtifactIds: ["seed"], formulaCount: 1, inlineCount: 122, assessedFormulaCount: 1, unassessedFormulaCount: 122, quarantinedCount: 0 },
    unassessedComponents: ["parameter_provenance"], downstreamUseRules: ["NO-SCIENTIFIC-CERTIFICATION"], nextStage: "literature_survey" };
}

test("native Source readers show real coverage, source statements and display mathematics without expanding 122 inline fragments", () => {
  const record = source(), before = JSON.stringify(record);
  for (const render of [renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex]) {
    const tex = clean(render(record));
    assert(tex.indexOf("SOURCE-SUMMARY") < tex.indexOf("Source formula catalogue"));
    assert(tex.includes(String.raw`q=\frac{1}{2}`));
    assert.equal(tex.match(/AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/g)?.length, 1);
    assert(tex.includes("Author-declared read source chunks")); assert(tex.includes("document\\char95{}001\\char95{}source\\char95{}chunk\\char95{}0001"));
    assert(tex.includes("Display formulas assessed")); assert(tex.includes("Inline source entries assessed"));
    assert(tex.includes("SOURCE-NOTE")); assert(!tex.includes("[undefined]"));
    assert(!tex.includes("Source-exact TeX transcriptions")); assert(!tex.includes("Complete additional record fields"));
    assert.equal(tex.split("SOURCE-SUMMARY").length - 1, 1);
    for (const pointer of ["/equations", "/inlineMathEntries", "/sourceAuthoring/raw", "/sourceAuthoring/authored", "/sourceAuthoring/merged"]) assert(tex.includes(pointer));
    assert(tex.includes(sha(record.sourceAuthoring.raw))); assert(tex.includes("122 exact inline occurrences"));
    assert(tex.includes("No separate structured parameter/provenance table"));
    assert(tex.includes("ADVERSE-LIMIT")); assert(tex.includes("NO-SCIENTIFIC-CERTIFICATION"));
  }
  assert.equal(JSON.stringify(record), before);
});

test("native reader archive projections retain unknown scientific fields and unsupported math as inert text", () => {
  const record = source();
  Object.assign(record, { futureScience: { result: "UNKNOWN-SCIENCE", exact: String.raw`\input{PRIVATE}` } });
  Object.assign(record.inlineMathEntries[0], { futureAssumption: "INLINE-ADVERSE-UNKNOWN" });
  Object.assign(record.sourceReceipt, { futureScope: "RECEIPT-UNKNOWN", files: [{ fileName: "main.tex", futureScience: "FILE-UNKNOWN" }] });
  Object.assign(record.sourceAuthoring.authored, { futureScience: "AUTHOR-UNKNOWN" });
  record.sourceAuthoring.raw = JSON.stringify(record.sourceAuthoring.authored);
  record.sourceAuthoring.responseSha256 = sha(record.sourceAuthoring.raw);
  Object.assign(record.sourceAuthoring, { merged: { futureScience: "MERGED-UNKNOWN" } });
  Object.assign(record, { quarantinedAssessments: [{ value: "QUARANTINED-ADVERSE", reason: "not accepted" }] });
  record.equations[0].sourceExactTex = String.raw`\input{PRIVATE}`;
  const before = JSON.stringify(record), tex = clean(renderSourceFormulaLedgerJsonAsLatex(record));
  for (const value of ["UNKNOWN-SCIENCE", "INLINE-ADVERSE-UNKNOWN", "RECEIPT-UNKNOWN", "FILE-UNKNOWN", "AUTHOR-UNKNOWN", "MERGED-UNKNOWN", "QUARANTINED-ADVERSE"])
    assert(tex.includes(value), value);
  assert(!tex.includes(String.raw`\input{PRIVATE}`)); assert(tex.includes("Display preview omitted"));
  assert.equal(JSON.stringify(record), before);
});

test("unrecognized or tampered native source authoring never receives the archival deduplication", () => {
  for (const corrupt of ["hash", "authored", "unknown audit field"]) {
    const record = source();
    if (corrupt === "hash") record.sourceAuthoring.responseSha256 = "0".repeat(64);
    if (corrupt === "authored") record.sourceAuthoring.authored.summary = "UNMATCHED-SCIENCE";
    if (corrupt === "unknown audit field") Object.assign(record.sourceAuthoring, { newScience: "UNRECOGNIZED-AUDIT" });
    const tex = clean(renderSourceDigestJsonAsLatex(record));
    assert(tex.includes("Complete additional record fields"));
    if (corrupt === "authored") assert(tex.includes("UNMATCHED-SCIENCE"));
    if (corrupt === "unknown audit field") assert(tex.includes("UNRECOGNIZED-AUDIT"));
  }
});

test("native literature reader prints bound bibliography and review limits, preserves unknowns and indexes raw duplicates", () => {
  const raw = JSON.stringify({ summary: "LITERATURE-SUMMARY", reason: "READING-ONLY" });
  const record = { summary: "LITERATURE-SUMMARY", evidenceScope: "supplied_only", references: [{ evidenceArtifactId: "external:abc", locator: "/text",
    accessLevel: "abstract", findings: "ABSTRACT-FINDING", topicRelevance: "METHOD-ONLY", limitations: ["NO-FULLTEXT"], unknownResult: "FUTURE-REFERENCE" }],
    unresolvedIssues: ["UNRESOLVED-NOVELTY"], literatureAssessment: { schemaVersion: "v4-literature-assessment-v1", rawResponse: raw,
      rawResponseSha256: sha(raw), mergedResponseJson: raw, readDeclaration: "partial", unassessedDocumentRefs: ["L2"], unknownAudit: "FUTURE-AUDIT" },
    unknownConclusion: "FUTURE-ROOT" };
  const before = JSON.stringify(record);
  const tex = clean(renderResearchArtifactJsonAsLatex(record, "Literature Survey", { literatureReferences: new Map([["external:abc", {
    title: "EXACT-TITLE", authors: ["A. Writer", "B. Kämpfer", "R. Zöllner"], year: "2024", url: "https://example.org/paper?a=1&b=2" }]]) }));
  for (const value of ["EXACT-TITLE", "A. Writer", "2024", "abstract", "ABSTRACT-FINDING", "NO-FULLTEXT", "UNRESOLVED-NOVELTY", "FUTURE-REFERENCE", "FUTURE-AUDIT", "FUTURE-ROOT"])
    assert(tex.includes(value), value);
  assert(tex.includes(String.raw`\href{https://example.org/paper?a=1\&b=2}`));
  assert(tex.includes(String.raw`\usepackage[hidelinks]{hyperref}`)); assert(tex.includes(sha(raw)));
  assert(tex.includes('K\\"{a}mpfer')); assert(tex.includes('Z\\"{o}llner')); assert(!tex.includes("[U+00"));
  assert.equal(tex.split("LITERATURE-SUMMARY").length - 1, 1); assert.equal(JSON.stringify(record), before);
  assert(tex.includes("READING-ONLY"), "an unknown authored reason is retained, not hidden by the raw hash");
  const unsafe = renderResearchArtifactJsonAsLatex(record, "Literature", { literatureReferences: new Map([["external:abc", { url: String.raw`javascript:\input{PRIVATE}` }]]) });
  assert(!unsafe.includes("\\href{")); assert(!unsafe.includes(String.raw`\input{PRIVATE}`));
  const hostileFragment = renderResearchArtifactJsonAsLatex(record, "Literature", { literatureReferences: new Map([["external:abc", { url: String.raw`https://example.org/#\input{PRIVATE}` }]]) });
  assert(!hostileFragment.includes("\\href{")); assert(!hostileFragment.includes(String.raw`\input{PRIVATE}`));
});

test("intake reader summarizes registered files while preserving unknown fields and exact source record indices", () => {
  const record = { schemaVersion: "v4-manual-source-intake-v1", sourceReceipt: { ...source().sourceReceipt, chunks: [{ id: "C1" }], futureScientificValue: "INTAKE-UNKNOWN" },
    providerCalls: 0, scientificInterpretation: "not_performed", retrievalReceipt: { schemaVersion: "autophysicist-v4-retrieval-receipt-v1", mode: "no_live_retrieval", limitations: ["Not a zero-hit search."] } };
  const before = JSON.stringify(record), tex = clean(renderResearchArtifactJsonAsLatex(record, "Reference Intake"));
  assert(tex.includes("Intake overview")); assert(tex.includes("Prepared source chunks")); assert(tex.includes("INTAKE-UNKNOWN"));
  assert(tex.includes("/sourceReceipt")); assert(tex.includes("/retrievalReceipt")); assert(tex.includes("Not a zero-hit search."));
  assert.equal(JSON.stringify(record), before);
});
