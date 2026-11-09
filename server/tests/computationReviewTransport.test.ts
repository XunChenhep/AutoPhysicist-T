import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  buildComputationReviewEvidenceInventory,
  type ComputationReviewFigureEvidenceManifest,
} from "../src/services/computationReviewEvidence.js";
import { buildEmbeddedJsonTransportHandoff } from "../src/services/manuscriptReviewEvidence.js";
import {
  buildProjectionAttachmentInput,
  diffProjectionPaths,
  WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY,
} from "../src/services/workflow/attachmentPolicy.js";
import {
  buildComputationReviewFileCatalogPromptCopy,
  buildProgramDataPreparationPointerProjection,
  classifyComputationReviewMirrorFamily,
  COMPUTATION_REVIEW_CATALOG_PROMPT_OMITTED_ROW_KEYS,
  COMPUTATION_REVIEW_CATALOG_PROMPT_ROW_KEYS,
  COMPUTATION_REVIEW_MIRROR_POINTER_SCHEMA_VERSION,
  FIGURE_PREVIEW_SKIPPED_REASON,
  figurePreviewsSkippedByEnvironment,
  PROGRAM_DATA_PREPARATION_POINTER_KEYS,
  resolveCatalogCacheFoldDirectory,
  resolveCodeGenerationHandoffPathFromPreparation,
  type ComputationReviewCatalogLike,
  type ComputationReviewProjectedUpstreamRecord,
} from "../src/services/workflow/computationReviewTransport.js";
import {
  buildWorkflowArtifactPack,
  parseWorkflowArtifactMarkers,
  parseWorkflowArtifactReferenceMarkers,
  type WorkflowPromptArtifactInput,
} from "../src/services/workflowPromptInput.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const charterText = fs.readFileSync(path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");
const sourceFile = ts.createSourceFile(orchestratorPath, orchestratorText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const ARCHIVED_COMPUTATION_REVIEW_REQUEST_ID = "1787774248027";
const PROGRAM_EVIDENCE_LABEL_PREFIX = "Program evidence: ";

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

function readArchivedRequestPrompt(t: TestContext, id: string): string | undefined {
  const requestPath = path.join(relayArchive, `req-${id}.json`);
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live relay request is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    prompt?: string;
    request?: { messages?: Array<{ content: string }> };
  };
  return typeof request.prompt === "string" && request.prompt
    ? request.prompt
    : request.request?.messages?.map((message) => message.content).join("\n") ?? "";
}

async function makeTempDirectory(t: TestContext, prefix: string): Promise<string> {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  return directory;
}

async function writeProgramFile(programDirectory: string, relativePath: string, content: string | Buffer): Promise<void> {
  const absolutePath = path.join(programDirectory, ...relativePath.split("/"));
  await fsp.mkdir(path.dirname(absolutePath), { recursive: true });
  await fsp.writeFile(absolutePath, content);
}

/** A minimal single-page PDF with a correct cross-reference table (parsed, never rendered, by the test). */
function minimalPdf(): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

// ---------------------------------------------------------------------------------------
// (6a) Program Data Preparation pointer-replacement projection
// ---------------------------------------------------------------------------------------

function preparationFixture(): Record<string, unknown> {
  return {
    title: "Program Data Preparation",
    summary: "prepared",
    status: "ready",
    dataBindingManifest: { schemaVersion: "manifest-v1", required_inputs: [{ artifactId: "d1", path: "data/x.csv", sha256: "a".repeat(64) }] },
    codeGenerationHandoff: { schemaVersion: "handoff-v1", must_read: [], materialization_smoke_tests: [] },
    coverageManifest: { covered: ["c1"] },
    planCoverageManifest: { items: [{ itemId: "pdp-1", status: "covered" }] },
    conflicts: [],
    blockers: [],
    codeGenerationHandoffPath: "autophysicist-output/s1/program-data-preparation/code_generation_handoff.json",
  };
}

