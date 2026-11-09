import { createHash } from "node:crypto";

/**
 * Pure Data Auto Acquisition source-excerpt helpers.
 *
 * The public-source excerpt aid scans a decoded source bundle for text windows. Every window
 * carries a *kind* that records which mechanical detector produced it:
 *
 * - locator kinds (`printed_table`, `cited_line`, `source_candidate`) come from a
 *   deterministic locator -- a table environment block, a cited source-line number mapped
 *   through the raw line map, or an explicit sourceCandidate string -- and are never capped;
 * - heuristic kinds (`token`, `numeric`) come from the loose token/numeric fallback that also
 *   fires on ordinary prose. Only these are capped, and only by *document order*: the first
 *   N per file, the first M per excerpt entry, and a character budget per entry. The engine
 *   never ranks or selects a window by content; the cap is positional.
 *
 * Nothing here reads scientific content: a window is judged by its kind and its position, a
 * candidate by an engine-extracted record identity, and a persisted file by its bytes.
 */

/** Default number of heuristic windows kept per decoded source file (document order). */
export const SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE = 8;
/** Default number of heuristic windows kept per excerpt entry across its files (document order). */
export const SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED = 24;
/** Default character budget of heuristic window text per excerpt entry. */
export const SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY = 24_000;

export const SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE_ENV = "AP_SOURCE_EXCERPT_HEURISTIC_WINDOWS_PER_FILE";
export const SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED_ENV = "AP_SOURCE_EXCERPT_HEURISTIC_WINDOWS_PER_NEED";
export const SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY_ENV = "AP_SOURCE_EXCERPT_HEURISTIC_CHARS_PER_ENTRY";

export interface SourceExcerptHeuristicCaps {
  windowsPerFile: number;
  windowsPerNeed: number;
  charsPerEntry: number;
}

