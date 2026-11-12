import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import test from "node:test";
import { collectManuscriptFigureAssets, manuscriptFigureManifestHash, manuscriptImageInfo, validateManuscriptFigureManifest } from "../src/v4/manuscriptFigureAssets.js";
import { compileV4SourcePresentation, V4PresentationService, V4PresentationIntegrityError } from "../src/v4/presentation.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";

// A one-pixel synthetic decoder/transport fixture, never a replacement research figure.
function png(): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const result = Buffer.alloc(12 + data.length); result.writeUInt32BE(data.length); result.write(type, 4, 4, "ascii"); data.copy(result, 8);
    let crc = 0xffffffff;
    for (const byte of result.subarray(4, -4)) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4); return result;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from([0, 0, 0, 0]))), chunk("IEND", Buffer.alloc(0))]);
}
function fixture(referenced = true) {
  const pixels = png(), id = "v4-figure-test", receiptId = "external:receipt";
  const supplementaryOutputs = [{ outputId: "F1", generatorPath: "main.py", sourceOutputIds: ["O1"], claimIds: ["C1"], visualRole: "illustration_only", rationale: "Saved numerical rendering description; no new visual conclusion." }];
  const packageContent = { files: [{ path: "main.py", content: "# synthetic test only; never executed\n" }], outputContracts: [
    { id: "O1", relativePath: "out/result.json", kind: "json", claimIds: ["C1"] }, { id: "F1", relativePath: "out/figure.png", kind: "image", claimIds: ["C1"] }] };
  const preparation = researchFixtureArtifact("program_data_preparation", { programPackage: packageContent, supplementaryOutputs });
  const outputs = [{ outputId: "O1", relativePath: "outputs/out/result.json", bytes: 7, sha256: executionHash('{"q":6}'), contentBase64: Buffer.from('{"q":6}').toString("base64") },
    { outputId: "F1", relativePath: "outputs/out/figure.png", bytes: pixels.length, sha256: executionHash(pixels), contentBase64: pixels.toString("base64") }];
  const body = { schemaVersion: "v4-execution-receipt-v1", sessionId: id, provenance: "engine_observed_host_execution", status: "completed", exitCode: 0,
    processStarted: true, processExitConfirmed: true, packageArtifactId: preparation.id, packageArtifactSha256: preparation.sha256,
    packageSha256: executionHash(executionCanonical(packageContent)), codeFiles: packageContent.files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: executionHash(file.content) })), outputs };
  const receipt = researchFixtureArtifact("external_evidence", { admission: "engine_observed", record: { ...body, receiptSha256: executionHash(executionCanonical(body)) } }, "program_execution", receiptId);
  receipt.author = "local_mechanical";
  const manuscript = researchFixtureArtifact("manuscript_draft", { title: "Synthetic presentation fixture", abstract: "Synthetic only.", sections: [{ id: "S1", heading: "Results", text: "Saved test result only.", claimIds: ["C1"], evidenceIds: [receiptId] }], bibliography: [], limitations: ["Not research."],
    figureTableReferences: referenced ? [{ id: "Figure1", evidenceArtifactId: receiptId, locator: "/outputs/1", caption: "Exact accepted author caption." }] : [] });
  const artifacts = [researchFixtureArtifact("programming_plan", { algorithms: [{ calculationId: "K1", outputs: ["O1"] }], supplementaryOutputs }), preparation, receipt,
    researchFixtureArtifact("program_execution", { status: "completed", receiptArtifactId: receiptId }),
    researchFixtureArtifact("computation_review", { status: "passed", reviewedArtifactIds: [preparation.id], outputAssessments: [
      { outputId: "O1", status: "validated", evidenceUse: "eligible_for_claims", evidenceIds: [receiptId] },
      { outputId: "F1", status: "supplementary_not_visually_reviewed", evidenceUse: "illustration_only", evidenceIds: [receiptId] }] }), manuscript];
  const session = { id, schemaVersion: "autophysicist-v4-session-v1", mode: "simulation", engine: "v4-forward", stageProtocolId: "manual-research-v1", artifacts,
    stages: Object.fromEntries(artifacts.filter(a => a.kind !== "external_evidence").map(a => [a.stageId, { status: "accepted", acceptedArtifactIds: [a.id] }])) } as unknown as V4Session;
  const get = (kind: string) => artifacts.find(a => a.kind === kind)!;
  const rehash = (artifact: V4Artifact) => { artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256; };
  const sealReceipt = () => { const record = receipt.content.record as Record<string, unknown>; const rest = { ...record }; delete rest.receiptSha256; record.receiptSha256 = executionHash(executionCanonical(rest)); rehash(receipt); };
  return { session, manuscript, pixels, receipt, outputs, get, rehash, sealReceipt, collect: () => collectManuscriptFigureAssets(session, manuscript) };
}

