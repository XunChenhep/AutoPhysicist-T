// Read-only ZIP export of a lightweight task (implementation plan M10a item 5: the checkpoint "save"; feature list
// FP-A07, FP-G04). The archive format is taken from the v5 reference (E:\示例\autophysicistv5 server/src/v5/exports.ts:
// store-method ZIP, UTF-8 names, portable relative paths, no ZIP64, a fixed 1980-01-01 packaging time that is not research
// provenance). Exporting changes nothing in the task and sends nothing: it only reads files.
//
// Two exports: the whole task as it is on disk (lock and temporary files of the store left out), and a checkpoint at a
// saved stage boundary, which is exactly the set of files a linked run from that boundary would inherit (linkedRun.ts
// planLinkedRun), at the paths they have in the task, with a CHECKPOINT.md of the boundary, the limits found and the
// records after the boundary; restoring a checkpoint is creating a linked run from that boundary (never an in-place
// rollback).
//
// M10a review, batch 1: the archive is written entry by entry to its destination (the HTTP response), one file read at a
// time and never assembled whole in memory; the limits of the writer (65,535 files and 4 GiB without ZIP64, and 2 GiB for
// one file, which is read whole) are checked from the file sizes before any file is read, and an export over them is
// refused with the reason. A link or junction, an entry that is not a regular file and a file removed while the export
// runs are left out and named in the archive (EXPORT-NOTICE.md of the whole export, CHECKPOINT.md of a checkpoint)
// instead of failing the export; only a real I/O failure fails it.
import path from "node:path";
import { planLinkedRun, previewOf, readOutcome } from "./linkedRun.js";
import { stageIndex, type StageId } from "./stages.js";
import { FileRunStore } from "./store.js";
import { isEngineInternalPath } from "./toolRequests.js";

