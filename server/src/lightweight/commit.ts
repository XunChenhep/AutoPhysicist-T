// Stage commit point. Order: delivery files -> delivery.json -> research note (current and version)
// -> revision record and its index -> anchor -> registry.json -> stage position. A delivery.json
// exists only after every file it lists is on disk; the position moves only after delivery.json and
// the run records derived from it are written. When the position has not moved yet, the saved
// delivery is applied again without calling the model; every step of the application is safe to
// repeat. PDF rendering is not on this path (pdf = pending: the status at delivery, never rewritten; pdf.statusPath
// names presentations/NN-<stageId>/status.json, which the PDF queue keeps current, M9 F12).
import path from "node:path";
import { callPaths } from "./calls.js";
import { rewriteContent } from "./checkRegistry.js";
import type { RunLog } from "./events.js";
import { planFileNames } from "./fileBlocks.js";
import {
  ANCHOR_PATH, buildRegistry, INITIAL_RESEARCH_NOTE_VERSION, isManuscriptStage, readUserGoalMeta, registeredManuscript, REGISTRY_PATH, RESEARCH_NOTE_PATH, researchNoteVersionPath, requireManuscriptDeliveryFacts, sha256Text,
  writeAnchorIfDue, type RegistryDelivery,
} from "./researchRecords.js";
import { readLinkedRun, registryLinkedRun } from "./linkedRunRecords.js";
import { appendRevisionEntry, readRevisionIndex, REVISION_INDEX_PATH, revisionMaterial } from "./revisionRecord.js";
import type { ReviewMode } from "./reviewMode.js";
import type { DeliveryAnswer, MarkerKind, PieceKind } from "./splitter.js";
import { positionAfter } from "./state.js";
import { stageDirectory, stageIndex, stageLabel, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import type { BuildStamp, CallMeta, ControlFile, LocalNote, RunState } from "./types.js";

/** stages/NN-<stageId>/delivery.json. Fields added in engine core M3 are optional for records written by M2. */
export interface DeliveryRecord extends BuildStamp {
  schemaVersion: 1;
  stageId: StageId;
  stageNumber: number;
  /** The calls whose answers, joined in order, are the delivered answer (one unless continued). */
  callIds: string[];
  /** Every call of the stage: tool rounds, continuations, resends, unknown or superseded calls. */
  stageCallIds?: string[];
  /** Calls whose answers were tool rounds. */
  toolRoundCallIds?: string[];
  /** Raw answers of every call of the stage that has one. */
  rawAnswerPaths: string[];
  /** The joined answer when it has more than one segment (continuation splice). */
  splicedAnswerPath?: string | null;
  bodyPath: string;
  researchNote: { givenSeparately: boolean; path: string; versionPath?: string };
  issuesAndRevisions: { givenSeparately: boolean; path: string | null; sections?: number };
  files: string[];
  /**
   * M10a: sha256 of the body and of each file as this delivery wrote them (the first version of each authoritative
   * file, edits.ts). Records written before M10a lack it; their files get a baseline at the first check.
   */
  fileSha256?: Record<string, string>;
  fileBlocks?: { path: string; givenName: string; manuscript: boolean; terminated: boolean }[];
  manuscriptFiles?: string[];
  /** Map of the delivered answer: every piece as a character range; joined in order they are the answer. */
  pieces?: { kind: PieceKind; start: number; end: number; marker?: MarkerKind; section?: number; name?: string; stray?: boolean }[];
  incomplete: boolean;
  author: CallMeta["author"];
  model: CallMeta["model"];
  localNotes: LocalNote[];
  /**
   * The PDF's status at delivery (always pending: rendering follows the commit) and, from the batch other-flow after M9
   * on, the status file the PDF queue keeps current (render/queue.ts pdfStatusPath). Records written before lack statusPath.
   */
  pdf: { status: "pending"; statusPath?: string };
  deliveredAt: string;
  /**
   * M11a (charter 8.1): the review mode of a review stage, filled locally from the call records (reviewMode.ts): the models
   * that answered, whether they wrote the reviewed material, and the versions received. Absent for other stages and before M11a.
   */
  reviewMode?: ReviewMode | { unavailable: string };
}

export function deliveryPaths(stageId: StageId) {
  const dir = stageDirectory(stageId);
  return {
    dir, delivery: `${dir}/delivery.json`, body: `${dir}/body.md`, researchNote: `${dir}/research-note.md`,
    issues: `${dir}/issues-and-revisions.md`, files: `${dir}/files`, spliced: `${dir}/answer-spliced.txt`,
  };
}

/** Every file a delivery record lists, for existence checks. */
export function deliveryFiles(record: DeliveryRecord): string[] {
  return [record.bodyPath, record.researchNote.path, ...(record.issuesAndRevisions.path ? [record.issuesAndRevisions.path] : []), ...record.rawAnswerPaths,
    ...(record.splicedAnswerPath ? [record.splicedAnswerPath] : []), ...record.files];
}

export async function missingDeliveryFiles(store: FileRunStore, record: DeliveryRecord): Promise<string[]> {
  const missing: string[] = [];
  for (const file of deliveryFiles(record)) if (!await store.exists(file)) missing.push(file);
  return missing;
}

const toLf = (text: string) => text.replace(/\r\n?/g, "\n");

/**
 * The research note version in effect before this delivery: the version of the last delivery, or the
 * initial one. After continue_with_limitation (tolerant), an unreadable earlier delivery record is
 * noted and the current research note file itself is named.
 */
async function previousNoteVersion(store: FileRunStore, state: RunState, tolerant: { notes: LocalNote[]; now: string } | null): Promise<string> {
  const last = state.position.delivered.at(-1);
  let version = INITIAL_RESEARCH_NOTE_VERSION;
  if (last) {
    let record: DeliveryRecord | null;
    try { record = await store.readOptionalJson<DeliveryRecord>(deliveryPaths(last).delivery); }
    catch (error) {
      if (!tolerant || !(error instanceof StorageIoError)) throw error;
      tolerant.notes.push({ kind: "limitation", at: tolerant.now, text: `${deliveryPaths(last).delivery} could not be read (${error.message}); the research note carried forward is registered as ${RESEARCH_NOTE_PATH}.` });
      return RESEARCH_NOTE_PATH;
    }
    if (record?.researchNote.versionPath) version = record.researchNote.versionPath;
  }
  return await store.exists(version) ? version : RESEARCH_NOTE_PATH;
}

/**
 * The version file for a research note given with this delivery: research-note-NN-<stageId>.md, or a
 * numbered name when that file already holds other bytes (a stage delivered again after a set-aside
 * call, or a redo in M10a). A version file is never overwritten, so every request that named it
 * still matches what it sent.
 */
async function newNoteVersionPath(store: FileRunStore, stageId: StageId, note: string): Promise<string> {
  const base = researchNoteVersionPath(stageId);
  for (let number = 1; ; number++) {
    const candidate = number === 1 ? base : base.replace(/\.md$/, `-${number}.md`);
    if (!await store.exists(candidate) || await store.readText(candidate) === note) return candidate;
  }
}

export interface DeliveryInput {
  state: RunState;
  /** Segments of the delivered answer, in order. */
  segments: CallMeta[];
  /** Every call of the stage, in preparation order. */
  stageCalls: CallMeta[];
  toolRoundCallIds: string[];
  /** The delivered answer: the segments joined. */
  text: string;
  answer: DeliveryAnswer;
  stamp: BuildStamp;
  incomplete: boolean;
  notes: LocalNote[];
  now: string;
  /** The user chose continue_with_limitation: an unreadable earlier delivery record is noted instead of failing. */
  tolerant?: boolean;
  /** M11a: the review mode of a review stage (reviewMode.ts), or why it could not be filled. */
  reviewMode?: ReviewMode | { unavailable: string };
}

/**
 * Writes the delivery files and then delivery.json. Nothing of the answer is rejected: missing parts
 * are noted, file names are made safe (numbered, never overwriting), and the raw answers stay as received.
 */
export async function writeDelivery(store: FileRunStore, input: DeliveryInput): Promise<DeliveryRecord> {
  const stageId = input.state.position.stageId;
  const last = input.segments.at(-1);
  if (!stageId || !last || input.segments.some(meta => meta.stageId !== stageId)) throw new Error("The delivered call does not belong to the current stage.");
  const paths = deliveryPaths(stageId);
  const { answer, now } = input;
  const notes: LocalNote[] = [...input.notes];
  const normalized: string[] = [];
  const derived = (label: string, text: string) => { const lf = toLf(text); if (lf !== text) normalized.push(label); return lf; };

  const fileSha256: Record<string, string> = {};
  const bodyText = derived("stage body", answer.body);
  await store.writeText(paths.body, bodyText);
  fileSha256[paths.body] = sha256Text(bodyText);
  let versionPath: string;
  if (answer.researchNote !== null) {
    const note = derived("research note", answer.researchNote);
    await store.writeText(paths.researchNote, note);
    versionPath = await newNoteVersionPath(store, stageId, note);
  } else {
    await store.writeText(paths.researchNote, await store.readText(RESEARCH_NOTE_PATH));
    versionPath = await previousNoteVersion(store, input.state, input.tolerant ? { notes, now } : null);
  }
  const issuesGiven = answer.issues.length > 0;
  if (issuesGiven) await store.writeText(paths.issues, answer.issues.map(section => derived("issues and revisions", section)).join("\n"));

  // File blocks: safe names inside files/, never overwriting different bytes already saved there, and
  // never colliding with a directory, or with a file where a directory is needed. The plan is checked
  // against the disk and made again until no name is in use (a fixed point): every round adds at
  // least one name that is really on disk, so it ends; no name is written before it is checked.
  const takenFiles = new Set<string>();
  const takenDirectories = new Set<string>();
  let planned = planFileNames(answer.files, name => takenFiles.has(name), prefix => takenDirectories.has(prefix));
  // "blocked" can only come from files/ itself or a directory above it (the name's own directories
  // are checked one by one); renaming cannot help there, so the write reports the storage failure.
  for (let aboveFilesBlocked = false; !aboveFilesBlocked;) {
    let changed = false;
    for (const [index, file] of planned.entries()) {
      const parts = file.name.split("/");
      let parentsFree = true;
      for (let depth = 1; depth < parts.length && parentsFree; depth++) {
        const prefix = parts.slice(0, depth).join("/");
        const kind = await store.pathKind(`${paths.files}/${prefix}`);
        if (kind === "missing") break;
        if (kind === "blocked") aboveFilesBlocked = true;
        else if (kind !== "directory") { takenDirectories.add(prefix.toLowerCase()); changed = true; }
        parentsFree = kind === "directory";
      }
      if (!parentsFree) continue;
      const target = `${paths.files}/${file.name}`;
      const kind = await store.pathKind(target);
      if (kind === "blocked") aboveFilesBlocked = true;
      else if (kind === "directory" || kind === "other" || (kind === "file" && (await store.readText(target)) !== answer.files[index].content)) {
        takenFiles.add(file.name.toLowerCase());
        changed = true;
      }
    }
    if (!changed) break;
    planned = planFileNames(answer.files, name => takenFiles.has(name), prefix => takenDirectories.has(prefix));
  }
  const fileBlocks: NonNullable<DeliveryRecord["fileBlocks"]> = [];
  for (const [index, file] of planned.entries()) {
    const target = `${paths.files}/${file.name}`;
    await store.writeText(target, answer.files[index].content);
    fileSha256[target] = sha256Text(answer.files[index].content);
    fileBlocks.push({ path: target, givenName: file.givenName, manuscript: file.manuscript, terminated: answer.files[index].terminated });
    if (file.changes.length || file.name !== file.givenName)
      notes.push(rewriteContent("file-name-normalization", `File block "${file.givenName}" was saved as ${target}${file.changes.length ? ` (${file.changes.join("; ")})` : ""}.`, now));
  }

  let splicedAnswerPath: string | null = null;
  if (input.segments.length > 1) {
    await store.writeText(paths.spliced, input.text);
    splicedAnswerPath = paths.spliced;
    let offset = 0;
    const ranges = [];
    for (const meta of input.segments) {
      const length = (await store.readText(callPaths(meta.callId).answer)).length;
      ranges.push(`${meta.callId} [${offset}, ${offset + length})`);
      offset += length;
    }
    notes.push(rewriteContent("continuation-splice", `The delivered answer joins ${input.segments.length} segments in order, nothing removed: ${ranges.join(", ")}. It is saved as ${paths.spliced}; each segment stays in its call directory.`, now));
  }
  if (normalized.length) notes.push(rewriteContent("line-ending-normalization", `Line endings of the ${[...new Set(normalized)].join(", ")} were saved as LF; the raw answer keeps its bytes.`, now));
  for (const note of answer.notes) notes.push({ kind: note.kind, text: note.text, at: now });

  const rawAnswerPaths: string[] = [];
  for (const meta of input.stageCalls) if (meta.status === "received" && await store.exists(callPaths(meta.callId).answer)) rawAnswerPaths.push(callPaths(meta.callId).answer);
  for (const meta of input.segments) if (!rawAnswerPaths.includes(callPaths(meta.callId).answer)) rawAnswerPaths.push(callPaths(meta.callId).answer);

  const record: DeliveryRecord = {
    schemaVersion: 1, stageId, stageNumber: stageIndex(stageId) + 1,
    callIds: input.segments.map(meta => meta.callId), stageCallIds: input.stageCalls.map(meta => meta.callId), toolRoundCallIds: input.toolRoundCallIds,
    rawAnswerPaths, splicedAnswerPath, bodyPath: paths.body,
    researchNote: { givenSeparately: answer.researchNote !== null, path: paths.researchNote, versionPath },
    issuesAndRevisions: { givenSeparately: issuesGiven, path: issuesGiven ? paths.issues : null, sections: answer.issues.length },
    files: fileBlocks.map(file => file.path), fileSha256, fileBlocks, manuscriptFiles: fileBlocks.filter(file => file.manuscript).map(file => file.path),
    pieces: answer.split.pieces.map(piece => ({ ...piece })),
    incomplete: input.incomplete, author: last.author, model: last.model,
    localNotes: dedupeNotes(notes), pdf: { status: "pending", statusPath: `presentations/${stageDirectory(stageId).slice("stages/".length)}/status.json` }, deliveredAt: now, ...input.stamp,
    ...(input.reviewMode ? { reviewMode: input.reviewMode } : {}),
  };
  await store.writeJson(paths.delivery, record);
  return record;
}

/** Notes merged by kind and text, first occurrence kept (linear: an answer may carry thousands of file blocks). */
function dedupeNotes(notes: readonly LocalNote[]): LocalNote[] {
  const seen = new Set<string>();
  const kept: LocalNote[] = [];
  for (const note of notes) {
    const key = `${note.kind}\u0000${note.text}`;
    if (!seen.has(key)) { seen.add(key); kept.push(note); }
  }
  return kept;
}

/** The entry this delivery appends to the revision record: its issues and revisions verbatim, else the raw answer paths; files by path and version only. */
async function revisionEntry(store: FileRunStore, record: DeliveryRecord): Promise<string> {
  const lines = [`## Stage ${String(record.stageNumber).padStart(2, "0")} ${stageLabel(record.stageId)} (${record.stageId}), delivered ${record.deliveredAt}${record.incomplete ? ", registered as an incomplete delivery" : ""}`, ""];
  if (record.issuesAndRevisions.path) {
    const issues = toLf(await store.readText(record.issuesAndRevisions.path));
    lines.push(issues.replace(/\n+$/, ""), "");
  } else lines.push(`Issues and revisions were not given separately (未单独给出). Raw answer: ${record.callIds.map(callId => callPaths(callId).answer).join(", ")}.`, "");
  const version = async (file: string) => `${file} (sha256 ${sha256Text(await store.readText(file)).slice(0, 16)})`;
  const manuscript = record.manuscriptFiles ?? [];
  // M13a part A (design R2): a Manuscript Draft without manuscript files registers its body as the manuscript; the entry says so (a fact of the registration).
  const bodyIsManuscript = registeredManuscript({ stageId: record.stageId, body: record.bodyPath, manuscriptFiles: manuscript })?.[0] === record.bodyPath;
  const registered = [`body ${await version(record.bodyPath)}${bodyIsManuscript ? ", stage body registered as the manuscript" : ""}`];
  for (const file of record.files) registered.push(`${manuscript.includes(file) ? "manuscript file" : "file"} ${await version(file)}`);
  lines.push(`Registered by path and version: ${registered.join("; ")}.`, "", "");
  return lines.join("\n");
}

export interface ApplyContext {
  log: RunLog;
  control: ControlFile;
  /**
   * After continue_with_limitation: an earlier delivery record that cannot be read is left out of
   * run/registry.json and a note is added here (the engine carries it into the next delivery).
   */
  tolerantNotes?: LocalNote[];
}

/** Applies a saved delivery: research note, revision record, anchor, registry, then stage position. Safe to repeat. */
export async function applyDelivery(store: FileRunStore, state: RunState, record: DeliveryRecord, now: string, context: ApplyContext): Promise<RunState> {
  const stageId = state.position.stageId;
  if (!stageId || record.stageId !== stageId) throw new Error("The saved delivery does not match the current stage.");
  const missing = await missingDeliveryFiles(store, record);
  if (missing.length) throw new StorageIoError("read", missing[0], new Error(`delivery.json lists files that are not on disk: ${missing.join(", ")}`));

  const note = await store.readText(record.researchNote.path);
  if (record.researchNote.givenSeparately) {
    // The version file was chosen free (or with these bytes) when delivery.json was written; bytes
    // that appeared there since are kept aside, never overwritten.
    const version = record.researchNote.versionPath ?? researchNoteVersionPath(stageId);
    if (!await store.exists(version)) await store.writeText(version, note);
    else if (await store.readText(version) !== note) {
      const kept = await store.moveAside(version, now);
      await context.log.activityBestEffort({ kind: "limitation", stageId, detail: `${version} held other bytes than the research note of this delivery; they were kept as ${kept}.` });
      await store.writeText(version, note);
    }
  }
  await store.writeText(RESEARCH_NOTE_PATH, note);
  await appendRevisionEntry(store, context.log, { key: `${stageId}:${record.callIds.join("+")}:${record.deliveredAt}`, stageId, text: await revisionEntry(store, record), now });
  await writeAnchorIfDue(store, stageId, note, record.deliveredAt);

  const delivered = [...state.position.delivered, stageId];
  const position = positionAfter(state, delivered);
  const next = position.stageId;
  await writeRegistry(store, delivered, next, record, context.tolerantNotes ? { notes: context.tolerantNotes, now } : undefined);

  const boundary = context.control.stopAfterStageId === stageId && next !== null;
  const carried = new Set(record.localNotes.map(saved => `${saved.kind}\u0000${saved.text}`));
  const committed: RunState = {
    ...state,
    machine: next ? { kind: "waiting_user", reason: boundary ? "stop_boundary" : "between_stages" } : { kind: "flow_complete" },
    position,
    openCall: null, requestShape: "full", updatedAt: now,
    // Notes already carried by this delivery are cleared; a note added after it was written waits for the next one.
    pendingNotes: dedupeNotes([...state.pendingNotes.filter(saved => !carried.has(`${saved.kind}\u0000${saved.text}`)), ...(context.tolerantNotes ?? [])]),
  };
  await store.writeState(committed);
  return committed;
}

/**
 * Rebuilds run/registry.json from the saved delivery records (the latest one may be passed in). With
 * `tolerant` (continue_with_limitation), a record that cannot be read is left out with a note. M13a part A (decision D4): a record
 * left out (or not on disk) is passed to buildRegistry as such, so currentManuscript is null rather than an earlier manuscript when
 * it could have decided it.
 */
export async function writeRegistry(store: FileRunStore, delivered: readonly StageId[], next: StageId | null, latest?: DeliveryRecord,
  tolerant?: { notes: LocalNote[]; now: string }): Promise<void> {
  const deliveries: RegistryDelivery[] = [];
  // M13a part A (decision D4): the records left out, so that the current manuscript is never taken from a delivery before one of them.
  const unreadable: StageId[] = [];
  let noteVersion = INITIAL_RESEARCH_NOTE_VERSION;
  for (const stageId of delivered) {
    let record: DeliveryRecord | null;
    try {
      record = latest?.stageId === stageId ? latest : await store.readOptionalJson<DeliveryRecord>(deliveryPaths(stageId).delivery);
      if (record && isManuscriptStage(stageId)) requireManuscriptDeliveryFacts(record, deliveryPaths(stageId).delivery);
    }
    catch (error) {
      if (!tolerant || !(error instanceof StorageIoError)) throw error;
      tolerant.notes.push({ kind: "limitation", at: tolerant.now, text: `${deliveryPaths(stageId).delivery} could not be read (${error.message}); the stage stays delivered and run/registry.json leaves it out of its list of deliveries until the record can be read again.` });
      unreadable.push(stageId);
      continue;
    }
    if (!record) { unreadable.push(stageId); continue; }
    if (record.researchNote.versionPath) noteVersion = record.researchNote.versionPath;
    deliveries.push({
      stageId, stageNumber: record.stageNumber, delivery: deliveryPaths(stageId).delivery, body: record.bodyPath, researchNote: record.researchNote.path,
      issuesAndRevisions: record.issuesAndRevisions.path, files: [...record.files],
      manuscriptFiles: Array.isArray(record.manuscriptFiles) ? record.manuscriptFiles.filter((item): item is string => typeof item === "string") : [], incomplete: record.incomplete,
    });
  }
  const index = await readRevisionIndex(store);
  // M10a part B: a linked run names its inherited stages and the inheritance list (inherited/ is read-only; read, never written here).
  const linked = await readLinkedRun(store);
  const registry = buildRegistry({
    goal: await readUserGoalMeta(store), delivered, next, noteVersion, anchor: await store.exists(ANCHOR_PATH),
    revisionFiles: revisionMaterial(index).map(item => item.path), revisionIndex: REVISION_INDEX_PATH, deliveries,
    ...(linked ? { linkedRun: registryLinkedRun(linked) } : {}), ...(unreadable.length ? { unreadable } : {}),
  });
  await store.writeJson(REGISTRY_PATH, registry);
}

export const stageFilesDirectory = (stageId: StageId) => path.posix.join(stageDirectory(stageId), "files");
