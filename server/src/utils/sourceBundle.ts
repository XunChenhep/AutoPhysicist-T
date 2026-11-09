import { createHash } from "node:crypto";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { encodeTexCatalog, scanTexDisplays, inlineMathMatches, maskTexSpans, type TexDisplayCatalog } from "./texDisplay.js";

export type SourceBundleCoverageStatus = "complete" | "incomplete";
export type SourceBundleDependencyStatus = "resolved" | "unresolved" | "dynamic" | "external";

/**
 * Source prompt layering policy. It is pinned per session (workflow.sourcePromptPolicyVersion) so that
 * persisted chunk ids and digest fingerprints stay stable for the lifetime of a session.
 * - "v1" (legacy default when the session carries no policy): every decodable text file that is not a
 *   text graphic asset is prompt source text, including bibliography/style support files.
 * - "v2": bibliography/style support files (.bib/.bbl/.bst) are `support_text` — listed in every chunk
 *   as inventory-only and never assembled into prompt chunks. Data/code text files (.csv/.json/.py/...)
 *   remain prompt source text. Bibliography bytes are still extracted separately by the upload path.
 *   Style/class files (.sty/.cls) of a multi-file bundle are also `support_text` unless they newly define
 *   a command that appears inside a math-mode segment of the body text (see
 *   {@link applyStyleSupportTextLayering}); configuration files (.cfg/.def/.clo) follow a demoted
 *   style file only when nothing retained reaches them. The check is purely mechanical.
 *   A single-text bundle has no layering: its lone file is always prompt source text.
 */
export type SourcePromptPolicyVersion = "v1" | "v2";
export const DEFAULT_SOURCE_PROMPT_POLICY_VERSION: SourcePromptPolicyVersion = "v1";

export interface SourceBundleBuildOptions {
  promptPolicyVersion?: SourcePromptPolicyVersion;
}

export function resolveSourcePromptPolicyVersion(value: unknown): SourcePromptPolicyVersion {
  return value === "v2" ? "v2" : DEFAULT_SOURCE_PROMPT_POLICY_VERSION;
}

export interface SourceBundleArchiveEntry {
  path: string;
  size: number;
  type: "text" | "binary";
  sha256: string;
  includedAsText: boolean;
  includedInPrompt: boolean;
}

export interface SourceBundleDependency {
  from: string;
  line: number;
  command: string;
  requestedPath: string;
  resolvedPath?: string;
  status: SourceBundleDependencyStatus;
  kind: "source" | "bibliography" | "package" | "asset";
}

export interface SourceBundleFile {
  path: string;
  extension: string;
  byteLength: number;
  lineCount: number;
  sha256: string;
  content: string;
  promptRole: "source_text" | "asset_text" | "support_text";
  reachableFromMain: boolean;
  dependencies: SourceBundleDependency[];
}

export interface SourceBundle {
  sourceType: "tar_archive" | "single_text";
  promptPolicyVersion: SourcePromptPolicyVersion;
  mainFile?: string;
  coverageStatus: SourceBundleCoverageStatus;
  coverageIssues: string[];
  files: SourceBundleFile[];
  archiveEntries: SourceBundleArchiveEntry[];
  dependencyOrder: string[];
  unresolvedDependencies: SourceBundleDependency[];
  unreferencedTextFiles: string[];
}

export interface SourceBundlePromptFilePart {
  path: string;
  startLine: number;
  endLine: number;
  fileSha256: string;
  partSha256: string;
  content: string;
  /** Whole-file lexical spans projected to this exact part; original content is unchanged. */
  texDisplayCatalog?: string;
}

export interface SourceBundlePromptChunk {
  id: string;
  index: number;
  total: number;
  documentLabel: string;
  coverageStatus: SourceBundleCoverageStatus;
  parts: SourceBundlePromptFilePart[];
  text: string;
}

interface TarFileEntry {
  path: string;
  content: Buffer;
}

const SOURCE_TEXT_EXTENSIONS = new Set([
  ".tex",
  ".ltx",
  ".bib",
  ".bbl",
  ".sty",
  ".cls",
  ".cfg",
  ".def",
  ".clo",
  ".bst",
  ".txt",
  ".md",
  ".csv",
  ".tsv",
  ".dat",
  ".json",
  ".yaml",
  ".yml",
  ".py",
  ".jl",
  ".m",
  ".nb",
]);

const SOURCE_TEXT_ASSET_EXTENSIONS = new Set([".eps", ".ps", ".svg"]);

// Bibliography/style support files: decoded and inventoried, but under policy v2 never assembled into
// prompt chunks. Data/code text files are deliberately not listed here and stay prompt source text.
const SUPPORT_TEXT_EXTENSIONS = new Set([".bib", ".bbl", ".bst"]);

// Style/class files are classified as prompt source text by extension and only demoted to support text
// by the bundle-wide layering pass (policy v2, multi-file bundles), which needs the body text to decide.
const STYLE_TEXT_EXTENSIONS = new Set([".sty", ".cls"]);
// Configuration files never get their own verdict: they follow a demoted style file that reaches them.
const STYLE_CONFIGURATION_TEXT_EXTENSIONS = new Set([".cfg", ".def", ".clo"]);

const BIBLIOGRAPHY_DEPENDENCY_COMMANDS = new Set(["bibliography", "addbibresource"]);

// Shared by prompt-chunk display preservation and math-mode segment extraction. `matchAll` clones the
// pattern, so the module-level `g` flag never leaks state between callers.
const TEX_DISPLAY_MATH_ENVIRONMENT_ALTERNATION =
  "equation\\*?|displaymath|eqnarray\\*?|align\\*?|alignat\\*?|xalignat\\*?|xxalignat\\*?|flalign\\*?|gather\\*?|multline\\*?|IEEEeqnarray\\*?|dmath\\*?|dgroup\\*?|empheq";
