// Figures of a manuscript PDF (implementation plan M13a item 2; feature preservation FP-MS04; charter 8; decision D16). A figure is a
// file of this task referred to by its path: in a Markdown manuscript by an image reference ![caption](path), in REVTeX source by
// \includegraphics (revtexSource.ts finds those). Nothing is chosen, generated or checked for scientific content: the bytes of the
// file named are copied into the compile directory, and the figure list records where they came from. A task file's origin is read from
// run/files.jsonl (user_provided, retrieved, extracted_from_source, model_written, program_output) with the execution record a program's
// output names; a file the registry does not list is said so. The fields the v4 figure manifest bound to accepted receipts and reviews
// (evidenceArtifactId, selection, outputId, receiptArtifactSha256, reviewArtifactId, reviewArtifactSha256, reviewRole) have no
// counterpart in the lightweight flow and are always null: they are never made up (decision D16; v5 wrote selection and reviewRole as
// constants). So the article never adds the original's "Recorded illustration" line, which followed reviewRole.
// The image decoder (PNG chunks with their checksums, JPEG frame markers, bounded dimensions) is a copy of v4
// server/src/v4/manuscriptFigureAssets.ts:33-84 (manuscriptImageInfo with its crc32 and dimension bound; MAX_IMAGE_BYTES read as
// FIGURE_BYTE_LIMIT): by the import rules of importRules.test.ts this directory may not take it from there. The size bounds are v4's
// (16 MiB for one image, 64 MiB for all of an attempt; docs/lightweight/runtime-defaults.md v20).
import { createHash } from "node:crypto";
import { readFailureText } from "../../edits.js";
import type { FileRunStore } from "../../store.js";
import { checkToolPath } from "../../toolRequests.js";
import type { FileOrigin, RegisteredFile } from "../../userFiles.js";

/** Largest image one figure may copy (v4 MAX_IMAGE_BYTES), and all figures of one attempt together (v4 MAX_TOTAL_BYTES). */
export const FIGURE_BYTE_LIMIT = 16 * 1024 * 1024;
export const FIGURES_BYTE_LIMIT = 64 * 1024 * 1024;

/** Where a figure's bytes came from: a manuscript file of the delivery, or a task file with what run/files.jsonl says of it. */
export type FigureSource =
  | { kind: "manuscript_file" }
  | {
    kind: "task_file";
    /** The registration of the path in use (run/files.jsonl); null: the registry lists no such file in use (or could not be read). */
    origin: FileOrigin | null; requestedBy: "user" | "model" | null; fileId: string | null; registeredAt: string | null; registeredSha256: string | null;
    /** Whether the bytes copied are the bytes registered (null when nothing is registered). */
    matchesRegistration: boolean | null;
    /** program_output: the execution record of the run that wrote the file (and its id), from the registration. */
    execution: { recordPath: string; execId: string | null } | null;
    note: string | null;
  };

/**
 * One entry of an attempt's figure list (figures.json in its directory, and the attempt's figures in status.json). locator: the path as
 * the manuscript wrote it; path: the task file it named; fileName: where its copy is in the compile directory (embedded only).
 */
export interface FigureListEntry {
  referenceId: string;
  caption: string;
  locator: string;
  status: "embedded" | "not_embedded";
  reason: string;
  path: string | null;
  fileName: string | null;
  sha256: string | null;
  byteLength: number | null;
  mediaType: "image/png" | "image/jpeg" | "application/pdf" | null;
  width: number | null;
  height: number | null;
  source: FigureSource | null;
  // v4 manifest fields: no lightweight counterpart, always null (decision D16).
  evidenceArtifactId: null; selection: null; outputId: null; receiptArtifactSha256: null; reviewArtifactId: null; reviewArtifactSha256: null; reviewRole: null;
}

const V4_FIELDS = { evidenceArtifactId: null, selection: null, outputId: null, receiptArtifactSha256: null, reviewArtifactId: null, reviewArtifactSha256: null, reviewRole: null } as const;

/** A figure entry that was not embedded, and why. */
export function notEmbedded(referenceId: string, caption: string, locator: string, reason: string, path: string | null = null, source: FigureSource | null = null): FigureListEntry {
  return { referenceId, caption, locator, status: "not_embedded", reason, path, fileName: null, sha256: null, byteLength: null, mediaType: null, width: null, height: null, source, ...V4_FIELDS };
}

