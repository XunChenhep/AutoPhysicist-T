// Files the user adds to a task (implementation plan M5; charter 5, 8, 9.3). Every upload is kept
// byte for byte under uploads/<fileId>/<name> and registered in the append-only run/files.jsonl as
// user-provided; requests offer it at level three (listed by path, read with the file tools). Deleting
// a file only marks it no longer used: its bytes stay, and later requests no longer list it. The
// registry records observable facts (name, size, sha256, time, who added it); it never judges content.
// M7 extends the same registry to the other file origins (retrieved, extracted, model-written, program
// output; provenance.ts): each registration may say which operation produced the file, how a retrieved
// file was obtained, where extracted text sits in its original, and which earlier version it replaces.
import { createHash, randomUUID } from "node:crypto";
import { readRunRecords } from "./events.js";
import { isEngineTemporaryName } from "./toolRequests.js";
import type { FileRunStore } from "./store.js";

export const FILE_REGISTRY_PATH = "run/files.jsonl";
export const UPLOADS_DIRECTORY = "uploads";
export const FILE_ID_PATTERN = /^file-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Origin classes of task files (charter 8). M5 registers user-provided files; M7 adds the others (M11a registers program output). */
export const FILE_ORIGINS = ["user_provided", "retrieved", "extracted_from_source", "model_written", "program_output"] as const;
export type FileOrigin = typeof FILE_ORIGINS[number];

/** What is known of how a registered file came to be (M7; all optional, all written by the engine, never by the model). */
export interface RegistrationDetails {
  note?: string;
  /** The tool operation that produced the file (a model tool request entry, or a user tool request). */
  operation?: { opId: string; tool: string; callId?: string; stageId?: string };
  /**
   * How retrieved bytes were obtained: live (this operation's own request), injected_test (a test transport,
   * never a live retrieval), or reused (a saved result of an earlier retrieval, which obtainedAt, obtainedInTask
   * and obtainedByOperation name; this operation sent no request).
   */
  retrieval?: { mode: "live" | "injected_test" | "reused"; url: string; obtainedAt: string; obtainedInTask?: string; obtainedByOperation?: string; representation?: string };
  /**
   * Where extracted text sits in its original: the original file, its sha256, the representation and the location (archive member or PDF pages).
   * fileCount: how many text files the extraction produced (all registered by the same operation), so that an extraction whose registration
   * was cut short (a crash or a failed append between its lines) is never taken for a complete one (M7 review).
   */
  extraction?: { from: string; fromSha256: string; representation: "tex_source" | "pdf_text" | "plain_text"; location: string; extractor: string; status: "complete" | "partial"; fileCount: number };
  /** write_file: where the previous content of the path was kept before it was replaced. */
  previousVersion?: string;
  /** program_output (M11a): the execution record the file belongs to. */
  execution?: { recordPath: string };
}

export type FileRegistryLine =
  | ({ schemaVersion: 1; event: "registered"; fileId: string; path: string; origin: FileOrigin; requestedBy: "user" | "model"; originalName: string;
    mediaType: string; bytes: number; sha256: string; at: string } & RegistrationDetails)
  /** No longer used: marked by the user (M5), or replaced by a later registration of the same path (M7, reason "replaced"). */
  | { schemaVersion: 1; event: "unused"; fileId: string; path: string; requestedBy: "user" | "model"; at: string; reason?: "replaced"; replacedBy?: string };

export interface RegisteredFile extends RegistrationDetails {
  fileId: string;
  path: string;
  origin: FileOrigin;
  requestedBy: "user" | "model";
  originalName: string;
  mediaType: string;
  bytes: number;
  sha256: string;
  addedAt: string;
  status: "in_use" | "unused";
  unusedAt: string | null;
  /** M7: the registration that replaced this one (same path, newer content). */
  replacedBy?: string;
}

export const newFileId = () => `file-${randomUUID()}`;
const isRecord = (value: unknown): boolean => Boolean(value) && typeof value === "object" && !Array.isArray(value);
export const sha256Bytes = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * A file name as it is kept under uploads/<fileId>/: the base name only, characters Windows does not
 * allow replaced, at most 100 characters, never a reserved device name or a trailing dot or space, and
 * never the name of a temporary file of the store's atomic writes (.<name>.<uuid>.tmp), which the tools
 * neither list nor read (M7 review: such an upload would be named in requests and could not be read).
 * The name the user gave is kept verbatim in the registry.
 */
