import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import {
  buildComputationReviewFileCatalogPromptCopy,
  buildComputationReviewMirrorPointerBody,
  classifyComputationReviewMirrorFamily,
  FIGURE_PREVIEW_SKIPPED_REASON,
  figurePreviewsSkippedByEnvironment,
  type ComputationReviewMirrorFamily,
  type ComputationReviewProjectedUpstreamRecord,
} from "./workflow/computationReviewTransport.js";
import {
  buildWorkflowArtifactPack,
  type WorkflowPromptArtifactInput,
  type WorkflowPromptArtifactPack,
} from "./workflowPromptInput.js";

const TEXT_EVIDENCE_EXTENSIONS = new Set([
  ".bib",
  ".cfg",
  ".csv",
  ".dat",
  ".ini",
  ".json",
  ".jsonl",
  ".log",
  ".out",
  ".py",
  ".tex",
  ".toml",
  ".tsv",
  ".txt",
  ".xml",
  ".yaml",
  ".yml",
]);

const CACHE_DIRECTORY_NAMES = new Set([
  ".cache",
  ".git",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  "__pycache__",
  "node_modules",
]);

const CACHE_FILE_EXTENSIONS = new Set([".pyc", ".pyo"]);
const INCOMPLETE_FILE_EXTENSIONS = new Set([".part", ".temp", ".tmp"]);

export type ComputationReviewFileDisposition =
  | "artifact_store_text"
  | "catalog_only_binary_or_unrecognized"
  | "catalog_only_incomplete"
  | "catalog_only_non_utf8"
  | "excluded_cache";

export interface ComputationReviewFileCatalogEntry {
  relativePath: string;
  byteSize: number;
  sha256: string;
  extension: string;
  disposition: ComputationReviewFileDisposition;
  dispositionReason: string;
  duplicateOf?: string;
}

export interface ComputationReviewFileCatalog {
  schemaVersion: "autophysicist-computation-review-file-catalog-v1";
  generatedAt: string;
  programRoot: string;
  completeFileCount: number;
  artifactStoreTextCount: number;
  catalogOnlyCount: number;
  excludedCacheCount: number;
  files: ComputationReviewFileCatalogEntry[];
}

/** How one discovered text file reached the call: its exact body, or a pointer to the transformed upstream record it duplicates. */
export interface ComputationReviewEvidenceRegistration {
  relativePath: string;
  sha256: string;
  mirrorFamily?: ComputationReviewMirrorFamily;
  form: "body" | "mirror_pointer";
  /** Display path of the transformed upstream record a mirror pointer names. */
  pointerRecordSourcePath?: string;
}

export interface ComputationReviewEvidenceInventory {
  artifactPack: WorkflowPromptArtifactPack;
  artifactInputs: WorkflowPromptArtifactInput[];
  catalog: ComputationReviewFileCatalog;
  catalogPath: string;
  /** Compact prompt copy of the catalog registered in the call (the disk file keeps every field). */
  catalogPromptCopy: string;
  discoveredFiles: string[];
  /** Registration form of every discovered text file, in registration order. */
  registrations: ComputationReviewEvidenceRegistration[];
  figureFiles: string[];
  figureEvidenceManifestPath: string;
  figurePreviewFiles: string[];
  /** Present when first-page preview rendering was skipped (AP_SKIP_FIGURE_PREVIEWS=1). */
  previewSkippedReason?: string;
}

export interface ComputationReviewFigureEvidenceEntry {
  relativePath: string;
  byteSize: number;
  sha256: string;
  declaredByProgram: boolean;
  pdfHeaderValid: boolean;
  parseStatus: "rendered_preview" | "parsed_without_preview" | "unreadable";
  pageCount?: number;
  firstPageText?: string;
  previewPath?: string;
  previewWidth?: number;
  previewHeight?: number;
  companionTextCandidates: string[];
  issue?: string;
  /** Present when preview rendering was skipped by operator configuration (AP_SKIP_FIGURE_PREVIEWS=1). */
  previewSkippedReason?: string;
  visualInspectionAuthority: "api_or_operator_required";
}