function parseNonNegativeIntegerOverride(raw: string | undefined, fallback: number): number {
  const text = String(raw ?? "").trim();
  if (!/^\d+$/.test(text)) {
    return fallback;
  }
  const value = Number.parseInt(text, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

/**
 * Resolves the heuristic-window caps. Each environment override must be a non-negative
 * integer; anything else keeps the compiled default (0 keeps no heuristic window at all).
 */
export function resolveSourceExcerptHeuristicCaps(
  env: Record<string, string | undefined> = process.env,
): SourceExcerptHeuristicCaps {
  return {
    windowsPerFile: parseNonNegativeIntegerOverride(
      env[SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE_ENV],
      SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_FILE,
    ),
    windowsPerNeed: parseNonNegativeIntegerOverride(
      env[SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED_ENV],
      SOURCE_DATA_EXCERPT_HEURISTIC_WINDOWS_PER_NEED,
    ),
    charsPerEntry: parseNonNegativeIntegerOverride(
      env[SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY_ENV],
      SOURCE_DATA_EXCERPT_HEURISTIC_CHARS_PER_ENTRY,
    ),
  };
}

export type SourceExcerptWindowKind = "printed_table" | "cited_line" | "source_candidate" | "token" | "numeric";

export const SOURCE_EXCERPT_LOCATOR_WINDOW_KINDS: readonly SourceExcerptWindowKind[] = [
  "printed_table",
  "cited_line",
  "source_candidate",
];

export const SOURCE_EXCERPT_HEURISTIC_WINDOW_KINDS: readonly SourceExcerptWindowKind[] = ["token", "numeric"];

export function isSourceExcerptLocatorWindowKind(kind: SourceExcerptWindowKind): boolean {
  return SOURCE_EXCERPT_LOCATOR_WINDOW_KINDS.includes(kind);
}

/**
 * Bibliography files (`.bbl`, `.bib`) are excluded from the heuristic token/numeric scan only;
 * locator scans (printed tables, cited lines, explicit sourceCandidate strings) still run.
 */
export function isSourceExcerptHeuristicScanExcludedFile(name: string): boolean {
  return /\.(?:bbl|bib)$/i.test(String(name ?? "").trim());
}

export interface SourceExcerptWindow {
  /** Position of the decoded file in the scanned bundle (document order across files). */
  fileIndex: number;
  fileName: string;
  /** Cleaned line index the window was anchored at (document order within the file). */
  index: number;
  kind: SourceExcerptWindowKind;
  text: string;
  /** Mechanical identity of the window text (the same window found twice is one window). */
  key: string;
}

export function sourceExcerptWindowKey(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
}

function compareByDocumentOrder(left: SourceExcerptWindow, right: SourceExcerptWindow): number {
  return left.fileIndex - right.fileIndex || left.index - right.index;
}

/**
 * Unions window sets found for several Data-Need items over the same decoded files. The same
 * text window is one window; a window any scan produced through a locator keeps the locator
 * kind (a locator can only upgrade a heuristic window, never the reverse). Order is document
 * order.
 */
export function unionSourceExcerptWindows(windows: SourceExcerptWindow[]): SourceExcerptWindow[] {
  const byIdentity = new Map<string, SourceExcerptWindow>();
  for (const window of windows) {
    const identity = `${window.fileIndex} ${window.key}`;
    const existing = byIdentity.get(identity);
    if (!existing) {
      byIdentity.set(identity, { ...window });
      continue;
    }
    if (!isSourceExcerptLocatorWindowKind(existing.kind) && isSourceExcerptLocatorWindowKind(window.kind)) {
      existing.kind = window.kind;
    }
    if (window.index < existing.index) {
      existing.index = window.index;
    }
  }
  return Array.from(byIdentity.values()).sort(compareByDocumentOrder);
}

export interface SourceExcerptWindowSelection {
  /** Every locator window plus the heuristic windows that fit the caps, in document order. */
  included: SourceExcerptWindow[];
  locatorWindows: number;
  heuristicWindowsTotal: number;
  heuristicWindowsIncluded: number;
  windowCapApplied: boolean;
  /** Heuristic windows dropped by the cap, per file name (only files with a drop appear). */
  omittedHeuristicWindowsByFile: Record<string, number>;
}

/**
 * Applies the heuristic caps by document order. Locator windows are always included. A
 * heuristic window is included while its file has fewer than `windowsPerFile` included
 * heuristic windows, the entry has fewer than `windowsPerNeed`, and adding its text keeps
 * the entry's heuristic character total within `charsPerEntry` (the first window of an entry
 * is admitted even when it alone exceeds the character budget, so a non-zero cap never
 * silences the heuristic aid entirely).
 */
export function selectSourceExcerptWindows(
  windows: SourceExcerptWindow[],
  caps: SourceExcerptHeuristicCaps,
): SourceExcerptWindowSelection {
  const ordered = [...windows].sort(compareByDocumentOrder);
  const included: SourceExcerptWindow[] = [];
  const perFile = new Map<number, number>();
  const omittedByFile: Record<string, number> = {};
  let locatorWindows = 0;
  let heuristicWindowsTotal = 0;
  let heuristicWindowsIncluded = 0;
  let heuristicChars = 0;
  for (const window of ordered) {
    if (isSourceExcerptLocatorWindowKind(window.kind)) {
      locatorWindows += 1;
      included.push(window);
      continue;
    }
    heuristicWindowsTotal += 1;
    const fileCount = perFile.get(window.fileIndex) ?? 0;
    const textChars = window.text.length;
    const fitsChars = heuristicWindowsIncluded === 0 || heuristicChars + textChars <= caps.charsPerEntry;
    if (
      fileCount < caps.windowsPerFile &&
      heuristicWindowsIncluded < caps.windowsPerNeed &&
      fitsChars
    ) {
      perFile.set(window.fileIndex, fileCount + 1);
      heuristicWindowsIncluded += 1;
      heuristicChars += textChars;
      included.push(window);
      continue;
    }
    omittedByFile[window.fileName] = (omittedByFile[window.fileName] ?? 0) + 1;
  }
  return {
    included,
    locatorWindows,
    heuristicWindowsTotal,
    heuristicWindowsIncluded,
    windowCapApplied: heuristicWindowsIncluded < heuristicWindowsTotal,
    omittedHeuristicWindowsByFile: omittedByFile,
  };
}

/**
 * Merges overlapping or nested source windows of one file into maximal runs (a window fully
 * contained in another is dropped; windows sharing at least three boundary lines are joined).
 * Purely textual; the input order is document order and is preserved.
 */
export function mergeOverlappingSourceWindowTexts(windows: string[]): string[] {
  const merged: string[][] = [];
  const normalizeLines = (value: string): string[] =>
    value
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.replace(/\s+$/g, ""));
  const containsLines = (outer: string[], inner: string[]): boolean => {
    if (!inner.length || inner.length > outer.length) {
      return false;
    }
    for (let start = 0; start <= outer.length - inner.length; start += 1) {
      if (inner.every((line, offset) => line === outer[start + offset])) {
        return true;
      }
    }
    return false;
  };
  const overlapSize = (left: string[], right: string[]): number => {
    const maximum = Math.min(left.length, right.length);
    for (let size = maximum; size >= 3; size -= 1) {
      if (left.slice(left.length - size).every((line, index) => line === right[index])) {
        return size;
      }
    }
    return 0;
  };

  for (const value of windows) {
    let candidate = normalizeLines(value);
    if (!candidate.some((line) => line.trim())) {
      continue;
    }
    let mergedAgain = true;
    while (mergedAgain) {
      mergedAgain = false;
      for (let index = 0; index < merged.length; index += 1) {
        const existing = merged[index];
        if (containsLines(existing, candidate)) {
          candidate = [];
          mergedAgain = false;
          break;
        }
        if (containsLines(candidate, existing)) {
          merged.splice(index, 1);
          mergedAgain = true;
          break;
        }
        const forwardOverlap = overlapSize(existing, candidate);
        if (forwardOverlap > 0) {
          candidate = [...existing, ...candidate.slice(forwardOverlap)];
          merged.splice(index, 1);
          mergedAgain = true;
          break;
        }
        const reverseOverlap = overlapSize(candidate, existing);
        if (reverseOverlap > 0) {
          candidate = [...candidate, ...existing.slice(reverseOverlap)];
          merged.splice(index, 1);
          mergedAgain = true;
          break;
        }
      }
    }
    if (candidate.length) {
      merged.push(candidate);
    }
  }
  return merged.map((lines) => lines.join("\n"));
}

// ---------------------------------------------------------------------------------------
// Cross-need record grouping
// ---------------------------------------------------------------------------------------

export type PublicDataCandidateRecordKind = "arxiv" | "hepdata";

export interface PublicDataCandidateRecordIdentity {
  kind: PublicDataCandidateRecordKind;
  id: string;
}

export interface PublicDataCandidateRecordGroup<C extends { dataNeedId: string }> {
  identity: PublicDataCandidateRecordIdentity;
  /** One member per Data-Need ID (the first candidate of that need resolving to the record). */
  members: C[];
  /** Every Data-Need ID sharing the record, in Data-Need Check order when one is supplied. */
  dataNeedIds: string[];
}

/**
 * Groups candidates by an engine-extracted record identity across Data-Need IDs so a record
 * named by several needs is fetched and excerpted once. Within a need, the first candidate
 * resolving to the record is the member (the previous per-need dedupe). Group order is the
 * order of first appearance in the candidate list; member order follows `dataNeedOrder` when
 * supplied, otherwise first appearance. Candidates without an identity are ignored.
 */
export function groupPublicDataCandidatesByRecordIdentity<C extends { dataNeedId: string }>(
  candidates: C[],
  identityOf: (candidate: C) => PublicDataCandidateRecordIdentity | undefined,
  dataNeedOrder: string[] = [],
): Array<PublicDataCandidateRecordGroup<C>> {
  const groups = new Map<string, PublicDataCandidateRecordGroup<C>>();
  const seenNeedByGroup = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const identity = identityOf(candidate);
    if (!identity || !identity.id) {
      continue;
    }
    const groupKey = `${identity.kind}:${identity.id.toLowerCase()}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = { identity: { kind: identity.kind, id: identity.id }, members: [], dataNeedIds: [] };
      groups.set(groupKey, group);
      seenNeedByGroup.set(groupKey, new Set());
    }
    const seenNeeds = seenNeedByGroup.get(groupKey)!;
    if (seenNeeds.has(candidate.dataNeedId)) {
      continue;
    }
    seenNeeds.add(candidate.dataNeedId);
    group.members.push(candidate);
    group.dataNeedIds.push(candidate.dataNeedId);
  }
  const rank = new Map(dataNeedOrder.map((id, index) => [id, index]));
  const orderNeeds = (left: string, right: string): number => {
    const leftRank = rank.get(left);
    const rightRank = rank.get(right);
    if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank;
    if (leftRank !== undefined) return -1;
    if (rightRank !== undefined) return 1;
    return 0;
  };
  for (const group of groups.values()) {
    if (rank.size) {
      group.members = [...group.members].sort((left, right) => orderNeeds(left.dataNeedId, right.dataNeedId));
      group.dataNeedIds = group.members.map((member) => member.dataNeedId);
    }
  }
  return Array.from(groups.values());
}

// ---------------------------------------------------------------------------------------
// Decoded source-text persistence plan
// ---------------------------------------------------------------------------------------

export interface PersistedSourceTextFilePlan {
  /** Member name as decoded from the source bundle. */
  name: string;
  /** Workspace-relative path below the source-text root, using forward slashes. */
  relativePath: string;
  sha256: string;
  chars: number;
}

/** A single path segment safe for the on-disk source-text tree (ids may carry `/` or `:`). */
export function sourceTextPathSegment(value: string): string {
  const cleaned = String(value ?? "")
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "_")
    .replace(/^[._]+|[._]+$/g, "");
  return cleaned || "unnamed";
}

function sanitizeSourceTextMemberPath(name: string): string {
  const segments = String(name ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== "." && segment !== "..")
    .map(sourceTextPathSegment);
  return segments.length ? segments.join("/") : "unnamed";
}

/**
 * Plans the on-disk copy of every decoded text file under
 * `source-text/<D-ID>/<record id>/`: sanitized member paths (no traversal, unique within the
 * tree), the SHA-256 of the exact decoded text, and its length. The caller writes the files.
 */
export function planSourceTextPersistence(
  dataNeedId: string,
  recordId: string,
  files: Array<{ name: string; content: string }>,
): PersistedSourceTextFilePlan[] {
  const root = `source-text/${sourceTextPathSegment(dataNeedId)}/${sourceTextPathSegment(recordId)}`;
  const used = new Set<string>();
  return files.map((file) => {
    const base = sanitizeSourceTextMemberPath(file.name);
    let relative = base;
    let counter = 2;
    while (used.has(relative.toLowerCase())) {
      const dot = base.lastIndexOf(".");
      const slash = base.lastIndexOf("/");
      relative = dot > slash ? `${base.slice(0, dot)}-${counter}${base.slice(dot)}` : `${base}-${counter}`;
      counter += 1;
    }
    used.add(relative.toLowerCase());
    return {
      name: file.name,
      relativePath: `${root}/${relative}`,
      sha256: createHash("sha256").update(file.content, "utf8").digest("hex"),
      chars: file.content.length,
    };
  });
}

export interface SourceExcerptBundleWindowPolicy {
  entryIdentity: string;
  locatorWindows: string;
  heuristicWindows: string;
  heuristicWindowsPerFile: number;
  heuristicWindowsPerEntry: number;
  heuristicCharsPerEntry: number;
  heuristicScanExcludedFileKinds: string[];
  fullText: string;
}

/**
 * The bundle-level envelope that tells the API how the sourceExcerpts list was assembled.
 * Mechanical facts only: identity dedupe, which window kinds are complete, the positional
 * caps in force, and where the complete decoded text lives.
 */
export function describeSourceExcerptBundleWindowPolicy(caps: SourceExcerptHeuristicCaps): SourceExcerptBundleWindowPolicy {
  return {
    entryIdentity:
      "One sourceExcerpts entry per record identity (arXiv identifier or HEPData record) across Data-Need IDs; dataNeedIds lists every D-ID sharing the entry and locatorMatchedDataNeedIds the D-IDs whose deterministic locator matched.",
    locatorWindows:
      "printed_table, cited_line, and source_candidate windows are complete; they are never capped.",
    heuristicWindows:
      `token/numeric windows are the first ${caps.windowsPerFile} per file and the first ${caps.windowsPerNeed} per entry in document order within ${caps.charsPerEntry} characters; each entry records heuristicWindowsTotal, heuristicWindowsIncluded, and windowCapApplied. No window was ranked or selected by content.`,
    heuristicWindowsPerFile: caps.windowsPerFile,
    heuristicWindowsPerEntry: caps.windowsPerNeed,
    heuristicCharsPerEntry: caps.charsPerEntry,
    heuristicScanExcludedFileKinds: [".bbl", ".bib"],
    fullText:
      "The complete decoded source text of every arXiv entry is persisted at the entry's fullTextPaths (SHA-256 per file in fullTextFiles); the e-print bytes are not retained otherwise. HEPData table catalogs are complete and uncapped.",
  };
}

/**
 * The one-sentence mechanical note appended to an excerpt record. It states only counts,
 * paths, and the cap policy; it asserts nothing about relevance.
 */
export function describeSourceExcerptWindowPolicy(input: {
  persistedFileCount: number;
  persistedRoot?: string;
  persistenceError?: string;
  heuristicWindowsTotal: number;
  heuristicWindowsIncluded: number;
  windowCapApplied: boolean;
  heuristicScanExcludedFiles: string[];
}): string {
  const persisted = input.persistedRoot
    ? `The complete decoded source text (${input.persistedFileCount} file${input.persistedFileCount === 1 ? "" : "s"}) is persisted under ${input.persistedRoot} (see fullTextPaths and fullTextFiles sha256).`
    : input.persistenceError
      ? `The decoded source text could not be persisted (${input.persistenceError}); the e-print bytes are not retained after this call.`
      : "The decoded source text was not persisted; the e-print bytes are not retained after this call.";
  const windows = `Heuristic token/numeric windows included: ${input.heuristicWindowsIncluded} of ${input.heuristicWindowsTotal} in document order${
    input.windowCapApplied ? " (positional cap applied; no window was ranked or selected by content)" : ""
  }; locator windows (printed table, cited line, source candidate) are never capped.`;
  const excluded = input.heuristicScanExcludedFiles.length
    ? ` Bibliography files excluded from the heuristic scan only: ${input.heuristicScanExcludedFiles.join(", ")}.`
    : "";
  return `${persisted} ${windows}${excluded}`;
}
