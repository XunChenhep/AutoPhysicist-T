// Where each task file came from (charter 8; implementation plan M7 item 5). run/files.jsonl is the one
// append-only registry of task files, for the five origin classes:
//   user_provided          an upload, a source reference typed at creation, or a file the user wrote by hand
//                          through the tools route (M5 registers uploads; see userFiles.ts);
//   retrieved              bytes obtained by search or acquire (live, an injected test transport, or a saved
//                          result reused from the shared cache, which is never registered as retrieved by
//                          the operation that reused it);
//   extracted_from_source  text extracted from a source file, with its representation (TeX source first,
//                          PDF text, plain text) and its location in the original (archive member, PDF pages);
//   model_written          a file write_file wrote at the model's request;
//   program_output         a file a program run produced (M11a registers these with their execution record).
// Every line says who asked for the operation: the model (an entry of a tool request) or the user (by hand).
// The registry records observable facts; it never judges content and is never a condition for advancing.
//
// run/reading.jsonl records which lines (or, for a binary file, which bytes) read_file supplied, keyed by the
// file's path and its sha256 at the time, so ranges of an earlier version never count for a changed file. It
// is a record of what the tool returned, not a claim that the model read or understood anything (charter 5).
//
// Appends to these records are serialized per task directory in this process: the engine's tool rounds and
// the service's upload and tools routes may register files of the same task at the same time.
//
// A tool registers files whose bytes are already on disk. When a registration or a reading record cannot be
// appended (a failed write), the tool says so in its result (RecordNotWritten; nothing pauses: the bytes are
// kept and the result is true), and the line is held in this process and tried again before the task's next
// tool operation or registration: a held registration is written only while its path still holds the bytes it
// describes. A restart forgets held lines, like any unsaved state of a stopped process.
import path from "node:path";
import { taskRuntime } from "./control.js";
import { readRunRecords } from "./events.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import {
  FILE_REGISTRY_PATH, newFileId, readFileRegistry, registeredFileOf, sha256Bytes, type FileOrigin, type FileRegistryLine, type RegisteredFile, type RegistrationDetails,
} from "./userFiles.js";

export const READING_RECORD_PATH = "run/reading.jsonl";

/** Serialized appends per task directory (this process). */
const appendQueues = new Map<string, Promise<unknown>>();
function serialized<T>(root: string, action: () => Promise<T>): Promise<T> {
  const key = path.resolve(root).toLowerCase();
  const previous = appendQueues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(action);
  const settled = next.catch(() => undefined);
  appendQueues.set(key, settled);
  void settled.then(() => { if (appendQueues.get(key) === settled) appendQueues.delete(key); });
  return next;
}

/** Appends registry lines one after another (a line is written whole; a crash leaves at most a torn last line, which readers skip). */
export function appendRegistryLines(store: FileRunStore, lines: readonly FileRegistryLine[]): Promise<void> {
  return serialized(store.root, async () => { for (const line of lines) await store.appendLine(FILE_REGISTRY_PATH, JSON.stringify(line)); });
}

/** A file to register: its task path, origin, who asked for it, and what is known of how it came to be. */
export interface Registration extends RegistrationDetails {
  path: string;
  origin: FileOrigin;
  requestedBy: "user" | "model";
  originalName?: string;
  mediaType?: string;
  bytes: Uint8Array;
}

export function registrationOf(input: Registration, at: string): Extract<FileRegistryLine, { event: "registered" }> {
  const { path: relative, origin, requestedBy, originalName, mediaType, bytes, ...details } = input;
  return { schemaVersion: 1, event: "registered", fileId: newFileId(), path: relative, origin, requestedBy, originalName: originalName ?? relative.split("/").at(-1)!,
    mediaType: mediaType ?? mediaTypeByName(relative), bytes: bytes.length, sha256: sha256Bytes(bytes), at, ...details };
}

