// Edits of the authoritative files (implementation plan M10a item 4; charter 4, 5; file-handoff.md section 27).
// Each content has one editable authoritative file: the current research note (run/current-research.md), and the
// body and the files of each delivered stage (stages/NN-<stageId>/body.md and files/...). TeX, PDF and the derived
// JSON are derived from them. A user edit keeps the authoritative path (everything names it) and saves the new
// bytes as a new version: the bytes before it and the new bytes are kept as immutable version files
// (stages/NN-<stageId>/versions/<name>.v<n>.<ext>; for the research note run/versions/research-note-*.md), and
// run/edits.jsonl (append-only) records every version with its editor (user or test-driver). Later requests say
// which files the user changed (a local record in level one, request.ts). M13a part A: the last change of a file in its
// chain (latestEditIn, latestEditOf) is what makes a user's version of the current manuscript the current one
// (researchRecords.ts currentManuscriptOf).
//
// A change made outside the application is detected only while a request is prepared (the engine's stage step,
// under its lease), and, once the Final Report is delivered (no request is prepared after it), at the start of a local
// action of the service (M13a part A, decision D6: service.ts registerLocalChanges): each authoritative file is compared
// with the last version this task registered for it, first by (size, mtime) against what this process last hashed,
// then by sha256. A change is kept as a new version file,
// registered in run/edits.jsonl (editor external) and recorded as an external_edit event (user action); nothing
// pauses or is rejected. Opening a task and every GET only report what they find (editsView): they never write.
//
// Versions are scoped by delivery: a stage file by the delivery it belongs to (<stageId>@<deliveredAt>), the
// research note by the last delivery (each delivery rewrites it), so a stage delivered again (a redo) starts a new
// chain and the research note a delivery writes is never taken for an outside change. Deliveries record the sha256
// of the body and files they wrote (delivery.json fileSha256, from M10a); for an earlier delivery the first check
// registers a baseline (the checksum found then), without claiming that anything changed.
//
// M10a review, batch 1: (1) an edit whose bytes reached the authoritative file gets a line in run/edits-applied.jsonl
// (its editId), so a later outside change that puts the bytes before the edit back (an editor's undo, a git checkout, a
// restore from a backup) is registered as an outside change, never taken for an edit whose bytes were not written
// (which would write the edit again over the user's restore). (2) The research note is not editable while a call of the
// current stage is open: that call's request was composed with the note as it was, and its delivery replaces the note
// (or carries it on), so an edit saved then would be lost, or carried on without any later request saying so.
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { taskRuntime } from "./control.js";
import { EVENTS_PATH, readRunRecords, type RunLog } from "./events.js";
import { withoutAbsolutePaths } from "./executionRecords.js";
import { LINK_INTENT_PATH } from "./linkedRunRecords.js";
import { pendingRedo, REDO_INTENT_PATH } from "./redoHistory.js";
// M13a part A: from their own module (researchRecords.ts imports this one for the current manuscript's edit facts).
import { INITIAL_RESEARCH_NOTE_VERSION, RESEARCH_NOTE_PATH, VERSIONS_DIRECTORY } from "./researchNotePaths.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageLabel, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";

export const EDITS_PATH = "run/edits.jsonl";
/** One line per user edit whose bytes reached the authoritative file (append-only; M10a review, batch 1). */
export const EDITS_APPLIED_PATH = "run/edits-applied.jsonl";
/** Who saved an edit through the application: the user (the page), or a test driver (declared by the caller). */
export const EDITORS = ["user", "test-driver"] as const;
export type Editor = typeof EDITORS[number];
/** Largest edit accepted (the upload limit of the service). */
export const EDIT_BYTE_LIMIT = 40 * 1024 * 1024;

/**
 * original: the bytes before the first change, kept when an edit is saved; edit: saved by the user or a test driver;
 * external_edit: found changed outside the application while a request was prepared; baseline: the checksum found
 * the first time for a file whose delivery recorded none (nothing is claimed about earlier changes); redo_restore:
 * the research note restored by a redo (redo.ts).
 */
export type EditKind = "original" | "edit" | "external_edit" | "baseline" | "redo_restore";

export interface EditRecord {
  schemaVersion: 1;
  editId: string;
  kind: EditKind;
  /** The authoritative file. */
  path: string;
  /** The chain the version belongs to: research-note@<last delivery> or <stageId>@<deliveredAt>. */
  scope: string;
  stageId: StageId | null;
  /** 1 for the bytes as delivered (kept or not), then one more for each change; null for a baseline. */
  version: number | null;
  /** The immutable copy of these bytes; null for a baseline and for a file found missing. */
  versionPath: string | null;
  /** null: the file was found missing. */
  sha256: string | null;
  bytes: number | null;
  editor: "engine" | Editor | "external" | null;
  at: string;
  previousSha256: string | null;
  note?: string;
}

export interface AuthoritativeFile {
  path: string;
  scope: string;
  stageId: StageId | null;
  role: "research_note" | "stage_body" | "stage_file";
  /** The sha256 the delivery recorded for a stage file (M10a deliveries), or null. */
  deliveredSha256: string | null;
  /** The research note: the file holding the note the last delivery left in effect (or the initial version). */
  baselinePath: string | null;
  /**
   * The research note: the stage after the delivered ones. A delivery of it whose application was interrupted (and
   * whose record was then set aside) may have written its note already; bytes of that stage's research-note version
   * files are the engine's own, never a change made outside the application.
   */
  pendingStage: StageId | null;
}

export interface EditProblem { location: string; value: string; acceptable: string }

