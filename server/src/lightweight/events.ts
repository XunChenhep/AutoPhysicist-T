// Append-only run records. run/events.jsonl holds every rejection and every pause, classified
// by reason (charter 12); run/activity.jsonl is the visible activity trail, including local
// exceptions, which must never exist only in a service log.
//
// Some records are appended strictly, and a failure is thrown to the caller: a model's tool-request
// rejection or a local defect (the stage step is repeated), an external edit, a release mismatch the page
// reports, a service failure (service/errors.ts then writes the service log). The others are recorded best
// effort, after what they record (the answer to a rejected user, driver or Auto operation, a technical
// pause, a user control, an exit, an activity entry), whose outcome their failure never changes. A
// best-effort line that cannot be appended is not lost silently (sweep of 2026-09-27, M2-M4-5; as the
// source tools hold their records since M7): it is held in this process, the service log says so (for each task
// and record: at the line that begins a stretch of held lines, then at most once a minute while lines stay
// held, with their number; post-M8 review, second block), and it is appended, in its original order and with the
// time it was made, before the next append to that record, strict or best effort. The appends of this
// process to one record are made one after another. A best-effort line that fails otherwise (not a storage
// error) is not held, and the service log says so every time. Known limits: a restart forgets held lines,
// like any unsaved state of a stopped process, and counts read from the records are then a lower bound; a
// line whose bytes reached the file before the store reported the append failed (its close, or the store's
// check after the write, failed) is held and written again, so it can appear more than once; nothing bounds the
// held lines (as in M7).
import path from "node:path";
import { taskRuntime } from "./control.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import type { StageId } from "./stages.js";
import type { EventClass, OperationOrigin, PauseExitId, TechnicalPauseCause } from "./types.js";

export const EVENTS_PATH = "run/events.jsonl";
export const ACTIVITY_PATH = "run/activity.jsonl";

export type RunEvent =
  | { kind: "rejection"; class: EventClass; checkId: string; origin: OperationOrigin; stageId: StageId | null; detail: string }
  | { kind: "technical_pause"; class: "technical_condition"; cause: TechnicalPauseCause; stageId: StageId | null; detail: string }
  /**
   * M6 (plan item 3): a frontend/backend release incompatibility the page saw (the release handshake, or the
   * write-release guard's 409). The page records it with the next request the backend accepts; the task's
   * state was not changed. recordId makes the record idempotent.
   */
  | { kind: "technical_pause"; class: "technical_condition"; cause: "identity_mismatch"; scope: "frontend"; source: "write_guard" | "handshake";
    recordId: string; observedAt: string; stageId: StageId | null; detail: string }
  | { kind: "local_defect"; class: "local_defect"; checkId: string; stageId: StageId | null; detail: string }
  | { kind: "user_control"; class: "user_action"; control: "pause" | "stop" | "resume"; stageId: StageId | null; detail: string }
  | { kind: "exit"; class: "user_action"; exitId: PauseExitId; cause: TechnicalPauseCause; stageId: StageId | null; detail: string }
  /**
   * A file the engine keeps (the revision record; from M10a also an authoritative file, edits.ts) was changed
   * outside the engine; nothing is rejected or paused.
   */
  | { kind: "external_edit"; class: "user_action"; path: string; stageId: StageId | null; detail: string }
  /** M10a: the user redid the last delivered stage (redo.ts); the earlier delivery is kept under history/. */
  | { kind: "redo"; class: "user_action"; origin: OperationOrigin; stageId: StageId | null; redoId: string; detail: string };

export interface ActivityEntry {
  kind: "local_exception_retry" | "local_exception" | "technical_pause" | "exit" | "delivered"
    | "task_lock" | "late_answer_saved" | "late_answer_save_retry" | "outcome_resolved" | "limitation"
    | "tool_round" | "tool_operation" | "continuation" | "wrap_up" | "technical_retry" | "shrink_resend"
    | "stop_boundary" | "user_goal_addition" | "revision_record" | "declared_limit_shrink"
    /** Service layer (M5): a change of the declared model input limits made through this task. */
    | "model_limits"
    /** M10a part B: this task was created as a linked run (linkedRun.ts); written once, at creation. */
    | "linked_run"
    /** Service layer (M5): background work of the service failed outside the engine (an operation, an Auto step, the startup scan, a PDF job); it pauses nothing by itself. */
    | "service_error"
    /** M10a: a user edit saved as a new version, a change found outside the application, a redo's steps (edits.ts, redo.ts). */
    | "user_edit" | "external_edit" | "redo"
    /** M11a: the records summary of a request could not be composed (the request names the records by path; nothing pauses). */
    | "records_summary"
    /**
     * M12a part B (decision D15): exit adjust_budget set aside a call prepared and never sent, so the stage composes it again with the
     * adjusted budget. An activity entry only, never an event (run/events.jsonl), so it is not an operator input of the blind audit.
     */
    | "budget_adjusted"
    /**
     * Service layer (M12a part B2, decision D13): a change of the declared model prices (app-data/lightweight/model-prices.json, shared by
     * all tasks) made through this task's run configuration. An activity entry only, as model_limits.
     */
    | "model_prices"
    /**
     * M13a part D (design R14, R15; decision D25): a version of the local part of the Final Report was written (localConclusion.ts:
     * final/local-conclusion-<n>.md and its line in final/local-conclusions.jsonl). Best effort, after the file and the line; an activity
     * entry only, never an event, and never read to decide anything (run/activity.jsonl is not among the local part's facts).
     */
    | "local_conclusion";
  stageId: StageId | null;
  detail: string;
}