export function uploadFileName(given: string): string {
  const base = given.replaceAll("\\", "/").split("/").filter(Boolean).at(-1) ?? "";
  let name = [...base].map(character => (character.charCodeAt(0) < 32 || '<>:"|?*'.includes(character) ? "_" : character)).join("").slice(0, 100).replace(/[. ]+$/, "");
  if (!name || name === "." || name === "..") name = "unnamed-file";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) || isEngineTemporaryName(name)) name = `_${name}`.slice(0, 100).replace(/[. ]+$/, "");
  return name;
}

export function registrationLine(input: { fileId: string; path: string; originalName: string; mediaType: string; bytes: Uint8Array; at: string; note?: string }): FileRegistryLine {
  return { schemaVersion: 1, event: "registered", fileId: input.fileId, path: input.path, origin: "user_provided", requestedBy: "user", originalName: input.originalName,
    mediaType: input.mediaType, bytes: input.bytes.length, sha256: sha256Bytes(input.bytes), at: input.at, ...(input.note ? { note: input.note } : {}) };
}

/** A registration line as a registered file (in use). */
export function registeredFileOf(line: Extract<FileRegistryLine, { event: "registered" }>): RegisteredFile {
  return { fileId: line.fileId, path: line.path, origin: line.origin, requestedBy: line.requestedBy, originalName: String(line.originalName ?? ""),
    mediaType: String(line.mediaType ?? "application/octet-stream"), bytes: Number(line.bytes), sha256: String(line.sha256), addedAt: String(line.at),
    status: "in_use", unusedAt: null, ...(line.note ? { note: line.note } : {}),
    ...(isRecord(line.operation) ? { operation: line.operation } : {}), ...(isRecord(line.retrieval) ? { retrieval: line.retrieval } : {}),
    ...(isRecord(line.extraction) ? { extraction: line.extraction } : {}), ...(typeof line.previousVersion === "string" ? { previousVersion: line.previousVersion } : {}),
    ...(isRecord(line.execution) ? { execution: line.execution } : {}) };
}

/**
 * The registered files in registration order, each with its current status. A line that cannot be
 * parsed (torn by a crash) is skipped; a mark for an unknown file is ignored. A registration of a path
 * replaces the registrations of the same path still in use before it (M7): registerFiles appends the new
 * registration first and the "unused" line with reason "replaced" after it, and a crash or a failed write
 * between the two never leaves a path without its current registration. An I/O failure is a
 * StorageIoError (the caller decides; a request pauses as storage_io like for any other input).
 */
export async function readFileRegistry(store: FileRunStore): Promise<RegisteredFile[]> {
  return foldFileRegistry((await readRunRecords<FileRegistryLine>(store, FILE_REGISTRY_PATH)).records);
}

/**
 * The registered files of a registry's lines, in registration order, each with its status (readFileRegistry; a linked
 * run folds the origin's lines up to its cutoff the same way, M10a review, batch 2).
 */
export function foldFileRegistry(records: readonly FileRegistryLine[]): RegisteredFile[] {
  const files = new Map<string, RegisteredFile>();
  for (const line of records) {
    if (!line || typeof line !== "object" || line.schemaVersion !== 1 || typeof line.fileId !== "string") continue;
    if (line.event === "registered" && typeof line.path === "string" && !files.has(line.fileId)) {
      for (const earlier of files.values()) {
        if (earlier.path === line.path && earlier.status === "in_use") Object.assign(earlier, { status: "unused", unusedAt: String(line.at), replacedBy: line.fileId });
      }
      files.set(line.fileId, registeredFileOf(line));
    } else if (line.event === "unused") {
      const file = files.get(line.fileId);
      if (file && file.status === "in_use") { file.status = "unused"; file.unusedAt = String(line.at); if (typeof line.replacedBy === "string") file.replacedBy = line.replacedBy; }
    }
  }
  return [...files.values()];
}

/** Files offered with later requests: registered and not marked no longer used. */
export async function filesInUse(store: FileRunStore): Promise<RegisteredFile[]> {
  return (await readFileRegistry(store)).filter(file => file.status === "in_use");
}

