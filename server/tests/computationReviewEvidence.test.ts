import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildComputationReviewEvidenceInventory,
  classifyComputationReviewFile,
} from "../src/services/computationReviewEvidence.js";
import { buildWorkflowArtifactPack } from "../src/services/workflowPromptInput.js";

test("declared PDF outputs without fig/plot names are selected as figures; administrative names stay excluded", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-declared-figures-"));
  t.after(() => fs.rm(workspacePath, { recursive: true, force: true }));
  const programDirectory = path.join(workspacePath, "program");
  const catalogPath = path.join(workspacePath, "review-input", "program-file-catalog.json");
  await fs.mkdir(path.join(programDirectory, "outputs"), { recursive: true });
  await fs.writeFile(path.join(programDirectory, "outputs", "deltap_map.pdf"), Buffer.from([0x25, 0x50, 0x44, 0x46]));
  await fs.writeFile(path.join(programDirectory, "outputs", "run_summary.pdf"), Buffer.from([0x25, 0x50, 0x44, 0x46]));

  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath,
    declaredFigurePaths: ["outputs/deltap_map.pdf", "outputs/run_summary.pdf"],
  });

  assert.deepEqual(inventory.figureFiles, ["outputs/deltap_map.pdf"]);
});

test("computation review inventory catalogs every file while registering only exact UTF-8 evidence", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-computation-review-"));
  t.after(() => fs.rm(workspacePath, { recursive: true, force: true }));
  const programDirectory = path.join(workspacePath, "program");
  const catalogPath = path.join(workspacePath, "review-input", "program-file-catalog.json");
  await fs.mkdir(path.join(programDirectory, "__pycache__"), { recursive: true });
  await fs.mkdir(path.join(programDirectory, "figures"), { recursive: true });
  await fs.mkdir(path.join(programDirectory, "reports"), { recursive: true });
  await fs.writeFile(path.join(programDirectory, "analysis.py"), "print('exact program')\n", "utf8");
  await fs.writeFile(path.join(programDirectory, "result.json"), '{"value": 2}\n', "utf8");
  await fs.writeFile(path.join(programDirectory, "result-copy.json"), '{"value": 2}\n', "utf8");
  await fs.writeFile(path.join(programDirectory, "unfinished.part"), "partial response", "utf8");
  await fs.writeFile(path.join(programDirectory, "figures", "figure.pdf"), Buffer.from([0x25, 0x50, 0x44, 0x46]));
  await fs.writeFile(path.join(programDirectory, "reports", "review.pdf"), Buffer.from([0x25, 0x50, 0x44, 0x46]));
  await fs.writeFile(path.join(programDirectory, "invalid.txt"), Buffer.from([0xff, 0xfe, 0xfd]));
  await fs.writeFile(path.join(programDirectory, "__pycache__", "analysis.pyc"), Buffer.from([1, 2, 3]));

  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath,
    declaredFigurePaths: ["figures/figure.pdf", "reports/review.pdf"],
  });

  assert.equal(inventory.catalog.completeFileCount, 8);
  assert.deepEqual(inventory.discoveredFiles, [...inventory.discoveredFiles].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(inventory.figureFiles, ["figures/figure.pdf"]);
  assert.equal(inventory.catalog.files.length, inventory.catalog.completeFileCount);
  assert.equal(inventory.catalog.files.find((entry) => entry.relativePath === "analysis.py")?.disposition, "artifact_store_text");
  assert.equal(inventory.catalog.files.find((entry) => entry.relativePath === "unfinished.part")?.disposition, "catalog_only_incomplete");
  assert.equal(inventory.catalog.files.find((entry) => entry.relativePath === "figures/figure.pdf")?.disposition, "catalog_only_binary_or_unrecognized");
  assert.equal(inventory.catalog.files.find((entry) => entry.relativePath === "invalid.txt")?.disposition, "catalog_only_non_utf8");
  assert.equal(inventory.catalog.files.find((entry) => entry.relativePath.endsWith("analysis.pyc"))?.disposition, "excluded_cache");
  const resultEntries = inventory.catalog.files.filter((entry) => /result(?:-copy)?\.json$/.test(entry.relativePath));
  assert.equal(resultEntries.filter((entry) => Boolean(entry.duplicateOf)).length, 1);
  assert.ok(resultEntries.some((entry) => entry.duplicateOf && resultEntries.some((candidate) => candidate.relativePath === entry.duplicateOf)));

  assert.match(inventory.artifactPack.text, /Complete mechanical program-file catalog/);
  assert.match(inventory.artifactPack.text, /Mechanical PDF figure-evidence manifest/);
  assert.match(inventory.artifactPack.text, /print\('exact program'\)/);
  assert.equal(inventory.artifactPack.text.match(/\{"value": 2\}/g)?.length, 1);
  assert.match(inventory.artifactPack.text, /AP_ARTIFACT_REFERENCE/);
  assert.doesNotMatch(inventory.artifactPack.text, /partial response/);
  assert.doesNotMatch(inventory.artifactPack.text, /���/);
  const combinedPack = buildWorkflowArtifactPack([
    {
      id: "upstream-result",
      label: "Upstream result authority",
      content: '{"value": 2}\n',
      required: true,
      mode: "full",
    },
    ...inventory.artifactInputs,
  ]);
  assert.equal(combinedPack.text.match(/\{"value": 2\}/g)?.length, 1);
  assert.match(combinedPack.text, /AP_ARTIFACT_REFERENCE/);

  const persistedCatalog = JSON.parse(await fs.readFile(catalogPath, "utf8")) as { completeFileCount: number };
  assert.equal(persistedCatalog.completeFileCount, 8);
  const figureManifest = JSON.parse(
    await fs.readFile(inventory.figureEvidenceManifestPath, "utf8"),
  ) as {
    selectedFigureCount: number;
    previewTransport: string;
    figures: Array<{ relativePath: string; parseStatus: string }>;
  };
  assert.equal(figureManifest.selectedFigureCount, 1);
  assert.equal(
    figureManifest.previewTransport,
    "local_preview_files_available_for_optional_api_attachment",
  );
  assert.equal(figureManifest.figures[0]?.relativePath, "figures/figure.pdf");
  assert.equal(figureManifest.figures[0]?.parseStatus, "unreadable");
});