/** The fields of a delivery record (commit.ts DeliveryRecord) read here; commit.ts is not imported (request.ts imports this module). */
interface DeliveryFacts { bodyPath: string; files: string[]; deliveredAt: string; researchNote: { path: string }; fileSha256?: Record<string, string> }
const deliveryRecordPath = (stageId: StageId) => `${stageDirectory(stageId)}/delivery.json`;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const short = (sha: string | null) => (sha ? sha.slice(0, 16) : "(missing)");

export async function readEdits(store: FileRunStore): Promise<EditRecord[]> {
  return (await readRunRecords<EditRecord>(store, EDITS_PATH)).records
    .filter(record => record && typeof record.path === "string" && typeof record.scope === "string" && typeof record.kind === "string");
}

/** The line written once an edit's bytes are in the authoritative file. */
export interface EditAppliedRecord { schemaVersion: 1; editId: string; path: string; at: string }

/** The editIds of the edits whose bytes reached the authoritative file (run/edits-applied.jsonl). */
export async function readAppliedEdits(store: FileRunStore): Promise<Set<string>> {
  return new Set((await readRunRecords<EditAppliedRecord>(store, EDITS_APPLIED_PATH)).records
    .filter(record => record && typeof record.editId === "string").map(record => record.editId));
}

/**
 * Records that the edit's bytes are in the authoritative file. Best effort: a failure here leaves the edit in effect,
 * and the next check that finds the file holding the edit's bytes writes the line then (checkFile).
 */
async function markApplied(store: FileRunStore, record: EditRecord, applied: Set<string>, now: string): Promise<void> {
  if (applied.has(record.editId)) return;
  try {
    await store.appendLine(EDITS_APPLIED_PATH, JSON.stringify({ schemaVersion: 1, editId: record.editId, path: record.path, at: now } satisfies EditAppliedRecord));
    applied.add(record.editId);
  } catch { /* written by the next check that finds the edit's bytes in the file */ }
}

/** Serializes a step on the task's edit queue within this process (user edits, the external-edit check, a redo). */
export function onEditQueue<T>(root: string, action: () => Promise<T>): Promise<T> {
  const runtime = taskRuntime(root);
  const next = runtime.editWrites.catch(() => undefined).then(action);
  runtime.editWrites = next;
  return next;
}

/**
 * The authoritative files of the task for the delivered stages given (in order): the research note first, then each
 * delivered stage's body and files. A delivery record that cannot be read is skipped here (the request composition
 * reports it as a storage failure on its own).
 */
export async function authoritativeFiles(store: FileRunStore, delivered: readonly StageId[]): Promise<AuthoritativeFile[]> {
  const files: AuthoritativeFile[] = [];
  let noteScope = "research-note@initial";
  let noteBaseline = INITIAL_RESEARCH_NOTE_VERSION;
  // The delivery records are examined together and parsed again only when their (size, mtime) changed (this process's cache).
  const recordPaths = delivered.map(deliveryRecordPath);
  const stats = await store.statMany(recordPaths).catch(() => new Map<string, { size: number; mtimeNs: string } | null>());
  const cache = taskRuntime(store.root).deliveryFacts;
  for (const [index, stageId] of delivered.entries()) {
    const relative = recordPaths[index];
    const stat = stats.get(relative) ?? null;
    let record: DeliveryFacts | null = null;
    const known = cache.get(relative);
    if (stat && known && known.size === stat.size && known.mtimeNs === stat.mtimeNs) record = known.facts as DeliveryFacts;
    else if (stat) {
      record = await store.readOptionalJson<DeliveryFacts>(relative).catch(() => null);
      if (record) cache.set(relative, { ...stat, facts: record }); else cache.delete(relative);
    } else cache.delete(relative);
    if (!record || typeof record.bodyPath !== "string") continue;
    const scope = `${stageId}@${record.deliveredAt}`;
    files.push({ path: record.bodyPath, scope, stageId, role: "stage_body", deliveredSha256: record.fileSha256?.[record.bodyPath] ?? null, baselinePath: null, pendingStage: null });
    for (const file of Array.isArray(record.files) ? record.files : [])
      files.push({ path: file, scope, stageId, role: "stage_file", deliveredSha256: record.fileSha256?.[file] ?? null, baselinePath: null, pendingStage: null });
    noteScope = `research-note@${scope}`;
    noteBaseline = record.researchNote.path;
  }
  return [{ path: RESEARCH_NOTE_PATH, scope: noteScope, stageId: null, role: "research_note", deliveredSha256: null, baselinePath: noteBaseline,
    pendingStage: LIGHTWEIGHT_STAGES[delivered.length]?.id ?? null }, ...files];
}

/** The research note's chain for a delivered list (after a redo: the list without the redone stage). */
export async function researchNoteScope(store: FileRunStore, delivered: readonly StageId[]): Promise<string> {
  return (await authoritativeFiles(store, delivered))[0].scope;
}

interface Digest { sha256: string; size: number; mtimeNs: string; bytes: Buffer | null }

/**
 * The files' sha256, each hashed only when its (size, mtime) differ from what this process last hashed (the
 * prefilter); null for a file that does not exist. The files are examined together (one lstat per path component).
 * A file whose size read differs from its size examined is not remembered, so it is hashed again next time.
 */
async function digestsOf(store: FileRunStore, relatives: readonly string[]): Promise<Map<string, Digest | null>> {
  const stats = await store.statMany(relatives);
  const cache = taskRuntime(store.root).fileDigests;
  const digests = new Map<string, Digest | null>();
  for (const relative of relatives) {
    const stat = stats.get(relative) ?? null;
    if (!stat) { digests.set(relative, null); continue; }
    const known = cache.get(relative);
    if (known && known.size === stat.size && known.mtimeNs === stat.mtimeNs) { digests.set(relative, { ...known, bytes: null }); continue; }
    const bytes = await store.readBytes(relative);
    const digest = { sha256: sha256(bytes), size: bytes.length, mtimeNs: stat.mtimeNs };
    if (bytes.length === stat.size) cache.set(relative, digest); else cache.delete(relative);
    digests.set(relative, { ...digest, bytes });
  }
  return digests;
}