const TEX_DISPLAY_MATH_ENVIRONMENT_PATTERN = new RegExp(
  `\\\\begin\\s*\\{(${TEX_DISPLAY_MATH_ENVIRONMENT_ALTERNATION})\\}([\\s\\S]*?)\\\\end\\s*\\{\\1\\}`,
  "g",
);
// New command definitions only: \renewcommand, \RenewDocumentCommand and \let never introduce a command
// the body could not already use, so they are deliberately not matched (`\\newcommand` requires the
// backslash right before the name, which `\renewcommand` does not satisfy). Recognising more defining
// forms can only keep more files in the prompt, never fewer.
const TEX_NEW_COMMAND_DEFINITION_PATTERN =
  /\\(?:newcommand|providecommand|DeclareMathOperator|newcommandx|DeclareRobustCommand|NewDocumentCommand|ProvideDocumentCommand|DeclareDocumentCommand|DeclarePairedDelimiter(?:XPP|X)?)\*?\s*\{?\s*\\([A-Za-z@]+)|\\def\s*\\([A-Za-z@]+)/g;
// Verbatim spans are blanked before math-mode scanning: a `$` inside them is literal text, and treating
// it as a delimiter would flip the parity of every inline segment that follows.
const TEX_VERBATIM_SPAN_PATTERN =
  /\\begin\s*\{(verbatim\*?|Verbatim\*?|lstlisting|minted|alltt)\}[\s\S]*?\\end\s*\{\1\}|\\lstinline(?:\[[^\]]*\])?\{[^{}\n]*\}|\\(?:verb\*?|lstinline)(?:\[[^\]]*\])?([^\sA-Za-z{*])[^\n]*?\2/g;
const STYLE_FILE_INPUT_PATTERN =
  /\\(input|RequirePackage|RequirePackageWithOptions)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}|\\(input)\s+([^\s%{}]+)/g;

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function countLogicalSourceLines(content: string): number {
  if (!content) return 0;
  return content.match(/[^\n]*\n|[^\n]+$/g)?.length ?? 0;
}

function normalizeArchivePath(value: string): string | null {
  const normalized = path.posix.normalize(value.replace(/\\/g, "/").replace(/^\.\//, "")).replace(/^\/+/, "");
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    return null;
  }
  return normalized;
}

function readTarString(buffer: Buffer, start: number, length: number): string {
  const slice = buffer.subarray(start, start + length);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul >= 0 ? nul : slice.length).toString("utf8").trim();
}

function readTarSize(buffer: Buffer, start: number, length: number): number {
  const slice = buffer.subarray(start, start + length);
  if (slice.length && (slice[0] & 0x80) !== 0) {
    const copy = Buffer.from(slice);
    copy[0] &= 0x7f;
    let value = 0;
    for (const byte of copy) {
      value = value * 256 + byte;
    }
    return Number.isSafeInteger(value) ? value : 0;
  }
  const raw = slice.toString("ascii").replace(/\0/g, "").trim();
  const value = raw ? Number.parseInt(raw, 8) : 0;
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function isTarBuffer(buffer: Buffer): boolean {
  if (buffer.length < 512) {
    return false;
  }
  if (buffer.subarray(257, 262).toString("ascii") === "ustar") {
    return true;
  }
  const name = readTarString(buffer, 0, 100);
  const size = buffer.subarray(124, 136).toString("ascii");
  return Boolean(name) && /^[\x20-\x7e]+$/.test(name) && /^[0-7\0 ]+$/.test(size);
}

function parsePaxPath(content: Buffer): string | undefined {
  const text = content.toString("utf8");
  for (const line of text.split("\n")) {
    const match = line.match(/^\d+\s+path=(.*)$/);
    if (match?.[1]) {
      return match[1].replace(/\0+$/, "");
    }
  }
  return undefined;
}

function extractTarFiles(buffer: Buffer): TarFileEntry[] {
  const files = new Map<string, TarFileEntry>();
  let pendingLongName: string | undefined;
  let pendingPaxPath: string | undefined;

  for (let offset = 0; offset + 512 <= buffer.length;) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      break;
    }

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const size = readTarSize(header, 124, 12);
    const typeFlag = String.fromCharCode(header[156] || 0).replace("\0", "");
    const contentStart = offset + 512;
    const contentEnd = Math.min(contentStart + size, buffer.length);
    const content = buffer.subarray(contentStart, contentEnd);

    if (typeFlag === "L") {
      pendingLongName = content.toString("utf8").replace(/\0+$/, "").trim();
    } else if (typeFlag === "x") {
      pendingPaxPath = parsePaxPath(content);
    } else if (!typeFlag || typeFlag === "0" || typeFlag === "7") {
      const rawPath = pendingPaxPath || pendingLongName || (prefix ? `${prefix}/${name}` : name);
      const normalizedPath = normalizeArchivePath(rawPath);
      if (normalizedPath) {
        files.set(normalizedPath, { path: normalizedPath, content: Buffer.from(content) });
      }
      pendingLongName = undefined;
      pendingPaxPath = undefined;
    }

    offset = contentStart + Math.ceil(size / 512) * 512;
  }

  return [...files.values()];
}

function decodeSourceText(entry: TarFileEntry): string | null {
  if (entry.content.includes(0)) {
    return null;
  }
  const extension = path.posix.extname(entry.path).toLowerCase();
  const decoded = entry.content.toString("utf8").replace(/^\uFEFF/, "");
  const replacementCount = (decoded.match(/\uFFFD/g) ?? []).length;
  const replacementRatio = decoded.length ? replacementCount / decoded.length : 0;
  if (!SOURCE_TEXT_EXTENSIONS.has(extension) && replacementRatio > 0.001) {
    return null;
  }
  if (replacementRatio > 0.02) {
    return null;
  }
  return decoded;
}

function sourcePromptRole(
  filePath: string,
  promptPolicyVersion: SourcePromptPolicyVersion,
): SourceBundleFile["promptRole"] {
  const extension = path.posix.extname(filePath).toLowerCase();
  if (SOURCE_TEXT_ASSET_EXTENSIONS.has(extension)) {
    return "asset_text";
  }
  if (promptPolicyVersion === "v2" && SUPPORT_TEXT_EXTENSIONS.has(extension)) {
    return "support_text";
  }
  return "source_text";
}

