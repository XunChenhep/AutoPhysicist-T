// User controls (control.json) and the per-task process registry: advance lease, in-memory
// pause/stop flag, and the in-flight call controller. Pause and stop take effect immediately
// in memory and are persisted in control.json; the engine checks them before a call is sent
// (and once more, synchronously, right before the request is handed to the provider), between
// tool operations (from M3, when the engine runs tools) and before a commit.
import path from "node:path";
import { RUNTIME_DEFAULTS } from "./runtimeDefaults.js";
import { isStageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import type { ControlFile, OperationOrigin } from "./types.js";
import type { FileRegistryLine } from "./userFiles.js";

export const CONTROL_PATH = "control.json";
export type CheckpointName = "before_send" | "between_tools" | "before_commit";
export type UserControlRequest = "pause" | "stop";

/** A new task's controls; the budget is the flow definition's (runtimeDefaults.budget, M12a part B decision D19: all off by default). */
export function defaultControl(now: string, roundCap: number = RUNTIME_DEFAULTS.roundCap): ControlFile {
  const budget = RUNTIME_DEFAULTS.budget;
  // A cost default of the definition names no currency (none is set in 0.7.0): it is read as a value given before any currency was declared.
  return { schemaVersion: 1, request: "none", auto: RUNTIME_DEFAULTS.auto, requestLimit: budget.requestLimit, costLimit: budget.costLimit, timeLimitMs: budget.timeLimitMs,
    costCurrency: null, modelId: null, stopAfterStageId: null, roundCap, writingReserveRequests: budget.writingReserve.requests, writingReserveCost: budget.writingReserve.cost,
    writingReserveCostCurrency: null, writingReserveTimeMs: budget.writingReserve.timeMs, updatedAt: now };
}

const countOrNull = (value: unknown) => value === null || (Number.isSafeInteger(value) && (value as number) >= 0);
/** M12a part B: a cost (budget or reserve) is a non-negative finite number in the currency of the declared prices, or null. */
const amountOrNull = (value: unknown) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);
/** M12a review fix batch 2: the currency a cost value was given in, as the run configuration takes a currency (non-empty text), or null. */
const currencyOrNull = (value: unknown) => value === null || (typeof value === "string" && value.trim().length > 0);

function validControl(value: unknown): value is ControlFile {
  const control = value as ControlFile;
  return Boolean(control) && typeof control === "object" && control.schemaVersion === 1 && ["none", "pause", "stop"].includes(control.request)
    && typeof control.auto === "boolean" && countOrNull(control.requestLimit) && amountOrNull(control.costLimit) && countOrNull(control.timeLimitMs)
    && (control.modelId === null || (typeof control.modelId === "string" && control.modelId.length > 0))
    && (control.stopAfterStageId === null || isStageId(control.stopAfterStageId))
    && Number.isSafeInteger(control.roundCap) && control.roundCap >= 0 && countOrNull(control.writingReserveRequests)
    && amountOrNull(control.writingReserveCost) && countOrNull(control.writingReserveTimeMs)
    && currencyOrNull(control.costCurrency) && currencyOrNull(control.writingReserveCostCurrency);
}

/**
 * A control record written before engine core M3 has no stop boundary, round cap or writing
 * reserve; it keeps its historical M3 defaults (no boundary, eight rounds, no reserve).
 * A later new-task default must not lower the allowance of an existing pre-M3 record.
 */
function withM3Fields(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return { stopAfterStageId: null, roundCap: 8, writingReserveRequests: null, ...record };
}

/**
 * A control record written before M12a part B has no cost or time budget and no writing reserve of cost or time; it is read with
 * none of them (null), whatever the definition's defaults: a budget the user never set is not imposed on an existing task (the
 * defaults apply when a task is created). schemaVersion stays 1; an older build reads a newer record and ignores these fields.
 */
function withM12aFields(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return { costLimit: null, timeLimitMs: null, writingReserveCost: null, writingReserveTimeMs: null, ...record };
}

/**
 * M12a review fix batch 2 (findings 9 and 12): a record written before the currencies of its cost values were kept has none; they are
 * read as null (given while no currency was declared: read in the first currency declared, budget.ts costValueCurrency). schemaVersion stays 1.
 */
function withCostCurrencies(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  return { costCurrency: null, writingReserveCostCurrency: null, ...record };
}

export async function readControl(store: FileRunStore, now: string): Promise<ControlFile> {
  const stored = await store.readOptionalJson<unknown>(CONTROL_PATH);
  if (stored === null) return defaultControl(now);
  const control = withCostCurrencies(withM12aFields(withM3Fields(stored)));
  if (!validControl(control)) throw new StorageIoError("read", CONTROL_PATH, new Error("control.json is not a valid control record."));
  return control;
}

