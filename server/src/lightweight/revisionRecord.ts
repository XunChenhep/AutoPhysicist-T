// The revision record (charter 6; implementation plan M3 item 9): run/revision-record.md is only ever
// appended to, and run/revision-record-index.jsonl registers each appended range (path, stage, time,
// byte range, sha256 of the file prefix up to the end of the range). The engine does not parse the
// entries and keeps no open or closed state; the record goes with later requests.
// Before each append, and before each request is composed, every registered file is checked against
// what was registered. A file changed outside the engine (edited, shortened, deleted) is kept as an
// external-edit version and registered, and when it is the file appended to, the record continues in
// a new file. Bytes added at the end outside the engine are registered as an external append and go
// with the very next request. Both are user actions; nothing is paused or rejected. Bytes appended by
// the engine but not indexed (a crash between the two writes) are registered as they are and never
// truncated.
import { createHash } from "node:crypto";
import { EVENTS_PATH, readRunRecords, type RunLog } from "./events.js";
import type { StageId } from "./stages.js";
import type { FileRunStore } from "./store.js";

export const REVISION_RECORD_PATH = "run/revision-record.md";
export const REVISION_INDEX_PATH = "run/revision-record-index.jsonl";

export interface RevisionIndexEntry {
  /** Unique key: entry:<delivery key>, tail:<path>:<start>, append:<path>:<start>, external:<n>, file:<path>. */
  key: string;
  /**
   * entry: a delivery's entry; unindexed_tail: bytes the engine appended before a crash and had not
   * indexed; external_append: bytes added at the end outside the engine; external_edit: a file changed
   * outside the engine, kept as a copy (path) of the changed file (originalPath); file_started: a new
   * file of the record.
   */
  kind: "entry" | "unindexed_tail" | "external_append" | "external_edit" | "file_started";
  path: string;
  stageId: StageId | null;
  at: string;
  start: number;
  end: number;
  /** sha256 of the bytes [0, end) of path right after this entry was registered. */
  prefixSha256: string;
  /** external_edit: the record file that was changed outside the engine (path is its kept copy). */
  originalPath?: string;
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export async function readRevisionIndex(store: FileRunStore): Promise<RevisionIndexEntry[]> {
  return (await readRunRecords<RevisionIndexEntry>(store, REVISION_INDEX_PATH)).records
    .filter(entry => entry && typeof entry.key === "string" && typeof entry.path === "string" && Number.isSafeInteger(entry.end));
}

/** The file appended to now: the one started last, or run/revision-record.md. */
function activeFile(entries: readonly RevisionIndexEntry[]): string {
  for (let index = entries.length - 1; index >= 0; index--) if (entries[index].kind === "file_started") return entries[index].path;
  return REVISION_RECORD_PATH;
}

/** The last registered end and prefix hash of a file appended to (0 and the hash of nothing when none). */
function knownPrefix(entries: readonly RevisionIndexEntry[], file: string): { end: number; sha: string } {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.path === file && entry.kind !== "external_edit") return { end: entry.end, sha: entry.prefixSha256 };
  }
  return { end: 0, sha: sha256(Buffer.alloc(0)) };
}

/** The latest index entry that registers the file or a kept copy of it. */
function latestConcerning(entries: readonly RevisionIndexEntry[], file: string): RevisionIndexEntry | undefined {
  for (let index = entries.length - 1; index >= 0; index--) if (entries[index].path === file || entries[index].originalPath === file) return entries[index];
  return undefined;
}

/** The last registration of any file that goes with requests (a kept copy is registered by its external_edit entry). */
function registered(entries: readonly RevisionIndexEntry[], file: string): { end: number; sha: string } | null {
  for (let index = entries.length - 1; index >= 0; index--) if (entries[index].path === file) return { end: entries[index].end, sha: entries[index].prefixSha256 };
  return null;
}

type Register = (entry: RevisionIndexEntry) => Promise<void>;
type ExternalEdit = { changedPath: string; keptAs: string | null; continuedIn: string | null };
export interface ExternalChanges { edits: ExternalEdit[]; appends: { path: string; start: number; end: number }[] }

