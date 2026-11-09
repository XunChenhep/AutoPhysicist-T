// The user's limited redo of the stage just delivered (implementation plan M10a item 3; charter 4, 6;
// file-handoff.md section 28). Precondition: the stage is the last delivered one and the next stage has not sent
// any call (every call of its current pass is prepared, or was withheld before it left the engine). The redo is a
// user operation, not a jump back: the delivery is kept as history, and the stage runs again when the user
// continues (or Auto, when it is on).
//
// run/redo-intent.json is written first; then, in order:
//   1. the research note in effect now is kept as a version file (run/versions/research-note-at-redo-*.md);
//   2. the delivery (stages/NN-<stageId>/) and its reading version (presentations/NN-<stageId>/) move to
//      history/redo-NN-<stageId>-<time>/;
//   3. Research Contract: the anchor of that delivery moves to run/versions/anchor-research-note-before-redo-*.md
//      (the anchor is set again when the stage is delivered again);
//   4. the research note is restored to the version in effect before that delivery;
//   5. the revision record gets a redo entry (local record) - the point of no return - and then the restore is
//      recorded in run/edits.jsonl (after it, so a rolled-back redo leaves no version of the note: M10a review, batch 2);
//   6. the stage's supplementary rounds are counted afresh (run/rounds.json keeps the earlier ones as redone);
//   7. run/redo-history.jsonl records the calls of the earlier pass (they stay in calls/ and keep counting as
//      requests: calls and usage accumulate);
//   8. run/registry.json is rebuilt; 9. the stage position steps back (run/state.json); 10. the intent is marked
//      completed. Every step can be repeated.
// A restart (or the next operation, after a failure in this process) finds a pending intent and completes it when
// the redo entry is in the revision record, and rolls it back otherwise (moves undone, the research note of the
// moment of the redo written back), so no half-redone state is left. Calls, usage and the request budget are never
// touched. A reading version made again after its move (a PDF job; the queue skips a stage whose redo is pending, but a
// job may have started before) goes to history/ as a late copy, on completion and on rollback alike.
import { createHash, randomUUID } from "node:crypto";
import type { CallRecords } from "./calls.js";
import { deliveryPaths, writeRegistry, type DeliveryRecord } from "./commit.js";
import { onEditQueue, readEdits, researchNoteScope, EDITS_PATH, type EditRecord } from "./edits.js";
import type { RunLog } from "./events.js";
import { ANCHOR_PATH, ANCHOR_STAGE, INITIAL_RESEARCH_NOTE_VERSION, RESEARCH_NOTE_PATH, VERSIONS_DIRECTORY } from "./researchRecords.js";
import { forgetSuperseded, readRedoHistory, REDO_HISTORY_PATH, REDO_INTENT_PATH, type RedoHistoryLine } from "./redoHistory.js";
import { appendRevisionEntry, readRevisionIndex } from "./revisionRecord.js";
import { resetStageRoundsForRedo } from "./rounds.js";
import { positionAfter } from "./state.js";
import { stageDirectory, stageIndex, stageLabel, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import type { LocalNote, MachineState, OperationOrigin, RunState } from "./types.js";

export { REDO_INTENT_PATH };
export const HISTORY_DIRECTORY = "history";

export interface RedoIntent {
  schemaVersion: 1;
  redoId: string;
  status: "pending" | "completed" | "rolled_back";
  stageId: StageId;
  stageNumber: number;
  origin: OperationOrigin;
  requestedAt: string;
  /** The delivered stages before the redo (the stage is the last of them). */
  deliveredBefore: StageId[];
  /** deliveredAt of the delivery being redone. */
  deliveredAt: string | null;
  historyDirectory: string;
  /** What moves into historyDirectory (the stage directory; the presentations directory when it exists). */
  moves: { from: string; to: string }[];
  researchNote: {
    /** The version restored (a path that exists after the moves) and its sha256. */
    restoreFrom: string; restoreSha256: string;
    /** Where the research note in effect at the redo is kept, and its sha256 (null when it could not be read). */
    keptAtRedo: string | null; atRedoSha256: string | null;
  };
  anchor: { from: string; keptAs: string } | null;
  /** Calls of the redone pass, and calls of the next stage that never left the engine. */
  supersededCallIds: string[];
  /** Optional user instructions for this redo pass only; not a global user-goal addition. */
  revisionNote?: { path: string; text: string };
  completedAt?: string;
  rolledBackAt?: string;
  /** Why the redo was rolled back (a failure before the point of no return). */
  failure?: string;
}

export interface RedoAvailability { available: boolean; stageId: StageId | null; reason: string }

const isLeftEngine = (status: string, notSent: boolean | undefined) => !(status === "prepared" || (status === "no_response_confirmed" && notSent === true));

/**
 * Whether the stage (by default the last delivered one) can be redone now, and why not. Pure read: the view uses it
 * for the Redo button, and the engine checks it again under its lease before anything is written.
 */
export async function redoAvailability(store: FileRunStore, calls: CallRecords, state: RunState, stageId?: StageId): Promise<RedoAvailability> {
  const last = state.position.delivered.at(-1) ?? null;
  const pending = await store.readOptionalJson<RedoIntent>(REDO_INTENT_PATH).catch(() => null);
  if (pending?.status === "pending") return { available: false, stageId: last, reason: `a redo of ${stageLabel(pending.stageId)} is being completed or rolled back; it finishes at the next operation or restart` };
  if (!last) return { available: false, stageId: null, reason: "no stage has been delivered yet" };
  if (stageId !== undefined && stageId !== last) return { available: false, stageId: last, reason: `only the most recently delivered stage, ${stageLabel(last)}, can be redone; ${stageLabel(stageId)} is not it` };
  const machine = state.machine;
  if (machine.kind === "executing" && machine.activity !== "awaiting_manual") return { available: false, stageId: last, reason: "an operation is running; redo when it has finished" };
  const next = state.position.stageId;
  if (next) {
    // Calls of an earlier pass of the next stage count too (it was redone): a redo never steps back over a stage that has
    // sent anything, so redos cannot chain back through several stages (charter 6: no jump back; charter 11: a linked run).
    const sent = (await calls.stageCalls(next, { includeSuperseded: true })).filter(meta => isLeftEngine(meta.status, meta.notSent));
    if (sent.length) return { available: false, stageId: last, reason: `the next stage, ${stageLabel(next)}, has sent a call (${sent[0].callId}, ${sent[0].status}); from there, revise in the current stage or create a linked run` };
  }
  if (machine.kind === "technical_pause") return { available: false, stageId: last, reason: `the run is in a technical pause (${machine.cause}); choose one of its exits first` };
  if (machine.kind === "executing") return { available: false, stageId: last, reason: "an operation is running; redo when it has finished" };
  if (machine.kind === "waiting_user" && (machine.reason === "linked_run_created" || machine.reason === "not_started"))
    return { available: false, stageId: last, reason: machine.reason === "linked_run_created" ? "the stages of a linked run before its first request are inherited, not delivered in this run" : "no stage has been delivered yet" };
  if (!await store.exists(deliveryPaths(last).delivery)) return { available: false, stageId: last, reason: `the delivery record of ${stageLabel(last)} is not on disk` };
  return { available: true, stageId: last, reason: `${stageLabel(last)} can be redone: the next stage${next ? `, ${stageLabel(next)},` : ""} has not sent any call` };
}

export interface RedoContext {
  store: FileRunStore;
  log: RunLog;
  calls: CallRecords;
  now: () => string;
  /** The machine state the run waits in after the redo (the stop boundary may hold at the stage before). */
  machineAfter: (state: RunState) => Promise<MachineState>;
  /** Test seam: called before each numbered step (1-10) of a redo that runs forward. */
  beforeStep?: (step: number) => void | Promise<void>;
}

const stamp = (at: string) => at.replace(/[^0-9A-Za-z]/g, "-");
/** presentations/NN-<stageId> (render/queue.ts presentationDirectory; not imported, so the engine does not load the renderer). */
const presentationDirectory = (stageId: StageId) => `presentations/${stageDirectory(stageId).slice("stages/".length)}`;
const shortSha = (sha: string | null) => (sha ? sha.slice(0, 16) : "(unreadable)");
const createHashHex = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

async function freePath(store: FileRunStore, candidate: (n: number) => string): Promise<string> {
  for (let n = 1; ; n++) if (!await store.exists(candidate(n))) return candidate(n);
}

/**
 * The research note in effect before the delivery being redone: the note carried by the delivery when it gave
 * none of its own (its stage research-note.md, moved to history); otherwise the last change the user made to the
 * note, or found outside the application, while the stage before was the last delivered one (run/edits.jsonl), else
 * the note the stage before left (its research-note.md), else the initial version.
 */
async function noteBeforeDelivery(store: FileRunStore, record: DeliveryRecord, deliveredAfter: readonly StageId[], moved: (path: string) => string): Promise<{ path: string; sha256: string }> {
  const read = async (relative: string, readFrom = relative) => ({ path: relative, sha256: createHashHex(await store.readBytes(readFrom)) });
  if (!record.researchNote.givenSeparately) return read(moved(record.researchNote.path), record.researchNote.path);
  const scope = await researchNoteScope(store, deliveredAfter);
  const edits = (await readEdits(store)).filter(item => item.path === RESEARCH_NOTE_PATH && item.scope === scope && item.versionPath
    && (item.kind === "edit" || item.kind === "external_edit" || item.kind === "redo_restore"));
  const edited = edits.at(-1);
  if (edited?.versionPath && await store.exists(edited.versionPath)) return read(edited.versionPath);
  const previous = deliveredAfter.at(-1);
  if (previous) {
    const earlier = await store.readJson<DeliveryRecord>(deliveryPaths(previous).delivery);
    return read(earlier.researchNote.path);
  }
  return read(INITIAL_RESEARCH_NOTE_VERSION);
}

/** Builds the intent (reads only). */
export async function planRedo(ctx: RedoContext, state: RunState, stageId: StageId, origin: OperationOrigin, revisionNote?: string): Promise<RedoIntent> {
  const { store } = ctx;
  const at = ctx.now();
  const redoId = `redo-${randomUUID()}`;
  const number = String(stageIndex(stageId) + 1).padStart(2, "0");
  const record = await store.readJson<DeliveryRecord>(deliveryPaths(stageId).delivery);
  const historyDirectory = await freePath(store, n => `${HISTORY_DIRECTORY}/redo-${number}-${stageId}-${stamp(at)}${n === 1 ? "" : `-${n}`}`);
  const stageDir = stageDirectory(stageId);
  const presentations = presentationDirectory(stageId);
  const moves = [{ from: stageDir, to: `${historyDirectory}/${stageDir}` }];
  if (await store.exists(presentations)) moves.push({ from: presentations, to: `${historyDirectory}/${presentations}` });
  const moved = (relative: string) => {
    for (const move of moves) if (relative === move.from || relative.startsWith(`${move.from}/`)) return `${move.to}${relative.slice(move.from.length)}`;
    return relative;
  };
  const deliveredAfter = state.position.delivered.slice(0, -1);
  const restore = await noteBeforeDelivery(store, record, deliveredAfter, moved);
  const current = await store.readBytes(RESEARCH_NOTE_PATH).catch(() => null);
  const keptAtRedo = current ? await freePath(store, n => `${VERSIONS_DIRECTORY}/research-note-at-redo-${number}-${stageId}-${n}.md`) : null;
  const anchor = stageId === ANCHOR_STAGE && await store.exists(ANCHOR_PATH)
    ? { from: ANCHOR_PATH, keptAs: await freePath(store, n => `${VERSIONS_DIRECTORY}/anchor-research-note-before-redo-${stamp(at)}${n === 1 ? "" : `-${n}`}.md`) } : null;
  const superseded = (await ctx.calls.stageCalls(stageId)).map(meta => meta.callId);
  const next = state.position.stageId;
  if (next) for (const meta of await ctx.calls.stageCalls(next)) superseded.push(meta.callId);
  return {
    schemaVersion: 1, redoId, status: "pending", stageId, stageNumber: stageIndex(stageId) + 1, origin, requestedAt: at,
    deliveredBefore: [...state.position.delivered], deliveredAt: record.deliveredAt ?? null, historyDirectory, moves,
    researchNote: { restoreFrom: restore.path, restoreSha256: restore.sha256, keptAtRedo, atRedoSha256: current ? createHashHex(current) : null },
    anchor, supersededCallIds: superseded,
    ...(revisionNote ? { revisionNote: { path: `${VERSIONS_DIRECTORY}/redo-instruction-${redoId}.md`, text: revisionNote } } : {}),
  };
}

const deliveredAfterOf = (intent: RedoIntent) => intent.deliveredBefore.slice(0, -1);
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * Moves one entry unless it is already where it goes; both present or both missing is a storage failure. The reading
 * version is derived (M10a review, batch 2): when it was made again after it had moved (a PDF job that ran meanwhile),
 * the later directory goes to history/ beside it as a late copy (<to>-late-<n>), never over it.
 */
async function moveOnce(store: FileRunStore, from: string, to: string): Promise<void> {
  const source = await store.exists(from), target = await store.exists(to);
  if (source && !target) { await store.moveEntry(from, to); return; }
  if (!source && target) return;
  if (source && isPresentation(from)) { await store.moveEntry(from, await lateCopyPath(store, to)); return; }
  throw new StorageIoError("write", to, new Error(source ? `${from} and ${to} both exist; the redo does not overwrite either` : `neither ${from} nor ${to} exists`));
}

const isPresentation = (relative: string) => /^presentations\/[^/]+$/.test(relative);
/** A free path beside a reading version kept in history/, for a copy made after it had moved. */
const lateCopyPath = (store: FileRunStore, kept: string) => freePath(store, n => (n === 1 ? kept : `${kept}-late-${n}`));

function redoEntryText(intent: RedoIntent): string {
  const stageDir = stageDirectory(intent.stageId);
  const history = intent.moves.find(move => move.from === stageDir)?.to ?? `${intent.historyDirectory}/${stageDir}`;
  const reading = intent.moves.find(move => move.from !== stageDir)?.to ?? null;
  const earlier = intent.supersededCallIds.filter(Boolean);
  const lines = [
    `## Redo of stage ${String(intent.stageNumber).padStart(2, "0")} ${stageLabel(intent.stageId)} (${intent.stageId}), requested by the ${intent.origin === "user" ? "user" : intent.origin} at ${intent.requestedAt}`,
    "",
    `Local record written by the application (${intent.redoId}). The delivery of ${intent.deliveredAt ?? "(time not recorded)"} is kept at ${history}/ (body, research note, issues and revisions, files and delivery record)${reading ? `; its reading version at ${reading}/` : ""}. `
      + `The current research note was restored to the version in effect before that delivery (${intent.researchNote.restoreFrom}, sha256 ${shortSha(intent.researchNote.restoreSha256)})`
      + `${intent.researchNote.keptAtRedo ? `; the research note in effect at the redo is kept at ${intent.researchNote.keptAtRedo}` : ""}.`
      + (intent.anchor ? ` The anchor research note of that delivery is kept at ${intent.anchor.keptAs}; the anchor is set again when ${stageLabel(intent.stageId)} is delivered again.` : "")
      + ` The stage's supplementary rounds are counted afresh. ${earlier.length ? `The calls of the earlier pass (${earlier.join(", ")}) stay in calls/ with their requests, answers and tool results, and keep counting as requests.` : "No call of the earlier pass is kept apart."}`
      + ` The stage is delivered again by new requests.`,
    ...(intent.revisionNote ? [`Current-pass user instructions are kept at ${intent.revisionNote.path}; this historical path is not a standing instruction for later stages.`] : []),
    "", "",
  ];
  return lines.join("\n");
}

/** Runs the redo's steps forward from the intent (each step repeatable). */
export async function completeRedo(ctx: RedoContext, intent: RedoIntent): Promise<RunState> {
  const { store, log } = ctx;
  const step = async (number: number) => { await ctx.beforeStep?.(number); };
  const deliveredAfter = deliveredAfterOf(intent);
  // 1. The research note in effect at the redo is kept (before anything replaces it).
  await step(1);
  if (intent.revisionNote) {
    const previous = await store.exists(intent.revisionNote.path) ? await store.readText(intent.revisionNote.path) : null;
    if (previous !== null && previous !== intent.revisionNote.text)
      throw new StorageIoError("read", intent.revisionNote.path, new Error("the saved redo instructions changed"));
    if (previous === null) await store.writeText(intent.revisionNote.path, intent.revisionNote.text);
  }
  if (intent.researchNote.keptAtRedo && !await store.exists(intent.researchNote.keptAtRedo)) {
    const current = await store.readBytes(RESEARCH_NOTE_PATH);
    if (createHashHex(current) === intent.researchNote.atRedoSha256) await store.writeText(intent.researchNote.keptAtRedo, current);
  }
  // 2. The delivery and its reading version move to history/.
  await step(2);
  for (const move of intent.moves) await moveOnce(store, move.from, move.to);
  // A reading version that appeared after the redo was planned (a PDF job finishing meanwhile) goes to history too, so
  // the stage delivered again never shows the PDF of the earlier delivery.
  const presentations = presentationDirectory(intent.stageId);
  if (!intent.moves.some(move => move.from === presentations) && await store.exists(presentations))
    await store.moveEntry(presentations, await freePath(store, n => `${intent.historyDirectory}/${presentations}${n === 1 ? "" : `-late-${n}`}`));
  // 3. Research Contract: the anchor of that delivery is kept aside.
  await step(3);
  if (intent.anchor && await store.exists(intent.anchor.from) && !await store.exists(intent.anchor.keptAs)) await store.moveEntry(intent.anchor.from, intent.anchor.keptAs);
  // 4. The research note is restored to the version in effect before the delivery.
  await step(4);
  const restored = await store.readBytes(intent.researchNote.restoreFrom);
  if (createHashHex(restored) !== intent.researchNote.restoreSha256) throw new StorageIoError("read", intent.researchNote.restoreFrom, new Error("the version to restore no longer has the bytes recorded in the redo intent"));
  const current = await store.readBytes(RESEARCH_NOTE_PATH).catch(() => null);
  if (!current || !current.equals(restored)) await store.writeText(RESEARCH_NOTE_PATH, restored);
  // 5. The redo entry of the revision record (the point of no return); only then is the restore recorded as a version of
  // the research note (run/edits.jsonl is append-only, so a restore recorded before it would outlive a rollback: M10a
  // review, batch 2). A pending intent is resolved before any request is prepared, so none reads the note in between.
  await step(5);
  await appendRevisionEntry(store, log, { key: `redo:${intent.redoId}`, stageId: intent.stageId, text: redoEntryText(intent), now: intent.requestedAt });
  const scope = await researchNoteScope(store, deliveredAfter);
  const editId = `edit-${intent.redoId}`;
  if (!(await readEdits(store)).some(record => record.editId === editId)) {
    const chain = (await readEdits(store)).filter(record => record.path === RESEARCH_NOTE_PATH && record.scope === scope);
    const version = 2 + chain.filter(record => record.kind === "edit" || record.kind === "external_edit" || record.kind === "redo_restore").length;
    const record: EditRecord = { schemaVersion: 1, editId, kind: "redo_restore", path: RESEARCH_NOTE_PATH, scope, stageId: null, version, versionPath: intent.researchNote.restoreFrom,
      sha256: intent.researchNote.restoreSha256, bytes: restored.length, editor: "engine", at: intent.requestedAt, previousSha256: intent.researchNote.atRedoSha256,
      note: `Restored by ${intent.redoId}: the research note in effect before the delivery of ${intent.stageId} that was redone.` };
    await store.appendLine(EDITS_PATH, JSON.stringify(record), { durable: true });
  }
  // 6. The stage's rounds are counted afresh.
  await step(6);
  await resetStageRoundsForRedo(store, intent.stageId, intent.redoId, intent.requestedAt);
  // 7. The calls of the earlier pass are recorded as superseded (they stay in calls/ and count as requests).
  await step(7);
  if (!(await readRedoHistory(store)).some(line => line.redoId === intent.redoId)) {
    const stageDir = stageDirectory(intent.stageId);
    const line: RedoHistoryLine = { schemaVersion: 1, redoId: intent.redoId, stageId: intent.stageId, requestedAt: intent.requestedAt, completedAt: ctx.now(),
      historyDirectory: intent.historyDirectory, deliveryPath: `${intent.moves.find(move => move.from === stageDir)!.to}/delivery.json`, deliveredAt: intent.deliveredAt,
      supersededCallIds: [...intent.supersededCallIds], researchNote: { restoredFrom: intent.researchNote.restoreFrom, restoredSha256: intent.researchNote.restoreSha256, keptAtRedo: intent.researchNote.keptAtRedo },
      anchorKeptAs: intent.anchor?.keptAs ?? null };
    forgetSuperseded(store.root);
    // Durable (M10a review, batch 3): the completed intent (step 10) must never outlive this line after a power loss, or the
    // earlier pass would count again as the stage's current one (stageCalls, the stage history, the stop boundary).
    await store.appendLine(REDO_HISTORY_PATH, JSON.stringify(line), { durable: true });
    forgetSuperseded(store.root);
  }
  // 8. The registry part is rebuilt for the delivered stages without the redone one.
  await step(8);
  await writeRegistry(store, deliveredAfter, intent.stageId);
  // 9. The stage position steps back.
  await step(9);
  let state = await store.readState();
  const alreadyBack = sameList(state.position.delivered, deliveredAfter) && state.position.stageId === intent.stageId;
  if (!alreadyBack && !sameList(state.position.delivered, intent.deliveredBefore))
    throw new StorageIoError("read", "run/state.json", new Error(`the stage position (${state.position.delivered.length} delivered) is neither the one before nor the one after the redo ${intent.redoId}`));
  if (!alreadyBack) {
    const history = intent.moves.find(move => move.from === stageDirectory(intent.stageId))?.to ?? intent.historyDirectory;
    const note: LocalNote = { kind: "redo", at: intent.requestedAt,
      text: `${stageLabel(intent.stageId)} was redone at the user's request (${intent.redoId}, ${intent.requestedAt}); the earlier delivery of ${intent.deliveredAt ?? "(time not recorded)"} is kept at ${history}/, and this delivery replaces it.` };
    const back: RunState = { ...state, position: positionAfter(state, deliveredAfter), openCall: null, requestShape: "full",
      machine: { kind: "waiting_user", reason: "between_stages" },
      pendingNotes: [...state.pendingNotes.filter(item => item.text !== note.text && item.kind !== "redo_instruction"), note,
        ...(intent.revisionNote ? [{ kind: "redo_instruction", checkId: intent.revisionNote.path, text: intent.revisionNote.text, at: intent.requestedAt }] : [])], updatedAt: ctx.now() };
    state = { ...back, machine: await ctx.machineAfter(back) };
    await store.writeState(state);
  }
  // 10. The intent is completed.
  await step(10);
  await store.writeJson(REDO_INTENT_PATH, { ...intent, status: "completed", completedAt: ctx.now() } satisfies RedoIntent);
  return state;
}

/** Undoes the steps before the point of no return (each repeatable) and marks the intent rolled back. */
export async function rollBackRedo(ctx: RedoContext, intent: RedoIntent, failure: string): Promise<void> {
  const { store } = ctx;
  const kept = intent.researchNote.keptAtRedo;
  if (kept && intent.researchNote.atRedoSha256 && await store.exists(kept)) {
    const current = await store.readBytes(RESEARCH_NOTE_PATH).catch(() => null);
    if (!current || createHashHex(current) !== intent.researchNote.atRedoSha256) await store.writeText(RESEARCH_NOTE_PATH, await store.readBytes(kept));
  }
  if (intent.anchor && await store.exists(intent.anchor.keptAs) && !await store.exists(intent.anchor.from)) await store.moveEntry(intent.anchor.keptAs, intent.anchor.from);
  for (const move of [...intent.moves].reverse()) {
    if (!await store.exists(move.to)) continue;
    // A reading version made again after the move (a PDF job that ran meanwhile) goes to history/ as a late copy, so the
    // delivery's own reading version comes back (M10a review, batch 2; before: it stayed in history/).
    if (await store.exists(move.from)) { if (!isPresentation(move.from)) continue; await store.moveEntry(move.from, await lateCopyPath(store, move.to)); }
    await store.moveEntry(move.to, move.from);
  }
  await store.writeJson(REDO_INTENT_PATH, { ...intent, status: "rolled_back", rolledBackAt: ctx.now(), failure } satisfies RedoIntent);
  // The folders the moves created are empty now; they are removed (best effort: a folder holding anything stays).
  await store.removeEmptyDirectories(intent.historyDirectory).catch(() => false);
  await store.removeEmptyDirectories(HISTORY_DIRECTORY).catch(() => false);
}

/** Whether the redo reached its point of no return (the redo entry is in the revision record). */
export async function redoPastNoReturn(store: FileRunStore, intent: RedoIntent): Promise<boolean> {
  return (await readRevisionIndex(store)).some(entry => entry.key === `entry:redo:${intent.redoId}`);
}

/**
 * A pending intent left by a crash (at restart) or a failure (at this process's next operation): completed when the
 * redo entry is in the revision record, rolled back otherwise. Runs on the task's edit queue.
 */
export async function resolvePendingRedo(ctx: RedoContext): Promise<{ outcome: "none" | "completed" | "rolled_back"; intent: RedoIntent | null }> {
  const intent = await ctx.store.readOptionalJson<RedoIntent>(REDO_INTENT_PATH);
  if (!intent || intent.status !== "pending") return { outcome: "none", intent };
  return onEditQueue(ctx.store.root, async () => {
    if (await redoPastNoReturn(ctx.store, intent)) {
      await completeRedo(ctx, intent);
      await ctx.log.activityBestEffort({ kind: "redo", stageId: intent.stageId, detail: `The redo ${intent.redoId} of ${stageLabel(intent.stageId)} was completed after it had been interrupted.` });
      return { outcome: "completed" as const, intent };
    }
    await rollBackRedo(ctx, intent, "The redo was interrupted before its revision-record entry was written; it was rolled back and nothing of it is in effect.");
    await ctx.log.activityBestEffort({ kind: "redo", stageId: intent.stageId, detail: `The redo ${intent.redoId} of ${stageLabel(intent.stageId)} was interrupted before its revision-record entry and was rolled back; the delivery stays as it was.` });
    return { outcome: "rolled_back" as const, intent };
  });
}