export interface ComputationReviewFigureEvidenceManifest {
  schemaVersion: "autophysicist-computation-review-figure-evidence-v1";
  generatedAt: string;
  programRoot: string;
  declaredFigurePaths: string[];
  selectedFigureCount: number;
  selectionPolicy: string;
  previewTransport: "local_preview_files_available_for_optional_api_attachment";
  localRole: string;
  /** Present when first-page preview rendering was skipped for every figure (AP_SKIP_FIGURE_PREVIEWS=1). */
  previewSkippedReason?: string;
  figures: ComputationReviewFigureEvidenceEntry[];
}

function normalizeRelativePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function normalizedPathKey(value: string): string {
  return normalizeRelativePath(value).replace(/^\/+/, "").toLowerCase();
}

function isFigureLikePdfPath(relativePath: string): boolean {
  const normalized = normalizeRelativePath(relativePath);
  const fileName = path.posix.basename(normalized).toLowerCase();
  if (!fileName.endsWith(".pdf")) {
    return false;
  }
  // A program-owned figures directory is an explicit figure-output contract.
  // Do not drop a real figure merely because its descriptive filename contains
  // an administrative-looking word such as "summary" or "report".
  if (/(?:^|\/)figures?\//i.test(normalized)) {
    return true;
  }
  if (/(?:report|review|ledger|contract|summary|manifest|diagnostic_report|calculation_diagnostic_report)/i.test(fileName)) {
    return false;
  }
  return /(?:^fig(?:ure)?|[_-]fig(?:ure)?|plot|chart|curve)/i.test(fileName);
}

function declaredPathMatches(relativePath: string, declaredPath: string): boolean {
  const relativeKey = normalizedPathKey(relativePath);
  const declaredKey = normalizedPathKey(declaredPath);
  return (
    declaredKey === relativeKey ||
    declaredKey.endsWith(`/${relativeKey}`) ||
    (path.posix.basename(declaredKey) === path.posix.basename(relativeKey) && isFigureLikePdfPath(relativePath))
  );
}

function selectFigureFiles(discoveredFiles: string[], declaredFigurePaths: string[]): string[] {
  const declared = declaredFigurePaths.filter((value) => /\.pdf$/i.test(value));
  return discoveredFiles.filter((relativePath) => {
    if (!/\.pdf$/i.test(relativePath)) {
      return false;
    }
    // A PDF the program explicitly declared as an output is a figure contract:
    // the descriptive-name allowlist (fig/plot/chart/curve) must not veto it.
    // The administrative-name blocklist still applies even to declared paths.
    const fileName = path.posix.basename(normalizeRelativePath(relativePath)).toLowerCase();
    const administrative =
      /(?:report|review|ledger|contract|summary|manifest|diagnostic_report|calculation_diagnostic_report)/i.test(fileName);
    const relativeKey = normalizedPathKey(relativePath);
    const declaredExactly = declared.some((candidate) => {
      const declaredKey = normalizedPathKey(candidate);
      return declaredKey === relativeKey || declaredKey.endsWith(`/${relativeKey}`) || relativeKey.endsWith(`/${declaredKey}`);
    });
    if (declaredExactly && !administrative) {
      return true;
    }
    if (!isFigureLikePdfPath(relativePath)) {
      return false;
    }
    return (
      /(?:^|\/)figures?\//i.test(normalizeRelativePath(relativePath)) ||
      declared.some((candidate) => declaredPathMatches(relativePath, candidate))
    );
  });
}

function figureCompanionCandidates(
  figurePath: string,
  catalogEntries: ComputationReviewFileCatalogEntry[],
): string[] {
  const normalized = normalizeRelativePath(figurePath);
  const directory = path.posix.dirname(normalized);
  const stem = path.posix.basename(normalized, path.posix.extname(normalized))
    .toLowerCase()
    .replace(/^(?:fig(?:ure)?[_-]?)/, "");
  const stemTokens = stem.split(/[^a-z0-9]+/).filter((token) => token.length >= 3);
  return catalogEntries
    .filter((entry) => entry.disposition === "artifact_store_text")
    .filter((entry) => {
      const candidate = normalizeRelativePath(entry.relativePath);
      const candidateDirectory = path.posix.dirname(candidate);
      const candidateStem = path.posix.basename(candidate, path.posix.extname(candidate)).toLowerCase();
      if (candidateDirectory === directory && candidateStem === stem) {
        return true;
      }
      return stemTokens.length > 0 && stemTokens.some((token) => candidateStem.includes(token));
    })
    .map((entry) => entry.relativePath);
}