/** Writes an external_edit event once: a repeat after a crash finds it, so the event is never lost and never doubled. */
async function externalEvent(store: FileRunStore, log: RunLog, file: string, stageId: StageId | null, detail: string): Promise<void> {
  const events = (await readRunRecords<{ kind?: string; detail?: string }>(store, EVENTS_PATH)).records;
  if (!events.some(event => event.kind === "external_edit" && event.detail === detail)) await log.event({ kind: "external_edit", class: "user_action", path: file, stageId, detail });
}

/** Registers bytes added at the end of a record file outside the engine, so the next request carries them. */
async function registerExternalAppend(store: FileRunStore, log: RunLog, register: Register, file: string, bytes: Buffer, end: number, stageId: StageId | null, now: string): Promise<void> {
  await externalEvent(store, log, file, stageId, `${file} has ${bytes.length - end} bytes added at its end outside the engine (after its registered byte ${end}); they are registered and go with the next request.`);
  await register({ key: `append:${file}:${end}`, kind: "external_append", path: file, stageId, at: now, start: end, end: bytes.length, prefixSha256: sha256(bytes) });
}

/**
 * Checks the bytes this engine registered for the active file. If they were changed outside the
 * engine (edited, shortened, deleted), the current bytes are kept as an external-edit version and
 * registered, the event is recorded as a user action, and a new file is started; nothing is paused
 * or rejected. Every step is safe to repeat after a crash (a pending external edit is completed).
 * Bytes beyond the registered end are returned to the caller (an external append or a crash tail).
 */
async function checkKnownPrefix(store: FileRunStore, log: RunLog, entries: RevisionIndexEntry[], register: Register, stageId: StageId | null, now: string):
  Promise<{ file: string; bytes: Buffer; end: number; externalEdit: ExternalEdit | null }> {
  let file = activeFile(entries);
  const { end, sha } = knownPrefix(entries, file);
  const bytes = await store.exists(file) ? await store.readBytes(file) : Buffer.alloc(0);
  // An external edit of this file registered before a crash, with its continuation not started yet.
  const last = latestConcerning(entries, file);
  const pending = last?.kind === "external_edit" && last.originalPath === file;
  if (!pending && bytes.length >= end && sha256(bytes.subarray(0, end)) === sha) return { file, bytes, end, externalEdit: null };
  const externalCount = entries.filter(entry => entry.kind === "external_edit").length + (pending ? 0 : 1);
  const keptAs = pending ? (last.path === file ? null : last.path)
    : bytes.length || await store.exists(file) ? `run/revision-record-external-edit-${externalCount}.md` : null;
  const continued = `run/revision-record-${new Set(entries.filter(entry => entry.kind === "file_started").map(entry => entry.path)).size + 2}.md`;
  // The event comes first and is written once (a repeat after a crash finds it), so it is never lost.
  await externalEvent(store, log, file, stageId, `${file} was changed outside the engine; ${keptAs ? `its current bytes are kept as ${keptAs}` : "it is missing"}, and the revision record continues in ${continued}.`);
  if (!pending) {
    if (keptAs) await store.writeText(keptAs, bytes);
    await register({ key: `external:${externalCount}`, kind: "external_edit", path: keptAs ?? file, originalPath: file, stageId, at: now, start: 0, end: bytes.length, prefixSha256: sha256(bytes) });
  }
  const header = Buffer.from(`This revision record continues ${file}, which was changed outside the engine after its last registered byte ${end}. `
    + `${keptAs ? `The changed file is kept as ${keptAs}` : "The changed file could not be found"} and registered in ${REVISION_INDEX_PATH}.\n\n`, "utf8");
  await store.writeText(continued, header);
  await register({ key: `file:${continued}`, kind: "file_started", path: continued, stageId, at: now, start: 0, end: header.length, prefixSha256: sha256(header) });
  const externalEdit = { changedPath: file, keptAs, continuedIn: continued };
  file = continued;
  return { file, bytes: header, end: header.length, externalEdit };
}