test("the Program Data Preparation pointer projection replaces only byte-identical embedded files and keeps every other field verbatim", () => {
  const record = preparationFixture();
  const manifestFile = `${JSON.stringify(record.dataBindingManifest, null, 2)}\n`;
  const handoffFileDifferent = `${JSON.stringify({ ...(record.codeGenerationHandoff as object), schemaVersion: "handoff-v2" }, null, 2)}\n`;
  const projection = buildProgramDataPreparationPointerProjection(record, [
    { key: "dataBindingManifest", sourcePath: "autophysicist-output/s1/program-data-preparation/data_binding_manifest.json", content: manifestFile },
    { key: "codeGenerationHandoff", sourcePath: "autophysicist-output/s1/program-data-preparation/code_generation_handoff.json", content: handoffFileDifferent },
  ]);
  assert.deepEqual(projection.replacedKeys.map((entry) => entry.key), ["dataBindingManifest"]);
  assert.deepEqual(projection.body.dataBindingManifest, {
    sourcePath: "autophysicist-output/s1/program-data-preparation/data_binding_manifest.json",
    sha256: sha256(manifestFile),
  });
  assert.deepEqual(projection.body.codeGenerationHandoff, record.codeGenerationHandoff, "a copy that differs by one byte stays complete");
  assert.deepEqual(projection.body.planCoverageManifest, record.planCoverageManifest);
  assert.deepEqual(projection.body.coverageManifest, record.coverageManifest);
  assert.deepEqual(projection.body.pointerReplacedTopLevelKeys, ["dataBindingManifest"]);
  assert.deepEqual(projection.omittedKeys, []);
  // Registration audit: the only paths the projection changes or drops are the nested fields
  // of a registered pointer-replaced key (the pointer stands in for the whole value); no
  // other key is omitted or rewritten.
  const diff = diffProjectionPaths(record, projection.body);
  const registry = WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY.program_data_preparation;
  assert.ok(registry?.pointerReplacedKeys);
  assert.deepEqual(Object.keys(registry.pointerReplacedKeys).sort(), [...PROGRAM_DATA_PREPARATION_POINTER_KEYS].sort());
  for (const changedOrOmitted of [...diff.changedPaths, ...diff.omittedPaths]) {
    const topLevel = changedOrOmitted.split(/[.[]/)[0];
    assert.ok(
      Object.prototype.hasOwnProperty.call(registry.pointerReplacedKeys, topLevel),
      `path ${changedOrOmitted} belongs to a registered pointer replacement`,
    );
    assert.ok(registry.pointerReplacedKeys[topLevel].length > 20);
  }
  assert.ok(diff.omittedPaths.every((entry) => entry.startsWith("dataBindingManifest.")));
  assert.ok(!diff.changedPaths.some((entry) => entry.startsWith("codeGenerationHandoff")) && !diff.omittedPaths.some((entry) => entry.startsWith("codeGenerationHandoff")));
  // The manifest file body with the trailing newline is the file form; the marker form without it also matches.
  const withoutNewline = buildProgramDataPreparationPointerProjection(record, [
    { key: "dataBindingManifest", sourcePath: "m.json", content: manifestFile.replace(/\n$/, "") },
  ]);
  assert.deepEqual(withoutNewline.replacedKeys.map((entry) => entry.key), ["dataBindingManifest"]);
  // No registered file: the record projects to itself and carries no replacement marker.
  const untouched = buildProgramDataPreparationPointerProjection(record, []);
  assert.deepEqual(untouched.body, record);
  assert.deepEqual(untouched.replacedKeys, []);
  assert.deepEqual(record, preparationFixture(), "the input record is never mutated");
});

test("resolveCodeGenerationHandoffPathFromPreparation prefers the record's own path and falls back to the sibling file", () => {
  assert.equal(
    resolveCodeGenerationHandoffPathFromPreparation(preparationFixture(), "autophysicist-output/s1/program-data-preparation/program-data-preparation.json"),
    "autophysicist-output/s1/program-data-preparation/code_generation_handoff.json",
  );
  assert.equal(
    resolveCodeGenerationHandoffPathFromPreparation({}, "autophysicist-output\\s1\\program-data-preparation\\program-data-preparation.json"),
    "autophysicist-output/s1/program-data-preparation/code_generation_handoff.json",
  );
  assert.equal(resolveCodeGenerationHandoffPathFromPreparation(undefined, undefined), undefined);
});

test("replay: the archived Computation Review's Program Data Preparation projects to pointers, keeps planCoverageManifest, and saves its bytes", (t) => {
  const prompt = readArchivedRequestPrompt(t, ARCHIVED_COMPUTATION_REVIEW_REQUEST_ID);
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  const preparation = markers.find((entry) => entry.label === "Program Data Preparation JSON");
  const manifest = markers.find((entry) => entry.label === "Program data-binding manifest");
  const handoff = markers.find((entry) => entry.label === `${PROGRAM_EVIDENCE_LABEL_PREFIX}code_generation_handoff.json`);
  assert.ok(preparation && manifest && handoff, "the archived call carries the record, the manifest, and the handoff");
  const record = JSON.parse(preparation.content) as Record<string, unknown>;
  const projection = buildProgramDataPreparationPointerProjection(record, [
    { key: "dataBindingManifest", sourcePath: manifest.sourcePath ?? "", content: manifest.content },
    { key: "codeGenerationHandoff", sourcePath: handoff.sourcePath ?? "", content: handoff.content },
  ]);
  assert.deepEqual(projection.replacedKeys.map((entry) => entry.key), ["dataBindingManifest", "codeGenerationHandoff"]);
  assert.equal(projection.replacedKeys[0]?.sha256, manifest.sha256, "the pointer names the registered manifest by its exact hash");
  assert.equal(projection.replacedKeys[1]?.sha256, handoff.sha256);
  const projected = buildProjectionAttachmentInput(
    "program_data_preparation",
    { id: "program-data-preparation-json", label: "Program Data Preparation JSON", content: preparation.content, sourcePath: preparation.sourcePath, required: true },
    projection,
  );
  assert.ok(!projected.content.includes(manifest.content), "the complete manifest body appears 0 times in the projection");
  assert.ok(!projected.content.includes(handoff.content), "the complete handoff body appears 0 times in the projection");
  const projectedRecord = JSON.parse(projected.content) as Record<string, unknown>;
  assert.equal(JSON.stringify(projectedRecord.planCoverageManifest), JSON.stringify(record.planCoverageManifest), "planCoverageManifest is verbatim");
  assert.equal(projectedRecord.sourceArtifactSha256, preparation.sha256);
  const saved = preparation.content.length - projected.content.length;
  t.diagnostic(`Program Data Preparation: ${preparation.content.length} -> ${projected.content.length} chars (-${saved})`);
  assert.ok(saved >= 20_000, `expected at least 20K chars saved, saw ${saved}`);
});

// ---------------------------------------------------------------------------------------
// (6b) Compact prompt copy of the program-file catalog
// ---------------------------------------------------------------------------------------

test("the catalog prompt copy is a per-row field subset with a legend once and cache directories folded; every omitted row key is registered", () => {
  const catalog: ComputationReviewCatalogLike = {
    schemaVersion: "autophysicist-computation-review-file-catalog-v1",
    generatedAt: "2026-01-01T00:00:00.000Z",
    programRoot: "autophysicist-output/s1/program-check/r1",
    completeFileCount: 5,
    artifactStoreTextCount: 2,
    catalogOnlyCount: 1,
    excludedCacheCount: 2,
    files: [
      { relativePath: "__pycache__/a.cpython-314.pyc", byteSize: 10, sha256: "1".repeat(64), disposition: "excluded_cache", dispositionReason: "cache reason sentence for every cache row" },
      { relativePath: "__pycache__/b.cpython-314.pyc", byteSize: 20, sha256: "2".repeat(64), disposition: "excluded_cache", dispositionReason: "cache reason sentence for every cache row" },
      { relativePath: "a.py", byteSize: 30, sha256: "3".repeat(64), disposition: "artifact_store_text", dispositionReason: "text reason sentence" },
      { relativePath: "copy.py", byteSize: 30, sha256: "3".repeat(64), disposition: "artifact_store_text", dispositionReason: "text reason sentence", duplicateOf: "a.py" },
      { relativePath: "out/fig.pdf", byteSize: 40, sha256: "4".repeat(64), disposition: "catalog_only_binary_or_unrecognized", dispositionReason: "binary reason sentence" },
    ],
  };
  const copy = buildComputationReviewFileCatalogPromptCopy(catalog, { sourceArtifactPath: "autophysicist-output/s1/computation-review-input/program-file-catalog.json", sourceArtifactSha256: "f".repeat(64) });
  const parsed = JSON.parse(copy.content) as Record<string, unknown>;
  assert.equal(parsed.completeFileCount, 5);
  assert.equal(parsed.sourceArtifactSha256, "f".repeat(64));
  assert.deepEqual(parsed.rowKeys, [...COMPUTATION_REVIEW_CATALOG_PROMPT_ROW_KEYS]);
  assert.deepEqual(parsed.files, [
    { relativePath: "a.py", byteSize: 30, sha256: "3".repeat(64), dispositionCode: "T" },
    { relativePath: "copy.py", byteSize: 30, sha256: "3".repeat(64), dispositionCode: "T" },
    { relativePath: "out/fig.pdf", byteSize: 40, sha256: "4".repeat(64), dispositionCode: "B" },
  ]);
  assert.deepEqual(parsed.foldedCacheDirectories, [{ directory: "__pycache__/", fileCount: 2, byteSize: 30, dispositionCode: "C" }]);
  assert.deepEqual(parsed.dispositionLegend, {
    C: { disposition: "excluded_cache", reason: "cache reason sentence for every cache row" },
    T: { disposition: "artifact_store_text", reason: "text reason sentence" },
    B: { disposition: "catalog_only_binary_or_unrecognized", reason: "binary reason sentence" },
  });
  // Omitted-row-key registration: every key of a disk row that a prompt row does not carry has a reason.
  const diskRowKeys = new Set(catalog.files.flatMap((row) => Object.keys(row)));
  const promptRowKeys = new Set((parsed.files as Array<Record<string, unknown>>).flatMap((row) => Object.keys(row)));
  const omitted = [...diskRowKeys].filter((key) => !promptRowKeys.has(key)).sort();
  assert.deepEqual(omitted, ["disposition", "dispositionReason", "duplicateOf", "extension"].filter((key) => diskRowKeys.has(key)));
  for (const key of omitted) {
    assert.ok(COMPUTATION_REVIEW_CATALOG_PROMPT_OMITTED_ROW_KEYS[key]?.length > 20, `omitted catalog row key ${key} is registered with a reason`);
  }
  assert.equal(resolveCatalogCacheFoldDirectory("src/__pycache__/x.pyc"), "src/__pycache__/");
  assert.equal(resolveCatalogCacheFoldDirectory("build/x.pyc"), "build/");
  assert.equal(resolveCatalogCacheFoldDirectory("x.pyc"), "./");
});

test("replay: the archived program-file catalog compacts by at least 15K chars with every non-cache file and its hash kept", (t) => {
  const prompt = readArchivedRequestPrompt(t, ARCHIVED_COMPUTATION_REVIEW_REQUEST_ID);
  if (!prompt) return;
  const marker = parseWorkflowArtifactMarkers(prompt).find((entry) => entry.label.startsWith("Complete mechanical program-file catalog"));
  assert.ok(marker);
  const catalog = JSON.parse(marker.content) as ComputationReviewCatalogLike;
  const copy = buildComputationReviewFileCatalogPromptCopy(catalog, { sourceArtifactPath: marker.sourcePath ?? "", sourceArtifactSha256: marker.sha256 });
  const parsed = JSON.parse(copy.content) as { files: Array<{ relativePath: string; sha256: string }>; foldedCacheDirectories: Array<{ directory: string; fileCount: number }> };
  const nonCache = catalog.files.filter((row) => row.disposition !== "excluded_cache");
  assert.equal(parsed.files.length, nonCache.length);
  for (const row of nonCache) {
    assert.ok(parsed.files.some((entry) => entry.relativePath === row.relativePath && entry.sha256 === row.sha256), `${row.relativePath} keeps its hash`);
  }
  assert.equal(parsed.foldedCacheDirectories.reduce((sum, entry) => sum + entry.fileCount, 0), catalog.files.length - nonCache.length);
  const saved = marker.content.length - copy.content.length;
  t.diagnostic(`program-file catalog: ${marker.content.length} -> ${copy.content.length} chars (-${saved}); ${parsed.foldedCacheDirectories.length} cache director${parsed.foldedCacheDirectories.length === 1 ? "y" : "ies"} folded`);
  assert.ok(saved >= 15_000, `expected at least 15K chars saved, saw ${saved}`);
});

// ---------------------------------------------------------------------------------------
// (6c) Mirror families in evidence discovery
// ---------------------------------------------------------------------------------------

test("mirror-family classification is lexical and session-bound", () => {
  assert.equal(classifyComputationReviewMirrorFamily(".autophysicist-artifacts/sources/x-abc/ledger.json"), "staged_immutable_input");
  assert.equal(classifyComputationReviewMirrorFamily(".autophysicist-artifacts/inputs/x-abc.txt"), "staged_immutable_input");
  assert.equal(classifyComputationReviewMirrorFamily("program-data-preparation.json"), "data_preparation_copy");
  assert.equal(classifyComputationReviewMirrorFamily("program-data-preparation/data_binding_manifest.json"), "data_preparation_copy");
  assert.equal(classifyComputationReviewMirrorFamily("autophysicist-output/s1/derivation/top-derivation.json", { sessionId: "s1" }), "nested_session_output");
  assert.equal(classifyComputationReviewMirrorFamily("autophysicist-output/s1/derivation/top-derivation.json", { sessionId: "s2" }), undefined);
  assert.equal(classifyComputationReviewMirrorFamily("autophysicist-output/s1/derivation/top-derivation.json"), undefined);
  assert.equal(classifyComputationReviewMirrorFamily("outputs/results.json"), undefined);
  assert.equal(classifyComputationReviewMirrorFamily("data_binding_manifest.json"), undefined);
  assert.equal(classifyComputationReviewMirrorFamily("program-data-preparation-notes.json"), undefined);
});

test("evidence discovery registers mirrors as references or pointers, keeps unique mirrors, and leaves the disk catalog complete", async (t) => {
  const workspacePath = await makeTempDirectory(t, "ap-cr-mirror-");
  const sessionId = "s1";
  const programDirectory = path.join(workspacePath, "autophysicist-output", sessionId, "program-check", "r1");
  const ledger = `${JSON.stringify({ schemaVersion: "ledger-v1", entries: [{ id: "L1" }] }, null, 2)}\n`;
  const manifest = `${JSON.stringify({ schemaVersion: "manifest-v1", required_inputs: [] }, null, 2)}\n`;
  const preparationRecord = { ...preparationFixture(), dataBindingManifest: JSON.parse(manifest) as unknown };
  const preparation = `${JSON.stringify(preparationRecord, null, 2)}\n`;
  const review = `${JSON.stringify({ id: "review-1", status: "passed", reviewText: JSON.stringify({ id: "review-1", status: "passed" }) }, null, 2)}\n`;
  const payload = "a,b\n1,2\n";
  const history = `${JSON.stringify({ revision: "historical", bound: true }, null, 2)}\n`;
  await writeProgramFile(programDirectory, "main.py", "print(1)\n");
  await writeProgramFile(programDirectory, "data/x.csv", payload);
  await writeProgramFile(programDirectory, "data_binding_manifest.json", manifest);
  await writeProgramFile(programDirectory, ".autophysicist-artifacts/sources/ledger-abc/source_formula_ledger.json", ledger);
  await writeProgramFile(programDirectory, ".autophysicist-artifacts/sources/data-x/x.csv", payload);
  await writeProgramFile(programDirectory, ".autophysicist-artifacts/sources/hist-1/history.json", history);
  await writeProgramFile(programDirectory, "program-data-preparation.json", preparation);
  await writeProgramFile(programDirectory, "program-data-preparation/program-data-preparation.json", preparation);
  await writeProgramFile(programDirectory, "program-data-preparation/data_binding_manifest.json", manifest);
  await writeProgramFile(programDirectory, `autophysicist-output/${sessionId}/derivation-review/derivation-review.json`, review);
  await writeProgramFile(programDirectory, `autophysicist-output/${sessionId}/source-formula-ledger/source_formula_ledger.json`, ledger);
  await writeProgramFile(programDirectory, "__pycache__/main.cpython-314.pyc", Buffer.from([1, 2, 3]));

  const preparationProjection = buildProgramDataPreparationPointerProjection(preparationRecord, [
    { key: "dataBindingManifest", sourcePath: `autophysicist-output/${sessionId}/program-data-preparation/data_binding_manifest.json`, content: manifest },
  ]);
  const projectedPreparation = buildProjectionAttachmentInput(
    "program_data_preparation",
    { id: "program-data-preparation-json", label: "Program Data Preparation JSON", content: preparation, sourcePath: `autophysicist-output/${sessionId}/program-data-preparation/program-data-preparation.json`, required: true },
    preparationProjection,
  );
  const reviewHandoff = buildEmbeddedJsonTransportHandoff(review, `autophysicist-output/${sessionId}/derivation-review/derivation-review.json`, ["reviewText"]);
  const upstream: WorkflowPromptArtifactInput[] = [
    { id: "source-formula-ledger-json", label: "Source Formula Ledger JSON", content: ledger, sourcePath: `autophysicist-output/${sessionId}/source-formula-ledger/source_formula_ledger.json`, required: false },
    { id: "derivation-review-json", label: "Derivation Review JSON (engine transport handoff)", content: reviewHandoff.content, required: true },
    { id: projectedPreparation.id, label: projectedPreparation.label, content: projectedPreparation.content, required: true },
    { id: "program-data-binding-manifest", label: "Program data-binding manifest", content: manifest, sourcePath: `autophysicist-output/${sessionId}/program-data-preparation/data_binding_manifest.json`, required: false },
  ];
  const upstreamPack = buildWorkflowArtifactPack(upstream);
  const projectedUpstreamRecords: ComputationReviewProjectedUpstreamRecord[] = [
    { sha256: sha256(preparation), sourcePath: `autophysicist-output/${sessionId}/program-data-preparation/program-data-preparation.json`, label: projectedPreparation.label, registeredArtifactId: upstreamPack.artifacts[2].id, transportForm: "projection" },
    { sha256: sha256(review), sourcePath: `autophysicist-output/${sessionId}/derivation-review/derivation-review.json`, label: upstream[1].label, registeredArtifactId: upstreamPack.artifacts[1].id, transportForm: "transport handoff" },
  ];

  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath: path.join(workspacePath, "autophysicist-output", sessionId, "computation-review-input", "program-file-catalog.json"),
    sessionId,
    projectedUpstreamRecords,
    skipFigurePreviews: true,
  });
  const pack = buildWorkflowArtifactPack([...upstream, ...inventory.artifactInputs]);
  const bodies = parseWorkflowArtifactMarkers(pack.text);
  const references = parseWorkflowArtifactReferenceMarkers(pack.text);
  const bodiesWithContent = (content: string) => bodies.filter((entry) => entry.content === content || `${entry.content}\n` === content);

  // Ledger: exactly one body (the explicit upstream entry); both mirrors are references to it.
  const ledgerBodies = bodiesWithContent(ledger);
  assert.equal(ledgerBodies.length, 1);
  assert.equal(ledgerBodies[0].id, upstreamPack.artifacts[0].id);
  const ledgerReferences = references.filter((entry) => entry.sha256 === sha256(ledger));
  assert.equal(ledgerReferences.length, 2);
  for (const reference of ledgerReferences) {
    assert.equal(reference.duplicateOf, upstreamPack.artifacts[0].id);
  }
  // The complete Program Data Preparation and Derivation Review records appear 0 times.
  assert.equal(bodiesWithContent(preparation).length, 0);
  assert.equal(bodiesWithContent(review).length, 0);
  const planCoverageCarriers = bodies.filter((entry) => {
    try {
      const parsed = JSON.parse(entry.content) as Record<string, unknown>;
      return JSON.stringify(parsed.planCoverageManifest) === JSON.stringify(preparationRecord.planCoverageManifest);
    } catch {
      return false;
    }
  });
  assert.equal(planCoverageCarriers.length, 1, "planCoverageManifest is carried once, by the projected record");
  assert.equal(planCoverageCarriers[0].id, upstreamPack.artifacts[2].id);
  // Their mirrors are engine pointer bodies naming the transformed attachment.
  const pointerBodies = bodies.filter((entry) => entry.content.includes(COMPUTATION_REVIEW_MIRROR_POINTER_SCHEMA_VERSION));
  assert.deepEqual(
    pointerBodies.map((entry) => (JSON.parse(entry.content) as { relativePath: string }).relativePath).sort(),
    [
      `autophysicist-output/${sessionId}/derivation-review/derivation-review.json`,
      "program-data-preparation.json",
      "program-data-preparation/program-data-preparation.json",
    ],
  );
  for (const pointer of pointerBodies) {
    const parsed = JSON.parse(pointer.content) as Record<string, unknown>;
    assert.ok(typeof parsed.registeredArtifactId === "string" && upstreamPack.artifacts.some((entry) => entry.id === parsed.registeredArtifactId));
    assert.match(pointer.label, /engine pointer/);
    assert.equal(pointer.sourcePath, undefined);
  }
  // Manifest: the upstream entry is the body; the executed root copy and the prepared-data copy are references.
  assert.equal(bodiesWithContent(manifest).length, 1);
  assert.equal(references.filter((entry) => entry.sha256 === sha256(manifest) && entry.duplicateOf === upstreamPack.artifacts[3].id).length, 2);
  // A staged input that also exists at its declared path: the declared path is the canonical body, the staged alias the reference.
  const payloadBodies = bodiesWithContent(payload);
  assert.equal(payloadBodies.length, 1);
  assert.match(payloadBodies[0].id, /^program-file-data-x\.csv-/);
  assert.equal(references.filter((entry) => entry.sha256 === sha256(payload)).length, 1);
  assert.match(references.find((entry) => entry.sha256 === sha256(payload))!.id, /^program-file-\.autophysicist-artifacts-sources-data-x-x\.csv-/);
  // A mirror with unique bytes (an explicitly bound historical revision) stays registered in full.
  assert.equal(bodiesWithContent(history).length, 1);
  // Registration order: every non-mirror file first, then the mirror families.
  const firstMirror = inventory.registrations.findIndex((entry) => entry.mirrorFamily);
  assert.ok(firstMirror > 0);
  assert.ok(inventory.registrations.slice(firstMirror).every((entry) => entry.mirrorFamily));
  assert.ok(inventory.registrations.slice(0, firstMirror).every((entry) => !entry.mirrorFamily));
  assert.deepEqual(
    inventory.registrations.filter((entry) => entry.form === "mirror_pointer").map((entry) => entry.relativePath).sort(),
    pointerBodies.map((entry) => (JSON.parse(entry.content) as { relativePath: string }).relativePath).sort(),
  );
  // The disk catalog is complete and unchanged in schema: every file, every field, dispositions untouched.
  const diskCatalog = JSON.parse(await fsp.readFile(inventory.catalogPath, "utf8")) as ComputationReviewCatalogLike & { files: Array<Record<string, unknown>> };
  assert.deepEqual(diskCatalog, JSON.parse(JSON.stringify(inventory.catalog)));
  assert.equal(diskCatalog.completeFileCount, 12);
  for (const row of diskCatalog.files) {
    for (const key of ["relativePath", "byteSize", "sha256", "extension", "disposition", "dispositionReason"]) {
      assert.ok(Object.prototype.hasOwnProperty.call(row, key), `disk catalog row keeps ${key}`);
    }
  }
  assert.equal(diskCatalog.files.find((row) => row.relativePath === "program-data-preparation.json")?.disposition, "artifact_store_text");
  // The registered catalog is the compact prompt copy, without a source path, naming the disk file inside.
  const catalogInput = inventory.artifactInputs.find((entry) => entry.id === "computation-review-program-file-catalog");
  assert.ok(catalogInput);
  assert.match(catalogInput.label, /^Complete mechanical program-file catalog/);
  assert.equal(catalogInput.sourcePath, undefined);
  assert.equal(catalogInput.content, inventory.catalogPromptCopy);
  const promptCatalog = JSON.parse(inventory.catalogPromptCopy) as { sourceArtifactPath: string; sourceArtifactSha256: string; files: Array<Record<string, unknown>>; foldedCacheDirectories: Array<{ directory: string; fileCount: number }> };
  assert.equal(promptCatalog.sourceArtifactSha256, sha256(await fsp.readFile(inventory.catalogPath)));
  assert.match(promptCatalog.sourceArtifactPath, /program-file-catalog\.json$/);
  assert.ok(promptCatalog.files.every((row) => !("dispositionReason" in row) && !("extension" in row)));
  assert.deepEqual(promptCatalog.foldedCacheDirectories, [{ directory: "__pycache__/", fileCount: 1, byteSize: 3, dispositionCode: "C" }]);
  assert.ok(inventory.catalogPromptCopy.length < JSON.stringify(inventory.catalog, null, 2).length);
});