test("exact accepted receipt reference embeds original bytes with unchanged illustration role", () => {
  const f = fixture(), before = JSON.stringify(f.session), result = f.collect(), entry = result.manifest[0];
  assert.equal(result.assets.length, 1); assert.deepEqual(result.assets[0].bytes, f.pixels);
  assert.equal(entry.selection, "accepted_manuscript_reference"); assert.equal(entry.caption, "Exact accepted author caption.");
  assert.equal(entry.reviewRole, "illustration_only"); assert.equal(entry.width, 1); assert.equal(entry.height, 1);
  assert.equal(entry.sha256, f.outputs[1].sha256); assert.equal(entry.byteLength, f.pixels.length);
  assert.equal(result.manifestSha256, manuscriptFigureManifestHash(result.manifest)); assert.equal(JSON.stringify(f.session), before);
});
test("unreferenced but declared reviewed calculation figure is a separate display addition", () => {
  const f = fixture(false), result = f.collect();
  assert.equal(result.assets.length, 1); assert.equal(result.manifest[0].selection, "recorded_calculation_illustration");
  assert.equal(result.manifest[0].caption, "Saved numerical rendering description; no new visual conclusion.");
  assert.deepEqual(f.manuscript.content.figureTableReferences, []);
});
const authoredTable = "Table [T1]: Synthetic retained author values\n| Parameter | Value (m) |\n| --- | ---: |\n| q | 1.2300 |";
function addAuthoredTable(f: ReturnType<typeof fixture>, text = authoredTable) {
  (f.manuscript.content.sections as Array<Record<string, unknown>>)[0].text = text;
  (f.manuscript.content.figureTableReferences as Array<Record<string, unknown>>).push({ id: "T1", caption: "Existing table reference.", evidenceArtifactId: f.receipt.id, locator: "/outputs/0" });
  f.rehash(f.manuscript);
}
test("an exact uniquely bound authored table is excluded from image collection while real image bytes are verified", () => {
  const f = fixture(); addAuthoredTable(f); const before = JSON.stringify(f.session), result = f.collect();
  assert.deepEqual(result.manifest.map(entry => entry.referenceId), ["Figure1"]);
  assert.equal(result.manifest[0].status, "embedded"); assert.deepEqual(result.assets[0].bytes, f.pixels);
  assert.equal(result.assets[0].sha256, executionHash(f.pixels)); assert.equal(result.assets[0].byteLength, f.pixels.length);
  assert.equal(JSON.stringify(f.session), before);
});
for (const [name, text] of [
  ["malformed", authoredTable.replace("| q | 1.2300 |", "| q | 1.2300 | extra |")],
  ["duplicate", `${authoredTable}\n\n${authoredTable}`],
  ["unknown ID", authoredTable.replace("[T1]", "[unknown]")],
  ["caption only", "Table [T1]: Synthetic retained author values"],
] as const) test(`${name} table binding does not remove its unresolved reference from the figure manifest`, () => {
  const f = fixture(); addAuthoredTable(f, text); const before = JSON.stringify(f.session), result = f.collect();
  const table = result.manifest.find(entry => entry.referenceId === "T1");
  assert.ok(table); assert.equal(table.status, "not_embedded"); assert.equal(table.fileName, null);
  assert.equal(result.manifest.find(entry => entry.referenceId === "Figure1")?.status, "embedded");
  assert.deepEqual(result.assets[0].bytes, f.pixels); assert.equal(JSON.stringify(f.session), before);
});
test("duplicate recorded table reference IDs still fail the existing manifest identity check", () => {
  const f = fixture(); addAuthoredTable(f);
  const references = f.manuscript.content.figureTableReferences as Array<Record<string, unknown>>;
  references.push({ ...references.find(reference => reference.id === "T1") }); f.rehash(f.manuscript);
  assert.throws(() => f.collect(), /duplicate manuscript figure identity/);
});
for (const corruption of ["hash", "length", "format"] as const) test(`valid table binding never bypasses remaining real-image ${corruption} checks`, () => {
  const f = fixture(); addAuthoredTable(f);
  if (corruption === "hash") f.outputs[1].sha256 = "a".repeat(64);
  if (corruption === "length") f.outputs[1].bytes++;
  if (corruption === "format") {
    const bytes = Buffer.from("Synthetic non-image bytes repeated.".repeat(3));
    Object.assign(f.outputs[1], { contentBase64: bytes.toString("base64"), bytes: bytes.length, sha256: executionHash(bytes) });
  }
  f.sealReceipt(); const before = JSON.stringify(f.session), result = f.collect();
  assert.deepEqual(result.manifest.map(entry => entry.referenceId), ["Figure1"]);
  assert.equal(result.manifest[0].status, "not_embedded"); assert.equal(result.assets.length, 0);
  assert.equal(JSON.stringify(f.session), before);
});
test("artifact locale-order hash and execution payload ASCII-order hash both retain exact historical encodings", () => {
  const f = fixture(); f.get("computation_review").content.key_A = 1; f.get("computation_review").content.key_a = 2; f.rehash(f.get("computation_review"));
  assert.equal(f.collect().assets.length, 1);
});
test("exact eligible image can display its existing validated role without a supplementary assertion", () => {
  const f = fixture(), pp = f.get("programming_plan"), cr = f.get("computation_review");
  (pp.content.algorithms as Array<{ outputs: string[] }>)[0].outputs.push("F1"); f.rehash(pp);
  const image = (cr.content.outputAssessments as Array<Record<string, unknown>>)[1]; image.status = "validated"; image.evidenceUse = "eligible_for_claims"; f.rehash(cr);
  assert.equal(f.collect().manifest[0].reviewRole, "eligible_for_claims");
});
for (const locator of ["../out/figure.png", "/outputs/01", "/outputs/1/../contentBase64", "https://example.org/image.png", "/record/outputs/-1"]) test(`unsafe/nonexact pointer stays an unembedded caption: ${locator}`, () => {
  const f = fixture(); (f.manuscript.content.figureTableReferences as Array<Record<string, unknown>>)[0].locator = locator; f.rehash(f.manuscript);
  const entry = f.collect().manifest[0]; assert.equal(entry.status, "not_embedded"); assert.equal(entry.fileName, null);
});
for (const role of ["excluded_from_claims", "unresolved_for_claims", undefined]) test(`non-display review role does not produce bytes: ${role}`, () => {
  const f = fixture(), cr = f.get("computation_review"); (cr.content.outputAssessments as Array<Record<string, unknown>>)[1].evidenceUse = role;
  if (role === undefined) delete (cr.content.outputAssessments as Array<Record<string, unknown>>)[1].evidenceUse;
  f.rehash(cr); const result = f.collect(); assert.equal(result.assets.length, 0); assert.equal(result.manifest[0].status, "not_embedded");
});
for (const corruption of ["hash", "length", "base64", "format", "path", "duplicate", "session", "admission", "code", "review", "source", "source_bytes", "contract"] as const) test(`image chain fails closed for ${corruption}`, () => {
  const f = fixture(), cr = f.get("computation_review");
  if (corruption === "hash") f.outputs[1].sha256 = "a".repeat(64);
  if (corruption === "length") f.outputs[1].bytes++;
  if (corruption === "base64") f.outputs[1].contentBase64 += "\n";
  if (corruption === "format") { const b = Buffer.from("Not an image".repeat(10)); Object.assign(f.outputs[1], { contentBase64: b.toString("base64"), bytes: b.length, sha256: executionHash(b) }); }
  if (corruption === "path") f.outputs[1].relativePath = "outputs/../figure.png";
  if (corruption === "duplicate") f.outputs.push({ ...f.outputs[1] });
  if (corruption === "session") (f.receipt.content.record as Record<string, unknown>).sessionId = "v4-another-session";
  if (corruption === "admission") f.receipt.content.admission = "operator_supplied";
  if (corruption === "code") ((f.receipt.content.record as Record<string, unknown>).codeFiles as Array<Record<string, unknown>>)[0].sha256 = "c".repeat(64);
  if (corruption === "review") f.session.stages.computation_review.status = "pending";
  if (corruption === "source") { (cr.content.outputAssessments as Array<Record<string, unknown>>)[0].evidenceUse = "unresolved_for_claims"; f.rehash(cr); }
  if (corruption === "source_bytes") f.outputs[0].sha256 = "a".repeat(64);
  if (corruption === "contract") { const pdp = f.get("program_data_preparation"); ((pdp.content.programPackage as Record<string, unknown>).outputContracts as Array<Record<string, unknown>>)[1].relativePath = "../../secret.png"; f.rehash(pdp); }
  f.sealReceipt(); assert.equal(f.collect().assets.length, 0);
});
test("bound manifest rejects unsafe asset names, invalid media and malformed image buffers", () => {
  const f = fixture(); const valid = f.collect().manifest; validateManuscriptFigureManifest(valid);
  for (const [key, value] of [["fileName", "../secret.png"], ["mediaType", "text/html"], ["reviewRole", "excluded_from_claims"], ["width", 100000], ["sha256", "bad"]]) {
    const modified = structuredClone(valid); Object.assign(modified[0], { [key]: value }); assert.throws(() => validateManuscriptFigureManifest(modified));
  }
  const damaged = png(); damaged[damaged.length - 1] ^= 1; assert.throws(() => manuscriptImageInfo(damaged), /checksum/);
  assert.throws(() => manuscriptImageInfo(Buffer.from("not an image")), /truncated/);
});
test("new presentation recipe saves original asset bytes and transports them to compiler scratch without science mutation", async t => {
  const f = fixture(), before = JSON.stringify(f.session), root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-figure-service-"));
  let compiles = 0;
  const service = new V4PresentationService({ rootPath: root, readSession: async () => structuredClone(f.session), compiler: async input => {
    compiles++; assert.equal(input.assets?.length, 1); const asset = input.assets![0]; assert.deepEqual(asset.bytes, f.pixels);
    assert.deepEqual(await fs.readFile(path.join(input.workingDirectory, asset.fileName)), f.pixels);
    assert.ok((await fs.readFile(input.texPath, "utf8")).includes(asset.fileName));
    return { pdf: Buffer.from(`%PDF-1.7\n${" ".repeat(600)}\n%%EOF\n`), log: "Synthetic byte-transport fixture; no research code run." };
  } });
  t.after(async () => { service.dispose(); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-figure-service-/); await fs.rm(root, { recursive: true, force: true }); });
  const result = await service.render(f.session.id, "manuscript_draft", { requestId: "with-image" });
  assert.equal(result.status, "succeeded"); assert.equal(result.figureManifest?.[0].reviewRole, "illustration_only"); assert.equal(compiles, 1);
  const directory = path.join(root, f.session.id, result.stageId, result.authoritySha256, result.rendererVersion, result.attemptId);
  assert.deepEqual(await fs.readFile(path.join(directory, result.figureManifest![0].fileName!)), f.pixels);
  assert.equal((await service.readViews(f.session.id, "manuscript_draft"))[0].isCurrentRecipe, true); assert.equal(JSON.stringify(f.session), before);
  const tampered = structuredClone(result); tampered.figureManifest![0].caption = "Unauthorized caption change";
  await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify(tampered));
  await assert.rejects(service.read(f.session.id, "manuscript_draft"), V4PresentationIntegrityError); assert.equal(compiles, 1);
});
test("compiler refuses arbitrary filename transport before accessing a source path", async () => {
  await assert.rejects(compileV4SourcePresentation({ texPath: "DO-NOT-READ", workingDirectory: "DO-NOT-READ", signal: new AbortController().signal,
    assets: [{ fileName: "../secret.png", bytes: png(), byteLength: png().length, sha256: executionHash(png()) }] }), /compiler asset/);
});
