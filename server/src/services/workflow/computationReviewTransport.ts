// Pure prompt-side transport helpers for the Computation Review call. Nothing here reads
// scientific content: a value is replaced by a pointer only when it is byte-identical to a
// file the same call registers, a program-directory file is classified as a mirror only by
// its path, and the catalog prompt copy is a per-row field subset whose omitted keys are
// registered below. Every disk artifact keeps its schema and bytes.
import { createHash } from "node:crypto";

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

// ---------------------------------------------------------------------------------------
// (1) Program Data Preparation pointer-replacement projection
// ---------------------------------------------------------------------------------------

/** Top-level keys of the Program Data Preparation record that embed a file the call registers. */
export const PROGRAM_DATA_PREPARATION_POINTER_KEYS = ["dataBindingManifest", "codeGenerationHandoff"] as const;

export type ProgramDataPreparationPointerKey = (typeof PROGRAM_DATA_PREPARATION_POINTER_KEYS)[number];

export interface ProgramDataPreparationPointerSource {
  key: ProgramDataPreparationPointerKey;
  /** Display path of the registered file (the sourcePath printed on its registered artifact). */
  sourcePath: string;
  /** Exact registered content of that file. */
  content: string;
}

export interface ProgramDataPreparationPointer {
  sourcePath: string;
  sha256: string;
}

export interface ProgramDataPreparationPointerProjectionResult {
  body: Record<string, unknown>;
  omittedKeys: string[];
  /** Keys replaced by `{ sourcePath, sha256 }`; each names the registered file it points at. */
  replacedKeys: Array<{ key: ProgramDataPreparationPointerKey; sourcePath: string; sha256: string }>;
  projectionAuthority: string;
}

function serializedForms(value: unknown): string[] {
  const pretty = JSON.stringify(value, null, 2);
  return pretty === undefined ? [] : [pretty, `${pretty}\n`];
}

/**
 * Program Data Preparation projection for Computation Review: every top-level key verbatim
 * (planCoverageManifest, coverageManifest, repairCoverageManifest, conflicts, blockers, and
 * the rest are untouched); `dataBindingManifest` and `codeGenerationHandoff` are replaced
 * by `{ sourcePath, sha256 }` only when their pretty-printed JSON (with or without the
 * trailing newline a file body carries) is byte-identical to the registered file named in
 * `sources`. A key whose value differs by one byte, or whose file is not registered in the
 * call, stays complete. Nothing is omitted.
 */
export function buildProgramDataPreparationPointerProjection(
  record: Record<string, unknown>,
  sources: ReadonlyArray<ProgramDataPreparationPointerSource>,
): ProgramDataPreparationPointerProjectionResult {
  const body: Record<string, unknown> = {};
  const replacedKeys: ProgramDataPreparationPointerProjectionResult["replacedKeys"] = [];
  for (const [key, value] of Object.entries(record)) {
    const source = (PROGRAM_DATA_PREPARATION_POINTER_KEYS as readonly string[]).includes(key)
      ? sources.find((candidate) => candidate.key === key && candidate.content.length > 0)
      : undefined;
    if (source && value && typeof value === "object") {
      const forms = serializedForms(value);
      if (forms.some((form) => form === source.content || form === `${source.content}\n`)) {
        const sha256 = sha256Text(source.content);
        const pointer: ProgramDataPreparationPointer = { sourcePath: source.sourcePath, sha256 };
        body[key] = pointer;
        replacedKeys.push({ key: key as ProgramDataPreparationPointerKey, sourcePath: source.sourcePath, sha256 });
        continue;
      }
    }
    body[key] = structuredClone(value);
  }
  return {
    body: replacedKeys.length
      ? { pointerReplacedTopLevelKeys: replacedKeys.map((entry) => entry.key), ...body }
      : body,
    omittedKeys: [],
    replacedKeys,
    projectionAuthority:
      "Engine pointer-replacement projection of the accepted Program Data Preparation record: every top-level field is copied verbatim (planCoverageManifest, coverageManifest, repairCoverageManifest, conflicts, blockers, and all others unchanged); a key listed in pointerReplacedTopLevelKeys was byte-identical to a file registered in this call and is replaced by { sourcePath, sha256 } naming that registered artifact - read it there. No key is omitted; nothing was summarized or rewritten. The complete record stays in Artifact Store at sourceArtifactPath (sourceArtifactSha256).",
  };
}