test("without a session id or projected records the discovery keeps its legacy registration of every text file", async (t) => {
  const workspacePath = await makeTempDirectory(t, "ap-cr-legacy-");
  const programDirectory = path.join(workspacePath, "program");
  const preparation = `${JSON.stringify(preparationFixture(), null, 2)}\n`;
  await writeProgramFile(programDirectory, "main.py", "print(1)\n");
  await writeProgramFile(programDirectory, "program-data-preparation.json", preparation);
  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath: path.join(workspacePath, "review-input", "program-file-catalog.json"),
    skipFigurePreviews: true,
  });
  const bodies = parseWorkflowArtifactMarkers(inventory.artifactPack.text);
  assert.ok(bodies.some((entry) => entry.content === preparation.replace(/\n$/, "") || entry.content === preparation), "a mirror the call does not carry in transformed form is registered in full");
  assert.deepEqual(inventory.registrations.map((entry) => [entry.relativePath, entry.form, entry.mirrorFamily]), [
    ["main.py", "body", undefined],
    ["program-data-preparation.json", "body", "data_preparation_copy"],
  ]);
});

// ---------------------------------------------------------------------------------------
// (6d) Figure previews: operator opt-out with a recorded reason
// ---------------------------------------------------------------------------------------

test("AP_SKIP_FIGURE_PREVIEWS=1 skips first-page preview rendering and records the reason on the entry and the manifest", async (t) => {
  assert.equal(figurePreviewsSkippedByEnvironment({ AP_SKIP_FIGURE_PREVIEWS: "1" }), true);
  assert.equal(figurePreviewsSkippedByEnvironment({ AP_SKIP_FIGURE_PREVIEWS: "true" }), true);
  assert.equal(figurePreviewsSkippedByEnvironment({ AP_SKIP_FIGURE_PREVIEWS: "0" }), false);
  assert.equal(figurePreviewsSkippedByEnvironment({}), false);

  const workspacePath = await makeTempDirectory(t, "ap-cr-preview-");
  const programDirectory = path.join(workspacePath, "program");
  await writeProgramFile(programDirectory, "figures/fig_result.pdf", minimalPdf());
  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath: path.join(workspacePath, "review-input", "program-file-catalog.json"),
    declaredFigurePaths: ["figures/fig_result.pdf"],
    skipFigurePreviews: true,
  });
  assert.deepEqual(inventory.figureFiles, ["figures/fig_result.pdf"]);
  assert.deepEqual(inventory.figurePreviewFiles, []);
  assert.equal(inventory.previewSkippedReason, FIGURE_PREVIEW_SKIPPED_REASON);
  const manifest = JSON.parse(await fsp.readFile(inventory.figureEvidenceManifestPath, "utf8")) as ComputationReviewFigureEvidenceManifest;
  assert.equal(manifest.previewSkippedReason, FIGURE_PREVIEW_SKIPPED_REASON);
  assert.equal(manifest.previewTransport, "local_preview_files_available_for_optional_api_attachment");
  const entry = manifest.figures[0];
  assert.ok(entry);
  assert.equal(entry.parseStatus, "parsed_without_preview");
  assert.equal(entry.pdfHeaderValid, true);
  assert.equal(entry.pageCount, 1);
  assert.equal(entry.previewSkippedReason, FIGURE_PREVIEW_SKIPPED_REASON);
  assert.equal(entry.previewPath, undefined);
  assert.equal(entry.issue, undefined, "a skipped preview is not presented as a rendering failure");
  assert.ok(!fs.existsSync(path.join(path.dirname(inventory.figureEvidenceManifestPath), "figure-previews")), "no preview file is written");
});