/** An embedded figure entry. */
export function embedded(referenceId: string, caption: string, locator: string, input: { path: string | null; fileName: string; bytes: Buffer; mediaType: FigureListEntry["mediaType"];
  width: number | null; height: number | null; source: FigureSource }): FigureListEntry {
  return { referenceId, caption, locator, status: "embedded", reason: "The bytes of the file named were copied; the application does not assess what an image shows.",
    path: input.path, fileName: input.fileName, sha256: sha256(input.bytes), byteLength: input.bytes.length, mediaType: input.mediaType, width: input.width, height: input.height,
    source: input.source, ...V4_FIELDS };
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

// ---- server/src/v4/manuscriptFigureAssets.ts:33-84 (copied; decision D16; the parity test is in render.manuscript.test.ts, FP-MS04) ----

function dimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 20000 || height > 20000 || width * height > 40_000_000)
    throw new Error("Image dimensions exceed the bounded presentation decoder envelope.");
}
function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0); }
  return (value ^ 0xffffffff) >>> 0;
}
/** Format/size checks only, never visual quality or scientific validation. */
export function manuscriptImageInfo(bytes: Buffer): { mediaType: "image/png" | "image/jpeg"; extension: "png" | "jpg"; width: number; height: number } {
  if (!Buffer.isBuffer(bytes) || bytes.length < 24 || bytes.length > FIGURE_BYTE_LIMIT) throw new Error("Image bytes are empty, truncated or exceed the presentation size bound.");
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    let offset = 8, width = 0, height = 0, data = false, ended = false;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
      if (end > bytes.length) throw new Error("PNG contains a truncated chunk.");
      const type = bytes.subarray(offset + 4, offset + 8).toString("ascii");
      if (!/^[A-Za-z]{4}$/.test(type) || crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length))
        throw new Error("PNG chunk identity/checksum is invalid.");
      if (offset === 8) {
        if (type !== "IHDR" || length !== 13) throw new Error("PNG has no exact initial IHDR.");
        width = bytes.readUInt32BE(offset + 8); height = bytes.readUInt32BE(offset + 12); dimensions(width, height);
      } else if (type === "IHDR") throw new Error("PNG contains duplicate IHDR.");
      if (type === "IDAT") data = true;
      if (type === "IEND") { if (length || end !== bytes.length) throw new Error("PNG has trailing or malformed terminal bytes."); ended = true; break; }
      offset = end;
    }
    if (!data || !ended) throw new Error("PNG does not contain complete image/terminal chunks.");
    return { mediaType: "image/png", extension: "png", width, height };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9) {
    let offset = 2, width = 0, height = 0;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) throw new Error("Malformed JPEG marker sequence.");
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda) { if (!width || !height) break; return { mediaType: "image/jpeg", extension: "jpg", width, height }; }
      if (marker === 0xd9) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) throw new Error("JPEG contains a truncated segment.");
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (length < 8 || width || height) throw new Error("JPEG frame dimensions are ambiguous.");
        height = bytes.readUInt16BE(offset + 3); width = bytes.readUInt16BE(offset + 5); dimensions(width, height);
      }
      offset += length;
    }
  }
  throw new Error("Only complete bounded PNG/JPEG image bytes are supported; no arbitrary file is loaded.");
}

// ---- end of the copy ----

/** The figures of one attempt so far, against the bound of all of them (FIGURES_BYTE_LIMIT; an image copied twice counts once). */
export class FigureBudget {
  private readonly counted = new Map<string, number>();
  /** Why the bytes cannot be added, or null (they are counted then). */
  take(bytes: Buffer): string | null {
    const key = sha256(bytes);
    if (this.counted.has(key)) return null;
    const total = [...this.counted.values()].reduce((sum, size) => sum + size, 0);
    if (total + bytes.length > FIGURES_BYTE_LIMIT) return `the figures of this manuscript would exceed ${FIGURES_BYTE_LIMIT} bytes together`;
    this.counted.set(key, bytes.length);
    return null;
  }
}

/** What run/files.jsonl says of a task file (the registration of its path in use, the latest), and whether the bytes are the ones registered. */
export function taskFileSource(registry: readonly RegisteredFile[] | null, path: string, bytes: Buffer, unreadable: string | null = null): FigureSource {
  const registration = (registry ?? []).filter(file => file.path === path && file.status === "in_use").at(-1) ?? null;
  const recordPath = registration?.execution?.recordPath ?? null;
  return {
    kind: "task_file", origin: registration?.origin ?? null, requestedBy: registration?.requestedBy ?? null, fileId: registration?.fileId ?? null,
    registeredAt: registration?.addedAt ?? null, registeredSha256: registration?.sha256 ?? null,
    matchesRegistration: registration ? registration.sha256 === sha256(bytes) : null,
    execution: recordPath ? { recordPath, execId: /(?:^|\/)executions\/([^/]+)\/record\.json$/.exec(recordPath)?.[1] ?? null } : null,
    note: unreadable ? `run/files.jsonl could not be read (${unreadable}); its origin is not known` : registration ? null : "run/files.jsonl lists no registration of this path in use",
  };
}

