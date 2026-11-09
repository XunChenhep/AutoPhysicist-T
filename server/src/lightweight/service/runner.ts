// Runner of the service layer (implementation plan M5 item 1; charter 7.1, 9.3). Operations that may
// call a model (Continue, resume, exits, answer imports, Auto steps) run in the background: the HTTP
// request is answered once the operation holds the task, or at once when it was refused (a second
// advance is rejected through the registry, duplicate-advance). When an operation ends and Auto is on,
// the runner itself schedules the next step; no page access is needed and none triggers one. Auto is
// off after every restart (engine recovery turns it off). Each task has one engine per process, opened
// with restart recovery on first use; the startup scan opens every task, applies a delivery record
// that was written before a stop while the position was not yet updated, and resumes pending PDFs.
//
// A failure that escapes an operation (the engine turns its own failures into technical pauses, so this
// is a service failure) is reported through `report`: it goes to the task's run/activity.jsonl and to
// the view's serviceErrors. A failed Auto step also turns Auto off, so the view never shows Auto on
// between stages while nothing is scheduled.
import { AsyncLocalStorage } from "node:async_hooks";
import { AUTO_STARTS_FROM, LightweightEngine, type EngineOptions, type EngineView, type OperationResult } from "../engine.js";
import { errorText } from "./errors.js";

type Operation = (engine: LightweightEngine) => Promise<OperationResult>;

export interface StartedOperation {
  /** The operation's result when it ended (or was refused) before this answer; null while it runs. */
  result: OperationResult | null;
  running: boolean;
  /** The operation failed before it held the task (a service failure; reported), with its message. */
  error?: string;
}

/** One engine per task and process, opened (restart recovery) on first use. */
export class EngineRegistry {
  private readonly engines = new Map<string, Promise<LightweightEngine>>();
  constructor(private readonly optionsFor: (taskId: string, root: string) => EngineOptions) {}

  get(taskId: string, root: string): Promise<LightweightEngine> {
    let engine = this.engines.get(taskId);
    if (!engine) {
      engine = LightweightEngine.open(root, this.optionsFor(taskId, root));
      this.engines.set(taskId, engine);
      engine.catch(() => this.engines.delete(taskId));
    }
    return engine;
  }

  opened(): string[] { return [...this.engines.keys()]; }

  forget(taskId: string): void { this.engines.delete(taskId); }
}

/** The most recent background failures kept by the runner itself (each is also reported). */
const RUNNER_ERROR_LIMIT = 100;

export class LightweightRunner {
  private readonly started = new AsyncLocalStorage<{ started: () => void }>();
  private readonly operations = new Map<string, Set<Promise<unknown>>>();
  /** Tasks with an Auto step scheduled, from the check that it may run until it holds the task (or ended). */
  private readonly autoScheduled = new Set<string>();
  /**
   * Tasks for which a scheduling call arrived while the task was marked (and so returned at once): when
   * the mark is removed, the check runs again, so a call that arrived meanwhile (Auto turned on, an
   * operation's end, a boundary change) is never lost.
   */
  private readonly autoRecheck = new Set<string>();
  /**
   * Tasks whose Auto was turned off in this process while control.json could not be written: no Auto
   * step is scheduled or run for them until Auto is turned on again (the in-memory request holds, like
   * a stop's; the answer says Auto stays on in control.json).
   */
  private readonly autoHeld = new Set<string>();
  private disposed = false;
  /** Recent errors of background operations (the engine never ends an operation with a raw exception; these are service failures). */
  readonly errors: { taskId: string; label: string; error: string; at: string }[] = [];

  constructor(private readonly deps: {
    engines: EngineRegistry;
    /** After every operation: queue the PDFs of new deliveries. */
    afterOperation: (taskId: string, root: string) => Promise<void>;
    /** Reports a service failure of a task (its activity record and the view). */
    report?: (taskId: string, root: string, label: string, error: unknown) => Promise<void>;
  }) {}

  /** Passed to the engine (hooks.operationStarted): the operation of this async context holds the task now. */
  readonly operationStarted = (): void => { this.started.getStore()?.started(); };

  private async fail(taskId: string, root: string, label: string, error: unknown): Promise<void> {
    this.errors.push({ taskId, label, error: errorText(error), at: new Date().toISOString() });
    if (this.errors.length > RUNNER_ERROR_LIMIT) this.errors.splice(0, this.errors.length - RUNNER_ERROR_LIMIT);
    await this.deps.report?.(taskId, root, label, error).catch(() => undefined);
  }

  /**
   * Runs an operation in the background and answers when it holds the task, or when it ended first
   * (for example refused as a duplicate advance). The operation continues after the answer. An
   * operation that fails before it holds the task is answered with its error (and reported).
   */
  async start(taskId: string, root: string, label: string, operation: Operation): Promise<StartedOperation> {
    const engine = await this.deps.engines.get(taskId, root);
    let signal!: () => void;
    const started = new Promise<"started">(resolve => { signal = () => resolve("started"); });
    const running = this.started.run({ started: signal }, () => operation(engine));
    const tracked = running.then(async result => { await this.after(taskId, root, engine, result); return result; });
    this.track(taskId, root, tracked, label);
    const first = await Promise.race([tracked.then(result => ({ result, error: undefined }), error => ({ result: null, error: errorText(error) })), started]);
    if (first === "started") return { result: null, running: true };
    return first.error === undefined ? { result: first.result, running: false } : { result: null, running: false, error: first.error };
  }

  /** Runs an operation and waits for its end (used where the answer must carry the final view). */
  async run(taskId: string, root: string, label: string, operation: Operation): Promise<OperationResult> {
    const engine = await this.deps.engines.get(taskId, root);
    const tracked = operation(engine).then(async result => { await this.after(taskId, root, engine, result); return result; });
    this.track(taskId, root, tracked, label);
    return tracked;
  }

