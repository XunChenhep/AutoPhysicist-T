import assert from "node:assert/strict";
import test from "node:test";
import type { ManuscriptFigureManifestEntry } from "../src/v4/manuscriptFigureAssets.js";
import { finalManuscriptCompilePassLog, inspectManuscriptDelivery, MANUSCRIPT_DELIVERY_INSPECTION_LIMITS,
  validateManuscriptDeliveryInspection } from "../src/v4/manuscriptDeliveryInspection.js";

const manuscript = (text = "An authored result.") => ({ title: "Study", abstract: "Recorded result.",
  sections: [{ id: "methods", heading: "Methods", text, claimIds: ["claim"], evidenceIds: ["evidence"] }],
  bibliography: [{ id: "source", citation: "Author, Title (2026).", evidenceArtifactId: "source-evidence", locator: "/text" }],
  figureTableReferences: [] as Array<{ id: string; evidenceArtifactId: string; locator: string; caption: string }>, limitations: [] as string[] });
function raster(width = 660, height = 440): ManuscriptFigureManifestEntry {
  return { referenceId: "fig1", caption: "Figure: saved plot", evidenceArtifactId: "receipt", locator: "/record/outputs/0",
    selection: "accepted_manuscript_reference", status: "embedded", reason: "Exact saved image.", outputId: "plot",
    fileName: `figure-${"a".repeat(64)}.png`, sha256: "a".repeat(64), byteLength: 1000, mediaType: "image/png", width, height,
    receiptArtifactSha256: "b".repeat(64), reviewArtifactId: "review", reviewArtifactSha256: "c".repeat(64), reviewRole: "illustration_only" };
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test("inspection is pure and leaves scientific meaning, ordinary citations and unspecified display inputs unassessed", () => {
  const source = freeze(manuscript("The normalization is 30 percent; the band is fitted. Novelty is claimed. See (E1), [1] and Author (2026)."));
  const before = JSON.stringify(source), result = inspectManuscriptDelivery({ manuscript: source });
  assert.equal(JSON.stringify(source), before);
  assert.equal(result.scientificAssessment, false);
  assert.equal(result.totalObservationCount, 0);
  assert.equal(result.observationCounts.author_names_absent, 0);
  assert.equal(result.observationCounts.figure_reference_not_embedded, 0);
  assert.ok(result.reviewResponsibilities.some(item => item.topic === "scientific_consistency" && item.recordIn.includes("checks")));
  assert.ok(result.reviewResponsibilities.some(item => item.topic === "review_provenance"));
  validateManuscriptDeliveryInspection(result);
});

test("empty author names are reported only when an author snapshot is actually supplied", () => {
  assert.equal(inspectManuscriptDelivery({ manuscript: manuscript() }).observationCounts.author_names_absent, 0);
  const absent = inspectManuscriptDelivery({ manuscript: manuscript(), authors: [{ name: "  " }] });
  assert.equal(absent.observationCounts.author_names_absent, 1);
  assert.equal(absent.observations[0].location, "/authors");
  assert.equal(inspectManuscriptDelivery({ manuscript: manuscript(), authors: [{ name: "Saved name" }] }).observationCounts.author_names_absent, 0);
  validateManuscriptDeliveryInspection(absent);
});

test("repeated displayed equation labels carry exact locations without declaring intentional reuse inconsistent", () => {
  const text = String.raw`(E7) $x=1$. See (E7). (E7) \[x=1\]. \[y=2\tag{A}\] and \[y=2\tag{A}\].`;
  const result = inspectManuscriptDelivery({ manuscript: manuscript(text) });
  const observations = result.observations.filter(item => item.code === "duplicate_equation_label");
  assert.equal(observations.length, 2);
  assert.equal(observations[0].location, "/manuscript/sections/0/text");
  assert.equal(observations[0].offset, text.indexOf("(E7)", text.indexOf("See") + 9));
  assert.equal(observations[0].relatedOffset, 0);
  assert.match(observations[0].message, /may be intentional/);
  validateManuscriptDeliveryInspection(result);
  assert.equal(inspectManuscriptDelivery({ manuscript: manuscript("See (E7). See (E7) again. (E7) $unclosed") }).observationCounts.duplicate_equation_label, 0);
});

test("explicit citations resolve uniquely and duplicate bibliography identity retains a source pointer", () => {
  const source = manuscript("A supported marker [@source], an unknown [@missing] and ambiguous [@duplicate]. Ordinary [3] stays prose.");
  source.bibliography.push({ ...source.bibliography[0], id: "duplicate" }, { ...source.bibliography[0], id: "duplicate" });
  const result = inspectManuscriptDelivery({ manuscript: freeze(source) });
  assert.equal(result.explicitCitationCount, 3);
  assert.equal(result.observationCounts.duplicate_bibliography_id, 1);
  assert.equal(result.observationCounts.unresolved_explicit_citation, 2);
  const duplicate = result.observations.find(item => item.code === "duplicate_bibliography_id")!;
  assert.equal(duplicate.location, "/manuscript/bibliography/2/id");
  assert.equal(duplicate.relatedLocation, "/manuscript/bibliography/1/id");
  const unresolved = result.observations.filter(item => item.code === "unresolved_explicit_citation");
  assert.equal(unresolved[0].offset, source.sections[0].text.indexOf("[@missing]"));
  validateManuscriptDeliveryInspection(result);
});

test("a caption does not become a fabricated table, while a paper with no table and authored supported tables stay valid", () => {
  const source = manuscript();
  source.figureTableReferences.push({ id: "t1", caption: "Table 1: summary", evidenceArtifactId: "evidence", locator: "/table" });
  assert.equal(inspectManuscriptDelivery({ manuscript: source }).observationCounts.table_caption_without_authored_body, 1);
  source.sections[0].text = "Table: Author-supplied results\n| Quantity | Value |\n| --- | --- |\n| x | 2 |";
  const authored = inspectManuscriptDelivery({ manuscript: source });
  assert.equal(authored.recognizedTableCount, 1);
  assert.equal(authored.observationCounts.table_caption_without_authored_body, 0);
  assert.equal(authored.observationCounts.figure_reference_not_embedded, 0);
  assert.equal(inspectManuscriptDelivery({ manuscript: manuscript() }).observationCounts.table_caption_without_authored_body, 0);
  validateManuscriptDeliveryInspection(authored);
});

test("unsupported tables retain source pointers and figure availability depends on supplied validated projection", () => {
  const source = manuscript("| A | B |\n| --- | --- |\n| extra | cells | wrong |"), figure = raster();
  source.figureTableReferences.push({ id: "fig1", caption: figure.caption, evidenceArtifactId: figure.evidenceArtifactId, locator: figure.locator });
  const noProjection = inspectManuscriptDelivery({ manuscript: source });
  assert.equal(noProjection.observationCounts.figure_reference_not_embedded, 0);
  assert.equal(noProjection.observationCounts.unsupported_authored_table, 1);
  assert.equal(noProjection.observations[0].offset, 0);
  const notEmbedded = inspectManuscriptDelivery({ manuscript: source, figures: [] });
  assert.equal(notEmbedded.observationCounts.figure_reference_not_embedded, 1);
  source.figureTableReferences[0].locator = "";
  assert.equal(inspectManuscriptDelivery({ manuscript: source }).observationCounts.figure_reference_missing_target, 1);
  validateManuscriptDeliveryInspection(notEmbedded);
});

test("a uniquely authored table reference is not misclassified as a missing image, and duplicate declarations do not resolve it", () => {
  const table = "Table [T1]: Saved values\n| Quantity | Value |\n| --- | --- |\n| x | 2 |";
  const source = manuscript(table);
  source.figureTableReferences.push({ id: "T1", caption: "Author's recorded results", evidenceArtifactId: "evidence", locator: "/values" });
  const result = inspectManuscriptDelivery({ manuscript: source, figures: [] });
  assert.equal(result.recognizedTableCount, 1);
  assert.equal(result.observationCounts.figure_reference_not_embedded, 0);
  source.sections[0].text += `\n\n${table}`;
  assert.equal(inspectManuscriptDelivery({ manuscript: source, figures: [] }).observationCounts.figure_reference_not_embedded, 1);
  validateManuscriptDeliveryInspection(result);
});

test("raster advisories calculate actual PRD nominal width and height constraints without a journal threshold", () => {
  const inputs = freeze({ manuscript: manuscript(), figures: [raster(), { ...raster(100, 10000), referenceId: "tall" }, { ...raster(20000, 1), referenceId: "wide" }] });
  const before = JSON.stringify(inputs), result = inspectManuscriptDelivery(inputs);
  assert.equal(JSON.stringify(inputs), before);
  assert.equal(result.observationCounts.raster_nominal_resolution, 3);
  const first = result.observations[0];
  assert.equal(first.location, "/figures/0");
  assert.ok(Math.abs(first.raster!.nominalWidthInches - 0.7 * 510 / 72.27) < 1e-6);
  assert.ok(Math.abs(first.raster!.nominalPixelsPerInch - 660 / (0.7 * 510 / 72.27)) < 1e-6);
  assert.ok(Math.abs(result.observations[1].raster!.nominalHeightInches - 0.42 * 672 / 72.27) < 1e-6);
  assert.match(first.message, /No journal threshold/);
  validateManuscriptDeliveryInspection(result);
});

test("only final-pass compiler diagnostics survive and observations point into the supplied log", () => {
  const first = "--- XeLaTeX pass 1 (no shell escape) ---\nLaTeX Warning: There were undefined references.\nMissing character: x\n";
  const clean = `${first}--- XeLaTeX pass 2 (no shell escape) ---\nOutput written on report.pdf.`;
  assert.equal(inspectManuscriptDelivery({ manuscript: manuscript(), finalPassCompileLog: clean }).totalObservationCount, 0);
  assert.ok(!finalManuscriptCompilePassLog(clean).includes("undefined"));
  const log = `${first}--- XeLaTeX pass 2 (no shell escape) ---\nOverfull \\hbox\nLaTeX Warning: Reference 'x' undefined.\nMissing character: y\n`;
  const result = inspectManuscriptDelivery({ manuscript: manuscript(), finalPassCompileLog: log });
  assert.equal(result.observationCounts.compile_missing_glyph, 1);
  assert.equal(result.observationCounts.compile_unresolved_reference, 1);
  assert.equal(result.observationCounts.compile_overfull_box, 1);
  assert.equal(result.observations.find(item => item.code === "compile_missing_glyph")!.offset, log.indexOf("Missing character: y"));
  validateManuscriptDeliveryInspection(result);
});

test("request projection remains byte/row bounded with exact omission counts and no copied manuscript", () => {
  const repeated = Array.from({ length: 100 }, (_, index) => `[@missing${index}]`).join(" ");
  const source = manuscript(`${"DO-NOT-PROJECT-SCIENTIFIC-BODY ".repeat(10000)} ${repeated}`);
  const result = inspectManuscriptDelivery({ manuscript: source, authors: [] });
  assert.equal(result.totalObservationCount, 101);
  assert.equal(result.observationCounts.unresolved_explicit_citation, 100);
  assert.equal(result.totalObservationCount, result.observations.length + result.omittedObservationCount);
  assert.ok(result.observations.length <= MANUSCRIPT_DELIVERY_INSPECTION_LIMITS.maxObservations);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= MANUSCRIPT_DELIVERY_INSPECTION_LIMITS.maxJsonBytes);
  assert.ok(!JSON.stringify(result).includes("DO-NOT-PROJECT-SCIENTIFIC-BODY"));
  validateManuscriptDeliveryInspection(result);
});

test("immutable inspection validation rejects verdict changes, count tampering and unbounded data", () => {
  const good = inspectManuscriptDelivery({ manuscript: manuscript(), authors: [] });
  for (const bad of [{ ...good, scientificAssessment: true }, { ...good, totalObservationCount: 99 },
    { ...good, reviewResponsibilities: [] }, { ...good, observations: [{ ...good.observations[0], message: "x".repeat(5000) }] },
    { ...good, observations: [{ ...good.observations[0], location: "/private/path" }] }, { ...good, newRequiredPass: true }])
    assert.throws(() => validateManuscriptDeliveryInspection(bad), /Invalid bounded/);
});