interface TaskRuntime {
  leased: boolean;
  /** "operation": an advance, an exit or an answer import, which carries out a pending resume; "internal": a short recovery, control or save step. */
  leaseHolder: "operation" | "internal" | null;
  requested: UserControlRequest | null;
  inFlight: AbortController | null;
  /** Process-local ownership of the current task-local rescue span; never inferred from a saved record. */
  technicalRescueCallId?: string | null;
  stopListeners: Set<() => void>;
  /** M11a: called at a user pause; a program run in flight ends at a pause too (charter 9.3), any other operation or call goes on. */
  pauseListeners: Set<() => void>;
  controlWrites: Promise<unknown>;
  /** Serializes additions to the user goal record within this process (each rewrites the record atomically). */
  goalWrites: Promise<unknown>;
  /**
   * M10a: serializes, within this process, what writes or checks the authoritative files of the task: a user edit,
   * the external-edit check while a request is prepared, and the steps of a redo (edits.ts, redo.ts), so an edit is
   * never taken for an external change and never lands in a stage directory a redo is moving.
   */
  editWrites: Promise<unknown>;
  /**
   * M10a: (size, mtime, sha256) of authoritative files as last hashed in this process: the (mtime, size) prefilter of
   * external-edit detection. A restart forgets it (the files are then hashed again once); it is never written.
   */
  fileDigests: Map<string, { size: number; mtimeNs: string; sha256: string }>;
  /** M10a: the facts edits.ts reads from each delivery record, by path, with the record's (size, mtime) when read; never written. */
  deliveryFacts: Map<string, { size: number; mtimeNs: string; facts: unknown }>;
  /** M10a: the calls of passes a redo replaced (redoHistory.ts), read once; the redo that appends to its record clears it. */
  superseded: Map<string, string> | null;
  /** A resume arrived while an operation held the lease; that operation continues the run before it releases the lease. */
  resumePending: boolean;
  /** Who asked for that resume: it is carried out as that origin's operation, whatever operation holds the lease (a user resume never waits on the Auto flag). */
  resumeOrigin: OperationOrigin | null;
  /**
   * Record lines a source tool could not append (M7; provenance.ts): registrations of run/files.jsonl whose
   * bytes are on disk, and lines of run/reading.jsonl. They are tried again before this task's next tool
   * operation or registration in this process; a restart forgets them, like any unsaved state of a process.
   */
  heldRecords: { registrations: FileRegistryLine[]; readings: string[] };
  /**
   * The run records run/events.jsonl and run/activity.jsonl (events.ts, RunLog), by path: the appends of this
   * process to each, made one after another, and the lines a best-effort append could not write (a rejection
   * of a user, driver or Auto operation, a technical pause, a user control, an exit, an activity entry). Held
   * lines are appended, in their order, before the next append to that record; a restart forgets them.
   * noticeAt is when the service log last said that lines of this record of this task are held (events.ts).
   */
  runRecords: Map<string, { appends: Promise<unknown>; held: string[]; noticeAt: number | null }>;
}

const runtimes = new Map<string, TaskRuntime>();
const runtimeKey = (root: string) => (process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root));

/** Process-wide state for one task directory, shared by every engine instance in this process. */
export function taskRuntime(root: string): TaskRuntime {
  const key = runtimeKey(root);
  let runtime = runtimes.get(key);
  if (!runtime) {
    runtime = { leased: false, leaseHolder: null, requested: null, inFlight: null, stopListeners: new Set(), pauseListeners: new Set(), controlWrites: Promise.resolve(), goalWrites: Promise.resolve(), editWrites: Promise.resolve(), fileDigests: new Map(), deliveryFacts: new Map(), superseded: null, resumePending: false, resumeOrigin: null,
      heldRecords: { registrations: [], readings: [] }, runRecords: new Map() };
    runtimes.set(key, runtime);
  }
  return runtime;
}

/** Forgets the in-process state of a task whose engine was discarded (service shutdown; tests simulating a restart). */
export function discardTaskRuntime(root: string): void { runtimes.delete(runtimeKey(root)); }

/** One advance lease per task in this process; returns the release function or null when held. */
export function tryLease(root: string, holder: "operation" | "internal" = "operation"): (() => void) | null {
  const runtime = taskRuntime(root);
  if (runtime.leased) return null;
  runtime.leased = true;
  runtime.leaseHolder = holder;
  let released = false;
  return () => { if (!released) { released = true; runtime.leased = false; runtime.leaseHolder = null; } };
}

/** Serializes read-modify-write of control.json within this process. */
export function updateControl(store: FileRunStore, now: () => string, change: (control: ControlFile) => void): Promise<ControlFile> {
  const runtime = taskRuntime(store.root);
  const next = runtime.controlWrites.catch(() => undefined).then(async () => {
    const control = await readControl(store, now());
    change(control);
    control.updatedAt = now();
    if (!validControl(control)) throw new TypeError("Invalid control value.");
    await store.writeJson(CONTROL_PATH, control);
    return control;
  });
  runtime.controlWrites = next;
  return next;
}

/**
 * In-memory flag first (immediate), then the persisted control file (other processes, restarts).
 * The rule does not depend on the checkpoint name; the name only documents the caller: before_send
 * (before a request is handed over), between_tools (before each tool operation of a round, M3) and
 * before_commit (before an answer is split, a tool round starts or a delivery is written).
 */
export async function checkpoint(store: FileRunStore, now: string, name: CheckpointName): Promise<UserControlRequest | null> {
  void name;
  const runtime = taskRuntime(store.root);
  if (runtime.requested) return runtime.requested;
  const control = await readControl(store, now);
  return control.request === "none" ? null : control.request;
}