async function digestOf(store: FileRunStore, relative: string): Promise<Digest | null> { return (await digestsOf(store, [relative])).get(relative) ?? null; }

async function rememberDigest(store: FileRunStore, relative: string, bytes: Buffer): Promise<void> {
  const stat = await store.fileStat(relative).catch(() => null);
  const cache = taskRuntime(store.root).fileDigests;
  if (stat && stat.size === bytes.length) cache.set(relative, { sha256: sha256(bytes), size: bytes.length, mtimeNs: stat.mtimeNs });
  else cache.delete(relative);
}

/** The records of a file's current chain, in order. */
const chainOf = (records: readonly EditRecord[], file: AuthoritativeFile) => records.filter(record => record.path === file.path && record.scope === file.scope);

/** The sha256 the task last registered for the file: its chain's last record, else what the delivery left; null when unknown. */
async function expectedSha(store: FileRunStore, file: AuthoritativeFile, chain: readonly EditRecord[]): Promise<{ sha256: string | null; known: boolean }> {
  if (chain.length) return { sha256: chain.at(-1)!.sha256, known: true };
  if (file.role === "research_note") {
    const baseline = file.baselinePath ? await digestOf(store, file.baselinePath).catch(() => null) : null;
    return baseline ? { sha256: baseline.sha256, known: true } : { sha256: null, known: false };
  }
  return file.deliveredSha256 ? { sha256: file.deliveredSha256, known: true } : { sha256: null, known: false };
}

/**
 * The research note holds the note of an interrupted delivery of the stage after the delivered ones (the engine wrote
 * its version file, then the note; commit.ts applyDelivery): the engine's own bytes, not a change made outside.
 */
async function ownPendingNote(store: FileRunStore, file: AuthoritativeFile, digest: Digest | null): Promise<boolean> {
  if (file.role !== "research_note" || !file.pendingStage || !digest) return false;
  const prefix = `research-note-${String(LIGHTWEIGHT_STAGES.findIndex(stage => stage.id === file.pendingStage) + 1).padStart(2, "0")}-${file.pendingStage}`;
  for (const name of await store.list(VERSIONS_DIRECTORY).catch(() => [] as string[])) {
    const numbered = name.startsWith(`${prefix}-`) && /^[0-9]+\.md$/.test(name.slice(prefix.length + 1));
    if (name !== `${prefix}.md` && !numbered) continue;
    const bytes = await store.readBytes(`${VERSIONS_DIRECTORY}/${name}`).catch(() => null);
    if (bytes && sha256(bytes) === digest.sha256) return true;
  }
  return false;
}

/**
 * A registered edit whose bytes did not reach the authoritative file (a crash between the record and the write, or a
 * failed write). An edit recorded as applied (run/edits-applied.jsonl) is never one: its bytes were written, so a file
 * holding the bytes before it again was changed outside the application after that (M10a review, batch 1).
 */
function pendingEdit(chain: readonly EditRecord[], current: string | null, applied: ReadonlySet<string>): EditRecord | null {
  const last = chain.at(-1);
  if (!last || last.kind !== "edit" || !last.versionPath || last.sha256 === current || applied.has(last.editId)) return null;
  const before = chain.at(-2);
  const previous = before ? before.sha256 : last.previousSha256;
  return previous === current ? last : null;
}

const isChange = (record: EditRecord) => record.kind === "edit" || record.kind === "external_edit" || record.kind === "redo_restore";
/** Version 1 is the file as its delivery (or the last delivery, for the research note) left it; each change is one more. */
const versionNumber = (chain: readonly EditRecord[]) => 2 + chain.filter(isChange).length;
/** The version the file's current bytes are: the last change's, or 1. */
const currentVersion = (chain: readonly EditRecord[]) => chain.filter(isChange).at(-1)?.version ?? 1;

/** A free path for an immutable version file (never overwritten; a file with the same bytes is reused). */
async function freeVersionPath(store: FileRunStore, candidate: (n: number) => string, start: number, bytes: Buffer): Promise<string> {
  for (let n = Math.max(1, start); ; n++) {
    const target = candidate(n);
    if (!await store.exists(target)) return target;
    if ((await store.readBytes(target)).equals(bytes)) return target;
  }
}

async function versionPathFor(store: FileRunStore, file: AuthoritativeFile, kind: "original" | "edit" | "external_edit", number: number, bytes: Buffer): Promise<string> {
  if (file.role === "research_note") {
    const label = kind === "edit" ? "user-edit" : kind === "external_edit" ? "external-edit" : "kept";
    return freeVersionPath(store, n => `${VERSIONS_DIRECTORY}/research-note-${label}-${String(n).padStart(3, "0")}.md`, 1, bytes);
  }
  const directory = stageDirectory(file.stageId!);
  const relative = path.posix.relative(directory, file.path);
  const extension = path.posix.extname(relative);
  const stem = relative.slice(0, relative.length - extension.length);
  return freeVersionPath(store, n => `${directory}/versions/${stem}.v${n}${extension}`, number, bytes);
}