type RegisteredLine = Extract<FileRegistryLine, { event: "registered" }>;

/**
 * Record lines a tool could not append: the registrations of files kept on disk without their entry
 * (paths), or a reading record. The lines are held and tried again (see the header).
 */
export class RecordNotWritten extends Error {
  constructor(readonly record: string, readonly paths: readonly string[], cause: unknown, readonly fileIds: readonly string[] = []) {
    super(`${record} could not be written: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "RecordNotWritten";
  }
  /** Why the line could not be written (the storage error's text). */
  get reason(): string { return (this.cause instanceof Error ? this.cause.message : String(this.cause)).replace(/\.+$/, ""); }
}

/**
 * Appends registrations: each new registration first, then an "unused" line (reason "replaced") for every
 * registration of the same path still in use before it. The reader applies the replacement from the new
 * registration alone (userFiles.ts), so a crash or a failed write between the two lines never leaves the path
 * without its current registration. A failed append throws RecordNotWritten naming the paths whose
 * registration line was not written; a registry that cannot be read throws its StorageIoError.
 */
async function appendRegistrations(store: FileRunStore, lines: readonly RegisteredLine[], at: string | null): Promise<void> {
  const current = await readFileRegistry(store);
  const written = new Set<string>();
  try {
    for (const line of lines) {
      const earlier = current.filter(file => file.path === line.path && file.status === "in_use");
      await store.appendLine(FILE_REGISTRY_PATH, JSON.stringify(line));
      written.add(line.fileId);
      current.push(registeredFileOf(line));
      for (const file of earlier) {
        file.status = "unused";
        const unused: FileRegistryLine = { schemaVersion: 1, event: "unused", fileId: file.fileId, path: file.path, requestedBy: line.requestedBy, at: at ?? line.at, reason: "replaced", replacedBy: line.fileId };
        await store.appendLine(FILE_REGISTRY_PATH, JSON.stringify(unused));
      }
    }
  } catch (error) {
    if (!(error instanceof StorageIoError)) throw error;
    const unwritten = lines.filter(line => !written.has(line.fileId));
    throw new RecordNotWritten(FILE_REGISTRY_PATH, unwritten.map(line => line.path), error, unwritten.map(line => line.fileId));
  }
}

/**
 * Writes the lines held for a task (inside the task's serialized appends): a registration only while its path
 * still holds the bytes it describes (else it is dropped: those bytes are no longer there), then the reading
 * records in order. A line that still cannot be written stays held; an I/O failure is never thrown from here.
 */
async function writeHeldLines(store: FileRunStore): Promise<void> {
  const held = taskRuntime(store.root).heldRecords;
  if (held.registrations.length) {
    const current: RegisteredLine[] = [];
    for (const line of held.registrations.splice(0) as RegisteredLine[]) {
      const bytes = await store.readBytes(line.path).catch(() => null);
      if (bytes && sha256Bytes(bytes) === line.sha256) current.push(line);
    }
    try { await appendRegistrations(store, current, null); }
    catch (error) {
      if (!(error instanceof RecordNotWritten) && !(error instanceof StorageIoError)) throw error;
      const unwritten = error instanceof RecordNotWritten ? new Set(error.fileIds) : null;
      held.registrations.unshift(...current.filter(line => !unwritten || unwritten.has(line.fileId)));
    }
  }
  while (held.readings.length) {
    try { await store.appendLine(READING_RECORD_PATH, held.readings[0]); }
    catch (error) { if (error instanceof StorageIoError) return; throw error; }
    held.readings.shift();
  }
}

/** The record lines held for a task in this process (registrations and reading records not written yet). */
export function heldRecords(store: FileRunStore): { registrations: readonly FileRegistryLine[]; readings: readonly string[] } {
  const held = taskRuntime(store.root).heldRecords;
  return { registrations: [...held.registrations], readings: [...held.readings] };
}

/** Tries again, before a tool operation, the record lines held for its task (a failure keeps them held). */
export function writeHeldRecords(store: FileRunStore): Promise<void> {
  const held = taskRuntime(store.root).heldRecords;
  if (!held.registrations.length && !held.readings.length) return Promise.resolve();
  return serialized(store.root, () => writeHeldLines(store));
}

/**
 * Registers files whose bytes are already on disk (bytes first, so a registered file always has its bytes).
 * A path registered before and still in use is marked replaced by the new registration, so the registry
 * names one current entry per path. A registration that cannot be written is held (see the header), and
 * RecordNotWritten names the paths that are on disk without their registration.
 */
export async function registerFiles(store: FileRunStore, inputs: readonly Registration[], at: string): Promise<RegisteredFile[]> {
  if (!inputs.length) return [];
  return serialized(store.root, async () => {
    await writeHeldLines(store);
    return registerLines(store, inputs, at);
  });
}

/** registerFiles inside the task's serialized appends, after the held lines. */
async function registerLines(store: FileRunStore, inputs: readonly Registration[], at: string): Promise<RegisteredFile[]> {
  if (!inputs.length) return [];
  const lines = inputs.map(input => registrationOf(input, at));
  try { await appendRegistrations(store, lines, at); }
  catch (error) {
    if (!(error instanceof RecordNotWritten) && !(error instanceof StorageIoError)) throw error;
    // Every registration line was written and only a "replaced" mark failed: the reader applies the replacement anyway.
    if (error instanceof RecordNotWritten && !error.fileIds.length) return lines.map(registeredFileOf);
    // The registry could not be read, or an append failed: the registrations not written are held.
    const unwritten = error instanceof RecordNotWritten ? new Set(error.fileIds) : null;
    const held = lines.filter(line => !unwritten || unwritten.has(line.fileId));
    taskRuntime(store.root).heldRecords.registrations.push(...held);
    throw error instanceof RecordNotWritten ? error : new RecordNotWritten(FILE_REGISTRY_PATH, held.map(line => line.path), error, held.map(line => line.fileId));
  }
  return lines.map(registeredFileOf);
}

/**
 * The files a program run created or changed, registered as its output (M11a review, chunk 6; charter 8: every file keeps
 * its origin class). A file whose bytes are those of its registration in use (the same path and sha256: a program that
 * wrote the same bytes again or only touched the file, or a registration another writer made while the run ran) keeps that
 * registration and is not registered again, so a file the model or the user wrote does not become program output because a
 * run left its bytes as they were. Every other file is registered as registerFiles does (an earlier registration of its
 * path is replaced). Decided inside the task's serialized appends, so a registration made meanwhile is seen. Returns the
 * registrations written, those kept, those the new ones replaced, and the failure of registerFiles when a line could not be
 * written (RecordNotWritten, returned rather than thrown so that the kept ones stay known). A registry that cannot be read
 * keeps nothing: every file is registered, and that failure is returned.
 */
export async function registerProgramOutput(store: FileRunStore, inputs: readonly Registration[], at: string):
  Promise<{ registered: RegisteredFile[]; kept: RegisteredFile[]; replaced: RegisteredFile[]; failure: RecordNotWritten | null }> {
  if (!inputs.length) return { registered: [], kept: [], replaced: [], failure: null };
  return serialized(store.root, async () => {
    await writeHeldLines(store);
    let current: RegisteredFile[] = [];
    try { current = await readFileRegistry(store); }
    catch (error) { if (!(error instanceof StorageIoError)) throw error; }
    const kept: RegisteredFile[] = [];
    const replaced: RegisteredFile[] = [];
    const fresh: Registration[] = [];
    for (const input of inputs) {
      const inUse = current.filter(file => file.path === input.path && file.status === "in_use");
      if (inUse.length && inUse.at(-1)!.sha256 === sha256Bytes(input.bytes)) kept.push(inUse.at(-1)!);
      else { fresh.push(input); replaced.push(...inUse); }
    }
    try { return { registered: await registerLines(store, fresh, at), kept, replaced, failure: null }; }
    catch (error) {
      if (!(error instanceof RecordNotWritten)) throw error;
      return { registered: [], kept, replaced, failure: error };
    }
  });
}

/** The current registration of a task path (in use), if any. */
export async function registrationOfPath(store: FileRunStore, relative: string): Promise<RegisteredFile | null> {
  return (await readFileRegistry(store)).filter(file => file.path === relative && file.status === "in_use").at(-1) ?? null;
}

// ---------------------------------------------------------------- reading records

export interface ReadingRecord {
  schemaVersion: 1;
  at: string;
  path: string;
  sha256: string;
  bytes: number;
  /** Lines of the file (text), or null for a file shown as hex. */
  totalLines: number | null;
  /** Lines supplied (text), from 1, inclusive; for hex, the byte ranges shown. */
  startLine?: number;
  endLine?: number;
  byteRanges?: { start: number; end: number }[];
  representation: "text" | "hex";
  opId: string;
  requestedBy: "user" | "model";
  /**
   * M11a (definition 0.6.0; M10b F2): read_file with find supplies only the lines that contain the text: find names it,
   * searchedLines the range searched, suppliedLines the lines shown (startLine and endLine are then absent).
   */
  find?: string;
  searchedLines?: { start: number; end: number };
  suppliedLines?: number[];
  /** Lines supplied only up to a mark because they are longer than the tool shows (find, and the main-text lines of acquire and extract_source). */
  cutLines?: number[];
  /**
   * M11a (M10b F3): the tool that supplied the lines when it is not read_file (acquire or extract_source: the first lines of the main
   * text, or the part of it asked for with startLine, endLine or find, recorded as read_file records it; M11a review fix batch 1).
   */
  suppliedBy?: "acquire" | "extract_source";
}

/** Appends a reading record after the held ones; one that cannot be written is held (see the header) and RecordNotWritten says so. */
export function appendReadingRecord(store: FileRunStore, record: ReadingRecord): Promise<void> {
  return serialized(store.root, async () => {
    await writeHeldLines(store);
    const held = taskRuntime(store.root).heldRecords.readings;
    const line = JSON.stringify(record);
    try {
      if (held.length) throw new StorageIoError("append", READING_RECORD_PATH, new Error("earlier reading records of this task are still waiting to be written"));
      await store.appendLine(READING_RECORD_PATH, line);
    } catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      held.push(line);
      throw new RecordNotWritten(READING_RECORD_PATH, [record.path], error);
    }
  });
}

/** The reading records of the task (a torn line is skipped). */
export async function readReadingRecords(store: FileRunStore): Promise<ReadingRecord[]> {
  return (await readRunRecords<ReadingRecord>(store, READING_RECORD_PATH)).records.filter(record => record && record.schemaVersion === 1 && typeof record.path === "string");
}

// ---------------------------------------------------------------- media types

const MEDIA_TYPES: Record<string, string> = {
  pdf: "application/pdf", gz: "application/gzip", tgz: "application/gzip", tar: "application/x-tar", tex: "application/x-tex", ltx: "application/x-tex",
  bib: "application/x-tex", bbl: "application/x-tex", sty: "application/x-tex", cls: "application/x-tex", txt: "text/plain", md: "text/markdown",
  json: "application/json", csv: "text/csv", tsv: "text/tab-separated-values", py: "text/x-python", xml: "application/xml", html: "text/html",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", eps: "application/postscript", dat: "text/plain",
};

/** A media type from a file name (display only; the registry keeps the bytes' sha256 as the identity). */
export function mediaTypeByName(relative: string): string {
  const name = relative.split("/").at(-1)!.toLowerCase();
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  return MEDIA_TYPES[extension] ?? "application/octet-stream";
}