/**
 * Reads an append-only record. A line that is not valid JSON (a line torn by a crash or power
 * loss) is skipped and counted, so one damaged line never hides the other records.
 */
export async function readRunRecords<T>(store: FileRunStore, relative: string): Promise<{ records: T[]; unreadableLines: number }> {
  if (!await store.exists(relative)) return { records: [], unreadableLines: 0 };
  const records: T[] = [];
  let unreadableLines = 0;
  for (const line of (await store.readText(relative)).split("\n")) {
    if (!line.trim()) continue;
    try { records.push(JSON.parse(line) as T); } catch { unreadableLines++; }
  }
  return { records, unreadableLines };
}

/**
 * The records of an append-only record from its line `from` on (M6 review: a page poll reads only the
 * lines it does not hold yet, so what is sent, parsed and kept follows what was appended, not the length
 * of the record). Only complete lines count: a last line without its newline (an append in progress, or a
 * line torn by a crash, which the next append ends with a newline) is left for a later read. `to` is the
 * number of complete lines; blank lines count as lines, and unreadable lines are skipped and counted as in
 * readRunRecords. A start beyond the complete lines means the file was replaced by a shorter one: the
 * records are then read from the first line (restarted).
 */
export async function readRunRecordsFrom<T>(store: FileRunStore, relative: string, from: number): Promise<{ records: T[]; unreadableLines: number; from: number; to: number; restarted: boolean }> {
  const lines = await store.exists(relative) ? (await store.readText(relative)).split("\n") : [""];
  const to = lines.length - 1;
  const restarted = from > to;
  const start = restarted ? 0 : from;
  const records: T[] = [];
  let unreadableLines = 0;
  for (let index = start; index < to; index++) {
    if (!lines[index].trim()) continue;
    try { records.push(JSON.parse(lines[index]) as T); } catch { unreadableLines++; }
  }
  return { records, unreadableLines, from: start, to, restarted };
}

export class RunLog {
  constructor(private readonly store: FileRunStore, private readonly now: () => string) {}

  /** Appends a record strictly (after the lines held for it); a failure is thrown and the caller repeats its step. */
  event(event: RunEvent): Promise<void> { return this.append(EVENTS_PATH, JSON.stringify({ at: this.now(), ...event }), false); }
  activity(entry: ActivityEntry): Promise<void> { return this.append(ACTIVITY_PATH, JSON.stringify({ at: this.now(), ...entry }), false); }

  /**
   * Records what has already been answered or applied (a rejection of a user, driver or Auto operation, a
   * pause that is already in run/state.json or returned, a control, an exit): never throws; a line that
   * cannot be appended is held (see the header).
   */
  eventBestEffort(event: RunEvent): Promise<void> { return this.append(EVENTS_PATH, JSON.stringify({ at: this.now(), ...event }), true); }
  activityBestEffort(entry: ActivityEntry): Promise<void> { return this.append(ACTIVITY_PATH, JSON.stringify({ at: this.now(), ...entry }), true); }

  /** Queues the append behind this process's earlier appends to the record: the held lines first, in order, then this line. */
  private append(relative: string, line: string, bestEffort: boolean): Promise<void> {
    const runtime = taskRuntime(this.store.root);
    let record = runtime.runRecords.get(relative);
    if (!record) runtime.runRecords.set(relative, record = { appends: Promise.resolve(), held: [], noticeAt: null });
    const target = record;
    const next = target.appends.catch(() => undefined).then(async () => {
      try {
        while (target.held.length) {
          await this.store.appendLine(relative, target.held[0]);
          target.held.shift();
        }
        await this.store.appendLine(relative, line);
      } catch (error) {
        if (!bestEffort) throw error;
        const task = path.basename(this.store.root);
        if (!(error instanceof StorageIoError)) { serviceLog(`[lightweight] task ${task}: a line of ${relative} was not recorded (${errorText(error)}); it is not held.`); return; }
        target.held.push(line);
        noteHeld(target, `[lightweight] task ${task}: ${relative} could not be appended (${errorText(error)}); ${target.held.length === 1 ? "1 line of it is" : `${target.held.length} lines of it are`} held in this process and appended before the next append to it.`);
      }
    });
    target.appends = next;
    return next;
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * While lines of one record of one task stay held, at most one service-log line about them in this interval
 * after the first. The line that begins a stretch of held lines (none of that record was held before it) is
 * always logged, whatever other tasks or earlier stretches of this one logged, so no stretch of held lines is
 * without a line in the service log (post-M8 review, second block: the notice was rate-limited per record name
 * for every task together and given only at the first held line, so a stretch that began within a minute of
 * another notice had none).
 */
const WARNING_INTERVAL_MS = 60_000;
/** The service log (standard error) about held lines of one record of one task; it never throws into a record that is being made. */
function noteHeld(record: { held: string[]; noticeAt: number | null }, text: string): void {
  const now = Date.now();
  if (record.held.length > 1 && record.noticeAt !== null && now - record.noticeAt < WARNING_INTERVAL_MS) return;
  record.noticeAt = now;
  serviceLog(`${text} While lines of it stay held, this task logs this at most once every ${WARNING_INTERVAL_MS / 1000} s.`);
}
/** One service-log line, not rate-limited (a line that is not held is logged every time); it never throws. */
function serviceLog(text: string): void {
  try { console.warn(text); }
  catch { /* the record's outcome is the same */ }
}