/** A research note version file (run/versions/research-note-*.md) holding exactly these bytes, or null. */
async function noteVersionWith(store: FileRunStore, bytes: Buffer): Promise<string | null> {
  for (const name of (await store.list(VERSIONS_DIRECTORY).catch(() => [] as string[])).reverse()) {
    if (!name.startsWith("research-note-") || !name.endsWith(".md") || name.includes(".unreadable-")) continue;
    const candidate = `${VERSIONS_DIRECTORY}/${name}`;
    if ((await store.readBytes(candidate).catch(() => null))?.equals(bytes)) return candidate;
  }
  return null;
}

const newEditId = () => `edit-${randomUUID()}`;
/** Durable (M10a review, batch 3): forced to disk before the version or authoritative file written after it relies on it. */
const appendRecord = (store: FileRunStore, record: EditRecord) => store.appendLine(EDITS_PATH, JSON.stringify(record), { durable: true });

function describeFile(file: AuthoritativeFile): string {
  if (file.role === "research_note") return "the current research note";
  return `${file.role === "stage_body" ? "the body" : "a file"} of ${stageLabel(file.stageId!)}`;
}

/** Writes the external_edit event once (a repeat after a crash finds it), before the version and the record. */
async function externalEvent(store: FileRunStore, log: RunLog, file: AuthoritativeFile, detail: string): Promise<void> {
  const events = (await readRunRecords<{ kind?: string; detail?: string }>(store, EVENTS_PATH)).records;
  if (!events.some(event => event.kind === "external_edit" && event.detail === detail)) await log.event({ kind: "external_edit", class: "user_action", path: file.path, stageId: file.stageId, detail });
}

export interface CheckOutcome { external: EditRecord[]; completed: EditRecord[]; baselines: EditRecord[] }

/**
 * Checks one authoritative file against its chain and registers what it finds: a baseline for a file never
 * registered, the completion of an edit whose bytes did not reach the file, or an external edit. Every step is
 * safe to repeat after a crash (the event is written once, a version file with the same bytes is reused).
 */
async function checkFile(store: FileRunStore, log: RunLog, file: AuthoritativeFile, records: EditRecord[], applied: Set<string>, now: string, outcome: CheckOutcome,
  given?: Digest | null): Promise<void> {
  const chain = chainOf(records, file);
  const digest = given !== undefined ? given : await digestOf(store, file.path);
  const current = digest?.sha256 ?? null;
  const expected = await expectedSha(store, file, chain);
  if (!expected.known) {
    if (!digest) return; // never registered and not on disk: the composition lists it as not found
    const record: EditRecord = { schemaVersion: 1, editId: newEditId(), kind: "baseline", path: file.path, scope: file.scope, stageId: file.stageId, version: null, versionPath: null,
      sha256: current, bytes: digest.size, editor: null, at: now, previousSha256: null,
      note: "The checksum found the first time this file was checked; the delivery that wrote it recorded none, so nothing is said about earlier changes." };
    await appendRecord(store, record);
    records.push(record);
    outcome.baselines.push(record);
    return;
  }
  if (current === expected.sha256) {
    // The file holds the last edit's bytes: an interrupted mark of it (markApplied) is written now.
    const last = chain.at(-1);
    if (last?.kind === "edit" && last.sha256 === current && !applied.has(last.editId)) await markApplied(store, last, applied, now);
    return;
  }
  if (await ownPendingNote(store, file, digest)) return;
  const pending = pendingEdit(chain, current, applied);
  if (pending) {
    // The edit was registered and its bytes kept; only the write of the authoritative file did not happen.
    const bytes = await store.readBytes(pending.versionPath!);
    await store.writeText(file.path, bytes);
    await rememberDigest(store, file.path, bytes);
    await markApplied(store, pending, applied, now);
    outcome.completed.push(pending);
    await log.activityBestEffort({ kind: "user_edit", stageId: file.stageId, detail: `The edit of ${file.path} saved at ${pending.at} was registered before its bytes were written; they were written now from ${pending.versionPath}.` });
    return;
  }
  const bytes = digest?.bytes ?? (digest ? await store.readBytes(file.path) : null);
  const previous = chain.filter(record => record.sha256 === expected.sha256 && record.versionPath).at(-1)?.versionPath
    ?? (file.role === "research_note" ? file.baselinePath : null);
  const version = versionNumber(chain);
  const versionPath = bytes ? await versionPathFor(store, file, "external_edit", version, bytes) : null;
  const detail = bytes
    ? `${file.path} (${describeFile(file)}) was changed outside the application after it was registered (sha256 ${short(expected.sha256)} to ${short(current)}); `
      + `its current bytes are kept as ${versionPath} (version ${version}) and later requests say that the file was changed. `
      + (previous ? `The registered bytes before the change are kept at ${previous}.` : "The registered bytes before the change were not kept as a separate file; the raw answer of the delivery is kept in its call directory.")
    : `${file.path} (${describeFile(file)}) is missing; it was removed outside the application after it was registered (sha256 ${short(expected.sha256)}). Later requests list it as not found.`;
  await externalEvent(store, log, file, detail);
  if (bytes && versionPath && !await store.exists(versionPath)) await store.writeText(versionPath, bytes);
  const record: EditRecord = { schemaVersion: 1, editId: newEditId(), kind: "external_edit", path: file.path, scope: file.scope, stageId: file.stageId, version: bytes ? version : null, versionPath,
    sha256: current, bytes: bytes ? bytes.length : null, editor: "external", at: now, previousSha256: expected.sha256,
    ...(previous ? { note: `The registered bytes before the change are kept at ${previous}.` } : {}) };
  await appendRecord(store, record);
  records.push(record);
  outcome.external.push(record);
  await log.activityBestEffort({ kind: "external_edit", stageId: file.stageId, detail });
}