const unchanged = (bytes: Buffer | null, expected: { end: number; sha: string }) => bytes !== null && bytes.length === expected.end && sha256(bytes) === expected.sha;

/**
 * The files of the record that are no longer appended to still go with every request, so they are
 * checked as well. A record file (source) goes with requests as itself until it is changed outside
 * the engine, then as the kept copy of its changed bytes. For a source that goes as itself, bytes
 * added at its end are registered as an external append; any other change is kept as a new copy that
 * takes its place. For a source that goes as a kept copy, a further change of the source (or of the
 * copy itself) is kept as a new copy, so later requests carry what the user left. Deleting the source
 * removes it from later requests. Every step is recorded as a user action; nothing pauses.
 */
async function checkInactiveFiles(store: FileRunStore, log: RunLog, entries: RevisionIndexEntry[], register: Register, stageId: StageId | null, now: string, changes: ExternalChanges): Promise<void> {
  const active = activeFile(entries);
  const readIfPresent = async (file: string) => (await store.exists(file) ? store.readBytes(file) : null);
  for (const item of revisionMaterial(entries)) {
    const source = item.source ?? item.path;
    if (source === active) continue;
    const expected = registered(entries, item.path);
    if (!expected) continue;
    const sourceBytes = await readIfPresent(source);
    let changedBytes: Buffer | null;
    let changedFile = source;
    if (item.path === source) {
      if (sourceBytes && sourceBytes.length >= expected.end && sha256(sourceBytes.subarray(0, expected.end)) === expected.sha) {
        if (sourceBytes.length > expected.end) {
          await registerExternalAppend(store, log, register, source, sourceBytes, expected.end, stageId, now);
          changes.appends.push({ path: source, start: expected.end, end: sourceBytes.length });
        }
        continue;
      }
      changedBytes = sourceBytes;
    } else if (!unchanged(sourceBytes, expected)) changedBytes = sourceBytes;
    else {
      const copyBytes = await readIfPresent(item.path);
      if (unchanged(copyBytes, expected)) continue;
      changedFile = item.path;
      changedBytes = copyBytes ?? sourceBytes;
    }
    const count = entries.filter(entry => entry.kind === "external_edit").length + 1;
    const keptAs = changedBytes ? `run/revision-record-external-edit-${count}.md` : null;
    await externalEvent(store, log, changedFile, stageId, `${changedFile} (revision record ${source}) was changed outside the engine after it was registered; `
      + `${keptAs ? `its current bytes are kept as ${keptAs} and go with later requests in its place` : `${source} is missing and no longer goes with requests`}.`);
    if (keptAs) await store.writeText(keptAs, changedBytes!);
    await register({ key: `external:${count}`, kind: "external_edit", path: keptAs ?? source, originalPath: source, stageId, at: now, start: 0, end: changedBytes?.length ?? 0,
      prefixSha256: sha256(changedBytes ?? Buffer.alloc(0)) });
    changes.edits.push({ changedPath: changedFile, keptAs, continuedIn: null });
  }
}

/**
 * Before a request is composed: registers every change made outside the engine to the files of the
 * record (see checkKnownPrefix and checkInactiveFiles), including bytes added at the end of the file
 * appended to, so the request carries the record as the user left it and nothing pauses. When this
 * runs, the engine has no pending append of its own (a delivery is applied before the next request
 * is prepared), so bytes beyond the registered end were added outside the engine.
 */
export async function reconcileRevisionRecord(store: FileRunStore, log: RunLog, stageId: StageId | null, now: string): Promise<ExternalChanges> {
  const changes: ExternalChanges = { edits: [], appends: [] };
  const entries = await readRevisionIndex(store);
  if (!entries.length) return changes;
  const register: Register = async entry => { await store.appendLine(REVISION_INDEX_PATH, JSON.stringify(entry)); entries.push(entry); };
  const checked = await checkKnownPrefix(store, log, entries, register, stageId, now);
  if (checked.externalEdit) changes.edits.push(checked.externalEdit);
  if (checked.bytes.length > checked.end) {
    await registerExternalAppend(store, log, register, checked.file, checked.bytes, checked.end, stageId, now);
    changes.appends.push({ path: checked.file, start: checked.end, end: checked.bytes.length });
  }
  await checkInactiveFiles(store, log, entries, register, stageId, now, changes);
  return changes;
}

