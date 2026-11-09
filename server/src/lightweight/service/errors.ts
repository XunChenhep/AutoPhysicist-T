// Failures of the service layer's background work (implementation plan M5; charter 7.1: a local
// exception forms a visible record, never only a service log). A background operation, an Auto step,
// the startup scan or a PDF job that fails outside the engine is written to the task's
// run/activity.jsonl (kind service_error) and kept in this bounded in-process list, which the task view
// shows as serviceErrors. Only when the task's record cannot be written (or no task is known) does the
// failure also go to the service log. Nothing here pauses or changes the run by itself.
import path from "node:path";
import { RunLog } from "../events.js";
import { isStageId } from "../stages.js";
import { FileRunStore, type StoreOptions } from "../store.js";

export interface ServiceErrorRecord {
  taskId: string | null;
  /** The stage the failure concerns (a PDF job), when known. */
  stageId: string | null;
  label: string;
  error: string;
  at: string;
  /** Whether the failure is also in the task's run/activity.jsonl. */
  recorded: boolean;
}

/** The most recent failures kept in memory (older ones stay in each task's activity record). */
export const SERVICE_ERROR_LIMIT = 200;
/** How many of a task's recent failures its view shows. */
export const TASK_ERROR_LIMIT = 20;

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class ServiceErrorLog {
  private readonly records: ServiceErrorRecord[] = [];

  constructor(private readonly options: {
    clock?: () => Date;
    store?: StoreOptions;
    /** The service log, used only for a failure no task record could hold (default: standard error). */
    log?: (line: string) => void;
  } = {}) {}

  private now(): string { return (this.options.clock?.() ?? new Date()).toISOString(); }

  /**
   * Records a failure: in memory, and in the task's run/activity.jsonl when the task root is known;
   * the service log gets it only when that record could not be written. Never throws (the failure being
   * reported must not hide behind a second one).
   */
  async report(input: { taskId: string | null; root: string | null; stageId?: string | null; label: string; error: unknown }): Promise<ServiceErrorRecord> {
    const record: ServiceErrorRecord = { taskId: input.taskId, stageId: input.stageId ?? null, label: input.label, error: errorText(input.error), at: this.now(), recorded: false };
    this.records.push(record);
    if (this.records.length > SERVICE_ERROR_LIMIT) this.records.splice(0, this.records.length - SERVICE_ERROR_LIMIT);
    let unrecorded = "no task record";
    if (input.root) {
      const log = new RunLog(new FileRunStore(path.resolve(input.root), this.options.store), () => this.now());
      try {
        await log.activity({ kind: "service_error", stageId: input.stageId && isStageId(input.stageId) ? input.stageId : null,
          detail: `Service ${input.label} failed outside the engine: ${record.error}` });
        record.recorded = true;
      } catch (error) { unrecorded = `its activity record could not be written: ${errorText(error)}`; }
    }
    if (!record.recorded) {
      try {
        (this.options.log ?? (line => console.error(line)))(`[lightweight] ${input.taskId ?? "(no task)"}: service ${input.label} failed outside the engine (${unrecorded}): ${record.error}`);
      } catch { /* the in-memory record and the view still show it */ }
    }
    return record;
  }

  /** The recent failures of a task, newest last (pure read). */
  forTask(taskId: string): ServiceErrorRecord[] {
    return this.records.filter(record => record.taskId === taskId).slice(-TASK_ERROR_LIMIT).map(record => ({ ...record }));
  }

  /** Every recent failure, of every task (diagnostics and tests). */
  all(): ServiceErrorRecord[] { return this.records.map(record => ({ ...record })); }
}