/**
 * While a request is prepared (and only then): checks every authoritative file of the delivered stages and the
 * research note, and registers every change made outside the application (see the header). Runs on the task's edit
 * queue, so a user edit being saved is never taken for an outside change.
 *
 * M13a part A (decision D6): the service's registerLocalChanges also calls it once the Final Report is delivered, at the
 * start of a local action (no request is prepared after that). delivered may then be a function read on the queue (the
 * run's position as it is when the check runs, after a redo or an edit queued before it); null from it: nothing is checked.
 */
export function registerExternalEdits(store: FileRunStore, log: RunLog, delivered: readonly StageId[] | (() => Promise<readonly StageId[] | null>), now: string): Promise<CheckOutcome> {
  return onEditQueue(store.root, async () => {
    const outcome: CheckOutcome = { external: [], completed: [], baselines: [] };
    const stages = typeof delivered === "function" ? await delivered() : delivered;
    if (stages === null) return outcome;
    const records = await readEdits(store);
    const applied = await readAppliedEdits(store);
    const files = await authoritativeFiles(store, stages);
    const digests = await digestsOf(store, files.map(file => file.path));
    for (const file of files) await checkFile(store, log, file, records, applied, now, outcome, digests.get(file.path) ?? null);
    return outcome;
  });
}

/**
 * M13a part A (implementation plan M13a item 1: "其后若有用户编辑版本则取该版本"): the last change of an authoritative file in a chain
 * (edits.jsonl records of that path and scope): an edit saved by the user or a test driver, a change found outside the application, or
 * a redo's restore; null when the file is as its delivery (or, for the research note, the last delivery) left it. A registered edit
 * whose bytes did not reach the file yet is its last change all the same: the check before the next request writes its bytes (pendingEdit).
 * Pure: the records are given.
 */
export function latestEditIn(records: readonly EditRecord[], path: string, scope: string): EditRecord | null {
  return records.filter(record => record.path === path && record.scope === scope && isChange(record)).at(-1) ?? null;
}

/**
 * The last change of an authoritative file in its current chain, read now (M13a part A; for parts B and D: whether the user changed a
 * manuscript file, the file index of the local conclusion). changed: the last change and the number of changes in the chain; none: the
 * file is as delivered; not_editable: the path names no authoritative file of the delivered stages; unknown: run/edits.jsonl, the run
 * state or the delivery record that gives the chain could not be read (why, without absolute paths of the machine). scope: the chain,
 * when the caller knows it (<stageId>@<deliveredAt>); else the chain of the file as authoritativeFiles gives it for the run's delivered
 * stages (delivered, or run/state.json). Pure read: nothing is registered (a change made outside and not registered yet is not one).
 * Part A review (decision D4): authoritativeFiles leaves out a delivered stage whose delivery record cannot be read, so a path in that
 * stage's directory (other than the record itself) may be one of its files: unknown, never not_editable.
 */
export type LatestEdit =
  | { kind: "changed"; record: EditRecord; changes: number }
  | { kind: "none" }
  | { kind: "not_editable" }
  | { kind: "unknown"; reason: string };

export async function latestEditOf(store: FileRunStore, path: string, options: { scope?: string; delivered?: readonly StageId[] } = {}): Promise<LatestEdit> {
  const named = path.replaceAll("\\", "/");
  let scope = options.scope ?? null;
  try {
    if (scope === null) {
      const delivered = options.delivered ?? (await store.readState()).position.delivered;
      const files = await authoritativeFiles(store, delivered);
      const file = files.find(item => item.path === named);
      if (file) scope = file.scope;
      else {
        const stageId = delivered.find(id => named.startsWith(`${stageDirectory(id)}/`));
        if (!stageId || named === deliveryRecordPath(stageId) || files.some(item => item.stageId === stageId)) return { kind: "not_editable" };
        // Its record was not read as one: read it again here, to say why (or, written meanwhile, to find the file in it after all).
        const relative = deliveryRecordPath(stageId);
        let record: DeliveryFacts;
        try { record = await store.readJson<DeliveryFacts>(relative); }
        catch (error) { return { kind: "unknown", reason: `${relative} could not be read (${readFailureText(error, store.root)})` }; }
        if (!record || typeof record !== "object" || typeof record.bodyPath !== "string")
          return { kind: "unknown", reason: `${relative} could not be read (it is not a delivery record)` };
        if (named !== record.bodyPath && !(Array.isArray(record.files) && record.files.includes(named))) return { kind: "not_editable" };
        scope = `${stageId}@${record.deliveredAt}`;
      }
    }
    const chain = (await readEdits(store)).filter(record => record.path === named && record.scope === scope && isChange(record));
    const last = chain.at(-1);
    return last ? { kind: "changed", record: last, changes: chain.length } : { kind: "none" };
  } catch (error) { return { kind: "unknown", reason: readFailureText(error, store.root) }; }
}

/**
 * Why a task record could not be read, without the absolute paths of the machine that an operating system's error text names (M12a part
 * A review, finding 2: no absolute path reaches a request): a file that is not there is said so, bytes that are not JSON say so, any other
 * failure gives its code. M13a part A: the edit record and the delivery records of the current manuscript.
 */
export function readFailureText(error: unknown, taskRoot: string): string {
  const cause = error instanceof StorageIoError && error.cause !== undefined ? error.cause : error;
  const code = (cause as { code?: unknown } | null)?.code;
  if (code === "ENOENT") return "the file does not exist";
  if (cause instanceof SyntaxError) return `it is not JSON (${cause.message})`;
  const text = withoutAbsolutePaths(cause instanceof Error ? cause.message : String(cause), [taskRoot], null).replace(/\.+$/, "");
  return `the read failed (${typeof code === "string" ? `${code}; ` : ""}${text})`;
}