export interface AppendOutcome {
  appended: boolean;
  externalEdit: ExternalEdit | null;
  unindexedTail: { path: string; start: number; end: number } | null;
  externalAppend: { path: string; start: number; end: number } | null;
}

/**
 * Appends one entry under a unique key. Repeating the call with the same key changes nothing, also
 * after a crash between the append and the index line (the appended bytes are then registered).
 */
export async function appendRevisionEntry(store: FileRunStore, log: RunLog, input: { key: string; stageId: StageId | null; text: string; now: string }): Promise<AppendOutcome> {
  const outcome: AppendOutcome = { appended: false, externalEdit: null, unindexedTail: null, externalAppend: null };
  const key = `entry:${input.key}`;
  const entries = await readRevisionIndex(store);
  if (entries.some(entry => entry.key === key)) return outcome;
  const text = Buffer.from(input.text, "utf8");
  const register = async (entry: RevisionIndexEntry) => { await store.appendLine(REVISION_INDEX_PATH, JSON.stringify(entry)); entries.push(entry); };
  const checked = await checkKnownPrefix(store, log, entries, register, input.stageId, input.now);
  outcome.externalEdit = checked.externalEdit;
  const { file, bytes } = checked;
  let { end } = checked;
  if (bytes.length > end) {
    const tail = bytes.subarray(end);
    if (tail.equals(text)) {
      // Appended before a crash and not indexed yet: register it, never append it twice.
      await register({ key, kind: "entry", path: file, stageId: input.stageId, at: input.now, start: end, end: bytes.length, prefixSha256: sha256(bytes) });
      outcome.appended = true;
      return outcome;
    }
    if (text.subarray(0, tail.length).equals(tail)) {
      // Part of this entry, appended before a crash: registered as it is, never truncated.
      await register({ key: `tail:${file}:${end}`, kind: "unindexed_tail", path: file, stageId: input.stageId, at: input.now, start: end, end: bytes.length, prefixSha256: sha256(bytes) });
      outcome.unindexedTail = { path: file, start: end, end: bytes.length };
    } else {
      // Bytes added outside the engine since the request was composed.
      await registerExternalAppend(store, log, register, file, bytes, end, input.stageId, input.now);
      outcome.externalAppend = { path: file, start: end, end: bytes.length };
    }
    end = bytes.length;
  }

  await store.appendText(file, input.text);
  const after = Buffer.concat([bytes, text]);
  await register({ key, kind: "entry", path: file, stageId: input.stageId, at: input.now, start: end, end: after.length, prefixSha256: sha256(after) });
  outcome.appended = true;
  return outcome;
}

/** A range of the record for a request: path and bytes [start, end); source is the record file it stands for (itself, or the file a kept copy was taken from). */
export interface RevisionMaterial { path: string; start: number; end: number; source?: string }

/**
 * The byte ranges that make up the revision record for a request, in order: every registered file
 * up to its last registered byte; a file changed outside the engine is represented by its latest
 * kept copy.
 */
export function revisionMaterial(entries: readonly RevisionIndexEntry[]): RevisionMaterial[] {
  const files: (RevisionMaterial & { source: string })[] = [];
  for (const entry of entries) {
    if (entry.kind === "external_edit") {
      const source = entry.originalPath ?? entry.path;
      const position = files.findIndex(item => item.source === source);
      const kept = { path: entry.path, start: 0, end: entry.end, source };
      if (position >= 0) files[position] = kept; else files.push(kept);
      continue;
    }
    const existing = files.find(item => item.path === entry.path);
    if (existing) existing.end = Math.max(existing.end, entry.end);
    else files.push({ path: entry.path, start: 0, end: entry.end, source: entry.path });
  }
  return files.filter(item => item.end > item.start).map(item => (item.source === item.path ? { path: item.path, start: item.start, end: item.end } : item));
}