  private track(taskId: string, root: string, promise: Promise<unknown>, label: string): void {
    const set = this.operations.get(taskId) ?? new Set<Promise<unknown>>();
    this.operations.set(taskId, set);
    set.add(promise);
    void promise.catch(error => this.failed(taskId, root, label, error))
      .finally(() => { set.delete(promise); if (!set.size) this.operations.delete(taskId); });
  }

  private async after(taskId: string, root: string, engine: LightweightEngine, result: OperationResult): Promise<void> {
    await this.deps.afterOperation(taskId, root).catch(error => this.fail(taskId, root, "queueing the PDFs of new deliveries", error));
    if (!result.rejection) await this.scheduleAuto(taskId, root, engine);
  }

  /** Auto was turned off in memory (its control.json write failed): no Auto step runs until Auto is turned on. */
  holdAuto(taskId: string): void { this.autoHeld.add(taskId); }
  releaseAuto(taskId: string): void { this.autoHeld.delete(taskId); }
  isAutoHeld(taskId: string): boolean { return this.autoHeld.has(taskId); }

  /**
   * Schedules the next Auto step when Auto is on and the run waits between stages (or has not started).
   * The task is marked before anything is awaited and stays marked until the step holds the task (or
   * ended), so concurrent calls schedule one step. A call that arrives while the task is marked is
   * remembered, and the check runs again once the mark is removed: a step that ended without holding
   * the task (Auto was off when it took the lock, or it was refused) never swallows an Auto on or an
   * operation's end that arrived meanwhile. A step whose Auto was turned off before it took the task
   * does not run (the engine checks Auto under the task lock for every Auto step). Technical pauses,
   * stop boundaries, user pauses and stops wait for the user.
   */
  async scheduleAuto(taskId: string, root: string, engine?: LightweightEngine): Promise<void> {
    if (this.disposed || this.autoHeld.has(taskId)) return;
    if (this.autoScheduled.has(taskId)) { this.autoRecheck.add(taskId); return; }
    this.autoScheduled.add(taskId);
    let scheduled = false;
    try {
      const current = engine ?? await this.deps.engines.get(taskId, root);
      const view: EngineView = await current.getState();
      if (!view.control.auto || view.busy || view.machine.kind !== "waiting_user" || !AUTO_STARTS_FROM.includes(view.machine.reason)) return;
      scheduled = true;
      setImmediate(() => { void this.autoStep(taskId, root).finally(() => this.unmark(taskId, root)); });
    } finally {
      if (!scheduled) this.unmark(taskId, root);
    }
  }

  /**
   * Removes the task's scheduling mark; a scheduling call that arrived while it was marked is checked
   * again now (in the same synchronous step, so the task never looks unscheduled in between). A failure
   * of that check is reported like a failed Auto step (Auto is turned off; the run waits for the user).
   */
  private unmark(taskId: string, root: string): void {
    this.autoScheduled.delete(taskId);
    if (!this.autoRecheck.delete(taskId)) return;
    void this.scheduleAuto(taskId, root).catch(error => this.failed(taskId, root, "scheduling the next Auto step", error));
  }

  private async autoStep(taskId: string, root: string): Promise<void> {
    if (this.disposed || this.autoHeld.has(taskId)) return;
    // A failure inside the step is reported by track(); one before it (opening the engine) here.
    try { await this.start(taskId, root, "auto step", step => step.advance("auto")); }
    catch (error) { await this.failed(taskId, root, "auto step", error); }
  }

  /**
   * An operation failed outside the engine: nothing schedules the next Auto step now, so Auto is turned
   * off (the run visibly waits for the user) and the failure is reported with what happened to Auto.
   */
  private async failed(taskId: string, root: string, label: string, error: unknown): Promise<void> {
    const auto = await this.turnAutoOff(taskId, root);
    const suffix = auto === "turned_off" ? " Auto was on and is now off; the run waits for the user."
      : auto === "held" ? " Auto could not be turned off in control.json; no further Auto step runs in this process until Auto is turned on again." : "";
    const message = errorText(error).trimEnd();
    await this.fail(taskId, root, label, suffix ? `${message}${/[.!?]$/.test(message) ? "" : "."}${suffix}` : message);
  }

  private async turnAutoOff(taskId: string, root: string): Promise<"was_off" | "turned_off" | "held"> {
    try {
      const engine = await this.deps.engines.get(taskId, root);
      if (!(await engine.getState()).control.auto) return "was_off";
      const result = await engine.setAuto(false, "driver");
      if (result.rejection) throw new Error(result.rejection.message);
      return "turned_off";
    } catch { this.autoHeld.add(taskId); return "held"; }
  }

  /** Whether an operation of the task runs (or an Auto step is scheduled) in this process. */
  active(taskId: string): boolean { return Boolean(this.operations.get(taskId)?.size) || this.autoScheduled.has(taskId); }

  /** Resolves when no operation of the task (or of any task) runs and no Auto step is scheduled. */
  async idle(taskId?: string): Promise<void> {
    for (;;) {
      const ids = taskId ? [taskId] : [...new Set([...this.operations.keys(), ...this.autoScheduled])];
      const pending = ids.flatMap(id => [...(this.operations.get(id) ?? [])]);
      const scheduled = ids.some(id => this.autoScheduled.has(id));
      if (!pending.length && !scheduled) return;
      await Promise.allSettled(pending);
      await new Promise(resolve => setImmediate(resolve));
    }
  }

  /** No new Auto step is scheduled; running operations end on their own (restart recovery handles a stopped process). */
  dispose(): void { this.disposed = true; }
}