/**
 * The edit is registered and its bytes kept (record.versionPath), but the authoritative file could not be replaced.
 * It is replaced when the next request is prepared (a registered edit whose bytes did not reach the file), or by
 * saving again.
 */
export class EditNotApplied extends Error {
  constructor(readonly record: EditRecord, cause: unknown) {
    super(`The edit of ${record.path} is registered and kept as ${record.versionPath}, but the file itself could not be replaced (${cause instanceof Error ? cause.message : String(cause)}); `
      + "it is replaced when the next request is prepared, or save it again", { cause });
    this.name = "EditNotApplied";
  }
}

export interface EditInput { path: unknown; content: unknown; editor?: unknown; baseSha256?: unknown }
/** What an edit needs of the run's position, read on the edit queue (run/state.json). */
export interface EditPosition { delivered: readonly StageId[]; stageId: StageId | null; openCall: { callId: string } | null }
export type EditOutcome =
  | { kind: "saved"; record: EditRecord; file: AuthoritativeFile; kept: EditRecord | null }
  | { kind: "unchanged"; file: AuthoritativeFile }
  | { kind: "problem"; problems: EditProblem[] };

/** Checks an edit's parameters: every problem at once. The path must name an authoritative file of this task. */
export function editInputProblems(input: EditInput, files: readonly AuthoritativeFile[]): EditProblem[] {
  const problems: EditProblem[] = [];
  const named = typeof input.path === "string" ? input.path.replaceAll("\\", "/") : null;
  if (named === null || !files.some(file => file.path === named))
    problems.push({ location: "edit: path", value: JSON.stringify(input.path) ?? "(missing)",
      acceptable: `the path of an editable file of this task: ${RESEARCH_NOTE_PATH}, or the body or a file of a delivered stage (for example ${files.find(file => file.role === "stage_body")?.path ?? "stages/NN-<stageId>/body.md"})` });
  if (typeof input.content !== "string") problems.push({ location: "edit: content", value: input.content === undefined ? "(missing)" : typeof input.content, acceptable: "the whole new text of the file" });
  else if (Buffer.byteLength(input.content, "utf8") > EDIT_BYTE_LIMIT)
    problems.push({ location: "edit: content", value: `${Buffer.byteLength(input.content, "utf8")} bytes`, acceptable: `at most ${EDIT_BYTE_LIMIT} bytes` });
  if (input.editor !== undefined && !(EDITORS as readonly unknown[]).includes(input.editor))
    problems.push({ location: "edit: editor", value: JSON.stringify(input.editor), acceptable: `one of ${EDITORS.join(", ")} (default user)` });
  if (input.baseSha256 !== undefined && input.baseSha256 !== null && (typeof input.baseSha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.baseSha256)))
    problems.push({ location: "edit: baseSha256", value: JSON.stringify(input.baseSha256), acceptable: "the sha256 (64 lowercase hex digits) of the version the edit started from, or null" });
  return problems;
}

/**
 * The research note while a call of the current stage is open (M10a review, batch 1): the call's request was composed
 * with the note as it was, and its delivery replaces the note (or carries the note it finds), so an edit saved now
 * would be replaced unseen, or carried on without any later request saying that the user changed it.
 */
function noteLockedProblem(position: EditPosition): EditProblem {
  const stage = position.stageId ? stageLabel(position.stageId) : "the current stage";
  return { location: "edit: path", value: `${JSON.stringify(RESEARCH_NOTE_PATH)} while call ${position.openCall!.callId} of ${stage} is open`,
    acceptable: `an edit of the research note when no call of the current stage is open: that call's request was composed with the research note as it was, and its delivery replaces the research note, so an edit saved now would be lost; edit it after ${stage} is delivered, or append to the user goal record, which every later request carries` };
}

/** A real I/O failure of a task read (an operating-system error other than a missing file): a storage failure, never the user's. */
const isIoFailure = (error: unknown) => error instanceof StorageIoError && typeof error.code === "string";

/**
 * M10b preparation (M10a gate K8; review batch 1, idx 5, 6 and 16): the intents that hold every user edit back. Each pending
 * intent is a problem of the registered check operation-input-invalid: nothing is written.
 *
 * A pending redo (run/redo-intent.json) leaves the redone stage listed as delivered while its delivery may already be in
 * history/ and the research note already restored: an edit then would be checked against the chain of the delivery being
 * redone (registering the redo's restore as an edit made outside the application) and saved into it, and once the redo
 * completed, taken for an outside edit again. The next operation that takes the task (Continue, Resume, an answer import,
 * an exit, applying a saved delivery) or a restart completes or rolls the redo back; Pause, the stop boundary and Auto do
 * not. Only the restart does so without sending a request: Continue and Resume go on at once and, after a completed redo,
 * send the redone stage's request with the research note as restored. The refusal therefore points to the restart.
 *
 * A link intent (run/link-intent.json) that is read and not completed marks a task whose creation as a linked run did not
 * finish. createLinkedRun writes the intent only in its staging directory and renames that directory to the task only
 * after the intent is completed, and the startup recovery completes only completed intents, so no task directory holds a
 * pending one: the check guards later writers, and no operation of the application would ever complete such an intent.
 *
 * Reads: any failure to read the redo intent, and a real I/O failure reading the link intent, is thrown as the storage
 * failure it is (the route answers 500 storage_io; the task's next operation pauses as storage_io on the same redo record),
 * not recorded as a rejection of the user's operation. A link intent that is read but cannot be used (not JSON, not a
 * record with a status, or refused by the store) cannot be pending (above): the edit is not held back, and an activity
 * entry names the damaged file.
 */