// Built on first use, so that loading this module runs no code (FP-E05).
let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  const table = crcTable ??= Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  let value = 0xffffffff;
  for (const byte of bytes) value = table[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
function archivePath(value: string): string {
  if (typeof value !== "string" || path.win32.isAbsolute(value) || path.posix.isAbsolute(value)) throw new TypeError("Archive paths must be relative.");
  const normalized = value.replaceAll("\\", "/");
  if (normalized.split("/").some(part => !part || part === "." || part === ".." || /[<>:"|?*]/.test(part) || [...part].some(character => character.charCodeAt(0) < 32) || /[. ]$/.test(part)
    || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new TypeError("Archive paths must be safe portable file paths without traversal.");
  return normalized;
}

/** The limits of this ZIP writer (no ZIP64), and of one file, which is read whole. */
export interface ArchiveLimits { entries: number; bytes: number; fileBytes: number }
export const ARCHIVE_LIMITS: ArchiveLimits = { entries: 0xffff, bytes: 0xffffffff, fileBytes: 0x7fffffff };
const LOCAL_HEADER = 30, CENTRAL_HEADER = 46, END_RECORD = 22;
/** The bytes an entry takes in the archive: local header, name, data, and its central directory record with the name. */
const entryFootprint = (name: string, size: number) => LOCAL_HEADER + CENTRAL_HEADER + 2 * Buffer.byteLength(name, "utf8") + size;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Store-method ZIP (v5 exports.ts, unchanged in substance), built entry by entry: each entry gives its chunks (local header,
 * name, and the file's own bytes, not copied); the central directory is kept and given by finish with the end record.
 * Relative directories and UTF-8 names are retained; names are unique (case-insensitive) and never both a file and a directory.
 */
class ZipBuilder {
  private readonly names = new Set<string>();
  private readonly directories = new Set<string>();
  private readonly central: Buffer[] = [];
  private offset = 0;
  private centralLength = 0;
  count = 0;
  constructor(private readonly limits: ArchiveLimits = ARCHIVE_LIMITS) {}

  entry(entryPath: string, data: Uint8Array): Buffer[] {
    const normalized = archivePath(entryPath), key = normalized.toLowerCase(), name = Buffer.from(normalized, "utf8");
    if (this.names.has(key)) throw new TypeError("Archive file paths must be unique, including on case-insensitive filesystems.");
    const parts = key.split("/");
    if (this.directories.has(key) || parts.slice(1).some((_, index) => this.names.has(parts.slice(0, index + 1).join("/"))))
      throw new TypeError("An archive path cannot be both a file and a directory.");
    if (!name.length || name.length > 0xffff || !(data instanceof Uint8Array) || data.byteLength > 0xffffffff) throw new TypeError("A ZIP entry exceeds the supported format limits.");
    if (this.count + 1 > Math.min(this.limits.entries, 0xffff)) throw new TypeError("This ZIP writer supports at most 65,535 files.");
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const localLength = LOCAL_HEADER + name.length + bytes.length;
    const centralLength = this.centralLength + CENTRAL_HEADER + name.length;
    if (this.offset + localLength + centralLength + END_RECORD > Math.min(this.limits.bytes, 0xffffffff))
      throw new TypeError("The archive needs ZIP64, which this writer does not silently approximate.");
    const crc = crc32(bytes), header = Buffer.alloc(LOCAL_HEADER);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x0800, 6);
    // ZIP requires a DOS timestamp. 1980-01-01 is a deterministic packaging timestamp, not research provenance.
    header.writeUInt16LE(0x0021, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(bytes.length, 18); header.writeUInt32LE(bytes.length, 22); header.writeUInt16LE(name.length, 26);
    const directory = Buffer.alloc(CENTRAL_HEADER);
    directory.writeUInt32LE(0x02014b50, 0); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x0800, 8);
    directory.writeUInt16LE(0x0021, 14); directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(bytes.length, 20); directory.writeUInt32LE(bytes.length, 24); directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(this.offset, 42);
    this.central.push(directory, name);
    this.names.add(key);
    for (let index = 1; index < parts.length; index++) this.directories.add(parts.slice(0, index).join("/"));
    this.offset += localLength; this.centralLength = centralLength; this.count++;
    return [header, name, bytes];
  }

  finish(): Buffer[] {
    const end = Buffer.alloc(END_RECORD);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(this.count, 8); end.writeUInt16LE(this.count, 10); end.writeUInt32LE(this.centralLength, 12); end.writeUInt32LE(this.offset, 16);
    return [...this.central, end];
  }
}

/** A whole store-method ZIP in memory (small archives; the task export writes entry by entry, see taskArchive). */
export function createArchive(entries: Array<{ path: string; bytes: Uint8Array }>): Buffer {
  if (!Array.isArray(entries) || entries.length > 0xffff) throw new TypeError("This ZIP writer supports at most 65,535 files.");
  const builder = new ZipBuilder();
  const chunks: Buffer[] = [];
  for (const entry of entries) chunks.push(...builder.entry(entry.path, entry.bytes));
  return Buffer.concat([...chunks, ...builder.finish()]);
}

/** A file of the task that is not in the export, and why. */
export interface LeftOut { path: string; reason: string }

const REMOVED = "removed while the export ran";

/** Why an entry of the task tree is left out, or null when the failure is a real I/O failure (which fails the export). */
function leftOutReason(error: unknown): string | null {
  const outcome = readOutcome(error);
  if (outcome === "missing") return REMOVED;
  if (outcome === "io") return null;
  const cause = (error as { cause?: unknown } | null)?.cause;
  return /Symbolic links and junctions/.test(`${errorText(error)} ${errorText(cause)}`) ? "a symbolic link or junction (not followed)" : "not a regular file";
}

/** Every regular file of the task (lock and temporary files of the store left out), in path order, with its size; links and odd entries are left out. */
async function taskFiles(store: FileRunStore, leftOut: LeftOut[], directory = ""): Promise<{ path: string; size: number }[]> {
  const found: { path: string; size: number }[] = [];
  for (const name of await store.list(directory)) {
    const child = directory ? `${directory}/${name}` : name;
    if (isEngineInternalPath(child.split("/"))) continue;
    let kind: Awaited<ReturnType<FileRunStore["pathKind"]>>;
    try { kind = await store.pathKind(child); }
    catch (error) { const reason = leftOutReason(error); if (reason === null) throw error; if (reason !== REMOVED) leftOut.push({ path: child, reason }); continue; }
    if (kind === "directory") found.push(...await taskFiles(store, leftOut, child));
    else if (kind === "file") {
      try { found.push({ path: child, size: await store.fileSize(child) }); }
      catch (error) { const reason = leftOutReason(error); if (reason === null) throw error; if (reason !== REMOVED) leftOut.push({ path: child, reason }); }
    } else if (kind === "other" || kind === "blocked") leftOut.push({ path: child, reason: "not a regular file" });
  }
  return found;
}

/** The problems of an export over the limits of this writer, from the sizes of its entries (before any file is read). */
export function archiveLimitProblems(entries: readonly { path: string; size: number }[], limits: ArchiveLimits = ARCHIVE_LIMITS): { location: string; value: string; acceptable: string }[] {
  const total = entries.reduce((sum, entry) => sum + entryFootprint(entry.path, entry.size), END_RECORD);
  const largest = entries.reduce<{ path: string; size: number } | null>((best, entry) => (!best || entry.size > best.size ? entry : best), null);
  if (entries.length <= limits.entries && total <= limits.bytes && (largest === null || largest.size <= limits.fileBytes)) return [];
  const count = (value: number) => value.toLocaleString("en-US");
  return [{ location: "export", value: `${count(entries.length)} files, ${count(total)} bytes in the archive${largest ? `; the largest file is ${largest.path} (${count(largest.size)} bytes)` : ""}`,
    acceptable: `at most ${count(limits.entries)} files and ${count(limits.bytes)} bytes in the archive, each file at most ${count(limits.fileBytes)} bytes (this ZIP writer does not write ZIP64); export the checkpoint at a stage boundary instead, or copy the task directory; nothing was read or written` }];
}

export interface TaskArchive {
  name: string;
  /** The entries planned when the export started (a file removed while it runs is left out and named in the archive). */
  files: number;
  notice: string;
  /**
   * Writes the archive to the sink entry by entry, one file read at a time. Resolves with the task files written and what
   * was left out; a real I/O failure rejects (the sink then holds part of an archive without its central directory).
   */
  write(sink: (chunk: Buffer) => Promise<void>): Promise<{ files: number; leftOut: LeftOut[] }>;
}

/** The whole archive in memory (tests and small exports). */
export async function collectArchive(archive: TaskArchive): Promise<{ bytes: Buffer; files: number; leftOut: LeftOut[] }> {
  const chunks: Buffer[] = [];
  const written = await archive.write(async chunk => { chunks.push(chunk); });
  return { bytes: Buffer.concat(chunks), ...written };
}

/**
 * Reads one task file for the export: its bytes, or null with the reason it is left out. A failure is a real I/O failure
 * (thrown) unless the file is gone, a link, or not a regular file; on Windows a file being deleted fails its read with an
 * access error, so a failed read is taken for a removal only when the file is gone afterwards.
 */
async function readForExport(store: FileRunStore, relative: string, leftOut: LeftOut[]): Promise<Buffer | null> {
  try { return await store.readBytes(relative); }
  catch (error) {
    let reason = leftOutReason(error);
    if (reason === null && await store.pathKind(relative).catch(() => null) === "missing") reason = REMOVED;
    if (reason === null) throw error;
    leftOut.push({ path: relative, reason });
    return null;
  }
}

const leftOutLines = (leftOut: readonly LeftOut[]) => leftOut.map(item => `- ${item.path}: ${item.reason}.`);

/**
 * The ZIP of a task: whole, or (boundary) the checkpoint at a saved stage boundary, the files a linked run from it would
 * inherit. Pure read; a boundary that is not a saved stage boundary, or an export over the limits of the writer, is
 * returned as problems before any file is read. The archive is written by the returned write (TaskArchive).
 */
export async function taskArchive(root: string, options: { boundary?: StageId | null; now: string; limits?: ArchiveLimits; store?: FileRunStore }): Promise<TaskArchive | { problems: { location: string; value: string; acceptable: string }[] }> {
  const store = options.store ?? new FileRunStore(root);
  const limits = options.limits ?? ARCHIVE_LIMITS;
  const taskId = path.basename(path.resolve(root));
  if (!options.boundary) {
    const listedOut: LeftOut[] = [];
    const files = await taskFiles(store, listedOut);
    const planned = files.map(file => ({ path: `${taskId}/${file.path}`, size: file.size }));
    const problems = archiveLimitProblems(listedOut.length ? [...planned, { path: `${taskId}/EXPORT-NOTICE.md`, size: 4096 + 512 * listedOut.length }] : planned, limits);
    if (problems.length) return { problems };
    return {
      name: `${taskId}.zip`, files: files.length + (listedOut.length ? 1 : 0),
      notice: "The whole task as it is on disk (lock and temporary files left out; links, entries that are not regular files and files removed while it ran are named in EXPORT-NOTICE.md). Exporting changed nothing in the task and sent nothing.",
      async write(sink) {
        const builder = new ZipBuilder(limits);
        const leftOut = [...listedOut];
        const names = new Set<string>();
        for (const file of files) {
          const bytes = await readForExport(store, file.path, leftOut);
          if (!bytes) continue;
          const entry = `${taskId}/${file.path}`;
          for (const chunk of builder.entry(entry, bytes)) await sink(chunk);
          names.add(entry.toLowerCase());
        }
        const written = builder.count;
        if (leftOut.length) {
          let notice = `${taskId}/EXPORT-NOTICE.md`;
          for (let n = 2; names.has(notice.toLowerCase()); n++) notice = `${taskId}/EXPORT-NOTICE-${n}.md`;
          const text = [`# Export notice of ${taskId}`, "", "Generated locally when the task was exported: these entries of the task are not in this archive.", "", ...leftOutLines(leftOut), ""].join("\n");
          for (const chunk of builder.entry(notice, Buffer.from(text, "utf8"))) await sink(chunk);
        }
        for (const chunk of builder.finish()) await sink(chunk);
        return { files: written, leftOut };
      },
    };
  }
  const planned = await planLinkedRun(root, { boundaryStageId: options.boundary }, { now: options.now });
  if ("problems" in planned) return planned;
  const { plan } = planned;
  const prefix = `${taskId}-after-${String(stageIndex(options.boundary) + 1).padStart(2, "0")}-${options.boundary}`;
  const reserve = 16_384 + 1_024 * (plan.limits.length + plan.afterBoundary.records.length);
  const problems = archiveLimitProblems([...plan.files.map(file => ({ path: `${prefix}/${file.originPath}`, size: file.cutTo ?? file.size })), { path: `${prefix}/CHECKPOINT.md`, size: reserve }], limits);
  if (problems.length) return { problems };
  const preview = previewOf(plan);
  return {
    name: `${prefix}.zip`, files: plan.files.length + 1,
    notice: "A checkpoint at this boundary (the files a linked run from it would inherit). Exporting changed nothing in the task and sent nothing; restore it by creating a linked run from this boundary.",
    async write(sink) {
      const builder = new ZipBuilder(limits);
      const leftOut: LeftOut[] = [];
      for (const file of plan.files) {
        const bytes = await readForExport(store, file.originPath, leftOut);
        if (!bytes) continue;
        for (const chunk of builder.entry(`${prefix}/${file.originPath}`, file.cutTo !== undefined ? bytes.subarray(0, Math.min(file.cutTo, bytes.length)) : bytes)) await sink(chunk);
      }
      const written = builder.count;
      const checkpoint = [
        `# Checkpoint of ${taskId} after stage ${plan.boundary.stageNumber} ${plan.boundary.label} (${plan.boundary.stageId})`, "",
        `Exported ${options.now}; generated locally, mechanical facts only. The files are those a linked run from this boundary would inherit, at their paths in the task; records written after the boundary are cut at it (${plan.cutoff ?? "no later stage had prepared a call"}).`,
        "Restoring this checkpoint means creating a linked run from this boundary; nothing is rolled back in place.", "",
        `Files: ${written} (${preview.bytes.toLocaleString("en-US")} bytes).`, "", "## Limits found", "",
        ...(plan.limits.length ? plan.limits.map(limit => `- ${limit.kind}${limit.path ? ` (${limit.path})` : ""}: ${limit.detail}`) : ["- None."]), "",
        ...(leftOut.length ? ["## Left out while exporting", "", ...leftOutLines(leftOut), ""] : []),
        "## Records after the boundary (listed, not included)", "",
        `- Stages delivered after the boundary: ${plan.afterBoundary.stages.join(", ") || "none"}; calls: ${plan.afterBoundary.calls}; files registered: ${plan.afterBoundary.files}.`,
        ...plan.afterBoundary.records.map(item => `- ${item}`), "",
      ].join("\n");
      for (const chunk of builder.entry(`${prefix}/CHECKPOINT.md`, Buffer.from(checkpoint, "utf8"))) await sink(chunk);
      for (const chunk of builder.finish()) await sink(chunk);
      return { files: written, leftOut };
    },
  };
}