function chooseMainTexPath(files: Array<{ path: string; content: string }>): string | undefined {
  let best: { path: string; score: number } | undefined;
  for (const file of files) {
    if (!/\.(?:tex|ltx)$/i.test(file.path)) {
      continue;
    }
    const lowerName = file.path.toLowerCase();
    let score = Math.min(60, file.content.length / 1200);
    if (/\\documentclass\b/.test(file.content)) score += 120;
    if (/\\begin\{document\}/.test(file.content)) score += 90;
    if (/\\title\b/.test(file.content)) score += 20;
    if (/\\bibliography\b|\\begin\{thebibliography\}/.test(file.content)) score += 10;
    if (/(?:^|\/)(?:supp|appendix|response|reply|cover|revise|diff)[^/]*$/i.test(lowerName)) score -= 45;
    if (!best || score > best.score) {
      best = { path: file.path, score };
    }
  }
  return best?.path;
}

function stripTexCommentsPreservingLines(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => {
      for (let index = 0; index < line.length; index += 1) {
        if (line[index] !== "%") {
          continue;
        }
        let slashCount = 0;
        for (let cursor = index - 1; cursor >= 0 && line[cursor] === "\\"; cursor -= 1) {
          slashCount += 1;
        }
        if (slashCount % 2 === 0) {
          return line.slice(0, index);
        }
      }
      return line;
    })
    .join("\n");
}

function lineNumberAt(value: string, index: number): number {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (value[cursor] === "\n") {
      line += 1;
    }
  }
  return line;
}