test("computation review figure companions are complete rather than first-N limited", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-figure-companions-"));
  t.after(() => fs.rm(workspacePath, { recursive: true, force: true }));
  const programDirectory = path.join(workspacePath, "program");
  await fs.mkdir(path.join(programDirectory, "figures"), { recursive: true });
  await fs.mkdir(path.join(programDirectory, "results"), { recursive: true });
  await fs.writeFile(
    path.join(programDirectory, "figures", "observable.pdf"),
    Buffer.from([0x25, 0x50, 0x44, 0x46]),
  );
  for (let index = 0; index < 30; index += 1) {
    await fs.writeFile(
      path.join(programDirectory, "results", `observable-companion-${index + 1}.json`),
      `${JSON.stringify({ index })}\n`,
      "utf8",
    );
  }

  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath: path.join(workspacePath, "review-input", "program-file-catalog.json"),
    declaredFigurePaths: ["figures/observable.pdf"],
  });
  const figureManifest = JSON.parse(
    await fs.readFile(inventory.figureEvidenceManifestPath, "utf8"),
  ) as { figures: Array<{ companionTextCandidates: string[] }> };

  assert.equal(figureManifest.figures[0]?.companionTextCandidates.length, 30);
});

test("every PDF in the program figures directory remains reviewable regardless of filename", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-figure-names-"));
  t.after(() => fs.rm(workspacePath, { recursive: true, force: true }));
  const programDirectory = path.join(workspacePath, "program");
  await fs.mkdir(path.join(programDirectory, "figures"), { recursive: true });
  await fs.writeFile(
    path.join(programDirectory, "figures", "robustness_summary.pdf"),
    Buffer.from([0x25, 0x50, 0x44, 0x46]),
  );

  const inventory = await buildComputationReviewEvidenceInventory({
    programDirectory,
    workspacePath,
    catalogPath: path.join(workspacePath, "review-input", "program-file-catalog.json"),
    declaredFigurePaths: ["figures/robustness_summary.pdf"],
  });

  assert.deepEqual(inventory.figureFiles, ["figures/robustness_summary.pdf"]);
});

test("computation review file classification is mechanical and domain independent", () => {
  assert.equal(classifyComputationReviewFile("results/table.csv").disposition, "artifact_store_text");
  assert.equal(classifyComputationReviewFile("results/archive.npz").disposition, "catalog_only_binary_or_unrecognized");
  assert.equal(classifyComputationReviewFile("staging/chunk.part").disposition, "catalog_only_incomplete");
  assert.equal(classifyComputationReviewFile("__pycache__/module.pyc").disposition, "excluded_cache");
});