/**
 * Path of the Code Generation Handoff JSON the accepted Program Data Preparation record
 * points at: the record's own `codeGenerationHandoffPath` when it names one, otherwise the
 * conventional `code_generation_handoff.json` beside the record. Mechanical: it reads a
 * path field, never the handoff content.
 */
export function resolveCodeGenerationHandoffPathFromPreparation(
  record: Record<string, unknown> | undefined,
  programDataPreparationJsonPath: string | undefined,
): string | undefined {
  const declared = typeof record?.codeGenerationHandoffPath === "string" ? record.codeGenerationHandoffPath.trim() : "";
  if (declared) {
    return declared;
  }
  const recordPath = (programDataPreparationJsonPath ?? "").trim();
  if (!recordPath) {
    return undefined;
  }
  const normalized = recordPath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return `${slash >= 0 ? normalized.slice(0, slash + 1) : ""}code_generation_handoff.json`;
}

// ---------------------------------------------------------------------------------------
// (2) Program-directory mirror families (path classification only)
// ---------------------------------------------------------------------------------------

export type ComputationReviewMirrorFamily =
  /** `.autophysicist-artifacts/{sources,inputs}/` - immutable staged copies of bound inputs. */
  | "staged_immutable_input"
  /** Root `program-data-preparation.json` and `program-data-preparation/*` - the prepared-data copies. */
  | "data_preparation_copy"
  /** `autophysicist-output/<session>/` nested inside the program directory - the session's own records. */
  | "nested_session_output";