/**
 * Reads a task file a manuscript names (a figure, an \input file, a .bib): its normalized path and bytes, or why it cannot be read. The
 * path must be a file of this task by the tools' rule (checkToolPath: relative, no .., not under service/, not an engine file; M13a:
 * not under final/ or a manuscript PDF attempt, so the application copies neither the local part nor an attempt's files into a compile); a
 * file over `limit` bytes is not read.
 */
export async function readNamedTaskFile(store: FileRunStore, locator: string, limit: number): Promise<{ path: string; bytes: Buffer } | { missing: true } | { problem: string }> {
  const checked = checkToolPath(locator, "file");
  if (!checked.ok) return { problem: "it is not a relative path of a file of this task" };
  try {
    if (await store.pathKind(checked.path) !== "file") return { missing: true };
    const size = await store.fileSize(checked.path);
    if (size > limit) return { problem: `it has ${size} bytes, more than the ${limit} bytes one file may have here` };
    return { path: checked.path, bytes: await store.readBytes(checked.path) };
  } catch (error) { return { problem: `it could not be read (${readFailureText(error, store.root)})` }; }
}

/** An image reference ![caption](path "title") of a Markdown text, outside fenced code: its whole match, caption and path. */
export interface MarkdownImageReference { match: string; caption: string; locator: string }
export function markdownImageReferences(markdown: string): MarkdownImageReference[] {
  const references: MarkdownImageReference[] = [];
  let fenced = false;
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    for (const match of line.matchAll(/!\[([^\]]*)\]\(([^)\n]+)\)/g)) {
      const target = match[2].trim();
      const locator = /^<([^>]+)>/.exec(target)?.[1] ?? target.replace(/\s+["'][^"']*["']\s*$/, "");
      references.push({ match: match[0], caption: match[1], locator: locator.trim() });
    }
  }
  return references;
}

/**
 * The figures of a Markdown manuscript (decision D16): each image reference that names a PNG or JPEG file of this task is copied into the
 * compile directory as figure-<sha256>.png or .jpg (the only names the article embeds) and typeset as a figure with the reference's text
 * as its caption; its reference is then taken out of the text the article sets (the figure stands for it; the manuscript file is not
 * changed). A reference that cannot be embedded (not a task file, another format, over a bound) stays in the text as written and is
 * listed with the reason. The same path referred to twice is one figure.
 */
export async function markdownFigures(store: FileRunStore, markdown: string, registry: readonly RegisteredFile[] | null, registryUnreadable: string | null):
  Promise<{ text: string; figures: FigureListEntry[]; files: { path: string; bytes: Buffer }[] }> {
  const figures: FigureListEntry[] = [];
  const files: { path: string; bytes: Buffer }[] = [];
  const budget = new FigureBudget();
  const embeddedMatches = new Set<string>();
  const seen = new Map<string, FigureListEntry>();
  for (const reference of markdownImageReferences(markdown)) {
    const known = seen.get(reference.locator);
    if (known) { if (known.status === "embedded") embeddedMatches.add(reference.match); continue; }
    const referenceId = `figure-${seen.size + 1}`;
    const caption = reference.caption.trim() || reference.locator;
    const read = await readNamedTaskFile(store, reference.locator, FIGURE_BYTE_LIMIT);
    let entry: FigureListEntry;
    if ("problem" in read) entry = notEmbedded(referenceId, caption, reference.locator, `Not embedded: ${read.problem}.`);
    else if ("missing" in read) entry = notEmbedded(referenceId, caption, reference.locator, "Not embedded: no such file in this task.");
    else {
      const source = taskFileSource(registry, read.path, read.bytes, registryUnreadable);
      let info: ReturnType<typeof manuscriptImageInfo> | null = null;
      let problem: string | null = null;
      try { info = manuscriptImageInfo(read.bytes); } catch (error) { problem = `it is not a complete PNG or JPEG image (${error instanceof Error ? error.message : String(error)})`; }
      problem ??= budget.take(read.bytes);
      if (!info || problem) entry = notEmbedded(referenceId, caption, reference.locator, `Not embedded: ${problem}.`, read.path, source);
      else {
        const fileName = `figure-${sha256(read.bytes)}.${info.extension}`;
        if (!files.some(file => file.path === fileName)) files.push({ path: fileName, bytes: read.bytes });
        entry = embedded(referenceId, caption, reference.locator, { path: read.path, fileName, bytes: read.bytes, mediaType: info.mediaType, width: info.width, height: info.height, source });
        embeddedMatches.add(reference.match);
      }
    }
    seen.set(reference.locator, entry);
    figures.push(entry);
  }
  // The references of embedded figures are taken out of the text the article sets (outside fenced code, as they were found).
  let fenced = false;
  const text = markdown.replace(/\r\n?/g, "\n").split("\n").map(line => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return line; }
    if (fenced) return line;
    return line.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, match => (embeddedMatches.has(match) ? "" : match));
  }).join("\n");
  return { text, figures, files };
}