function isDynamicTexPath(value: string): boolean {
  return /[\\#{}]/.test(value) || !value.trim();
}

function resolveDependencyPath(
  availablePaths: Set<string>,
  fromPath: string,
  requestedPath: string,
  extensions: string[],
  baseDirectory?: string,
): string | undefined {
  const request = requestedPath.trim().replace(/^['"]|['"]$/g, "");
  if (!request || isDynamicTexPath(request)) {
    return undefined;
  }
  const currentDirectory = baseDirectory ?? path.posix.dirname(fromPath);
  const baseCandidate = path.posix.normalize(path.posix.join(currentDirectory, request));
  const candidates = path.posix.extname(baseCandidate)
    ? [baseCandidate]
    : [baseCandidate, ...extensions.map((extension) => `${baseCandidate}${extension}`)];
  return candidates.find((candidate) => availablePaths.has(candidate));
}

function dependencyKindForCommand(command: string): SourceBundleDependency["kind"] {
  if (BIBLIOGRAPHY_DEPENDENCY_COMMANDS.has(command)) return "bibliography";
  if (command === "usepackage" || command === "documentclass") return "package";
  if (command === "includegraphics") return "asset";
  return "source";
}

function dependencyExtensionsForCommand(command: string): string[] {
  if (BIBLIOGRAPHY_DEPENDENCY_COMMANDS.has(command)) return [".bib", ".bbl"];
  if (command === "usepackage") return [".sty"];
  if (command === "documentclass") return [".cls"];
  if (command === "includegraphics") return [".pdf", ".png", ".jpg", ".jpeg", ".eps", ".svg"];
  return [".tex", ".ltx"];
}

function buildDependency(
  availablePaths: Set<string>,
  fromPath: string,
  source: string,
  command: string,
  requestedPath: string,
  matchIndex: number,
  baseDirectory?: string,
): SourceBundleDependency {
  const kind = dependencyKindForCommand(command);
  const dynamic = isDynamicTexPath(requestedPath);
  const resolvedPath = dynamic
    ? undefined
    : resolveDependencyPath(
        availablePaths,
        fromPath,
        requestedPath,
        dependencyExtensionsForCommand(command),
        baseDirectory,
      );
  const compiledBibliographyPath =
    !resolvedPath && command === "bibliography"
      ? `${fromPath.replace(/\.[^./]+$/, "")}.bbl`
      : undefined;
  const effectiveResolvedPath = compiledBibliographyPath && availablePaths.has(compiledBibliographyPath)
    ? compiledBibliographyPath
    : resolvedPath;
  const status: SourceBundleDependencyStatus = dynamic
    ? "dynamic"
    : effectiveResolvedPath
      ? "resolved"
      : kind === "package"
        ? "external"
        : "unresolved";
  return {
    from: fromPath,
    line: lineNumberAt(source, matchIndex),
    command,
    requestedPath: requestedPath.trim(),
    resolvedPath: effectiveResolvedPath,
    status,
    kind,
  };
}

function extractDependencies(file: SourceBundleFile, availablePaths: Set<string>): SourceBundleDependency[] {
  if (!/\.(?:tex|ltx|sty|cls)$/i.test(file.path)) {
    return [];
  }
  const source = stripTexCommentsPreservingLines(file.content);
  const dependencies: SourceBundleDependency[] = [];

  const simplePattern = /\\(input|include|subfile|addbibresource|includegraphics|usepackage|documentclass)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g;
  for (const match of source.matchAll(simplePattern)) {
    const command = match[1] ?? "";
    const rawArguments = match[2] ?? "";
    const argumentsList = command === "usepackage" ? rawArguments.split(",") : [rawArguments];
    for (const requestedPath of argumentsList) {
      dependencies.push(buildDependency(availablePaths, file.path, source, command, requestedPath, match.index ?? 0));
    }
  }

  const bareInputPattern = /\\(input|include)\s+([^\s%{}]+)/g;
  for (const match of source.matchAll(bareInputPattern)) {
    dependencies.push(
      buildDependency(availablePaths, file.path, source, match[1] ?? "input", match[2] ?? "", match.index ?? 0),
    );
  }

  const importPattern = /\\(import|subimport)\*?\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g;
  for (const match of source.matchAll(importPattern)) {
    const importDirectory = match[2] ?? "";
    const requestedPath = match[3] ?? "";
    const baseDirectory = isDynamicTexPath(importDirectory)
      ? undefined
      : path.posix.normalize(path.posix.join(path.posix.dirname(file.path), importDirectory));
    dependencies.push(
      buildDependency(
        availablePaths,
        file.path,
        source,
        match[1] ?? "import",
        isDynamicTexPath(importDirectory) ? `${importDirectory}${requestedPath}` : requestedPath,
        match.index ?? 0,
        baseDirectory,
      ),
    );
  }

  const bibliographyPattern = /\\bibliography\s*\{([^{}]+)\}/g;
  for (const match of source.matchAll(bibliographyPattern)) {
    for (const requestedPath of (match[1] ?? "").split(",")) {
      dependencies.push(
        buildDependency(availablePaths, file.path, source, "bibliography", requestedPath, match.index ?? 0),
      );
    }
  }

  return dependencies;
}

/** Blanks a matched span with spaces while keeping its newlines, so paragraph boundaries survive. */
function blankTexSpanPreservingNewlines(match: string): string {
  return match.replace(/[^\n]/g, " ");
}

/**
 * Math-mode segments of one TeX text: display environments from the shared environment list,
 * `\[...\]`, `$$...$$`, `\(...\)`, and inline `$...$`. Comments are stripped and verbatim spans
 * blanked first; escaped delimiters (`\$`, `\\[`) are not delimiters. An inline segment (`$` or
 * `\(`) cannot cross a paragraph boundary (a blank line), so a stray unpaired `$` in prose only
 * loses its own paragraph instead of flipping the parity of the rest of the file. An unclosed
 * segment is dropped.
 */
function extractTexMathModeSegments(content: string): string[] {
  const segments: string[] = [];
  const remaining = stripTexCommentsPreservingLines(content)
    .replace(TEX_VERBATIM_SPAN_PATTERN, blankTexSpanPreservingNewlines)
    .replace(TEX_DISPLAY_MATH_ENVIRONMENT_PATTERN, (match: string, _environment: string, body: string) => {
      segments.push(body);
      return blankTexSpanPreservingNewlines(match);
    });
  let open: "\\[" | "\\(" | "$$" | "$" | null = null;
  let start = 0;
  for (let index = 0; index < remaining.length;) {
    const char = remaining[index];
    if (char === "\\") {
      const next = remaining[index + 1];
      if (next === "[" && open === null) {
        open = "\\[";
        index += 2;
        start = index;
        continue;
      }
      if (next === "(" && open === null) {
        open = "\\(";
        index += 2;
        start = index;
        continue;
      }
      if ((next === "]" && open === "\\[") || (next === ")" && open === "\\(")) {
        segments.push(remaining.slice(start, index));
        open = null;
      }
      index += 2;
      continue;
    }
    if (char === "$") {
      const double = remaining[index + 1] === "$";
      if (open === null) {
        open = double ? "$$" : "$";
        index += double ? 2 : 1;
        start = index;
        continue;
      }
      if (open === "$$" && double) {
        segments.push(remaining.slice(start, index));
        open = null;
        index += 2;
        continue;
      }
      if (open === "$") {
        // Only the single closing `$` is consumed: in `$a$$b$` the second `$` opens the next segment.
        segments.push(remaining.slice(start, index));
        open = null;
      }
      index += 1;
      continue;
    }
    if (char === "\n" && (open === "$" || open === "\\(")) {
      let cursor = index + 1;
      while (cursor < remaining.length && (remaining[cursor] === " " || remaining[cursor] === "\t")) {
        cursor += 1;
      }
      if (remaining[cursor] === "\n") {
        open = null;
      }
    }
    index += 1;
  }
  return segments;
}

function collectTexNewCommandDefinitionNames(content: string): Set<string> {
  const names = new Set<string>();
  for (const match of stripTexCommentsPreservingLines(content).matchAll(TEX_NEW_COMMAND_DEFINITION_PATTERN)) {
    const name = match[1] ?? match[2];
    if (name) names.add(name);
  }
  return names;
}

function texCommandUsedInText(name: string, text: string): boolean {
  return new RegExp(`\\\\${name}(?![A-Za-z@])`).test(text);
}

function collectStyleFileInputTargets(file: SourceBundleFile, availablePaths: Set<string>): string[] {
  const targets: string[] = [];
  for (const match of stripTexCommentsPreservingLines(file.content).matchAll(STYLE_FILE_INPUT_PATTERN)) {
    const command = match[1] ?? match[3] ?? "input";
    const rawArguments = match[2] ?? match[4] ?? "";
    const extensions = command === "input" ? [".tex", ".ltx"] : [".sty"];
    for (const requestedPath of command === "input" ? [rawArguments] : rawArguments.split(",")) {
      // A style file's inputs are looked up next to the file first, then at the archive root.
      const resolved =
        resolveDependencyPath(availablePaths, file.path, requestedPath, extensions) ??
        resolveDependencyPath(availablePaths, file.path, requestedPath, extensions, "");
      if (resolved) targets.push(resolved);
    }
  }
  return targets;
}

/**
 * Policy v2, multi-file bundles only: demote style/class files to `support_text` unless they newly
 * define (\newcommand / \providecommand / \def / \DeclareMathOperator and the other defining forms in
 * {@link TEX_NEW_COMMAND_DEFINITION_PATTERN} — never \renewcommand or \let) a command that appears
 * inside a math-mode segment of a body TeX file reachable from the main file (every body TeX file
 * when no main file is identified; no demotion at all when the bundle has no body TeX file).
 * Configuration files reached through a
 * demoted style file follow it unless a retained style file or a body TeX file also reaches them, or
 * they define a used command themselves. Archive entries mirror the final role. Purely mechanical.
 */
function applyStyleSupportTextLayering(
  files: SourceBundleFile[],
  archiveEntries: SourceBundleArchiveEntry[],
  hasMainFile: boolean,
): void {
  const filesByPath = new Map(files.map((file) => [file.path, file]));
  const availablePaths = new Set(archiveEntries.map((entry) => entry.path));
  const bodyTexFiles = files.filter(
    (file) =>
      /\.(?:tex|ltx)$/i.test(file.path) &&
      file.promptRole === "source_text" &&
      (!hasMainFile || file.reachableFromMain),
  );
  // Without any body TeX file there is nothing to compare against: keep the pre-layering roles rather
  // than demoting every style file and leaving the bundle with no prompt source text at all.
  if (!bodyTexFiles.length) return;
  const bodyMathText = bodyTexFiles.flatMap((file) => extractTexMathModeSegments(file.content)).join("\n");
  const definesUsedCommand = (file: SourceBundleFile): boolean =>
    [...collectTexNewCommandDefinitionNames(file.content)].some((name) => texCommandUsedInText(name, bodyMathText));

  const styleFiles = files.filter(
    (file) => STYLE_TEXT_EXTENSIONS.has(file.extension) && file.promptRole === "source_text",
  );
  const demotedStyleFiles: SourceBundleFile[] = [];
  const retainedStyleFiles: SourceBundleFile[] = [];
  for (const file of styleFiles) {
    (definesUsedCommand(file) ? retainedStyleFiles : demotedStyleFiles).push(file);
  }
  if (!demotedStyleFiles.length) return;

  // Paths something retained still reaches: transitively from retained style files, and directly from
  // the resolved dependencies of every body TeX file.
  const protectedPaths = new Set<string>();
  const protect = (filePath: string): void => {
    if (protectedPaths.has(filePath)) return;
    protectedPaths.add(filePath);
    const file = filesByPath.get(filePath);
    if (file) {
      for (const target of collectStyleFileInputTargets(file, availablePaths)) protect(target);
    }
  };
  for (const file of retainedStyleFiles) protect(file.path);
  for (const file of bodyTexFiles) {
    for (const dependency of file.dependencies) {
      if (dependency.resolvedPath) protectedPaths.add(dependency.resolvedPath);
    }
  }

  const demoted = new Set<string>();
  const demote = (file: SourceBundleFile): void => {
    if (demoted.has(file.path)) return;
    demoted.add(file.path);
    file.promptRole = "support_text";
    for (const target of collectStyleFileInputTargets(file, availablePaths)) {
      const reached = filesByPath.get(target);
      if (
        reached &&
        STYLE_CONFIGURATION_TEXT_EXTENSIONS.has(reached.extension) &&
        reached.promptRole === "source_text" &&
        !protectedPaths.has(reached.path) &&
        !definesUsedCommand(reached)
      ) {
        demote(reached);
      }
    }
  };
  for (const file of demotedStyleFiles) demote(file);

  for (const entry of archiveEntries) {
    const file = filesByPath.get(entry.path);
    if (file) entry.includedInPrompt = file.promptRole === "source_text";
  }
}

function finalizeSourceBundle(
  sourceType: SourceBundle["sourceType"],
  files: SourceBundleFile[],
  archiveEntries: SourceBundleArchiveEntry[],
  promptPolicyVersion: SourcePromptPolicyVersion,
): SourceBundle {
  const mainFile = chooseMainTexPath(files) ?? (sourceType === "single_text" ? files[0]?.path : undefined);
  const filesByPath = new Map(files.map((file) => [file.path, file]));
  const availablePaths = new Set(archiveEntries.map((entry) => entry.path));
  for (const file of files) {
    file.dependencies = extractDependencies(file, availablePaths);
  }

  const dependencyOrder: string[] = [];
  const reachable = new Set<string>();
  const visit = (filePath: string): void => {
    if (reachable.has(filePath)) return;
    reachable.add(filePath);
    dependencyOrder.push(filePath);
    const file = filesByPath.get(filePath);
    for (const dependency of file?.dependencies ?? []) {
      if (dependency.status === "resolved" && dependency.resolvedPath && filesByPath.has(dependency.resolvedPath)) {
        visit(dependency.resolvedPath);
      }
    }
  };
  if (mainFile) {
    visit(mainFile);
  }
  for (const file of files) {
    file.reachableFromMain = reachable.has(file.path);
  }
  // Layering needs reachability and the body text, so it runs here rather than at classification time.
  // Policy v1 (legacy sessions) and single-text bundles never enter this pass.
  if (promptPolicyVersion === "v2" && sourceType === "tar_archive") {
    applyStyleSupportTextLayering(files, archiveEntries, mainFile !== undefined);
  }

  const unresolvedDependencies = files
    .flatMap((file) => file.dependencies)
    .filter((dependency) => dependency.status === "unresolved" || dependency.status === "dynamic");
  const sourceCoverageGaps = unresolvedDependencies.filter(
    (dependency) => dependency.kind === "source" || dependency.kind === "bibliography",
  );
  const unreferencedTextFiles = files
    .filter((file) => file.promptRole === "source_text" && !file.reachableFromMain)
    .map((file) => file.path);
  const coverageIssues = [
    !mainFile ? "No unambiguous main TeX file was identified." : "",
    ...sourceCoverageGaps.map(
      (dependency) =>
        `${dependency.from}:${dependency.line} \\${dependency.command}{${dependency.requestedPath}} is ${dependency.status}.`,
    ),
  ].filter(Boolean);

  return {
    sourceType,
    promptPolicyVersion,
    mainFile,
    coverageStatus: coverageIssues.length ? "incomplete" : "complete",
    coverageIssues,
    files,
    archiveEntries,
    dependencyOrder,
    unresolvedDependencies,
    unreferencedTextFiles,
  };
}

export function buildSourceBundleFromArchive(
  buffer: Buffer,
  options: SourceBundleBuildOptions = {},
): SourceBundle | null {
  const promptPolicyVersion = resolveSourcePromptPolicyVersion(options.promptPolicyVersion);
  const candidates: Buffer[] = [];
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    try {
      candidates.push(gunzipSync(buffer));
    } catch {
      // The raw candidate below may still be a readable single source file.
    }
  }
  candidates.push(buffer);

  for (const candidate of candidates) {
    if (isTarBuffer(candidate)) {
      const tarEntries = extractTarFiles(candidate);
      const decodedByPath = new Map<string, string>();
      const archiveEntries: SourceBundleArchiveEntry[] = tarEntries.map((entry) => {
        const decoded = decodeSourceText(entry);
        const promptRole = decoded === null ? undefined : sourcePromptRole(entry.path, promptPolicyVersion);
        if (decoded !== null) {
          decodedByPath.set(entry.path, decoded);
        }
        return {
          path: entry.path,
          size: entry.content.length,
          type: decoded === null ? "binary" : "text",
          sha256: sha256(entry.content),
          includedAsText: decoded !== null,
          includedInPrompt: promptRole === "source_text",
        };
      });
      const files: SourceBundleFile[] = [...decodedByPath.entries()].map(([filePath, content]) => ({
        path: filePath,
        extension: path.posix.extname(filePath).toLowerCase(),
        byteLength: Buffer.byteLength(content, "utf8"),
        lineCount: countLogicalSourceLines(content),
        sha256: sha256(content),
        content,
        promptRole: sourcePromptRole(filePath, promptPolicyVersion),
        reachableFromMain: false,
        dependencies: [],
      }));
      if (files.length) {
        return finalizeSourceBundle("tar_archive", files, archiveEntries, promptPolicyVersion);
      }
    }

    const text = candidate.toString("utf8").replace(/^\uFEFF/, "");
    if (/\\documentclass\b|\\begin\{document\}|\\title\s*\{/.test(text)) {
      return buildSourceBundleFromSingleText(text, "source.tex", { promptPolicyVersion });
    }
  }

  return null;
}

export function buildSourceBundleFromSingleText(
  content: string,
  fileName = "source.tex",
  options: SourceBundleBuildOptions = {},
): SourceBundle {
  const promptPolicyVersion = resolveSourcePromptPolicyVersion(options.promptPolicyVersion);
  const normalizedPath = normalizeArchivePath(fileName) ?? "source.tex";
  // A single text file is the whole source: support-text layering only applies inside a multi-file
  // bundle, so a lone bibliography/style file stays prompt source text instead of yielding an empty chunk.
  const classifiedRole = sourcePromptRole(normalizedPath, promptPolicyVersion);
  const promptRole: SourceBundleFile["promptRole"] = classifiedRole === "support_text" ? "source_text" : classifiedRole;
  const file: SourceBundleFile = {
    path: normalizedPath,
    extension: path.posix.extname(normalizedPath).toLowerCase(),
    byteLength: Buffer.byteLength(content, "utf8"),
    lineCount: countLogicalSourceLines(content),
    sha256: sha256(content),
    content,
    promptRole,
    reachableFromMain: true,
    dependencies: [],
  };
  const archiveEntry: SourceBundleArchiveEntry = {
    path: normalizedPath,
    size: file.byteLength,
    type: "text",
    sha256: file.sha256,
    includedAsText: true,
    includedInPrompt: file.promptRole === "source_text",
  };
  return finalizeSourceBundle("single_text", [file], [archiveEntry], promptPolicyVersion);
}

export function sourceBundleManifest(bundle: SourceBundle): Record<string, unknown> {
  return {
    sourceType: bundle.sourceType,
    // The manifest feeds sourceDigestInputFingerprint. Legacy (v1) sessions must keep a byte-identical
    // manifest, so the policy keys are only emitted for v2 bundles.
    ...(bundle.promptPolicyVersion === "v2"
      ? {
          promptPolicyVersion: bundle.promptPolicyVersion,
          supportTextFileCount: bundle.files.filter((file) => file.promptRole === "support_text").length,
        }
      : {}),
    mainFile: bundle.mainFile,
    coverageStatus: bundle.coverageStatus,
    coverageIssues: bundle.coverageIssues,
    textFileCount: bundle.files.length,
    promptTextFileCount: bundle.files.filter((file) => file.promptRole === "source_text").length,
    textGraphicAssetCount: bundle.files.filter((file) => file.promptRole === "asset_text").length,
    archiveEntryCount: bundle.archiveEntries.length,
    dependencyOrder: bundle.dependencyOrder,
    unresolvedDependencies: bundle.unresolvedDependencies,
    unreferencedTextFiles: bundle.unreferencedTextFiles,
    files: bundle.files.map((file) => ({
      path: file.path,
      extension: file.extension,
      byteLength: file.byteLength,
      lineCount: file.lineCount,
      sha256: file.sha256,
      promptRole: file.promptRole,
      reachableFromMain: file.reachableFromMain,
      dependencies: file.dependencies,
    })),
    archiveEntries: bundle.archiveEntries,
  };
}

/**
 * Locator projection of {@link sourceBundleManifest}: the same counts, ordering, dependency,
 * and role facts with every content hash removed. It is prompt-only transport for sessions
 * pinned to source prompt policy v2 — the persisted manifest and the digest fingerprint keep
 * using the complete hash manifest, and every BEGIN SOURCE FILE PART line still carries
 * file_sha256/part_sha256, so nothing an acceptance gate reads loses its hash.
 *
 * The projection is an explicit allowlist rather than a spread of the complete manifest: a
 * top-level field added to {@link sourceBundleManifest} later is dropped here until it is
 * listed, so a new hash-bearing field can never leak into the prompt silently.
 */
export const SOURCE_BUNDLE_LOCATOR_MANIFEST_TOP_LEVEL_KEYS: readonly string[] = [
  "sourceType",
  "promptPolicyVersion",
  "supportTextFileCount",
  "mainFile",
  "coverageStatus",
  "coverageIssues",
  "textFileCount",
  "promptTextFileCount",
  "textGraphicAssetCount",
  "archiveEntryCount",
  "dependencyOrder",
  "unresolvedDependencies",
  "unreferencedTextFiles",
];

export function sourceBundleLocatorManifest(bundle: SourceBundle): Record<string, unknown> {
  const complete = sourceBundleManifest(bundle);
  const projected: Record<string, unknown> = {};
  for (const key of SOURCE_BUNDLE_LOCATOR_MANIFEST_TOP_LEVEL_KEYS) {
    if (Object.prototype.hasOwnProperty.call(complete, key)) {
      projected[key] = complete[key];
    }
  }
  return {
    ...projected,
    manifestDetail: "locator",
    files: bundle.files.map((file) => ({
      path: file.path,
      extension: file.extension,
      byteLength: file.byteLength,
      lineCount: file.lineCount,
      promptRole: file.promptRole,
      reachableFromMain: file.reachableFromMain,
      dependencies: file.dependencies,
    })),
    archiveEntries: bundle.archiveEntries.map((entry) => ({
      path: entry.path,
      size: entry.size,
      type: entry.type,
      includedAsText: entry.includedAsText,
      includedInPrompt: entry.includedInPrompt,
    })),
  };
}

const SOURCE_BUNDLE_INVENTORY_ONLY_LINE_PREFIX = "INVENTORY-ONLY BINARY OR GRAPHIC ASSETS: ";
const SOURCE_BUNDLE_PART_MARKER = "\nBEGIN SOURCE FILE PART ";

export interface SourceBundleLocatorInventoryOptions {
  /**
   * When set, this chunk does not repeat the inventory list: the list was already printed
   * under the named chunk of the same document, and only the entry count is kept here.
   */
  listedUnderChunkId?: string;
}

/**
 * Rewrite only the INVENTORY-ONLY header line of one rendered prompt chunk for the locator
 * manifest mode: entries lose their sha256, and chunks after the first one of a document
 * refer back to the chunk that printed the list. Everything from the first
 * BEGIN SOURCE FILE PART line onward is returned byte-for-byte, so part markers, hashes,
 * offsets, and the "Do not claim visual inspection" caution stay exactly as rendered. Any
 * header that cannot be parsed is returned unchanged (fail-open to the complete rendering).
 */
export function projectSourceBundleChunkInventoryForLocatorPrompt(
  chunkText: string,
  options: SourceBundleLocatorInventoryOptions = {},
): string {
  const markerIndex = chunkText.indexOf(SOURCE_BUNDLE_PART_MARKER);
  const header = markerIndex >= 0 ? chunkText.slice(0, markerIndex) : chunkText;
  const remainder = markerIndex >= 0 ? chunkText.slice(markerIndex) : "";
  const lines = header.split("\n");
  const lineIndex = lines.findIndex((line) => line.startsWith(SOURCE_BUNDLE_INVENTORY_ONLY_LINE_PREFIX));
  if (lineIndex < 0) return chunkText;
  const payload = lines[lineIndex]!.slice(SOURCE_BUNDLE_INVENTORY_ONLY_LINE_PREFIX.length).replace(/\r$/, "");
  if (payload === "none") return chunkText;
  let entries: unknown;
  try {
    entries = JSON.parse(payload);
  } catch {
    return chunkText;
  }
  if (!Array.isArray(entries)) return chunkText;
  const locatorEntries = entries.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    return [{ path: record.path, size: record.size, type: record.type }];
  });
  if (locatorEntries.length !== entries.length) return chunkText;
  lines[lineIndex] = options.listedUnderChunkId
    ? `${SOURCE_BUNDLE_INVENTORY_ONLY_LINE_PREFIX}${locatorEntries.length} entries, identical to the list printed once under source chunk ${options.listedUnderChunkId} of this document`
    : `${SOURCE_BUNDLE_INVENTORY_ONLY_LINE_PREFIX}${JSON.stringify(locatorEntries)}`;
  return `${lines.join("\n")}${remainder}`;
}

function splitFileIntoParts(file: SourceBundleFile, maxContentChars: number): SourceBundlePromptFilePart[] {
  if (!file.content) return [];
  const lines = file.content.match(/[^\n]*\n|[^\n]+$/g) ?? [file.content];
  const parts: SourceBundlePromptFilePart[] = [];
  let currentLines: string[] = [];
  let currentLength = 0;
  let startLine = 1;
  const preserveDisplayEnvironment = new Set([".tex", ".ltx"]).has(file.extension);
  const catalog = preserveDisplayEnvironment ? scanTexDisplays(file.content) : undefined;
  const inlineSpans = catalog ? inlineMathMatches(maskTexSpans(file.content,[...catalog.displays,...catalog.ignored])).map(s=>{
    const width=s.delimiterKind === "inline-dollar"?1:2; return {start:s.bodyStart-width,end:s.bodyEnd+width};
  }) : [];
  const protectedSpans = [...(catalog?.displays ?? []), ...(catalog?.ignored ?? []).filter(s=>file.content[s.start] !== "%"), ...inlineSpans];
  let sourceOffset = 0, partStart = 0;
  const partCatalog = (content:string, offset:number): {texDisplayCatalog?:string} => {
    if (!catalog) return {};
    const end = offset + content.length;
    const projected:TexDisplayCatalog = {
      displays:catalog.displays.filter(s=>s.start>=offset && s.end<=end).map(s=>({...s,start:s.start-offset,end:s.end-offset,bodyStart:s.bodyStart-offset,bodyEnd:s.bodyEnd-offset})),
      ignored:catalog.ignored.filter(s=>s.start<end && s.end>offset).map(s=>({start:Math.max(offset,s.start)-offset,end:Math.min(end,s.end)-offset})),
    };
    // Ordinary standalone parts need no additional prompt tokens. Only cross-part
    // declaration context requires the source-bound whole-file projection.
    try { if (JSON.stringify(scanTexDisplays(content)) === JSON.stringify(projected)) return {}; } catch { /* inherited delimiters need the projection */ }
    return {texDisplayCatalog:encodeTexCatalog(content,projected)};
  };

  const flush = (): void => {
    if (!currentLines.length) return;
    const content = currentLines.join("");
    parts.push({
      path: file.path,
      startLine,
      endLine: startLine + currentLines.length - 1,
      fileSha256: file.sha256,
      partSha256: sha256(content),
      content,
      ...partCatalog(content, partStart),
    });
    partStart += content.length;
    startLine += currentLines.length;
    currentLines = [];
    currentLength = 0;
  };

  for (const line of lines) {
    const inside = protectedSpans.some(s=>s.start<sourceOffset && s.end>sourceOffset);
    const opens = protectedSpans.some(s=>s.start>=sourceOffset && s.start<sourceOffset+line.length);
    const opensDisplay = catalog?.displays.some(s=>s.start>=sourceOffset && s.start<sourceOffset+line.length) ?? false;
    const opensMultiline = protectedSpans.some(s=>s.start>=sourceOffset && s.start<sourceOffset+line.length && s.end>sourceOffset+line.length);
    if (currentLines.length && !inside && (opensDisplay || opensMultiline)) {
      flush();
    }
    if (currentLines.length && !inside && currentLength + line.length > maxContentChars) flush();
    if (
      (inside || opens) &&
      currentLength + line.length > maxContentChars
    ) {
      const boundary = inlineSpans.some(s=>s.start<sourceOffset+line.length && s.end>sourceOffset)
        ? "inline formula boundary" : "display environment or definition boundary";
      throw new Error(
        `Resolved TeX ${boundary} in ${file.path} exceeds the source chunk content limit of ${maxContentChars} characters or is not closed before that limit.`,
      );
    }
    if (
      currentLines.length &&
      currentLength + line.length > maxContentChars &&
      !inside
    ) {
      flush();
    }
    if (
      line.length > maxContentChars &&
      !inside && !opens
    ) {
      for (let offset = 0; offset < line.length; offset += maxContentChars) {
        const content = line.slice(offset, offset + maxContentChars);
        parts.push({
          path: file.path,
          startLine,
          endLine: startLine,
          fileSha256: file.sha256,
          partSha256: sha256(content),
          content,
          ...partCatalog(content, sourceOffset + offset),
        });
      }
      startLine += 1;
      sourceOffset += line.length;
      partStart = sourceOffset;
      continue;
    }
    currentLines.push(line);
    currentLength += line.length;
    sourceOffset += line.length;
  }
  flush();
  return parts;
}

function renderPromptChunk(
  documentLabel: string,
  bundle: SourceBundle,
  chunkId: string,
  index: number,
  total: number,
  parts: SourceBundlePromptFilePart[],
): string {
  const unresolved = bundle.unresolvedDependencies.map(
    (dependency) =>
      `${dependency.from}:${dependency.line} \\${dependency.command}{${dependency.requestedPath}} (${dependency.status})`,
  );
  // Inventory lines are keyed on promptRole, not on includedInPrompt: support text files are neither
  // prompt content nor binary/graphic assets, so they get their own inventory-only line.
  const promptRoleByPath = new Map(bundle.files.map((file) => [file.path, file.promptRole]));
  const supportTextFiles = bundle.files
    .filter((file) => file.promptRole === "support_text")
    .map((file) => file.path);
  const inventoryOnlyEntries = bundle.archiveEntries
    .filter((entry) => {
      const promptRole = promptRoleByPath.get(entry.path);
      return promptRole !== "source_text" && promptRole !== "support_text";
    })
    .map((entry) => ({ path: entry.path, size: entry.size, type: entry.type, sha256: entry.sha256 }));
  return [
    `SOURCE BUNDLE CHUNK: ${chunkId} (${index}/${total})`,
    `SOURCE DOCUMENT: ${documentLabel}`,
    `BUNDLE MAIN FILE: ${bundle.mainFile ?? "[unresolved]"}`,
    `BUNDLE FILE-ASSEMBLY STATUS: ${bundle.coverageStatus} (mechanical archive/dependency resolution only; not the artifactJson.status vocabulary and never by itself a reason to report incomplete_source)`,
    `BUNDLE TEXT FILE COUNT: ${bundle.files.length}`,
    `BUNDLE PROMPT SOURCE FILE COUNT: ${bundle.files.filter((file) => file.promptRole === "source_text").length}`,
    `BUNDLE TEXT GRAPHIC-ASSET COUNT: ${bundle.files.filter((file) => file.promptRole === "asset_text").length}`,
    `UNRESOLVED DEPENDENCIES: ${unresolved.length ? unresolved.join(" | ") : "none"}`,
    `UNREFERENCED TEXT FILES: ${bundle.unreferencedTextFiles.length ? bundle.unreferencedTextFiles.join(", ") : "none"}`,
    // Policy v1 renders byte-identical chunk text to the pre-policy engine; the support-text line
    // exists only under v2, where bibliography/style support files leave the prompt chunks.
    ...(bundle.promptPolicyVersion === "v2"
      ? [
          `SUPPORT TEXT FILES (inventory-only): ${supportTextFiles.length ? supportTextFiles.join(", ") : "none"}`,
        ]
      : []),
    `INVENTORY-ONLY BINARY OR GRAPHIC ASSETS: ${inventoryOnlyEntries.length ? JSON.stringify(inventoryOnlyEntries) : "none"}`,
    "Inventory-only assets are preserved in the original source archive but are not decoded as paper prose. Do not claim visual inspection from metadata alone.",
    "",
    ...parts.flatMap((part) => [
      `BEGIN SOURCE FILE PART path=${JSON.stringify(part.path)} lines=${part.startLine}-${part.endLine} file_sha256=${part.fileSha256} part_sha256=${part.partSha256}${part.texDisplayCatalog ? ` tex_display_catalog=${part.texDisplayCatalog}` : ""}`,
      part.content,
      `END SOURCE FILE PART path=${JSON.stringify(part.path)} lines=${part.startLine}-${part.endLine}`,
      "",
    ]),
  ].join("\n");
}

export function buildSourceBundlePromptChunks(
  bundle: SourceBundle,
  documentLabel: string,
  maxChars = 96 * 1024,
): SourceBundlePromptChunk[] {
  const orderedPaths = [
    ...bundle.dependencyOrder,
    ...bundle.files.map((file) => file.path).filter((filePath) => !bundle.dependencyOrder.includes(filePath)),
  ].filter((filePath) => bundle.files.find((file) => file.path === filePath)?.promptRole === "source_text");
  const filesByPath = new Map(bundle.files.map((file) => [file.path, file]));
  const partBudget = Math.max(4096, maxChars - 4096);
  const allParts = orderedPaths.flatMap((filePath) => {
    const file = filesByPath.get(filePath);
    return file ? splitFileIntoParts(file, partBudget) : [];
  });
  const chunkParts: SourceBundlePromptFilePart[][] = [];
  let current: SourceBundlePromptFilePart[] = [];
  let currentLength = 0;
  for (const part of allParts) {
    const estimatedLength = part.content.length + (part.texDisplayCatalog?.length ?? 0) + 512;
    const partCarriesResolvedTex = /\.(?:tex|ltx)$/i.test(part.path);
    const currentCarriesResolvedTex = current.length
      ? /\.(?:tex|ltx)$/i.test(current[0]!.path)
      : partCarriesResolvedTex;
    if (
      current.length &&
      (
        currentCarriesResolvedTex !== partCarriesResolvedTex ||
        currentLength + estimatedLength > maxChars - 2048
      )
    ) {
      chunkParts.push(current);
      current = [];
      currentLength = 0;
    }
    current.push(part);
    currentLength += estimatedLength;
  }
  if (current.length) {
    chunkParts.push(current);
  }
  if (!chunkParts.length) {
    chunkParts.push([]);
  }

  const total = chunkParts.length;
  return chunkParts.map((parts, offset) => {
    const index = offset + 1;
    const id = `source_chunk_${String(index).padStart(4, "0")}`;
    return {
      id,
      index,
      total,
      documentLabel,
      coverageStatus: bundle.coverageStatus,
      parts,
      text: renderPromptChunk(documentLabel, bundle, id, index, total, parts),
    };
  });
}