function normalizeMirrorPath(relativePath: string): string {
  return relativePath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

/**
 * Classify a program-directory path as a mirror of records the call already carries. Purely
 * lexical: it never reads the file. A mirror is registered after every non-mirror file of
 * the same call (so a byte-identical executed-path copy or upstream record stays the
 * canonical body and the mirror becomes an AP_ARTIFACT_REFERENCE alias) and never as a
 * second inlined copy of a record the call carries in transformed form; a mirror with
 * unique bytes (an explicitly bound historical revision) is still registered in full.
 */
export function classifyComputationReviewMirrorFamily(
  relativePath: string,
  options: { sessionId?: string } = {},
): ComputationReviewMirrorFamily | undefined {
  const normalized = normalizeMirrorPath(relativePath);
  const lower = normalized.toLowerCase();
  if (/^\.autophysicist-artifacts\/(?:sources|inputs)\//.test(lower)) {
    return "staged_immutable_input";
  }
  if (lower === "program-data-preparation.json" || lower.startsWith("program-data-preparation/")) {
    return "data_preparation_copy";
  }
  const sessionId = (options.sessionId ?? "").trim().toLowerCase();
  if (sessionId && lower.startsWith(`autophysicist-output/${sessionId}/`)) {
    return "nested_session_output";
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------
// (3) Pointer body for a file byte-identical to a record the call carries transformed
// ---------------------------------------------------------------------------------------

export const COMPUTATION_REVIEW_MIRROR_POINTER_SCHEMA_VERSION =
  "autophysicist-computation-review-mirror-pointer-v1";

export interface ComputationReviewProjectedUpstreamRecord {
  /** SHA-256 of the complete on-disk record (raw bytes), the bytes a mirror would repeat. */
  sha256: string;
  /** Display path of the record. */
  sourcePath: string;
  /** Label of the registered (transformed) attachment that carries the record in this call. */
  label: string;
  /** Registered artifact id of that attachment, when the caller resolved it. */
  registeredArtifactId?: string;
  /** How the call carries the record (projection, handoff, locator, index). */
  transportForm: string;
}

export interface ComputationReviewMirrorPointerBody {
  schemaVersion: typeof COMPUTATION_REVIEW_MIRROR_POINTER_SCHEMA_VERSION;
  pointerAuthority: string;
  relativePath: string;
  byteSize: number;
  sha256: string;
  recordSourcePath: string;
  registeredArtifactLabel: string;
  registeredArtifactId?: string;
  registeredTransportForm: string;
}

/**
 * The body registered for a program-directory file whose bytes equal an upstream record the
 * same call carries in transformed form (a projection, a transport handoff, a locator, or an
 * index). The file's bytes are not inlined a second time; the pointer names the registered
 * attachment and the record path so the API reads the record there.
 */
export function buildComputationReviewMirrorPointerBody(options: {
  relativePath: string;
  byteSize: number;
  sha256: string;
  record: ComputationReviewProjectedUpstreamRecord;
}): string {
  const body: ComputationReviewMirrorPointerBody = {
    schemaVersion: COMPUTATION_REVIEW_MIRROR_POINTER_SCHEMA_VERSION,
    pointerAuthority:
      "Engine pointer: this program-directory file is byte-identical to the complete on-disk upstream record at recordSourcePath, which this call carries as the registered attachment named below in transformed form (see that attachment's transport header for what was projected, split, or located). The file's bytes are not inlined a second time; nothing was summarized or rewritten, and the complete record stays in Artifact Store at recordSourcePath.",
    relativePath: options.relativePath,
    byteSize: options.byteSize,
    sha256: options.sha256,
    recordSourcePath: options.record.sourcePath,
    registeredArtifactLabel: options.record.label,
    ...(options.record.registeredArtifactId ? { registeredArtifactId: options.record.registeredArtifactId } : {}),
    registeredTransportForm: options.record.transportForm,
  };
  return JSON.stringify(body, null, 2);
}

// ---------------------------------------------------------------------------------------
// (4) Compact prompt copy of the program-file catalog
// ---------------------------------------------------------------------------------------

export const COMPUTATION_REVIEW_FILE_CATALOG_PROMPT_SCHEMA_VERSION =
  "autophysicist-computation-review-file-catalog-prompt-v1";

/** Disposition codes of the prompt copy; the legend inside the copy maps each to its disposition and reason. */
export const COMPUTATION_REVIEW_DISPOSITION_CODES = {
  artifact_store_text: "T",
  catalog_only_binary_or_unrecognized: "B",
  catalog_only_incomplete: "I",
  catalog_only_non_utf8: "N",
  excluded_cache: "C",
} as const;

/** Per-row keys of the prompt copy. */
export const COMPUTATION_REVIEW_CATALOG_PROMPT_ROW_KEYS = ["relativePath", "byteSize", "sha256", "dispositionCode"] as const;

/** Catalog row keys the prompt copy omits, each with the reason (walked by the transport test). */
export const COMPUTATION_REVIEW_CATALOG_PROMPT_OMITTED_ROW_KEYS: Readonly<Record<string, string>> = {
  extension: "derivable from the kept relativePath suffix",
  dispositionReason:
    "the same sentence for every row of one disposition; carried once per disposition in dispositionLegend, keyed by the row's dispositionCode",
  disposition:
    "carried as the one-letter dispositionCode; dispositionLegend maps each code back to the disposition value",
  duplicateOf:
    "derivable from the kept sha256 column: rows with an equal sha256 are byte-identical files and the earlier row is the one the disk catalog records as duplicateOf; registered text duplicates additionally appear as AP_ARTIFACT_REFERENCE aliases in the same call",
};

export interface ComputationReviewCatalogRowLike {
  relativePath: string;
  byteSize: number;
  sha256: string;
  disposition: keyof typeof COMPUTATION_REVIEW_DISPOSITION_CODES;
  dispositionReason: string;
  duplicateOf?: string;
}

export interface ComputationReviewCatalogLike {
  schemaVersion: string;
  generatedAt: string;
  programRoot: string;
  completeFileCount: number;
  artifactStoreTextCount: number;
  catalogOnlyCount: number;
  excludedCacheCount: number;
  files: ComputationReviewCatalogRowLike[];
}

export interface ComputationReviewCatalogPromptRow {
  relativePath: string;
  byteSize: number;
  sha256: string;
  dispositionCode: string;
}

export interface ComputationReviewCatalogFoldedDirectory {
  directory: string;
  fileCount: number;
  byteSize: number;
  dispositionCode: string;
}

const CACHE_DIRECTORY_NAMES = new Set([
  ".cache",
  ".git",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  "__pycache__",
  "node_modules",
]);

/**
 * The cache directory a cache-disposition row is folded under: the path up to and including
 * its first cache-directory segment (`src/__pycache__/`), or the file's own directory when
 * only its extension made it a cache file.
 */
export function resolveCatalogCacheFoldDirectory(relativePath: string): string {
  const normalized = normalizeMirrorPath(relativePath);
  const segments = normalized.split("/");
  for (let index = 0; index < segments.length - 1; index += 1) {
    if (CACHE_DIRECTORY_NAMES.has(segments[index].toLowerCase())) {
      return `${segments.slice(0, index + 1).join("/")}/`;
    }
  }
  return segments.length > 1 ? `${segments.slice(0, -1).join("/")}/` : "./";
}

export interface ComputationReviewCatalogPromptCopy {
  content: string;
  rows: ComputationReviewCatalogPromptRow[];
  foldedCacheDirectories: ComputationReviewCatalogFoldedDirectory[];
}

/**
 * Compact prompt copy of the complete mechanical program-file catalog: the header counts
 * verbatim, a legend mapping each disposition code to its disposition and reason once, every
 * non-cache file as one row `{ relativePath, byteSize, sha256, dispositionCode }` (one row
 * per line), and every cache-disposition file folded into its cache directory with
 * a file count and total byte size. The on-disk catalog (sourceArtifactPath, SHA-256
 * sourceArtifactSha256) lists every file with every field; no file is dropped from the
 * count.
 */
export function buildComputationReviewFileCatalogPromptCopy(
  catalog: ComputationReviewCatalogLike,
  options: { sourceArtifactPath: string; sourceArtifactSha256: string },
): ComputationReviewCatalogPromptCopy {
  const legend: Record<string, { disposition: string; reason: string }> = {};
  const rows: ComputationReviewCatalogPromptRow[] = [];
  const folded = new Map<string, ComputationReviewCatalogFoldedDirectory>();
  for (const file of catalog.files) {
    const code = COMPUTATION_REVIEW_DISPOSITION_CODES[file.disposition] ?? file.disposition;
    if (!legend[code]) {
      legend[code] = { disposition: file.disposition, reason: file.dispositionReason };
    }
    if (file.disposition === "excluded_cache") {
      const directory = resolveCatalogCacheFoldDirectory(file.relativePath);
      const current = folded.get(directory) ?? { directory, fileCount: 0, byteSize: 0, dispositionCode: code };
      current.fileCount += 1;
      current.byteSize += file.byteSize;
      folded.set(directory, current);
      continue;
    }
    rows.push({
      relativePath: file.relativePath,
      byteSize: file.byteSize,
      sha256: file.sha256,
      dispositionCode: code,
    });
  }
  const foldedCacheDirectories = [...folded.values()];
  const header = {
    schemaVersion: COMPUTATION_REVIEW_FILE_CATALOG_PROMPT_SCHEMA_VERSION,
    sourceArtifactPath: options.sourceArtifactPath,
    sourceArtifactSha256: options.sourceArtifactSha256,
    catalogTransport:
      "Prompt copy of the complete mechanical program-file catalog: every file is counted; each non-cache file is one row with relativePath, byteSize, sha256, and dispositionCode; cache-disposition files are folded into foldedCacheDirectories with a file count and total byte size; dispositionLegend maps each code to the disposition and its reason once. extension, dispositionReason, and duplicateOf are omitted per row (the path suffix and the legend carry the first two; rows with an equal sha256 are byte-identical files). The on-disk catalog at sourceArtifactPath lists every file with every field. No first-N cap; nothing was summarized or judged.",
    catalogSchemaVersion: catalog.schemaVersion,
    generatedAt: catalog.generatedAt,
    programRoot: catalog.programRoot,
    completeFileCount: catalog.completeFileCount,
    artifactStoreTextCount: catalog.artifactStoreTextCount,
    catalogOnlyCount: catalog.catalogOnlyCount,
    excludedCacheCount: catalog.excludedCacheCount,
    rowKeys: [...COMPUTATION_REVIEW_CATALOG_PROMPT_ROW_KEYS],
    dispositionLegend: legend,
  };
  // The header is pretty-printed; the two arrays are appended one row per line so the copy
  // stays valid JSON while each file row costs one line.
  const renderRows = (entries: ReadonlyArray<unknown>): string =>
    entries.length ? `\n${entries.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n")}\n  ` : "";
  const headerText = JSON.stringify(header, null, 2).replace(/\n\}$/, ",");
  const content = [
    headerText,
    `  "files": [${renderRows(rows)}],`,
    `  "foldedCacheDirectories": [${renderRows(foldedCacheDirectories)}]`,
    "}",
  ].join("\n");
  return { content, rows, foldedCacheDirectories };
}

/** True when AP_SKIP_FIGURE_PREVIEWS=1 (or true/yes/on) asks the inventory not to render figure previews. */
export function figurePreviewsSkippedByEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env.AP_SKIP_FIGURE_PREVIEWS ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export const FIGURE_PREVIEW_SKIPPED_REASON = "AP_SKIP_FIGURE_PREVIEWS=1: first-page preview rendering was skipped by operator configuration; the PDF was parsed for integrity, page count, and first-page text only.";