// ---------------------------------------------------------------------------------------
// (6e) Orchestrator wiring, registry, charter
// ---------------------------------------------------------------------------------------

test("inherited v3 compatibility: Computation Review registers the ledger and the handoff explicitly, projects the preparation record, hands the transformed-record hashes to discovery, and shows the figureAudit template once", () => {
  const review = methodText("generateApiComputationReviewPayload");
  assert.match(review, /buildProgramDataPreparationPointerAttachment\(\s*session,\s*\{\s*id: "program-data-preparation-json"/);
  assert.match(review, /\{ key: "dataBindingManifest", path: workflow\.programDataBindingManifestPath \},\s*\{ key: "codeGenerationHandoff", path: codeGenerationHandoffJsonPath \}/);
  assert.match(review, /"source_formula_ledger", \{\s*id: "source-formula-ledger-json",\s*label: "Source Formula Ledger JSON",\s*path: workflow\.sourceFormulaLedgerJsonPath,\s*required: false/);
  assert.match(review, /id: "code-generation-handoff-json",\s*label: "Code Generation Handoff JSON",\s*path: codeGenerationHandoffJsonPath,\s*required: false/);
  assert.ok(review.indexOf('"source-formula-ledger-json"') < review.indexOf('"data-intake-validation-json"'), "the ledger is registered among the upstream specs, ahead of the execution evidence");
  assert.ok(review.indexOf("const evidenceInventory = await buildComputationReviewEvidenceInventory") > review.indexOf("const upstreamArtifactInputs: WorkflowPromptArtifactInput[] = []"), "discovery runs after the upstream inputs exist");
  assert.match(review, /sessionId: session\.id,\s*projectedUpstreamRecords,/);
  assert.match(review, /const recordPath = artifact\.path === undefined \? artifact\.recordPath : undefined;/);
  assert.match(review, /buildWorkflowArtifactPack\(\[\s*\.\.\.upstreamArtifactInputs,\s*\.\.\.evidenceInventory\.artifactInputs/);
  assert.match(review, /figureAudit: figureFiles\.length\s*\?\s*\[\s*\{/);
  assert.doesNotMatch(review, /figureAudit: figureFiles\.map\(/);
  assert.match(review, /A Program Data Preparation value shown as \{ sourcePath, sha256 \} is byte-identical to the artifact registered in this call/);
  assert.match(review, /appears as an AP_ARTIFACT_REFERENCE alias of that body/);
  assert.match(review, /figurePreviewRenderingSkippedReason: evidenceInventory\.previewSkippedReason \?\? null/);
  const helper = methodText("buildProgramDataPreparationPointerAttachment");
  assert.match(helper, /buildProjectionAttachmentInput\(\s*"program_data_preparation"/);
  assert.match(helper, /path: undefined,\s*recordPath: entry\.path,\s*content: projected\.content/);
  assert.match(helper, /if \(!projection\.replacedKeys\.length\) \{\s*return \[\{ \.\.\.entry, content: raw \}\];/, "a record whose copies differ is attached as before");
  const registry = WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY.program_data_preparation;
  assert.ok(registry);
  assert.deepEqual(registry.keys, {});
  assert.deepEqual(Object.keys(registry.pointerReplacedKeys ?? {}).sort(), [...PROGRAM_DATA_PREPARATION_POINTER_KEYS].sort());
  assert.match(charterText, /AP_SKIP_FIGURE_PREVIEWS=1/);
  assert.match(charterText, /pointer-replacement projection/);
  assert.match(charterText, /program-file catalog/);
});

// ---------------------------------------------------------------------------------------
// (6f) Full replay of the archived Computation Review composition
// ---------------------------------------------------------------------------------------

test("replay: the archived Computation Review recomposed - complete PDP/review bodies 0 times, ledger once with its mirror as a reference, planCoverageManifest present", async (t) => {
  const prompt = readArchivedRequestPrompt(t, ARCHIVED_COMPUTATION_REVIEW_REQUEST_ID);
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  const references = parseWorkflowArtifactReferenceMarkers(prompt);
  const bodyById = new Map(markers.map((entry) => [entry.id, entry] as const));
  const preparation = markers.find((entry) => entry.label === "Program Data Preparation JSON");
  const manifest = markers.find((entry) => entry.label === "Program data-binding manifest");
  const handoff = markers.find((entry) => entry.label === `${PROGRAM_EVIDENCE_LABEL_PREFIX}code_generation_handoff.json`);
  const review = markers.find((entry) => entry.label === "Derivation Review JSON");
  const ledgerMirror = markers.find(
    (entry) => entry.label.startsWith(`${PROGRAM_EVIDENCE_LABEL_PREFIX}.autophysicist-artifacts/sources/`) && /source_formula_ledger\.json$/.test(entry.label),
  );
  assert.ok(preparation && manifest && handoff && review && ledgerMirror, "the archived call carries every record this replay rebuilds");
  const sessionId = /autophysicist-output\/([^/]+)\//.exec(preparation.sourcePath ?? "")?.[1] ?? "";
  assert.ok(sessionId);

  // Rebuild the executed program directory from the archived bodies and aliases (binaries are not in the prompt).
  const workspacePath = await makeTempDirectory(t, "ap-cr-");
  const programDirectory = path.join(workspacePath, "p");
  const evidencePaths = new Set<string>();
  for (const marker of markers) {
    if (!marker.label.startsWith(PROGRAM_EVIDENCE_LABEL_PREFIX)) continue;
    const relativePath = marker.label.slice(PROGRAM_EVIDENCE_LABEL_PREFIX.length);
    await writeProgramFile(programDirectory, relativePath, marker.content);
    evidencePaths.add(relativePath);
  }
  for (const reference of references) {
    if (!reference.label.startsWith(PROGRAM_EVIDENCE_LABEL_PREFIX)) continue;
    const canonical = bodyById.get(reference.duplicateOf);
    assert.ok(canonical, `alias ${reference.id} resolves to a body`);
    const relativePath = reference.label.slice(PROGRAM_EVIDENCE_LABEL_PREFIX.length);
    await writeProgramFile(programDirectory, relativePath, canonical.content);
    evidencePaths.add(relativePath);
  }
  assert.ok(evidencePaths.has("program-data-preparation.json") && evidencePaths.has("data_binding_manifest.json"));

  // Upstream inputs in the current transport form: the archived entries in order, the
  // preparation record as the pointer projection, the Derivation Review as the handoff, the
  // ledger and the handoff registered explicitly, and the inventory entries regenerated.
  const baseId = (id: string): string => id.replace(/-[a-f0-9]{12}$/, "");
  const preparationProjection = buildProgramDataPreparationPointerProjection(JSON.parse(preparation.content) as Record<string, unknown>, [
    { key: "dataBindingManifest", sourcePath: manifest.sourcePath ?? "", content: manifest.content },
    { key: "codeGenerationHandoff", sourcePath: `autophysicist-output/${sessionId}/program-data-preparation/code_generation_handoff.json`, content: handoff.content },
  ]);
  assert.equal(preparationProjection.replacedKeys.length, 2);
  const projectedPreparation = buildProjectionAttachmentInput(
    "program_data_preparation",
    { id: baseId(preparation.id), label: preparation.label, content: preparation.content, sourcePath: preparation.sourcePath, required: true },
    preparationProjection,
  );
  const reviewHandoff = buildEmbeddedJsonTransportHandoff(review.content, review.sourcePath ?? "", ["reviewText"]);
  const upstream: WorkflowPromptArtifactInput[] = [];
  for (const marker of markers) {
    if (marker.label.startsWith(PROGRAM_EVIDENCE_LABEL_PREFIX) || marker.id.startsWith("computation-review-")) continue;
    if (marker.id === preparation.id) {
      upstream.push({ id: projectedPreparation.id, label: projectedPreparation.label, content: projectedPreparation.content, required: true, mode: "full" });
      upstream.push({ id: baseId(manifest.id), label: manifest.label, content: manifest.content, sourcePath: manifest.sourcePath, required: false, mode: "full" });
      upstream.push({ id: "code-generation-handoff-json", label: "Code Generation Handoff JSON", content: handoff.content, sourcePath: `autophysicist-output/${sessionId}/program-data-preparation/code_generation_handoff.json`, required: false, mode: "full" });
      continue;
    }
    if (marker.id === manifest.id) continue;
    if (marker.id === review.id) {
      upstream.push({ id: baseId(review.id), label: `${review.label} (engine transport handoff)`, content: reviewHandoff.content, required: true, mode: "full" });
      continue;
    }
    if (baseId(marker.id) === "data-intake-validation-json") {
      upstream.push({ id: "source-formula-ledger-json", label: "Source Formula Ledger JSON", content: ledgerMirror.content, sourcePath: `autophysicist-output/${sessionId}/source-formula-ledger/source_formula_ledger.json`, required: false, mode: "full" });
    }
    upstream.push({ id: baseId(marker.id), label: marker.label, content: marker.content, sourcePath: marker.sourcePath, required: marker.required, mode: marker.mode as WorkflowPromptArtifactInput["mode"] });
  }
  const upstreamPack = buildWorkflowArtifactPack(upstream);
  const registeredId = (id: string): string => {
    const entry = upstreamPack.artifacts.find((candidate) => candidate.id.startsWith(`${id}-`));
    assert.ok(entry, `${id} is registered`);
    return entry.id;
  };
  const projectedUpstreamRecords: ComputationReviewProjectedUpstreamRecord[] = [
    { sha256: preparation.sha256, sourcePath: preparation.sourcePath ?? "", label: projectedPreparation.label, registeredArtifactId: registeredId(baseId(preparation.id)), transportForm: "projection" },
    { sha256: review.sha256, sourcePath: review.sourcePath ?? "", label: `${review.label} (engine transport handoff)`, registeredArtifactId: registeredId(baseId(review.id)), transportForm: "transport handoff" },
  ];
  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath: path.join(workspacePath, "autophysicist-output", sessionId, "computation-review-input", "program-file-catalog.json"),
    stage: "Computation Review",
    sessionId,
    projectedUpstreamRecords,
    skipFigurePreviews: true,
  });
  const pack = buildWorkflowArtifactPack([...upstream, ...inventory.artifactInputs]);
  const bodies = parseWorkflowArtifactMarkers(pack.text);
  const aliases = parseWorkflowArtifactReferenceMarkers(pack.text);

  // Complete Program Data Preparation and Derivation Review bodies: 0 times.
  assert.equal(bodies.filter((entry) => entry.sha256 === preparation.sha256).length, 0);
  assert.equal(bodies.filter((entry) => entry.sha256 === review.sha256).length, 0);
  const archivedPlanCoverage = JSON.stringify((JSON.parse(preparation.content) as Record<string, unknown>).planCoverageManifest);
  assert.ok(archivedPlanCoverage.length > 10_000, "the archived record carries the API-authored planCoverageManifest");
  const planCoverageCarriers = bodies.filter((entry) => {
    try {
      return JSON.stringify((JSON.parse(entry.content) as Record<string, unknown>).planCoverageManifest) === archivedPlanCoverage;
    } catch {
      return false;
    }
  });
  assert.equal(planCoverageCarriers.length, 1, "planCoverageManifest is present exactly once (the projected record)");
  assert.equal(planCoverageCarriers[0].id, registeredId(baseId(preparation.id)));
  const pointerPaths = bodies
    .filter((entry) => entry.content.includes(COMPUTATION_REVIEW_MIRROR_POINTER_SCHEMA_VERSION))
    .map((entry) => (JSON.parse(entry.content) as { relativePath: string }).relativePath)
    .sort();
  assert.deepEqual(pointerPaths, [
    `.autophysicist-artifacts/sources/${[...evidencePaths].find((entry) => /^\.autophysicist-artifacts\/sources\/.*derivation-review\.json$/.test(entry))!.split("/").slice(2).join("/")}`,
    `autophysicist-output/${sessionId}/derivation-review/derivation-review.json`,
    "program-data-preparation.json",
    "program-data-preparation/program-data-preparation.json",
  ]);
  // Ledger: exactly one body (the explicit entry) and every mirror an alias of it.
  const ledgerId = registeredId("source-formula-ledger-json");
  assert.equal(bodies.filter((entry) => entry.sha256 === ledgerMirror.sha256).length, 1);
  assert.equal(bodies.find((entry) => entry.sha256 === ledgerMirror.sha256)?.id, ledgerId);
  const ledgerAliases = aliases.filter((entry) => entry.sha256 === ledgerMirror.sha256);
  assert.equal(ledgerAliases.length, 2, "the staged immutable copy and the nested session copy are aliases");
  assert.ok(ledgerAliases.every((entry) => entry.duplicateOf === ledgerId));
  assert.ok(ledgerAliases.some((entry) => /^program-file-\.autophysicist-artifacts-sources-/.test(entry.id)));
  // Handoff and manifest: the explicit entries are the bodies; executed-path and prepared-data copies are aliases.
  assert.equal(bodies.filter((entry) => entry.sha256 === handoff.sha256).length, 1);
  assert.equal(bodies.find((entry) => entry.sha256 === handoff.sha256)?.id, registeredId("code-generation-handoff-json"));
  assert.equal(aliases.filter((entry) => entry.sha256 === handoff.sha256).length, 2);
  assert.equal(bodies.filter((entry) => entry.sha256 === manifest.sha256).length, 1);
  assert.equal(aliases.filter((entry) => entry.sha256 === manifest.sha256).length, 2);
  // Every other program file the archived call inlined is still inlined exactly once.
  for (const marker of markers) {
    if (!marker.label.startsWith(PROGRAM_EVIDENCE_LABEL_PREFIX)) continue;
    if (marker.id === handoff.id || marker.id === ledgerMirror.id) continue;
    assert.equal(bodies.filter((entry) => entry.sha256 === marker.sha256).length, 1, `${marker.label} stays inlined once`);
  }

  // Savings against the archived registrations segment. The explicit ledger entry costs what
  // its formerly inlined mirror cost (a visibility fix, not a byte saving); the projection,
  // the compact catalog, and the Derivation Review handoff are the byte savings, while the
  // pointer bodies prevent the untransformed record copies (the complete Program Data
  // Preparation and Derivation Review mirrors) from re-entering the call. The replay lacks
  // the binaries, so the archived catalog rows and figure manifest of those files are the
  // only unattributed part.
  const start = prompt.indexOf("Exact current-call Artifact Store registrations:");
  const end = prompt.indexOf("\nArtifact-access requirement:", start);
  assert.ok(start >= 0 && end > start);
  const archivedChars = end - start;
  const saved = archivedChars - pack.text.length;
  const catalogMarker = markers.find((entry) => entry.label.startsWith("Complete mechanical program-file catalog"));
  const catalogInput = inventory.artifactInputs.find((entry) => entry.id === "computation-review-program-file-catalog");
  const avoidedUntransformedCopies = [preparation, review]
    .map((record) => record.content.length)
    .reduce((sum, chars) => sum + chars, 0);
  t.diagnostic(
    `Computation Review registrations: ${archivedChars} -> ${pack.text.length} chars (-${saved}); ` +
      `preparation ${preparation.content.length} -> ${projectedPreparation.content.length}; ` +
      `catalog ${catalogMarker?.content.length ?? 0} -> ${catalogInput?.content?.length ?? 0}; ` +
      `ledger ${ledgerMirror.content.length} chars registered once as the explicit entry (2 mirrors as aliases); ` +
      `${avoidedUntransformedCopies} chars of untransformed record mirrors kept out of the call by pointers`,
  );
  assert.ok(saved >= 40_000, `expected at least 40K chars saved on the archived call, saw ${saved}`);
  assert.ok(avoidedUntransformedCopies >= 90_000);
});