async function pendingIntentProblems(store: FileRunStore, log: RunLog): Promise<EditProblem[]> {
  const problems: EditProblem[] = [];
  const redo = await pendingRedo(store);
  if (redo) {
    const label = stageLabel(redo.stageId);
    problems.push({ location: "edit", value: `the redo of ${label} (${redo.stageId}, ${redo.redoId}) is pending in ${REDO_INTENT_PATH}`,
      acceptable: `an edit once the redo is completed or rolled back. To edit before ${label} runs again, restart the application first: its recovery completes or rolls back the redo and sends nothing; then edit. `
        + `Continue (or Resume) also completes or rolls back the redo, but then goes on at once: after a completed redo it sends the request of ${label} again (unless the run is set to stop after the stage before it), composed with the research note as restored, so an edit made after that reaches only later stages. `
        + "Until then the stage is still listed as delivered while its delivery may already be kept in history/ and the research note restored, so an edit saved now would be recorded against the delivery being redone" });
  }
  const unusableLink = (what: string) => log.activityBestEffort({ kind: "limitation", stageId: null,
    detail: `${LINK_INTENT_PATH} ${what}. A linked run's task directory appears only once its creation is completed, so this intent cannot be pending, and it does not hold user edits back. Restore the file if a complete record of the creation is needed.` });
  let link: unknown;
  try { link = await store.readOptionalJson<unknown>(LINK_INTENT_PATH); }
  catch (error) {
    if (isIoFailure(error)) throw error;
    await unusableLink(`cannot be used (${error instanceof Error ? error.message : String(error)})`);
    return problems;
  }
  const status = link && typeof link === "object" && !Array.isArray(link) ? (link as { status?: unknown }).status : undefined;
  if (link !== null && typeof status !== "string") {
    await unusableLink("is not a record with a status");
    return problems;
  }
  if (typeof status === "string" && status !== "completed")
    problems.push({ location: "edit", value: `the link intent ${LINK_INTENT_PATH} is ${JSON.stringify(status)} (not completed): this task's creation as a linked run did not finish`,
      acceptable: `an edit of a task whose creation as a linked run finished. A linked run is created in a staging directory whose intent is completed before it becomes the task directory, so this intent was changed outside the application, and no operation of the application completes it (neither Continue nor a restart): create the linked run again from its origin task, or restore ${LINK_INTENT_PATH} as it was when the creation completed` });
  return problems;
}

/**
 * Saves a user edit of an authoritative file as a new version (charter 4): the bytes it replaces are kept (an
 * original version file, unless a version file already holds them), the new bytes are kept as a version file, the
 * record (editor) is appended, the authoritative file is replaced, and the edit is recorded as applied. A change made
 * outside the application since the last registration is registered first, so the chain stays complete. baseSha256,
 * when given, must be the file's current sha256 (the edit started from what is there now). The research note is
 * refused while a call of the current stage is open (noteLockedProblem), and every edit while a redo or link intent of the
 * task is pending (pendingIntentProblems; M10a gate K8); a redo intent that cannot be read is a storage failure (thrown).
 * Runs on the task's edit queue.
 */
export function saveUserEdit(store: FileRunStore, log: RunLog, position: () => Promise<EditPosition>, input: EditInput, now: string): Promise<EditOutcome> {
  return onEditQueue(store.root, async () => {
    // The position is read on the queue: a stage delivered just before the edit can be edited, and a call opened after
    // this read composes its request after this edit (the request's external-edit check waits on this queue).
    const current = await position();
    const files = await authoritativeFiles(store, current.delivered);
    const problems = [...await pendingIntentProblems(store, log), ...editInputProblems(input, files)];
    if (problems.length) return { kind: "problem", problems };
    const file = files.find(item => item.path === (input.path as string).replaceAll("\\", "/"))!;
    if (file.role === "research_note" && current.openCall) return { kind: "problem", problems: [noteLockedProblem(current)] };
    const editor = (input.editor ?? "user") as Editor;
    const records = await readEdits(store);
    const applied = await readAppliedEdits(store);
    const outcome: CheckOutcome = { external: [], completed: [], baselines: [] };
    await checkFile(store, log, file, records, applied, now, outcome);
    const currentBytes = await store.readBytes(file.path).catch((error: unknown) => {
      if (error instanceof StorageIoError && error.code === "ENOENT") return null;
      throw error;
    });
    if (currentBytes === null) return { kind: "problem", problems: [{ location: "edit: path", value: JSON.stringify(file.path), acceptable: "a file that exists (this one is missing; it cannot be edited)" }] };
    const currentSha = sha256(currentBytes);
    if (typeof input.baseSha256 === "string" && input.baseSha256 !== currentSha)
      return { kind: "problem", problems: [{ location: "edit: baseSha256", value: `${short(input.baseSha256)}…, but the file is now ${short(currentSha)}…`,
        acceptable: "the sha256 of the file as it is now: it changed after the edit was started; open it again and repeat the edit" }] };
    const next = Buffer.from(input.content as string, "utf8");
    if (next.equals(currentBytes)) return { kind: "unchanged", file };
    let chain = chainOf(records, file);
    let kept: EditRecord | null = null;
    if (!chain.some(record => record.sha256 === currentSha && record.versionPath)) {
      // The bytes this edit replaces are kept first (for the research note, a version file with them is reused).
      const existing = file.role === "research_note" ? await noteVersionWith(store, currentBytes) : null;
      const versionPath = existing ?? await versionPathFor(store, file, "original", 1, currentBytes);
      if (!await store.exists(versionPath)) await store.writeText(versionPath, currentBytes);
      kept = { schemaVersion: 1, editId: newEditId(), kind: "original", path: file.path, scope: file.scope, stageId: file.stageId,
        version: currentVersion(chain), versionPath, sha256: currentSha, bytes: currentBytes.length,
        editor: chain.filter(isChange).at(-1)?.editor ?? "engine", at: now, previousSha256: null, note: "The bytes this edit replaced, kept before it was saved." };
      await appendRecord(store, kept);
      records.push(kept);
      chain = chainOf(records, file);
    }
    const version = versionNumber(chain);
    const versionPath = await versionPathFor(store, file, "edit", version, next);
    if (!await store.exists(versionPath)) await store.writeText(versionPath, next);
    const record: EditRecord = { schemaVersion: 1, editId: newEditId(), kind: "edit", path: file.path, scope: file.scope, stageId: file.stageId, version, versionPath,
      sha256: sha256(next), bytes: next.length, editor, at: now, previousSha256: currentSha };
    await appendRecord(store, record);
    try { await store.writeText(file.path, next); }
    catch (error) { throw new EditNotApplied(record, error); }
    await markApplied(store, record, applied, now);
    await rememberDigest(store, file.path, next);
    await log.activityBestEffort({ kind: "user_edit", stageId: file.stageId,
      detail: `${file.path} (${describeFile(file)}) was saved as version ${version} by the ${editor === "user" ? "user" : "test driver"}; it is kept as ${versionPath}, and the bytes it replaced as ${kept?.versionPath ?? chain.find(item => item.sha256 === currentSha && item.versionPath)?.versionPath}.` });
    return { kind: "saved", record, file, kept };
  });
}