async function inspectFigurePdf(options: {
  relativePath: string;
  programDirectory: string;
  workspacePath: string;
  previewDirectory: string;
  declaredFigurePaths: string[];
  catalogEntries: ComputationReviewFileCatalogEntry[];
  /** Skip first-page preview rendering (operator opt-out); integrity, page count, and text are still recorded. */
  skipPreviews: boolean;
}): Promise<ComputationReviewFigureEvidenceEntry> {
  const absolutePath = path.join(options.programDirectory, ...options.relativePath.split("/"));
  const bytes = await fs.readFile(absolutePath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const pdfHeaderValid = bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  const base: Omit<ComputationReviewFigureEvidenceEntry, "parseStatus"> = {
    relativePath: options.relativePath,
    byteSize: bytes.byteLength,
    sha256,
    declaredByProgram: options.declaredFigurePaths.some((candidate) =>
      declaredPathMatches(options.relativePath, candidate)),
    pdfHeaderValid,
    companionTextCandidates: figureCompanionCandidates(options.relativePath, options.catalogEntries),
    visualInspectionAuthority: "api_or_operator_required",
  };
  if (!pdfHeaderValid) {
    return {
      ...base,
      parseStatus: "unreadable",
      issue: "The file does not begin with a PDF header.",
    };
  }

  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    const info = await parser.getInfo();
    const textResult = await parser.getText({ partial: [1], pageJoiner: "", lineEnforce: true });
    const firstPageText = textResult.text.replace(/\s+/g, " ").trim();
    if (options.skipPreviews) {
      // Operator opt-out: the preview is an operator deliverable, and skipping it is recorded
      // as a reason on the entry rather than presented as a rendering failure.
      return {
        ...base,
        parseStatus: "parsed_without_preview",
        pageCount: info.total,
        firstPageText,
        previewSkippedReason: FIGURE_PREVIEW_SKIPPED_REASON,
      };
    }
    try {
      const screenshot = await parser.getScreenshot({
        partial: [1],
        desiredWidth: 1_600,
        imageBuffer: true,
        imageDataUrl: false,
      });
      const firstPage = screenshot.pages[0];
      if (firstPage?.data?.length) {
        await fs.mkdir(options.previewDirectory, { recursive: true });
        const previewName = `${path.posix.basename(options.relativePath, ".pdf")}.png`;
        const previewPath = path.join(options.previewDirectory, previewName);
        await fs.writeFile(previewPath, firstPage.data);
        return {
          ...base,
          parseStatus: "rendered_preview",
          pageCount: info.total,
          firstPageText,
          previewPath: displayPath(options.workspacePath, previewPath),
          previewWidth: firstPage.width,
          previewHeight: firstPage.height,
        };
      }
    } catch (error) {
      return {
        ...base,
        parseStatus: "parsed_without_preview",
        pageCount: info.total,
        firstPageText,
        issue: `First-page preview rendering failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    return {
      ...base,
      parseStatus: "parsed_without_preview",
      pageCount: info.total,
      firstPageText,
      issue: "The PDF parsed, but no first-page image buffer was returned.",
    };
  } catch (error) {
    return {
      ...base,
      parseStatus: "unreadable",
      issue: `PDF parsing failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

function isCachePath(relativePath: string): boolean {
  const segments = normalizeRelativePath(relativePath)
    .toLowerCase()
    .split("/")
    .filter(Boolean);
  return segments.some((segment) => CACHE_DIRECTORY_NAMES.has(segment));
}

export function classifyComputationReviewFile(relativePath: string): {
  disposition: ComputationReviewFileDisposition;
  reason: string;
} {
  const normalized = normalizeRelativePath(relativePath);
  const extension = path.extname(normalized).toLowerCase();
  if (isCachePath(normalized) || CACHE_FILE_EXTENSIONS.has(extension)) {
    return {
      disposition: "excluded_cache",
      reason: "Interpreter, dependency, or version-control cache; retained in the complete catalog but not registered as scientific evidence.",
    };
  }
  if (INCOMPLETE_FILE_EXTENSIONS.has(extension)) {
    return {
      disposition: "catalog_only_incomplete",
      reason: "Incomplete or temporary file; retained with hash and size but its body is not presented as completed evidence.",
    };
  }
  if (TEXT_EVIDENCE_EXTENSIONS.has(extension)) {
    return {
      disposition: "artifact_store_text",
      reason: "UTF-8 textual execution artifact available for exact API-directed reading.",
    };
  }
  return {
    disposition: "catalog_only_binary_or_unrecognized",
    reason: "Binary or unrecognized file type; retained with hash and size and must be assessed through an API-readable companion when scientific interpretation is required.",
  };
}

async function listFilesRecursively(rootDirectory: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolutePath);
      } else if (entry.isFile()) {
        files.push(normalizeRelativePath(path.relative(rootDirectory, absolutePath)));
      }
    }
  };
  try {
    await visit(rootDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  return files.sort((left, right) => left.localeCompare(right));
}

async function hashFile(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function displayPath(workspacePath: string, absolutePath: string): string {
  const relative = normalizeRelativePath(path.relative(workspacePath, absolutePath));
  return relative.startsWith("../") || path.isAbsolute(relative)
    ? normalizeRelativePath(path.join("program-evidence", path.basename(absolutePath)))
    : relative;
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), Math.max(1, values.length)) }, async () => {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function buildComputationReviewEvidenceInventory(options: {
  programDirectory: string;
  workspacePath: string;
  catalogPath: string;
  stage?: string;
  declaredFigurePaths?: string[];
  figureEvidenceManifestPath?: string;
  figurePreviewDirectory?: string;
  /** Session id: `autophysicist-output/<sessionId>/` nested inside the program directory is a mirror family. */
  sessionId?: string;
  /**
   * Upstream records the same call carries in transformed form (projection, handoff,
   * locator, index), keyed by the SHA-256 of the complete on-disk record. A discovered file
   * with one of these hashes is registered as a pointer to that attachment instead of a
   * second, untransformed copy of the record.
   */
  projectedUpstreamRecords?: ReadonlyArray<ComputationReviewProjectedUpstreamRecord>;
  /** Skip first-page preview rendering; defaults to AP_SKIP_FIGURE_PREVIEWS=1. */
  skipFigurePreviews?: boolean;
}): Promise<ComputationReviewEvidenceInventory> {
  const programDirectory = path.resolve(options.programDirectory);
  const workspacePath = path.resolve(options.workspacePath);
  const discoveredFiles = await listFilesRecursively(programDirectory);
  const artifactInputs: WorkflowPromptArtifactInput[] = [];
  const skipPreviews = options.skipFigurePreviews ?? figurePreviewsSkippedByEnvironment();
  const projectedRecordsBySha = new Map<string, ComputationReviewProjectedUpstreamRecord>();
  for (const record of options.projectedUpstreamRecords ?? []) {
    const sha256 = record.sha256.trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(sha256) && !projectedRecordsBySha.has(sha256)) {
      projectedRecordsBySha.set(sha256, record);
    }
  }

  const rawFileResults = await mapWithConcurrency(discoveredFiles, 8, async (relativePath) => {
    const absolutePath = path.join(programDirectory, ...relativePath.split("/"));
    const stat = await fs.stat(absolutePath);
    const sha256 = await hashFile(absolutePath);
    const extension = path.extname(relativePath).toLowerCase();
    const classification = classifyComputationReviewFile(relativePath);
    let disposition = classification.disposition;
    let dispositionReason = classification.reason;
    let content: string | undefined;

    if (disposition === "artifact_store_text") {
      try {
        const bytes = await fs.readFile(absolutePath);
        content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        disposition = "catalog_only_non_utf8";
        dispositionReason =
          "The extension is text-like but the file is not valid UTF-8; retained with hash and size and not decoded or rewritten locally.";
      }
    }

    return {
      absolutePath,
      content,
      entry: {
        relativePath,
        byteSize: stat.size,
        sha256,
        extension,
        disposition,
        dispositionReason,
      } satisfies ComputationReviewFileCatalogEntry,
    };
  });

  // Assign duplicate authorities and artifact order after concurrent I/O has
  // completed. This keeps the catalog and Artifact Store identifiers stable
  // across identical reruns without making any scientific relevance decision.
  const duplicateSources = new Map<string, string>();
  const fileResults: ComputationReviewFileCatalogEntry[] = [];
  const textCandidates: Array<{
    entry: ComputationReviewFileCatalogEntry;
    absolutePath: string;
    content: string;
    mirrorFamily?: ComputationReviewMirrorFamily;
  }> = [];
  for (const result of rawFileResults) {
    const duplicateOf = duplicateSources.get(result.entry.sha256);
    if (!duplicateOf) {
      duplicateSources.set(result.entry.sha256, result.entry.relativePath);
    }
    const entry: ComputationReviewFileCatalogEntry = { ...result.entry, duplicateOf };
    fileResults.push(entry);
    if (result.content !== undefined) {
      textCandidates.push({
        entry,
        absolutePath: result.absolutePath,
        content: result.content,
        mirrorFamily: classifyComputationReviewMirrorFamily(entry.relativePath, { sessionId: options.sessionId }),
      });
    }
  }
  // Registration order is mechanical: every non-mirror file first (catalog order), then the
  // mirror families (`.autophysicist-artifacts/{sources,inputs}/`, the prepared-data copies,
  // the session's own records nested in the program directory). The pack registers the
  // first body of a hash and renders every later byte-identical entry as an
  // AP_ARTIFACT_REFERENCE alias, so an executed-path copy or an upstream record registered
  // ahead of the evidence stays the canonical body and its mirror becomes the alias. A file
  // whose bytes equal an upstream record the call carries in transformed form is registered
  // as a pointer to that attachment (never a second, untransformed copy); a mirror with
  // unique bytes - an explicitly bound historical revision - is registered in full.
  const registrations: ComputationReviewEvidenceRegistration[] = [];
  const orderedCandidates = [
    ...textCandidates.filter((candidate) => !candidate.mirrorFamily),
    ...textCandidates.filter((candidate) => candidate.mirrorFamily),
  ];
  for (const candidate of orderedCandidates) {
    const projectedRecord = projectedRecordsBySha.get(candidate.entry.sha256);
    if (projectedRecord) {
      artifactInputs.push({
        id: `program-file-${candidate.entry.relativePath}`,
        label: `Program evidence: ${candidate.entry.relativePath} (engine pointer: byte-identical to the upstream record this call carries as ${projectedRecord.label}; body not inlined a second time)`,
        sourcePath: undefined,
        content: buildComputationReviewMirrorPointerBody({
          relativePath: candidate.entry.relativePath,
          byteSize: candidate.entry.byteSize,
          sha256: candidate.entry.sha256,
          record: projectedRecord,
        }),
        stage: options.stage ?? "Computation Review",
        required: false,
        mode: "metadata",
      });
      registrations.push({
        relativePath: candidate.entry.relativePath,
        sha256: candidate.entry.sha256,
        mirrorFamily: candidate.mirrorFamily,
        form: "mirror_pointer",
        pointerRecordSourcePath: projectedRecord.sourcePath,
      });
      continue;
    }
    artifactInputs.push({
      id: `program-file-${candidate.entry.relativePath}`,
      label: `Program evidence: ${candidate.entry.relativePath}`,
      sourcePath: displayPath(workspacePath, candidate.absolutePath),
      content: candidate.content,
      stage: options.stage ?? "Computation Review",
      required: false,
      mode: "full",
    });
    registrations.push({
      relativePath: candidate.entry.relativePath,
      sha256: candidate.entry.sha256,
      mirrorFamily: candidate.mirrorFamily,
      form: "body",
    });
  }

  const catalog: ComputationReviewFileCatalog = {
    schemaVersion: "autophysicist-computation-review-file-catalog-v1",
    generatedAt: new Date().toISOString(),
    programRoot: displayPath(workspacePath, programDirectory),
    completeFileCount: fileResults.length,
    artifactStoreTextCount: fileResults.filter((entry) => entry.disposition === "artifact_store_text").length,
    catalogOnlyCount: fileResults.filter((entry) => entry.disposition.startsWith("catalog_only_")).length,
    excludedCacheCount: fileResults.filter((entry) => entry.disposition === "excluded_cache").length,
    files: fileResults,
  };

  // The disk catalog keeps every file with every field (schema v1, unchanged). The call
  // receives the compact prompt copy: per-row path, byte size, SHA-256, and disposition
  // code, cache directories folded, the legend once, and the disk path and hash inside.
  const catalogFileText = `${JSON.stringify(catalog, null, 2)}\n`;
  await fs.mkdir(path.dirname(options.catalogPath), { recursive: true });
  await fs.writeFile(options.catalogPath, catalogFileText, "utf8");
  const catalogPromptCopy = buildComputationReviewFileCatalogPromptCopy(catalog, {
    sourceArtifactPath: displayPath(workspacePath, options.catalogPath),
    sourceArtifactSha256: createHash("sha256").update(catalogFileText, "utf8").digest("hex"),
  }).content;
  artifactInputs.unshift({
    id: "computation-review-program-file-catalog",
    label:
      "Complete mechanical program-file catalog (prompt copy: every file counted; per-row relativePath, byteSize, sha256, dispositionCode; cache directories folded; legend and disk path with SHA-256 inside)",
    sourcePath: undefined,
    content: catalogPromptCopy,
    stage: options.stage ?? "Computation Review",
    required: true,
    mode: "metadata",
  });

  const declaredFigurePaths = Array.from(new Set(
    (options.declaredFigurePaths ?? []).map(normalizeRelativePath).filter((value) => /\.pdf$/i.test(value)),
  ));
  const figureFiles = selectFigureFiles(discoveredFiles, declaredFigurePaths);
  const figureEvidenceManifestPath = options.figureEvidenceManifestPath ?? path.join(
    path.dirname(options.catalogPath),
    "figure-evidence-manifest.json",
  );
  const figurePreviewDirectory = options.figurePreviewDirectory ?? path.join(
    path.dirname(figureEvidenceManifestPath),
    "figure-previews",
  );
  const figureEntries = await mapWithConcurrency(figureFiles, 2, async (relativePath) =>
    inspectFigurePdf({
      relativePath,
      programDirectory,
      workspacePath,
      previewDirectory: figurePreviewDirectory,
      declaredFigurePaths,
      catalogEntries: fileResults,
      skipPreviews,
    }));
  const figureManifest: ComputationReviewFigureEvidenceManifest = {
    schemaVersion: "autophysicist-computation-review-figure-evidence-v1",
    generatedAt: new Date().toISOString(),
    programRoot: displayPath(workspacePath, programDirectory),
    declaredFigurePaths,
    selectedFigureCount: figureEntries.length,
    selectionPolicy:
      "Only figure-like PDF outputs declared by the program or saved under a figures directory are included; report, review, ledger, contract, summary, and manifest PDFs are excluded mechanically.",
    previewTransport: "local_preview_files_available_for_optional_api_attachment",
    localRole:
      "Local code records PDF integrity, page count, complete extracted first-page text, hashes, and local preview availability. Model requests are text-only, so immutable preview pixels remain available only for operator inspection. Local code does not judge scientific content or visual manuscript quality.",
    ...(skipPreviews ? { previewSkippedReason: FIGURE_PREVIEW_SKIPPED_REASON } : {}),
    figures: figureEntries,
  };
  await fs.mkdir(path.dirname(figureEvidenceManifestPath), { recursive: true });
  await fs.writeFile(figureEvidenceManifestPath, `${JSON.stringify(figureManifest, null, 2)}\n`, "utf8");
  artifactInputs.unshift({
    id: "computation-review-figure-evidence-manifest",
    label: "Mechanical PDF figure-evidence manifest",
    sourcePath: displayPath(workspacePath, figureEvidenceManifestPath),
    content: JSON.stringify(figureManifest, null, 2),
    stage: options.stage ?? "Computation Review",
    required: true,
    mode: "metadata",
  });

  return {
    artifactPack: buildWorkflowArtifactPack(artifactInputs),
    artifactInputs,
    catalog,
    catalogPath: options.catalogPath,
    catalogPromptCopy,
    discoveredFiles,
    registrations,
    figureFiles,
    figureEvidenceManifestPath,
    figurePreviewFiles: figureEntries
      .map((entry) => entry.previewPath)
      .filter((entry): entry is string => Boolean(entry)),
    ...(skipPreviews ? { previewSkippedReason: FIGURE_PREVIEW_SKIPPED_REASON } : {}),
  };
}