/**
 * The local record that later requests carry in level one (request.ts): each authoritative file whose current
 * version was saved by the user or a test driver, or registered as changed outside the application, with its
 * version, the time and where the version before it is kept. Facts only; null when there is none.
 */
export async function userChangedFilesText(store: FileRunStore, delivered: readonly StageId[]): Promise<string | null> {
  const records = await readEdits(store);
  if (!records.length) return null;
  const lines: string[] = [];
  for (const file of await authoritativeFiles(store, delivered)) {
    const chain = chainOf(records, file);
    const last = chain.at(-1);
    if (!last || (last.kind !== "edit" && last.kind !== "external_edit")) continue;
    const before = chain.slice(0, -1).filter(record => record.sha256 === last.previousSha256 && record.versionPath).at(-1)?.versionPath
      ?? (file.role === "research_note" && last.kind === "external_edit" ? file.baselinePath : null);
    const who = last.kind === "edit" ? `saved by the ${last.editor === "test-driver" ? "test driver" : "user"} at ${last.at}` : `changed outside the application, registered at ${last.at}`;
    const changes = chain.filter(record => record.kind === "edit" || record.kind === "external_edit").length;
    lines.push(`- ${file.path} (${describeFile(file)}): ${last.sha256 === null ? `missing, ${who}` : `version ${last.version ?? "?"}, ${who}`}`
      + `${last.versionPath ? `, kept as ${last.versionPath}` : ""}${before ? `; the version before it is kept at ${before}` : ""}${changes > 1 ? `; ${changes} changes by the user or outside the application so far` : ""}.`);
  }
  if (!lines.length) return null;
  return ["## Files changed by the user (local record)", "",
    "The application recorded that the current version of these files was saved by the user or changed outside the application after it was registered. Earlier versions are kept at the paths given.", "",
    ...lines].join("\n");
}

export interface EditFileView {
  path: string;
  stageId: StageId | null;
  role: AuthoritativeFile["role"];
  /** The versions of the current chain (original, edits, external edits, a redo's restore), in order. */
  versions: { version: number | null; kind: EditKind; editor: EditRecord["editor"]; at: string; versionPath: string | null; sha256: string | null }[];
  /** The current version was saved by the user or a test driver, or registered as changed outside the application. */
  changedByUser: boolean;
  /** Found changed outside the application and not registered yet (it is registered when the next request is prepared). */
  unregisteredChange: boolean;
  /** sha256 of the file now (for baseSha256), or null when missing. */
  sha256: string | null;
}

/**
 * Pure read for the view (opening a task, every GET): the edit chains and what a check finds now. Nothing is
 * written; a change found here is only reported, and registered when the next request is prepared.
 */
export async function editsView(store: FileRunStore, delivered: readonly StageId[]): Promise<EditFileView[]> {
  const records = await readEdits(store).catch(() => [] as EditRecord[]);
  const applied = await readAppliedEdits(store).catch(() => new Set<string>());
  const views: EditFileView[] = [];
  const files = await authoritativeFiles(store, delivered);
  const digests = await digestsOf(store, files.map(file => file.path)).catch(() => new Map<string, Digest | null>());
  for (const file of files) {
    const chain = chainOf(records, file);
    const digest = digests.get(file.path) ?? null;
    const current = digest?.sha256 ?? null;
    const expected = await expectedSha(store, file, chain).catch(() => ({ sha256: null, known: false }));
    const last = chain.at(-1);
    views.push({
      path: file.path, stageId: file.stageId, role: file.role,
      versions: chain.filter(record => record.kind !== "baseline").map(record => ({ version: record.version, kind: record.kind, editor: record.editor, at: record.at, versionPath: record.versionPath, sha256: record.sha256 })),
      changedByUser: Boolean(last && (last.kind === "edit" || last.kind === "external_edit")),
      unregisteredChange: expected.known && current !== expected.sha256 && !pendingEdit(chain, current, applied) && !await ownPendingNote(store, file, digest).catch(() => false),
      sha256: current,
    });
  }
  return views;
}
